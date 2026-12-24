# Request Logs Token Usage Statistics Display Design Specification

- **Date**: 2026-12-24
- **Status**: Draft (Ready for User Spec Review)
- **Target**: `app-hub` Gateway (Cloudflare Workers + Local Node Runtime) & Request Logs UI

---

## 1. Background, Intent & Scope

### 1.1 Intended Outcome

Expose per-request token usage statistics directly inside the Request Logs view (`LogsView`) so operators can inspect prompt, completion, thinking, cached, and total token counts at a glance while browsing logs and inspecting individual transactions.

### 1.2 Agreed Scope & Constraints

- **Display scope**: **Log list cards + detail metadata ribbon** (no period/hour summary bar in this change).
- **Runtime coverage**: **Both Local Node and Cloudflare Workers**.
  - Local Node (`LocalTransactionRecorder`, `ENABLE_RESPONSE_LOGS=true`) keeps full response logging and extracts token usage from the already-available response payloads.
  - Cloudflare Workers (`WorkerTransactionRecorder`, `ENABLE_RESPONSE_LOGS=false`) keeps `response: null` for generation/count requests (no full response buffering, parsing, or R2 response storage) while performing lightweight, bounded usage-only extraction.
- **List card layout**: **Optional minimal 3rd row** rendered only when usable token data exists; rows 1 and 2 remain untouched. Requests without token usage (such as `GET /models` or failed requests) do not gain extra row height.
- **Historical compatibility**: Zero-downtime D1 schema migration using `ALTER TABLE ADD COLUMN` (no `DROP TABLE` on existing R2-era tables). When inspecting legacy logs whose D1 token columns are `NULL`, the UI falls back to parsing `log.response` on the client if present.
- **Layer & architecture discipline**:
  - Zero changes required to `src/routes/claudeDirectRoutes.ts`, `src/routes/geminiDirectRoutes.ts`, `src/routes/adminRoutes.ts`, `DashboardView`, `ConversationView`, or `SseStreamPreview`.
  - Strict TypeScript with zero new `any`; explicit return types on all public functions and methods.
  - Strict compliance with `tests/themeColorSystem.test.ts` (no `slate-*`, no `indigo-*`, no bare `text-zinc-400`, no unpaired light pastel `text-{hue}-(300|400)`).
  - Non-blocking TTFB: client responses return immediately without awaiting D1/R2 writes or full stream buffering.

### 1.3 Non-Goals

- Date/hour aggregate token summary strips in `LogsView`.
- Token usage charts or changes to `/api/admin/stats` and `DashboardView`.
- Cost / pricing estimation.
- Backfilling historical R2 objects into D1 via batch jobs (legacy detail views already fall back to parsing `log.response`).

---

## 2. Architecture & Data Flow

```
Upstream Response (Claude / Gemini, JSON / SSE, Direct / Proxy / Passthrough)
       │
       ├──► LocalTransactionRecorder (ENABLE_RESPONSE_LOGS=true)
       │      ├── direct SSE: collectSseStreamJsonPayload → extractTokenUsageFromSseJsonString()
       │      ├── claude-proxy SSE: onEvent → TokenUsageAccumulator (O(1) memory)
       │      └── JSON: parsedResponse / clone().text() → extractTokenUsageFromResponse()
       │
       └──► WorkerTransactionRecorder (ENABLE_RESPONSE_LOGS=false, response stays null)
              ├── direct SSE: pass-through TransformStream (NO stream.tee()) +
              │               createMonitoredClientStream (cancel hook) +
              │               substring-gated line scanner → TokenUsageAccumulator
              ├── claude-proxy SSE: existing transform's onEvent → TokenUsageAccumulator
              └── JSON:
                    ├── parsedResponse provided → extractTokenUsageFromResponse() (NO clone())
                    ├── eligible 2xx POST JSON → bounded clone() (≤512KB read cap) → extract
                    └── all other responses → NO clone(), tokenUsage: null
       │
       ▼ (scheduleBackgroundTask / c.executionCtx.waitUntil)
PayloadLogger.saveTransaction(env, { ..., tokenUsage })
       ├── D1 request_logs: 5 nullable INTEGER columns (via incremental ALTER TABLE)
       ├── R2 payload JSON: optional tokenUsage object (when bucket bound)
       └── memoryStore: tokenUsage field (when bucket unbound or R2 put fails)
       │
       ▼
GET /api/admin/logs ──► LogItem flat fields (inputTokens, outputTokens, thoughtsTokens, cachedTokens, totalTokens)
GET /api/admin/logs/:date/:hour/:filename ──► LogDetailRecord.tokenUsage (or reconstructed from D1 columns)
       │
       ▼
ui/src/utils/logPayloadHelpers.ts (resolveLogTokenUsage, formatTokenCount, formatLogTokenSummary)
       ├── Uses flat D1 fields or detail tokenUsage first
       └── Falls back to parsing log.response for legacy logs missing stored token fields
       │
       ▼
ui/src/components/LogsView.tsx
       ├── Left list card: optional compact 3rd row (only when positive token usage exists)
       └── Right detail ribbon: token usage chip between Payload Size and Timestamp (with full tooltip)
```

