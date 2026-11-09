# Direct Mode Options A, B & C Streamlining Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate remaining Worker CPU bottlenecks in direct proxy mode by implementing Option A (zero-parse SSE and non-stream response logging), Option B (removing `createMonitoredClientStream` per-chunk JS wrapper), and Option C (removing `ignoredTools`, `AskUserQuestion`, `sanitizeGeminiSchema`, and `googleSearch` tool processing from `DirectPreprocessor`).

**Architecture:** Introduce `collectSseStreamJsonPayload` and `responseSerialized` in `PayloadLogger` so streaming and non-streaming direct routes write raw JSON strings directly into R2 without `JSON.parse`/`JSON.stringify` round-trips; return the native `.tee()` client branch directly to `new Response()` while relying on `c.req.raw.signal` for client disconnect propagation; and strip all tool-level filtering, schema rewriting, and search tool injection from `DirectPreprocessor`.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers Runtime APIs (`ReadableStream`, D1, R2, KV), Vitest.

**Spec:** Approved in-chat bounded design for Options A, B, and C (2026-11-09).

## Global Constraints

- Zero-Blocking TTFB: Never await database, KV, or R2 writes before returning `Response(clientStream)`.
- Immutability: Never mutate incoming request objects (`claudeBody`, `body`, or tool schemas) in place.
- Type Safety: `npm run typecheck` must pass with zero errors and no new `any` types.
- Verification: `npm run check` (`typecheck`, `format:check`, and `vitest`) must pass cleanly.

## Review Focus

1. `collectSseStreamJsonPayload` must collect only valid JSON `data:` lines (ignoring `[DONE]`, empty lines, and non-JSON lines) and return `'[' + lines.join(',') + ']'` without calling `JSON.parse` during stream reading.
2. When `STORAGE_BUCKET` (R2) is bound and `responseSerialized` is provided, `PayloadLogger.saveTransaction` must splice `responseSerialized` directly into the R2 JSON payload without calling `JSON.parse` or `JSON.stringify` on the response.
3. When `STORAGE_BUCKET` is unbound (in-memory fallback `memoryStore`), `PayloadLogger.saveTransaction` must still populate `memoryRecord.response` by parsing `responseSerialized` so `getLogDetail` returns structured objects/arrays in memory-only mode.
4. Direct streaming routes must pass `rawClientStream` from `upstreamRes.body.tee()` directly to `new Response(rawClientStream)` without wrapping in `createMonitoredClientStream`.
5. `DirectPreprocessor.preprocessClaudeDirectRequest` and `DirectPreprocessor.preprocessGeminiDirectRequest` must leave `tools` completely untouched by reference (no `ignoredTools` filtering, no `AskUserQuestion` pruning, no `sanitizeGeminiSchema` in Gemini direct mode, and no `googleSearch` injection).

---

### Task 1: Option A — Zero-Parse SSE & Non-Stream Response Logging (`responseSerialized`)

**Files:**
- Modify: `src/types/index.ts:279-299`
- Modify: `src/services/payloadLogger.ts:181-365, 510-615`
- Modify: `src/routes/claudeDirectRoutes.ts:340-390, 430-467, 720-758, 910-946, 1105-1143`
- Modify: `src/routes/geminiDirectRoutes.ts:143-237`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `SaveTransactionParams.responseSerialized?: string | null` in `src/types/index.ts`
  - `collectSseStreamJsonPayload(stream: ReadableStream<Uint8Array>, maxEvents?: number, options?: ParseSseStreamOptions): Promise<string>` in `src/services/payloadLogger.ts`

- [x] **Step 1: Write the failing test in `tests/payloadLogger.test.ts`**

