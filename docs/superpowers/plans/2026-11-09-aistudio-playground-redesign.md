# AI Studio v3 Playground Workbench Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `app-hub`'s AI Chat Workbench (`PlaygroundView.tsx` and supporting helpers/components) to match the Google AI Studio v3 UI/UX architecture from `../AIStudio2API/web/src/playground/`.

**Architecture:** Extend `ui/src/utils/playgroundChatHelper.ts` with pure, unit-tested helpers for multi-language code generation (`curl`, `javascript`, `python`), sampling presets (`code`, `balanced`, `creative`), latest bold thought-heading extraction, session token totals, and turn scrollbar navigation items; upgrade `ThinkingBlock.tsx` to a two-stage `ThoughtChunk` panel with a collapsed latest-heading footer; and refactor `PlaygroundView.tsx` into the AI Studio v3 layout (clean `PlaygroundToolbar` with token badge and `⋯` menu, `RunSettings` with `ModelCard` + sliding `SystemInstructions` panel + collapsible `Tools`/`Advanced settings`, borderless hover-reveal `ChatTurn`s with inline editing and `ItemsScrollbar`, centered `1000px` `PromptBox` with inline-text attachments and removable active tool chips, and `GetCodeDialog`).

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide Icons, Vitest.

**Spec:** Approved in-chat bounded design (2026-11-09).

## Global Constraints

- Mobile Viewport Compatibility: Preserve all mobile keyboard and viewport invariants verified by `tests/mobileViewportHelper.test.ts`:
  - `PlaygroundView.tsx` must import `syncChatContainerScrollToBottom` and `syncMobileVisualViewport` from `../utils/mobileViewportHelper`.
  - Both the system instruction `<textarea>` (`placeholder={t('playground.systemInstructionsPlaceholder', ...)}`) and prompt `<textarea>` (`placeholder={t('playground.promptPlaceholder', ...)}`) must keep `text-base md:text-xs` in their `className` with `placeholder` appearing before `className`.
  - Prompt `<textarea>` must keep `onFocus={handlePromptFocus}` and `onBlur={handlePromptBlur}` before `placeholder={t('playground.promptPlaceholder', ...)}`.
  - Keep `composer-safe-bottom` on the bottom composer wrapper and `min-h-full flex flex-col justify-end` on the non-empty turns container.
- Discover Hub String Invariants: Preserve `t('playground.aiStudioTitle', 'AI Chat Workbench')` and `t('playground.aiStudioSubtitle', 'Interactive multi-turn chat and prototyping workbench')` in `PlaygroundView.tsx` as verified by `tests/discoverAppsStorage.test.ts`.
- Type Safety & Formatting: `npm run check` (`typecheck`, `format:check`, and `vitest`) must pass with zero errors and no new `any` types.

## Review Focus

1. `extractLatestThoughtHeading` must return the last `**Bold Heading**` line from multi-line markdown thinking text and return `''` when no bold heading exists.
2. `generatePlaygroundCodeSnippet` must append `draftPrompt` (or `'INSERT_INPUT_HERE'` when `draftPrompt` is empty and the last turn is not a user turn) and generate valid `curl`, `javascript`, and `python` code snippets with matching filenames (`request.sh`, `request.js`, `request.py`).
3. `buildTurnScrollbarItems` must group consecutive user turns into a single navigation item and truncate labels longer than 39 characters with `...`.
4. Inline editing of any historical user or assistant turn in `PlaygroundView.tsx` must update that turn's content in state, and clicking Rerun on a turn must slice turns cleanly and trigger generation.
5. All existing assertions in `tests/playgroundChatHelper.test.ts`, `tests/mobileViewportHelper.test.ts`, and `tests/discoverAppsStorage.test.ts` must pass without modification.

---

### Task 1: Add AI Studio v3 Pure Helpers to `playgroundChatHelper.ts`

**Files:**
- Modify: `ui/src/utils/playgroundChatHelper.ts`
- Test: `tests/playgroundChatHelper.test.ts`