---

## 3. Canonical Data Model & Protocol Extraction Rules

### 3.1 `TokenUsage` Type (`src/types/index.ts`)

Add a shared type and extend `LogItem`, `LogDetailRecord`, `R2TransactionPayload`, and `SaveTransactionParams`:

```ts
export interface TokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
  cachedTokens: number | null;
  totalTokens: number | null;
}
```

- `LogItem`: add optional flat fields `inputTokens?: number | null`, `outputTokens?: number | null`, `thoughtsTokens?: number | null`, `cachedTokens?: number | null`, `totalTokens?: number | null`.
- `LogDetailRecord`: add optional `tokenUsage?: TokenUsage | null`.
- `R2TransactionPayload`: add optional `tokenUsage?: TokenUsage | null`.
- `SaveTransactionParams`: add optional `tokenUsage?: TokenUsage | null`.

All numeric values are normalized by `toNonNegIntOrNull(value)`: finite numbers `>= 0` are returned via `Math.trunc(value)`; everything else (`undefined`, `null`, `NaN`, negative, `Infinity`, non-number) becomes `null`.

### 3.2 Dual-Protocol Mapping Semantics

| Source Format                                                                     | `inputTokens`                     | `outputTokens`                       | `thoughtsTokens`                  | `cachedTokens`                   | `totalTokens`                                                                      |
| --------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------ | --------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------- |
| **Gemini** (`usageMetadata`)                                                      | `promptTokenCount`                | `candidatesTokenCount`               | `thoughtsTokenCount`              | `cachedContentTokenCount`        | `totalTokenCount ?? sumDefined(input, output, thoughts)`                           |
| **Claude** (`usage`, or merged `message_start.message.usage` + `message_delta.usage`) | `input_tokens`                    | `output_tokens`                      | `null`                            | `cache_read_input_tokens`        | `sumDefined(input, output, cached, cache_creation_input_tokens)`                   |
| **Claude Proxy** (emitted Claude events/JSON from `geminiProxyConverter`)         | `input_tokens`                    | `output_tokens` (already includes thoughts) | `null`                     | `cache_read_input_tokens`        | `sumDefined(input, output, cached, cache_creation_input_tokens)`                   |
| **Gemini `countTokens`** (`{ totalTokens }`)                                      | `totalTokens`                     | `null`                               | `null`                            | `null`                           | `totalTokens`                                                                      |
| **Claude `count_tokens`** (`{ input_tokens }`)                                    | `input_tokens`                    | `null`                               | `null`                            | `null`                           | `input_tokens`                                                                     |
| **Non-usage / errors / `GET /models`**                                            | `null`                            | `null`                               | `null`                            | `null`                           | `null` (entire `tokenUsage` object is `null`)                                      |

