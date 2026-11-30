# Direct Mode P0 Fixes Design Specification

**Date:** 2026-11-30  
**Status:** Draft (Pending User Spec Review)  
**Target:** `app-hub` Edge Gateway & Local Node Runtime (`type: 'direct'` and shared `passthrough` / `proxy` / audit paths)  
**Selected Approach:** Approach 1 — Scoped Lightweight Hardening + Hint-Gated Serialization (`分域轻量加固 + 特征门控`)

---

## 1. Context, Confirmed Decisions & Constraints

An architectural audit of `app-hub`'s direct forwarding mode (`type: 'direct'`, covering Claude `/v1/*`, Gemini `/v1beta/*` / `/v1/models/*:*`, and shared preprocessing/logging) identified five P0 defects that can trigger upstream HTTP `400`/`404`, unhandled gateway `500` crashes, response decoding failures, or corrupted R2 audit logs.

### Confirmed Product & Runtime Decisions
1. **Claude `POST /v1/messages/count_tokens` keeps `countTokensModel` override**: In `direct` mode, `POST /v1/messages/count_tokens` continues rewriting the target model to the configured (or default) `countTokensModel` when non-empty, falling back to `modelMappings` otherwise.
2. **Cloudflare Worker `< 10ms` CPU budget applies specifically to `passthrough` mode**: `passthrough` traffic runs on Cloudflare Workers and must retain $O(1)$ raw-body pre-inspection, zero unnecessary `JSON.parse`/`JSON.stringify`, and zero `.tee()`/`.clone()` in `WorkerTransactionRecorder`.
3. **Hint-gated audit protection (Option A)**: `PayloadLogger` retains its zero-parse/zero-traversal fast paths for clean requests while enforcing structural JSON integrity for R2 logs and applying hint-gated sanitization for media Base64 blobs and sensitive credentials.

### Engineering Invariants (from `AGENTS.md` & Existing Test Contracts)
- **Zero-Blocking TTFB**: No `await` on D1/R2/KV writes before returning streaming responses.
- **TypeScript Strict Typing**: Zero `any` introduced in new or updated signatures; explicit return types on service methods.
- **Dual-Protocol Error Fidelity**: Claude `/v1/*` routes always return `{ type: 'error', error: { type, message } }`; Gemini `/v1beta/*` and `/v1/models/*:*` routes always return `{ error: { code, message, status } }`.
- **Preserved Performance Contracts**: Existing assertions in `tests/payloadLogger.test.ts` (zero `JSON.parse` in `collectSseStreamJsonPayload` / clean `saveTransaction`, single-access `tools`/`response`, and `< 1000` `charCodeAt` calls in `inspectClaudeRawJsonBody`) must remain passing without weakening assertions.

---

## 2. Architecture & Component Overview

| File | Layer | Responsibility in This Design |
| --- | --- | --- |
| `src/services/directPreprocessor.ts` | Layer 4 | Endpoint-aware Gemini preprocessing (`generate` vs `countTokens` vs `other`), non-text `systemInstruction` preservation, and omitting `output_config` injection on Claude `isCountTokens`. |
| `src/routes/geminiDirectRoutes.ts` | Layer 1 | Content-type-aware body reading (raw `ArrayBuffer` pass-through for non-JSON uploads, `400 INVALID_ARGUMENT` on malformed JSON in `direct` mode), scoped upstream timeout timer, and sanitized response headers. |
| `src/routes/claudeDirectRoutes.ts` | Layer 1 | Safe JSON body parsing in `direct`/`proxy` branches (`400 invalid_request_error` on syntax errors or conflicting duplicate `model`), removing unused `baseModel` dead locals, and sanitized response headers across all endpoints. |
| `src/utils/requestHelper.ts` | Foundation | Add `parseClaudeDirectBody`, `isJsonContentType`, and `buildSanitizedProxyResponseHeaders`; update `buildDirectGeminiHeaders` to support non-JSON `content-type` forwarding. |
| `src/services/payloadLogger.ts` | Layer 5 | Add zero-`JSON.parse` `isValidJsonStructureNoParse` validator, R2 JSON fragment guard, `generateContentRequest.contents` + `passthrough` Base64 omission, and hint-gated credential sanitization. |
| `src/services/transactionRecorder.ts` | Layer 5 | Validate non-JSON upstream response text in `LocalTransactionRecorder.recordJsonResponse` (`{ raw }`) and omit `>256B` Base64 from locally captured responses when media hints are present. |

