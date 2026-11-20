# Proxy Mode High-Severity Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all five confirmed high-severity defects in `app-hub`'s Claude-to-Gemini proxy mode (`type: 'proxy'`): thinking budget starvation, broken non-JSON error parsing & missing proxy error logs, Gemini tool schema 400 gaps & custom tool hijacking, incomplete `count_tokens` context counting, and unresolved model aliases/suffixes on `GET /v1/models/:model_id`.

**Architecture:** Extract a shared Copy-on-Write thinking budget expansion helper into `src/services/modelThinkingHelper.ts` so direct and proxy paths cannot drift, harden schema sanitization / `countTokens` / error conversion in `src/services/geminiProxyConverter.ts`, update `GeminiCountTokensRequest` types in `src/types/index.ts`, and align upstream body reading, proxy error logging, and `GET /v1/models/:model_id` routing in `src/routes/claudeDirectRoutes.ts`.

**Tech Stack:** TypeScript (strict), Hono, Vitest, Cloudflare Workers / Node standalone runtime, Prettier.

**Spec:** `docs/superpowers/specs/2026-11-21-proxy-mode-high-severity-fixes-design.md`

## Global Constraints

- Zero `any` in new or modified code (`AGENTS.md` Constraint 3); use `ContentfulStatusCode` from `'hono/utils/http-status'` instead of `as any` on modified Hono `c.json(...)` calls.
- Preserve zero-blocking TTFB and background audit logging via `scheduleBackgroundTask` / `TransactionRecorder` (`AGENTS.md` Constraint 2).
- Enforce dual-protocol error fidelity: `/v1/*` routes always return `{ type: 'error', error: { type, message } }`.
- Preserve `passthrough` mode untouched-forwarding semantics (raw body and raw `model_id` path untouched).
- Do NOT re-introduce `web_search` -> `googleSearch` server-tool mapping (intentionally removed in commit `1636c1c`).
- All modified files must pass `npm run check` (`typecheck` + `format:check` + full `vitest` suite).

## Review Focus

1. **`allOf` combining `$ref` + description-only/extra-property branch**: merging must flatten into one `object` with merged `properties` and deduplicated `required` union without producing `anyOf` or prematurely typing a `type`-less branch as `'string'` (pinned in Task 2).
2. **Schema key-order independence & `const` preservation**: `format` or `enum` appearing before `type` in input JSON must still be filtered/converted after `type` is resolved, while `const: 'fast'` with no `enum` key must keep `enum: ['fast']` (pinned in Task 2).
3. **LRU cache isolation between root and nested empty `{ type: 'object', properties: {} }`**: sanitizing a parameterless root tool schema first must not cause a subsequent nested empty `object` property to skip `_placeholder` injection (pinned in Task 2).
4. **`count_tokens` with `countTokensModel` override + `thinking` + `tools`**: `POST /v1/messages/count_tokens` must populate `generateContentRequest.model` with `models/<countTokensModel>` and omit `generationConfig`/`toolConfig` so lightweight models do not reject `thinkingConfig` or `includeServerSideToolInvocations` (pinned in Task 3).
5. **Empty-body & oversized HTML upstream errors + `passthrough` vs mapped `GET /v1/models/:model_id`**: empty-body 503 must fall back cleanly without `Body has already been used`, oversized HTML 503 must truncate at 500 chars with `overloaded_error`, and `GET /v1/models/:model_id` must resolve aliases/suffixes in `proxy`/`direct` modes while leaving `passthrough` raw (pinned in Tasks 4 and 5).

---

### Task 1: Shared Thinking Budget Expansion Helper (`ensureMaxOutputTokensForThinking`)

**Files:**
- Modify: `src/services/modelThinkingHelper.ts:55-95`
- Modify: `src/services/directPreprocessor.ts:7, 326-352`
- Modify: `src/services/geminiProxyConverter.ts:19-23, 989-998`
- Test: `tests/directPreprocessor.test.ts`, `tests/geminiProxyConverter.test.ts:435-445`

**Interfaces:**
- Consumes: `applyThinkingConfig`, `resolveThinkingBudget` in `src/services/modelThinkingHelper.ts`
- Produces:
  - `export const MAX_AUTO_EXPANDED_OUTPUT_TOKENS = 65536;` in `src/services/modelThinkingHelper.ts`
  - `export function ensureMaxOutputTokensForThinking(generationConfig: Record<string, unknown>): Record<string, unknown>` in `src/services/modelThinkingHelper.ts`