**Interfaces:**
- Produces:
  - `export type PlaygroundCodeLanguage = 'curl' | 'javascript' | 'python';`
  - `export type PlaygroundSamplingPreset = 'custom' | 'code' | 'balanced' | 'creative';`
  - `export const PLAYGROUND_SAMPLING_PRESETS: ReadonlyArray<{ value: Exclude<PlaygroundSamplingPreset, 'custom'>; label: string; temperature: number; topP: number; topK: number }>;`
  - `export function resolvePlaygroundSamplingPreset(temperature: number): PlaygroundSamplingPreset;`
  - `export function extractLatestThoughtHeading(thinkingText?: string | null): string;`
  - `export function calculateSessionTotalTokens(turns: ReadonlyArray<PlaygroundChatTurn>): number | null;`
  - `export interface TurnScrollbarItem { id: string; turnIndex: number; label: string; }`
  - `export function buildTurnScrollbarItems(turns: ReadonlyArray<PlaygroundChatTurn>, fallbackLabel?: string): TurnScrollbarItem[];`
  - `export function generatePlaygroundCodeSnippet(language: PlaygroundCodeLanguage, origin: string, turns: PlaygroundChatTurn[], settings: PlaygroundRunSettings, draftPrompt?: string): { code: string; filename: string };`

- [x] **Step 1: Write the failing unit tests in `tests/playgroundChatHelper.test.ts`**

