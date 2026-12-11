# Google AI Studio Chat Workbench Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `app-hub`'s AI Chat Workbench (`PlaygroundView` and supporting `chat/*` components) to match the modern Google AI Studio workbench experience across desktop and mobile while reusing `app-hub`'s Obsidian Azure theme variables and preserving all existing functionality and mobile keyboard safety invariants.

**Architecture:** Extract the monolithic 2,800-line `PlaygroundView.tsx` into a state/streaming orchestrator composing seven focused subcomponents under `ui/src/components/chat/` (`PlaygroundHeader`, `PlaygroundHistorySidebar`, `PlaygroundSystemBar`, `PlaygroundTurnItem`, `PlaygroundComposer`, `PlaygroundRunSettings`, `PlaygroundCodeModal`) plus a `variant="studio"` disclosure mode on `ThinkingBlock.tsx` and a pure `calculateTokenUsageRatio` helper in `playgroundChatHelper.ts`. A single `PlaygroundComposer` DOM instance handles both desktop centered `hero` empty state and `docked` bottom-floating conversation/mobile state so refs, auto-resize, and mobile keyboard transitions never break.

**Tech Stack:** React 18, TypeScript (strict, zero new `any`), Tailwind CSS, Lucide React, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-ai-studio-chat-redesign-design.md`

## Global Constraints

- **Zero `any` in new/modified code:** Every new prop interface, helper signature, and event handler must be strictly typed (`npm run typecheck` passes cleanly).
- **Theme Token Discipline:** Reuse existing Obsidian Azure CSS variables (`--bg-canvas`, `--bg-sidebar`, `--bg-surface`, `--bg-input`, `--border-subtle`, `--border-hover`, `--border-input`, `--text-primary`, `--text-secondary`, `--text-muted`, `--accent-*`, `--cta-*`, `--status-*`, `--code-bg`). Zero `slate-*`, zero `text-zinc-400`, zero `indigo-*`, zero resting `bg-black/[0.0x]`, zero `(hover|active):bg-black/*`, zero `shadow-inner`, and zero `bg-[var(--bg-surface-sub)]` in `PlaygroundView.tsx` or any `ui/src/components/chat/Playground*.tsx` file.
- **No Scope Creep:** Do NOT modify `AgentGroupChatView.tsx`, `LogsView.tsx`, `ConversationView.tsx`, backend Worker routes, API request payloads, or `localStorage` session schema. Keep `ThinkingBlock.tsx` default rendering unchanged when `variant` is omitted.
- **Mobile Viewport & Keyboard Safety:** Keep `text-base md:text-xs` on every Playground `<textarea>` (composer, System Instructions in both top bar and right panel, inline turn editor), `onFocus={handlePromptFocus}` / `onBlur={handlePromptBlur}` before `placeholder` on the prompt textarea, `composer-safe-bottom` on the bottom composer dock, `onPointerDown` `preventDefault()` on mobile send, `min-h-full flex flex-col justify-end` on the active turns wrapper, and `top-0 bottom-0` full-height mobile drawers.
- **Public & Discover Invariants:** Preserve `PlaygroundViewProps` (`adminKey`, `onMobileBack`, `presetModels`, `isFullscreen`), `t('playground.aiStudioTitle', 'AI Chat Workbench')`, and `t('playground.aiStudioSubtitle', 'Interactive multi-turn chat and prototyping workbench')` inside `PlaygroundView.tsx` so `tests/discoverAppsStorage.test.ts` and `tests/fullscreenHelper.test.ts` pass unmodified.
- **Portal & Popover Safety:** Mount `Get Code` and Image Lightbox via `createPortal(..., document.body)` with `ui-modal-shell`, `role="dialog"`, `aria-modal="true"`, `max-h-[88dvh]` / `max-h-[85dvh]`. Never put `overflow-hidden` on `ui-composer-shell` so upward `Tools` popover (`data-testid="playground-tools-popover"`) never clips.
- **Verification Gate:** `npm run check` (`typecheck` + `format:check` + `vitest`) and `npm run build` must pass with zero errors.

## Review Focus

1. **Single-DOM Hero-to-Docked Composer:** Empty-to-active transitions and viewport resizes must mount strictly one prompt `<textarea>` so `textareaRef`, `useAutoResizeTextarea`, and draft text never detach or reset, and mobile composers stay bottom-pinned when empty.
2. **Bidirectional System Instructions Sync:** Editing `systemInstruction` in `PlaygroundSystemBar` or `PlaygroundRunSettings` must update the same state immediately, light up the header `System` active indicator dot, and survive `Reset` (which resets generation parameters without clearing `systemInstruction`).
3. **Overlay & Escape Layering:** Clicking outside `Tools` popover or pressing `Escape` must close overlays in priority order (`previewImageUrl` → `isCodeModalOpen` → `isMoreMenuOpen`/`isToolsPopoverOpen` → `editingTurnId` → `isSystemBarOpen`) without clipping popovers or prematurely exiting app fullscreen.
4. **Shared `ThinkingBlock` Backward Compatibility:** Omitting `variant` must preserve the exact existing card used by `AgentGroupChatView`, `ConversationView`, and `MessageBubble`; `variant="studio"` must still guard non-string/empty `thinking`, show streaming pulse, and wrap long unbroken tokens cleanly.
5. **Token Meter Clamping:** `calculateTokenUsageRatio` must clamp `null`, `undefined`, negative, `NaN`, `Infinity`, and `> contextWindow` inputs cleanly into `[0, 100]` so the Run Settings progress bar never produces `NaN%` or overflows.

---

### Task 1: Pure Token Usage Ratio Helper & Bilingual i18n Keys

**Files:**
- Modify: `ui/src/utils/playgroundChatHelper.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `ui/src/i18n/locales/zh.ts`
- Test: `tests/playgroundChatHelper.test.ts`

**Interfaces:**
- Consumes: `calculateSessionTotalTokens` in `ui/src/utils/playgroundChatHelper.ts`
- Produces:
  - `export const PLAYGROUND_CONTEXT_WINDOW_REFERENCE = 1_048_576;`
  - `export function calculateTokenUsageRatio(totalTokens: number | null | undefined, contextWindow?: number): number;`
  - i18n keys under `playground`: `systemChip`, `tokenCount`, `thoughtsLabel` in both `en.ts` and `zh.ts`.

- [ ] **Step 1: Write the failing unit tests in `tests/playgroundChatHelper.test.ts`**

Add imports for `PLAYGROUND_CONTEXT_WINDOW_REFERENCE` and `calculateTokenUsageRatio` from `../ui/src/utils/playgroundChatHelper` and `en` / `zh` locales, then add:

```ts
it('calculates clamped token usage ratios for the Run Settings context meter', () => {
  expect(PLAYGROUND_CONTEXT_WINDOW_REFERENCE).toBe(1_048_576);
  expect(calculateTokenUsageRatio(null)).toBe(0);
  expect(calculateTokenUsageRatio(undefined)).toBe(0);
  expect(calculateTokenUsageRatio(0)).toBe(0);
  expect(calculateTokenUsageRatio(-50)).toBe(0);
  expect(calculateTokenUsageRatio(Number.NaN)).toBe(0);
  expect(calculateTokenUsageRatio(Number.POSITIVE_INFINITY)).toBe(0);
  expect(calculateTokenUsageRatio(1000, 0)).toBe(0);
  expect(calculateTokenUsageRatio(524_288)).toBe(50);
  expect(calculateTokenUsageRatio(2_500_000)).toBe(100);
  expect(calculateTokenUsageRatio(250, 1000)).toBe(25);
});

it('defines matching AI Studio redesign i18n keys in en and zh playground locales', () => {
  for (const key of ['systemChip', 'tokenCount', 'thoughtsLabel'] as const) {
    expect(typeof en.playground[key]).toBe('string');
    expect(en.playground[key].length).toBeGreaterThan(0);
    expect(typeof zh.playground[key]).toBe('string');
    expect(zh.playground[key].length).toBeGreaterThan(0);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: FAIL (`calculateTokenUsageRatio` not exported / locale keys undefined).

- [ ] **Step 3: Implement `calculateTokenUsageRatio` and add i18n keys**

- In `ui/src/utils/playgroundChatHelper.ts`, export `PLAYGROUND_CONTEXT_WINDOW_REFERENCE = 1_048_576` and `calculateTokenUsageRatio(totalTokens: number | null | undefined, contextWindow: number = PLAYGROUND_CONTEXT_WINDOW_REFERENCE): number`: return `0` when `!Number.isFinite(totalTokens)` or `(totalTokens as number) <= 0` or `!Number.isFinite(contextWindow)` or `contextWindow <= 0`; otherwise return `Math.min(100, Math.max(0, Math.round(((totalTokens as number) / contextWindow) * 1000) / 10))`.
- In `ui/src/i18n/locales/en.ts` under `playground`: add `systemChip: 'System'`, `tokenCount: 'Token count'`, `thoughtsLabel: 'Thoughts'`.
- In `ui/src/i18n/locales/zh.ts` under `playground`: add `systemChip: '系统指令'`, `tokenCount: 'Token 用量'`, `thoughtsLabel: '思考过程'`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/playgroundChatHelper.ts ui/src/i18n/locales/en.ts ui/src/i18n/locales/zh.ts tests/playgroundChatHelper.test.ts
git commit -m "feat(ui): add token usage ratio helper and AI Studio chat i18n keys"
```

---

### Task 2: Studio `Thoughts` Variant in `ThinkingBlock.tsx` & Borderless Document Stream in `PlaygroundTurnItem.tsx`

**Files:**
- Modify: `ui/src/components/chat/ThinkingBlock.tsx`
- Modify: `ui/src/components/chat/PlaygroundTurnItem.tsx`
- Test: `tests/conversationView.test.ts`
- Test: `tests/obsidianAzureUi.test.ts`

**Interfaces:**
- Consumes: `extractLatestThoughtHeading` from `ui/src/utils/playgroundChatHelper.ts`, `ThinkingBlockProps`
- Produces:
  - `ThinkingBlockProps` extended with optional `variant?: 'default' | 'studio'` (defaults to `'default'`)
  - `PlaygroundTurnItem` (unchanged `PlaygroundTurnItemProps`) rendering soft right-aligned user pills (`rounded-[20px] rounded-br-md`), borderless full-width model document stream, and `<ThinkingBlock variant="studio" ... />`

- [ ] **Step 1: Write the failing structural tests**

- In `tests/conversationView.test.ts` inside `Source Invariants for ThinkingBlock & ConversationView`, add:
```ts
it('ThinkingBlock supports optional studio pill variant while preserving default card contract', () => {
  expect(thinkingBlockRaw).toContain("variant?: 'default' | 'studio'");
  expect(thinkingBlockRaw).toContain("variant === 'studio'");
  expect(thinkingBlockRaw).toContain('border-l-2 border-[var(--accent-soft-border)]');
  expect(thinkingBlockRaw).toContain('bg-[var(--bg-surface-sub)]');
  expect(thinkingBlockRaw).toContain('[overflow-wrap:anywhere]');
});
```
- In `tests/obsidianAzureUi.test.ts`, update the Playground turn layout test (around line 880) to assert the new AI Studio document-stream contract for `PlaygroundTurnItem.tsx`:
  - `PlaygroundTurnItem.tsx` contains `rounded-[20px] rounded-br-md`, `ml-auto max-w-[82%] md:max-w-[75%]`, `variant="studio"`, `whitespace-pre-wrap`, and `ui-popover text-[10px]`.
  - `PlaygroundTurnItem.tsx` does NOT contain `mr-auto max-w-[92%] md:max-w-[88%] rounded-2xl rounded-tl-sm bg-[var(--bg-surface)] border` (old bordered model bubble) and does NOT contain `bg-[var(--bg-surface-sub)]`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/conversationView.test.ts tests/obsidianAzureUi.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement `ThinkingBlock` `studio` variant and refactor `PlaygroundTurnItem`**

- In `ui/src/components/chat/ThinkingBlock.tsx`:
  - Add `variant?: 'default' | 'studio'` to `ThinkingBlockProps`, defaulting to `'default'`.
  - Keep the early guard `if (!thinking || typeof thinking !== 'string' || !thinking.trim()) return null;` and `defaultExpanded` sync effect intact.
  - When `variant === 'studio'`, render:
    - A compact collapsible pill button (`inline-flex items-center gap-2 max-w-full px-3 py-1.5 rounded-full bg-[var(--bg-surface)] dark:bg-white/[0.04] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer select-none`) showing `Sparkles` (with `animate-pulse` when `isStreaming`), `t('playground.thoughtsLabel', 'Thoughts')`, optional `durationStr`, optional `latestHeading` (truncated), and rotating `ChevronDown`.
    - When `expanded`, render a left-accented disclosure panel (`mt-2 ml-2 pl-3.5 pr-3 py-2.5 border-l-2 border-[var(--accent-soft-border)] bg-[var(--code-bg)] rounded-r-xl text-xs font-mono text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-h-96 overflow-y-auto`) with a compact header row containing `formattedCount` and the `Copy` button.
  - Keep the `'default'` return JSX completely untouched.
- In `ui/src/components/chat/PlaygroundTurnItem.tsx`:
  - **User Turn:** Keep right-aligned `flex flex-col items-end w-full py-1`, attachments preview, inline editor (`text-base md:text-xs`), and pill bubble with `ml-auto max-w-[82%] md:max-w-[75%] rounded-[20px] rounded-br-md bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--text-primary)] px-4 py-2.5 text-[15px] md:text-[14px] leading-relaxed break-words whitespace-pre-wrap active:opacity-90 select-text`. Keep hover/tap action strip.
  - **Model Turn:** Full-width borderless document stream (`flex flex-col items-start w-full py-1`):
    - Author header (when `showAuthorHeader`): `flex items-center gap-2 text-xs text-[var(--text-muted)] mb-2 select-none` with a `w-5 h-5 rounded-full bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--accent-text)] flex items-center justify-center` containing `Sparkles`, plus `Model` label and mono timestamp.
    - Thinking block: `<div className="w-full mb-2.5"><ThinkingBlock variant="studio" thinking={turn.thinking} defaultExpanded={!turn.content && !isStreamingTurn} isStreaming={isStreamingTurn} durationMs={turn.latencyMs} /></div>`.
    - Content container: `<div onClick={handleBubbleClick} className="w-full text-[15px] md:text-[14px] leading-[1.7] text-[var(--text-primary)] break-words transition-opacity active:opacity-95">` — zero card border, zero background box, zero shadow. Inline editor uses `text-base md:text-xs font-mono`. Keep error block (`text-[var(--status-danger-text)]`), Raw Mode `<pre>`, `MarkdownContent`, streaming typing dots, empty fallback, and `GroundingSourcesBlock`.
    - Bottom stats & action strip: replace `bg-[var(--bg-surface-sub)]` on the latency badge with `ui-badge-neutral` (`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono ui-badge-neutral cursor-default`), keeping hover `ui-popover text-[10px]` stats popover and `Copy`, `Edit`, `Rerun`, `Delete`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/conversationView.test.ts tests/obsidianAzureUi.test.ts tests/themeColorSystem.test.ts`
Expected: `conversationView.test.ts` and `themeColorSystem.test.ts` PASS (`obsidianAzureUi.test.ts` passes all turn-item checks; any `PlaygroundView.tsx` checks waiting for Task 5 are noted).

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/chat/ThinkingBlock.tsx ui/src/components/chat/PlaygroundTurnItem.tsx tests/conversationView.test.ts tests/obsidianAzureUi.test.ts
git commit -m "feat(ui): add ThinkingBlock studio variant and borderless AI Studio turn layout"
```

---

### Task 3: Extract `PlaygroundHeader`, `PlaygroundSystemBar`, and `PlaygroundHistorySidebar`

**Files:**
- Create: `ui/src/components/chat/PlaygroundHeader.tsx`
- Create: `ui/src/components/chat/PlaygroundSystemBar.tsx`
- Create: `ui/src/components/chat/PlaygroundHistorySidebar.tsx`
- Test: `tests/playgroundStudioComponents.test.ts`

**Interfaces:**
- Consumes: `ChatExportMenu` from `./ChatExportMenu`, `PlaygroundChatSession` and `deriveSessionTitleFromTurns` from `../../utils/playgroundChatHelper`
- Produces:
  - `export interface PlaygroundHeaderProps` and `export const PlaygroundHeader: React.FC<PlaygroundHeaderProps>`
    - Props: `displayTitle: string`, `effectiveModel: string`, `thinkingEnabled: boolean`, `searchEnabled: boolean`, `totalTokens: number | null`, `hasTurns: boolean`, `canStartNewChat: boolean`, `hasSystemInstruction: boolean`, `isSystemBarOpen: boolean`, `isHistoryOpen: boolean`, `isSettingsOpen: boolean`, `isRawMode: boolean`, `hasCustomApiKey: boolean`, `isEditingTitle: boolean`, `editingTitleText: string`, `titleInputRef: React.RefObject<HTMLInputElement>`, `isMoreMenuOpen: boolean`, `onMobileBack?: () => void`, `onToggleHistory: () => void`, `onToggleSettings: () => void`, `onToggleSystemBar: () => void`, `onStartRename: () => void`, `onChangeEditingTitle: (value: string) => void`, `onSaveTitle: () => void`, `onCancelRename: () => void`, `onNewChat: () => void`, `onOpenCodeModal: () => void`, `onToggleMoreMenu: () => void`, `onCloseMoreMenu: () => void`, `onToggleRawMode: () => void`, `onMakeCopy: () => void`, `onClearChat: () => void`, `onExportMarkdown: () => void`, `onExportJson: () => void`, `onCopyMarkdown: () => void`.
  - `export interface PlaygroundSystemBarProps` and `export const PlaygroundSystemBar: React.FC<PlaygroundSystemBarProps>`
    - Props: `isOpen: boolean`, `value: string`, `onChange: (value: string) => void`, `onClose: () => void`.
  - `export interface PlaygroundHistorySidebarProps` and `export const PlaygroundHistorySidebar: React.FC<PlaygroundHistorySidebarProps>`
    - Props: `isOpen: boolean`, `sessions: ReadonlyArray<PlaygroundChatSession>`, `filteredSessions: ReadonlyArray<PlaygroundChatSession>`, `activeSessionId: string`, `searchQuery: string`, `onChangeSearch: (query: string) => void`, `onClose: () => void`, `onNewChat: () => void`, `onSelectSession: (session: PlaygroundChatSession) => void`, `onDeleteSession: (sessionId: string, e: React.MouseEvent) => void`, `onClearAll: () => void`.

- [ ] **Step 1: Write failing structural contract tests in `tests/playgroundStudioComponents.test.ts`**

Create `tests/playgroundStudioComponents.test.ts` verifying:
- `PlaygroundHeader.tsx` preserves mobile single header (`ui-header-icon` >= 4 occurrences, `ui-header-icon-active`, `min-w-0 flex-1`, `text-sm font-semibold`, no `max-w-[55%]`, `playground-export-mobile-btn`), desktop toolbar (`playground-export-desktop-btn`, `data-testid="playground-system-trigger"`, `data-testid="playground-get-code-btn"`, `w-48 ui-popover py-1 z-40`), and zero forbidden color utilities (`slate-*`, `text-zinc-400`, `bg-[var(--bg-surface-sub)]`).
- `PlaygroundSystemBar.tsx` renders `<textarea` with `placeholder={t('playground.systemInstructionsPlaceholder', ...)}` before `className="... text-base md:text-xs ..."` and zero `bg-[var(--bg-surface-sub)]`.
- `PlaygroundHistorySidebar.tsx` uses `bg-[var(--bg-sidebar)]`, `top-0 bottom-0` full-height mobile drawer, and `ui-btn-primary` New Chat button.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/playgroundStudioComponents.test.ts`
Expected: FAIL (files do not exist yet).

- [ ] **Step 3: Implement `PlaygroundHeader.tsx`, `PlaygroundSystemBar.tsx`, and `PlaygroundHistorySidebar.tsx`**

- **`PlaygroundHeader.tsx`**:
  - Mobile bar (`md:hidden h-12 chat-header-safe-top flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 select-none`): exact unified mobile header layout (`onMobileBack`, `PanelLeft`, centered `min-w-0 flex-1` `text-sm font-semibold` title + model/dot subtitle, `ChatExportMenu variant="mobile" testId="playground-export-mobile-btn"`, `Plus`, `SlidersHorizontal`).
  - Desktop bar (`hidden md:flex items-center justify-between px-4 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] select-none shrink-0 gap-2`):
    - Left: `PanelLeft` toggle → inline title rename input or display button → `System` quick toggle pill (`data-testid="playground-system-trigger"`, `aria-expanded={isSystemBarOpen}`, active accent highlight when open, amber/accent dot when `hasSystemInstruction`).
    - Right: compact token count pill (`totalTokens !== null`) → `Plus` New Chat → `Code2` Get Code (`data-testid="playground-get-code-btn"`) → `ChatExportMenu variant="desktop" testId="playground-export-desktop-btn"` → `MoreHorizontal` popover (`w-48 ui-popover py-1 z-40` with Raw Mode, Make a copy, Clear Chat) → `SlidersHorizontal` Run Settings toggle (with active dot when `thinkingEnabled || hasCustomApiKey` and `!isSettingsOpen`).
- **`PlaygroundSystemBar.tsx`**:
  - Returns `null` when `!isOpen`.
  - Clean full-width slide-down strip (`border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 sm:px-5 py-3 shrink-0 animate-fadeIn`) containing a `max-w-[840px] mx-auto` header (`Sparkles` + `t('playground.systemInstructions', 'System Instructions')` + close button) and `<textarea value={value} onChange={...} placeholder={t('playground.systemInstructionsPlaceholder', 'Optional system instructions (e.g., You are a senior cloud-native architect, provide concise and accurate code snippets)...')} rows={3} className="w-full text-base md:text-xs font-mono rounded-xl border border-[var(--border-input)] bg-[var(--bg-input)] px-3 py-2 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-fill)] resize-y leading-relaxed" />`.
- **`PlaygroundHistorySidebar.tsx`**:
  - Returns `null` when `!isOpen`.
  - Mobile backdrop (`fixed inset-0 top-0 bottom-0 bg-black/40 backdrop-blur-[1px] z-20 md:hidden mobile-drawer-backdrop`) + drawer panel (`fixed left-0 top-0 bottom-0 z-30 w-72 max-w-[85vw] shadow-2xl md:static md:w-64 md:shadow-none md:z-auto border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col shrink-0 h-full select-none mobile-drawer-panel`).
  - Header (count badge, close button, `ui-btn-primary` New Chat, search input), scrollable session list (active row highlight, model & search badge, turn count, delete button), and Clear All History footer.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/playgroundStudioComponents.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/chat/PlaygroundHeader.tsx ui/src/components/chat/PlaygroundSystemBar.tsx ui/src/components/chat/PlaygroundHistorySidebar.tsx tests/playgroundStudioComponents.test.ts
git commit -m "feat(ui): extract PlaygroundHeader, PlaygroundSystemBar, and PlaygroundHistorySidebar"
```

---

### Task 4: Extract `PlaygroundComposer`, `PlaygroundRunSettings`, and `PlaygroundCodeModal`

**Files:**
- Create: `ui/src/components/chat/PlaygroundComposer.tsx`
- Create: `ui/src/components/chat/PlaygroundRunSettings.tsx`
- Create: `ui/src/components/chat/PlaygroundCodeModal.tsx`
- Test: `tests/playgroundStudioComponents.test.ts`

**Interfaces:**
- Consumes: `ChatPlusTray` & `ChatPlusTrayItem` from `./ChatPlusTray`, `ScrollToBottomPill` from `./ScrollToBottomPill`, `CustomSelect` from `../CustomSelect`, `PlaygroundAttachment` & `formatFileSize` from `../../utils/fileAttachmentHelper`, `PLAYGROUND_SAMPLING_PRESETS`, `PLAYGROUND_CONTEXT_WINDOW_REFERENCE`, `calculateTokenUsageRatio`, `PlaygroundCodeLanguage`, `PlaygroundSamplingPreset` from `../../utils/playgroundChatHelper`, `SelectOptionItem` from `../../utils/logPayloadHelpers`, `isMobileScreenOrDevice` from `../../utils/mobileViewportHelper`.
- Produces:
  - `export interface PlaygroundComposerProps` and `export const PlaygroundComposer: React.FC<PlaygroundComposerProps>`
    - Key props: `variant: 'hero' | 'docked'`, `textareaRef`, `fileInputRef`, `toolsPopoverRef`, `inputPrompt`, `stagedAttachments`, `isStreaming`, `thinkingEnabled`, `searchEnabled`, `isToolsPopoverOpen`, `isPlusTrayOpen`, `plusTrayItems`, `showScrollToBottom: boolean`, `hasUnreadBelow: boolean`, `onScrollToBottom: () => void`, `onChangePrompt`, `onKeyDown`, `onPaste`, `onPromptFocus`, `onPromptBlur`, `onFilesSelected`, `onInlineText`, `onRemoveAttachment`, `onPreviewImage`, `onTogglePlusTray`, `onToggleToolsPopover`, `onCloseToolsPopover`, `onToggleThinking`, `onToggleSearch`, `onSend`, `onStop`.
  - `export interface PlaygroundRunSettingsProps` and `export const PlaygroundRunSettings: React.FC<PlaygroundRunSettingsProps>`
    - Key props: `isOpen`, `effectiveModel`, `selectModelValue`, `modelSelectOptions: SelectOptionItem[]`, `isCustomModel`, `customModelName`, `totalTokens: number | null`, `temperature`, `maxTokens`, `stream`, `thinkingEnabled`, `searchEnabled`, `systemInstruction`, `systemInstructionPreview`, `isSystemOpen`, `isAdvancedGroupOpen`, `activeSamplingPreset: PlaygroundSamplingPreset`, `apiKey`, `showApiKey`, `onClose`, `onReset`, `onModelDropdownChange`, `onChangeCustomModelName`, `onChangeTemperature`, `onToggleThinking`, `onToggleSearch`, `onToggleSystemOpen`, `onChangeSystemInstruction`, `onToggleAdvancedGroup`, `onChangeMaxTokens`, `onToggleStream`, `onChangeApiKey`, `onToggleShowApiKey`.
  - `export interface PlaygroundCodeModalProps` and `export const PlaygroundCodeModal: React.FC<PlaygroundCodeModalProps>`
    - Key props: `isCodeModalOpen`, `codeLanguage: PlaygroundCodeLanguage`, `codeSnippet: { code: string; filename: string }`, `copiedCode`, `onChangeCodeLanguage`, `onCopyCode`, `onDownloadCode`, `onCloseCodeModal`, `previewImageUrl: string | null`, `onClosePreviewImage`.

- [ ] **Step 1: Add failing structural contract tests to `tests/playgroundStudioComponents.test.ts`**

Add tests checking:
- `PlaygroundComposer.tsx` uses `composer-safe-bottom shrink-0 relative z-20`, `rounded-[24px]`, `ui-composer-shell` without `overflow-hidden`, `data-testid="playground-tools-trigger"`, `data-testid="playground-tools-popover"`, `w-60 ui-popover p-3 z-40`, `onFocus={onPromptFocus}`, `onBlur={onPromptBlur}`, `placeholder={t('playground.promptPlaceholder', ...)}` before `text-base md:text-xs`, `onPointerDown` `preventDefault`, `ScrollToBottomPill`, and `ChatPlusTray`.
- `PlaygroundRunSettings.tsx` uses `bg-[var(--bg-sidebar)]`, `top-0 bottom-0`, `calculateTokenUsageRatio`, `PLAYGROUND_CONTEXT_WINDOW_REFERENCE`, flat hairline sections (no `rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3` nested cards), `placeholder={t('playground.systemInstructionsPlaceholder', ...)}` before `text-base md:text-xs`, and zero `bg-[var(--bg-surface-sub)]`.
- `PlaygroundCodeModal.tsx` imports `createPortal` from `'react-dom'`, portals to `document.body`, uses `ui-modal-shell`, `role="dialog"`, `aria-modal="true"`, `max-h-[88dvh]`, and `max-h-[85dvh]`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/playgroundStudioComponents.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `PlaygroundComposer.tsx`, `PlaygroundRunSettings.tsx`, and `PlaygroundCodeModal.tsx`**

- **`PlaygroundComposer.tsx`**:
  - Outer wrapper: `variant === 'hero'` applies `w-full px-3 sm:px-5 pb-2 pt-2 md:py-0 composer-safe-bottom shrink-0 relative z-20`; `variant === 'docked'` applies `w-full px-3 sm:px-5 pt-2 pb-3 sm:pb-4 bg-[var(--bg-surface)] composer-safe-bottom shrink-0 relative z-20` (no harsh desktop `border-t`).
  - Render `<ScrollToBottomPill visible={variant === 'docked' && showScrollToBottom} hasNewContent={hasUnreadBelow} ... />` above the shell.
  - Inner capsule: `max-w-[840px] w-full mx-auto rounded-[24px] ui-composer-shell shadow-sm flex flex-col` (NO `overflow-hidden`).
  - Top attachment staging strip (`stagedAttachments.length > 0`) with image thumbnails, document/code badges, `Inline` button for text files, and remove button.
  - Input row (`flex items-end gap-1.5 px-2.5 py-2 md:px-4 md:pt-3.5 md:pb-1.5 md:block`):
    - Mobile `[ + ]` toggle (`md:hidden`)
    - Single `<textarea>` with `ref={textareaRef}`, `onFocus={onPromptFocus}`, `onBlur={onPromptBlur}`, `placeholder={t('playground.promptPlaceholder', 'Type your message... (Shift + Enter for new line, Enter to send)')}`, `className="flex-1 md:w-full text-base md:text-xs px-1.5 py-1 md:p-0 bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none leading-relaxed font-sans"`.
    - Mobile circular Send / Stop button (`md:hidden`, with `onPointerDown` `preventDefault()` on mobile).
  - Desktop bottom action strip (`hidden md:flex items-center justify-between px-3 pb-2.5 pt-1.5 select-none gap-2`):
    - Hidden `<input ref={fileInputRef} type="file" multiple ... />`
    - Left: rounded-full `+ Attach`, `Tools` popover (`ref={toolsPopoverRef}`, `data-testid="playground-tools-trigger"`, `data-testid="playground-tools-popover"`, `w-60 ui-popover p-3 z-40`), removable active chips (`Thinking ×`, `Google Search ×`).
    - Right: rounded-full `Run ⏎` (`ui-btn-primary rounded-full`) or `Stop` (`bg-rose-600 hover:bg-rose-700 text-white rounded-full`).
  - Underneath: `<ChatPlusTray open={isPlusTrayOpen} items={plusTrayItems} />`.
- **`PlaygroundRunSettings.tsx`**:
  - Returns `null` when `!isOpen`.
  - Mobile backdrop (`fixed inset-0 top-0 bottom-0 bg-black/40 backdrop-blur-[1px] z-20 md:hidden mobile-drawer-backdrop`) + recessed drawer (`fixed right-0 top-0 bottom-0 z-30 w-80 max-w-[90vw] shadow-2xl md:static md:w-[300px] md:shadow-none md:z-auto border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col shrink-0 h-full overflow-y-auto select-none mobile-drawer-panel`).
  - Header (`h-12 px-4 border-b border-[var(--border-subtle)]`): `Run settings`, `Reset`, Close (`×`).
  - Flat hairline sections (`px-4 py-3.5 border-b border-[var(--border-subtle)]`):
    1. Model (`CustomSelect` + conditional custom input) + Token Count meter (`totalTokens ?? 0` / `PLAYGROUND_CONTEXT_WINDOW_REFERENCE.toLocaleString()` + 4px progress bar using `calculateTokenUsageRatio(totalTokens)`).
    2. Temperature slider + numeric box (`0`–`2`, step `0.05`) + ticks (`0.0 Precise` / `1.0` / `2.0 Creative`).
    3. Core toggles: `Thinking mode` switch + `Google Search` switch.
    4. System Instructions accordion (active dot, preview, expandable `<textarea>` with `placeholder={t('playground.systemInstructionsPlaceholder', ...)}` before `text-base md:text-xs`).
    5. Advanced settings accordion (Sampling preset 3-column buttons, Max Output Tokens input, Streaming toggle, Custom API Key with show/hide).
- **`PlaygroundCodeModal.tsx`**:
  - Portals both `Get Code` modal (`max-h-[88dvh]`, `ui-card ui-modal-shell`, `role="dialog"`, `aria-modal="true"`) and Image Lightbox (`max-h-[85dvh]`, `role="dialog"`, `aria-modal="true"`) to `document.body` via `createPortal`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/playgroundStudioComponents.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/chat/PlaygroundComposer.tsx ui/src/components/chat/PlaygroundRunSettings.tsx ui/src/components/chat/PlaygroundCodeModal.tsx tests/playgroundStudioComponents.test.ts
git commit -m "feat(ui): extract PlaygroundComposer, PlaygroundRunSettings, and PlaygroundCodeModal"
```

---

### Task 5: Refactor `PlaygroundView.tsx` Orchestrator & Single-DOM Hero/Docked Transition

**Files:**
- Modify: `ui/src/components/PlaygroundView.tsx`
- Test: `tests/playgroundChatHelper.test.ts`, `tests/discoverAppsStorage.test.ts`, `tests/fullscreenHelper.test.ts`

**Interfaces:**
- Consumes: `PlaygroundHeader`, `PlaygroundSystemBar`, `PlaygroundHistorySidebar`, `PlaygroundComposer`, `PlaygroundRunSettings`, `PlaygroundCodeModal`, `PlaygroundTurnItem`, `useChatScrollController`, `useAutoResizeTextarea`, `playgroundChatHelper`, `mobileViewportHelper`.
- Produces: Refactored `PlaygroundView` with unchanged `PlaygroundViewProps` (`adminKey`, `onMobileBack`, `presetModels`, `isFullscreen`).

- [ ] **Step 1: Add orchestrator Review Focus tests to `tests/playgroundStudioComponents.test.ts`**

Add tests asserting against `ui/src/components/PlaygroundView.tsx`:
- Renders `<PlaygroundComposer` strictly **once** (`.match(/<PlaygroundComposer\b/g)?.length === 1`) so empty-state `hero` and active `docked` transitions share one `<textarea>` DOM node.
- Wires `systemInstruction` to both `<PlaygroundSystemBar` and `<PlaygroundRunSettings`, and `handleResetSettings` does NOT call `setSystemInstruction('')`.
- Preserves layered `Escape` closing order (`previewImageUrl`, `isCodeModalOpen`, `isMoreMenuOpen`, `isToolsPopoverOpen`, `editingTurnId`, `isSystemBarOpen`).

- [ ] **Step 2: Refactor `ui/src/components/PlaygroundView.tsx` to compose all 7 subcomponents**

Preserve all runtime behavior verbatim:
- Session initialization, `localStorage` sync (`if (isStreaming) return;`), `handleNewChat`, `handleSelectSession`, `handleDeleteSession`, `handleClearAllHistory`, `handleClearChat`, `handleMakeCopy`, `handleResetSettings` (preserves `systemInstruction`), export callbacks, `plusTrayItems`, `handleFilesUpload`, `handlePaste`, drag/drop handlers, `handleSend` (streaming + `requestAnimationFrame` batching + `parseStreamingFallbackPayload` + non-streaming + error handling + `AbortController`), `handleRegenerate`, `handleKeyDown`, `handlePromptFocus`, `handlePromptBlur`, `useChatScrollController`, `useAutoResizeTextarea(textareaRef, inputPrompt, { minHeightPx: 40, maxHeightPx: 140 })`.
- Add `isSystemBarOpen` state (default `false`), synced to `PlaygroundHeader` (`onToggleSystemBar={() => setIsSystemBarOpen((prev) => !prev)}`) and `PlaygroundSystemBar`.
- Update `Escape` listener precedence: `previewImageUrl` → `isCodeModalOpen` → `isMoreMenuOpen` / `isToolsPopoverOpen` → `editingTurnId` → `isSystemBarOpen`.
- **Single-DOM-node Hero / Docked Center Layout:**
  - When `turns.length === 0`:
    - Render a flex column (`flex-1 min-h-0 flex flex-col justify-between md:justify-center overflow-y-auto overscroll-contain bg-[var(--bg-surface)]`) where:
      - Upper greeting block (`ui-ambient-stage` + `ui-brand-medallion` + exact `t('playground.aiStudioTitle', 'AI Chat Workbench')` + exact multi-line `t('playground.aiStudioSubtitle', 'Interactive multi-turn chat and prototyping workbench')` + inline `CustomSelect` model selector + conditional custom model input) sits centered above the composer.
      - On mobile, the horizontal/wrapped 3 starter prompt pills sit directly above the bottom-docked composer; on desktop, the single `<PlaygroundComposer variant="hero" ... />` sits in the visual center with the 3 compact starter prompt pills (`flex flex-wrap items-center justify-center gap-2`) right below it (use Tailwind responsive `order-*` classes inside a single flex column so `<PlaygroundComposer />` is mounted strictly ONCE!).
  - When `turns.length > 0`:
    - Render the scrollable turns container (`ref={chatContainerRef}`, `onScroll={handleScroll}`, `onTouchStart`, `onTouchMove`, `onClick={handleCanvasClick}`, `className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-5 pt-4 pb-6 min-h-0 bg-[var(--bg-surface)]"`) containing `<div className="min-h-full flex flex-col justify-end max-w-[840px] w-full mx-auto space-y-6">` with `PlaygroundTurnItem` list + `<div ref={chatBottomRef} />`.
    - Keep `ItemsScrollbar` right-edge jump markers (`scrollbarItems.length > 0`).
    - Render the same `<PlaygroundComposer variant="docked" ... />` at the bottom.
- Render `<PlaygroundCodeModal ... />` and `<ConfirmDialog ... />`.

- [ ] **Step 3: Run typecheck and orchestrator/invariant tests**

Run: `npm run typecheck && npx vitest run tests/playgroundStudioComponents.test.ts tests/playgroundChatHelper.test.ts tests/discoverAppsStorage.test.ts tests/fullscreenHelper.test.ts tests/conversationView.test.ts`
Expected: PASS with zero TypeScript errors.

- [ ] **Step 4: Commit**

```bash
git add ui/src/components/PlaygroundView.tsx tests/playgroundStudioComponents.test.ts
git commit -m "refactor(ui): assemble Google AI Studio PlaygroundView with modular subcomponents"
```

---

### Task 6: Update Modular Source-Invariant Tests & Run Full Verification Gate

**Files:**
- Modify: `tests/obsidianAzureUi.test.ts`
- Modify: `tests/mobileViewportHelper.test.ts`
- Modify: `tests/chatExportHelper.test.ts`
- Modify: `tests/enterpriseUiPolish.test.ts`
- Modify: `tests/themeColorSystem.test.ts`

**Interfaces:**
- Consumes: `PlaygroundView.tsx` and all 7 extracted `ui/src/components/chat/Playground*.tsx` modules.
- Produces: Modularized invariant assertions covering the full Playground component tree with zero weakened safety checks.

- [ ] **Step 1: Update source-invariant tests to read the modular Playground bundle & assert the approved AI Studio layout**

For each test file below, keep 100% of safety invariants active by reading the relevant extracted component(s) (helper `readPlaygroundBundle()` concatenating `PlaygroundView.tsx` + `PlaygroundHeader.tsx` + `PlaygroundHistorySidebar.tsx` + `PlaygroundSystemBar.tsx` + `PlaygroundComposer.tsx` + `PlaygroundRunSettings.tsx` + `PlaygroundCodeModal.tsx` where appropriate):
- `tests/obsidianAzureUi.test.ts`:
  - Line 373 (`upgrades PlaygroundView with recessed --bg-sidebar drawers...`): assert across the Playground bundle (`bg-[var(--bg-sidebar)]`, `ui-btn-primary`, `ui-ambient-stage`, `ui-brand-medallion`, `ui-composer-shell`, and ZERO `bg-[var(--bg-surface-sub)]` in every file of the bundle).
  - Line 633 (`unifies ConfigModal, PlaygroundView modals...`): inspect `PlaygroundCodeModal.tsx` for `createPortal`, `document.body)`, `ui-modal-shell`, `role="dialog"`, `aria-modal="true"`, `max-h-[88dvh]`, `max-h-[85dvh]`; inspect `PlaygroundHeader.tsx` for `w-48 ui-popover py-1 z-40` and `PlaygroundComposer.tsx` for `w-60 ui-popover p-3 z-40`.
  - Line 845 (`unifies PlaygroundView and AgentGroupChatView mobile headers...`): inspect `PlaygroundHeader.tsx` mobile header section.
  - Line 869 (`prevents PlaygroundView composer shell overflow-hidden...`): inspect `PlaygroundComposer.tsx` for `composer-safe-bottom shrink-0 relative z-20`, `rounded-[24px]`, `ui-composer-shell`, no `overflow-hidden`, `playground-tools-trigger`, `playground-tools-popover`, and `toolsPopoverRef`.
  - Line 880 (`centers PlaygroundView message stream...`): assert `PlaygroundView.tsx` contains `min-h-full flex flex-col justify-end max-w-[840px] w-full mx-auto` and `PlaygroundTurnItem.tsx` enforces soft right user pill + borderless full-width model document stream + `variant="studio"` `ThinkingBlock`.
- `tests/mobileViewportHelper.test.ts`:
  - Lines 535–610: verify `PlaygroundComposer.tsx`, `PlaygroundSystemBar.tsx`, and `PlaygroundRunSettings.tsx` enforce `text-base md:text-xs`, `composer-safe-bottom`, `onFocus`/`onBlur` before `placeholder`, `onPointerDown` `preventDefault`, `top-0 bottom-0`, and `PlaygroundView.tsx` retains `syncChatContainerScrollToBottom`, `syncMobileVisualViewport`, `useChatScrollController`, `useAutoResizeTextarea`, `min-h-full flex flex-col justify-end`, and `PlaygroundTurnItem`.
- `tests/chatExportHelper.test.ts`:
  - Line 317: inspect `PlaygroundHeader.tsx` (in addition to `PlaygroundView.tsx` wiring) for `playground-export-mobile-btn` and `playground-export-desktop-btn`.
- `tests/enterpriseUiPolish.test.ts`:
  - Lines 285–309: verify zero `bg-[var(--bg-surface-sub)]` and zero resting `bg-black/[0.0x]` across `PlaygroundView.tsx` and every extracted `chat/Playground*.tsx` file.
- `tests/themeColorSystem.test.ts`:
  - Line 298: add all 6 new `components/chat/Playground*.tsx` files to the `targets` array for `findColorViolations`.

- [ ] **Step 2: Run Prettier format and full verification pipeline**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck`: 0 errors (Worker + UI)
- `npm run format:check`: `All matched files use Prettier code style!`
- `npm test`: All test files and test cases PASS (0 skipped, 0 failed)
- `npm run build`: Vite UI build + typecheck succeed cleanly.

- [ ] **Step 3: Commit**

```bash
git add tests/obsidianAzureUi.test.ts tests/mobileViewportHelper.test.ts tests/chatExportHelper.test.ts tests/enterpriseUiPolish.test.ts tests/themeColorSystem.test.ts
git commit -m "test(ui): align modular Playground source invariants with Google AI Studio redesign"
```