---

## 3. Detailed Design

### 3.1 Gemini Direct Preprocessing Boundaries & Request Validation

#### 3.1.1 Action Classification (`src/services/directPreprocessor.ts`)
In `DirectPreprocessor.preprocessGeminiDirectRequest(pathname, body, config, preResolvedMapping)`:

1. **Null/Empty Body Guard**: If `body === undefined || body === null`, return `modifiedBody: undefined` immediately without fabricating `{}`.
2. **Classify Endpoint Action** from `(modelMatch, rest)`:
   - `'generate'`: `Boolean(modelMatch && /^:(?:generateContent|streamGenerateContent)(?:$|\?)/i.test(rest))`
   - `'countTokens'`: `Boolean(modelMatch && /^:countTokens(?:$|\?)/i.test(rest))`
   - `'other'`: all remaining paths (`:embedContent`, `:batchEmbedContents`, `/v1beta/cachedContents`, `/v1beta/files`, etc.)
3. **Action-Specific Rules**:
   - **`'generate'`**:
     - If `thinkingInfo.effortLevel` is present, inject `thinkingConfig` via `applyThinkingConfig` and run `ensureMaxOutputTokensForThinking`.
     - If `typeof modifiedBody.model === 'string'` and `finalModelName` is non-empty, rewrite `modifiedBody.model` preserving any `models/` prefix (`models/${finalModelName}` vs `${finalModelName}`).
     - Preprocess `systemInstruction` / `system_instruction` via `preprocessGeminiSystemInstruction` (cleaning fingerprints and appending `customSystemInstruction`).
     - Filter `ignoredTools` via Copy-on-Write helper `filterGeminiIgnoredTools`.
   - **`'countTokens'`**:
     - Resolve URL `targetPath` using `countTokensModel` (or `modelMappings`), stripping any effort suffix for `finalModelName`.
     - **Never** inject top-level `generationConfig`, `thinkingConfig`, or top-level `systemInstruction` onto `{ contents }` payloads.
     - If `modifiedBody.generateContentRequest` is a plain non-array object:
       - Clone shallowly (`{ ...rawGcr }`) only when fields actually change (Copy-on-Write).
       - If `finalModelName` is non-empty, set `gcr.model = \`models/${finalModelName}\``.
       - Apply `preprocessGeminiSystemInstruction` to `gcr.systemInstruction` / `gcr.system_instruction` and `filterGeminiIgnoredTools` to `gcr.tools`.
     - If top-level `typeof modifiedBody.model === 'string'` and `finalModelName` is non-empty, rewrite preserving any `models/` prefix.
   - **`'other'`**:
     - **Never** inject `generationConfig`, `thinkingConfig`, `customSystemInstruction`, or filter `tools`.
     - When `modelMatch` is present and `finalModelName` is non-empty:
       - Rewrite top-level `modifiedBody.model` (if string) preserving any `models/` prefix.
       - For `:batchEmbedContents` (`Array.isArray(modifiedBody.requests)`), Copy-on-Write rewrite each entry's string `req.model` (preserving `models/` prefix) when mapped.
     - When `modelMatch` is absent (e.g., `/v1beta/cachedContents`) and `typeof modifiedBody.model === 'string'` and non-empty:
       - Resolve `modifiedBody.model` directly via `getModelMappingInfo` + `parseModelEffortSuffix` (preserving any `models/` prefix), **never** clearing `modifiedBody.model` to `""`.

