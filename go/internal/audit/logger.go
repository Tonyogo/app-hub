package audit

import (
	"bufio"
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"

	"github.com/Tonyogo/app-hub/go/internal/requtil"
	"github.com/Tonyogo/app-hub/go/internal/storage"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

const (
	statsCacheTTL        = 3 * time.Second
	maxMemoryLogRecords  = 200
	defaultSSEMaxEvents  = 2000
	maxFallbackLogLength = 450000
)

var (
	rawMediaHintRe     = regexp.MustCompile(`"(?:base64|inlineData|inline_data)"`)
	sensitiveDataRe    = regexp.MustCompile(`(?i)[?&]key=|bearer\s|"(?:apikey|api_key|x-goog-api-key|x-api-key|authorization|x-admin-key)"\s*:`)
	fallbackQueryKeyRe = regexp.MustCompile(`(?i)([?&]key=)[^&\s"\\]+`)
	fallbackBearerRe   = regexp.MustCompile(`(?i)(bearer\s+)[A-Za-z0-9_\-\.]+`)
	modelEffortTailRe  = regexp.MustCompile(`(?i)-(?:low|medium|high)$`)
	reqPathModelRe     = regexp.MustCompile(`models/([^:/?]+)`)
)

func loadLocation(tz string) *time.Location {
	if strings.TrimSpace(tz) == "" {
		tz = "Asia/Shanghai"
	}
	loc, err := time.LoadLocation(tz)
	if err != nil || loc == nil {
		return time.Local
	}
	return loc
}

// ResolveDynamicBucketMinutes chooses time-bucket granularity matching TS PayloadLogger.
func ResolveDynamicBucketMinutes(spanMinutes int) int {
	if spanMinutes <= 20 {
		return 1
	}
	if spanMinutes <= 90 {
		return 5
	}
	if spanMinutes <= 180 {
		return 10
	}
	if spanMinutes <= 360 {
		return 30
	}
	return 60
}

func omitMediaBlockBase64(block any) (any, bool) {
	rec, ok := block.(map[string]any)
	if !ok || rec == nil {
		return block, false
	}
	var modified map[string]any
	ensureModified := func() map[string]any {
		if modified == nil {
			modified = make(map[string]any, len(rec))
			for k, v := range rec {
				modified[k] = v
			}
		}
		return modified
	}

	for _, mediaKey := range []string{"source", "inlineData", "inline_data"} {
		if mediaObj, ok := rec[mediaKey].(map[string]any); ok && mediaObj != nil {
			if dataStr, ok := mediaObj["data"].(string); ok && len(dataStr) > 256 {
				clonedMedia := make(map[string]any, len(mediaObj))
				for k, v := range mediaObj {
					clonedMedia[k] = v
				}
				clonedMedia["data"] = "[base64_data_omitted]"
				ensureModified()[mediaKey] = clonedMedia
			}
		}
	}

	if rec["type"] == "tool_result" {
		if subArr, ok := rec["content"].([]any); ok {
			var nextSub []any
			for i, item := range subArr {
				nextItem, ch := omitMediaBlockBase64(item)
				if nextSub != nil {
					nextSub = append(nextSub, nextItem)
				} else if ch {
					nextSub = make([]any, 0, len(subArr))
					nextSub = append(nextSub, subArr[:i]...)
					nextSub = append(nextSub, nextItem)
				}
			}
			if nextSub != nil {
				ensureModified()["content"] = nextSub
			}
		}
	}

	if modified != nil {
		return modified, true
	}
	return block, false
}

func omitGeminiContentsMediaBase64(turns []any) ([]any, bool) {
	var nextContents []any
	for i, turnRaw := range turns {
		turn, ok := turnRaw.(map[string]any)
		nextTurn := turnRaw
		turnChanged := false
		if ok && turn != nil {
			if parts, ok := turn["parts"].([]any); ok {
				var nextParts []any
				for j, part := range parts {
					np, ch := omitMediaBlockBase64(part)
					if nextParts != nil {
						nextParts = append(nextParts, np)
					} else if ch {
						nextParts = make([]any, 0, len(parts))
						nextParts = append(nextParts, parts[:j]...)
						nextParts = append(nextParts, np)
					}
				}
				if nextParts != nil {
					clonedTurn := make(map[string]any, len(turn))
					for k, v := range turn {
						clonedTurn[k] = v
					}
					clonedTurn["parts"] = nextParts
					nextTurn = clonedTurn
					turnChanged = true
				}
			}
		}
		if nextContents != nil {
			nextContents = append(nextContents, nextTurn)
		} else if turnChanged {
			nextContents = make([]any, 0, len(turns))
			nextContents = append(nextContents, turns[:i]...)
			nextContents = append(nextContents, nextTurn)
		}
	}
	return nextContents, nextContents != nil
}

func OmitRequestMediaBase64(payload any) any {
	rec, ok := payload.(map[string]any)
	if !ok || rec == nil {
		return payload
	}

	var nextMessages []any
	var nextContents []any
	var nextGCR map[string]any

	if msgs, ok := rec["messages"].([]any); ok {
		for i, msgRaw := range msgs {
			msg, ok := msgRaw.(map[string]any)
			nextMsg := msgRaw
			msgChanged := false
			if ok && msg != nil {
				if contentArr, ok := msg["content"].([]any); ok {
					var nextBlocks []any
					for j, blk := range contentArr {
						nb, ch := omitMediaBlockBase64(blk)
						if nextBlocks != nil {
							nextBlocks = append(nextBlocks, nb)
						} else if ch {
							nextBlocks = make([]any, 0, len(contentArr))
							nextBlocks = append(nextBlocks, contentArr[:j]...)
							nextBlocks = append(nextBlocks, nb)
						}
					}
					if nextBlocks != nil {
						clonedMsg := make(map[string]any, len(msg))
						for k, v := range msg {
							clonedMsg[k] = v
						}
						clonedMsg["content"] = nextBlocks
						nextMsg = clonedMsg
						msgChanged = true
					}
				}
			}
			if nextMessages != nil {
				nextMessages = append(nextMessages, nextMsg)
			} else if msgChanged {
				nextMessages = make([]any, 0, len(msgs))
				nextMessages = append(nextMessages, msgs[:i]...)
				nextMessages = append(nextMessages, nextMsg)
			}
		}
	}

	if turns, ok := rec["contents"].([]any); ok {
		if nc, ch := omitGeminiContentsMediaBase64(turns); ch {
			nextContents = nc
		}
	}

	if gcr, ok := rec["generateContentRequest"].(map[string]any); ok && gcr != nil {
		if turns, ok := gcr["contents"].([]any); ok {
			if nc, ch := omitGeminiContentsMediaBase64(turns); ch {
				nextGCR = make(map[string]any, len(gcr))
				for k, v := range gcr {
					nextGCR[k] = v
				}
				nextGCR["contents"] = nc
			}
		}
	}

	if nextMessages == nil && nextContents == nil && nextGCR == nil {
		return payload
	}

	cloned := make(map[string]any, len(rec))
	for k, v := range rec {
		cloned[k] = v
	}
	if nextMessages != nil {
		cloned["messages"] = nextMessages
	}
	if nextContents != nil {
		cloned["contents"] = nextContents
	}
	if nextGCR != nil {
		cloned["generateContentRequest"] = nextGCR
	}
	return cloned
}

func OmitResponseMediaBase64(payload any) any {
	if payload == nil {
		return nil
	}
	if arr, ok := payload.([]any); ok {
		var nextArr []any
		for i, item := range arr {
			ni := OmitResponseMediaBase64(item)
			// Compare by JSON equality only if pointers might differ; recurse returns same value if unchanged
			if nextArr != nil {
				nextArr = append(nextArr, ni)
			} else if !sameTopValue(ni, item) {
				nextArr = make([]any, 0, len(arr))
				nextArr = append(nextArr, arr[:i]...)
				nextArr = append(nextArr, ni)
			}
		}
		if nextArr != nil {
			return nextArr
		}
		return payload
	}

	rec, ok := payload.(map[string]any)
	if !ok || rec == nil {
		return payload
	}

	var nextCandidates []any
	if cands, ok := rec["candidates"].([]any); ok {
		for i, candRaw := range cands {
			cand, ok := candRaw.(map[string]any)
			nextCand := candRaw
			candChanged := false
			if ok && cand != nil {
				if contentObj, ok := cand["content"].(map[string]any); ok && contentObj != nil {
					if parts, ok := contentObj["parts"].([]any); ok {
						var nextParts []any
						for j, pt := range parts {
							np, ch := omitMediaBlockBase64(pt)
							if nextParts != nil {
								nextParts = append(nextParts, np)
							} else if ch {
								nextParts = make([]any, 0, len(parts))
								nextParts = append(nextParts, parts[:j]...)
								nextParts = append(nextParts, np)
							}
						}
						if nextParts != nil {
							clonedContent := make(map[string]any, len(contentObj))
							for k, v := range contentObj {
								clonedContent[k] = v
							}
							clonedContent["parts"] = nextParts
							clonedCand := make(map[string]any, len(cand))
							for k, v := range cand {
								clonedCand[k] = v
							}
							clonedCand["content"] = clonedContent
							nextCand = clonedCand
							candChanged = true
						}
					}
				}
			}
			if nextCandidates != nil {
				nextCandidates = append(nextCandidates, nextCand)
			} else if candChanged {
				nextCandidates = make([]any, 0, len(cands))
				nextCandidates = append(nextCandidates, cands[:i]...)
				nextCandidates = append(nextCandidates, nextCand)
			}
		}
	}

	var nextContent []any
	if blocks, ok := rec["content"].([]any); ok {
		for i, blk := range blocks {
			nb, ch := omitMediaBlockBase64(blk)
			if nextContent != nil {
				nextContent = append(nextContent, nb)
			} else if ch {
				nextContent = make([]any, 0, len(blocks))
				nextContent = append(nextContent, blocks[:i]...)
				nextContent = append(nextContent, nb)
			}
		}
	}

	if nextCandidates == nil && nextContent == nil {
		return payload
	}

	cloned := make(map[string]any, len(rec))
	for k, v := range rec {
		cloned[k] = v
	}
	if nextCandidates != nil {
		cloned["candidates"] = nextCandidates
	}
	if nextContent != nil {
		cloned["content"] = nextContent
	}
	return cloned
}

func sameTopValue(a, b any) bool {
	// Maps and slices are not comparable directly with ==
	switch a.(type) {
	case map[string]any, []any:
		ma, okA := a.(map[string]any)
		mb, okB := b.(map[string]any)
		if okA && okB {
			if len(ma) != len(mb) {
				return false
			}
			for k := range ma {
				if _, ok := mb[k]; !ok {
					return false
				}
			}
			return true
		}
		sa, okSA := a.([]any)
		sb, okSB := b.([]any)
		if okSA && okSB && len(sa) == len(sb) {
			return true
		}
		return false
	default:
		return a == b
	}
}

// CollectSSEReaderJSONPayload reads SSE lines from r using bufio.Reader (no 64KB limit) and returns a JSON array string.
func CollectSSEReaderJSONPayload(r io.Reader, maxEvents int) string {
	if maxEvents <= 0 {
		maxEvents = defaultSSEMaxEvents
	}
	reader := bufio.NewReaderSize(r, 64*1024)
	rawEvents := make([]string, 0, 32)

	processLine := func(rawLine string) bool {
		line := strings.TrimSpace(rawLine)
		if !strings.HasPrefix(line, "data:") {
			return true
		}
		dataStr := strings.TrimSpace(line[5:])
		if dataStr == "" || dataStr == "[DONE]" {
			return true
		}
		trimmed := strings.TrimSpace(dataStr)
		if ((strings.HasPrefix(trimmed, "{") && strings.HasSuffix(trimmed, "}")) ||
			(strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]"))) && json.Valid([]byte(trimmed)) {
			rawEvents = append(rawEvents, trimmed)
		} else {
			wrapped, _ := types.MarshalJSONNoEscape(map[string]any{"raw": dataStr})
			rawEvents = append(rawEvents, string(wrapped))
		}
		return len(rawEvents) < maxEvents
	}

	for {
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			if !processLine(line) {
				break
			}
		}
		if err != nil {
			break
		}
	}

	return "[" + strings.Join(rawEvents, ",") + "]"
}

