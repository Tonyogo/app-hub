# Discover Mobile Chat Experience & Smooth Streaming Design Specification

- **Date**: 2026-11-21
- **Target**: `app-hub` UI Console (`ui/src/`) — Discover Built-in Chat Applications (`PlaygroundView` & `AgentGroupChatView`) and Mobile App Shell (`App.tsx`, `index.css`, `mobileViewportHelper.ts`)
- **Scope**: Shared mobile viewport/keyboard engine, smart sticky-scroll & gesture controller, 60fps streaming Markdown rendering pipeline, WeChat-style mobile chat UI (`< 768px`), and desktop workbench preservation (`>= 768px`).
- **Constraints**: Zero new external npm dependencies; zero `any` in new code; zero backend/Worker protocol changes; full compliance with `AGENTS.md` and `npm run check`.

---

## 1. Shared Understanding & Problem Diagnosis

### 1.1 Intended Outcome

Elevate the Discover tab's two built-in chat applications — **AI Chat Workbench (`PlaygroundView`)** and **Agent Roundtable (`AgentGroupChatView`)** — to a native WeChat-like mobile messaging experience (`< 768px`) while keeping the existing multi-column workbench intact on desktop (`>= 768px`), with both breakpoints sharing the upgraded scrolling and 60fps streaming engine.

### 1.2 Confirmed Requirements & Preferences

1. **Application Scope**: Both `PlaygroundView` and `AgentGroupChatView` share a unified mobile chat core engine (viewport/keyboard sync, smart sticky-scroll, block-memoized streaming Markdown, auto-growing composer + `+` tray, GPU drawer transitions).
2. **Responsive Boundary**:
   - **Mobile (`< 768px`)**: Single merged 48px chat navigation bar (reclaiming 48px of vertical space), WeChat-style left/right chat bubbles with touch-friendly message actions, compact single-line auto-growing pill input bar (`~52px`) paired with a mutually exclusive `+` tool/attachment tray, and GPU-accelerated full-height side drawers.
   - **Desktop (`>= 768px`)**: Preserve the existing 3-column workbench layouts and desktop toolbars while inheriting smart sticky-scroll, block-memoized streaming Markdown, memoized turn items, and non-blocking storage persistence.
3. **Mobile Keyboard & Send Ergonomics**:
   - Mobile soft keyboard Return key inserts a newline (`enterKeyHint="enter"`); desktop retains `Enter` to send and `Shift + Enter` for newline (respecting IME composition).
   - Tapping the mobile Send button immediately appends the user bubble and AI typing placeholder, pins the conversation to the bottom, and **smoothly dismisses the soft keyboard** so full screen height is dedicated to reading the streaming response.
   - Dragging the message list (`> 12px`) or tapping empty non-interactive canvas area also dismisses the keyboard smoothly without scroll jumps.

### 1.3 Verified Root Causes in Current Codebase

1. **Keyboard Open/Dismiss Jitter & Header Displacement**:
   - `ui/src/utils/mobileViewportHelper.ts` writes `--app-viewport-offset-top` to `documentElement`, but `.app-shell-viewport` in `ui/src/index.css` never applies `top: var(--app-viewport-offset-top, 0px)`, leaving `fixed inset-0` anchored to the layout viewport top while iOS Safari shifts the visual viewport downward.
   - `App.tsx` (timers at 50/150/300ms) and both chat views (timers at 60/180/320/480ms) stack 6–7 overlapping `setTimeout` callbacks that fight browser layout transitions, compounded by `syncChatContainerScrollToBottom` performing a `maxScrollTop - 1` forced reflow nudge on every resize tick.
2. **Severe Vertical Space Cramping on Mobile**:
   - `App.tsx` renders a 48px global header above `PlaygroundView`/`AgentGroupChatView`'s own 48px toolbar (**96px** wasted top chrome), plus a ~120px multi-row bottom composer, leaving barely ~320px of visible message area when the soft keyboard is open.
   - Mobile drawers start at `top-12` and mount/unmount abruptly with zero slide transitions.
