package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Tonyogo/app-hub/internal/audit"
	"github.com/Tonyogo/app-hub/internal/config"
	"github.com/Tonyogo/app-hub/internal/favicon"
	"github.com/Tonyogo/app-hub/internal/preprocess"
	"github.com/Tonyogo/app-hub/internal/storage"
	"github.com/Tonyogo/app-hub/internal/todo"
	"github.com/Tonyogo/app-hub/internal/types"
	"github.com/Tonyogo/app-hub/internal/updater"
	"github.com/Tonyogo/app-hub/internal/upstream"
)

func setupTestServer(t *testing.T, upstreamCfg []types.UpstreamServerConfig, extraEnv map[string]string) (*Server, *audit.Recorder, *storage.SQLiteDB, *storage.KVStore) {
	t.Helper()
	tmp := t.TempDir()
	kv, err := storage.NewKVStore(tmp)
	if err != nil {
		t.Fatalf("NewKVStore: %v", err)
	}
	sqlite, err := storage.OpenSQLite(filepath.Join(tmp, "app-hub.sqlite"))
	if err != nil {
		t.Fatalf("OpenSQLite: %v", err)
	}
	t.Cleanup(func() { _ = sqlite.Close() })

	logFS, err := storage.NewLogFS(tmp)
	if err != nil {
		t.Fatalf("NewLogFS: %v", err)
	}

	envMap := map[string]string{
		"ADMIN_SECRET_KEY": "test-secret",
	}
	for k, v := range extraEnv {
		envMap[k] = v
	}
	cfgMgr, err := config.NewManager(kv, config.EnvVars{}, nil, envMap)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	rawServers, _ := types.MarshalJSONNoEscape(upstreamCfg)
	if _, err := cfgMgr.UpdateConfig(map[string]json.RawMessage{
		"upstreamServers": rawServers,
	}, false); err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}

	logger := audit.NewPayloadLogger(sqlite, logFS)
	recorder := audit.NewRecorder(logger)
	srv := NewServer(Dependencies{
		ConfigManager:  cfgMgr,
		UpstreamMgr:    upstream.NewManager(false),
		Preprocessor:   preprocess.NewDirectPreprocessor(false),
		Recorder:       recorder,
		Logger:         logger,
		TodoService:    todo.NewService(kv),
		FaviconService: favicon.NewService(),
		AdminSecretKey: "test-secret",
	})
	return srv, recorder, sqlite, kv
}

