# Mobile Input Auto-Zoom Prevention & Viewport Scale Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate automatic window zooming when focusing chat or form inputs on mobile browsers (iOS Safari / WebKit, Android Chrome, WebViews) and guarantee that both viewport scroll offsets and visual viewport scale reset cleanly to `1.0` when the software keyboard is dismissed.

**Architecture:** Implement a 3-layer defense: (1) enforce a `16px` minimum font-size on mobile viewports (`max-width: 767px`) for all `input`, `textarea`, and `select` elements in `ui/src/index.css` alongside responsive `text-base md:text-xs` classes on `.ui-input` and `PlaygroundView.tsx` textareas while preserving `12px` (`text-xs`) on desktop (`>= 768px`); (2) lock `<meta name="viewport">` in `ui/index.html` with `maximum-scale=1.0, user-scalable=no`; and (3) add a strictly typed pure helper `resetMobileViewportScrollAndScale` in `ui/src/utils/mobileViewportHelper.ts` invoked by `ui/src/App.tsx` on `focusout` and view navigation.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Mobile Input Auto-Zoom Prevention & Viewport Self-Healing design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- Preserve compact `12px` (`md:text-xs`) typography on desktop screens (`>= 768px`).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **iOS WebKit `< 16px` input auto-zoom:** Mobile Safari computes `font-size` at focus time; any `<textarea>`, `<input>`, or `<select>` with computed `font-size < 16px` triggers automatic zoom (`16 / 12 = 1.333x`). Both global `@media screen and (max-width: 767px)` rules in `ui/src/index.css` and responsive `text-base md:text-xs` classes in `PlaygroundView.tsx` and `.ui-input` must be present.
- **Persistent zoom after keyboard dismissal (`focusout`):** When `window.visualViewport.scale > 1.01` or `window.scrollY !== 0` / `window.scrollX !== 0`, `resetMobileViewportScrollAndScale` must reset both scroll coordinates (`(0, 0)`) and refresh `<meta name="viewport">` with `MOBILE_VIEWPORT_META_CONTENT`.
- **Null-safe SSR / unit test execution:** `resetMobileViewportScrollAndScale` must safely no-op when `win` or `doc` is `null`/`undefined` or when `visualViewport` or `querySelector` is absent.

---

### Task 1: Pure Viewport Scroll & Scale Recovery Helper (`mobileViewportHelper.ts` & `mobileViewportHelper.test.ts`)

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Produces in `ui/src/utils/mobileViewportHelper.ts`:
  - `export const MOBILE_VIEWPORT_META_CONTENT = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover'`
  - `export interface MinimalViewportElementLike { scrollTop?: number; scrollLeft?: number; setAttribute?: (name: string, value: string) => void; getAttribute?: (name: string) => string | null }`
  - `export interface MinimalViewportDocumentLike { documentElement?: MinimalViewportElementLike | null; body?: MinimalViewportElementLike | null; querySelector?: (selector: string) => MinimalViewportElementLike | null }`
  - `export interface MinimalViewportWindowLike { scrollX?: number; scrollY?: number; scrollTo?: (x: number, y: number) => void; visualViewport?: { scale?: number } | null }`
  - `export function resetMobileViewportScrollAndScale(win?: MinimalViewportWindowLike | null, doc?: MinimalViewportDocumentLike | null): void`

- [x] **Step 1: Write failing unit tests in `tests/mobileViewportHelper.test.ts`**

Add imports `MOBILE_VIEWPORT_META_CONTENT` and `resetMobileViewportScrollAndScale` from `../ui/src/utils/mobileViewportHelper`, and add a new `describe('mobileViewportHelper - resetMobileViewportScrollAndScale', ...)` block testing:
1. Resets `scrollTo(0, 0)` and `documentElement`/`body` `scrollTop`/`scrollLeft` when scrolled away from origin.
2. Refreshes `meta[name="viewport"]` content to `MOBILE_VIEWPORT_META_CONTENT` when `visualViewport.scale > 1.01` or when content differs.
3. Safely no-ops when `win` or `doc` is `null`/`undefined`.

