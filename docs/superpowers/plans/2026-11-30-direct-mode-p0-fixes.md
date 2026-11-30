# Direct Mode P0 Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all five direct-mode P0 defects across Gemini/Claude request preprocessing, safe JSON parsing, response header sanitization, and R2 audit log integrity/sanitization while preserving Cloudflare Worker `< 10ms` CPU fast paths in `passthrough` mode.

**Architecture:** Keep the existing 5-layer architecture and zero-parse `passthrough` fast paths intact while adding endpoint-aware Gemini preprocessing (`generate` vs `countTokens` vs `other`), safe Claude body parsing in non-passthrough routes, a shared response header sanitizer, a zero-`JSON.parse` JSON structural validator for R2 log safety, and hint-gated Base64/credential redaction.

**Tech Stack:** TypeScript 5.6 (strict), Hono 4.6, Cloudflare Workers Runtime APIs, Node.js, Vitest, Prettier.

**Spec:** `docs/superpowers/specs/2026-11-30-direct-mode-p0-fixes-design.md`

## Global Constraints

- Follow `AGENTS.md` Constraint 3: zero `any` added to any new or updated TypeScript signatures; preserve existing legacy signatures only where existing test assertions depend on them.
- Zero-Blocking TTFB: never await KV, D1, or R2 writes before returning streaming `Response`s.
- Dual-Protocol Error Fidelity: `/v1/*` routes return `{ type: 'error', error: { type, message } }`; `/v1beta/*` and `/v1/models/*:*` routes return `{ error: { code, message, status } }`.
- Preserve Claude `POST /v1/messages/count_tokens` `countTokensModel` override behavior in `direct` mode while never injecting `output_config` when `isCountTokens: true`.
- Keep `passthrough` mode $O(1)$ / zero-`JSON.parse` for clean payloads and preserve all existing CPU performance assertions in `tests/payloadLogger.test.ts` (zero `JSON.parse` in `collectSseStreamJsonPayload` and clean `saveTransaction`, single-access `tools`/`response`, `< 1000` `charCodeAt` calls in `inspectClaudeRawJsonBody`).

## Review Focus

1. **Gemini `:generateContent` with `"models/"` prefix on `body.model` and mixed `systemInstruction` parts (`role` + empty text part + `inlineData` part)**: `preprocessGeminiDirectRequest` must preserve the `"models/"` prefix on `body.model` and keep `role` + non-text `inlineData` parts intact while dropping only the empty text part.
2. **Claude `/v1/messages` in `direct` mode with duplicate conflicting `"model"` or `"stream"` top-level keys**: `parseClaudeDirectBody` must reject conflicting duplicate `"model"` keys with `400 invalid_request_error`, and conflicting duplicate `"stream"` keys must resolve `isStream` from the final parsed `Boolean(claudeBody.stream)`.
3. **Gemini non-JSON `multipart/related` / binary uploads vs `passthrough` malformed JSON**: non-JSON requests must forward exact `Content-Type` and raw bytes (`ArrayBuffer`) without being converted to `{}` or overwritten with `application/json`, while `passthrough` mode skips `JSON.parse`.
4. **`isValidJsonStructureNoParse` handling subtle broken JSON that passes naive `{...}` checks (`{"a":1,}`, `{"a":"unclosed`, raw unescaped `\n` inside strings, `{"a":1} trailing`)**: must return `false` without invoking `JSON.parse` and trigger safe `{ raw }` wrapping in `saveTransaction`.
5. **Hint-gated `SENSITIVE_DATA_HINT_RE` accuracy vs false positives**: `?key=...`, `Bearer ...`, and `"api_key"` inside `passthrough` `rawBodyText` must be redacted before R2/memory persistence, whereas benign tool inputs like `{"key":"Enter"}` must not trigger `JSON.parse` or redaction.

---

### Task 1: Foundation Request & Response Header Helpers (`src/utils/requestHelper.ts`)

**Files:**
- Modify: `src/utils/requestHelper.ts:1-15,176-198,800-806`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Consumes: `ClaudeRequest`, `ClaudeRawJsonInspection` from `src/types/index.ts` and `src/utils/requestHelper.ts`.
- Produces (exported from `src/utils/requestHelper.ts`):
  - `isJsonContentType(contentType: string | null): boolean`
  - `parseClaudeDirectBody(rawBodyText: string, inspection: ClaudeRawJsonInspection): { ok: true; body: ClaudeRequest } | { ok: false; message: string }`
  - `buildDirectGeminiHeaders(effectiveApiKey: string, adminSecretKey?: string, strategy?: string | null, options?: { method?: string; contentType?: string | null }): Record<string, string>`
  - `buildSanitizedProxyResponseHeaders(upstreamHeaders: Headers, options?: { isStream?: boolean; omitUpstreamHeaders?: boolean }): Headers`

- [ ] **Step 1: Write failing unit tests in `tests/directPreprocessor.test.ts`**

