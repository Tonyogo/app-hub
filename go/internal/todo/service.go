package todo

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/storage"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

const (
	KVTodosKey        = "admin_todos"
	MaxStoredTodos    = 200
	MaxTodoTextLength = 500
)

var (
	ErrEmptyTodoText = errors.New("Todo text cannot be empty")
	ErrTodoTooLong   = fmt.Errorf("Todo text must be %d characters or fewer", MaxTodoTextLength)
	ErrTodoLimit     = fmt.Errorf("Todo limit reached (%d). Clear completed items or delete old todos first.", MaxStoredTodos)
)

func ValidateTodoText(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", ErrEmptyTodoText
	}
	if len([]rune(trimmed)) > MaxTodoTextLength && len(trimmed) > MaxTodoTextLength {
		return "", ErrTodoTooLong
	}
	return trimmed, nil
}

func SortTodos(items []types.TodoItem) []types.TodoItem {
	out := make([]types.TodoItem, len(items))
	copy(out, items)
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Completed != b.Completed {
			return !a.Completed && b.Completed
		}
		if !a.Completed {
			if b.CreatedAt != a.CreatedAt {
				return b.CreatedAt < a.CreatedAt
			}
		} else {
			aTime := a.CreatedAt
			if a.CompletedAt != nil {
				aTime = *a.CompletedAt
			}
			bTime := b.CreatedAt
			if b.CompletedAt != nil {
				bTime = *b.CompletedAt
			}
			if bTime != aTime {
				return bTime < aTime
			}
		}
		return strings.Compare(b.ID, a.ID) < 0
	})
	return out
}

func normalizeTodoItem(raw any) (types.TodoItem, bool) {
	rec, ok := raw.(map[string]any)
	if !ok || rec == nil {
		return types.TodoItem{}, false
	}
	idRaw, ok := rec["id"].(string)
	if !ok {
		return types.TodoItem{}, false
	}
	id := strings.TrimSpace(idRaw)
	if id == "" {
		return types.TodoItem{}, false
	}

	textRaw, ok := rec["text"].(string)
	if !ok {
		return types.TodoItem{}, false
	}
	text := strings.TrimSpace(textRaw)
	if text == "" {
		return types.TodoItem{}, false
	}
	if len(text) > MaxTodoTextLength {
		text = text[:MaxTodoTextLength]
	}

	completed, ok := rec["completed"].(bool)
	if !ok {
		return types.TodoItem{}, false
	}

	createdFloat, ok := rec["createdAt"].(float64)
	if !ok || math.IsNaN(createdFloat) || math.IsInf(createdFloat, 0) {
		return types.TodoItem{}, false
	}

	var completedAt *int64
	if caFloat, ok := rec["completedAt"].(float64); ok && !math.IsNaN(caFloat) && !math.IsInf(caFloat, 0) {
		v := int64(caFloat)
		completedAt = &v
	}

	return types.TodoItem{
		ID:          id,
		Text:        text,
		Completed:   completed,
		CreatedAt:   int64(createdFloat),
		CompletedAt: completedAt,
	}, true
}

func NormalizeTodoList(raw any) []types.TodoItem {
	arr, ok := raw.([]any)
	if !ok {
		return []types.TodoItem{}
	}
	byID := make(map[string]types.TodoItem)
	order := make([]string, 0, len(arr))
	for _, entry := range arr {
		if item, valid := normalizeTodoItem(entry); valid {
			if _, exists := byID[item.ID]; !exists {
				order = append(order, item.ID)
			}
			byID[item.ID] = item
		}
	}
	list := make([]types.TodoItem, 0, len(byID))
	for _, id := range order {
		list = append(list, byID[id])
	}
	return SortTodos(list)
}

type Service struct {
	kv          *storage.KVStore
	mu          sync.Mutex
	memoryStore []types.TodoItem
}

func NewService(kv *storage.KVStore) *Service {
	return &Service{kv: kv}
}

