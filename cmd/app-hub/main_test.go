package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/Tonyogo/app-hub/internal/config"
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

func TestResolveAdminSecretKey(t *testing.T) {
	dotEnv := map[string]string{"ADMIN_SECRET_KEY": "secret-from-dotenv"}
	envMap := map[string]string{"ADMIN_SECRET_KEY": "secret-from-env"}

	if got := resolveAdminSecretKey(envMap, ""); got != "secret-from-env" {
		t.Fatalf("expected env fallback when --key is empty, got %q", got)
	}

	if got := resolveAdminSecretKey(envMap, "   "); got != "secret-from-env" {
		t.Fatalf("expected env fallback when --key is whitespace, got %q", got)
	}

	if got := resolveAdminSecretKey(envMap, "  cli-secret-key  "); got != "cli-secret-key" {
		t.Fatalf("expected trimmed CLI --key override, got %q", got)
	}

	if got := resolveAdminSecretKey(map[string]string{}, ""); got != "" {
		t.Fatalf("expected empty string when neither env nor --key is set, got %q", got)
	}

	envVars, _ := config.LoadEnvVars(dotEnv, map[string]string{"ADMIN_SECRET_KEY": "cli-secret-key"})
	if envVars.AdminSecretKey != "cli-secret-key" {
		t.Fatalf("expected config.LoadEnvVars override to win, got %q", envVars.AdminSecretKey)
	}

	if err := runCLI([]string{"--key", "cli-secret-key", "--version"}); err != nil {
		t.Fatalf("runCLI should accept --key flag alongside --version: %v", err)
	}
}

func TestResolveHost(t *testing.T) {
	if got := resolveHost(map[string]string{}, ""); got != "127.0.0.1" {
		t.Fatalf("expected default loopback host 127.0.0.1, got %q", got)
	}
	if got := resolveHost(map[string]string{"HOST": "0.0.0.0"}, ""); got != "0.0.0.0" {
		t.Fatalf("expected env HOST override, got %q", got)
	}
	if got := resolveHost(map[string]string{"HOST": "127.0.0.1"}, " 0.0.0.0 "); got != "0.0.0.0" {
		t.Fatalf("expected CLI --host override, got %q", got)
	}
}
