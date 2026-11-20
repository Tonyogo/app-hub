# Proxy Mode High-Severity Fixes Design Specification

**Date:** 2026-11-21
**Topic:** Proxy Mode (`type: 'proxy'`) Protocol Translation & Route High-Severity Fixes
**Scope:** Shared thinking budget expansion, upstream error payload parsing/normalization/logging, Gemini tool schema sanitization & server-tool isolation, full `count_tokens` conversion, and `GET /v1/models/:model_id` model resolution.

---

## 1. Context & Design Premise

In `app-hub`, upstream nodes configured with `type: 'proxy'` translate Anthropic Claude `/v1/*` API traffic into Google Gemini `/v1beta/models/*` requests and translate Gemini JSON/SSE responses back into Anthropic Claude envelopes.

A full audit of the current proxy-mode implementation across `src/routes/claudeDirectRoutes.ts`, `src/services/geminiProxyConverter.ts`, `src/services/modelThinkingHelper.ts`, and `src/services/directPreprocessor.ts` confirmed five high-severity defects (while explicitly rejecting an earlier hypothesis about `web_search` -> `googleSearch`, which was intentionally removed in commit `1636c1c`):

1. **Thinking Budget Starvation (`maxOutputTokens <= thinkingBudget`)**: `preprocessGeminiDirectRequest` expands `maxOutputTokens` when thinking is active, but `convertClaudeToGeminiRequest` omits this protection, causing HTTP 400 errors or empty text responses when `-high` (`24576`) / `-xhigh` (`32768`) thinking budgets exceed client `max_tokens` (`4096`/`8192`).
2. **Broken Non-JSON Error Parsing & Missing Proxy Error Logs**: `readUpstreamPayload` calls `res.json()` and then `res.text()` on catch (always throwing `Body has already been used`), `convertGeminiErrorToClaudeError` misses array-wrapped errors `[{ error: ... }]`, `{ raw }` payloads, `401 -> authentication_error`, and `503/529 -> overloaded_error`, and `POST /v1/messages` proxy 4xx/5xx paths hardcode `response: null` and omit `clientRequestSerialized`.
3. **Tool Schema 400 Gaps & Custom Tool Hijacking**: `sanitizeGeminiSchema` keeps empty `properties: {}` / empty nested `object` schemas, passes unsupported JSON Schema `format` values (`uri`, `email`, `uuid`, etc.), maps `allOf` into `anyOf`, stringifies non-string `enum` values without dropping `enum`, and matches Gemini server-side tools (`codeExecution`, `urlContext`, `googleMaps`) by `toolName.startsWith(...)` even when a client/MCP custom tool provides `input_schema`.
4. **Incomplete `POST /v1/messages/count_tokens` Payload**: `convertClaudeToGeminiCountTokensRequest` skips `tools` and drops `systemInstruction`, under-counting agent context by tens of thousands of tokens.
5. **Unresolved Model Alias & Suffix on `GET /v1/models/:model_id`**: Unlike `geminiDirectRoutes.ts`, `GET /v1/models/:model_id` bypasses `modelMappings`, `-low/-medium/-high/-xhigh` suffix stripping, and `hasUpstreamForModel` validation, causing HTTP 404 on mapped or suffixed model queries.

**Deployment Premise (Confirmed):**
- Proxy mode (`type: 'proxy'`) is primarily used in local standalone deployments where protocol fidelity and token-counting accuracy take priority over Cloudflare Workers Free Plan 10ms CPU micro-optimizations.
- Existing zero-blocking TTFB, dual-protocol error fidelity, TypeScript strict typing (zero new `any`), and `passthrough` untouched-forwarding invariants remain strictly enforced.

---

## 2. Architecture & Component Changes

The changes follow **Approach 1 (Shared Helper + Targeted In-Place Fixes)** across four existing modules without altering public file layout or breaking existing exports:

