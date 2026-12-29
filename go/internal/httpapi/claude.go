package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/audit"
	"github.com/Tonyogo/app-hub/go/internal/preprocess"
	"github.com/Tonyogo/app-hub/go/internal/proxyconv"
	"github.com/Tonyogo/app-hub/go/internal/requtil"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

func readUpstreamJSONOrRaw(body io.ReadCloser) (any, string) {
	if body == nil {
		return nil, ""
	}
	defer body.Close()
	raw, err := io.ReadAll(body)
	if err != nil || len(raw) == 0 {
		return nil, ""
	}
	var parsed any
	if uErr := json.Unmarshal(raw, &parsed); uErr == nil {
		return parsed, string(raw)
	}
	return map[string]any{"raw": string(raw)}, string(raw)
}

func normalizeClaudeFetchError(err error) types.NormalizedErrorResponse {
	if err == nil {
		return requtil.NormalizeClaudeError("api_error", "Upstream error", http.StatusBadGateway)
	}
	if errors.Is(err, context.DeadlineExceeded) || strings.Contains(strings.ToLower(err.Error()), "timeout") || strings.Contains(strings.ToLower(err.Error()), "deadline") {
		return requtil.NormalizeClaudeError("timeout_error", "Upstream request timed out", http.StatusGatewayTimeout)
	}
	return requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusBadGateway)
}

func isSseOrStreamResponse(upstreamResp *http.Response, effectiveIsStream bool) bool {
	ct := strings.ToLower(upstreamResp.Header.Get("content-type"))
	isSSE := strings.Contains(ct, "text/event-stream")
	isNonStreamErrOrJSON := !isSSE && (upstreamResp.StatusCode >= 400 || strings.Contains(ct, "application/json"))
	return upstreamResp.Body != nil && (isSSE || (effectiveIsStream && !isNonStreamErrOrJSON))
}