3. **Unresponsive Scrolling & Main-Thread Streaming Bottlenecks**:
   - Both chat views unconditionally force `scrollTop = maxScrollTop` on every streaming update, actively fighting the user's finger when they scroll up to read earlier paragraphs.
   - `MarkdownContent` re-parses the entire accumulated Markdown string on every animation frame ($O(N)$ per frame); `PlaygroundView` re-renders every turn in the list inline on every rAF tick.
   - `AgentGroupChatView` invokes `updateSession()` — which synchronously serializes all sessions via `JSON.stringify` and writes to `localStorage` — on **every single SSE chunk** (lines 331–335 & 559).
   - `PlaygroundView` turn actions rely on desktop `group-hover` (`opacity-0 group-hover/turn:opacity-100`), making them undiscoverable on touch screens.

---

## 2. Architecture Overview

The redesign separates pure deterministic logic (`ui/src/utils/`), reusable React interaction hooks (`ui/src/hooks/`), and focused memoized chat UI primitives (`ui/src/components/chat/`), consumed by `App.tsx`, `PlaygroundView.tsx`, and `AgentGroupChatView.tsx`.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Mobile Viewport & Immersive Shell (App.tsx + index.css)                 │
│  • .app-shell-viewport bound to top: var(--app-viewport-offset-top)     │
│  • Single rAF-coalesced visualViewport sync + diff guard                │
│  • Hides global <header> on <md when in playground / agentGroupChat     │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ onMobileBack
            ┌───────────────────┴───────────────────┐
            ▼                                       ▼
┌───────────────────────┐               ┌───────────────────────┐
│ PlaygroundView        │               │ AgentGroupChatView    │
│ • Single mobile bar   │               │ • Single mobile bar   │
│ • PlaygroundTurnItem  │               │ • GroupChatMessageItem│
│ • Single <textarea>   │               │ • Single <textarea>   │
│ • rAF SSE batching    │               │ • rAF SSE batching +  │
│                       │               │   deferred storage    │
└───────────┬───────────┘               └───────────┬───────────┘
            └───────────────────┬───────────────────┘
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Shared Mobile Chat Core                                                 │
│  • chatScrollHelper.ts + useChatScrollController.ts (sticky + gestures) │
│  • markdownStreamHelper.ts + MarkdownContent.tsx (O(1) trailing block)  │
│  • useAutoResizeTextarea.ts + ChatPlusTray.tsx + ScrollToBottomPill.tsx │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Detailed Component & Module Design

### 3.1 Layer A: Zero-Jitter Viewport & Keyboard Engine

**Files**: `ui/src/index.css`, `ui/src/utils/mobileViewportHelper.ts`, `ui/src/App.tsx`

1. **Visual Viewport Rect Pinning (`ui/src/index.css` & `ui/src/App.tsx`)**:
   - Update `.app-shell-viewport` to bind both visual viewport height and top offset, and change `App.tsx`'s root wrapper from `fixed inset-0` to `fixed left-0 right-0` so Tailwind's `inset-0` utility cannot override `.app-shell-viewport`'s `top` / `bottom` cascade:
     ```css
     .app-shell-viewport {
       top: var(--app-viewport-offset-top, 0px);
       bottom: auto;
       height: var(--app-viewport-height, 100dvh);
       max-height: var(--app-viewport-height, 100dvh);
     }
     ```
   - Keep `ui/index.html`'s viewport meta tag unchanged (`width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover`). Do NOT add `interactive-widget=resizes-content`, because keeping `window.innerHeight` as the layout height preserves consistent `isKeyboardOpen` detection (`layoutHeight - visualViewport.height > 100`) across both iOS Safari and Android Chrome.
   - Add safe-area top utility `.chat-header-safe-top { padding-top: env(safe-area-inset-top, 0px); }` for the mobile single-bar chat header.

