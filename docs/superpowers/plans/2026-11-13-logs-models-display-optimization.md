# Request Logs & `/v1/models` Display Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture and persist full response payloads for `/v1/models` (and `/v1/models/:model_id`, `/v1/messages/count_tokens`) in transaction logs, and optimize the Logs UI list cards and detail inspector so bodyless `GET` requests display clean endpoint titles, actual response payloads, and friendly empty-body states.

**Architecture:** The backend wires `claudeDirectRoutes.ts` metadata/count endpoints (`GET /v1/models`, `GET /v1/models/:model_id`, `POST /v1/messages/count_tokens`) into `TransactionRecorder.recordJsonResponse`, while teaching `WorkerTransactionRecorder` to preserve `parsedResponse` or clone lightweight `GET .../models` metadata responses without affecting streaming or `POST /v1/messages` zero-CPU behavior. On the frontend, pure helper functions in `ui/src/utils/logPayloadHelpers.ts` drive list card title fallback (`GET /v1/models` instead of `unknown`) and bodyless GET inspector tab routing, consumed by `LogsView.tsx`, `ConversationView.tsx`, and i18n locale bundles.

**Tech Stack:** TypeScript, Hono (Cloudflare Workers & Node.js runtime), React 18, Tailwind CSS, Vitest, Prettier.

**Spec:** Approved Bounded Plan A (in-chat design: capture `/v1/models` response payloads + auto-focus Response tab and empty-body placeholder in Logs UI).

## Global Constraints

- Follow `AGENTS.md` Constraint 2 & 3: zero-blocking streaming via `scheduleBackgroundTask`, no `any` in new TypeScript code, explicit return types on exported helpers/methods.
- Preserve existing `WorkerTransactionRecorder` behavior on `POST /v1/messages` (never call `.tee()` or `.clone()`, and record `response: null` on `POST /v1/messages` in both direct and proxy modes so `tests/workerRoutes.test.ts` and `tests/transactionRecorder.test.ts` remain green).
- Never modify existing test assertions to bypass failures (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`typecheck` for Worker + UI, `format:check`, and full `vitest` suite).

## Review Focus

- `WorkerTransactionRecorder` receiving a `POST /v1/messages` proxy request with `parsedResponse` must STILL record `response: null` (preserving Cloudflare Worker memory/CPU limits tested in `tests/workerRoutes.test.ts:1140`), whereas `GET /v1/models`, `GET /v1/models/:id`, and `GET /v1beta/models` must record the response payload in both Worker and Local modes.
- `LocalTransactionRecorder` receiving `POST /v1/messages/count_tokens`, `GET /v1/models`, or `GET /v1/models/:model_id` (in `direct`, `passthrough`, and `proxy` modes) must persist the full response JSON and non-zero `resSize` without locking or consuming the response body returned to the HTTP client.
- `formatLogCardItem` given a log item with no model (`originalModel: null, targetModel: null, model: null`) AND no path (`reqPath: null, path: null`) must still return `primaryModel: 'unknown'`, while a log with `method: 'GET', reqPath: '/v1/models'` must return `primaryModel: 'GET /v1/models'`.
- Switching logs in `LogsView` between a bodyless `GET` log and a `POST` log must automatically open the `response` tab for the bodyless `GET` (even on `detailCacheRef` cache hits), restore `payload` when returning to a `POST` log if the tab was auto-switched, and preserve manual tab choices when the user explicitly clicked `response` or `chat`.
- Viewing the `payload` tab on a bodyless `GET` log must not show two empty `null` JSON trees; it must render an informative empty-body state with a button that jumps to `response`.

---

### Task 1: Capture Responses in `TransactionRecorder` & Claude Metadata/Count Routes

**Files:**
- Modify: `src/services/transactionRecorder.ts:61-94`
- Modify: `src/routes/claudeDirectRoutes.ts:560-665,705-1070`
- Test: `tests/transactionRecorder.test.ts`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `TransactionRecorder`, `TransactionBaseContext`, `JsonRecordOptions` from `src/types/index.ts`.
- Produces:
  - `WorkerTransactionRecorder.recordJsonResponse(c, txCtx, options)` captures response JSON when `isMetadataModelsGetRequest(txCtx)` is true (`txCtx.method.toUpperCase() === 'GET'` and `txCtx.reqPath` matches `/^\/(?:v1|v1beta)\/models(?:\/[^:]+)?(?:\?|$)/`), using `options.parsedResponse` directly if provided or safely cloning `options.upstreamRes`; for all other requests (`POST /v1/messages`, `POST /v1/messages/count_tokens`), preserves `response: null` without calling `.clone()`.
  - `claudeDirectRoutes.ts` handlers for `POST /v1/messages/count_tokens`, `GET /v1/models`, and `GET /v1/models/:model_id` delegate response logging to `getTransactionRecorder(c.env).recordJsonResponse(...)` and propagate `isPassthroughMode` cleanly.

