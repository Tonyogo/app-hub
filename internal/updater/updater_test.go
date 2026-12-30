package updater

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Tonyogo/app-hub/internal/bindelta"
	"github.com/Tonyogo/app-hub/internal/types"
)

func buildTestArchive(t *testing.T, archiveName, binaryName string, content []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	if strings.HasSuffix(archiveName, ".zip") {
		zw := zip.NewWriter(&buf)
		fw, err := zw.Create(binaryName)
		if err != nil {
			t.Fatalf("zip create: %v", err)
		}
		if _, err := fw.Write(content); err != nil {
			t.Fatalf("zip write: %v", err)
		}
		if err := zw.Close(); err != nil {
			t.Fatalf("zip close: %v", err)
		}
		return buf.Bytes()
	}

	gw := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gw)
	hdr := &tar.Header{
		Name: binaryName,
		Mode: 0o755,
		Size: int64(len(content)),
	}
	if err := tw.WriteHeader(hdr); err != nil {
		t.Fatalf("tar write header: %v", err)
	}
	if _, err := tw.Write(content); err != nil {
		t.Fatalf("tar write: %v", err)
	}
	if err := tw.Close(); err != nil {
		t.Fatalf("tar close: %v", err)
	}
	if err := gw.Close(); err != nil {
		t.Fatalf("gzip close: %v", err)
	}
	return buf.Bytes()
}

func currentTargetAssetNames() (targetKey, archiveName, binaryName string) {
	targetKey = runtime.GOOS + "-" + runtime.GOARCH
	if runtime.GOOS == "windows" {
		return targetKey, fmt.Sprintf("app-hub-%s.zip", targetKey), "app-hub.exe"
	}
	return targetKey, fmt.Sprintf("app-hub-%s.tar.gz", targetKey), "app-hub"
}

func TestUpdateMode(t *testing.T) {
	noContainer := func(string) bool { return false }
	hasDocker := func(p string) bool { return p == "/.dockerenv" }
	hasPodman := func(p string) bool { return p == "/run/.containerenv" }

	cases := []struct {
		name   string
		ver    string
		exists func(string) bool
		want   string
	}{
		{"empty", "", noContainer, "development"},
		{"dev", "dev", noContainer, "development"},
		{"non-semver", "abc123", noContainer, "development"},
		{"valid-no-v", "2.1.0", noContainer, "binary"},
		{"valid-with-v", "v2.1.0", noContainer, "binary"},
		{"dockerenv", "v2.1.0", hasDocker, "container"},
		{"containerenv", "2.1.0", hasPodman, "container"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := updateMode(tc.ver, tc.exists); got != tc.want {
				t.Fatalf("updateMode(%q) = %q, want %q", tc.ver, got, tc.want)
			}
		})
	}
}

func TestProxyHelpers(t *testing.T) {
	scutilSample := `<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7892
  SOCKSProxy : 127.0.0.1
}`
	if got := scutilProxyURL(scutilSample, "https"); got != "http://127.0.0.1:7891" {
		t.Fatalf("scutilProxyURL(https) = %q, want http://127.0.0.1:7891", got)
	}
	if got := scutilProxyURL(scutilSample, "http"); got != "http://127.0.0.1:7890" {
		t.Fatalf("scutilProxyURL(http) = %q, want http://127.0.0.1:7890", got)
	}

	socksOnly := `<dictionary> {
  HTTPEnable : 0
  SOCKSEnable : 1
  SOCKSPort : 1080
  SOCKSProxy : ::1
}`
	if got := scutilProxyURL(socksOnly, "https"); got != "socks5://[::1]:1080" {
		t.Fatalf("scutilProxyURL(socks ipv6) = %q, want socks5://[::1]:1080", got)
	}

	if got := windowsProxyURL(0, "127.0.0.1:8080", "https"); got != "" {
		t.Fatalf("windowsProxyURL(disabled) = %q, want empty", got)
	}
	if got := windowsProxyURL(1, "127.0.0.1:8080", "https"); got != "http://127.0.0.1:8080" {
		t.Fatalf("windowsProxyURL(global) = %q, want http://127.0.0.1:8080", got)
	}
	if got := windowsProxyURL(1, "http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080", "https"); got != "http://127.0.0.1:8443" {
		t.Fatalf("windowsProxyURL(per-scheme https) = %q", got)
	}
	if got := windowsProxyURL(1, "http=127.0.0.1:8080;https=127.0.0.1:8443", "http"); got != "http://127.0.0.1:8080" {
		t.Fatalf("windowsProxyURL(per-scheme http) = %q", got)
	}
	if got := windowsProxyURL(1, "socks=127.0.0.1:1080", "https"); got != "socks5://127.0.0.1:1080" {
		t.Fatalf("windowsProxyURL(socks) = %q", got)
	}

	redacted := redactProxyString("http://alice:supersecret@proxy.example.com:8080")
	if strings.Contains(redacted, "supersecret") {
		t.Fatalf("redactProxyString leaked password: %q", redacted)
	}
	if !strings.Contains(redacted, "proxy.example.com:8080") {
		t.Fatalf("redactProxyString lost host: %q", redacted)
	}

	t.Setenv("HTTPS_PROXY", "http://user:pass@envproxy.local:3128")
	t.Setenv("NO_PROXY", "")
	target, _ := url.Parse("https://github.com/Tonyogo/app-hub")
	resolved, err := resolveProxy(target)
	if err != nil {
		t.Fatalf("resolveProxy error: %v", err)
	}
	if resolved == nil || resolved.Host != "envproxy.local:3128" {
		t.Fatalf("resolveProxy = %v, want envproxy.local:3128", resolved)
	}
}