func TestGatewayDualProtocolAndAdminE2E(t *testing.T) {
	mockUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/health":
			w.WriteHeader(http.StatusNotFound) // 404 is treated as reachable healthy node in /probe
		case r.URL.Path == "/v1/messages":
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = w.Write([]byte("data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":5}}}\n\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":2}}\n\n"))
		case strings.Contains(r.URL.Path, ":streamGenerateContent"):
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = w.Write([]byte("data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"hi from proxy\"}]}}],\"usageMetadata\":{\"promptTokenCount\":6,\"candidatesTokenCount\":3}}\n\n"))
		case r.URL.Path == "/v1beta/models" && r.Method == http.MethodGet:
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"models":[{"name":"models/gemini-2.5-pro","displayName":"Gemini 2.5 Pro","supportedThinkingLevels":["low","high"]}]}`))
		case strings.Contains(r.URL.Path, ":generateContent"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"gem ok"}]}}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockUpstream.Close()

	// 1. Test direct Claude streaming + Gemini models thinking-tier expansion + Admin CRUD
	srv, recorder, _, _ := setupTestServer(t, []types.UpstreamServerConfig{
		{URL: mockUpstream.URL, Name: "Direct", Weight: 100, Enabled: true, Type: types.UpstreamTypeDirect, APIKeys: []string{"upstream-key"}},
	}, nil)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// /health & SPA fallback
	res, err := http.Get(ts.URL + "/health")
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("GET /health status=%v err=%v", res, err)
	}
	_ = res.Body.Close()

	// Unauthorized admin request
	unauthRes, _ := http.Get(ts.URL + "/api/admin/status")
	if unauthRes.StatusCode != 401 {
		t.Fatalf("expected 401 without admin key, got %d", unauthRes.StatusCode)
	}
	_ = unauthRes.Body.Close()

	// Bad Claude payload returns Anthropic error format
	badClaudeRes, _ := http.Post(ts.URL+"/v1/messages", "application/json", strings.NewReader(`{"messages":[]}`))
	if badClaudeRes.StatusCode != 400 {
		t.Fatalf("expected 400 for missing model, got %d", badClaudeRes.StatusCode)
	}
	var claudeErr map[string]any
	_ = json.NewDecoder(badClaudeRes.Body).Decode(&claudeErr)
	_ = badClaudeRes.Body.Close()
	if claudeErr["type"] != "error" {
		t.Fatalf("expected Anthropic error shape, got %v", claudeErr)
	}

	// Bad Gemini payload returns Gemini error format
	badGemRes, _ := http.Post(ts.URL+"/v1beta/models/gemini-2.5-pro:generateContent", "application/json", strings.NewReader(`bad`))
	if badGemRes.StatusCode != 400 {
		t.Fatalf("expected 400 for invalid Gemini JSON, got %d", badGemRes.StatusCode)
	}
	var gemErr map[string]any
	_ = json.NewDecoder(badGemRes.Body).Decode(&gemErr)
	_ = badGemRes.Body.Close()
	if _, ok := gemErr["error"].(map[string]any); !ok {
		t.Fatalf("expected Gemini error shape, got %v", gemErr)
	}

	// Direct Claude SSE stream
	streamRes, err := http.Post(ts.URL+"/v1/messages", "application/json", strings.NewReader(`{"model":"claude-sonnet-4-5","stream":true,"messages":[{"role":"user","content":"hi"}]}`))
	if err != nil || streamRes.StatusCode != 200 {
		t.Fatalf("direct claude SSE failed: %v", err)
	}
	_ = streamRes.Body.Close()

	// Gemini models list thinking-tier expansion
	rawPM, _ := types.MarshalJSONNoEscape([]string{"gemini-2.5-pro"})
	rawBoolTrue, _ := types.MarshalJSONNoEscape(true)
	_, _ = srv.configMgr.UpdateConfig(map[string]json.RawMessage{
		"playgroundModels":              rawPM,
		"geminiModelsThinkingTiersOnly": rawBoolTrue,
	}, false)
	modelsRes, _ := http.Get(ts.URL + "/v1beta/models?key=client-key-secret")
	var modelsMap map[string]any
	_ = json.NewDecoder(modelsRes.Body).Decode(&modelsMap)
	_ = modelsRes.Body.Close()
	modelsArr := modelsMap["models"].([]any)
	if len(modelsArr) != 2 {
		t.Fatalf("expected 2 expanded thinking tiers, got %v", modelsArr)
	}

	// Admin probe & todos & stats
	reqProbe, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/admin/probe?force=1", nil)
	reqProbe.Header.Set("x-admin-key", "test-secret")
	probeRes, _ := http.DefaultClient.Do(reqProbe)
	var probeSummary types.UpstreamProbeSummary
	_ = json.NewDecoder(probeRes.Body).Decode(&probeSummary)
	_ = probeRes.Body.Close()
	if probeSummary.SummaryStatus != "healthy" || probeSummary.HealthyCount != 1 {
		t.Fatalf("expected healthy probe summary, got %+v", probeSummary)
	}

	// Admin todo create & list
	reqTodo, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/admin/todos", strings.NewReader(`{"text":"Ship Go binary"}`))
	reqTodo.Header.Set("x-admin-key", "test-secret")
	todoRes, _ := http.DefaultClient.Do(reqTodo)
	if todoRes.StatusCode != 201 {
		t.Fatalf("expected 201 todo create, got %d", todoRes.StatusCode)
	}
	_ = todoRes.Body.Close()

	if err := recorder.Drain(context.Background()); err != nil {
		t.Fatalf("recorder.Drain: %v", err)
	}

	reqLogs, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/admin/logs", nil)
	reqLogs.Header.Set("x-admin-key", "test-secret")
	logsRes, _ := http.DefaultClient.Do(reqLogs)
	var logsOut map[string]any
	_ = json.NewDecoder(logsRes.Body).Decode(&logsOut)
	_ = logsRes.Body.Close()
	if logsOut["total"].(float64) < 2 {
		t.Fatalf("expected at least 2 logged requests, got %v", logsOut)
	}

	// 2. Test Proxy Mode (/v1/messages -> Gemini upstream :streamGenerateContent)
	proxySrv, proxyRec, _, _ := setupTestServer(t, []types.UpstreamServerConfig{
		{URL: mockUpstream.URL, Name: "Proxy", Weight: 100, Enabled: true, Type: types.UpstreamTypeProxy, APIKeys: []string{"gem-key"}},
	}, nil)
	proxyTS := httptest.NewServer(proxySrv.Handler())
	defer proxyTS.Close()

	proxyRes, err := http.Post(proxyTS.URL+"/v1/messages", "application/json", strings.NewReader(`{"model":"claude-sonnet-4-5","stream":true,"messages":[{"role":"user","content":"hi"}]}`))
	if err != nil || proxyRes.StatusCode != 200 {
		t.Fatalf("proxy SSE failed: %v", err)
	}
	var proxyBodyBuf strings.Builder
	buf := make([]byte, 4096)
	for {
		n, rErr := proxyRes.Body.Read(buf)
		if n > 0 {
			proxyBodyBuf.Write(buf[:n])
		}
		if rErr != nil {
			break
		}
	}
	_ = proxyRes.Body.Close()
	if !strings.Contains(proxyBodyBuf.String(), "hi from proxy") {
		t.Fatalf("expected converted Claude SSE body, got %s", proxyBodyBuf.String())
	}
	_ = proxyRec.Drain(context.Background())
}

func TestAdminUpdateEndpoint(t *testing.T) {
	releaseMock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases/latest":
			w.Header().Set("Location", "/Tonyogo/app-hub/releases/tag/v2.9.0")
			w.WriteHeader(http.StatusFound)
		case "/releases.atom":
			w.Header().Set("Content-Type", "application/atom+xml")
			_, _ = w.Write([]byte(`<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer releaseMock.Close()

	// 1. When Updater == nil -> 503 with {"error": "..."}
	nilSrv, _, _, _ := setupTestServer(t, nil, nil)
	nilTS := httptest.NewServer(nilSrv.Handler())
	defer nilTS.Close()

	// Unauthorized request without admin key -> 401 {"error": "..."}
	unauthRes, err := http.Get(nilTS.URL + "/api/admin/update")
	if err != nil {
		t.Fatalf("GET /api/admin/update without auth: %v", err)
	}
	var unauthBody map[string]string
	_ = json.NewDecoder(unauthRes.Body).Decode(&unauthBody)
	_ = unauthRes.Body.Close()
	if unauthRes.StatusCode != http.StatusUnauthorized || unauthBody["error"] == "" {
		t.Fatalf("expected 401 with error JSON, got status=%d body=%v", unauthRes.StatusCode, unauthBody)
	}

	reqNil, _ := http.NewRequest(http.MethodGet, nilTS.URL+"/api/admin/update", nil)
	reqNil.Header.Set("x-admin-key", "test-secret")
	nilRes, err := http.DefaultClient.Do(reqNil)
	if err != nil {
		t.Fatalf("GET /api/admin/update (nil updater): %v", err)
	}
	var nilBody map[string]string
	_ = json.NewDecoder(nilRes.Body).Decode(&nilBody)
	_ = nilRes.Body.Close()
	if nilRes.StatusCode != http.StatusServiceUnavailable || nilBody["error"] == "" {
		t.Fatalf("expected 503 with error JSON, got status=%d body=%v", nilRes.StatusCode, nilBody)
	}

	// 2. Wired updater.Service in development mode
	srv, _, _, _ := setupTestServer(t, nil, nil)
	srv.updater = updater.NewService(updater.Options{
		Version:     "dev",
		ReleaseRepo: releaseMock.URL,
		HTTPClient:  releaseMock.Client(),
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// GET /api/admin/update without auth -> 401 {"error": "..."}
	unauthWiredRes, err := http.Get(ts.URL + "/api/admin/update")
	if err != nil {
		t.Fatalf("GET /api/admin/update without auth: %v", err)
	}
	var unauthWiredBody map[string]string
	_ = json.NewDecoder(unauthWiredRes.Body).Decode(&unauthWiredBody)
	_ = unauthWiredRes.Body.Close()
	if unauthWiredRes.StatusCode != http.StatusUnauthorized || unauthWiredBody["error"] == "" {
		t.Fatalf("expected 401 with error JSON, got status=%d body=%v", unauthWiredRes.StatusCode, unauthWiredBody)
	}

	// GET /api/admin/update with admin key -> 200 with mode=="development" and current=="dev"
	reqGet, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/admin/update", nil)
	reqGet.Header.Set("x-admin-key", "test-secret")
	getRes, err := http.DefaultClient.Do(reqGet)
	if err != nil {
		t.Fatalf("GET /api/admin/update: %v", err)
	}
	var status types.UpdateStatus
	_ = json.NewDecoder(getRes.Body).Decode(&status)
	_ = getRes.Body.Close()
	if getRes.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", getRes.StatusCode)
	}
	if status.Mode != "development" || status.Current != "dev" {
		t.Fatalf("expected mode=development current=dev, got %+v", status)
	}

	// GET /api/admin/update?refresh=true -> 200
	reqRefresh, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/admin/update?refresh=true", nil)
	reqRefresh.Header.Set("x-admin-key", "test-secret")
	refreshRes, err := http.DefaultClient.Do(reqRefresh)
	if err != nil {
		t.Fatalf("GET /api/admin/update?refresh=true: %v", err)
	}
	_ = refreshRes.Body.Close()
	if refreshRes.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on refresh=true, got %d", refreshRes.StatusCode)
	}

	// POST /api/admin/update in development mode -> 409 {"error": "..."}
	reqPost, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/admin/update", nil)
	reqPost.Header.Set("x-admin-key", "test-secret")
	postRes, err := http.DefaultClient.Do(reqPost)
	if err != nil {
		t.Fatalf("POST /api/admin/update: %v", err)
	}
	var postBody map[string]string
	_ = json.NewDecoder(postRes.Body).Decode(&postBody)
	_ = postRes.Body.Close()
	if postRes.StatusCode != http.StatusConflict || postBody["error"] == "" {
		t.Fatalf("expected 409 with error JSON, got status=%d body=%v", postRes.StatusCode, postBody)
	}

	// DELETE /api/admin/update -> 405 {"error": "..."}
	reqDel, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/admin/update", nil)
	reqDel.Header.Set("x-admin-key", "test-secret")
	delRes, err := http.DefaultClient.Do(reqDel)
	if err != nil {
		t.Fatalf("DELETE /api/admin/update: %v", err)
	}
	var delBody map[string]string
	_ = json.NewDecoder(delRes.Body).Decode(&delBody)
	_ = delRes.Body.Close()
	if delRes.StatusCode != http.StatusMethodNotAllowed || delBody["error"] == "" {
		t.Fatalf("expected 405 with error JSON, got status=%d body=%v", delRes.StatusCode, delBody)
	}
}
