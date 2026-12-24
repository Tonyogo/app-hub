# Request Logs Token Usage Statistics Display Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist and display per-request token usage statistics (input, output, thinking, cached, total) on Request Logs list cards (optional 3rd row) and detail metadata ribbons across both Cloudflare Workers and Local Node runtimes.

**Architecture:** Introduce a pure backend token extraction and bounded SSE scanning helper (`src/utils/tokenUsageHelper.ts`) plus 5 nullable integer columns on D1 `request_logs` migrated non-destructively via `ALTER TABLE ADD COLUMN`. Wire low-CPU, zero-`stream.tee()` usage capture into `WorkerTransactionRecorder` (keeping `response: null`) and reuse parsed payloads in `LocalTransactionRecorder`, then mirror the pure extraction/formatting helpers in `ui/src/utils/logPayloadHelpers.ts` (parity-tested) and render them in `LogsView.tsx` with bilingual i18n.

**Tech Stack:** TypeScript (strict, zero new `any`), Hono / Cloudflare Workers (D1, R2, Web Streams), Node `better-sqlite3` (`LocalD1Database`), React 18, Tailwind CSS semantic tokens, Vitest, Prettier.

**Spec:** `docs/superpowers/specs/2026-12-24-logs-token-usage-display-design.md`

## Global Constraints

- Display scope: left list card (optional minimal 3rd row, only when positive usage exists) + right detail metadata ribbon (no date/hour summary bar, no `DashboardView` / `/api/admin/stats` changes).
- No changes to `src/routes/claudeDirectRoutes.ts`, `src/routes/geminiDirectRoutes.ts`, `src/routes/adminRoutes.ts`, `src/services/geminiProxyConverter.ts`, `ConversationView.tsx`, or `SseStreamPreview.tsx`.
- `WorkerTransactionRecorder` must keep `response: null` for generation/count requests, must never call `stream.tee()`, and must keep non-streaming JSON `clone()` bounded (`content-length <= 2_097_152`, stream read cap `512_000` bytes).
- D1 migration must use single-line `ALTER TABLE request_logs ADD COLUMN <col> INTEGER` (never multi-line `db.exec()` and never `DROP TABLE` on existing R2-era tables containing `r2_key`).
- Anti-double-counting: Gemini `promptTokenCount` already includes `cachedContentTokenCount`; `claude-proxy` `output_tokens` already includes Gemini `thoughtsTokenCount` (so Claude `thoughtsTokens` is `null`); Claude `cache_creation_input_tokens` adds to `totalTokens` without adding a 6th DB column.
- Zero new `any`; explicit return types on all exported/public functions and methods.
- Theme compliance (`tests/themeColorSystem.test.ts`): zero `slate-*`, zero `indigo-*`, zero bare `text-zinc-400`, zero unpaired light pastel `text-{hue}-(300|400)`.
- Final verification must pass `npm run check && npm run build`.

## Review Focus

1. **Multi-byte UTF-8 text split across SSE stream chunks** — `createSseUsageScanner` must decode via `TextDecoder({ stream: true })` so split multi-byte characters (e.g. CJK text immediately before `usageMetadata`) never corrupt JSON line parsing — pinned in Task 1.
2. **Claude SSE partial/merged usage on early client cancel** — `message_start` carries `input_tokens: 120, output_tokens: 0`; if `message_delta` omits `input_tokens` then `inputTokens` stays `120` while `outputTokens` updates; if the client cancels before `message_delta`, `finalize` persists partial `inputTokens: 120` exactly once — pinned in Task 1 & Task 3.
3. **Oversized single-line SSE chunk (> 64 KB before trailing `usageMetadata`)** — `createSseUsageScanner` switches to tail-preservation (`TAIL_BYTES = 2_048`) and rescues `usageMetadata`/`usage` via balanced-brace extraction without unbounded memory growth, while delivering raw bytes untouched to the client — pinned in Task 1 & Task 3.
4. **Live R2-era 19-column D1 table during upgrade** — `ensureD1Schema` adds only missing token columns with `ALTER TABLE ADD COLUMN`, never drops the table, and reads legacy rows back with `null` tokens alongside newly inserted rows with populated tokens — pinned in Task 2.
5. **Non-2xx errors, `GET /models`, explicit `0` in `count_tokens`, and invalid negative/non-finite numbers** — extractor preserves valid `0` while rejecting negatives/NaN/false positives; `WorkerTransactionRecorder` never clones non-2xx/non-JSON/oversized/non-usage bodies; UI `resolveLogTokenUsage` hides all-zero and `null` entries so cards never show `↑0 ↓0` or blank 3rd rows — pinned in Task 1, Task 3, & Task 4.

---

### File Map