| File | Layer | Responsibility in This Change |
| --- | --- | --- |
| `src/types/index.ts` | Foundation | Add `GeminiCountTokensGenerateContentRequest`; make `GeminiCountTokensRequest.contents` optional to reflect Gemini API mutual exclusion with `generateContentRequest`. |
| `src/services/modelThinkingHelper.ts` | Layer 4 | Add shared pure helper `ensureMaxOutputTokensForThinking(generationConfig)` with Copy-on-Write semantics and upper-bound cap. |
| `src/services/directPreprocessor.ts` | Layer 4 | Replace inline `maxOutputTokens` expansion in `preprocessGeminiDirectRequest` with `ensureMaxOutputTokensForThinking`. |
| `src/services/geminiProxyConverter.ts` | Layer 4 | Call `ensureMaxOutputTokensForThinking`; harden `sanitizeInlinedGeminiSchema` (`allOf` merge, empty `object` root/nested handling, `format` allowlist, non-string `enum`); tighten server-tool detection; add `generateContentRequest` support in `convertClaudeToGeminiCountTokensRequest`; enhance `convertGeminiErrorToClaudeError`. |
| `src/routes/claudeDirectRoutes.ts` | Layer 1 | Fix `readUpstreamPayload` single-read body parsing; route proxy `POST /v1/messages` 4xx/5xx logging through `recorder.recordJsonResponse`; pass `upstreamModel` to `convertClaudeToGeminiCountTokensRequest`; align `GET /v1/models/:model_id` with model mapping, suffix stripping, and `hasUpstreamForModel`. |

---

## 3. Detailed Design

### 3.1 Shared Thinking Budget Expansion (`src/services/modelThinkingHelper.ts`, `directPreprocessor.ts`, `geminiProxyConverter.ts`)

Add a pure Copy-on-Write helper to `src/services/modelThinkingHelper.ts`:

```ts
export const MAX_AUTO_EXPANDED_OUTPUT_TOKENS = 65536;

export function ensureMaxOutputTokensForThinking(
  generationConfig: Record<string, unknown>
): Record<string, unknown> {
  const thinkingCfg =
    generationConfig.thinkingConfig &&
    typeof generationConfig.thinkingConfig === 'object' &&
    !Array.isArray(generationConfig.thinkingConfig)
      ? (generationConfig.thinkingConfig as Record<string, unknown>)
      : null;

  const budget =
    typeof thinkingCfg?.thinkingBudget === 'number' && thinkingCfg.thinkingBudget > 0
      ? thinkingCfg.thinkingBudget
      : 0;
  const maxOut =
    typeof generationConfig.maxOutputTokens === 'number' && generationConfig.maxOutputTokens > 0
      ? generationConfig.maxOutputTokens
      : 0;

  if (budget > 0 && maxOut > 0 && maxOut <= budget) {
    const expanded =
      budget < MAX_AUTO_EXPANDED_OUTPUT_TOKENS
        ? Math.min(budget + maxOut, MAX_AUTO_EXPANDED_OUTPUT_TOKENS)
        : budget + maxOut;
    return {
      ...generationConfig,
      maxOutputTokens: expanded,
    };
  }

  return generationConfig;
}
```

**Behavior & Invariants:**
- Returns the original `generationConfig` reference untouched when expansion is not needed (preserving Copy-on-Write).
- Built-in effort tiers (`low: 1024`, `medium: 8192`, `high: 24576`, `xhigh: 32768`) satisfy `budget + maxOut <= 65536` whenever `maxOut <= budget` (e.g., `24576 + 8192 = 32768`, `32768 + 32768 = 65536`).
- Explicit large `thinking.budget_tokens` (e.g., `40000`) combined with a smaller `max_tokens` (e.g., `35000`) caps at `65536` rather than overflowing common Gemini model output limits.
- Client requests that already specify `max_tokens > thinkingBudget` are never modified or reduced.
- Both `directPreprocessor.preprocessGeminiDirectRequest` and `geminiProxyConverter.convertClaudeToGeminiRequest` call `ensureMaxOutputTokensForThinking` right after `applyThinkingConfig`.

---

### 3.2 Full `count_tokens` Conversion (`src/types/index.ts`, `geminiProxyConverter.ts`, `claudeDirectRoutes.ts`)

#### Types (`src/types/index.ts`)
Update `GeminiCountTokensRequest` to model Gemini `v1beta`'s mutually exclusive `contents` vs `generateContentRequest` contract:

```ts
export interface GeminiCountTokensGenerateContentRequest {
  model: string;
  contents: GeminiContent[];
  systemInstruction?: GeminiGenerateContentRequest['systemInstruction'];
  tools?: GeminiTool[];
}

export interface GeminiCountTokensRequest {
  contents?: GeminiContent[];
  generateContentRequest?: GeminiCountTokensGenerateContentRequest;
}
```

#### Converter (`src/services/geminiProxyConverter.ts`)
Update `convertClaudeToGeminiCountTokensRequest(claudeReq: ClaudeRequest, upstreamModel?: string): GeminiCountTokensRequest`:
1. Invoke `const geminiReq = convertClaudeToGeminiRequest(claudeReq);` (removing `{ skipTools: true }` so both `systemInstruction` and sanitized `tools` are produced, leveraging the existing LRU schema cache).
2. Determine whether full context counting is needed:
   `const hasExtendedContext = Boolean(geminiReq.systemInstruction || (geminiReq.tools && geminiReq.tools.length > 0));`
3. Resolve model name:
   `const resolvedModel = (upstreamModel || claudeReq.model || '').trim().replace(/^models\//, '');`
4. **If `hasExtendedContext && resolvedModel`:**
   Return:
   ```ts
   {
     generateContentRequest: {
       model: `models/${resolvedModel}`,
       contents: geminiReq.contents,
       ...(geminiReq.systemInstruction ? { systemInstruction: geminiReq.systemInstruction } : {}),
       ...(geminiReq.tools ? { tools: geminiReq.tools } : {}),
     },
   }
   ```
   - Deliberately omits `generationConfig` and `toolConfig` so overriding `countTokensModel` to a lightweight model (e.g., `gemini-flash-lite-latest`) does not fail validation on `thinkingConfig` or `includeServerSideToolInvocations`.
5. **Otherwise (no `systemInstruction` and no `tools`, or empty model fallback):**
   Return `{ contents: geminiReq.contents }` for backward compatibility with lightweight calls and minimal Gemini proxies.

#### Route (`src/routes/claudeDirectRoutes.ts`)
In `POST /v1/messages/count_tokens` proxy branch, pass `upstreamModel`:
```ts
effectiveUpstreamReq = geminiProxyConverter.convertClaudeToGeminiCountTokensRequest(
  directRequest,
  upstreamModel
);
```

---

### 3.3 Tool Schema Sanitization & Server-Tool Isolation (`src/services/geminiProxyConverter.ts`)

All schema sanitization changes live inside `sanitizeInlinedGeminiSchema`, `sanitizeGeminiSchema`, and tool declaration assembly in `convertClaudeToGeminiRequest`.

#### 3.3.1 Pre-Pass `allOf` Merging
- Separate `allOf` from the `anyOf` / `oneOf` union branch (`oneOf` continues mapping to `anyOf`).
- Before the main field loop in `sanitizeInlinedGeminiSchema`, if `Array.isArray(raw.allOf) && raw.allOf.length > 0`, flatten all object branches (including nested `allOf`) via helper `mergeAllOfSchema(raw)`:
  - `properties`: shallow-merge property objects in declaration order (`{ ...acc, ...branch }`).
  - `required`: deduplicated union of string arrays.
  - `description`: join distinct non-empty descriptions with `'\n'`.
  - `nullable`: logical OR across parent and branches.
  - `enum`: if multiple branches specify `enum`, compute their intersection; if only one specifies `enum`, retain it.
  - `type`: keep the first explicit non-null type; preserve `'null'` presence as `nullable: true`.
  - Other scalar/nested constraints (`items`, `minimum`, `maximum`, `minLength`, `pattern`, etc.): merge in order without dropping parent fields.
- Run the standard single-pass field sanitization on the merged object so sub-branches without `type` (e.g., `{ description: '...' }` alongside a `$ref`) are never prematurely typed as `'string'` or given spurious `_placeholder` properties.

#### 3.3.2 Empty `object` & `properties: {}` Handling (Root vs Nested)
- Add `isRoot: boolean = false` parameter to `sanitizeInlinedGeminiSchema(inlined: unknown, isRoot = false)`:
  - `sanitizeGeminiSchema(schema)` invokes `sanitizeInlinedGeminiSchema(inlined, true)`.
  - Every recursive child call (`properties`, `items`, `prefixItems`, `anyOf`/`oneOf`) passes `false`.