- [x] **Step 1: Write failing tests in `tests/transactionRecorder.test.ts` and `tests/workerRoutes.test.ts`**

Add to `tests/transactionRecorder.test.ts` inside `describe('TransactionRecorder Strategies (Worker vs Local)', ...)`:

```ts
  it('WorkerTransactionRecorder captures GET /v1/models and GET /v1beta/models responses while keeping POST /v1/messages response null', async () => {
    const recorder = new WorkerTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();

    // 1. GET /v1/models direct response (clones tiny metadata response)
    const modelsRes = new Response(
      JSON.stringify({ object: 'list', data: [{ id: 'claude-sonnet-4-5', type: 'model' }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-models-direct',
        reqPath: '/v1/models',
        method: 'GET',
        originalModel: null,
        targetModel: null,
        clientRequest: null,
        clientRequestSerialized: null,
        upstreamRequest: null,
        upstreamRequestSerialized: null,
      }),
      { upstreamRes: modelsRes, isStreamFlag: false }
    );
    expect(await modelsRes.text()).toContain('claude-sonnet-4-5');

    // 2. GET /v1/models proxy response via parsedResponse (no clone needed)
    const rawProxyRes = new Response('{"models":[]}', { status: 200 });
    const proxyCloneSpy = vi.spyOn(rawProxyRes, 'clone');
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-models-proxy',
        reqPath: '/v1/models',
        method: 'GET',
        originalModel: null,
        targetModel: null,
        clientRequest: null,
        clientRequestSerialized: null,
        upstreamRequest: null,
        upstreamRequestSerialized: null,
      }),
      {
        upstreamRes: rawProxyRes,
        parsedResponse: { object: 'list', data: [{ id: 'gemini-2.5-flash', type: 'model' }] },
        isStreamFlag: false,
      }
    );
    expect(proxyCloneSpy).not.toHaveBeenCalled();

    // 3. POST /v1/messages proxy response with parsedResponse still records response: null
    const postMessagesRes = new Response('{}', { status: 200 });
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({ transactionId: 'w-post-proxy', reqPath: '/v1/messages', method: 'POST' }),
      {
        upstreamRes: postMessagesRes,
        parsedResponse: { id: 'msg_1', type: 'message' },
        isStreamFlag: false,
      }
    );

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(3);

    const byId = new Map<string, any>();
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      byId.set(detail!.id, detail);
    }

    expect(byId.get('w-models-direct')?.response).toEqual({
      object: 'list',
      data: [{ id: 'claude-sonnet-4-5', type: 'model' }],
    });
    expect(byId.get('w-models-direct')?.resSize).toBeGreaterThan(0);
    expect(byId.get('w-models-proxy')?.response).toEqual({
      object: 'list',
      data: [{ id: 'gemini-2.5-flash', type: 'model' }],
    });
    expect(byId.get('w-post-proxy')?.response).toBeNull();
  });
```

Add to `tests/workerRoutes.test.ts` (testing route integration for `GET /v1/models`, `GET /v1/models/:model_id`, and `POST /v1/messages/count_tokens` in both direct and proxy modes, plus local mode):

