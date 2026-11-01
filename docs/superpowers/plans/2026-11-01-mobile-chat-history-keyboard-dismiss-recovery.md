# Mobile Chat History Keyboard Dismiss Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure that when the mobile software keyboard is dismissed, the entire chat conversation history smoothly moves down together with the bottom prompt composer instead of staying stuck in the upper half of the screen.

**Architecture:** Add a strictly typed pure helper `syncChatContainerScrollToBottom` in `ui/src/utils/mobileViewportHelper.ts` that computes `maxScrollTop = Math.max(0, scrollHeight - clientHeight)` and performs a `1px` scrollTop nudge before setting `maxScrollTop` to wake up iOS WebKit's `UIScrollView` compositing layer when the container expands. In `ui/src/components/PlaygroundView.tsx`, synchronize `syncMobileVisualViewport(window, document)` before computing chat scroll, add `handlePromptBlur` (`onBlur`) with staggered post-dismissal timers (`60ms`, `180ms`, `320ms`, `480ms`) plus `requestAnimationFrame` reflow sync, and wrap the multi-turn conversation list in a bottom-anchored flex column (`min-h-full flex flex-col justify-end gap-4`) so both short and long conversations stay anchored directly above the composer as it moves up and down.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Mobile Chat History Keyboard Dismiss Recovery design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- Preserve all existing exports in `ui/src/utils/mobileViewportHelper.ts`.
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **iOS WebKit over-scrolled stuck compositing layer on container expansion:** When the keyboard closes, `clientHeight` increases (e.g. from `260px` to `600px`), so `maxScrollTop = Math.max(0, scrollHeight - clientHeight)` decreases (e.g. from `540px` to `200px` or `0px`). Calling `scrollTo({ top: scrollHeight })` passes `800`, which WebKit ignores when already over-scrolled. `syncChatContainerScrollToBottom` must compute `maxScrollTop`, nudge `container.scrollTop` by `1px`, set `container.scrollTop = maxScrollTop`, and call `container.scrollTo({ top: maxScrollTop, behavior })`.
- **Child-before-parent `useEffect` ordering:** `PlaygroundView`'s `visualViewport.resize` listener runs before `App`'s listener in React. `PlaygroundView`'s `scrollChatToBottom` must call `syncMobileVisualViewport(window, document)` first and then run `syncChatContainerScrollToBottom` both synchronously and inside `requestAnimationFrame` so the expanded `clientHeight` is reflected.
- **Short conversations (`scrollHeight <= clientHeight`) floating at top:** Wrapping the non-empty `turns` list in `<div className="min-h-full flex flex-col justify-end gap-4">` ensures even 1–2 turn conversations stay anchored right above the prompt composer and move down with it when the keyboard closes.

---

### Task 1: Pure Chat Scroll Clamping & WebKit Compositing Wake-Up Helper (`mobileViewportHelper.ts` & `mobileViewportHelper.test.ts`)

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Produces in `ui/src/utils/mobileViewportHelper.ts`:
  - `export interface MinimalScrollContainerLike { scrollHeight?: number; clientHeight?: number; scrollTop?: number; scrollTo?: (options: { top: number; behavior?: 'auto' | 'smooth' }) => void }`
  - `export function syncChatContainerScrollToBottom(container?: MinimalScrollContainerLike | null, behavior?: 'auto' | 'smooth'): number`

- [x] **Step 1: Add unit tests for `syncChatContainerScrollToBottom` in `tests/mobileViewportHelper.test.ts`**

Import `syncChatContainerScrollToBottom` from `../ui/src/utils/mobileViewportHelper` and add a new `describe('mobileViewportHelper - syncChatContainerScrollToBottom', ...)` block testing:
1. Clamps `scrollTop` from an over-scrolled keyboard-open value (`540`) down to the exact new `maxScrollTop` (`200`) when the container expands (`scrollHeight = 800, clientHeight = 600`), performing the `1px` nudge and calling `scrollTo({ top: 200, behavior: 'auto' })`.
2. Resets `scrollTop` down to `0` when the expanded container is taller than its content (`scrollHeight = 360, clientHeight = 600`).
3. Safely returns `0` when `container` is `null` or `undefined`.