- [x] **Step 1: Write failing unit tests and update existing proxy thinking-budget expectation**

In `tests/geminiProxyConverter.test.ts`:
1. Update the existing assertion at line 436 (`max_tokens: 4096` + `thinking: { type: 'enabled', budget_tokens: 16000 }`) from `maxOutputTokens: 4096` to `maxOutputTokens: 20096`.
2. Add a new test inside `describe('convertClaudeToGeminiRequest', ...)` verifying:
   - `output_config: { effort: 'high' }` (`budget: 24576`) + `max_tokens: 8192` -> `maxOutputTokens === 32768`.
   - `output_config: { effort: 'xhigh' }` (`budget: 32768`) + `max_tokens: 32768` -> `maxOutputTokens === 65536`.
   - Explicit `thinking: { type: 'enabled', budget_tokens: 40000 }` + `max_tokens: 35000` -> `maxOutputTokens === 65536` (capped at `MAX_AUTO_EXPANDED_OUTPUT_TOKENS`).
   - `output_config: { effort: 'medium' }` (`budget: 8192`) + `max_tokens: 16384` -> `maxOutputTokens === 16384` (untouched when `maxOut > budget`).
   - Direct call to `ensureMaxOutputTokensForThinking(cfg)` returns the exact same object reference (`expect(res).toBe(cfg)`) when no expansion is required.

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts`
Expected: FAIL (`ensureMaxOutputTokensForThinking` is not exported; `maxOutputTokens` stays `4096` / `8192`).

- [x] **Step 3: Implement `ensureMaxOutputTokensForThinking` and wire into both direct and proxy paths**

1. In `src/services/modelThinkingHelper.ts`, export `MAX_AUTO_EXPANDED_OUTPUT_TOKENS = 65536` and `ensureMaxOutputTokensForThinking(generationConfig: Record<string, unknown>): Record<string, unknown>`:
   - Read numeric `budget = thinkingConfig.thinkingBudget` (`> 0`) and `maxOut = generationConfig.maxOutputTokens` (`> 0`).
   - If `budget > 0 && maxOut > 0 && maxOut <= budget`, compute `expanded = budget < MAX_AUTO_EXPANDED_OUTPUT_TOKENS ? Math.min(budget + maxOut, MAX_AUTO_EXPANDED_OUTPUT_TOKENS) : budget + maxOut` and return `{ ...generationConfig, maxOutputTokens: expanded }`.
   - Otherwise return `generationConfig` unchanged (Copy-on-Write).
2. In `src/services/directPreprocessor.ts`, import `ensureMaxOutputTokensForThinking` and replace lines 326–352 with a call to `ensureMaxOutputTokensForThinking` when `modifiedBody.generationConfig` is a plain object.
3. In `src/services/geminiProxyConverter.ts`, import `ensureMaxOutputTokensForThinking` and apply it to `generationConfig` right after `applyThinkingConfig(...)` in `convertClaudeToGeminiRequest`.

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts`
Expected: PASS (all tests in both files green).

- [x] **Step 5: Commit**