```ts
  it('records response payload and resSize for GET /v1/models and GET /v1/models/:model_id in direct and proxy modes', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const urlStr = String(input);
      if (urlStr.endsWith('/v1/models')) {
        return new Response(
          JSON.stringify({ object: 'list', data: [{ id: 'claude-sonnet-4-5', type: 'model' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.endsWith('/v1/models/claude-sonnet-4-5')) {
        return new Response(
          JSON.stringify({ id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5', type: 'model' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const listRes = await app.request(
      'http://localhost/v1/models',
      { method: 'GET', headers: { 'x-api-key': 'sk-models-test' } },
      env,
      executionCtx
    );
    expect(listRes.status).toBe(200);
    expect(((await listRes.json()) as any).data[0].id).toBe('claude-sonnet-4-5');

    const detailModelRes = await app.request(
      'http://localhost/v1/models/claude-sonnet-4-5',
      { method: 'GET', headers: { 'x-api-key': 'sk-models-test' } },
      env,
      executionCtx
    );
    expect(detailModelRes.status).toBe(200);
    expect(((await detailModelRes.json()) as any).id).toBe('claude-sonnet-4-5');

    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=10',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as { logs: Array<any> };
    expect(logsData.logs).toHaveLength(2);
    for (const item of logsData.logs) {
      expect(item.resSize).toBeGreaterThan(0);
      const dRes = await app.request(
        `http://localhost/api/admin/logs/${item.date}/${item.hour}/${item.filename}`,
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        env
      );
      const detail = (await dRes.json()) as any;
      expect(detail.response).not.toBeNull();
    }
  });
```

Also add a Local mode check inside `tests/workerRoutes.test.ts` (or `tests/localServerIntegration.test.ts`) verifying `POST /v1/messages/count_tokens` in local mode (`CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '' }`) records `{ input_tokens: 18 }` as `detail.response`!

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/transactionRecorder.test.ts tests/workerRoutes.test.ts`
Expected: FAIL because `WorkerTransactionRecorder` currently drops `GET /v1/models` responses and `claudeDirectRoutes.ts` hardcodes `response: null` on `/models`, `/models/:model_id`, and `/messages/count_tokens`.

- [x] **Step 3: Implement `WorkerTransactionRecorder` metadata capture and update `claudeDirectRoutes.ts`**

1. In `src/services/transactionRecorder.ts`:
   - Add a private helper `isMetadataModelsGetRequest(txCtx: TransactionBaseContext): boolean` matching `txCtx.method.toUpperCase() === 'GET' && /^\/(?:v1|v1beta)\/models(?:\/[^:]+)?(?:\?|$)/.test(txCtx.reqPath)`.
   - In `WorkerTransactionRecorder.recordJsonResponse`:
     - If `txCtx.enableTransactionLogs === false`, return early.
     - If `isMetadataModelsGetRequest(txCtx)`:
       - If `options.parsedResponse !== undefined`, save transaction with `response: options.parsedResponse`.
       - Else safely clone `options.upstreamRes` (if `options.upstreamRes.body` exists) in a background task via `scheduleBackgroundTask`, read `rawResText = await resClone.text()`, and save transaction with `responseSerialized: rawResText, response: rawResText ? undefined : null`.
     - Otherwise preserve existing zero-CPU behavior (`response: null`).

