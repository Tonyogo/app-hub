# Upstream Node Proxy Mode Design Specification

**Date:** 2026-11-03  
**Topic:** Upstream Node Proxy Mode (`/v1/*` to Gemini `/v1beta/*` Bidirectional Protocol Conversion)

---

## 1. Overview & Purpose

`app-hub` supports configuring multiple upstream LLM nodes with weighted load balancing and circuit breaking. Upstream nodes operate in one of two modes:

- **Direct Mode (`type: 'direct'`)**: The upstream server natively supports the incoming protocol (`/v1/*` for Anthropic Claude format and `/v1beta/*` for Google Gemini format). Requests and responses are forwarded directly in their native protocol format after gateway preprocessing.
- **Proxy Mode (`type: 'proxy'`)**: The upstream server only natively supports the Google Gemini API (`/v1beta/models/*`).
  - When a client sends a Gemini request (`/v1beta/*` or `/v1/models/*:*`) to a `proxy` node, it is forwarded directly as a Gemini request.
  - When a client sends a `/v1/*` request (`POST /v1/messages`, `POST /v1/messages/count_tokens`, `GET /v1/models`, `GET /v1/models/:model_id`) and the selected upstream node has `type: 'proxy'`, `app-hub` acts as a protocol translation gateway: it converts the request into a Gemini `/v1beta/models/*` request, forwards it using Gemini headers (`x-goog-api-key`), and converts the upstream Gemini response (non-streaming JSON or streaming SSE) back into the `/v1/*` response format expected by the client.

---

## 2. Architectural Principles & Constraints

1. **Five-Layer Separation of Concerns**:
   - **Layer 2 (`src/config/configManager.ts`)**: Parses and persists `type: 'direct' | 'proxy'` in `UpstreamServerConfig` (both JSON config objects and URL `#type=proxy` hash fragments).
   - **Layer 3 (`src/services/upstreamManager.ts`)**: Exposes accurate `server.type` (`'direct' | 'proxy'`) in `getUpstreamServerStatusList` and selection results.
   - **Layer 4 (`src/services/geminiProxyConverter.ts`)**: Pure, stateless protocol conversion module with zero I/O. Handles `/v1/*` -> Gemini request transformation, Gemini -> `/v1/*` JSON response transformation, and Web `TransformStream` streaming SSE state machine conversion.
   - **Layer 1 (`src/routes/claudeDirectRoutes.ts`)**: Dispatches to `geminiProxyConverter` when `selection.server.type === 'proxy'`, splits the converted client stream via `.tee()` for zero-blocking TTFB, and schedules audit logging via `scheduleBackgroundTask`.
2. **Zero `any` in New Code**: All new interfaces, helper functions, and `TransformStream` state machines in `src/services/geminiProxyConverter.ts` and `src/types/index.ts` must use strict TypeScript types and `unknown` narrowing.
3. **Zero-Blocking TTFB**: Streaming responses from `proxy` nodes must pipe through the SSE `TransformStream` and `.tee()` immediately without buffering the full response in memory before returning to the client.
4. **Protocol Error Fidelity**: Any upstream error returned by a `proxy` node on `/v1/*` routes (including Gemini `{ error: { code, message, status } }` payloads) must be normalized into the standard `/v1/*` error envelope (`{ type: 'error', error: { type, message } }`).
5. **Model Resolution Policy**: Proxy mode uses the exact target model resolved by `DirectPreprocessor` (via `modelMappings` / `effortModelMappings` and `-high` suffix stripping) without implicit `claude-*` fallback rewriting.

---

## 3. Component Design

### 3.1 Type Definitions (`src/types/index.ts`)