| File | Responsibility |
| --- | --- |
| `src/types/index.ts` | Add `TokenUsage`; extend `R2TransactionPayload`, `LogItem`, `LogDetailRecord`, `SaveTransactionParams`. |
| `src/utils/tokenUsageHelper.ts` | Pure backend extraction, `TokenUsageAccumulator`, `extractTokenUsageFromSseJsonString`, bounded `createSseUsageScanner`. |
| `src/utils/requestHelper.ts` | Add optional `onDone?: () => void` callback to `createMonitoredClientStream`. |
| `src/services/payloadLogger.ts` | 24-column schema + incremental `ALTER TABLE` migration; persist and read token fields across D1, R2, and `memoryStore`. |
| `src/services/transactionRecorder.ts` | Lightweight usage capture in `WorkerTransactionRecorder` (zero `tee()`, bounded `clone()`, `response: null`) and `LocalTransactionRecorder`. |
| `ui/src/utils/logPayloadHelpers.ts` | Mirror pure token helpers (`LogTokenUsage`, `extractTokenUsageFromResponse`, `resolveLogTokenUsage`, `formatTokenCount`, `isCountTokensOnlyUsage`) and wire into `formatLogCardItem`. |
| `ui/src/i18n/locales/zh.ts` & `en.ts` | Add 8 `logs.token*` translation keys. |
| `ui/src/components/LogsView.tsx` | Optional minimal 3rd row on list cards, detail ribbon chip with i18n tooltip, legacy detail token backfill in list state. |
| `tests/tokenUsageHelper.test.ts` | Unit tests for extraction, accumulator, bounded SSE scanner, and backend-vs-UI parity. |
| `tests/payloadLogger.test.ts` | Updated 24-column assertion + real `LocalD1Database` incremental migration test + round-trip checks. |
| `tests/transactionRecorder.test.ts` | Worker zero-`tee()`, bounded `clone()`, early cancel/abort, non-2xx/oversized skip, and Local capture tests. |
| `tests/logPayloadHelpers.test.ts` | UI formatter/resolver tests + `LogsView` / i18n integration contract assertions. |

---

### Task 1: Shared `TokenUsage` Types & Backend Extraction / Bounded SSE Scanner

**Files:**
- Modify: `src/types/index.ts:215-314`
- Create: `src/utils/tokenUsageHelper.ts`
- Test: `tests/tokenUsageHelper.test.ts`

**Interfaces:**
- Consumes: none.
- Produces (`src/types/index.ts`):
  - `export interface TokenUsage { inputTokens: number | null; outputTokens: number | null; thoughtsTokens: number | null; cachedTokens: number | null; totalTokens: number | null; }`
  - `R2TransactionPayload.tokenUsage?: TokenUsage | null`
  - `LogItem`: optional `inputTokens?: number | null`, `outputTokens?: number | null`, `thoughtsTokens?: number | null`, `cachedTokens?: number | null`, `totalTokens?: number | null`
  - `LogDetailRecord.tokenUsage?: TokenUsage | null`
  - `SaveTransactionParams.tokenUsage?: TokenUsage | null`
- Produces (`src/utils/tokenUsageHelper.ts`):
  - `export function toNonNegIntOrNull(value: unknown): number | null`
  - `export function normalizeTokenUsage(raw: Partial<TokenUsage> | null | undefined): TokenUsage | null`
  - `export class TokenUsageAccumulator { pushEvent(event: unknown): void; result(): TokenUsage | null; }`
  - `export function extractTokenUsageFromResponse(payload: unknown): TokenUsage | null`
  - `export function extractTokenUsageFromSseJsonString(rawJson: string): TokenUsage | null`
  - `export interface SseUsageScanner { pushChunk(chunk: Uint8Array): void; finish(): void; }`
  - `export function createSseUsageScanner(onUsageEvent: (event: unknown) => void): SseUsageScanner`

- [ ] **Step 1: Write failing unit tests in `tests/tokenUsageHelper.test.ts`**

Create `tests/tokenUsageHelper.test.ts` covering:
- `toNonNegIntOrNull` accepts `0`, `42`, `12.9` (→ `12`), rejects `-1`, `NaN`, `Infinity`, `'10'`, `null`, `undefined`.
- `extractTokenUsageFromResponse` for:
  - Gemini `usageMetadata` with `promptTokenCount: 1000`, `cachedContentTokenCount: 600`, `candidatesTokenCount: 250`, `thoughtsTokenCount: 120`, `totalTokenCount: 1370` → `{ inputTokens: 1000, outputTokens: 250, thoughtsTokens: 120, cachedTokens: 600, totalTokens: 1370 }` (does NOT double-count cached).
  - Gemini `usageMetadata` missing `totalTokenCount` → computes `input + output + thoughts` (without adding `cachedTokens`).
  - Claude non-stream `usage` with `input_tokens: 400`, `output_tokens: 150`, `cache_read_input_tokens: 300`, `cache_creation_input_tokens: 100` → `{ inputTokens: 400, outputTokens: 150, thoughtsTokens: null, cachedTokens: 300, totalTokens: 950 }`.
  - Claude SSE event array merging `message_start.message.usage` (`input_tokens: 120, output_tokens: 0, cache_read_input_tokens: 50`) + `message_delta.usage` (`output_tokens: 45`) → `{ inputTokens: 120, outputTokens: 45, thoughtsTokens: null, cachedTokens: 50, totalTokens: 215 }`.
  - Claude SSE `message_start` only (simulating early cancel) → `{ inputTokens: 120, outputTokens: 0, thoughtsTokens: null, cachedTokens: null, totalTokens: 120 }`.
  - Gemini SSE event array where a later chunk updates `candidatesTokenCount` while omitting `promptTokenCount` (or passing `undefined`) → keeps earlier `inputTokens: 80` and updates `outputTokens: 30`.
  - Bare `count_tokens` responses: `{ input_tokens: 512 }` → `{ inputTokens: 512, outputTokens: null, thoughtsTokens: null, cachedTokens: null, totalTokens: 512 }`; `{ input_tokens: 0 }` → `{ inputTokens: 0, outputTokens: null, thoughtsTokens: null, cachedTokens: null, totalTokens: 0 }`; Gemini `{ totalTokens: 640 }` → `{ inputTokens: 640, outputTokens: null, thoughtsTokens: null, cachedTokens: null, totalTokens: 640 }`.
  - False-positive rejection: `{ type: 'message', input_tokens: 10 }` (has `type`), `{ candidates: [], totalTokens: 10 }` (has `candidates`), error objects, `GET /models`, `null`, malformed text → all return `null`.
  - Raw SSE text string (including `[DONE]`, non-JSON comments, missing trailing newline) extracts correctly.
