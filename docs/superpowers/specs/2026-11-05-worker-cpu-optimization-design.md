# Cloudflare Worker CPU Time Limit Optimization Design

- **Date**: 2026-11-05
- **Target**: `app-hub` Cloudflare Worker Edge Gateway
- **Runtime Constraint**: Cloudflare Workers Free Plan (< 10ms CPU time budget per invocation, including `executionCtx.waitUntil` background tasks)

---

## 1. Context & Problem Statement

In Cloudflare Workers, the foreground request handler and all background promises registered via `executionCtx.waitUntil()` share a single per-invocation CPU time budget (10ms on the Free plan). While network I/O wait time is free, V8 synchronous operations—such as recursive object cloning, `JSON.parse`, `JSON.stringify`, regular expression evaluation, and `TextDecoder`/`TextEncoder` stream processing—count directly against CPU time.

When proxying large LLM agent payloads (e.g., Claude Code or Cursor requests with long conversation history and 30–50 tool definitions, followed by up to 2,000 streaming SSE events), the Worker frequently hits `Error 1102: Worker exceeded CPU time limit` due to four compounding bottlenecks:

1. **$O(N \cdot D)$ Redundant Schema Cloning in `sanitizeGeminiSchema`**:
   `sanitizeGeminiSchema(schema)` calls `inlineSchemaRefs(schema)` at entry and then recursively calls `sanitizeGeminiSchema` on every child property, array item, and union branch, re-cloning and re-traversing nested subtrees at every depth level. Furthermore, `convertClaudeToGeminiCountTokensRequest` converts and sanitizes all tool schemas only to discard them.
2. **Full-Tree Deep Allocation in `sanitizeData`**:
   `sanitizeData` allocates new objects (`{}`), new arrays (`[]`), and `Object.entries()` tuple arrays for every node in `clientRequest`, `upstreamRequest`, and `response`, even when 99% of subtrees contain no fields requiring modification.
3. **Redundant `JSON.stringify` Passes in `PayloadLogger.saveTransaction`**:
   `saveTransaction` serializes `clientRequest` and `response` via `JSON.stringify` solely to compute `reqSize` and `resSize`, discards those strings, and then calls `JSON.stringify(r2Payload)` again over the entire combined payload for R2 storage.
4. **Per-Chunk Timer Allocations & Double Stream Decoding**:
   `parseSseStreamToEvents` creates a new `Promise`, `setTimeout`, `clearTimeout`, and `Promise.race` array on every `reader.read()` iteration. Additionally, in Claude `proxy` mode, `createGeminiToClaudeSseTransformStream` encodes Claude SSE events into `Uint8Array` chunks, which the `.tee()` logging branch immediately decodes via `TextDecoder` and re-parses via `JSON.parse`.

---

## 2. Architecture & Component Design

### 2.1 Layer 4: Single-Pass Tool Schema Normalization, LRU Cache & Copy-on-Write Preprocessing

**Files**: `src/services/geminiProxyConverter.ts`, `src/services/directPreprocessor.ts`

1. **Single-Pass `sanitizeGeminiSchema`**:
   - Add a fast structural check `hasSchemaRefOrDefs(schema)` before `inlineSchemaRefs`. If a schema contains no `$defs`, `definitions`, or `$ref` keys, `inlineSchemaRefs` returns the input reference without cloning.
   - Split `sanitizeGeminiSchema(schema)` into:
     - Public entrypoint `sanitizeGeminiSchema(schema: unknown): Record<string, unknown>`, which resolves `$ref` once via `inlineSchemaRefs(schema)` and checks the isolate-local cache.
     - Internal recursive helper `sanitizeInlinedGeminiSchema(schema: unknown): Record<string, unknown>`, which all recursive branches (`properties`, `items`, `prefixItems`, `anyOf`/`oneOf`/`allOf`) call directly. This reduces complexity from $O(N \cdot D)$ to $O(N)$.
2. **Isolate-Local Bounded LRU Schema Cache**:
   - Maintain a `WeakMap<object, Record<string, unknown>>` for object-identity fast hits and a bounded `Map<string, Record<string, unknown>>` (`MAX_SCHEMA_CACHE_ENTRIES = 256`) keyed by serialized input schema string (for schemas under 64KB).
   - Because agent clients send identical tool definitions across turns, subsequent requests bypass schema tree traversal.
3. **Skip Tools in `convertClaudeToGeminiCountTokensRequest`**:
   - Extend `convertClaudeToGeminiRequest(claudeReq, options)` with `skipTools?: boolean`.
   - `convertClaudeToGeminiCountTokensRequest` passes `{ skipTools: true }`, avoiding all tool schema sanitization on `/v1/messages/count_tokens`.
4. **Copy-on-Write in `DirectPreprocessor`**:
   - `cleanClaudeTools`: Return the original `tools` array reference if no `AskUserQuestion` tool requires schema pruning.
   - `filterEphemeralMessages` & `slimHistoricalMessages`: Avoid `JSON.stringify(msg.content)` when checking system message patterns by inspecting text blocks directly; return the original message/array reference whenever a message or turn is unmodified.

