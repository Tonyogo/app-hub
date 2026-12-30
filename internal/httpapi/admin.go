package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Tonyogo/app-hub/internal/favicon"
	"github.com/Tonyogo/app-hub/internal/todo"
	"github.com/Tonyogo/app-hub/internal/types"
	"github.com/Tonyogo/app-hub/internal/updater"
)

const probeCacheTTL = 5 * time.Second

func (s *Server) withAdminAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		xAdminKey := r.Header.Get("x-admin-key")
		bearerToken := ""
		if auth := r.Header.Get("authorization"); len(auth) >= 7 && strings.EqualFold(auth[:7], "Bearer ") {
			bearerToken = auth[7:]
		}
		queryKey := r.URL.Query().Get("admin_key")

		effective := strings.TrimSpace(xAdminKey)
		if effective == "" {
			effective = strings.TrimSpace(bearerToken)
		}
		if effective == "" {
			effective = strings.TrimSpace(queryKey)
		}
		if effective != s.adminSecretKey {
			writeJSON(w, http.StatusUnauthorized, map[string]string{
				"error": "Unauthorized: invalid admin key",
			})
			return
		}
		next(w, r)
	}
}

func (s *Server) handleAdminStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	nodes := s.upstreamMgr.GetUpstreamServerStatusList(cfg.UpstreamServers)
	uptime := int64(time.Since(s.startTime).Seconds())
	if uptime < 1 {
		uptime = 1
	}
	deployedAt := s.startTime.UTC().Format("2006-01-02T15:04:05.000Z")

	writeJSON(w, http.StatusOK, map[string]any{
		"status":         "ok",
		"uptime":         uptime,
		"deployedAt":     deployedAt,
		"effortLevel":    cfg.EffortLevel,
		"nodes":          nodes,
		"upstreamStatus": nodes,
		"modelMappings":  cfg.ModelMappings,
		"config":         cfg,
	})
}

