package updater

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/mod/semver"

	"github.com/Tonyogo/app-hub/internal/bindelta"
	"github.com/Tonyogo/app-hub/internal/types"
)

const (
	DefaultReleaseRepo = "https://github.com/Tonyogo/app-hub"
	ManifestAssetName  = "update-manifest.json"
	CheckInterval      = time.Hour
	RetryInterval      = 5 * time.Minute
	CheckTimeout       = 10 * time.Second
	MaxDownloadBytes   = 256 << 20
	MaxAtomBytes       = 4 << 20
	MaxManifestBytes   = 8 << 20

	defaultRestartDelay = 300 * time.Millisecond
)

// ConflictError indicates the update cannot proceed in the current state (mapped to HTTP 409).
type ConflictError struct {
	Message string
}

func (e *ConflictError) Error() string {
	if e == nil {
		return ""
	}
	return e.Message
}

// Options configures the self-update Service.
type Options struct {
	Version     string
	ExecPath    string
	ReleaseRepo string
	HTTPClient  *http.Client
	OnRestart   func()
	Now         func() time.Time
}

type releaseInfo struct {
	TagName     string
	HTMLURL     string
	Notes       string
	PublishedAt time.Time
}

type httpStatusError struct {
	status      int
	rateLimited bool
	retryAt     time.Time
}

func (e *httpStatusError) Error() string {
	if e.rateLimited {
		return fmt.Sprintf("GitHub rate limit exceeded (HTTP %d)", e.status)
	}
	if text := http.StatusText(e.status); text != "" {
		return fmt.Sprintf("HTTP %d %s", e.status, text)
	}
	return fmt.Sprintf("HTTP %d", e.status)
}

// Service manages version checking, delta/full binary downloads, atomic replacement, and restart signaling.
type Service struct {
	opts         Options
	mode         string
	releaseRepo  string
	execPath     string
	restartDelay time.Duration

	mu          sync.Mutex
	release     *releaseInfo
	checkedAt   time.Time
	checkErr    string
	updateErr   string
	rateLimited bool
	retryAt     time.Time
	updating    bool
	progress    *types.UpdateProgress
}

// NewService constructs a Service with the provided Options.
func NewService(opts Options) *Service {
	repo := strings.TrimRight(strings.TrimSpace(opts.ReleaseRepo), "/")
	if repo == "" {
		repo = DefaultReleaseRepo
	}
	execPath := strings.TrimSpace(opts.ExecPath)
	if execPath == "" {
		if p, err := os.Executable(); err == nil {
			execPath = p
		}
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}

	return &Service{
		opts:         opts,
		mode:         UpdateMode(opts.Version),
		releaseRepo:  repo,
		execPath:     execPath,
		restartDelay: defaultRestartDelay,
	}
}

// UpdateMode returns "development", "container", or "binary" for the given version.
func UpdateMode(version string) string {
	return updateMode(version, func(path string) bool {
		_, err := os.Stat(path)
		return err == nil
	})
}

func updateMode(version string, fileExists func(string) bool) string {
	trimmed := strings.TrimSpace(version)
	if trimmed == "" || strings.EqualFold(trimmed, "dev") || !semver.IsValid(normalizeSemver(trimmed)) {
		return "development"
	}
	for _, marker := range []string{"/.dockerenv", "/run/.containerenv"} {
		if fileExists != nil && fileExists(marker) {
			return "container"
		}
	}
	return "binary"
}

func normalizeSemver(version string) string {
	v := strings.TrimSpace(version)
	if v == "" {
		return ""
	}
	if strings.HasPrefix(v, "V") {
		return "v" + v[1:]
	}
	if !strings.HasPrefix(v, "v") {
		return "v" + v
	}
	return v
}

func (s *Service) currentVersion() string {
	trimmed := strings.TrimSpace(s.opts.Version)
	if trimmed == "" {
		return "dev"
	}
	if norm := normalizeSemver(trimmed); semver.IsValid(norm) {
		return norm
	}
	return trimmed
}

func (s *Service) now() time.Time {
	if s.opts.Now != nil {
		return s.opts.Now()
	}
	return time.Now()
}