- After sanitizing `properties`, if `Object.keys(cleanProperties).length === 0`, omit `result.properties` rather than emitting `{}`.
- **Nested schemas (`isRoot === false`)**:
  - When `result.type === 'object'`, `!result.anyOf`, and `result.properties` is missing or empty, inject a non-required placeholder property to satisfy strict Google Gemini `v1beta` Protobuf validation (`properties: should be non-empty for OBJECT type`):
    ```ts
    result.properties = {
      _placeholder: {
        type: 'string',
        description: 'Optional placeholder key',
      },
    };
    ```
  - `_placeholder` is never added to `result.required`.
  - This automatically covers unconstrained dictionary schemas (`additionalProperties: true`), empty nested objects, and circular `$ref` fallbacks (`{ type: 'object' }`).
- **Root tool `parameters` (`isRoot === true`)**:
  - Never injects `_placeholder`.
  - Add helper `buildFunctionParameters(inputSchema: unknown): Record<string, unknown> | undefined`:
    - Runs `const sanitized = sanitizeGeminiSchema(inputSchema)`.
    - If `sanitized.type === 'object'` and `!sanitized.anyOf` and `(!sanitized.properties || Object.keys(sanitized.properties as Record<string, unknown>).length === 0)`, returns `undefined`.
    - When `undefined`, the `GeminiFunctionDeclaration` omits `parameters` completely (valid in all Gemini endpoints for parameterless functions).

#### 3.3.3 Type-Aware `format` Allowlist
- Validate `result.format` **after** `result.type` is finalized (post-loop and post-inference):
  - `string`: `enum`, `date-time`
  - `integer`: `int32`, `int64`
  - `number`: `float`, `double`
  - All other types: no `format` values allowed.
- If `result.format` is not in the allowlist for `result.type`, delete `result.format` and append `(Format: <fmt>)` (or `Format: <fmt>` when no description exists) to `result.description` if that hint is not already present.

#### 3.3.4 Type-Aware Non-String `enum` Handling
- Defer finalizing `raw.enum` until **after** `result.type` is determined (leaving `const`-derived `result.enum` untouched when `raw.enum` is absent):
  - Collect non-null, non-undefined raw values during the loop (`rawEnum`).
  - If `rawEnum.length > 0` and `!result.type`:
    - All values are integers -> infer `result.type = 'integer'`.
    - All values are finite numbers -> infer `result.type = 'number'`.
    - All values are booleans -> infer `result.type = 'boolean'`.
    - Otherwise -> infer `result.type = 'string'`.
  - If `result.type === 'string'`:
    - Emit deduplicated string array `result.enum = Array.from(new Set(rawEnum.map((v) => String(v))))`.
  - Otherwise (`integer`, `number`, `boolean`, etc.):
    - Do **not** emit `result.enum` (Gemini rejects `enum` on non-string types with HTTP 400).
    - Keep `result.type` intact and append `Allowed values: <v1, v2, ...>` to `result.description` (deduplicated) so models still emit correctly typed JSON values.

#### 3.3.5 Server-Side Tool Isolation
- In `convertClaudeToGeminiRequest` tool conversion loop:
  ```ts
  const hasInputSchema = Boolean(t.input_schema && typeof t.input_schema === 'object');
  const isCustomTool = toolType === 'custom' || hasInputSchema;
  ```
- Only map built-in Gemini server tools (`codeExecution`, `urlContext`, `googleMaps`) when `!isCustomTool` **and** `toolType` explicitly matches:
  - `toolType.startsWith('code_execution')` -> `{ codeExecution: {} }`
  - `toolType.startsWith('web_fetch') || toolType === 'url_context'` -> `{ urlContext: {} }`
  - `toolType.startsWith('google_maps')` -> `{ googleMaps: {} }`
- Any client/MCP tool with `input_schema` or `type === 'custom'` (even if named `web_fetch`, `code_execution_runner`, or `google_maps_search`) is always emitted in `functionDeclarations` via `buildFunctionParameters(t.input_schema)`.
- Built-in client tools (`bash`, `text_editor` / `str_replace_editor`, `memory`) continue using `buildFunctionParameters(t.input_schema)` when `hasInputSchema` is true and fall back to their canonical parameter schemas otherwise.
- `web_search` -> `googleSearch` remains intentionally excluded per commit `1636c1c`.