Import `isJsonContentType`, `parseClaudeDirectBody`, `buildSanitizedProxyResponseHeaders`, and `inspectClaudeRawJsonBody` from `../src/utils/requestHelper`, then add:

```ts
  it('detects JSON content-types, preserves non-JSON Gemini content-type headers, safely parses Claude bodies, and sanitizes proxy response headers', () => {
    expect(isJsonContentType(null)).toBe(true);
    expect(isJsonContentType('application/json; charset=utf-8')).toBe(true);
    expect(isJsonContentType('application/problem+json')).toBe(true);
    expect(isJsonContentType('multipart/related; boundary=abc')).toBe(false);
    expect(isJsonContentType('application/octet-stream')).toBe(false);

    const uploadHeaders = buildDirectGeminiHeaders('AIzaKey', undefined, null, {
      method: 'POST',
      contentType: 'multipart/related; boundary=abc',
    });
    expect(uploadHeaders['content-type']).toBe('multipart/related; boundary=abc');

    const brokenBody = '{"model":"claude-3-5-sonnet","stream":true,"messages":[BROKEN';
    const brokenInspection = inspectClaudeRawJsonBody(brokenBody, { needStream: true });
    expect(brokenInspection.validJson).toBe(true);
    expect(parseClaudeDirectBody(brokenBody, brokenInspection).ok).toBe(false);

    const dupModelBody = '{"model":"claude-3-5-sonnet","messages":[],"model":"evil-model"}';
    const dupInspection = inspectClaudeRawJsonBody(dupModelBody, { needStream: true });
    expect(parseClaudeDirectBody(dupModelBody, dupInspection).ok).toBe(false);

    const arrBody = '["claude-3-5-sonnet"]';
    expect(parseClaudeDirectBody(arrBody, inspectClaudeRawJsonBody(arrBody)).ok).toBe(false);

    const rawHeaders = new Headers({
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      'content-length': '999',
      'transfer-encoding': 'chunked',
      connection: 'keep-alive',
      'x-request-id': 'req_123',
    });
    const cleanHeaders = buildSanitizedProxyResponseHeaders(rawHeaders);
    expect(cleanHeaders.get('content-encoding')).toBeNull();
    expect(cleanHeaders.get('content-length')).toBeNull();
    expect(cleanHeaders.get('transfer-encoding')).toBeNull();
    expect(cleanHeaders.get('connection')).toBeNull();
    expect(cleanHeaders.get('x-request-id')).toBe('req_123');
    expect(cleanHeaders.get('access-control-allow-origin')).toBe('*');

    const streamHeaders = buildSanitizedProxyResponseHeaders(rawHeaders, {
      isStream: true,
      omitUpstreamHeaders: true,
    });
    expect(streamHeaders.get('x-request-id')).toBeNull();
    expect(streamHeaders.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(streamHeaders.get('cache-control')).toBe('no-cache');
    expect(streamHeaders.get('x-accel-buffering')).toBe('no');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL (`isJsonContentType`, `parseClaudeDirectBody`, and `buildSanitizedProxyResponseHeaders` are not exported).

- [ ] **Step 3: Implement helpers in `src/utils/requestHelper.ts`**

1. Import `ClaudeRequest` from `'../types'`.
2. Export `isJsonContentType(contentType: string | null): boolean`: returns `true` if `!contentType || !contentType.trim()`, otherwise checks whether lowercased media type contains `'application/json'` or `'+json'`.
3. Update `buildDirectGeminiHeaders` options parameter to `{ method?: string; contentType?: string | null }`: for non-`GET`/`HEAD`, assign `headers['content-type'] = options?.contentType?.trim() || 'application/json'`.
4. Export `parseClaudeDirectBody(rawBodyText: string, inspection: ClaudeRawJsonInspection): { ok: true; body: ClaudeRequest } | { ok: false; message: string }`:
   - Parse with `inspection.parsedFallback ?? JSON.parse(rawBodyText)` inside `try/catch`.
   - Reject non-objects, arrays, missing non-empty string `model`, or `inspection.model && parsed.model.trim() !== inspection.model`.
5. Export `buildSanitizedProxyResponseHeaders(upstreamHeaders: Headers, options?: { isStream?: boolean; omitUpstreamHeaders?: boolean }): Headers`:
   - Clone `upstreamHeaders` (unless `omitUpstreamHeaders: true`), delete `'content-encoding'`, `'content-length'`, `'transfer-encoding'`, `'connection'`, `'keep-alive'`, `'proxy-authenticate'`, `'proxy-authorization'`, `'te'`, `'trailers'`, `'upgrade'`.
   - Set `'Access-Control-Allow-Origin': '*'`; when `options?.isStream`, set `'Content-Type': 'text/event-stream; charset=utf-8'`, `'Cache-Control': 'no-cache'`, and `'X-Accel-Buffering': 'no'`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/utils/requestHelper.ts tests/directPreprocessor.test.ts
git commit -m "feat(helper): add safe Claude body parser, content-type check, and response header sanitizer"
```

