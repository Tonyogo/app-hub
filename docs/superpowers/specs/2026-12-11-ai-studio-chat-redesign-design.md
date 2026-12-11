# Google AI Studio Chat Workbench Redesign Design Specification

**Date:** 2026-12-11  
**Target Scope:** AI Chat Workbench (`ui/src/components/PlaygroundView.tsx` and `ui/src/components/chat/*`)  
**Status:** Approved Design (Pending Final Written-Spec Review)

---

## 1. Intent, Scope & Success Criteria

### 1.1 Goal
Redesign `app-hub`'s AI Chat Workbench (`PlaygroundView`) to match the modern **Google AI Studio** workbench experience across both desktop and mobile viewports—replacing heavy IM-style bordered bubbles and nested parameter cards with a clean, spacious, floating-composer document workbench while remaining 100% native to `app-hub`'s Obsidian Azure light/dark theme tokens.

### 1.2 In Scope
- Full layout, visual, and interaction redesign of `PlaygroundView` (desktop `>= md` and mobile `< md`).
- Modular decomposition of the 2,800-line `PlaygroundView.tsx` into focused subcomponents under `ui/src/components/chat/`.
- Lightweight `variant="studio"` disclosure mode on `ThinkingBlock.tsx` for AI Studio-style `Thoughts` pills.
- Pure front-end UX enhancements:
  - Desktop zero-state **centered hero composer** (`variant="hero"`) transitioning smoothly to a **bottom floating docked composer** (`variant="docked"`) once turns exist.
  - Top toolbar **System Instructions quick toggle chip** opening a slide-down `PlaygroundSystemBar` synchronized with Run Settings.
  - Top toolbar **`</> Get Code` shortcut** alongside Export and More menu.
  - Right `Run Settings` **token context meter** (pure front-end ratio bar using existing session token totals).

### 1.3 Out of Scope (Explicit Non-Goals)
- **No changes to `AgentGroupChatView.tsx`** (Agent Roundtable) or `LogsView.tsx` / `ConversationView.tsx`. Shared `ThinkingBlock` default rendering remains visually unchanged.
- **No changes to backend routes, API request payloads, or `localStorage` session schema.** All existing parameters (`model`, `isCustomModel`, `customModelName`, `temperature`, `maxTokens`, `stream`, `thinkingEnabled`, `searchEnabled`, `systemInstruction`, `apiKey`, `turns`, attachments) and saved browser sessions remain 100% backward-compatible.
- **No new standalone color palette.** All colors strictly reuse `app-hub`'s existing CSS custom properties (`--bg-canvas`, `--bg-sidebar`, `--bg-surface`, `--bg-input`, `--border-subtle`, `--border-hover`, `--border-input`, `--text-primary`, `--text-secondary`, `--text-muted`, `--accent-*`, `--cta-*`, `--status-*`, `--code-bg`).

### 1.4 Success Criteria
1. Desktop and mobile render cleanly in both Light and Dark themes with zero hardcoded gray/slate utilities or color contrast violations.
2. Desktop empty state presents a centered floating hero composer with starter prompt chips; submitting the first turn moves the composer cleanly to the bottom floating slot with zero draft loss.
3. Model replies render as borderless document-stream blocks on the canvas with lightweight collapsible `Thoughts` pills; user turns render as soft right-aligned tonal pills.
4. Mobile retains all keyboard/viewport safety invariants (iOS 16px anti-zoom, VisualViewport sync, `composer-safe-bottom`, bottom-pinned composer with zero empty-state jump, `ChatPlusTray`, mutual-exclusion full-height drawers).
5. `npm run check` (`typecheck` + `format:check` + `vitest`) and `npm run build` pass with zero errors and no new `any` types.

---

## 2. Architecture & Component Decomposition

`PlaygroundView.tsx` keeps its exact public props interface (`adminKey`, `onMobileBack`, `presetModels`, `isFullscreen`) and becomes a clean state & streaming orchestrator (~700–900 lines), delegating presentation to focused subcomponents in `ui/src/components/chat/`:

```text
ui/src/components/PlaygroundView.tsx (Orchestrator: sessions, streaming, attachments, drawer & scroll state)
├── chat/PlaygroundHeader.tsx          # Desktop toolbar (System chip, GetCode, Export, More) + Mobile single header
├── chat/PlaygroundHistorySidebar.tsx  # Left collapsible history drawer (desktop inline w-64 / mobile full-height)
├── chat/PlaygroundSystemBar.tsx       # Top-of-canvas collapsible System Instructions bar synced with Run Settings
├── chat/PlaygroundTurnItem.tsx        # Refactored: soft right user pill + borderless document-stream model turn
├── chat/ThinkingBlock.tsx             # Extended with optional variant?: 'default' | 'studio'
├── chat/PlaygroundComposer.tsx        # Floating rounded-[24px] composer ('hero' | 'docked') + mobile ChatPlusTray
├── chat/PlaygroundRunSettings.tsx     # Flat hairline-divided Run Settings panel + token context meter
└── chat/PlaygroundCodeModal.tsx       # Document-body Portal Get Code modal (cURL / JS / Python) + Image Lightbox
```

### 2.1 Component Responsibilities & Interfaces

| Module | Purpose | Key Props / State Boundary |
| --- | --- | --- |
| `PlaygroundView.tsx` | Owns active session state, `localStorage` persistence, SSE/non-stream `fetch` + `AbortController` + `requestAnimationFrame` delta batching, file drag/drop/paste ingestion, `useChatScrollController`, and `Escape` key layering. | Unchanged external `PlaygroundViewProps`. Passes typed callbacks down; zero business logic in child UI components. |
| `PlaygroundHeader.tsx` | Renders mobile single header (`< md`, preserving `ui-header-icon h-8 w-8`, `min-w-0 flex-1`, 14px title, model/tool status subtitle, `playground-export-mobile-btn`) and desktop AI Studio toolbar (`>= md`, `h-12`). | Title rename controls, `totalTokens`, `hasSystemInstruction`, `isSystemBarOpen`, `isHistoryOpen`, `isSettingsOpen`, `isRawMode`, export handlers, `onOpenCodeModal`, `onMakeCopy`, `onClearChat`. |
| `PlaygroundSystemBar.tsx` | Collapsible top-of-canvas System Instructions bar toggled by the header `System` chip. Shares `systemInstruction` directly with `PlaygroundRunSettings`. | `isOpen`, `value`, `onChange`, `onClose`. Textarea enforces `text-base md:text-xs` and preserves `playground.systemInstructionsPlaceholder`. |
| `PlaygroundHistorySidebar.tsx` | Recessed `--bg-sidebar` drawer (desktop `w-64`, mobile `fixed left-0 top-0 bottom-0 w-72 max-w-[85vw]`). Search filter, `ui-btn-primary` New Chat button, session rows, Clear All trigger. | `isOpen`, `sessions`, `filteredSessions`, `activeSessionId`, `searchQuery`, `onClose`, `onNewChat`, `onSelectSession`, `onDeleteSession`, `onClearAll`. |
| `PlaygroundComposer.tsx` | Elevated `rounded-[24px] ui-composer-shell` composer (no `overflow-hidden` so upward `Tools` popover never clips). Supports `variant="hero"` (desktop empty state) and `variant="docked"` (active conversation & mobile). | `variant`, `textareaRef`, `fileInputRef`, `inputPrompt`, `stagedAttachments`, `isStreaming`, `thinkingEnabled`, `searchEnabled`, `isToolsPopoverOpen`, `isPlusTrayOpen`, `plusTrayItems`, `onPromptFocus`, `onPromptBlur`, `onKeyDown`, `onPaste`, `onSend`, `onStop`, attachment handlers. |
| `PlaygroundTurnItem.tsx` | Renders one user or model turn inside the centered `max-w-[840px]` column. Memoized via `React.memo`. | Existing props preserved (`turn`, `index`, `showAuthorHeader`, `isStreamingTurn`, `isLatestAssistant`, `isRawMode`, edit/copy/regenerate/delete/preview callbacks). |
| `ThinkingBlock.tsx` | Keeps `variant="default"` completely unchanged for `AgentGroupChatView`, `ConversationView`, and `MessageBubble`. Adds `variant="studio"` for Playground's minimal pill disclosure. | Adds optional `variant?: 'default' | 'studio'` (defaults to `'default'`). Preserves `typeof thinking === 'string'` guard. |
| `PlaygroundRunSettings.tsx` | Recessed `--bg-sidebar` flat panel (desktop `w-[300px]`, mobile `fixed right-0 top-0 bottom-0 w-80 max-w-[90vw]`). Hairline section dividers instead of nested rounded cards. | Model dropdown & custom input, `totalTokens` + context meter, `temperature`, `thinkingEnabled`, `searchEnabled`, `systemInstruction`, `isSystemOpen`, `isToolsGroupOpen`, `isAdvancedGroupOpen`, `maxTokens`, `stream`, `apiKey`, `showApiKey`, `onReset`, `onOpenCodeModal`, `onClose`. |
| `PlaygroundCodeModal.tsx` | Renders both the `Get Code` modal (`cURL` / `JavaScript (Fetch)` / `Python (urllib)`) and the high-res image lightbox via `createPortal(..., document.body)` with `ui-modal-shell`, `max-h-[88dvh]`, `role="dialog"`, `aria-modal="true"`. | `isCodeModalOpen`, `codeLanguage`, `onChangeCodeLanguage`, `generatedSnippet`, `copiedCode`, `onCopyCode`, `onDownloadCode`, `onCloseCodeModal`, `previewImageUrl`, `onClosePreviewImage`. |

