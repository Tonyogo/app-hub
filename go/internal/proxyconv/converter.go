package proxyconv

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"strings"

	"github.com/Tonyogo/app-hub/go/internal/preprocess"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

var canonicalBashParameters = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"command": map[string]any{"type": "string", "description": "The bash command to execute"},
		"restart": map[string]any{"type": "boolean", "description": "Whether to restart the bash session"},
	},
	"required": []any{"command"},
}

var canonicalTextEditorParameters = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"command": map[string]any{
			"type":        "string",
			"enum":        []any{"view", "create", "str_replace", "insert", "undo_edit"},
			"description": "The command to run",
		},
		"path":        map[string]any{"type": "string", "description": "The absolute path to the file"},
		"file_text":   map[string]any{"type": "string", "description": "The content of the file to create"},
		"insert_line": map[string]any{"type": "integer", "description": "The line number after which to insert the text"},
		"new_str":     map[string]any{"type": "string", "description": "The new string to replace old_str with"},
		"old_str":     map[string]any{"type": "string", "description": "The string to replace"},
		"view_range": map[string]any{
			"type":        "array",
			"items":       map[string]any{"type": "integer"},
			"description": "The line range to view",
		},
	},
	"required": []any{"command", "path"},
}

var canonicalMemoryParameters = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"command": map[string]any{
			"type":        "string",
			"enum":        []any{"view", "create", "update", "delete"},
			"description": "The memory command to run",
		},
		"key":   map[string]any{"type": "string", "description": "The memory key"},
		"value": map[string]any{"type": "string", "description": "The value to store"},
	},
	"required": []any{"command"},
}

func GenerateRandomID(prefix string) string {
	var b [12]byte
	_, _ = rand.Read(b[:])
	return prefix + hex.EncodeToString(b[:])
}

func buildFunctionParameters(inputSchema any) map[string]any {
	obj, ok := inputSchema.(map[string]any)
	if !ok || obj == nil {
		return nil
	}
	sanitized := SanitizeGeminiSchema(obj)
	if sanitized["type"] == "object" && sanitized["anyOf"] == nil {
		props, _ := sanitized["properties"].(map[string]any)
		if len(props) == 0 {
			return nil
		}
	}
	return sanitized
}

func extractFunctionResultAndMedia(toolID, toolName string, block map[string]any) []map[string]any {
	isError, _ := block["is_error"].(bool)
	var mediaParts []map[string]any
	var responseData map[string]any

	content := block["content"]
	switch c := content.(type) {
	case []any:
		var textSegments []string
		for _, sub := range c {
			subBlock, ok := sub.(map[string]any)
			if !ok || subBlock == nil {
				if sub == nil {
					textSegments = append(textSegments, "")
				} else {
					textSegments = append(textSegments, fmt.Sprintf("%v", sub))
				}
				continue
			}
			subType, _ := subBlock["type"].(string)
			switch subType {
			case "text":
				txt, _ := subBlock["text"].(string)
				textSegments = append(textSegments, txt)
			case "image", "document":
				if src, ok := subBlock["source"].(map[string]any); ok && src != nil {
					if src["type"] == "base64" {
						if dataStr, ok := src["data"].(string); ok {
							mimeType, _ := src["media_type"].(string)
							if mimeType == "" {
								mimeType = "application/octet-stream"
							}
							mediaParts = append(mediaParts, map[string]any{
								"inlineData": map[string]any{
									"mimeType": mimeType,
									"data":     dataStr,
								},
							})
						}
					}
				}
			default:
				encoded, _ := types.MarshalJSONNoEscape(subBlock)
				textSegments = append(textSegments, string(encoded))
			}
		}

		joinedText := strings.Join(textSegments, "\n")
		if isError {
			responseData = map[string]any{"error": joinedText}
		} else {
			var parsed any
			if err := json.Unmarshal([]byte(joinedText), &parsed); err == nil {
				if obj, ok := parsed.(map[string]any); ok && obj != nil {
					responseData = obj
				}
			}
			if responseData == nil {
				responseData = map[string]any{"result": joinedText}
			}
		}
	case string:
		if isError {
			responseData = map[string]any{"error": c}
		} else {
			var parsed any
			if err := json.Unmarshal([]byte(c), &parsed); err == nil {
				if obj, ok := parsed.(map[string]any); ok && obj != nil {
					responseData = obj
				}
			}
			if responseData == nil {
				responseData = map[string]any{"result": c}
			}
		}
	case map[string]any:
		if isError {
			encoded, _ := types.MarshalJSONNoEscape(c)
			responseData = map[string]any{"error": string(encoded)}
		} else {
			responseData = c
		}
	default:
		if content != nil {
			if isError {
				responseData = map[string]any{"error": fmt.Sprintf("%v", content)}
			} else {
				responseData = map[string]any{"result": content}
			}
		} else {
			if isError {
				responseData = map[string]any{"error": ""}
			} else {
				responseData = map[string]any{"result": ""}
			}
		}
	}

	fnResp := map[string]any{
		"name":     toolName,
		"response": responseData,
	}
	if toolID != "" {
		fnResp["id"] = toolID
	}
	fnResponsePart := map[string]any{
		"functionResponse": fnResp,
	}

	out := make([]map[string]any, 0, 1+len(mediaParts))
	out = append(out, fnResponsePart)
	out = append(out, mediaParts...)
	return out
}

