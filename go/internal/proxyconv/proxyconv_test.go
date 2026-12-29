package proxyconv

import (
	"bytes"
	"encoding/json"
	"io"
	"reflect"
	"strings"
	"testing"
)

func TestSanitizeGeminiSchema(t *testing.T) {
	t.Run("inlines $defs/$ref, handles cycle, strips unsupported keys", func(t *testing.T) {
		input := map[string]any{
			"$schema":              "https://json-schema.org/draft/2020-12/schema",
			"title":                "SearchTool",
			"additionalProperties": false,
			"$defs": map[string]any{
				"Item": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"count": map[string]any{"type": "integer", "exclusiveMinimum": 0},
					},
				},
				"Node": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"next": map[string]any{"$ref": "#/$defs/Node"},
					},
				},
			},
			"type":     "object",
			"required": []any{"first", "title", "default", "undeclared"},
			"properties": map[string]any{
				"first":   map[string]any{"$ref": "#/$defs/Item"},
				"title":   map[string]any{"type": "string", "description": "Literal title prop"},
				"default": map[string]any{"type": []any{"string", "null"}},
				"cyclic":  map[string]any{"$ref": "#/$defs/Node"},
				"skipMe":  false,
			},
		}

		res := SanitizeGeminiSchema(input)
		if _, ok := res["$schema"]; ok {
			t.Fatalf("expected $schema stripped")
		}
		if _, ok := res["$defs"]; ok {
			t.Fatalf("expected $defs stripped")
		}
		props := res["properties"].(map[string]any)
		if _, exists := props["skipMe"]; exists {
			t.Fatalf("expected boolean false property schema skipped")
		}
		first := props["first"].(map[string]any)
		firstCount := first["properties"].(map[string]any)["count"].(map[string]any)
		if firstCount["minimum"] != float64(1) {
			t.Fatalf("expected exclusiveMinimum 0 -> minimum 1, got %v", firstCount["minimum"])
		}
		defProp := props["default"].(map[string]any)
		if defProp["type"] != "string" || defProp["nullable"] != true {
			t.Fatalf("expected nullable string for default prop, got %v", defProp)
		}
		if _, exists := props["undeclared"]; !exists {
			t.Fatalf("expected undeclared required prop synthesized")
		}
		cyclic := props["cyclic"].(map[string]any)
		cyclicNext := cyclic["properties"].(map[string]any)["next"].(map[string]any)
		if cyclicNext["type"] != "object" {
			t.Fatalf("expected cycle ref fallback to object, got %v", cyclicNext)
		}
	})

	t.Run("merges allOf, handles const, anyOf/oneOf, non-string enum, invalid format, and empty object _placeholder", func(t *testing.T) {
		schema := map[string]any{
			"$defs": map[string]any{
				"Base": map[string]any{
					"type":       "object",
					"properties": map[string]any{"id": map[string]any{"type": "string"}},
					"required":   []any{"id"},
				},
			},
			"allOf": []any{
				map[string]any{"$ref": "#/$defs/Base"},
				map[string]any{
					"description": "Extra",
					"properties": map[string]any{
						"kind":    map[string]any{"const": "fast"},
						"choice":  map[string]any{"anyOf": []any{map[string]any{"type": "string", "minLength": 1}, map[string]any{"type": "null"}}},
						"tier":    map[string]any{"enum": []any{1, 2, 3}, "type": "integer"},
						"uid":     map[string]any{"format": "uuid", "type": "string", "description": "ID"},
						"empty":   map[string]any{"type": "object", "properties": map[string]any{}},
					},
					"required": []any{"kind"},
				},
			},
		}

		res := SanitizeGeminiSchema(schema)
		if res["type"] != "object" || res["description"] != "Extra" {
			t.Fatalf("unexpected merged schema top-level: %v", res)
		}
		props := res["properties"].(map[string]any)
		if _, ok := props["kind"].(map[string]any)["enum"]; !ok {
			t.Fatalf("expected const -> enum")
		}
		choice := props["choice"].(map[string]any)
		if choice["nullable"] != true || choice["type"] != "string" {
			t.Fatalf("expected nullable anyOf collapse, got %v", choice)
		}
		tier := props["tier"].(map[string]any)
		if _, hasEnum := tier["enum"]; hasEnum || tier["description"] != "Allowed values: 1, 2, 3" {
			t.Fatalf("expected non-string enum moved to description, got %v", tier)
		}
		uid := props["uid"].(map[string]any)
		if _, hasFmt := uid["format"]; hasFmt || uid["description"] != "ID (Format: uuid)" {
			t.Fatalf("expected invalid format moved to description, got %v", uid)
		}
		empty := props["empty"].(map[string]any)
		emptyProps := empty["properties"].(map[string]any)
		if _, ok := emptyProps["_placeholder"]; !ok {
			t.Fatalf("expected nested empty object to receive _placeholder, got %v", empty)
		}

		rootEmpty := SanitizeGeminiSchema(map[string]any{"type": "object", "properties": map[string]any{}})
		if rootEmpty["properties"] != nil {
			t.Fatalf("expected root empty object not to receive _placeholder, got %v", rootEmpty)
		}
	})
}