func (s *Server) handleAdminFavicon(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	rawURL := r.URL.Query().Get("url")
	if _, err := favicon.ValidateTargetURL(rawURL, ""); err != nil {
		msg := "Missing target url parameter"
		if strings.TrimSpace(rawURL) != "" {
			if errors.Is(err, favicon.ErrBlockedTarget) {
				msg = "Target host is blocked"
			} else {
				msg = "Invalid target url parameter"
			}
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
		return
	}
	res, err := s.faviconSvc.Resolve(r.Context(), rawURL, false)
	if err != nil {
		if errors.Is(err, favicon.ErrBlockedTarget) || errors.Is(err, favicon.ErrInvalidTarget) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleAdminProbe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	force := r.URL.Query().Get("force") == "1" || r.URL.Query().Get("refresh") == "true"
	if !force {
		s.probeMu.Lock()
		if s.probeCache != nil && time.Since(s.probeCache.timestamp) < probeCacheTTL {
			cached := s.probeCache.data
			s.probeMu.Unlock()
			writeJSON(w, http.StatusOK, cached)
			return
		}
		s.probeMu.Unlock()
	}

	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	servers := cfg.UpstreamServers
	results := make([]types.UpstreamProbeNodeResult, len(servers))

	var wg sync.WaitGroup
	for idx, srv := range servers {
		wg.Add(1)
		go func(i int, server types.UpstreamServerConfig) {
			defer wg.Done()
			name := strings.TrimSpace(server.Name)
			if name == "" {
				name = "s" + strconv.Itoa(i+1)
			}
			baseURL := strings.TrimSpace(server.URL)
			probeURL := strings.TrimRight(baseURL, "/") + "/health"

			if !server.Enabled {
				results[i] = types.UpstreamProbeNodeResult{
					ServerIndex: i,
					Name:        name,
					URL:         baseURL,
					ProbeURL:    probeURL,
					Healthy:     false,
					Error:       "Disabled",
				}
				return
			}
			if baseURL == "" {
				results[i] = types.UpstreamProbeNodeResult{
					ServerIndex: i,
					Name:        name,
					URL:         baseURL,
					ProbeURL:    probeURL,
					Healthy:     false,
					Error:       "Empty URL",
				}
				return
			}

			probeCtx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()

			req, reqErr := http.NewRequestWithContext(probeCtx, http.MethodGet, probeURL, nil)
			if reqErr != nil {
				results[i] = types.UpstreamProbeNodeResult{
					ServerIndex: i,
					Name:        name,
					URL:         baseURL,
					ProbeURL:    probeURL,
					Healthy:     false,
					Error:       reqErr.Error(),
				}
				return
			}
			req.Header.Set("Accept", "application/json, text/plain, */*")
			req.Header.Set("User-Agent", "app-hub-probe/1.0")
			if len(server.APIKeys) > 0 {
				if apiKey := s.upstreamMgr.PickAPIKey(&server, i, ""); apiKey != "" {
					req.Header.Set("authorization", "Bearer "+apiKey)
					req.Header.Set("x-api-key", apiKey)
					req.Header.Set("x-goog-api-key", apiKey)
				}
			}

			start := time.Now()
			resp, doErr := s.httpClient.Do(req)
			lat := time.Since(start).Milliseconds()

			if doErr != nil {
				errMsg := doErr.Error()
				if errors.Is(doErr, context.DeadlineExceeded) || strings.Contains(strings.ToLower(errMsg), "timeout") {
					errMsg = "Timeout (3s)"
				}
				results[i] = types.UpstreamProbeNodeResult{
					ServerIndex: i,
					Name:        name,
					URL:         baseURL,
					ProbeURL:    probeURL,
					Healthy:     false,
					LatencyMs:   &lat,
					Error:       errMsg,
				}
				return
			}
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()

			statusCode := resp.StatusCode
			if statusCode >= 200 && statusCode < 300 {
				results[i] = types.UpstreamProbeNodeResult{
					ServerIndex: i,
					Name:        name,
					URL:         baseURL,
					ProbeURL:    probeURL,
					Healthy:     true,
					Status:      &statusCode,
					LatencyMs:   &lat,
				}
				return
			}
			if statusCode == 404 {
				results[i] = types.UpstreamProbeNodeResult{
					ServerIndex: i,
					Name:        name,
					URL:         baseURL,
					ProbeURL:    probeURL,
					Healthy:     true,
					Status:      &statusCode,
					LatencyMs:   &lat,
					Error:       "404 Not Found",
				}
				return
			}

			errMsg := "HTTP " + strconv.Itoa(statusCode)
			if statusCode == 401 || statusCode == 403 {
				errMsg = "Auth Failed (" + strconv.Itoa(statusCode) + ")"
			} else if statusCode >= 500 {
				errMsg = "Server Error (" + strconv.Itoa(statusCode) + ")"
			}
			results[i] = types.UpstreamProbeNodeResult{
				ServerIndex: i,
				Name:        name,
				URL:         baseURL,
				ProbeURL:    probeURL,
				Healthy:     false,
				Status:      &statusCode,
				LatencyMs:   &lat,
				Error:       errMsg,
			}
		}(idx, srv)
	}
	wg.Wait()

	activeTotal := 0
	healthyCount := 0
	for i, srv := range servers {
		if srv.Enabled {
			activeTotal++
			if results[i].Healthy {
				healthyCount++
			}
		}
	}

	summaryStatus := "no_nodes"
	degraded := false
	if activeTotal > 0 {
		if healthyCount == activeTotal {
			summaryStatus = "healthy"
		} else if healthyCount == 0 {
			summaryStatus = "down"
		} else {
			summaryStatus = "degraded"
			degraded = true
		}
	}

	summary := types.UpstreamProbeSummary{
		Total:         activeTotal,
		HealthyCount:  healthyCount,
		Degraded:      degraded,
		SummaryStatus: summaryStatus,
		Timestamp:     time.Now().UnixMilli(),
		Nodes:         results,
	}

	s.probeMu.Lock()
	s.probeCache = &probeCacheEntry{timestamp: time.Now(), data: summary}
	s.probeMu.Unlock()

	writeJSON(w, http.StatusOK, summary)
}

func (s *Server) handleAdminUpstreamToggle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	idxStr := r.PathValue("index")
	serverIndex, err := strconv.Atoi(idxStr)
	if err != nil || serverIndex < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid upstream server index"})
		return
	}

	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	servers := append([]types.UpstreamServerConfig(nil), cfg.UpstreamServers...)
	if serverIndex >= len(servers) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Upstream server index out of range"})
		return
	}

	rawBytes, _ := io.ReadAll(r.Body)
	var explicitEnabled *bool
	if len(strings.TrimSpace(string(rawBytes))) > 0 {
		var body struct {
			Enabled *bool `json:"enabled"`
		}
		if err := json.Unmarshal(rawBytes, &body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
			return
		}
		explicitEnabled = body.Enabled
	}

	currentEnabled := servers[serverIndex].Enabled
	nextEnabled := !currentEnabled
	if explicitEnabled != nil {
		nextEnabled = *explicitEnabled
	}

	activeCount := 0
	for _, srv := range servers {
		if srv.Enabled {
			activeCount++
		}
	}
	if !nextEnabled && currentEnabled && activeCount <= 1 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "At least one upstream node must remain enabled"})
		return
	}

	servers[serverIndex].Enabled = nextEnabled
	rawServers, marshalErr := types.MarshalJSONNoEscape(servers)
	if marshalErr != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": marshalErr.Error()})
		return
	}
	updated, err := s.configMgr.UpdateConfig(map[string]json.RawMessage{
		"upstreamServers": rawServers,
	}, false)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	s.probeMu.Lock()
	s.probeCache = nil
	s.probeMu.Unlock()

	nodes := s.upstreamMgr.GetUpstreamServerStatusList(updated.UpstreamServers)
	writeJSON(w, http.StatusOK, map[string]any{
		"success":     true,
		"serverIndex": serverIndex,
		"enabled":     nextEnabled,
		"nodes":       nodes,
		"config":      updated,
	})
}

