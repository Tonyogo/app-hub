# Discover Mobile Chat Experience & Smooth Streaming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Deliver a WeChat-grade mobile chat experience (`< 768px`) and 60fps streaming/scrolling engine across both Discover chat apps (`PlaygroundView` and `AgentGroupChatView`) while preserving the desktop (`>= 768px`) multi-column workbenches.

**Architecture:** Extract deterministic pure helpers (`mobileViewportHelper.ts`, `chatScrollHelper.ts`, `markdownStreamHelper.ts`), reusable React hooks (`useChatScrollController`, `useAutoResizeTextarea`), and memoized UI primitives (`MarkdownContent`, `ScrollToBottomPill`, `ChatPlusTray`, `PlaygroundTurnItem`, `GroupChatMessageItem`). Wire both `PlaygroundView` and `AgentGroupChatView` into a unified single-bar immersive mobile shell (`App.tsx` + `index.css`) with rAF-coalesced viewport tracking, hysteresis sticky-scroll, touch-to-dismiss keyboard gestures, and deferred `localStorage` persistence during streaming.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vite 5, Vitest, Lucide Icons, `react-markdown` + `remark-gfm`.

**Spec:** `docs/superpowers/specs/2026-11-21-mobile-chat-experience-design.md`

## Global Constraints

- Zero new external npm dependencies (pure CSS transitions, `visualViewport`, `ResizeObserver`, and `requestAnimationFrame`).
- Zero `any` introduced in any new or modified TypeScript code (`AGENTS.md` Constraint 3).
- Zero backend/Worker (`src/`) changes; strictly frontend (`ui/src/`) and test (`tests/`) scope.
- Keep `ui/index.html` viewport meta tag exact: `width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover` (do NOT add `interactive-widget=resizes-content`).
- Keep `ui/src/index.css` 16px mobile input font-size guard, `--app-viewport-height: 100dvh;`, `--app-viewport-offset-top: 0px;`, `.app-shell-viewport`, and `.composer-safe-bottom` invariants intact.
- Keep single `<textarea>` instances directly inside `PlaygroundView.tsx` and `AgentGroupChatView.tsx` (preserving attribute order `onFocus={handlePromptFocus}` / `onBlur={handlePromptBlur}` before `placeholder` and `text-base md:text-xs`).
- Desktop (`>= 768px`) preserves existing multi-column workbench layouts, desktop toolbars, and `Enter` to send / `Shift + Enter` for newline (with `!e.nativeEvent.isComposing` IME guard).
- Mobile (`< 768px`) uses `enterKeyHint="enter"` (Return inserts newline), Send button guards `onPointerDown` (`e.preventDefault()`) against premature iOS blur, commits turn, locks bottom scroll, then calls `textarea.blur()` to smoothly dismiss the keyboard.
- Every task must keep `npm run typecheck`, `npm run format:check`, and `npm test` green.

## Review Focus

- **Rapid identical `visualViewport` ticks & `'reset'` precedence**: repeated `scroll`/`resize` events in the same frame must coalesce into one rAF execution (`'reset'` wins over `'sync'`), and unchanged `(viewportHeight, offsetTop, isKeyboardOpen)` snapshots must skip redundant DOM style writes (tested in Task 1).
- **Short-thread keyboard close clamping (`scrollHeight <= clientHeight`)**: when messages are shorter than the expanded viewport after keyboard dismissal, `computeKeyboardResizeScrollTop` must return `0` (never negative) while keeping `isPinned` true (tested in Task 2).
- **CRLF, unclosed fences, and 4-backtick nested code blocks during streaming**: `splitStableMarkdownBlocks` must handle `\r\n`, keep unclosed fences intact inside `activeBlock` even across internal blank lines, and not close a 4-backtick fence on an inner 3-backtick line (tested in Task 3).
- **Text-selection protection & single-textarea attribute invariants on `PlaygroundView`**: tapping/dragging while `window.getSelection()?.toString()` is non-empty must not dismiss keyboard or toggle turn actions (verified via pure `hasActiveTextSelection` in Task 2), and existing DOM/CSS static invariants in `tests/mobileViewportHelper.test.ts` must pass untouched (verified in Task 4).
- **Partial turn persistence on abort/error without per-chunk `localStorage` writes in `AgentGroupChatView`**: streaming SSE chunks must batch UI updates via `requestAnimationFrame` without invoking `saveGroupChatSessionsToStorage`, while abort/stop/error/finalize paths always flush the latest session state to storage (tested in Task 5).

---

## File Structure