2. In `src/routes/claudeDirectRoutes.ts`:
   - In `POST /v1/messages/count_tokens` (lines 560-664):
     - Build `recorder = getTransactionRecorder(c.env)` and `txCtx: TransactionBaseContext` once after receiving `upstreamRes`.
     - In `isProxyMode` (`status >= 400`): call `recorder.recordJsonResponse(c, txCtx, { upstreamRes, parsedResponse: claudeError, isStreamFlag: false })`.
     - In `isProxyMode` (`status < 400`): call `recorder.recordJsonResponse(c, txCtx, { upstreamRes, parsedResponse: claudeCountRes, isStreamFlag: false })`.
     - In `direct / passthrough` mode: call `recorder.recordJsonResponse(c, txCtx, { upstreamRes, isStreamFlag: false })`.
   - In `GET /v1/models` (lines 705-850):
     - Build `recorder = getTransactionRecorder(c.env)` and `txCtx: TransactionBaseContext` (`protocol: 'claude'`, `originalModel: null`, `targetModel: null`, `reqPath: '/v1/models'`, `method: 'GET'`, `clientRequest: null`, `clientRequestSerialized: null`, `upstreamRequest: null`, `upstreamRequestSerialized: null`, etc.) after receiving `upstreamRes`.
     - In `isProxyMode` (`status >= 400`): call `recorder.recordJsonResponse(c, txCtx, { upstreamRes, parsedResponse: claudeError, isStreamFlag: false })`.
     - In `isProxyMode` (`status < 400`): call `recorder.recordJsonResponse(c, txCtx, { upstreamRes, parsedResponse: claudeModelsRes, isStreamFlag: false })`.
     - In `direct / passthrough` mode: call `recorder.recordJsonResponse(c, txCtx, { upstreamRes, isStreamFlag: false })`.
   - In `GET /v1/models/:model_id` (lines 889-1042):
     - Same `recorder.recordJsonResponse(...)` migration for all 3 branches (`isProxyMode` error, `isProxyMode` success, and `direct / passthrough`).

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/transactionRecorder.test.ts tests/workerRoutes.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/transactionRecorder.ts src/routes/claudeDirectRoutes.ts tests/transactionRecorder.test.ts tests/workerRoutes.test.ts
git commit -m "feat(logs): capture response payloads for /v1/models and count_tokens via TransactionRecorder"
```

---

### Task 2: Frontend Log Helpers (`formatLogCardItem`, `isBodylessLogEntry`, Tab Auto-Routing)

**Files:**
- Modify: `ui/src/utils/logPayloadHelpers.ts:164-230`
- Test: `tests/logPayloadHelpers.test.ts`

**Interfaces:**
- Consumes: `LogListItemInput` from `ui/src/utils/logPayloadHelpers.ts`.
- Produces:
  - Updated `formatLogCardItem(log: LogListItemInput): FormattedLogCardItem`: when `targetModel || originalModel || fallbackModel` is empty and `reqPath || path` is non-empty, formats `primaryModel` as `${method} ${cleanPath}` (if `method` is present) or `cleanPath` (instead of `'unknown'`); retains `'unknown'` when both model and path are absent. Also adds `hasModel: boolean` on `FormattedLogCardItem`.
  - `isBodylessLogEntry(log: { method?: string | null; clientRequest?: unknown; upstreamRequest?: unknown } | null | undefined): boolean`: returns `true` only when `method` is `'GET'` (case-insensitive) and both `clientRequest` and `upstreamRequest` are `null` or `undefined`.
  - `resolveLogInspectorTabOnSelect(params: { currentTab: 'payload' | 'response' | 'chat'; autoSwitchedFromPayload: boolean; log: { method?: string | null; clientRequest?: unknown; upstreamRequest?: unknown } | null | undefined }): { nextTab: 'payload' | 'response' | 'chat'; autoSwitchedFromPayload: boolean }`: switches `'payload'` -> `'response'` when selecting a bodyless GET log (`autoSwitchedFromPayload: true`), restores `'response'` -> `'payload'` when selecting a non-bodyless log if `autoSwitchedFromPayload` was `true` (`autoSwitchedFromPayload: false`), and leaves `'chat'` or manually selected `'response'` untouched.

- [x] **Step 1: Write failing unit tests in `tests/logPayloadHelpers.test.ts`**

Add imports (`isBodylessLogEntry`, `resolveLogInspectorTabOnSelect`) and new test cases to `tests/logPayloadHelpers.test.ts`:

```ts
  it('formats GET /v1/models and GET /v1beta/models without model as method + path instead of unknown', () => {
    const claudeModels = formatLogCardItem({
      reqPath: '/v1/models?limit=20',
      method: 'GET',
      status: 200,
      originalModel: null,
      targetModel: null,
      model: null,
      resSize: 2150,
    });
    expect(claudeModels.primaryModel).toBe('GET /v1/models');
    expect(claudeModels.hasModel).toBe(false);
    expect(claudeModels.pathLabel).toBe('/models');
    expect(claudeModels.sizeText).toBe('2.1 KB');

    const geminiModels = formatLogCardItem({
      reqPath: '/v1beta/models',
      method: 'get',
      status: 200,
      model: null,
    });
    expect(geminiModels.primaryModel).toBe('GET /v1beta/models');
    expect(geminiModels.hasModel).toBe(false);
  });

  it('detects bodyless GET logs and resolves inspector tab transitions cleanly', () => {
    const getModelsLog = { method: 'GET', clientRequest: null, upstreamRequest: null };
    const postChatLog = {
      method: 'POST',
      clientRequest: { model: 'claude-sonnet-4-5', messages: [] },
      upstreamRequest: { model: 'claude-sonnet-4-5', messages: [] },
    };

    expect(isBodylessLogEntry(getModelsLog)).toBe(true);
    expect(isBodylessLogEntry(postChatLog)).toBe(false);
    expect(isBodylessLogEntry({ method: 'POST', clientRequest: null, upstreamRequest: null })).toBe(
      false
    );
    expect(isBodylessLogEntry(null)).toBe(false);

    // 1. Selecting bodyless GET while on payload auto-switches to response
    const step1 = resolveLogInspectorTabOnSelect({
      currentTab: 'payload',
      autoSwitchedFromPayload: false,
      log: getModelsLog,
    });
    expect(step1).toEqual({ nextTab: 'response', autoSwitchedFromPayload: true });

    // 2. Selecting POST log afterward restores payload
    const step2 = resolveLogInspectorTabOnSelect({
      currentTab: step1.nextTab,
      autoSwitchedFromPayload: step1.autoSwitchedFromPayload,
      log: postChatLog,
    });
    expect(step2).toEqual({ nextTab: 'payload', autoSwitchedFromPayload: false });

    // 3. Manual response tab selection on POST log is preserved across subsequent POST logs
    const step3 = resolveLogInspectorTabOnSelect({
      currentTab: 'response',
      autoSwitchedFromPayload: false,
      log: postChatLog,
    });
    expect(step3).toEqual({ nextTab: 'response', autoSwitchedFromPayload: false });

    // 4. Chat tab stays on chat even when clicking GET log
    const step4 = resolveLogInspectorTabOnSelect({
      currentTab: 'chat',
      autoSwitchedFromPayload: false,
      log: getModelsLog,
    });
    expect(step4).toEqual({ nextTab: 'chat', autoSwitchedFromPayload: false });
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/logPayloadHelpers.test.ts`
Expected: FAIL because `hasModel`, `isBodylessLogEntry`, `resolveLogInspectorTabOnSelect` do not exist and `formatLogCardItem` returns `'unknown'`.

- [x] **Step 3: Implement helper updates in `ui/src/utils/logPayloadHelpers.ts`**

1. Add `hasModel: boolean` to `FormattedLogCardItem`.
2. In `formatLogCardItem`:
   - Compute `const cleanReqPath = (log.reqPath || log.path || '').split('?')[0].trim();`
   - Compute `const methodLabel = log.method?.trim().toUpperCase() || '';`
   - Compute `const resolvedModel = targetModel || originalModel || fallbackModel;`
   - Set `const hasModel = Boolean(resolvedModel);`
   - Set `const primaryModel = resolvedModel || (cleanReqPath ? (methodLabel ? `${methodLabel} ${cleanReqPath}` : cleanReqPath) : 'unknown');`
3. Export `isBodylessLogEntry` and `resolveLogInspectorTabOnSelect` with explicit TypeScript parameter and return types.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/logPayloadHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/logPayloadHelpers.ts tests/logPayloadHelpers.test.ts
git commit -m "feat(ui): format bodyless GET log card titles and inspector tab routing helpers"
```

---

### Task 3: LogsView & ConversationView UI Polish and i18n Copy

**Files:**
- Modify: `ui/src/components/LogsView.tsx:265-345,939-970,1175-1240`
- Modify: `ui/src/components/ConversationView.tsx:135-149`
- Modify: `ui/src/i18n/locales/zh.ts:320-350`
- Modify: `ui/src/i18n/locales/en.ts:325-355`
- Test: `tests/logPayloadHelpers.test.ts` (static/contract check for UI integration) or `tests/conversationView.test.ts`

**Interfaces:**
- Consumes: `isBodylessLogEntry`, `resolveLogInspectorTabOnSelect` from `ui/src/utils/logPayloadHelpers.ts`.
- Produces:
  - `LogsView.tsx`:
    - Uses `activeTabRef` + `autoSwitchedFromPayloadRef` inside `applyLoadedLogDetail(enriched)` (invoked on both cache hits and fetch responses in `loadDetail`) to auto-switch to `'response'` on bodyless GET logs and restore `'payload'` when returning to non-bodyless logs.
    - Resets `autoSwitchedFromPayloadRef.current = false` on manual tab clicks (`payload`, `response`, `chat`).
    - When `activeTab === 'payload'` and `isBodylessLogEntry(selectedLog)` is true, renders a clean empty-body placeholder panel showing `{selectedLog.method || 'GET'} {selectedLog.reqPath}`, localized title/description (`logs.getNoBodyTitle`, `logs.getNoBodyDesc`), and a button (`logs.goToResponse`) that switches to `activeTab = 'response'`.
  - `ConversationView.tsx`: uses `t('logs.noMessagesDesc', ...)` instead of the hardcoded English sentence.
  - `zh.ts` and `en.ts`: add `noMessagesDesc`, `getNoBodyTitle`, `getNoBodyDesc`, `goToResponse` under `logs`.

- [x] **Step 1: Write failing UI integration contract test in `tests/logPayloadHelpers.test.ts`**

Add a test in `tests/logPayloadHelpers.test.ts` reading `LogsView.tsx`, `ConversationView.tsx`, `zh.ts`, and `en.ts` to assert:
- `LogsView.tsx` uses `isBodylessLogEntry` and `resolveLogInspectorTabOnSelect` and renders `logs.getNoBodyTitle` / `logs.goToResponse`.
- `ConversationView.tsx` uses `logs.noMessagesDesc` (not hardcoded English text).
- `zh.ts` and `en.ts` both define `getNoBodyTitle`, `getNoBodyDesc`, `goToResponse`, and `noMessagesDesc`.

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/logPayloadHelpers.test.ts`
Expected: FAIL because the UI files and locale keys have not been updated yet.

- [x] **Step 3: Update `zh.ts`, `en.ts`, `ConversationView.tsx`, and `LogsView.tsx`**

1. Add i18n keys under `logs` in `ui/src/i18n/locales/zh.ts`:
   - `noMessagesDesc: '该请求可能是 Token 计数接口、模型列表查询接口，或未包含标准对话消息结构。'`
   - `getNoBodyTitle: '当前 GET 请求无 Body 请求载荷'`
   - `getNoBodyDesc: '此类元数据查询接口通过 HTTP GET 发起调用，不包含客户端或上游 JSON 请求体，请在「响应结果」标签页中查看返回数据。'`
   - `goToResponse: '查看响应数据'`
2. Add matching English keys under `logs` in `ui/src/i18n/locales/en.ts`:
   - `noMessagesDesc: 'This request might be a token count endpoint, models list, or did not supply standard conversation messages structure.'`
   - `getNoBodyTitle: 'No Request Body for GET Request'`
   - `getNoBodyDesc: 'This endpoint uses HTTP GET and carries no client or upstream JSON request body. Switch to the Response tab to inspect the returned payload.'`
   - `goToResponse: 'View Response'`
3. Update `ui/src/components/ConversationView.tsx:142-145` to use `t('logs.noMessagesDesc', 'This request might be a token count endpoint, models list, or did not supply standard conversation messages structure.')`.
4. Update `ui/src/components/LogsView.tsx`:
   - Import `isBodylessLogEntry` and `resolveLogInspectorTabOnSelect` from `../utils/logPayloadHelpers`.
   - Maintain `activeTabRef` (kept synced with `activeTab`) and `autoSwitchedFromPayloadRef = useRef<boolean>(false)`.
   - Extract `applyLoadedDetail(detail: any)` used by both `detailCacheRef.current.has(log.path)` and the `.then((data) => ...)` branch in `loadDetail`:
     - Calls `resolveLogInspectorTabOnSelect({ currentTab: activeTabRef.current, autoSwitchedFromPayload: autoSwitchedFromPayloadRef.current, log: detail })` and updates `activeTab` and `autoSwitchedFromPayloadRef.current`.
   - Add `handleSelectTab(tab: 'payload' | 'response' | 'chat')` that sets `autoSwitchedFromPayloadRef.current = false` and `setActiveTab(tab)` for the 3 tab buttons.
   - In `activeTab === 'payload'`, when `isBodylessLogEntry(selectedLog)` is `true`, render a centered clean empty-body card (`ui-card-sub` / subtle border, method+path pill, `logs.getNoBodyTitle`, `logs.getNoBodyDesc`, and primary/secondary button calling `handleSelectTab('response')` with `ArrowDownLeft` icon) instead of the split `null` JSON panels.

- [x] **Step 4: Run tests and full verification pipeline**

Run: `npm run format && npm run check && npm --prefix ui run build`
Expected:
- TypeScript checks pass for both Worker (`src/`) and UI (`ui/src/`) with zero errors.
- Prettier `format:check` passes.
- All Vitest test suites pass with zero failures.
- Vite UI production build succeeds cleanly.

- [x] **Step 5: Commit**

```bash
git add ui/src/components/LogsView.tsx ui/src/components/ConversationView.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/logPayloadHelpers.test.ts
git commit -m "feat(ui): improve request logs display and empty-body GET handling for /v1/models"
```