```bash
git add src/services/modelThinkingHelper.ts src/services/directPreprocessor.ts src/services/geminiProxyConverter.ts tests/geminiProxyConverter.test.ts
git commit -m "feat(proxy): share thinking maxOutputTokens expansion helper across direct and proxy modes

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Gemini Tool Schema Sanitization Hardening & Server-Tool Isolation

**Files:**
- Modify: `src/services/geminiProxyConverter.ts:25-46, 163-378, 380-422, 803-900`
- Test: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Consumes: `inlineSchemaRefs`, `hasSchemaRefOrDefs`, `schemaObjectCache`, `schemaStringCache` in `src/services/geminiProxyConverter.ts`
- Produces:
  - `export function sanitizeInlinedGeminiSchema(inlined: unknown, isRoot?: boolean): Record<string, unknown>`
  - `export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown>`
  - Hardened `convertClaudeToGeminiRequest` omitting `parameters` for parameterless tools and restricting Gemini server-side tool mapping to non-custom tools without `input_schema`

- [x] **Step 1: Write failing tests covering all schema rules, server-tool isolation, and Review Focus items 1–3**

Add tests in `tests/geminiProxyConverter.test.ts`:
1. **`allOf` flattening & merging (Review Focus #1)**:
   - Schema with `$defs.Base` (`type: 'object'`, `properties: { id: { type: 'string' } }`, `required: ['id']`) and `allOf: [{ $ref: '#/$defs/Base' }, { description: 'Extra info', properties: { tag: { type: 'integer' } }, required: ['tag'] }]` -> produces single `{ type: 'object', description: 'Extra info', properties: { id: { type: 'string' }, tag: { type: 'integer' } }, required: ['id', 'tag'] }` with NO `anyOf` and NO `_placeholder`.
   - `allOf` with nested `allOf` and `nullable: true` propagates `nullable: true` and intersects duplicate `enum` lists.
2. **Root vs nested empty `object` & cache isolation (Review Focus #3)**:
   - Sanitize top-level parameterless tool `{ type: 'object', properties: {} }` first -> `convertClaudeToGeminiRequest` omits `parameters` on `functionDeclarations[0]`.
   - Next sanitize a tool with nested properties `{ meta: { type: 'object', properties: {} }, headers: { type: 'object', additionalProperties: { type: 'string' } } }` -> BOTH nested objects receive `properties: { _placeholder: { type: 'string', description: 'Optional placeholder key' } }` and `_placeholder` is NOT in `required`.
3. **Type-aware `format` allowlist & key-order independence (Review Focus #2)**:
   - `{ format: 'date-time', type: 'string' }` keeps `format: 'date-time'`; `{ format: 'int32', type: 'integer' }` keeps `format: 'int32'`; `{ format: 'double', type: 'number' }` keeps `format: 'double'`.
   - `{ format: 'uuid', type: 'string', description: 'User ID' }` strips `format` and produces `description: 'User ID (Format: uuid)'`.
   - `{ format: 'uri', type: 'string' }` strips `format` and produces `description: 'Format: uri'`.
   - `{ format: 'date-time', type: 'integer' }` strips `format` (wrong type for `date-time`).
4. **Non-string `enum` & `const` preservation (Review Focus #2)**:
   - `{ enum: [1, 2, 3], type: 'integer' }` omits `enum`, keeps `type: 'integer'`, sets `description: 'Allowed values: 1, 2, 3'`.
   - `{ enum: [true, false] }` (untyped boolean enum) infers `type: 'boolean'`, omits `enum`, sets `description: 'Allowed values: true, false'`.
   - `{ enum: ['a', 'b', 'a'], type: 'string' }` keeps `type: 'string'` and deduplicated `enum: ['a', 'b']`.
   - `{ const: 'fast' }` (no `enum` key) still produces `{ type: 'string', enum: ['fast'] }`.
5. **Server-side tool isolation**:
   - Custom/MCP tools `{ name: 'web_fetch', input_schema: { type: 'object', properties: { url: { type: 'string', format: 'uri' } } } }`, `{ name: 'code_execution_runner', input_schema: { type: 'object', properties: {} } }`, and `{ type: 'custom', name: 'google_maps_lookup', input_schema: { type: 'object', properties: { q: { type: 'string' } } } }` all stay in `functionDeclarations`, do NOT add `urlContext`/`codeExecution`/`googleMaps`, and do NOT set `toolConfig.includeServerSideToolInvocations`.
   - Built-in Anthropic server tools without `input_schema` (`{ type: 'code_execution_20250522', name: 'code_execution' }`, `{ type: 'web_fetch_20250910', name: 'web_fetch' }`) still map to `{ codeExecution: {} }` / `{ urlContext: {} }` with `includeServerSideToolInvocations: true`.

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts`
Expected: FAIL on all 5 new test cases (`allOf` emitted as `anyOf`, `parameters` not omitted, `_placeholder` missing, `uri`/`uuid` retained in `format`, non-string `enum` stringified, custom `web_fetch` hijacked).

- [x] **Step 3: Implement schema sanitization hardening and server-tool guard in `src/services/geminiProxyConverter.ts`**