- Define `export type UpstreamServerType = 'direct' | 'proxy';`.
- Update `UpstreamServerConfig.type` and `UpstreamServerStatus.type` from `'direct'` to `UpstreamServerType`.
- Define strongly-typed interfaces for Gemini proxy conversion in `src/types/index.ts`:
  - `GeminiPart`, `GeminiContent`, `GeminiFunctionDeclaration`, `GeminiTool`, `GeminiToolConfig`, `GeminiThinkingConfig`, `GeminiGenerationConfig`, `GeminiGenerateContentRequest`, `GeminiCandidate`, `GeminiUsageMetadata`, `GeminiGenerateContentResponse`, `GeminiCountTokensRequest`, `GeminiCountTokensResponse`, `GeminiModelInfo`, `GeminiModelsListResponse`.

### 3.2 Configuration & Upstream Status (`src/config/configManager.ts`, `src/services/upstreamManager.ts`)

- In `parseUpstreamServers` (`src/config/configManager.ts`):
  - Normalize `item.type`: if `String(item.type || '').trim().toLowerCase() === 'proxy'`, set `type = 'proxy'`, else `'direct'`.
  - In URL hash parameter parsing (`#type=proxy`), if `params.get('type')?.trim().toLowerCase() === 'proxy'`, set `type = 'proxy'`, else if `'direct'` set `'direct'`.
  - In `defaultFallback`, preserve `s.type === 'proxy' ? 'proxy' : 'direct'`.
- In `UpstreamManager.getUpstreamServerStatusList` (`src/services/upstreamManager.ts`):
  - Return `type: server.type === 'proxy' ? 'proxy' : 'direct'` instead of hardcoded `'direct'`.

### 3.3 Protocol Conversion Service (`src/services/geminiProxyConverter.ts`)

#### 3.3.1 Request Conversion: `convertClaudeToGeminiRequest(claudeReq: ClaudeRequest, options?: { isHighEffort?: boolean })`

1. **System Instruction**:
   - Extract text from `claudeReq.system` (string or array of text blocks) and construct `systemInstruction: { parts: [{ text }] }` when non-empty.
2. **Messages (`claudeReq.messages` -> `contents: GeminiContent[]`)**:
   - First pass: scan all assistant `tool_use` blocks to build a lookup map `toolIdToName: Map<string, string>` mapping `block.id -> block.name`.
   - Second pass: convert each message:
     - Role mapping: `'assistant'` -> `'model'`, `'user'` (and any remaining role) -> `'user'`.
     - Content conversion:
       - String content -> `[{ text: content }]`.
       - Block array:
         - `type === 'text'`: `{ text: block.text }` (skip empty strings unless it is the only block).
         - `type === 'thinking'`: `{ text: block.thinking, thought: true }` when `block.thinking` is non-empty.
         - `type === 'image'` or `type === 'document'` with `source.type === 'base64'`: `{ inlineData: { mimeType: source.media_type || 'application/octet-stream', data: source.data } }`.
         - `type === 'tool_use'`: `{ functionCall: { name: block.name, args: (block.input && typeof block.input === 'object' ? block.input : {}) as Record<string, unknown> } }`.
         - `type === 'tool_result'`: resolve tool name via `block.name || toolIdToName.get(block.tool_use_id) || block.tool_use_id || 'tool'`. Extract result content (string, or concatenated text/JSON from content array) and produce `{ functionResponse: { name: toolName, response: { result: extractedContent, ...(block.is_error ? { is_error: true } : {}) } } }`.
     - Merge adjacent `GeminiContent` items that share the same `role` (`'user'` or `'model'`) by concatenating their `parts` arrays so Gemini's strict alternating-turn validation succeeds.
