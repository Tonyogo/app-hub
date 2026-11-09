# Upstream Passthrough Forwarding Mode (`passthrough`) Design Specification

- **Date**: 2026-11-09
- **Status**: Draft (Pending User Review)
- **Target**: `app-hub` Cloudflare Workers LLM Edge Gateway & Management Console

---

## 1. Background & Problem Statement

In large-context AI coding assistant workloads (such as Claude Code and Cursor), a single `/v1/messages` or `/v1beta/models/*:generateContent` request frequently carries 500KB to 1.5MB+ of conversation history, system instructions, and tool schemas.

Under Cloudflare Workers' Free Tier limit (**10ms CPU time per invocation**), the existing `direct` mode still incurs significant CPU overhead on large payloads due to:
1. Full request JSON deserialization (`await c.req.json()` / `JSON.parse`).
2. `DirectPreprocessor` traversal (system fingerprint cleaning, ephemeral message filtering, historical thinking block slimming, inline system message conversion).
3. Full request JSON re-serialization (`JSON.stringify`) before upstream `fetch()`.
4. `PayloadLogger.saveTransaction()` recursively traversing request objects via `omitRequestMediaBase64` and running an additional `JSON.stringify` pass on `clientRequest`.

## 2. Goals & Non-Goals

### 2.1 Goals
- Introduce a 3rd upstream server type: **`passthrough` (透传模式)** alongside existing `direct` and `proxy` modes.
- Retain **declarative model name mapping (`modelMappings`)** and automatic stripping of effort suffixes (`-low`, `-medium`, `-high`) so existing routing rules continue to work seamlessly.
- Eliminate `JSON.parse`, `DirectPreprocessor` payload traversal, `omitRequestMediaBase64` traversal, and `JSON.stringify` on the request path when a request routes to a `passthrough` upstream server.
- Persist full transaction logs asynchronously to Cloudflare R2 and D1 using pre-serialized JSON strings (`clientRequestSerialized`, `upstreamRequestSerialized`, `responseSerialized`) with zero JSON re-serialization on the Worker.
- Expose `passthrough` in the Admin Console node configuration dropdown and status badges.

### 2.2 Non-Goals
- Changing the behavior of existing `direct` or `proxy` upstream nodes.
- Performing cross-protocol translation (e.g., Claude-to-Gemini conversion) on `passthrough` nodes (`passthrough` always forwards same-protocol requests directly to the upstream endpoint).

---

## 3. Architecture & Component Design

### 3.1 Layer 2 & Foundation: Types & Configuration

1. **`src/types/index.ts`**:
   - Update `UpstreamServerType`:
     ```ts
     export type UpstreamServerType = 'direct' | 'proxy' | 'passthrough';
     ```
   - Update `SaveTransactionParams`:
     ```ts
     export interface SaveTransactionParams {
       // ...existing fields
       clientRequest?: unknown;
       clientRequestSerialized?: string | null;
       upstreamRequest?: unknown;
       upstreamRequestSerialized?: string | null;
       response?: unknown;
       responseSerialized?: string | null;
     }
     ```

2. **`src/config/configManager.ts`**:
   - Update `normalizeUpstreamServerType(raw?: unknown): UpstreamServerType`:
     ```ts
     export function normalizeUpstreamServerType(raw?: unknown): UpstreamServerType {
       const val = String(raw || '').trim().toLowerCase();
       if (val === 'proxy') return 'proxy';
       if (val === 'passthrough') return 'passthrough';
       return 'direct';
     }
     ```
   - Both JSON array configuration and URL hash fragment syntax (e.g. `https://api.example.com#type=passthrough&weight=1`) automatically support `passthrough`.

3. **`src/services/upstreamManager.ts`**:
   - In `getUpstreamServerStatusList`, preserve `server.type` for all three values (`'direct' | 'proxy' | 'passthrough'`) instead of coalescing non-`'proxy'` values to `'direct'`.

---

### 3.2 Foundation Utility: Top-Level Raw JSON Scanner & Model Rewriter (`src/utils/requestHelper.ts`)