1. Add private helper `mergeAllOfSchema(raw: Record<string, unknown>): Record<string, unknown>` that recursively flattens `raw.allOf` (merging `properties`, deduplicating `required`, joining distinct non-empty `description` with `'\n'`, ORing `nullable`, intersecting `enum` if multiple branches specify it, preserving first explicit non-null `type` and remaining constraints). Call it at the top of `sanitizeInlinedGeminiSchema(inlined: unknown, isRoot = false)` when `Array.isArray(raw.allOf)`.
2. Remove `'allOf'` from the `anyOf || oneOf` union branch (`line 222`).
3. Collect `rawEnum` during the field loop (only when `key === 'enum'`, never touching `const`-derived `result.enum`) and delete empty `properties: {}` after sanitizing `properties`.
4. Update every recursive call inside `sanitizeInlinedGeminiSchema` to pass `false` for `isRoot`; update `sanitizeGeminiSchema` to call `sanitizeInlinedGeminiSchema(inlined, true)`.
5. After `result.type` is inferred/finalized:
   - Finalize `rawEnum` (if present): infer type if unset (`integer` / `number` / `boolean` / `string`); emit deduplicated string `result.enum` only when `result.type === 'string'`; otherwise omit `enum` and append `Allowed values: ...` to `result.description`.
   - Validate `result.format` against type-specific allowlists (`string`: `enum | date-time`; `integer`: `int32 | int64`; `number`: `float | double`); strip disallowed formats and append `(Format: <fmt>)` / `Format: <fmt>` to `result.description`.
   - For `!isRoot`: if `result.type === 'object' && !result.anyOf && (!result.properties || Object.keys(result.properties as Record<string, unknown>).length === 0)`, inject `result.properties = { _placeholder: { type: 'string', description: 'Optional placeholder key' } }`.
6. Add private helper `buildFunctionParameters(inputSchema: unknown): Record<string, unknown> | undefined` returning `undefined` when the root sanitized schema has `type === 'object'`, `!anyOf`, and no non-empty `properties`. Use it for custom tools and built-in client tools (`bash`, `text_editor`, `memory`) when `hasInputSchema` is true.
7. Guard server-side tool branches (`codeExecution`, `urlContext`, `googleMaps`) with `!isCustomTool` where `const hasInputSchema = Boolean(t.input_schema && typeof t.input_schema === 'object'); const isCustomTool = toolType === 'custom' || hasInputSchema;` and match strictly on `toolType` (`toolType.startsWith('code_execution')`, `toolType.startsWith('web_fetch') || toolType === 'url_context'`, `toolType.startsWith('google_maps')`).

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/geminiProxyConverter.test.ts`
Expected: PASS (all existing and new tests green).

- [x] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts tests/geminiProxyConverter.test.ts
git commit -m "fix(proxy): harden Gemini tool schema sanitization and isolate custom tools from server tools

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Full `count_tokens` `generateContentRequest` Conversion & Route Wiring

**Files:**
- Modify: `src/types/index.ts:489-492`
- Modify: `src/services/geminiProxyConverter.ts:1008-1013`
- Modify: `src/routes/claudeDirectRoutes.ts:508-510`
- Test: `tests/geminiProxyConverter.test.ts:45-63, 995-1006`, `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `convertClaudeToGeminiRequest` from Task 2
- Produces:
  - `export interface GeminiCountTokensGenerateContentRequest { model: string; contents: GeminiContent[]; systemInstruction?: GeminiGenerateContentRequest['systemInstruction']; tools?: GeminiTool[]; }` in `src/types/index.ts`
  - Updated `export interface GeminiCountTokensRequest { contents?: GeminiContent[]; generateContentRequest?: GeminiCountTokensGenerateContentRequest; }` in `src/types/index.ts`
  - `export function convertClaudeToGeminiCountTokensRequest(claudeReq: ClaudeRequest, upstreamModel?: string): GeminiCountTokensRequest` in `src/services/geminiProxyConverter.ts`

