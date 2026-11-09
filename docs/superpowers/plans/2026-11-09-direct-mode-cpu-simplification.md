# Direct Mode CPU Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce Cloudflare Worker CPU execution time in direct proxy mode by simplifying the SSE stream logging loop, reusing pre-serialized upstream request payloads, applying Copy-on-Write and fast short-circuiting in `DirectPreprocessor`, and caching `allowedModels` sets in `UpstreamManager`.

**Architecture:** Replace per-chunk timer allocation and `Promise.race` in `parseSseStreamToEvents` with a single activity-timestamp timeout monitor and cursor-based line scanning; pass the already-serialized `requestBodyString` from direct routes into `PayloadLogger.saveTransaction` so unchanged upstream/client payloads skip redundant `JSON.stringify` passes; add fast regex short-circuiting and Copy-on-Write reference preservation in `DirectPreprocessor`; and memoize normalized `allowedModels` `Set`s per `UpstreamServerConfig` in `UpstreamManager`.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers Runtime APIs (`ReadableStream`, D1, R2, KV), Vitest.

**Spec:** Approved in-chat bounded design (2026-11-09).

## Global Constraints

- Zero-Blocking TTFB: Never await database, KV, or R2 writes before returning `Response(clientStream)`.
- Immutability: Never mutate incoming request objects (`claudeBody`, `body`, or tool schemas) in place.
- Type Safety: `npm run typecheck` must pass with zero errors and no new `any` types.
- Backward Compatibility: All existing test suites in `tests/` must pass without weakening assertions.

## Review Focus

1. `parseSseStreamToEvents` must still flush partial events immediately when `AbortSignal` aborts or when `chunkTimeoutMs` expires on a stalled stream.
2. `parseSseStreamToEvents` must handle multi-chunk SSE lines split across arbitrary byte boundaries and flush trailing buffered lines without trailing `\n`.
3. `PayloadLogger.saveTransaction` must NOT reuse `upstreamRequestSerialized` when `omitRequestMediaBase64` modified the upstream request to truncate `>256B` base64 media data.
4. `DirectPreprocessor.preprocessGeminiDirectRequest` Copy-on-Write must never mutate the caller's original `body.contents` or `turn.parts` arrays when stripping historical `thought` parts or injecting `thoughtSignature`.
5. `UpstreamManager.serverSupportsModel` cache must invalidate if a server object's `allowedModels` array reference is replaced.

---

### Task 1: Simplify `parseSseStreamToEvents` Hot Loop & Reuse Pre-Serialized Payloads in `PayloadLogger`

**Files:**
- Modify: `src/types/index.ts:279-297`
- Modify: `src/services/payloadLogger.ts:181-317, 502-520`
- Modify: `src/routes/claudeDirectRoutes.ts:68-72, 194-213, 310-328, 358-376, 401-419, 437-455, 481-499, 537-541, 616-634, 662-680, 694-712, 726-744, 770-788, 800-803, 852-870, 882-900, 916-934, 958-976, 989-992, 1046-1064, 1080-1098, 1112-1130, 1156-1174`
- Modify: `src/routes/geminiDirectRoutes.ts:37-42, 113-119, 160-179, 207-225, 264-282`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `SaveTransactionParams.upstreamRequestSerialized?: string | null` in `src/types/index.ts`
  - `parseSseStreamToEvents(stream: ReadableStream<Uint8Array>, maxEvents?: number, options?: ParseSseStreamOptions): Promise<unknown[]>` in `src/services/payloadLogger.ts`

- [x] **Step 1: Write the failing tests in `tests/payloadLogger.test.ts`**