// Status returns the cached update status, refreshing from upstream if stale or refresh is true.
func (s *Service) Status(ctx context.Context, refresh bool) types.UpdateStatus {
	now := s.now()

	s.mu.Lock()
	stale := false
	if !s.updating || refresh {
		switch {
		case refresh || s.checkedAt.IsZero():
			stale = true
		case s.checkErr != "":
			if !s.retryAt.IsZero() {
				stale = !now.Before(s.retryAt)
			} else {
				stale = now.Sub(s.checkedAt) >= RetryInterval
			}
		default:
			stale = now.Sub(s.checkedAt) >= CheckInterval
		}
	}
	s.mu.Unlock()

	if stale {
		rel, rateLimited, retryAt, err := s.fetchRelease(ctx)
		if errors.Is(ctx.Err(), context.Canceled) && err != nil {
			s.mu.Lock()
			snap := s.statusLocked()
			s.mu.Unlock()
			snap.Error = err.Error()
			return snap
		}

		s.mu.Lock()
		s.checkedAt = s.now()
		if !s.updating {
			s.updateErr = ""
		}
		if err != nil {
			s.checkErr = err.Error()
			s.rateLimited = rateLimited
			s.retryAt = retryAt
		} else {
			s.release = rel
			s.checkErr = ""
			s.rateLimited = false
			s.retryAt = time.Time{}
		}
		s.mu.Unlock()
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	return s.statusLocked()
}

// StartUpdate validates preconditions, refreshes release metadata, and triggers an asynchronous in-place update.
func (s *Service) StartUpdate(ctx context.Context) (types.UpdateStatus, error) {
	s.mu.Lock()
	if s.mode != "binary" {
		snap := s.statusLocked()
		s.mu.Unlock()
		return snap, &ConflictError{Message: fmt.Sprintf("online update is disabled in %s mode", s.mode)}
	}
	if s.updating {
		snap := s.statusLocked()
		s.mu.Unlock()
		return snap, &ConflictError{Message: "an update is already in progress"}
	}
	cur := s.currentVersion()
	s.updating = true
	s.updateErr = ""
	s.progress = &types.UpdateProgress{
		Stage: "checking",
		From:  cur,
	}
	s.mu.Unlock()

	rel, rateLimited, retryAt, err := s.fetchRelease(ctx)
	if err != nil {
		s.mu.Lock()
		s.updating = false
		s.progress = nil
		s.checkedAt = s.now()
		s.checkErr = err.Error()
		s.rateLimited = rateLimited
		s.retryAt = retryAt
		snap := s.statusLocked()
		s.mu.Unlock()
		return snap, err
	}

	latest := normalizeSemver(rel.TagName)
	s.mu.Lock()
	s.release = rel
	s.checkedAt = s.now()
	s.checkErr = ""
	s.rateLimited = false
	s.retryAt = time.Time{}

	available := semver.IsValid(cur) && semver.IsValid(latest) && semver.Compare(latest, cur) > 0
	if !available || rel.TagName == "" {
		s.updating = false
		s.progress = nil
		snap := s.statusLocked()
		s.mu.Unlock()
		return snap, &ConflictError{Message: fmt.Sprintf("already running the latest version (%s)", cur)}
	}

	s.progress = &types.UpdateProgress{
		Stage: "checking",
		From:  cur,
		To:    latest,
	}
	snap := s.statusLocked()
	s.mu.Unlock()

	go s.runUpdate(rel.TagName)
	return snap, nil
}

func (s *Service) statusLocked() types.UpdateStatus {
	cur := s.currentVersion()
	status := types.UpdateStatus{
		Current:  cur,
		Mode:     s.mode,
		Updating: s.updating,
	}
	if s.progress != nil {
		copied := *s.progress
		status.Progress = &copied
	}
	if !s.checkedAt.IsZero() {
		status.CheckedAt = s.checkedAt.UTC().Format(time.RFC3339)
	}
	if s.updateErr != "" {
		status.Error = s.updateErr
	} else if s.checkErr != "" {
		status.Error = s.checkErr
		status.RateLimited = s.rateLimited
		if !s.retryAt.IsZero() {
			status.RetryAt = s.retryAt.UTC().Format(time.RFC3339)
		}
	}

	if s.release != nil {
		latest := normalizeSemver(s.release.TagName)
		if latest == "" {
			latest = s.release.TagName
		}
		status.Latest = latest
		status.URL = s.release.HTMLURL
		status.Notes = s.release.Notes
		if !s.release.PublishedAt.IsZero() {
			status.PublishedAt = s.release.PublishedAt.UTC().Format(time.RFC3339)
		}
		status.Available = semver.IsValid(cur) && semver.IsValid(latest) && semver.Compare(latest, cur) > 0
	} else {
		status.URL = s.releaseRepo + "/releases/latest"
	}
	return status
}

func (s *Service) setProgress(stage, method string, bytesDone, bytesTotal int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.progress == nil {
		s.progress = &types.UpdateProgress{}
	}
	s.progress.Stage = stage
	if method != "" {
		s.progress.Method = method
	}
	s.progress.BytesDone = bytesDone
	s.progress.BytesTotal = bytesTotal
}

func (s *Service) addBytesDone(n int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.progress != nil {
		s.progress.BytesDone += n
	}
}

func (s *Service) failUpdate(err error) {
	err = redactURLError(err)
	log.Printf("[WARN] self-update failed: %v", err)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.updating = false
	s.updateErr = err.Error()
	if s.progress == nil {
		s.progress = &types.UpdateProgress{}
	}
	s.progress.Stage = "failed"
}

func (s *Service) runUpdate(targetTag string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	targetKey := runtime.GOOS + "-" + runtime.GOARCH
	archiveName := fmt.Sprintf("app-hub-%s.tar.gz", targetKey)
	innerBinary := "app-hub"
	if runtime.GOOS == "windows" {
		archiveName = fmt.Sprintf("app-hub-%s.zip", targetKey)
		innerBinary = "app-hub.exe"
	}

	manifest, err := s.fetchManifest(ctx, targetTag)
	if err != nil {
		log.Printf("[WARN] failed to fetch %s for %s, falling back to full archive: %v", ManifestAssetName, targetTag, err)
	}

	var targetAssets types.UpdateTargetAssets
	manifestMatches := false
	if manifest != nil {
		if manifest.Tag != targetTag {
			log.Printf("[WARN] update manifest tag mismatch (got %q, expected %q), ignoring manifest", manifest.Tag, targetTag)
		} else if t, ok := manifest.Targets[targetKey]; ok {
			targetAssets = t
			manifestMatches = true
		} else {
			log.Printf("[WARN] update manifest has no entry for target %s, falling back to full archive", targetKey)
		}
	}

	var newBinary []byte
	if manifestMatches && targetAssets.Full.SHA256 != "" {
		curNorm := s.currentVersion()
		if delta, ok := targetAssets.Deltas[curNorm]; ok {
			rebuilt, derr := s.tryDelta(ctx, targetTag, delta, targetAssets.Full.SHA256)
			if derr != nil {
				log.Printf("[WARN] delta update failed for %s -> %s, falling back to full archive: %v", curNorm, targetTag, derr)
			} else {
				newBinary = rebuilt
			}
		}
	}

	if newBinary == nil {
		var expectedArchiveSize int64
		var expectedArchiveSHA256 string
		var expectedBinSHA256 string
		if manifestMatches {
			expectedArchiveSize = targetAssets.Full.ArchiveSize
			expectedArchiveSHA256 = targetAssets.Full.ArchiveSHA256
			expectedBinSHA256 = targetAssets.Full.SHA256
		}

		s.setProgress("downloading", "full", 0, expectedArchiveSize)
		archiveURL := s.releaseDownloadURL(targetTag, archiveName)
		archiveBytes, dlErr := s.downloadWithProgress(ctx, archiveURL, MaxDownloadBytes)
		if dlErr != nil {
			s.failUpdate(fmt.Errorf("download full archive %s: %w", archiveName, dlErr))
			return
		}

		if expectedArchiveSHA256 != "" {
			if !strings.EqualFold(sha256Hex(archiveBytes), expectedArchiveSHA256) {
				s.failUpdate(fmt.Errorf("archive %s sha256 mismatch", archiveName))
				return
			}
		} else if sum, ok, sumErr := s.fetchArchiveChecksum(ctx, targetTag, archiveName); sumErr != nil {
			log.Printf("[WARN] failed to fetch SHA256SUMS.txt for %s: %v", targetTag, sumErr)
		} else if ok && !strings.EqualFold(sha256Hex(archiveBytes), sum) {
			s.failUpdate(fmt.Errorf("archive %s sha256 mismatch against SHA256SUMS.txt", archiveName))
			return
		}

		s.setProgress("extracting", "full", int64(len(archiveBytes)), int64(len(archiveBytes)))
		extracted, extErr := extractExecutable(archiveBytes, archiveName, innerBinary, MaxDownloadBytes)
		if extErr != nil {
			s.failUpdate(fmt.Errorf("extract %s from %s: %w", innerBinary, archiveName, extErr))
			return
		}

		s.setProgress("verifying", "full", int64(len(extracted)), int64(len(extracted)))
		if expectedBinSHA256 != "" && !strings.EqualFold(sha256Hex(extracted), expectedBinSHA256) {
			s.failUpdate(fmt.Errorf("extracted binary sha256 mismatch"))
			return
		}
		newBinary = extracted
	}

	s.setProgress("replacing", "", int64(len(newBinary)), int64(len(newBinary)))
	if err := ReplaceExecutable(s.execPath, newBinary); err != nil {
		s.failUpdate(fmt.Errorf("replace executable: %w", err))
		return
	}

	s.setProgress("restarting", "", int64(len(newBinary)), int64(len(newBinary)))
	if s.restartDelay > 0 {
		time.Sleep(s.restartDelay)
	}
	if s.opts.OnRestart != nil {
		s.opts.OnRestart()
	}
}

func (s *Service) tryDelta(ctx context.Context, targetTag string, delta types.UpdateDeltaAsset, expectedFullSHA256 string) ([]byte, error) {
	if delta.File == "" || delta.FromSHA256 == "" || delta.SHA256 == "" {
		return nil, errors.New("incomplete delta metadata in manifest")
	}
	if strings.Contains(delta.File, "..") || strings.HasPrefix(delta.File, "/") || strings.HasPrefix(delta.File, "\\") {
		return nil, fmt.Errorf("unsafe delta filename %q", delta.File)
	}

	resolved := s.execPath
	if evaluated, err := filepath.EvalSymlinks(s.execPath); err == nil {
		resolved = evaluated
	}
	oldData, err := os.ReadFile(resolved)
	if err != nil {
		return nil, fmt.Errorf("read current executable %s: %w", resolved, err)
	}
	if !strings.EqualFold(sha256Hex(oldData), delta.FromSHA256) {
		return nil, errors.New("current executable sha256 does not match delta baseline")
	}

	s.setProgress("downloading", "delta", 0, delta.Size)
	patchURL := s.releaseDownloadURL(targetTag, delta.File)
	patchBytes, err := s.downloadWithProgress(ctx, patchURL, MaxDownloadBytes)
	if err != nil {
		return nil, fmt.Errorf("download delta patch %s: %w", delta.File, err)
	}
	if !strings.EqualFold(sha256Hex(patchBytes), delta.SHA256) {
		return nil, errors.New("downloaded delta patch sha256 mismatch")
	}

	s.setProgress("patching", "delta", int64(len(patchBytes)), int64(len(patchBytes)))
	rebuilt, err := bindelta.Apply(oldData, patchBytes)
	if err != nil {
		return nil, fmt.Errorf("apply binary delta: %w", err)
	}

	s.setProgress("verifying", "delta", int64(len(rebuilt)), int64(len(rebuilt)))
	if !strings.EqualFold(sha256Hex(rebuilt), expectedFullSHA256) {
		return nil, errors.New("rebuilt binary sha256 mismatch")
	}
	return rebuilt, nil
}

func (s *Service) newHTTPClients() (client *http.Client, noRedirect *http.Client, cleanup func()) {
	if s.opts.HTTPClient != nil {
		base := *s.opts.HTTPClient
		nr := *s.opts.HTTPClient
		nr.CheckRedirect = func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}
		return &base, &nr, func() {}
	}

	transport := &http.Transport{
		Proxy: func(req *http.Request) (*url.URL, error) {
			if req == nil {
				return nil, nil
			}
			proxyURL, err := resolveProxy(req.URL)
			if err != nil {
				log.Printf("[WARN] proxy resolution failed for %s: %v", req.URL.Host, err)
				return nil, err
			}
			return proxyURL, nil
		},
		DialContext: (&net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:        10,
		IdleConnTimeout:     60 * time.Second,
		TLSHandshakeTimeout: 10 * time.Second,
	}
	client = &http.Client{Transport: transport}
	noRedirect = &http.Client{
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return client, noRedirect, transport.CloseIdleConnections
}

func (s *Service) doRequest(ctx context.Context, client *http.Client, method, address, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, address, nil)
	if err != nil {
		return nil, err
	}
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	req.Header.Set("User-Agent", "app-hub-updater")
	return client.Do(req)
}

func (s *Service) fetchRelease(ctx context.Context) (*releaseInfo, bool, time.Time, error) {
	fetchCtx, cancel := context.WithTimeout(ctx, CheckTimeout)
	defer cancel()

	client, noRedirect, cleanup := s.newHTTPClients()
	defer cleanup()

	tag, htmlURL, err := s.fetchLatestTag(fetchCtx, noRedirect)
	var notes string
	var publishedAt time.Time
	if err == nil {
		notes, publishedAt, err = s.fetchReleaseNotes(fetchCtx, client, tag)
	}
	if err != nil {
		now := s.now()
		retryAt := now.Add(RetryInterval).UTC()
		if errors.Is(fetchCtx.Err(), context.DeadlineExceeded) {
			return nil, false, retryAt, fmt.Errorf("release check timed out after %s", CheckTimeout)
		}
		var statusErr *httpStatusError
		if errors.As(err, &statusErr) && statusErr.rateLimited {
			if !statusErr.retryAt.IsZero() && statusErr.retryAt.After(now) {
				retryAt = statusErr.retryAt
			}
			return nil, true, retryAt, err
		}
		return nil, false, retryAt, redactURLError(err)
	}

	return &releaseInfo{
		TagName:     tag,
		HTMLURL:     htmlURL,
		Notes:       notes,
		PublishedAt: publishedAt,
	}, false, time.Time{}, nil
}

func (s *Service) fetchLatestTag(ctx context.Context, client *http.Client) (string, string, error) {
	address := s.releaseRepo + "/releases/latest"
	resp, err := s.doRequest(ctx, client, http.MethodHead, address, "text/html")
	if err != nil {
		return "", "", err
	}
	if resp.StatusCode == http.StatusMethodNotAllowed {
		resp.Body.Close()
		resp, err = s.doRequest(ctx, client, http.MethodGet, address, "text/html")
		if err != nil {
			return "", "", err
		}
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		location := strings.TrimSpace(resp.Header.Get("Location"))
		resolved, parseErr := resp.Request.URL.Parse(location)
		if location == "" || parseErr != nil {
			return "", "", errors.New("latest release redirect missing Location header")
		}
		tag := tagFromReleasePath(resolved.Path)
		if tag == "" {
			return "", "", errors.New("latest release redirect missing tag")
		}
		return tag, resolved.String(), nil
	}

	return "", "", readHTTPStatusError(resp, s.now())
}

func (s *Service) fetchReleaseNotes(ctx context.Context, client *http.Client, tag string) (string, time.Time, error) {
	resp, err := s.doRequest(ctx, client, http.MethodGet, s.releaseRepo+"/releases.atom", "application/atom+xml, application/xml;q=0.9")
	if err != nil {
		return "", time.Time{}, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return "", time.Time{}, nil
	}
	if resp.StatusCode != http.StatusOK {
		return "", time.Time{}, readHTTPStatusError(resp, s.now())
	}

	body, err := readBounded(resp.Body, MaxAtomBytes)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("read releases.atom: %w", err)
	}
	return parseReleaseAtom(body, tag)
}

