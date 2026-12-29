package proxyconv

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

// TransformGeminiToClaudeSSE reads Gemini SSE chunks from src using bufio.Reader (no 64KB token cap)
// and writes Anthropic-compatible SSE frames to dst, flushing after every event.
func TransformGeminiToClaudeSSE(
	src io.Reader,
	dst io.Writer,
	requestedModel string,
	onEvent func(event any),
) error {
	msgID := GenerateRandomID("msg_")
	messageStarted := false
	currentBlockType := "" // "thinking", "text", or ""
	currentBlockIndex := -1
	hasToolUse := false
	inputTokens := int64(0)
	outputTokens := int64(0)
	finishStopReason := ""
	currentThinkingHasSignature := false

	flusher, canFlush := dst.(http.Flusher)

	emitEvent := func(eventType string, data map[string]any) error {
		if onEvent != nil {
			func() {
				defer func() { _ = recover() }()
				onEvent(data)
			}()
		}
		encoded, err := types.MarshalJSONNoEscape(data)
		if err != nil {
			return err
		}
		if _, err := io.WriteString(dst, "event: "+eventType+"\ndata: "+string(encoded)+"\n\n"); err != nil {
			return err
		}
		if canFlush {
			flusher.Flush()
		}
		return nil
	}

	closeCurrentBlock := func() error {
		if currentBlockType != "" && currentBlockIndex >= 0 {
			if err := emitEvent("content_block_stop", map[string]any{
				"type":  "content_block_stop",
				"index": currentBlockIndex,
			}); err != nil {
				return err
			}
			currentBlockType = ""
		}
		return nil
	}

	processLine := func(rawLine string) error {
		line := strings.TrimSpace(rawLine)
		if !strings.HasPrefix(line, "data:") {
			return nil
		}
		dataStr := strings.TrimSpace(line[5:])
		if dataStr == "" || dataStr == "[DONE]" {
			return nil
		}

		var parsed map[string]any
		if err := json.Unmarshal([]byte(dataStr), &parsed); err != nil || parsed == nil {
			return nil
		}

		if !messageStarted {
			messageStarted = true
			if usage, ok := parsed["usageMetadata"].(map[string]any); ok && usage != nil {
				if p, ok := toInt64(usage["promptTokenCount"]); ok {
					inputTokens = p
				}
			}
			if err := emitEvent("message_start", map[string]any{
				"type": "message_start",
				"message": map[string]any{
					"id":            msgID,
					"type":          "message",
					"role":          "assistant",
					"model":         requestedModel,
					"content":       []any{},
					"stop_reason":   nil,
					"stop_sequence": nil,
					"usage": map[string]any{
						"input_tokens":  inputTokens,
						"output_tokens": int64(0),
					},
				},
			}); err != nil {
				return err
			}
		}

		var candidate map[string]any
		if cands, ok := parsed["candidates"].([]any); ok && len(cands) > 0 {
			candidate, _ = cands[0].(map[string]any)
		}

		if candidate != nil {
			if fr, _ := candidate["finishReason"].(string); fr == "MAX_TOKENS" {
				finishStopReason = "max_tokens"
			} else if fr == "STOP" {
				finishStopReason = "end_turn"
			}
		}

		var parts []any
		if candidate != nil {
			if contentObj, ok := candidate["content"].(map[string]any); ok && contentObj != nil {
				parts, _ = contentObj["parts"].([]any)
			}
		}

		for _, partRaw := range parts {
			part, ok := partRaw.(map[string]any)
			if !ok || part == nil {
				continue
			}
			thoughtFlag, _ := part["thought"].(bool)
			textStr, hasText := part["text"].(string)
			sig, _ := part["thoughtSignature"].(string)

			if thoughtFlag && hasText {
				if currentBlockType != "thinking" {
					if err := closeCurrentBlock(); err != nil {
						return err
					}
					currentBlockIndex++
					currentBlockType = "thinking"
					currentThinkingHasSignature = false
					if err := emitEvent("content_block_start", map[string]any{
						"type":  "content_block_start",
						"index": currentBlockIndex,
						"content_block": map[string]any{
							"type":     "thinking",
							"thinking": "",
						},
					}); err != nil {
						return err
					}
				}
				if err := emitEvent("content_block_delta", map[string]any{
					"type":  "content_block_delta",
					"index": currentBlockIndex,
					"delta": map[string]any{
						"type":     "thinking_delta",
						"thinking": textStr,
					},
				}); err != nil {
					return err
				}
				if sig != "" && !currentThinkingHasSignature {
					currentThinkingHasSignature = true
					if err := emitEvent("content_block_delta", map[string]any{
						"type":  "content_block_delta",
						"index": currentBlockIndex,
						"delta": map[string]any{
							"type":      "signature_delta",
							"signature": sig,
						},
					}); err != nil {
						return err
					}
				}
			} else if !thoughtFlag && hasText {
				if currentBlockType != "text" {
					if err := closeCurrentBlock(); err != nil {
						return err
					}
					currentBlockIndex++
					currentBlockType = "text"
					if err := emitEvent("content_block_start", map[string]any{
						"type":  "content_block_start",
						"index": currentBlockIndex,
						"content_block": map[string]any{
							"type": "text",
							"text": "",
						},
					}); err != nil {
						return err
					}
				}
				if err := emitEvent("content_block_delta", map[string]any{
					"type":  "content_block_delta",
					"index": currentBlockIndex,
					"delta": map[string]any{
						"type": "text_delta",
						"text": textStr,
					},
				}); err != nil {
					return err
				}
			} else if fc, ok := part["functionCall"].(map[string]any); ok && fc != nil {
				toolID, _ := fc["id"].(string)
				if toolID == "" {
					toolID = GenerateRandomID("toolu_")
				}
				toolName, _ := fc["name"].(string)
				var toolArgs map[string]any
				if a, ok := fc["args"].(map[string]any); ok && a != nil {
					toolArgs = a
				} else {
					toolArgs = map[string]any{}
				}

				if sig != "" {
					GlobalThoughtSignatureStore.Remember(toolID, toolName, toolArgs, sig)
					if currentBlockType == "thinking" {
						if !currentThinkingHasSignature {
							currentThinkingHasSignature = true
							if err := emitEvent("content_block_delta", map[string]any{
								"type":  "content_block_delta",
								"index": currentBlockIndex,
								"delta": map[string]any{
									"type":      "signature_delta",
									"signature": sig,
								},
							}); err != nil {
								return err
							}
						}
						if err := closeCurrentBlock(); err != nil {
							return err
						}
					} else {
						if err := closeCurrentBlock(); err != nil {
							return err
						}
						currentBlockIndex++
						if err := emitEvent("content_block_start", map[string]any{
							"type":  "content_block_start",
							"index": currentBlockIndex,
							"content_block": map[string]any{
								"type": "redacted_thinking",
								"data": sig,
							},
						}); err != nil {
							return err
						}
						if err := emitEvent("content_block_stop", map[string]any{
							"type":  "content_block_stop",
							"index": currentBlockIndex,
						}); err != nil {
							return err
						}
					}
				} else {
					if err := closeCurrentBlock(); err != nil {
						return err
					}
				}

				currentBlockIndex++
				hasToolUse = true
				if err := emitEvent("content_block_start", map[string]any{
					"type":  "content_block_start",
					"index": currentBlockIndex,
					"content_block": map[string]any{
						"type":  "tool_use",
						"id":    toolID,
						"name":  toolName,
						"input": map[string]any{},
					},
				}); err != nil {
					return err
				}

				argsBytes, _ := types.MarshalJSONNoEscape(toolArgs)
				if err := emitEvent("content_block_delta", map[string]any{
					"type":  "content_block_delta",
					"index": currentBlockIndex,
					"delta": map[string]any{
						"type":         "input_json_delta",
						"partial_json": string(argsBytes),
					},
				}); err != nil {
					return err
				}
				if err := emitEvent("content_block_stop", map[string]any{
					"type":  "content_block_stop",
					"index": currentBlockIndex,
				}); err != nil {
					return err
				}
			}
		}

		if usage, ok := parsed["usageMetadata"].(map[string]any); ok && usage != nil {
			if p, ok := toInt64(usage["promptTokenCount"]); ok {
				inputTokens = p
			}
			candTok, _ := toInt64(usage["candidatesTokenCount"])
			thoughtTok, _ := toInt64(usage["thoughtsTokenCount"])
			outputTokens = candTok + thoughtTok
		}

		return nil
	}

	reader := bufio.NewReaderSize(src, 64*1024)
	for {
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			if pErr := processLine(line); pErr != nil {
				return pErr
			}
		}
		if err != nil {
			if err == io.EOF {
				break
			}
			return err
		}
	}

	if !messageStarted {
		messageStarted = true
		if err := emitEvent("message_start", map[string]any{
			"type": "message_start",
			"message": map[string]any{
				"id":            msgID,
				"type":          "message",
				"role":          "assistant",
				"model":         requestedModel,
				"content":       []any{},
				"stop_reason":   nil,
				"stop_sequence": nil,
				"usage": map[string]any{
					"input_tokens":  inputTokens,
					"output_tokens": int64(0),
				},
			},
		}); err != nil {
			return err
		}
	}

	if err := closeCurrentBlock(); err != nil {
		return err
	}

	finalStopReason := "end_turn"
	if hasToolUse {
		finalStopReason = "tool_use"
	} else if finishStopReason != "" {
		finalStopReason = finishStopReason
	}

	if err := emitEvent("message_delta", map[string]any{
		"type": "message_delta",
		"delta": map[string]any{
			"stop_reason":   finalStopReason,
			"stop_sequence": nil,
		},
		"usage": map[string]any{
			"output_tokens": outputTokens,
		},
	}); err != nil {
		return err
	}

	return emitEvent("message_stop", map[string]any{
		"type": "message_stop",
	})
}