Add to `tests/payloadLogger.test.ts`:
```ts
it('collects SSE stream into a JSON array string without JSON.parse and writes responseSerialized to R2 without JSON.stringify', async () => {
  const encoder = new TextEncoder();
  const parseSpy = vi.spyOn(JSON, 'parse');
  parseSpy.mockClear();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1"}}\n\n'
        )
      );
      controller.enqueue(
        encoder.encode(
          'data: {"type":"content_block_delta","delta":{"text":"Hi"}}\n\ndata: [DONE]\n\n'
        )
      );
      controller.close();
    },
  });

  const rawArrayJson = await collectSseStreamJsonPayload(stream, 2000);
  expect(parseSpy).not.toHaveBeenCalled();
  expect(rawArrayJson).toBe(
    '[{"type":"message_start","message":{"id":"msg_1"}},{"type":"content_block_delta","delta":{"text":"Hi"}}]'
  );

  const r2Map = new Map<string, string>();
  const mockR2 = {
    put: async (k: string, v: string) => {
      r2Map.set(k, v);
    },
  } as unknown as R2Bucket;

  const reqObj = { model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Hi' }] };
  const reqSerialized = JSON.stringify(reqObj);

  parseSpy.mockClear();
  await payloadLogger.saveTransaction(
    { STORAGE_BUCKET: mockR2 },
    {
      transactionId: 'tx-zero-parse-r2',
      protocol: 'claude',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: reqObj,
      upstreamRequest: reqObj,
      upstreamRequestSerialized: reqSerialized,
      responseSerialized: rawArrayJson,
      status: 200,
      isStream: true,
      reqPath: '/v1/messages',
    }
  );

  // Neither JSON.parse nor JSON.stringify on reqObj/response should be invoked when writing to R2
  expect(parseSpy).not.toHaveBeenCalled();
  parseSpy.mockRestore();

  const stored = JSON.parse(Array.from(r2Map.values())[0]);
  expect(stored.response).toHaveLength(2);
  expect(stored.response[0].type).toBe('message_start');
  expect(stored.resSize).toBe(rawArrayJson.length);
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`collectSseStreamJsonPayload` is not defined).

- [x] **Step 3: Implement `collectSseStreamJsonPayload` and `responseSerialized` in `src/services/payloadLogger.ts` and direct routes**

In `src/types/index.ts`:
- Add `responseSerialized?: string | null;` to `SaveTransactionParams`.

In `src/services/payloadLogger.ts`:
- Export `async function collectSseStreamJsonPayload(stream: ReadableStream<Uint8Array>, maxEvents: number = 2000, options?: ParseSseStreamOptions): Promise<string>`:
  - Uses the same `scheduleTimeoutCheck`, `onAbort`, and `lineStart` cursor scanning as `parseSseStreamToEvents`.
  - For each `rawLine.startsWith('data:')`: extract `const dataStr = rawLine.slice(5).trim();`. If `dataStr.length >= 2 && ((dataStr.startsWith('{') && dataStr.endsWith('}')) || (dataStr.startsWith('[') && dataStr.endsWith(']'))) && dataStr !== '[DONE]'`, push `dataStr` into `rawEvents: string[]` without calling `JSON.parse`.
  - Return `'[' + rawEvents.join(',') + ']'`.
- In `PayloadLogger.saveTransaction`:
  - If `typeof params.responseSerialized === 'string' && params.responseSerialized.length > 0`, set `resResult = { json: params.responseSerialized, size: params.responseSerialized.length }`.
  - Only parse `params.responseSerialized` into an object/array if `params.response === undefined` AND `(!bucket || r2WriteFailed)` (when populating `this.memoryStore` fallback).

---

### Task 2: Option B — Remove `createMonitoredClientStream` & Use Direct Stream / Text Logging in Routes

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts:6-17, 341-387, 430-467, 720-758, 910-946, 1105-1143`
- Modify: `src/routes/geminiDirectRoutes.ts:6-17, 143-237`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `collectSseStreamJsonPayload` and `SaveTransactionParams.responseSerialized` from Task 1.

- [x] **Step 1: Update `tests/workerRoutes.test.ts` for native `req.signal` stream cancellation**

In `tests/workerRoutes.test.ts`:
- In `it('persists partial stream log immediately when client cancels response stream mid-flight')`:
  - Pass an `AbortController` signal to the request (`signal: reqAbortController.signal`) and call `reqAbortController.abort('User clicked stop')` alongside `await reader.cancel('User clicked stop')` to simulate Cloudflare Workers aborting `req.raw.signal` on client disconnect.

- [x] **Step 2: Remove `createMonitoredClientStream` usage and wire `collectSseStreamJsonPayload` + `resClone.text()` in direct routes**

In `src/routes/claudeDirectRoutes.ts`:
- Import `collectSseStreamJsonPayload` from `../services/payloadLogger` and remove `createMonitoredClientStream` import.
- In direct streaming branch (`lines 341-387`):
  - `const [clientStream, logStream] = upstreamRes.body.tee();`
  - Inside `logTask`: call `const responseSerialized = await collectSseStreamJsonPayload(logStream, 2000, { signal: c.req.raw.signal });` and pass `responseSerialized` to `payloadLogger.saveTransaction`.
  - Return `new Response(clientStream, { status: upstreamRes.status, headers: resHeaders })` directly.
- In direct non-streaming branches (`/messages`, `/messages/count_tokens`, `/models`, `/models/:model_id`):
  - Replace `const parsedRes = await readUpstreamPayload(resClone)` with `const rawResText = await resClone.text().catch(() => '');` and pass `responseSerialized: rawResText || 'null'` to `payloadLogger.saveTransaction`.