3. **Tools & Tool Choice (`claudeReq.tools` / `claudeReq.tool_choice`)**:
   - Convert `claudeReq.tools` into `tools: [{ functionDeclarations }]`.
   - Sanitize each tool's `input_schema` via `sanitizeGeminiSchema(schema)`:
     - Recursively strip unsupported JSON Schema keywords (`$schema`, `additionalProperties`, `default`, `examples`, `title`, `$id`, `$ref`, `definitions`, `$defs`, `const`) while preserving `type`, `description`, `properties`, `required`, `items`, `enum`, `anyOf`, ` nullable`.
     - Ensure object schemas without `properties` remain valid for Gemini.
   - Convert `claudeReq.tool_choice`:
     - `{ type: 'auto' }` -> `{ functionCallingConfig: { mode: 'AUTO' } }`
     - `{ type: 'any' }` -> `{ functionCallingConfig: { mode: 'ANY' } }`
     - `{ type: 'none' }` -> `{ functionCallingConfig: { mode: 'NONE' } }`
     - `{ type: 'tool', name }` -> `{ functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [name] } }`
4. **Generation & Thinking Config (`generationConfig`)**:
   - Map `max_tokens` -> `maxOutputTokens`, `temperature` -> `temperature`, `top_p` -> `topP`, `top_k` -> `topK`, `stop_sequences` -> `stopSequences`.
   - Thinking configuration:
     - If `options?.isHighEffort` or `claudeReq.output_config?.effort === 'high'` or `(claudeReq.thinking as { type?: string })?.type === 'enabled'`, inject `thinkingConfig: { includeThoughts: true, thinkingBudget: budgetTokens || 24576 }`.

#### 3.3.2 Count Tokens Request & Response Conversion

- `convertClaudeToGeminiCountTokensRequest(claudeReq: ClaudeRequest)`:
  - Converts `claudeReq` via `convertClaudeToGeminiRequest` and returns `{ contents: geminiReq.contents }`.
- `convertGeminiToClaudeCountTokensResponse(geminiRes: unknown)`:
  - Extracts `totalTokens` (number, default `0`) and returns `{ input_tokens: totalTokens }`.

#### 3.3.3 Non-Streaming Response Conversion: `convertGeminiToClaudeResponse(geminiRes: unknown, requestedModel: string)`

- Inspects `candidates[0].content.parts`:
  - `part.thought === true` and `typeof part.text === 'string'` -> `{ type: 'thinking', thinking: part.text }`.
  - `typeof part.text === 'string'` (when not a thought) -> `{ type: 'text', text: part.text }`.
  - `part.functionCall` -> `{ type: 'tool_use', id: 'toolu_' + randomId, name: part.functionCall.name, input: part.functionCall.args ?? {} }`.
- If `content` is empty, defaults to `[{ type: 'text', text: '' }]`.
- Maps `stop_reason`:
  - If any `tool_use` block is present -> `'tool_use'`.
  - Else if `finishReason === 'MAX_TOKENS'` -> `'max_tokens'`.
  - Else if `finishReason === 'STOP'` -> `'end_turn'`.
  - Else -> `'end_turn'`.
- Maps `usage`:
  - `input_tokens = usageMetadata?.promptTokenCount ?? 0`
  - `output_tokens = (usageMetadata?.candidatesTokenCount ?? 0) + (usageMetadata?.thoughtsTokenCount ?? 0)`
- Returns standard message response object `{ id: 'msg_' + randomId, type: 'message', role: 'assistant', model: requestedModel, content, stop_reason, stop_sequence: null, usage }`.

#### 3.3.4 Streaming SSE Conversion: `createGeminiToClaudeSseTransformStream(requestedModel: string)`

