package storage

import (
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sync"

	_ "modernc.org/sqlite"
)

var tokenColumns = []string{
	"input_tokens",
	"output_tokens",
	"thoughts_tokens",
	"cached_tokens",
	"total_tokens",
}

type SQLiteDB struct {
	db         *sql.DB
	path       string
	schemaOnce sync.Once
	schemaErr  error
	mu         sync.Mutex
}

func OpenSQLite(sqlitePath string) (*SQLiteDB, error) {
	absPath, err := filepath.Abs(sqlitePath)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		return nil, err
	}

	dsn := buildSQLiteDSN(absPath)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// Single open connection avoids SQLITE_BUSY write contention across goroutines.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, err
	}

	return &SQLiteDB{
		db:   db,
		path: absPath,
	}, nil
}

func buildSQLiteDSN(absPath string) string {
	u := url.URL{
		Scheme: "file",
		Path:   filepath.ToSlash(absPath),
	}
	q := url.Values{}
	q.Add("_pragma", "journal_mode(WAL)")
	q.Add("_pragma", "synchronous(NORMAL)")
	q.Add("_pragma", "busy_timeout(5000)")
	u.RawQuery = q.Encode()
	return u.String()
}

func (s *SQLiteDB) DB() *sql.DB {
	return s.db
}

func (s *SQLiteDB) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *SQLiteDB) EnsureSchema() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.schemaOnce.Do(func() {
		s.schemaErr = s.migrateSchema()
	})
	return s.schemaErr
}

func (s *SQLiteDB) migrateSchema() error {
	rows, err := s.db.Query("PRAGMA table_info(request_logs)")
	existingCols := make(map[string]bool)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var cid int
			var name string
			var colType string
			var notNull int
			var dflt sql.NullString
			var pk int
			if scanErr := rows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); scanErr == nil {
				existingCols[name] = true
			}
		}
		if rowsErr := rows.Err(); rowsErr != nil {
			return rowsErr
		}
	}

	if len(existingCols) > 0 && !existingCols["r2_key"] {
		if _, err := s.db.Exec("DROP TABLE IF EXISTS request_logs"); err != nil {
			return err
		}
		existingCols = make(map[string]bool)
	}

	const createTableSQL = `CREATE TABLE IF NOT EXISTS request_logs (
		id TEXT PRIMARY KEY,
		timestamp TEXT NOT NULL,
		date TEXT NOT NULL,
		hour TEXT NOT NULL,
		filename TEXT NOT NULL,
		r2_key TEXT NOT NULL,
		protocol TEXT NOT NULL DEFAULT 'claude',
		req_path TEXT,
		method TEXT NOT NULL DEFAULT 'POST',
		status INTEGER NOT NULL,
		duration_ms INTEGER,
		original_model TEXT,
		target_model TEXT,
		is_stream INTEGER NOT NULL DEFAULT 0,
		client_key_masked TEXT,
		server_index INTEGER,
		server_name TEXT,
		req_size INTEGER DEFAULT 0,
		res_size INTEGER DEFAULT 0,
		input_tokens INTEGER,
		output_tokens INTEGER,
		thoughts_tokens INTEGER,
		cached_tokens INTEGER,
		total_tokens INTEGER
	)`

	const createIdxDateHourSQL = `CREATE INDEX IF NOT EXISTS idx_request_logs_date_hour_ts ON request_logs(date DESC, hour DESC, timestamp DESC)`
	const createIdxLookupSQL = `CREATE UNIQUE INDEX IF NOT EXISTS idx_request_logs_lookup ON request_logs(date, hour, filename)`

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = tx.Rollback()
		}
	}()

	if _, err = tx.Exec(createTableSQL); err != nil {
		return err
	}

	if len(existingCols) > 0 && existingCols["r2_key"] {
		for _, col := range tokenColumns {
			if !existingCols[col] {
				if _, err = tx.Exec(fmt.Sprintf("ALTER TABLE request_logs ADD COLUMN %s INTEGER", col)); err != nil {
					return err
				}
			}
		}
	}

	if _, err = tx.Exec(createIdxDateHourSQL); err != nil {
		return err
	}
	if _, err = tx.Exec(createIdxLookupSQL); err != nil {
		return err
	}

	err = tx.Commit()
	return err
}