Add to `tests/payloadLogger.test.ts`:
```ts
it('reads multi-chunk SSE streams without allocating per-chunk timers and reuses upstreamRequestSerialized when no media is truncated', async () => {
  const encoder = new TextEncoder();
  const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
  setTimeoutSpy.mockClear();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < 20; i++) {
        controller.enqueue(encoder.encode(`data: {"seq":${i}}\n\n`));
      }
      controller.close();
    },
  });

  const events = await parseSseStreamToEvents(stream, 2000, { chunkTimeoutMs: 5000 });
  expect(events).toHaveLength(20);
  // Only 1 timeout timer should be scheduled for the whole stream, not 20
  expect(setTimeoutSpy.mock.calls.length).toBeLessThanOrEqual(2);
  setTimeoutSpy.mockRestore();

  const r2Map = new Map<string, string>();
  const mockR2 = {
    put: async (k: string, v: string) => {
      r2Map.set(k, v);
    },
  } as unknown as R2Bucket;

  const reqObj = {
    model: 'claude-sonnet-4-5',
    messages: [{ role: 'user', content: 'Pre-serialized test' }],
  };
  const preSerialized = JSON.stringify(reqObj);
  const stringifySpy = vi.spyOn(JSON, 'stringify');
  stringifySpy.mockClear();

  await payloadLogger.saveTransaction(
    { STORAGE_BUCKET: mockR2 },
    {
      transactionId: 'tx-pre-serialized',
      protocol: 'claude',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: reqObj,
      upstreamRequest: reqObj,
      upstreamRequestSerialized: preSerialized,
      response: { ok: true },
      status: 200,
      reqPath: '/v1/messages',
    }
  );

  const reqObjStringifyCount = stringifySpy.mock.calls.filter((call) => call[0] === reqObj).length;
  expect(reqObjStringifyCount).toBe(0);
  stringifySpy.mockRestore();

  // When upstreamRequest contains base64 media > 256B, upstreamRequestSerialized must NOT bypass truncation
  const mediaReqObj = {
    model: 'claude-sonnet-4-5',
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: 'Z'.repeat(300) },
          },
        ],
      },
    ],
  };
  const rawMediaSerialized = JSON.stringify(mediaReqObj);
  await payloadLogger.saveTransaction(
    { STORAGE_BUCKET: mockR2 },
    {
      transactionId: 'tx-media-truncated',
      protocol: 'claude',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: mediaReqObj,
      upstreamRequest: mediaReqObj,
      upstreamRequestSerialized: rawMediaSerialized,
      response: { ok: true },
      status: 200,
      reqPath: '/v1/messages',
    }
  );

  const mediaEntry = Array.from(r2Map.entries()).find(([k]) =>
    k.includes('tx-media-truncated')
  )?.[1];
  expect(mediaEntry).toBeDefined();
  const parsedMediaEntry = JSON.parse(mediaEntry!);
  expect(parsedMediaEntry.upstreamRequest.messages[0].content[0].source.data).toBe(
    '[base64_data_omitted]'
  );
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`setTimeoutSpy.mock.calls.length` is 20 and `reqObjStringifyCount` is 1).

- [x] **Step 3: Implement `parseSseStreamToEvents` optimization and `upstreamRequestSerialized` reuse**

In `src/types/index.ts`:
- Add `upstreamRequestSerialized?: string | null;` to `SaveTransactionParams`.

In `src/services/payloadLogger.ts`:
- In `parseSseStreamToEvents`:
  - Replace per-chunk `resetTimer()` and `Promise.race` with a single `lastActivityAt = Date.now()` timestamp and a self-rescheduling timeout check (`scheduleTimeoutCheck`) that calls `reader.cancel().catch(() => {})` when `Date.now() - lastActivityAt >= chunkTimeoutMs`.
  - Register a single `{ once: true }` `'abort'` listener on `signal` that calls `reader.cancel().catch(() => {})`.
  - In the `while (true)` loop, `await reader.read()` directly, update `lastActivityAt = Date.now()`, and scan lines with a `lineStart` cursor (`buffer.indexOf('\n', lineStart)`), slicing `buffer` at most once after the inner newline loop.
- In `PayloadLogger.saveTransaction`:
  - Check `const canReuseUpstreamSerialized = typeof params.upstreamRequestSerialized === 'string' && params.upstreamRequestSerialized.length > 0 && upstreamRequest === params.upstreamRequest;`.
  - Compute `upstreamReqResult` first using `params.upstreamRequestSerialized` when `canReuseUpstreamSerialized` is true; otherwise if `upstreamRequest === clientRequest` share `clientReqResult`, and if `clientRequest === upstreamRequest` share `upstreamReqResult`.
- In `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts`:
  - Only generate `crypto.randomUUID()` and `maskApiKey(clientKey)` when `config.enableTransactionLogs !== false`.
  - Store serialized body string in `requestBodyString` before `fetch` and pass `upstreamRequestSerialized: requestBodyString` to `payloadLogger.saveTransaction` calls.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts tests/workerRoutes.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/types/index.ts src/services/payloadLogger.ts src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts tests/payloadLogger.test.ts
git commit -m "perf(logger): eliminate per-chunk stream timers and reuse serialized upstream body

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Fast Short-Circuit `cleanSystemContent` & Copy-on-Write in `DirectPreprocessor`

**Files:**
- Modify: `src/services/directPreprocessor.ts:123-136, 480-564, 758-1137`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Produces:
  - `DirectPreprocessor.cleanSystemContent(rawText: string, stripFingerprints: boolean): string | null`
  - Copy-on-Write `DirectPreprocessor.preprocessClaudeDirectRequest` and `DirectPreprocessor.preprocessGeminiDirectRequest`

- [x] **Step 1: Write the failing tests in `tests/directPreprocessor.test.ts`**

Add to `tests/directPreprocessor.test.ts`:
```ts
it('preserves original contents, parts, and messages references in preprocessGeminiDirectRequest and preprocessClaudeDirectRequest when no modifications occur', async () => {
  const cfg = await configManager.getConfig({
    CUSTOM_SYSTEM_INSTRUCTION: '',
    ENABLE_GOOGLE_SEARCH_GROUNDING: 'false',
  });

  const claudeMessages = [{ role: 'user', content: 'Hello Claude' }];
  const claudeTools = [{ name: 'Bash', input_schema: { type: 'object', properties: {} } }];
  const claudeBody = {
    model: 'claude-sonnet-4-5',
    system: 'Clean system instruction without billing header',
    messages: claudeMessages,
    tools: claudeTools,
  };

  const claudeRes = directPreprocessor.preprocessClaudeDirectRequest(claudeBody, cfg);
  expect(claudeRes.directRequest.messages).toBe(claudeMessages);
  expect(claudeRes.directRequest.tools).toBe(claudeTools);

  const geminiTurn1 = { role: 'user', parts: [{ text: 'First question' }] };
  const geminiTurn2 = {
    role: 'model',
    parts: [
      {
        functionCall: { name: 'Read', args: { file_path: '/a.txt' } },
        thoughtSignature: 'sig-valid',
      },
    ],
  };
  const geminiTurn3 = {
    role: 'user',
    parts: [{ functionResponse: { name: 'Read', response: { result: 'ok' } } }, { text: 'Next' }],
  };
  const geminiContents = [geminiTurn1, geminiTurn2, geminiTurn3];
  const geminiBody = {
    contents: geminiContents,
  };

  const gemRes = directPreprocessor.preprocessGeminiDirectRequest(
    '/v1beta/models/gemini-2.5-pro:generateContent',
    geminiBody,
    cfg
  );
  expect(gemRes.modifiedBody.contents).toBe(geminiContents);
  expect(gemRes.modifiedBody.contents[0]).toBe(geminiTurn1);
  expect(gemRes.modifiedBody.contents[1]).toBe(geminiTurn2);
  expect(gemRes.modifiedBody.contents[1].parts).toBe(geminiTurn2.parts);
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL (`claudeRes.directRequest.messages` and `gemRes.modifiedBody.contents` allocate new arrays even when nothing changed).

- [x] **Step 3: Implement fast short-circuit in `cleanSystemContent` and Copy-on-Write in `DirectPreprocessor`**

In `src/services/directPreprocessor.ts`:
- Define `const SYSTEM_FINGERPRINT_HINT_RE = /(?:^|\n)\s*(?:x-anthropic-billing-header|(?:Darwin|Linux|Windows)\s+[\d.]+)/i;`.
- In `cleanSystemContent(rawText, stripFingerprints)`: if `!SYSTEM_FINGERPRINT_HINT_RE.test(rawText)`, return `const trimmed = rawText.trim(); return trimmed.length > 0 ? trimmed : null;` without splitting lines.
- In `preprocessClaudeDirectRequest`:
  - Assign `messages: Array.isArray(claudeBody.messages) ? claudeBody.messages : []` and `tools: claudeBody.tools` without eager `[...]` cloning; when appending `customSystemInstruction` to an array `directRequest.system`, use `[...directRequest.system, { type: 'text', text: instruction }]` instead of `.push()`.
- In `preprocessGeminiDirectRequest`:
  - Avoid eager `.map()` cloning of `modifiedBody.contents` and `turn.parts` at the start of step 2.
  - In step 2a (ephemeral filtering): match `turn.role === 'system'` by inspecting `turn.parts` text fields directly instead of `JSON.stringify(turn.parts || [])`, and only allocate a new `contents` array if a turn or part is actually filtered.
  - In step 2b (historical model turn slimming): only clone a turn or its `parts` array when a `part.thought === true` is slimmed/removed, a `part.functionCall` requires `thoughtSignature` injection, or `slimmedParts.length === 0`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts tests/directPreprocessor.test.ts
git commit -m "perf(preprocessor): add fingerprint fast-path and copy-on-write for Gemini contents

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Cache `allowedModels` Set & Avoid Per-Request Server Object Cloning in `UpstreamManager`

**Files:**
- Modify: `src/services/upstreamManager.ts:18-72, 247-297`
- Test: `tests/upstreamManager.test.ts`

**Interfaces:**
- Produces:
  - `UpstreamManager.serverSupportsModel(server: UpstreamServerConfig, originalModel?: string, resolvedModel?: string): boolean`
  - `UpstreamManager.getUpstreamServer(servers: UpstreamServerConfig[], options?: ...): UpstreamServerSelection`

- [x] **Step 1: Write the failing test in `tests/upstreamManager.test.ts`**

Add to `tests/upstreamManager.test.ts`:
```ts
it('reuses cached allowedModels Set and returns original server config reference without cloning', () => {
  const serverNode: UpstreamServerConfig = {
    url: 'https://cached-node.example.com',
    weight: 1,
    enabled: true,
    type: 'direct',
    allowedModels: ['Claude-Sonnet-4-5', 'Gemini-2.5-Pro'],
  };
  const nodeList = [serverNode];

  const selection = upstreamManager.getUpstreamServer(nodeList, {
    model: 'claude-sonnet-4-5-high',
  });
  expect(selection.server).toBe(serverNode);
  expect(selection.serverIndex).toBe(0);

  // Replacing allowedModels array on the same server object must invalidate the cached Set
  serverNode.allowedModels = ['gemini-2.5-flash'];
  expect(upstreamManager.serverSupportsModel(serverNode, 'claude-sonnet-4-5')).toBe(false);
  expect(upstreamManager.serverSupportsModel(serverNode, 'gemini-2.5-flash-high')).toBe(true);
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/upstreamManager.test.ts`
Expected: FAIL (`selection.server` is a shallow clone `{ ...s, serverIndex: idx }` rather than `serverNode`).

- [x] **Step 3: Implement `allowedModels` WeakMap cache and zero-clone candidate selection in `src/services/upstreamManager.ts`**

In `src/services/upstreamManager.ts`:
- Add `private allowedModelsCache = new WeakMap<UpstreamServerConfig, { rawRef: string[]; set: Set<string> }>();`.
- Implement `private getAllowedModelsSet(server: UpstreamServerConfig): Set<string> | null` that caches the normalized lowercase `Set<string>` keyed by `server` and validates `cached.rawRef === server.allowedModels`.
- Update `serverSupportsModel` to use `this.getAllowedModelsSet(server)` and only compute `parseModelThinkingSuffix` when direct lookup in `allowedSet` does not match.
- In `getUpstreamServer`, store candidates as `Array<{ server: UpstreamServerConfig; serverIndex: number }>` instead of spreading `{ ...s, serverIndex: idx }`, and return `server: bestCand.server`.

- [x] **Step 4: Run test to verify it passes and run full verification suite**

Run: `npm run check`
Expected: PASS (`typecheck`, `format:check`, and all Vitest test suites pass).

- [x] **Step 5: Commit**

```bash
git add src/services/upstreamManager.ts tests/upstreamManager.test.ts
git commit -m "perf(upstream): cache allowedModels Set and avoid cloning server configs

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