- `extractTokenUsageFromSseJsonString` returns `null` immediately when no `"usageMetadata"` / `"usage"` substring exists (spy on `JSON.parse` not called), and extracts when present.
- `createSseUsageScanner`:
  - Mid-line chunk split + multi-byte UTF-8 character (`"你好世界"`) split across chunk boundary immediately preceding `usageMetadata` extracts `{ inputTokens: 15, outputTokens: 7, thoughtsTokens: null, cachedTokens: null, totalTokens: 22 }`.
  - Non-usage `content_block_delta` / `text` lines skip `JSON.parse` (assert with `vi.spyOn(JSON, 'parse')`).
  - Single line exceeding `65_536` bytes (e.g., `'data: {"candidates":[{"content":{"parts":[{"text":"' + 'A'.repeat(75_000) + '"}]}}],"usageMetadata":{"promptTokenCount":90,"candidatesTokenCount":30,"thoughtsTokenCount":10,"totalTokenCount":130}}\n'`) rescues `usageMetadata` from the last 2 KB tail!
  - Same oversized line carrying trailing Claude `"usage":{"output_tokens":77}` rescues `{ usage: { output_tokens: 77 } }`.
  - Final line with no trailing `\n` is processed on `finish()`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/tokenUsageHelper.test.ts`
Expected: FAIL with cannot resolve module `../src/utils/tokenUsageHelper`.

- [ ] **Step 3: Extend `src/types/index.ts` and implement `src/utils/tokenUsageHelper.ts`**

1. In `src/types/index.ts` right after `export type LogProtocol = 'claude' | 'gemini';`, add `export interface TokenUsage` and add the optional fields specified in the Interfaces block to `R2TransactionPayload`, `LogItem`, `LogDetailRecord`, and `SaveTransactionParams`.
2. In `src/utils/tokenUsageHelper.ts`:
   - Constants: `USAGE_HINT_RE = /"usageMetadata"|"usage"/`, `MAX_SSE_LINE_BYTES = 65_536`, `SSE_TAIL_BYTES = 2_048`.
   - Implement `toNonNegIntOrNull`, `normalizeTokenUsage`, `TokenUsageAccumulator`, `extractTokenUsageFromResponse`, `extractTokenUsageFromSseJsonString`, and `createSseUsageScanner`.
   - In `TokenUsageAccumulator`:
     - Track `hasAny`, `inputTokens`, `outputTokens`, `thoughtsTokens`, `cachedTokens`, `cacheCreationTokens`, `explicitTotalTokens`, and `protocol: 'gemini' | 'claude' | 'count' | null`.
     - Gemini branch (`usageMetadata` object): update each valid field; store `totalTokenCount` in `explicitTotalTokens`.
     - Claude branch (`message_start.message.usage`, `message_delta.usage`, or top-level `usage` object): merge valid `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`.
     - Bare count-tokens branch (`!hasCandidates && !hasUsageMetadata && !hasUsage && !hasContent && !hasType`): check `totalTokens` (Gemini) or `input_tokens` (Claude).
     - `result()`: return `null` when `!hasAny`; for Gemini return `explicitTotalTokens ?? sumDefined(inputTokens, outputTokens, thoughtsTokens)`; for Claude return `sumDefined(inputTokens, outputTokens, cachedTokens, cacheCreationTokens)`; for count return `inputTokens`.
   - In `createSseUsageScanner(onUsageEvent)`:
     - Keep `decoder = new TextDecoder()`, `lineBuf = ''`, `tailBuf = ''`, `isOversizedLine = false`, `inDataLine = false`.
     - On each `\n`: call `flushLine()` and reset state. Never let `lineBuf` grow past `MAX_SSE_LINE_BYTES`; when it exceeds `MAX_SSE_LINE_BYTES`, switch `isOversizedLine = true`, copy `lineBuf.slice(-SSE_TAIL_BYTES)` into `tailBuf`, clear `lineBuf`, and for subsequent chunks of the same line keep only `(tailBuf + segment).slice(-SSE_TAIL_BYTES)`.
     - On `flushLine()`:
       - Normal line: trim, require `startsWith('data:')`, strip `data:` prefix, ignore empty / `[DONE]`, require `USAGE_HINT_RE.test(dataStr)`, then `JSON.parse` and emit via `onUsageEvent`.
       - Oversized line: only if `inDataLine` (first 5+ trimmed chars started with `data:`), search `tailBuf` for the last `"usageMetadata"` or `"usage"` key, skip whitespace + `:`, and extract the balanced JSON `{...}` object via a small brace/string/escape depth walker (`extractBalancedJsonObject(str, startIdx)`). If balanced and valid JSON, emit `{ usageMetadata: parsed }` or `{ usage: parsed }`.
     - On `finish()`: flush `decoder.decode()` through the same chunk handler, then call `flushLine()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/tokenUsageHelper.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types/index.ts src/utils/tokenUsageHelper.ts tests/tokenUsageHelper.test.ts