In `src/routes/geminiDirectRoutes.ts`:
- Import `collectSseStreamJsonPayload` from `../services/payloadLogger` and remove `createMonitoredClientStream` import.
- In streaming branch (`lines 144-190`):
  - `const [clientStream, logStream] = upstreamRes.body.tee();`
  - Inside `logTask`: call `const responseSerialized = await collectSseStreamJsonPayload(logStream, 2000, { signal: c.req.raw.signal });` and pass `responseSerialized` to `payloadLogger.saveTransaction`.
  - Return `new Response(clientStream, { status: upstreamRes.status, headers: resHeaders })` directly.
- In non-streaming branch (`lines 192-235`):
  - Read `const rawResText = await resClone.text().catch(() => '');` and pass `responseSerialized: rawResText || 'null'` to `payloadLogger.saveTransaction`.

- [x] **Step 3: Run tests to verify Tasks 1 & 2 pass**

Run: `npx vitest run tests/payloadLogger.test.ts tests/workerRoutes.test.ts`
Expected: PASS

- [x] **Step 4: Commit Tasks 1 & 2**

```bash
git add src/types/index.ts src/services/payloadLogger.ts src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts tests/payloadLogger.test.ts tests/workerRoutes.test.ts
git commit -m "perf(direct): stream raw client body without JS pull wrapper and log responses without JSON.parse

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Option C — Remove Tool Filtering, Schema Rewriting & `googleSearch` Injection from `DirectPreprocessor`

**Files:**
- Modify: `src/services/directPreprocessor.ts:10, 13-51, 366-452, 673-734, 1141-1225`
- Modify: `config/defaultConfig.json:39-43`
- Test: `tests/directPreprocessor.test.ts`, `tests/workerRoutes.test.ts`

**Interfaces:**
- Produces:
  - Streamlined `DirectPreprocessor.preprocessClaudeDirectRequest` and `DirectPreprocessor.preprocessGeminiDirectRequest` that pass `tools` through untouched by reference.

- [x] **Step 1: Update tests in `tests/directPreprocessor.test.ts` and `tests/workerRoutes.test.ts` to assert zero-touch tool passthrough**

In `tests/directPreprocessor.test.ts`:
- In `resolves model mappings, converts -high to output_config.effort=high, cleans system fingerprints, and strips empty system`:
  - Pass `ephemeralUserMessages: ['[Your previous response had no visible output. Please continue and produce a user-visible response.]']` in config and assert that `res.directRequest.tools` preserves the original `body.tools` reference without filtering `ignoredTools`.
- Replace the `AskUserQuestion` pruning test and `googleSearch` injection tests with a test verifying that `preprocessClaudeDirectRequest` and `preprocessGeminiDirectRequest` preserve `tools` untouched by reference even when `ignoredTools`, `AskUserQuestion`, or `enableGoogleSearchGrounding` are present.
- In `applies full 7-step preprocessing to Gemini direct requests`:
  - Pass `ephemeralUserMessages` in config and assert that `res.modifiedBody.tools` equals `rawGemBody.tools` by reference (`expect(res.modifiedBody.tools).toBe(rawGemBody.tools)`).

In `tests/workerRoutes.test.ts`:
- In `applies unified preprocessing on Gemini /v1beta route`:
  - Assert that `sentGemBody.systemInstruction` is cleaned while `sentGemBody.tools` is forwarded untouched without filtering `Artifact` or rewriting `exclusiveMinimum`.

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/directPreprocessor.test.ts tests/workerRoutes.test.ts`
Expected: FAIL (`tools` are still being filtered, pruned, and injected).

- [x] **Step 3: Remove tool filtering, `AskUserQuestion` pruning, Gemini direct schema sanitization, and `googleSearch` injection from `src/services/directPreprocessor.ts` and `config/defaultConfig.json`**

In `src/services/directPreprocessor.ts`:
- Remove `sanitizeGeminiSchema` import from `./geminiProxyConverter`.
- Simplify `cleanClaudeTools(tools: ClaudeTool[]): ClaudeTool[]` to return `tools || []` directly.
- In `preprocessClaudeDirectRequest`:
  - Remove the `ignoredTools` filtering block, the `this.cleanClaudeTools` call, and the `config.enableGoogleSearchGrounding` tool injection block.
- In `preprocessGeminiDirectRequest`:
  - Remove Step 3 (`modifiedBody.tools` loop with `ignoredTools`, `pruneAskUserQuestionSchema`, and `sanitizeGeminiSchema`) and the `config.enableGoogleSearchGrounding` tool injection block.

In `config/defaultConfig.json`:
- Set `"ignoredTools": []` and `"ephemeralUserMessages": []`.

- [x] **Step 4: Run full verification pipeline**

Run: `npm run check`
Expected: PASS (`typecheck`, `format:check`, and all Vitest suites pass).

- [x] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts config/defaultConfig.json tests/directPreprocessor.test.ts tests/workerRoutes.test.ts
git commit -m "perf(preprocessor): remove tool filtering, schema rewriting, and googleSearch injection in direct mode

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
