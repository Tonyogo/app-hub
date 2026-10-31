# Transaction Log Reliability & Anti-Loss Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate silent request log drops across streaming interruptions, upstream non-SSE error responses, worker memory pressure, cold-start concurrent D1 DDL initialization, and gateway pre-dispatch rejections.

**Architecture:** Enhance `parseSseStreamToEvents` with `AbortSignal` and per-chunk idle timeout support so cancelled or stalled streams flush accumulated events to `saveTransaction` before Cloudflare's 30s `waitUntil` hard kill. Decouple D1 index and R2 payload persistence with a singleton schema initialization promise lock and conditional `memoryStore` buffering (only when R2 is unbound or fails). Route streaming requests that receive non-SSE error responses (`4xx/5xx` JSON/text) to the JSON/text parser, and log gateway-level `403` / `502` rejections.

**Tech Stack:** TypeScript, Hono (Cloudflare Workers runtime), Cloudflare D1 & R2, React 18, Vitest.

**Spec:** Approved bounded design in conversation (2026-10-31).

## Global Constraints

- Zero-Blocking Streaming & Immediate TTFB: Always split streams with `.tee()` or pass-through without awaiting log persistence before returning `Response` (`AGENTS.md` Constraint 2).
- TypeScript Strict Typing: Never introduce `any` into new function signatures or interfaces (`AGENTS.md` Constraint 3).
- Dual-Protocol Error Fidelity: Claude routes return `{ type: 'error', error: ... }`; Gemini routes return `{ error: { code, message, status } }` (`AGENTS.md` Constraint 4).
- Data Sanitization: Sanitize keys and omit >256B base64 strings via `sanitizeData` before size calculation and storage (`AGENTS.md` Constraint 5).

## Review Focus

- Client disconnects mid-stream (`AbortSignal` fires or response `ReadableStream` is cancelled): `parseSseStreamToEvents` must immediately stop waiting, flush buffered lines, and return all events parsed so far so `saveTransaction` persists the partial stream.
- Upstream returns a `400/429/500` JSON body on a request with `stream: true` or `:streamGenerateContent`: Route must parse and log the JSON error body instead of feeding it to `parseSseStreamToEvents` and logging `[]`.
- Cold-start isolate receives concurrent requests against an uninitialized D1 database: `ensureD1Schema` must deduplicate concurrent initialization via a shared Promise in a `WeakMap` and recover if initialization fails.
- R2 `bucket.put` throws a transient error while D1 `db` is healthy: D1 index insertion must still succeed, and `memoryStore` must retain the record as a fallback on that isolate.
- User clicks Refresh in `LogsView` while on page > 1 or when a page number exceeds `Math.ceil(total / limit)`: `fetchLogs(true)` must reset `page` to `1`, and `payloadLogger.listLogs` must clamp out-of-range page numbers when `total > 0`.

---

### Task 1: Stream Abort/Timeout Flushing, D1 Schema Lock & Memory/R2 Resilience in `PayloadLogger`

**Files:**
- Modify: `src/utils/requestHelper.ts`
- Modify: `src/services/payloadLogger.ts`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces in `src/utils/requestHelper.ts`:
  - `createMonitoredClientStream(rawClientStream: ReadableStream<Uint8Array>, onCancel: () => void): ReadableStream<Uint8Array>`
- Produces in `src/services/payloadLogger.ts`:
  - `export interface ParseSseStreamOptions { signal?: AbortSignal; chunkTimeoutMs?: number; }`
  - `export async function parseSseStreamToEvents(stream: ReadableStream<Uint8Array>, maxEvents?: number, options?: ParseSseStreamOptions): Promise<unknown[]>`

- [x] **Step 1: Write failing tests in `tests/payloadLogger.test.ts` for stream abort/timeout flushing, concurrent D1 schema lock, R2/D1 fault isolation, and out-of-range page clamping**

Add the following unit tests to `tests/payloadLogger.test.ts`:

```ts
  it('flushes collected SSE events immediately when AbortSignal fires or chunk reading times out', async () => {
    const encoder = new TextEncoder();
    const abortController = new AbortController();

    const stalledStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('data: {"type":"message_start","message":{"id":"msg_partial"}}\n\n')
        );
        // Intentionally never closes or enqueues more chunks
      },
    });

    setTimeout(() => abortController.abort(), 30);

    const events = await parseSseStreamToEvents(stalledStream, 2000, {
      signal: abortController.signal,
      chunkTimeoutMs: 5000,
    });

    expect(events).toHaveLength(1);
    expect((events[0] as Record<string, unknown>).type).toBe('message_start');

    const timeoutStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('data: {"type":"content_block_delta","delta":{"text":"chunk1"}}\n\n')
        );
      },
    });

    const timeoutEvents = await parseSseStreamToEvents(timeoutStream, 2000, {
      chunkTimeoutMs: 40,
    });
    expect(timeoutEvents).toHaveLength(1);
  });

  it('deduplicates concurrent D1 schema initialization and isolates D1 index write from R2 failures', async () => {
    let pragmaCalls = 0;
    const d1Rows: unknown[][] = [];

    const mockDb = {
      prepare: (sql: string) => {
        let boundArgs: unknown[] = [];
        const stmt = {
          bind: (...args: unknown[]) => {
            boundArgs = args;
            return stmt;
          },
          run: async () => {
            if (sql.includes('INSERT INTO request_logs')) {
              d1Rows.push(boundArgs);
            }
            return { meta: { changes: 1 } };
          },
          all: async () => {
            if (sql.includes('PRAGMA table_info')) {
              pragmaCalls += 1;
              await new Promise((r) => setTimeout(r, 20));
              return { results: [{ name: 'id' }, { name: 'r2_key' }] };
            }
            return { results: [] };
          },
          first: async () => null,
        };
        return stmt;
      },
      batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => {
        for (const s of stmts) await s.run();
        return [];
      },
    } as unknown as D1Database;

    const failingR2 = {
      put: async () => {
        throw new Error('R2 transient network error');
      },
      get: async () => null,
    } as unknown as R2Bucket;

    const env = { DB: mockDb, STORAGE_BUCKET: failingR2 };

    await Promise.all([
      payloadLogger.saveTransaction(env, {
        transactionId: 'concurrent-1',
        originalModel: 'gemini-flash-lite-latest',
        targetModel: 'gemini-flash-lite-latest',
        clientRequest: { contents: [] },
        response: { candidates: [] },
        status: 200,
        reqPath: '/v1beta/models/gemini-flash-lite-latest:generateContent',
      }),
      payloadLogger.saveTransaction(env, {
        transactionId: 'concurrent-2',
        originalModel: 'gemini-flash-lite-latest',
        targetModel: 'gemini-flash-lite-latest',
        clientRequest: { contents: [] },
        response: { candidates: [] },
        status: 200,
        reqPath: '/v1beta/models/gemini-flash-lite-latest:generateContent',
      }),
    ]);

    expect(pragmaCalls).toBe(1);
    expect(d1Rows).toHaveLength(2);
  });
```

- [x] **Step 2: Run Vitest on `tests/payloadLogger.test.ts` to verify the new tests fail**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`parseSseStreamToEvents` hangs on `stalledStream` / `pragmaCalls` is `2` instead of `1` / `d1Rows` is `0` when R2 rejects).

- [x] **Step 3: Implement `createMonitoredClientStream` in `src/utils/requestHelper.ts` and update `parseSseStreamToEvents` & `PayloadLogger` in `src/services/payloadLogger.ts`**

1. In `src/utils/requestHelper.ts`, add `createMonitoredClientStream`:
```ts
export function createMonitoredClientStream(
  rawClientStream: ReadableStream<Uint8Array>,
  onCancel: () => void
): ReadableStream<Uint8Array> {
  const reader = rawClientStream.getReader();
  let cancelled = false;
  const triggerCancel = () => {
    if (!cancelled) {
      cancelled = true;
      onCancel();
    }
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        triggerCancel();
        controller.error(err);
      }
    },
    cancel(reason) {
      triggerCancel();
      return reader.cancel(reason);
    },
  });
}
```

2. In `src/services/payloadLogger.ts`:
- Update `parseSseStreamToEvents(stream: ReadableStream<Uint8Array>, maxEvents: number = 2000, options?: ParseSseStreamOptions)` to race each `reader.read()` against `options?.signal` abort and `chunkTimeoutMs` (default `25_000` ms). When aborted or timed out, call `reader.cancel().catch(() => {})` and break out of the loop so remaining buffered lines are flushed and collected events are returned immediately.
- Replace `private static d1Initialized = new WeakSet<D1Database>()` with `private static d1InitPromises = new WeakMap<D1Database, Promise<void>>()` so concurrent callers await the same initialization Promise (and delete the entry from `d1InitPromises` on error so subsequent requests can retry).
- In `saveTransaction`:
  - Sanitize `clientRequest`, `upstreamRequest`, and `response` via `sanitizeData` first, then compute `reqSize` and `resSize` from the sanitized payloads.
  - Execute `bucket.put(...)` and the D1 `INSERT` independently (catching errors per target and logging via `console.error`), and only push `memoryRecord` into `this.memoryStore` when `!bucket || r2WriteFailed` so healthy R2 production environments never accumulate 200 full payloads in isolate RAM.