```ts
describe('mobileViewportHelper - syncChatContainerScrollToBottom', () => {
  it('clamps over-scrolled scrollTop down to exact maxScrollTop when container expands on keyboard dismiss', () => {
    const scrollHistory: number[] = [];
    const scrollTo = vi.fn();
    let internalScrollTop = 540;

    const container = {
      scrollHeight: 800,
      clientHeight: 600,
      get scrollTop() {
        return internalScrollTop;
      },
      set scrollTop(val: number) {
        internalScrollTop = val;
        scrollHistory.push(val);
      },
      scrollTo,
    };

    const targetTop = syncChatContainerScrollToBottom(container, 'auto');

    expect(targetTop).toBe(200);
    expect(internalScrollTop).toBe(200);
    expect(scrollHistory.length).toBeGreaterThanOrEqual(2);
    expect(scrollHistory[scrollHistory.length - 1]).toBe(200);
    expect(scrollTo).toHaveBeenCalledWith({ top: 200, behavior: 'auto' });
  });

  it('resets scrollTop to 0 when expanded container height exceeds content scrollHeight', () => {
    const scrollHistory: number[] = [];
    const scrollTo = vi.fn();
    let internalScrollTop = 220;

    const container = {
      scrollHeight: 360,
      clientHeight: 600,
      get scrollTop() {
        return internalScrollTop;
      },
      set scrollTop(val: number) {
        internalScrollTop = val;
        scrollHistory.push(val);
      },
      scrollTo,
    };

    const targetTop = syncChatContainerScrollToBottom(container, 'auto');

    expect(targetTop).toBe(0);
    expect(internalScrollTop).toBe(0);
    expect(scrollHistory).toContain(1);
    expect(scrollHistory[scrollHistory.length - 1]).toBe(0);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('safely returns 0 when container is null or undefined', () => {
    expect(syncChatContainerScrollToBottom(null)).toBe(0);
    expect(syncChatContainerScrollToBottom(undefined)).toBe(0);
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL (`syncChatContainerScrollToBottom is not a function`)

- [x] **Step 3: Implement `syncChatContainerScrollToBottom` in `ui/src/utils/mobileViewportHelper.ts`**

Implement `syncChatContainerScrollToBottom(container?: MinimalScrollContainerLike | null, behavior: 'auto' | 'smooth' = 'auto'): number` with zero `any`:
- If `!container`, return `0`.
- Compute `scrollHeight = typeof container.scrollHeight === 'number' ? container.scrollHeight : 0` and `clientHeight = typeof container.clientHeight === 'number' ? container.clientHeight : 0`.
- Compute `maxScrollTop = Math.max(0, scrollHeight - clientHeight)`.
- If `behavior === 'auto'`, nudge `container.scrollTop = maxScrollTop > 0 ? maxScrollTop - 1 : 1` and then immediately set `container.scrollTop = maxScrollTop`.
- Call `container.scrollTo?.({ top: maxScrollTop, behavior })`.
- If `behavior === 'auto'`, set `container.scrollTop = maxScrollTop` again after `scrollTo` to guarantee synchronous clamping.
- Return `maxScrollTop`.

- [x] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/mobileViewportHelper.ts tests/mobileViewportHelper.test.ts
git commit -m "$(cat <<'EOF'
feat(mobile): add syncChatContainerScrollToBottom helper for WebKit scroll clamping

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Wire `PlaygroundView` Keyboard Dismiss (`onBlur`), Synchronous Viewport Sync & Bottom-Anchored Conversation Layout (`PlaygroundView.tsx` & `mobileViewportHelper.test.ts`)

**Files:**
- Modify: `ui/src/components/PlaygroundView.tsx`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Consumes from `ui/src/utils/mobileViewportHelper.ts`:
  - `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, `syncChatContainerScrollToBottom`