func (s *Server) handleClaudeMessages(w http.ResponseWriter, r *http.Request) {
	clientKey := requtil.ExtractClientKey(r)
	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusInternalServerError))
		return
	}
	timeoutMs := requtil.ExtractTimeoutMs(r.Header, cfg.UpstreamTimeoutMs)

	rawBodyBytes, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, requtil.NormalizeClaudeError("invalid_request_error", "Failed to read request body", http.StatusBadRequest))
		return
	}
	rawBodyText := string(rawBodyBytes)
	claudeBody, msgErr, ok := requtil.ParseClaudeDirectBody(rawBodyText)
	if !ok {
		writeJSON(w, http.StatusBadRequest, types.NormalizedErrorResponse{
			Type:  "error",
			Error: types.NormalizedErrorDetail{Type: "invalid_request_error", Message: msgErr},
		})
		return
	}

	originalModel, _ := claudeBody["model"].(string)
	originalModel = strings.TrimSpace(originalModel)
	effectiveIsStream, _ := claudeBody["stream"].(bool)
	mappingInfo := s.preprocessor.GetModelMappingInfo(originalModel, cfg, true)
	cleanModelName := mappingInfo.TargetModel
	if cleanModelName == "" {
		cleanModelName = strings.TrimPrefix(originalModel, "models/")
	}

	enableLogs := cfg.EnableTransactionLogs
	startTime := time.Now()
	txID := ""
	account := ""
	if enableLogs {
		txID = requtil.NewUUIDv4()
		if masked := requtil.MaskApiKey(clientKey); masked != nil {
			account = *masked
		}
	}

	selection := s.upstreamMgr.GetUpstreamServer(cfg.UpstreamServers, nil)
	fallbackKey := clientKey
	if fallbackKey == "" {
		fallbackKey = s.adminSecretKey
	}
	effectiveAPIKey := s.upstreamMgr.PickAPIKey(&selection.Server, selection.ServerIndex, fallbackKey)

	isProxyMode := selection.Server.Type == types.UpstreamTypeProxy
	baseURL := strings.TrimRight(selection.Server.URL, "/")
	clientStrategy := requtil.ExtractClientSchedulingStrategy(r.Header)
	if clientStrategy == "" {
		clientStrategy = mappingInfo.Strategy
	}

	var clientReqSnapshot any
	if enableLogs {
		clientReqSnapshot = claudeBody
	}
	preprocessed, err := s.preprocessor.PreprocessClaudeDirectRequest(claudeBody, cfg, &mappingInfo, false)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, requtil.NormalizeClaudeError("invalid_request_error", err.Error(), http.StatusBadRequest))
		return
	}
	directRequest := preprocessed.DirectRequest

	var targetURL string
	var upstreamHeaders http.Header
	var geminiRequest any
	var reqBodyBytes []byte

	if isProxyMode {
		upstreamModel, _ := directRequest["model"].(string)
		if upstreamModel == "" {
			upstreamModel = cleanModelName
		}
		isHigh := false
		if oc, ok := directRequest["output_config"].(map[string]any); ok && oc != nil {
			if eff, _ := oc["effort"].(string); eff == "high" {
				isHigh = true
			}
		}
		geminiRequest = proxyconv.ConvertClaudeToGeminiRequest(directRequest, proxyconv.ConvertRequestOptions{
			IsHighEffort: isHigh,
		})
		reqBodyBytes, _ = types.MarshalJSONNoEscape(geminiRequest)
		if effectiveIsStream {
			targetURL = baseURL + "/v1beta/models/" + url.PathEscape(upstreamModel) + ":streamGenerateContent?alt=sse"
		} else {
			targetURL = baseURL + "/v1beta/models/" + url.PathEscape(upstreamModel) + ":generateContent"
		}
		upstreamHeaders = requtil.BuildDirectGeminiHeaders(effectiveAPIKey, s.adminSecretKey, clientStrategy, http.MethodPost, "")
	} else {
		reqBodyBytes, _ = types.MarshalJSONNoEscape(directRequest)
		targetURL = baseURL + "/v1/messages"
		upstreamHeaders = requtil.BuildDirectClaudeHeaders(r.Header, effectiveAPIKey, s.adminSecretKey, clientStrategy)
	}

	reqCtx, cancel := context.WithTimeout(r.Context(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()

	upReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, targetURL, bytes.NewReader(reqBodyBytes))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusBadGateway))
		return
	}
	upReq.Header = upstreamHeaders

	upstreamRes, err := s.httpClient.Do(upReq)
	if err != nil {
		s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, false, err.Error())
		errObj := normalizeClaudeFetchError(err)
		if enableLogs && s.logger != nil {
			dur := time.Since(startTime).Milliseconds()
			var effUp any = directRequest
			if isProxyMode {
				effUp = geminiRequest
			}
			go s.logger.SaveTransaction(types.SaveTransactionParams{
				TransactionID:             txID,
				Protocol:                  "claude",
				OriginalModel:             originalModel,
				TargetModel:               cleanModelName,
				ServerName:                selection.Server.Name,
				ClientRequest:             clientReqSnapshot,
				ClientRequestSerialized:   rawBodyText,
				UpstreamRequest:           effUp,
				UpstreamRequestSerialized: string(reqBodyBytes),
				Response:                  errObj,
				DurationMs:                &dur,
				ReqPath:                   "/v1/messages",
				Method:                    http.MethodPost,
				Status:                    http.StatusBadGateway,
				HasExplicitStatus:         true,
				IsStream:                  effectiveIsStream,
				HasExplicitIsStream:       true,
				Account:                   account,
				ServerIndex:               &selection.ServerIndex,
				TimeZone:                  cfg.TimeZone,
				RetentionDays:             cfg.LogRetentionDays,
			})
		}
		writeJSON(w, http.StatusBadGateway, errObj)
		return
	}

	isSuccess := upstreamRes.StatusCode >= 200 && upstreamRes.StatusCode < 500
	var failReason any
	if !isSuccess {
		failReason = upstreamRes.StatusCode
	}
	s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, isSuccess, failReason)

	var effUpstreamReq any = directRequest
	if isProxyMode {
		effUpstreamReq = geminiRequest
	}
	srvIdx := selection.ServerIndex
	txCtx := audit.TransactionContext{
		TransactionID:             txID,
		StartTime:                 startTime,
		EnableTransactionLogs:     enableLogs,
		Protocol:                  "claude",
		OriginalModel:             originalModel,
		TargetModel:               cleanModelName,
		ServerName:                selection.Server.Name,
		ServerIndex:               &srvIdx,
		Account:                   account,
		ReqPath:                   "/v1/messages",
		Method:                    http.MethodPost,
		Status:                    upstreamRes.StatusCode,
		ClientRequest:             clientReqSnapshot,
		ClientRequestSerialized:   rawBodyText,
		UpstreamRequest:           effUpstreamReq,
		UpstreamRequestSerialized: string(reqBodyBytes),
		TimeZone:                  cfg.TimeZone,
		RetentionDays:             cfg.LogRetentionDays,
	}

	if isProxyMode && upstreamRes.StatusCode >= 400 {
		rawErr, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
		claudeErr := proxyconv.ConvertGeminiErrorToClaudeError(rawErr, upstreamRes.StatusCode)
		if s.recorder != nil {
			s.recorder.RecordJSONResponse(txCtx, claudeErr, "", "application/json", effectiveIsStream)
		}
		writeJSON(w, upstreamRes.StatusCode, claudeErr)
		return
	}

	isStreamResp := isSseOrStreamResponse(upstreamRes, effectiveIsStream)
	resHeaders := requtil.BuildSanitizedProxyResponseHeaders(upstreamRes.Header, isStreamResp || isProxyMode, isProxyMode)

	if isStreamResp && upstreamRes.Body != nil {
		copyHeaders(w, resHeaders)
		w.WriteHeader(upstreamRes.StatusCode)
		proxyModel := originalModel
		if proxyModel == "" {
			proxyModel = cleanModelName
		}
		if s.recorder != nil {
			if isProxyMode {
				_ = s.recorder.StreamProxyGeminiToClaudeSSE(w, upstreamRes.Body, proxyModel, txCtx)
			} else {
				_ = s.recorder.StreamDirectSSE(r.Context(), w, upstreamRes.Body, txCtx)
			}
		} else {
			defer upstreamRes.Body.Close()
			if isProxyMode {
				_ = proxyconv.TransformGeminiToClaudeSSE(upstreamRes.Body, w, proxyModel, nil)
			} else {
				_, _ = io.Copy(w, upstreamRes.Body)
			}
		}
		return
	}

	if isProxyMode {
		rawGeminiRes, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
		proxyModel := originalModel
		if proxyModel == "" {
			proxyModel = cleanModelName
		}
		claudeRes := proxyconv.ConvertGeminiToClaudeResponse(rawGeminiRes, proxyModel)
		if s.recorder != nil {
			s.recorder.RecordJSONResponse(txCtx, claudeRes, "", "application/json", false)
		}
		writeJSON(w, upstreamRes.StatusCode, claudeRes)
		return
	}

	// Direct non-stream JSON response
	defer upstreamRes.Body.Close()
	bodyBytes, _ := io.ReadAll(upstreamRes.Body)
	if s.recorder != nil {
		s.recorder.RecordJSONResponse(txCtx, nil, string(bodyBytes), upstreamRes.Header.Get("content-type"), effectiveIsStream)
	}
	copyHeaders(w, resHeaders)
	w.WriteHeader(upstreamRes.StatusCode)
	_, _ = w.Write(bodyBytes)
}

