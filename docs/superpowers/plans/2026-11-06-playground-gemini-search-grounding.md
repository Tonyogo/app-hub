# AI Playground: Gemini Google Search Grounding & Protocol Unification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the legacy Anthropic Claude protocol from AI Chat Workbench (`PlaygroundView`), unifying all conversation interactions strictly on Google Gemini (`/v1beta`), and add native Google Search Grounding (`tools: [{ googleSearch: {} }]`) with sources citations display.

**Architecture:** In `ui/src/utils/playgroundChatHelper.ts`, remove Claude request serialization, lock `PlaygroundProtocol` to `'gemini'`, add `searchEnabled: boolean` to `PlaygroundRunSettings`, and extract `groundingMetadata` from stream/non-stream responses into `PlaygroundChatTurn`. In `ui/src/components/PlaygroundView.tsx`, remove protocol toggle controls and protocol locking, add composer and drawer Google Search toggles, and render collapsible search queries and grounding source links in assistant response cards.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Lucide React icons, Vitest.

**Spec:** Approved in-chat design (unify on Gemini protocol, support Google Search Grounding with search queries & source citations).

## Global Constraints

- **Strict Protocol Unification**: PlaygroundView must strictly communicate with Gemini endpoints (`/v1beta/models/${model}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`). No Claude `/v1/messages` code paths shall remain in `PlaygroundView`.
- **Search Tool Format**: When `searchEnabled` is true, the request payload must inject `tools: [{ googleSearch: {} }]`.
- **Grounding Metadata Retention**: `groundingMetadata` (including `webSearchQueries` and `groundingChunks`) from Gemini responses must be preserved on the assistant turn and displayed cleanly.
- **Backward Compatibility for Saved Sessions**: When loading existing browser sessions from `localStorage`, any session with legacy `protocol: 'claude'` must be normalized to `'gemini'`.
- **TypeScript Strictness**: Zero `any` in new functions, interfaces, or props.

## Review Focus

1. **Google Search Tool Injection**: When `searchEnabled` is enabled, `buildPlaygroundRequest` must produce `body.tools = [{ googleSearch: {} }]`; when disabled, `body.tools` must remain undefined.
2. **Grounding Metadata Extraction in SSE Streams**: In streaming SSE mode, when chunks include `candidate.groundingMetadata`, `extractSseDataDelta` must capture the metadata so `PlaygroundView` stores it on the assistant turn.
3. **Grounding Metadata Extraction in Non-Streaming Mode**: In non-streaming mode, `extractNonStreamResult` must capture `candidate.groundingMetadata` alongside text and usage tokens.
4. **Clean Removal of Protocol Switching UI**: The empty-state canvas protocol pill toggle, the header protocol badge & lock icon, and the settings sidebar protocol section must be removed without leaving layout gaps or orphan styles.
5. **Citations UI Accessibility & Safety**: Grounding link anchors must use `rel="noopener noreferrer"` and `target="_blank"`, with fallback to the URI when the page title is missing.

---

### Task 1: Unify Protocol & Support Grounding in `playgroundChatHelper.ts`

**Files:**
- Modify: `ui/src/utils/playgroundChatHelper.ts`
- Modify: `tests/playgroundChatHelper.test.ts`

**Interfaces:**
- Produces:
  - `export interface GroundingChunk { web?: { uri?: string; title?: string; }; }`
  - `export interface GroundingMetadata { webSearchQueries?: string[]; groundingChunks?: GroundingChunk[]; searchEntryPoint?: { renderedContent?: string; }; }`
  - `PlaygroundRunSettings` updated with `searchEnabled: boolean` (protocol removed or fixed to `'gemini'`)
  - `PlaygroundChatTurn` updated with `groundingMetadata?: GroundingMetadata`
  - `extractSseDataDelta` and `extractNonStreamResult` returning `groundingMetadata?: GroundingMetadata`

- [x] **Step 1: Write the failing tests in `tests/playgroundChatHelper.test.ts`**