type ConvertRequestOptions struct {
	IsHighEffort bool
	SkipTools    bool
}

// ConvertClaudeToGeminiRequest translates a Claude Messages API request into a Gemini generateContent request.
func ConvertClaudeToGeminiRequest(claudeReq map[string]any, opts ConvertRequestOptions) map[string]any {
	var systemInstruction map[string]any

	switch sys := claudeReq["system"].(type) {
	case string:
		if trimmed := strings.TrimSpace(sys); trimmed != "" {
			systemInstruction = map[string]any{
				"parts": []any{map[string]any{"text": trimmed}},
			}
		}
	case []any:
		var textParts []string
		for _, item := range sys {
			switch s := item.(type) {
			case string:
				if trimmed := strings.TrimSpace(s); trimmed != "" {
					textParts = append(textParts, trimmed)
				}
			case map[string]any:
				if txt, ok := s["text"].(string); ok {
					if trimmed := strings.TrimSpace(txt); trimmed != "" {
						textParts = append(textParts, trimmed)
					}
				}
			}
		}
		if len(textParts) > 0 {
			systemInstruction = map[string]any{
				"parts": []any{map[string]any{"text": strings.Join(textParts, "\n")}},
			}
		}
	}

	rawMessages, _ := claudeReq["messages"].([]any)

	// Pass 1: resolve tool_use ids -> tool names
	toolIdToName := make(map[string]string)
	for _, msgRaw := range rawMessages {
		msg, ok := msgRaw.(map[string]any)
		if !ok || msg == nil {
			continue
		}
		if blocks, ok := msg["content"].([]any); ok {
			for _, blockRaw := range blocks {
				block, ok := blockRaw.(map[string]any)
				if !ok || block == nil {
					continue
				}
				if block["type"] == "tool_use" {
					id, _ := block["id"].(string)
					name, _ := block["name"].(string)
					if id != "" && name != "" {
						toolIdToName[id] = name
					}
				}
			}
		}
	}

	// Pass 2: convert messages and merge adjacent same-role turns
	contents := make([]map[string]any, 0, len(rawMessages))
	type pendingCall struct {
		id   string
		name string
	}
	var pendingCalls []pendingCall

	for _, msgRaw := range rawMessages {
		msg, ok := msgRaw.(map[string]any)
		if !ok || msg == nil {
			continue
		}
		roleStr, _ := msg["role"].(string)
		mappedRole := "user"
		if roleStr == "assistant" {
			mappedRole = "model"
		}

		parts := make([]map[string]any, 0)
		pendingSignature := ""

		switch c := msg["content"].(type) {
		case string:
			parts = append(parts, map[string]any{"text": c})
		case []any:
			for _, item := range c {
				block, ok := item.(map[string]any)
				if !ok || block == nil {
					continue
				}
				blockType, _ := block["type"].(string)
				switch blockType {
				case "text":
					textVal, _ := block["text"].(string)
					if textVal != "" || len(c) == 1 {
						parts = append(parts, map[string]any{"text": textVal})
					}
				case "thinking":
					if sig, ok := block["signature"].(string); ok && strings.TrimSpace(sig) != "" {
						pendingSignature = strings.TrimSpace(sig)
					}
					if t, ok := block["thinking"].(string); ok && t != "" {
						parts = append(parts, map[string]any{"text": t, "thought": true})
					}
				case "redacted_thinking":
					if d, ok := block["data"].(string); ok && strings.TrimSpace(d) != "" {
						pendingSignature = strings.TrimSpace(d)
					}
				case "image", "document":
					if src, ok := block["source"].(map[string]any); ok && src != nil && src["type"] == "base64" {
						mimeType, _ := src["media_type"].(string)
						if mimeType == "" {
							mimeType = "application/octet-stream"
						}
						dataStr := ""
						if src["data"] != nil {
							dataStr = fmt.Sprintf("%v", src["data"])
						}
						parts = append(parts, map[string]any{
							"inlineData": map[string]any{
								"mimeType": mimeType,
								"data":     dataStr,
							},
						})
					}
				case "tool_use":
					toolID, _ := block["id"].(string)
					toolName, _ := block["name"].(string)
					var toolArgs map[string]any
					if inp, ok := block["input"].(map[string]any); ok && inp != nil {
						toolArgs = inp
					} else {
						toolArgs = map[string]any{}
					}

					sig := pendingSignature
					if sig == "" {
						sig = GlobalThoughtSignatureStore.Restore(toolID, toolName, toolArgs)
					}
					if sig == "" {
						sig = "skip_thought_signature_validator"
					}
					pendingSignature = ""

					pendingCalls = append(pendingCalls, pendingCall{id: toolID, name: toolName})

					fnCall := map[string]any{
						"name": toolName,
						"args": toolArgs,
					}
					if toolID != "" {
						fnCall["id"] = toolID
					}
					parts = append(parts, map[string]any{
						"functionCall":     fnCall,
						"thoughtSignature": sig,
					})
				case "tool_result":
					toolID, _ := block["tool_use_id"].(string)
					matchedIdx := -1
					if toolID != "" {
						for idx, call := range pendingCalls {
							if call.id == toolID {
								matchedIdx = idx
								break
							}
						}
					}
					if matchedIdx == -1 && len(pendingCalls) == 1 {
						matchedIdx = 0
					}

					toolName, _ := block["name"].(string)
					resolvedID := toolID
					if matchedIdx >= 0 {
						matched := pendingCalls[matchedIdx]
						pendingCalls = append(pendingCalls[:matchedIdx], pendingCalls[matchedIdx+1:]...)
						if toolName == "" {
							toolName = matched.name
						}
						if resolvedID == "" {
							resolvedID = matched.id
						}
					}
					if toolName == "" {
						if mapped, ok := toolIdToName[toolID]; ok && mapped != "" {
							toolName = mapped
						} else if toolID != "" {
							toolName = toolID
						} else {
							toolName = "tool"
						}
					}

					parts = append(parts, extractFunctionResultAndMedia(resolvedID, toolName, block)...)
				}
			}
		}

		if len(parts) == 0 {
			parts = append(parts, map[string]any{"text": ""})
		}

		if len(contents) > 0 && contents[len(contents)-1]["role"] == mappedRole {
			existingParts := contents[len(contents)-1]["parts"].([]any)
			for _, pt := range parts {
				existingParts = append(existingParts, pt)
			}
			contents[len(contents)-1]["parts"] = existingParts
		} else {
			partsAny := make([]any, len(parts))
			for i, pt := range parts {
				partsAny[i] = pt
			}
			contents = append(contents, map[string]any{
				"role":  mappedRole,
				"parts": partsAny,
			})
		}
	}

	contentsAny := make([]any, len(contents))
	for i, c := range contents {
		contentsAny[i] = c
	}

	// Tools & tool_choice
	var functionDeclarations []map[string]any
	var serverTools []map[string]any
	hasCodeExecution := false
	hasUrlContext := false
	hasGoogleMaps := false
	hasServerTools := false

	if !opts.SkipTools {
		if rawTools, ok := claudeReq["tools"].([]any); ok {
			for _, tRaw := range rawTools {
				t, ok := tRaw.(map[string]any)
				if !ok || t == nil {
					continue
				}
				rawType, _ := t["type"].(string)
				rawName, _ := t["name"].(string)
				toolType := strings.ToLower(rawType)
				toolName := strings.ToLower(rawName)
				rawSchema, hasSchemaKey := t["input_schema"]
				_, schemaIsObj := rawSchema.(map[string]any)
				hasInputSchema := hasSchemaKey && schemaIsObj
				isCustomTool := toolType == "custom" || hasInputSchema

				if !isCustomTool {
					if strings.HasPrefix(toolType, "code_execution") {
						if !hasCodeExecution {
							hasCodeExecution = true
							serverTools = append(serverTools, map[string]any{"codeExecution": map[string]any{}})
						}
						hasServerTools = true
						continue
					}
					if strings.HasPrefix(toolType, "web_fetch") || toolType == "url_context" {
						if !hasUrlContext {
							hasUrlContext = true
							serverTools = append(serverTools, map[string]any{"urlContext": map[string]any{}})
						}
						hasServerTools = true
						continue
					}
					if strings.HasPrefix(toolType, "google_maps") {
						if !hasGoogleMaps {
							hasGoogleMaps = true
							serverTools = append(serverTools, map[string]any{"googleMaps": map[string]any{}})
						}
						hasServerTools = true
						continue
					}
				}

				desc, _ := t["description"].(string)

				if strings.HasPrefix(toolType, "bash") || toolName == "bash" {
					name := rawName
					if name == "" {
						name = "bash"
					}
					params := canonicalBashParameters
					if hasInputSchema {
						params = buildFunctionParameters(rawSchema)
					}
					decl := map[string]any{"name": name}
					if desc != "" {
						decl["description"] = desc
					}
					if params != nil {
						decl["parameters"] = params
					}
					functionDeclarations = append(functionDeclarations, decl)
					continue
				}

				if strings.HasPrefix(toolType, "text_editor") || strings.HasPrefix(toolName, "text_editor") || toolName == "str_replace_editor" {
					name := rawName
					if name == "" {
						name = "str_replace_editor"
					}
					params := canonicalTextEditorParameters
					if hasInputSchema {
						params = buildFunctionParameters(rawSchema)
					}
					decl := map[string]any{"name": name}
					if desc != "" {
						decl["description"] = desc
					}
					if params != nil {
						decl["parameters"] = params
					}
					functionDeclarations = append(functionDeclarations, decl)
					continue
				}

				if strings.HasPrefix(toolType, "memory") || toolName == "memory" {
					name := rawName
					if name == "" {
						name = "memory"
					}
					params := canonicalMemoryParameters
					if hasInputSchema {
						params = buildFunctionParameters(rawSchema)
					}
					decl := map[string]any{"name": name}
					if desc != "" {
						decl["description"] = desc
					}
					if params != nil {
						decl["parameters"] = params
					}
					functionDeclarations = append(functionDeclarations, decl)
					continue
				}

				var params map[string]any
				if hasInputSchema {
					params = buildFunctionParameters(rawSchema)
				}
				decl := map[string]any{"name": rawName}
				if desc != "" {
					decl["description"] = desc
				}
				if params != nil {
					decl["parameters"] = params
				}
				functionDeclarations = append(functionDeclarations, decl)
			}
		}
	}

	var toolList []any
	if len(functionDeclarations) > 0 {
		declsAny := make([]any, len(functionDeclarations))
		for i, d := range functionDeclarations {
			declsAny[i] = d
		}
		toolList = append(toolList, map[string]any{"functionDeclarations": declsAny})
	}
	for _, st := range serverTools {
		toolList = append(toolList, st)
	}

	var toolConfig map[string]any
	mode := ""
	var allowedFunctionNames []string

	if !opts.SkipTools {
		if tc := claudeReq["tool_choice"]; tc != nil {
			switch choice := tc.(type) {
			case string:
				switch strings.ToLower(choice) {
				case "auto":
					mode = "AUTO"
				case "any":
					mode = "ANY"
				case "none":
					mode = "NONE"
				}
			case map[string]any:
				tcType, _ := choice["type"].(string)
				tcName, _ := choice["name"].(string)
				switch tcType {
				case "auto":
					mode = "AUTO"
				case "any":
					mode = "ANY"
				case "none":
					mode = "NONE"
				case "tool":
					if tcName != "" {
						mode = "ANY"
						allowedFunctionNames = []string{tcName}
					}
				}
			}
		}
	}

	if len(allowedFunctionNames) > 0 && len(functionDeclarations) > 0 {
		declaredSet := make(map[string]bool, len(functionDeclarations))
		for _, d := range functionDeclarations {
			if name, ok := d["name"].(string); ok {
				declaredSet[name] = true
			}
		}
		filtered := make([]string, 0, len(allowedFunctionNames))
		for _, name := range allowedFunctionNames {
			if declaredSet[name] {
				filtered = append(filtered, name)
			}
		}
		allowedFunctionNames = filtered
	}

	var fnCallingCfg map[string]any
	if mode != "" && (len(functionDeclarations) > 0 || mode == "NONE") {
		fnCallingCfg = map[string]any{"mode": mode}
		if len(allowedFunctionNames) > 0 {
			allowedAny := make([]any, len(allowedFunctionNames))
			for i, name := range allowedFunctionNames {
				allowedAny[i] = name
			}
			fnCallingCfg["allowedFunctionNames"] = allowedAny
		}
	}

	if fnCallingCfg != nil || hasServerTools {
		toolConfig = make(map[string]any)
		if fnCallingCfg != nil {
			toolConfig["functionCallingConfig"] = fnCallingCfg
		}
		if hasServerTools {
			toolConfig["includeServerSideToolInvocations"] = true
		}
	}

	generationConfig := make(map[string]any)
	if v, ok := claudeReq["max_tokens"]; ok && isFiniteNumber(v) {
		generationConfig["maxOutputTokens"] = v
	}
	if v, ok := claudeReq["temperature"]; ok && isFiniteNumber(v) {
		generationConfig["temperature"] = v
	}
	if v, ok := claudeReq["top_p"]; ok && isFiniteNumber(v) {
		generationConfig["topP"] = v
	}
	if v, ok := claudeReq["top_k"]; ok && isFiniteNumber(v) {
		generationConfig["topK"] = v
	}
	if seqs, ok := claudeReq["stop_sequences"].([]any); ok {
		generationConfig["stopSequences"] = seqs
	} else if seqsStr, ok := claudeReq["stop_sequences"].([]string); ok {
		seqsAny := make([]any, len(seqsStr))
		for i, s := range seqsStr {
			seqsAny[i] = s
		}
		generationConfig["stopSequences"] = seqsAny
	}

	var effortFromConfig preprocess.ThinkingEffortLevel
	if outCfg, ok := claudeReq["output_config"].(map[string]any); ok && outCfg != nil {
		effortFromConfig = preprocess.NormalizeThinkingEffort(outCfg["effort"])
	}
	effectiveEffort := effortFromConfig
	if effectiveEffort == "" && opts.IsHighEffort {
		effectiveEffort = preprocess.ThinkingHigh
	}

	thinkingType := ""
	explicitBudget := 0.0
	if thinkingObj, ok := claudeReq["thinking"].(map[string]any); ok && thinkingObj != nil {
		if tStr, ok := thinkingObj["type"].(string); ok {
			thinkingType = strings.ToLower(strings.TrimSpace(tStr))
		}
		if b, ok := toFloat64(thinkingObj["budget_tokens"]); ok && !math.IsNaN(b) && !math.IsInf(b, 0) && b > 0 {
			explicitBudget = b
		}
	}

	targetLevel := ""
	if effectiveEffort != "" {
		targetLevel = preprocess.ResolveThinkingLevel(effectiveEffort)
	} else if thinkingType == "disabled" {
		targetLevel = ""
	} else if thinkingType == "enabled" {
		if explicitBudget > 0 {
			targetLevel = preprocess.MapBudgetTokensToThinkingLevel(explicitBudget)
		} else {
			targetLevel = "HIGH"
		}
	} else if thinkingType == "adaptive" {
		targetLevel = "HIGH"
	}

	if targetLevel != "" {
		preprocess.ApplyThinkingConfig(generationConfig, targetLevel)
	}

	result := map[string]any{
		"contents": contentsAny,
	}
	if systemInstruction != nil {
		result["systemInstruction"] = systemInstruction
	}
	if len(toolList) > 0 {
		result["tools"] = toolList
	}
	if toolConfig != nil {
		result["toolConfig"] = toolConfig
	}
	if len(generationConfig) > 0 {
		result["generationConfig"] = generationConfig
	}
	return result
}