---

## 3. Visual Layout & Interaction Specification

### 3.1 Desktop & Mobile Responsive Skeleton
- **Desktop (`>= md`)**:
  - Three-column flex container (`bg-[var(--bg-canvas)]`):
    1. Left `PlaygroundHistorySidebar`: starts collapsed (`getInitialPlaygroundHistoryOpen() === false`), expands inline (`w-64`).
    2. Center Workbench (`flex-1 min-w-0 bg-[var(--bg-surface)]`): `PlaygroundHeader` (`h-12`) → optional `PlaygroundSystemBar` → scrollable main canvas (`max-w-[840px]` reading column) + right-edge `ItemsScrollbar` turn-jump markers → floating docked `PlaygroundComposer` (only when `turns.length > 0`).
    3. Right `PlaygroundRunSettings`: starts open (`getInitialPlaygroundSettingsOpen() === true`), `w-[300px]`.
  - **Desktop Empty State (`turns.length === 0`)**:
    - Centered vertically inside `ui-ambient-stage` within `max-w-[760px] mx-auto`:
      - Brand medallion (`ui-brand-medallion` with `Sparkles`) + `t('playground.aiStudioTitle', 'AI Chat Workbench')` + `t('playground.aiStudioSubtitle', 'Interactive multi-turn chat and prototyping workbench')`.
      - Compact inline model selector (`CustomSelect` + conditional custom model input).
      - **Centered `PlaygroundComposer` (`variant="hero"`)** rendered directly in the visual focal point of the empty canvas.
      - Horizontal row of 3 concise starter prompt pills (`绝句创作` / `代码生成` / `架构对比` with hover preview tooltip or concise 1-line subtitle) directly below the hero composer; clicking populates `inputPrompt` and focuses `textareaRef`.
    - Submitting the first message sets `turns.length > 0`, transitioning cleanly to the active conversation stream with `PlaygroundComposer` (`variant="docked"`) floating at the bottom.
- **Mobile (`< md`)**:
  - Single-column full-viewport layout. History and Run Settings remain mutually exclusive full-height overlay drawers (`fixed top-0 bottom-0`).
  - **Bottom-Pinned Composer Invariant**: On mobile, `PlaygroundComposer` is **always** rendered in the bottom `composer-safe-bottom` dock (even when `turns.length === 0`) so iOS/Android software keyboard appearance never triggers a center-to-bottom layout jump. Empty state on mobile displays the centered greeting, model selector, and compact starter chips above the docked composer.
  - Because `PlaygroundComposer` must mount only one active `<textarea>` at a time for `textareaRef` and `useAutoResizeTextarea`, responsive placement is resolved cleanly via layout containers (e.g., on desktop empty state the flex-1 scroll canvas hides the bottom dock on `md:` while centering the hero slot, or better: a single `PlaygroundComposer` instance positioned via responsive CSS flex alignment inside a unified wrapper when `turns.length === 0` so there is strictly **one `<textarea>` in the DOM** at all times, zero duplicate refs, and zero lost focus on resize!).
    - **Implementation mechanism (single-DOM-node hero/docked layout)**:
      - When `turns.length === 0`: the center column renders a flex container where on desktop (`md:justify-center`) the greeting block sits above the single `PlaygroundComposer` and the starter pills sit cleanly below it, while on mobile (`justify-between`) the greeting + starter pills scroll in the upper `flex-1` area and the same `PlaygroundComposer` sits pinned at the bottom with `composer-safe-bottom`.
      - When `turns.length > 0`: the upper `flex-1` area renders the scrollable `turns` list (`min-h-full flex flex-col justify-end max-w-[840px] w-full mx-auto`) and the same `PlaygroundComposer` sits pinned at the bottom (`variant="docked"`).
      - Result: strictly ONE `<textarea>` in the DOM, identical `ref={textareaRef}`, smooth mobile keyboard behavior, and authentic AI Studio centered hero composer on desktop!