- Returns a `TransformStream<Uint8Array, Uint8Array>` that parses incoming Gemini SSE lines (`data: {...}`) and emits formatted `/v1/messages` SSE frames (`event: <type>\ndata: <json>\n\n`):
  - State tracked per stream:
    - `messageStarted: boolean`
    - `currentBlockType: 'thinking' | 'text' | null`
    - `currentBlockIndex: number` (starts at `-1`, increments on each new content block)
    - `hasToolUse: boolean`
    - `inputTokens: number`
    - `outputTokens: number`
    - `stopReason: 'end_turn' | 'max_tokens' | 'tool_use'`
  - On first valid Gemini chunk (or before closing an empty stream):
    - Emit `message_start` with `{ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: requestedModel, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: inputTokens, output_tokens: 0 } } }`.
  - For each `part` in `chunk.candidates[0].content.parts`:
    - **Thought part (`part.thought === true` and `part.text`)**:
      - If `currentBlockType !== 'thinking'`, close open block (if any), increment `currentBlockIndex`, emit `content_block_start` (`{ type: 'thinking', thinking: '' }`), set `currentBlockType = 'thinking'`.
      - Emit `content_block_delta` (`{ type: 'thinking_delta', thinking: part.text }`).
    - **Text part (`!part.thought` and `part.text`)**:
      - If `currentBlockType !== 'text'`, close open block (if any), increment `currentBlockIndex`, emit `content_block_start` (`{ type: 'text', text: '' }`), set `currentBlockType = 'text'`.
      - Emit `content_block_delta` (`{ type: 'text_delta', text: part.text }`).
    - **FunctionCall part (`part.functionCall`)**:
      - Close open block (if any), set `currentBlockType = null`.
      - Increment `currentBlockIndex`, generate `toolId = 'toolu_' + ...`, set `hasToolUse = true`.
      - Emit `content_block_start` (`{ type: 'tool_use', id: toolId, name: part.functionCall.name, input: {} }`).
      - Emit `content_block_delta` (`{ type: 'input_json_delta', partial_json: JSON.stringify(part.functionCall.args ?? {}) }`).
      - Emit `content_block_stop` (`{ type: 'content_block_stop', index: currentBlockIndex }`).
  - Update `inputTokens` and `outputTokens` whenever `chunk.usageMetadata` is present; update `stopReason` if `finishReason === 'MAX_TOKENS'`.
  - On `flush()`:
    - If `!messageStarted`, emit `message_start`.
    - Close open block if `currentBlockType !== null`.
    - Final `stop_reason` is `hasToolUse ? 'tool_use' : stopReason`.
    - Emit `message_delta` (`{ type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: outputTokens } }`).
    - Emit `message_stop` (`{ type: 'message_stop' }`).

#### 3.3.5 Models & Error Conversion

- `convertGeminiToClaudeModelsResponse(geminiModelsRes: unknown)`:
  - Maps `models[]` where `name` is `"models/<id>"` into `{ data: [{ id, type: 'model', display_name: m.displayName || id, created_at: '2025-01-01T00:00:00Z' }], object: 'list' }`.
- `convertGeminiToClaudeModelDetail(geminiModel: unknown)`:
  - Maps `{ name: "models/<id>", displayName }` into `{ id, type: 'model', display_name: displayName || id, created_at: '2025-01-01T00:00:00Z' }`.
- `convertGeminiErrorToClaudeError(geminiErr: unknown, status: number)`:
  - Extracts message from `geminiErr.error.message` or `geminiErr.message` and maps HTTP status (`400 -> invalid_request_error`, `401/403 -> permission_error`, `404 -> not_found_error`, `429 -> rate_limit_error`, default `api_error`) into `{ type: 'error', error: { type, message } }`.

---

### 3.4 Route Integration (`src/routes/claudeDirectRoutes.ts`)