| File | Action | Responsibility |
| --- | --- | --- |
| `ui/src/utils/mobileViewportHelper.ts` | Modify | Add `ViewportMetricsSnapshot`, `ViewportRafScheduler`, `createViewportRafScheduler`, and `lastSnapshot` diff guard in `syncMobileVisualViewport`. |
| `ui/src/index.css` | Modify | Bind `.app-shell-viewport` to `top: var(--app-viewport-offset-top, 0px); bottom: auto;`, add `.chat-header-safe-top`, bubble/typing/cursor keyframes, GPU drawer transitions, and `prefers-reduced-motion` guard. |
| `ui/src/App.tsx` | Modify | Coalesce viewport listeners via `createViewportRafScheduler` + single 260ms `focusout` settle fallback; change root shell from `fixed inset-0` to `fixed left-0 right-0`; hide `<header>` on `< md` when `isMobileImmersiveChat` and pass `onMobileBack={handleMobileBack}`. |
| `ui/src/utils/chatScrollHelper.ts` | Create | Pure sticky-scroll hysteresis, keyboard-resize scroll anchor math, and drag-to-dismiss threshold calculation. |
| `ui/src/hooks/useChatScrollController.ts` | Create | Shared scroll/ResizeObserver/touch-dismiss/canvas-tap hook for both chat apps. |
| `ui/src/hooks/useAutoResizeTextarea.ts` | Create | Mobile single-line auto-growing textarea hook (`40px`–`120px`). |
| `ui/src/components/chat/ScrollToBottomPill.tsx` | Create | Floating frosted-glass "scroll to bottom / new messages" pill. |
| `ui/src/components/chat/ChatPlusTray.tsx` | Create | Mutually exclusive WeChat-style bottom `+` action grid tray with optional top strip slot. |
| `ui/src/utils/markdownStreamHelper.ts` | Create | Linear-time fence-safe streaming Markdown block splitter `splitStableMarkdownBlocks`. |
| `ui/src/components/chat/MarkdownContent.tsx` | Modify | Support `isStreaming?: boolean` incremental block rendering with `MemoizedMarkdownBlock` and `.streaming-cursor`. |
| `ui/src/components/chat/GroundingSourcesBlock.tsx` | Create | Shared collapsible Google Search grounding sources block reused by both chat item components. |
| `ui/src/components/chat/PlaygroundTurnItem.tsx` | Create | `React.memo` turn renderer: WeChat bubbles + touch actions (`< md`) and AI Studio workbench rows (`>= md`). |
| `ui/src/components/chat/GroupChatMessageItem.tsx` | Create | `React.memo` roundtable message renderer: refined mobile bubbles, typing dots, and touch actions. |
| `ui/src/components/PlaygroundView.tsx` | Modify | Wire single mobile header, `useChatScrollController`, `PlaygroundTurnItem`, single-line auto-growing composer + `ChatPlusTray`, and full-height GPU drawers. |
| `ui/src/components/AgentGroupChatView.tsx` | Modify | Wire single mobile header, `useChatScrollController`, `GroupChatMessageItem`, rAF-batched streaming + deferred `localStorage` persistence, single-line composer + `ChatPlusTray`, and full-height GPU drawers. |
| `ui/src/i18n/locales/zh.ts` & `en.ts` | Modify | Add concise i18n keys for mobile chat UI (e.g., new messages pill, tray action labels, mobile placeholder). |
| `tests/mobileViewportHelper.test.ts` | Modify | Test rAF scheduler, diff guard, CSS `top` offset binding, and mobile immersive shell invariants. |
| `tests/chatScrollHelper.test.ts` | Create | Unit tests for sticky-scroll hysteresis, keyboard anchor math, and drag-dismiss threshold. |
| `tests/markdownStreamHelper.test.ts` | Create | Unit tests for fence-safe streaming block partitioning. |
| `tests/agentGroupChat.test.ts` | Modify | Update mobile single-header/full-height drawer contract assertions and add rAF streaming / no per-chunk storage invariant tests. |

---