---

### Task 2: Endpoint-Aware Gemini & Claude Preprocessing (`src/services/directPreprocessor.ts`)

**Files:**
- Modify: `src/services/directPreprocessor.ts:147-453`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Consumes: `RuntimeConfig`, `ClaudeRequest`, `SchedulingStrategy` from `src/types/index.ts`; `applyThinkingConfig`, `ensureMaxOutputTokensForThinking`, `parseModelEffortSuffix` from `src/services/modelThinkingHelper.ts`.
- Produces:
  - `DirectPreprocessor.preprocessClaudeDirectRequest(claudeBody: ClaudeRequest, config: RuntimeConfig, preResolvedMapping?: { targetModel: string; strategy?: SchedulingStrategy }, options?: { isCountTokens?: boolean })`
  - `DirectPreprocessor.preprocessGeminiDirectRequest(pathname: string, body: unknown, config: RuntimeConfig, preResolvedMapping?: { targetModel: string; strategy?: SchedulingStrategy })`

- [ ] **Step 1: Write failing unit tests in `tests/directPreprocessor.test.ts`**

Add tests covering Claude `isCountTokens` `output_config` isolation, Gemini endpoint action separation (`generate` vs `countTokens` vs `other`), and Review Focus #1 (`models/` prefix & non-text `systemInstruction` preservation):

```ts
  it('omits output_config injection when isCountTokens is true while preserving countTokensModel and suffix stripping', async () => {
    const cfgNoOverride = await configManager.getConfig({
      COUNT_TOKENS_MODEL: '',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-3-7-sonnet': 'claude-sonnet-4-5-high' }),
    });
    const res1 = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-3-7-sonnet', messages: [{ role: 'user', content: 'hi' }] },
      cfgNoOverride,
      undefined,
      { isCountTokens: true }
    );
    expect(res1.directRequest.model).toBe('claude-sonnet-4-5');
    expect(res1.directRequest.output_config).toBeUndefined();

    configManager.resetMemoryCache();
    const cfgWithHighOverride = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest-high',
    });
    const res2 = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-3-7-sonnet', messages: [{ role: 'user', content: 'hi' }] },
      cfgWithHighOverride,
      undefined,
      { isCountTokens: true }
    );
    expect(res2.directRequest.model).toBe('gemini-flash-lite-latest');
    expect(res2.directRequest.output_config).toBeUndefined();
  });

  it('scopes Gemini preprocessing by endpoint action (:countTokens, :embedContent, :batchEmbedContents, /cachedContents, empty body) and preserves models/ prefix and non-text systemInstruction parts', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest-high',
      CUSTOM_SYSTEM_INSTRUCTION: 'Be concise.',
      IGNORED_TOOLS: 'Artifact',
      STRIP_SYSTEM_FINGERPRINTS: 'true',
      MODEL_MAPPINGS: JSON.stringify({
        'gemini-alias': 'gemini-2.5-pro-high',
        'embed-alias': 'text-embedding-004',
      }),
    });

    // 1. :countTokens with { contents } must NOT receive generationConfig or systemInstruction
    const ctContents = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-alias:countTokens',
      { contents: [{ role: 'user', parts: [{ text: 'count' }] }] },
      cfg
    );
    expect(ctContents.targetPath).toBe('v1beta/models/gemini-flash-lite-latest:countTokens');
    expect(ctContents.modifiedBody.generationConfig).toBeUndefined();
    expect(ctContents.modifiedBody.systemInstruction).toBeUndefined();

    // 2. :countTokens with { generateContentRequest } rewrites model, cleans systemInstruction, filters tools, and skips generationConfig
    const ctGcr = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-alias:countTokens',
      {
        generateContentRequest: {
          model: 'models/gemini-alias',
          contents: [{ role: 'user', parts: [{ text: 'count' }] }],
          systemInstruction: {
            parts: [{ text: 'x-anthropic-billing-header: x\nSys prompt' }],
          },
          tools: [{ functionDeclarations: [{ name: 'Artifact' }, { name: 'Read' }] }],
        },
      },
      cfg
    );
    expect(ctGcr.modifiedBody.generationConfig).toBeUndefined();
    expect(ctGcr.modifiedBody.systemInstruction).toBeUndefined();
    expect(ctGcr.modifiedBody.generateContentRequest.model).toBe('models/gemini-flash-lite-latest');
    expect(ctGcr.modifiedBody.generateContentRequest.systemInstruction).toEqual({
      parts: [{ text: 'Sys prompt' }, { text: 'Be concise.' }],
    });
    expect(ctGcr.modifiedBody.generateContentRequest.tools).toEqual([
      { functionDeclarations: [{ name: 'Read' }] },
    ]);

    // 3. :embedContent, :batchEmbedContents, /v1beta/cachedContents never inject thinkingConfig or customSystemInstruction
    const embedRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/embed-alias:embedContent',
      { model: 'models/embed-alias', content: { parts: [{ text: 'embed me' }] } },
      cfg
    );
    expect(embedRes.targetPath).toBe('v1beta/models/text-embedding-004:embedContent');
    expect(embedRes.modifiedBody.model).toBe('models/text-embedding-004');
    expect(embedRes.modifiedBody.systemInstruction).toBeUndefined();
    expect(embedRes.modifiedBody.generationConfig).toBeUndefined();

    const batchEmbedRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/embed-alias:batchEmbedContents',
      { requests: [{ model: 'models/embed-alias', content: { parts: [{ text: 'a' }] } }] },
      cfg
    );
    expect(batchEmbedRes.modifiedBody.requests[0].model).toBe('models/text-embedding-004');

    const cachedRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/cachedContents',
      { model: 'models/gemini-alias', contents: [{ role: 'user', parts: [{ text: 'cache' }] }] },
      cfg
    );
    expect(cachedRes.modifiedBody.model).toBe('models/gemini-2.5-pro');
    expect(cachedRes.modifiedBody.generationConfig).toBeUndefined();
    expect(cachedRes.modifiedBody.systemInstruction).toBeUndefined();

    // 4. undefined/null body stays undefined
    expect(
      directPreprocessor.preprocessGeminiDirectRequest(
        '/v1beta/models/gemini-alias:generateContent',
        undefined,
        cfg
      ).modifiedBody
    ).toBeUndefined();

    // 5. :generateContent preserves models/ prefix and non-text systemInstruction parts + role
    const genRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-alias:generateContent',
      {
        model: 'models/gemini-alias',
        systemInstruction: {
          role: 'user',
          parts: [
            { text: '   ' },
            { inlineData: { mimeType: 'text/plain', data: 'abc' } },
            { text: 'x-anthropic-billing-header: a\nKeep me' },
          ],
        },
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      },
      cfg
    );
    expect(genRes.modifiedBody.model).toBe('models/gemini-2.5-pro');
    expect(genRes.modifiedBody.systemInstruction).toEqual({
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'text/plain', data: 'abc' } },
        { text: 'Keep me' },
        { text: 'Be concise.' },
      ],
    });
  });
```