---

### 3.4 Upstream Error Parsing, Normalization & Proxy Logging (`claudeDirectRoutes.ts`, `geminiProxyConverter.ts`)

#### 3.4.1 Single-Read `readUpstreamPayload` (`src/routes/claudeDirectRoutes.ts`)
Replace the double-read implementation with single-pass text consumption:

```ts
async function readUpstreamPayload(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  } catch {
    return null;
  }
}
```

#### 3.4.2 Enhanced `convertGeminiErrorToClaudeError` (`src/services/geminiProxyConverter.ts`)
1. **Unwrap array-wrapped errors**: If `Array.isArray(geminiErr) && geminiErr.length > 0`, inspect `geminiErr[0]`.
2. **Extract message with raw fallback & truncation**:
   - Check in order: `errObj.error?.message` -> `errObj.message` -> `errObj.raw` -> (if string `target`) -> default `'An error occurred with the Gemini upstream service.'`.
   - Normalize non-empty raw/string messages by trimming and truncating at 500 characters (`slice(0, 500) + '...'`) so HTML error pages do not flood client error output.
3. **Anthropic-compliant status mapping** (using `status`, falling back to numeric `errObj.error?.code`):
   - `400` -> `'invalid_request_error'`
   - `401` -> `'authentication_error'`
   - `403` -> `'permission_error'`
   - `404` -> `'not_found_error'`
   - `413` -> `'request_too_large'`
   - `429` -> `'rate_limit_error'`
   - `503` | `529` -> `'overloaded_error'`
   - default -> `'api_error'`

#### 3.4.3 Unified Proxy Error Logging (`src/routes/claudeDirectRoutes.ts`)
In `POST /v1/messages`, construct `recorder` and `txCtx` before checking `if (isProxyMode && upstreamRes.status >= 400)`. Inside the error branch:
- Call `recorder.recordJsonResponse(c, txCtx, { upstreamRes, parsedResponse: claudeError, isStreamFlag: Boolean(isStream) })`.
- Return `c.json(claudeError, upstreamRes.status as ContentfulStatusCode)` (importing `ContentfulStatusCode` from `'hono/utils/http-status'` to avoid `any`).
- This ensures `clientRequestSerialized` is always preserved, `LocalTransactionRecorder` records `claudeError` in transaction logs for debugging, and `WorkerTransactionRecorder` retains `response: null` to stay within Worker CPU budgets.

---

### 3.5 `GET /v1/models/:model_id` Resolution & Validation (`src/routes/claudeDirectRoutes.ts`)

Align `GET /v1/models/:model_id` with `geminiDirectRoutes.ts` and `POST /v1/messages`:

1. Extract `rawModelId = c.req.param('model_id')`.
2. Resolve model alias and thinking suffix:
   - `mappingInfo = directPreprocessor.getModelMappingInfo(rawModelId, config, true)`
   - `cleanModelName = mappingInfo.targetModel || rawModelId.replace(/^models\//, '')`
   - `thinkingInfo = parseModelEffortSuffix(cleanModelName)`
   - `finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : cleanModelName`
3. Enforce upstream model allowlist:
   - If `!upstreamManager.hasUpstreamForModel(config.upstreamServers, rawModelId, cleanModelName)`, log the 403 transaction in background (when `enableLogs` is true) and return Anthropic error envelope:
     ```json
     {
       "type": "error",
       "error": {
         "type": "permission_error",
         "message": "Model '<rawModelId>' is not supported by any configured upstream server."
       }
     }
     ```
4. Select upstream server with full model context:
   ```ts
   const selection = upstreamManager.getUpstreamServer(config.upstreamServers, {
     model: finalModelName,
     originalModel: rawModelId,
     resolvedModel: cleanModelName,
   });
   ```
5. Mode-specific forwarding:
   - `isPassthroughMode = selection.server.type === 'passthrough'`
   - `isProxyMode = selection.server.type === 'proxy'`
   - `effectiveTargetModel = isPassthroughMode ? rawModelId : finalModelName`
   - `targetUrl`:
     - `proxy`: `${baseUrl}/v1beta/models/${encodeURIComponent(finalModelName)}`
     - `passthrough`: `${baseUrl}/v1/models/${encodeURIComponent(rawModelId)}`
     - `direct`: `${baseUrl}/v1/models/${encodeURIComponent(finalModelName)}`
   - Headers forward `clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || mappingInfo.strategy` to `buildDirectGeminiHeaders` / `buildDirectClaudeHeaders`.
   - On `proxy` success, convert with `convertGeminiToClaudeModelDetail(parsedRes, finalModelName)`.
