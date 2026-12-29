package storage

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

type LogFS struct {
	rootDir string
	mu      sync.RWMutex
}

func NewLogFS(dataDir string) (*LogFS, error) {
	absRoot, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, err
	}
	return &LogFS{rootDir: absRoot}, nil
}

func (l *LogFS) RootDir() string {
	return l.rootDir
}

func (l *LogFS) resolveSafePath(key string) (string, error) {
	cleanSlash := strings.TrimLeft(filepath.ToSlash(key), "/")
	if cleanSlash == "" {
		return "", errors.New("empty key")
	}
	relPath := filepath.Clean(filepath.FromSlash(cleanSlash))
	if relPath == "." || relPath == ".." || strings.HasPrefix(relPath, ".."+string(filepath.Separator)) || filepath.IsAbs(relPath) {
		return "", fmt.Errorf("invalid key path: %s", key)
	}
	resolved := filepath.Join(l.rootDir, relPath)
	prefix := l.rootDir + string(filepath.Separator)
	if resolved != l.rootDir && !strings.HasPrefix(resolved, prefix) {
		return "", fmt.Errorf("invalid key path outside root: %s", key)
	}
	return resolved, nil
}

func (l *LogFS) Put(key string, data []byte) error {
	target, err := l.resolveSafePath(key)
	if err != nil {
		return err
	}
	l.mu.Lock()
	defer l.mu.Unlock()

	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	return os.WriteFile(target, data, 0o644)
}

func (l *LogFS) Open(key string) (io.ReadCloser, error) {
	target, err := l.resolveSafePath(key)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	return f, nil
}

func (l *LogFS) Read(key string) ([]byte, error) {
	target, err := l.resolveSafePath(key)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	return raw, nil
}

func (l *LogFS) ListKeys(prefix string) ([]string, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()

	cleanPrefix := strings.TrimLeft(filepath.ToSlash(prefix), "/")
	startDir := l.rootDir
	if cleanPrefix != "" {
		resolved, err := l.resolveSafePath(cleanPrefix)
		if err != nil {
			return nil, err
		}
		if info, statErr := os.Stat(resolved); statErr == nil && info.IsDir() {
			startDir = resolved
		} else {
			startDir = filepath.Dir(resolved)
		}
	}

	if _, err := os.Stat(startDir); errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}

	var keys []string
	err := filepath.WalkDir(startDir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			if errors.Is(walkErr, os.ErrNotExist) {
				return nil
			}
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(l.rootDir, p)
		if err != nil {
			return err
		}
		relSlash := filepath.ToSlash(rel)
		if strings.HasPrefix(relSlash, cleanPrefix) {
			keys = append(keys, relSlash)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Strings(keys)
	return keys, nil
}

func (l *LogFS) Delete(keys ...string) error {
	l.mu.Lock()
	defer l.mu.Unlock()

	for _, key := range keys {
		target, err := l.resolveSafePath(key)
		if err != nil {
			continue
		}
		if err := os.Remove(target); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		l.pruneEmptyParents(filepath.Dir(target))
	}
	return nil
}

func (l *LogFS) pruneEmptyParents(dir string) {
	logsRoot := filepath.Join(l.rootDir, "logs")
	current := dir
	rootPrefix := l.rootDir + string(filepath.Separator)
	for current != l.rootDir && current != logsRoot && strings.HasPrefix(current, rootPrefix) {
		entries, err := os.ReadDir(current)
		if err != nil || len(entries) > 0 {
			break
		}
		if err := os.Remove(current); err != nil {
			break
		}
		current = filepath.Dir(current)
	}
}

func (l *LogFS) DeletePrefixDirectory(prefix string) (int, error) {
	cleanPrefix := strings.Trim(filepath.ToSlash(prefix), "/")
	if cleanPrefix == "" {
		return 0, nil
	}
	targetDir, err := l.resolveSafePath(cleanPrefix)
	if err != nil {
		return 0, err
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	if _, err := os.Stat(targetDir); errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err := os.RemoveAll(targetDir); err != nil {
		return 0, err
	}
	l.pruneEmptyParents(filepath.Dir(targetDir))
	return 1, nil
}

func (l *LogFS) DeleteLogsBeforeDate(cutoffDate string) (int, error) {
	if cutoffDate == "" {
		return 0, nil
	}
	logsDir := filepath.Join(l.rootDir, "logs")

	l.mu.Lock()
	defer l.mu.Unlock()

	entries, err := os.ReadDir(logsDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, nil
		}
		return 0, err
	}

	deletedDirs := 0
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		if len(name) == 10 && name[4] == '-' && name[7] == '-' && name < cutoffDate {
			if err := os.RemoveAll(filepath.Join(logsDir, name)); err == nil {
				deletedDirs++
			}
		}
	}
	return deletedDirs, nil
}