func (s *Service) fetchManifest(ctx context.Context, targetTag string) (*types.UpdateManifest, error) {
	client, _, cleanup := s.newHTTPClients()
	defer cleanup()

	manifestURL := s.releaseDownloadURL(targetTag, ManifestAssetName)
	resp, err := s.doRequest(ctx, client, http.MethodGet, manifestURL, "application/json")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, readHTTPStatusError(resp, s.now())
	}
	body, err := readBounded(resp.Body, MaxManifestBytes)
	if err != nil {
		return nil, fmt.Errorf("read manifest: %w", err)
	}
	var manifest types.UpdateManifest
	if err := json.Unmarshal(body, &manifest); err != nil {
		return nil, fmt.Errorf("decode manifest: %w", err)
	}
	return &manifest, nil
}

func (s *Service) fetchArchiveChecksum(ctx context.Context, targetTag, archiveName string) (string, bool, error) {
	client, _, cleanup := s.newHTTPClients()
	defer cleanup()

	sumsURL := s.releaseDownloadURL(targetTag, "SHA256SUMS.txt")
	resp, err := s.doRequest(ctx, client, http.MethodGet, sumsURL, "text/plain")
	if err != nil {
		return "", false, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return "", false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return "", false, readHTTPStatusError(resp, s.now())
	}
	body, err := readBounded(resp.Body, 1<<20)
	if err != nil {
		return "", false, err
	}
	sum, ok := parseSHA256Sums(string(body), archiveName)
	return sum, ok, nil
}