func TestStatusCachingRefreshAndRateLimit(t *testing.T) {
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	currentNow := now
	latestTag := "v2.2.0"
	mode429 := false
	mode403 := false
	var hits atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases/latest":
			hits.Add(1)
			if mode429 {
				w.Header().Set("Retry-After", "120")
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			if mode403 {
				w.Header().Set("X-RateLimit-Remaining", "0")
				w.Header().Set("X-RateLimit-Reset", fmt.Sprintf("%d", currentNow.Add(15*time.Minute).Unix()))
				w.WriteHeader(http.StatusForbidden)
				return
			}
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Location", "/Tonyogo/app-hub/releases/tag/"+latestTag)
			w.WriteHeader(http.StatusFound)
		case "/releases.atom":
			w.Header().Set("Content-Type", "application/atom+xml")
			_, _ = fmt.Fprintf(w, `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Repository/1/%s</id>
    <updated>2026-12-30T10:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/Tonyogo/app-hub/releases/tag/%s"/>
    <content type="html">&lt;p&gt;Hello &amp;amp; &lt;b&gt;world&lt;/b&gt;&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Item 1&lt;/li&gt;&lt;/ul&gt;&lt;script&gt;alert(1)&lt;/script&gt;</content>
  </entry>
</feed>`, latestTag, latestTag)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := NewService(Options{
		Version:     "2.1.0",
		ReleaseRepo: srv.URL,
		HTTPClient:  srv.Client(),
		Now: func() time.Time {
			mu.Lock()
			defer mu.Unlock()
			return currentNow
		},
	})

	// Initial check (also exercises HEAD 405 -> GET fallback)
	st := svc.Status(context.Background(), false)
	if !st.Available || st.Latest != "v2.2.0" || st.Current != "v2.1.0" {
		t.Fatalf("unexpected status: %+v", st)
	}
	if st.PublishedAt != "2026-12-30T10:00:00Z" {
		t.Fatalf("unexpected publishedAt: %q", st.PublishedAt)
	}
	if strings.Contains(st.Notes, "<") || !strings.Contains(st.Notes, "Hello & world") || !strings.Contains(st.Notes, "- Item 1") || strings.Contains(st.Notes, "alert(1)") {
		t.Fatalf("unexpected sanitized notes: %q", st.Notes)
	}
	hitsAfterFirst := hits.Load()

	// Within CheckInterval (1h), cached result returned without hitting server.
	mu.Lock()
	currentNow = currentNow.Add(30 * time.Minute)
	mu.Unlock()
	latestTag = "v2.3.0"
	st2 := svc.Status(context.Background(), false)
	if st2.Latest != "v2.2.0" || hits.Load() != hitsAfterFirst {
		t.Fatalf("expected cached status, got latest=%q hits=%d/%d", st2.Latest, hits.Load(), hitsAfterFirst)
	}

	// refresh=true bypasses cache.
	st3 := svc.Status(context.Background(), true)
	if st3.Latest != "v2.3.0" {
		t.Fatalf("expected v2.3.0 on refresh, got %+v", st3)
	}

	// Advance past CheckInterval -> hits 429 rate limit.
	mode429 = true
	mu.Lock()
	currentNow = currentNow.Add(CheckInterval + time.Second)
	mu.Unlock()
	st429 := svc.Status(context.Background(), false)
	if !st429.RateLimited || st429.Error == "" {
		t.Fatalf("expected rateLimited error on 429, got %+v", st429)
	}
	wantRetry := currentNow.Add(120 * time.Second).UTC().Format(time.RFC3339)
	if st429.RetryAt != wantRetry {
		t.Fatalf("RetryAt = %q, want %q", st429.RetryAt, wantRetry)
	}

	// Before RetryAt, cached error is returned without hitting server.
	hitsAt429 := hits.Load()
	mu.Lock()
	currentNow = currentNow.Add(60 * time.Second)
	mu.Unlock()
	_ = svc.Status(context.Background(), false)
	if hits.Load() != hitsAt429 {
		t.Fatalf("expected no network call before RetryAt")
	}

	// Advance past RetryAt -> hits 403 X-RateLimit-Reset.
	mode429 = false
	mode403 = true
	mu.Lock()
	currentNow = currentNow.Add(61 * time.Second)
	mu.Unlock()
	st403 := svc.Status(context.Background(), false)
	if !st403.RateLimited || st403.Error == "" {
		t.Fatalf("expected rateLimited error on 403, got %+v", st403)
	}
	want403Retry := currentNow.Add(15 * time.Minute).UTC().Format(time.RFC3339)
	if st403.RetryAt != want403Retry {
		t.Fatalf("403 RetryAt = %q, want %q", st403.RetryAt, want403Retry)
	}
}

func TestReplaceExecutablePermissionsSymlinkAndCleanup(t *testing.T) {
	dir := t.TempDir()
	realBin := filepath.Join(dir, "app-hub-real")
	if err := os.WriteFile(realBin, []byte("old-binary"), 0o750); err != nil {
		t.Fatalf("write realBin: %v", err)
	}
	linkBin := filepath.Join(dir, "app-hub-link")
	if err := os.Symlink(realBin, linkBin); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}

	if err := ReplaceExecutable(linkBin, []byte("new-binary-content")); err != nil {
		t.Fatalf("ReplaceExecutable: %v", err)
	}

	got, err := os.ReadFile(realBin)
	if err != nil {
		t.Fatalf("read realBin: %v", err)
	}
	if string(got) != "new-binary-content" {
		t.Fatalf("realBin content = %q, want new-binary-content", string(got))
	}

	if runtime.GOOS != "windows" {
		info, err := os.Stat(realBin)
		if err != nil {
			t.Fatalf("stat realBin: %v", err)
		}
		if info.Mode().Perm() != 0o750 {
			t.Fatalf("realBin mode = %o, want 0750", info.Mode().Perm())
		}
	}

	// Create leftover .old and .new next to realBin and clean up via symlink path.
	staleOld := filepath.Join(dir, ".app-hub-real.old")
	staleNew := filepath.Join(dir, ".app-hub-real.new")
	_ = os.WriteFile(staleOld, []byte("x"), 0o644)
	_ = os.WriteFile(staleNew, []byte("y"), 0o644)

	if err := CleanupOldExecutables(linkBin); err != nil {
		t.Fatalf("CleanupOldExecutables: %v", err)
	}
	if _, err := os.Stat(staleOld); !os.IsNotExist(err) {
		t.Fatalf("expected %s to be removed", staleOld)
	}
	if _, err := os.Stat(staleNew); !os.IsNotExist(err) {
		t.Fatalf("expected %s to be removed", staleNew)
	}
}