### 3.2 Top Toolbar (`PlaygroundHeader`)
- **Desktop (`>= md`, `h-12`, hairline bottom border)**:
  - Left: History sidebar toggle (`PanelLeft`) → Inline editable session title (`displayTitle` + hover `Edit3`) → **`System` quick-toggle pill** (shows `Sparkles` + `t('playground.systemChip', 'System')` + active amber/accent dot whenever `systemInstruction.trim().length > 0`; active state highlights when `isSystemBarOpen`).
  - Right: Compact session token pill (when `totalTokens !== null`) → New Chat (`+`) → **`</> Get Code` icon button** → `ChatExportMenu` (`testId="playground-export-desktop-btn"`) → `MoreHorizontal` (`⋯`: Raw Mode toggle, Make a copy, Clear Chat) → Run Settings toggle (`SlidersHorizontal`, with indicator dot when Thinking or custom API key is active while panel is closed).
- **Mobile (`< md`, `h-12 chat-header-safe-top`)**:
  - Preserves the unified mobile header contract: `ui-header-icon h-8 w-8`, `onMobileBack` chevron + `PanelLeft` on left; `min-w-0 flex-1` centered 14px `font-semibold` title + clickable model/tool dot subtitle; `ChatExportMenu` (`testId="playground-export-mobile-btn"`) + New Chat (`+`) + Run Settings (`SlidersHorizontal`) on right.

### 3.3 Conversation Stream (`PlaygroundTurnItem`) & Studio Thoughts (`ThinkingBlock`)
- **Reading Column**: `max-w-[840px] w-full mx-auto` with comfortable vertical rhythm (`space-y-6`).
- **User Turn**:
  - Right-aligned (`flex flex-col items-end w-full`).
  - Soft tonal capsule: `ml-auto max-w-[82%] md:max-w-[75%] rounded-[20px] rounded-br-md bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--text-primary)] px-4 py-2.5 text-[15px] md:text-[14px] leading-relaxed break-words whitespace-pre-wrap select-text`.
  - Attachments render cleanly right above the pill (image thumbnails clickable for lightbox, document/code pills).
  - Subtle hover action bar on desktop / tap-to-reveal on mobile (`Copy`, `Edit`, `Rerun`, `Delete`).
- **Model Turn (Borderless AI Studio Document Stream)**:
  - Left-aligned, full width of the `840px` column (`w-full`).
  - **Zero outer card border / zero bubble box / zero drop shadow** directly on the surface (`bg-transparent border-0`).
  - Lightweight author header (shown when `showAuthorHeader` is true): circular `22px` sparkle medallion (`bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border border-[var(--accent-soft-border)]`) + `Model` label + muted timestamp.
  - **Studio Thoughts Disclosure (`ThinkingBlock variant="studio"`)**:
    - Collapsed state: compact interactive pill `inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--bg-surface)] dark:bg-white/[0.04] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-xs text-[var(--text-secondary)]` displaying pulsing/static `Sparkles` + `Thoughts` + optional duration (`1.2s`) + latest bold heading (`extractLatestThoughtHeading`) + rotating `ChevronDown`.
    - Expanded state: clean left-accented collapsible region (`mt-2 ml-2 pl-3.5 py-2.5 border-l-2 border-[var(--accent-soft-border)] bg-[var(--code-bg)] rounded-r-xl text-xs font-mono text-[var(--text-secondary)] max-h-96 overflow-y-auto`) with an unobtrusive inline `Copy` button.
    - When `variant="default"` (or omitted), renders the exact legacy card untouched for `AgentGroupChatView` and `ConversationView`.
  - Body text: comfortable editorial typography (`text-[15px] md:text-[14px] leading-[1.7] text-[var(--text-primary)]`), `MarkdownContent` for normal output, monospace `bg-[var(--code-bg)]` block for Raw Mode, red danger strip for `turn.isError`, typing dots when streaming before first token, and `GroundingSourcesBlock` below when grounding metadata exists.
  - Bottom RunStats & Action Strip: latency/token stat pill with desktop hover details popover (`Latency`, `Input tokens`, `Output tokens`, `Speed tok/s`, `HTTP status`) + `Copy`, `Edit` (desktop), `Rerun`, `Delete`. Always visible on latest model turn or tap-expanded on mobile; hover-reveal on historical turns on desktop.