func (s *Service) downloadWithProgress(ctx context.Context, assetURL string, maxBytes int64) ([]byte, error) {
	client, _, cleanup := s.newHTTPClients()
	defer cleanup()

	resp, err := s.doRequest(ctx, client, http.MethodGet, assetURL, "application/octet-stream")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, readHTTPStatusError(resp, s.now())
	}
	if resp.ContentLength > maxBytes {
		return nil, fmt.Errorf("asset size %d exceeds max allowed %d bytes", resp.ContentLength, maxBytes)
	}
	if resp.ContentLength > 0 {
		s.mu.Lock()
		if s.progress != nil && s.progress.BytesTotal <= 0 {
			s.progress.BytesTotal = resp.ContentLength
		}
		s.mu.Unlock()
	}

	var buf bytes.Buffer
	if resp.ContentLength > 0 && resp.ContentLength <= maxBytes {
		buf.Grow(int(resp.ContentLength))
	}

	limited := io.LimitReader(resp.Body, maxBytes+1)
	chunk := make([]byte, 32*1024)
	for {
		n, readErr := limited.Read(chunk)
		if n > 0 {
			if int64(buf.Len()+n) > maxBytes {
				return nil, fmt.Errorf("download exceeds max allowed %d bytes", maxBytes)
			}
			buf.Write(chunk[:n])
			s.addBytesDone(int64(n))
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			return nil, readErr
		}
	}
	return buf.Bytes(), nil
}

