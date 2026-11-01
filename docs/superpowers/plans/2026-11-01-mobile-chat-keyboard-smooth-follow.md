# Mobile Chat Keyboard Smooth Follow & Dynamic Visual Viewport Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the AI Workbench (`PlaygroundView`) and App Shell smoothly and reliably shrink/move with the mobile software keyboard every time the chat input is focused—keeping the top header pinned, the bottom prompt composer flush above the keyboard, and the latest chat messages visible above the composer.

**Architecture:** Add a strictly typed pure helper `syncMobileVisualViewport` in `ui/src/utils/mobileViewportHelper.ts` that reads `window.visualViewport.height` and `offsetTop`, detects software keyboard visibility (`innerHeight - visualViewport.height > 100`), and writes `--app-viewport-height`, `--app-viewport-offset-top`, and `data-keyboard-open` onto `document.documentElement`. Bind the App Shell container in `ui/src/App.tsx` and `ui/src/index.css` to `--app-viewport-height` via `.app-shell-viewport`, collapse redundant bottom safe-area padding when the keyboard is open via `.composer-safe-bottom`, and auto-scroll the chat stream in `ui/src/components/PlaygroundView.tsx` on input focus and viewport height shrinkage.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Mobile Chat Keyboard Smooth Follow design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- Preserve `MOBILE_VIEWPORT_META_CONTENT` and all existing exports in `ui/src/utils/mobileViewportHelper.ts`.
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **`100dvh` static height under iOS keyboard:** `100dvh` does not shrink when the mobile software keyboard opens; `.app-shell-viewport` must use `height: var(--app-viewport-height, 100dvh); max-height: var(--app-viewport-height, 100dvh);` so the flex layout shrinks to the exact visible height above the keyboard before resetting window scroll to `(0, 0)`.
- **Missed keyboard transition frames on repeated focus:** Mobile WebKit sometimes fires `visualViewport.resize` asynchronously after `focusin`. Both `App.tsx` and `PlaygroundView.tsx` must trigger viewport sync and chat bottom scroll across `focusin` / `onFocus`, `visualViewport` `resize`/`scroll`, and post-animation timers (`50ms`, `150ms`, `300ms`).
- **Extra `safe-area-inset-bottom` gap above open keyboard:** When `html[data-keyboard-open='true']`, the software keyboard already covers the iOS Home Indicator area, so `.composer-safe-bottom` must reduce bottom padding to `0.5rem` (`8px`) so the input bar sits flush against the top of the keyboard.

---

### Task 1: Pure Visual Viewport Sync Helper & Unit Tests (`mobileViewportHelper.ts` & `mobileViewportHelper.test.ts`)

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Produces in `ui/src/utils/mobileViewportHelper.ts`:
  - `export interface MinimalStyleDeclarationLike { setProperty?: (property: string, value: string) => void; removeProperty?: (property: string) => void }`
  -Extend `MinimalViewportElementLike` with optional `style?: MinimalStyleDeclarationLike | null` and `clientHeight?: number`
  - Extend `MinimalViewportWindowLike` with optional `innerHeight?: number` and `visualViewport?: { height?: number; offsetTop?: number; scale?: number } | null`
  - `export interface VisualViewportSyncResult { viewportHeight: number | null; offsetTop: number; isKeyboardOpen: boolean }`
  - `export function syncMobileVisualViewport(win?: MinimalViewportWindowLike | null, doc?: MinimalViewportDocumentLike | null): VisualViewportSyncResult`

- [x] **Step 1: Add unit tests for `syncMobileVisualViewport` in `tests/mobileViewportHelper.test.ts`**

Import `syncMobileVisualViewport` from `../ui/src/utils/mobileViewportHelper` and add a new `describe('mobileViewportHelper - syncMobileVisualViewport', ...)` block testing:
1. Detects open software keyboard when `innerHeight - visualViewport.height > 100` (e.g., `innerHeight = 844`, `visualViewport.height = 508`), sets `--app-viewport-height` to `'508px'`, `--app-viewport-offset-top` to `'0px'`, sets `data-keyboard-open="true"`, and resets displaced window scroll to `(0, 0)` after updating the height variable.
2. Detects closed keyboard when `innerHeight - visualViewport.height <= 100` (e.g., `innerHeight = 844`, `visualViewport.height = 844`), sets `--app-viewport-height` to `'844px'`, and sets `data-keyboard-open="false"`.
3. Safely returns `{ viewportHeight: null, offsetTop: 0, isKeyboardOpen: false }` when `win` and `doc` are `null`.