func (s *Server) handleAdminStats(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	rangeParam := r.URL.Query().Get("range")
	isToday := true
	rangeHours := 24
	if rangeParam != "" {
		if rangeParam == "today" {
			isToday = true
		} else if parsed, err := strconv.Atoi(rangeParam); err == nil {
			if parsed == 6 || parsed == 12 || parsed == 24 || parsed == 48 {
				isToday = false
				rangeHours = parsed
			}
		}
	}

	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	stats, err := s.logger.GetStats(isToday, rangeHours, cfg.TimeZone)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	upstreamServers := s.upstreamMgr.GetUpstreamServerStatusList(cfg.UpstreamServers)

	writeJSON(w, http.StatusOK, map[string]any{
		"totalLogs":       stats.TotalLogs,
		"sampleSize":      stats.SampleSize,
		"successCount":    stats.SuccessCount,
		"errorCount":      stats.ErrorCount,
		"avgDurationMs":   stats.AvgDurationMs,
		"bucketMinutes":   stats.BucketMinutes,
		"timeSeries":      stats.TimeSeries,
		"tokenUsage":      stats.TokenUsage,
		"upstreamServers": upstreamServers,
	})
}

func (s *Server) handleAdminModels(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	models := make([]string, 0, len(cfg.ModelMappings))
	for k := range cfg.ModelMappings {
		models = append(models, k)
	}
	writeJSON(w, http.StatusOK, map[string]any{"models": models})
}

func (s *Server) handleAdminConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodPut {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	var patch map[string]json.RawMessage
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
		return
	}
	if err := json.Unmarshal(raw, &patch); err != nil || patch == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
		return
	}

	var resetToEnv bool
	if rawReset, hasReset := patch["resetToEnv"]; hasReset {
		_ = json.Unmarshal(rawReset, &resetToEnv)
		delete(patch, "resetToEnv")
	}
	var updated types.RuntimeConfig
	if resetToEnv {
		updated, err = s.configMgr.UpdateConfig(nil, true)
	} else {
		updated, err = s.configMgr.UpdateConfig(patch, false)
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"success": true,
		"config":  updated,
	})
}