### Task 1: Zero-Jitter Mobile Viewport Engine, CSS Motion Primitives & Immersive Shell

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts:310-405`
- Modify: `ui/src/index.css:165-205`
- Modify: `ui/src/App.tsx:330-400`, `770-785`, `950-960`, `1485-1495`
- Modify: `ui/src/components/PlaygroundView.tsx:175-185` (add optional `onMobileBack?: () => void;` prop)
- Modify: `ui/src/components/AgentGroupChatView.tsx:160-170` (add optional `onMobileBack?: () => void;` prop)
- Test: `tests/mobileViewportHelper.test.ts`, `tests/agentGroupChat.test.ts:707-716`

**Interfaces:**
- Consumes: Existing `MinimalViewportWindowLike`, `MinimalViewportDocumentLike`, `VisualViewportSyncResult` in `ui/src/utils/mobileViewportHelper.ts`.
- Produces:
  - `ViewportMetricsSnapshot = VisualViewportSyncResult`
  - `ViewportRafScheduler = { schedule: (mode?: 'sync' | 'reset') => void; cancel: () => void }`
  - `createViewportRafScheduler(onRun: (mode: 'sync' | 'reset') => void, raf?: (cb: () => void) => number, cancelRaf?: (id: number) => void): ViewportRafScheduler`
  - `syncMobileVisualViewport(win?, doc?, lastSnapshot?: ViewportMetricsSnapshot | null): VisualViewportSyncResult`
  - CSS utilities/classes in `ui/src/index.css`: `.app-shell-viewport` (`top: var(--app-viewport-offset-top, 0px); bottom: auto;`), `.chat-header-safe-top`, `.chat-bubble-enter`, `.chat-typing-dots`, `.streaming-cursor`, `.mobile-drawer-panel`, `.mobile-drawer-backdrop`.
  - Optional `onMobileBack?: () => void;` prop passed from `App.tsx` to `PlaygroundView` and `AgentGroupChatView`.

- [x] **Step 1: Write failing unit & invariant tests in `tests/mobileViewportHelper.test.ts`**

Add tests covering:
1. `createViewportRafScheduler` coalesces 3 rapid `schedule('sync')` calls into 1 rAF run, promotes `'sync'` + `'reset'` in the same frame to a single `'reset'` run, and `cancel()` prevents pending execution.
2. `syncMobileVisualViewport(win, doc, prevSnapshot)` skips `style.setProperty` and `setAttribute` when `(viewportHeight, offsetTop, isKeyboardOpen)` matches `prevSnapshot`, while still resetting non-zero `window.scrollY`.
3. CSS invariant: `.app-shell-viewport` declares `top: var(--app-viewport-offset-top, 0px);` and `bottom: auto;`, and `ui/src/index.css` defines `.chat-header-safe-top`, `.chat-bubble-enter`, `.chat-typing-dots`, `.streaming-cursor`, and `prefers-reduced-motion`.
4. `App.tsx` shell invariant: uses `fixed left-0 right-0` (not `fixed inset-0` on the `app-shell-viewport` root), uses `createViewportRafScheduler`, hides `<header>` on mobile when `isMobileImmersiveChat` (`hidden md:flex`), and passes `onMobileBack={handleMobileBack}` to both `PlaygroundView` and `AgentGroupChatView`.

```ts
describe('mobileViewportHelper - createViewportRafScheduler & diff guard', () => {
  it('coalesces multiple calls in one frame, upgrades sync to reset, and supports cancel', () => {
    const callbacks: Array<() => void> = [];
    const canceled: number[] = [];
    const onRun = vi.fn();
    const scheduler = createViewportRafScheduler(
      onRun,
      (cb) => {
        callbacks.push(cb);
        return callbacks.length;
      },
      (id) => {
        canceled.push(id);
      }
    );

    scheduler.schedule('sync');
    scheduler.schedule('sync');
    scheduler.schedule('reset');
    expect(callbacks).toHaveLength(1);
    callbacks[0]();
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun).toHaveBeenCalledWith('reset');

    scheduler.schedule('sync');
    scheduler.cancel();
    expect(canceled).toEqual([2]);
  });

  it('skips redundant DOM mutations when metrics match lastSnapshot while still resetting displaced scroll', () => {
    const setProperty = vi.fn();
    const setAttribute = vi.fn();
    const scrollTo = vi.fn();
    const docEl = { scrollTop: 0, scrollLeft: 0, style: { setProperty }, setAttribute };
    const win = {
      innerHeight: 844,
      scrollX: 0,
      scrollY: 16,
      scrollTo,
      visualViewport: { height: 508, offsetTop: 24, scale: 1 },
    };
    const prev = { viewportHeight: 508, offsetTop: 24, isKeyboardOpen: true };

    const next = syncMobileVisualViewport(win, { documentElement: docEl, body: { scrollTop: 0, scrollLeft: 0 } }, prev);
    expect(next).toEqual(prev);
    expect(setProperty).not.toHaveBeenCalled();
    expect(setAttribute).not.toHaveBeenCalled();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/mobileViewportHelper.test.ts`
Expected: FAIL (`createViewportRafScheduler` is not exported, CSS/App invariants fail).

- [x] **Step 3: Implement `createViewportRafScheduler` and `lastSnapshot` diff guard in `ui/src/utils/mobileViewportHelper.ts`**

Add `ViewportMetricsSnapshot`, `ViewportRafScheduler`, and `createViewportRafScheduler` (falling back to synchronous execution if `requestAnimationFrame` is unavailable in SSR/Node). Update `syncMobileVisualViewport(win?, doc?, lastSnapshot?)` to skip `setProperty`/`setAttribute` when `lastSnapshot` equals `{ viewportHeight, offsetTop, isKeyboardOpen }`, while preserving scroll reset behavior and returning the snapshot.

- [x] **Step 4: Update `ui/src/index.css` viewport pinning and chat motion utilities**

- Update `.app-shell-viewport` to set `top: var(--app-viewport-offset-top, 0px); bottom: auto; height: var(--app-viewport-height, 100dvh); max-height: var(--app-viewport-height, 100dvh);`.
- Add `.chat-header-safe-top { padding-top: env(safe-area-inset-top, 0px); }`.
- Add `@keyframes chat-bubble-in` (6px translateY + opacity, `180ms cubic-bezier(0.22, 1, 0.36, 1)`), `@keyframes chat-typing-bounce` (staggered 3-dot bounce), `@keyframes chat-cursor-blink` (breathing streaming cursor), `.chat-bubble-enter`, `.chat-typing-dots`, `.streaming-cursor`, and `@media (prefers-reduced-motion: reduce)` disabling animations cleanly.

- [x] **Step 5: Wire `App.tsx` immersive shell, rAF viewport scheduler, and `onMobileBack` props**

- Add optional `onMobileBack?: () => void;` to `PlaygroundViewProps` (`ui/src/components/PlaygroundView.tsx`) and `AgentGroupChatViewProps` (`ui/src/components/AgentGroupChatView.tsx`).
- In `ui/src/App.tsx`:
  - Replace the 6 stacked `focusInTimer*` / `focusOutTimer*` timeouts with `createViewportRafScheduler` (maintaining `lastSnapshot` ref and a single 260ms `focusout` settle fallback timer). Keep `'focusin'`, `'focusout'`, `'resize'`, and `visualViewport` `'resize'`/`'scroll'` event listeners intact.
  - Change root container from `fixed inset-0` to `fixed left-0 right-0` alongside `app-shell-viewport`.
  - Compute `const isMobileImmersiveChat = activeTab === 'discover' && (discoverSubView === 'playground' || discoverSubView === 'agentGroupChat') && !isConfigModalOpen;`.
  - Apply `${isMobileImmersiveChat ? 'hidden md:flex' : 'flex'}` to `<header>`.
  - Pass `onMobileBack={handleMobileBack}` to `<PlaygroundView>` and `<AgentGroupChatView>`.
- Update the single line in `tests/agentGroupChat.test.ts:713` to assert `<AgentGroupChatView key={refreshTrigger} adminKey={adminKey} onMobileBack={handleMobileBack} />` per the spec's approved single-header contract.

- [x] **Step 6: Verify tests, typecheck, and formatting pass**

Run: `npx vitest run tests/mobileViewportHelper.test.ts tests/agentGroupChat.test.ts && npm run typecheck:ui`
Expected: PASS (0 errors).

- [x] **Step 7: Commit Task 1**

```bash
git add ui/src/utils/mobileViewportHelper.ts ui/src/index.css ui/src/App.tsx ui/src/components/PlaygroundView.tsx ui/src/components/AgentGroupChatView.tsx tests/mobileViewportHelper.test.ts tests/agentGroupChat.test.ts
git commit -m "feat(ui): pin mobile visualViewport offset, coalesce viewport sync via rAF, and hide mobile double header for chat apps

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Smart Sticky-Scroll Engine, Gesture Controller & Shared Chat Controls

**Files:**
- Create: `ui/src/utils/chatScrollHelper.ts`
- Create: `ui/src/hooks/useChatScrollController.ts`
- Create: `ui/src/hooks/useAutoResizeTextarea.ts`
- Create: `ui/src/components/chat/ScrollToBottomPill.tsx`
- Create: `ui/src/components/chat/ChatPlusTray.tsx`
- Test: `tests/chatScrollHelper.test.ts`

**Interfaces:**
- Consumes: `isMobileScreenOrDevice` from `ui/src/utils/mobileViewportHelper.ts`.
- Produces:
  - `CHAT_SCROLL_DEFAULTS = { unpinDistancePx: 48, repinDistancePx: 24, upwardIntentDeltaPx: 4, keyboardDragDismissPx: 12 } as const`
  - `computeDistanceToBottom(scrollHeight: number, scrollTop: number, clientHeight: number): number`
  - `resolveStickyScrollState(input: { currentPinned: boolean; prevScrollTop: number; nextScrollTop: number; scrollHeight: number; clientHeight: number; isProgrammatic: boolean }): { isPinned: boolean; distanceToBottom: number }`
  - `computeKeyboardResizeScrollTop(input: { prevClientHeight: number; nextClientHeight: number; currentScrollTop: number; scrollHeight: number; isPinned: boolean }): number | null`
  - `shouldDismissKeyboardOnDrag(startY: number, currentY: number, thresholdPx?: number): boolean`
  - `hasActiveTextSelection(win?: { getSelection?: () => { toString: () => string } | null } | null): boolean`
  - `useChatScrollController(options: { containerRef: RefObject<HTMLDivElement | null>; textareaRef: RefObject<HTMLTextAreaElement | null>; isStreaming: boolean; contentVersion: string | number; onDismissOverlay?: () => void }): { isPinnedToBottom: boolean; hasUnreadBelow: boolean; scrollToBottom: (behavior?: 'auto' | 'smooth') => void; handleScroll: () => void; handleTouchStart: (e: React.TouchEvent<HTMLDivElement>) => void; handleTouchMove: (e: React.TouchEvent<HTMLDivElement>) => void; handleCanvasClick: (e: React.MouseEvent<HTMLDivElement>) => void }`
  - `useAutoResizeTextarea(textareaRef: RefObject<HTMLTextAreaElement | null>, value: string, options?: { minHeightPx?: number; maxHeightPx?: number }): void`
  - `<ScrollToBottomPill visible: boolean; hasNewContent: boolean; label: string; onClick: () => void />`
  - `ChatPlusTrayItem = { id: string; label: string; icon: React.ReactNode; active?: boolean; activeTone?: 'amber' | 'blue' | 'indigo' | 'rose'; disabled?: boolean; onClick: () => void }`
  - `<ChatPlusTray open: boolean; items: ChatPlusTrayItem[]; topSlot?: React.ReactNode />`

- [x] **Step 1: Write failing unit tests in `tests/chatScrollHelper.test.ts`**

Write tests asserting:
1. `computeDistanceToBottom(1000, 600, 400)` → `0`; `computeDistanceToBottom(300, 0, 600)` → `0`; `computeDistanceToBottom(1000, 500, 400)` → `100`.
2. `resolveStickyScrollState`:
   - Preserves `currentPinned` when `isProgrammatic` is `true`.
   - Immediately unpins (`isPinned: false`) on upward user scroll (`prevScrollTop: 500, nextScrollTop: 492`, `distanceToBottom: 32 > 24`).
   - Stays pinned within deadband (`distanceToBottom: 36`, `currentPinned: true`, downward/zero delta).
   - Unpins beyond `48px` (`distanceToBottom: 60`).
   - Re-pins when scrolling back within `<= 24px`.
3. `computeKeyboardResizeScrollTop`:
   - When `isPinned: true` and keyboard opens (`prevClientHeight: 700, nextClientHeight: 400, scrollHeight: 1200`), returns `800`.
   - When `isPinned: true` and short thread expands on keyboard dismiss (`prevClientHeight: 400, nextClientHeight: 700, scrollHeight: 350`), returns `0` (never negative).
   - When `isPinned: false` and keyboard opens (`delta = 250`, `currentScrollTop: 200`, `scrollHeight: 1200`), compensates by `+250` → `450` (clamped to `maxScrollTop`).
   - When `isPinned: false` and keyboard closes (`delta < 0`), returns `null` (preserves reading position).
4. `shouldDismissKeyboardOnDrag(300, 311)` → `false`; `shouldDismissKeyboardOnDrag(300, 312)` → `true`; `shouldDismissKeyboardOnDrag(300, 285)` → `true`.
5. `hasActiveTextSelection({ getSelection: () => ({ toString: () => 'selected text' }) })` → `true`; empty/whitespace selection or `null` window → `false`.

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/chatScrollHelper.test.ts`
Expected: FAIL (`Cannot find module '../ui/src/utils/chatScrollHelper'`).

- [x] **Step 3: Implement `ui/src/utils/chatScrollHelper.ts`**

Implement the four exported pure functions and `CHAT_SCROLL_DEFAULTS` with explicit TypeScript types and zero `any`.

- [x] **Step 4: Run unit tests to verify pure logic passes**

Run: `npx vitest run tests/chatScrollHelper.test.ts`
Expected: PASS.

- [x] **Step 5: Implement hooks and shared UI controls**

- Create `ui/src/hooks/useChatScrollController.ts`:
  - Uses `ResizeObserver` on `containerRef.current` calling `computeKeyboardResizeScrollTop` whenever `clientHeight` changes.
  - Marks programmatic scroll via a ref cleared on the next frame so `handleScroll` never misclassifies auto-follow as user scrolling.
  - On `contentVersion` change: if `isPinnedToBottomRef.current` is `true`, schedules a single `rAF` `scrollToBottom('auto')`; otherwise sets `hasUnreadBelow = true`.
  - On `handleTouchMove`: if `shouldDismissKeyboardOnDrag` triggers while `document.activeElement === textareaRef.current` and `window.getSelection()?.toString().trim()` is empty, calls `textareaRef.current?.blur()`.
  - On `handleCanvasClick`: ignores clicks originating inside `button, a, input, textarea, select, summary, [role="button"], pre, code` or when text selection is non-empty; otherwise blurs `textareaRef.current` and calls `onDismissOverlay?.()`.
- Create `ui/src/hooks/useAutoResizeTextarea.ts`:
  - On mobile (`window.innerWidth < 768`), resets `el.style.height = 'auto'` and clamps `el.scrollHeight` to `[minHeightPx (40), maxHeightPx (120)]`, setting `overflowY` to `'auto'` only when content exceeds `maxHeightPx`. On desktop (`>= 768px`), clears inline height override so desktop rows CSS applies cleanly.
- Create `ui/src/components/chat/ScrollToBottomPill.tsx`: frosted-glass floating button positioned above bottom-right of composer, showing down-arrow and expanding with an animated indigo pulse dot + `label` when `hasNewContent` is `true`.
- Create `ui/src/components/chat/ChatPlusTray.tsx`: mobile-only (`md:hidden`) animated bottom tray (`grid-cols-4 gap-3`) with optional `topSlot` (used for `@` mentions in Agent Roundtable) and active badge tinting (`amber`, `blue`, `indigo`, `rose`).

- [x] **Step 6: Verify typecheck and tests pass**

Run: `npm run typecheck:ui && npx vitest run tests/chatScrollHelper.test.ts`
Expected: PASS (0 TS errors).

- [x] **Step 7: Commit Task 2**

```bash
git add ui/src/utils/chatScrollHelper.ts ui/src/hooks/useChatScrollController.ts ui/src/hooks/useAutoResizeTextarea.ts ui/src/components/chat/ScrollToBottomPill.tsx ui/src/components/chat/ChatPlusTray.tsx tests/chatScrollHelper.test.ts
git commit -m "feat(ui): add sticky-scroll gesture engine, auto-resize textarea hook, and shared mobile chat controls

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: 60fps Block-Memoized Streaming Markdown & Memoized Message Item Components

**Files:**
- Create: `ui/src/utils/markdownStreamHelper.ts`
- Modify: `ui/src/components/chat/MarkdownContent.tsx`
- Create: `ui/src/components/chat/GroundingSourcesBlock.tsx`
- Create: `ui/src/components/chat/PlaygroundTurnItem.tsx`
- Create: `ui/src/components/chat/GroupChatMessageItem.tsx`
- Test: `tests/markdownStreamHelper.test.ts`

**Interfaces:**
- Consumes: `PlaygroundChatTurn`, `GroundingMetadata` (`ui/src/utils/playgroundChatHelper.ts`); `GroupChatMessage` (`ui/src/utils/agentGroupChatHelper.ts`); `formatFileSize` (`ui/src/utils/fileAttachmentHelper.ts`); `hasActiveTextSelection` (`ui/src/utils/chatScrollHelper.ts`); `ThinkingBlock` (`ui/src/components/chat/ThinkingBlock.tsx`); `MarkdownContent` (`ui/src/components/chat/MarkdownContent.tsx`).
- Produces:
  - `StreamingMarkdownPartition = { stableBlocks: string[]; activeBlock: string }`
  - `splitStableMarkdownBlocks(content: string): StreamingMarkdownPartition`
  - `MarkdownContentProps = { content: string; className?: string; isStreaming?: boolean }`
  - `GroundingSourcesBlockProps = { metadata: GroundingMetadata }` (shared by both chat items, removing duplicate copies from `PlaygroundView` and `AgentGroupChatView`)
  - `PlaygroundTurnItemProps = { turn: PlaygroundChatTurn; index: number; showAuthorHeader: boolean; isStreamingTurn: boolean; isLatestAssistant: boolean; isRawMode: boolean; isEditing: boolean; editingText: string; isCopied: boolean; isActionsExpanded: boolean; onToggleActions: (turnId: string) => void; onStartEdit: (turnId: string, content: string) => void; onChangeEditText: (text: string) => void; onSaveEdit: (turnId: string) => void; onCancelEdit: () => void; onRegenerate: (index: number) => void; onCopy: (turnId: string, content: string) => void; onDelete: (turnId: string) => void; onPreviewImage: (url: string) => void }`
  - `GroupChatMessageItemProps = { msg: GroupChatMessage; isStreamingMessage: boolean; isCopied: boolean; isActionsExpanded: boolean; onToggleActions: (msgId: string) => void; onCopy: (msgId: string, content: string) => void; onRetryAgent: (agentId: string) => void; onDelete: (msgId: string) => void }`

- [x] **Step 1: Write failing unit tests in `tests/markdownStreamHelper.test.ts`**

Test assertions:
1. Empty string → `{ stableBlocks: [], activeBlock: '' }`.
2. Single paragraph without blank lines → `{ stableBlocks: [], activeBlock: 'Hello world' }`.
3. Two paragraphs separated by blank line (both `\n\n` and `\r\n\r\n`) → `{ stableBlocks: ['First paragraph'], activeBlock: 'Second paragraph' }`.
4. Trailing blank line after completed paragraph (`'Para 1\n\n'`) → `{ stableBlocks: ['Para 1'], activeBlock: '' }` (so appending next token never mutates `stableBlocks`).
5. Fenced code block containing internal blank lines (`` ```ts\nconst a = 1;\n\nconst b = 2;\n``` ``) stays in a single block (never split mid-code), and once followed by `\n\nNext para`, the entire code block moves intact into `stableBlocks`.
6. Unclosed fenced code block with internal blank lines (`'Intro\n\n```py\ndef f():\n\n    return 1'`) places `'Intro'` in `stableBlocks` and keeps the entire unclosed fence in `activeBlock`.
7. 4-backtick outer fence containing a 3-backtick inner line + blank line does NOT close early on the 3-backtick line; tilde `~~~` fences are also handled symmetrically.
8. GFM table block followed by `\n\nSummary` moves the full intact table into `stableBlocks` and `'Summary'` into `activeBlock`.

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/markdownStreamHelper.test.ts`
Expected: FAIL (`Cannot find module '../ui/src/utils/markdownStreamHelper'`).

- [x] **Step 3: Implement `splitStableMarkdownBlocks` in `ui/src/utils/markdownStreamHelper.ts`**

Implement linear single-pass line scanner normalizing `\r\n` to `\n`, matching opening fence `/^[ ]{0,3}(`{3,}|~{3,})/` and closing fence of `>= fenceLength` matching characters with only optional trailing whitespace, emitting blocks at blank lines outside open fences, and partitioning via `blocks.length <= 1 ? { stableBlocks: [], activeBlock: blocks[0] ?? '' } : { stableBlocks: blocks.slice(0, -1), activeBlock: blocks[blocks.length - 1] }`.

- [x] **Step 4: Run `tests/markdownStreamHelper.test.ts` to verify it passes**

Run: `npx vitest run tests/markdownStreamHelper.test.ts`
Expected: PASS.

- [x] **Step 5: Upgrade `ui/src/components/chat/MarkdownContent.tsx` for incremental streaming**

- Keep `const REMARK_PLUGINS`, `const MARKDOWN_COMPONENTS`, and `export default MarkdownContent` (`React.memo`) intact.
- Add `isStreaming?: boolean` (default `false`) to `MarkdownContentProps`.
- Add internal `MemoizedMarkdownBlock = React.memo(({ block }: { block: string }) => <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>{block}</ReactMarkdown>)`.
- When `!isStreaming`, render the single `<ReactMarkdown>` directly (exact existing path).
- When `isStreaming`, split via `splitStableMarkdownBlocks(content)`, render `stableBlocks` using `MemoizedMarkdownBlock` (keyed by index), render `activeBlock` (if non-empty) inside `<ReactMarkdown>`, and append `<span className="streaming-cursor" aria-hidden="true" />` when `isStreaming` is active.

- [x] **Step 6: Create shared `GroundingSourcesBlock.tsx` and memoized `PlaygroundTurnItem.tsx` & `GroupChatMessageItem.tsx`**

- `ui/src/components/chat/GroundingSourcesBlock.tsx`: extracted shared collapsible Google Search sources block used by both `PlaygroundTurnItem` and `GroupChatMessageItem`.
- `ui/src/components/chat/PlaygroundTurnItem.tsx` (`React.memo`):
  - Mobile (`< md`): user turns render right-aligned indigo rounded-2xl bubbles (`ml-auto max-w-[82%] rounded-tr-sm text-[15px] leading-relaxed`); assistant turns render left-aligned surface rounded-2xl bubbles (`mr-auto max-w-[92%] rounded-tl-sm text-[15px] leading-relaxed`); pre-first-token streaming shows `.chat-typing-dots`; latest completed assistant turn shows subtle bottom action bar (Copy / Rerun / latency); tapping a historical bubble (when `!hasActiveTextSelection()` and click target is not interactive) invokes `onToggleActions(turn.id)` to reveal its compact touch action bar (Copy / Edit / Rerun / Delete).
  - Desktop (`>= md`): preserves AI Studio full-width turn rows, author header, hover floating action pill, inline editor, raw mode, `ThinkingBlock`, `MarkdownContent` (`isStreaming={isStreamingTurn}`), `GroundingSourcesBlock`, and hover RunStats popover.
  - Applies `.chat-bubble-enter` animation class.
- `ui/src/components/chat/GroupChatMessageItem.tsx` (`React.memo`):
  - Preserves user right-aligned indigo bubbles and left-aligned agent bubbles with avatar, role/model/summary/web-search badges, `ThinkingBlock`, `MarkdownContent` (`isStreaming={isStreamingMessage}`), `GroundingSourcesBlock`, `[NEXT]` / `[CONSENSUS]` badges, and token stats.
  - Uses readable mobile typography (`text-[15px] md:text-xs`), shows `.chat-typing-dots` when `isStreamingMessage && !msg.content && !msg.thinking`, and uses tap-to-toggle touch action bar on mobile (`< md`, guarded by `!hasActiveTextSelection()`) while preserving hover actions on desktop (`>= md`).

- [x] **Step 7: Verify typecheck and existing Markdown/Playground tests pass**

Run: `npm run typecheck:ui && npx vitest run tests/markdownStreamHelper.test.ts tests/playgroundChatHelper.test.ts`
Expected: PASS.

- [x] **Step 8: Commit Task 3**

```bash
git add ui/src/utils/markdownStreamHelper.ts ui/src/components/chat/MarkdownContent.tsx ui/src/components/chat/GroundingSourcesBlock.tsx ui/src/components/chat/PlaygroundTurnItem.tsx ui/src/components/chat/GroupChatMessageItem.tsx tests/markdownStreamHelper.test.ts
git commit -m "feat(ui): add fence-safe streaming Markdown block memoization and memoized chat message items

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: Upgrade AI Chat Workbench (`PlaygroundView`) to WeChat-Style Mobile Experience

**Files:**
- Modify: `ui/src/components/PlaygroundView.tsx`
- Modify: `ui/src/i18n/locales/zh.ts`, `ui/src/i18n/locales/en.ts`
- Test: `tests/mobileViewportHelper.test.ts`, `tests/playgroundChatHelper.test.ts`, `tests/discoverAppsStorage.test.ts`

**Interfaces:**
- Consumes: `useChatScrollController`, `useAutoResizeTextarea`, `ScrollToBottomPill`, `ChatPlusTray`, `PlaygroundTurnItem`, `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, `syncChatContainerScrollToBottom`, `isMobileScreenOrDevice`.
- Produces: Complete WeChat-grade mobile chat UI + preserved desktop AI Studio workbench inside `PlaygroundView.tsx`.

- [x] **Step 1: Add concise i18n keys to `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Add keys under `playground` (and `groupChat` for Task 5 reuse):
- `playground.newMessagesBelow`: `'有新消息'` / `'New messages'`
- `playground.scrollToBottom`: `'回到底部'` / `'Scroll to bottom'`
- `playground.mobilePromptPlaceholder`: `'发消息...'` / `'Message...'`
- `playground.plusTrayLabel`: `'更多功能'` / `'More tools'`
- `groupChat.activeExpertsShort`: `'{count} 位专家在席'` / `'{count} experts'`
- `groupChat.templatesAction`: `'切换模板'` / `'Templates'`
- `groupChat.rosterAction`: `'成员阵容'` / `'Roster'`

- [x] **Step 2: Write failing static invariant tests in `tests/mobileViewportHelper.test.ts`**

Add a test verifying `PlaygroundView.tsx`:
1. Uses `useChatScrollController`, `ScrollToBottomPill`, `ChatPlusTray`, `PlaygroundTurnItem`, and `useAutoResizeTextarea`.
2. Renders mobile back trigger invoking `onMobileBack` and full-height mobile drawers (`top-0 bottom-0`).
3. Protects mobile Send button with `onPointerDown` (`e.preventDefault()`) and removes the 4 stacked `setTimeout` focus/blur timers.

- [x] **Step 3: Run test to verify the new test fails**

Run: `npx vitest run tests/mobileViewportHelper.test.ts`
Expected: FAIL on the new `PlaygroundView` upgrade assertions.

- [x] **Step 4: Refactor `ui/src/components/PlaygroundView.tsx`**

Apply these exact changes while preserving ALL existing static invariants (`text-base md:text-xs`, `onFocus={handlePromptFocus}`, `onBlur={handlePromptBlur}`, `placeholder={t('playground.promptPlaceholder'`, `composer-safe-bottom`, `min-h-full flex flex-col justify-end`, `if (isStreaming) return;`, `parseStreamingFallbackPayload`, and `playground.aiStudioTitle` / `playground.aiStudioSubtitle` formatting):
1. **Header**:
   - Mobile (`< md`): unified 48px bar (`chat-header-safe-top`): `<` Back (`onMobileBack?.()`), History icon, centered two-line session title + clickable model/status subtitle (amber/blue dots for Thinking/Search -> opens Settings), right New Chat (`+`) and Settings (`SlidersHorizontal`).
   - Desktop (`>= md`): keeps existing toolbar unchanged (`hidden md:flex` vs `flex md:hidden` split cleanly inside the top bar).
2. **Scroll & Gestures**:
   - Replace `wasStreamingRef` auto-scroll `useEffect`, manual `visualViewport` listener, and the 4 `setTimeout` focus/blur timers with `useChatScrollController({ containerRef: chatContainerRef, textareaRef, isStreaming, contentVersion, onDismissOverlay: () => setIsPlusTrayOpen(false) })`.
   - `handlePromptFocus`: closes `isPlusTrayOpen` immediately, calls `syncMobileVisualViewport(window, document)`, and if `isPinnedToBottom` (or turns exist), aligns bottom via `scrollToBottom('auto')` without stacked timeouts.
   - `handlePromptBlur`: calls `resetMobileViewportScrollAndScale(window, document)` and single rAF settle via `syncChatContainerScrollToBottom` only if still pinned.
   - Attach `onScroll={handleScroll}`, `onTouchStart={handleTouchStart}`, `onTouchMove={handleTouchMove}`, `onClick={handleCanvasClick}` to `chatContainerRef` div, and render `<ScrollToBottomPill>` above the composer.
3. **Messages**:
   - Canvas background `bg-[var(--bg-canvas)] md:bg-[var(--bg-surface)]`.
   - Replace inline `turns.map(...)` JSX with memoized `<PlaygroundTurnItem />` + `activeTurnActionsId` state (clearing on outside click or new send).
4. **Composer & `+` Tray**:
   - Wire `useAutoResizeTextarea(textareaRef, inputPrompt, { minHeightPx: 40, maxHeightPx: 120 })`.
   - Keep the single `<textarea>` inside `PlaygroundView.tsx` with `enterKeyHint={isMobileScreenOrDevice() ? 'enter' : 'send'}`.
   - In `handleKeyDown`: if `isMobileScreenOrDevice()`, let `Enter` insert newline naturally; on desktop, `Enter` without `Shift` and `!e.nativeEvent.isComposing` sends.
   - On mobile (`< md`), render compact single-row pill layout: circular `[ + ]` button (toggling `isPlusTrayOpen` and calling `textareaRef.current?.blur()` when opening) + auto-growing `<textarea>` + circular Send/Stop button (`onPointerDown` `e.preventDefault()` on mobile). Inside `handleSend`, immediately lock scroll to bottom (`scrollToBottom('auto')`), close `isPlusTrayOpen`, and on mobile call `textareaRef.current?.blur()` after committing turns.
   - Render `<ChatPlusTray>` below composer bar with 2×4 items: Row 1 (`Attach`, `Thinking`, `Google Search`, `Run Settings`); Row 2 (`Make a copy`, `Clear Chat`, `Raw Mode`, `Get Code`).
   - On desktop (`>= md`), preserve the existing PromptBox Row 3 action bar (`Attach`, `Tools` popover, removable chips, `Run ⏎`).
5. **Drawers**:
   - Upgrade History and Run Settings mobile drawers to full height (`top-0 bottom-0`) with smooth GPU slide-in transitions (`transform: translate3d(...)`, `transition-transform duration-200 ease-out`) and backdrop fade.

- [x] **Step 5: Verify all Playground & Mobile Viewport tests and typecheck pass**

Run: `npx vitest run tests/mobileViewportHelper.test.ts tests/playgroundChatHelper.test.ts tests/discoverAppsStorage.test.ts && npm run typecheck:ui`
Expected: PASS (0 errors).

- [x] **Step 6: Commit Task 4**

```bash
git add ui/src/components/PlaygroundView.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/mobileViewportHelper.test.ts
git commit -m "feat(ui): upgrade PlaygroundView to WeChat-style mobile chat with smart scroll and plus tray

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: Upgrade Agent Roundtable (`AgentGroupChatView`) & Fix Streaming Storage Blocking

**Files:**
- Modify: `ui/src/components/AgentGroupChatView.tsx`
- Modify: `tests/agentGroupChat.test.ts:717-776`

**Interfaces:**
- Consumes: `useChatScrollController`, `useAutoResizeTextarea`, `ScrollToBottomPill`, `ChatPlusTray`, `GroupChatMessageItem`, `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, `syncChatContainerScrollToBottom`, `isMobileScreenOrDevice`.
- Produces: Complete WeChat-grade mobile chat UX + rAF-batched non-blocking streaming in `AgentGroupChatView.tsx`, with all 32+ test suites passing.

- [x] **Step 1: Update contract assertions & add streaming storage invariant tests in `tests/agentGroupChat.test.ts`**

- Update the 2 superseded `top-12` drawer assertions (lines 728–729) to full-height mobile drawer assertions (`fixed left-0 top-0 bottom-0 z-30` / `fixed right-0 top-0 bottom-0 z-30`).
- Add assertions verifying `AgentGroupChatView.tsx`:
  1. Uses `useChatScrollController`, `ScrollToBottomPill`, `ChatPlusTray`, `GroupChatMessageItem`, and `useAutoResizeTextarea`.
  2. Batches SSE chunk UI updates with `requestAnimationFrame` (`setSessionInMemory` / in-memory update) and does NOT call `saveGroupChatSessionsToStorage` inside the SSE `while (true)` chunk loop, while persisting on finalize, error, and abort/stop.
  3. Protects mobile Send button with `onPointerDown` (`e.preventDefault()`) and uses `onMobileBack` in the mobile single header.

- [x] **Step 2: Run test to verify the new tests fail**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL on the new assertions.

- [x] **Step 3: Refactor `ui/src/components/AgentGroupChatView.tsx`**

1. **Non-Blocking rAF Streaming & Deferred Persistence**:
   - Split session update helpers:
     - `setSessionInMemory(updated: GroupChatSession)` — calls `setSessions((prev) => upsertGroupChatSession(prev, updated))` (NO `localStorage` write).
     - `updateSession(updated: GroupChatSession)` — updates state AND calls `saveGroupChatSessionsToStorage(nextList)` using functional updater (`setSessions((prev) => { const next = upsertGroupChatSession(prev, updated); saveGroupChatSessionsToStorage(next); return next; })`) so stale closure `sessions` never clobber updates!
   - Inside `executeSpeakerQueue`:
     - Add `rafUpdateId` + `flushStreamingAgentTurn()` + `scheduleStreamingAgentTurn()` calling `setSessionInMemory(currentSession)` at 60fps during the SSE chunk loop.
     - On loop exit / abort / error / turn finalize: cancel `rafUpdateId`, commit the final/partial `currentSession` via `updateSession(currentSession)` (writing `localStorage` ONCE per turn or abort!).
2. **Mobile Single Header**:
   - Mobile (`< md`): `<` Back (`onMobileBack?.()`), Left Sessions Drawer icon, centered roundtable title + dynamic subtitle (`"{count} 位专家在席"` or `"🎙️ {name} 正在发言..."`), Right Roster Drawer toggle with active count badge.
   - Desktop (`>= md`): keeps existing header bar with avatar stack and speaker badge.
3. **Scroll, Gestures & Memoized Messages**:
   - Replace old `scrollChatToBottom`, `ResizeObserver`, and 4 stacked focus/blur timeouts with `useChatScrollController` + `<ScrollToBottomPill>`. Keep `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, and `syncChatContainerScrollToBottom` imported and invoked cleanly in `handlePromptFocus` / `handlePromptBlur`, with zero `scrollIntoView` calls.
   - Replace inline message map with `<GroupChatMessageItem />` and `activeMessageActionsId` tap state.
4. **Composer, `+` Tray & Full-Height Drawers**:
   - Keep the single `<textarea>` in `AgentGroupChatView.tsx` wired to `useAutoResizeTextarea`, `onFocus={handlePromptFocus}`, `onBlur={handlePromptBlur}`, `text-base md:text-xs`, and `enterKeyHint={isMobileScreenOrDevice() ? 'enter' : 'send'}`.
   - Mobile (`< md`): compact single-row pill composer (`[ + ]` button + auto-growing textarea + circular Send/Stop button with `onPointerDown` `e.preventDefault()` and post-send `blur()`).
   - `<ChatPlusTray>` on mobile with `topSlot` containing horizontal scrollable `@专家` quick-mention pills (tapping inserts `@Name `, closes tray, focuses textarea) and 4-column action grid (`再讨论一轮`, `总结圆桌纪要`, `成员阵容`, `切换模板`).
   - Desktop (`>= md`): preserves existing inline quick-actions + `@` mention bar and send/stop button.
   - Upgrade Left/Right mobile drawers to full-height (`fixed left-0 top-0 bottom-0 z-30` / `fixed right-0 top-0 bottom-0 z-30`) with GPU slide-in transitions.

- [x] **Step 4: Run full verification suite (`npm run check` & `npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `typecheck:worker`: 0 errors
- `typecheck:ui`: 0 errors
- `format:check`: `All matched files use Prettier code style!`
- `npm test`: ALL test files & test cases pass (0 skipped, 0 failures)
- `npm run build`: Vite production build succeeds cleanly

- [x] **Step 5: Commit Task 5**

```bash
git add ui/src/components/AgentGroupChatView.tsx tests/agentGroupChat.test.ts
git commit -m "feat(ui): upgrade AgentGroupChatView to WeChat-style mobile chat and defer localStorage writes during streaming

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
