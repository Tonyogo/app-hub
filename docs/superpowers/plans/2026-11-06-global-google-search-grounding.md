# Global Gemini Google Search Grounding Configuration & Protocol Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a global configuration toggle (`enableGoogleSearchGrounding`, default `false`) in `RuntimeConfig` and `ConfigModal.tsx` that automatically enables Google Gemini's native server-side search grounding (`{ googleSearch: {} }`) across both Claude-to-Gemini proxy routes (`/v1/messages`) and Gemini direct routes (`/v1beta/*`), maps Claude Code's `WebSearch` tool (`websearch` / `web_search`) to Gemini `googleSearch`, and appends deduplicated grounding source citations to Claude responses when web search is triggered.

**Architecture:** Extend `RuntimeConfig`, `DefaultConfigFile`, `Env`, `config/defaultConfig.json`, and `ConfigManager` with `enableGoogleSearchGrounding: boolean` (default `false`). Update `convertClaudeToGeminiRequest` (`src/services/geminiProxyConverter.ts`), `src/routes/claudeDirectRoutes.ts`, and `preprocessGeminiDirectRequest` (`src/services/directPreprocessor.ts`) to inject `{ googleSearch: {} }` when enabled (excluding `:countTokens` requests) and recognize `websearch` tool names. Add `formatGroundingSourcesMarkdown` in `src/services/geminiProxyConverter.ts` to append deduplicated markdown source links from `candidate.groundingMetadata.groundingChunks` to Claude streaming (`createGeminiToClaudeSseTransformStream`) and non-streaming (`convertGeminiToClaudeResponse`) text blocks. Add the toggle switch in `ui/src/components/ConfigModal.tsx` under the Instructions & Tools tab with full snapshot/dirty-state tracking and i18n keys.

**Tech Stack:** Cloudflare Workers, Hono, TypeScript, React 18, Tailwind CSS, Vitest.

**Spec:** Approved in-chat design (Option A: `enableGoogleSearchGrounding` defaults to `false`, configurable in `ConfigModal.tsx`, injects `{ googleSearch: {} }` on Gemini requests, and appends markdown source links to Claude responses when search grounding chunks are returned).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new functions, interfaces, or component props.
- **Default Off**: `enableGoogleSearchGrounding` must default to `false` in `config/defaultConfig.json` and `ConfigManager` so existing behavior is unchanged unless explicitly enabled.
- **CountTokens Exclusion**: Never inject `tools: [{ googleSearch: {} }]` into `:countTokens` or `/v1/messages/count_tokens` requests.
- **Tool Coexistence**: In `convertClaudeToGeminiRequest`, when `enableGoogleSearchGrounding: true` (or when a `websearch` / `web_search` tool is present in `claudeReq.tools`), `{ googleSearch: {} }` is added to `serverTools` and `toolConfig.includeServerSideToolInvocations` is set to `true` so client `functionDeclarations` and server-side `googleSearch` coexist cleanly.
- **No Citation Injection on `tool_use` Turns**: In `convertGeminiToClaudeResponse` and `createGeminiToClaudeSseTransformStream`, only append the markdown grounding sources footer when `groundingChunks` has valid web URIs and the turn did not emit a client `tool_use` (`!hasToolUse`).

## Review Focus

1. **Claude Code `WebSearch` Tool Name Matching**: When Claude Code sends `{ name: 'WebSearch', input_schema: ... }` in `claudeReq.tools`, `convertClaudeToGeminiRequest` must match `toolName === 'websearch'` (in addition to `web_search*`), convert it to `{ googleSearch: {} }` in `serverTools`, and NOT include `WebSearch` inside `functionDeclarations`.
2. **Global Flag Auto-Injection Without Client Tools**: When `claudeReq.tools` is undefined or has only client tools (like `Bash`, `Read`) and `options.enableGoogleSearchGrounding` is `true`, `convertClaudeToGeminiRequest` must include `{ googleSearch: {} }` in `tools` and set `toolConfig.includeServerSideToolInvocations = true`.
3. **Gemini Direct Route Auto-Injection & Deduplication**: When `config.enableGoogleSearchGrounding` is `true` in `preprocessGeminiDirectRequest`, `{ googleSearch: {} }` is added to `modifiedBody.tools` for `:generateContent` and `:streamGenerateContent` without duplicating if `{ googleSearch: {} }` or `{ google_search: {} }` is already present, and is NOT added for `:countTokens`.
4. **Deduplicated Markdown Grounding Citations in Claude Responses**: When Gemini returns `groundingMetadata.groundingChunks` across one or more SSE chunks (or in a non-streaming response), `formatGroundingSourcesMarkdown` deduplicates by `web.uri` and appends `\n\n---\n🔍 **Sources**: [Title](https://...)` once at the end of the text response.
5. **`ConfigModal.tsx` Dirty State & Persistence**: Toggling `enableGoogleSearchGrounding` in `ConfigModal.tsx` must mark `tabDirtyMap.instructions = true`, increment `dirtyCount`, revert on `handleRevertChanges`, and persist `enableGoogleSearchGrounding` in `POST /api/admin/config`.

