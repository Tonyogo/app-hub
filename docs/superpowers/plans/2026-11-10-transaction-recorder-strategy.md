# TransactionRecorder Strategy Abstraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decouple route handlers (`claudeDirectRoutes.ts` and `geminiDirectRoutes.ts`) from environment-specific response capture logic by introducing `TransactionRecorder` with dedicated `WorkerTransactionRecorder` (zero-CPU pass-through) and `LocalTransactionRecorder` (full stream/JSON response capture) implementations.

**Architecture:** Define `TransactionRecorder` in `src/types/index.ts` and implement `WorkerTransactionRecorder`, `LocalTransactionRecorder`, and `getTransactionRecorder(env)` in `src/services/transactionRecorder.ts`. Bind `TRANSACTION_RECORDER` in `createLocalEnv()` (`src/node/env.ts`) and replace all inline stream teeing, event collection, and response cloning in `claudeDirectRoutes.ts` and `geminiDirectRoutes.ts` with single calls to `recorder.recordStreamResponse()` and `recorder.recordJsonResponse()`.

**Tech Stack:** TypeScript 5.6, Hono 4.6, Web Streams API (`ReadableStream`), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-10-transaction-recorder-strategy-design.md`

## Global Constraints

- Never introduce `any` in any new or modified code (`src/services/transactionRecorder.ts`, `src/types/index.ts`, `src/routes/*`, `tests/*`).
- Centralize public interfaces (`TransactionBaseContext`, `StreamRecordOptions`, `JsonRecordOptions`, `TransactionRecorder`) in `src/types/index.ts` and re-export them from `src/services/transactionRecorder.ts`.
- Preserve immediate TTFB: `recordStreamResponse` and `recordJsonResponse` must never synchronously `await` database or R2 writes before returning the response stream to the route handler.
- `LocalTransactionRecorder.recordJsonResponse` must call `options.upstreamRes.clone()` synchronously before scheduling the asynchronous `.text()` read so the route handler can immediately return `new Response(upstreamRes.body)` without `ReadableStream` lock conflicts.

## Review Focus

1. **Stream lock conflict on non-streaming responses**: If `upstreamRes.clone()` is called inside an async `waitUntil` callback *after* `new Response(upstreamRes.body)` has already locked `upstreamRes.body`, `clone()` throws `TypeError: Response body is already used`. `LocalTransactionRecorder.recordJsonResponse` must clone `upstreamRes` synchronously when `options.parsedResponse === undefined` and `options.upstreamRes.body !== null`.
2. **Client stream cancellation in `claude-proxy` mode**: If the downstream client cancels the `ReadableStream` early (e.g. user clicks Stop), `LocalTransactionRecorder`'s `cancel()` handler must still resolve `streamFinishedPromise` so the background task logs the partial events collected so far instead of hanging forever.
3. **`enableTransactionLogs === false` fast path**: When `txCtx.enableTransactionLogs === false`, neither `WorkerTransactionRecorder` nor `LocalTransactionRecorder` may invoke `payloadLogger.saveTransaction`, `.tee()`, or `.clone()`.
4. **Explicit `ENABLE_RESPONSE_LOGS` override priority**: Even when `env.TRANSACTION_RECORDER` is pre-bound by `createLocalEnv`, setting `ENABLE_RESPONSE_LOGS: 'false'` on `env` must resolve to `workerTransactionRecorder`, and setting `ENABLE_RESPONSE_LOGS: 'true'` on a Worker `env` must resolve to `localTransactionRecorder`.
5. **Zero `.tee()` / `.clone()` overhead in `WorkerTransactionRecorder`**: In Cloudflare Worker mode, `WorkerTransactionRecorder` must never call `upstreamBody.tee()` or `upstreamRes.clone()`.

---

## File Structure

- **Modify:**
  - `src/types/index.ts` — add `TransactionBaseContext`, `StreamRecordOptions`, `JsonRecordOptions`, `TransactionRecorder` interfaces and `TRANSACTION_RECORDER?: TransactionRecorder` on `Env`.
  - `src/node/env.ts` — bind `TRANSACTION_RECORDER` on `Env` in `createLocalEnv`.
  - `src/routes/claudeDirectRoutes.ts` — replace inline `if (captureResponse)` stream/JSON logging blocks with `getTransactionRecorder(c.env)`.
  - `src/routes/geminiDirectRoutes.ts` — replace inline `if (captureResponse)` stream/JSON logging blocks with `getTransactionRecorder(c.env)`.
  - `tests/localServerIntegration.test.ts` — verify `handle.env.TRANSACTION_RECORDER` binding and recorder resolution.
- **Create:**
  - `src/services/transactionRecorder.ts` — `WorkerTransactionRecorder`, `LocalTransactionRecorder`, `workerTransactionRecorder`, `localTransactionRecorder`, `getTransactionRecorder`.
  - `tests/transactionRecorder.test.ts` — unit tests for both recorder strategies, stream cancellation, disabled logs fast-path, and resolution priority.

---

### Task 1: `TransactionRecorder` Strategies & Unit Tests

**Files:**
- Modify: `src/types/index.ts`
- Create: `src/services/transactionRecorder.ts`
- Test: `tests/transactionRecorder.test.ts`

**Interfaces:**
- Consumes: `payloadLogger`, `collectSseStreamJsonPayload` from `src/services/payloadLogger.ts`; `createGeminiToClaudeSseTransformStream` from `src/services/geminiProxyConverter.ts`; `scheduleBackgroundTask`, `shouldCaptureResponsePayload` from `src/utils/requestHelper.ts`
- Produces:
  - `src/types/index.ts` & `src/services/transactionRecorder.ts`:
    - `export interface TransactionBaseContext`
    - `export interface StreamRecordOptions`
    - `export interface JsonRecordOptions`
    - `export interface TransactionRecorder`
    - `export class WorkerTransactionRecorder implements TransactionRecorder`
    - `export class LocalTransactionRecorder implements TransactionRecorder`
    - `export const workerTransactionRecorder: WorkerTransactionRecorder`
    - `export const localTransactionRecorder: LocalTransactionRecorder`
    - `export function getTransactionRecorder(env?: Env): TransactionRecorder`

- [x] **Step 1: Write the failing test in `tests/transactionRecorder.test.ts`**

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from 'hono';
import {
  getTransactionRecorder,
  localTransactionRecorder,
  LocalTransactionRecorder,
  TransactionBaseContext,
  workerTransactionRecorder,
  WorkerTransactionRecorder,
} from '../src/services/transactionRecorder';
import { payloadLogger } from '../src/services/payloadLogger';
import type { Env } from '../src/types';

function createMockContext(env: Env = {}): {
  c: Context<{ Bindings: Env }>;
  waitUntilPromises: Promise<unknown>[];
} {
  const waitUntilPromises: Promise<unknown>[] = [];
  const c = {
    env,
    req: {
      raw: new Request('http://localhost/v1/messages', { method: 'POST' }),
    },
    executionCtx: {
      waitUntil: (p: Promise<unknown>) => {
        waitUntilPromises.push(p);
      },
      passThroughOnException: () => {},
    },
  } as unknown as Context<{ Bindings: Env }>;
  return { c, waitUntilPromises };
}

function createBaseTxContext(overrides: Partial<TransactionBaseContext> = {}): TransactionBaseContext {
  return {
    transactionId: 'tx-unit-1',
    startTime: Date.now() - 25,
    enableTransactionLogs: true,
    protocol: 'claude',
    originalModel: 'claude-3-5-sonnet',
    targetModel: 'gemini-2.5-pro',
    serverName: 'Node-1',
    serverIndex: 0,
    account: 'sk-ant...1234',
    reqPath: '/v1/messages',
    method: 'POST',
    status: 200,
    clientRequest: { model: 'claude-3-5-sonnet' },
    clientRequestSerialized: '{"model":"claude-3-5-sonnet"}',
    upstreamRequest: { contents: [] },
    upstreamRequestSerialized: '{"contents":[]}',
    timeZone: 'Asia/Shanghai',
    retentionDays: 7,
    ...overrides,
  };
}

describe('TransactionRecorder Strategies (Worker vs Local)', () => {
  beforeEach(() => {
    payloadLogger.resetMemoryStore();
  });

  it('resolves WorkerTransactionRecorder vs LocalTransactionRecorder based on Env and overrides', () => {
    expect(getTransactionRecorder({})).toBe(workerTransactionRecorder);
    expect(
      getTransactionRecorder({
        CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '' },
      })
    ).toBe(localTransactionRecorder);

    // Explicit env override wins over CF_VERSION_METADATA and pre-bound TRANSACTION_RECORDER
    expect(
      getTransactionRecorder({
        CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '' },
        TRANSACTION_RECORDER: localTransactionRecorder,
        ENABLE_RESPONSE_LOGS: 'false',
      })
    ).toBe(workerTransactionRecorder);

    expect(
      getTransactionRecorder({
        TRANSACTION_RECORDER: workerTransactionRecorder,
        ENABLE_RESPONSE_LOGS: 'true',
      })
    ).toBe(localTransactionRecorder);
  });

  it('WorkerTransactionRecorder never calls tee() or clone() and records response: null', async () => {
    const recorder = new WorkerTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"ping"}\n\n'));
        controller.close();
      },
    });
    const teeSpy = vi.spyOn(stream, 'tee');

    const outStream = recorder.recordStreamResponse(c, createBaseTxContext({ transactionId: 'w-stream' }), {
      upstreamBody: stream,
      mode: 'direct',
    });
    expect(teeSpy).not.toHaveBeenCalled();
    const text = await new Response(outStream).text();
    expect(text).toContain('ping');

    const upstreamRes = new Response('{"id":"msg_w"}', { status: 200 });
    const cloneSpy = vi.spyOn(upstreamRes, 'clone');
    recorder.recordJsonResponse(c, createBaseTxContext({ transactionId: 'w-json' }), {
      upstreamRes,
    });
    expect(cloneSpy).not.toHaveBeenCalled();

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(2);
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      expect(detail?.response).toBeNull();
    }
  });

  it('LocalTransactionRecorder captures direct SSE stream, claude-proxy SSE stream, and JSON responses', async () => {
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();

    // 1. Direct SSE stream
    const directStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"DirectChunk"}]}}]}\n\n'));
        controller.close();
      },
    });
    const clientDirect = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'l-direct', protocol: 'gemini' }),
      { upstreamBody: directStream, mode: 'direct' }
    );
    await new Response(clientDirect).text();

    // 2. Claude-proxy SSE stream
    const proxyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"ProxyChunk"}]}}],"usageMetadata":{"candidatesTokenCount":3}}\n\n'
          )
        );
        controller.close();
      },
    });
    const clientProxy = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'l-proxy', protocol: 'claude' }),
      { upstreamBody: proxyStream, mode: 'claude-proxy', proxyModelName: 'claude-3-5-sonnet' }
    );
    const proxyOut = await new Response(clientProxy).text();
    expect(proxyOut).toContain('ProxyChunk');

    // 3. Raw cloned JSON response
    const rawJsonRes = new Response('{"candidates":[{"content":{"parts":[{"text":"RawJson"}]}}]}', {
      status: 200,
    });
    recorder.recordJsonResponse(c, createBaseTxContext({ transactionId: 'l-json' }), {
      upstreamRes: rawJsonRes,
    });
    // Caller can still consume rawJsonRes.body without lock conflict
    expect(await rawJsonRes.text()).toContain('RawJson');

    await Promise.all(waitUntilPromises);

    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(3);
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      expect(detail?.response).not.toBeNull();
    }
  });

  it('LocalTransactionRecorder resolves and saves partial events when client cancels proxy stream early', async () => {
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();

    const infiniteStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(
          encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"Part1"}]}}]}\n\n')
        );
      },
    });

    const clientStream = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'l-cancel' }),
      { upstreamBody: infiniteStream, mode: 'claude-proxy', proxyModelName: 'claude-3-5-sonnet' }
    );
    const reader = clientStream.getReader();
    await reader.read();
    await reader.cancel('User cancelled');

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(1);
    const item = logs.logs[0];
    const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
    expect(Array.isArray(detail?.response)).toBe(true);
  });

  it('skips logging completely when enableTransactionLogs is false', async () => {
    const saveSpy = vi.spyOn(payloadLogger, 'saveTransaction');
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();

    const res = new Response('{"ok":true}');
    recorder.recordJsonResponse(c, createBaseTxContext({ enableTransactionLogs: false }), {
      upstreamRes: res,
    });
    expect(waitUntilPromises).toHaveLength(0);
    expect(saveSpy).not.toHaveBeenCalled();
    saveSpy.mockRestore();
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/transactionRecorder.test.ts`
Expected: FAIL with module resolution error for `../src/services/transactionRecorder`.

- [x] **Step 3: Add `TransactionRecorder` types to `src/types/index.ts` and implement `src/services/transactionRecorder.ts`**

1. In `src/types/index.ts`:
   - Add `TransactionBaseContext`, `StreamRecordOptions`, `JsonRecordOptions`, and `TransactionRecorder` interfaces (using `unknown` for context parameter in `src/types/index.ts` or importing `Context` from `'hono'`).
   - Add `TRANSACTION_RECORDER?: TransactionRecorder;` to `Env`.
2. In `src/services/transactionRecorder.ts`:
   - Implement `WorkerTransactionRecorder` and `LocalTransactionRecorder` adhering to Section 3.2 and 3.3 of the spec.
   - Implement `getTransactionRecorder(env?: Env): TransactionRecorder`:
     - If `env?.ENABLE_RESPONSE_LOGS !== undefined`, return `shouldCaptureResponsePayload(env) ? localTransactionRecorder : workerTransactionRecorder`.
     - If `env?.TRANSACTION_RECORDER`, return `env.TRANSACTION_RECORDER`.
     - Return `shouldCaptureResponsePayload(env) ? localTransactionRecorder : workerTransactionRecorder`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/transactionRecorder.test.ts`
Expected: PASS (5 passed).

- [x] **Step 5: Commit**

```bash
git add src/types/index.ts src/services/transactionRecorder.ts tests/transactionRecorder.test.ts
git commit -m "feat(logger): add TransactionRecorder strategy with Worker and Local implementations"
```

---

### Task 2: Wire `TransactionRecorder` into Local Env & Route Handlers

**Files:**
- Modify: `src/node/env.ts`
- Modify: `src/routes/claudeDirectRoutes.ts`
- Modify: `src/routes/geminiDirectRoutes.ts`
- Test: `tests/localServerIntegration.test.ts`

**Interfaces:**
- Consumes: `getTransactionRecorder`, `localTransactionRecorder`, `workerTransactionRecorder`, `TransactionBaseContext` from `src/services/transactionRecorder.ts`
- Produces: Clean route handlers in `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts` delegating stream and JSON response logging to `getTransactionRecorder(c.env)`.

- [x] **Step 1: Add binding assertion in `tests/localServerIntegration.test.ts`**

In `tests/localServerIntegration.test.ts`, inside `'determines response capture policy via shouldCaptureResponsePayload'`, assert that `localHandle.env.TRANSACTION_RECORDER` is defined and `getTransactionRecorder(localHandle.env)` returns `localTransactionRecorder`.

- [x] **Step 2: Update `src/node/env.ts`, `src/routes/claudeDirectRoutes.ts`, and `src/routes/geminiDirectRoutes.ts`**

1. In `src/node/env.ts`:
   - Import `localTransactionRecorder` and `workerTransactionRecorder` from `'../services/transactionRecorder'`.
   - Import `shouldCaptureResponsePayload` from `'../utils/requestHelper'`.
   - Bind `TRANSACTION_RECORDER` on `env` in `createLocalEnv`:
     ```ts
     TRANSACTION_RECORDER:
       mergedEnv.ENABLE_RESPONSE_LOGS !== undefined &&
       !shouldCaptureResponsePayload({ ENABLE_RESPONSE_LOGS: mergedEnv.ENABLE_RESPONSE_LOGS })
         ? workerTransactionRecorder
         : localTransactionRecorder,
     ```
2. In `src/routes/claudeDirectRoutes.ts`:
   - Import `getTransactionRecorder` and `TransactionBaseContext` from `'../services/transactionRecorder'`.
   - Remove unused `collectSseStreamJsonPayload` and `shouldCaptureResponsePayload` imports.
   - Build `txCtx: TransactionBaseContext` once after `upstreamRes` arrives and replace the streaming and non-streaming response logging blocks with `recorder.recordStreamResponse(...)` and `recorder.recordJsonResponse(...)`.
3. In `src/routes/geminiDirectRoutes.ts`:
   - Import `getTransactionRecorder` and `TransactionBaseContext` from `'../services/transactionRecorder'`.
   - Remove unused `collectSseStreamJsonPayload` and `shouldCaptureResponsePayload` imports.
   - Build `txCtx: TransactionBaseContext` and delegate to `recorder.recordStreamResponse(...)` (when `isStreamResponse && upstreamRes.body`) or `recorder.recordJsonResponse(...)`.

- [x] **Step 3: Format and run full verification pipeline**

Run: `npm run format && npm run check`
Expected: `typecheck` passes with 0 errors, `format:check` passes, and all 26 test suites pass.

- [x] **Step 4: Commit**

```bash
git add src/node/env.ts src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts tests/localServerIntegration.test.ts
git commit -m "refactor(routes): delegate response logging to TransactionRecorder strategy"
```