*(Note: verify existing test assertion at `tests/directPreprocessor.test.ts:493-495` — if existing test asserted `parts: [{ text: 'Keep code clean.\n\nAlways reply in Chinese.' }]` on a single-text `systemInstruction`, check whether appending `{ text: custom }` vs merging into the last/single text part when `customSystemInstruction` is set preserves existing test `494`! Look closely at `tests/directPreprocessor.test.ts:493`: it expects `parts: [{ text: 'Keep code clean.\n\nAlways reply in Chinese.' }]`! Checking that caught a potential test mismatch before writing code: when `parts` ends with a text part, appending `\n\n${custom}` to that text part preserves `parts: [{ text: 'Keep code clean.\n\nAlways reply in Chinese.' }]`, whereas if `parts` is empty or ends with a non-text part, push `{ text: custom }`!)*

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement endpoint-aware preprocessing in `src/services/directPreprocessor.ts`**

1. In `preprocessClaudeDirectRequest`: wrap `directRequest.output_config` assignment in `if (thinkingInfo.effortLevel && !options?.isCountTokens)`.
2. Extract private helpers in `DirectPreprocessor`:
   - `preprocessGeminiSystemInstruction(rawSystem, rawSystemSnake, config)`:
     - Fast Copy-on-Write return of `rawSystem` when `!config.stripSystemFingerprints && !config.customSystemInstruction?.trim() && rawSystem !== undefined && rawSystemSnake === undefined`.
     - Walks `parts`, drops empty cleaned text parts while keeping non-text parts (`inlineData`, `fileData`, etc.) and `role`.
     - Appends `customSystemInstruction` into the last text part (`\n\n${custom}`) when the last kept part is text, or pushes `{ text: custom }` otherwise (matching existing `tests/directPreprocessor.test.ts:494`).
   - `filterGeminiIgnoredTools(rawTools, ignoredTools)`: Copy-on-Write `ignoredTools` filtering returning `undefined` when all tool declarations are removed, or the original reference when nothing matched.
   - `rewriteGeminiModelReference(rawModelStr, resolvedModel)`: preserves `'models/'` prefix if `rawModelStr` started with `'models/'`.
3. In `preprocessGeminiDirectRequest`:
   - Return `modifiedBody: undefined` early when `body === undefined || body === null`.
   - Classify `action: 'generate' | 'countTokens' | 'other'` from `(modelMatch, rest)` and execute strictly action-scoped transforms matching Section 3.1.1 of the spec.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts tests/directPreprocessor.test.ts
