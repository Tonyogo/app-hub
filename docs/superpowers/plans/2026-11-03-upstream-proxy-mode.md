# Upstream Node Proxy Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement upstream node `proxy` mode so `/v1/*` requests routed to a Gemini-only upstream node (`type: 'proxy'`) are transparently translated to Gemini `/v1beta/models/*` requests and their responses (JSON or SSE streams) are translated back into `/v1/*` format.

**Architecture:** Extend `UpstreamServerConfig.type` and `UpstreamServerStatus.type` to `'direct' | 'proxy'`, and parse `type` from both JSON objects and URL `#type=proxy` fragments in `configManager.ts`. Create a pure, zero-I/O protocol conversion service `src/services/geminiProxyConverter.ts` handling `/v1/*` <-> Gemini `/v1beta/*` request/response/SSE stream transformations, and integrate it into `src/routes/claudeDirectRoutes.ts` while preserving zero-blocking `.tee()` streaming and background audit logging.

**Tech Stack:** Cloudflare Workers, Hono, TypeScript, Web Streams API (`TransformStream`), React 18, Tailwind CSS, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-03-upstream-proxy-mode-design.md`

## Global Constraints

- Zero `any` in all new functions, methods, or interfaces (`src/services/geminiProxyConverter.ts`, `src/types/index.ts`).
- Streaming responses from `type: 'proxy'` nodes must pipe through `createGeminiToClaudeSseTransformStream` and `.tee()` immediately without buffering the full stream in memory before returning to the client.
- All error responses returned to `/v1/*` clients from `type: 'proxy'` nodes must be normalized to `{ type: 'error', error: { type, message } }`.
- Proxy mode must forward the exact target model resolved by `DirectPreprocessor` without implicit `claude-*` fallback rewriting.
- Transaction logs for `type: 'proxy'` requests on `/v1/*` must record the original `/v1/*` payload in `clientRequest`, the converted Gemini payload in `upstreamRequest`, and the converted `/v1/*` response / SSE events in `response`.

## Review Focus

- Adjacent messages with the same mapped Gemini role (`'user'` or `'model'`, e.g., consecutive user messages or a tool result followed by a user text message) must have their `parts` merged into a single `GeminiContent` entry so Gemini's alternating-turn validation does not reject the request with HTTP 400.
- Tool `input_schema` objects containing JSON Schema metadata keywords unsupported by Gemini (`$schema`, `additionalProperties`, `default`, `examples`, `$id`, `$ref`, `$defs`, `definitions`, `const`) must have those keywords recursively stripped while keeping a property literally named `"default"` or `"title"` inside a `properties` map intact.
- `tool_result` blocks in `/v1/messages` only carry `tool_use_id` (not `name`); `convertClaudeToGeminiRequest` must look up the corresponding `tool_use` block's `name` from earlier assistant messages by `id` when constructing `functionResponse.name`.
- In `createGeminiToClaudeSseTransformStream`, a single Gemini SSE chunk may contain both a `thought: true` part and a regular `text` or `functionCall` part, or split SSE frames across arbitrary `Uint8Array` chunk boundaries; the stream transformer must buffer incomplete lines and emit matching `content_block_start` / `content_block_delta` / `content_block_stop` frames with incrementing block indices.
- When a `type: 'proxy'` upstream returns a non-2xx HTTP status (e.g., 400/403/404/429/500 with Gemini `{ error: { code, message, status } }`) even on a `stream: true` request, `claudeDirectRoutes` must return a JSON error in `{ type: 'error', error: { type, message } }` format with the upstream HTTP status code rather than an empty SSE stream.

---

### Task 1: Upstream Node `type: 'direct' | 'proxy'` Types, Config Parsing & Status Reporting

**Files:**
- Modify: `src/types/index.ts:14-37,300-350`
- Modify: `src/config/configManager.ts:75-231`
- Modify: `src/services/upstreamManager.ts:154-190`
- Test: `tests/configManager.test.ts`
- Test: `tests/upstreamManager.test.ts`

**Interfaces:**
- Produces in `src/types/index.ts`:
  - `export type UpstreamServerType = 'direct' | 'proxy';`
  - `UpstreamServerConfig.type: UpstreamServerType`
  - `UpstreamServerStatus.type: UpstreamServerType`
  - Gemini proxy conversion interfaces: `GeminiPart`, `GeminiContent`, `GeminiFunctionDeclaration`, `GeminiTool`, `GeminiToolConfig`, `GeminiThinkingConfig`, `GeminiGenerationConfig`, `GeminiGenerateContentRequest`, `GeminiCandidate`, `GeminiUsageMetadata`, `GeminiGenerateContentResponse`, `GeminiCountTokensRequest`, `GeminiCountTokensResponse`, `GeminiModelInfo`, `GeminiModelsListResponse`, `ClaudeContentBlockResult`, `ClaudeMessageResponse`
- Produces in `src/config/configManager.ts`:
  - `export function normalizeUpstreamServerType(raw?: unknown): UpstreamServerType`

- [x] **Step 1: Write the failing tests in `tests/configManager.test.ts` and `tests/upstreamManager.test.ts`**

Add to `tests/configManager.test.ts`:
```typescript
  it('parses upstream server type proxy and direct from both URL hash and object input', () => {
    const fromUrl = parseUpstreamServers(
      'https://gemini-proxy.example.com#weight=2&name=GemProxy&type=proxy,https://direct.example.com#type=direct'
    );
    expect(fromUrl).toHaveLength(2);
    expect(fromUrl[0].type).toBe('proxy');
    expect(fromUrl[1].type).toBe('direct');

    const fromArray = parseUpstreamServers([
      { url: 'https://p1.example.com', weight: 1, enabled: true, type: 'proxy' },
      { url: 'https://p2.example.com#type=proxy', weight: 1, enabled: true },
      { url: 'https://d1.example.com', weight: 1, enabled: true, type: 'direct' },
    ]);
    expect(fromArray[0].type).toBe('proxy');
    expect(fromArray[1].type).toBe('proxy');
    expect(fromArray[2].type).toBe('direct');
  });
```

Add to `tests/upstreamManager.test.ts`:
```typescript
  it('preserves server type (proxy vs direct) in getUpstreamServerStatusList', () => {
    const mixedServers: UpstreamServerConfig[] = [
      { url: 'https://direct.example.com', weight: 1, enabled: true, type: 'direct' },
      { url: 'https://proxy.example.com', weight: 1, enabled: true, type: 'proxy' },
    ];
    const statusList = upstreamManager.getUpstreamServerStatusList(mixedServers);
    expect(statusList[0].type).toBe('direct');
    expect(statusList[1].type).toBe('proxy');
  });
```

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/configManager.test.ts tests/upstreamManager.test.ts`
Expected: FAIL (`expected 'direct' to be 'proxy'`)

- [x] **Step 3: Update `src/types/index.ts`, `src/config/configManager.ts`, and `src/services/upstreamManager.ts`**

1. In `src/types/index.ts`:
   - Add `export type UpstreamServerType = 'direct' | 'proxy';`
   - Update `UpstreamServerConfig.type` and `UpstreamServerStatus.type` to `UpstreamServerType`.
   - Add the Gemini proxy conversion types (`GeminiPart`, `GeminiContent`, `GeminiFunctionDeclaration`, `GeminiTool`, `GeminiToolConfig`, `GeminiThinkingConfig`, `GeminiGenerationConfig`, `GeminiGenerateContentRequest`, `GeminiCandidate`, `GeminiUsageMetadata`, `GeminiGenerateContentResponse`, `GeminiCountTokensRequest`, `GeminiCountTokensResponse`, `GeminiModelInfo`, `GeminiModelsListResponse`, `ClaudeContentBlockResult`, `ClaudeMessageResponse`).
2. In `src/config/configManager.ts`:
   - Add `export function normalizeUpstreamServerType(raw?: unknown): UpstreamServerType` returning `'proxy'` when `String(raw || '').trim().toLowerCase() === 'proxy'`, else `'direct'`.
   - In `parseUpstreamServers`:
     - In `defaultFallback`: `type: normalizeUpstreamServerType(s.type)`.
     - In array branch: initialize `let serverType: UpstreamServerType = normalizeUpstreamServerType(item.type);`; if `paramPart` has `params.get('type')`, update `serverType = normalizeUpstreamServerType(params.get('type'))`; set `type: serverType` on `res`.
     - In string branch: initialize `let serverType: UpstreamServerType = 'direct';`; if `paramPart` has `params.get('type')`, update `serverType = normalizeUpstreamServerType(params.get('type'))`; set `type: serverType` on `res`.
3. In `src/services/upstreamManager.ts`:
   - In `getUpstreamServerStatusList`: set `type: server.type === 'proxy' ? 'proxy' : 'direct'`.

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/configManager.test.ts tests/upstreamManager.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/types/index.ts src/config/configManager.ts src/services/upstreamManager.ts tests/configManager.test.ts tests/upstreamManager.test.ts
git commit -m "feat(config): support proxy and direct upstream server types in config and status

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Gemini Proxy Protocol Converter Service & Unit Tests

**Files:**
- Create: `src/services/geminiProxyConverter.ts`
- Create: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Consumes: `ClaudeRequest`, `GeminiGenerateContentRequest`, `GeminiCountTokensRequest`, `ClaudeMessageResponse`, `NormalizedErrorResponse` from `src/types/index.ts`, `parseSseStreamToEvents` from `src/services/payloadLogger.ts` (in tests)
- Produces in `src/services/geminiProxyConverter.ts`:
  - `export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown>`
  - `export function convertClaudeToGeminiRequest(claudeReq: ClaudeRequest, options?: { isHighEffort?: boolean }): GeminiGenerateContentRequest`
  - `export function convertClaudeToGeminiCountTokensRequest(claudeReq: ClaudeRequest): GeminiCountTokensRequest`
  - `export function convertGeminiToClaudeResponse(geminiRes: unknown, requestedModel: string): ClaudeMessageResponse`
  - `export function convertGeminiToClaudeCountTokensResponse(geminiRes: unknown): { input_tokens: number }`
  - `export function convertGeminiToClaudeModelsResponse(geminiModelsRes: unknown): { data: Array<{ id: string; type: 'model'; display_name: string; created_at: string }>; object: 'list' }`
  - `export function convertGeminiToClaudeModelDetail(geminiModel: unknown, fallbackModelId?: string): { id: string; type: 'model'; display_name: string; created_at: string }`
  - `export function convertGeminiErrorToClaudeError(geminiErr: unknown, status?: number): NormalizedErrorResponse`
  - `export function createGeminiToClaudeSseTransformStream(requestedModel: string): TransformStream<Uint8Array, Uint8Array>`
  - `export const geminiProxyConverter` singleton exporting all converter methods

- [x] **Step 1: Write the failing unit tests in `tests/geminiProxyConverter.test.ts`**

Create `tests/geminiProxyConverter.test.ts` covering:
1. `convertClaudeToGeminiRequest`:
   - `system` instruction (string and array) -> `systemInstruction.parts`
   - Multi-turn `messages` with `text`, `image` (`base64` -> `inlineData`), `thinking` (`thought: true`), `tool_use` (`functionCall`), and `tool_result` (`functionResponse` with `name` resolved from earlier `tool_use` by `tool_use_id`)
   - Merging consecutive messages that map to the same Gemini role (`'user'` or `'model'`)
   - `tools` -> `functionDeclarations` with `sanitizeGeminiSchema` stripping `$schema`, `additionalProperties`, `default` metadata while keeping `properties.default` and `properties.title` intact
   - `tool_choice` (`auto`, `any`, `none`, `{ type: 'tool', name }`) -> `toolConfig.functionCallingConfig`
   - `generationConfig` (`max_tokens` -> `maxOutputTokens`, `temperature`, `top_p`, `top_k`, `stop_sequences`) and `thinkingConfig` (`includeThoughts: true, thinkingBudget: 24576` when `isHighEffort` or `output_config.effort === 'high'` or `thinking.type === 'enabled'`)
2. `convertGeminiToClaudeResponse`:
   - Converts `thought: true` part -> `thinking` block, regular `text` part -> `text` block, `functionCall` part -> `tool_use` block
   - Sets `stop_reason: 'tool_use'` when `functionCall` is present, `'max_tokens'` on `MAX_TOKENS`, `'end_turn'` on `STOP`
   - Computes `usage.input_tokens = promptTokenCount` and `usage.output_tokens = candidatesTokenCount + thoughtsTokenCount`
3. `createGeminiToClaudeSseTransformStream`:
   - Streams chunked Gemini SSE data (including split UTF-8/line chunks, thoughts, text deltas, and `functionCall`) through `TransformStream` and verifies via `parseSseStreamToEvents` that the emitted SSE sequence starts with `message_start`, opens/closes `thinking`, `text`, and `tool_use` blocks with `content_block_start` / `content_block_delta` / `content_block_stop`, and concludes with `message_delta` (`stop_reason: 'tool_use'`, `output_tokens`) and `message_stop`.
4. `convertClaudeToGeminiCountTokensRequest`, `convertGeminiToClaudeCountTokensResponse`, `convertGeminiToClaudeModelsResponse`, `convertGeminiToClaudeModelDetail`, and `convertGeminiErrorToClaudeError`.

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/geminiProxyConverter.test.ts`
Expected: FAIL with `Cannot find module '../src/services/geminiProxyConverter'`

- [x] **Step 3: Implement `src/services/geminiProxyConverter.ts`**

Implement all functions defined in the Interfaces section above following Section 3.3 of `docs/superpowers/specs/2026-11-03-upstream-proxy-mode-design.md` with zero `any`.

Key implementation details:
- In `sanitizeGeminiSchema(schema: unknown)`:
  - Disallowed schema metadata keys at a schema node level: `new Set(['$schema', 'additionalProperties', 'default', 'examples', 'title', '$id', '$ref', 'definitions', '$defs', 'const', 'propertyNames', 'patternProperties'])`.
  - When recursing into `node.properties` (where keys are parameter names like `"title"` or `"default"`), iterate `Object.entries(node.properties)` and call `sanitizeGeminiSchema(propSchema)` on each value without filtering the parameter name itself.
  - If `Array.isArray(node.type)`, pick the first non-`'null'` string as `type` and set `nullable: true` if `'null'` was present.
- In `createGeminiToClaudeSseTransformStream(requestedModel: string)`:
  - Use `TextDecoder` and `TextEncoder`. Buffer incoming chunks by `\n`, process complete `data:` lines (ignoring `[DONE]`), and emit standard SSE frames `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/geminiProxyConverter.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts tests/geminiProxyConverter.test.ts
git commit -m "feat(proxy): add geminiProxyConverter for bidirectional Claude-to-Gemini translation

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Integrate Proxy Mode in `src/routes/claudeDirectRoutes.ts` & Integration Tests

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts:1-682`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `geminiProxyConverter` and `createGeminiToClaudeSseTransformStream` from `src/services/geminiProxyConverter.ts`, `buildDirectGeminiHeaders` from `src/utils/requestHelper.ts`

- [x] **Step 1: Write the failing integration tests in `tests/workerRoutes.test.ts`**

Add integration tests to `tests/workerRoutes.test.ts`:
1. `POST /v1/messages` (non-streaming) routed to a `type: 'proxy'` upstream server:
   - Verifies the request is sent to `https://upstream.example.com/v1beta/models/claude-sonnet-4-5:generateContent` with `x-goog-api-key` header and Gemini `contents` + `generationConfig.thinkingConfig` body.
   - Verifies the Gemini response (`candidates[0].content.parts` with thought + text + `functionCall`) is returned to the client as a `/v1/messages` JSON response (`type: 'message'`, `content` blocks, `stop_reason: 'tool_use'`, `usage`).
   - Verifies the transaction log stores the original `/v1/messages` body in `clientRequest`, the converted Gemini body in `upstreamRequest`, and the converted `/v1/messages` response in `response`.
2. `POST /v1/messages` (streaming `stream: true`) routed to a `type: 'proxy'` upstream server:
   - Verifies the request is sent to `https://upstream.example.com/v1beta/models/claude-sonnet-4-5:streamGenerateContent?alt=sse`.
   - Verifies the client receives a `text/event-stream` response containing `event: message_start`, `event: content_block_start`, `event: content_block_delta`, `event: message_delta`, and `event: message_stop`.
   - Verifies the background audit log captures the converted SSE events array.
3. `POST /v1/messages` error response (e.g. HTTP 400 Gemini error `{ error: { code: 400, message: 'Invalid argument', status: 'INVALID_ARGUMENT' } }`) from a `type: 'proxy'` upstream server:
   - Verifies the client receives HTTP 400 with `{ type: 'error', error: { type: 'invalid_request_error', message: 'Invalid argument' } }`.
4. `POST /v1/messages/count_tokens` and `GET /v1/models` routed to a `type: 'proxy'` upstream server:
   - Verifies `:countTokens` returns `{ input_tokens: 42 }` and `/v1beta/models` returns `{ object: 'list', data: [...] }`.

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (requests still sent to `/v1/messages` instead of `/v1beta/models/...:generateContent`)

- [x] **Step 3: Update `src/routes/claudeDirectRoutes.ts` to handle `selection.server.type === 'proxy'`**

In `src/routes/claudeDirectRoutes.ts`:
1. Import `buildDirectGeminiHeaders` from `../utils/requestHelper` and `geminiProxyConverter`, `createGeminiToClaudeSseTransformStream` from `../services/geminiProxyConverter`.
2. In `POST /v1/messages`:
   - Check `const isProxyMode = selection.server.type === 'proxy';`.
   - When `isProxyMode` is `true`:
     - Resolved upstream model name: `const upstreamModel = directRequest.model || cleanModelName;`.
     - Convert body: `const geminiRequest = geminiProxyConverter.convertClaudeToGeminiRequest(directRequest, { isHighEffort: directRequest.output_config?.effort === 'high' });`.
     - Build target URL:
       - If `isStream`: `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:streamGenerateContent?alt=sse`
       - Else: `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:generateContent`
     - Build headers via `buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY, clientStrategy)`.
     - After `fetch`, record circuit breaker result via `upstreamManager.recordRequestResult`.
     - If `upstreamRes.status >= 400`:
       - Parse error body (JSON or text), convert via `geminiProxyConverter.convertGeminiErrorToClaudeError(rawErr, upstreamRes.status)`, log transaction in background (`clientRequest: clientReqSnapshot`, `upstreamRequest: geminiRequest`, `response: claudeError`), and return `c.json(claudeError, upstreamRes.status as 400)`.
     - If `isStream && upstreamRes.body`:
       - Transform stream: `const claudeSseStream = upstreamRes.body.pipeThrough(createGeminiToClaudeSseTransformStream(originalModel || cleanModelName));`
       - If logging enabled: `.tee()` `claudeSseStream` into `[rawClientStream, logStream]`, wrap `rawClientStream` with `createMonitoredClientStream`, schedule background task to parse `logStream` with `parseSseStreamToEvents` and save transaction (`upstreamRequest: geminiRequest`, `response: sseEvents`), and return `new Response(clientStream, { status: upstreamRes.status, headers: sseResHeaders })`.
       - If logging disabled: return `new Response(claudeSseStream, { status: upstreamRes.status, headers: sseResHeaders })`.
     - If non-stream:
       - Parse upstream JSON `rawGeminiRes`, convert via `const claudeRes = geminiProxyConverter.convertGeminiToClaudeResponse(rawGeminiRes, originalModel || cleanModelName)`, schedule background log task (`upstreamRequest: geminiRequest`, `response: claudeRes`), and return `c.json(claudeRes, upstreamRes.status as 200)`.
3. In `POST /v1/messages/count_tokens`:
   - When `selection.server.type === 'proxy'`:
     - Build Gemini countTokens payload via `geminiProxyConverter.convertClaudeToGeminiCountTokensRequest(directRequest)`.
     - Target URL: `${baseUrl}/v1beta/models/${encodeURIComponent(directRequest.model || cleanModelName)}:countTokens`.
     - Headers: `buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY, clientStrategy)`.
     - If `upstreamRes.status >= 400`, convert error with `convertGeminiErrorToClaudeError`, log, and return error JSON.
     - Otherwise parse JSON, convert with `convertGeminiToClaudeCountTokensResponse`, log transaction (`upstreamRequest: geminiCountReq`, `response: claudeCountRes`), and return `c.json(claudeCountRes, upstreamRes.status as 200)`.
4. In `GET /v1/models` and `GET /v1/models/:model_id`:
   - When `selection.server.type === 'proxy'`:
     - Target URL: `${baseUrl}/v1beta/models` (or `${baseUrl}/v1beta/models/${encodeURIComponent(modelId)}`).
     - Headers: `buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY)`.
     - Convert response via `convertGeminiToClaudeModelsResponse` (or `convertGeminiToClaudeModelDetail`), log transaction, and return JSON (or converted Claude error JSON on `status >= 400`).

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/routes/claudeDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "feat(routes): translate /v1/* requests and responses for proxy upstream nodes

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: Display Node Mode Badge (`Direct` / `Proxy`) in Dashboard & Final Verification

**Files:**
- Modify: `ui/src/utils/upstreamNodeHelpers.ts:150-160`
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx:125-145`
- Test: `tests/upstreamNodeHelpers.test.ts`

**Interfaces:**
- Modifies `calculateUpstreamNodeSummary` in `ui/src/utils/upstreamNodeHelpers.ts`: defaults `type` to `'direct'` unless `server.type === 'proxy'` (matching backend `normalizeUpstreamServerType` behavior).

- [x] **Step 1: Update unit test in `tests/upstreamNodeHelpers.test.ts`**

Add assertion in `tests/upstreamNodeHelpers.test.ts`:
```typescript
  it('calculateUpstreamNodeSummary normalizes node type to direct by default and preserves proxy', () => {
    const summary = calculateUpstreamNodeSummary([
      { url: 'https://generativelanguage.googleapis.com', weight: 1, enabled: true },
      { url: 'https://proxy.example.com', weight: 1, enabled: true, type: 'proxy' },
    ]);
    expect(summary[0]?.type).toBe('direct');
    expect(summary[1]?.type).toBe('proxy');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: FAIL (`expected 'proxy' to be 'direct'` for `summary[0]?.type` when `type` is omitted)

- [x] **Step 3: Update `ui/src/utils/upstreamNodeHelpers.ts` and `ui/src/components/dashboard/UpstreamNodesOverview.tsx`**

1. In `ui/src/utils/upstreamNodeHelpers.ts`:
   - Change line 155 from `const type = server.type === 'direct' ? 'direct' : 'proxy';` to `const type = server.type === 'proxy' ? 'proxy' : 'direct';`.
2. In `ui/src/components/dashboard/UpstreamNodesOverview.tsx`:
   - Next to the weight badge in Row 1, render a mode badge showing `t('config.serverTypeProxy', '代理模式 (Proxy)')` or `t('config.serverTypeDirect', '直连模式 (Direct)')` (compactly styled: indigo/purple tint for `proxy`, slate/neutral for `direct`).

- [x] **Step 4: Run full verification pipeline**

Run: `npm run check && npm run build`
Expected: `typecheck`, `format:check`, `vitest run`, and `vite build` all PASS with zero errors.

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/upstreamNodeHelpers.ts ui/src/components/dashboard/UpstreamNodesOverview.tsx tests/upstreamNodeHelpers.test.ts
git commit -m "feat(ui): display upstream node mode badge on dashboard cards

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