#### 3.1.2 Structure-Preserving `systemInstruction` Preprocessing
Extract `preprocessGeminiSystemInstruction(rawSystem, rawSystemSnake, config)` in `src/services/directPreprocessor.ts`:
- **Fast Copy-on-Write Reference Return**: When `config.stripSystemFingerprints === false`, `!config.customSystemInstruction?.trim()`, `rawSystem !== undefined`, and `rawSystemSnake === undefined`, return `rawSystem` unchanged by reference.
- **Part Preservation**: When cleaning is needed on an object `{ role?, parts }`, iterate `parts` and retain non-text parts (`inlineData`, `fileData`, etc.) verbatim alongside original `role`. Clean each text part via `cleanSystemContent`; omit empty text parts.
- **Custom Instruction Append**: If `config.customSystemInstruction?.trim()` is non-empty, append `{ text: custom }` to `parts` (or create `{ parts: [{ text: custom }] }`).
- **Delete Only When Empty**: Delete `systemInstruction` / `system_instruction` only when resulting `parts` is empty.

#### 3.1.3 Gemini Route Body Reading, Validation & Timer Scope (`src/routes/geminiDirectRoutes.ts`, `src/utils/requestHelper.ts`)
In `handleGeminiDirectProxy`:
1. Add `isJsonContentType(contentType: string | null): boolean` in `src/utils/requestHelper.ts`: returns `true` when `contentType` is empty/null or contains `application/json` or `+json` (case-insensitive).
2. Update `buildDirectGeminiHeaders(effectiveApiKey, adminSecretKey, strategy, options?: { method?: string; contentType?: string | null })` to accept optional `contentType`: when `method` is not `GET`/`HEAD`, set `content-type` to `options.contentType` if provided (defaulting to `'application/json'`).
3. For `['POST', 'PUT', 'PATCH']`:
   - **Non-JSON `Content-Type`** (e.g., `multipart/related`, `application/octet-stream`):
     - Read raw bytes via `await c.req.arrayBuffer()` and forward `rawBodyBuffer` (when `byteLength > 0`) verbatim with the client's `content-type`. Skip `preprocessGeminiDirectRequest`. Record `clientRequest: null`, `upstreamRequest: null`, `clientRequestSerialized: null`, `upstreamRequestSerialized: null`.
   - **JSON or omitted `Content-Type`**:
     - Read `rawBodyText = await c.req.text()`.
     - If `rawBodyText.trim().length === 0`: keep `requestBodyString = undefined`, `modifiedBody = undefined`.
     - Else if `isPassthroughMode`: set `requestBodyString = rawBodyText` (zero `JSON.parse`).
     - Else (`direct` mode): parse inside `try/catch`; if `JSON.parse` throws or result is not a non-null plain object (`Array.isArray(parsed) || typeof parsed !== 'object'`), record 400 log in background using `clientRequest: { raw: rawBodyText }, clientRequestSerialized: null` and immediately return Gemini-compliant `400`:
       ```json
       {
         "error": {
           "code": 400,
           "message": "Invalid JSON request body",
           "status": "INVALID_ARGUMENT"
         }
       }
       ```
4. **Scoped Timeout Timer**: Instantiate `AbortController` and `setTimeout` **after** body reading, validation, and preprocessing succeed (right before `try { const upstreamRes = await fetch(...) }`) so client upload time or early `400` exits cannot leak timers or prematurely trigger upstream timeout.

---

### 3.2 Claude Safe Parsing, `count_tokens` Isolation & Unified Response Headers