---

### Task 1: Add `enableGoogleSearchGrounding` to `RuntimeConfig` & `ConfigManager`

**Files:**
- Modify: `src/types/index.ts:130-197`
- Modify: `config/defaultConfig.json:1-12`
- Modify: `src/config/configManager.ts:415-565`
- Modify: `tests/configManager.test.ts`

**Interfaces:**
- Produces:
  - `RuntimeConfig.enableGoogleSearchGrounding: boolean`
  - `DefaultConfigFile.enableGoogleSearchGrounding?: boolean`
  - `Env.ENABLE_GOOGLE_SEARCH_GROUNDING?: string`

- [x] **Step 1: Write the failing test in `tests/configManager.test.ts`**

Add a test in `tests/configManager.test.ts` verifying that `enableGoogleSearchGrounding` defaults to `false`, respects `env.ENABLE_GOOGLE_SEARCH_GROUNDING = 'true'`, and persists updates via `configManager.updateConfig`:

```typescript
  it('resolves enableGoogleSearchGrounding from defaults, env, and KV updates', async () => {
    configManager.resetMemoryCache();
    const defaultCfg = await configManager.getConfig({});
    expect(defaultCfg.enableGoogleSearchGrounding).toBe(false);

    configManager.resetMemoryCache();
    const envCfg = await configManager.getConfig({
      ENABLE_GOOGLE_SEARCH_GROUNDING: 'true',
    });
    expect(envCfg.enableGoogleSearchGrounding).toBe(true);

    const updated = await configManager.updateConfig(
      {},
      { enableGoogleSearchGrounding: true }
    );
    expect(updated.enableGoogleSearchGrounding).toBe(true);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/configManager.test.ts`
Expected: FAIL (`defaultCfg.enableGoogleSearchGrounding` is `undefined`)

- [x] **Step 3: Implement `enableGoogleSearchGrounding` in `src/types/index.ts`, `config/defaultConfig.json`, and `src/config/configManager.ts`**

1. In `src/types/index.ts`:
   - Add `enableGoogleSearchGrounding: boolean;` to `RuntimeConfig` (and `enableGoogleSearchGrounding?: boolean;` to `DefaultConfigFile`).
   - Add `ENABLE_GOOGLE_SEARCH_GROUNDING?: string;` to `Env`.
   - Add `groundingMetadata?: { webSearchQueries?: string[]; groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };` to `GeminiCandidate`.
2. In `config/defaultConfig.json`:
   - Add `"enableGoogleSearchGrounding": false,` after `"stripSystemFingerprints": true,`.
3. In `src/config/configManager.ts`:
   - In `loadConfig`:
     ```typescript
     const defaultEnableSearchGrounding =
       defaultConfigJson.enableGoogleSearchGrounding !== undefined
         ? Boolean(defaultConfigJson.enableGoogleSearchGrounding)
         : false;
     const enableGoogleSearchGrounding =
       overrides.enableGoogleSearchGrounding !== undefined
         ? Boolean(overrides.enableGoogleSearchGrounding)
         : env?.ENABLE_GOOGLE_SEARCH_GROUNDING !== undefined
           ? env.ENABLE_GOOGLE_SEARCH_GROUNDING === 'true'
           : defaultEnableSearchGrounding;
     ```
   - Include `enableGoogleSearchGrounding` in `resolved: RuntimeConfig`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/configManager.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/types/index.ts config/defaultConfig.json src/config/configManager.ts tests/configManager.test.ts
