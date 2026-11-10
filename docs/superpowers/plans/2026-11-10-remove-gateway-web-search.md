# Remove Gateway Web Search Grounding & Config Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the gateway-level Google Search Grounding configuration (`enableGoogleSearchGrounding` / `ENABLE_GOOGLE_SEARCH_GROUNDING`), the proxy converter's web search tool mapping (`{ googleSearch: {} }`) and grounding sources markdown appending (`formatGroundingSourcesMarkdown`), and the system settings UI toggle (`ConfigModal.tsx`), while keeping the Playground's standalone manual Google Search toggle intact.

**Architecture:** Cleanly strip `enableGoogleSearchGrounding` and `ENABLE_GOOGLE_SEARCH_GROUNDING` from `config/defaultConfig.json`, `src/types/index.ts`, `src/config/configManager.ts`, `src/node/env.ts`, and `src/routes/claudeDirectRoutes.ts`. In `src/services/geminiProxyConverter.ts`, remove `formatGroundingSourcesMarkdown`, the `web_search` / `googleSearch` server-side tool injection branches, and the streaming/non-streaming `groundingMetadata` sources markdown suffix. In `ui/src/components/ConfigModal.tsx` and `zh.ts`/`en.ts`, remove the Google Search Grounding switch and its locale keys.

**Tech Stack:** TypeScript 5.6, React 18, Vitest.