git commit -m "feat(logs): add TokenUsage types, dual-protocol extractor, and bounded SSE scanner"
```

---

### Task 2: Non-Destructive D1 Migration & `PayloadLogger` Token Persistence

**Files:**
- Modify: `src/services/payloadLogger.ts:1-15,969-1022,1289-1395,1514-1555,1615-1647,1688-1797`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Consumes: `TokenUsage`, `R2TransactionPayload`, `LogItem`, `LogDetailRecord`, `SaveTransactionParams` from `src/types/index.ts`; `extractTokenUsageFromResponse`, `normalizeTokenUsage` from `src/utils/tokenUsageHelper.ts`.
- Produces: `PayloadLogger.saveTransaction`, `PayloadLogger.listLogs`, `PayloadLogger.getLogDetail` persisting and returning `tokenUsage` (in `R2TransactionPayload` / `LogDetailRecord` / `memoryStore`) and flat `inputTokens`, `outputTokens`, `thoughtsTokens`, `cachedTokens`, `totalTokens` (in D1 `request_logs` and `LogItem`).

- [ ] **Step 1: Write failing tests and update the column-count assertion in `tests/payloadLogger.test.ts`**

1. In the existing R2+D1 test (`tests/payloadLogger.test.ts:469-543`):
   - Update `response` in the `saveTransaction` call to include `usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 30 }`.
   - Update `expect(d1Rows[0]).toHaveLength(19);` to `expect(d1Rows[0]).toHaveLength(24);`.
   - Assert the INSERT SQL contains `input_tokens`, `output_tokens`, `thoughts_tokens`, `cached_tokens`, `total_tokens` and bound args `[19..23]` equal `[120, 45, null, 30, 195]`.
   - Assert `parsedStored.tokenUsage` and `detail?.tokenUsage` equal `{ inputTokens: 120, outputTokens: 45, thoughtsTokens: null, cachedTokens: 30, totalTokens: 195 }`.
   - Also check the D1 fallback row mapping in the mock `first()` includes `r[19..23]`.
2. Add a new test using a real temporary `LocalD1Database` (using `os.tmpdir()` + `fs.rmSync` in `finally`):
   - Pre-create a legacy 19-column `request_logs` table (containing `r2_key`, without token columns) and insert 1 legacy row (`id: 'legacy-1'`, `date: '2026-12-24'`, `hour: '10'`).
   - Run `payloadLogger.saveTransaction({ DB: db.asD1Database() }, ...)` for `'new-1'` with `tokenUsage: { inputTokens: 500, outputTokens: 120, thoughtsTokens: 80, cachedTokens: 200, totalTokens: 700 }`.
   - Call `payloadLogger.listLogs({ DB: db.asD1Database() }, 1, 10, '2026-12-24', '10')`:
     - Assert `total === 2` (legacy row preserved, table NOT dropped).
     - Assert `'legacy-1'` has all 5 token fields `null`.
     - Assert `'new-1'` has `inputTokens: 500, outputTokens: 120, thoughtsTokens: 80, cachedTokens: 200, totalTokens: 700`.
   - Call `payloadLogger.getLogDetail({ DB: db.asD1Database() }, '2026-12-24', '10', newRow.filename)` and assert `detail?.tokenUsage` matches; call `getLogDetail` for `'legacy-1'` and assert `detail?.tokenUsage === null`.
   - Also verify `params.tokenUsage: null` overrides response extraction (even when `response` contains `usage`, explicit `tokenUsage: null` writes `null`).
   - Also verify `memoryStore` fallback (no `DB`, no `STORAGE_BUCKET`) exposes flat token fields on `listLogs` and `tokenUsage` on `getLogDetail`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL on 19 vs 24 columns and missing token fields.

- [ ] **Step 3: Implement incremental migration and persistence in `src/services/payloadLogger.ts`**

1. Define `TOKEN_COLUMNS = ['input_tokens', 'output_tokens', 'thoughts_tokens', 'cached_tokens', 'total_tokens'] as const;` and a tiny helper `toTokenUsageFromD1Row(row: Record<string, unknown>): TokenUsage | null` + `toNullableTokenNumber(val: unknown): number | null`.
2. In `ensureD1Schema(db)`:
   - Keep the existing pre-R2 check (`columns.length > 0 && !columns.includes('r2_key')` → `DROP TABLE IF EXISTS request_logs`).
   - Update `createTableSql` to include `input_tokens INTEGER, output_tokens INTEGER, thoughts_tokens INTEGER, cached_tokens INTEGER, total_tokens INTEGER`.
   - When `columns.length > 0 && columns.includes('r2_key')`, queue one single-line `ALTER TABLE request_logs ADD COLUMN ${col} INTEGER` statement per missing column into the same `db.batch(...)` (after `CREATE TABLE IF NOT EXISTS` / before or alongside index creation; sequential `prepare().run()` fallback when `db.batch` is absent).
3. In `saveTransaction`:
   - Resolve `tokenUsage`:
     - If `params.tokenUsage !== undefined`: `normalizeTokenUsage(params.tokenUsage)`.
     - Else if `resolvedStatus >= 200 && resolvedStatus < 300 && params.response !== null && params.response !== undefined`: `extractTokenUsageFromResponse(params.response)`.
     - Else `null`.
   - Include `tokenUsage` on `memoryRecord` and `metadataOnly` (R2 payload).
   - Update `INSERT INTO request_logs` to bind all 24 columns (`tokenUsage?.inputTokens ?? null`, etc.).
4. In `listLogs`:
   - Append `input_tokens as inputTokens, output_tokens as outputTokens, thoughts_tokens as thoughtsTokens, cached_tokens as cachedTokens, total_tokens as totalTokens` to both D1 `SELECT` statements.
   - Map all 5 fields via `toNullableTokenNumber` on both the D1 path and the `memoryStore` fallback path.
5. In `getLogDetail`:
   - R2 path returns `tokenUsage: normalizeTokenUsage(parsed.tokenUsage)`.
   - D1 fallback path returns `tokenUsage: toTokenUsageFromD1Row(row)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "feat(logs): add non-destructive D1 token columns and persistence"
