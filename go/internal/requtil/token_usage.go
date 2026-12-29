package requtil

import (
	"encoding/json"
	"math"
	"regexp"
	"strings"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

var usageHintRe = regexp.MustCompile(`"usageMetadata"|"usage"`)

const (
	maxSSELineBytes = 65536
	sseTailBytes    = 2048
)

func ToNonNegInt64OrNil(val any) *int64 {
	if val == nil {
		return nil
	}
	switch v := val.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
			return nil
		}
		n := int64(v)
		return &n
	case int64:
		if v < 0 {
			return nil
		}
		n := v
		return &n
	case int:
		if v < 0 {
			return nil
		}
		n := int64(v)
		return &n
	case json.Number:
		if f, err := v.Float64(); err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) && f >= 0 {
			n := int64(f)
			return &n
		}
	}
	return nil
}

func NormalizeTokenUsage(raw *types.TokenUsage) *types.TokenUsage {
	if raw == nil {
		return nil
	}
	if raw.InputTokens == nil && raw.OutputTokens == nil && raw.ThoughtsTokens == nil && raw.CachedTokens == nil && raw.TotalTokens == nil {
		return nil
	}
	return &types.TokenUsage{
		InputTokens:    copyInt64Ptr(raw.InputTokens),
		OutputTokens:   copyInt64Ptr(raw.OutputTokens),
		ThoughtsTokens: copyInt64Ptr(raw.ThoughtsTokens),
		CachedTokens:   copyInt64Ptr(raw.CachedTokens),
		TotalTokens:    copyInt64Ptr(raw.TotalTokens),
	}
}