```ts
describe('mobileViewportHelper - syncMobileVisualViewport', () => {
  it('writes shrunk visualViewport height CSS variable and marks data-keyboard-open="true" when keyboard opens', () => {
    const setProperty = vi.fn();
    const setAttribute = vi.fn();
    const scrollTo = vi.fn();
    const docEl = {
      scrollTop: 32,
      scrollLeft: 0,
      style: { setProperty },
      setAttribute,
    };

    const result = syncMobileVisualViewport(
      {
        innerHeight: 844,
        scrollX: 0,
        scrollY: 32,
        scrollTo,
        visualViewport: { height: 508.4, offsetTop: 0, scale: 1 },
      },
      {
        documentElement: docEl,
        body: { scrollTop: 0, scrollLeft: 0 },
      }
    );

    expect(result).toEqual({
      viewportHeight: 508,
      offsetTop: 0,
      isKeyboardOpen: true,
    });
    expect(setProperty).toHaveBeenCalledWith('--app-viewport-height', '508px');
    expect(setProperty).toHaveBeenCalledWith('--app-viewport-offset-top', '0px');
    expect(setAttribute).toHaveBeenCalledWith('data-keyboard-open', 'true');
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('marks data-keyboard-open="false" when visualViewport height matches full window innerHeight', () => {
    const setProperty = vi.fn();
    const setAttribute = vi.fn();
    const docEl = {
      scrollTop: 0,
      scrollLeft: 0,
      style: { setProperty },
      setAttribute,
    };

    const result = syncMobileVisualViewport(
      {
        innerHeight: 844,
        scrollX: 0,
        scrollY: 0,
        visualViewport: { height: 844, offsetTop: 0, scale: 1 },
      },
      {
        documentElement: docEl,
        body: { scrollTop: 0, scrollLeft: 0 },
      }
    );

    expect(result).toEqual({
      viewportHeight: 844,
      offsetTop: 0,
      isKeyboardOpen: false,
    });
    expect(setProperty).toHaveBeenCalledWith('--app-viewport-height', '844px');
    expect(setAttribute).toHaveBeenCalledWith('data-keyboard-open', 'false');
  });

  it('safely returns default result when window and document are null', () => {
    expect(syncMobileVisualViewport(null, null)).toEqual({
      viewportHeight: null,
      offsetTop: 0,
      isKeyboardOpen: false,
    });
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL (`syncMobileVisualViewport is not a function`)

- [x] **Step 3: Implement `syncMobileVisualViewport` in `ui/src/utils/mobileViewportHelper.ts` and invoke it from `resetMobileViewportScrollAndScale`**

Implement `syncMobileVisualViewport(win, doc)` with zero `any`:
1. Resolve `targetWin` and `targetDoc` (falling back to `globalThis.window` / `globalThis.document` when `undefined`, or `null` when explicitly passed `null`).
2. Compute `rawHeight = targetWin?.visualViewport?.height ?? targetWin?.innerHeight ?? targetDoc?.documentElement?.clientHeight`. If `typeof rawHeight === 'number' && rawHeight > 0`, round to integer `viewportHeight = Math.round(rawHeight)`.
3. Compute `rawOffsetTop = targetWin?.visualViewport?.offsetTop ?? 0` -> `offsetTop = Math.max(0, Math.round(rawOffsetTop))`.
4. Compute `layoutHeight = typeof targetWin?.innerHeight === 'number' && targetWin.innerHeight > 0 ? targetWin.innerHeight : (viewportHeight ?? 0)`.
5. `isKeyboardOpen = viewportHeight !== null && layoutHeight - viewportHeight > 100`.
6. On `targetDoc?.documentElement`:
   - If `viewportHeight !== null`, call `docEl.style?.setProperty?.('--app-viewport-height', `${viewportHeight}px`)` and `docEl.style?.setProperty?.('--app-viewport-offset-top', `${offsetTop}px`)`.
   - Call `docEl.setAttribute?.('data-keyboard-open', isKeyboardOpen ? 'true' : 'false')`.
7. Reset any non-zero window/document scroll (`scrollTo(0, 0)`, `scrollTop = 0`, `scrollLeft = 0`) AFTER updating `--app-viewport-height` so the resized flex container stays aligned with `(0, 0)`.
8. Also call `syncMobileVisualViewport(targetWin, targetDoc)` inside `resetMobileViewportScrollAndScale` so both scroll/scale recovery and visual viewport height stay in sync.

- [x] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/mobileViewportHelper.ts tests/mobileViewportHelper.test.ts
git commit -m "$(cat <<'EOF'
feat(mobile): add syncMobileVisualViewport helper for keyboard-aware viewport height

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: App Shell Dynamic Height, Keyboard Safe-Area Collapse & Playground Chat Follow (`index.css`, `App.tsx`, `PlaygroundView.tsx`)

**Files:**
- Modify: `ui/src/index.css`
- Modify: `ui/src/App.tsx`
- Modify: `ui/src/components/PlaygroundView.tsx`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Consumes from `ui/src/utils/mobileViewportHelper.ts`:
  - `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`

- [x] **Step 1: Add structural assertions in `tests/mobileViewportHelper.test.ts` for `.app-shell-viewport`, `.composer-safe-bottom`, `App.tsx`, and `PlaygroundView.tsx`**

Add assertions inside `describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', ...)` in `tests/mobileViewportHelper.test.ts`:
1. `ui/src/index.css` defines `--app-viewport-height: 100dvh;`, `.app-shell-viewport` using `var(--app-viewport-height, 100dvh)`, and `html[data-keyboard-open='true'] .composer-safe-bottom`.
2. `ui/src/App.tsx` imports `syncMobileVisualViewport`, applies `app-shell-viewport` to the root shell container, and listens to `focusin` as well as `visualViewport` `resize` and `scroll`.
3. `ui/src/components/PlaygroundView.tsx` applies `composer-safe-bottom` to the bottom prompt composer container and attaches `onFocus` on the prompt `<textarea>` to keep the chat stream scrolled to the bottom when the keyboard opens.

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL on `.app-shell-viewport`, `syncMobileVisualViewport`, and `composer-safe-bottom` assertions.