git commit -m "feat(config): add enableGoogleSearchGrounding option to RuntimeConfig and ConfigManager"
```

---

### Task 2: Support Global `googleSearch` Injection & Grounding Citations in `geminiProxyConverter` & `directPreprocessor`

**Files:**
- Modify: `src/services/geminiProxyConverter.ts:645-655,805-835,900-960,1023-1113,1195-1485`
- Modify: `src/routes/claudeDirectRoutes.ts:134-139`
- Modify: `src/services/directPreprocessor.ts:1018-1095`
- Modify: `tests/geminiProxyConverter.test.ts`
- Modify: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Produces (in `src/services/geminiProxyConverter.ts`):
  - `export function formatGroundingSourcesMarkdown(groundingMetadata: unknown): string`
  - `convertClaudeToGeminiRequest(claudeReq: ClaudeRequest, options?: { isHighEffort?: boolean; skipTools?: boolean; enableGoogleSearchGrounding?: boolean }): GeminiGenerateContentRequest`

- [x] **Step 1: Write the failing unit tests in `tests/geminiProxyConverter.test.ts` and `tests/directPreprocessor.test.ts`**

In `tests/geminiProxyConverter.test.ts`:
```typescript
    it('recognizes Claude Code WebSearch tool name and injects googleSearch when enableGoogleSearchGrounding is true', () => {
      const reqWithCamelWebSearch: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Search latest Hono release' }],
        tools: [
          { name: 'Bash', input_schema: { type: 'object', properties: { command: { type: 'string' } } } },
          { name: 'WebSearch', input_schema: { type: 'object', properties: { query: { type: 'string' } } } },
        ],
      };

      const gemReq1 = convertClaudeToGeminiRequest(reqWithCamelWebSearch);
      const fnDecls1 = gemReq1.tools?.[0]?.functionDeclarations;
      expect(fnDecls1?.map((d) => d.name)).toEqual(['Bash']);
      expect(gemReq1.tools).toContainEqual({ googleSearch: {} });
      expect(gemReq1.toolConfig?.includeServerSideToolInvocations).toBe(true);

      const reqWithoutSearchTool: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'What is the weather today?' }],
      };
      const gemReq2 = convertClaudeToGeminiRequest(reqWithoutSearchTool, {
        enableGoogleSearchGrounding: true,
      });
      expect(gemReq2.tools).toEqual([{ googleSearch: {} }]);
      expect(gemReq2.toolConfig?.includeServerSideToolInvocations).toBe(true);
    });

    it('appends deduplicated grounding sources markdown in non-streaming and streaming Claude responses', async () => {
      const geminiRes = {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Cloudflare Workers supports Hono.' }],
            },
            finishReason: 'STOP',
            groundingMetadata: {
              webSearchQueries: ['cloudflare workers hono'],
              groundingChunks: [
                { web: { title: 'Hono Docs', uri: 'https://hono.dev/docs' } },
                { web: { title: 'Duplicate Hono Docs', uri: 'https://hono.dev/docs' } },
                { web: { title: 'Cloudflare Docs', uri: 'https://developers.cloudflare.com/workers' } },
              ],
            },
          },
        ],
      };

      const claudeRes = convertGeminiToClaudeResponse(geminiRes, 'gemini-2.5-pro');
      expect(claudeRes.content[0]).toEqual({
        type: 'text',
        text:
          'Cloudflare Workers supports Hono.\n\n---\n🔍 **Sources**: [Hono Docs](https://hono.dev/docs) · [Cloudflare Docs](https://developers.cloudflare.com/workers)',
      });

      const sseChunk = `data: ${JSON.stringify(geminiRes)}\n\n`;
      const encoder = new TextEncoder();
      const rawStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(sseChunk));
          controller.close();
        },
      });
      const transformed = rawStream.pipeThrough(
        createGeminiToClaudeSseTransformStream('gemini-2.5-pro')
      );
      const events = (await parseSseStreamToEvents(transformed)) as Array<{
        type: string;
        delta?: { type: string; text?: string };
      }>;
      const textDeltas = events
        .filter((e) => e.type === 'content_block_delta' && e.delta?.type === 'text_delta')
        .map((e) => e.delta?.text || '')
        .join('');
      expect(textDeltas).toContain('Cloudflare Workers supports Hono.');
      expect(textDeltas).toContain('[Hono Docs](https://hono.dev/docs)');
      expect(textDeltas).toContain('[Cloudflare Docs](https://developers.cloudflare.com/workers)');
    });