- [x] **Step 1: Add structural assertions in `tests/mobileViewportHelper.test.ts` for `PlaygroundView.tsx` keyboard dismiss recovery**

Add assertions inside `describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', ...)` in `tests/mobileViewportHelper.test.ts` verifying:
1. `PlaygroundView.tsx` imports `syncChatContainerScrollToBottom` and `syncMobileVisualViewport` from `../utils/mobileViewportHelper`.
2. `PlaygroundView.tsx` attaches `onBlur={handlePromptBlur}` on the prompt composer `<textarea>`.
3. `PlaygroundView.tsx` wraps the multi-turn conversation list in a bottom-anchored flex container (`min-h-full flex flex-col justify-end`).

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL on `syncChatContainerScrollToBottom`, `onBlur={handlePromptBlur}`, and `min-h-full flex flex-col justify-end` assertions.

- [x] **Step 3: Update `ui/src/components/PlaygroundView.tsx`**

1. Import `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`, and `syncChatContainerScrollToBottom` from `../utils/mobileViewportHelper`.
2. Update `scrollChatToBottom`:
   ```tsx
   const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
     if (typeof window !== 'undefined' && typeof document !== 'undefined') {
       syncMobileVisualViewport(window, document);
     }
     const normalizedBehavior: 'auto' | 'smooth' = behavior === 'smooth' ? 'smooth' : 'auto';
     if (chatContainerRef.current) {
       syncChatContainerScrollToBottom(chatContainerRef.current, normalizedBehavior);
     }
     if (
       normalizedBehavior === 'auto' &&
       typeof window !== 'undefined' &&
       typeof window.requestAnimationFrame === 'function'
     ) {
       window.requestAnimationFrame(() => {
         if (chatContainerRef.current) {
           syncChatContainerScrollToBottom(chatContainerRef.current, 'auto');
         }
       });
     }
   }, []);
   ```
3. Add `handlePromptBlur` right below `handlePromptFocus`:
   ```tsx
   const handlePromptBlur = () => {
     if (typeof window !== 'undefined' && typeof document !== 'undefined') {
       resetMobileViewportScrollAndScale(window, document);
     }
     scrollChatToBottom('auto');
     promptFocusTimersRef.current.forEach((id) => clearTimeout(id));
     promptFocusTimersRef.current = [
       window.setTimeout(() => {
         resetMobileViewportScrollAndScale(window, document);
         scrollChatToBottom('auto');
       }, 60),
       window.setTimeout(() => {
         resetMobileViewportScrollAndScale(window, document);
         scrollChatToBottom('auto');
       }, 180),
       window.setTimeout(() => {
         resetMobileViewportScrollAndScale(window, document);
         scrollChatToBottom('auto');
       }, 320),
       window.setTimeout(() => {
         resetMobileViewportScrollAndScale(window, document);
         scrollChatToBottom('auto');
       }, 480),
     ];
   };
   ```
4. In the `visualViewport.resize` and `ResizeObserver` `useEffect`: call `scrollChatToBottom('auto')` unconditionally whenever the viewport or chat container resizes while `turns.length > 0 || isStreaming`.
5. In the Chat Stream Canvas (`chatContainerRef`), wrap the `turns.length > 0` branch (`/* Multi-turn Chat Conversation */`) in `<div className="min-h-full flex flex-col justify-end space-y-4">...</div>` so conversations with few or many turns stay anchored right above the prompt composer when the container expands on keyboard dismissal.
6. Add `onBlur={handlePromptBlur}` to the Bottom Prompt Composer `<textarea>` alongside `onFocus={handlePromptFocus}`.

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/PlaygroundView.tsx tests/mobileViewportHelper.test.ts docs/superpowers/plans/2026-11-01-mobile-chat-history-keyboard-dismiss-recovery.md
git commit -m "$(cat <<'EOF'
fix(mobile): clamp chat scrollTop and anchor conversation on keyboard dismiss

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