- [x] **Step 3: Update `ui/src/index.css`, `ui/src/App.tsx`, and `ui/src/components/PlaygroundView.tsx`**

1. In `ui/src/index.css`:
   - In `:root`, add:
     ```css
     --app-viewport-height: 100dvh;
     --app-viewport-offset-top: 0px;
     ```
   - In `@layer utilities`, add:
     ```css
     .app-shell-viewport {
       height: var(--app-viewport-height, 100dvh);
       max-height: var(--app-viewport-height, 100dvh);
     }

     .composer-safe-bottom {
       padding-bottom: max(0.625rem, env(safe-area-inset-bottom, 0px));
     }

     html[data-keyboard-open='true'] .composer-safe-bottom {
       padding-bottom: 0.5rem;
     }
     ```
2. In `ui/src/App.tsx`:
   - Import `syncMobileVisualViewport` alongside `resetMobileViewportScrollAndScale` from `./utils/mobileViewportHelper`.
   - In the root viewport `useEffect` (lines 211–244):
     - Define `syncViewport = () => { syncMobileVisualViewport(window, document); }` and `resetViewport = () => { resetMobileViewportScrollAndScale(window, document); }`.
     - Run `resetViewport()` immediately on mount/navigation.
     - On `focusin`: call `syncViewport()` immediately and schedule follow-up `syncViewport()` calls at `50ms`, `150ms`, and `300ms` so every stage of the mobile keyboard slide-up animation updates `--app-viewport-height`.
     - On `focusout`: call `resetViewport()` immediately and schedule follow-up `resetViewport()` calls at `50ms`, `150ms`, and `300ms`.
     - On `window.visualViewport` `'resize'` and `'scroll'` (and `window` `'resize'`): call `syncViewport()`.
     - Clean up all listeners and timers on unmount.
   - On the root App Shell `div` (line 600), replace `h-[100dvh] max-h-[100dvh]` with `app-shell-viewport`.
3. In `ui/src/components/PlaygroundView.tsx`:
   - Add a helper callback or ref-based function `scrollChatToBottom(behavior: ScrollBehavior = 'auto')` that scrolls `chatContainerRef.current` to `scrollHeight`.
   - Add a `useEffect` that listens to `window.visualViewport` `'resize'` (and `ResizeObserver` on `chatContainerRef.current` if available): when `turns.length > 0` or `isStreaming`, keep `chatContainerRef.current` pinned to the bottom (`scrollTop = scrollHeight`) as the container shrinks for the software keyboard.
   - On the Bottom Prompt Composer wrapper (line 1413), replace `pb-[max(0.625rem,env(safe-area-inset-bottom,0px))]` with `composer-safe-bottom`.
   - On the Bottom Prompt Composer `<textarea>` (line 1415), add `onFocus` handler that triggers `scrollChatToBottom('auto')` immediately and at `60ms`, `180ms`, and `320ms` so the latest message and input box move up together smoothly every time the user taps the input.

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/index.css ui/src/App.tsx ui/src/components/PlaygroundView.tsx tests/mobileViewportHelper.test.ts docs/superpowers/plans/2026-11-01-mobile-chat-keyboard-smooth-follow.md
git commit -m "$(cat <<'EOF'
fix(mobile): sync visualViewport height and auto-scroll chat composer on keyboard open

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