To route Claude requests (`POST /v1/messages` and `POST /v1/messages/count_tokens`) and apply `modelMappings` without calling `JSON.parse` on multi-megabyte request bodies, add `inspectClaudeRawJsonBody` and `rewriteClaudeModelInRawJson` in `src/utils/requestHelper.ts`:

```ts
export interface ClaudeRawJsonInspection {
  validJson: boolean;
  model: string | null;
  modelValueStart: number; // index of opening quote of model string value
  modelValueEnd: number;   // index after closing quote of model string value
  isStream: boolean;
  parsedFallback?: Record<string, unknown>;
}
```

#### Scanning Algorithm:
1. Verify that the trimmed input starts with `{` and ends with `}`. If not, return `{ validJson: false, ... }`.
2. Scan character-by-character tracking string literals (handling `\"` and `\\` escapes) and nesting depth (`{` / `[` increment depth, `}` / `]` decrement depth):
   - Only inspect object keys at **top-level (`depth === 1`)**. This guarantees that `"model": "..."` or `"stream": true` appearing inside nested `messages`, `system`, or `tools` objects/strings are never matched.
   - When at `depth === 1` a value starts with `[` or `{` (such as `"messages": [...]` or `"tools": [...]`):
     - If `"model"` has already been found and `"stream"` is not yet found, check the tail of the JSON string after the last `]` for a top-level `"stream"\s*:\s*(true|false)` property before falling back to skipping the nested block.
     - Once both `"model"` and `"stream"` are found (or for `count_tokens`, once `"model"` is found), terminate scanning immediately in $O(1)$ time relative to payload size.
3. **Fallback Guarantee**:
   - If the top-level scan does not find `"model"` or encounters unexpected syntax, fall back to `JSON.parse(rawBodyText)` inside a `try/catch`.
   - If `JSON.parse` throws, return `validJson: false` so the route returns the exact same HTTP 400 `Invalid JSON request body` error as before.
   - If `JSON.parse` succeeds but `model` is missing or empty, return `validJson: true, model: null` so the route returns HTTP 400 `Missing required parameter: 'model'`.

#### Zero-Copy Model Name Rewriting:
- When `targetModel !== originalModel`:
  - If `modelValueStart >= 0 && modelValueEnd > modelValueStart`:
    ```ts
    const rewritten =
      rawBodyText.slice(0, modelValueStart) +
      JSON.stringify(targetModel) +
      rawBodyText.slice(modelValueEnd);
    ```
  - This uses V8's internal `ConsString` rope representation without copying or re-serializing the rest of the payload.

---

### 3.3 Layer 1: Dual-Protocol Route Handlers

#### 1. Claude Routes (`src/routes/claudeDirectRoutes.ts`)