func serializePayloadOnce(val any) (string, int64) {
	if val == nil {
		return "null", 0
	}
	if s, ok := val.(string); ok {
		b, err := types.MarshalJSONNoEscape(s)
		if err != nil {
			return "null", 0
		}
		return string(b), int64(len(s))
	}
	b, err := types.MarshalJSONNoEscape(val)
	if err != nil {
		return "null", 0
	}
	return string(b), int64(len(b))
}

func ensureSafeSerializedJSON(raw string, forceValidate bool) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "null"
	}
	isBracketed := (strings.HasPrefix(trimmed, "{") && strings.HasSuffix(trimmed, "}")) ||
		(strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]"))
	if !isBracketed {
		wrapped, _ := types.MarshalJSONNoEscape(map[string]any{"raw": raw})
		return string(wrapped)
	}
	if (forceValidate || len(trimmed) <= 65536) && !json.Valid([]byte(trimmed)) {
		wrapped, _ := types.MarshalJSONNoEscape(map[string]any{"raw": raw})
		return string(wrapped)
	}
	return trimmed
}

func applyHintGatedSanitization(serialized string, size int64, obj any) (string, int64, any, bool) {
	if serialized == "" || serialized == "null" || !sensitiveDataRe.MatchString(serialized) {
		return serialized, size, obj, false
	}

	target := obj
	if target == nil {
		var parsed any
		if err := json.Unmarshal([]byte(serialized), &parsed); err == nil {
			target = parsed
		}
	}
	if target != nil {
		sanitized := requtil.SanitizeData(target)
		if encoded, err := types.MarshalJSONNoEscape(sanitized); err == nil {
			nextStr := string(encoded)
			if nextStr != serialized {
				return nextStr, int64(len(nextStr)), sanitized, true
			}
		}
		return serialized, size, obj, false
	}

	fallback := fallbackQueryKeyRe.ReplaceAllString(serialized, "${1}***")
	fallback = fallbackBearerRe.ReplaceAllString(fallback, "${1}***")
	if fallback != serialized {
		return fallback, int64(len(fallback)), obj, true
	}
	return serialized, size, obj, false
}

type statsCacheEntry struct {
	timestamp time.Time
	data      types.StatsResult
}

type statsCall struct {
	wg  sync.WaitGroup
	res types.StatsResult
	err error
}

type PayloadLogger struct {
	sqlite *storage.SQLiteDB
	logFS  *storage.LogFS

	memMu       sync.Mutex
	memoryStore []types.LogDetailRecord

	statsMu       sync.Mutex
	statsCache    map[string]statsCacheEntry
	inFlightStats map[string]*statsCall
}

func NewPayloadLogger(sqlite *storage.SQLiteDB, logFS *storage.LogFS) *PayloadLogger {
	return &PayloadLogger{
		sqlite:        sqlite,
		logFS:         logFS,
		statsCache:    make(map[string]statsCacheEntry),
		inFlightStats: make(map[string]*statsCall),
	}
}

func (l *PayloadLogger) ClearStatsCache() {
	l.statsMu.Lock()
	l.statsCache = make(map[string]statsCacheEntry)
	l.statsMu.Unlock()
}

func (l *PayloadLogger) ResetMemoryStore() {
	l.memMu.Lock()
	l.memoryStore = nil
	l.memMu.Unlock()
	l.ClearStatsCache()
}