#### 3.2.1 `count_tokens` `output_config` Isolation (`src/services/directPreprocessor.ts`, `src/routes/claudeDirectRoutes.ts`)
- In `DirectPreprocessor.preprocessClaudeDirectRequest`:
  - Retain the `isCountTokensOverride` (`config.countTokensModel`) resolution unchanged.
  - Always strip `-low` / `-medium` / `-high` / `-xhigh` from `directRequest.model` via `parseModelEffortSuffix(cleanModelName)`.
  - Only assign `directRequest.output_config = { ...(directRequest.output_config || {}), effort: thinkingInfo.effortLevel }` when `thinkingInfo.effortLevel && !options?.isCountTokens`.
- Remove unused `baseModel` dead locals in `src/routes/claudeDirectRoutes.ts` (`POST /messages` and `POST /messages/count_tokens`).

#### 3.2.2 Safe JSON Parsing for Non-Passthrough Claude Routes (`src/utils/requestHelper.ts`, `src/routes/claudeDirectRoutes.ts`)
- Keep `inspectClaudeRawJsonBody` $O(1)$ fast-path scanning untouched so `passthrough` mode continues avoiding `JSON.parse` and full-body traversal.
- Add `parseClaudeDirectBody(rawBodyText: string, inspection: ClaudeRawJsonInspection)` in `src/utils/requestHelper.ts`:
  1. Resolve parsed object via `inspection.parsedFallback ?? JSON.parse(rawBodyText)` inside `try/catch`.
  2. Validate that result is a non-null plain object (`!Array.isArray`), has non-empty string `model`, and `parsed.model.trim() === inspection.model` (prevents duplicate conflicting `"model"` keys from smuggling an unvalidated model past `hasUpstreamForModel`).
  3. On syntax error or validation failure, return `{ ok: false, message: ... }`.
- In `src/routes/claudeDirectRoutes.ts` (`POST /messages` and `POST /messages/count_tokens`), when `!isPassthroughMode` (`direct` or `proxy`):
  - Call `parseClaudeDirectBody(rawBodyText, inspection)`.
  - On `!parsedResult.ok`, log 400 (with `clientRequest: { raw: rawBodyText }, clientRequestSerialized: null`) and return Claude-compliant `400`:
    ```json
    {
      "type": "error",
      "error": {
        "type": "invalid_request_error",
        "message": "Invalid JSON request body"
      }
    }
    ```
  - On `/v1/messages` non-passthrough success, derive the effective `isStream` boolean from `Boolean(claudeBody.stream)` so duplicate `"stream"` keys cannot disagree with the forwarded JSON payload.

#### 3.2.3 Unified Upstream Response Header Sanitization (`src/utils/requestHelper.ts`, `claudeDirectRoutes.ts`, `geminiDirectRoutes.ts`)
Add `buildSanitizedProxyResponseHeaders(upstreamHeaders: Headers, options?: { isStream?: boolean; omitUpstreamHeaders?: boolean }): Headers` in `src/utils/requestHelper.ts`:
- If `options?.omitUpstreamHeaders` is `true`, initialize `new Headers()`; otherwise clone `upstreamHeaders` and strip:
  - `'content-encoding'`, `'content-length'` (prevents Node.js `fetch` auto-decompression header mismatch causing `ERR_CONTENT_DECODING_FAILED` or truncation)
  - Hop-by-hop headers: `'transfer-encoding'`, `'connection'`, `'keep-alive'`, `'proxy-authenticate'`, `'proxy-authorization'`, `'te'`, `'trailers'`, `'upgrade'`
- Always set `'Access-Control-Allow-Origin': '*'`.
- When `options?.isStream` is `true`, always set:
  - `'Content-Type': 'text/event-stream; charset=utf-8'`
  - `'Cache-Control': 'no-cache'`
  - `'X-Accel-Buffering': 'no'`
- Apply across **all** direct/passthrough response returns in `src/routes/claudeDirectRoutes.ts` (`/messages`, `/messages/count_tokens`, `/models`, `/models/:model_id`) and `src/routes/geminiDirectRoutes.ts` (`handleGeminiDirectProxy`).