**Spec:** Approved in-chat design (Option B: Remove Modules 1 + 2 while preserving Playground's standalone search toggle).

## Global Constraints

- Never introduce `any` in any new or modified code.
- Keep `ui/src/components/PlaygroundView.tsx`, `ui/src/utils/playgroundChatHelper.ts`, and `tests/playgroundChatHelper.test.ts` untouched so the Playground's standalone Google Search test toggle continues to work.
- Preserve other Gemini proxy server tools (`code_execution` -> `{ codeExecution: {} }`, `web_fetch` / `url_context` -> `{ urlContext: {} }`, `google_maps` -> `{ googleMaps: {} }`) in `src/services/geminiProxyConverter.ts`.

## Review Focus

1. **`convertClaudeToGeminiRequest` options signature**: Remove `enableGoogleSearchGrounding?: boolean` from `convertClaudeToGeminiRequest(claudeReq, options)` in `src/services/geminiProxyConverter.ts` and its call site in `src/routes/claudeDirectRoutes.ts`.
2. **Server-side tool mapping in `convertClaudeToGeminiRequest`**: Remove the `websearch` / `web_search` / `image_search` / `googlesearch` / `google_search` branch (lines 853–870) and the `if (!options?.skipTools && options?.enableGoogleSearchGrounding)` block (lines 948–953) in `src/services/geminiProxyConverter.ts`.
3. **Response grounding markdown removal**: Remove `formatGroundingSourcesMarkdown` (lines 647–684 and from `geminiProxyConverter` export object), its call in `convertGeminiToClaudeResponse` (lines 1139–1149), and `collectedGroundingChunks` in `createGeminiToClaudeSseTransformStream` (lines 1272, 1341–1351, 1540–1567).
4. **UI `ConfigModal.tsx` state & dirty check**: Remove `enableGoogleSearchGrounding` from `ConfigSnapshot`, `useState`, `useEffect` initial load, `handleSave`, `handleDiscardChanges`, `useMemo` dirty check, and the `data-testid="config-enable-google-search-switch"` JSX block.

---

## File Structure

- **Modify:**
  - `config/defaultConfig.json` — remove `"enableGoogleSearchGrounding": false`.
  - `src/types/index.ts` — remove `enableGoogleSearchGrounding` from `RuntimeConfig` and `DefaultConfigFile`, and `ENABLE_GOOGLE_SEARCH_GROUNDING` from `Env`.
  - `src/config/configManager.ts` — remove `defaultEnableSearchGrounding` and `enableGoogleSearchGrounding` resolution.
  - `src/node/env.ts` — remove `ENABLE_GOOGLE_SEARCH_GROUNDING` assignment.
  - `src/routes/claudeDirectRoutes.ts` — remove `enableGoogleSearchGrounding: config.enableGoogleSearchGrounding` from `convertClaudeToGeminiRequest` call.
  - `src/services/geminiProxyConverter.ts` — remove `formatGroundingSourcesMarkdown`, `enableGoogleSearchGrounding` option, `web_search`/`googleSearch` tool mapping, and `groundingMetadata` sources appending in non-streaming and streaming responses.
  - `ui/src/components/ConfigModal.tsx` — remove `enableGoogleSearchGrounding` state, snapshot tracking, save payload property, and switch JSX.
  - `ui/src/i18n/locales/zh.ts` — remove `enableGoogleSearchTitle` and `enableGoogleSearchDesc`.
  - `ui/src/i18n/locales/en.ts` — remove `enableGoogleSearchTitle` and `enableGoogleSearchDesc`.
- **Test:**
  - `tests/configManager.test.ts` — remove `enableGoogleSearchGrounding` assertions and test case.
  - `tests/directPreprocessor.test.ts` — remove `ENABLE_GOOGLE_SEARCH_GROUNDING` from test env fixtures.
  - `tests/geminiProxyConverter.test.ts` — remove `web_search_20250305` / `enableGoogleSearchGrounding` / `formatGroundingSourcesMarkdown` tests and assertions.
  - `tests/configModalHelpers.test.ts` — remove `wires enableGoogleSearchGrounding state...` test case.

---

### Task 1: Remove Backend Web Search Config & Proxy Converter Grounding Logic

**Files:**
- Modify: `config/defaultConfig.json`
- Modify: `src/types/index.ts`
- Modify: `src/config/configManager.ts`
- Modify: `src/node/env.ts`
- Modify: `src/routes/claudeDirectRoutes.ts`
- Modify: `src/services/geminiProxyConverter.ts`
- Test: `tests/configManager.test.ts`
- Test: `tests/directPreprocessor.test.ts`
- Test: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Consumes: `RuntimeConfig`, `DefaultConfigFile`, `Env` from `src/types/index.ts`
- Produces:
  - `RuntimeConfig`, `DefaultConfigFile`, and `Env` without `enableGoogleSearchGrounding` / `ENABLE_GOOGLE_SEARCH_GROUNDING`.
  - `convertClaudeToGeminiRequest(claudeReq: ClaudeRequest, options?: { isHighEffort?: boolean; skipTools?: boolean }): GeminiGenerateContentRequest` without `googleSearch` injection or `formatGroundingSourcesMarkdown`.

- [ ] **Step 1: Update backend tests in `tests/configManager.test.ts`, `tests/directPreprocessor.test.ts`, and `tests/geminiProxyConverter.test.ts`**

1. In `tests/configManager.test.ts`:
   - Remove `expect(cfg.enableGoogleSearchGrounding).toBe(defaultConfigJson.enableGoogleSearchGrounding);` (line 199).
   - Remove the `it('resolves enableGoogleSearchGrounding from defaults, env, and KV updates', ...)` test block (lines 207–220).
2. In `tests/directPreprocessor.test.ts`:
   - Remove `ENABLE_GOOGLE_SEARCH_GROUNDING` from the `configManager.getConfig(...)` calls in the two reference-preservation tests.
3. In `tests/geminiProxyConverter.test.ts`:
   - In the server tools test around line 510: remove `{ type: 'web_search_20250305', name: 'web_search' }` from `req.tools` and remove `expect(gemReq.tools).toContainEqual({ googleSearch: {} });` (keeping `code_execution_20250522` -> `{ codeExecution: {} }`).
   - Remove the two test blocks `'recognizes Claude Code WebSearch tool name and injects googleSearch when enableGoogleSearchGrounding is true'` and `'appends deduplicated grounding sources markdown in non-streaming and streaming Claude responses'` (lines 1052–1155).

- [ ] **Step 2: Remove `enableGoogleSearchGrounding` and grounding logic from backend files**

1. In `config/defaultConfig.json`: remove `"enableGoogleSearchGrounding": false,`.
2. In `src/types/index.ts`:
   - Remove `enableGoogleSearchGrounding: boolean;` from `RuntimeConfig`.
   - Remove `enableGoogleSearchGrounding?: boolean;` from `DefaultConfigFile`.
   - Remove `ENABLE_GOOGLE_SEARCH_GROUNDING?: string;` from `Env`.
3. In `src/config/configManager.ts`:
   - Remove `defaultEnableSearchGrounding` and `enableGoogleSearchGrounding` calculation in `loadConfig()` and remove `enableGoogleSearchGrounding` from the returned `resolved` object.
4. In `src/node/env.ts`:
   - Remove `ENABLE_GOOGLE_SEARCH_GROUNDING: mergedEnv.ENABLE_GOOGLE_SEARCH_GROUNDING,` from `createLocalEnv`.
5. In `src/routes/claudeDirectRoutes.ts`:
   - Remove `enableGoogleSearchGrounding: config.enableGoogleSearchGrounding,` from the `geminiProxyConverter.convertClaudeToGeminiRequest` call (around line 163).
6. In `src/services/geminiProxyConverter.ts`:
   - Delete `export function formatGroundingSourcesMarkdown(groundingMetadata: unknown): string` and remove `formatGroundingSourcesMarkdown` from `export const geminiProxyConverter`.
   - Remove `enableGoogleSearchGrounding?: boolean` from `convertClaudeToGeminiRequest`'s `options` parameter.
   - Remove the `websearch` / `web_search` / `image_search` / `googlesearch` / `google_search` server tool branch (lines 853–870) and the `if (!options?.skipTools && options?.enableGoogleSearchGrounding)` block (lines 948–953).
   - In `convertGeminiToClaudeResponse`: remove the `if (!hasToolUse) { const sourcesMd = formatGroundingSourcesMarkdown(...); ... }` block (lines 1139–1149).
   - In `createGeminiToClaudeSseTransformStream`: remove `collectedGroundingChunks`, the `candidate?.groundingMetadata` chunk collection (lines 1341–1351), and the `if (!hasToolUse && collectedGroundingChunks.length > 0)` block in `flush()` (lines 1540–1567).

- [ ] **Step 3: Run backend tests to verify they pass**

Run: `npx vitest run tests/configManager.test.ts tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add config/defaultConfig.json src/types/index.ts src/config/configManager.ts src/node/env.ts src/routes/claudeDirectRoutes.ts src/services/geminiProxyConverter.ts tests/configManager.test.ts tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts
git commit -m "refactor(proxy,config): remove gateway Google Search grounding config and proxy injection"
```

---

### Task 2: Remove Google Search Grounding Switch from `ConfigModal` & Locale Files

**Files:**
- Modify: `ui/src/components/ConfigModal.tsx`
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Test: `tests/configModalHelpers.test.ts`

**Interfaces:**
- Consumes: Updated `RuntimeConfig` from `/api/admin/status`
- Produces: Clean `ConfigModal.tsx` and locale dictionaries (`zh.ts`, `en.ts`) without `enableGoogleSearchGrounding` / `enableGoogleSearchTitle`.

- [ ] **Step 1: Update `tests/configModalHelpers.test.ts`**

Remove the `it('wires enableGoogleSearchGrounding state, dirty check, save payload, and switch in ConfigModal.tsx', ...)` test block (lines 52–63) from `tests/configModalHelpers.test.ts`.

- [ ] **Step 2: Remove `enableGoogleSearchGrounding` from `ui/src/components/ConfigModal.tsx` and locale files**

1. In `ui/src/components/ConfigModal.tsx`:
   - Remove `enableGoogleSearchGrounding: boolean;` from `ConfigSnapshot`.
   - Remove `const [enableGoogleSearchGrounding, setEnableGoogleSearchGrounding] = useState<boolean>(false);`.
   - Remove `setEnableGoogleSearchGrounding(...)` and `enableGoogleSearchGrounding` from `initialConfigRef.current` in the `useEffect` status loader.
   - Remove `enableGoogleSearchGrounding` from the `POST /api/admin/config` request body and `initialConfigRef.current` in `handleSave`.
   - Remove `setEnableGoogleSearchGrounding(Boolean(snap.enableGoogleSearchGrounding));` in `handleDiscardChanges`.
   - Remove the `if (enableGoogleSearchGrounding !== snap.enableGoogleSearchGrounding)` check and `enableGoogleSearchGrounding` dependency in the dirty-check `useMemo`.
   - Remove the `{/* Google Search Grounding switch row */}` JSX block (`data-testid="config-enable-google-search-switch"`).
2. In `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`:
   - Remove `enableGoogleSearchTitle` and `enableGoogleSearchDesc` from the `config` section (keep `playground.googleSearch` and `playground.googleSearchSource` intact).

- [ ] **Step 3: Format and run full verification pipeline**

Run: `npm run format && npm run check`
Expected: `typecheck` (both worker and UI) passes with 0 errors, `format:check` passes, and all 27 test suites pass.

- [ ] **Step 4: Commit**

```bash
git add ui/src/components/ConfigModal.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/configModalHelpers.test.ts
git commit -m "chore(ui): remove Google Search grounding switch from ConfigModal"
```
