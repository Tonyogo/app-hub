package httpapi

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/Tonyogo/app-hub/internal/assets"
	"github.com/Tonyogo/app-hub/internal/audit"
	"github.com/Tonyogo/app-hub/internal/config"
	"github.com/Tonyogo/app-hub/internal/favicon"
	"github.com/Tonyogo/app-hub/internal/preprocess"
	"github.com/Tonyogo/app-hub/internal/requtil"
	"github.com/Tonyogo/app-hub/internal/todo"
	"github.com/Tonyogo/app-hub/internal/types"
	"github.com/Tonyogo/app-hub/internal/updater"
	"github.com/Tonyogo/app-hub/internal/upstream"
)

type Server struct {
	configMgr      *config.Manager
	upstreamMgr    *upstream.Manager
	preprocessor   *preprocess.DirectPreprocessor
	recorder       *audit.Recorder
	logger         *audit.PayloadLogger
	todoSvc        *todo.Service
	faviconSvc     *favicon.Service
	updater        *updater.Service
	assetsHandler  http.Handler
	adminSecretKey string
	httpClient     *http.Client
	startTime      time.Time
	probeMu        sync.Mutex
	probeCache     *probeCacheEntry
}

type probeCacheEntry struct {
	timestamp time.Time
	data      types.UpstreamProbeSummary
}

type Dependencies struct {
	ConfigManager  *config.Manager
	UpstreamMgr    *upstream.Manager
	Preprocessor   *preprocess.DirectPreprocessor
	Recorder       *audit.Recorder
	Logger         *audit.PayloadLogger
	TodoService    *todo.Service
	FaviconService *favicon.Service
	Updater        *updater.Service
	AssetsHandler  http.Handler
	AdminSecretKey string
	HTTPClient     *http.Client
}

func NewSharedHTTPClient() *http.Client {
	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:          100,
		MaxIdleConnsPerHost:   20,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 0, // Controlled per-request via context timeout; never kill long SSE streams globally.
	}
	return &http.Client{
		Transport: transport,
		Timeout:   0,
	}
}

func NewServer(deps Dependencies) *Server {
	client := deps.HTTPClient
	if client == nil {
		client = NewSharedHTTPClient()
	}
	assetsH := deps.AssetsHandler
	if assetsH == nil {
		if h, err := assets.NewHandler(); err == nil {
			assetsH = h
		}
	}
	preproc := deps.Preprocessor
	if preproc == nil {
		preproc = preprocess.NewDirectPreprocessor(true)
	}
	upMgr := deps.UpstreamMgr
	if upMgr == nil {
		upMgr = upstream.NewManager(true)
	}
	favSvc := deps.FaviconService
	if favSvc == nil {
		favSvc = favicon.NewService()
	}

	return &Server{
		configMgr:      deps.ConfigManager,
		upstreamMgr:    upMgr,
		preprocessor:   preproc,
		recorder:       deps.Recorder,
		logger:         deps.Logger,
		todoSvc:        deps.TodoService,
		faviconSvc:     favSvc,
		updater:        deps.Updater,
		assetsHandler:  assetsH,
		adminSecretKey: requtil.GetAdminSecretKey(deps.AdminSecretKey),
		httpClient:     client,
		startTime:      time.Now(),
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":    "ok",
			"timestamp": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		})
	})

	// Admin routes
	mux.HandleFunc("/api/admin/status", s.withAdminAuth(s.handleAdminStatus))
	mux.HandleFunc("/api/admin/favicon", s.withAdminAuth(s.handleAdminFavicon))
	mux.HandleFunc("/api/admin/probe", s.withAdminAuth(s.handleAdminProbe))
	mux.HandleFunc("/api/admin/upstream/{index}/toggle", s.withAdminAuth(s.handleAdminUpstreamToggle))
	mux.HandleFunc("/api/admin/stats", s.withAdminAuth(s.handleAdminStats))
	mux.HandleFunc("/api/admin/models", s.withAdminAuth(s.handleAdminModels))
	mux.HandleFunc("/api/admin/config", s.withAdminAuth(s.handleAdminConfig))
	mux.HandleFunc("/api/admin/logs/{date}/{hour}/{filename}", s.withAdminAuth(s.handleAdminLogDetail))
	mux.HandleFunc("/api/admin/logs", s.withAdminAuth(s.handleAdminLogs))
	mux.HandleFunc("/api/admin/todos/{id}", s.withAdminAuth(s.handleAdminTodoByID))
	mux.HandleFunc("/api/admin/todos", s.withAdminAuth(s.handleAdminTodos))
	mux.HandleFunc("/api/admin/update", s.withAdminAuth(s.handleAdminUpdate))

	// Claude routes + unified /v1/models/{target} dispatcher (avoids Go 1.22+ ServeMux wildcard overlap panic)
	mux.HandleFunc("POST /v1/messages", s.handleClaudeMessages)
	mux.HandleFunc("POST /v1/messages/count_tokens", s.handleClaudeCountTokens)
	mux.HandleFunc("GET /v1/models", s.handleClaudeModelsList)
	mux.HandleFunc("/v1/models/{target}", s.handleV1ModelsDispatch)

	// Gemini direct routes (/v1beta/*)
	mux.HandleFunc("/v1beta/", s.handleGeminiDirectProxy)
	mux.HandleFunc("/v1beta", s.handleGeminiDirectProxy)

	// Static SPA fallback
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if s.assetsHandler != nil {
			s.assetsHandler.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "app-hub local gateway is running")
	})

	return s.recoverMiddleware(corsMiddleware(mux))
}