func TestThoughtSignatureStore(t *testing.T) {
	store := NewThoughtSignatureStore(3)
	store.Remember("id1", "grep", map[string]any{"b": 2, "a": 1}, "sig1")
	if got := store.Restore("id1", "grep", map[string]any{"a": 1, "b": 2}); got != "sig1" {
		t.Fatalf("expected sig1 for canonical equivalent args, got %q", got)
	}
	if got := store.Restore("id1", "other", nil); got != "sig1" {
		t.Fatalf("expected id fallback restore sig1, got %q", got)
	}
	if got := store.Restore("", "grep", map[string]any{"a": 1, "b": 2}); got != "sig1" {
		t.Fatalf("expected suffix restore sig1, got %q", got)
	}
	store.Clear()
	if got := store.Restore("id1", "grep", map[string]any{"a": 1, "b": 2}); got != "" {
		t.Fatalf("expected empty after Clear, got %q", got)
	}
}

func TestConvertClaudeToGeminiRequestAndResponse(t *testing.T) {
	GlobalThoughtSignatureStore.Clear()

	claudeReq := map[string]any{
		"model":      "gemini-2.5-pro",
		"system":     "Be concise",
		"max_tokens": 4096,
		"thinking":   map[string]any{"type": "enabled", "budget_tokens": 16000},
		"messages": []any{
			map[string]any{"role": "user", "content": "Hello"},
			map[string]any{"role": "user", "content": []any{map[string]any{"type": "text", "text": "World"}}},
			map[string]any{
				"role": "assistant",
				"content": []any{
					map[string]any{"type": "thinking", "thinking": "Thinking...", "signature": "sig-abc"},
					map[string]any{"type": "tool_use", "id": "call_1", "name": "calc", "input": map[string]any{"expr": "2+2"}},
				},
			},
			map[string]any{
				"role": "user",
				"content": []any{
					map[string]any{"type": "tool_result", "tool_use_id": "call_1", "content": `{"sum":4}`},
				},
			},
		},
		"tools": []any{
			map[string]any{"type": "code_execution_20250522", "name": "code_execution"},
			map[string]any{
				"name":         "calc",
				"description":  "Calc",
				"input_schema": map[string]any{"type": "object", "properties": map[string]any{"expr": map[string]any{"type": "string"}}},
			},
		},
		"tool_choice": map[string]any{"type": "tool", "name": "calc"},
	}

	gemReq := ConvertClaudeToGeminiRequest(claudeReq, ConvertRequestOptions{})
	contents := gemReq["contents"].([]any)
	if len(contents) != 3 {
		t.Fatalf("expected 3 merged turns, got %d", len(contents))
	}
	turn1Parts := contents[1].(map[string]any)["parts"].([]any)
	if turn1Parts[1].(map[string]any)["thoughtSignature"] != "sig-abc" {
		t.Fatalf("expected thoughtSignature propagated to functionCall")
	}
	turn2Parts := contents[2].(map[string]any)["parts"].([]any)
	fnResp := turn2Parts[0].(map[string]any)["functionResponse"].(map[string]any)
	if fnResp["name"] != "calc" || !reflect.DeepEqual(fnResp["response"], map[string]any{"sum": float64(4)}) {
		t.Fatalf("unexpected functionResponse: %v", fnResp)
	}
	genCfg := gemReq["generationConfig"].(map[string]any)
	if genCfg["thinkingConfig"].(map[string]any)["thinkingLevel"] != "HIGH" {
		t.Fatalf("expected HIGH thinkingLevel, got %v", genCfg)
	}

	// Response conversion
	geminiRes := map[string]any{
		"candidates": []any{
			map[string]any{
				"content": map[string]any{
					"parts": []any{
						map[string]any{"text": "Step 1", "thought": true, "thoughtSignature": "sig-res-1"},
						map[string]any{"text": "Answer"},
						map[string]any{"functionCall": map[string]any{"id": "fc_1", "name": "calc", "args": map[string]any{"x": 1}}},
					},
				},
				"finishReason": "STOP",
			},
		},
		"usageMetadata": map[string]any{
			"promptTokenCount":     20,
			"candidatesTokenCount": 10,
			"thoughtsTokenCount":   5,
		},
	}

	claudeRes := ConvertGeminiToClaudeResponse(geminiRes, "claude-3-7-sonnet")
	if claudeRes["stop_reason"] != "tool_use" {
		t.Fatalf("expected stop_reason tool_use, got %v", claudeRes["stop_reason"])
	}
	usage := claudeRes["usage"].(map[string]any)
	if usage["input_tokens"] != int64(20) || usage["output_tokens"] != int64(15) {
		t.Fatalf("unexpected usage: %v", usage)
	}
}

