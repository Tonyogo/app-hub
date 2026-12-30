package updater

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// ReplaceExecutable atomically replaces targetPath (following symlinks) with newBinary,
// preserving executable permissions and rolling back if the swap rename fails.
func ReplaceExecutable(targetPath string, newBinary []byte) error {
	if strings.TrimSpace(targetPath) == "" {
		return errors.New("target executable path is empty")
	}

	resolved := targetPath
	if evaluated, err := filepath.EvalSymlinks(targetPath); err == nil {
		resolved = evaluated
	}

	mode := os.FileMode(0o755)
	if info, err := os.Stat(resolved); err == nil {
		mode = info.Mode() | 0o100
	} else {
		mode |= 0o100
	}

	dir := filepath.Dir(resolved)
	base := filepath.Base(resolved)
	newPath := filepath.Join(dir, "."+base+".new")
	oldPath := filepath.Join(dir, "."+base+".old")

	f, err := os.OpenFile(newPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return fmt.Errorf("create staged executable %s: %w", newPath, err)
	}

	writeOK := false
	defer func() {
		if !writeOK {
			_ = f.Close()
			_ = os.Remove(newPath)
		}
	}()

	if _, err := f.Write(newBinary); err != nil {
		return fmt.Errorf("write staged executable %s: %w", newPath, err)
	}
	if err := f.Chmod(mode); err != nil {
		return fmt.Errorf("chmod staged executable %s: %w", newPath, err)
	}
	if err := f.Sync(); err != nil {
		return fmt.Errorf("sync staged executable %s: %w", newPath, err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("close staged executable %s: %w", newPath, err)
	}
	writeOK = true

	_ = os.Remove(oldPath)
	if err := os.Rename(resolved, oldPath); err != nil {
		_ = os.Remove(newPath)
		return fmt.Errorf("backup existing executable to %s: %w", oldPath, err)
	}

	if err := os.Rename(newPath, resolved); err != nil {
		if rbErr := os.Rename(oldPath, resolved); rbErr != nil {
			_ = os.Remove(newPath)
			return fmt.Errorf("swap executable failed (%v); rollback also failed (%w)", err, rbErr)
		}
		_ = os.Remove(newPath)
		return fmt.Errorf("swap executable %s -> %s: %w", newPath, resolved, err)
	}

	if err := os.Remove(oldPath); err != nil && !errors.Is(err, fs.ErrNotExist) {
		_ = hideOldExecutable(oldPath)
	}
	return nil
}

// CleanupOldExecutables removes leftover .<base>.old and .<base>.new files next to the resolved binary.
func CleanupOldExecutables(execPath string) error {
	if strings.TrimSpace(execPath) == "" {
		return nil
	}
	resolved := execPath
	if evaluated, err := filepath.EvalSymlinks(execPath); err == nil {
		resolved = evaluated
	}

	dir := filepath.Dir(resolved)
	base := filepath.Base(resolved)
	var errs []error
	for _, candidate := range []string{
		filepath.Join(dir, "."+base+".old"),
		filepath.Join(dir, "."+base+".new"),
	} {
		if err := os.Remove(candidate); err != nil && !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