func (s *Server) handleClaudeCountTokens(w http.ResponseWriter, r *http.Request) {
	clientKey := requtil.ExtractClientKey(r)
	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusInternalServerError))
		return
	}
	timeoutMs := requtil.ExtractTimeoutMs(r.Header, cfg.UpstreamTimeoutMs)

	rawBodyBytes, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, requtil.NormalizeClaudeError("invalid_request_error", "Failed to read request body", http.StatusBadRequest))
		return
	}
	rawBodyText := string(rawBodyBytes)
	claudeBody, msgErr, ok := requtil.ParseClaudeDirectBody(rawBodyText)
	if !ok {
		writeJSON(w, http.StatusBadRequest, types.NormalizedErrorResponse{
			Type:  "error",
			Error: types.NormalizedErrorDetail{Type: "invalid_request_error", Message: msgErr},
		})
		return
	}

	originalModel, _ := claudeBody["model"].(string)
	originalModel = strings.TrimSpace(originalModel)
	isCountOverride := strings.TrimSpace(cfg.CountTokensModel) != ""
	var mappingInfo preprocess.ModelMappingInfo
	if isCountOverride {
		mappingInfo = preprocess.ModelMappingInfo{TargetModel: strings.TrimSpace(cfg.CountTokensModel)}
	} else {
		mappingInfo = s.preprocessor.GetModelMappingInfo(originalModel, cfg, true)
	}
	cleanModelName := mappingInfo.TargetModel
	if cleanModelName == "" {
		cleanModelName = strings.TrimPrefix(originalModel, "models/")
	}

	enableLogs := cfg.EnableTransactionLogs
	startTime := time.Now()
	txID := ""
	account := ""
	if enableLogs {
		txID = requtil.NewUUIDv4()
		if masked := requtil.MaskApiKey(clientKey); masked != nil {
			account = *masked
		}
	}

	selection := s.upstreamMgr.GetUpstreamServer(cfg.UpstreamServers, nil)
	fallbackKey := clientKey
	if fallbackKey == "" {
		fallbackKey = s.adminSecretKey
	}
	effectiveAPIKey := s.upstreamMgr.PickAPIKey(&selection.Server, selection.ServerIndex, fallbackKey)

	isProxyMode := selection.Server.Type == types.UpstreamTypeProxy
	baseURL := strings.TrimRight(selection.Server.URL, "/")
	clientStrategy := requtil.ExtractClientSchedulingStrategy(r.Header)
	if clientStrategy == "" {
		clientStrategy = mappingInfo.Strategy
	}

	var clientReqSnapshot any
	if enableLogs {
		clientReqSnapshot = claudeBody
	}
	preprocessed, err := s.preprocessor.PreprocessClaudeDirectRequest(claudeBody, cfg, &mappingInfo, true)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, requtil.NormalizeClaudeError("invalid_request_error", err.Error(), http.StatusBadRequest))
		return
	}
	directRequest := preprocessed.DirectRequest

	var targetURL string
	var upstreamHeaders http.Header
	var effUpstreamReq any
	var reqBodyBytes []byte

	if isProxyMode {
		upstreamModel, _ := directRequest["model"].(string)
		if upstreamModel == "" {
			upstreamModel = cleanModelName
		}
		effUpstreamReq = proxyconv.ConvertClaudeToGeminiCountTokensRequest(directRequest, upstreamModel)
		reqBodyBytes, _ = types.MarshalJSONNoEscape(effUpstreamReq)
		targetURL = baseURL + "/v1beta/models/" + url.PathEscape(upstreamModel) + ":countTokens"
		upstreamHeaders = requtil.BuildDirectGeminiHeaders(effectiveAPIKey, s.adminSecretKey, clientStrategy, http.MethodPost, "")
	} else {
		effUpstreamReq = directRequest
		reqBodyBytes, _ = types.MarshalJSONNoEscape(directRequest)
		targetURL = baseURL + "/v1/messages/count_tokens"
		upstreamHeaders = requtil.BuildDirectClaudeHeaders(r.Header, effectiveAPIKey, s.adminSecretKey, clientStrategy)
	}

	reqCtx, cancel := context.WithTimeout(r.Context(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()

	upReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, targetURL, bytes.NewReader(reqBodyBytes))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusBadGateway))
		return
	}
	upReq.Header = upstreamHeaders

	upstreamRes, err := s.httpClient.Do(upReq)
	if err != nil {
		s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, false, err.Error())
		errObj := normalizeClaudeFetchError(err)
		if enableLogs && s.logger != nil {
			dur := time.Since(startTime).Milliseconds()
			go s.logger.SaveTransaction(types.SaveTransactionParams{
				TransactionID:             txID,
				Protocol:                  "claude",
				OriginalModel:             originalModel,
				TargetModel:               cleanModelName,
				ServerName:                selection.Server.Name,
				ClientRequest:             clientReqSnapshot,
				ClientRequestSerialized:   rawBodyText,
				UpstreamRequest:           effUpstreamReq,
				UpstreamRequestSerialized: string(reqBodyBytes),
				Response:                  errObj,
				DurationMs:                &dur,
				ReqPath:                   "/v1/messages/count_tokens",
				Method:                    http.MethodPost,
				Status:                    http.StatusBadGateway,
				HasExplicitStatus:         true,
				IsStream:                  false,
				HasExplicitIsStream:       true,
				Account:                   account,
				ServerIndex:               &selection.ServerIndex,
				TimeZone:                  cfg.TimeZone,
				RetentionDays:             cfg.LogRetentionDays,
			})
		}
		writeJSON(w, http.StatusBadGateway, errObj)
		return
	}

	isSuccess := upstreamRes.StatusCode >= 200 && upstreamRes.StatusCode < 500
	var failReason any
	if !isSuccess {
		failReason = upstreamRes.StatusCode
	}
	s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, isSuccess, failReason)

	srvIdx := selection.ServerIndex
	txCtx := audit.TransactionContext{
		TransactionID:             txID,
		StartTime:                 startTime,
		EnableTransactionLogs:     enableLogs,
		Protocol:                  "claude",
		OriginalModel:             originalModel,
		TargetModel:               cleanModelName,
		ServerName:                selection.Server.Name,
		ServerIndex:               &srvIdx,
		Account:                   account,
		ReqPath:                   "/v1/messages/count_tokens",
		Method:                    http.MethodPost,
		Status:                    upstreamRes.StatusCode,
		ClientRequest:             clientReqSnapshot,
		ClientRequestSerialized:   rawBodyText,
		UpstreamRequest:           effUpstreamReq,
		UpstreamRequestSerialized: string(reqBodyBytes),
		TimeZone:                  cfg.TimeZone,
		RetentionDays:             cfg.LogRetentionDays,
	}

	if isProxyMode {
		if upstreamRes.StatusCode >= 400 {
			rawErr, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
			claudeErr := proxyconv.ConvertGeminiErrorToClaudeError(rawErr, upstreamRes.StatusCode)
			if s.recorder != nil {
				s.recorder.RecordJSONResponse(txCtx, claudeErr, "", "application/json", false)
			}
			writeJSON(w, upstreamRes.StatusCode, claudeErr)
			return
		}
		gemRes, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
		claudeCount := proxyconv.ConvertGeminiToClaudeCountTokensResponse(gemRes)
		if s.recorder != nil {
			s.recorder.RecordJSONResponse(txCtx, claudeCount, "", "application/json", false)
		}
		writeJSON(w, upstreamRes.StatusCode, claudeCount)
		return
	}

	defer upstreamRes.Body.Close()
	bodyBytes, _ := io.ReadAll(upstreamRes.Body)
	if s.recorder != nil {
		s.recorder.RecordJSONResponse(txCtx, nil, string(bodyBytes), upstreamRes.Header.Get("content-type"), false)
	}
	resHeaders := requtil.BuildSanitizedProxyResponseHeaders(upstreamRes.Header, false, false)
	copyHeaders(w, resHeaders)
	w.WriteHeader(upstreamRes.StatusCode)
	_, _ = w.Write(bodyBytes)
}

