# TransactionRecorder Strategy Abstraction (Worker vs. Local Response Logging) Design Specification

- **Date**: 2026-11-10
- **Status**: Approved Draft (Ready for User Spec Review)
- **Target**: `app-hub` LLM Edge Gateway & Local Node Runtime

---

## 1. Background & Problem Statement

`app-hub` runs in two distinct deployment environments with fundamentally different CPU constraints:
1. **Cloudflare Workers Edge Mode**: Subject to strict per-invocation CPU time limits (10ms–50ms on Free/Standard plans). Splitting (`tee()`) long SSE streams, cloning response bodies, and parsing thousands of JSON chunks inside the Worker isolate risks hitting `CPU Time Limit Exceeded`. Therefore, Worker mode records request metadata and payloads while keeping `response: null`.
2. **Local Node.js Mode**: Runs on dedicated local hardware without per-request CPU time limits. Users expect full transaction audit logs including complete streaming and non-streaming response payloads stored in SQLite (`data/app-hub.sqlite`) and local disk (`data/logs/`).

Previously, this behavioral difference was implemented via inline `if (captureResponse)` branches inside `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts`, mixing stream teeing, reader wrapping, and response cloning directly into route handlers (~150 lines of logging plumbing across routes).

This specification introduces the **`TransactionRecorder`** strategy pattern to decouple route handlers from environment-specific response capture and logging details.

---

## 2. Goals & Non-Goals

### 2.1 Goals
- **Purify Route Handlers**: Remove all `if (captureResponse)`, `.tee()`, `.clone()`, and SSE event collection logic from `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts`.
- **Two Dedicated Implementations**:
  - `WorkerTransactionRecorder`: Zero-CPU response pass-through (`response: null`, no `.tee()`, no `.clone()`).
  - `LocalTransactionRecorder`: Full response capture for both streaming (`direct` `.tee()` and `claude-proxy` `onEvent` collection) and non-streaming (`parsedResponse` or `upstreamRes.clone().text()`) responses.
- **First-Class Dependency Injection**: Support binding `TRANSACTION_RECORDER?: TransactionRecorder` directly on `Env` (wired automatically in `createLocalEnv`), with automatic fallback via `getTransactionRecorder(env)`.
- **Zero TTFB Regression**: Preserve immediate stream return (`< 2ms` TTFB) in both implementations by scheduling all persistence tasks via `scheduleBackgroundTask`.

### 2.2 Non-Goals
- Replacing `PayloadLogger` or the underlying `D1Database` / `R2Bucket` storage adapters (`LocalD1Database` and `LocalR2Bucket` remain the persistence layer called by `PayloadLogger`).

---

## 3. Architecture & Interface Design

```
┌────────────────────────────────────────────────────────────────────────┐
│ Route Layer: claudeDirectRoutes.ts / geminiDirectRoutes.ts             │
│  const recorder = getTransactionRecorder(c.env);                       │
│  recorder.recordStreamResponse(c, txCtx, options)                      │
│  recorder.recordJsonResponse(c, txCtx, options)                        │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                  ┌─────────────────┴─────────────────┐
                  ▼                                   ▼
┌───────────────────────────────────┐ ┌──────────────────────────────────┐
│ WorkerTransactionRecorder         │ │ LocalTransactionRecorder         │
│  - Zero stream tee() / clone()    │ │  - Direct SSE: body.tee() +      │
│  - No onEvent capture overhead    │ │    collectSseStreamJsonPayload() │
│  - Logs request + response: null  │ │  - Proxy SSE: onEvent collector  │
│                                   │ │  - JSON: parsedResponse / clone()│
└─────────────────┬─────────────────┘ └───────────────┬──────────────────┘
                  │                                   │
                  └─────────────────┬─────────────────┘
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ PayloadLogger.saveTransaction(c.env, params)                           │
└────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Core Types & Contract (`src/services/transactionRecorder.ts`)

```ts
import { Context } from 'hono';
import { Env, LogProtocol } from '../types';

export interface TransactionBaseContext {
  transactionId: string;
  startTime: number;
  enableTransactionLogs: boolean;
  protocol: LogProtocol;
  originalModel: string | null;
  targetModel: string | null;
  serverName: string | null;
  serverIndex: number;
  account: string | null;
  reqPath: string;
  method: string;
  status: number;
  clientRequest: unknown;
  clientRequestSerialized: string | null;
  upstreamRequest: unknown;
  upstreamRequestSerialized: string | null;
  timeZone: string;
  retentionDays: number;
}

export interface StreamRecordOptions {
  upstreamBody: ReadableStream<Uint8Array>;
  mode: 'direct' | 'claude-proxy';
  proxyModelName?: string;
}

export interface JsonRecordOptions {
  upstreamRes: Response;
  parsedResponse?: unknown;
  isStreamFlag?: boolean;
}