```ts
describe('mobileViewportHelper - resetMobileViewportScrollAndScale', () => {
  it('resets window and document scroll offsets when displaced', () => {
    const scrollTo = vi.fn();
    const docEl = { scrollTop: 48, scrollLeft: 12 };
    const bodyEl = { scrollTop: 24, scrollLeft: 6 };
    const metaEl = {
      getAttribute: () => MOBILE_VIEWPORT_META_CONTENT,
      setAttribute: vi.fn(),
    };

    resetMobileViewportScrollAndScale(
      { scrollX: 12, scrollY: 48, scrollTo, visualViewport: { scale: 1 } },
      {
        documentElement: docEl,
        body: bodyEl,
        querySelector: () => metaEl,
      }
    );

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    expect(docEl.scrollTop).toBe(0);
    expect(docEl.scrollLeft).toBe(0);
    expect(bodyEl.scrollTop).toBe(0);
    expect(bodyEl.scrollLeft).toBe(0);
  });

  it('forces viewport meta scale reset when visualViewport.scale > 1.01', () => {
    const setAttribute = vi.fn();
    const metaEl = {
      getAttribute: () => 'width=device-width, initial-scale=1.0, viewport-fit=cover',
      setAttribute,
    };

    resetMobileViewportScrollAndScale(
      { scrollX: 0, scrollY: 0, scrollTo: vi.fn(), visualViewport: { scale: 1.33 } },
      {
        documentElement: { scrollTop: 0, scrollLeft: 0 },
        body: { scrollTop: 0, scrollLeft: 0 },
        querySelector: (sel: string) => (sel === 'meta[name="viewport"]' ? metaEl : null),
      }
    );

    expect(setAttribute).toHaveBeenCalledWith('content', MOBILE_VIEWPORT_META_CONTENT);
  });

  it('safely no-ops when window or document is null/undefined', () => {
    expect(() => resetMobileViewportScrollAndScale(null, null)).not.toThrow();
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL (`resetMobileViewportScrollAndScale is not a function`)

- [x] **Step 3: Implement `MOBILE_VIEWPORT_META_CONTENT` and `resetMobileViewportScrollAndScale` in `ui/src/utils/mobileViewportHelper.ts`**

Implement the exported constant, interfaces, and pure function with zero `any`:
- If `win` has non-zero `scrollX`/`scrollY` or `doc.documentElement`/`doc.body` has non-zero `scrollTop`/`scrollLeft`, call `win.scrollTo?.(0, 0)` and zero out `scrollTop` and `scrollLeft` on both `documentElement` and `body`.
- Query `doc?.querySelector?.('meta[name="viewport"]')`. If the meta element exists and either `win?.visualViewport?.scale && win.visualViewport.scale > 1.01` or `meta.getAttribute?.('content') !== MOBILE_VIEWPORT_META_CONTENT`, call `meta.setAttribute?.('content', MOBILE_VIEWPORT_META_CONTENT)`.

- [x] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/mobileViewportHelper.ts tests/mobileViewportHelper.test.ts
git commit -m "$(cat <<'EOF'
feat(mobile): add pure viewport scroll and scale recovery helper

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Mobile 16px Form Baseline, Viewport Meta Lock & Playground/App Integration (`index.html`, `index.css`, `PlaygroundView.tsx`, `HeaderQuickTranslate.tsx`, `App.tsx`)

**Files:**
- Modify: `ui/index.html`
- Modify: `ui/src/index.css`
- Modify: `ui/src/components/PlaygroundView.tsx`
- Modify: `ui/src/components/HeaderQuickTranslate.tsx`
- Modify: `ui/src/App.tsx`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Consumes from `ui/src/utils/mobileViewportHelper.ts`:
  - `resetMobileViewportScrollAndScale`, `MOBILE_VIEWPORT_META_CONTENT`

- [x] **Step 1: Add structural assertions in `tests/mobileViewportHelper.test.ts` for `index.html`, `index.css`, `PlaygroundView.tsx`, and `App.tsx`**

Add a `describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', ...)` block in `tests/mobileViewportHelper.test.ts` (using `node:fs` and `node:path`) verifying:
1. `ui/index.html` contains `maximum-scale=1.0, user-scalable=no` in `<meta name="viewport">`.
2. `ui/src/index.css` contains `@media screen and (max-width: 767px)` enforcing `font-size: 16px !important;` on `input`, `textarea`, `select`, and `.ui-input` uses `text-base md:text-xs`.
3. `ui/src/components/PlaygroundView.tsx` uses `text-base md:text-xs` on both the composer `<textarea>` and system instructions `<textarea>`.
4. `ui/src/App.tsx` imports and calls `resetMobileViewportScrollAndScale`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL on `<meta name="viewport">`, `@media screen and (max-width: 767px)`, and `PlaygroundView.tsx` / `App.tsx` assertions.

- [x] **Step 3: Update `ui/index.html`, `ui/src/index.css`, `ui/src/components/PlaygroundView.tsx`, `ui/src/components/HeaderQuickTranslate.tsx`, and `ui/src/App.tsx`**

1. In `ui/index.html`:
   - Update `<meta name="viewport">` to:
     ```html
     <meta
       name="viewport"
       content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"
     />
     ```
2. In `ui/src/index.css`:
   - Inside `@layer base`, add the mobile form font-size guard to prevent iOS WebKit auto-zoom on focus:
     ```css
     @media screen and (max-width: 767px) {
       input,
       textarea,
       select {
         font-size: 16px !important;
       }
     }
     ```
   - In `.ui-input` (inside `@layer components`), replace `text-xs` with `text-base md:text-xs`.
3. In `ui/src/components/PlaygroundView.tsx`:
   - Line 1132 (System Instructions `<textarea>`): replace `text-xs` with `text-base md:text-xs`.
   - Line 1425 (Bottom Prompt Composer `<textarea>`): replace `text-xs` with `text-base md:text-xs`.
4. In `ui/src/components/HeaderQuickTranslate.tsx`:
   - Line 563 (Source `<textarea>`): replace `text-xs` with `text-base md:text-xs`.
5. In `ui/src/App.tsx`:
   - Import `resetMobileViewportScrollAndScale` from `./utils/mobileViewportHelper`.
   - In the root viewport guard `useEffect` (lines 210–231), replace the inline `resetRootScroll` body with `resetMobileViewportScrollAndScale(window, document)` and also attach `window.visualViewport?.addEventListener('resize', ...)` or invoke `resetMobileViewportScrollAndScale(window, document)` on `focusout` (with both immediate + `50ms` and `250ms` post-keyboard-dismissal timers so iOS Safari's keyboard animation finishes before final reset).

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/index.html ui/src/index.css ui/src/components/PlaygroundView.tsx ui/src/components/HeaderQuickTranslate.tsx ui/src/App.tsx tests/mobileViewportHelper.test.ts docs/superpowers/plans/2026-11-01-mobile-input-auto-zoom-prevention.md
git commit -m "$(cat <<'EOF'
fix(mobile): prevent input focus auto-zoom in AI workbench and restore viewport on blur

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