Important anti-double-counting rules:
1. Per Gemini API semantics, `promptTokenCount` already includes `cachedContentTokenCount`. `cachedContentTokenCount` is never added again when computing `totalTokens`.
2. In `claude-proxy` mode, `geminiProxyConverter` already sums `candidatesTokenCount + thoughtsTokenCount` into Claude `output_tokens`. Extracting from the emitted Claude events leaves `thoughtsTokens: null`, preventing double counting.
3. For Claude `cache_creation_input_tokens`, no dedicated D1 column is added (YAGNI), but when present as a non-negative integer it is included in `totalTokens` so total matches total processed tokens.
4. Bare top-level `totalTokens` or `input_tokens` is treated as a `countTokens` response only when `candidates`, `usageMetadata`, `usage`, `content`, and `type` are absent from the object.

### 3.3 Backend Helper Module (`src/utils/tokenUsageHelper.ts`)

Pure, zero-I/O, zero-`any` module exporting:

- `TokenUsageAccumulator`:
  - `pushEvent(event: unknown): void` — inspects `usageMetadata` (Gemini) or `message_start.message.usage` / `message_delta.usage` / `usage` (Claude). Overwrites individual fields only when the incoming event carries a valid non-negative integer, so `message_delta`'s final `output_tokens` updates `message_start`'s initial `0` while keeping `message_start`'s `input_tokens` intact.
  - `result(): TokenUsage | null` — returns normalized `TokenUsage` with derived `totalTokens`, or `null` if no usage field was ever observed.
- `extractTokenUsageFromResponse(payload: unknown): TokenUsage | null` — handles single JSON objects (Gemini response, Claude response, `countTokens` responses), SSE event arrays (iterating via `TokenUsageAccumulator`), and raw SSE text strings (scanning `data:` lines containing `"usageMetadata"` or `"usage"`).
- `extractTokenUsageFromSseJsonString(rawJson: string): TokenUsage | null` — fast-path helper for `LocalTransactionRecorder` direct SSE mode: returns `null` immediately when neither `"usageMetadata"` nor `"usage"` appears in `rawJson`; otherwise parses and feeds into `TokenUsageAccumulator`.
- `createSseUsageScanner(onUsageEvent?: (event: unknown) => void)` — stateful byte/text line scanner used by `WorkerTransactionRecorder` direct SSE pass-through:
  - Decodes incoming `Uint8Array` chunks with `TextDecoder({ stream: true })` (plus `finish()` flush).
  - Maintains a bounded line buffer (`MAX_LINE_BYTES = 65_536`).
  - Only invokes `JSON.parse` on complete `data:` lines that contain `"usageMetadata"` or `"usage"` (skipping 99%+ of pure content-delta chunks with zero JSON allocation).
  - If a single line exceeds 64 KB without a newline, enters tail-preservation mode: stops buffering earlier bytes of that line and retains only the last 2 KB tail (`TAIL_BYTES = 2_048`) to rescue `"usageMetadata":{...}` or `"usage":{...}` via a tiny balanced-brace object extractor at line end; if no complete balanced usage object exists in the tail, skips the line safely without unbounded memory growth.
  - Always passes through raw bytes to the client untouched.

---

## 4. Storage Layer & Incremental D1 Migration (`src/services/payloadLogger.ts`)

### 4.1 Schema & Non-Destructive Migration

Keep the existing legacy pre-R2 check (`columns.length > 0 && !columns.includes('r2_key')` → drop table). For fresh databases, `CREATE TABLE IF NOT EXISTS request_logs` includes all 24 columns:

- Existing 19 columns unchanged (`id`, `timestamp`, `date`, `hour`, `filename`, `r2_key`, `protocol`, `req_path`, `method`, `status`, `duration_ms`, `original_model`, `target_model`, `is_stream`, `client_key_masked`, `server_index`, `server_name`, `req_size`, `res_size`).
- 5 new nullable columns:
  - `input_tokens INTEGER`
  - `output_tokens INTEGER`
  - `thoughts_tokens INTEGER`
  - `cached_tokens INTEGER`
  - `total_tokens INTEGER`

For existing R2-era tables (`columns.length > 0 && columns.includes('r2_key')`), check each column in `TOKEN_COLUMNS` and run a single-line statement for every missing column (never multi-line `db.exec()`):

```sql
ALTER TABLE request_logs ADD COLUMN input_tokens INTEGER
ALTER TABLE request_logs ADD COLUMN output_tokens INTEGER
ALTER TABLE request_logs ADD COLUMN thoughts_tokens INTEGER
ALTER TABLE request_logs ADD COLUMN cached_tokens INTEGER
ALTER TABLE request_logs ADD COLUMN total_tokens INTEGER
```