- In `listLogs`:
  - After computing `total`, if `total > 0 && (safePage - 1) * safeLimit >= total`, clamp `effectivePage = Math.max(1, Math.ceil(total / safeLimit))` before computing `offset = (effectivePage - 1) * safeLimit` (both in D1 mode and in-memory fallback mode), and return `page: effectivePage`.

- [x] **Step 4: Run `tests/payloadLogger.test.ts` to verify all tests pass**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS (all tests in `tests/payloadLogger.test.ts` pass).

- [x] **Step 5: Commit Task 1**

```bash
git add src/utils/requestHelper.ts src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "fix(logger): flush aborted/stalled SSE streams and isolate D1/R2 persistence"
```

---

### Task 2: Route-Level Stream Error Handling, Disconnect Propagation & Rejection Logging

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts`
- Modify: `src/routes/geminiDirectRoutes.ts`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes from `src/utils/requestHelper.ts`: `createMonitoredClientStream`, `sanitizeData`
- Consumes from `src/services/payloadLogger.ts`: `parseSseStreamToEvents(logStream, 2000, { signal })`

- [x] **Step 1: Write failing tests in `tests/workerRoutes.test.ts` for upstream JSON errors on streaming endpoints, client stream cancellation, and gateway 403 model rejection logging**

Add the following tests to `tests/workerRoutes.test.ts`:

```ts
  it('logs full JSON error body when upstream returns non-SSE 429/400 on a streaming request', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          type: 'error',
          error: { type: 'rate_limit_error', message: 'Upstream rate limit exceeded' },
        }),
        {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-test9999' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          stream: true,
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      },
      env,
      executionCtx
    );

    expect(res.status).toBe(429);
    await res.text();
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as { logs: Array<{ date: string; hour: string; filename: string; status: number }> };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].status).toBe(429);

    const detailRes = await app.request(
      `http://localhost/api/admin/logs/${logsData.logs[0].date}/${logsData.logs[0].hour}/${logsData.logs[0].filename}`,
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const detail = (await detailRes.json()) as { response: { error?: { message?: string } } };
    expect(detail.response?.error?.message).toBe('Upstream rate limit exceeded');
  });

  it('persists partial stream log immediately when client cancels response stream mid-flight', async () => {
    const encoder = new TextEncoder();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4-5"}}\n\n'
            )
          );
          // Upstream never closes stream
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-cancel1234' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          stream: true,
          messages: [{ role: 'user', content: 'Cancel me' }],
        }),
      },
      env,
      executionCtx
    );

    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    // Client cancels stream early
    await reader.cancel('User clicked stop');

    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as { logs: Array<{ isStream: boolean }> };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].isStream).toBe(true);
  });

  it('logs 403 permission_error when requested model is not supported by any upstream server', async () => {
    const restrictedEnv = {
      ...env,
      GEMINI_BASE_URL: 'https://upstream.example.com#name=OnlyGemini&models=gemini-flash-lite-latest',
    };

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03- unsupported' },
        body: JSON.stringify({
          model: 'claude-opus-4-6',
          messages: [{ role: 'user', content: 'Unsupported model test' }],
        }),
      },
      restrictedEnv,
      executionCtx
    );

    expect(res.status).toBe(403);
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      restrictedEnv
    );
    const logsData = (await logsRes.json()) as { logs: Array<{ status: number; originalModel: string }> };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].status).toBe(403);
    expect(logsData.logs[0].originalModel).toBe('claude-opus-4-6');
  });
