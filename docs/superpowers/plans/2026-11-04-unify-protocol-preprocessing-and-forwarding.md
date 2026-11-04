# Unify Protocol Preprocessing & Forwarding Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify the request preprocessing pipeline across Claude (`/v1/*`) and Gemini (`/v1beta/*`) protocols regardless of whether the target upstream node is in `direct` or `proxy` mode, and consolidate the duplicated `direct` vs `proxy` forwarding/streaming/logging logic in `src/routes/claudeDirectRoutes.ts`.

**Architecture:** Upgrade `DirectPreprocessor.preprocessGeminiDirectRequest` in `src/services/directPreprocessor.ts` so Gemini requests undergo the exact same 7-step preprocessing pipeline as Claude requests (model mapping + `-high` thinking budget, `systemInstruction` fingerprint stripping, `customSystemInstruction` injection, ephemeral message filtering, historical thinking slimming while preserving `thoughtSignature`, inline `system` role -> `<system-reminder>` conversion, and `ignoredTools` + `AskUserQuestion` + `sanitizeGeminiSchema` tool cleaning). Refactor `src/routes/claudeDirectRoutes.ts` into a unified 2-stage pipeline (Stage 1: common preprocessing & node selection; Stage 2: protocol adapter + shared fetch, timeout, circuit-breaker, `.tee()` stream splitting, and background logging).

**Tech Stack:** Cloudflare Workers, Hono, TypeScript, Web Streams API, Vitest.

**Spec:** Approved in-chat bounded design (Unified 2-Stage Pipeline for Claude & Gemini across Direct & Proxy modes).

## Global Constraints

