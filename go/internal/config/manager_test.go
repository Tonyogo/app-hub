package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/Tonyogo/app-hub/go/internal/storage"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

func TestConfigPreservesLegacyKeysAndSyncsEffort(t *testing.T) {
	dir := t.TempDir()
	kv, err := storage.NewKVStore(dir)
	if err != nil {
		t.Fatalf("NewKVStore: %v", err)
	}

	legacySeed := `{
  "proxyUrl": "http://127.0.0.1:7890",
  "ephemeralUserMessages": true,
  "effortLevel": "medium",
  "enableGoogleSearchGrounding": true
}`
	if err := kv.Put(storage.RuntimeConfigKVKey, []byte(legacySeed)); err != nil {
		t.Fatalf("seed Put: %v", err)
	}

	mgr, err := NewManager(kv, EnvVars{}, nil, nil)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	cfg, err := mgr.GetConfig()
	if err != nil {
		t.Fatalf("GetConfig: %v", err)
	}
	if cfg.EffortLevel != types.EffortMedium {
		t.Fatalf("expected medium, got %s", cfg.EffortLevel)
	}

	// Update effortLevel to high and verify modelMappings syncs AND legacy fields remain on disk
	updated, err := mgr.UpdateConfig(map[string]json.RawMessage{
		"effortLevel": json.RawMessage(`"high"`),
	}, false)
	if err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}
	if updated.EffortLevel != types.EffortHigh {
		t.Fatalf("expected high, got %s", updated.EffortLevel)
	}
	if updated.ModelMappings["gemini-pro-latest"] != "gemini-4-argon-high" {
		t.Fatalf("expected high effort mapping synced, got %v", updated.ModelMappings["gemini-pro-latest"])
	}

	// Update modelMappings while on high and verify effortModelMappings.high syncs
	updated2, err := mgr.UpdateConfig(map[string]json.RawMessage{
		"modelMappings": json.RawMessage(`{"gemini-pro-latest":"custom-pro"}`),
	}, false)
	if err != nil {
		t.Fatalf("UpdateConfig modelMappings: %v", err)
	}
	if updated2.EffortModelMappings[types.EffortHigh]["gemini-pro-latest"] != "custom-pro" {
		t.Fatalf("expected effortModelMappings.high synced, got %v", updated2.EffortModelMappings[types.EffortHigh])
	}

	raw, ok, err := kv.Get(storage.RuntimeConfigKVKey)
	if err != nil || !ok {
		t.Fatalf("read config.json: ok=%v err=%v", ok, err)
	}
	var diskMap map[string]any
	if err := json.Unmarshal(raw, &diskMap); err != nil {
		t.Fatalf("unmarshal config.json: %v", err)
	}
	if diskMap["proxyUrl"] != "http://127.0.0.1:7890" || diskMap["ephemeralUserMessages"] != true || diskMap["enableGoogleSearchGrounding"] != true {
		t.Fatalf("legacy keys lost in config.json: %+v", diskMap)
	}

	// Reset to env removes config.json
	resetCfg, err := mgr.UpdateConfig(nil, true)
	if err != nil {
		t.Fatalf("resetToEnv: %v", err)
	}
	if resetCfg.EffortLevel != types.EffortMedium {
		t.Fatalf("expected reset effortLevel=medium, got %s", resetCfg.EffortLevel)
	}
	if _, err := os.Stat(filepath.Join(dir, "config.json")); !os.IsNotExist(err) {
		t.Fatalf("expected config.json deleted on reset")
	}
}

func TestParseUpstreamServersWithFragments(t *testing.T) {
	servers := ParseUpstreamServers(
		"api.example.com/v1/#weight=5&name=Primary%20Node&keys=k1|k2&type=proxy,https://b.example.com#disabled&weight=2",
		nil,
	)
	if len(servers) != 2 {
		t.Fatalf("expected 2 servers, got %d", len(servers))
	}
	if servers[0].URL != "https://api.example.com/v1" || servers[0].Weight != 5 || servers[0].Name != "Primary Node" || servers[0].Type != types.UpstreamTypeProxy || !servers[0].Enabled {
		t.Fatalf("unexpected server[0]: %+v", servers[0])
	}
	if len(servers[0].APIKeys) != 2 || servers[0].APIKeys[0] != "k1" || servers[0].APIKeys[1] != "k2" {
		t.Fatalf("unexpected apiKeys: %+v", servers[0].APIKeys)
	}
	if servers[1].Enabled != false || servers[1].Weight != 2 {
		t.Fatalf("unexpected server[1]: %+v", servers[1])
	}
}