func ConvertClaudeToGeminiCountTokensRequest(claudeReq map[string]any, upstreamModel string) map[string]any {
	geminiReq := ConvertClaudeToGeminiRequest(claudeReq, ConvertRequestOptions{})
	resolved := upstreamModel
	if strings.TrimSpace(resolved) == "" {
		if m, ok := claudeReq["model"].(string); ok {
			resolved = m
		}
	}
	resolved = strings.TrimPrefix(strings.TrimSpace(resolved), "models/")

	toolsSlice, _ := geminiReq["tools"].([]any)
	hasExtended := geminiReq["systemInstruction"] != nil || len(toolsSlice) > 0

	if hasExtended && resolved != "" {
		gcr := map[string]any{
			"model":    "models/" + resolved,
			"contents": geminiReq["contents"],
		}
		if geminiReq["systemInstruction"] != nil {
			gcr["systemInstruction"] = geminiReq["systemInstruction"]
		}
		if len(toolsSlice) > 0 {
			gcr["tools"] = toolsSlice
		}
		return map[string]any{
			"generateContentRequest": gcr,
		}
	}
	return map[string]any{
		"contents": geminiReq["contents"],
	}
}

func ConvertGeminiToClaudeResponse(geminiRes any, requestedModel string) map[string]any {
	resMap, _ := geminiRes.(map[string]any)
	var candidate map[string]any
	if resMap != nil {
		if cands, ok := resMap["candidates"].([]any); ok && len(cands) > 0 {
			candidate, _ = cands[0].(map[string]any)
		}
	}

	var parts []any
	if candidate != nil {
		if contentObj, ok := candidate["content"].(map[string]any); ok && contentObj != nil {
			parts, _ = contentObj["parts"].([]any)
		}
	}

	content := make([]map[string]any, 0, len(parts))
	hasToolUse := false
	var activeThinkingIdx = -1

	for _, partRaw := range parts {
		part, ok := partRaw.(map[string]any)
		if !ok || part == nil {
			continue
		}
		thoughtFlag, _ := part["thought"].(bool)
		textStr, hasText := part["text"].(string)
		sig, _ := part["thoughtSignature"].(string)

		if thoughtFlag && hasText {
			block := map[string]any{
				"type":     "thinking",
				"thinking": textStr,
			}
			if sig != "" {
				block["signature"] = sig
			}
			content = append(content, block)
			activeThinkingIdx = len(content) - 1
		} else if !thoughtFlag && hasText {
			content = append(content, map[string]any{
				"type": "text",
				"text": textStr,
			})
			activeThinkingIdx = -1
		} else if fc, ok := part["functionCall"].(map[string]any); ok && fc != nil {
			hasToolUse = true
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
				if activeThinkingIdx >= 0 {
					if _, exists := content[activeThinkingIdx]["signature"]; !exists {
						content[activeThinkingIdx]["signature"] = sig
					}
				} else {
					content = append(content, map[string]any{
						"type": "redacted_thinking",
						"data": sig,
					})
				}
			}

			activeThinkingIdx = -1
			content = append(content, map[string]any{
				"type":  "tool_use",
				"id":    toolID,
				"name":  toolName,
				"input": toolArgs,
			})
		}
	}

	if len(content) == 0 {
		content = append(content, map[string]any{
			"type": "text",
			"text": "",
		})
	}

	stopReason := "end_turn"
	if hasToolUse {
		stopReason = "tool_use"
	} else if candidate != nil {
		if fr, _ := candidate["finishReason"].(string); fr == "MAX_TOKENS" {
			stopReason = "max_tokens"
		} else if fr == "STOP" {
			stopReason = "end_turn"
		}
	}

	inputTokens := int64(0)
	outputTokens := int64(0)
	if resMap != nil {
		if usage, ok := resMap["usageMetadata"].(map[string]any); ok && usage != nil {
			if p, ok := toInt64(usage["promptTokenCount"]); ok {
				inputTokens = p
			}
			candTok, _ := toInt64(usage["candidatesTokenCount"])
			thoughtTok, _ := toInt64(usage["thoughtsTokenCount"])
			outputTokens = candTok + thoughtTok
		}
	}

	contentAny := make([]any, len(content))
	for i, c := range content {
		contentAny[i] = c
	}

	return map[string]any{
		"id":            GenerateRandomID("msg_"),
		"type":          "message",
		"role":          "assistant",
		"model":         requestedModel,
		"content":       contentAny,
		"stop_reason":   stopReason,
		"stop_sequence": nil,
		"usage": map[string]any{
			"input_tokens":  inputTokens,
			"output_tokens": outputTokens,
		},
	}
}