git commit -m "fix(preprocessor): scope Gemini preprocessing by endpoint action and omit output_config on Claude count_tokens"
```

---

### Task 3: Route Hardening in Claude & Gemini Routes (`src/routes/claudeDirectRoutes.ts`, `src/routes/geminiDirectRoutes.ts`)

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts:9-23,70-195,264-320,392-525,600-615,745-765,955-975`
- Modify: `src/routes/geminiDirectRoutes.ts:8-20,120-235`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `isJsonContentType`, `parseClaudeDirectBody`, `buildDirectGeminiHeaders`, `buildSanitizedProxyResponseHeaders` from `src/utils/requestHelper.ts`; `directPreprocessor` from `src/services/directPreprocessor.ts`.

- [ ] **Step 1: Write failing integration tests in `tests/workerRoutes.test.ts`**

Add integration tests covering malformed Claude/Gemini JSON, duplicate conflicting Claude keys, Gemini non-JSON uploads, empty Gemini bodies, `passthrough` zero-parse preservation, response header sanitization, and Gemini SSE anti-buffering:

```ts
  it('returns Claude 400 instead of 500 on mid-body malformed JSON or conflicting duplicate model in direct/proxy mode while keeping passthrough zero-parse', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        'event: message_start\ndata: {"type":"message_start"}\n\n',
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );
    });

    // 1. Mid-body malformed JSON in direct mode -> 400 invalid_request_error (not 500)
    const badRes = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-bad-json' },
        body: '{"model":"claude-3-5-sonnet","stream":true,"messages":[BROKEN',
      },
      env
    );
    expect(badRes.status).toBe(400);
    const badData = (await badRes.json()) as { type: string; error: { type: string } };
    expect(badData.type).toBe('error');
    expect(badData.error.type).toBe('invalid_request_error');
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Duplicate conflicting model key in count_tokens -> 400 invalid_request_error
    const dupRes = await app.request(
      'http://localhost/v1/messages/count_tokens',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-dup' },
        body: '{"model":"claude-3-5-sonnet","messages":[],"model":"other-model"}',
      },
      env
    );
    expect(dupRes.status).toBe(400);

    // 3. Duplicate stream key resolves effective isStream from final parsed JSON
    const dupStreamRes = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-dup-stream' },
        body: '{"model":"claude-3-5-sonnet","stream":false,"messages":[{"role":"user","content":"hi"}],"stream":true}',
      },
      env
    );
    expect(dupStreamRes.status).toBe(200);
    expect(dupStreamRes.headers.get('x-accel-buffering')).toBe('no');

    // 4. Passthrough mode avoids JSON.parse on valid-head payloads
    const passEnv: Env = {
      ...env,
      GEMINI_BASE_URL: 'https://pass.example.com#type=passthrough',
    };
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const parseSpy = vi.spyOn(JSON, 'parse');
    parseSpy.mockClear();
    const passRes = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-pass' },
        body: '{"model":"claude-3-5-sonnet","stream":true,"messages":[{"role":"user","content":"hi"}]}',
      },
      passEnv
    );
    expect(passRes.status).toBe(200);
    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();
  });

  it('handles Gemini non-JSON multipart uploads, empty body, malformed JSON 400, sanitized response headers, and SSE anti-buffering', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    let seenBody: unknown = undefined;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seenUrl = String(input);
      seenHeaders = (init?.headers || {}) as Record<string, string>;
      seenBody = init?.body;
      if (seenUrl.includes(':streamGenerateContent')) {
        return new Response('data: {"candidates":[]}\n\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'Content-Encoding': 'gzip',
            'Content-Length': '500',
            Connection: 'keep-alive',
          },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          'Content-Length': '999',
        },
      });
    });

    // 1. Non-JSON multipart upload preserves Content-Type and binary body
    const rawMultipart = '--abc\r\nContent-Type: text/plain\r\n\r\nhello\r\n--abc--';
    const uploadRes = await app.request(
      'http://localhost/v1beta/files',
      {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/related; boundary=abc', 'x-goog-api-key': 'AIza1' },
        body: rawMultipart,
      },
      env
    );
    expect(uploadRes.status).toBe(200);
    expect(seenHeaders['content-type']).toBe('multipart/related; boundary=abc');
    expect(new TextDecoder().decode(seenBody as ArrayBuffer)).toBe(rawMultipart);
    expect(uploadRes.headers.get('content-encoding')).toBeNull();
    expect(uploadRes.headers.get('content-length')).toBeNull();

    // 2. Malformed JSON in direct mode -> Gemini 400 INVALID_ARGUMENT
    const badGemRes = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIza1' },
        body: '{broken-json',
      },
      env
    );
    expect(badGemRes.status).toBe(400);
    expect(await badGemRes.json()).toEqual({
      error: {
        code: 400,
        message: 'Invalid JSON request body',
        status: 'INVALID_ARGUMENT',
      },
    });

    // 3. Empty body does not fabricate '{}'
    const emptyRes = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIza1' },
        body: '',
      },
      env
    );
    expect(emptyRes.status).toBe(200);
    expect(seenBody).toBeUndefined();

    // 4. Gemini SSE adds anti-buffering headers and strips content-encoding/content-length
    const sseRes = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIza1' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
      },
      env
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-encoding')).toBeNull();
    expect(sseRes.headers.get('content-length')).toBeNull();
    expect(sseRes.headers.get('connection')).toBeNull();
    expect(sseRes.headers.get('cache-control')).toBe('no-cache');
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (500 on broken Claude JSON, `{}` sent on broken/empty Gemini JSON, `content-encoding`/`content-length` retained, missing `X-Accel-Buffering: no` on Gemini SSE).

- [ ] **Step 3: Harden `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts`**

1. In `src/routes/claudeDirectRoutes.ts`:
   - Remove unused `baseModel` locals (`POST /messages`, `POST /messages/count_tokens`).
   - In non-passthrough branches (`isProxyMode` and `direct`) of `POST /messages` and `POST /messages/count_tokens`, parse with `parseClaudeDirectBody(rawBodyText, inspection)`. On `!parsed.ok`, log 400 (`clientRequest: { raw: rawBodyText }, clientRequestSerialized: null`) when `enableLogs` is true, and return `400` `{ type: 'error', error: { type: 'invalid_request_error', message: parsed.message } }`.
   - In `POST /messages`, compute `effectiveIsStream = isPassthroughMode ? isStream : Boolean(claudeBody.stream)` and use `effectiveIsStream` for `isStreamResponse` and `recordJsonResponse`/`catch` logs.
   - Replace manual header cloning and raw `headers: upstreamRes.headers` across `/messages`, `/messages/count_tokens`, `/models`, `/models/:model_id` with `buildSanitizedProxyResponseHeaders(...)`.
2. In `src/routes/geminiDirectRoutes.ts`:
   - In `hasRequestBodyMethod`: check `isJsonContentType(contentTypeHeader)`; for non-JSON, read `arrayBuffer()`, forward `rawBuffer` (`byteLength > 0 ? rawBuffer : undefined`) with `contentTypeHeader` passed to `buildDirectGeminiHeaders`, and skip preprocessing.
   - For JSON: empty text leaves `requestBodyPayload = undefined`; `passthrough` sends `rawBodyText`; `direct` parses in `try/catch` and returns `400 INVALID_ARGUMENT` (logging `clientRequest: { raw: rawBodyText }, clientRequestSerialized: null`) on syntax errors or non-plain-object JSON.
   - Move `abortController` and `setTimeout` immediately before `try { const upstreamRes = await fetch(...) }`.
   - Use `buildSanitizedProxyResponseHeaders(upstreamRes.headers, { isStream: isStreamResponse })` on both streaming and non-streaming responses.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "fix(routes): guard malformed JSON, support non-JSON Gemini uploads, and sanitize proxy response headers"
```