func (l *PayloadLogger) SaveTransaction(params types.SaveTransactionParams) {
	tz := params.TimeZone
	if strings.TrimSpace(tz) == "" {
		tz = "Asia/Shanghai"
	}
	loc := loadLocation(tz)
	now := time.Now()
	localNow := now.In(loc)

	dateStr := localNow.Format("2006-01-02")
	hourStr := localNow.Format("15")
	minSec := localNow.Format("0405")

	txID := params.TransactionID
	if txID == "" {
		txID = requtil.NewUUIDv4()
	}
	filename := fmt.Sprintf("%s_%s.json", minSec, txID)
	r2Key := fmt.Sprintf("logs/%s/%s/%s", dateStr, hourStr, filename)
	timestamp := now.UTC().Format("2006-01-02T15:04:05.000Z")
	method := params.Method
	if method == "" {
		method = "POST"
	}

	resolvedStatus := params.Status
	if !params.HasExplicitStatus {
		resolvedStatus = 200
		if resMap, ok := params.Response.(map[string]any); ok && resMap != nil {
			if resMap["error"] != nil || resMap["type"] == "error" {
				resolvedStatus = 500
			}
		}
	}

	reqMap, _ := params.ClientRequest.(map[string]any)
	upReqMap, _ := params.UpstreamRequest.(map[string]any)

	isStream := params.IsStream
	if !params.HasExplicitIsStream && reqMap != nil {
		isStream, _ = reqMap["stream"].(bool)
	}

	protocol := params.Protocol
	if protocol == "" {
		if strings.HasPrefix(params.ReqPath, "/v1beta") || strings.HasPrefix(params.ReqPath, "/v1/models") {
			protocol = "gemini"
		} else {
			protocol = "claude"
		}
	}

	var originalModel string
	if params.OriginalModel != "" {
		originalModel = params.OriginalModel
	} else if reqMap != nil {
		originalModel, _ = reqMap["model"].(string)
	}
	if originalModel == "" && upReqMap != nil {
		originalModel, _ = upReqMap["model"].(string)
	}
	if originalModel == "" && params.ReqPath != "" {
		if m := reqPathModelRe.FindStringSubmatch(params.ReqPath); len(m) == 2 {
			originalModel = m[1]
		}
	}

	targetModel := params.TargetModel
	if targetModel == "" && upReqMap != nil {
		targetModel, _ = upReqMap["model"].(string)
	}
	if targetModel == "" {
		targetModel = originalModel
	}

	clientReqObj := params.ClientRequest
	if params.ClientRequestSerialized == "" || rawMediaHintRe.MatchString(params.ClientRequestSerialized) {
		clientReqObj = OmitRequestMediaBase64(params.ClientRequest)
	}
	upstreamReqObj := params.UpstreamRequest
	if params.UpstreamRequestSerialized == "" || rawMediaHintRe.MatchString(params.UpstreamRequestSerialized) {
		upstreamReqObj = OmitRequestMediaBase64(params.UpstreamRequest)
	}
	responseObj := params.Response

	forceValidate := resolvedStatus == 400
	var clientJSON string
	var clientSize int64
	if params.ClientRequestSerialized != "" && (clientReqObj == nil || !rawMediaHintRe.MatchString(params.ClientRequestSerialized)) {
		clientJSON = ensureSafeSerializedJSON(params.ClientRequestSerialized, forceValidate)
		clientSize = int64(len(clientJSON))
	} else {
		clientJSON, clientSize = serializePayloadOnce(clientReqObj)
	}

	var upstreamJSON string
	var upstreamSize int64
	if params.UpstreamRequestSerialized != "" && (upstreamReqObj == nil || !rawMediaHintRe.MatchString(params.UpstreamRequestSerialized)) {
		upstreamJSON = ensureSafeSerializedJSON(params.UpstreamRequestSerialized, forceValidate)
		upstreamSize = int64(len(upstreamJSON))
	} else {
		upstreamJSON, upstreamSize = serializePayloadOnce(upstreamReqObj)
	}

	var resJSON string
	var resSize int64
	if params.ResponseSerialized != "" {
		resJSON = ensureSafeSerializedJSON(params.ResponseSerialized, forceValidate)
		resSize = int64(len(resJSON))
	} else {
		resJSON, resSize = serializePayloadOnce(responseObj)
	}

	var changed bool
	clientJSON, clientSize, clientReqObj, changed = applyHintGatedSanitization(clientJSON, clientSize, clientReqObj)
	_ = changed
	upstreamJSON, upstreamSize, upstreamReqObj, changed = applyHintGatedSanitization(upstreamJSON, upstreamSize, upstreamReqObj)
	_ = changed
	resJSON, resSize, responseObj, changed = applyHintGatedSanitization(resJSON, resSize, responseObj)
	_ = changed

	reqSize := clientSize
	if clientJSON == "null" {
		reqSize = upstreamSize
	}

	var tokenUsage *types.TokenUsage
	if params.HasExplicitTokenUsage {
		tokenUsage = requtil.NormalizeTokenUsage(params.TokenUsage)
	} else if resolvedStatus >= 200 && resolvedStatus < 300 {
		if params.Response != nil {
			tokenUsage = requtil.ExtractTokenUsageFromResponse(params.Response)
		} else if params.ResponseSerialized != "" &&
			(strings.Contains(params.ResponseSerialized, `"usageMetadata"`) || strings.Contains(params.ResponseSerialized, `"usage"`)) {
			tokenUsage = requtil.ExtractTokenUsageFromSseJsonString(params.ResponseSerialized)
		}
	}

	var reqPathPtr *string
	if params.ReqPath != "" {
		rp := params.ReqPath
		reqPathPtr = &rp
	}
	var origModelPtr *string
	if originalModel != "" {
		om := originalModel
		origModelPtr = &om
	}
	var targetModelPtr *string
	if targetModel != "" {
		tm := targetModel
		targetModelPtr = &tm
	}
	var accountPtr *string
	if params.Account != "" {
		acc := params.Account
		accountPtr = &acc
	}
	var serverNamePtr *string
	if params.ServerName != "" {
		sn := params.ServerName
		serverNamePtr = &sn
	}

	memRecord := types.LogDetailRecord{
		ID:              txID,
		Timestamp:       timestamp,
		Date:            dateStr,
		Hour:            hourStr,
		Filename:        filename,
		Protocol:        protocol,
		ReqPath:         reqPathPtr,
		Method:          method,
		Status:          resolvedStatus,
		DurationMs:      params.DurationMs,
		IsStream:        isStream,
		OriginalModel:   origModelPtr,
		TargetModel:     targetModelPtr,
		Account:         accountPtr,
		ServerIndex:     params.ServerIndex,
		ServerName:      serverNamePtr,
		ReqSize:         reqSize,
		ResSize:         resSize,
		TokenUsage:      tokenUsage,
		ClientRequest:   clientReqObj,
		UpstreamRequest: upstreamReqObj,
		Response:        responseObj,
	}

	var wg sync.WaitGroup
	fsWriteFailed := false

	if l.logFS != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			metaOnly := struct {
				ID            string            `json:"id"`
				Timestamp     string            `json:"timestamp"`
				Date          string            `json:"date"`
				Hour          string            `json:"hour"`
				Filename      string            `json:"filename"`
				Protocol      string            `json:"protocol"`
				ReqPath       *string           `json:"reqPath"`
				Method        string            `json:"method"`
				Status        int               `json:"status"`
				DurationMs    *int64            `json:"durationMs"`
				IsStream      bool              `json:"isStream"`
				OriginalModel *string           `json:"originalModel"`
				TargetModel   *string           `json:"targetModel"`
				Account       *string           `json:"account"`
				ServerIndex   *int              `json:"serverIndex"`
				ServerName    *string           `json:"serverName"`
				ReqSize       int64             `json:"reqSize"`
				ResSize       int64             `json:"resSize"`
				TokenUsage    *types.TokenUsage `json:"tokenUsage"`
			}{
				ID:            txID,
				Timestamp:     timestamp,
				Date:          dateStr,
				Hour:          hourStr,
				Filename:      filename,
				Protocol:      protocol,
				ReqPath:       reqPathPtr,
				Method:        method,
				Status:        resolvedStatus,
				DurationMs:    params.DurationMs,
				IsStream:      isStream,
				OriginalModel: origModelPtr,
				TargetModel:   targetModelPtr,
				Account:       accountPtr,
				ServerIndex:   params.ServerIndex,
				ServerName:    serverNamePtr,
				ReqSize:       reqSize,
				ResSize:       resSize,
				TokenUsage:    tokenUsage,
			}
			metaBytes, err := types.MarshalJSONNoEscape(metaOnly)
			if err != nil {
				fsWriteFailed = true
				return
			}
			var buf bytes.Buffer
			buf.Write(metaBytes[:len(metaBytes)-1])
			buf.WriteString(`,"clientRequest":`)
			buf.WriteString(clientJSON)
			buf.WriteString(`,"upstreamRequest":`)
			buf.WriteString(upstreamJSON)
			buf.WriteString(`,"response":`)
			buf.WriteString(resJSON)
			buf.WriteByte('}')
			if err := l.logFS.Put(r2Key, buf.Bytes()); err != nil {
				fsWriteFailed = true
			}
		}()
	}

	if l.sqlite != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := l.sqlite.EnsureSchema(); err != nil {
				return
			}
			isStreamInt := 0
			if isStream {
				isStreamInt = 1
			}
			var inTok, outTok, thoTok, cacTok, totTok any
			if tokenUsage != nil {
				if tokenUsage.InputTokens != nil {
					inTok = *tokenUsage.InputTokens
				}
				if tokenUsage.OutputTokens != nil {
					outTok = *tokenUsage.OutputTokens
				}
				if tokenUsage.ThoughtsTokens != nil {
					thoTok = *tokenUsage.ThoughtsTokens
				}
				if tokenUsage.CachedTokens != nil {
					cacTok = *tokenUsage.CachedTokens
				}
				if tokenUsage.TotalTokens != nil {
					totTok = *tokenUsage.TotalTokens
				}
			}
			var durVal any
			if params.DurationMs != nil {
				durVal = *params.DurationMs
			}
			var srvIdxVal any
			if params.ServerIndex != nil {
				srvIdxVal = *params.ServerIndex
			}

			_, _ = l.sqlite.DB().Exec(
				`INSERT INTO request_logs (
					id, timestamp, date, hour, filename, r2_key, protocol, req_path, method, status,
					duration_ms, original_model, target_model, is_stream, client_key_masked, server_index,
					server_name, req_size, res_size, input_tokens, output_tokens, thoughts_tokens,
					cached_tokens, total_tokens
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				txID, timestamp, dateStr, hourStr, filename, r2Key, protocol, nullableString(reqPathPtr), method, resolvedStatus,
				durVal, nullableString(origModelPtr), nullableString(targetModelPtr), isStreamInt, nullableString(accountPtr), srvIdxVal,
				nullableString(serverNamePtr), reqSize, resSize, inTok, outTok, thoTok, cacTok, totTok,
			)
		}()
	}

	wg.Wait()

	if l.logFS == nil || fsWriteFailed {
		if memRecord.ClientRequest == nil && clientJSON != "null" {
			var parsed any
			if err := json.Unmarshal([]byte(clientJSON), &parsed); err == nil {
				memRecord.ClientRequest = parsed
			} else {
				memRecord.ClientRequest = clientJSON
			}
		}
		if memRecord.UpstreamRequest == nil && upstreamJSON != "null" {
			var parsed any
			if err := json.Unmarshal([]byte(upstreamJSON), &parsed); err == nil {
				memRecord.UpstreamRequest = parsed
			} else {
				memRecord.UpstreamRequest = upstreamJSON
			}
		}
		if memRecord.Response == nil && resJSON != "null" {
			var parsed any
			if err := json.Unmarshal([]byte(resJSON), &parsed); err == nil {
				memRecord.Response = parsed
			} else {
				memRecord.Response = resJSON
			}
		}
		l.memMu.Lock()
		l.memoryStore = append([]types.LogDetailRecord{memRecord}, l.memoryStore...)
		if len(l.memoryStore) > maxMemoryLogRecords {
			l.memoryStore = l.memoryStore[:maxMemoryLogRecords]
		}
		l.memMu.Unlock()
	}
}

func nullableString(p *string) any {
	if p == nil {
		return nil
	}
	return *p
}

type ListLogsResult struct {
	Tree      types.LogTreeStructure `json:"tree"`
	HourCount int                    `json:"hourCount"`
	Total     int                    `json:"total"`
	Page      int                    `json:"page"`
	Limit     int                    `json:"limit"`
	Logs      []types.LogItem        `json:"logs"`
}

func (l *PayloadLogger) ListLogs(page, limit int, filterDate, filterHour string) (ListLogsResult, error) {
	if limit < 1 {
		limit = 50
	} else if limit > 200 {
		limit = 200
	}
	if page < 1 {
		page = 1
	}

	if l.sqlite != nil {
		if err := l.sqlite.EnsureSchema(); err != nil {
			return ListLogsResult{}, err
		}

		rows, err := l.sqlite.DB().Query(`SELECT date, hour, COUNT(*) as count FROM request_logs GROUP BY date, hour ORDER BY date DESC, hour DESC`)
		if err != nil {
			return ListLogsResult{}, err
		}
		tree := make(types.LogTreeStructure)
		var datesList []string
		for rows.Next() {
			var d, h string
			var cnt int
			if scanErr := rows.Scan(&d, &h, &cnt); scanErr != nil {
				_ = rows.Close()
				return ListLogsResult{}, scanErr
			}
			if _, ok := tree[d]; !ok {
				tree[d] = make(map[string]int)
				datesList = append(datesList, d)
			}
			tree[d][h] += cnt
		}
		_ = rows.Close()

		targetDate := filterDate
		targetHour := filterHour
		if targetDate == "" && len(datesList) > 0 {
			targetDate = datesList[0]
		}
		if targetDate != "" && targetHour == "" {
			if hoursMap, ok := tree[targetDate]; ok && len(hoursMap) > 0 {
				hours := make([]string, 0, len(hoursMap))
				for h := range hoursMap {
					hours = append(hours, h)
				}
				sort.Slice(hours, func(i, j int) bool {
					hi, _ := strconv.Atoi(hours[i])
					hj, _ := strconv.Atoi(hours[j])
					return hj < hi
				})
				targetHour = hours[0]
			}
		}

		if targetDate == "" {
			return ListLogsResult{
				Tree:  tree,
				Page:  page,
				Limit: limit,
				Logs:  []types.LogItem{},
			}, nil
		}

		isAllHours := targetHour == "all" || targetHour == ""
		total := 0
		if dateHours, ok := tree[targetDate]; ok {
			if isAllHours {
				for _, c := range dateHours {
					total += c
				}
			} else {
				total = dateHours[targetHour]
			}
		}

		effectivePage := page
		if total > 0 && (page-1)*limit >= total {
			effectivePage = int(math.Ceil(float64(total) / float64(limit)))
			if effectivePage < 1 {
				effectivePage = 1
			}
		}
		offset := (effectivePage - 1) * limit

		var logRows *sql.Rows
		if isAllHours {
			logRows, err = l.sqlite.DB().Query(
				`SELECT id, timestamp, date, hour, filename, r2_key, protocol, req_path, method, status, duration_ms, original_model, target_model, is_stream, client_key_masked, server_index, server_name, req_size, res_size, input_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens FROM request_logs WHERE date = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?`,
				targetDate, limit, offset,
			)
		} else {
			logRows, err = l.sqlite.DB().Query(
				`SELECT id, timestamp, date, hour, filename, r2_key, protocol, req_path, method, status, duration_ms, original_model, target_model, is_stream, client_key_masked, server_index, server_name, req_size, res_size, input_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens FROM request_logs WHERE date = ? AND hour = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?`,
				targetDate, targetHour, limit, offset,
			)
		}
		if err != nil {
			return ListLogsResult{}, err
		}
		defer logRows.Close()

		logs := make([]types.LogItem, 0)
		for logRows.Next() {
			var (
				id, ts, d, h, fname, proto, mthd                                              string
				r2Key, reqPath, origModel, targetModel, account, serverName                   sql.NullString
				status, isStreamInt                                                           int
				durMs, serverIdx, reqSz, resSz, inTok, outTok, thoTok, cacTok, totTok         sql.NullInt64
			)
			if scanErr := logRows.Scan(
				&id, &ts, &d, &h, &fname, &r2Key, &proto, &reqPath, &mthd, &status,
				&durMs, &origModel, &targetModel, &isStreamInt, &account, &serverIdx, &serverName,
				&reqSz, &resSz, &inTok, &outTok, &thoTok, &cacTok, &totTok,
			); scanErr != nil {
				return ListLogsResult{}, scanErr
			}

			if proto == "" {
				proto = "claude"
			}
			if mthd == "" {
				mthd = "POST"
			}
			r2KeyStr := r2Key.String
			if !r2Key.Valid || r2KeyStr == "" {
				r2KeyStr = fmt.Sprintf("logs/%s/%s/%s", d, h, fname)
			}

			origPtr := nullStrToPtr(origModel)
			targPtr := nullStrToPtr(targetModel)
			modelPtr := targPtr
			if modelPtr == nil {
				modelPtr = origPtr
			}

			durPtr := nullInt64ToPtr(durMs)
			logs = append(logs, types.LogItem{
				ID:             id,
				Date:           d,
				Hour:           h,
				Filename:       fname,
				Path:           fmt.Sprintf("%s/%s/%s", d, h, fname),
				ReqPath:        nullStrToPtr(reqPath),
				Method:         mthd,
				Timestamp:      ts,
				Status:         status,
				IsStream:       isStreamInt != 0,
				Duration:       durPtr,
				DurationMs:     durPtr,
				Model:          modelPtr,
				OriginalModel:  origPtr,
				TargetModel:    targPtr,
				Account:        nullStrToPtr(account),
				ServerIndex:    nullInt64ToIntPtr(serverIdx),
				ServerName:     nullStrToPtr(serverName),
				Protocol:       proto,
				R2Key:          &r2KeyStr,
				ReqSize:        reqSz.Int64,
				ResSize:        resSz.Int64,
				InputTokens:    nonNegNullInt64(inTok),
				OutputTokens:   nonNegNullInt64(outTok),
				ThoughtsTokens: nonNegNullInt64(thoTok),
				CachedTokens:   nonNegNullInt64(cacTok),
				TotalTokens:    nonNegNullInt64(totTok),
			})
		}

		return ListLogsResult{
			Tree:      tree,
			HourCount: total,
			Total:     total,
			Page:      effectivePage,
			Limit:     limit,
			Logs:      logs,
		}, nil
	}

	// Memory fallback
	l.memMu.Lock()
	memCopy := make([]types.LogDetailRecord, len(l.memoryStore))
	copy(memCopy, l.memoryStore)
	l.memMu.Unlock()

	tree := make(types.LogTreeStructure)
	var datesList []string
	for _, r := range memCopy {
		if _, ok := tree[r.Date]; !ok {
			tree[r.Date] = make(map[string]int)
			datesList = append(datesList, r.Date)
		}
		tree[r.Date][r.Hour]++
	}

	targetDate := filterDate
	targetHour := filterHour
	if targetDate == "" && len(datesList) > 0 {
		targetDate = datesList[0]
	}
	if targetDate != "" && targetHour == "" {
		if hoursMap := tree[targetDate]; len(hoursMap) > 0 {
			hours := make([]string, 0, len(hoursMap))
			for h := range hoursMap {
				hours = append(hours, h)
			}
			sort.Slice(hours, func(i, j int) bool {
				hi, _ := strconv.Atoi(hours[i])
				hj, _ := strconv.Atoi(hours[j])
				return hj < hi
			})
			targetHour = hours[0]
		}
	}

	if targetDate == "" {
		return ListLogsResult{
			Tree:  tree,
			Page:  page,
			Limit: limit,
			Logs:  []types.LogItem{},
		}, nil
	}

	isAllHours := targetHour == "all" || targetHour == ""
	var filtered []types.LogDetailRecord
	for _, r := range memCopy {
		if r.Date != targetDate {
			continue
		}
		if !isAllHours && r.Hour != targetHour {
			continue
		}
		filtered = append(filtered, r)
	}

	total := len(filtered)
	hourCount := total
	if !isAllHours {
		hourCount = tree[targetDate][targetHour]
	}

	effectivePage := page
	if total > 0 && (page-1)*limit >= total {
		effectivePage = int(math.Ceil(float64(total) / float64(limit)))
		if effectivePage < 1 {
			effectivePage = 1
		}
	}
	offset := (effectivePage - 1) * limit
	end := offset + limit
	if offset > total {
		offset = total
	}
	if end > total {
		end = total
	}

	paged := filtered[offset:end]
	logs := make([]types.LogItem, 0, len(paged))
	for _, r := range paged {
		modelPtr := r.TargetModel
		if modelPtr == nil {
			modelPtr = r.OriginalModel
		}
		r2KeyStr := fmt.Sprintf("logs/%s/%s/%s", r.Date, r.Hour, r.Filename)
		var inTok, outTok, thoTok, cacTok, totTok *int64
		if r.TokenUsage != nil {
			inTok = r.TokenUsage.InputTokens
			outTok = r.TokenUsage.OutputTokens
			thoTok = r.TokenUsage.ThoughtsTokens
			cacTok = r.TokenUsage.CachedTokens
			totTok = r.TokenUsage.TotalTokens
		}
		logs = append(logs, types.LogItem{
			ID:             r.ID,
			Date:           r.Date,
			Hour:           r.Hour,
			Filename:       r.Filename,
			Path:           fmt.Sprintf("%s/%s/%s", r.Date, r.Hour, r.Filename),
			ReqPath:        r.ReqPath,
			Method:         r.Method,
			Timestamp:      r.Timestamp,
			Status:         r.Status,
			IsStream:       r.IsStream,
			Duration:       r.DurationMs,
			DurationMs:     r.DurationMs,
			Model:          modelPtr,
			OriginalModel:  r.OriginalModel,
			TargetModel:    r.TargetModel,
			Account:        r.Account,
			ServerIndex:    r.ServerIndex,
			ServerName:     r.ServerName,
			Protocol:       r.Protocol,
			R2Key:          &r2KeyStr,
			ReqSize:        r.ReqSize,
			ResSize:        r.ResSize,
			InputTokens:    inTok,
			OutputTokens:   outTok,
			ThoughtsTokens: thoTok,
			CachedTokens:   cacTok,
			TotalTokens:    totTok,
		})
	}

	return ListLogsResult{
		Tree:      tree,
		HourCount: hourCount,
		Total:     total,
		Page:      effectivePage,
		Limit:     limit,
		Logs:      logs,
	}, nil
}

func validLogSegment(seg string) bool {
	if seg == "" || seg == "." || seg == ".." {
		return false
	}
	return !strings.ContainsAny(seg, `/\`)
}

func (l *PayloadLogger) OpenLogDetailStream(date, hour, filename string) (io.ReadCloser, error) {
	if l.logFS == nil || !validLogSegment(date) || !validLogSegment(hour) || !validLogSegment(filename) {
		return nil, nil
	}
	key := fmt.Sprintf("logs/%s/%s/%s", date, hour, filename)
	return l.logFS.Open(key)
}

func (l *PayloadLogger) GetLogDetail(date, hour, filename string) (*types.LogDetailRecord, error) {
	if !validLogSegment(date) || !validLogSegment(hour) || !validLogSegment(filename) {
		return nil, nil
	}

	if l.logFS != nil {
		key := fmt.Sprintf("logs/%s/%s/%s", date, hour, filename)
		if raw, err := l.logFS.Read(key); err == nil && len(raw) > 0 {
			var detail types.LogDetailRecord
			if uErr := json.Unmarshal(raw, &detail); uErr == nil {
				if detail.Protocol == "" {
					detail.Protocol = "claude"
				}
				if detail.Method == "" {
					detail.Method = "POST"
				}
				detail.TokenUsage = requtil.NormalizeTokenUsage(detail.TokenUsage)
				return &detail, nil
			}
		}
	}

	if mem := l.findMemoryRecord(date, hour, filename); mem != nil {
		return mem, nil
	}

	if l.sqlite != nil {
		if err := l.sqlite.EnsureSchema(); err != nil {
			return nil, err
		}
		var (
			id, ts, d, h, fname, proto, mthd                          string
			reqPath, origModel, targetModel, account, serverName      sql.NullString
			status, isStreamInt                                       int
			durMs, serverIdx, reqSz, resSz, inTok, outTok, thoTok, cacTok, totTok sql.NullInt64
		)
		row := l.sqlite.DB().QueryRow(
			`SELECT id, timestamp, date, hour, filename, protocol, req_path, method, status, duration_ms, original_model, target_model, is_stream, client_key_masked, server_index, server_name, req_size, res_size, input_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens FROM request_logs WHERE date = ? AND hour = ? AND filename = ? LIMIT 1`,
			date, hour, filename,
		)
		if err := row.Scan(
			&id, &ts, &d, &h, &fname, &proto, &reqPath, &mthd, &status, &durMs,
			&origModel, &targetModel, &isStreamInt, &account, &serverIdx, &serverName,
			&reqSz, &resSz, &inTok, &outTok, &thoTok, &cacTok, &totTok,
		); err == nil {
			if proto == "" {
				proto = "claude"
			}
			if mthd == "" {
				mthd = "POST"
			}
			tok := requtil.NormalizeTokenUsage(&types.TokenUsage{
				InputTokens:    nonNegNullInt64(inTok),
				OutputTokens:   nonNegNullInt64(outTok),
				ThoughtsTokens: nonNegNullInt64(thoTok),
				CachedTokens:   nonNegNullInt64(cacTok),
				TotalTokens:    nonNegNullInt64(totTok),
			})
			return &types.LogDetailRecord{
				ID:            id,
				Timestamp:     ts,
				Date:          d,
				Hour:          h,
				Filename:      fname,
				Protocol:      proto,
				ReqPath:       nullStrToPtr(reqPath),
				Method:        mthd,
				Status:        status,
				DurationMs:    nullInt64ToPtr(durMs),
				IsStream:      isStreamInt != 0,
				OriginalModel: nullStrToPtr(origModel),
				TargetModel:   nullStrToPtr(targetModel),
				Account:       nullStrToPtr(account),
				ServerIndex:   nullInt64ToIntPtr(serverIdx),
				ServerName:    nullStrToPtr(serverName),
				ReqSize:       reqSz.Int64,
				ResSize:       resSz.Int64,
				TokenUsage:    tok,
			}, nil
		}
	}

	return nil, nil
}

func (l *PayloadLogger) findMemoryRecord(date, hour, filename string) *types.LogDetailRecord {
	l.memMu.Lock()
	defer l.memMu.Unlock()
	for _, r := range l.memoryStore {
		if r.Date == date && r.Hour == hour && r.Filename == filename {
			cloned := r
			return &cloned
		}
	}
	return nil
}

func (l *PayloadLogger) ClearLogs(date string) (int64, error) {
	l.ClearStatsCache()

	var deleted int64
	if l.sqlite != nil {
		if err := l.sqlite.EnsureSchema(); err != nil {
			return 0, err
		}
		var res sql.Result
		var err error
		if date != "" {
			res, err = l.sqlite.DB().Exec(`DELETE FROM request_logs WHERE date = ?`, date)
		} else {
			res, err = l.sqlite.DB().Exec(`DELETE FROM request_logs`)
		}
		if err != nil {
			return 0, err
		}
		deleted, _ = res.RowsAffected()
	} else {
		l.memMu.Lock()
		if date != "" {
			kept := make([]types.LogDetailRecord, 0, len(l.memoryStore))
			for _, r := range l.memoryStore {
				if r.Date == date {
					deleted++
				} else {
					kept = append(kept, r)
				}
			}
			l.memoryStore = kept
		} else {
			deleted = int64(len(l.memoryStore))
			l.memoryStore = nil
		}
		l.memMu.Unlock()
	}

	if l.logFS != nil {
		prefix := "logs/"
		if date != "" && validLogSegment(date) {
			prefix = "logs/" + date + "/"
		}
		_, _ = l.logFS.DeletePrefixDirectory(prefix)
	}

	return deleted, nil
}

func (l *PayloadLogger) CleanupExpiredLogs(retentionDays int, timeZone string) (int64, error) {
	if retentionDays <= 0 {
		return 0, nil
	}
	loc := loadLocation(timeZone)
	cutoff := time.Now().In(loc).AddDate(0, 0, -retentionDays)
	cutoffStr := cutoff.Format("2006-01-02")

	var deleted int64
	if l.sqlite != nil {
		if err := l.sqlite.EnsureSchema(); err != nil {
			return 0, err
		}
		res, err := l.sqlite.DB().Exec(`DELETE FROM request_logs WHERE date < ?`, cutoffStr)
		if err != nil {
			return 0, err
		}
		deleted, _ = res.RowsAffected()
	} else {
		l.memMu.Lock()
		kept := make([]types.LogDetailRecord, 0, len(l.memoryStore))
		for _, r := range l.memoryStore {
			if r.Date < cutoffStr {
				deleted++
			} else {
				kept = append(kept, r)
			}
		}
		l.memoryStore = kept
		l.memMu.Unlock()
	}

	if l.logFS != nil {
		_, _ = l.logFS.DeleteLogsBeforeDate(cutoffStr)
	}

	return deleted, nil
}

// GetStats aggregates traffic metrics over "today" (PST midnight reset) or trailing hours (<=0 rejected by caller).
func (l *PayloadLogger) GetStats(isToday bool, rangeHours int, timeZone string) (types.StatsResult, error) {
	if strings.TrimSpace(timeZone) == "" {
		timeZone = "Asia/Shanghai"
	}
	rangeKey := strconv.Itoa(rangeHours)
	if isToday {
		rangeKey = "today"
	}
	cacheKey := rangeKey + ":" + timeZone

	l.statsMu.Lock()
	if entry, ok := l.statsCache[cacheKey]; ok && time.Since(entry.timestamp) < statsCacheTTL {
		l.statsMu.Unlock()
		return entry.data, nil
	}
	if call, ok := l.inFlightStats[cacheKey]; ok {
		l.statsMu.Unlock()
		call.wg.Wait()
		return call.res, call.err
	}
	call := &statsCall{}
	call.wg.Add(1)
	l.inFlightStats[cacheKey] = call
	l.statsMu.Unlock()

	res, err := l.computeStats(isToday, rangeHours, timeZone)

	l.statsMu.Lock()
	delete(l.inFlightStats, cacheKey)
	if err == nil {
		l.statsCache[cacheKey] = statsCacheEntry{timestamp: time.Now(), data: res}
	}
	l.statsMu.Unlock()

	call.res = res
	call.err = err
	call.wg.Done()
	return res, err
}

type bucketAccumulator struct {
	total          int
	success        int
	error          int
	totalDuration  int64
	durationCount  int
	models         map[string]int
	modelDurations map[string]*modelDurationAcc
	modelNodes     map[string]map[string]*types.ModelNodeMetrics
	tokens         types.TokenUsageTotals
	modelTokens    map[string]*types.TokenUsageTotals
}

type modelDurationAcc struct {
	totalDuration int64
	durationCount int
}

func newBucketAccumulator() *bucketAccumulator {
	return &bucketAccumulator{
		models:         make(map[string]int),
		modelDurations: make(map[string]*modelDurationAcc),
		modelNodes:     make(map[string]map[string]*types.ModelNodeMetrics),
		modelTokens:    make(map[string]*types.TokenUsageTotals),
	}
}

func hasPositiveTokens(t types.TokenUsageTotals) bool {
	return t.InputTokens > 0 || t.OutputTokens > 0 || t.ThoughtsTokens > 0 || t.CachedTokens > 0 || t.TotalTokens > 0
}

func (b *bucketAccumulator) accumulate(
	isError bool,
	reqCount int,
	durationCount int,
	totalDuration int64,
	modelName string,
	serverIndex *int,
	tok types.TokenUsageTotals,
) {
	b.total += reqCount
	if isError {
		b.error += reqCount
	} else {
		b.success += reqCount
		b.totalDuration += totalDuration
		b.durationCount += durationCount

		if hasPositiveTokens(tok) {
			b.tokens.InputTokens += tok.InputTokens
			b.tokens.OutputTokens += tok.OutputTokens
			b.tokens.ThoughtsTokens += tok.ThoughtsTokens
			b.tokens.CachedTokens += tok.CachedTokens
			b.tokens.TotalTokens += tok.TotalTokens

			if modelName != "" {
				mt, ok := b.modelTokens[modelName]
				if !ok {
					mt = &types.TokenUsageTotals{}
					b.modelTokens[modelName] = mt
				}
				mt.InputTokens += tok.InputTokens
				mt.OutputTokens += tok.OutputTokens
				mt.ThoughtsTokens += tok.ThoughtsTokens
				mt.CachedTokens += tok.CachedTokens
				mt.TotalTokens += tok.TotalTokens
			}
		}
	}

	if modelName != "" {
		if !isError {
			b.models[modelName] += reqCount
			if durationCount > 0 {
				md, ok := b.modelDurations[modelName]
				if !ok {
					md = &modelDurationAcc{}
					b.modelDurations[modelName] = md
				}
				md.totalDuration += totalDuration
				md.durationCount += durationCount
			}
		}

		rawBase := strings.TrimSpace(modelEffortTailRe.ReplaceAllString(modelName, ""))
		baseModel := rawBase
		if baseModel == "" {
			baseModel = modelName
		}
		nodesMap, ok := b.modelNodes[baseModel]
		if !ok {
			nodesMap = make(map[string]*types.ModelNodeMetrics)
			b.modelNodes[baseModel] = nodesMap
		}

		nodeKey := "legacy"
		if serverIndex != nil {
			nodeKey = fmt.Sprintf("node_%d", *serverIndex)
		}
		nm, ok := nodesMap[nodeKey]
		if !ok {
			nm = &types.ModelNodeMetrics{}
			nodesMap[nodeKey] = nm
		}
		nm.Requests += reqCount
		if isError {
			nm.Error += reqCount
		} else {
			nm.Success += reqCount
			nm.TotalDuration += totalDuration
			nm.DurationCount += durationCount
		}
	}
}

func (l *PayloadLogger) computeStats(isToday bool, rangeHours int, timeZone string) (types.StatsResult, error) {
	loc := loadLocation(timeZone)
	now := time.Now()
	nowMs := now.UnixMilli()

	// Fixed PST (UTC-8) midnight for Gemini daily quota window
	pstOffsetMs := int64(8 * 3600 * 1000)
	pstNow := time.UnixMilli(nowMs - pstOffsetMs).UTC()
	pstMidnightUTC := time.Date(pstNow.Year(), pstNow.Month(), pstNow.Day(), 0, 0, 0, 0, time.UTC)
	pstMidnightMs := pstMidnightUTC.UnixMilli() + pstOffsetMs

	var bucketMinutes int
	if isToday {
		spanMinutes := int((nowMs - pstMidnightMs) / 60000)
		if spanMinutes < 1 {
			spanMinutes = 1
		}
		bucketMinutes = ResolveDynamicBucketMinutes(spanMinutes)
	} else {
		if rangeHours <= 0 {
			rangeHours = 24
		}
		bucketMinutes = ResolveDynamicBucketMinutes(rangeHours * 60)
	}

	var bucketTimes []string
	var bucketAccs []*bucketAccumulator

	if bucketMinutes < 60 {
		bucketMs := int64(bucketMinutes) * 60000
		var windowStartMs int64
		var bucketCount int

		if isToday {
			windowStartMs = pstMidnightMs
			bucketCount = int((nowMs-windowStartMs)/bucketMs) + 1
			if bucketCount < 1 {
				bucketCount = 1
			}
		} else {
			localNow := now.In(loc)
			remMinutes := localNow.Minute() % bucketMinutes
			currentBucketStartMs := nowMs - (int64(remMinutes*60+localNow.Second())*1000 + (nowMs % 1000))
			bucketCount = int(math.Round(float64(rangeHours*60) / float64(bucketMinutes)))
			if bucketCount < 1 {
				bucketCount = 1
			}
			windowStartMs = currentBucketStartMs - int64(bucketCount-1)*bucketMs
		}

		bucketTimes = make([]string, bucketCount)
		bucketAccs = make([]*bucketAccumulator, bucketCount)
		for i := 0; i < bucketCount; i++ {
			t := time.UnixMilli(windowStartMs + int64(i)*bucketMs).In(loc)
			bucketTimes[i] = t.Format("2006-01-02 15:04")
			bucketAccs[i] = newBucketAccumulator()
		}

		if l.sqlite != nil {
			if err := l.sqlite.EnsureSchema(); err != nil {
				return types.StatsResult{}, err
			}
			indexDateBound := time.UnixMilli(windowStartMs - 86400000).In(loc).Format("2006-01-02")
			earliestISO := time.UnixMilli(windowStartMs).UTC().Format("2006-01-02T15:04:05.000Z")

			rows, err := l.sqlite.DB().Query(
				`SELECT substr(timestamp, 1, 16) as minute_bucket,
					CASE WHEN status >= 400 THEN 1 ELSE 0 END as is_error,
					COALESCE(NULLIF(target_model, ''), NULLIF(original_model, ''), 'unknown') as model,
					server_index,
					COUNT(*) as req_count,
					COUNT(duration_ms) as duration_count,
					COALESCE(SUM(duration_ms), 0) as total_duration,
					COALESCE(SUM(input_tokens), 0) as sum_input_tokens,
					COALESCE(SUM(output_tokens), 0) as sum_output_tokens,
					COALESCE(SUM(thoughts_tokens), 0) as sum_thoughts_tokens,
					COALESCE(SUM(cached_tokens), 0) as sum_cached_tokens,
					COALESCE(SUM(total_tokens), 0) as sum_total_tokens
				FROM request_logs
				WHERE date >= ? AND timestamp >= ?
				GROUP BY minute_bucket, is_error, model, server_index`,
				indexDateBound, earliestISO,
			)
			if err != nil {
				return types.StatsResult{}, err
			}
			defer rows.Close()

			for rows.Next() {
				var (
					mb, model                                                  string
					isErrInt, reqCnt, durCnt                                   int
					srvIdx                                                     sql.NullInt64
					totDur, sumIn, sumOut, sumTho, sumCac, sumTot              int64
				)
				if scanErr := rows.Scan(&mb, &isErrInt, &model, &srvIdx, &reqCnt, &durCnt, &totDur, &sumIn, &sumOut, &sumTho, &sumCac, &sumTot); scanErr != nil {
					return types.StatsResult{}, scanErr
				}
				tsMs, ok := parseMinuteBucketMs(mb)
				if !ok {
					continue
				}
				idx := int((tsMs - windowStartMs) / bucketMs)
				if idx < 0 || idx >= bucketCount {
					continue
				}
				mName := model
				if mName == "unknown" {
					mName = ""
				}
				bucketAccs[idx].accumulate(
					isErrInt == 1,
					reqCnt,
					durCnt,
					totDur,
					mName,
					nullInt64ToIntPtr(srvIdx),
					nonNegTokenTotals(sumIn, sumOut, sumTho, sumCac, sumTot),
				)
			}
		} else {
			l.memMu.Lock()
			memCopy := make([]types.LogDetailRecord, len(l.memoryStore))
			copy(memCopy, l.memoryStore)
			l.memMu.Unlock()

			for _, r := range memCopy {
				parsedTime, err := time.Parse(time.RFC3339Nano, r.Timestamp)
				if err != nil {
					continue
				}
				idx := int((parsedTime.UnixMilli() - windowStartMs) / bucketMs)
				if idx < 0 || idx >= bucketCount {
					continue
				}
				isErr := r.Status >= 400
				durCnt := 0
				var totDur int64
				if !isErr && r.DurationMs != nil {
					durCnt = 1
					totDur = *r.DurationMs
				}
				mName := ""
				if r.TargetModel != nil && *r.TargetModel != "" {
					mName = *r.TargetModel
				} else if r.OriginalModel != nil {
					mName = *r.OriginalModel
				}
				bucketAccs[idx].accumulate(isErr, 1, durCnt, totDur, mName, r.ServerIndex, tokenUsageToTotals(r.TokenUsage))
			}
		}
	} else {
		var trailingHours []string
		if isToday {
			hoursCount := pstNow.Hour() + 1
			trailingHours = make([]string, 0, hoursCount)
			for i := hoursCount - 1; i >= 0; i-- {
				t := time.UnixMilli(nowMs - int64(i)*3600000).In(loc)
				trailingHours = append(trailingHours, t.Format("2006-01-02 15:00"))
			}
		} else {
			trailingHours = make([]string, 0, rangeHours)
			for i := rangeHours - 1; i >= 0; i-- {
				t := time.UnixMilli(nowMs - int64(i)*3600000).In(loc)
				trailingHours = append(trailingHours, t.Format("2006-01-02 15:00"))
			}
		}

		bucketMap := make(map[string]*bucketAccumulator, len(trailingHours))
		bucketTimes = trailingHours
		bucketAccs = make([]*bucketAccumulator, len(trailingHours))
		for i, key := range trailingHours {
			acc := newBucketAccumulator()
			bucketMap[key] = acc
			bucketAccs[i] = acc
		}

		earliestDate := "1970-01-01"
		if len(trailingHours) > 0 && len(trailingHours[0]) >= 10 {
			earliestDate = trailingHours[0][:10]
		}

		if l.sqlite != nil {
			if err := l.sqlite.EnsureSchema(); err != nil {
				return types.StatsResult{}, err
			}
			rows, err := l.sqlite.DB().Query(
				`SELECT date, hour,
					CASE WHEN status >= 400 THEN 1 ELSE 0 END as is_error,
					COALESCE(NULLIF(target_model, ''), NULLIF(original_model, ''), 'unknown') as model,
					server_index,
					COUNT(*) as req_count,
					COUNT(duration_ms) as duration_count,
					COALESCE(SUM(duration_ms), 0) as total_duration,
					COALESCE(SUM(input_tokens), 0) as sum_input_tokens,
					COALESCE(SUM(output_tokens), 0) as sum_output_tokens,
					COALESCE(SUM(thoughts_tokens), 0) as sum_thoughts_tokens,
					COALESCE(SUM(cached_tokens), 0) as sum_cached_tokens,
					COALESCE(SUM(total_tokens), 0) as sum_total_tokens
				FROM request_logs
				WHERE date >= ?
				GROUP BY date, hour, is_error, model, server_index`,
				earliestDate,
			)
			if err != nil {
				return types.StatsResult{}, err
			}
			defer rows.Close()

			for rows.Next() {
				var (
					d, h, model                                                string
					isErrInt, reqCnt, durCnt                                   int
					srvIdx                                                     sql.NullInt64
					totDur, sumIn, sumOut, sumTho, sumCac, sumTot              int64
				)
				if scanErr := rows.Scan(&d, &h, &isErrInt, &model, &srvIdx, &reqCnt, &durCnt, &totDur, &sumIn, &sumOut, &sumTho, &sumCac, &sumTot); scanErr != nil {
					return types.StatsResult{}, scanErr
				}
				if len(h) == 1 {
					h = "0" + h
				}
				bucket := bucketMap[fmt.Sprintf("%s %s:00", d, h)]
				if bucket == nil {
					continue
				}
				mName := model
				if mName == "unknown" {
					mName = ""
				}
				bucket.accumulate(
					isErrInt == 1,
					reqCnt,
					durCnt,
					totDur,
					mName,
					nullInt64ToIntPtr(srvIdx),
					nonNegTokenTotals(sumIn, sumOut, sumTho, sumCac, sumTot),
				)
			}
		} else {
			l.memMu.Lock()
			memCopy := make([]types.LogDetailRecord, len(l.memoryStore))
			copy(memCopy, l.memoryStore)
			l.memMu.Unlock()

			for _, r := range memCopy {
				if r.Date < earliestDate {
					continue
				}
				h := r.Hour
				if len(h) == 1 {
					h = "0" + h
				}
				bucket := bucketMap[fmt.Sprintf("%s %s:00", r.Date, h)]
				if bucket == nil {
					continue
				}
				isErr := r.Status >= 400
				durCnt := 0
				var totDur int64
				if !isErr && r.DurationMs != nil {
					durCnt = 1
					totDur = *r.DurationMs
				}
				mName := ""
				if r.TargetModel != nil && *r.TargetModel != "" {
					mName = *r.TargetModel
				} else if r.OriginalModel != nil {
					mName = *r.OriginalModel
				}
				bucket.accumulate(isErr, 1, durCnt, totDur, mName, r.ServerIndex, tokenUsageToTotals(r.TokenUsage))
			}
		}
	}

	var rangeTotalLogs, rangeSuccessCount, rangeErrorCount, rangeDurationCount int
	var rangeTotalDurationMs int64
	var rangeTokenTotals types.TokenUsageTotals

	timeSeries := make([]types.TimeSeriesPoint, len(bucketTimes))
	for idx, timeLabel := range bucketTimes {
		bucket := bucketAccs[idx]
		rangeTotalLogs += bucket.total
		rangeSuccessCount += bucket.success
		rangeErrorCount += bucket.error
		rangeTotalDurationMs += bucket.totalDuration
		rangeDurationCount += bucket.durationCount

		rangeTokenTotals.InputTokens += bucket.tokens.InputTokens
		rangeTokenTotals.OutputTokens += bucket.tokens.OutputTokens
		rangeTokenTotals.ThoughtsTokens += bucket.tokens.ThoughtsTokens
		rangeTokenTotals.CachedTokens += bucket.tokens.CachedTokens
		rangeTokenTotals.TotalTokens += bucket.tokens.TotalTokens

		modelDurations := make(map[string]int64)
		for mName, md := range bucket.modelDurations {
			if md.durationCount > 0 {
				modelDurations[mName] = int64(math.Round(float64(md.totalDuration) / float64(md.durationCount)))
			}
		}

		modelNodes := make(map[string]map[string]types.ModelNodeMetrics, len(bucket.modelNodes))
		for bm, nodes := range bucket.modelNodes {
			nmCopy := make(map[string]types.ModelNodeMetrics, len(nodes))
			for nk, nv := range nodes {
				nmCopy[nk] = *nv
			}
			modelNodes[bm] = nmCopy
		}

		var avgDur int64
		if bucket.durationCount > 0 {
			avgDur = int64(math.Round(float64(bucket.totalDuration) / float64(bucket.durationCount)))
		}

		pt := types.TimeSeriesPoint{
			Time:           timeLabel,
			Total:          bucket.total,
			Success:        bucket.success,
			Error:          bucket.error,
			AvgDurationMs:  avgDur,
			Models:         bucket.models,
			ModelDurations: modelDurations,
			ModelNodes:     modelNodes,
			TotalTokens:    bucket.tokens.TotalTokens,
		}
		if hasPositiveTokens(bucket.tokens) {
			tCopy := bucket.tokens
			pt.Tokens = &tCopy
		}
		if len(bucket.modelTokens) > 0 {
			mtCopy := make(map[string]types.TokenUsageTotals, len(bucket.modelTokens))
			for mk, mv := range bucket.modelTokens {
				mtCopy[mk] = *mv
			}
			pt.ModelTokens = mtCopy
		}
		timeSeries[idx] = pt
	}

	var avgRangeDur int64
	if rangeDurationCount > 0 {
		avgRangeDur = int64(math.Round(float64(rangeTotalDurationMs) / float64(rangeDurationCount)))
	}

	return types.StatsResult{
		TotalLogs:     rangeTotalLogs,
		SampleSize:    rangeDurationCount,
		SuccessCount:  rangeSuccessCount,
		ErrorCount:    rangeErrorCount,
		AvgDurationMs: avgRangeDur,
		BucketMinutes: bucketMinutes,
		TimeSeries:    timeSeries,
		TokenUsage:    &rangeTokenTotals,
	}, nil
}

func parseMinuteBucketMs(raw string) (int64, bool) {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) == 16 {
		if !strings.Contains(trimmed, "T") {
			trimmed = strings.Replace(trimmed, " ", "T", 1)
		}
		trimmed += ":00.000Z"
	}
	if t, err := time.Parse(time.RFC3339Nano, trimmed); err == nil {
		return t.UnixMilli(), true
	}
	return 0, false
}

func nonNegTokenTotals(in, out, tho, cac, tot int64) types.TokenUsageTotals {
	clamp := func(v int64) int64 {
		if v < 0 {
			return 0
		}
		return v
	}
	return types.TokenUsageTotals{
		InputTokens:    clamp(in),
		OutputTokens:   clamp(out),
		ThoughtsTokens: clamp(tho),
		CachedTokens:   clamp(cac),
		TotalTokens:    clamp(tot),
	}
}

func tokenUsageToTotals(tu *types.TokenUsage) types.TokenUsageTotals {
	if tu == nil {
		return types.TokenUsageTotals{}
	}
	val := func(p *int64) int64 {
		if p == nil || *p < 0 {
			return 0
		}
		return *p
	}
	return types.TokenUsageTotals{
		InputTokens:    val(tu.InputTokens),
		OutputTokens:   val(tu.OutputTokens),
		ThoughtsTokens: val(tu.ThoughtsTokens),
		CachedTokens:   val(tu.CachedTokens),
		TotalTokens:    val(tu.TotalTokens),
	}
}

func nullStrToPtr(ns sql.NullString) *string {
	if !ns.Valid || ns.String == "" {
		return nil
	}
	s := ns.String
	return &s
}

func nullInt64ToPtr(ni sql.NullInt64) *int64 {
	if !ni.Valid {
		return nil
	}
	v := ni.Int64
	return &v
}

func nonNegNullInt64(ni sql.NullInt64) *int64 {
	if !ni.Valid || ni.Int64 < 0 {
		return nil
	}
	v := ni.Int64
	return &v
}

func nullInt64ToIntPtr(ni sql.NullInt64) *int {
	if !ni.Valid {
		return nil
	}
	v := int(ni.Int64)
	return &v
}
