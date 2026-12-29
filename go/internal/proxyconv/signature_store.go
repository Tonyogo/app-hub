package proxyconv

import (
	"container/list"
	"sort"
	"strings"
	"sync"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

const defaultThoughtSignatureMaxEntries = 4096

type signatureEntry struct {
	key   string
	value string
}

// ThoughtSignatureStore caches tool_use thought signatures using canonicalized tool args as an LRU cache.
type ThoughtSignatureStore struct {
	mu         sync.Mutex
	maxEntries int
	entries    map[string]*list.Element
	order      *list.List
}

func NewThoughtSignatureStore(maxEntries int) *ThoughtSignatureStore {
	if maxEntries <= 0 {
		maxEntries = defaultThoughtSignatureMaxEntries
	}
	return &ThoughtSignatureStore{
		maxEntries: maxEntries,
		entries:    make(map[string]*list.Element),
		order:      list.New(),
	}
}

var GlobalThoughtSignatureStore = NewThoughtSignatureStore(defaultThoughtSignatureMaxEntries)

// CanonicalizeJSON serializes arbitrary JSON values with sorted object keys.
func CanonicalizeJSON(value any) string {
	if value == nil {
		return "null"
	}
	switch x := value.(type) {
	case []any:
		parts := make([]string, len(x))
		for i, item := range x {
			parts[i] = CanonicalizeJSON(item)
		}
		return "[" + strings.Join(parts, ",") + "]"
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		parts := make([]string, len(keys))
		for i, k := range keys {
			kb, _ := types.MarshalJSONNoEscape(k)
			parts[i] = string(kb) + ":" + CanonicalizeJSON(x[k])
		}
		return "{" + strings.Join(parts, ",") + "}"
	default:
		b, err := types.MarshalJSONNoEscape(value)
		if err != nil {
			return ""
		}
		return string(b)
	}
}

func (s *ThoughtSignatureStore) Remember(id, name string, args any, thoughtSignature string) {
	if thoughtSignature == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	key := id + "\x00" + name + "\x00" + CanonicalizeJSON(args)
	s.setLocked(key, thoughtSignature)
	if id != "" {
		s.setLocked("id:"+id, thoughtSignature)
	}
}

func (s *ThoughtSignatureStore) Restore(id, name string, args any) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := id + "\x00" + name + "\x00" + CanonicalizeJSON(args)
	if el, ok := s.entries[key]; ok {
		val := el.Value.(*signatureEntry).value
		s.order.MoveToFront(el)
		return val
	}
	if id != "" {
		if el, ok := s.entries["id:"+id]; ok {
			val := el.Value.(*signatureEntry).value
			s.order.MoveToFront(el)
			return val
		}
	}
	suffix := "\x00" + name + "\x00" + CanonicalizeJSON(args)
	for el := s.order.Front(); el != nil; el = el.Next() {
		entry := el.Value.(*signatureEntry)
		if strings.HasSuffix(entry.key, suffix) {
			s.order.MoveToFront(el)
			return entry.value
		}
	}
	return ""
}

func (s *ThoughtSignatureStore) Clear() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.entries = make(map[string]*list.Element)
	s.order.Init()
}

func (s *ThoughtSignatureStore) setLocked(key, value string) {
	if el, ok := s.entries[key]; ok {
		el.Value.(*signatureEntry).value = value
		s.order.MoveToFront(el)
		return
	}
	if s.order.Len() >= s.maxEntries {
		back := s.order.Back()
		if back != nil {
			s.order.Remove(back)
			delete(s.entries, back.Value.(*signatureEntry).key)
		}
	}
	el := s.order.PushFront(&signatureEntry{key: key, value: value})
	s.entries[key] = el
}
