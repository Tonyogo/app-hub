// Command bindelta generates AISBSD01 binary delta patches and release update manifests.
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"

	"github.com/Tonyogo/app-hub/internal/bindelta"
	"github.com/Tonyogo/app-hub/internal/types"
)

func main() {
	if err := runCLI(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func runCLI(args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("bindelta", flag.ContinueOnError)
	tag := fs.String("tag", "", "release tag (e.g. v2.2.0)")
	target := fs.String("target", "", "platform target (e.g. darwin-arm64)")
	newPath := fs.String("new", "", "path to new raw executable")
	archivePath := fs.String("archive", "", "optional path to full release archive")
	distDir := fs.String("dist", "", "output directory for delta patches and target manifest")
	mergeDir := fs.String("merge", "", "directory containing update-*.json fragments to merge")

	if err := fs.Parse(args); err != nil {
		return err
	}

	if strings.TrimSpace(*mergeDir) != "" {
		return mergeManifests(strings.TrimSpace(*mergeDir), stdout)
	}

	return generateTargetAssets(
		strings.TrimSpace(*tag),
		strings.TrimSpace(*target),
		strings.TrimSpace(*newPath),
		strings.TrimSpace(*archivePath),
		strings.TrimSpace(*distDir),
		fs.Args(),
		stdout,
	)
}

type oldSpec struct {
	from    string
	oldPath string
}

func generateTargetAssets(tag, target, newPath, archivePath, distDir string, rawSpecs []string, stdout io.Writer) error {
	if tag == "" || target == "" || newPath == "" || distDir == "" {
		return errors.New("required flags: -tag, -target, -new, and -dist (or -merge <dir>)")
	}

	specs := make([]oldSpec, 0, len(rawSpecs))
	seenFrom := make(map[string]struct{}, len(rawSpecs))
	for _, raw := range rawSpecs {
		from, oldPath, ok := strings.Cut(raw, "=")
		from = strings.TrimSpace(from)
		oldPath = strings.TrimSpace(oldPath)
		if !ok || from == "" || oldPath == "" {
			return fmt.Errorf("invalid baseline argument %q: expected <fromTag>=<oldBinaryPath>", raw)
		}
		if _, dup := seenFrom[from]; dup {
			return fmt.Errorf("duplicate baseline tag %q", from)
		}
		seenFrom[from] = struct{}{}
		specs = append(specs, oldSpec{from: from, oldPath: oldPath})
	}

	newData, err := os.ReadFile(newPath)
	if err != nil {
		return fmt.Errorf("read new binary %s: %w", newPath, err)
	}

	if err := os.MkdirAll(distDir, 0o755); err != nil {
		return fmt.Errorf("create dist dir %s: %w", distDir, err)
	}

	full := types.UpdateFullAsset{
		SHA256: sha256Hex(newData),
		Size:   int64(len(newData)),
	}
	if archivePath != "" {
		archiveSHA, archiveSize, err := hashFile(archivePath)
		if err != nil {
			return fmt.Errorf("read archive %s: %w", archivePath, err)
		}
		full.File = filepath.Base(archivePath)
		full.ArchiveSHA256 = archiveSHA
		full.ArchiveSize = archiveSize
	}

	type deltaResult struct {
		from  string
		asset types.UpdateDeltaAsset
		kept  bool
		log   string
		err   error
	}

	results := make([]deltaResult, len(specs))
	if len(specs) > 0 {
		workers := min(len(specs), max(1, runtime.GOMAXPROCS(0)))
		sem := make(chan struct{}, workers)
		var wg sync.WaitGroup
		for i, sp := range specs {
			wg.Add(1)
			go func(idx int, spec oldSpec) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()

				oldData, err := os.ReadFile(spec.oldPath)
				if err != nil {
					results[idx] = deltaResult{err: fmt.Errorf("read old binary %s (%s): %w", spec.oldPath, spec.from, err)}
					return
				}

				patch, err := bindelta.Create(oldData, newData)
				if err != nil {
					results[idx] = deltaResult{err: fmt.Errorf("create delta %s -> %s (%s): %w", spec.from, tag, target, err)}
					return
				}

				rebuilt, err := bindelta.Apply(oldData, patch)
				if err != nil {
					results[idx] = deltaResult{err: fmt.Errorf("verify delta %s -> %s (%s): %w", spec.from, tag, target, err)}
					return
				}
				if !bytes.Equal(rebuilt, newData) {
					results[idx] = deltaResult{err: fmt.Errorf("verify delta %s -> %s (%s): rebuilt binary mismatch", spec.from, tag, target)}
					return
				}

				name := fmt.Sprintf("app-hub-%s-to-%s-%s.bsz", spec.from, tag, target)
				if len(patch) >= len(newData) {
					results[idx] = deltaResult{
						from: spec.from,
						kept: false,
						log:  fmt.Sprintf("skipped %s: patch (%d B) >= full binary (%d B)\n", name, len(patch), len(newData)),
					}
					return
				}

				outPath := filepath.Join(distDir, name)
				if err := os.WriteFile(outPath, patch, 0o644); err != nil {
					results[idx] = deltaResult{err: fmt.Errorf("write patch %s: %w", outPath, err)}
					return
				}

				pct := 0.0
				if len(newData) > 0 {
					pct = float64(len(patch)) * 100 / float64(len(newData))
				}
				results[idx] = deltaResult{
					from: spec.from,
					kept: true,
					asset: types.UpdateDeltaAsset{
						File:       name,
						FromSHA256: sha256Hex(oldData),
						SHA256:     sha256Hex(patch),
						Size:       int64(len(patch)),
					},
					log: fmt.Sprintf("%s: %d -> %d B (%.1f%%)\n", name, len(newData), len(patch), pct),
				}
			}(i, sp)
		}
		wg.Wait()
	}

	var deltas map[string]types.UpdateDeltaAsset
	for _, res := range results {
		if res.err != nil {
			return res.err
		}
		if res.log != "" && stdout != nil {
			_, _ = io.WriteString(stdout, res.log)
		}
		if res.kept {
			if deltas == nil {
				deltas = make(map[string]types.UpdateDeltaAsset)
			}
			deltas[res.from] = res.asset
		}
	}

	manifest := types.UpdateManifest{
		Tag: tag,
		Targets: map[string]types.UpdateTargetAssets{
			target: {
				Full:   full,
				Deltas: deltas,
			},
		},
	}

	encoded, err := types.MarshalJSONIndentNoEscape(manifest)
	if err != nil {
		return fmt.Errorf("marshal target manifest: %w", err)
	}
	encoded = append(encoded, '\n')

	outManifest := filepath.Join(distDir, fmt.Sprintf("update-%s.json", target))
	if err := os.WriteFile(outManifest, encoded, 0o644); err != nil {
		return fmt.Errorf("write %s: %w", outManifest, err)
	}
	return nil
}

func mergeManifests(dir string, stdout io.Writer) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("read directory %s: %w", dir, err)
	}

	var files []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if name == "update-manifest.json" {
			continue
		}
		if strings.HasPrefix(name, "update-") && strings.HasSuffix(name, ".json") {
			files = append(files, name)
		}
	}
	slices.Sort(files)

	if len(files) == 0 {
		return fmt.Errorf("no update-*.json files found in %s", dir)
	}

	merged := types.UpdateManifest{
		Targets: make(map[string]types.UpdateTargetAssets),
	}

	for _, name := range files {
		path := filepath.Join(dir, name)
		raw, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("read %s: %w", path, err)
		}
		var frag types.UpdateManifest
		if err := json.Unmarshal(raw, &frag); err != nil {
			return fmt.Errorf("decode %s: %w", path, err)
		}
		if frag.Tag == "" {
			return fmt.Errorf("fragment %s has empty tag", path)
		}
		if merged.Tag == "" {
			merged.Tag = frag.Tag
		} else if merged.Tag != frag.Tag {
			return fmt.Errorf("tag mismatch in %s: got %q, expected %q", path, frag.Tag, merged.Tag)
		}
		for targetKey, assets := range frag.Targets {
			if _, exists := merged.Targets[targetKey]; exists {
				return fmt.Errorf("duplicate target %q in %s", targetKey, path)
			}
			merged.Targets[targetKey] = assets
		}
	}

	encoded, err := types.MarshalJSONIndentNoEscape(merged)
	if err != nil {
		return fmt.Errorf("marshal merged manifest: %w", err)
	}
	encoded = append(encoded, '\n')

	outPath := filepath.Join(dir, "update-manifest.json")
	if err := os.WriteFile(outPath, encoded, 0o644); err != nil {
		return fmt.Errorf("write %s: %w", outPath, err)
	}
	if stdout != nil {
		_, _ = fmt.Fprintf(stdout, "merged %d target manifest(s) into %s (tag=%s)\n", len(files), outPath, merged.Tag)
	}
	return nil
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func hashFile(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()

	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}