```

---

### Task 3: `createMonitoredClientStream` Completion Hook & Dual-Mode `TransactionRecorder` Usage Extraction

**Files:**
- Modify: `src/utils/requestHelper.ts:96-128`
- Modify: `src/services/transactionRecorder.ts:1-473`
- Test: `tests/transactionRecorder.test.ts`

**Interfaces:**
- Consumes: `TokenUsage` (`src/types/index.ts`); `TokenUsageAccumulator`, `createSseUsageScanner`, `extractTokenUsageFromResponse`, `extractTokenUsageFromSseJsonString` (`src/utils/tokenUsageHelper.ts`); `payloadLogger.saveTransaction(..., { tokenUsage })` (`src/services/payloadLogger.ts`).
- Produces:
  - `createMonitoredClientStream(rawClientStream: ReadableStream<Uint8Array>, onCancel: () => void, onDone?: () => void): ReadableStream<Uint8Array>`
  - `WorkerTransactionRecorder` & `LocalTransactionRecorder` passing extracted `tokenUsage` to `payloadLogger.saveTransaction` while keeping `WorkerTransactionRecorder`'s `response: null` and zero-`stream.tee()` guarantees.

- [ ] **Step 1: Write failing tests in `tests/transactionRecorder.test.ts`**

Add tests (keeping existing assertions for `no tee()`, `response: null`, `GET /models`, `enableTransactionLogs: false`, and HTML/broken JSON/image omission intact):
1. `WorkerTransactionRecorder` direct SSE (Gemini) stream:
   - Spies on `stream.tee` → NOT called.
   - Delivers exact original SSE bytes (including > 64 KB single-line chunk before `usageMetadata`).
   - Persists `response: null` and `tokenUsage: { inputTokens: 100, outputTokens: 40, thoughtsTokens: 15, cachedTokens: 20, totalTokens: 155 }`.
2. `WorkerTransactionRecorder` `claude-proxy` SSE stream:
   - Emits transformed Claude SSE containing `ProxyChunk`.
   - Persists `response: null` and `tokenUsage` reflecting `message_start` + `message_delta` (with `thoughtsTokens: null` since `geminiProxyConverter` already folds thoughts into `output_tokens`).
3. `WorkerTransactionRecorder` early client cancel on Claude direct SSE stream:
   - Reader receives `message_start` (`input_tokens: 120, output_tokens: 0`) and cancels before `message_delta`.
   - `saveTransaction` spy called exactly once with `response: null` and `tokenUsage.inputTokens === 120`.
4. `WorkerTransactionRecorder` `AbortSignal` abort on direct SSE stream:
   - Aborting `c.req.raw.signal` finalizes exactly once without double writes.
5. `WorkerTransactionRecorder` non-streaming JSON:
   - With `parsedResponse` carrying Claude `usage`: `clone()` NOT called, `response: null`, `tokenUsage` persisted.
   - Eligible 2xx `POST /v1/messages` with `Content-Type: application/json` and body carrying `usage`: caller still consumes original `upstreamRes.text()` cleanly, `response: null`, `tokenUsage` persisted.
   - `4xx`/`5xx`, `text/html`, `GET` non-models path, `content-length > 2_097_152`, and `content-length` absent with body `> 512_000` bytes: `clone()` NOT called (or bounded read returns `null` for unknown-length oversized body), `response: null`, `tokenUsage: null`.
6. `LocalTransactionRecorder`:
   - Existing direct SSE, `claude-proxy` SSE, and raw JSON test asserts BOTH `response !== null` AND extracted `tokenUsage` on `l-proxy` (and a Gemini `usageMetadata` case on `l-direct` and `l-json`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/transactionRecorder.test.ts`