### 3.4 Floating Capsule Composer (`PlaygroundComposer`)
- Outer dock wrapper removes the heavy full-width `border-t` divider on desktop, using subtle padding (`px-3 sm:px-5 pb-3 sm:pb-4 pt-2`) and keeping `composer-safe-bottom shrink-0 relative z-20` with `ScrollToBottomPill` anchored above it.
- Inner shell (`max-w-[840px] w-full mx-auto rounded-[24px] ui-composer-shell shadow-sm flex flex-col`, **never** `overflow-hidden`):
  - Optional horizontal attachment staging strip at top (image thumb / file icon, filename, size, `Inline` button for text files, remove `×`).
  - Main `<textarea>` (`text-base md:text-xs`, auto-resizing `40px`–`140px` via `useAutoResizeTextarea`, `onFocus={handlePromptFocus}`, `onBlur={handlePromptBlur}`, `onKeyDown`, `onPaste`).
  - **Mobile row**: `[ + ]` button (toggles `ChatPlusTray`), `<textarea>`, circular Send (`ui-btn-primary`) or Stop (`bg-rose-600`) button with `onPointerDown={(e) => { if (isMobileScreenOrDevice()) e.preventDefault(); }}`.
  - **Desktop bottom action row** (`px-3 pb-2.5 pt-1 flex items-center justify-between gap-2`, no harsh horizontal divider line inside the pill):
    - Left: compact rounded-full `+ Attach` button, `Tools` trigger (`data-testid="playground-tools-trigger"`, upward `ui-popover` `data-testid="playground-tools-popover"` closed via `toolsPopoverRef` outside-click or `Escape`), and removable active chips (`Thinking ×`, `Google Search ×`).
    - Right: rounded-full `Run ⏎` (`ui-btn-primary rounded-full`) or `Stop` (`bg-rose-600 rounded-full`) button.

### 3.5 Flat Hairline Run Settings (`PlaygroundRunSettings`)
- Panel container: `bg-[var(--bg-sidebar)] border-l border-[var(--border-subtle)] w-80 max-w-[90vw] md:w-[300px]`.
- Header (`h-12 px-4 border-b border-[var(--border-subtle)]`): `Run settings` title on left; `Reset` + Close (`×`) on right.
- Flat sections separated only by `border-b border-[var(--border-subtle)] py-3.5 px-4` (no stacked outer rounded cards):
  1. **Model & Token Count**: `CustomSelect` model picker + conditional custom model input + `Token count` row (`{count} / 1,048,576`) + 4px hairline progress bar (`bg-[var(--accent-fill)]`, width from `calculateTokenUsageRatio`).
  2. **Temperature**: label + compact numeric box (`0`–`2`, step `0.05`) + range slider + `0.0 Precise / 1.0 / 2.0 Creative` scale ticks.
  3. **Core Toggles**: clean single-column rows for `Thinking mode` (with subtle description) and `Google Search` (with `Source: Google Search` description).
  4. **System Instructions**: collapsible header showing active dot and 1-line truncated preview; expands inline `<textarea>` (`text-base md:text-xs`) synchronized with `PlaygroundSystemBar`.
  5. **Advanced Settings** (collapsed by default): Sampling Presets (`Code` / `Balanced` / `Creative`), `Max Output Tokens`, `Streaming` toggle, `Custom API Key` with visibility toggle.

---

## 4. Data Flow, Pure Helpers & Error Handling

### 4.1 Pure Helper Additions (`ui/src/utils/playgroundChatHelper.ts`)
Add strictly typed, zero-`any` pure utilities:
- `export const PLAYGROUND_CONTEXT_WINDOW_REFERENCE = 1_048_576;`
- `export function calculateTokenUsageRatio(totalTokens: number | null | undefined, contextWindow?: number): number;`
  - Returns a clamped percentage in `[0, 100]` (returns `0` for `null`, `undefined`, `<= 0`, or non-finite values; clamps values exceeding `contextWindow` to `100`).

### 4.2 Unchanged Runtime Contracts
- `buildPlaygroundRequest`, `extractSseDataDelta`, `extractNonStreamResult`, `parseStreamingFallbackPayload`, `generatePlaygroundCodeSnippet`, `buildTurnScrollbarItems`, `loadPlaygroundSessionsFromStorage`, and `savePlaygroundSessionsToStorage` keep exact existing signatures and behavior.
- Streaming continues to batch token deltas via `window.requestAnimationFrame` with clean `cancelAnimationFrame` on abort/finish so `MarkdownContent` never remounts or flickers.
- Non-200 HTTP errors, network failures, `AbortError`, non-`STOP` `finishReason`, and JSON-fallback payloads continue to render identically inside assistant turns.