- **`POST /v1/messages` & `POST /v1/messages/count_tokens`**:
  1. Read raw body text via `const rawBodyText = await c.req.text()`.
  2. Call `inspectClaudeRawJsonBody(rawBodyText, { needStream: !isCountTokens })`.
     - If `!inspection.validJson`, return HTTP 400 `Invalid JSON request body`.
     - If `!inspection.model`, return HTTP 400 `Missing required parameter: 'model'`.
  3. Resolve model mapping:
     - `originalModel = inspection.model`.
     - For `count_tokens`, if `config.countTokensModel?.trim()` is set, use it; otherwise call `directPreprocessor.getModelMappingInfo(originalModel, config, true)`.
     - Compute `cleanModelName = mappingInfo.targetModel || originalModel.replace(/^models\//, '')`.
     - Compute `thinkingInfo = parseModelEffortSuffix(cleanModelName)` and `baseModel = thinkingInfo.effortLevel ? thinkingInfo.baseModel : cleanModelName`.
  4. Validate upstream model support via `upstreamManager.hasUpstreamForModel(config.upstreamServers, originalModel, cleanModelName)`. If unsupported, log 403 and return standard Claude `permission_error`.
  5. Select upstream node via `upstreamManager.getUpstreamServer(config.upstreamServers, { model: cleanModelName, originalModel, resolvedModel: cleanModelName })`.
  6. Branch by `selection.server.type`:
     - **Passthrough (`selection.server.type === 'passthrough'`)**:
       - Skip `JSON.parse` and `directPreprocessor.preprocessClaudeDirectRequest`.
       - Rewrite `"model"` in `rawBodyText` to `baseModel` only if `baseModel !== originalModel`; otherwise reuse `rawBodyText`.
       - Forward to `${baseUrl}/v1/messages` (or `${baseUrl}/v1/messages/count_tokens`) with `buildDirectClaudeHeaders`.
       - On streaming response: split via `upstreamRes.body.tee()`, return `clientStream` immediately, and in `scheduleBackgroundTask` collect SSE events with `collectSseStreamJsonPayload` and call `payloadLogger.saveTransaction` passing `clientRequestSerialized: rawBodyText`, `upstreamRequestSerialized: requestBodyString`, and `responseSerialized`.
       - On non-streaming response: clone response, read `resClone.text()` in background task, and call `payloadLogger.saveTransaction` with `clientRequestSerialized: rawBodyText`, `upstreamRequestSerialized: requestBodyString`, and `responseSerialized`.
     - **Direct / Proxy (`selection.server.type === 'direct' | 'proxy'`)**:
       - Obtain parsed `claudeBody` (`inspection.parsedFallback ?? JSON.parse(rawBodyText)`).
       - Run `directPreprocessor.preprocessClaudeDirectRequest(claudeBody, config, mappingInfo, { isCountTokens })` and execute the existing `direct` / `proxy` pipeline unchanged (also passing `clientRequestSerialized: rawBodyText` to `payloadLogger.saveTransaction`).

- **`GET /v1/models` & `GET /v1/models/:model_id`**:
  - `passthrough` nodes behave like `direct` nodes (forwarding to `${baseUrl}/v1/models` and `${baseUrl}/v1/models/${modelId}` with `buildDirectClaudeHeaders` and streaming raw response body).

#### 2. Gemini Routes (`src/routes/geminiDirectRoutes.ts`)

- **`handleGeminiDirectProxy`**:
  1. Extract `prefix`, `rawModel`, and `rest` from `url.pathname` (`^(v1beta|v1)\/models\/([^/:]+)(.*)$`).
  2. Resolve `mappingInfo = directPreprocessor.getModelMappingInfo(rawModel, config, true)`, `targetModel`, `thinkingInfo = parseModelEffortSuffix(targetModel)`, `finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : targetModel`, and `targetPath = "${prefix}/models/${finalModelName}${rest}"` **before** reading or parsing the request body.
  3. Validate `upstreamManager.hasUpstreamForModel(config.upstreamServers, rawModel, finalModelName)`. If unsupported, return 403 Gemini `PERMISSION_DENIED`.
  4. Select upstream node via `upstreamManager.getUpstreamServer(config.upstreamServers, { model: finalModelName, originalModel: rawModel, resolvedModel: finalModelName })`.
  5. Branch by `selection.server.type`:
     - **Passthrough (`selection.server.type === 'passthrough'`)**:
       - Read `rawBodyText = ['POST', 'PUT', 'PATCH'].includes(c.req.method) ? await c.req.text() : undefined`.
       - Do NOT call `c.req.json()`, `directPreprocessor.preprocessGeminiDirectRequest`, or `JSON.stringify`.
       - Forward `rawBodyText` (if non-empty) directly to `${baseUrl}/${targetPath}${cleanSearch}` with `buildDirectGeminiHeaders`.
       - Log asynchronously via `payloadLogger.saveTransaction` passing `clientRequestSerialized: rawBodyText || null` and `upstreamRequestSerialized: rawBodyText || null`.
     - **Direct / Proxy (`selection.server.type !== 'passthrough'`)**:
       - Parse `body` from `rawBodyText` (if present) and invoke `directPreprocessor.preprocessGeminiDirectRequest(url.pathname, body, config, mappingInfo)` as before.

---