func ConvertGeminiToClaudeCountTokensResponse(geminiRes any) map[string]any {
	totalTokens := int64(0)
	if m, ok := geminiRes.(map[string]any); ok && m != nil {
		if t, ok := toInt64(m["totalTokens"]); ok {
			totalTokens = t
		}
	}
	return map[string]any{
		"input_tokens": totalTokens,
	}
}

func ConvertGeminiToClaudeModelsResponse(geminiModelsRes any) map[string]any {
	var models []any
	if m, ok := geminiModelsRes.(map[string]any); ok && m != nil {
		models, _ = m["models"].([]any)
	}
	data := make([]any, 0, len(models))
	for _, raw := range models {
		data = append(data, ConvertGeminiToClaudeModelDetail(raw, ""))
	}
	return map[string]any{
		"data":   data,
		"object": "list",
	}
}

func ConvertGeminiToClaudeModelDetail(geminiModel any, fallbackModelID string) map[string]any {
	m, _ := geminiModel.(map[string]any)
	rawID := fallbackModelID
	displayName := ""
	if m != nil {
		if n, ok := m["name"].(string); ok && n != "" {
			rawID = n
		}
		displayName, _ = m["displayName"].(string)
	}
	id := strings.TrimPrefix(rawID, "models/")
	if displayName == "" {
		displayName = id
	}
	return map[string]any{
		"id":           id,
		"type":         "model",
		"display_name": displayName,
		"created_at":   "2025-01-01T00:00:00Z",
	}
}

