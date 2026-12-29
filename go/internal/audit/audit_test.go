package audit

import (
	"bytes"
	"context"
	"io"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/storage"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

func TestPayloadLoggerPersistenceAndStats(t *testing.T) {
	tmp := t.TempDir()
	sqlite, err := storage.OpenSQLite(filepath.Join(tmp, "app-hub.sqlite"))
	if err != nil {
		t.Fatalf("OpenSQLite error: %v", err)
	}
	defer sqlite.Close()

	logFS, err := storage.NewLogFS(tmp)
	if err != nil {
		t.Fatalf("NewLogFS error: %v", err)
	}

	logger := NewPayloadLogger(sqlite, logFS)
	recorder := NewRecorder(logger)

	srvIdx := 1
	longB64 := strings.Repeat("A", 300)
	txCtx := TransactionContext{
		TransactionID:         "tx-100",
		Protocol:              "claude",
		OriginalModel:         "claude-sonnet-4-5-high",
		TargetModel:           "claude-sonnet-4-5-high",
		ServerName:            "NodeA",
		StartTime:             time.Now().Add(-25 * time.Millisecond),
		ReqPath:               "/v1/messages",
		Method:                "POST",
		Status:                200,
		Account:               "sk-ant...12ef",
		ServerIndex:           &srvIdx,
		TimeZone:              "Asia/Shanghai",
		RetentionDays:         7,
		EnableTransactionLogs: true,
		ClientRequest: map[string]any{
			"model": "claude-sonnet-4-5-high",
			"messages": []any{
				map[string]any{
					"role": "user",
					"content": []any{
						map[string]any{
							"type":   "image",
							"source": map[string]any{"type": "base64", "media_type": "image/png", "data": longB64},
						},
					},
				},
			},
		},
	}

	recorder.RecordJSONResponse(txCtx, nil, `{"id":"msg_1","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":2},"x-api-key":"sk-ant-secret123456"}`, "application/json", false)

	if err := recorder.Drain(context.Background()); err != nil {
		t.Fatalf("Drain error: %v", err)
	}

	listRes, err := logger.ListLogs(1, 50, "", "")
	if err != nil {
		t.Fatalf("ListLogs error: %v", err)
	}
	if listRes.Total != 1 || len(listRes.Logs) != 1 {
		t.Fatalf("expected 1 log entry, got %+v", listRes)
	}
	item := listRes.Logs[0]
	if item.InputTokens == nil || *item.InputTokens != 12 || item.TotalTokens == nil || *item.TotalTokens != 17 {
		t.Fatalf("unexpected token extraction: in=%v total=%v", item.InputTokens, item.TotalTokens)
	}

	detail, err := logger.GetLogDetail(item.Date, item.Hour, item.Filename)
	if err != nil || detail == nil {
		t.Fatalf("GetLogDetail error: %v detail=%v", err, detail)
	}
	resMap := detail.Response.(map[string]any)
	if resMap["x-api-key"] != "sk-ant...3456" {
		t.Fatalf("expected response key masked, got %v", resMap["x-api-key"])
	}
	cliReq := detail.ClientRequest.(map[string]any)
	imgData := cliReq["messages"].([]any)[0].(map[string]any)["content"].([]any)[0].(map[string]any)["source"].(map[string]any)["data"]
	if imgData != "[base64_data_omitted]" {
		t.Fatalf("expected >256B base64 omitted, got %v", imgData)
	}

	stats, err := logger.GetStats(true, 0, "Asia/Shanghai")
	if err != nil {
		t.Fatalf("GetStats error: %v", err)
	}
	if stats.TotalLogs != 1 || stats.SuccessCount != 1 || stats.TokenUsage == nil || stats.TokenUsage.TotalTokens != 17 {
		t.Fatalf("unexpected stats: %+v", stats)
	}
	if ResolveDynamicBucketMinutes(15) != 1 || ResolveDynamicBucketMinutes(60) != 5 || ResolveDynamicBucketMinutes(120) != 10 || ResolveDynamicBucketMinutes(300) != 30 || ResolveDynamicBucketMinutes(600) != 60 {
		t.Fatalf("dynamic bucket mismatch")
	}

	deleted, err := logger.ClearLogs(item.Date)
	if err != nil || deleted != 1 {
		t.Fatalf("expected ClearLogs deleted=1, got %d err=%v", deleted, err)
	}
}

func TestRecorderStreamDirectAndProxy(t *testing.T) {
	logger := NewPayloadLogger(nil, nil)
	recorder := NewRecorder(logger)

	sseBody := "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":7}}}\n\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":3}}\n\ndata: [DONE]\n\n"
	var directDst bytes.Buffer
	err := recorder.StreamDirectSSE(
		context.Background(),
		&directDst,
		io.NopCloser(strings.NewReader(sseBody)),
		TransactionContext{
			TransactionID:         "tx-stream-1",
			Protocol:              "claude",
			StartTime:             time.Now(),
			ReqPath:               "/v1/messages",
			Method:                "POST",
			Status:                200,
			TimeZone:              "Asia/Shanghai",
			EnableTransactionLogs: true,
		},
	)
	if err != nil {
		t.Fatalf("StreamDirectSSE error: %v", err)
	}
	if directDst.String() != sseBody {
		t.Fatalf("direct SSE bytes mismatch")
	}

	geminiSSE := "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"hello\"}]}}],\"usageMetadata\":{\"promptTokenCount\":9,\"candidatesTokenCount\":4}}\n\n"
	var proxyDst bytes.Buffer
	err = recorder.StreamProxyGeminiToClaudeSSE(
		&proxyDst,
		io.NopCloser(strings.NewReader(geminiSSE)),
		"claude-sonnet-4-5",
		TransactionContext{
			TransactionID:         "tx-stream-2",
			Protocol:              "claude",
			StartTime:             time.Now(),
			ReqPath:               "/v1/messages",
			Method:                "POST",
			Status:                200,
			TimeZone:              "Asia/Shanghai",
			EnableTransactionLogs: true,
		},
	)
	if err != nil {
		t.Fatalf("StreamProxyGeminiToClaudeSSE error: %v", err)
	}
	if !strings.Contains(proxyDst.String(), `"text":"hello"`) {
		t.Fatalf("expected converted Claude SSE text, got %s", proxyDst.String())
	}

	if err := recorder.Drain(context.Background()); err != nil {
		t.Fatalf("Drain error: %v", err)
	}

	listRes, err := logger.ListLogs(1, 50, "", "")
	if err != nil || listRes.Total != 2 {
		t.Fatalf("expected 2 memory logs, got total=%d err=%v", listRes.Total, err)
	}
	_ = types.LogItem{}
}
