# Request-Only Logging & Zero-Stream-Read CPU Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate response stream/body reading during transaction logging (`response: null`) and remove O(N) request scanning and redundant media-sanitization/D1-init overhead so logging consumes `< 0.2ms` Worker CPU even on 1MB+ streaming requests.

**Architecture:** Stop calling `upstreamRes.body.tee()`, `upstreamRes.clone()`, and `collectSseStreamJsonPayload` in Claude and Gemini route handlers—schedule `payloadLogger.saveTransaction` with `response: null` immediately upon receiving upstream response headers while returning `upstreamRes.body` directly to the client; upgrade `inspectClaudeRawJsonBody` to scan the tail after the last `]` in $O(1)$ time when `"model"` precedes `"messages"`/`"tools"`; and short-circuit `omitRequestMediaBase64` in `PayloadLogger` when pre-serialized JSON strings contain no media keywords.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers Runtime APIs (`ReadableStream`, D1, R2, KV), Vitest.

**Spec:** Approved in-chat bounded design (2026-11-09).

## Global Constraints

- Zero-Blocking TTFB: Never await database, KV, or R2 writes before returning `Response(clientStream)`.
- Dual-Protocol Error Fidelity: Claude routes (`/v1/*`) must return `{ type: 'error', error: { type, message } }`; Gemini routes (`/v1beta/*`, `/v1/models/*:*`) must return `{ error: { code, message, status } }`.
- Type Safety: `npm run typecheck` must pass with zero errors and no new `any` types.
- Backward Compatibility: Gateway-generated local error responses (403 unsupported model, 502 network failure) still log their error object as `response`, while all upstream responses (streaming and non-streaming across `passthrough`, `direct`, and `proxy` modes) log `response: null` without reading or cloning `upstreamRes.body` for logging.

## Review Focus

1. Route handlers must NEVER call `upstreamRes.body.tee()` or `upstreamRes.clone()` when `enableTransactionLogs !== false`—`upstreamRes.body` (or `upstreamRes.body.pipeThrough(createGeminiToClaudeSseTransformStream(...))` in `proxy` mode) must be passed directly to `new Response(...)`.
2. `inspectClaudeRawJsonBody` must complete in $O(1)$ time (without scanning through `"messages"` or `"tools"` arrays) both when `"stream": true` is followed by other fields like `"max_tokens": 32000, "thinking": {"type": "enabled"}` and when `"stream"` is omitted altogether.
3. `PayloadLogger.saveTransaction` must skip `omitRequestMediaBase64` object traversal when `clientRequestSerialized` / `upstreamRequestSerialized` does not contain `"base64"`, `"inlineData"`, or `"inline_data"`, while still truncating `>256B` base64 media when those keywords are present.
4. `PayloadLogger.ensureD1Schema` must cache initialization across different `D1Database` wrapper instances within the same isolate (resetting on `resetMemoryStore()` so unit tests with fresh mock databases still bootstrap tables).
5. Existing tests in `tests/workerRoutes.test.ts` that previously asserted on logged upstream `detail.response` must be updated to assert `expect(detail.response).toBeNull()` and verify that `clientRequest`, `upstreamRequest`, `status`, and `isStream` remain intact.

---

### Task 1: $O(1)$ Tail-Window Scanning in `inspectClaudeRawJsonBody` & Media-Hint Short-Circuit in `PayloadLogger`

**Files:**
- Modify: `src/utils/requestHelper.ts:342-590`
- Modify: `src/services/payloadLogger.ts:515-578, 660-725`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `inspectClaudeRawJsonBody(rawText: string, options?: { needStream?: boolean }): ClaudeRawJsonInspection` in `src/utils/requestHelper.ts`
  - Media-hint fast-path and isolate-level D1 schema init cache in `src/services/payloadLogger.ts`

- [ ] **Step 1: Write failing tests in `tests/payloadLogger.test.ts`**