func ConvertGeminiErrorToClaudeError(geminiErr any, status int) types.NormalizedErrorResponse {
	target := geminiErr
	if arr, ok := geminiErr.([]any); ok && len(arr) > 0 {
		target = arr[0]
	}

	message := "An error occurred with the Gemini upstream service."
	var errObj map[string]any

	switch t := target.(type) {
	case string:
		if trimmed := strings.TrimSpace(t); trimmed != "" {
			if len(trimmed) > 500 {
				message = trimmed[:500] + "..."
			} else {
				message = trimmed
			}
		}
	case map[string]any:
		errObj = t
		errSub, _ := errObj["error"].(map[string]any)
		if subMsg, ok := errSub["message"].(string); ok && strings.TrimSpace(subMsg) != "" {
			message = strings.TrimSpace(subMsg)
		} else if topMsg, ok := errObj["message"].(string); ok && strings.TrimSpace(topMsg) != "" {
			message = strings.TrimSpace(topMsg)
		} else if rawStr, ok := errObj["raw"].(string); ok && strings.TrimSpace(rawStr) != "" {
			trimmed := strings.TrimSpace(rawStr)
			if len(trimmed) > 500 {
				message = trimmed[:500] + "..."
			} else {
				message = trimmed
			}
		}
	}

	effectiveStatus := status
	if effectiveStatus == 0 && errObj != nil {
		if errSub, ok := errObj["error"].(map[string]any); ok && errSub != nil {
			if code, ok := toInt64(errSub["code"]); ok {
				effectiveStatus = int(code)
			}
		}
	}

	errorType := "api_error"
	switch effectiveStatus {
	case 400:
		errorType = "invalid_request_error"
	case 401:
		errorType = "authentication_error"
	case 403:
		errorType = "permission_error"
	case 404:
		errorType = "not_found_error"
	case 413:
		errorType = "request_too_large"
	case 429:
		errorType = "rate_limit_error"
	case 503, 529:
		errorType = "overloaded_error"
	}

	return types.NormalizedErrorResponse{
		Type: "error",
		Error: types.NormalizedErrorDetail{
			Type:    errorType,
			Message: message,
		},
	}
}

func isFiniteNumber(v any) bool {
	f, ok := toFloat64(v)
	return ok && !math.IsNaN(f) && !math.IsInf(f, 0)
}

func toInt64(v any) (int64, bool) {
	switch n := v.(type) {
	case int:
		return int64(n), true
	case int64:
		return n, true
	case int32:
		return int64(n), true
	case float64:
		if math.IsNaN(n) || math.IsInf(n, 0) {
			return 0, false
		}
		return int64(n), true
	case json.Number:
		if i, err := n.Int64(); err == nil {
			return i, true
		}
		if f, err := n.Float64(); err == nil {
			return int64(f), true
		}
	}
	return 0, false
}