2. **Diff-Guarded, rAF-Coalesced Viewport Sync (`ui/src/utils/mobileViewportHelper.ts`)**:
   - Keep all existing exported functions (`syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, `syncChatContainerScrollToBottom`, etc.) backward compatible.
   - Add:
     ```ts
     export interface ViewportMetricsSnapshot {
       viewportHeight: number | null;
       offsetTop: number;
       isKeyboardOpen: boolean;
     }

     export interface ViewportRafScheduler {
       schedule: (mode?: 'sync' | 'reset') => void;
       cancel: () => void;
     }

     export function createViewportRafScheduler(
       onRun: (mode: 'sync' | 'reset') => void,
       raf?: (cb: () => void) => number,
       cancelRaf?: (id: number) => void
     ): ViewportRafScheduler;
     ```
   - Coalescing rule: multiple calls to `schedule()` within the same frame collapse into a single execution; if both `'sync'` and `'reset'` are requested before the frame fires, `'reset'` takes precedence (since `'reset'` is a superset of `'sync'`).
   - Add optional `lastSnapshot?: ViewportMetricsSnapshot | null` parameter to `syncMobileVisualViewport(win, doc, lastSnapshot)` so unchanged `(viewportHeight, offsetTop, isKeyboardOpen)` frames skip redundant `style.setProperty` / `setAttribute` DOM mutations while still resetting displaced window/document scroll when non-zero.

3. **App Shell Listener Consolidation (`ui/src/App.tsx`)**:
   - Retain `window.addEventListener('focusin' / 'focusout' / 'resize')` and `window.visualViewport?.addEventListener('resize' / 'scroll')` inside `App.tsx`, but replace the 6 stacked `setTimeout` timers (`focusInTimer50/150/300`, `focusOutTimer50/150/300`) with `createViewportRafScheduler` + a single 260ms settle fallback timer on `focusout` (to catch late iOS Safari keyboard retraction bounce).
   - Compute `isMobileImmersiveChat = activeTab === 'discover' && (discoverSubView === 'playground' || discoverSubView === 'agentGroupChat') && !isConfigModalOpen`.
   - Apply `hidden md:flex` to `<header>` when `isMobileImmersiveChat` is `true` (preserving `<header>` and all existing desktop/other-mobile-secondary-view markup completely).
   - Pass `onMobileBack={handleMobileBack}` into `<PlaygroundView>` and `<AgentGroupChatView>`.

---

### 3.2 Layer B: Smart Sticky-Scroll & Gesture Controller

**Files**: `ui/src/utils/chatScrollHelper.ts`, `ui/src/hooks/useChatScrollController.ts`, `ui/src/components/chat/ScrollToBottomPill.tsx`

1. **Pure Scroll & Gesture State Functions (`ui/src/utils/chatScrollHelper.ts`)**:
   - Constants:
     ```ts
     export const CHAT_SCROLL_DEFAULTS = {
       unpinDistancePx: 48,
       repinDistancePx: 24,
       upwardIntentDeltaPx: 4,
       keyboardDragDismissPx: 12,
     } as const;
     ```
   - `computeDistanceToBottom(scrollHeight: number, scrollTop: number, clientHeight: number): number` — returns `Math.max(0, scrollHeight - scrollTop - clientHeight)`.
   - `resolveStickyScrollState(input: { currentPinned: boolean; prevScrollTop: number; nextScrollTop: number; scrollHeight: number; clientHeight: number; isProgrammatic: boolean }): { isPinned: boolean; distanceToBottom: number }`:
     - If `isProgrammatic`, preserve `currentPinned`.
     - If user scrolled upward (`prevScrollTop - nextScrollTop >= upwardIntentDeltaPx`) and `distanceToBottom > repinDistancePx`, immediately return `isPinned: false`.
     - If `distanceToBottom <= repinDistancePx`, return `isPinned: true`.
     - If `distanceToBottom > unpinDistancePx`, return `isPinned: false`.
     - Otherwise keep `currentPinned` (hysteresis deadband prevents flickering near the boundary).
   - `computeKeyboardResizeScrollTop(input: { prevClientHeight: number; nextClientHeight: number; currentScrollTop: number; scrollHeight: number; isPinned: boolean }): number | null`:
     - When `isPinned` is `true`, always return `Math.max(0, scrollHeight - nextClientHeight)` so the newest message stays glued to the top of the composer as the keyboard opens or closes.
     - When `isPinned` is `false` and container shrinks (`delta = prevClientHeight - nextClientHeight > 0`), return `Math.min(Math.max(0, scrollHeight - nextClientHeight), currentScrollTop + delta)` so the visible text above the keyboard does not get covered unexpectedly; when container grows while unpinned, return `null` (preserve user's reading position).
   - `shouldDismissKeyboardOnDrag(startY: number, currentY: number, thresholdPx = CHAT_SCROLL_DEFAULTS.keyboardDragDismissPx): boolean` — returns `Math.abs(currentY - startY) >= thresholdPx`.

2. **Shared Hook (`ui/src/hooks/useChatScrollController.ts`)**:
   - Inputs: `{ containerRef, textareaRef, isStreaming, contentVersion, onDismissOverlay?: () => void }`.
   - Manages:
     - `isPinnedToBottom` (state + ref for zero-stale closures) and `hasUnreadBelow` (becomes `true` when `contentVersion` updates while `!isPinnedToBottom`, resets to `false` when re-pinned).
     - `ResizeObserver` on `containerRef.current`: uses `computeKeyboardResizeScrollTop` to adjust `scrollTop` smoothly in-frame when container height changes (keyboard open/close or composer growth).
     - `scrollToBottom(behavior: 'auto' | 'smooth' = 'auto')`: sets `isProgrammaticRef`, updates `scrollTop` / `scrollTo`, re-pins `isPinnedToBottom = true`, clears `hasUnreadBelow = false`.
     - Touch drag-to-dismiss (`onTouchStart`, `onTouchMove`): tracks touch start Y; once `shouldDismissKeyboardOnDrag` triggers and textarea is focused (and `window.getSelection()?.toString()` is empty), blurs `textareaRef.current` smoothly (`keyboardDismissMode = .onDrag` feel).
     - Canvas tap-to-dismiss (`onCanvasClick`): if click target is not an interactive control (`button`, `a`, `input`, `textarea`, `select`, `summary`, `[role="button"]`, `pre`, `code`) and selection is empty, blurs `textareaRef.current` and calls `onDismissOverlay?.()` (closing `+` tray).
     - Streaming follow effect: when `contentVersion` changes and `isPinnedToBottomRef.current` is `true`, schedules a single `rAF` scroll to bottom with `'auto'` behavior — zero scroll fighting if the user scrolled away!

3. **Floating Scroll-to-Bottom Pill (`ui/src/components/chat/ScrollToBottomPill.tsx`)**:
   - Renders above the composer's bottom-right corner (`pointer-events-auto`) with smooth opacity/translate transition when `!isPinnedToBottom`.
   - Displays a down-arrow icon; when `hasUnreadBelow || isStreaming`, expands into a sleek frosted-glass pill with an animated indigo dot and localized label ("有新消息" / "New messages").

---

### 3.3 Layer C: 60fps Streaming & Memoized Rendering Pipeline

**Files**: `ui/src/utils/markdownStreamHelper.ts`, `ui/src/components/chat/MarkdownContent.tsx`, `ui/src/components/chat/PlaygroundTurnItem.tsx`, `ui/src/components/chat/GroupChatMessageItem.tsx`, `ui/src/components/AgentGroupChatView.tsx`

1. **Safe Block-Level Streaming Markdown Splitter (`ui/src/utils/markdownStreamHelper.ts`)**:
   - Function signature:
     ```ts
     export interface StreamingMarkdownPartition {
       stableBlocks: string[];
       activeBlock: string;
     }

     export function splitStableMarkdownBlocks(content: string): StreamingMarkdownPartition;
     ```
   - Algorithm (linear $O(L)$ single pass over lines):
     - Tracks fenced code block state (`fenceChar: '`' | '~' | null`, `fenceLength: number`, opening fence with 0–3 leading spaces and closing fence of at least `fenceLength` matching chars).
     - Lines inside an open code fence are NEVER split, even across blank lines.
     - Outside code fences, encountering a blank line (`line.trim() === ''`) commits the current non-empty block buffer into `blocks` and starts a new empty trailing buffer.
     - After scanning all lines:
       - If the trailing buffer is non-empty, push it to `blocks`.
       - If the content ended with one or more blank lines outside an open fence (meaning the last block is already closed and the next paragraph hasn't started yet), push `''` as the trailing active slot.
       - Partition rule: when `blocks.length <= 1`, return `{ stableBlocks: [], activeBlock: blocks[0] ?? '' }`; otherwise return `{ stableBlocks: blocks.slice(0, -1), activeBlock: blocks[blocks.length - 1] }`.
   - Guarantees:
     - `stableBlocks` entries are strictly append-only and immutable once closed, so `React.memo`-wrapped `MemoizedMarkdownBlock` components skip re-parsing historical paragraphs/code blocks on every subsequent SSE frame.
     - Unclosed fenced code blocks and GFM tables (which contain no internal blank lines) remain intact inside `activeBlock` until naturally terminated.

2. **Incremental `MarkdownContent.tsx`**:
   - Preserve `const REMARK_PLUGINS`, `const MARKDOWN_COMPONENTS`, and `React.memo` export (existing test invariant).
   - Add optional prop `isStreaming?: boolean` (default `false`).
   - When `isStreaming === false`: renders a single `<ReactMarkdown>` identical to today (zero regression for `LogsView`, `ConversationView`, and completed messages).
   - When `isStreaming === true`: partitions `content` via `splitStableMarkdownBlocks(content)`, renders each entry in `stableBlocks` via `MemoizedMarkdownBlock` (keyed by block index), and renders `activeBlock` with a subtle trailing breathing cursor indicator (`.streaming-cursor`).

3. **Memoized Message Components**:
   - `PlaygroundTurnItem.tsx` (`React.memo`): isolates every turn in `PlaygroundView` so streaming updates to turn `N` cause **0 re-renders** of turns `0..N-1`. Receives stable callbacks and `isStreamingTurn: boolean`, `isLatestAssistant: boolean`, `isActionsExpanded: boolean`.
   - `GroupChatMessageItem.tsx` (`React.memo`): isolates every message in `AgentGroupChatView` with the same 0-rerender guarantee during multi-agent relay streaming.

4. **Eliminate Synchronous `localStorage` Writes During `AgentGroupChatView` Streaming**:
   - Separate in-memory UI state updates from `localStorage` persistence:
     - `setSessionInMemory(updated: GroupChatSession)` — updates React `sessions` state via `upsertGroupChatSession` WITHOUT calling `saveGroupChatSessionsToStorage`.
     - `persistSession(updated: GroupChatSession)` — updates React state AND calls `saveGroupChatSessionsToStorage`.
   - During the SSE chunk loop in `executeSpeakerQueue`:
     - Buffer incoming text/thinking/grounding/token deltas in local variables and coalesce UI updates with `requestAnimationFrame` (`scheduleStreamingAgentUpdate`), calling `setSessionInMemory`.
     - Call `cancelAnimationFrame` + `persistSession` ONLY when:
       1. The user sends a new message,
       2. An agent's turn finishes normally (`parsed.cleanContent`),
       3. An agent's turn errors, or
       4. The user clicks Stop / aborts / switches session (flushing partial accumulated text so nothing is lost).

---

### 3.4 Layer D: WeChat-Style Mobile UI, Single Header, Composer & `+` Tray

**Files**: `ui/src/hooks/useAutoResizeTextarea.ts`, `ui/src/components/chat/ChatPlusTray.tsx`, `ui/src/components/PlaygroundView.tsx`, `ui/src/components/AgentGroupChatView.tsx`, `ui/src/index.css`

1. **Unified Mobile Single Header (`< 768px`, `h-12` + `chat-header-safe-top`)**:
   - **`PlaygroundView` Mobile Header**:
     - Left: `<` Back button (`onClick={() => onMobileBack?.()}`) + History Drawer toggle icon (`PanelLeft`).
     - Center: Compact two-line stack — session title (`text-[14px] font-semibold truncate`, tap to rename) over subtle model subtitle (`text-[11px] text-[var(--text-muted)] font-mono truncate` + amber/blue micro-dots when Thinking/Search are enabled; tapping subtitle opens Run Settings drawer).
     - Right: New Chat (`+`) button + Settings Drawer toggle (`SlidersHorizontal`).
   - **`AgentGroupChatView` Mobile Header**:
     - Left: `<` Back button (`onClick={() => onMobileBack?.()}`) + Sessions Drawer toggle (`PanelLeft`).
     - Center: Roundtable title over dynamic subtitle (`"{N} 位专家在席"` normally; `"🎙️ {name} 正在发言..."` with pulse dot while streaming).
     - Right: Roster Drawer toggle (`Users` + active count badge).
   - Desktop (`>= 768px`) keeps the existing toolbar row unchanged (`md:` layout).

2. **WeChat-Style Mobile Message Bubbles (`< 768px`) vs Workbench Rows (`>= 768px`)**:
   - **Mobile `PlaygroundTurnItem`**:
     - Canvas background uses `bg-[var(--bg-canvas)] md:bg-[var(--bg-surface)]` so bubbles pop naturally with WeChat-style contrast.
     - **User Turn**: Right-aligned bubble (`ml-auto max-w-[82%] rounded-2xl rounded-tr-sm bg-indigo-600 text-white px-3.5 py-2.5 text-[15px] leading-relaxed shadow-xs`); image/file attachments appear cleanly above/inside the bubble; tap bubble to toggle a compact inline action row (Copy / Edit / Rerun / Delete).
     - **Assistant Turn**: Left-aligned bubble (`mr-auto max-w-[92%] rounded-2xl rounded-tl-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-[15px] leading-relaxed shadow-2xs`); embeds `ThinkingBlock`, `MarkdownContent` (`isStreaming={isStreamingTurn}`), and `GroundingSourcesBlock`.
     - Before first content/thinking token arrives, displays a compact three-dot typing bubble (`.chat-typing-dots`) instead of raw monospace `"Generating response..."`.
     - **Touch Actions**: Latest completed assistant reply shows a sleek subtle footer bar (Copy / Regenerate / Latency pill); older turns reveal Copy / Edit / Rerun / Delete on tap (only when no text is selected).
   - **Mobile `GroupChatMessageItem`**:
     - Preserves user right-aligned indigo bubbles and left-aligned expert bubbles with gradient avatars, compact role/model chips, `15px` readable prose on mobile (`text-[15px] md:text-xs`), three-dot typing indicator when an agent has started their turn with empty content, and tap-to-toggle actions on older messages.
   - **Desktop (`>= 768px`)**: Preserves existing AI Studio full-width turn rows + hover floating action pills in `PlaygroundView`, and existing desktop card styling in `AgentGroupChatView`.

3. **Single-Line Auto-Growing Pill Composer + Mutually Exclusive `+` Tray**:
   - **Single `<textarea>` Instance** (preserved directly inside `PlaygroundView.tsx` and `AgentGroupChatView.tsx` so resizing across 768px never loses draft text or IME focus, and existing static textarea invariants remain intact):
     - `useAutoResizeTextarea`: on mobile (`< 768px`), dynamically computes `scrollHeight` clamped between `40px` (1 line) and `120px` (~5 lines), resetting immediately to `40px` when `inputPrompt` becomes `''`.
     - `enterKeyHint={isMobile ? 'enter' : 'send'}`.
     - `handleKeyDown`: on mobile (`isMobileScreenOrDevice()`), `Enter` inserts a newline naturally; on desktop, `Enter` (without `Shift` and `!isComposing`) sends.
   - **Mobile Composer Bar (`< 768px`, `~52px` single row)**:
     - Optional compact attachment chips / active tool pills (`Thinking ×`, `Search ×`) float cleanly above the input row only when non-empty.
     - Single horizontal row aligned to bottom (`items-end gap-2`):
       - Left: Circular `[ + ]` toggle button (rotates 45° smoothly when tray is open).
       - Center: Auto-growing rounded-2xl pill `<textarea>` (`text-base md:text-xs`).
       - Right: Circular Send (`↑` / `Send`) or Stop (`Square`) button (`w-10 h-10 rounded-full shrink-0`), using `onPointerDown={(e) => { if (isMobileScreenOrDevice()) e.preventDefault(); }}` to prevent iOS premature blur before `onClick`, then calling `textareaRef.current?.blur()` after committing the turn so the keyboard glides down cleanly.
   - **Shared `ChatPlusTray.tsx` (Mobile only, `md:hidden`)**:
     - Smooth CSS height/opacity slide-up panel beneath the composer bar (mutually exclusive with soft keyboard: opening tray blurs textarea; focusing textarea closes tray).
     - **`PlaygroundView` Tray Items** (4-column icon grid, 2 rows):
       - Row 1: `图片/文件` (triggers hidden file input), `深度思考` (active amber highlight toggle), `联网搜索` (active blue highlight toggle), `模型设置` (opens Settings drawer).
       - Row 2: `复制会话` (`Make a copy`), `清空消息` (`Clear Chat`), `原始模式` (toggle badge), `导出代码` (opens Code modal). *(New Chat lives directly in the mobile top header for 1-tap access without duplication.)*
     - **`AgentGroupChatView` Tray Items**:
       - Top horizontal quick-scroll strip: `@专家名` mention pills (tapping appends `@Name ` and focuses textarea, closing tray smoothly).
       - 4-column action grid: `再讨论一轮`, `总结纪要`, `成员阵容` (opens Right drawer), `切换模板` (opens Left drawer).
   - **Desktop (`>= 768px`)**: Retains the full PromptBox bottom toolbar (`Attach`, `Tools` popover, chips, `Run ⏎`) in `PlaygroundView` and the inline quick-actions + `@` bar in `AgentGroupChatView`.

4. **GPU-Accelerated Mobile Drawers & Micro-Animations (`ui/src/index.css`)**:
   - Mobile History / Settings / Roster drawers stay mounted in a lightweight transition container or animate with `transform: translate3d(...)` (`duration-200 ease-out`) and fading backdrop overlay, using full viewport height (`top-0 bottom-0` + safe-area insets) inside immersive mobile chat.
   - Add CSS keyframes in `ui/src/index.css`:
     - `@keyframes chat-bubble-in`: subtle 6px upward fade-in (`180ms cubic-bezier(0.22, 1, 0.36, 1)`).
     - `@keyframes chat-typing-bounce`: staggered 3-dot pulse for pre-first-token waiting state.
     - `@keyframes chat-cursor-blink`: soft breathing cursor at the tail of streaming Markdown.
     - `@media (prefers-reduced-motion: reduce)`: disables entrance/typing animations cleanly.

---

## 4. Edge Cases & Error Handling

1. **IME Composition Safety**: Never intercept `Enter` when `e.nativeEvent.isComposing` is `true` (or `keyCode === 229`).
2. **Text Selection Protection**: When `window.getSelection()?.toString().trim()` is non-empty, both canvas tap-to-dismiss and bubble tap-to-toggle-actions are no-ops so mobile copy/select flows work smoothly.
3. **Stream Abort, Unmount & Session Switch**:
   - Cancel any pending `requestAnimationFrame` handle in both `PlaygroundView` and `AgentGroupChatView` on abort, stream finish, session switch, or unmount.
   - In `AgentGroupChatView`, always invoke `persistSession(currentSession)` in the `finally` / abort branch if any partial message was streamed, preventing data loss when stopping mid-reply.
4. **Empty / Error / Fallback Payloads**:
   - Keep `PlaygroundView`'s `parseStreamingFallbackPayload` and inline SSE error handling completely intact.
   - Keep `AgentGroupChatView`'s error message handling and speaker queue advancement intact, writing the error state to `localStorage` once per failed turn.
5. **Existing Static Test Compatibility**:
   - Preserved untouched:
     - `ui/index.html` viewport meta content.
     - `ui/src/index.css` 16px mobile input guard, `--app-viewport-height`, `--app-viewport-offset-top`, `.app-shell-viewport`, `.composer-safe-bottom`.
     - `ui/src/App.tsx` `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, `'focusin'`, `visualViewport` listeners, `EffortSelector` secondary header markup.
     - `ui/src/components/PlaygroundView.tsx` `text-base md:text-xs` on both textareas, `onFocus={handlePromptFocus}`, `onBlur={handlePromptBlur}`, `composer-safe-bottom`, `min-h-full flex flex-col justify-end`, `if (isStreaming) return;`, `parseStreamingFallbackPayload`.
     - `ui/src/components/chat/MarkdownContent.tsx` `const REMARK_PLUGINS`, `const MARKDOWN_COMPONENTS`, `React.memo`.
     - `ui/src/components/AgentGroupChatView.tsx` zero `scrollIntoView` usage, `onFocus={handlePromptFocus}`, `onBlur={handlePromptBlur}`, `composer-safe-bottom`, `text-base md:text-xs`, template icons & grounding metadata capture.
   - **Intentional Contract Update in `tests/agentGroupChat.test.ts`**:
     - Update the 3 static assertions tied to the superseded mobile dual-header (`<AgentGroupChatView key={refreshTrigger} adminKey={adminKey} />` without `onMobileBack` and `fixed left-0/right-0 top-12 bottom-0 z-30`) to assert the approved single-header contract (`onMobileBack={handleMobileBack}` and full-height `top-0 bottom-0` mobile drawers).

---

## 5. Verification & Testing Plan

1. **New Unit Test Suites**:
   - `tests/chatScrollHelper.test.ts`:
     - `computeDistanceToBottom` boundary cases (overflow, underflow, zero).
     - `resolveStickyScrollState` hysteresis: unpinning immediately on upward scroll intent (`>= 4px`), staying pinned within `24px`, unpinning beyond `48px`, ignoring programmatic scroll events.
     - `computeKeyboardResizeScrollTop`: pinned anchor clamping on keyboard open & close; unpinned viewport shrink delta compensation; preserving unpinned scroll when keyboard closes.
     - `shouldDismissKeyboardOnDrag`: below/at/above 12px threshold.
   - `tests/markdownStreamHelper.test.ts`:
     - Single paragraph, multi-paragraph blank-line splitting, fenced code blocks (`` ``` `` and `~~~`) kept intact across internal blank lines, unclosed code fence staying in `activeBlock`, GFM tables kept intact, empty string.
   - Extend `tests/mobileViewportHelper.test.ts`:
     - `createViewportRafScheduler`: coalescing multiple syncs into 1 rAF call, `'reset'` precedence over `'sync'`, cancellation before frame fires.
     - `syncMobileVisualViewport` diff guard skipping redundant DOM writes when snapshot is unchanged.
     - Static DOM/CSS invariants verifying `.app-shell-viewport` applies `top: var(--app-viewport-offset-top, 0px)`, `App.tsx` hides global header on mobile immersive chat and passes `onMobileBack`, and `AgentGroupChatView` uses rAF-batched updates without writing `localStorage` inside the SSE chunk loop.
2. **Full Verification Gate**:
   - `npm run format:check` (Prettier clean across all modified/added files).
   - `npm run check` (`typecheck:worker`, `typecheck:ui`, `format:check`, and full Vitest suite green with zero `any`).
   - `npm run build` (Vite production bundle compiles cleanly).