func copyInt64Ptr(p *int64) *int64 {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func sumDefined(values ...*int64) *int64 {
	hasAny := false
	var total int64
	for _, val := range values {
		if val != nil {
			hasAny = true
			total += *val
		}
	}
	if !hasAny {
		return nil
	}
	return &total
}

type TokenUsageAccumulator struct {
	hasAny              bool
	inputTokens         *int64
	outputTokens        *int64
	thoughtsTokens      *int64
	cachedTokens        *int64
	cacheCreationTokens *int64
	explicitTotalTokens *int64
	protocol            string // "gemini", "claude", "count"
}

func NewTokenUsageAccumulator() *TokenUsageAccumulator {
	return &TokenUsageAccumulator{}
}

func (a *TokenUsageAccumulator) applyClaudeUsage(usage map[string]any) {
	input := ToNonNegInt64OrNil(usage["input_tokens"])
	output := ToNonNegInt64OrNil(usage["output_tokens"])
	cached := ToNonNegInt64OrNil(usage["cache_read_input_tokens"])
	cacheCreation := ToNonNegInt64OrNil(usage["cache_creation_input_tokens"])

	if input == nil && output == nil && cached == nil && cacheCreation == nil {
		return
	}
	a.hasAny = true
	a.protocol = "claude"
	if input != nil {
		a.inputTokens = input
	}
	if output != nil {
		a.outputTokens = output
	}
	if cached != nil {
		a.cachedTokens = cached
	}
	if cacheCreation != nil {
		a.cacheCreationTokens = cacheCreation
	}
}

func (a *TokenUsageAccumulator) applyGeminiUsage(meta map[string]any) {
	input := ToNonNegInt64OrNil(meta["promptTokenCount"])
	output := ToNonNegInt64OrNil(meta["candidatesTokenCount"])
	thoughts := ToNonNegInt64OrNil(meta["thoughtsTokenCount"])
	cached := ToNonNegInt64OrNil(meta["cachedContentTokenCount"])
	total := ToNonNegInt64OrNil(meta["totalTokenCount"])

	if input == nil && output == nil && thoughts == nil && cached == nil && total == nil {
		return
	}
	a.hasAny = true
	a.protocol = "gemini"
	if input != nil {
		a.inputTokens = input
	}
	if output != nil {
		a.outputTokens = output
	}
	if thoughts != nil {
		a.thoughtsTokens = thoughts
	}
	if cached != nil {
		a.cachedTokens = cached
	}
	if total != nil {
		a.explicitTotalTokens = total
	}
}

func (a *TokenUsageAccumulator) PushEvent(event any) {
	rec, ok := event.(map[string]any)
	if !ok || rec == nil {
		return
	}
	if rec["type"] == "error" || rec["error"] != nil {
		return
	}
	if um, ok := rec["usageMetadata"].(map[string]any); ok && um != nil {
		a.applyGeminiUsage(um)
		return
	}
	if u, ok := rec["usage"].(map[string]any); ok && u != nil {
		a.applyClaudeUsage(u)
		return
	}
	if msg, ok := rec["message"].(map[string]any); ok && msg != nil {
		if u, ok := msg["usage"].(map[string]any); ok && u != nil {
			a.applyClaudeUsage(u)
			return
		}
	}

	_, hasCandidates := rec["candidates"]
	_, hasUM := rec["usageMetadata"]
	_, hasU := rec["usage"]
	_, hasContent := rec["content"]
	_, hasType := rec["type"]

	if !hasCandidates && !hasUM && !hasU && !hasContent && !hasType {
		if geminiCount := ToNonNegInt64OrNil(rec["totalTokens"]); geminiCount != nil {
			a.hasAny = true
			a.protocol = "count"
			a.inputTokens = geminiCount
			return
		}
		if claudeCount := ToNonNegInt64OrNil(rec["input_tokens"]); claudeCount != nil {
			a.hasAny = true
			a.protocol = "count"
			a.inputTokens = claudeCount
		}
	}
}

func (a *TokenUsageAccumulator) Result() *types.TokenUsage {
	if !a.hasAny {
		return nil
	}
	resolvedInput := a.inputTokens
	var totalTokens *int64
	var thoughts *int64

	switch a.protocol {
	case "gemini":
		thoughts = a.thoughtsTokens
		if a.explicitTotalTokens != nil {
			totalTokens = a.explicitTotalTokens
		} else {
			totalTokens = sumDefined(a.inputTokens, a.outputTokens, a.thoughtsTokens)
		}
	case "claude":
		resolvedInput = sumDefined(a.inputTokens, a.cachedTokens, a.cacheCreationTokens)
		totalTokens = sumDefined(resolvedInput, a.outputTokens)
	case "count":
		totalTokens = a.inputTokens
	}

	return NormalizeTokenUsage(&types.TokenUsage{
		InputTokens:    resolvedInput,
		OutputTokens:   a.outputTokens,
		ThoughtsTokens: thoughts,
		CachedTokens:   a.cachedTokens,
		TotalTokens:    totalTokens,
	})
}

func ExtractTokenUsageFromResponse(payload any) *types.TokenUsage {
	if payload == nil {
		return nil
	}
	if str, ok := payload.(string); ok {
		trimmed := strings.TrimSpace(str)
		if trimmed == "" {
			return nil
		}
		if (strings.HasPrefix(trimmed, "{") && strings.HasSuffix(trimmed, "}")) ||
			(strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]")) {
			var parsed any
			if err := json.Unmarshal([]byte(trimmed), &parsed); err == nil {
				return ExtractTokenUsageFromResponse(parsed)
			}
		}
		if !usageHintRe.MatchString(str) {
			return nil
		}
		acc := NewTokenUsageAccumulator()
		for _, rawLine := range strings.Split(str, "\n") {
			line := strings.TrimSpace(strings.TrimSuffix(rawLine, "\r"))
			if !strings.HasPrefix(line, "data:") {
				continue
			}
			dataStr := strings.TrimSpace(line[5:])
			if dataStr == "" || dataStr == "[DONE]" || !usageHintRe.MatchString(dataStr) {
				continue
			}
			var ev any
			if err := json.Unmarshal([]byte(dataStr), &ev); err == nil {
				acc.PushEvent(ev)
			}
		}
		return acc.Result()
	}

	acc := NewTokenUsageAccumulator()
	if arr, ok := payload.([]any); ok {
		for _, item := range arr {
			acc.PushEvent(item)
		}
		return acc.Result()
	}
	acc.PushEvent(payload)
	return acc.Result()
}

func ExtractTokenUsageFromSseJsonString(rawJSON string) *types.TokenUsage {
	if rawJSON == "" || !usageHintRe.MatchString(rawJSON) {
		return nil
	}
	var parsed any
	if err := json.Unmarshal([]byte(rawJSON), &parsed); err != nil {
		return nil
	}
	return ExtractTokenUsageFromResponse(parsed)
}

func extractBalancedJSONObject(s string, openBraceIdx int) string {
	if openBraceIdx < 0 || openBraceIdx >= len(s) || s[openBraceIdx] != '{' {
		return ""
	}
	depth := 0
	inString := false
	escaped := false
	for i := openBraceIdx; i < len(s); i++ {
		ch := s[i]
		if inString {
			if escaped {
				escaped = false
			} else if ch == '\\' {
				escaped = true
			} else if ch == '"' {
				inString = false
			}
			continue
		}
		if ch == '"' {
			inString = true
			continue
		}
		if ch == '{' {
			depth++
		} else if ch == '}' {
			depth--
			if depth == 0 {
				return s[openBraceIdx : i+1]
			}
		}
	}
	return ""
}

