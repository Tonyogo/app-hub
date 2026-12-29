package todo

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/Tonyogo/app-hub/go/internal/storage"
)

func TestTodoServiceCRUD(t *testing.T) {
	tmp := t.TempDir()
	kv, err := storage.NewKVStore(tmp)
	if err != nil {
		t.Fatalf("NewKVStore error: %v", err)
	}

	svc := NewService(kv)

	if _, _, err := svc.Create("   ", 100); err != ErrEmptyTodoText {
		t.Fatalf("expected ErrEmptyTodoText, got %v", err)
	}
	if _, _, err := svc.Create(strings.Repeat("x", MaxTodoTextLength+1), 100); err != ErrTodoTooLong {
		t.Fatalf("expected ErrTodoTooLong, got %v", err)
	}

	t1, _, err := svc.Create("First task", 1000)
	if err != nil {
		t.Fatalf("Create t1 error: %v", err)
	}
	t2, list, err := svc.Create("Second task", 2000)
	if err != nil {
		t.Fatalf("Create t2 error: %v", err)
	}
	if len(list) != 2 || list[0].ID != t2.ID {
		t.Fatalf("expected newer item first, got %+v", list)
	}

	compTrue := true
	updated, list, err := svc.Toggle(t2.ID, &compTrue, 3000)
	if err != nil || updated == nil || !updated.Completed {
		t.Fatalf("Toggle error: %v updated=%v", err, updated)
	}
	if list[0].ID != t1.ID || list[1].ID != t2.ID {
		t.Fatalf("expected active item before completed item, got %+v", list)
	}

	// Verify file persisted to data/kv/admin_todos.json
	raw, found, err := kv.Get(KVTodosKey)
	if err != nil || !found || !strings.Contains(string(raw), "Second task") {
		t.Fatalf("expected admin_todos.json persisted, found=%v err=%v", found, err)
	}
	_ = filepath.Join(tmp, "kv", "admin_todos.json")

	removedCount, list, err := svc.ClearCompleted()
	if err != nil || removedCount != 1 || len(list) != 1 {
		t.Fatalf("expected ClearCompleted removed=1, got removed=%d len=%d err=%v", removedCount, len(list), err)
	}

	deleted, list, err := svc.Remove(t1.ID)
	if err != nil || !deleted || len(list) != 0 {
		t.Fatalf("expected Remove deleted=true, got deleted=%v len=%d err=%v", deleted, len(list), err)
	}
}