func (s *Server) handleClaudeModelsList(w http.ResponseWriter, r *http.Request) {
	clientKey := requtil.ExtractClientKey(r)
	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusInternalServerError))
		return
	}
	timeoutMs := requtil.ExtractTimeoutMs(r.Header, cfg.UpstreamTimeoutMs)

	enableLogs := cfg.EnableTransactionLogs
	startTime := time.Now()
	txID := ""
	account := ""
	if enableLogs {
		txID = requtil.NewUUIDv4()
		if masked := requtil.MaskApiKey(clientKey); masked != nil {
			account = *masked
		}
	}

	selection := s.upstreamMgr.GetUpstreamServer(cfg.UpstreamServers, nil)
	fallbackKey := clientKey
	if fallbackKey == "" {
		fallbackKey = s.adminSecretKey
	}
	effectiveAPIKey := s.upstreamMgr.PickAPIKey(&selection.Server, selection.ServerIndex, fallbackKey)

	isProxyMode := selection.Server.Type == types.UpstreamTypeProxy
	baseURL := strings.TrimRight(selection.Server.URL, "/")
	targetURL := baseURL + "/v1/models"
	var upstreamHeaders http.Header
	if isProxyMode {
		targetURL = baseURL + "/v1beta/models"
		upstreamHeaders = requtil.BuildDirectGeminiHeaders(effectiveAPIKey, s.adminSecretKey, "", http.MethodGet, "")
	} else {
		upstreamHeaders = requtil.BuildDirectClaudeHeaders(r.Header, effectiveAPIKey, s.adminSecretKey, "")
	}

	reqCtx, cancel := context.WithTimeout(r.Context(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()
	upReq, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusBadGateway))
		return
	}
	upReq.Header = upstreamHeaders

	upstreamRes, err := s.httpClient.Do(upReq)
	if err != nil {
		s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, false, err.Error())
		errObj := normalizeClaudeFetchError(err)
		if enableLogs && s.logger != nil {
			dur := time.Since(startTime).Milliseconds()
			go s.logger.SaveTransaction(types.SaveTransactionParams{
				TransactionID:       txID,
				Protocol:            "claude",
				ServerName:          selection.Server.Name,
				Response:            errObj,
				DurationMs:          &dur,
				ReqPath:             "/v1/models",
				Method:              http.MethodGet,
				Status:              http.StatusBadGateway,
				HasExplicitStatus:   true,
				IsStream:            false,
				HasExplicitIsStream: true,
				Account:             account,
				ServerIndex:         &selection.ServerIndex,
				TimeZone:            cfg.TimeZone,
				RetentionDays:       cfg.LogRetentionDays,
			})
		}
		writeJSON(w, http.StatusBadGateway, errObj)
		return
	}

	isSuccess := upstreamRes.StatusCode >= 200 && upstreamRes.StatusCode < 500
	var failReason any
	if !isSuccess {
		failReason = upstreamRes.StatusCode
	}
	s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, isSuccess, failReason)

	srvIdx := selection.ServerIndex
	txCtx := audit.TransactionContext{
		TransactionID:         txID,
		StartTime:             startTime,
		EnableTransactionLogs: enableLogs,
		Protocol:              "claude",
		ServerName:            selection.Server.Name,
		ServerIndex:           &srvIdx,
		Account:               account,
		ReqPath:               "/v1/models",
		Method:                http.MethodGet,
		Status:                upstreamRes.StatusCode,
		TimeZone:              cfg.TimeZone,
		RetentionDays:         cfg.LogRetentionDays,
	}

	if isProxyMode {
		if upstreamRes.StatusCode >= 400 {
			rawErr, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
			claudeErr := proxyconv.ConvertGeminiErrorToClaudeError(rawErr, upstreamRes.StatusCode)
			if s.recorder != nil {
				s.recorder.RecordJSONResponse(txCtx, claudeErr, "", "application/json", false)
			}
			writeJSON(w, upstreamRes.StatusCode, claudeErr)
			return
		}
		parsedRes, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
		claudeModels := proxyconv.ConvertGeminiToClaudeModelsResponse(parsedRes)
		if s.recorder != nil {
			s.recorder.RecordJSONResponse(txCtx, claudeModels, "", "application/json", false)
		}
		writeJSON(w, upstreamRes.StatusCode, claudeModels)
		return
	}

	defer upstreamRes.Body.Close()
	bodyBytes, _ := io.ReadAll(upstreamRes.Body)
	if s.recorder != nil {
		s.recorder.RecordJSONResponse(txCtx, nil, string(bodyBytes), upstreamRes.Header.Get("content-type"), false)
	}
	resHeaders := requtil.BuildSanitizedProxyResponseHeaders(upstreamRes.Header, false, false)
	copyHeaders(w, resHeaders)
	w.WriteHeader(upstreamRes.StatusCode)
	_, _ = w.Write(bodyBytes)
}