### 4.3 Keyboard & Overlay Precedence (`Escape`)
Pressing `Escape` closes the topmost active Playground overlay in priority order:
1. `previewImageUrl` (Image Lightbox)
2. `isCodeModalOpen` (`Get Code` dialog)
3. `isMoreMenuOpen` / `isToolsPopoverOpen` (Popovers)
4. `editingTurnId` (Inline turn edit)
5. `isSystemBarOpen` (Top System Instructions bar)

Modals set `role="dialog"` and `aria-modal="true"` so `App.tsx`'s global fullscreen `Escape` handler yields properly.

### 4.4 i18n Additions (`ui/src/i18n/locales/en.ts` & `zh.ts`)
Add matched keys under `playground`:
- `systemChip`: `'System'` / `'系统指令'`
- `tokenCount`: `'Token count'` / `'Token 用量'`
- `thoughtsLabel`: `'Thoughts'` / `'思考过程'`

Both locale files must keep identical key sets.

---

## 5. Mobile Safety, Theme Hygiene & Testing Strategy

### 5.1 Preserved Invariants
- **Mobile iOS anti-zoom**: Every `<textarea>` (composer, System Instructions in both bar and settings, inline turn editor) retains `text-base md:text-xs`.
- **Keyboard & scroll recovery**: `PlaygroundView.tsx` retains `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, `syncChatContainerScrollToBottom`, `useChatScrollController`, `useAutoResizeTextarea`, `ScrollToBottomPill`, `ChatPlusTray`, `onFocus={handlePromptFocus}`, `onBlur={handlePromptBlur}`, `composer-safe-bottom`, and `min-h-full flex flex-col justify-end`.
- **Theme hygiene**: Zero `slate-*`, zero `text-zinc-400`, zero resting `bg-black/[0.0x]`, zero `hover:bg-black/*`, zero `shadow-inner`, zero `bg-[var(--bg-surface-sub)]` in `PlaygroundView` or its new `Playground*.tsx` subcomponents.
- **Shared component safety**: `ThinkingBlock.tsx` keeps all existing default-variant classes and guards intact (`AgentGroupChatView` and `ConversationView` tests pass untouched).

### 5.2 Test Updates & Additions
1. **Unit tests (`tests/playgroundChatHelper.test.ts`)**:
   - Add tests for `calculateTokenUsageRatio` (null/zero/negative/normal/over-limit/custom window).
   - Keep all existing helper & streaming anti-flicker assertions passing.
2. **Modular source-invariant tests (`tests/mobileViewportHelper.test.ts`, `tests/chatExportHelper.test.ts`, `tests/themeColorSystem.test.ts`, `tests/enterpriseUiPolish.test.ts`, `tests/obsidianAzureUi.test.ts`)**:
   - Extend color-violation and gray-surface scans to cover all newly extracted `ui/src/components/chat/Playground*.tsx` files.
   - Update single-file string reads that previously assumed all Playground JSX lived inside monolithic `PlaygroundView.tsx` so they inspect `PlaygroundView.tsx` plus the corresponding extracted `Playground*.tsx` module(s) while preserving 100% of the underlying safety checks (iOS 16px guard, `composer-safe-bottom`, export buttons, Portal modals, non-clipping Tools popover, mobile header contract).
   - Update the intentionally superseded bubble-layout assertion (`tests/obsidianAzureUi.test.ts`, old `max-w-[1000px]` / bordered model bubble) to verify the approved Google AI Studio contract:
     - `max-w-[840px]` centered reading stream,
     - soft right-aligned user capsule (`ml-auto max-w-[82%] md:max-w-[75%]`),
     - borderless full-width model document stream (no `mr-auto max-w-[92%] md:max-w-[88%]` bordered card),
     - `ThinkingBlock` invoked with `variant="studio"`,
     - `PlaygroundHeader` exposes `System` quick bar toggle & `Get Code` trigger,
     - `PlaygroundComposer` uses floating `rounded-[24px]` `ui-composer-shell` without `overflow-hidden`.
3. **Final Verification Commands**:
   - `npm run check` (`typecheck` + `format:check` + full `vitest` suite)
   - `npm run build` (UI Vite bundle + worker typecheck)