func TestStartUpdateDeltaSuccess(t *testing.T) {
	oldBin := bytes.Repeat([]byte("OLD_APP_HUB_BINARY_CHUNK_"), 200)
	newBin := append(bytes.Repeat([]byte("NEW_APP_HUB_BINARY_CHUNK_"), 200), []byte("-v2.2.0")...)
	patch, err := bindelta.Create(oldBin, newBin)
	if err != nil {
		t.Fatalf("bindelta.Create: %v", err)
	}

	targetKey, archiveName, binaryName := currentTargetAssetNames()
	deltaFile := fmt.Sprintf("app-hub-v2.1.0-to-v2.2.0-%s.bsz", targetKey)
	archiveBytes := buildTestArchive(t, archiveName, binaryName, newBin)

	manifest := types.UpdateManifest{
		Tag: "v2.2.0",
		Targets: map[string]types.UpdateTargetAssets{
			targetKey: {
				Full: types.UpdateFullAsset{
					File:          archiveName,
					ArchiveSHA256: sha256Hex(archiveBytes),
					ArchiveSize:   int64(len(archiveBytes)),
					SHA256:        sha256Hex(newBin),
					Size:          int64(len(newBin)),
				},
				Deltas: map[string]types.UpdateDeltaAsset{
					"v2.1.0": {
						File:       deltaFile,
						FromSHA256: sha256Hex(oldBin),
						SHA256:     sha256Hex(patch),
						Size:       int64(len(patch)),
					},
				},
			},
		},
	}
	manifestJSON, _ := types.MarshalJSONNoEscape(manifest)

	var fullArchiveHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases/latest":
			w.Header().Set("Location", "/Tonyogo/app-hub/releases/tag/v2.2.0")
			w.WriteHeader(http.StatusFound)
		case "/releases.atom":
			w.WriteHeader(http.StatusNotFound)
		case "/releases/download/v2.2.0/" + ManifestAssetName:
			_, _ = w.Write(manifestJSON)
		case "/releases/download/v2.2.0/" + deltaFile:
			_, _ = w.Write(patch)
		case "/releases/download/v2.2.0/" + archiveName:
			fullArchiveHits.Add(1)
			_, _ = w.Write(archiveBytes)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	execPath := filepath.Join(dir, binaryName)
	if err := os.WriteFile(execPath, oldBin, 0o755); err != nil {
		t.Fatalf("write execPath: %v", err)
	}

	restarted := make(chan struct{}, 1)
	svc := NewService(Options{
		Version:     "v2.1.0",
		ExecPath:    execPath,
		ReleaseRepo: srv.URL,
		HTTPClient:  srv.Client(),
		OnRestart: func() {
			select {
			case restarted <- struct{}{}:
			default:
			}
		},
	})
	svc.restartDelay = 10 * time.Millisecond

	st, err := svc.StartUpdate(context.Background())
	if err != nil {
		t.Fatalf("StartUpdate: %v", err)
	}
	if !st.Updating || st.Progress == nil || st.Progress.To != "v2.2.0" {
		t.Fatalf("unexpected initial StartUpdate status: %+v", st)
	}

	// Concurrent StartUpdate must return *ConflictError.
	_, err2 := svc.StartUpdate(context.Background())
	var conflict *ConflictError
	if !errors.As(err2, &conflict) {
		t.Fatalf("expected *ConflictError on concurrent StartUpdate, got %v", err2)
	}

	select {
	case <-restarted:
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for OnRestart; status=%+v", svc.Status(context.Background(), false))
	}

	if fullArchiveHits.Load() != 0 {
		t.Fatalf("expected delta update without full archive download, got %d full hits", fullArchiveHits.Load())
	}
	finalStatus := svc.Status(context.Background(), false)
	if finalStatus.Progress == nil || finalStatus.Progress.Stage != "restarting" || finalStatus.Progress.Method != "delta" {
		t.Fatalf("unexpected final status: %+v", finalStatus)
	}
	gotBin, err := os.ReadFile(execPath)
	if err != nil {
		t.Fatalf("read replaced exec: %v", err)
	}
	if !bytes.Equal(gotBin, newBin) {
		t.Fatalf("replaced binary mismatch")
	}
}