In `src/routes/claudeDirectRoutes.ts`:
- **`POST /v1/messages`**:
  - After `selection = upstreamManager.getUpstreamServer(...)`, check `if (selection.server.type === 'proxy')`:
    - Build Gemini request via `geminiProxyConverter.convertClaudeToGeminiRequest(directRequest, { isHighEffort: directRequest.output_config?.effort === 'high' })`.
    - Target URL:
      - Stream (`isStream === true`): `${baseUrl}/v1beta/models/${encodeURIComponent(directRequest.model || cleanModelName)}:streamGenerateContent?alt=sse`
      - Non-stream (`isStream === false`): `${baseUrl}/v1beta/models/${encodeURIComponent(directRequest.model || cleanModelName)}:generateContent`
    - Headers: `buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY, clientStrategy)`.
    - If `upstreamRes.status >= 400`:
      - Parse error JSON/text, convert via `convertGeminiErrorToClaudeError`, log transaction (`clientRequest: clientReqSnapshot`, `upstreamRequest: geminiRequest`, `response: claudeError`), and return `c.json(claudeError, status)`.
    - If streaming (`isStream && upstreamRes.body`):
      - Pipe `upstreamRes.body` through `createGeminiToClaudeSseTransformStream(originalModel || cleanModelName)`.
      - `.tee()` the converted stream into `[rawClientStream, logStream]`.
      - Schedule background task parsing `logStream` via `parseSseStreamToEvents` and saving transaction with `upstreamRequest: geminiRequest` and `response: sseEvents`.
      - Immediately return `new Response(clientStream, { status: upstreamRes.status, headers: resHeaders })`.
    - If non-streaming:
      - Parse upstream Gemini JSON, convert via `convertGeminiToClaudeResponse(geminiJson, originalModel || cleanModelName)`, schedule background log task with `upstreamRequest: geminiRequest` and `response: claudeResponse`, and return `c.json(claudeResponse, upstreamRes.status)`.
- **`POST /v1/messages/count_tokens`**:
  - When `selection.server.type === 'proxy'`, call `${baseUrl}/v1beta/models/${encodeURIComponent(directRequest.model || cleanModelName)}:countTokens` with `convertClaudeToGeminiCountTokensRequest(directRequest)`, convert response via `convertGeminiToClaudeCountTokensResponse`, log transaction, and return JSON.
- **`GET /v1/models` and `GET /v1/models/:model_id`**:
  - When `selection.server.type === 'proxy'`, request `${baseUrl}/v1beta/models` (or `/v1beta/models/${encodeURIComponent(modelId)}`), convert response via `convertGeminiToClaudeModelsResponse` / `convertGeminiToClaudeModelDetail`, log transaction, and return JSON.

---

### 3.5 UI Node Type Badge (`ui/src/components/dashboard/UpstreamNodesOverview.tsx`)

- Display a compact badge next to the node weight badge in `UpstreamNodesOverview.tsx` indicating whether the node is in `直连` (`Direct`) or `代理` (`Proxy`) mode, using existing theme tokens.

---

## 4. Testing Strategy

1. **`tests/geminiProxyConverter.test.ts` (New Unit Test Suite)**:
   - Request conversion: system prompt, multi-turn messages, adjacent same-role merging, base64 images, thinking blocks & `thinkingConfig` budget, tool definitions with JSON Schema sanitization (`$schema`, `additionalProperties` stripped), `tool_choice` modes, `tool_use` and `tool_result` pairing.
   - Non-stream response conversion: text, thoughts, `functionCall` -> `tool_use`, `finishReason` mapping, token usage calculation (`promptTokenCount`, `candidatesTokenCount + thoughtsTokenCount`).
   - Stream SSE conversion (`createGeminiToClaudeSseTransformStream`): multi-chunk thoughts + text + functionCall stream converted into valid `/v1/messages` SSE event sequence (`message_start`, `content_block_start`, `content_block_delta`, `content_block_stop`, `message_delta`, `message_stop`).
   - Count tokens, models list, and Gemini error normalization.
2. **`tests/configManager.test.ts` & `tests/upstreamManager.test.ts`**:
   - Verify `type: 'proxy'` in JSON array and `#type=proxy` in URL hash fragments are preserved and reported in `getUpstreamServerStatusList`.
3. **`tests/workerRoutes.test.ts`**:
   - End-to-end integration tests for `POST /v1/messages` (streaming & non-streaming), `POST /v1/messages/count_tokens`, `GET /v1/models`, and error handling when routed to a `type: 'proxy'` upstream server.
