package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestParseDotEnvAndVersionFlag(t *testing.T) {
	tmp := t.TempDir()
	envPath := filepath.Join(tmp, ".env")
	err := os.WriteFile(envPath, []byte(`
# comment line
PORT="9090"
HOST='127.0.0.1'
ADMIN_SECRET_KEY=secret-from-file
`), 0o644)
	if err != nil {
		t.Fatalf("write .env: %v", err)
	}

	t.Setenv("PORT", "9999")
	merged := loadMergedEnv(envPath)
	if merged["HOST"] != "127.0.0.1" {
		t.Fatalf("expected HOST from .env, got %q", merged["HOST"])
	}
	if merged["PORT"] != "9999" {
		t.Fatalf("expected process env PORT to override .env, got %q", merged["PORT"])
	}
	if merged["ADMIN_SECRET_KEY"] != "secret-from-file" {
		t.Fatalf("expected ADMIN_SECRET_KEY from .env, got %q", merged["ADMIN_SECRET_KEY"])
	}

	if err := runCLI([]string{"--version"}); err != nil {
		t.Fatalf("runCLI --version failed: %v", err)
	}
}
