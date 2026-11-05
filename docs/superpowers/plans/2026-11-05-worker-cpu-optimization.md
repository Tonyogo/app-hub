# Cloudflare Worker CPU Time Limit Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce per-invocation CPU time across request preprocessing, stream handling, and background transaction logging to stay within the 10ms Cloudflare Workers Free Plan CPU limit.

**Architecture:** Eliminate $O(N \cdot D)$ recursive schema re-inlining and cache normalized tool schemas in Layer 4; convert `DirectPreprocessor` and `sanitizeData` to Copy-on-Write reference sharing; deduplicate `JSON.stringify` passes in `PayloadLogger.saveTransaction`; and capture transformed SSE events directly in Claude proxy mode while optimizing `parseSseStreamToEvents` chunk reading.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers Runtime APIs (`ReadableStream`, `TransformStream`, D1, R2), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-05-worker-cpu-optimization-design.md`

## Global Constraints

- Zero-Blocking TTFB: Never await database or R2 writes before returning `Response(clientStream)`.
- Immutability: Never mutate incoming request objects (`claudeBody`, `sharedMessage`, or tool schemas) in place.
- Type Safety: `npm run typecheck` must pass with zero errors and no new `any` types.
- Backward Compatibility: All existing 18 test suites in `tests/` must pass without weakening assertions.

## Review Focus

1. Circular object references passed to Copy-on-Write `sanitizeData` must resolve via `WeakMap` without infinite recursion.
2. Cached schemas returned by `sanitizeGeminiSchema` must resolve `$ref` accurately on first call and return consistent structure on subsequent cache hits.
3. `null` or `undefined` payloads in `PayloadLogger.saveTransaction` must produce valid JSON (`null`) and `0` byte sizes when splicing the R2 payload string.
4. Mid-stream client cancellation in Claude `proxy` mode with direct `onEvent` capture must still flush partial collected SSE events to `PayloadLogger.saveTransaction`.
5. `DirectPreprocessor.filterEphemeralMessages` on `role: 'system'` messages with array content blocks must match `systemPatterns` without calling `JSON.stringify`.

---

### Task 1: Single-Pass Tool Schema Normalization, LRU Cache & Copy-on-Write Preprocessing

**Files:**
- Modify: `src/services/geminiProxyConverter.ts:73-340,565-610,720-820,920-928`
- Modify: `src/services/directPreprocessor.ts:138-327`
- Test: `tests/geminiProxyConverter.test.ts`, `tests/directPreprocessor.test.ts`

**Interfaces:**
- Produces:
  - `sanitizeGeminiSchema(schema: unknown): Record<string, unknown>` (single-pass `$ref` resolution + 256-entry LRU cache)
  - `convertClaudeToGeminiRequest(claudeReq: ClaudeRequest, options?: { isHighEffort?: boolean; skipTools?: boolean }): GeminiGenerateContentRequest`
  - `convertClaudeToGeminiCountTokensRequest(claudeReq: ClaudeRequest): GeminiCountTokensRequest` (passes `{ skipTools: true }`)
  - Copy-on-Write `DirectPreprocessor.cleanClaudeTools`, `DirectPreprocessor.filterEphemeralMessages`, `DirectPreprocessor.slimHistoricalMessages`

- [ ] **Step 1: Write the failing tests in `tests/geminiProxyConverter.test.ts` and `tests/directPreprocessor.test.ts`**

Add to `tests/geminiProxyConverter.test.ts`:
```ts
it('sanitizes nested schemas in a single $ref pass, reuses cached schemas, and skips tool sanitization in countTokens', () => {
  const toolSchema = {
    $defs: {
      Item: {
        type: 'object',
        properties: {
          count: { type: 'integer', exclusiveMinimum: 0 },
        },
      },
    },
    type: 'object',
    properties: {
      first: { $ref: '#/$defs/Item' },
      second: { $ref: '#/$defs/Item' },
    },
  };

  const firstRes = sanitizeGeminiSchema(toolSchema);
  const secondRes = sanitizeGeminiSchema(toolSchema);
  expect(firstRes).toBe(secondRes);
  expect((firstRes.properties as Record<string, unknown>).first).toEqual({
    type: 'object',
    properties: { count: { type: 'integer', minimum: 1 } },
  });

  let schemaGetterCalls = 0;
  const countReq: ClaudeRequest = {
    model: 'gemini-2.5-pro',
    messages: [{ role: 'user', content: 'Count only' }],
    tools: [
      {
        name: 'heavy_tool',
        get input_schema() {
          schemaGetterCalls++;
          return { type: 'object', properties: { a: { type: 'string' } } };
        },
      },
    ],
  };

  const gemCountReq = convertClaudeToGeminiCountTokensRequest(countReq);
  expect(gemCountReq.contents).toHaveLength(1);
  expect(schemaGetterCalls).toBe(0);
});
```

Add to `tests/directPreprocessor.test.ts`:
```ts
it('preserves original array/object references when tools and messages need no modifications and matches array system patterns without JSON.stringify', () => {
  const tools = [{ name: 'Bash', input_schema: { type: 'object', properties: {} } }];
  expect(directPreprocessor.cleanClaudeTools(tools)).toBe(tools);

  const messages = [
    { role: 'system', content: [{ type: 'text', text: 'ephemeral-sys-marker' }] },
    { role: 'user', content: 'Keep me' },
  ];
  const filtered = directPreprocessor.filterEphemeralMessages(
    messages,
    [],
    ['ephemeral-sys-marker']
  );
  expect(filtered).toEqual([{ role: 'user', content: 'Keep me' }]);

  const cleanMessages = [{ role: 'user', content: 'No changes needed' }];
  expect(directPreprocessor.slimHistoricalMessages(cleanMessages)).toBe(cleanMessages);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts`
Expected: FAIL (`firstRes` is not `secondRes`, `schemaGetterCalls` is `1`, `cleanClaudeTools(tools)` allocates a new array).

- [ ] **Step 3: Implement single-pass `sanitizeGeminiSchema` + LRU cache and `skipTools` in `src/services/geminiProxyConverter.ts`, and Copy-on-Write in `src/services/directPreprocessor.ts`**

In `src/services/geminiProxyConverter.ts`:
- Add `hasSchemaRefOrDefs(node: unknown): boolean` to skip `inlineSchemaRefs` cloning when no `$ref`, `$defs`, or `definitions` exist.
- Extract internal recursive `sanitizeInlinedGeminiSchema(inlined: unknown): Record<string, unknown>` and update all recursive calls inside it (`prefixItems`, `anyOf`/`oneOf`/`allOf`, `properties`, `items`) to call `sanitizeInlinedGeminiSchema` instead of `sanitizeGeminiSchema`.
- Add `schemaObjectCache = new WeakMap<object, Record<string, unknown>>()` and `schemaStringCache = new Map<string, Record<string, unknown>>()` (bounded at `256` entries, caching serialized schemas `<= 65536` chars) in `sanitizeGeminiSchema`.
- Add `skipTools?: boolean` to `convertClaudeToGeminiRequest` options; skip the `claudeReq.tools` loop when `options?.skipTools` is true, and pass `{ skipTools: true }` in `convertClaudeToGeminiCountTokensRequest`.

In `src/services/directPreprocessor.ts`:
- In `filterEphemeralMessages`, extract text from `msg.content` blocks without `JSON.stringify`, and track a `modified` boolean so unmodified `messages` returns the original array reference.
- In `slimHistoricalMessages` and `cleanClaudeTools`, track whether any item changed and return the original message/tool or array reference if unchanged.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts src/services/directPreprocessor.ts tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts
git commit -m "perf(preprocessor): single-pass schema sanitization with LRU cache and copy-on-write

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Copy-on-Write `sanitizeData` & Single-Pass R2 Serialization

**Files:**
- Modify: `src/utils/requestHelper.ts:173-246`
- Modify: `src/services/payloadLogger.ts:297-370`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Consumes: `maskApiKey(key?: string | null): string | null`
- Produces:
  - `sanitizeData(data: unknown, depth?: number, memo?: WeakMap<object, unknown>): any` (returns original reference when subtree has no sensitive strings or base64 > 256B; clones lazily on modification)
  - Single-pass `JSON.stringify` in `PayloadLogger.saveTransaction`

- [ ] **Step 1: Write the failing tests in `tests/payloadLogger.test.ts`**

Add to `tests/payloadLogger.test.ts`:
```ts
it('preserves unmodified subtree references in sanitizeData (Copy-on-Write) and handles circular references safely', () => {
  const benignSubtree = {
    role: 'user',
    content: [{ type: 'text', text: 'Normal message without large media' }],
  };
  const root = {
    model: 'claude-sonnet-4-5',
    messages: [benignSubtree],
  };

  const sanitized = sanitizeData(root);
  expect(sanitized).toBe(root);
  expect(sanitized.messages[0]).toBe(benignSubtree);

  const circular: Record<string, unknown> = { a: 'short' };
  circular.self = circular;
  expect(() => sanitizeData(circular)).not.toThrow();
});

it('serializes clientRequest, upstreamRequest, and response at most once during saveTransaction with R2 bound', async () => {
  const r2Map = new Map<string, string>();
  const mockR2 = {
    put: async (k: string, v: string) => {
      r2Map.set(k, v);
    },
  } as unknown as R2Bucket;

  const sharedReq = {
    model: 'claude-sonnet-4-5',
    messages: [{ role: 'user', content: 'Single stringify check' }],
  };

  const stringifySpy = vi.spyOn(JSON, 'stringify');
  stringifySpy.mockClear();

  await payloadLogger.saveTransaction(
    { STORAGE_BUCKET: mockR2 },
    {
      transactionId: 'tx-single-stringify',
      protocol: 'claude',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: sharedReq,
      upstreamRequest: sharedReq,
      response: null,
      status: 200,
      reqPath: '/v1/messages',
    }
  );

  const sharedReqStringifyCount = stringifySpy.mock.calls.filter(
    (call) => call[0] === sharedReq
  ).length;
  expect(sharedReqStringifyCount).toBe(1);
  stringifySpy.mockRestore();

  const stored = JSON.parse(Array.from(r2Map.values())[0]);
  expect(stored.clientRequest).toEqual(sharedReq);
  expect(stored.upstreamRequest).toEqual(sharedReq);
  expect(stored.response).toBeNull();
  expect(stored.reqSize).toBeGreaterThan(0);
  expect(stored.resSize).toBe(0);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`sanitized` is not `root`, and `sharedReqStringifyCount` is `2`).

- [ ] **Step 3: Implement Copy-on-Write `sanitizeData` in `src/utils/requestHelper.ts` and single-pass serialization in `src/services/payloadLogger.ts`**

In `src/utils/requestHelper.ts`:
- For `typeof data === 'string'`, return `data` immediately if `data.length < 6` or `!SENSITIVE_STRING_HINT_RE.test(data)`.
- For arrays and plain objects, pre-register `memo.set(data, data)` before recursing to guard against circular references; iterate elements/keys (`for...in` with `Object.prototype.hasOwnProperty.call`), lazily allocating `arrResult` or `sanitized` only when a key is masked, base64 is truncated, or a child reference changes (`sanitizedVal !== v`), then updating `memo.set(data, cloned)`.

In `src/services/payloadLogger.ts`:
- In `saveTransaction`, serialize `clientRequest`, `upstreamRequest` (reusing `clientReqJson` when `upstreamRequest === clientRequest`), and `response` once via a helper `serializePayloadOnce(val: unknown): { json: string; size: number }`.
- Derive `reqSize` and `resSize` from those results.
- When `bucket` is present, serialize the metadata-only object with `JSON.stringify` and splice `"clientRequest":${clientReq.json},"upstreamRequest":${upstreamReq.json},"response":${res.json}}` before `bucket.put`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/utils/requestHelper.ts src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(logger): copy-on-write sanitizeData and single-pass R2 JSON serialization

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Low-Overhead Stream Parsing & Claude Proxy Direct Event Capture

**Files:**
- Modify: `src/services/payloadLogger.ts:20-132`
- Modify: `src/services/geminiProxyConverter.ts:1101-1381`
- Modify: `src/routes/claudeDirectRoutes.ts:236-295`
- Test: `tests/geminiProxyConverter.test.ts`, `tests/workerRoutes.test.ts`

**Interfaces:**
- Modify: `createGeminiToClaudeSseTransformStream(requestedModel: string, options?: { onEvent?: (event: unknown) => void }): TransformStream<Uint8Array, Uint8Array>`
- Modify: `parseSseStreamToEvents(stream: ReadableStream<Uint8Array>, maxEvents?: number, options?: ParseSseStreamOptions): Promise<unknown[]>`

- [ ] **Step 1: Write the failing tests in `tests/geminiProxyConverter.test.ts` and `tests/workerRoutes.test.ts`**

Add to `tests/geminiProxyConverter.test.ts`:
```ts
it('invokes onEvent callback with emitted Claude SSE event objects during stream transformation', async () => {
  const captured: unknown[] = [];
  const transformStream = createGeminiToClaudeSseTransformStream('claude-sonnet-4-5', {
    onEvent: (ev) => captured.push(ev),
  });

  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(
          'data: {"candidates":[{"content":{"parts":[{"text":"Direct capture"}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2}}\n\n'
        )
      );
      controller.close();
    },
  });

  const resStream = readable.pipeThrough(transformStream);
  await new Response(resStream).text();

  expect(captured.length).toBeGreaterThanOrEqual(4);
  expect((captured[0] as { type: string }).type).toBe('message_start');
  expect((captured[captured.length - 1] as { type: string }).type).toBe('message_stop');
});
```

Add to `tests/workerRoutes.test.ts` (inside `Upstream Proxy Mode Integration`):
```ts
it('persists partial captured SSE events in proxy mode when client cancels stream early', async () => {
  const encoder = new TextEncoder();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"Partial proxy chunk"}]}}],"usageMetadata":{"promptTokenCount":4}}\n\n'
          )
        );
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
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-proxy-cancel' },
      body: JSON.stringify({
        model: 'claude-3-5-sonnet',
        stream: true,
        messages: [{ role: 'user', content: 'Cancel proxy stream' }],
      }),
    },
    proxyEnv,
    executionCtx
  );

  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  await reader.read();
  await reader.cancel('Client stopped');
  await Promise.all(waitUntilPromises);

  const logsRes = await app.request(
    'http://localhost/api/admin/logs?page=1&limit=10',
    { headers: { 'x-admin-key': 'secret-admin-key' } },
    proxyEnv
  );
  const logsData = (await logsRes.json()) as {
    logs: Array<{ date: string; hour: string; filename: string }>;
  };
  expect(logsData.logs).toHaveLength(1);
  const first = logsData.logs[0];
  const detailRes = await app.request(
    `http://localhost/api/admin/logs/${first.date}/${first.hour}/${first.filename}`,
    { headers: { 'x-admin-key': 'secret-admin-key' } },
    proxyEnv
  );
  const detail = (await detailRes.json()) as { response: Array<{ type: string }> };
  expect(Array.isArray(detail.response)).toBe(true);
  expect(detail.response[0].type).toBe('message_start');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts`
Expected: FAIL (`createGeminiToClaudeSseTransformStream` does not accept `options.onEvent`).

- [ ] **Step 3: Implement `onEvent` in `createGeminiToClaudeSseTransformStream`, wire `claudeDirectRoutes.ts`, and optimize `parseSseStreamToEvents`**

In `src/services/geminiProxyConverter.ts`:
- Update signature to `createGeminiToClaudeSseTransformStream(requestedModel: string, options?: { onEvent?: (event: unknown) => void })`.
- Inside `emitEvent`, call `options?.onEvent?.(data)` before encoding and enqueuing the SSE frame.

In `src/routes/claudeDirectRoutes.ts`:
- When `isStreamResponse && upstreamRes.body && isProxyMode && config.enableTransactionLogs !== false`:
  - Collect up to `2000` events in `const capturedEvents: unknown[] = []` via `onEvent`.
  - Use a completion promise resolved when the monitored client stream either reaches `done` or triggers `cancel` / `error` (or `c.req.raw.signal` aborts), then run `payloadLogger.saveTransaction` with `response: capturedEvents` inside `scheduleBackgroundTask`, bypassing `.tee()` and `parseSseStreamToEvents`.

In `src/services/payloadLogger.ts`:
- In `parseSseStreamToEvents`, scan `buffer` using `indexOf('\n')` instead of `buffer.split('\n')`, only slicing lines that start with `data:`, and reuse a single resetting watchdog timer across the `while (true)` loop instead of allocating a new `Promise` and `setTimeout` per chunk when chunks resolve synchronously.

- [ ] **Step 4: Run full verification suite**

Run: `npm run check`
Expected: PASS (typecheck, prettier format check, and all 18 Vitest suites pass).

- [ ] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts src/services/geminiProxyConverter.ts src/routes/claudeDirectRoutes.ts tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts
git commit -m "perf(stream): bypass duplicate SSE decoding in proxy mode and optimize stream parser

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