Statements are executed via `db.batch(...)` when available or sequentially via `db.prepare(sql).run()` otherwise. Historical rows retain all existing data and read back `NULL` for the new columns.

### 4.2 Write & Read Paths

- **`saveTransaction`**:
  - Resolve `tokenUsage`:
    - If `params.tokenUsage !== undefined`: normalize via `params.tokenUsage ?? null`.
    - Else if `resolvedStatus >= 200 && resolvedStatus < 300 && params.response !== null && params.response !== undefined`: call `extractTokenUsageFromResponse(params.response)`.
    - Else `null`.
  - Bind the 5 nullable integer columns in `INSERT INTO request_logs` (24 columns total).
  - Include `tokenUsage` in the R2 metadata JSON object (`metadataOnly`) and in `memoryRecord`.
- **`listLogs`**:
  - Extend both D1 `SELECT` queries with `input_tokens as inputTokens, output_tokens as outputTokens, thoughts_tokens as thoughtsTokens, cached_tokens as cachedTokens, total_tokens as totalTokens`.
  - Normalize nullable numbers (`typeof row.x === 'number' ? row.x : null`) on each returned `LogItem`.
  - In-memory fallback projects the same 5 flat fields from `r.tokenUsage`.
- **`getLogDetail`**:
  - R2 path returns `tokenUsage: parsed.tokenUsage ?? null`.
  - D1 fallback path reconstructs `tokenUsage` from the 5 integer columns (returns `null` if all 5 are null/absent).
  - `memoryStore` path already preserves `tokenUsage`.

---

## 5. Transaction Recorder Strategy (`src/services/transactionRecorder.ts`)

### 5.1 Shared Helper

- `isSuccessfulStatus(status: number): boolean` → `status >= 200 && status < 300`.
- `isEligibleUsageJsonRoute(txCtx: TransactionBaseContext): boolean` →
  - `isSuccessfulStatus(txCtx.status)`
  - `txCtx.method?.toUpperCase() === 'POST'`
  - `txCtx.reqPath` matches `/messages` (including `/count_tokens`), `:generateContent`, or `:countTokens` (excludes `GET /models`).
- `readBoundedJsonUsage(res: Response, maxBytes = 512_000): Promise<TokenUsage | null>`:
  - Reads from `res.body.getReader()` until done or byte total exceeds `maxBytes`.
  - If `maxBytes` is exceeded, cancels reader and returns `null`.
  - Otherwise decodes UTF-8, runs `JSON.parse`, and returns `extractTokenUsageFromResponse(parsed)`.

### 5.2 `WorkerTransactionRecorder`

- **Streaming (`recordStreamResponse`)**:
  - When `txCtx.enableTransactionLogs === false`, returns the raw or proxy-transformed stream untouched (zero extra wrappers).
  - When `txCtx.status` is not 2xx, saves immediately with `response: null, tokenUsage: null` without adding a usage tap.
  - For eligible 2xx streams:
    - Creates a single `finalize(finalUsage: TokenUsage | null)` closure guarded by a `finalized` boolean so `saveTransaction` runs exactly once with `response: null`, `isStream: true`, `durationMs: Date.now() - txCtx.startTime`, and `tokenUsage: finalUsage`.
    - Creates a `completionPromise` resolved when `finalize` completes, and **immediately** passes it to `scheduleBackgroundTask(c, completionPromise)` before returning the stream so Cloudflare Workers keeps the isolate alive until the stream finishes, cancels, or aborts.
    - **`mode === 'direct'`**: pipes `options.upstreamBody` through a pure pass-through `TransformStream<Uint8Array, Uint8Array>` (**no `stream.tee()`**):
      - `transform(chunk, controller)` calls `controller.enqueue(chunk)` **first** (zero TTFB delay), then feeds `chunk` to `createSseUsageScanner`.
      - `flush()` calls `scanner.finish()` and invokes `finalize(usageAcc.result())`.
    - **`mode === 'claude-proxy'`**: passes `onEvent: (ev) => usageAcc.pushEvent(ev)` directly to `createGeminiToClaudeSseTransformStream` (no extra `TransformStream` layer, no changes to `geminiProxyConverter.ts`).
    - Extends `createMonitoredClientStream` in `src/utils/requestHelper.ts` with an optional `onDone?: () => void` callback (invoked when the reader finishes with `done: true`), and wraps the returned readable side with `createMonitoredClientStream(rawStream, () => finalize(usageAcc.result()), () => finalize(usageAcc.result()))`. This uniformly guarantees `finalize` runs exactly once on normal completion (after `message_delta` / final `usageMetadata`), stream error, or early client cancel (persisting partial `input_tokens` captured in `message_start`).
    - Listens to `c.req?.raw?.signal` `'abort'` (`{ once: true }`) to finalize immediately if the request signal aborts, and removes the listener inside `finalize`.
