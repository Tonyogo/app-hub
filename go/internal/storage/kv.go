package storage

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

const RuntimeConfigKVKey = "runtime_config"

var unsafeKVKeyCharRe = regexp.MustCompile(`[^a-zA-Z0-9._-]`)

type KVStore struct {
	dataDir string
	mu      sync.RWMutex
}

func NewKVStore(dataDir string) (*KVStore, error) {
	absDir, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, err
	}
	return &KVStore{dataDir: absDir}, nil
}

func (s *KVStore) DataDir() string {
	return s.dataDir
}

func (s *KVStore) resolveKeyPath(key string) string {
	if key == RuntimeConfigKVKey {
		return filepath.Join(s.dataDir, "config.json")
	}
	safeKey := unsafeKVKeyCharRe.ReplaceAllString(key, "_")
	return filepath.Join(s.dataDir, "kv", safeKey+".json")
}

func (s *KVStore) Get(key string) ([]byte, bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	filePath := s.resolveKeyPath(key)
	raw, err := os.ReadFile(filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, false, nil
		}
		return nil, false, err
	}
	return raw, true, nil
}

func (s *KVStore) GetRevision(key string) (int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	filePath := s.resolveKeyPath(key)
	info, err := os.Stat(filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, nil
		}
		return 0, err
	}
	return info.ModTime().UnixNano(), nil
}

func (s *KVStore) Put(key string, value []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	payload := value
	if key == RuntimeConfigKVKey {
		var parsed any
		if err := json.Unmarshal(value, &parsed); err == nil {
			if pretty, err := types.MarshalJSONIndentNoEscape(parsed); err == nil {
				payload = pretty
			}
		}
	}

	filePath := s.resolveKeyPath(key)
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		return err
	}

	var randBuf [3]byte
	_, _ = rand.Read(randBuf[:])
	tmpPath := fmt.Sprintf("%s.%d.%d.%s.tmp", filePath, os.Getpid(), time.Now().UnixNano(), hex.EncodeToString(randBuf[:]))

	if err := os.WriteFile(tmpPath, payload, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, filePath); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

func (s *KVStore) Delete(key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	filePath := s.resolveKeyPath(key)
	if err := os.Remove(filePath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func (s *KVStore) List(prefix string) ([]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	var keys []string
	if prefix == "" || strings.HasPrefix(prefix, RuntimeConfigKVKey) || strings.HasPrefix(RuntimeConfigKVKey, prefix) {
		if _, err := os.Stat(filepath.Join(s.dataDir, "config.json")); err == nil {
			keys = append(keys, RuntimeConfigKVKey)
		}
	}

	kvDir := filepath.Join(s.dataDir, "kv")
	entries, err := os.ReadDir(kvDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return keys, nil
		}
		return nil, err
	}

	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		name := strings.TrimSuffix(entry.Name(), ".json")
		if strings.HasPrefix(name, prefix) {
			keys = append(keys, name)
		}
	}
	return keys, nil
}