func (s *Service) releaseDownloadURL(tag, asset string) string {
	escapedTag := url.PathEscape(tag)
	parts := strings.Split(strings.TrimLeft(asset, "/"), "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return s.releaseRepo + "/releases/download/" + escapedTag + "/" + strings.Join(parts, "/")
}

func readBounded(r io.Reader, maxBytes int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("response exceeds %d bytes limit", maxBytes)
	}
	return data, nil
}

func readHTTPStatusError(resp *http.Response, now time.Time) *httpStatusError {
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	remaining := strings.TrimSpace(resp.Header.Get("X-RateLimit-Remaining"))
	retryAfter := strings.TrimSpace(resp.Header.Get("Retry-After"))
	resetHdr := strings.TrimSpace(resp.Header.Get("X-RateLimit-Reset"))

	rateLimited := resp.StatusCode == http.StatusTooManyRequests ||
		(resp.StatusCode == http.StatusForbidden && (remaining == "0" ||
			retryAfter != "" ||
			resetHdr != "" ||
			strings.Contains(strings.ToLower(string(body)), "rate limit")))

	return &httpStatusError{
		status:      resp.StatusCode,
		rateLimited: rateLimited,
		retryAt:     parseRetryAt(resp.Header, now),
	}
}

func parseRetryAt(header http.Header, now time.Time) time.Time {
	if value := strings.TrimSpace(header.Get("Retry-After")); value != "" {
		if seconds, err := strconv.ParseInt(value, 10, 64); err == nil && seconds > 0 {
			return now.Add(time.Duration(seconds) * time.Second).UTC()
		}
		if parsed, err := http.ParseTime(value); err == nil && parsed.After(now) {
			return parsed.UTC()
		}
	}
	if value := strings.TrimSpace(header.Get("X-RateLimit-Reset")); value != "" {
		if unix, err := strconv.ParseInt(value, 10, 64); err == nil && unix > 0 {
			if parsed := time.Unix(unix, 0).UTC(); parsed.After(now) {
				return parsed
			}
		}
	}
	return time.Time{}
}