- **Non-streaming JSON (`recordJsonResponse`)**:
  - `GET /models` metadata path (`isMetadataModelsGetRequest`): unchanged (keeps capturing model list responses, `tokenUsage: null`).
  - If `options.parsedResponse !== undefined`: extracts `tokenUsage` directly from `options.parsedResponse` (**zero `clone()`**), persists `response: null` + `tokenUsage`.
  - Else if `isEligibleUsageJsonRoute(txCtx)` and `isJsonContentType(options.upstreamRes.headers.get('content-type'))` and `content-length` header is either absent or `<= 2_097_152` (2 MB) and `options.upstreamRes.body` exists:
    - Calls `options.upstreamRes.clone()` and extracts usage inside `scheduleBackgroundTask` via `readBoundedJsonUsage(resClone, 512_000)`.
    - Persists `response: null` + extracted `tokenUsage` (or `null` if oversized/unparseable).
  - Else (4xx/5xx errors, non-JSON, oversized `content-length`, or non-usage routes): **zero `clone()`**, immediately saves `response: null`, `tokenUsage: null`.

### 5.3 `LocalTransactionRecorder`

- **Direct SSE**: after existing `collectSseStreamJsonPayload`, extracts `tokenUsage` via `extractTokenUsageFromSseJsonString(rawResponseSerialized)` (or from `responseObj` if media omission already parsed it) when `txCtx.status` is 2xx.
- **Claude-proxy SSE**: inside the existing `onEvent` callback, additionally calls `usageAcc.pushEvent(ev)` (O(1) overhead).
- **Non-streaming JSON**:
  - With `parsedResponse`: extracts `tokenUsage` via `extractTokenUsageFromResponse(options.parsedResponse)` when `txCtx.status` is 2xx.
  - With `resClone`: extracts `tokenUsage` when `txCtx.status` is 2xx from the already-parsed JSON object (zero extra `JSON.parse`).

---

## 6. Frontend Helpers & UI Design

### 6.1 Pure Helpers (`ui/src/utils/logPayloadHelpers.ts`)

Because `ui/src/` does not import from backend `src/`, implement matching pure helpers in `ui/src/utils/logPayloadHelpers.ts` (verified by a cross-parity unit test in `tests/tokenUsageHelper.test.ts`):

- `export interface LogTokenUsage { inputTokens: number | null; outputTokens: number | null; thoughtsTokens: number | null; cachedTokens: number | null; totalTokens: number | null; }`
- `export function extractTokenUsageFromResponse(payload: unknown): LogTokenUsage | null` — same dual-protocol rules as Section 3.2.
- `export function resolveLogTokenUsage(log: unknown): LogTokenUsage | null`:
  - Checks flat fields (`inputTokens`, `outputTokens`, `thoughtsTokens`, `cachedTokens`, `totalTokens`) on list/detail object first.
  - Next checks nested `log.tokenUsage`.
  - Finally falls back to `extractTokenUsageFromResponse(log.response)` for legacy logs.
  - Returns `null` if no field is a non-null number or if all present fields sum to `0` (so empty/error `0/0` entries do not clutter the UI).