func TestDeltaFailureFallbacksToFullArchive(t *testing.T) {
	oldBin := bytes.Repeat([]byte("OLD_BINARY_DATA_"), 100)
	newBin := bytes.Repeat([]byte("NEW_BINARY_DATA_"), 100)
	patch, err := bindelta.Create(oldBin, newBin)
	if err != nil {
		t.Fatalf("bindelta.Create: %v", err)
	}
	targetKey, archiveName, binaryName := currentTargetAssetNames()
	deltaFile := fmt.Sprintf("app-hub-v2.1.0-to-v2.2.0-%s.bsz", targetKey)
	archiveBytes := buildTestArchive(t, archiveName, binaryName, newBin)

	cases := []struct {
		name            string
		manifestStatus  int
		manifestTag     string
		fromSHA         string
		patchSHA        string
		patchBytes      []byte
		fullSHA         string
		serveSHA256Sums bool
	}{
		{
			name:            "manifest_404_with_sha256sums",
			manifestStatus:  http.StatusNotFound,
			serveSHA256Sums: true,
		},
		{
			name:           "manifest_tag_mismatch",
			manifestStatus: http.StatusOK,
			manifestTag:    "v9.9.9",
			fromSHA:        sha256Hex(oldBin),
			patchSHA:       sha256Hex(patch),
			patchBytes:     patch,
			fullSHA:        sha256Hex(newBin),
		},
		{
			name:           "baseline_sha_mismatch",
			manifestStatus: http.StatusOK,
			manifestTag:    "v2.2.0",
			fromSHA:        strings.Repeat("0", 64),
			patchSHA:       sha256Hex(patch),
			patchBytes:     patch,
			fullSHA:        sha256Hex(newBin),
		},
		{
			name:           "patch_sha_mismatch",
			manifestStatus: http.StatusOK,
			manifestTag:    "v2.2.0",
			fromSHA:        sha256Hex(oldBin),
			patchSHA:       strings.Repeat("f", 64),
			patchBytes:     patch,
			fullSHA:        sha256Hex(newBin),
		},
		{
			name:           "corrupt_bsz",
			manifestStatus: http.StatusOK,
			manifestTag:    "v2.2.0",
			fromSHA:        sha256Hex(oldBin),
			patchSHA:       sha256Hex([]byte("not-a-valid-bsz-patch")),
			patchBytes:     []byte("not-a-valid-bsz-patch"),
			fullSHA:        sha256Hex(newBin),
		},
		{
			name:           "rebuilt_binary_sha_mismatch",
			manifestStatus: http.StatusOK,
			manifestTag:    "v2.2.0",
			fromSHA:        sha256Hex(oldBin),
			patchSHA:       sha256Hex(func() []byte { p, _ := bindelta.Create(oldBin, []byte("wrong-rebuilt")); return p }()),
			patchBytes:     func() []byte { p, _ := bindelta.Create(oldBin, []byte("wrong-rebuilt")); return p }(),
			fullSHA:        sha256Hex(newBin),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			manifest := types.UpdateManifest{
				Tag: tc.manifestTag,
				Targets: map[string]types.UpdateTargetAssets{
					targetKey: {
						Full: types.UpdateFullAsset{
							File:          archiveName,
							ArchiveSHA256: sha256Hex(archiveBytes),
							ArchiveSize:   int64(len(archiveBytes)),
							SHA256:        tc.fullSHA,
							Size:          int64(len(newBin)),
						},
						Deltas: map[string]types.UpdateDeltaAsset{
							"v2.1.0": {
								File:       deltaFile,
								FromSHA256: tc.fromSHA,
								SHA256:     tc.patchSHA,
								Size:       int64(len(tc.patchBytes)),
							},
						},
					},
				},
			}
			manifestJSON, _ := types.MarshalJSONNoEscape(manifest)

			var fullHits atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/releases/latest":
					w.Header().Set("Location", "/Tonyogo/app-hub/releases/tag/v2.2.0")
					w.WriteHeader(http.StatusFound)
				case "/releases.atom":
					w.WriteHeader(http.StatusNotFound)
				case "/releases/download/v2.2.0/" + ManifestAssetName:
					w.WriteHeader(tc.manifestStatus)
					if tc.manifestStatus == http.StatusOK {
						_, _ = w.Write(manifestJSON)
					}
				case "/releases/download/v2.2.0/" + deltaFile:
					_, _ = w.Write(tc.patchBytes)
				case "/releases/download/v2.2.0/" + archiveName:
					fullHits.Add(1)
					_, _ = w.Write(archiveBytes)
				case "/releases/download/v2.2.0/SHA256SUMS.txt":
					if tc.serveSHA256Sums {
						_, _ = fmt.Fprintf(w, "%s  %s\n", sha256Hex(archiveBytes), archiveName)
						return
					}
					w.WriteHeader(http.StatusNotFound)
				default:
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer srv.Close()

			dir := t.TempDir()
			execPath := filepath.Join(dir, binaryName)
			if err := os.WriteFile(execPath, oldBin, 0o755); err != nil {
				t.Fatalf("write execPath: %v", err)
			}

			restarted := make(chan struct{}, 1)
			svc := NewService(Options{
				Version:     "v2.1.0",
				ExecPath:    execPath,
				ReleaseRepo: srv.URL,
				HTTPClient:  srv.Client(),
				OnRestart: func() {
					select {
					case restarted <- struct{}{}:
					default:
					}
				},
			})
			svc.restartDelay = 10 * time.Millisecond

			if _, err := svc.StartUpdate(context.Background()); err != nil {
				t.Fatalf("StartUpdate: %v", err)
			}

			select {
			case <-restarted:
			case <-time.After(5 * time.Second):
				t.Fatalf("timed out waiting for fallback restart; status=%+v", svc.Status(context.Background(), false))
			}

			if fullHits.Load() != 1 {
				t.Fatalf("expected 1 full archive download, got %d", fullHits.Load())
			}
			gotBin, err := os.ReadFile(execPath)
			if err != nil {
				t.Fatalf("read replaced exec: %v", err)
			}
			if !bytes.Equal(gotBin, newBin) {
				t.Fatalf("replaced binary mismatch")
			}
			st := svc.Status(context.Background(), false)
			if st.Progress == nil || st.Progress.Method != "full" || st.Progress.Stage != "restarting" {
				t.Fatalf("unexpected fallback status: %+v", st)
			}
		})
	}
}

