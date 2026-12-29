package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/audit"
	"github.com/Tonyogo/app-hub/go/internal/preprocess"
	"github.com/Tonyogo/app-hub/go/internal/requtil"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

var geminiRouteModelRe = regexp.MustCompile(`^(v1beta|v1)/models/([^/:]+)(.*)$`)

func (s *Server) handleGeminiDirectProxy(w http.ResponseWriter, r *http.Request) {
	clientKey := requtil.ExtractClientKey(r)
	cfg, err := s.configMgr.GetConfig()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, types.GeminiErrorResponse{
			Error: types.GeminiErrorDetail{
				Code:    http.StatusInternalServerError,
				Message: err.Error(),
				Status:  "INTERNAL",
			},
		})
		return
	}

	timeoutMs := requtil.ExtractTimeoutMs(r.Header, cfg.UpstreamTimeoutMs)
	rawSearch := ""
	if r.URL.RawQuery != "" {
		rawSearch = "?" + r.URL.RawQuery
	}
	cleanSearch := requtil.StripKeyQueryParam(rawSearch)

	cleanPath := strings.TrimLeft(r.URL.Path, "/")
	modelMatch := geminiRouteModelRe.FindStringSubmatch(cleanPath)

	prefix := "v1beta"
	rawModel := ""
	rest := ""
	if len(modelMatch) == 4 {
		prefix = modelMatch[1]
		rawModel = modelMatch[2]
		rest = modelMatch[3]
	}

	isCountTokensOverride := strings.HasPrefix(rest, ":countTokens") && strings.TrimSpace(cfg.CountTokensModel) != ""
	mappingInfo := s.preprocessor.GetModelMappingInfo(rawModel, cfg, true)
	targetModel := mappingInfo.TargetModel
	if isCountTokensOverride {
		targetModel = strings.TrimSpace(cfg.CountTokensModel)
	} else if targetModel == "" {
		targetModel = rawModel
	}
	thinkingInfo := preprocess.ParseModelEffortSuffix(targetModel)
	finalModelName := targetModel
	if thinkingInfo.EffortLevel != "" {
		finalModelName = thinkingInfo.BaseModel
	}

	targetPath := cleanPath
	if len(modelMatch) == 4 {
		targetPath = prefix + "/models/" + finalModelName + rest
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
	isStreamRequest := strings.Contains(r.URL.Path, ":streamGenerateContent")

	selection := s.upstreamMgr.GetUpstreamServer(cfg.UpstreamServers, nil)
	fallbackKey := clientKey
	if fallbackKey == "" {
		fallbackKey = s.adminSecretKey
	}
	effectiveAPIKey := s.upstreamMgr.PickAPIKey(&selection.Server, selection.ServerIndex, fallbackKey)

	targetURL := strings.TrimRight(selection.Server.URL, "/") + "/" + targetPath + cleanSearch
	clientStrategy := requtil.ExtractClientSchedulingStrategy(r.Header)
	if clientStrategy == "" {
		clientStrategy = mappingInfo.Strategy
	}

	methodUpper := strings.ToUpper(r.Method)
	hasReqBodyMethod := methodUpper == http.MethodPost || methodUpper == http.MethodPut || methodUpper == http.MethodPatch
	reqContentType := r.Header.Get("content-type")
	isJSONBody := requtil.IsJsonContentType(reqContentType)

	customCT := ""
	if hasReqBodyMethod && !isJSONBody {
		customCT = reqContentType
	}
	upstreamHeaders := requtil.BuildDirectGeminiHeaders(effectiveAPIKey, s.adminSecretKey, clientStrategy, r.Method, customCT)

	var rawBodyText string
	var modifiedBody map[string]any
	var requestBodyBytes []byte
	hasBodyPayload := false
	var clientReqSnapshot any

	if hasReqBodyMethod {
		rawBytes, rErr := io.ReadAll(r.Body)
		if rErr != nil {
			writeJSON(w, http.StatusBadRequest, types.GeminiErrorResponse{
				Error: types.GeminiErrorDetail{
					Code:    http.StatusBadRequest,
					Message: "Failed to read request body",
					Status:  "INVALID_ARGUMENT",
				},
			})
			return
		}
		if !isJSONBody {
			if len(rawBytes) > 0 {
				requestBodyBytes = rawBytes
				hasBodyPayload = true
			}
		} else {
			rawBodyText = string(rawBytes)
			if strings.TrimSpace(rawBodyText) != "" {
				var parsed any
				if uErr := json.Unmarshal(rawBytes, &parsed); uErr != nil {
					parsed = nil
				}
				parsedMap, ok := parsed.(map[string]any)
				if !ok || parsedMap == nil {
					errPayload := types.GeminiErrorResponse{
						Error: types.GeminiErrorDetail{
							Code:    http.StatusBadRequest,
							Message: "Invalid JSON request body",
							Status:  "INVALID_ARGUMENT",
						},
					}
					if enableLogs && s.logger != nil {
						dur := time.Since(startTime).Milliseconds()
						orig := rawModel
						if orig == "" {
							orig = finalModelName
						}
						go s.logger.SaveTransaction(types.SaveTransactionParams{
							TransactionID:       txID,
							Protocol:            "gemini",
							OriginalModel:       orig,
							TargetModel:         finalModelName,
							ServerName:          selection.Server.Name,
							ClientRequest:       map[string]any{"raw": rawBodyText},
							Response:            errPayload,
							DurationMs:          &dur,
							ReqPath:             r.URL.Path + cleanSearch,
							Method:              r.Method,
							Status:              http.StatusBadRequest,
							HasExplicitStatus:   true,
							IsStream:            isStreamRequest,
							HasExplicitIsStream: true,
							Account:             account,
							ServerIndex:         &selection.ServerIndex,
							TimeZone:            cfg.TimeZone,
							RetentionDays:       cfg.LogRetentionDays,
						})
					}
					writeJSON(w, http.StatusBadRequest, errPayload)
					return
				}

				if enableLogs {
					clientReqSnapshot = parsedMap
				}
				preprocessed := s.preprocessor.PreprocessGeminiDirectRequest(r.URL.Path, parsedMap, cfg, &mappingInfo)
				modifiedBody = preprocessed.ModifiedBody
				if modifiedBody != nil {
					requestBodyBytes, _ = types.MarshalJSONNoEscape(modifiedBody)
					hasBodyPayload = true
				}
			}
		}
	}

	stringRequestBody := ""
	if isJSONBody && hasBodyPayload {
		stringRequestBody = string(requestBodyBytes)
	}

	reqCtx, cancel := context.WithTimeout(r.Context(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()

	var bodyReader io.Reader
	if hasBodyPayload && methodUpper != http.MethodGet && methodUpper != http.MethodHead {
		bodyReader = bytes.NewReader(requestBodyBytes)
	}
	upReq, err := http.NewRequestWithContext(reqCtx, r.Method, targetURL, bodyReader)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, types.GeminiErrorResponse{
			Error: types.GeminiErrorDetail{
				Code:    http.StatusBadGateway,
				Message: err.Error(),
				Status:  "UNAVAILABLE",
			},
		})
		return
	}
	upReq.Header = upstreamHeaders

	upstreamRes, err := s.httpClient.Do(upReq)
	if err != nil {
		s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, false, err.Error())
		errMsg := err.Error()
		if errMsg == "" {
			errMsg = "Upstream request failed"
		}
		gemErr := types.GeminiErrorResponse{
			Error: types.GeminiErrorDetail{
				Code:    http.StatusBadGateway,
				Message: errMsg,
				Status:  "UNAVAILABLE",
			},
		}
		if enableLogs && s.logger != nil {
			dur := time.Since(startTime).Milliseconds()
			orig := rawModel
			if orig == "" {
				orig = finalModelName
			}
			var upReqSnapshot, cliReq any
			var cliSerial string
			if isJSONBody {
				cliReq = clientReqSnapshot
				cliSerial = rawBodyText
				upReqSnapshot = modifiedBody
			}
			go s.logger.SaveTransaction(types.SaveTransactionParams{
				TransactionID:             txID,
				Protocol:                  "gemini",
				OriginalModel:             orig,
				TargetModel:               finalModelName,
				ServerName:                selection.Server.Name,
				ClientRequest:             cliReq,
				ClientRequestSerialized:   cliSerial,
				UpstreamRequest:           upReqSnapshot,
				UpstreamRequestSerialized: stringRequestBody,
				Response:                  gemErr,
				DurationMs:                &dur,
				ReqPath:                   r.URL.Path + cleanSearch,
				Method:                    r.Method,
				Status:                    http.StatusBadGateway,
				HasExplicitStatus:         true,
				IsStream:                  isStreamRequest,
				HasExplicitIsStream:       true,
				Account:                   account,
				ServerIndex:               &selection.ServerIndex,
				TimeZone:                  cfg.TimeZone,
				RetentionDays:             cfg.LogRetentionDays,
			})
		}
		writeJSON(w, http.StatusBadGateway, gemErr)
		return
	}

	isSuccess := upstreamRes.StatusCode >= 200 && upstreamRes.StatusCode < 500
	var failReason any
	if !isSuccess {
		failReason = upstreamRes.StatusCode
	}
	s.upstreamMgr.RecordRequestResult(cfg.UpstreamServers, selection.ServerIndex, isSuccess, failReason)

	upstreamCT := strings.ToLower(upstreamRes.Header.Get("content-type"))
	isSSE := strings.Contains(upstreamCT, "text/event-stream")
	isNonStreamErrOrJSON := !isSSE && (upstreamRes.StatusCode >= 400 || strings.Contains(upstreamCT, "application/json"))
	isStreamResp := upstreamRes.Body != nil && (isSSE || (isStreamRequest && !isNonStreamErrOrJSON))

	resHeaders := requtil.BuildSanitizedProxyResponseHeaders(upstreamRes.Header, isStreamResp, false)

	origModel := rawModel
	if origModel == "" {
		origModel = finalModelName
	}
	var txCliReq, txUpReq any
	var txCliSerial string
	if isJSONBody {
		txCliReq = clientReqSnapshot
		txCliSerial = rawBodyText
		txUpReq = modifiedBody
	}
	srvIdx := selection.ServerIndex
	txCtx := audit.TransactionContext{
		TransactionID:             txID,
		StartTime:                 startTime,
		EnableTransactionLogs:     enableLogs,
		Protocol:                  "gemini",
		OriginalModel:             origModel,
		TargetModel:               finalModelName,
		ServerName:                selection.Server.Name,
		ServerIndex:               &srvIdx,
		Account:                   account,
		ReqPath:                   r.URL.Path + cleanSearch,
		Method:                    r.Method,
		Status:                    upstreamRes.StatusCode,
		ClientRequest:             txCliReq,
		ClientRequestSerialized:   txCliSerial,
		UpstreamRequest:           txUpReq,
		UpstreamRequestSerialized: stringRequestBody,
		TimeZone:                  cfg.TimeZone,
		RetentionDays:             cfg.LogRetentionDays,
	}

	if isStreamResp && upstreamRes.Body != nil {
		copyHeaders(w, resHeaders)
		w.WriteHeader(upstreamRes.StatusCode)
		if s.recorder != nil {
			_ = s.recorder.StreamDirectSSE(r.Context(), w, upstreamRes.Body, txCtx)
		} else {
			defer upstreamRes.Body.Close()
			_, _ = io.Copy(w, upstreamRes.Body)
		}
		return
	}

	isGeminiModelsList := methodUpper == http.MethodGet && strings.TrimRight(cleanPath, "/") == "v1beta/models"
	shouldInspectModelsList := cfg.GeminiModelsThinkingTiersOnly &&
		isGeminiModelsList &&
		upstreamRes.StatusCode >= 200 &&
		upstreamRes.StatusCode < 300 &&
		requtil.IsJsonContentType(upstreamCT) &&
		len(cfg.PlaygroundModels) > 0

	if shouldInspectModelsList {
		defer upstreamRes.Body.Close()
		rawModelsBytes, _ := io.ReadAll(upstreamRes.Body)
		rawModelsText := string(rawModelsBytes)
		var parsedModelsBody any
		if rawModelsText != "" {
			_ = json.Unmarshal(rawModelsBytes, &parsedModelsBody)
		}
		expandedData, changed := preprocess.ExpandGeminiModelsWithThinkingTiers(parsedModelsBody, cfg.PlaygroundModels)

		var responseBytes []byte
		var logPayload any
		if changed {
			responseBytes, _ = types.MarshalJSONNoEscape(expandedData)
			logPayload = expandedData
		} else {
			responseBytes = rawModelsBytes
			if parsedModelsBody != nil {
				logPayload = parsedModelsBody
			} else if rawModelsText != "" {
				logPayload = map[string]any{"raw": rawModelsText}
			}
		}

		if s.recorder != nil {
			s.recorder.RecordJSONResponse(txCtx, logPayload, "", "application/json", false)
		}
		copyHeaders(w, resHeaders)
		w.WriteHeader(upstreamRes.StatusCode)
		_, _ = w.Write(responseBytes)
		return
	}

	defer upstreamRes.Body.Close()
	bodyBytes, _ := io.ReadAll(upstreamRes.Body)
	if s.recorder != nil {
		s.recorder.RecordJSONResponse(txCtx, nil, string(bodyBytes), upstreamRes.Header.Get("content-type"), isStreamResp || isStreamRequest)
	}
	copyHeaders(w, resHeaders)
	w.WriteHeader(upstreamRes.StatusCode)
	_, _ = w.Write(bodyBytes)
}