- `export function formatTokenCount(value: number): string`:
  - `< 1000`: integer string (e.g., `842`).
  - `1000–999_999`: `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k` (e.g., `1.2k`, `45k`).
  - `>= 1_000_000`: `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` (e.g., `1.5M`).
- `export function isCountTokensOnlyUsage(usage: LogTokenUsage): boolean`:
  - `usage.outputTokens === null && usage.thoughtsTokens === null && usage.cachedTokens === null && usage.inputTokens !== null`.
- Add optional token fields to `LogListItemInput` and expose `tokenUsage: LogTokenUsage | null` on `FormattedLogCardItem`.

### 6.2 `LogsView.tsx` Presentation

1. **Left list card (optional minimal 3rd row)**:
   - Rows 1 and 2 remain completely unchanged.
   - Render row 3 only when `card.tokenUsage !== null`:
     - Container: `flex items-center gap-2 mt-1 text-[10px] font-mono tabular-nums text-[var(--text-muted)] overflow-hidden whitespace-nowrap`
     - `count_tokens`-only request: `<Zap className="w-2.5 h-2.5 shrink-0" />` + `<span>{formatTokenCount(usage.inputTokens)} {t('logs.tokenUnit', 'tok')}</span>`
     - Standard generation request:
       - `↑{formatTokenCount(usage.inputTokens)}` (when non-null) and `↓{formatTokenCount(usage.outputTokens)}` (when non-null) in `text-[var(--text-secondary)]`.
       - If `usage.thoughtsTokens !== null && usage.thoughtsTokens > 0`: `· {t('logs.tokenThoughtsShort', '思')} {formatTokenCount(usage.thoughtsTokens)}` in `text-purple-700 dark:text-purple-300`.
       - If `usage.cachedTokens !== null && usage.cachedTokens > 0`: `· {t('logs.tokenCachedShort', '缓')} {formatTokenCount(usage.cachedTokens)}` in `text-cyan-700 dark:text-cyan-400`.

2. **Right detail metadata ribbon**:
   - Inserted immediately after the Payload Size (`HardDrive`) chip and before the Timestamp (`Clock`) chip.
   - Rendered only when `detailTokenUsage !== null` (computed via `useMemo(() => resolveLogTokenUsage(selectedLog), [selectedLog])`).
   - Chip style: `ui-badge-neutral px-2 py-0.5 rounded inline-flex items-center gap-1 text-[11px] font-mono tabular-nums shrink-0`.
   - Content: `<Zap className="w-3 h-3 text-[var(--text-muted)] inline shrink-0" />` followed by exact comma-formatted counts (`toLocaleString()`):
     - `count_tokens`-only: `{input.toLocaleString()} {t('logs.tokenUnit', 'tok')}`
     - Standard: `↑{in} ↓{out}` with optional inline `· {t('logs.tokenThoughtsShort')} {thoughts}` (`text-purple-700 dark:text-purple-300`) and `· {t('logs.tokenCachedShort')} {cached}` (`text-cyan-700 dark:text-cyan-400`).
   - Hover `title` tooltip built with i18n keys showing every non-null field (`Input`, `Output`, `Thinking`, `Cached`, `Total`) with exact integers.

3. **Bilingual i18n Keys (`ui/src/i18n/locales/zh.ts` & `en.ts`)**:
   Under `logs`:
   - `tokenUnit`: `'tok'` / `'tok'`
   - `tokenThoughtsShort`: `'思'` / `'think'`
   - `tokenCachedShort`: `'缓'` / `'cache'`
   - `tokenTooltipInput`: `'输入'` / `'Input'`
   - `tokenTooltipOutput`: `'输出'` / `'Output'`
   - `tokenTooltipThoughts`: `'思考'` / `'Thinking'`
   - `tokenTooltipCached`: `'缓存命中'` / `'Cached'`
   - `tokenTooltipTotal`: `'总计'` / `'Total'`

4. **Legacy Detail Backfill in List**:
   - When `loadDetail` enriches a log item (matching the existing `reqSize` sync at `LogsView.tsx:351-360`), if the loaded detail resolves token usage via `log.response` fallback while the corresponding list row had no token fields, update that row's flat token fields in local React state so the card immediately reflects the parsed token count during the session.

---

## 7. Error Handling & Edge Cases