Expected: FAIL because `WorkerTransactionRecorder` and `LocalTransactionRecorder` do not emit/populate `tokenUsage`.

- [ ] **Step 3: Extend `createMonitoredClientStream` and update `src/services/transactionRecorder.ts`**

1. In `src/utils/requestHelper.ts`, add optional 3rd parameter `onDone?: () => void` to `createMonitoredClientStream`, guarded with `let doneTriggered = false;` so `onDone?.()` fires once when `reader.read()` returns `{ done: true }` (before `controller.close()`), without firing `onCancel` on normal completion.
2. In `src/services/transactionRecorder.ts`:
   - Add private helpers:
     - `isSuccessfulStatus(status: number): boolean` (`status >= 200 && status < 300`).
     - `isEligibleUsageJsonRoute(txCtx: TransactionBaseContext): boolean` (`isSuccessfulStatus(txCtx.status)`, `method === 'POST'`, `reqPath` matches `/messages` (including `/count_tokens`), `:generateContent`, or `:countTokens`).
     - `MAX_WORKER_JSON_CONTENT_LENGTH = 2_097_152`, `MAX_WORKER_JSON_READ_BYTES = 512_000`.
     - `readBoundedJsonUsage(res: Response, maxBytes: number): Promise<TokenUsage | null>` reading chunks from `res.body.getReader()`, cancelling and returning `null` if accumulated byte length exceeds `maxBytes`, otherwise decoding UTF-8, `JSON.parse`, and returning `extractTokenUsageFromResponse(parsed)`.
   - In `WorkerTransactionRecorder.recordStreamResponse`:
     - If `txCtx.enableTransactionLogs === false`, return the raw stream or `options.upstreamBody.pipeThrough(createGeminiToClaudeSseTransformStream(options.proxyModelName || ''))`.
     - If `!isSuccessfulStatus(txCtx.status)`, schedule immediate `saveTransaction(..., { response: null, tokenUsage: null, isStream: true, durationMs: Date.now() - txCtx.startTime })` and return raw/transformed stream with zero extra wrappers.
     - Otherwise:
       - Create `usageAcc = new TokenUsageAccumulator()`, `finalized = false`, `resolveCompletion`, `completionPromise`, and `onAbort`.
       - Call `scheduleBackgroundTask(c, completionPromise)` immediately before returning so Workers keep the isolate alive until stream completion/cancel/abort.
       - `finalize()` guards on `finalized`, removes `abort` listener from `c.req?.raw?.signal`, awaits `payloadLogger.saveTransaction(c.env, { ..., response: null, isStream: true, durationMs: Date.now() - txCtx.startTime, tokenUsage: usageAcc.result() })`, and resolves `completionPromise` in `finally`.
       - If `c.req?.raw?.signal?.aborted`, call `void finalize()` immediately; else attach `{ once: true }` listener.
       - `mode === 'direct'`: pipe `options.upstreamBody` through a pass-through `TransformStream<Uint8Array, Uint8Array>` where `transform(chunk, controller)` enqueues `chunk` first then calls `scanner.pushChunk(chunk)`, and `flush()` calls `scanner.finish()` then `void finalize()`.
       - `mode === 'claude-proxy'`: pass `onEvent: (ev) => usageAcc.pushEvent(ev)` directly to `createGeminiToClaudeSseTransformStream`.
       - Wrap the readable side with `createMonitoredClientStream(rawReadable, () => { void finalize(); }, () => { void finalize(); })` and return it.
   - In `WorkerTransactionRecorder.recordJsonResponse`:
     - Keep `isMetadataModelsGetRequest` branch unchanged (explicitly pass `tokenUsage: null`).
     - If `options.parsedResponse !== undefined`: compute `tokenUsage = isSuccessfulStatus(txCtx.status) ? extractTokenUsageFromResponse(options.parsedResponse) : null`, save `response: null, tokenUsage` (zero `clone()`).
     - Else if `isEligibleUsageJsonRoute(txCtx)` && `isJsonContentType(options.upstreamRes.headers.get('content-type'))` && `options.upstreamRes.body` && (`!contentLengthHeader` || valid numeric `<= MAX_WORKER_JSON_CONTENT_LENGTH`): clone `options.upstreamRes`, schedule background task calling `readBoundedJsonUsage(resClone, MAX_WORKER_JSON_READ_BYTES)` and saving `response: null, tokenUsage`.
     - Else: save immediately with `response: null, tokenUsage: null` (zero `clone()`).
   - In `LocalTransactionRecorder`:
     - `claude-proxy` SSE: instantiate `usageAcc = new TokenUsageAccumulator()`, call `usageAcc.pushEvent(ev)` inside existing `onEvent`, pass `tokenUsage: isSuccessfulStatus(txCtx.status) ? usageAcc.result() : null`.
     - `direct` SSE: compute `tokenUsage` when `isSuccessfulStatus(txCtx.status)` from `responseObj !== undefined ? extractTokenUsageFromResponse(responseObj) : extractTokenUsageFromSseJsonString(rawResponseSerialized)`.
     - Non-stream JSON with `parsedResponse`: pass `tokenUsage: isSuccessfulStatus(txCtx.status) ? extractTokenUsageFromResponse(options.parsedResponse) : null`.
     - Non-stream JSON with `resClone`: pass `tokenUsage` extracted from the already-parsed `parsed` object inside the existing JSON branch when `isSuccessfulStatus(txCtx.status)` (zero extra `JSON.parse`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/transactionRecorder.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/utils/requestHelper.ts src/services/transactionRecorder.ts tests/transactionRecorder.test.ts
git commit -m "feat(logs): extract token usage in Worker and Local transaction recorders"
```

---

### Task 4: Frontend Token Helpers, Parity Tests, Bilingual i18n & `LogsView` UI

**Files:**
- Modify: `ui/src/utils/logPayloadHelpers.ts:7-45,167-241`
- Modify: `ui/src/i18n/locales/zh.ts:360-367`
- Modify: `ui/src/i18n/locales/en.ts:367-374`
- Modify: `ui/src/components/LogsView.tsx:3-48,335-361,448-452,850-876,1122-1155`
- Test: `tests/tokenUsageHelper.test.ts` (parity check), `tests/logPayloadHelpers.test.ts`

**Interfaces:**
- Consumes: `LogItem` flat token fields (`inputTokens`, `outputTokens`, `thoughtsTokens`, `cachedTokens`, `totalTokens`), `LogDetailRecord.tokenUsage`, and legacy `log.response` returned by `/api/admin/logs*`.
- Produces (`ui/src/utils/logPayloadHelpers.ts`):
  - `export interface LogTokenUsage { inputTokens: number | null; outputTokens: number | null; thoughtsTokens: number | null; cachedTokens: number | null; totalTokens: number | null; }`
  - `export function extractTokenUsageFromResponse(payload: unknown): LogTokenUsage | null`
  - `export function resolveLogTokenUsage(log: unknown): LogTokenUsage | null`
  - `export function formatTokenCount(value: number): string`
  - `export function isCountTokensOnlyUsage(usage: LogTokenUsage): boolean`
  - `LogListItemInput` extended with optional `inputTokens`, `outputTokens`, `thoughtsTokens`, `cachedTokens`, `totalTokens`, `tokenUsage`
  - `FormattedLogCardItem.tokenUsage: LogTokenUsage | null`

- [ ] **Step 1: Write failing UI helper, parity, and integration contract tests**

1. In `tests/tokenUsageHelper.test.ts`, import `extractTokenUsageFromResponse as extractUiTokenUsage` from `../ui/src/utils/logPayloadHelpers` and assert deep equality against backend `extractTokenUsageFromResponse` across shared Gemini, Claude non-stream, Claude SSE array, Gemini SSE array, `countTokens` (including `0`), error, and raw SSE string fixtures.
2. In `tests/logPayloadHelpers.test.ts`:
   - `formatTokenCount`: `0` → `'0'`, `842` → `'842'`, `999` → `'999'`, `1000` → `'1k'`, `1240` → `'1.2k'`, `45000` → `'45k'`, `1500000` → `'1.5M'`, `2000000` → `'2M'`.
   - `isCountTokensOnlyUsage`: `true` when only `inputTokens` is non-null; `false` when `outputTokens`, `thoughtsTokens`, or `cachedTokens` is non-null.
   - `resolveLogTokenUsage`:
     - Flat D1 fields take precedence over `tokenUsage` and `response`.
     - Nested `tokenUsage` takes precedence over `response`.
     - Falls back to `response` when stored fields are absent/null.
     - Returns `null` when all fields are `null` OR all present numeric fields sum to `0` (e.g. `{ inputTokens: 0, outputTokens: 0, totalTokens: 0 }`).
   - `formatLogCardItem` returns populated `tokenUsage` when present and `null` when absent or all-zero.
   - Integration contract check in `tests/logPayloadHelpers.test.ts` verifying `zh.ts` and `en.ts` define all 8 keys (`tokenUnit`, `tokenThoughtsShort`, `tokenCachedShort`, `tokenTooltipInput`, `tokenTooltipOutput`, `tokenTooltipThoughts`, `tokenTooltipCached`, `tokenTooltipTotal`), and `LogsView.tsx` uses `resolveLogTokenUsage`, `formatTokenCount`, and `isCountTokensOnlyUsage`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/tokenUsageHelper.test.ts tests/logPayloadHelpers.test.ts`
Expected: FAIL because UI helpers, i18n keys, and `LogsView` wiring do not exist yet.

- [ ] **Step 3: Implement UI helpers, i18n keys, and `LogsView.tsx` updates**

1. In `ui/src/utils/logPayloadHelpers.ts`:
   - Implement `LogTokenUsage`, `extractTokenUsageFromResponse` (exact parity with `src/utils/tokenUsageHelper.ts`), `resolveLogTokenUsage`, `formatTokenCount`, `isCountTokensOnlyUsage`.
   - Extend `LogListItemInput` and `FormattedLogCardItem`, returning `tokenUsage: resolveLogTokenUsage(log)` from `formatLogCardItem`.
2. In `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`, add under `logs`:
   - `zh.ts`: `tokenUnit: 'tok'`, `tokenThoughtsShort: '思'`, `tokenCachedShort: '缓'`, `tokenTooltipInput: '输入'`, `tokenTooltipOutput: '输出'`, `tokenTooltipThoughts: '思考'`, `tokenTooltipCached: '缓存命中'`, `tokenTooltipTotal: '总计'`.
   - `en.ts`: `tokenUnit: 'tok'`, `tokenThoughtsShort: 'think'`, `tokenCachedShort: 'cache'`, `tokenTooltipInput: 'Input'`, `tokenTooltipOutput: 'Output'`, `tokenTooltipThoughts: 'Thinking'`, `tokenTooltipCached: 'Cached'`, `tokenTooltipTotal: 'Total'`.
3. In `ui/src/components/LogsView.tsx`:
   - Import `Zap` from `lucide-react` and `formatTokenCount`, `isCountTokensOnlyUsage`, `resolveLogTokenUsage` from `../utils/logPayloadHelpers`.
   - Compute `const detailTokenUsage = useMemo(() => resolveLogTokenUsage(selectedLog), [selectedLog]);`.
   - Add a `formatTokenTooltip(usage)` helper inside `LogsView` formatting every non-null field (`Input`, `Output`, `Thinking`, `Cached`, `Total`) with `toLocaleString()` and the `logs.tokenTooltip*` i18n labels.
   - In `loadDetail` (right after the existing `reqSize` state sync around lines 351–360), compute `const resolvedDetailTokens = resolveLogTokenUsage(enriched);` and if present, backfill the 5 flat fields (`inputTokens`, `outputTokens`, `thoughtsTokens`, `cachedTokens`, `totalTokens`) on the matching list row in `setLogs` when that row has no existing token data (`resolveLogTokenUsage(l) === null`).
   - Also enrich `enriched` with `tokenUsage: data.tokenUsage ?? log.tokenUsage ?? null` and keep flat token fields merged cleanly.
   - Left master card (right after Row 2 closing `</div>`): render optional Row 3 only when `card.tokenUsage !== null`:
     - Container: `flex items-center gap-2 mt-1 text-[10px] font-mono tabular-nums text-[var(--text-muted)] overflow-hidden whitespace-nowrap`
     - Count-only: `<Zap className="w-2.5 h-2.5 shrink-0" />` + `<span>{formatTokenCount(card.tokenUsage.inputTokens!)} {t('logs.tokenUnit', 'tok')}</span>`.
     - Standard: `↑{formatTokenCount(in)}` / `↓{formatTokenCount(out)}` in `text-[var(--text-secondary)]`; if `thoughtsTokens !== null && thoughtsTokens > 0`, add `· {t('logs.tokenThoughtsShort', '思')} {formatTokenCount(thoughtsTokens)}` in `text-purple-700 dark:text-purple-300`; if `cachedTokens !== null && cachedTokens > 0`, add `· {t('logs.tokenCachedShort', '缓')} {formatTokenCount(cachedTokens)}` in `text-cyan-700 dark:text-cyan-400`.
   - Right detail metadata ribbon (immediately after Payload Size `HardDrive` chip and before Timestamp `Clock` chip): render chip only when `detailTokenUsage !== null`:
     - Chip class: `ui-badge-neutral px-2 py-0.5 rounded inline-flex items-center gap-1 text-[11px] font-mono tabular-nums shrink-0`, `title={formatTokenTooltip(detailTokenUsage)}`.
     - Icon: `<Zap className="w-3 h-3 text-[var(--text-muted)] inline shrink-0" />`.
     - Exact comma-formatted counts (`toLocaleString()`), same count-only vs standard rules and paired `purple` / `cyan` accents.

- [ ] **Step 4: Run targeted tests, then full check and build**

Run: `npx vitest run tests/tokenUsageHelper.test.ts tests/logPayloadHelpers.test.ts tests/themeColorSystem.test.ts tests/enterpriseUiPolish.test.ts`
Expected: PASS

Run: `npm run check && npm run build`
Expected: `typecheck` passes with 0 errors, `format:check` passes (run `npm run format` if needed, then re-run `npm run check`), all Vitest suites pass, and `npm run build` succeeds.

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/logPayloadHelpers.ts ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/components/LogsView.tsx tests/tokenUsageHelper.test.ts tests/logPayloadHelpers.test.ts
git commit -m "feat(logs): display token usage stats on log cards and detail ribbon"
```