6. Record `originalModel: rawModelId` and `targetModel: effectiveTargetModel` in both success and catch transaction logs.

---

## 4. Existing Test Contract Updates & New Verification Matrix

### Intentional Existing Test Updates
1. `tests/geminiProxyConverter.test.ts` (around line 435): Update `max_tokens: 4096` + `thinking: { type: 'enabled', budget_tokens: 16000 }` assertion from `maxOutputTokens: 4096` to `maxOutputTokens: 20096` (`16000 + 4096`), matching the new auto-expansion contract.
2. `tests/geminiProxyConverter.test.ts` (around lines 45–63): Update the `convertClaudeToGeminiCountTokensRequest` test that previously asserted `schemaGetterCalls === 0` to verify that requests with `tools` / `systemInstruction` emit `generateContentRequest` with `model: 'models/...'`, `contents`, `systemInstruction`, and sanitized `tools` (reusing LRU schema cache), while requests without `system`/`tools` emit `{ contents }`.

### New Test Coverage
- **`tests/geminiProxyConverter.test.ts`**:
  - `ensureMaxOutputTokensForThinking`: expands for `low`/`medium`/`high`/`xhigh` and explicit `budget_tokens`; caps at `65536` when `budget < 65536` and `budget + maxOut > 65536`; leaves `maxOutputTokens > budget` untouched.
  - `sanitizeGeminiSchema` & `convertClaudeToGeminiRequest`:
    - `allOf` merges `properties`, `required`, `description`, `nullable` without producing `anyOf`.
    - Top-level parameterless tool (`{ type: 'object', properties: {} }`) omits `parameters` on `functionDeclarations`.
    - Nested unconstrained `object` (`{ type: 'object', additionalProperties: true }` or `{ type: 'object', properties: {} }`) injects optional `_placeholder` (not in `required`).
    - `format` preserves valid Gemini formats (`date-time`, `int32`, `double`) and strips invalid formats (`uri`, `uuid`, `email`) into `description`.
    - Non-string `enum` (`integer`, `number`, `boolean`) omits `enum`, keeps original `type`, and appends `Allowed values:` to `description`; string `enum` remains intact.
    - Custom/MCP tools with `input_schema` named `web_fetch` / `code_execution_runner` / `google_maps_lookup` stay in `functionDeclarations` instead of being hijacked into server tools; built-in Anthropic server tools without `input_schema` still map properly.
  - `convertClaudeToGeminiCountTokensRequest`: verifies `generateContentRequest` output with `systemInstruction` + `tools` (omitting `generationConfig` and `toolConfig`) and `{ contents }` output when neither is present.
  - `convertGeminiErrorToClaudeError`: verifies array-wrapped errors `[{ error: ... }]`, `{ raw }` truncation, `401 -> authentication_error`, and `503/529 -> overloaded_error`.
- **`tests/directPreprocessor.test.ts`**:
  - Confirms `preprocessGeminiDirectRequest` continues passing all existing `maxOutputTokens` expansion checks via the shared helper.
- **`tests/workerRoutes.test.ts`**:
  - Proxy `POST /v1/messages` receiving non-JSON HTML 502/503 returns real truncated error text and `overloaded_error` instead of generic fallback, and logs `claudeError` in local mode (`ENABLE_RESPONSE_LOGS: 'true'`).
  - Proxy `POST /v1/messages/count_tokens` with `system` and `tools` sends `generateContentRequest` with `model: 'models/<countTokensModel>'` (or mapped model).
  - `GET /v1/models/:model_id` resolves alias + strips `-high`/`-xhigh` suffix in `proxy` and `direct` modes, rejects unsupported models with `403 permission_error`, and preserves raw `model_id` in `passthrough` mode.

### Verification Command
- `npm run check` (`typecheck` + `format:check` + full `vitest` suite) must pass with zero warnings or errors.