---

### Task 4: R2 JSON Integrity, Media Omission & Hint-Gated Sanitization (`src/services/payloadLogger.ts`, `src/services/transactionRecorder.ts`)

**Files:**
- Modify: `src/services/payloadLogger.ts:1-176,395-470,504-525,684-930`
- Modify: `src/services/transactionRecorder.ts:1-20,250-405`
- Test: `tests/payloadLogger.test.ts`, `tests/transactionRecorder.test.ts`

**Interfaces:**
- Consumes: `sanitizeData` from `src/utils/requestHelper.ts`.
- Produces (exported from `src/services/payloadLogger.ts`):
  - `isValidJsonStructureNoParse(str: string): boolean`
  - `omitRequestMediaBase64(payload: unknown, memo?: WeakMap<object, unknown>): unknown` (extended for `generateContentRequest.contents`)
  - `omitResponseMediaBase64(payload: unknown, memo?: WeakMap<object, unknown>): unknown`

- [ ] **Step 1: Write failing tests in `tests/payloadLogger.test.ts` and `tests/transactionRecorder.test.ts`**

1. In `tests/payloadLogger.test.ts`, import `isValidJsonStructureNoParse` and `omitRequestMediaBase64` from `../src/services/payloadLogger`, then add:

```ts
  it('validates JSON fragments without JSON.parse, prevents R2 JSON corruption, omits media in generateContentRequest and passthrough, and applies hint-gated credential redaction', async () => {
    const parseSpy = vi.spyOn(JSON, 'parse');
    parseSpy.mockClear();

    expect(isValidJsonStructureNoParse('{"a":1,"b":[true,false,null,-2.5e+1],"c":"x\\n\\u0020"}')).toBe(true);
    expect(isValidJsonStructureNoParse('[{"k":"v"}]')).toBe(true);
    expect(isValidJsonStructureNoParse('{"a":1,}')).toBe(false);
    expect(isValidJsonStructureNoParse('{"a":"unclosed')).toBe(false);
    expect(isValidJsonStructureNoParse('{"a":"raw\nnewline"}')).toBe(false);
    expect(isValidJsonStructureNoParse('{"a":1} trailing')).toBe(false);
    expect(isValidJsonStructureNoParse('<html>502</html>')).toBe(false);
    expect(parseSpy).not.toHaveBeenCalled();

    const encoder = new TextEncoder();
    const malformedSseStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {broken}\n\ndata: {"ok":true}\n\n'));
        controller.close();
      },
    });
    const collected = await collectSseStreamJsonPayload(malformedSseStream, 2000);
    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();
    expect(JSON.parse(collected)).toEqual([{ raw: '{broken}' }, { ok: true }]);

    const r2Map = new Map<string, string>();
    const mockR2 = {
      put: async (k: string, v: string) => {
        r2Map.set(k, v);
      },
    } as unknown as R2Bucket;

    // 1. Non-JSON HTML response & broken small request never corrupt R2 JSON
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-corrupt-guard',
        clientRequest: null,
        clientRequestSerialized: '{"a":1,}',
        responseSerialized: '<html>502 Bad Gateway</html>',
        status: 502,
      }
    );
    const guardR2 = JSON.parse(Array.from(r2Map.entries()).find(([k]) => k.includes('tx-corrupt-guard'))![1]);
    expect(guardR2.clientRequest).toEqual({ raw: '{"a":1,}' });
    expect(guardR2.response).toEqual({ raw: '<html>502 Bad Gateway</html>' });

    // 2. generateContentRequest.contents and passthrough clientRequestSerialized omit >256B base64
    const gcrOmitted = omitRequestMediaBase64({
      generateContentRequest: {
        model: 'models/gemini-2.5-pro',
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'M'.repeat(300) } }] }],
      },
    }) as { generateContentRequest: { contents: Array<{ parts: Array<{ inlineData: { data: string } }> }> } };
    expect(gcrOmitted.generateContentRequest.contents[0].parts[0].inlineData.data).toBe(
      '[base64_data_omitted]'
    );

    const rawPassWithMedia = JSON.stringify({
      model: 'claude-3-5-sonnet',
      messages: [
        { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'P'.repeat(300) } }] },
      ],
    });
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-pass-media',
        clientRequest: null,
        clientRequestSerialized: rawPassWithMedia,
        status: 200,
      }
    );
    const passMediaR2 = JSON.parse(Array.from(r2Map.entries()).find(([k]) => k.includes('tx-pass-media'))![1]);
    expect(passMediaR2.clientRequest.messages[0].content[0].source.data).toBe('[base64_data_omitted]');

    // 3. Hint-gated credential redaction works on passthrough & ignores benign {"key":"Enter"}
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-secret-hint',
        clientRequest: null,
        clientRequestSerialized:
          '{"model":"claude-3-5-sonnet","messages":[{"role":"user","content":"https://x.com?key=AIzaSecret12345 Bearer tok_12345"}],"api_key":"sk-ant-1234567890"}',
        status: 200,
      }
    );
    const secretR2 = JSON.parse(Array.from(r2Map.entries()).find(([k]) => k.includes('tx-secret-hint'))![1]);
    expect(secretR2.clientRequest.messages[0].content).toBe('https://x.com?key=*** Bearer ***');
    expect(secretR2.clientRequest.api_key).toBe('sk-ant...7890');

    const benignParseSpy = vi.spyOn(JSON, 'parse');
    benignParseSpy.mockClear();
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-benign-key',
        clientRequest: null,
        clientRequestSerialized: '{"model":"claude-3-5-sonnet","messages":[{"role":"user","content":"{\\"key\\":\\"Enter\\"}"}]}',
        status: 200,
      }
    );
    expect(benignParseSpy).not.toHaveBeenCalled();
    benignParseSpy.mockRestore();
  });
```