```

- [x] **Step 2: Run `tests/workerRoutes.test.ts` to verify the new tests fail**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (429 response body is `[]`, cancelled stream test times out waiting for `waitUntilPromises`, and 403 unsupported model logs `0` entries).

- [x] **Step 3: Update `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts`**

1. In `src/routes/claudeDirectRoutes.ts`:
   - Sanitize `clientReqSnapshot` immediately via `sanitizeData(claudeBody)` instead of raw `structuredClone` so large base64 payloads are stripped upfront.
   - In the `!upstreamManager.hasUpstreamForModel(...)` `403` branch, schedule a background `payloadLogger.saveTransaction` recording the `403` error response before returning `c.json(errPayload, 403)`.
   - Only set `Content-Type: text/event-stream` on `resHeaders` when the upstream response is actually a stream (`upstreamRes.ok && isStream` or upstream `content-type` includes `text/event-stream`).
   - Compute `isStreamResponse` as:
     ```ts
     const upstreamContentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
     const isSseContentType = upstreamContentType.includes('text/event-stream');
     const isNonStreamErrorOrJson =
       !isSseContentType &&
       (upstreamRes.status >= 400 || upstreamContentType.includes('application/json'));
     const isStreamResponse =
       Boolean(upstreamRes.body) && (isSseContentType || (isStream && !isNonStreamErrorOrJson));
     ```
   - When `isStreamResponse && upstreamRes.body` is true:
     - Create `const streamCancelController = new AbortController();`
     - Combine `c.req.raw.signal` and `streamCancelController.signal` via `createCombinedAbortSignal`.
     - Wrap `clientStream` with `createMonitoredClientStream(rawClientStream, () => streamCancelController.abort())`.
     - Pass `{ signal: streamAbortSignal }` to `parseSseStreamToEvents(logStream, 2000, { signal: streamAbortSignal })`.
   - When `isStreamResponse` is false, record `isStream: Boolean(isStream)` in `saveTransaction` so the log preserves whether the client requested streaming while storing the parsed JSON/text response.
   - In `GET /v1/models` and `GET /v1/models/:model_id` `catch` blocks, schedule `payloadLogger.saveTransaction` with `status: 502` when `config.enableTransactionLogs !== false`.

2. In `src/routes/geminiDirectRoutes.ts`:
   - Sanitize `clientReqSnapshot` immediately via `sanitizeData(body)` when `config.enableTransactionLogs !== false && body !== undefined`.
   - In the `!upstreamManager.hasUpstreamForModel(...)` `403` branch, schedule `payloadLogger.saveTransaction` with `status: 403` and the Gemini `PERMISSION_DENIED` error object before returning `c.json(errPayload, 403)`.
   - Apply the same `isStreamResponse` detection (`isSseContentType || (isStreamRequest && !isNonStreamErrorOrJson)`) and `createMonitoredClientStream` + `parseSseStreamToEvents(logStream, 2000, { signal: streamAbortSignal })` as in `claudeDirectRoutes.ts`.

- [x] **Step 4: Run `tests/workerRoutes.test.ts` to verify all tests pass**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: PASS (all 9 tests in `tests/workerRoutes.test.ts` pass).

- [x] **Step 5: Commit Task 2**

```bash
git add src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "fix(routes): log non-SSE error responses, cancelled streams, and 403/502 rejections"
```

---

### Task 3: Frontend `LogsView` Refresh Pagination Reset & Full Verification

**Files:**
- Modify: `ui/src/components/LogsView.tsx`
- Test: `tests/logPayloadHelpers.test.ts`

**Interfaces:**
- Modifies `fetchLogs` default `pageNum` handling in `ui/src/components/LogsView.tsx` so `forceAutoJump = true` always resets to page `1`.

- [x] **Step 1: Update `fetchLogs` in `ui/src/components/LogsView.tsx` to reset `pageNum` to `1` when `forceAutoJump` is true**

In `ui/src/components/LogsView.tsx:175-182`:
```ts
  const fetchLogs = (
    forceAutoJump = false,
    customDate?: string,
    customHour?: string,
    pageNum?: number,
    limitNum = limit
  ) => {
    setLoading(true);
    const effectivePage = pageNum !== undefined ? pageNum : forceAutoJump ? 1 : page;
```
And use `effectivePage` in the query string (`/api/admin/logs?page=${effectivePage}&limit=${limitNum}`) and fallback (`setPage(data.page || effectivePage)`).

- [x] **Step 2: Run full project check and build pipeline**

Run: `npm run check && npm run build`
Expected: TypeScript compilation (`tsc --noEmit`), Prettier formatting (`prettier --check`), all Vitest suites, and Vite production UI bundle succeed with zero errors.

- [x] **Step 3: Commit Task 3**

```bash
git add ui/src/components/LogsView.tsx
git commit -m "fix(ui): reset log pagination to page 1 on refresh"
```