- [x] **Step 1: Write failing unit and route integration tests (including Review Focus #4)**

1. In `tests/geminiProxyConverter.test.ts`:
   - Update lines 45–63 (`schemaGetterCalls` test) to verify that when `countReq` includes `system` and/or `tools`, `convertClaudeToGeminiCountTokensRequest(countReq, 'gemini-flash-lite-latest')` returns `{ generateContentRequest: { model: 'models/gemini-flash-lite-latest', contents: [...], systemInstruction: ..., tools: [...] } }` with `contents` NOT present at top level, and with `generationConfig` and `toolConfig` omitted even if `thinking` / `tool_choice` are set on `countReq`.
   - Keep `tests/geminiProxyConverter.test.ts:996-1006` verifying that a simple request with neither `system` nor `tools` still returns `{ contents: [...] }` without `generateContentRequest`.
2. In `tests/workerRoutes.test.ts` (`describe('Upstream Proxy Mode Integration', ...)`):
   - Add an integration test sending `POST /v1/messages/count_tokens` with `system`, `tools`, `thinking: { type: 'enabled', budget_tokens: 16000 }`, and `COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest'` against a `proxy` node; assert the upstream URL ends with `/v1beta/models/gemini-flash-lite-latest:countTokens` and the sent JSON body has `generateContentRequest.model === 'models/gemini-flash-lite-latest'`, `generateContentRequest.systemInstruction`, `generateContentRequest.tools`, and NO top-level `contents`, NO `generationConfig`, NO `toolConfig`.

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts`
Expected: FAIL (`generateContentRequest` is undefined; top-level `contents` sent without `systemInstruction` or `tools`).

- [x] **Step 3: Implement `GeminiCountTokensGenerateContentRequest`, converter logic, and route wiring**

1. In `src/types/index.ts:489-492`, define `GeminiCountTokensGenerateContentRequest` and make `GeminiCountTokensRequest.contents` optional.
2. In `src/services/geminiProxyConverter.ts`, update `convertClaudeToGeminiCountTokensRequest(claudeReq: ClaudeRequest, upstreamModel?: string): GeminiCountTokensRequest`:
   - Call `const geminiReq = convertClaudeToGeminiRequest(claudeReq);` (no `skipTools`).
   - Resolve `const resolvedModel = (upstreamModel || claudeReq.model || '').trim().replace(/^models\//, '');`.
   - If `(geminiReq.systemInstruction || (geminiReq.tools && geminiReq.tools.length > 0)) && resolvedModel`, return `{ generateContentRequest: { model: \`models/${resolvedModel}\`, contents: geminiReq.contents, ...(geminiReq.systemInstruction ? { systemInstruction: geminiReq.systemInstruction } : {}), ...(geminiReq.tools ? { tools: geminiReq.tools } : {}) } }`.
   - Otherwise return `{ contents: geminiReq.contents }`.
3. In `src/routes/claudeDirectRoutes.ts:508-510`, pass `upstreamModel` as the second argument to `geminiProxyConverter.convertClaudeToGeminiCountTokensRequest(directRequest, upstreamModel)`.

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/types/index.ts src/services/geminiProxyConverter.ts src/routes/claudeDirectRoutes.ts tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts
git commit -m "feat(proxy): include systemInstruction and tools via generateContentRequest in count_tokens

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: Single-Read `readUpstreamPayload`, Error Normalization & Proxy 4xx/5xx Logging

**Files:**
- Modify: `src/services/geminiProxyConverter.ts:1151-1185`
- Modify: `src/routes/claudeDirectRoutes.ts:1-35, 218-300`
- Test: `tests/geminiProxyConverter.test.ts`, `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `getTransactionRecorder`, `TransactionBaseContext` in `src/routes/claudeDirectRoutes.ts`
- Produces:
  - Enhanced `convertGeminiErrorToClaudeError(geminiErr: unknown, status?: number): NormalizedErrorResponse` in `src/services/geminiProxyConverter.ts`
  - Single-read `readUpstreamPayload(res: Response): Promise<unknown>` and unified `recorder.recordJsonResponse` proxy error logging in `src/routes/claudeDirectRoutes.ts`

- [x] **Step 1: Write failing unit and route integration tests (including Review Focus #5 error cases)**

1. In `tests/geminiProxyConverter.test.ts`:
   - Add assertions for `convertGeminiErrorToClaudeError`:
     - Array-wrapped error `[{ error: { code: 400, message: 'Stream arg invalid', status: 'INVALID_ARGUMENT' } }]` -> `{ type: 'error', error: { type: 'invalid_request_error', message: 'Stream arg invalid' } }`.
     - `{ raw: '<html>502 Bad Gateway</html>' }` with status `502` -> extracts `'<html>502 Bad Gateway</html>'` and `api_error`.
     - `{ raw: 'x'.repeat(600) }` with status `503` -> truncates message to `500` chars + `'...'` and maps `overloaded_error`.
     - Status mappings: `401 -> authentication_error`, `413 -> request_too_large`, `503 -> overloaded_error`, `529 -> overloaded_error`, and missing explicit `status` falls back to numeric `error.code` (e.g. `401 -> authentication_error`).
     - `null` / empty payload with status `503` -> fallback message `'An error occurred with the Gemini upstream service.'` + `overloaded_error`.
2. In `tests/workerRoutes.test.ts` (`describe('Upstream Proxy Mode Integration', ...)`):
   - Add an integration test where a `proxy` upstream returns non-JSON HTML (`'<html>' + 'E'.repeat(600) + '</html>'`, `status: 503`, `Content-Type: text/html`) on `POST /v1/messages` with `ENABLE_RESPONSE_LOGS: 'true'`:
     - Assert response is HTTP `503`, `error.type === 'overloaded_error'`, `error.message` begins with `'<html>EEE'` and ends with `'...'` (length `503`).
     - Assert transaction log detail captures both `clientRequest` and `response` equal to the returned `claudeError`.
   - Add a case where a `proxy` upstream returns an empty-body `503` (`new Response('', { status: 503 })`) -> returns HTTP `503` with `overloaded_error` and fallback message without throwing.

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts`
Expected: FAIL (`readUpstreamPayload` returns `null` on HTML error, array error unhandled, `401`/`503` mapped wrong, proxy 4xx/5xx log has `response: null`).

- [x] **Step 3: Implement error converter enhancements, single-read `readUpstreamPayload`, and unified proxy error logging**

1. In `src/services/geminiProxyConverter.ts:1151-1185`, update `convertGeminiErrorToClaudeError`:
   - Unwrap `const target = Array.isArray(geminiErr) && geminiErr.length > 0 ? geminiErr[0] : geminiErr;`.
   - Extract message in priority order: `errObj.error?.message`, `errObj.message`, `errObj.raw`, or plain string `target`. Trim and cap messages sourced from `errObj.raw` or plain string `target` at 500 characters (`${trimmed.slice(0, 500)}...`) so HTML error pages are truncated while structured JSON error messages remain intact.
   - Resolve `effectiveStatus = status ?? (typeof errObj?.error?.code === 'number' ? errObj.error.code : undefined)`.
   - Map `400 -> invalid_request_error`, `401 -> authentication_error`, `403 -> permission_error`, `404 -> not_found_error`, `413 -> request_too_large`, `429 -> rate_limit_error`, `503 | 529 -> overloaded_error`, default `api_error`.
2. In `src/routes/claudeDirectRoutes.ts`:
   - Import `type { ContentfulStatusCode } from 'hono/utils/http-status'`.
   - Rewrite `readUpstreamPayload(res: Response)` to read `const text = await res.text()` once; return `null` if `!text`; try `JSON.parse(text)`, falling back to `{ raw: text }`.
   - In `POST /v1/messages`, construct `effectiveUpstreamReq`, `recorder`, and `txCtx` before `if (isProxyMode && upstreamRes.status >= 400)`. Inside the proxy error branch, replace the manual `payloadLogger.saveTransaction` block with `recorder.recordJsonResponse(c, txCtx, { upstreamRes, parsedResponse: claudeError, isStreamFlag: Boolean(isStream) })` and `return c.json(claudeError, upstreamRes.status as ContentfulStatusCode)`.

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts src/routes/claudeDirectRoutes.ts tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts
git commit -m "fix(proxy): fix single-read error body parsing, Gemini error normalization, and proxy error logging

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: `GET /v1/models/:model_id` Model Resolution, Effort Suffix Stripping & Permission Check

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts:814-967`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `directPreprocessor.getModelMappingInfo`, `parseModelEffortSuffix`, `upstreamManager.hasUpstreamForModel`, `extractClientSchedulingStrategy`, `geminiProxyConverter.convertGeminiToClaudeModelDetail`
- Produces: aligned `GET /v1/models/:model_id` handler across `proxy`, `direct`, and `passthrough` server types

- [x] **Step 1: Write failing integration tests for `GET /v1/models/:model_id` across all three node modes (including Review Focus #5)**

Add tests in `tests/workerRoutes.test.ts`:
1. **`proxy` mode alias & `-high`/`-xhigh` suffix resolution**:
   - With `MODEL_MAPPINGS: { 'claude-3-5-sonnet': { target: 'gemini-3.8-flash-xhigh', strategy: 'least-used' } }` and a `proxy` upstream:
   - Request `GET /v1/models/claude-3-5-sonnet` -> upstream receives `GET https://gemini-proxy.example.com/v1beta/models/gemini-3.8-flash` with `x-scheduling-strategy: least-used` and `x-goog-api-key`.
   - Response is HTTP `200` with `{ id: 'gemini-3.8-flash', type: 'model', display_name: ... }`.
   - Transaction log records `originalModel: 'claude-3-5-sonnet'` and `targetModel: 'gemini-3.8-flash'`.
2. **`direct` mode alias & suffix resolution**:
   - With a `direct` upstream, `GET /v1/models/claude-3-5-sonnet` calls `GET https://upstream.example.com/v1/models/claude-sonnet-4-5` (suffix `-high` stripped).
3. **`passthrough` mode raw preservation**:
   - With a `passthrough` upstream and `MODEL_MAPPINGS: { 'claude-alias': 'claude-sonnet-4-5-high' }`, `GET /v1/models/claude-alias` calls `GET https://passthrough-upstream.example.com/v1/models/claude-alias` untouched and logs `targetModel: 'claude-alias'`.
4. **Unsupported model rejection**:
   - When upstream restricts `allowedModels: ['gemini-flash-lite-latest']`, `GET /v1/models/claude-opus-4-6` returns HTTP `403` with Anthropic `{ type: 'error', error: { type: 'permission_error', message: ... } }` and writes a 403 transaction log without calling `fetch`.

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (`GET /v1/models/claude-3-5-sonnet` hits `/v1beta/models/claude-3-5-sonnet` instead of resolved `gemini-3.8-flash`; unsupported model is not rejected with 403).

- [x] **Step 3: Update `GET /v1/models/:model_id` in `src/routes/claudeDirectRoutes.ts:814-967`**

1. Rename `modelId` to `rawModelId = c.req.param('model_id')`.
2. Resolve mapping and effort suffix:
   - `const mappingInfo = directPreprocessor.getModelMappingInfo(rawModelId, config, true);`
   - `const cleanModelName = mappingInfo.targetModel || rawModelId.replace(/^models\//, '');`
   - `const thinkingInfo = parseModelEffortSuffix(cleanModelName);`
   - `const finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : cleanModelName;`
3. Check `upstreamManager.hasUpstreamForModel(config.upstreamServers, rawModelId, cleanModelName)`:
   - On `false`, log the `403` transaction via `scheduleBackgroundTask` (mirroring `POST /v1/messages`) and return `c.json(errPayload, 403)` in Anthropic error format.
4. Select upstream with `{ model: finalModelName, originalModel: rawModelId, resolvedModel: cleanModelName }`.
5. Determine `isPassthroughMode = selection.server.type === 'passthrough'`, `isProxyMode = selection.server.type === 'proxy'`, `effectiveTargetModel = isPassthroughMode ? rawModelId : finalModelName`, and `clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || mappingInfo.strategy`.
6. Build `targetUrl`:
   - `proxy`: `${baseUrl}/v1beta/models/${encodeURIComponent(finalModelName)}`
   - `passthrough`: `${baseUrl}/v1/models/${encodeURIComponent(rawModelId)}`
   - `direct`: `${baseUrl}/v1/models/${encodeURIComponent(finalModelName)}`
7. Pass `clientStrategy` to `buildDirectGeminiHeaders` / `buildDirectClaudeHeaders`; pass `finalModelName` as fallback to `convertGeminiToClaudeModelDetail(parsedRes, finalModelName)`; use `ContentfulStatusCode` on `c.json(...)`; record `originalModel: rawModelId` and `targetModel: effectiveTargetModel` in both `txCtx` and catch log.

- [x] **Step 4: Run full verification suite (`npm run check`)**

Run: `npm run check`
Expected: `typecheck` passes with 0 errors, `format:check` reports `All matched files use Prettier code style!`, and all Vitest suites pass cleanly.

- [x] **Step 5: Commit**

```bash
git add src/routes/claudeDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "fix(claude-routes): resolve model mapping, effort suffix, and allowlist on GET /v1/models/:model_id

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
