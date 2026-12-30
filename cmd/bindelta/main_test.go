package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Tonyogo/app-hub/internal/bindelta"
	"github.com/Tonyogo/app-hub/internal/types"
)

func testSHA256(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestGenerateTargetAssetsWithArchiveAndDelta(t *testing.T) {
	tmp := t.TempDir()
	distDir := filepath.Join(tmp, "dist")

	oldBin := bytes.Repeat([]byte("app-hub-binary-content-v2.1.0-"), 2048)
	newBin := append([]byte(nil), oldBin...)
	copy(newBin[4096:], []byte("app-hub-binary-content-v2.2.0-patched"))
	newBin = append(newBin, []byte("tail-addition-v2.2.0")...)

	oldPath := filepath.Join(tmp, "old-v2.1.0")
	newPath := filepath.Join(tmp, "new-v2.2.0")
	archivePath := filepath.Join(tmp, "app-hub-darwin-arm64.tar.gz")
	archiveBytes := []byte("fake-tar-gz-archive-payload")

	if err := os.WriteFile(oldPath, oldBin, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newPath, newBin, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(archivePath, archiveBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	var stdout bytes.Buffer
	err := runCLI([]string{
		"-tag", "v2.2.0",
		"-target", "darwin-arm64",
		"-new", newPath,
		"-archive", archivePath,
		"-dist", distDir,
		"v2.1.0=" + oldPath,
	}, &stdout)
	if err != nil {
		t.Fatalf("runCLI failed: %v", err)
	}

	patchName := "app-hub-v2.1.0-to-v2.2.0-darwin-arm64.bsz"
	patchBytes, err := os.ReadFile(filepath.Join(distDir, patchName))
	if err != nil {
		t.Fatalf("read generated patch: %v", err)
	}
	rebuilt, err := bindelta.Apply(oldBin, patchBytes)
	if err != nil {
		t.Fatalf("apply generated patch: %v", err)
	}
	if !bytes.Equal(rebuilt, newBin) {
		t.Fatal("applied patch output does not match new binary")
	}

	fragBytes, err := os.ReadFile(filepath.Join(distDir, "update-darwin-arm64.json"))
	if err != nil {
		t.Fatalf("read target manifest: %v", err)
	}
	var manifest types.UpdateManifest
	if err := json.Unmarshal(fragBytes, &manifest); err != nil {
		t.Fatalf("unmarshal target manifest: %v", err)
	}
	if manifest.Tag != "v2.2.0" {
		t.Fatalf("unexpected tag: got %q, want v2.2.0", manifest.Tag)
	}
	targetAssets, ok := manifest.Targets["darwin-arm64"]
	if !ok {
		t.Fatal("missing darwin-arm64 target in manifest")
	}
	if targetAssets.Full.File != "app-hub-darwin-arm64.tar.gz" ||
		targetAssets.Full.ArchiveSHA256 != testSHA256(archiveBytes) ||
		targetAssets.Full.ArchiveSize != int64(len(archiveBytes)) ||
		targetAssets.Full.SHA256 != testSHA256(newBin) ||
		targetAssets.Full.Size != int64(len(newBin)) {
		t.Fatalf("unexpected Full metadata: %+v", targetAssets.Full)
	}
	delta, ok := targetAssets.Deltas["v2.1.0"]
	if !ok {
		t.Fatal("missing v2.1.0 delta entry")
	}
	if delta.File != patchName ||
		delta.FromSHA256 != testSHA256(oldBin) ||
		delta.SHA256 != testSHA256(patchBytes) ||
		delta.Size != int64(len(patchBytes)) {
		t.Fatalf("unexpected Delta metadata: %+v", delta)
	}
}

func TestSkipsLargerThanNewPatchAndOptionalArchive(t *testing.T) {
	tmp := t.TempDir()
	distDir := filepath.Join(tmp, "dist")

	// Tiny 32-byte binary ensures header + 3 zstd streams is larger than len(newBin).
	oldBin := []byte("old-tiny-binary-0123456789abcdef")
	newBin := []byte("completely-different-new-binary!")

	oldPath := filepath.Join(tmp, "old")
	newPath := filepath.Join(tmp, "new")
	if err := os.WriteFile(oldPath, oldBin, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newPath, newBin, 0o644); err != nil {
		t.Fatal(err)
	}

	var stdout bytes.Buffer
	err := runCLI([]string{
		"-tag", "v2.2.0",
		"-target", "linux-amd64",
		"-new", newPath,
		"-dist", distDir,
		"v2.1.0=" + oldPath,
	}, &stdout)
	if err != nil {
		t.Fatalf("runCLI failed: %v", err)
	}

	patchPath := filepath.Join(distDir, "app-hub-v2.1.0-to-v2.2.0-linux-amd64.bsz")
	if _, err := os.Stat(patchPath); !os.IsNotExist(err) {
		t.Fatalf("expected oversized patch %s not to be written", patchPath)
	}

	fragBytes, err := os.ReadFile(filepath.Join(distDir, "update-linux-amd64.json"))
	if err != nil {
		t.Fatalf("read target manifest: %v", err)
	}
	if strings.Contains(string(fragBytes), `"deltas"`) {
		t.Fatalf("expected deltas field to be omitted when empty, got:\n%s", string(fragBytes))
	}

	var manifest types.UpdateManifest
	if err := json.Unmarshal(fragBytes, &manifest); err != nil {
		t.Fatal(err)
	}
	full := manifest.Targets["linux-amd64"].Full
	if full.File != "" || full.ArchiveSHA256 != "" || full.ArchiveSize != 0 {
		t.Fatalf("expected empty archive fields when -archive is omitted, got %+v", full)
	}
	if full.SHA256 != testSHA256(newBin) || full.Size != int64(len(newBin)) {
		t.Fatalf("unexpected Full raw metadata: %+v", full)
	}
}

func TestMergeManifests(t *testing.T) {
	tmp := t.TempDir()
	distDir := filepath.Join(tmp, "dist")

	oldBin := bytes.Repeat([]byte("merge-test-baseline-"), 1024)
	newBinA := append([]byte(nil), oldBin...)
	newBinA[100] = 'A'
	newBinB := append([]byte(nil), oldBin...)
	newBinB[200] = 'B'

	oldPath := filepath.Join(tmp, "old")
	newAPath := filepath.Join(tmp, "newA")
	newBPath := filepath.Join(tmp, "newB")
	if err := os.WriteFile(oldPath, oldBin, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newAPath, newBinA, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newBPath, newBinB, 0o644); err != nil {
		t.Fatal(err)
	}

	if err := runCLI([]string{
		"-tag", "v2.3.0",
		"-target", "darwin-arm64",
		"-new", newAPath,
		"-dist", distDir,
		"v2.2.0=" + oldPath,
	}, nil); err != nil {
		t.Fatalf("generate darwin-arm64: %v", err)
	}

	if err := runCLI([]string{
		"-tag", "v2.3.0",
		"-target", "windows-amd64",
		"-new", newBPath,
		"-dist", distDir,
	}, nil); err != nil {
		t.Fatalf("generate windows-amd64: %v", err)
	}

	// Place a pre-existing update-manifest.json to verify -merge ignores it.
	if err := os.WriteFile(filepath.Join(distDir, "update-manifest.json"), []byte(`{"tag":"stale"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	var stdout bytes.Buffer
	if err := runCLI([]string{"-merge", distDir}, &stdout); err != nil {
		t.Fatalf("merge failed: %v", err)
	}

	mergedBytes, err := os.ReadFile(filepath.Join(distDir, "update-manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var merged types.UpdateManifest
	if err := json.Unmarshal(mergedBytes, &merged); err != nil {
		t.Fatal(err)
	}
	if merged.Tag != "v2.3.0" {
		t.Fatalf("unexpected merged tag: %q", merged.Tag)
	}
	if len(merged.Targets) != 2 {
		t.Fatalf("expected 2 merged targets, got %d", len(merged.Targets))
	}
	if _, ok := merged.Targets["darwin-arm64"].Deltas["v2.2.0"]; !ok {
		t.Fatal("missing delta in merged darwin-arm64 target")
	}
	if merged.Targets["windows-amd64"].Full.SHA256 != testSHA256(newBinB) {
		t.Fatal("unexpected windows-amd64 full sha256")
	}

	// Verify tag mismatch rejection.
	badFrag := types.UpdateManifest{
		Tag: "v9.9.9",
		Targets: map[string]types.UpdateTargetAssets{
			"linux-arm64": {Full: types.UpdateFullAsset{SHA256: "abc", Size: 1}},
		},
	}
	badBytes, _ := json.Marshal(badFrag)
	if err := os.WriteFile(filepath.Join(distDir, "update-linux-arm64.json"), badBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := runCLI([]string{"-merge", distDir}, nil); err == nil {
		t.Fatal("expected merge to fail on mismatched tag")
	}
}