func tagFromReleasePath(rawPath string) string {
	const marker = "/releases/tag/"
	idx := strings.Index(rawPath, marker)
	if idx < 0 {
		return ""
	}
	rest := strings.Trim(rawPath[idx+len(marker):], "/")
	if rest == "" || strings.Contains(rest, "/") {
		return ""
	}
	unescaped, err := url.PathUnescape(rest)
	if err != nil {
		return rest
	}
	return strings.TrimSpace(unescaped)
}

type atomFeed struct {
	Entries []atomEntry `xml:"entry"`
}

type atomEntry struct {
	ID      string     `xml:"id"`
	Updated string     `xml:"updated"`
	Links   []atomLink `xml:"link"`
	Content string     `xml:"content"`
}

type atomLink struct {
	Href string `xml:"href,attr"`
}

func parseReleaseAtom(data []byte, tag string) (string, time.Time, error) {
	var feed atomFeed
	if err := xml.Unmarshal(data, &feed); err != nil {
		return "", time.Time{}, err
	}
	for _, entry := range feed.Entries {
		if !atomEntryMatchesTag(entry, tag) {
			continue
		}
		var publishedAt time.Time
		if ts := strings.TrimSpace(entry.Updated); ts != "" {
			if parsed, err := time.Parse(time.RFC3339, ts); err == nil {
				publishedAt = parsed.UTC()
			}
		}
		return sanitizeReleaseNotes(entry.Content), publishedAt, nil
	}
	return "", time.Time{}, nil
}