- Zero `any` in all newly added or modified functions, methods, and interfaces (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions across all 16 test suites (`AGENTS.md` Anti-Pattern 7).
- Both `/v1/*` and `/v1beta/*` routes must preserve zero-blocking streaming TTFB via `.tee()` and `scheduleBackgroundTask` (`AGENTS.md` Constraint 2).
- Dual-protocol error fidelity must be preserved: `/v1/*` routes always return `{ type: 'error', error: { type, message } }` and `/v1beta/*` routes always return `{ error: { code, message, status } }` (`AGENTS.md` Constraint 4).

## Review Focus

- In `preprocessGeminiDirectRequest`, `systemInstruction` can be passed either as camelCase `systemInstruction` or snake_case `system_instruction`, and as `{ parts: [{ text: '...' }] }` or a string; fingerprint stripping and `customSystemInstruction` appending must handle all forms without mutating the caller's original request object.
- In `preprocessGeminiDirectRequest`, when `contents` contains historical `model` turns before the last human `user` turn (a user turn containing at least one non-`functionResponse` part), unsigned `thought: true` parts must be slimmed while preserving any `thoughtSignature` (either on the part or as `{ text: '', thoughtSignature }`) and ensuring historical `functionCall` parts have `thoughtSignature` restored from `thoughtSignatureStore` or defaulted to `'skip_thought_signature_validator'`.
- In `preprocessGeminiDirectRequest`, `tools` may contain `functionDeclarations` as well as built-in tools (`googleSearch`, `codeExecution`, `urlContext`, `googleMaps`); filtering `config.ignoredTools` must remove matching declarations from `functionDeclarations`, prune `answers`/`annotations` on `AskUserQuestion`, and run `sanitizeGeminiSchema` on each declaration's `parameters` without dropping server-side tool entries like `{ googleSearch: {} }`.
- In `preprocessClaudeDirectRequest`, when `thinkingInfo.isHigh` is `false` (the mapped model name does not end with `-high`), an explicit `claudeBody.output_config.effort` provided by the client (such as `'high'` or `'low'`) must be preserved rather than forcibly overwritten to `'medium'`.
- In `claudeDirectRoutes.ts`, `POST /v1/messages/count_tokens` must apply `timeoutMs` (`AbortController`) and `upstreamManager.recordRequestResult` consistently across both `direct` and `proxy` upstream nodes.

---

### Task 1: Parity Preprocessing for Gemini & Effort Preservation in `src/services/directPreprocessor.ts`

**Files:**
- Modify: `src/services/directPreprocessor.ts:380-430,595-665`
- Modify: `src/services/modelThinkingHelper.ts:24-38`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Consumes: `sanitizeGeminiSchema`, `thoughtSignatureStore` from `src/services/geminiProxyConverter.ts`
- Updates in `src/services/modelThinkingHelper.ts`:
  - `export function applyThinkingConfigHigh(generationConfig?: Record<string, unknown>, budgetTokens?: number): Record<string, unknown>`
- Updates in `src/services/directPreprocessor.ts`:
  - `preprocessGeminiDirectRequest(pathname: string, body: unknown, config: RuntimeConfig)` performs all 7 preprocessing steps on `modifiedBody` without mutating `body`.

- [x] **Step 1: Write the failing unit tests in `tests/directPreprocessor.test.ts`**

Add tests in `tests/directPreprocessor.test.ts` verifying:
1. `preprocessGeminiDirectRequest` executes the full preprocessing suite:
   - Strips system fingerprints (`x-anthropic-billing-header`, `Darwin ...`) from `systemInstruction` and appends `config.customSystemInstruction`;
   - Filters `config.ephemeralUserMessages` and `config.ephemeralSystemMessages` from `contents` before the last user turn;
   - Converts inline `role: 'system'` entries in `contents` into `<system-reminder>...</system-reminder>` text parts merged into the user turn (placed after any `functionResponse` parts);
   - Slims historical `thought: true` parts before the last human turn while preserving `thoughtSignature` and populating missing `thoughtSignature` on historical `functionCall` parts;
   - Filters `config.ignoredTools` from `tools[].functionDeclarations`, prunes `answers`/`annotations` from `AskUserQuestion`, and sanitizes `parameters` via `sanitizeGeminiSchema` (e.g., converting `exclusiveMinimum: 0` on integer to `minimum: 1` and stripping `$schema` / `additionalProperties`).
2. `preprocessClaudeDirectRequest` preserves client-supplied `output_config.effort: 'high'` (or `'low'`) when the mapped model name does not have a `-high` suffix.

```typescript
  it('applies full 7-step preprocessing to Gemini direct requests (systemInstruction, ephemeral filter, inline system reminder, thought slimming, tool filtering & schema sanitization)', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({ 'gemini-pro': 'gemini-2.5-pro-high' }),
      STRIP_SYSTEM_FINGERPRINTS: 'true',
      CUSTOM_SYSTEM_INSTRUCTION: 'Always reply in Chinese.',
      IGNORED_TOOLS: 'Artifact',
    });

    const rawGemBody = {
      systemInstruction: {
        parts: [
          {
            text: 'x-anthropic-billing-header: cc_version=2.1.81\nLinux 6.18.55\nKeep code clean.',
          },
        ],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: '[Your previous response had no visible output. Please continue and produce a user-visible response.]',
            },
          ],
        },
        {
          role: 'user',
          parts: [{ text: 'First question' }],
        },
        {
          role: 'model',
          parts: [
            { text: 'Long old thought', thought: true },
            {
              functionCall: { name: 'Read', args: { file_path: '/tmp/a.txt' } },
              thoughtSignature: 'sig-keep-1',
            },
          ],
        },
        {
          role: 'system',
          parts: [{ text: 'System reminder note' }],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: { name: 'Read', response: { result: 'file content' } },
            },
            { text: 'Follow up question' },
          ],
        },
      ],
      tools: [
        {
          functionDeclarations: [
            { name: 'Artifact', parameters: { type: 'object' } },
            {
              name: 'AskUserQuestion',
              parameters: {
                $schema: 'https://json-schema.org/draft/2020-12/schema',
                type: 'object',
                properties: {
                  questions: { type: 'array', items: { type: 'object' } },
                  answers: { type: 'object' },
                  annotations: { type: 'object' },
                  limit: { type: 'integer', exclusiveMinimum: 0 },
                },
                required: ['questions', 'answers'],
                additionalProperties: false,
              },
            },
          ],
        },
        { googleSearch: {} },
      ],
    };

    const res = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro:generateContent',
      rawGemBody,
      cfg
    );

    expect(res.modifiedBody.systemInstruction).toEqual({
      parts: [{ text: 'Keep code clean.\n\nAlways reply in Chinese.' }],
    });

    // Ephemeral first user message removed; inline system merged into final user turn after functionResponse
    expect(res.modifiedBody.contents).toHaveLength(3);
    expect(res.modifiedBody.contents[0].parts).toEqual([{ text: 'First question' }]);
    // Historical model turn: unsigned thought removed, functionCall with thoughtSignature preserved
    expect(res.modifiedBody.contents[1].parts).toEqual([
      {
        functionCall: { name: 'Read', args: { file_path: '/tmp/a.txt' } },
        thoughtSignature: 'sig-keep-1',
      },
    ]);
    // Final user turn: functionResponse first, then <system-reminder>, then user text
    expect(res.modifiedBody.contents[2].parts).toEqual([
      { functionResponse: { name: 'Read', response: { result: 'file content' } } },
      { text: '<system-reminder>\nSystem reminder note\n</system-reminder>' },
      { text: 'Follow up question' },
    ]);

    // Tools: Artifact removed, AskUserQuestion answers/annotations pruned and exclusiveMinimum converted to minimum: 1, googleSearch preserved
    expect(res.modifiedBody.tools).toHaveLength(2);
    const decls = res.modifiedBody.tools[0].functionDeclarations;
    expect(decls).toHaveLength(1);
    expect(decls[0].name).toBe('AskUserQuestion');
    expect(decls[0].parameters.properties.answers).toBeUndefined();
    expect(decls[0].parameters.properties.annotations).toBeUndefined();
    expect(decls[0].parameters.properties.limit).toEqual({ type: 'integer', minimum: 1 });
    expect(decls[0].parameters.additionalProperties).toBeUndefined();
    expect(res.modifiedBody.tools[1]).toEqual({ googleSearch: {} });
  });

  it('preserves explicit client output_config.effort when target model does not have -high suffix', async () => {
    const cfg = await configManager.getConfig();
    const res = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        output_config: { effort: 'high' },
        messages: [{ role: 'user', content: 'Hi' }],
      },
      cfg
    );
    expect(res.directRequest.output_config).toEqual({ effort: 'high' });
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL

- [x] **Step 3: Implement unified Gemini preprocessing in `src/services/directPreprocessor.ts` and `src/services/modelThinkingHelper.ts`**

1. In `src/services/modelThinkingHelper.ts`:
   - Update `applyThinkingConfigHigh(generationConfig: Record<string, unknown> = {}, budgetTokens: number = 24576)` so callers can optionally pass a custom token budget.
2. In `src/services/directPreprocessor.ts`:
   - Remove the `else` branch in `preprocessClaudeDirectRequest` (lines 400-410) that overwrote `claudeBody.output_config.effort` to `'medium'`.
   - Extract a shared helper `pruneAskUserQuestionSchema(schema: Record<string, unknown>): Record<string, unknown>` used by both `cleanClaudeTools` and Gemini tool cleaning.
   - Implement Gemini request preprocessing in `preprocessGeminiDirectRequest`:
     - Clean `systemInstruction` / `system_instruction` via `cleanSystemContent` and append `config.customSystemInstruction` (normalizing to `modifiedBody.systemInstruction = { parts: [{ text }] }` or deleting when empty).
     - Filter ephemeral user/system messages in `modifiedBody.contents` prior to the last user turn.
     - Slim historical `model` turns prior to the last human user turn: strip unsigned `part.thought === true` text parts (if a thought part carries `thoughtSignature`, keep `{ text: '', thoughtSignature: part.thoughtSignature }`), and for any `part.functionCall` missing `part.thoughtSignature`, restore via `thoughtSignatureStore.restore(...)` or set `'skip_thought_signature_validator'`.
     - Convert inline `role: 'system'` items in `modifiedBody.contents` into `<system-reminder>\n...\n</system-reminder>` text parts and merge consecutive same-role turns (placing `<system-reminder>` parts right after any `functionResponse` parts in that user turn).
     - Filter `config.ignoredTools` from `modifiedBody.tools`, prune `AskUserQuestion` (`answers`/`annotations`), and run `sanitizeGeminiSchema` on each declaration's `parameters` / `parametersJsonSchema`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/modelThinkingHelper.ts src/services/directPreprocessor.ts tests/directPreprocessor.test.ts
git commit -m "feat(preprocessor): unify 7-step preprocessing across Claude and Gemini protocols

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Consolidate Shared Helpers in `src/services/geminiProxyConverter.ts` & Unify Forwarding in `src/routes/claudeDirectRoutes.ts`

**Files:**
- Modify: `src/services/geminiProxyConverter.ts:870-895`
- Modify: `src/routes/claudeDirectRoutes.ts:110-960`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `applyThinkingConfigHigh` from `src/services/modelThinkingHelper.ts`
- Modifies: `src/routes/claudeDirectRoutes.ts` to use a unified request/response pipeline for `direct` and `proxy` modes across `/v1/messages`, `/v1/messages/count_tokens`, `/v1/models`, and `/v1/models/:model_id`.

- [x] **Step 1: Write the failing test in `tests/workerRoutes.test.ts`**

Add a test in `tests/workerRoutes.test.ts` verifying that:
1. `POST /v1/messages/count_tokens` in both `direct` and `proxy` modes records upstream request results in `upstreamManager` (circuit breaker tracking) and respects `timeoutMs`.
2. `POST /v1beta/models/:model:generateContent` applies the unified Gemini preprocessing (system fingerprint stripping, `ignoredTools` filtering, and `sanitizeGeminiSchema` on tool declarations) before forwarding to the upstream server.

```typescript
  it('applies unified preprocessing on Gemini /v1beta route (strips fingerprints, filters ignoredTools, sanitizes tool schema)', async () => {
    let sentGemBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sentGemBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const res = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaTestKey' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: 'x-anthropic-billing-header: cc=1\nReal system prompt' }],
          },
          contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
          tools: [
            {
              functionDeclarations: [
                { name: 'Artifact', parameters: { type: 'object' } },
                {
                  name: 'Read',
                  parameters: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      limit: { type: 'integer', exclusiveMinimum: 0 },
                    },
                  },
                },
              ],
            },
          ],
        }),
      },
      { ...env, IGNORED_TOOLS: 'Artifact', STRIP_SYSTEM_FINGERPRINTS: 'true' }
    );

    expect(res.status).toBe(200);
    expect(sentGemBody.systemInstruction).toEqual({
      parts: [{ text: 'Real system prompt' }],
    });
    expect(sentGemBody.tools[0].functionDeclarations).toHaveLength(1);
    expect(sentGemBody.tools[0].functionDeclarations[0].name).toBe('Read');
    expect(sentGemBody.tools[0].functionDeclarations[0].parameters).toEqual({
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1 },
      },
    });
  });