2. In `tests/transactionRecorder.test.ts`, add:

```ts
  it('LocalTransactionRecorder wraps non-JSON HTML/broken JSON responses into { raw } and omits large response base64 media', async () => {
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();

    recorder.recordJsonResponse(c, createBaseTxContext({ transactionId: 'l-html-err', status: 503 }), {
      upstreamRes: new Response('<html>503 Down</html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html' },
      }),
    });

    recorder.recordJsonResponse(c, createBaseTxContext({ transactionId: 'l-broken-json', status: 502 }), {
      upstreamRes: new Response('{"id":"partial', {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
    });

    recorder.recordJsonResponse(c, createBaseTxContext({ transactionId: 'l-img-res', protocol: 'gemini' }), {
      upstreamRes: new Response(
        JSON.stringify({
          candidates: [
            { content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: 'I'.repeat(300) } }] } },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
    });

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    const byId = new Map<string, any>();
    for (const item of logs.logs) {
      const d = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      byId.set(d!.id, d);
    }
    expect(byId.get('l-html-err')?.response).toEqual({ raw: '<html>503 Down</html>' });
    expect(byId.get('l-broken-json')?.response).toEqual({ raw: '{"id":"partial' });
    expect(byId.get('l-img-res')?.response.candidates[0].content.parts[0].inlineData.data).toBe(
      '[base64_data_omitted]'
    );
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/payloadLogger.test.ts tests/transactionRecorder.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement guards and sanitization in `src/services/payloadLogger.ts` and `src/services/transactionRecorder.ts`**

1. In `src/services/payloadLogger.ts`:
   - Import `sanitizeData` from `'../utils/requestHelper'`.
   - Export `isValidJsonStructureNoParse(str: string): boolean`: single-pass non-allocating state machine checking balanced `{}` / `[]`, JSON string quotes/escapes/`< 0x20` control chars, strict value/comma/colon transitions, literals (`true`/`false`/`null`/JSON numbers), and no trailing tokens; returns `true` only for valid root objects or arrays.
   - Refactor `omitContentsMediaBase64` inside `omitRequestMediaBase64` and run it for both `rec.contents` and `rec.generateContentRequest.contents`.
   - Export `omitResponseMediaBase64(payload: unknown, memo?: WeakMap<object, unknown>): unknown` (handles SSE event arrays, Gemini `candidates[*].content.parts[*]`, and Claude `content[*]`, Copy-on-Write).
   - Update `collectSseStreamJsonPayload`: validate each `data:` line with `isValidJsonStructureNoParse(dataStr)`, wrapping failures via `JSON.stringify({ raw: dataStr })`.
   - In `PayloadLogger.saveTransaction`:
     - Add `ensureSafeSerializedJson(raw: string, validateDepth: boolean): string` (zero `JSON.parse`: checks `{...}`/`[...]` boundaries, plus `isValidJsonStructureNoParse` when `validateDepth` is true for `trimmed.length <= 65_536 || resolvedStatus === 400`, wrapping failures via `JSON.stringify({ raw })`).
     - When `RAW_MEDIA_HINT_RE.test(params.clientRequestSerialized)` and `params.clientRequest === null` (same for `upstreamRequest`), parse in `try/catch`, run `omitRequestMediaBase64`, and prevent unredacted reuse in R2 and `memoryStore`.
     - Add `SENSITIVE_DATA_HINT_RE = /[?&]key=|bearer\s|"(?:apikey|api_key|x-goog-api-key|x-api-key|authorization|x-admin-key)"\s*:/i` and apply hint-gated `sanitizeData` + re-serialization (with regex fallback if parse fails) when matched, updating `memoryRecord` if mutated.
2. In `src/services/transactionRecorder.ts`:
   - Import `omitResponseMediaBase64` from `'./payloadLogger'`.
   - Define `RAW_MEDIA_HINT_RE = /"(?:base64|inlineData|inline_data)"/`.
   - In `LocalTransactionRecorder.recordJsonResponse`:
     - On `options.parsedResponse !== undefined`: pass `omitResponseMediaBase64(options.parsedResponse)`.
     - On `rawResText`: empty -> `response: null`; non-HTML JSON object/array passing `JSON.parse` -> omit media if `RAW_MEDIA_HINT_RE.test(trimmed)` else pass `responseSerialized: trimmed`; otherwise wrap as `response: { raw: rawResText }`.
   - In `LocalTransactionRecorder.recordStreamResponse`:
     - `'claude-proxy'`: pass `capturedEvents.map((ev) => omitResponseMediaBase64(ev))`.
     - `'direct'`: if `RAW_MEDIA_HINT_RE.test(responseSerialized)`, parse and map `omitResponseMediaBase64` (passing `response: omitted`), else pass `responseSerialized`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/payloadLogger.test.ts tests/transactionRecorder.test.ts`
Expected: PASS (all new AND existing performance/zero-parse/single-access assertions pass).

- [ ] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts src/services/transactionRecorder.ts tests/payloadLogger.test.ts tests/transactionRecorder.test.ts
git commit -m "fix(logger): prevent R2 JSON corruption and enforce hint-gated media and credential sanitization"
```

---

### Task 5: Full End-to-End Verification & Build Gate

**Files:**
- Verify all modified files in `src/` and `tests/`

- [ ] **Step 1: Format repository and run full check & build**

Run: `npm run format && npm run check && npm run build`
Expected:
- `typecheck:worker` and `typecheck:ui` exit 0 with zero TypeScript errors.
- `format:check` reports `All matched files use Prettier code style!`.
- `vitest run` executes all test suites with 0 failures and 0 skipped tests.
- `npm run build` compiles UI assets and passes typecheck cleanly.

- [ ] **Step 2: Inspect git diff for `AGENTS.md` compliance**

Run: `git diff --stat 7bb956a..HEAD` and inspect changed files to confirm:
- Zero `any` added to new signatures or helpers.
- All error shapes comply with dual-protocol contracts.
- Commit any formatting adjustments if `npm run format` modified whitespace.