func (s *Server) handleClaudeModelDetail(w http.ResponseWriter, r *http.Request, rawModelID string) {
	clientKey := requtil.ExtractClientKey(r)
	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusInternalServerError))
		return
	}
	timeoutMs := requtil.ExtractTimeoutMs(r.Header, cfg.UpstreamTimeoutMs)

	enableLogs := cfg.EnableTransactionLogs
	startTime := time.Now()
	txID := ""
	account := ""
	if enableLogs {
		txID = requtil.NewUUIDv4()
		if masked := requtil.MaskApiKey(clientKey); masked != nil {
			account = *masked
		}
	}

	mappingInfo := s.preprocessor.GetModelMappingInfo(rawModelID, cfg, true)
	cleanModelName := mappingInfo.TargetModel
	if cleanModelName == "" {
		cleanModelName = strings.TrimPrefix(rawModelID, "models/")
	}
	thinkingInfo := preprocess.ParseModelEffortSuffix(cleanModelName)
	finalModelName := cleanModelName
	if thinkingInfo.EffortLevel != "" {
		finalModelName = thinkingInfo.BaseModel
	}

	selection := s.upstreamMgr.GetUpstreamServer(cfg.UpstreamServers, nil)
	fallbackKey := clientKey
	if fallbackKey == "" {
		fallbackKey = s.adminSecretKey
	}
	effectiveAPIKey := s.upstreamMgr.PickAPIKey(&selection.Server, selection.ServerIndex, fallbackKey)

	isProxyMode := selection.Server.Type == types.UpstreamTypeProxy
	clientStrategy := requtil.ExtractClientSchedulingStrategy(r.Header)
	if clientStrategy == "" {
		clientStrategy = mappingInfo.Strategy
	}
	baseURL := strings.TrimRight(selection.Server.URL, "/")

	var targetURL string
	var upstreamHeaders http.Header
	if isProxyMode {
		targetURL = baseURL + "/v1beta/models/" + url.PathEscape(finalModelName)
		upstreamHeaders = requtil.BuildDirectGeminiHeaders(effectiveAPIKey, s.adminSecretKey, clientStrategy, http.MethodGet, "")
	} else {
		targetURL = baseURL + "/v1/models/" + url.PathEscape(finalModelName)
		upstreamHeaders = requtil.BuildDirectClaudeHeaders(r.Header, effectiveAPIKey, s.adminSecretKey, clientStrategy)
	}

	reqCtx, cancel := context.WithTimeout(r.Context(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()
	upReq, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, requtil.NormalizeClaudeError("api_error", err.Error(), http.StatusBadGateway))
		return
	}
	upReq.Header = upstreamHeaders

	upstreamRes, err := s.httpClient.Do(upReq)
	if err != nil {
		s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, false, err.Error())
		errObj := normalizeClaudeFetchError(err)
		if enableLogs && s.logger != nil {
			dur := time.Since(startTime).Milliseconds()
			go s.logger.SaveTransaction(types.SaveTransactionParams{
				TransactionID:       txID,
				Protocol:            "claude",
				OriginalModel:       rawModelID,
				TargetModel:         finalModelName,
				ServerName:          selection.Server.Name,
				Response:            errObj,
				DurationMs:          &dur,
				ReqPath:             "/v1/models/" + url.PathEscape(rawModelID),
				Method:              http.MethodGet,
				Status:              http.StatusBadGateway,
				HasExplicitStatus:   true,
				IsStream:            false,
				HasExplicitIsStream: true,
				Account:             account,
				ServerIndex:         &selection.ServerIndex,
				TimeZone:            cfg.TimeZone,
				RetentionDays:       cfg.LogRetentionDays,
			})
		}
		writeJSON(w, http.StatusBadGateway, errObj)
		return
	}

	isSuccess := upstreamRes.StatusCode >= 200 && upstreamRes.StatusCode < 500
	var failReason any
	if !isSuccess {
		failReason = upstreamRes.StatusCode
	}
	s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, isSuccess, failReason)

	srvIdx := selection.ServerIndex
	txCtx := audit.TransactionContext{
		TransactionID:         txID,
		StartTime:             startTime,
		EnableTransactionLogs: enableLogs,
		Protocol:              "claude",
		OriginalModel:         rawModelID,
		TargetModel:           finalModelName,
		ServerName:            selection.Server.Name,
		ServerIndex:           &srvIdx,
		Account:               account,
		ReqPath:               "/v1/models/" + url.PathEscape(rawModelID),
		Method:                http.MethodGet,
		Status:                upstreamRes.StatusCode,
		TimeZone:              cfg.TimeZone,
		RetentionDays:         cfg.LogRetentionDays,
	}

	if isProxyMode {
		if upstreamRes.StatusCode >= 400 {
			rawErr, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
			claudeErr := proxyconv.ConvertGeminiErrorToClaudeError(rawErr, upstreamRes.StatusCode)
			if s.recorder != nil {
				s.recorder.RecordJSONResponse(txCtx, claudeErr, "", "application/json", false)
			}
			writeJSON(w, upstreamRes.StatusCode, claudeErr)
			return
		}
		parsedRes, _ := readUpstreamJSONOrRaw(upstreamRes.Body)
		detail := proxyconv.ConvertGeminiToClaudeModelDetail(parsedRes, finalModelName)
		if s.recorder != nil {
			s.recorder.RecordJSONResponse(txCtx, detail, "", "application/json", false)
		}
		writeJSON(w, upstreamRes.StatusCode, detail)
		return
	}

	defer upstreamRes.Body.Close()
	bodyBytes, _ := io.ReadAll(upstreamRes.Body)
	if s.recorder != nil {
		s.recorder.RecordJSONResponse(txCtx, nil, string(bodyBytes), upstreamRes.Header.Get("content-type"), false)
	}
	resHeaders := requtil.BuildSanitizedProxyResponseHeaders(upstreamRes.Header, false, false)
	copyHeaders(w, resHeaders)
	w.WriteHeader(upstreamRes.StatusCode)
	_, _ = w.Write(bodyBytes)
}
