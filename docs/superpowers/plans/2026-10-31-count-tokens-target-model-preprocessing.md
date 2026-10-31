# Count Tokens Target Model Preprocessing & Log Accuracy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Centralize model resolution and `countTokensModel` overrides inside `DirectPreprocessor`, ensuring both Claude (`/v1/messages/count_tokens`) and Gemini (`:countTokens`) routes dispatch to the configured counting model and record accurate `originalModel` and `targetModel` in transaction logs.

**Architecture:** Move model resolution logic fully into `directPreprocessor.preprocessClaudeDirectRequest` and `directPreprocessor.preprocessGeminiDirectRequest`. When `isCountTokens: true` or a `:countTokens` path is processed and `config.countTokensModel` is configured, rewrite the target model to `countTokensModel` while preserving `originalModel`. Update `claudeDirectRoutes.ts` to consume the preprocessor's output directly without redundant caller-side resolution, and add model availability validation (`hasUpstreamForModel`) to the count-tokens route.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers runtime, Vitest.

**Spec:** Bounded design approved in conversation (2026-10-31).

## Global Constraints

- Zero-Blocking Streaming & TTFB: No changes to streaming response pipelines (`AGENTS.md` Constraint 2).
- TypeScript Strict Typing: Explicit return types on preprocessor methods, no `any` added (`AGENTS.md` Constraint 3).
- Dual-Protocol Error Shape: Claude routes return `{ type: 'error', error: ... }`, Gemini routes return `{ error: { code, message, status } }` (`AGENTS.md` Constraint 4).
- Safe Data Sanitization: Ensure payloads and masked client keys follow `AGENTS.md` Constraint 5.

## Review Focus

- Claude `/v1/messages/count_tokens` with `countTokensModel` configured: Request body `model` sent upstream and logged as `targetModel` must equal `countTokensModel` (e.g., `gemini-flash-lite-latest`), while `originalModel` is preserved as the client's model (e.g., `claude-3-7-sonnet`).
- Claude `/v1/messages/count_tokens` when `countTokensModel` is empty string or undefined: Target model must fall back to standard model mapping or original model without throwing.
- Gemini `:countTokens` (e.g., `/v1beta/models/gemini-2.5-pro:countTokens` or `/v1/models/gemini-2.5-pro:countTokens`): Target path must be rewritten to `/models/{countTokensModel}:countTokens`, `targetModel` logged as `countTokensModel`, and `originalModel` logged as `gemini-2.5-pro`.
- Claude `/v1/messages/count_tokens` when no upstream server supports the resolved model: Gateway must reject with `403 permission_error` and log the audit entry (aligning with `/v1/messages`).
- Clean separation of concerns: `claudeDirectRoutes.ts` must not call `getModelMappingInfo` externally; the preprocessor encapsulates the resolution.

---

### Task 1: Unify `countTokensModel` Rewriting in `DirectPreprocessor`

**Files:**
- Modify: `src/services/directPreprocessor.ts`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Produces in `src/services/directPreprocessor.ts`:
  - `preprocessClaudeDirectRequest(claudeBody: ClaudeRequest, config: RuntimeConfig, preResolvedMapping?: ..., options?: { isCountTokens?: boolean }): { directRequest: ClaudeRequest; cleanModelName: string; originalModel: string; strategy?: SchedulingStrategy; isStream: boolean; }`
  - `preprocessGeminiDirectRequest(pathname: string, body: unknown, config: RuntimeConfig): { targetPath: string; originalModel?: string; targetModelName?: string; effectiveStrategy?: SchedulingStrategy; modifiedBody: unknown; }`

- [x] **Step 1: Write failing unit tests in `tests/directPreprocessor.test.ts` for Claude and Gemini token counting model overrides**

Add the following tests to `tests/directPreprocessor.test.ts`:

```ts
  it('rewrites Claude target model to countTokensModel when isCountTokens is true', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-3-7-sonnet': 'claude-sonnet-4-5-high' }),
    });

    const body = {
      model: 'claude-3-7-sonnet',
      messages: [{ role: 'user', content: 'Count my tokens' }],
    };

    const res = directPreprocessor.preprocessClaudeDirectRequest(body, cfg, undefined, {
      isCountTokens: true,
    });

    expect(res.originalModel).toBe('claude-3-7-sonnet');
    expect(res.cleanModelName).toBe('gemini-flash-lite-latest');
    expect(res.directRequest.model).toBe('gemini-flash-lite-latest');
  });

  it('preserves model mapping for Claude count_tokens when countTokensModel is empty', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: '',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-3-7-sonnet': 'claude-sonnet-4-5' }),
    });

    const body = {
      model: 'claude-3-7-sonnet',
      messages: [{ role: 'user', content: 'Count my tokens' }],
    };

    const res = directPreprocessor.preprocessClaudeDirectRequest(body, cfg, undefined, {
      isCountTokens: true,
    });

    expect(res.originalModel).toBe('claude-3-7-sonnet');
    expect(res.cleanModelName).toBe('claude-sonnet-4-5');
    expect(res.directRequest.model).toBe('claude-sonnet-4-5');
  });

  it('rewrites Gemini target path and model to countTokensModel on :countTokens endpoints', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest',
    });

    const res = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:countTokens',
      { contents: [{ role: 'user', parts: [{ text: 'count' }] }] },
      cfg
    );

    expect(res.originalModel).toBe('gemini-2.5-pro');
    expect(res.targetModelName).toBe('gemini-flash-lite-latest');
    expect(res.targetPath).toBe('v1beta/models/gemini-flash-lite-latest:countTokens');
  });
```