```

In `tests/directPreprocessor.test.ts`:
```typescript
  it('injects { googleSearch: {} } in preprocessGeminiDirectRequest when enableGoogleSearchGrounding is true (except countTokens)', () => {
    const config = {
      ...baseConfig,
      enableGoogleSearchGrounding: true,
    };

    const genRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] },
      config
    );
    expect(genRes.modifiedBody.tools).toEqual([{ googleSearch: {} }]);

    // Does not duplicate if googleSearch is already present
    const existingRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:streamGenerateContent',
      {
        contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
        tools: [{ googleSearch: {} }],
      },
      config
    );
    expect(existingRes.modifiedBody.tools).toEqual([{ googleSearch: {} }]);

    // Does not inject on :countTokens
    const countRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:countTokens',
      { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] },
      config
    );
    expect(countRes.modifiedBody.tools).toBeUndefined();
  });
```

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts`
Expected: FAIL

- [x] **Step 3: Implement `googleSearch` injection and grounding citation formatting**

1. In `src/services/geminiProxyConverter.ts`:
   - Add `export function formatGroundingSourcesMarkdown(groundingMetadata: unknown): string`:
     - Extract `groundingChunks` array from `groundingMetadata`.
     - Collect unique `{ uri, title }` entries where `typeof web?.uri === 'string' && web.uri.trim().length > 0` (deduplicating by trimmed `uri`, falling back to hostname or URI if `title` is empty).
     - If empty, return `''`.
     - Return `\n\n---\n🔍 **Sources**: ${links.map((l) => `[${l.title}](${l.uri})`).join(' · ')}`.
   - In `convertClaudeToGeminiRequest`:
     - Expand `options` type to `{ isHighEffort?: boolean; skipTools?: boolean; enableGoogleSearchGrounding?: boolean }`.
     - In the `claudeReq.tools` loop, match `toolName === 'websearch'` or `toolType === 'websearch'` in addition to `toolType.startsWith('web_search') || toolName.startsWith('web_search') || toolType.startsWith('image_search') || toolName.startsWith('image_search')`.
     - After the loop, if `!options?.skipTools && options?.enableGoogleSearchGrounding`:
       ```typescript
       if (!serverTools.some((st) => st.googleSearch)) {
         serverTools.push({ googleSearch: {} });
       }
       hasServerTools = true;
       ```
   - In `convertGeminiToClaudeResponse`:
     - If `!hasToolUse`, call `const sourcesMd = formatGroundingSourcesMarkdown(candidate?.groundingMetadata);`.
     - If `sourcesMd`, append `sourcesMd` to the last `{ type: 'text' }` block in `content` (or push a new `{ type: 'text', text: sourcesMd.trimStart() }` block if no text block exists).
   - In `createGeminiToClaudeSseTransformStream`:
     - Track `const collectedGroundingChunks: Array<{ web?: { uri?: string; title?: string } }> = [];` across SSE chunks in `processLine` (`if (Array.isArray(candidate?.groundingMetadata?.groundingChunks)) { collectedGroundingChunks.push(...candidate.groundingMetadata.groundingChunks); }`).
     - In `flush(controller)`, before `closeCurrentBlock(controller)`, if `!hasToolUse && collectedGroundingChunks.length > 0`:
       - Compute `const sourcesMd = formatGroundingSourcesMarkdown({ groundingChunks: collectedGroundingChunks });`.
       - If `sourcesMd`:
         - If `currentBlockType !== 'text'`, close current block, increment `currentBlockIndex`, set `currentBlockType = 'text'`, and emit `content_block_start` for `text`.
         - Emit `content_block_delta` with `text_delta: sourcesMd`.
2. In `src/routes/claudeDirectRoutes.ts:135`:
   - Pass `enableGoogleSearchGrounding: config.enableGoogleSearchGrounding` to `geminiProxyConverter.convertClaudeToGeminiRequest(directRequest, { isHighEffort: directRequest.output_config?.effort === 'high', enableGoogleSearchGrounding: config.enableGoogleSearchGrounding })`.