func TestStartUpdateConflictsAndFailure(t *testing.T) {
	// Non-binary mode returns *ConflictError
	devSvc := NewService(Options{Version: "dev"})
	_, err := devSvc.StartUpdate(context.Background())
	var conflict *ConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("expected *ConflictError for dev mode, got %v", err)
	}

	// Already at latest returns *ConflictError
	srvLatest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases/latest":
			w.Header().Set("Location", "/Tonyogo/app-hub/releases/tag/v2.2.0")
			w.WriteHeader(http.StatusFound)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srvLatest.Close()

	upToDateSvc := NewService(Options{
		Version:     "v2.2.0",
		ReleaseRepo: srvLatest.URL,
		HTTPClient:  srvLatest.Client(),
	})
	_, err = upToDateSvc.StartUpdate(context.Background())
	if !errors.As(err, &conflict) {
		t.Fatalf("expected *ConflictError when already at latest, got %v", err)
	}

	// Bad SHA256SUMS.txt causes failed stage
	_, archiveName, binaryName := currentTargetAssetNames()
	archiveBytes := buildTestArchive(t, archiveName, binaryName, []byte("new-bin"))
	srvFail := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases/latest":
			w.Header().Set("Location", "/Tonyogo/app-hub/releases/tag/v2.2.0")
			w.WriteHeader(http.StatusFound)
		case "/releases/download/v2.2.0/" + archiveName:
			_, _ = w.Write(archiveBytes)
		case "/releases/download/v2.2.0/SHA256SUMS.txt":
			_, _ = fmt.Fprintf(w, "%s  %s\n", strings.Repeat("a", 64), archiveName)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srvFail.Close()

	dir := t.TempDir()
	execPath := filepath.Join(dir, binaryName)
	_ = os.WriteFile(execPath, []byte("old"), 0o755)
	failSvc := NewService(Options{
		Version:     "v2.1.0",
		ExecPath:    execPath,
		ReleaseRepo: srvFail.URL,
		HTTPClient:  srvFail.Client(),
	})
	if _, err := failSvc.StartUpdate(context.Background()); err != nil {
		t.Fatalf("StartUpdate: %v", err)
	}

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		st := failSvc.Status(context.Background(), false)
		if !st.Updating && st.Progress != nil && st.Progress.Stage == "failed" {
			if st.Error == "" {
				t.Fatalf("expected non-empty Error on failed update")
			}
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for failed stage, status=%+v", failSvc.Status(context.Background(), false))
}