### 3.4 Layer 5: Zero-Serialization Audit Logging (`src/services/payloadLogger.ts`)

In `PayloadLogger.saveTransaction(env, params)`:
1. If `params.clientRequest === undefined || params.clientRequest === null` and `typeof params.clientRequestSerialized === 'string' && params.clientRequestSerialized.length > 0`:
   - Bypass `omitRequestMediaBase64(params.clientRequest)` and `serializePayloadOnce`.
   - Set `clientReqResult = { json: params.clientRequestSerialized, size: params.clientRequestSerialized.length }`.
2. If `params.upstreamRequest === undefined || params.upstreamRequest === null` and `typeof params.upstreamRequestSerialized === 'string' && params.upstreamRequestSerialized.length > 0`:
   - Bypass `omitRequestMediaBase64(params.upstreamRequest)` and `serializePayloadOnce`.
   - Set `upstreamReqResult = { json: params.upstreamRequestSerialized, size: params.upstreamRequestSerialized.length }`.
3. When `params.clientRequest` IS provided as an object alongside `params.clientRequestSerialized`:
   - If `omitRequestMediaBase64(params.clientRequest)` returns the exact same object reference (`clientRequest === params.clientRequest`), reuse `params.clientRequestSerialized` instead of calling `JSON.stringify(clientRequest)`.
4. In the fallback in-memory ring buffer (`if (!bucket || r2WriteFailed)`):
   - Lazily parse `clientRequestSerialized` and `upstreamRequestSerialized` when `memoryRecord.clientRequest` / `memoryRecord.upstreamRequest` are `null`, ensuring unit tests without R2 binding still inspect structured objects in `memoryStore`.

---

### 3.5 UI Console & Localization (`ui/src/`)

1. **`ui/src/utils/upstreamNodeHelpers.ts` & `ui/src/utils/modelHelpers.ts`**:
   - Update server `type` union to `'proxy' | 'direct' | 'passthrough'`.
2. **`ui/src/components/ConfigModal.tsx`**:
   - Add `{ value: 'passthrough', label: t('config.serverTypePassthrough', '透传模式 (Passthrough)') }` to the Server Type `<CustomSelect />`.
   - Render a cyan badge (`透传` / `Passthrough`) on collapsed/expanded node cards when `server.type === 'passthrough'`.
3. **`ui/src/components/dashboard/UpstreamNodesOverview.tsx`**:
   - Render the `passthrough` node badge and description alongside `direct` and `proxy`.
4. **`ui/src/i18n/locales/zh.ts` & `ui/src/i18n/locales/en.ts`**:
   - Add translation keys `config.serverTypePassthrough`, `config.serverTypePassthroughShort`, and `dashboard.passthroughModeBadge`.

---

## 4. Testing Strategy

1. **Configuration Tests (`tests/configManager.test.ts`)**:
   - Verify `normalizeUpstreamServerType('passthrough') === 'passthrough'` and URL fragment `#type=passthrough` parsing.
2. **Raw JSON Scanner & Rewriter Tests (`tests/requestHelper.test.ts`)**:
   - Extract top-level `model` and `stream` when `messages` contains nested `"model": "fake-inner-model"` strings or objects.
   - Rewrite top-level `model` without altering any other character of the JSON body.
   - Gracefully handle malformed JSON and missing `model`.
3. **Gateway Route & Logger Integration Tests (`tests/workerRoutes.test.ts`, `tests/payloadLogger.test.ts`)**:
   - Verify Claude `/v1/messages` (stream & non-stream) and `/v1/messages/count_tokens` on a `passthrough` node:
     - Applies `modelMappings` and strips `-high` suffix.
     - Preserves raw `system` billing headers, historical `thinking` blocks, and inline `system` messages untouched.
     - Does not invoke `JSON.stringify` on the request body object during forwarding or R2 logging.
   - Verify Gemini `/v1beta/models/...:generateContent` on a `passthrough` node:
     - Rewrites URL model via `modelMappings` and strips `-high` suffix.
     - Forwards raw request body untouched without `JSON.parse` or `JSON.stringify`.