---

### 3.3 R2 JSON Integrity, Media Omission & Hint-Gated Sanitization

#### 3.3.1 Three-Layer R2 JSON Integrity Guard (`src/services/payloadLogger.ts`, `src/services/transactionRecorder.ts`)
1. **`LocalTransactionRecorder.recordJsonResponse`**:
   - When reading `rawResText` from `resClone.text()`:
     - Trim whitespace; if empty, pass `response: null, responseSerialized: null`.
     - Check via `JSON.parse(trimmed)` (when `trimmed` starts/ends with `{...}` or `[...]` and `content-type` is not explicitly HTML): if valid JSON object/array, keep as valid JSON (passing `responseSerialized: trimmed` unless media omission transforms it); otherwise wrap as `response: { raw: rawResText }` with `responseSerialized: null` (never passing raw HTML/plain text/broken JSON into `responseSerialized`).
2. **`collectSseStreamJsonPayload`** (local mode only):
   - Add a zero-allocation, zero-`JSON.parse` linear state-machine validator `isValidJsonStructureNoParse(str: string): boolean` in `src/services/payloadLogger.ts` (verifying balanced `{}`/`[]`, valid JSON string quotes/escapes, no unescaped control chars `< 0x20`, valid primitive/number literals, and no trailing non-whitespace tokens).
   - For each SSE `data:` chunk inside `collectSseStreamJsonPayload`, if `isValidJsonStructureNoParse(dataStr)` fails, push `JSON.stringify({ raw: dataStr })` instead of raw unvalidated text—preserving `expect(parseSpy).not.toHaveBeenCalled()` while guaranteeing valid R2 JSON arrays.
3. **`PayloadLogger.saveTransaction` Defensive Fragment Guard**:
   - Add `ensureSafeSerializedJson(raw: string, validateDepth: boolean): string`:
     - Trim leading/trailing whitespace. If empty, return `'null'`.
     - If the trimmed string does not start/end with `{...}` or `[...]`, immediately return `JSON.stringify({ raw })` (**zero `JSON.parse`**).
     - When `validateDepth` is `true` (applied when `trimmed.length <= 65_536` or `resolvedStatus === 400`), run `isValidJsonStructureNoParse(trimmed)` and wrap invalid fragments via `JSON.stringify({ raw })` (**zero `JSON.parse`**).
   - Apply `ensureSafeSerializedJson` whenever `clientReqResult`, `upstreamReqResult`, or `resResult` reuses a caller-supplied `*Serialized` string before writing to R2.

#### 3.3.2 Full Base64 Media Omission Coverage
1. **Extend `omitRequestMediaBase64` (`src/services/payloadLogger.ts`)**:
   - Extract `omitGeminiContentsMediaBase64(contents, memo)` helper and invoke it for both top-level `rec.contents` and nested `rec.generateContentRequest.contents` (`Copy-on-Write` via `memo`).
2. **Fix `passthrough` / `403` Unomitted `rawBodyText`**:
   - In `PayloadLogger.saveTransaction`, when `RAW_MEDIA_HINT_RE.test(params.clientRequestSerialized)` is `true` and `params.clientRequest === null` (same for `upstreamRequest`), parse that serialized string inside `try/catch`, run `omitRequestMediaBase64`, and update `clientRequest` / `clientRequestSerialized` reuse flags before writing to R2 or `memoryStore`. Clean requests without `RAW_MEDIA_HINT_RE` skip `JSON.parse` completely.
3. **Local Response Media Omission (`src/services/transactionRecorder.ts`)**:
   - Extract `omitResponseMediaBase64(payload)` (handling Gemini `candidates[*].content.parts[*]` and Claude `content[*]` `inlineData`/`inline_data`/`source` with `data.length > 256`).
   - Inside `LocalTransactionRecorder` (`recordJsonResponse` when `RAW_MEDIA_HINT_RE` matches raw JSON or `parsedResponse`, and `recordStreamResponse` when `capturedEvents` / SSE string matches `RAW_MEDIA_HINT_RE`), apply `omitResponseMediaBase64` before passing to `saveTransaction`—so `PayloadLogger.saveTransaction` itself still never traverses `response` objects (`responseVisited === 1` preserved).

