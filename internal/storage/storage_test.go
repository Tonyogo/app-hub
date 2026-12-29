package storage

import (
	"database/sql"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestKVStoreAtomicWriteAndRevision(t *testing.T) {
	dir := t.TempDir()
	kv, err := NewKVStore(dir)
	if err != nil {
		t.Fatalf("NewKVStore failed: %v", err)
	}

	if rev, err := kv.GetRevision(RuntimeConfigKVKey); err != nil || rev != 0 {
		t.Fatalf("expected revision 0 before write, got %d (%v)", rev, err)
	}

	if err := kv.Put(RuntimeConfigKVKey, []byte(`{"effortLevel":"high","legacy":"keep"}`)); err != nil {
		t.Fatalf("Put config failed: %v", err)
	}

	cfgPath := filepath.Join(dir, "config.json")
	if _, err := os.Stat(cfgPath); err != nil {
		t.Fatalf("expected config.json at %s: %v", cfgPath, err)
	}

	raw, ok, err := kv.Get(RuntimeConfigKVKey)
	if err != nil || !ok {
		t.Fatalf("Get config failed: ok=%v err=%v", ok, err)
	}
	if string(raw) == "" || raw[0] != '{' {
		t.Fatalf("unexpected config content: %s", string(raw))
	}

	rev, err := kv.GetRevision(RuntimeConfigKVKey)
	if err != nil || rev == 0 {
		t.Fatalf("expected non-zero revision after write, got %d (%v)", rev, err)
	}

	if err := kv.Put("admin_todos", []byte(`[{"id":"t1"}]`)); err != nil {
		t.Fatalf("Put todos failed: %v", err)
	}
	keys, err := kv.List("")
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if len(keys) != 2 {
		t.Fatalf("expected 2 keys, got %v", keys)
	}

	if err := kv.Delete("admin_todos"); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	_, ok, err = kv.Get("admin_todos")
	if err != nil || ok {
		t.Fatalf("expected admin_todos deleted, ok=%v err=%v", ok, err)
	}
}

func TestSQLiteMigrateLegacy19Columns(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "app-hub.sqlite")

	// Seed with exact 19-column schema seen in existing data/app-hub.sqlite
	rawDB, err := sql.Open("sqlite", buildSQLiteDSN(dbPath))
	if err != nil {
		t.Fatalf("open seed db: %v", err)
	}
	_, err = rawDB.Exec(`CREATE TABLE request_logs (
		id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, date TEXT NOT NULL, hour TEXT NOT NULL,
		filename TEXT NOT NULL, r2_key TEXT NOT NULL, protocol TEXT NOT NULL DEFAULT 'claude',
		req_path TEXT, method TEXT NOT NULL DEFAULT 'POST', status INTEGER NOT NULL,
		duration_ms INTEGER, original_model TEXT, target_model TEXT,
		is_stream INTEGER NOT NULL DEFAULT 0, client_key_masked TEXT,
		server_index INTEGER, server_name TEXT, req_size INTEGER DEFAULT 0, res_size INTEGER DEFAULT 0
	)`)
	if err != nil {
		t.Fatalf("seed create table: %v", err)
	}
	_, err = rawDB.Exec(`INSERT INTO request_logs (id, timestamp, date, hour, filename, r2_key, status) VALUES ('id1', '2026-12-01T00:00:00.000Z', '2026-12-01', '08', '0000_id1.json', 'logs/2026-12-01/08/0000_id1.json', 200)`)
	if err != nil {
		t.Fatalf("seed insert: %v", err)
	}
	_ = rawDB.Close()

	sdb, err := OpenSQLite(dbPath)
	if err != nil {
		t.Fatalf("OpenSQLite: %v", err)
	}
	defer sdb.Close()

	if err := sdb.EnsureSchema(); err != nil {
		t.Fatalf("EnsureSchema: %v", err)
	}

	rows, err := sdb.DB().Query("PRAGMA table_info(request_logs)")
	if err != nil {
		t.Fatalf("pragma table_info: %v", err)
	}
	defer rows.Close()

	cols := map[string]bool{}
	for rows.Next() {
		var cid, notNull, pk int
		var name, colType string
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); err != nil {
			t.Fatalf("scan pragma: %v", err)
		}
		cols[name] = true
	}
	for _, want := range []string{"input_tokens", "output_tokens", "thoughts_tokens", "cached_tokens", "total_tokens"} {
		if !cols[want] {
			t.Fatalf("missing migrated column %s", want)
		}
	}

	var count int
	if err := sdb.DB().QueryRow("SELECT COUNT(*) FROM request_logs WHERE id = 'id1'").Scan(&count); err != nil || count != 1 {
		t.Fatalf("existing row lost during migration: count=%d err=%v", count, err)
	}
}

func TestLogFSPathTraversalAndPruning(t *testing.T) {
	dir := t.TempDir()
	lfs, err := NewLogFS(dir)
	if err != nil {
		t.Fatalf("NewLogFS: %v", err)
	}

	if err := lfs.Put("../escape.json", []byte("{}")); err == nil {
		t.Fatalf("expected error on path traversal")
	}

	k1 := "logs/2026-12-01/08/0102_a.json"
	k2 := "logs/2026-12-05/09/0102_b.json"
	if err := lfs.Put(k1, []byte(`{"id":"a"}`)); err != nil {
		t.Fatalf("Put k1: %v", err)
	}
	if err := lfs.Put(k2, []byte(`{"id":"b"}`)); err != nil {
		t.Fatalf("Put k2: %v", err)
	}

	rc, err := lfs.Open(k1)
	if err != nil || rc == nil {
		t.Fatalf("Open k1 failed: %v", err)
	}
	b, _ := io.ReadAll(rc)
	_ = rc.Close()
	if string(b) != `{"id":"a"}` {
		t.Fatalf("unexpected k1 content: %s", string(b))
	}

	deleted, err := lfs.DeleteLogsBeforeDate("2026-12-03")
	if err != nil || deleted != 1 {
		t.Fatalf("DeleteLogsBeforeDate: deleted=%d err=%v", deleted, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "logs", "2026-12-01")); !os.IsNotExist(err) {
		t.Fatalf("expected old date directory removed")
	}

	if err := lfs.Delete(k2); err != nil {
		t.Fatalf("Delete k2: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "logs", "2026-12-05")); !os.IsNotExist(err) {
		t.Fatalf("expected empty parent dirs pruned")
	}
}