export interface TransactionRecorder {
  recordStreamResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: StreamRecordOptions
  ): ReadableStream<Uint8Array>;

  recordJsonResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: JsonRecordOptions
  ): void;
}
```

### 3.2 `WorkerTransactionRecorder` Behavior

1. **`recordStreamResponse(c, txCtx, options)`**:
   - If `txCtx.enableTransactionLogs !== false`, immediately schedules `payloadLogger.saveTransaction` via `scheduleBackgroundTask` with `response: null`, `isStream: true`, and `durationMs: Date.now() - txCtx.startTime`.
   - Returns `options.mode === 'claude-proxy'` ? `options.upstreamBody.pipeThrough(createGeminiToClaudeSseTransformStream(options.proxyModelName || ''))` : `options.upstreamBody`.
2. **`recordJsonResponse(c, txCtx, options)`**:
   - If `txCtx.enableTransactionLogs !== false`, immediately schedules `payloadLogger.saveTransaction` via `scheduleBackgroundTask` with `response: null`, `isStream: Boolean(options.isStreamFlag)`, and `durationMs: Date.now() - txCtx.startTime`.

### 3.3 `LocalTransactionRecorder` Behavior

1. **`recordStreamResponse(c, txCtx, options)`**:
   - If `txCtx.enableTransactionLogs === false`, delegates directly to pass-through stream transformation without logging.
   - When `options.mode === 'claude-proxy'`:
     - Creates `createGeminiToClaudeSseTransformStream(options.proxyModelName || '', { onEvent })` collecting up to 2000 events into `capturedEvents: unknown[]`.
     - Wraps the transformed stream in a monitored `ReadableStream<Uint8Array>` that resolves `streamFinishedPromise` when the stream completes, errors, or is cancelled (or when `c.req.raw.signal` aborts).
     - Schedules background task awaiting `streamFinishedPromise` and calling `payloadLogger.saveTransaction` with `response: capturedEvents`, `isStream: true`, and `durationMs: Date.now() - txCtx.startTime`.
   - When `options.mode === 'direct'`:
     - Calls `const [clientStream, logStream] = options.upstreamBody.tee()`.
     - Schedules background task calling `collectSseStreamJsonPayload(logStream, 2000, { signal: c.req.raw.signal })` and `payloadLogger.saveTransaction` with `responseSerialized`, `isStream: true`, and `durationMs: Date.now() - txCtx.startTime`.
     - Returns `clientStream` immediately.
2. **`recordJsonResponse(c, txCtx, options)`**:
   - If `txCtx.enableTransactionLogs === false`, returns immediately.
   - If `options.parsedResponse !== undefined`, schedules `payloadLogger.saveTransaction` with `response: options.parsedResponse`.
   - Otherwise clones `options.upstreamRes.clone()` synchronously (before the caller consumes `upstreamRes.body`) and schedules a background task that awaits `resClone.text()` and calls `payloadLogger.saveTransaction` with `responseSerialized: rawText`.

### 3.4 Resolution & Dependency Injection (`getTransactionRecorder`)

- `Env` in `src/types/index.ts` includes `TRANSACTION_RECORDER?: TransactionRecorder`.
- `createLocalEnv` in `src/node/env.ts` sets `TRANSACTION_RECORDER: localTransactionRecorder` by default (unless `ENABLE_RESPONSE_LOGS === 'false'`, in which case it binds `workerTransactionRecorder`).
- `getTransactionRecorder(env?: Env): TransactionRecorder`:
  1. If `env?.ENABLE_RESPONSE_LOGS !== undefined`, respects the explicit override (`true` -> `localTransactionRecorder`, `false` -> `workerTransactionRecorder`).
  2. If `env?.TRANSACTION_RECORDER` is bound, returns `env.TRANSACTION_RECORDER`.
  3. If `shouldCaptureResponsePayload(env)` is `true`, returns `localTransactionRecorder`.
  4. Otherwise returns `workerTransactionRecorder`.

---

## 4. Verification & Testing Strategy

1. **Unit Tests (`tests/transactionRecorder.test.ts`)**:
   - Verifies `WorkerTransactionRecorder` never calls `.tee()` or `.clone()` on upstream streams/responses and saves `response: null`.
   - Verifies `LocalTransactionRecorder` captures full response payloads across `'direct'` SSE streams, `'claude-proxy'` SSE streams, pre-parsed JSON responses, and raw cloned JSON responses.
   - Verifies `getTransactionRecorder(env)` selects the expected implementation based on `env.TRANSACTION_RECORDER`, `env.CF_VERSION_METADATA`, and `env.ENABLE_RESPONSE_LOGS`.
2. **Route & Integration Tests (`tests/workerRoutes.test.ts`, `tests/localServerIntegration.test.ts`)**:
   - All existing Worker route tests and Local Node Server integration tests pass with zero regressions.