func (s *Service) loadLocked() ([]types.TodoItem, error) {
	if s.kv == nil {
		return SortTodos(s.memoryStore), nil
	}
	raw, found, err := s.kv.Get(KVTodosKey)
	if err != nil {
		return nil, err
	}
	if !found || len(raw) == 0 {
		return []types.TodoItem{}, nil
	}
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return []types.TodoItem{}, nil
	}
	return NormalizeTodoList(parsed), nil
}

func (s *Service) saveLocked(items []types.TodoItem) ([]types.TodoItem, error) {
	sorted := SortTodos(items)
	if s.kv == nil {
		s.memoryStore = sorted
		return sorted, nil
	}
	encoded, err := types.MarshalJSONNoEscape(sorted)
	if err != nil {
		return nil, err
	}
	if err := s.kv.Put(KVTodosKey, encoded); err != nil {
		return nil, err
	}
	return sorted, nil
}

func (s *Service) List() ([]types.TodoItem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadLocked()
}

func (s *Service) Create(rawText string, nowMs int64) (types.TodoItem, []types.TodoItem, error) {
	text, err := ValidateTodoText(rawText)
	if err != nil {
		return types.TodoItem{}, nil, err
	}
	if nowMs <= 0 {
		nowMs = time.Now().UnixMilli()
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	current, err := s.loadLocked()
	if err != nil {
		return types.TodoItem{}, nil, err
	}
	if len(current) >= MaxStoredTodos {
		return types.TodoItem{}, nil, ErrTodoLimit
	}

	var randSuffix [3]byte
	_, _ = rand.Read(randSuffix[:])
	item := types.TodoItem{
		ID:        fmt.Sprintf("todo-%d-%s", nowMs, hex.EncodeToString(randSuffix[:])),
		Text:      text,
		Completed: false,
		CreatedAt: nowMs,
	}

	next := make([]types.TodoItem, 0, len(current)+1)
	next = append(next, item)
	next = append(next, current...)

	todos, err := s.saveLocked(next)
	if err != nil {
		return types.TodoItem{}, nil, err
	}
	return item, todos, nil
}

func (s *Service) Toggle(id string, completed *bool, nowMs int64) (*types.TodoItem, []types.TodoItem, error) {
	if nowMs <= 0 {
		nowMs = time.Now().UnixMilli()
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	current, err := s.loadLocked()
	if err != nil {
		return nil, nil, err
	}

	idx := -1
	for i := range current {
		if current[i].ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return nil, current, nil
	}

	existing := current[idx]
	nextCompleted := !existing.Completed
	if completed != nil {
		nextCompleted = *completed
	}

	updated := types.TodoItem{
		ID:        existing.ID,
		Text:      existing.Text,
		Completed: nextCompleted,
		CreatedAt: existing.CreatedAt,
	}
	if nextCompleted {
		if existing.Completed && existing.CompletedAt != nil {
			v := *existing.CompletedAt
			updated.CompletedAt = &v
		} else {
			v := nowMs
			updated.CompletedAt = &v
		}
	}

	current[idx] = updated
	todos, err := s.saveLocked(current)
	if err != nil {
		return nil, nil, err
	}
	return &updated, todos, nil
}

func (s *Service) Remove(id string) (bool, []types.TodoItem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	current, err := s.loadLocked()
	if err != nil {
		return false, nil, err
	}

	next := make([]types.TodoItem, 0, len(current))
	deleted := false
	for _, item := range current {
		if item.ID == id {
			deleted = true
			continue
		}
		next = append(next, item)
	}
	if !deleted {
		return false, current, nil
	}

	todos, err := s.saveLocked(next)
	if err != nil {
		return false, nil, err
	}
	return true, todos, nil
}

func (s *Service) ClearCompleted() (int, []types.TodoItem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	current, err := s.loadLocked()
	if err != nil {
		return 0, nil, err
	}

	remaining := make([]types.TodoItem, 0, len(current))
	removed := 0
	for _, item := range current {
		if item.Completed {
			removed++
			continue
		}
		remaining = append(remaining, item)
	}
	if removed == 0 {
		return 0, current, nil
	}

	todos, err := s.saveLocked(remaining)
	if err != nil {
		return 0, nil, err
	}
	return removed, todos, nil
}