Add to `tests/payloadLogger.test.ts`:
```ts
it('scans top-level model and stream in O(1) without traversing large messages array when tail has max_tokens/thinking or omits stream', async () => {
  const { inspectClaudeRawJsonBody } = await import('../src/utils/requestHelper');

  const hugeText = 'x'.repeat(200_000);
  const rawWithTailObjects = `{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"${hugeText}"}],"max_tokens":32000,"thinking":{"type":"enabled","budget_tokens":16000},"stream":true}`;

  const charCodeSpy = vi.spyOn(String.prototype, 'charCodeAt');
  charCodeSpy.mockClear();

  const res1 = inspectClaudeRawJsonBody(rawWithTailObjects);
  expect(res1.validJson).toBe(true);
  expect(res1.model).toBe('claude-sonnet-4-5');
  expect(res1.isStream).toBe(true);
  // Must NOT scan the 200,000-char message body
  expect(charCodeSpy.mock.calls.length).toBeLessThan(1000);

  charCodeSpy.mockClear();
  const rawWithoutStream = `{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"${hugeText}"}],"max_tokens":8192}`;
  const res2 = inspectClaudeRawJsonBody(rawWithoutStream);
  expect(res2.validJson).toBe(true);
  expect(res2.model).toBe('claude-sonnet-4-5');
  expect(res2.isStream).toBe(false);
  expect(charCodeSpy.mock.calls.length).toBeLessThan(1000);

  charCodeSpy.mockRestore();
});

it('skips D1 schema PRAGMA on subsequent D1Database wrapper instances in the same isolate', async () => {
  let pragmaCount = 0;
  const createMockDbWrapper = () =>
    ({
      prepare: (sql: string) => ({
        all: async () => {
          if (sql.includes('PRAGMA')) pragmaCount++;
          return { results: [{ name: 'id' }, { name: 'r2_key' }] };
        },
        bind: () => ({ run: async () => ({}) }),
        run: async () => ({}),
      }),
      batch: async () => [],
    }) as unknown as D1Database;

  payloadLogger.resetMemoryStore();
  await payloadLogger.saveTransaction({ DB: createMockDbWrapper() }, { status: 200 });
  await payloadLogger.saveTransaction({ DB: createMockDbWrapper() }, { status: 200 });
  expect(pragmaCount).toBe(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`charCodeSpy.mock.calls.length` is `> 200000` and `pragmaCount` is `2`).

- [ ] **Step 3: Implement $O(1)$ tail scan in `inspectClaudeRawJsonBody` and fast-paths in `PayloadLogger`**

1. In `src/utils/requestHelper.ts`:
   - Add helper `scanTailAfterLastBracket(rawText: string, afterBracketIdx: number, endIdx: number): { validTail: boolean; streamFound: boolean; isStream: boolean }`:
     - Starting at `i = afterBracketIdx` with `depth = 1`, `inString = false`, `isEscape = false`, `expectingKey = false`, scan to `endIdx` using the same character state machine.
     - At `depth === 1`: `','` sets `expectingKey = true`; when `expectingKey` is true, parse the key string `"..."` and `:`. If key is `"model"`, return `{ validTail: false, ... }` (so caller falls back to full scan). If key is `"stream"`, read `true` / `false` and set `streamFound = true, isStream = ...`.
     - Track `{` / `[` (`depth++`), `}` / `]` (`depth--`), and strings (`inString`). If `depth === 0` is reached at `i === endIdx`, return `{ validTail: true, streamFound, isStream }`. Otherwise return `{ validTail: false, streamFound: false, isStream: false }`.
   - In `inspectClaudeRawJsonBody`:
     - When `valChar === 91 /* '[' */ || valChar === 123 /* '{' */` and `model !== null && !streamFound && needStream`:
       - Find `const lastBracket = rawText.lastIndexOf(']');`.
       - If `lastBracket > i && endIdx - lastBracket < 8192`:
         - Call `const tailRes = scanTailAfterLastBracket(rawText, lastBracket + 1, endIdx);`.
         - If `tailRes.validTail`, return `{ validJson: true, model, modelValueStart, modelValueEnd, isStream: tailRes.isStream }` immediately without scanning the array!
2. In `src/services/payloadLogger.ts`:
   - Add `private d1SchemaInitializedPromise: Promise<void> | null = null;` to `PayloadLogger` (and reset `this.d1SchemaInitializedPromise = null;` inside `resetMemoryStore()`).
   - In `ensureD1Schema(db)`: if `this.d1SchemaInitializedPromise` exists, `await this.d1SchemaInitializedPromise; return;`. Store the initialization promise in both `this.d1SchemaInitializedPromise` and `PayloadLogger.d1InitPromises.set(db, initPromise)` (clearing both on error).
   - Define `const RAW_MEDIA_HINT_RE = /"(?:base64|inlineData|inline_data)"/;`.
   - In `saveTransaction`:
     - If `typeof params.clientRequestSerialized === 'string' && params.clientRequestSerialized.length > 0 && !RAW_MEDIA_HINT_RE.test(params.clientRequestSerialized)`, skip `omitRequestMediaBase64(params.clientRequest, mediaMemo)` and keep `clientRequest = params.clientRequest ?? null`.
     - If `typeof params.upstreamRequestSerialized === 'string' && params.upstreamRequestSerialized.length > 0 && !RAW_MEDIA_HINT_RE.test(params.upstreamRequestSerialized)`, skip `omitRequestMediaBase64(params.upstreamRequest, mediaMemo)` and keep `upstreamRequest = params.upstreamRequest ?? null`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/utils/requestHelper.ts src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(logger,helper): add O(1) tail scan for raw JSON and skip media walk when no media hint

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Stop Recording Upstream Response Streams/Bodies in Claude & Gemini Routes

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts:187-511, 690-798, 880-985, 1080-1180`
- Modify: `src/routes/geminiDirectRoutes.ts:170-260`
- Modify: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `PayloadLogger.saveTransaction` from Task 1
- Produces: Zero-stream-tee, zero-response-clone request logging across `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts`