func (s *Server) handleV1ModelsDispatch(w http.ResponseWriter, r *http.Request) {
	target := r.PathValue("target")
	if strings.Contains(target, ":") {
		s.handleGeminiDirectProxy(w, r)
		return
	}
	if r.Method == http.MethodGet {
		s.handleClaudeModelDetail(w, r, target)
		return
	}
	writeJSON(w, http.StatusNotFound, requtil.NormalizeClaudeError("not_found_error", "Not found", http.StatusNotFound))
}

func (s *Server) recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				path := r.URL.Path
				if strings.HasPrefix(path, "/v1beta") || strings.Contains(path, ":") {
					writeJSON(w, http.StatusInternalServerError, types.GeminiErrorResponse{
						Error: types.GeminiErrorDetail{
							Code:    http.StatusInternalServerError,
							Message: fmt.Sprintf("Internal server error: %v", rec),
							Status:  "INTERNAL",
						},
					})
					return
				}
				if strings.HasPrefix(path, "/v1/") {
					writeJSON(w, http.StatusInternalServerError, requtil.NormalizeClaudeError("api_error", fmt.Sprintf("Internal server error: %v", rec), http.StatusInternalServerError))
					return
				}
				writeJSON(w, http.StatusInternalServerError, map[string]string{
					"error": fmt.Sprintf("Internal server error: %v", rec),
				})
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func corsMiddleware(next http.Handler) http.Handler {
	const allowHeaders = "Content-Type, Authorization, x-api-key, x-goog-api-key, x-admin-key, anthropic-version, anthropic-beta, x-timeout-ms, x-scheduling-strategy, x-strategy"
	const allowMethods = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
	const exposeHeaders = "Content-Length, X-Requested-With"

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", allowHeaders)
		w.Header().Set("Access-Control-Allow-Methods", allowMethods)
		w.Header().Set("Access-Control-Expose-Headers", exposeHeaders)
		w.Header().Set("Access-Control-Max-Age", "86400")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	encoded, err := types.MarshalJSONNoEscape(payload)
	if err != nil {
		encoded = []byte(`{"error":"json encoding failed"}`)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(encoded)
}

func writeRawJSON(w http.ResponseWriter, status int, rawBytes []byte, headers http.Header) {
	if headers != nil {
		for k, vals := range headers {
			for _, v := range vals {
				w.Header().Add(k, v)
			}
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(rawBytes)
}

func copyHeaders(w http.ResponseWriter, h http.Header) {
	for k, vals := range h {
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
}