func TestTransformGeminiToClaudeSSEAndLargeLines(t *testing.T) {
	GlobalThoughtSignatureStore.Clear()
	hugeText := strings.Repeat("a", 80*1024) // > 64KB bufio.Scanner limit!

	chunks := []string{
		`data: {"candidates":[{"content":{"parts":[{"text":"Thinking","thought":true}]}}],"usageMetadata":{"promptTokenCount":12}}` + "\n\n",
		`data: {"candidates":[{"content":{"parts":[{"text":"` + hugeText + `"},{"functionCall":{"id":"fc_big","name":"search","args":{"q":"go"}},"thoughtSignature":"sig-big"}]}}],"usageMetadata":{"candidatesTokenCount":25,"thoughtsTokenCount":10}}` + "\n\n",
		"data: [DONE]\n\n",
	}

	var out bytes.Buffer
	var captured []any
	err := TransformGeminiToClaudeSSE(strings.NewReader(strings.Join(chunks, "")), &out, "claude-sonnet-4-5", func(ev any) {
		captured = append(captured, ev)
	})
	if err != nil {
		t.Fatalf("unexpected transform error: %v", err)
	}

	outStr := out.String()
	if !strings.Contains(outStr, `"signature_delta"`) && !strings.Contains(outStr, `"redacted_thinking"`) {
		t.Fatalf("expected redacted_thinking or signature_delta in SSE output")
	}
	if !strings.Contains(outStr, hugeText) {
		t.Fatalf("expected >64KB chunk to pass through intact")
	}
	if GlobalThoughtSignatureStore.Restore("fc_big", "search", map[string]any{"q": "go"}) != "sig-big" {
		t.Fatalf("expected thought signature remembered during SSE transform")
	}
	if len(captured) < 5 {
		t.Fatalf("expected multiple captured SSE events, got %d", len(captured))
	}
	firstEv := captured[0].(map[string]any)
	lastEv := captured[len(captured)-1].(map[string]any)
	if firstEv["type"] != "message_start" || lastEv["type"] != "message_stop" {
		t.Fatalf("unexpected first/last event types: %v / %v", firstEv["type"], lastEv["type"])
	}

	// Ensure CountTokens + Error mapping
	errResp := ConvertGeminiErrorToClaudeError(map[string]any{
		"error": map[string]any{"code": 429, "message": "Rate limit exceeded"},
	}, 429)
	if errResp.Error.Type != "rate_limit_error" {
		t.Fatalf("expected rate_limit_error, got %v", errResp.Error.Type)
	}

	// Ensure io.EOF without trailing newline processes last line
	var tailOut bytes.Buffer
	noNewline := `data: {"candidates":[{"content":{"parts":[{"text":"tail"}]}}]}`
	if err := TransformGeminiToClaudeSSE(strings.NewReader(noNewline), &tailOut, "claude-3-7-sonnet", nil); err != nil {
		t.Fatalf("tail EOF error: %v", err)
	}
	if !strings.Contains(tailOut.String(), `"text":"tail"`) {
		t.Fatalf("expected trailing line without newline to be emitted, got %s", tailOut.String())
	}

	// Silence unused import warnings
	_ = io.Discard
	_ = json.Valid
}