- [ ] **Step 1: Update and add tests in `tests/workerRoutes.test.ts` to verify response stream is never tee'd or logged**

In `tests/workerRoutes.test.ts`:
1. Add a new test verifying `ReadableStream.prototype.tee` and `Response.prototype.clone` are never called when `enableTransactionLogs: true`:
```ts
it('logs request metadata and payloads without calling body.tee() or response.clone() on streaming and non-streaming responses', async () => {
  const teeSpy = vi.spyOn(ReadableStream.prototype, 'tee');
  const cloneSpy = vi.spyOn(Response.prototype, 'clone');
  teeSpy.mockClear();
  cloneSpy.mockClear();

  const encoder = new TextEncoder();
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('event: message_start\ndata: {"type":"message_start"}\n\n')
        );
        controller.close();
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
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-notee1234' },
      body: JSON.stringify({
        model: 'claude-3-5-sonnet',
        stream: true,
        messages: [{ role: 'user', content: 'No tee test' }],
      }),
    },
    env,
    executionCtx
  );

  expect(res.status).toBe(200);
  await res.text();
  await Promise.all(waitUntilPromises);

  expect(teeSpy).not.toHaveBeenCalled();
  expect(cloneSpy).not.toHaveBeenCalled();

  teeSpy.mockRestore();
  cloneSpy.mockRestore();
  fetchSpy.mockRestore();
});
```
2. Update existing assertions in `tests/workerRoutes.test.ts` where upstream response logging was previously checked (`lines ~281-282`, `~560-561`, `~1087`, `~1154-1155`, `~1219-1220`) so they assert `expect(detail.response).toBeNull()`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (`teeSpy` is called and `detail.response` is not `null`).

- [ ] **Step 3: Remove response stream `.tee()` and `.clone()` logging from `claudeDirectRoutes.ts` and `geminiDirectRoutes.ts`**

1. In `src/routes/claudeDirectRoutes.ts`:
   - In `POST /v1/messages`:
     - In `isProxyMode` error branch (`upstreamRes.status >= 400`), pass `response: null` to `payloadLogger.saveTransaction`.
     - In `if (isStreamResponse && upstreamRes.body)`:
       - Remove the `capturedEvents` / `reader` / `new ReadableStream` wrapper and remove `upstreamRes.body.tee()` + `collectSseStreamJsonPayload`.
       - If `config.enableTransactionLogs !== false`, immediately schedule `payloadLogger.saveTransaction` with `response: null`, `durationMs: Date.now() - startTime`, `isStream: true`.
       - Construct `const bodyStream = isProxyMode ? upstreamRes.body.pipeThrough(createGeminiToClaudeSseTransformStream(originalModel || cleanModelName)) : upstreamRes.body;` and return `new Response(bodyStream, { status: upstreamRes.status, headers: resHeaders })`.
     - In non-streaming `isProxyMode` and `direct`/`passthrough` branches:
       - Remove `upstreamRes.clone()` and `resClone.text()`.
       - If `config.enableTransactionLogs !== false`, immediately schedule `payloadLogger.saveTransaction` with `response: null`, `durationMs: Date.now() - startTime`.
   - In `POST /v1/messages/count_tokens`, `GET /v1/models`, and `GET /v1/models/:model_id`:
     - Remove `upstreamRes.clone()` and `resClone.text()`; pass `response: null` in all upstream-response `payloadLogger.saveTransaction` calls (keep `response: errPayload` / `response: errorObj` only for local 403 and catch-block 502 errors).
2. In `src/routes/geminiDirectRoutes.ts`:
   - Remove `upstreamRes.body.tee()`, `collectSseStreamJsonPayload`, and `upstreamRes.clone()`.
   - When `config.enableTransactionLogs !== false`, immediately call `scheduleBackgroundTask(c, payloadLogger.saveTransaction(c.env, { ..., response: null, durationMs: Date.now() - startTime, isStream: isStreamResponse || isStreamRequest }))` and return `new Response(upstreamRes.body, { status: upstreamRes.status, headers: resHeaders })`.

- [ ] **Step 4: Run full verification pipeline**

Run: `npm run check`
Expected: PASS (`typecheck`, `format:check`, and all Vitest test suites pass).

- [ ] **Step 5: Commit**

```bash
git add src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "perf(routes): skip response stream tee and body cloning when saving transaction logs

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