Update `tests/playgroundChatHelper.test.ts` to replace Claude protocol assertions with Gemini search grounding tests:

```typescript
  it('injects tools: [{ googleSearch: {} }] when searchEnabled is true', () => {
    const turns: PlaygroundChatTurn[] = [
      { id: '1', role: 'user', content: 'What happened in tech today?', timestamp: 1 },
    ];
    const settings: PlaygroundRunSettings = {
      model: 'gemini-2.5-pro',
      temperature: 0.7,
      maxTokens: 4096,
      stream: true,
      thinkingEnabled: false,
      searchEnabled: true,
      systemInstruction: '',
      apiKey: '',
      adminKey: 'secret',
    };

    const req = buildPlaygroundRequest(turns, settings);
    expect(req.url).toContain('/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse');
    expect(req.body.tools).toEqual([{ googleSearch: {} }]);
  });

  it('extracts groundingMetadata from Gemini streaming SSE and non-streaming responses', () => {
    const sseChunk = JSON.stringify({
      candidates: [
        {
          content: { parts: [{ text: 'Here is the latest news.' }] },
          groundingMetadata: {
            webSearchQueries: ['latest tech news 2026'],
            groundingChunks: [
              { web: { title: 'TechCrunch News', uri: 'https://techcrunch.com/article' } },
            ],
          },
        },
      ],
    });

    const sseResult = extractSseDataDelta(sseChunk);
    expect(sseResult.textDelta).toBe('Here is the latest news.');
    expect(sseResult.groundingMetadata?.webSearchQueries).toEqual(['latest tech news 2026']);
    expect(sseResult.groundingMetadata?.groundingChunks?.[0]?.web?.title).toBe('TechCrunch News');

    const nonStreamResult = extractNonStreamResult({
      candidates: [
        {
          content: { parts: [{ text: 'Full article text' }] },
          groundingMetadata: {
            webSearchQueries: ['gemini updates'],
          },
        },
      ],
    });
    expect(nonStreamResult.text).toBe('Full article text');
    expect(nonStreamResult.groundingMetadata?.webSearchQueries).toEqual(['gemini updates']);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: FAIL (`searchEnabled` not on settings, `groundingMetadata` undefined)

- [x] **Step 3: Update `ui/src/utils/playgroundChatHelper.ts`**

In `ui/src/utils/playgroundChatHelper.ts`:
1. Define and export `GroundingChunk` and `GroundingMetadata`.
2. Add `groundingMetadata?: GroundingMetadata` to `PlaygroundChatTurn`.
3. Set `export type PlaygroundProtocol = 'gemini';` and remove `'claude'`.
4. In `PlaygroundRunSettings`, add `searchEnabled: boolean` and remove `protocol?: PlaygroundProtocol`.
5. In `buildPlaygroundRequest`:
   - Route solely to `/v1beta/models/${model}:${settings.stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`.
   - If `settings.searchEnabled`, set `body.tools = [{ googleSearch: {} }]`.
   - Remove Claude `/v1/messages` formatting code.
6. In `extractSseDataDelta`:
   - Parse `candidate?.groundingMetadata` and return it alongside `textDelta`, `thinkingDelta`, etc.
   - Remove Claude `content_block_delta` handling.
7. In `extractNonStreamResult`:
   - Parse `candidate?.groundingMetadata` and return it.
8. In `loadPlaygroundSessionsFromStorage`:
   - Ensure loaded sessions normalize `protocol` to `'gemini'` and set `searchEnabled: Boolean(item.searchEnabled)`.
9. `isPlaygroundProtocolLocked`: return `false` (no protocol locking needed).

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/playgroundChatHelper.ts tests/playgroundChatHelper.test.ts
git commit -m "feat(ui): unify Playground on Gemini protocol and add Google Search Grounding serialization"
```

---

### Task 2: Update UI, Search Toggles & Grounding Sources in `PlaygroundView.tsx`

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `ui/src/components/PlaygroundView.tsx`

**Interfaces:**
- Consumes:
  - `GroundingMetadata`, `searchEnabled` from `playgroundChatHelper.ts`
- Produces:
  - Composer `Search` toggle button with icon
  - Run Settings drawer `Google Search Grounding` toggle
  - Assistant message turn `Grounding Sources` disclosure

- [x] **Step 1: Add localized strings in `zh.ts` and `en.ts`**

In `ui/src/i18n/locales/zh.ts` under `playground`:
```typescript
    searchGrounding: 'Google 搜索联网',
    searchGroundingDesc: '启用 Google Search 获取实时网络信息与参考来源',
    searchSources: '参考来源',
    searchQueries: '搜索关键词',
    searchToggle: '联网搜索',
```

In `ui/src/i18n/locales/en.ts` under `playground`:
```typescript
    searchGrounding: 'Google Search Grounding',
    searchGroundingDesc: 'Enable Google Search for real-time web citations and sources',
    searchSources: 'Sources',
    searchQueries: 'Search Queries',
    searchToggle: 'Search',
```

- [x] **Step 2: Update `PlaygroundView.tsx` State and Handlers**

1. Replace `protocol` state with `searchEnabled`:
   - `const [searchEnabled, setSearchEnabled] = useState<boolean>(Boolean(firstSession.searchEnabled));`
   - Remove `setProtocol` calls across session switching and initializers.
2. In `currentRunSettings`:
   - Pass `searchEnabled` instead of `protocol`.
3. In `handleSend`:
   - When extracting chunks in streaming and non-streaming responses, save `groundingMetadata` onto the assistant turn.

- [x] **Step 3: Remove Protocol Switchers & Add Search Toggles in `PlaygroundView.tsx`**

1. **Empty State Canvas**:
   - Remove the `Gemini /v1beta` vs `Claude /v1` button group (`protocol === 'gemini' ...`).
2. **Top Header Bar**:
   - Remove the `Claude / Gemini` badge and `protocolLocked` lock icon from the model pill button.
3. **Run Settings Drawer**:
   - Remove the `API Protocol` section.
   - Add a `Google Search Grounding` toggle switch card matching the `Thinking` / `Stream` style:
     - Globe icon (`Globe` from `lucide-react`)
     - Title: `t('playground.searchGrounding', 'Google Search Grounding')`
     - Description: `t('playground.searchGroundingDesc')`
     - Switch input bound to `searchEnabled` / `setSearchEnabled`.
4. **Composer Bottom Bar**:
   - Next to the `Thinking` button, add a `Search` toggle button:
     ```tsx
     <button
       type="button"
       onClick={() => setSearchEnabled(!searchEnabled)}
       className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-all cursor-pointer shrink-0 ${
         searchEnabled
           ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30 shadow-2xs'
           : 'bg-black/[0.03] dark:bg-white/[0.04] text-[var(--text-muted)] hover:text-[var(--text-secondary)] border-[var(--border-subtle)]'
       }`}
       title={t('playground.searchGroundingDesc')}
     >
       <Globe className={`w-3 h-3 shrink-0 ${searchEnabled ? 'text-blue-500' : 'text-slate-400'}`} />
       <span>{t('playground.searchToggle', 'Search')}</span>
     </button>
     ```
5. **Assistant Turn Grounding Sources Disclosure**:
   - In assistant turns (`!isUser`), if `turn.groundingMetadata?.groundingChunks?.length || turn.groundingMetadata?.webSearchQueries?.length`:
     - Render a collapsible card or disclosure at the bottom of the turn:
       - Header: `🔍 ${t('playground.searchSources', 'Sources')} (${chunks.length})`
       - When expanded:
         - Badges for `turn.groundingMetadata.webSearchQueries`
         - Link chips for each `chunk.web` with title, hostname, and `ExternalLink` icon (`target="_blank" rel="noopener noreferrer"`).

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (0 type errors, 0 format errors, all unit tests pass, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/PlaygroundView.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "feat(ui): add Google Search Grounding toggle and sources display in PlaygroundView"
```
