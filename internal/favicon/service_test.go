package favicon

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSSRFAndFaviconExtraction(t *testing.T) {
	if !IsBlockedHostname("169.254.169.254") || !IsBlockedHostname("metadata.google.internal") || !IsBlockedHostname("::ffff:169.254.169.254") {
		t.Fatalf("expected cloud metadata hosts blocked")
	}
	if IsBlockedHostname("example.com") {
		t.Fatalf("did not expect example.com blocked")
	}

	svc := NewService()
	if _, err := svc.Resolve(context.Background(), "http://169.254.169.254/latest/meta-data", true); !errors.Is(err, ErrBlockedTarget) {
		t.Fatalf("expected ErrBlockedTarget, got %v", err)
	}
	if _, err := svc.Resolve(context.Background(), "ftp://example.com", true); !errors.Is(err, ErrInvalidTarget) {
		t.Fatalf("expected ErrInvalidTarget for ftp scheme, got %v", err)
	}

	// Redirect blocking
	srvRedirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://169.254.169.254/latest", http.StatusFound)
	}))
	defer srvRedirect.Close()
	if _, err := svc.Resolve(context.Background(), srvRedirect.URL, true); !errors.Is(err, ErrBlockedTarget) {
		t.Fatalf("expected redirect to metadata blocked, got %v", err)
	}

	// HTML extraction + priority + fallback
	srvHTML := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`<!doctype html><html><head>
			<link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
			<link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png">
			<link rel="icon" type="image/svg+xml" href="/logo.svg">
			<script><link rel="icon" href="/evil.png"></script>
		</head><body></body></html>`))
	}))
	defer srvHTML.Close()

	res, err := svc.Resolve(context.Background(), srvHTML.URL+"/app/page", false)
	if err != nil {
		t.Fatalf("Resolve HTML error: %v", err)
	}
	if res.Source != "html" || len(res.Icons) < 4 {
		t.Fatalf("unexpected result: %+v", res)
	}
	if !strings.HasSuffix(res.Icons[0], "/logo.svg") {
		t.Fatalf("expected SVG icon prioritized first, got %s", res.Icons[0])
	}
	if !strings.HasSuffix(res.Icons[1], "/icon-32.png") {
		t.Fatalf("expected 32px png icon second, got %s", res.Icons[1])
	}
	for _, icon := range res.Icons {
		if strings.Contains(icon, "evil.png") {
			t.Fatalf("script tag icon should have been stripped")
		}
	}
}