Add to `tests/playgroundChatHelper.test.ts`:
```ts
it('extracts the latest bold heading from thinking markdown for ThoughtChunk collapsed footer', () => {
  expect(extractLatestThoughtHeading('')).toBe('');
  expect(extractLatestThoughtHeading('Plain thought without bold lines')).toBe('');
  const multiStageThought = [
    '**Analyzing Request**',
    'The user wants an edge gateway.',
    '  **Designing Architecture**  ',
    'We will use Cloudflare Workers and Hono.',
  ].join('\n');
  expect(extractLatestThoughtHeading(multiStageThought)).toBe('Designing Architecture');
});

it('resolves sampling presets and calculates session total tokens and turn scrollbar items', () => {
  expect(resolvePlaygroundSamplingPreset(0.1)).toBe('code');
  expect(resolvePlaygroundSamplingPreset(1.0)).toBe('balanced');
  expect(resolvePlaygroundSamplingPreset(1.1)).toBe('creative');
  expect(resolvePlaygroundSamplingPreset(0.7)).toBe('custom');

  expect(calculateSessionTotalTokens([])).toBeNull();
  expect(
    calculateSessionTotalTokens([
      { id: 'u1', role: 'user', content: 'Hi', timestamp: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Hello',
        inputTokens: 120,
        outputTokens: 80,
        timestamp: 2,
      },
    ])
  ).toBe(200);

  const items = buildTurnScrollbarItems(
    [
      {
        id: 'u1',
        role: 'user',
        content: 'This is a very long first user prompt that exceeds thirty-nine characters easily',
        timestamp: 1,
      },
      { id: 'u2', role: 'user', content: 'Consecutive user turn grouped', timestamp: 2 },
      { id: 'a1', role: 'assistant', content: 'Model reply', timestamp: 3 },
      { id: 'u3', role: 'user', content: 'Short second prompt', timestamp: 4 },
    ],
    'User turn'
  );
  expect(items).toEqual([
    {
      id: 'u1',
      turnIndex: 0,
      label: 'This is a very long first user prompt t...',
    },
    {
      id: 'u3',
      turnIndex: 3,
      label: 'Short second prompt',
    },
  ]);
});

it('generates cURL, JavaScript fetch, and Python code snippets with draft fallback', () => {
  const settings: PlaygroundRunSettings = {
    model: 'gemini-2.5-pro',
    temperature: 1.0,
    maxTokens: 8192,
    stream: false,
    thinkingEnabled: true,
    searchEnabled: true,
    systemInstruction: 'Be helpful.',
    apiKey: 'AIzaTest',
  };

  const curlRes = generatePlaygroundCodeSnippet('curl', 'https://gw.example.com', [], settings, '');
  expect(curlRes.filename).toBe('request.sh');
  expect(curlRes.code).toContain('INSERT_INPUT_HERE');
  expect(curlRes.code).toContain('curl -X POST');

  const jsRes = generatePlaygroundCodeSnippet(
    'javascript',
    'https://gw.example.com',
    [],
    settings,
    'Hello from draft'
  );
  expect(jsRes.filename).toBe('request.js');
  expect(jsRes.code).toContain('fetch(');
  expect(jsRes.code).toContain('Hello from draft');

  const pyRes = generatePlaygroundCodeSnippet(
    'python',
    'https://gw.example.com',
    [],
    settings,
    'Hello from draft'
  );
  expect(pyRes.filename).toBe('request.py');
  expect(pyRes.code).toContain('import urllib.request');
  expect(pyRes.code).toContain('Hello from draft');
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: FAIL (new helper functions are not exported from `playgroundChatHelper.ts`).

- [x] **Step 3: Implement the pure helpers in `ui/src/utils/playgroundChatHelper.ts`**

In `ui/src/utils/playgroundChatHelper.ts`:
- Export `PLAYGROUND_SAMPLING_PRESETS` and `resolvePlaygroundSamplingPreset(temperature: number)`.
- Export `extractLatestThoughtHeading(thinkingText?: string | null): string` matching lines of the form `/^\*\*(.+)\*\*$/` after `.trim()` and returning the last match or `''`.
- Export `calculateSessionTotalTokens(turns: ReadonlyArray<PlaygroundChatTurn>): number | null` that sums `inputTokens` + `outputTokens` of the latest turn that has token metrics (or sums across turns if multiple exist, returning `null` if none).
- Export `buildTurnScrollbarItems(turns: ReadonlyArray<PlaygroundChatTurn>, fallbackLabel = 'User'): TurnScrollbarItem[]` that groups consecutive user turns and slices `content.trim()` to 39 chars + `'...'` when `length > 39`.
- Export `generatePlaygroundCodeSnippet(language, origin, turns, settings, draftPrompt = '')` that prepares effective turns (appending `{ id: 'draft', role: 'user', content: draftPrompt.trim() || 'INSERT_INPUT_HERE', timestamp: 0 }` when `draftPrompt.trim()` is non-empty or when `turns.at(-1)?.role !== 'user'`) and returns `{ code, filename }` for `'curl'`, `'javascript'`, and `'python'`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/playgroundChatHelper.ts tests/playgroundChatHelper.test.ts
git commit -m "feat(playground): add AI Studio code generator, thought heading, and scrollbar helpers

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Upgrade `ThinkingBlock.tsx` to Two-Stage `ThoughtChunk` Card

**Files:**
- Modify: `ui/src/components/chat/ThinkingBlock.tsx`
- Test: `tests/playgroundChatHelper.test.ts`

**Interfaces:**
- Consumes: `extractLatestThoughtHeading` from `ui/src/utils/playgroundChatHelper.ts`
- Produces: `ThinkingBlock({ thinking, defaultExpanded, isStreaming, durationMs }: ThinkingBlockProps)`

- [x] **Step 1: Update `ui/src/components/chat/ThinkingBlock.tsx` to match `AIStudio2API`'s `ThoughtChunk.vue`**

In `ui/src/components/chat/ThinkingBlock.tsx`:
- Add optional props `isStreaming?: boolean` and `durationMs?: number` to `ThinkingBlockProps`.
- Compute `const latestHeading = extractLatestThoughtHeading(thinking);`.
- Render a clean `rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/70 shadow-2xs overflow-hidden` card with:
  - **Top header bar**: clickable to toggle `expanded`, showing `<Sparkles>` (with pulse animation when `isStreaming`), `Thoughts` / `Thinking Process` title, character count / duration pill, and Copy button.
  - **Collapsible body**: rendered when `expanded` is true, showing the thinking content in a scrollable pre-wrapped container.
  - **Bottom footer bar (`thought-panel-footer`)**: clickable to toggle `expanded`, displaying `latestHeading` in bold/medium text when `!expanded && latestHeading` (or `Expand to view model thoughts` / `Collapse model thoughts`), with a right-aligned chevron that rotates when expanded.

- [x] **Step 2: Run tests and typecheck**

Run: `npm run typecheck && npx vitest run tests/playgroundChatHelper.test.ts`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add ui/src/components/chat/ThinkingBlock.tsx
git commit -m "feat(ui): upgrade ThinkingBlock to two-stage AI Studio ThoughtChunk card

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Redesign `PlaygroundView.tsx` to `AIStudio2API` (Google AI Studio v3) Workbench

**Files:**
- Modify: `ui/src/components/PlaygroundView.tsx`
- Test: `tests/mobileViewportHelper.test.ts`, `tests/discoverAppsStorage.test.ts`, `tests/playgroundChatHelper.test.ts`

**Interfaces:**
- Consumes:
  - `PLAYGROUND_SAMPLING_PRESETS`, `resolvePlaygroundSamplingPreset`, `calculateSessionTotalTokens`, `buildTurnScrollbarItems`, `generatePlaygroundCodeSnippet`, `PlaygroundCodeLanguage` from `../utils/playgroundChatHelper`
  - `ThinkingBlock` from `./chat/ThinkingBlock`

- [x] **Step 1: Refactor `ui/src/components/PlaygroundView.tsx` to implement the 6 AI Studio v3 UI components**

In `ui/src/components/PlaygroundView.tsx`:
1. **Top Toolbar (`PlaygroundToolbar` style)**:
   - Remove the full-width yellow collapsible System Instructions bar from beneath the top header.
   - Left section: History drawer toggle button + Editable Session Title (`Playground` when empty, session title + edit icon when active) + **Total Tokens badge (`{totalTokens.toLocaleString()} tokens`)** when `calculateSessionTotalTokens(turns)` is non-null.
   - Right section:
     - **New Chat `+` icon button** (disabled when conversation is already empty).
     - **More Actions (`⋯`) dropdown menu** containing:
       - **Raw Mode toggle (`isRawMode`)**: switches message rendering between `MarkdownContent` and raw `<pre>` markdown text, with a checkmark icon when active.
       - **Make a copy**: clones the current session with its turns and settings into a new session.
       - **Clear / Delete chat**: clears current turns or deletes the session.
     - **Run Settings toggle button (`SlidersHorizontal`)**.
2. **Right `RunSettings` Panel (`RunSettings.vue` + `RunSettingsFrame.vue` + `SystemInstructions.vue` sliding view)**:
   - Header bar: `Run settings` title on the left; 3 compact buttons on the right: **`</> Get code`** (opens `isCodeModalOpen`), **`Reset`** (`handleResetSettings`: resets `temperature = 1.0`, `maxTokens = 8192`, `thinkingEnabled = false`, `searchEnabled = false`, `stream = true` while preserving `systemInstruction`), and **`×` Close**.
   - **Top Cards (`field-group`)**:
     - **Model Card**: styled card displaying the current model name, model ID subtitle, `CustomSelect` model switcher, and custom model input when `isCustomModel` is true.
     - **System Instructions Card**: styled card displaying `System instructions` title and 1-line subtitle (`systemInstructionPreview || t('playground.systemInstructionsCollapsedHint', ...)`). Clicking toggles `isSystemOpen` to expand the **System Instructions Editor Panel** inside Run Settings (containing the `<textarea>` with `placeholder={t('playground.systemInstructionsPlaceholder', ...)}` and `className="... text-base md:text-xs ..."`). Note: keep the system instruction `<textarea>` rendered (e.g. using CSS visibility/display or open state) so both user editing and `mobileViewportHelper.test.ts` regex checks succeed.
   - **Temperature Slider + Number Input (`ms-slider`)**:
     - Horizontal range slider (`0` to `2`, step `0.05`) paired with a `w-14` numeric `<input type="number" min="0" max="2" step="0.05" />`.
   - **Thinking Mode Row**:
     - Clean toggle row for `Thinking mode` (`thinkingEnabled`).
   - **Collapsible `Tools` Group (`isToolsGroupOpen`, default `true`)**:
     - Group header with rotating chevron; contains `Google Search` switch and `Source: Google Search` caption when enabled.
   - **Collapsible `Advanced settings` Group (`isAdvancedGroupOpen`, default `false`)**:
     - Group header with rotating chevron; contains:
       - **Sampling preset** selector (`custom`, `code`, `balanced`, `creative`) using `PLAYGROUND_SAMPLING_PRESETS`.
       - **Output length (`Max Output Tokens`)** numeric input (`min="1" max="65536"`).
       - **Stream** toggle switch.
       - **Custom API Key** password/text input with eye toggle.
3. **Center Chat Area: `ZeroState`, Borderless `ChatTurn`s, Inline Editing, `RunStats` Popover & `ItemsScrollbar`**:
   - **Empty State (`ZeroState.vue` style)**:
     - Centered balanced layout preserving `t('playground.aiStudioTitle', 'AI Chat Workbench')` and `t('playground.aiStudioSubtitle', 'Interactive multi-turn chat and prototyping workbench')`, plus `Start building with {effectiveModel}` badge and 3 hoverable starter prompt buttons.
   - **Conversation Turns (`ChatTurn.vue` style)**:
     - Container keeps `min-h-full flex flex-col justify-end`.
     - Each turn uses a borderless hover-reveal container (`rounded-lg border border-transparent hover:border-[var(--border-subtle)] px-3 py-2.5 transition-colors group/turn relative`).
     - Author label (`User` / `Model` + `• HH:mm` timestamp) displayed above the turn when role changes.
     - **Top-right floating action pill** (visible on hover or when editing):
       - **Edit (`Edit3` / `Check`)**: toggles inline editing of that turn (`editingTurnId`), rendering an auto-focused `<textarea>` to modify the turn's content in-place.
       - **Rerun (`RotateCcw`)**: re-runs conversation from that turn (`handleRegenerate`).
       - **Copy (`Copy` / `Check`)**: copies turn content.
       - **Delete (`Trash2`)**: deletes that turn.
     - **Bottom `RunStats` pill**: displays `{(turn.latencyMs / 1000).toFixed(1)}s` with a hover popover showing `Latency: {turn.latencyMs}ms`, `Input tokens: {turn.inputTokens ?? 0}`, `Output tokens: {turn.outputTokens ?? 0}`, `Speed: {tokensPerSec} tok/s`, and `Status: HTTP {turn.statusCode}`.
   - **Right `ItemsScrollbar` Navigation**:
     - Renders vertical tick markers for `buildTurnScrollbarItems(turns)` along the right edge of the chat area; clicking a marker scrolls the corresponding turn `[data-turn-id]` into view, with hover tooltip showing the 39-char prompt summary.
4. **Bottom Centered Floating `PromptBox` (`PromptBox.vue` style)**:
   - Outer wrapper keeps `composer-safe-bottom`; inner container is `max-w-[1000px] w-full mx-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-sm`.
   - **Row 1**: borderless auto-sizing `<textarea>` keeping `onFocus={handlePromptFocus}`, `onBlur={handlePromptBlur}`, `placeholder={t('playground.promptPlaceholder', ...)}`, and `text-base md:text-xs` in `className`. In `handlePaste`, if pasted plain text exceeds `25000` characters and has no files, automatically attach it as a text `File` (`Paste ... .txt`).
   - **Row 2 (`multi-media-row`)**: `h-14` (`56px`) attachment cards with `32x32` preview, filename + size, an **Inline text** button for `att.category === 'text'` (appending `att.textContent` to `inputPrompt` and removing the attachment), and a remove `×` button.
   - **Row 3 (`buttons-row`)**:
     - Left: `+` Attach files button (`Paperclip` / `Plus`), **`Tools` popover button** (`SlidersHorizontal` / `Sparkles` opening a popover with switches for `Thinking mode` and `Google Search`), and **removable active tool chips** (`Thinking ×`, `Google Search ×`) that users can click `×` on to disable directly from the prompt box.
     - Right: Primary **`Run`** button with keyboard shortcut hint (`⏎`), switching to `Stop` while `isStreaming` is true.
5. **`GetCodeDialog` Modal (`GetCodeDialog.vue` style)**:
   - Modal dialog opened when `isCodeModalOpen` is true, allowing the user to switch between `curl`, `javascript`, and `python`, preview the generated code from `generatePlaygroundCodeSnippet`, download the file, or copy it to clipboard.

- [x] **Step 2: Run the full verification pipeline**

Run: `npm run check`
Expected: PASS (`typecheck`, `format:check`, and all Vitest test suites including `mobileViewportHelper.test.ts`, `discoverAppsStorage.test.ts`, and `playgroundChatHelper.test.ts` pass).

- [x] **Step 3: Commit**

```bash
git add ui/src/components/PlaygroundView.tsx
git commit -m "feat(ui): redesign PlaygroundView with AI Studio v3 toolbar, prompt box, and run settings

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
