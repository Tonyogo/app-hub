package assets

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEmbeddedAssetsServingAndSPAFallback(t *testing.T) {
	h, err := NewHandler()
	if err != nil {
		t.Fatalf("NewHandler: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("unexpected / response: code=%d ct=%s", rec.Code, rec.Header().Get("Content-Type"))
	}
	if rec.Header().Get("Cache-Control") != "no-cache, no-store, must-revalidate" {
		t.Fatalf("unexpected html Cache-Control: %s", rec.Header().Get("Cache-Control"))
	}

	// Extensionless SPA route falls back to index.html
	spaReq := httptest.NewRequest(http.MethodGet, "/logs/2026-12-29", nil)
	spaRec := httptest.NewRecorder()
	h.ServeHTTP(spaRec, spaReq)
	if spaRec.Code != http.StatusOK || !strings.Contains(spaRec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("unexpected SPA fallback: code=%d ct=%s", spaRec.Code, spaRec.Header().Get("Content-Type"))
	}

	// Missing asset with extension returns 404
	missReq := httptest.NewRequest(http.MethodGet, "/assets/does-not-exist.js", nil)
	missRec := httptest.NewRecorder()
	h.ServeHTTP(missRec, missReq)
	if missRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing asset, got %d", missRec.Code)
	}
}
