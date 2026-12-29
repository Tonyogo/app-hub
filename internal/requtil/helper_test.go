package requtil

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestExtractClientKeyAndSanitizeData(t *testing.T) {
	req := httptest.NewRequest("POST", "http://localhost/v1beta/models/m:generateContent?key=AIzaSySecretKey12345&alt=sse", nil)
	if k := ExtractClientKey(req); k != "AIzaSySecretKey12345" {
		t.Fatalf("expected query key, got %q", k)
	}
	req.Header.Set("Authorization", "Bearer bearerKey12345")
	if k := ExtractClientKey(req); k != "bearerKey12345" {
		t.Fatalf("expected bearer key, got %q", k)
	}
	req.Header.Set("x-goog-api-key", "googKey12345")
	if k := ExtractClientKey(req); k != "googKey12345" {
		t.Fatalf("expected x-goog-api-key, got %q", k)
	}
	req.Header.Set("x-api-key", "sk-ant-1234567890")
	if k := ExtractClientKey(req); k != "sk-ant-1234567890" {
		t.Fatalf("expected x-api-key, got %q", k)
	}

	if clean := StripKeyQueryParam(req.URL.RawQuery); clean != "?alt=sse" {
		t.Fatalf("expected ?alt=sse, got %q", clean)
	}

	longB64 := strings.Repeat("A", 300)
	input := map[string]any{
		"api_key":       "sk-ant-1234567890",
		"authorization": "Bearer supersecret",
		"url":           "https://api.example.com?key=secret123&x=1",
		"inlineData": map[string]any{
			"mimeType": "image/png",
			"data":     longB64,
		},
	}
	out := SanitizeData(input).(map[string]any)
	if out["api_key"] != "sk-ant...7890" {
		t.Fatalf("unexpected masked api_key: %v", out["api_key"])
	}
	if out["authorization"] != "Bearer ***" {
		t.Fatalf("unexpected authorization: %v", out["authorization"])
	}
	if out["url"] != "https://api.example.com?key=***&x=1" {
		t.Fatalf("unexpected url sanitization: %v", out["url"])
	}
	inline := out["inlineData"].(map[string]any)
	if inline["data"] != "[base64_data_omitted]" {
		t.Fatalf("expected base64 omitted, got %v", inline["data"])
	}
}

func TestSseUsageScannerOversizedLineRescue(t *testing.T) {
	acc := NewTokenUsageAccumulator()
	scanner := NewSseUsageScanner(func(ev any) {
		acc.PushEvent(ev)
	})

	bigText := strings.Repeat("x", 70000)
	line := `data: {"candidates":[{"content":{"parts":[{"text":"` + bigText + `"}]}}],"usageMetadata":{"promptTokenCount":120,"candidatesTokenCount":45,"thoughtsTokenCount":10,"totalTokenCount":175}}` + "\n"
	scanner.PushChunk([]byte(line[:35000]))
	scanner.PushChunk([]byte(line[35000:]))
	scanner.Finish()

	res := acc.Result()
	if res == nil || *res.InputTokens != 120 || *res.OutputTokens != 45 || *res.ThoughtsTokens != 10 || *res.TotalTokens != 175 {
		t.Fatalf("expected rescued usage metadata, got %+v", res)
	}
}

func TestClaudeTokenUsageIncludesCache(t *testing.T) {
	usage := ExtractTokenUsageFromResponse(map[string]any{
		"usage": map[string]any{
			"input_tokens":                100,
			"cache_read_input_tokens":     20,
			"cache_creation_input_tokens": 5,
			"output_tokens":               30,
		},
	})
	if usage == nil || *usage.InputTokens != 125 || *usage.CachedTokens != 20 || *usage.OutputTokens != 30 || *usage.TotalTokens != 155 {
		t.Fatalf("unexpected claude token usage: %+v", usage)
	}
}