3. In `src/services/directPreprocessor.ts`:
   - At the end of `preprocessGeminiDirectRequest` (after step 3 tool cleaning), if `config.enableGoogleSearchGrounding && !rest.startsWith(':countTokens')`:
     - Ensure `modifiedBody.tools` is an array and if no entry has `googleSearch` or `google_search`, push `{ googleSearch: {} }`.

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts src/routes/claudeDirectRoutes.ts src/services/directPreprocessor.ts tests/geminiProxyConverter.test.ts tests/directPreprocessor.test.ts
git commit -m "feat(proxy): support global googleSearch injection and Claude grounding citations"
```

---

### Task 3: Add Global Search Grounding Switch in `ConfigModal.tsx`

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:608-615`
- Modify: `ui/src/i18n/locales/en.ts:608-615`
- Modify: `ui/src/components/ConfigModal.tsx`
- Modify: `tests/configModalHelpers.test.ts`

**Interfaces:**
- Consumes: `enableGoogleSearchGrounding: boolean` from `/api/admin/status` (`data.config.enableGoogleSearchGrounding`)
- Produces:
  - Toggle switch `data-testid="config-enable-google-search-switch"` in `ConfigModal.tsx`
  - Persists `enableGoogleSearchGrounding` in `POST /api/admin/config`

- [x] **Step 1: Write the failing test in `tests/configModalHelpers.test.ts`**

Read `tests/configModalHelpers.test.ts` and add a test verifying that `ConfigModal.tsx` and locale files wire `enableGoogleSearchGrounding` and `data-testid="config-enable-google-search-switch"`:

```typescript
  it('wires enableGoogleSearchGrounding state, dirty check, save payload, and switch in ConfigModal.tsx', () => {
    const modalPath = path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx');
    const zhPath = path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts');
    const enPath = path.resolve(__dirname, '../ui/src/i18n/locales/en.ts');

    const modalCode = fs.readFileSync(modalPath, 'utf-8');
    const zhCode = fs.readFileSync(zhPath, 'utf-8');
    expect(modalCode).toContain('enableGoogleSearchGrounding');
    expect(modalCode).toContain('data-testid="config-enable-google-search-switch"');
    expect(zhCode).toContain('enableGoogleSearchTitle');
    expect(fs.readFileSync(enPath, 'utf-8')).toContain('enableGoogleSearchTitle');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/configModalHelpers.test.ts`
Expected: FAIL

- [x] **Step 3: Add i18n keys and `enableGoogleSearchGrounding` switch to `ConfigModal.tsx`**

1. In `ui/src/i18n/locales/zh.ts` under `config`:
   ```typescript
   enableGoogleSearchTitle: '启用 Gemini Google 联网搜索 (Search Grounding)',
   enableGoogleSearchDesc: '开启后自动为 Gemini 请求注入原生 googleSearch 工具，支持 Claude Code 与客户端实时联网检索并附带来源链接。',
   ```
2. In `ui/src/i18n/locales/en.ts` under `config`:
   ```typescript
   enableGoogleSearchTitle: 'Enable Gemini Google Search Grounding',
   enableGoogleSearchDesc: 'Automatically inject the native googleSearch tool into Gemini requests for real-time web grounding and source citations.',
   ```
3. In `ui/src/components/ConfigModal.tsx`:
   - Add `enableGoogleSearchGrounding: boolean;` to `ConfigSnapshot`.
   - Add `const [enableGoogleSearchGrounding, setEnableGoogleSearchGrounding] = useState<boolean>(false);`.
   - Load `Boolean(data.config.enableGoogleSearchGrounding)` in `fetchConfig` and store in `initialConfigRef.current`.
   - Include `enableGoogleSearchGrounding: Boolean(enableGoogleSearchGrounding)` in `handleSave` body and updated `initialConfigRef.current`.
   - Restore `setEnableGoogleSearchGrounding(Boolean(snap.enableGoogleSearchGrounding))` in `handleRevertChanges`.
   - Include `if (enableGoogleSearchGrounding !== snap.enableGoogleSearchGrounding) { count++; instructionsDirty = true; }` and dependency in `useMemo` for `isDirty`.
   - Render the switch row in the `instructions` tab right below `stripSystemFingerprints` with `data-testid="config-enable-google-search-switch"`.

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all test suites pass, zero TypeScript/Prettier errors, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/ConfigModal.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/configModalHelpers.test.ts
git commit -m "feat(ui): add global Gemini Google Search Grounding switch in ConfigModal"
```
