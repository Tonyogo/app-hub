package requtil

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

const DefaultAdminSecretKey = "app-hub"

var (
	sensitiveStringHintRe = regexp.MustCompile(`(?i)[?&]key=|bearer\s`)
	queryKeyRedactionRe   = regexp.MustCompile(`(?i)([?&]key=)[^&\s]+`)
	bearerRedactionRe     = regexp.MustCompile(`(?i)(bearer\s+)[A-Za-z0-9_\-\.]+`)
)

func GetAdminSecretKey(envAdminKey string) string {
	if trimmed := strings.TrimSpace(envAdminKey); trimmed != "" {
		return trimmed
	}
	return DefaultAdminSecretKey
}

func NewUUIDv4() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func ExtractClientKey(r *http.Request) string {
	if k := strings.TrimSpace(r.Header.Get("x-api-key")); k != "" {
		return k
	}
	if k := strings.TrimSpace(r.Header.Get("x-goog-api-key")); k != "" {
		return k
	}
	if auth := r.Header.Get("authorization"); auth != "" {
		if len(auth) >= 7 && strings.EqualFold(auth[:7], "Bearer ") {
			if tok := strings.TrimSpace(auth[7:]); tok != "" {
				return tok
			}
		} else {
			fields := strings.Fields(auth)
			if len(fields) >= 2 && strings.EqualFold(fields[0], "bearer") {
				return strings.TrimSpace(strings.Join(fields[1:], " "))
			}
		}
	}
	if r.URL != nil {
		if qk := strings.TrimSpace(r.URL.Query().Get("key")); qk != "" {
			return qk
		}
	}
	return ""
}

func ExtractTimeoutMs(headers http.Header, defaultTimeoutMs int) int {
	raw := headers.Get("x-timeout-ms")
	if raw == "" {
		raw = headers.Get("timeout")
	}
	if raw != "" {
		if val, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil && val > 0 {
			return val
		}
	}
	return defaultTimeoutMs
}

func ExtractClientSchedulingStrategy(headers http.Header) string {
	raw := headers.Get("x-scheduling-strategy")
	if raw == "" {
		raw = headers.Get("x-strategy")
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case string(types.StrategyLeastUsed), string(types.StrategyRoundRobin), string(types.StrategyWeighted):
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return ""
	}
}

func StripKeyQueryParam(rawQuery string) string {
	if rawQuery == "" {
		return ""
	}
	clean := strings.TrimPrefix(rawQuery, "?")
	values, err := url.ParseQuery(clean)
	if err != nil {
		return ""
	}
	values.Del("key")
	encoded := values.Encode()
	if encoded == "" {
		return ""
	}
	return "?" + encoded
}

func MaskApiKey(key string) *string {
	trimmed := strings.TrimSpace(key)
	if trimmed == "" {
		return nil
	}
	if len(trimmed) < 10 {
		s := "***"
		return &s
	}
	s := trimmed[:6] + "..." + trimmed[len(trimmed)-4:]
	return &s
}

func IsJsonContentType(contentType string) bool {
	if strings.TrimSpace(contentType) == "" {
		return true
	}
	mediaType := strings.ToLower(strings.TrimSpace(strings.SplitN(contentType, ";", 2)[0]))
	return strings.Contains(mediaType, "application/json") || strings.Contains(mediaType, "+json")
}

var hopByHopAndEncodingHeaders = []string{
	"Content-Encoding",
	"Content-Length",
	"Transfer-Encoding",
	"Connection",
	"Keep-Alive",
	"Proxy-Authenticate",
	"Proxy-Authorization",
	"Te",
	"Trailers",
	"Upgrade",
}

func BuildSanitizedProxyResponseHeaders(upstreamHeaders http.Header, isStream bool, omitUpstreamHeaders bool) http.Header {
	out := make(http.Header)
	if !omitUpstreamHeaders && upstreamHeaders != nil {
		for k, vals := range upstreamHeaders {
			for _, v := range vals {
				out.Add(k, v)
			}
		}
		for _, h := range hopByHopAndEncodingHeaders {
			out.Del(h)
		}
	}
	out.Set("Access-Control-Allow-Origin", "*")
	if isStream {
		out.Set("Content-Type", "text/event-stream; charset=utf-8")
		out.Set("Cache-Control", "no-cache")
		out.Set("X-Accel-Buffering", "no")
	}
	return out
}

func BuildDirectClaudeHeaders(reqHeaders http.Header, effectiveApiKey string, adminSecretKey string, strategy string) http.Header {
	resolvedKey := strings.TrimSpace(effectiveApiKey)
	if resolvedKey == "" {
		resolvedKey = strings.TrimSpace(adminSecretKey)
	}
	h := make(http.Header)
	ct := "application/json"
	if reqHeaders != nil {
		if v := reqHeaders.Get("content-type"); v != "" {
			ct = v
		}
	}
	h.Set("content-type", ct)
	h.Set("x-api-key", resolvedKey)

	if reqHeaders != nil && reqHeaders.Get("anthropic-version") != "" {
		h.Set("anthropic-version", reqHeaders.Get("anthropic-version"))
	} else {
		h.Set("anthropic-version", "2023-06-01")
	}
	if reqHeaders != nil {
		if beta := reqHeaders.Get("anthropic-beta"); beta != "" {
			h.Set("anthropic-beta", beta)
		}
	}
	if strategy != "" {
		h.Set("x-scheduling-strategy", strategy)
	}
	return h
}