```

- [x] **Step 2: Run test to verify it passes/fails as expected**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: PASS for the new Gemini route test once Task 1 is in place; now refactor `geminiProxyConverter.ts` and `claudeDirectRoutes.ts` to unify the forwarding pipeline.

- [x] **Step 3: Refactor `src/services/geminiProxyConverter.ts` and `src/routes/claudeDirectRoutes.ts`**

1. In `src/services/geminiProxyConverter.ts`:
   - Import and use `applyThinkingConfigHigh(generationConfig as Record<string, unknown>, budgetTokens)` from `./modelThinkingHelper` when `isHighEffort` is true.
2. In `src/routes/claudeDirectRoutes.ts`:
   - Extract a shared helper `readUpstreamPayload(res: Response): Promise<unknown>` to parse JSON with text/null fallback.
   - In `POST /v1/messages`:
     - Unify the streaming and non-streaming response handling between `proxy` and `direct` modes:
       - If `isProxyMode && upstreamRes.status >= 400`, convert the error with `convertGeminiErrorToClaudeError`, log via `saveTransaction`, and return `c.json(claudeError, upstreamRes.status as 400)`.
       - For streaming responses (`isStreamResponse && upstreamRes.body`): obtain `effectiveBodyStream = isProxyMode ? upstreamRes.body.pipeThrough(createGeminiToClaudeSseTransformStream(originalModel || cleanModelName)) : upstreamRes.body`, then run the single shared `.tee()` + `createMonitoredClientStream` + `scheduleBackgroundTask` (`upstreamRequest: isProxyMode ? geminiRequest : directRequest`) + `return new Response(...)` block!
       - For non-streaming responses: if `isProxyMode`, parse JSON, convert with `convertGeminiToClaudeResponse`, log via `scheduleBackgroundTask`, and return `c.json(...)`; otherwise clone/log and return `upstreamRes`.
   - In `POST /v1/messages/count_tokens`, `GET /v1/models`, and `GET /v1/models/:model_id`:
     - Unify the `fetch` + timeout `AbortController` + `upstreamManager.recordRequestResult` + error/response adaptation + single `scheduleBackgroundTask(c, payloadLogger.saveTransaction(...))` flow so `direct` and `proxy` modes share the same execution path.

- [x] **Step 4: Run full verification pipeline**

Run: `npm run check && npm run build`
Expected: `typecheck`, `format:check`, `vitest run` (all 16 test files), and `vite build` all PASS with zero errors.

- [x] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts src/routes/claudeDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "refactor(routes): unify direct and proxy forwarding pipeline in claudeDirectRoutes

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