#### 3.3.3 Hint-Gated Credential Sanitization (`src/services/payloadLogger.ts`)
- Define a focused credential gate regex in `src/services/payloadLogger.ts`:
  ```ts
  const SENSITIVE_DATA_HINT_RE =
    /[?&]key=|bearer\s|"(?:apikey|api_key|x-goog-api-key|x-api-key|authorization|x-admin-key)"\s*:/i;
  ```
  *(Deliberately omits bare `"key"` so normal tool arguments like `{"key": "Enter"}` do not trigger false-positive parsing/redaction.)*
- Helper `applyHintGatedSanitization(serialized: { json: string; size: number }, obj: unknown)`:
  - If `!SENSITIVE_DATA_HINT_RE.test(serialized.json)`, return `{ result: serialized, sanitizedObj: obj, changed: false }` immediately (zero `JSON.parse`, zero object traversal).
  - If matched, parse `serialized.json` (or sanitize `obj` if already parsed), call `sanitizeData(...)`, re-serialize once, and update `memoryRecord` if `obj` was present (falling back to regex replacement of `[?&]key=` and `Bearer ...` if `JSON.parse` fails).
- Share results cleanly when `upstreamRequest === clientRequest` so shared objects are sanitized once.

---

## 4. Testing & Verification Matrix

| Test Suite | Coverage Additions & Invariants |
| --- | --- |
| `tests/directPreprocessor.test.ts` | Gemini `:generateContent` vs `:countTokens` (`{ contents }` and `{ generateContentRequest }`) vs `:embedContent` / `:batchEmbedContents` vs `/v1beta/cachedContents` preprocessing isolation; `systemInstruction` multi-part, `role`, and `inlineData` preservation; Claude `isCountTokens: true` preserves `countTokensModel` rewrite, strips suffix, and omits `output_config`. |
| `tests/workerRoutes.test.ts` | Gemini malformed JSON returns `400 INVALID_ARGUMENT`; non-JSON `multipart/related` / binary uploads preserve `content-type` and body bytes without turning into `{}`; Claude `direct`/`proxy` malformed JSON and conflicting duplicate `model` keys return `400 invalid_request_error` instead of `500`, while `passthrough` stays zero-`JSON.parse`; all direct/passthrough endpoints strip `content-encoding`, `content-length`, and hop-by-hop headers; Gemini SSE includes `Cache-Control: no-cache` and `X-Accel-Buffering: no`. |
| `tests/payloadLogger.test.ts` | `isValidJsonStructureNoParse` rejects truncated objects/strings/control chars while accepting valid JSON; HTML/plain-text/broken JSON strings passed as `*Serialized` never corrupt R2 JSON; malformed SSE `data:` chunks in `collectSseStreamJsonPayload` wrap safely without calling `JSON.parse`; `passthrough` requests and `generateContentRequest.contents` omit `>256B` Base64; `?key=`/`Bearer`/`api_key` payloads are sanitized while clean payloads preserve zero-`JSON.parse`, single-`stringify`, and `toolsVisited === 1` / `responseVisited === 1` contracts. |
| `tests/transactionRecorder.test.ts` | `LocalTransactionRecorder` wraps HTML 502/503 or broken JSON into `{ raw }`, omits `>256B` Base64 from Gemini image-generation responses, and preserves `WorkerTransactionRecorder` zero-`.tee()`/zero-`.clone()` invariants. |

**Full Verification Gate**: `npm run check` (`typecheck:worker`, `typecheck:ui`, `format:check`, and full Vitest suite) must pass with zero errors and zero new `any` usages.