---

### 2.2 Foundation & Layer 5: Copy-on-Write `sanitizeData` & Single-Pass R2 Serialization

**Files**: `src/utils/requestHelper.ts`, `src/services/payloadLogger.ts`

1. **Copy-on-Write `sanitizeData`**:
   - **Short-String Fast Path**: Strings with `data.length < 6` return immediately without invoking `SENSITIVE_STRING_HINT_RE.test(data)`.
   - **Lazy Container Allocation**:
     - For arrays: iterate elements by index. Only allocate a new array `arrResult = data.slice(0, i)` if an element at index `i` returns a different reference (`sanitizedElem !== elem`). If no element changes, store `memo.set(data, data)` and return `data`.
     - For plain objects: iterate own enumerable properties via `for (const k in data)` (eliminating `Object.entries` tuple allocations). Only allocate a shallow clone `{ ...data }` when a property value is transformed or its child reference changes. If no property changes, store `memo.set(data, data)` and return `data`.
     - To preserve circular reference safety, track active ancestors or pre-register on mutation without mutating the input object.
2. **Single-Pass Serialization in `PayloadLogger.saveTransaction`**:
   - Serialize `clientRequest`, `upstreamRequest`, and `response` at most once:
     - `clientReqJson = clientRequest !== null ? JSON.stringify(clientRequest) : 'null'`
     - `upstreamReqJson = upstreamRequest === clientRequest ? clientReqJson : upstreamRequest !== null ? JSON.stringify(upstreamRequest) : 'null'`
     - `resJson = response !== null ? JSON.stringify(response) : 'null'`
   - Compute `reqSize` and `resSize` directly from the serialized string lengths (`typeof rawReqObj === 'string' ? rawReqObj.length : ...`).
   - When `STORAGE_BUCKET` is bound, construct the R2 JSON payload string by serializing the lightweight metadata fields and splicing `"clientRequest":${clientReqJson},"upstreamRequest":${upstreamReqJson},"response":${resJson}}`, eliminating the second full `JSON.stringify(r2Payload)`.

---

### 2.3 Layer 1 & Layer 5: Stream Parsing Optimization & Proxy Event Bypass

**Files**: `src/services/payloadLogger.ts`, `src/services/geminiProxyConverter.ts`, `src/routes/claudeDirectRoutes.ts`

1. **Low-Overhead `parseSseStreamToEvents`**:
   - Replace per-chunk `new Promise` + `Promise.race` allocations with a reusable chunk timeout helper and index-based newline scanning (`buffer.indexOf('\n')`) that only slices and parses lines starting with `data:`.
2. **Direct Event Capture in Claude Proxy Mode**:
   - Extend `createGeminiToClaudeSseTransformStream(requestedModel, options?: { onEvent?: (event: unknown) => void; maxEvents?: number })`.
   - In `src/routes/claudeDirectRoutes.ts`, when `isProxyMode && config.enableTransactionLogs !== false`:
     - Pass an `onEvent` collector array to `createGeminiToClaudeSseTransformStream` (capped at 2,000 events).
     - Wrap the transformed stream with a lightweight completion/cancel monitor hook that resolves a promise when the client stream finishes or cancels, then invokes `payloadLogger.saveTransaction` with the collected `sseEvents` array directly—eliminating `.tee()`, `TextDecoder`, and `JSON.parse` on the converted Claude SSE stream.

---

## 3. Data Flow & Error Handling Invariants

- **Zero-Blocking TTFB Preserved**: All client stream responses are returned immediately; `saveTransaction` continues to run inside `scheduleBackgroundTask(c, logTask)`.
- **Immutability Preserved**: Copy-on-Write guarantees that original incoming objects (`claudeBody`, `sharedMessage`, tool schemas) are never mutated in place.
- **Dual-Protocol Error Fidelity**: No changes to error response structures on `/v1/*`, `/v1beta/*`, or `/api/admin/*`.
- **Backward Compatibility**: `parseSseStreamToEvents`, `sanitizeData`, `sanitizeGeminiSchema`, and `createGeminiToClaudeSseTransformStream` retain backwards-compatible signatures and behavior for all existing callers and unit tests.

---

## 4. Verification & Testing Plan

1. **Existing Suite**: All 18 test files (`npm run check`) must pass without modifying existing assertions.
2. **New Unit & Integration Tests**:
   - `tests/geminiProxyConverter.test.ts`: Verify single-pass `sanitizeGeminiSchema` behavior, schema cache hits, `onEvent` callback in `createGeminiToClaudeSseTransformStream`, and `convertClaudeToGeminiCountTokensRequest` skipping tool schema sanitization.
   - `tests/payloadLogger.test.ts`: Verify Copy-on-Write reference preservation on unmodified subtrees in `sanitizeData`, immutability on modified subtrees, and single-pass `JSON.stringify` in `saveTransaction`.
   - `tests/directPreprocessor.test.ts`: Verify unmodified `tools` and `messages` reference preservation.