- **Malformed JSON in SSE lines or non-streaming body**: silently ignored; request proxying and response delivery to the client are never impacted, and `tokenUsage` gracefully falls back to `null`.
- **Oversized SSE lines (> 64 KB) or oversized non-streaming JSON (> 512 KB read cap / > 2 MB `content-length`)**: Worker skips or tail-scans with bounded memory so CPU/RAM stay well within Cloudflare Workers limits.
- **Client cancels stream early**: `createMonitoredClientStream` triggers `finalize` once so partial `message_start` `input_tokens` are persisted without double writes.
- **AbortSignal fires before stream completion**: `abort` listener calls `finalize` once and detaches itself.
- **Existing D1 table missing new columns**: `ALTER TABLE ADD COLUMN` runs once per isolate/DB instance in `ensureD1Schema`; existing rows return `null` without errors or data loss.
- **All-zero or absent usage (`status >= 400`, `GET /models`, empty SSE)**: stored as `NULL` and hidden in both list cards and detail ribbon.
- **R2 write failure / memoryStore fallback**: `tokenUsage` is still preserved on `memoryRecord`.

---

## 8. Testing & Verification Plan

1. **New unit & parity test suite (`tests/tokenUsageHelper.test.ts`)**:
   - Gemini `usageMetadata` (with/without `thoughtsTokenCount`, `cachedContentTokenCount`, and missing `totalTokenCount`).
   - Claude non-streaming `usage` (with `cache_read_input_tokens` and `cache_creation_input_tokens`).
   - Claude SSE merge across `message_start` + `message_delta`.
   - Gemini SSE multi-chunk overwrite semantics (ignoring `undefined` in later chunks).
   - `count_tokens` / `:countTokens` payloads (explicit `0` preserved by extractor, false positives rejected on normal message payloads).
   - `createSseUsageScanner`: chunk splitting mid-line, non-usage delta fast skip, > 64 KB line tail rescue, and flush without trailing newline.
   - Parity assertions verifying backend `extractTokenUsageFromResponse` and UI `extractTokenUsageFromResponse` produce identical outputs for shared fixtures.
2. **Existing test updates (intentional schema & Worker extraction contract changes)**:
   - `tests/payloadLogger.test.ts`:
     - Update the 19-column assertion (`d1Rows[0].toHaveLength(19)`) to 24 columns and assert the 5 new columns are written and read back.
     - Add test verifying incremental `ALTER TABLE ADD COLUMN` migration preserves existing rows on an R2-era 19-column table (does NOT call `DROP TABLE`).
   - `tests/transactionRecorder.test.ts`:
     - Verify `WorkerTransactionRecorder` streaming still never calls `stream.tee()`, keeps `response: null`, passes bytes through unmodified, extracts SSE usage (direct + `claude-proxy`), and finalizes once on early client cancel.
     - Verify `WorkerTransactionRecorder` non-streaming JSON skips `clone()` when `parsedResponse` is provided, for `4xx/5xx`, for non-JSON, and for `content-length > 2MB`, while performing bounded `clone()` for eligible 2xx POST JSON and still saving `response: null`.
     - Verify `LocalTransactionRecorder` persists both full `response` and extracted `tokenUsage` across direct SSE, `claude-proxy` SSE, and JSON.
3. **UI helper & contract tests (`tests/logPayloadHelpers.test.ts`)**:
   - `formatTokenCount` boundaries (`0`, `842`, `1000`, `1240`, `45000`, `1500000`).
   - `resolveLogTokenUsage` priority (flat D1 fields > `tokenUsage` > `response` fallback) and hiding all-zero/null entries.
   - `formatLogCardItem` returns populated `tokenUsage` and `null` when absent.
   - Source integration check ensuring `LogsView.tsx`, `zh.ts`, and `en.ts` wire all required i18n keys and `resolveLogTokenUsage`.
4. **Full verification pipeline**:
   - `npm run check` (`typecheck` + `format:check` + `vitest`).
   - `npm run build` (UI bundle build + typecheck).
   - `tests/themeColorSystem.test.ts` and `tests/enterpriseUiPolish.test.ts` pass cleanly.