- [x] **Step 2: Run Vitest to verify the tests fail**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL (`res.cleanModelName` is `claude-sonnet-4-5` instead of `gemini-flash-lite-latest` / `res.originalModel` is undefined).

- [x] **Step 3: Implement `countTokensModel` preprocessing in `src/services/directPreprocessor.ts`**

1. In `preprocessClaudeDirectRequest`:
   - Store `const originalModel = claudeBody.model;`
   - If `options?.isCountTokens && config.countTokensModel && config.countTokensModel.trim()`:
     - Resolve `mappingInfo` from `config.countTokensModel.trim()` via `this.getModelMappingInfo(config.countTokensModel.trim(), config, true)`.
   - Else:
     - Use `preResolvedMapping || this.getModelMappingInfo(claudeBody.model, config, true)`.
   - Calculate `cleanModelName` and `thinkingInfo`.
   - Return `{ directRequest, cleanModelName, originalModel, strategy: mappingInfo.strategy, isStream: Boolean(directRequest.stream) }`.

2. In `preprocessGeminiDirectRequest`:
   - If `rest.startsWith(':countTokens') && config.countTokensModel && config.countTokensModel.trim()`:
     - Set target model to `config.countTokensModel.trim()`.
     - Resolve thinking suffix and build `finalModelName`.
     - `targetPath = `${prefix}/models/${finalModelName}${rest}``.
     - Return `{ targetPath, originalModel: rawModel, targetModelName: finalModelName, effectiveStrategy: mappingInfo.strategy, modifiedBody }`.

- [x] **Step 4: Run `tests/directPreprocessor.test.ts` to verify tests pass**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS (all tests pass).

- [x] **Step 5: Commit Task 1**

```bash
git add src/services/directPreprocessor.ts tests/directPreprocessor.test.ts
git commit -m "feat(preprocessor): unify countTokensModel rewrite for Claude and Gemini"
```

---

### Task 2: Refactor `claudeDirectRoutes.ts` & Add Integration Verification

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes from `src/services/directPreprocessor.ts`:
  - `directPreprocessor.preprocessClaudeDirectRequest(claudeBody, config, undefined, { isCountTokens: ... })`

- [x] **Step 1: Write integration tests in `tests/workerRoutes.test.ts` for `/v1/messages/count_tokens` forwarding and log recording**

Add the following tests to `tests/workerRoutes.test.ts`:

```ts
  it('rewrites model and records countTokensModel in logs on POST /v1/messages/count_tokens', async () => {
    let forwardedBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      forwardedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ input_tokens: 18 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const countEnv = {
      ...env,
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest',
    };

    const res = await app.request(
      'http://localhost/v1/messages/count_tokens',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-tokens' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          messages: [{ role: 'user', content: 'Count token test' }],
        }),
      },
      countEnv,
      executionCtx
    );

    expect(res.status).toBe(200);
    expect(forwardedBody.model).toBe('gemini-flash-lite-latest');
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      countEnv
    );
    const logsData = (await logsRes.json()) as { logs: Array<{ originalModel: string; targetModel: string; reqPath: string }> };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].originalModel).toBe('claude-3-5-sonnet');
    expect(logsData.logs[0].targetModel).toBe('gemini-flash-lite-latest');
    expect(logsData.logs[0].reqPath).toBe('/v1/messages/count_tokens');
  });
```

- [x] **Step 2: Run `tests/workerRoutes.test.ts` to verify failure**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (`forwardedBody.model` is `claude-sonnet-4-5-high` or `targetModel` is not `gemini-flash-lite-latest`).

- [x] **Step 3: Refactor `src/routes/claudeDirectRoutes.ts`**

1. In `POST /v1/messages`:
   - Remove redundant `const mappingInfo = directPreprocessor.getModelMappingInfo(claudeBody.model, config, true);`
   - Call `const { directRequest, cleanModelName, originalModel, strategy, isStream } = directPreprocessor.preprocessClaudeDirectRequest(claudeBody, config);`
   - Use `originalModel` and `cleanModelName` across upstream checks, selection, and transaction logging.
2. In `POST /v1/messages/count_tokens`:
   - Remove redundant caller-side `getModelMappingInfo`.
   - Call `const { directRequest, cleanModelName, originalModel, strategy } = directPreprocessor.preprocessClaudeDirectRequest(claudeBody, config, undefined, { isCountTokens: true });`
   - Add model support check:
     ```ts
     if (!upstreamManager.hasUpstreamForModel(config.upstreamServers, originalModel, cleanModelName)) {
       // Save 403 audit log in background and return 403 permission_error
     }
     ```
   - Pass `originalModel` and `cleanModelName` to `getUpstreamServer` and `payloadLogger.saveTransaction`.

- [x] **Step 4: Run full project test and check pipeline**

Run: `npm run check && npm run build`
Expected: PASS (all Vitest suites pass, TypeScript compilation passes with zero errors, Prettier check passes, Vite UI builds successfully).

- [x] **Step 5: Commit Task 2**

```bash
git add src/routes/claudeDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "fix(routes): delegate model resolution to preprocessor for count_tokens"
```