func (s *Server) handleAdminLogs(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		q := r.URL.Query()
		page, err := strconv.Atoi(q.Get("page"))
		if err != nil || page < 1 {
			page = 1
		}
		limit, err := strconv.Atoi(q.Get("limit"))
		if err != nil || limit < 1 {
			limit = 50
		}
		res, lErr := s.logger.ListLogs(page, limit, q.Get("date"), q.Get("hour"))
		if lErr != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": lErr.Error()})
			return
		}
		writeJSON(w, http.StatusOK, res)
	case http.MethodDelete:
		date := r.URL.Query().Get("date")
		deleted, cErr := s.logger.ClearLogs(date)
		if cErr != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": cErr.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"success": true,
			"deleted": deleted,
		})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
	}
}

func (s *Server) handleAdminLogDetail(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}
	date := r.PathValue("date")
	hour := r.PathValue("hour")
	filename := r.PathValue("filename")

	if rc, err := s.logger.OpenLogDetailStream(date, hour, filename); err == nil && rc != nil {
		defer rc.Close()
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = io.Copy(w, rc)
		return
	}

	detail, err := s.logger.GetLogDetail(date, hour, filename)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if detail == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Log not found"})
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleAdminTodos(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		todos, err := s.todoSvc.List()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"todos": todos})
	case http.MethodPost:
		raw, err := io.ReadAll(r.Body)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
			return
		}
		var body map[string]any
		if err := json.Unmarshal(raw, &body); err != nil || body == nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
			return
		}
		text, _ := body["text"].(string)
		item, todos, cErr := s.todoSvc.Create(text, time.Now().UnixMilli())
		if cErr != nil {
			if errors.Is(cErr, todo.ErrEmptyTodoText) || errors.Is(cErr, todo.ErrTodoTooLong) || errors.Is(cErr, todo.ErrTodoLimit) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": cErr.Error()})
				return
			}
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": cErr.Error()})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"item": item, "todos": todos})
	case http.MethodDelete:
		scope := r.URL.Query().Get("scope")
		if scope == "" {
			scope = "completed"
		}
		if scope != "completed" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Unsupported scope. Expected 'completed'"})
			return
		}
		removedCount, todos, err := s.todoSvc.ClearCompleted()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"removedCount": removedCount,
			"todos":        todos,
		})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
	}
}

func (s *Server) handleAdminTodoByID(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	switch r.Method {
	case http.MethodPatch:
		raw, _ := io.ReadAll(r.Body)
		var completed *bool
		if strings.TrimSpace(string(raw)) != "" {
			var parsed map[string]any
			if err := json.Unmarshal(raw, &parsed); err != nil || parsed == nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
				return
			}
			if rawComp, exists := parsed["completed"]; exists && rawComp != nil {
				b, ok := rawComp.(bool)
				if !ok {
					writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Field 'completed' must be a boolean"})
					return
				}
				completed = &b
			}
		}
		item, todos, err := s.todoSvc.Toggle(id, completed, time.Now().UnixMilli())
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		if item == nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Todo not found"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"item":  item,
			"todos": todos,
		})
	case http.MethodDelete:
		deleted, todos, err := s.todoSvc.Remove(id)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"deleted": deleted,
			"todos":   todos,
		})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
	}
}

func (s *Server) handleAdminUpdate(w http.ResponseWriter, r *http.Request) {
	if s.updater == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Updater service unavailable"})
		return
	}

	switch r.Method {
	case http.MethodGet:
		refresh := r.URL.Query().Get("refresh") == "1" || strings.EqualFold(r.URL.Query().Get("refresh"), "true")
		status := s.updater.Status(r.Context(), refresh)
		writeJSON(w, http.StatusOK, status)
	case http.MethodPost:
		status, err := s.updater.StartUpdate(r.Context())
		if err != nil {
			var conflictErr *updater.ConflictError
			if errors.As(err, &conflictErr) {
				writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusAccepted, status)
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
	}
}
