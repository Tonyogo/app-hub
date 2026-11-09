# Upstream Passthrough Forwarding Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a 3rd upstream server type (`passthrough`) that skips request preprocessing and full-payload `JSON.parse`/`JSON.stringify`, retains `modelMappings` model name redirection, and writes pre-serialized transaction logs to R2/D1 with near-zero Worker CPU overhead.

**Architecture:** Extend `UpstreamServerType` with `'passthrough'`; move model mapping resolution and upstream node selection ahead of JSON body parsing in Claude and Gemini routes; scan only top-level JSON keys in raw Claude request strings to extract `"model"`/`"stream"` and slice-replace `"model"` when mapped; and splice `clientRequestSerialized` / `upstreamRequestSerialized` directly into R2 transaction JSON in `PayloadLogger`.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers Runtime APIs, React 18, Tailwind CSS, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-09-passthrough-forwarding-mode-design.md`

## Global Constraints

- Zero-Blocking TTFB: Never await database, KV, or R2 writes before returning `Response(clientStream)`.
- Dual-Protocol Error Fidelity: Claude routes (`/v1/*`) must return `{ type: 'error', error: { type, message } }`; Gemini routes (`/v1beta/*`, `/v1/models/*:*`) must return `{ error: { code, message, status } }`.
- Type Safety: `npm run typecheck` must pass with zero errors and no new `any` types.
- Backward Compatibility: Existing `direct` and `proxy` upstream node behaviors and all existing tests must pass unchanged.

## Review Focus

1. `inspectClaudeRawJsonBody` must NEVER match `"model": "..."` or `"stream": true` nested inside `messages`, `system`, or `tools` objects or inside escaped string literals (e.g. code files in conversation history containing `"model": "fake-inner"`).
2. `rewriteClaudeModelInRawJson` must properly JSON-escape the replacement model string and preserve every other byte of the original JSON payload when `targetModel !== originalModel`.
3. `passthrough` mode must strip `-low` / `-medium` / `-high` suffixes from mapped target models (via `parseModelEffortSuffix`) so upstream servers receive clean model IDs without injecting `output_config` or `thinkingConfig`.
4. `PayloadLogger.saveTransaction` must still populate `memoryStore.clientRequest` and `memoryStore.upstreamRequest` as parsed objects when R2 (`STORAGE_BUCKET`) is unbound (so unit tests and local dev log detail inspection continue to work), while never calling `JSON.parse` or `JSON.stringify` when R2 is bound in `passthrough` mode.
5. `UpstreamManager.getUpstreamServerStatusList` and UI `calculateUpstreamNodeSummary` must preserve `type: 'passthrough'` instead of coercing non-`'proxy'` nodes to `'direct'`.

---

### Task 1: Extend `UpstreamServerType` (`'passthrough'`) & Pre-Serialized Client Request Logging

**Files:**
- Modify: `src/types/index.ts:3, 279-299`
- Modify: `src/config/configManager.ts:76-82`
- Modify: `src/services/upstreamManager.ts:198-211`
- Modify: `src/services/payloadLogger.ts:622-708, 821-837`
- Test: `tests/configManager.test.ts`, `tests/upstreamManager.test.ts`, `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `export type UpstreamServerType = 'direct' | 'proxy' | 'passthrough'` in `src/types/index.ts`
  - `SaveTransactionParams.clientRequestSerialized?: string | null` in `src/types/index.ts`
  - `normalizeUpstreamServerType(raw?: unknown): UpstreamServerType` in `src/config/configManager.ts`

- [ ] **Step 1: Write failing tests in `tests/configManager.test.ts`, `tests/upstreamManager.test.ts`, and `tests/payloadLogger.test.ts`**

Add to `tests/configManager.test.ts`:
```ts
it('normalizes passthrough server type from array config and URL hash fragment', async () => {
  const parsed = parseUpstreamServers(
    'https://claude-raw.example.com#type=passthrough&weight=3&name=RawClaude,https://gem.example.com#type=proxy'
  );
  expect(parsed).toHaveLength(2);
  expect(parsed[0].type).toBe('passthrough');
  expect(parsed[0].weight).toBe(3);
  expect(parsed[0].name).toBe('RawClaude');
  expect(parsed[1].type).toBe('proxy');
});
```

Add to `tests/upstreamManager.test.ts`:
```ts
it('preserves passthrough type in getUpstreamServerStatusList', () => {
  const servers: UpstreamServerConfig[] = [
    { url: 'https://raw.example.com', weight: 1, enabled: true, type: 'passthrough' },
  ];
  const statuses = upstreamManager.getUpstreamServerStatusList(servers);
  expect(statuses[0].type).toBe('passthrough');
});
```

Add to `tests/payloadLogger.test.ts`:
```ts
it('writes clientRequestSerialized and upstreamRequestSerialized directly to R2 without JSON.parse or JSON.stringify', async () => {
  const r2Map = new Map<string, string>();
  const mockR2 = {
    put: async (k: string, v: string) => {
      r2Map.set(k, v);
    },
  } as unknown as R2Bucket;

  const rawClientJson = '{"model":"claude-3-5-sonnet","messages":[{"role":"user","content":"hi"}]}';
  const rawUpstreamJson =
    '{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"hi"}]}';
  const rawResJson = '{"id":"msg_1","content":[{"type":"text","text":"hello"}]}';

  const parseSpy = vi.spyOn(JSON, 'parse');
  parseSpy.mockClear();

  await payloadLogger.saveTransaction(
    { STORAGE_BUCKET: mockR2 },
    {
      transactionId: 'tx-raw-passthrough',
      protocol: 'claude',
      originalModel: 'claude-3-5-sonnet',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: null,
      clientRequestSerialized: rawClientJson,
      upstreamRequest: null,
      upstreamRequestSerialized: rawUpstreamJson,
      responseSerialized: rawResJson,
      status: 200,
      isStream: false,
      reqPath: '/v1/messages',
    }
  );

  expect(parseSpy).not.toHaveBeenCalled();
  parseSpy.mockRestore();

  const saved = Array.from(r2Map.values())[0];
  expect(saved).toBeDefined();
  const parsedR2 = JSON.parse(saved);
  expect(parsedR2.clientRequest.model).toBe('claude-3-5-sonnet');
  expect(parsedR2.upstreamRequest.model).toBe('claude-sonnet-4-5');
  expect(parsedR2.reqSize).toBe(rawClientJson.length);
  expect(parsedR2.resSize).toBe(rawResJson.length);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/configManager.test.ts tests/upstreamManager.test.ts tests/payloadLogger.test.ts`
Expected: FAIL (`parsed[0].type` is `'direct'`, `statuses[0].type` is `'direct'`, `parsedR2.clientRequest` is `null`).

- [ ] **Step 3: Implement `passthrough` type normalization and `clientRequestSerialized` handling**

1. In `src/types/index.ts`:
   - Change `UpstreamServerType` to `'direct' | 'proxy' | 'passthrough'`.
   - Add `clientRequestSerialized?: string | null;` to `SaveTransactionParams`.
2. In `src/config/configManager.ts`:
   - Update `normalizeUpstreamServerType(raw?: unknown): UpstreamServerType` to return `'passthrough'` when `String(raw || '').trim().toLowerCase() === 'passthrough'`, `'proxy'` when `'proxy'`, and `'direct'` otherwise.
3. In `src/services/upstreamManager.ts`:
   - In `getUpstreamServerStatusList`, set `type: server.type === 'proxy' ? 'proxy' : server.type === 'passthrough' ? 'passthrough' : 'direct'`.
4. In `src/services/payloadLogger.ts`:
   - In `saveTransaction`:
     - Support `params.clientRequestSerialized`: when `typeof params.clientRequestSerialized === 'string' && params.clientRequestSerialized.length > 0 && clientRequest === params.clientRequest`, use `{ json: params.clientRequestSerialized, size: params.clientRequestSerialized.length }` directly for `clientReqResult` without calling `serializePayloadOnce`.
     - Compute `reqSize = clientReqResult.json !== 'null' ? clientReqResult.size : upstreamReqResult.size`.
     - In `if (!bucket || r2WriteFailed)`, also lazily parse `params.clientRequestSerialized` into `memoryRecord.clientRequest` (when `memoryRecord.clientRequest === null`) and `params.upstreamRequestSerialized` into `memoryRecord.upstreamRequest` (when `memoryRecord.upstreamRequest === null`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/configManager.test.ts tests/upstreamManager.test.ts tests/payloadLogger.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types/index.ts src/config/configManager.ts src/services/upstreamManager.ts src/services/payloadLogger.ts tests/configManager.test.ts tests/upstreamManager.test.ts tests/payloadLogger.test.ts
git commit -m "feat(config,logger): add passthrough server type and clientRequestSerialized support

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Implement Top-Level Raw JSON Scanner & Model Rewriter (`src/utils/requestHelper.ts`)

**Files:**
- Modify: `src/utils/requestHelper.ts`
- Modify: `src/routes/claudeDirectRoutes.ts`
- Modify: `src/routes/geminiDirectRoutes.ts`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `UpstreamServerType`, `SaveTransactionParams.clientRequestSerialized` from Task 1
- Produces:
  - `export interface ClaudeRawJsonInspection { validJson: boolean; model: string | null; modelValueStart: number; modelValueEnd: number; isStream: boolean; parsedFallback?: Record<string, unknown>; }` in `src/utils/requestHelper.ts`
  - `export function inspectClaudeRawJsonBody(rawText: string, options?: { needStream?: boolean }): ClaudeRawJsonInspection` in `src/utils/requestHelper.ts`
  - `export function rewriteClaudeModelInRawJson(rawText: string, inspection: ClaudeRawJsonInspection, targetModel: string): string` in `src/utils/requestHelper.ts`

- [ ] **Step 1: Write failing tests in `tests/workerRoutes.test.ts`**

Add to `tests/workerRoutes.test.ts`:
```ts
it('inspects top-level model and stream in raw JSON while ignoring nested model keys inside messages, and rewrites only top-level model', async () => {
  const { inspectClaudeRawJsonBody, rewriteClaudeModelInRawJson } = await import(
    '../src/utils/requestHelper'
  );

  // Case 1: messages comes BEFORE top-level model and contains nested "model" and "stream"
  const trickyJson =
    '{"messages":[{"role":"user","content":"{\\"model\\":\\"fake-nested-model\\",\\"stream\\":false}","model":"also-nested"}],"model":"claude-3-5-sonnet","stream":true}';
  const info = inspectClaudeRawJsonBody(trickyJson);
  expect(info.validJson).toBe(true);
  expect(info.model).toBe('claude-3-5-sonnet');
  expect(info.isStream).toBe(true);

  const rewritten = rewriteClaudeModelInRawJson(trickyJson, info, 'claude-sonnet-4-5');
  const parsed = JSON.parse(rewritten);
  expect(parsed.model).toBe('claude-sonnet-4-5');
  expect(parsed.messages[0].model).toBe('also-nested');
  expect(parsed.messages[0].content).toContain('"fake-nested-model"');

  // Case 2: Invalid JSON and missing model
  expect(inspectClaudeRawJsonBody('{not-json').validJson).toBe(false);
  const missingModel = inspectClaudeRawJsonBody('{"messages":[]}');
  expect(missingModel.validJson).toBe(true);
  expect(missingModel.model).toBeNull();
});

it('forwards Claude and Gemini requests in passthrough mode with modelMappings while skipping preprocessing and JSON re-serialization', async () => {
  await configManager.updateConfig(undefined, {
    stripSystemFingerprints: true,
    customSystemInstruction: 'Should NOT be injected in passthrough',
    modelMappings: {
      'claude-alias': 'claude-sonnet-4-5-high',
      'gemini-alias': 'gemini-2.5-pro-high',
    },
    upstreamServers: [
      {
        name: 'RawNode',
        url: 'https://passthrough-upstream.example.com',
        weight: 1,
        enabled: true,
        type: 'passthrough',
        apiKeys: ['sk-passthrough-key-123456'],
      },
    ],
  });

  let capturedClaudeUrl = '';
  let capturedClaudeBodyText = '';
  let capturedGeminiUrl = '';
  let capturedGeminiBodyText = '';

  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const urlStr = String(input);
    if (urlStr.includes('/v1/messages')) {
      capturedClaudeUrl = urlStr;
      capturedClaudeBodyText = String(init?.body || '');
      return new Response(
        JSON.stringify({
          id: 'msg_pass',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'ok' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    capturedGeminiUrl = urlStr;
    capturedGeminiBodyText = String(init?.body || '');
    return new Response(
      JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text: 'gem ok' }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  const rawClaudePayload = JSON.stringify({
    model: 'claude-alias',
    system: 'x-anthropic-billing-header: keep-me\nReal system prompt',
    messages: [
      {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'keep full thinking', signature: 'sig1' }],
      },
      { role: 'user', content: 'Hello passthrough' },
    ],
  });

  const claudeRes = await app.request(
    '/v1/messages',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'client-key' },
      body: rawClaudePayload,
    },
    {} as Env
  );
  expect(claudeRes.status).toBe(200);
  expect(capturedClaudeUrl).toBe('https://passthrough-upstream.example.com/v1/messages');

  const sentClaudeObj = JSON.parse(capturedClaudeBodyText);
  // Model mapped and -high stripped, but output_config NOT injected and system/thinking NOT modified
  expect(sentClaudeObj.model).toBe('claude-sonnet-4-5');
  expect(sentClaudeObj.output_config).toBeUndefined();
  expect(sentClaudeObj.system).toBe('x-anthropic-billing-header: keep-me\nReal system prompt');
  expect(sentClaudeObj.messages[0].content[0].thinking).toBe('keep full thinking');

  const rawGeminiPayload = JSON.stringify({
    systemInstruction: { parts: [{ text: 'x-anthropic-billing-header: keep-gem' }] },
    contents: [{ role: 'user', parts: [{ text: 'Hello Gemini passthrough' }] }],
  });

  const gemRes = await app.request(
    '/v1beta/models/gemini-alias:generateContent',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'client-gem-key' },
      body: rawGeminiPayload,
    },
    {} as Env
  );
  expect(gemRes.status).toBe(200);
  expect(capturedGeminiUrl).toBe(
    'https://passthrough-upstream.example.com/v1beta/models/gemini-2.5-pro:generateContent'
  );
  // Exact byte-for-byte body preservation on Gemini passthrough
  expect(capturedGeminiBodyText).toBe(rawGeminiPayload);

  fetchSpy.mockRestore();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (`inspectClaudeRawJsonBody` is not exported from `requestHelper`).

- [ ] **Step 3: Implement `inspectClaudeRawJsonBody`, `rewriteClaudeModelInRawJson`, and route integration**

1. In `src/utils/requestHelper.ts`:
   - Implement `inspectClaudeRawJsonBody(rawText: string, options?: { needStream?: boolean }): ClaudeRawJsonInspection`:
     - Trim check: must start with `{` and end with `}`.
     - Scan top-level (`depth === 1`) keys and values while properly skipping string literals (`"..."` with `\` escapes) and nested `{...}` / `[...]` blocks (`depth > 1`).
     - When a top-level key is `"model"` and its value is a string literal `[valStart, valEnd]`, decode the string (`JSON.parse(rawText.slice(valStart, valEnd))`) and record `modelValueStart = valStart` and `modelValueEnd = valEnd`.
     - When a top-level key is `"stream"` and its value is `true` or `false`, record `isStream`.
     - Fast tail check: before traversing inside a large nested array/object (`depth` entering `2` after `"model"` is already found and `needStream !== false`), check the trailing slice after `rawText.lastIndexOf(']')` for `/,\s*"stream"\s*:\s*(true|false)\s*(?:,|\})/`; if matched, set `isStream` and break immediately without scanning the array body!
     - If `"model"` was not found or scanning hit unexpected syntax, fall back to `try { const parsed = JSON.parse(rawText); ... } catch { return { validJson: false, ... } }`.
   - Implement `rewriteClaudeModelInRawJson(rawText, inspection, targetModel)`:
     - If `!targetModel || targetModel === inspection.model`, return `rawText`.
     - If `inspection.modelValueStart >= 0 && inspection.modelValueEnd > inspection.modelValueStart`, return `rawText.slice(0, inspection.modelValueStart) + JSON.stringify(targetModel) + rawText.slice(inspection.modelValueEnd)`.
     - Fallback: if `inspection.parsedFallback`, clone with `model: targetModel` and `JSON.stringify`.
2. In `src/routes/claudeDirectRoutes.ts`:
   - In `POST /v1/messages` and `POST /v1/messages/count_tokens`:
     - Read `const rawBodyText = await c.req.text();` and call `inspectClaudeRawJsonBody(rawBodyText, { needStream: !isCountTokens })`.
     - Return HTTP 400 `Invalid JSON request body` if `!inspection.validJson`, or HTTP 400 `Missing required parameter: 'model'` if `!inspection.model`.
     - Resolve `originalModel = inspection.model`, `mappingInfo = directPreprocessor.getModelMappingInfo(originalModel, config, true)`, `cleanModelName`, and `baseModel = parseModelEffortSuffix(cleanModelName).baseModel`.
     - Validate `upstreamManager.hasUpstreamForModel(config.upstreamServers, originalModel, cleanModelName)` and select server via `upstreamManager.getUpstreamServer(...)`.
     - If `selection.server.type === 'passthrough'`:
       - Set `requestBodyString = rewriteClaudeModelInRawJson(rawBodyText, inspection, baseModel)`.
       - Set `targetUrl` to `${baseUrl}/v1/messages` (or `/v1/messages/count_tokens`) and `upstreamHeaders = buildDirectClaudeHeaders(...)`.
       - Skip `JSON.parse` and `directPreprocessor.preprocessClaudeDirectRequest`.
       - In `payloadLogger.saveTransaction` calls, pass `clientRequest: null`, `clientRequestSerialized: rawBodyText`, `upstreamRequest: null`, `upstreamRequestSerialized: requestBodyString`.
     - Else (`'direct'` or `'proxy'`):
       - Parse `claudeBody = (inspection.parsedFallback ?? JSON.parse(rawBodyText)) as ClaudeRequest` and run `directPreprocessor.preprocessClaudeDirectRequest(claudeBody, config, mappingInfo, { isCountTokens })` as before, passing `clientRequestSerialized: rawBodyText` to `payloadLogger.saveTransaction`.
3. In `src/routes/geminiDirectRoutes.ts`:
   - Extract `prefix`, `rawModel`, and `rest` from `url.pathname` first.
   - Resolve `mappingInfo = directPreprocessor.getModelMappingInfo(rawModel, config, true)`, `targetModel`, `finalModelName = parseModelEffortSuffix(targetModel).baseModel`, and `targetPath = "${prefix}/models/${finalModelName}${rest}"`.
   - Check `upstreamManager.hasUpstreamForModel(config.upstreamServers, rawModel, finalModelName)` and select server via `upstreamManager.getUpstreamServer(...)`.
   - Read `rawBodyText = ['POST', 'PUT', 'PATCH'].includes(c.req.method) ? await c.req.text() : undefined`.
   - If `selection.server.type === 'passthrough'`:
     - Skip `JSON.parse` and `directPreprocessor.preprocessGeminiDirectRequest`.
     - Set `requestBodyString = rawBodyText && rawBodyText.length > 0 ? rawBodyText : undefined`.
     - Pass `clientRequest: null`, `clientRequestSerialized: requestBodyString ?? null`, `upstreamRequest: null`, `upstreamRequestSerialized: requestBodyString ?? null` to `payloadLogger.saveTransaction`.
   - Else (`'direct'` or `'proxy'`):
     - Parse `body` from `rawBodyText` and call `directPreprocessor.preprocessGeminiDirectRequest(url.pathname, body, config)` (passing pre-resolved `mappingInfo` or avoiding double counter advance).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/workerRoutes.test.ts tests/directPreprocessor.test.ts tests/payloadLogger.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/utils/requestHelper.ts src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts src/services/directPreprocessor.ts tests/workerRoutes.test.ts
git commit -m "feat(routes): implement zero-parse passthrough forwarding for Claude and Gemini

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Add `passthrough` Mode Support in Admin Console UI & Helpers

**Files:**
- Modify: `ui/src/utils/upstreamNodeHelpers.ts:6, 217`
- Modify: `ui/src/components/ConfigModal.tsx:74, 1410-1419, 1655-1680`
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx:140-157`
- Modify: `ui/src/i18n/locales/zh.ts:689-695`
- Modify: `ui/src/i18n/locales/en.ts:706-712`
- Test: `tests/upstreamNodeHelpers.test.ts`

**Interfaces:**
- Consumes: `UpstreamServerType` (`'direct' | 'proxy' | 'passthrough'`) from Task 1
- Produces:
  - `UpstreamNodeSummaryItem.type: 'proxy' | 'direct' | 'passthrough'` in `ui/src/utils/upstreamNodeHelpers.ts`

- [ ] **Step 1: Write failing test in `tests/upstreamNodeHelpers.test.ts`**

Update/add to `tests/upstreamNodeHelpers.test.ts`:
```ts
it('calculateUpstreamNodeSummary preserves passthrough, proxy, and direct node types', () => {
  const summary = calculateUpstreamNodeSummary([
    { url: 'https://generativelanguage.googleapis.com', weight: 1, enabled: true },
    { url: 'https://proxy.example.com', weight: 1, enabled: true, type: 'proxy' },
    { url: 'https://raw.example.com', weight: 1, enabled: true, type: 'passthrough' },
  ]);
  expect(summary[0]?.type).toBe('direct');
  expect(summary[1]?.type).toBe('proxy');
  expect(summary[2]?.type).toBe('passthrough');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: FAIL (`summary[2]?.type` is `'direct'`).

- [ ] **Step 3: Update UI helpers, `ConfigModal.tsx`, `UpstreamNodesOverview.tsx`, and i18n locales**

1. In `ui/src/utils/upstreamNodeHelpers.ts`:
   - Update `UpstreamNodeSummaryItem.type` to `'proxy' | 'direct' | 'passthrough'`.
   - In `calculateUpstreamNodeSummary`, set `const type = server.type === 'proxy' ? 'proxy' : server.type === 'passthrough' ? 'passthrough' : 'direct';`.
2. In `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`:
   - Add `serverTypePassthrough: '透传模式 (Passthrough)'` (`'Passthrough Mode'` in `en.ts`) and `modePassthroughShort: '透传'` (`'Passthrough'` in `en.ts`).
3. In `ui/src/components/ConfigModal.tsx`:
   - Update `UpstreamServerEntry.type` to `'proxy' | 'direct' | 'passthrough'`.
   - Add `{ value: 'passthrough', label: t('config.serverTypePassthrough', '透传模式 (Passthrough)') }` to the server type `CustomSelect` options.
   - Render a cyan badge (`bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border border-cyan-500/30` and `t('config.modePassthroughShort', '透传')`) when `server.type === 'passthrough'`.
4. In `ui/src/components/dashboard/UpstreamNodesOverview.tsx`:
   - Render cyan badge styling and `modePassthroughShort` / `serverTypePassthrough` labels when `node.type === 'passthrough'`.

- [ ] **Step 4: Run full verification pipeline**

Run: `npm run check`
Expected: PASS (`typecheck`, `format:check`, and all Vitest test suites pass).

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/upstreamNodeHelpers.ts ui/src/components/ConfigModal.tsx ui/src/components/dashboard/UpstreamNodesOverview.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/upstreamNodeHelpers.test.ts
git commit -m "feat(ui): add passthrough server mode selector and status badges

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