func BuildDirectGeminiHeaders(effectiveApiKey string, adminSecretKey string, strategy string, method string, contentType string) http.Header {
	h := make(http.Header)
	mUpper := strings.ToUpper(method)
	if mUpper != "GET" && mUpper != "HEAD" {
		ct := strings.TrimSpace(contentType)
		if ct == "" {
			ct = "application/json"
		}
		h.Set("content-type", ct)
	}
	resolvedKey := strings.TrimSpace(effectiveApiKey)
	if resolvedKey == "" {
		resolvedKey = strings.TrimSpace(adminSecretKey)
	}
	if resolvedKey != "" {
		h.Set("x-goog-api-key", resolvedKey)
	}
	if strategy != "" {
		h.Set("x-scheduling-strategy", strategy)
	}
	return h
}

func SanitizeData(data any) any {
	return sanitizeDataRec(data, 0)
}

func sanitizeDataRec(data any, depth int) any {
	if data == nil || depth > 12 {
		return data
	}
	switch v := data.(type) {
	case string:
		if len(v) < 6 || !sensitiveStringHintRe.MatchString(v) {
			return v
		}
		out := queryKeyRedactionRe.ReplaceAllString(v, "${1}***")
		out = bearerRedactionRe.ReplaceAllString(out, "${1}***")
		return out
	case []any:
		res := make([]any, len(v))
		changed := false
		for i, item := range v {
			s := sanitizeDataRec(item, depth+1)
			res[i] = s
			changed = true
		}
		if !changed {
			return v
		}
		return res
	case map[string]any:
		out := make(map[string]any, len(v))
		for k, val := range v {
			kLower := strings.ToLower(k)
			if (kLower == "key" || kLower == "apikey" || kLower == "api_key" || kLower == "x-goog-api-key" || kLower == "x-api-key") && isString(val) {
				masked := MaskApiKey(val.(string))
				if masked != nil {
					out[k] = *masked
				} else {
					out[k] = "***"
				}
				continue
			}
			if kLower == "authorization" && isString(val) {
				str := val.(string)
				if len(str) >= 7 && strings.EqualFold(str[:7], "bearer ") {
					out[k] = "Bearer ***"
				} else {
					out[k] = sanitizeDataRec(str, depth+1)
				}
				continue
			}
			if (k == "source" || k == "inlineData" || k == "inline_data") && isMap(val) {
				child := sanitizeDataRec(val, depth+1).(map[string]any)
				if d, ok := child["data"].(string); ok && len(d) > 256 {
					cloned := make(map[string]any, len(child))
					for ck, cv := range child {
						cloned[ck] = cv
					}
					cloned["data"] = "[base64_data_omitted]"
					out[k] = cloned
				} else {
					out[k] = child
				}
				continue
			}
			if k == "data" && isString(val) && len(val.(string)) > 256 &&
				(v["type"] == "base64" || truthy(v["mimeType"]) || truthy(v["media_type"]) || truthy(v["mime_type"])) {
				out[k] = "[base64_data_omitted]"
				continue
			}
			out[k] = sanitizeDataRec(val, depth+1)
		}
		return out
	default:
		return data
	}
}

func isString(v any) bool {
	_, ok := v.(string)
	return ok
}

func isMap(v any) bool {
	_, ok := v.(map[string]any)
	return ok
}

func truthy(v any) bool {
	if v == nil {
		return false
	}
	if s, ok := v.(string); ok {
		return s != ""
	}
	if b, ok := v.(bool); ok {
		return b
	}
	return true
}

func NormalizeClaudeError(errType string, message string, status int) types.NormalizedErrorResponse {
	if errType == "" {
		errType = "api_error"
	}
	if message == "" {
		message = "Internal gateway error"
	}
	return types.NormalizedErrorResponse{
		Type: "error",
		Error: types.NormalizedErrorDetail{
			Type:    errType,
			Message: message,
			Status:  status,
		},
	}
}

func ParseClaudeDirectBody(rawBodyText string) (map[string]any, string, bool) {
	var parsed any
	if err := json.Unmarshal([]byte(rawBodyText), &parsed); err != nil {
		return nil, "Invalid JSON request body", false
	}
	rec, ok := parsed.(map[string]any)
	if !ok || rec == nil {
		return nil, "Invalid JSON request body", false
	}
	modelStr, ok := rec["model"].(string)
	if !ok || strings.TrimSpace(modelStr) == "" {
		return nil, "Missing required parameter: 'model'", false
	}
	return rec, "", true
}