func rescueUsageFromTail(tail string, onUsageEvent func(any)) {
	type cand struct {
		key    string
		needle string
	}
	cands := []cand{
		{key: "usageMetadata", needle: `"usageMetadata"`},
		{key: "usage", needle: `"usage"`},
	}
	bestKey := ""
	bestIdx := -1
	bestLen := 0
	for _, c := range cands {
		if idx := strings.LastIndex(tail, c.needle); idx > bestIdx {
			bestIdx = idx
			bestKey = c.key
			bestLen = len(c.needle)
		}
	}
	if bestIdx == -1 {
		return
	}
	cursor := bestIdx + bestLen
	for cursor < len(tail) && tail[cursor] <= 32 {
		cursor++
	}
	if cursor >= len(tail) || tail[cursor] != ':' {
		return
	}
	cursor++
	for cursor < len(tail) && tail[cursor] <= 32 {
		cursor++
	}
	if cursor >= len(tail) || tail[cursor] != '{' {
		return
	}
	objStr := extractBalancedJSONObject(tail, cursor)
	if objStr == "" {
		return
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(objStr), &parsed); err == nil && parsed != nil {
		if bestKey == "usageMetadata" {
			onUsageEvent(map[string]any{"usageMetadata": parsed})
		} else {
			onUsageEvent(map[string]any{"usage": parsed})
		}
	}
}

type SseUsageScanner struct {
	onUsageEvent    func(any)
	lineBuf         string
	tailBuf         string
	isOversizedLine bool
	inDataLine      bool
}

func NewSseUsageScanner(onUsageEvent func(any)) *SseUsageScanner {
	return &SseUsageScanner{onUsageEvent: onUsageEvent}
}

func (s *SseUsageScanner) resetLineState() {
	s.lineBuf = ""
	s.tailBuf = ""
	s.isOversizedLine = false
	s.inDataLine = false
}

func (s *SseUsageScanner) flushLine() {
	if s.isOversizedLine {
		if s.inDataLine && usageHintRe.MatchString(s.tailBuf) {
			rescueUsageFromTail(s.tailBuf, s.onUsageEvent)
		}
		s.resetLineState()
		return
	}
	line := strings.TrimSpace(s.lineBuf)
	s.resetLineState()

	if !strings.HasPrefix(line, "data:") {
		return
	}
	dataStr := strings.TrimSpace(line[5:])
	if dataStr == "" || dataStr == "[DONE]" || !usageHintRe.MatchString(dataStr) {
		return
	}
	var parsed any
	if err := json.Unmarshal([]byte(dataStr), &parsed); err == nil {
		s.onUsageEvent(parsed)
	}
}

func (s *SseUsageScanner) appendSegment(segment string) {
	if segment == "" {
		return
	}
	if s.isOversizedLine {
		if s.inDataLine {
			if len(segment) >= sseTailBytes {
				s.tailBuf = segment[len(segment)-sseTailBytes:]
			} else {
				combined := s.tailBuf + segment
				if len(combined) > sseTailBytes {
					combined = combined[len(combined)-sseTailBytes:]
				}
				s.tailBuf = combined
			}
		}
		return
	}
	if len(s.lineBuf)+len(segment) > maxSSELineBytes {
		tailSource := s.lineBuf
		if len(tailSource) > sseTailBytes {
			tailSource = tailSource[len(tailSource)-sseTailBytes:]
		}
		combinedTail := tailSource + segment
		if len(combinedTail) > sseTailBytes {
			combinedTail = combinedTail[len(combinedTail)-sseTailBytes:]
		}
		if !s.inDataLine {
			sample := s.lineBuf
			if len(sample) < 32 {
				end := len(segment)
				if end > 32 {
					end = 32
				}
				sample += segment[:end]
			}
			s.inDataLine = strings.HasPrefix(strings.TrimLeft(sample, " \t\r"), "data:")
		}
		s.isOversizedLine = true
		if s.inDataLine {
			s.tailBuf = combinedTail
		} else {
			s.tailBuf = ""
		}
		s.lineBuf = ""
		return
	}
	s.lineBuf += segment
	if !s.inDataLine && len(strings.TrimLeft(s.lineBuf, " \t\r")) >= 5 {
		s.inDataLine = strings.HasPrefix(strings.TrimLeft(s.lineBuf, " \t\r"), "data:")
	}
}

func (s *SseUsageScanner) PushChunk(chunk []byte) {
	if len(chunk) == 0 {
		return
	}
	text := string(chunk)
	start := 0
	for start < len(text) {
		idx := strings.IndexByte(text[start:], '\n')
		if idx == -1 {
			s.appendSegment(text[start:])
			break
		}
		s.appendSegment(text[start : start+idx])
		s.flushLine()
		start += idx + 1
	}
}

func (s *SseUsageScanner) Finish() {
	s.flushLine()
}