func atomEntryMatchesTag(entry atomEntry, tag string) bool {
	for _, link := range entry.Links {
		if parsed, err := url.Parse(strings.TrimSpace(link.Href)); err == nil && tagFromReleasePath(parsed.Path) == tag {
			return true
		}
	}
	return strings.HasSuffix(strings.TrimSpace(entry.ID), "/"+tag)
}

var (
	reScriptStyle = regexp.MustCompile(`(?is)<(script|style)\b[^>]*>.*?</(script|style)>`)
	reListItem    = regexp.MustCompile(`(?i)<li\b[^>]*>`)
	reBreakTag    = regexp.MustCompile(`(?i)<br\s*/?>|</(?:p|div|li|h[1-6]|tr|blockquote|pre|ul|ol)>`)
	reAnyTag      = regexp.MustCompile(`<[^>]+>`)
	reMultiBlank  = regexp.MustCompile(`\n{3,}`)
)

func sanitizeReleaseNotes(rawHTML string) string {
	s := reScriptStyle.ReplaceAllString(rawHTML, "")
	s = reListItem.ReplaceAllString(s, "- ")
	s = reBreakTag.ReplaceAllString(s, "\n")
	s = reAnyTag.ReplaceAllString(s, "")
	s = html.UnescapeString(s)
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")

	lines := strings.Split(s, "\n")
	for i, line := range lines {
		lines[i] = strings.TrimRight(line, " \t")
	}
	s = strings.Join(lines, "\n")
	s = reMultiBlank.ReplaceAllString(s, "\n\n")
	return strings.TrimSpace(s)
}

func parseSHA256Sums(content, filename string) (string, bool) {
	for _, rawLine := range strings.Split(content, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		sum := fields[0]
		name := strings.TrimPrefix(fields[len(fields)-1], "*")
		if path.Base(name) == filename || name == filename {
			return sum, true
		}
	}
	return "", false
}

func extractExecutable(archive []byte, archiveName, binaryName string, maxBytes int64) ([]byte, error) {
	if strings.HasSuffix(archiveName, ".zip") {
		zr, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
		if err != nil {
			return nil, fmt.Errorf("open zip: %w", err)
		}
		for _, f := range zr.File {
			if f.FileInfo().IsDir() || path.Base(f.Name) != binaryName {
				continue
			}
			if f.UncompressedSize64 > uint64(maxBytes) {
				return nil, fmt.Errorf("zip entry %s exceeds %d bytes", f.Name, maxBytes)
			}
			rc, err := f.Open()
			if err != nil {
				return nil, err
			}
			data, err := readBounded(rc, maxBytes)
			_ = rc.Close()
			if err != nil {
				return nil, err
			}
			return data, nil
		}
		return nil, fmt.Errorf("%s not found in zip archive", binaryName)
	}

	gzr, err := gzip.NewReader(bytes.NewReader(archive))
	if err != nil {
		return nil, fmt.Errorf("open gzip: %w", err)
	}
	defer gzr.Close()

	tr := tar.NewReader(gzr)
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			return nil, fmt.Errorf("%s not found in tar.gz archive", binaryName)
		}
		if err != nil {
			return nil, fmt.Errorf("read tar entry: %w", err)
		}
		if hdr.Typeflag == tar.TypeReg && path.Base(hdr.Name) == binaryName {
			if hdr.Size > maxBytes {
				return nil, fmt.Errorf("tar entry %s exceeds %d bytes", hdr.Name, maxBytes)
			}
			return readBounded(tr, maxBytes)
		}
	}
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
