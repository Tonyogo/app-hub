# Unify Mobile Discover Secondary Header Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify the mobile top header bar on Discover secondary views (`playground` and `embeddedWeb`) so that only Effort (`EffortSelector`), Model Usage (`HeaderModelUsage`), and Quick Translate (`HeaderQuickTranslate`) are fixedly displayed alongside the Back button, Title, and More (`⋯`) trigger, while all other secondary actions are collapsed into the `⋯` dropdown menu on mobile.

**Architecture:** In `ui/src/App.tsx`, hide the inline embedded web action buttons (`embed-refresh-btn`, `embed-open-external-btn`, `embed-fullscreen-btn`, `embed-edit-btn`) on mobile (`hidden md:inline-flex`), render the mobile `⋯` More menu popover across both primary and secondary views, and populate the `⋯` dropdown with context-aware actions (Embedded Web actions when in `embeddedWeb`, or Refresh + System Config when in `playground`/other views, followed by Theme, Language, GitHub, and Logout).

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Unify Mobile Discover Secondary Header design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **Preserve existing regex assertion in `tests/mobileViewportHelper.test.ts`:** Keep `mobileShellState.showEffortSelectorOnMobile` and `<EffortSelector ... />` inside the `isMobileDetailActive` header block so line 503 of `tests/mobileViewportHelper.test.ts` continues to match.
- **Desktop non-regression (`>= 768px / md:`):** On desktop (`md:`), `embed-refresh-btn`, `embed-open-external-btn`, `embed-fullscreen-btn`, and `embed-edit-btn` remain visible inline in the header (`hidden md:inline-flex`).
- **Single `moreMenuRef` click-outside handling:** Because the `⋯` More menu is rendered in the active header branch (either `embeddedWeb` or standard branch, never both simultaneously), attaching `ref={moreMenuRef}` to the active mobile `⋯` container ensures outside clicks close the dropdown reliably.

---

### Task 1: Unify Mobile Secondary Header & Collapse Actions into More Dropdown (`App.tsx` & `mobileViewportHelper.test.ts`)

**Files:**
- Modify: `ui/src/App.tsx`
- Modify: `tests/mobileViewportHelper.test.ts`

- [x] **Step 1: Add structural assertions in `tests/mobileViewportHelper.test.ts`**

Add a test in `describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', ...)` in `tests/mobileViewportHelper.test.ts`:
```ts
  it('ui/src/App.tsx hides inline embedded action buttons on mobile and collapses them into the mobile more dropdown', () => {
    expect(appTsx).toMatch(/data-testid="embed-refresh-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toMatch(/data-testid="embed-open-external-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toMatch(/data-testid="embed-fullscreen-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toMatch(/data-testid="embed-edit-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toContain('data-testid="mobile-more-menu-trigger"');
    expect(appTsx).toContain('data-testid="mobile-more-embed-refresh"');
    expect(appTsx).toContain('data-testid="mobile-more-embed-external"');
    expect(appTsx).toContain('data-testid="mobile-more-embed-fullscreen"');
    expect(appTsx).toContain('data-testid="mobile-more-embed-edit"');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL on `hidden md:inline-flex` and `mobile-more-menu-trigger` assertions.

- [x] **Step 3: Update `ui/src/App.tsx` to unify the mobile header and dropdown menu**

In `ui/src/App.tsx`:
1. In the `embeddedWeb` header right branch (`activeTab === 'discover' && discoverSubView === 'embeddedWeb' && activeEmbeddedApp`):
   - Keep `<HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />` and `<HeaderQuickTranslate adminKey={adminKey} />` visible on all screens.
   - Add `hidden md:block` to the divider `<div className="hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />`.
   - Add `hidden md:inline-flex` to the 4 inline desktop buttons (`data-testid="embed-refresh-btn"`, `data-testid="embed-open-external-btn"`, `data-testid="embed-fullscreen-btn"`, `data-testid="embed-edit-btn"`).
   - Render the mobile More menu (`<div className="relative md:hidden" ref={moreMenuRef}>`) with trigger button `data-testid="mobile-more-menu-trigger"`. When `isMoreOpen` is true, render the `.ui-popover` containing:
     - `data-testid="mobile-more-embed-refresh"` (Refresh app)
     - `data-testid="mobile-more-embed-external"` (Open in new window)
     - `data-testid="mobile-more-embed-fullscreen"` (Fullscreen toggle)
     - `data-testid="mobile-more-embed-edit"` (Edit app)
     - Divider + Theme toggle + Language switch + GitHub + Logout.
2. In the standard header right branch:
   - Keep `<HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />` and `<HeaderQuickTranslate adminKey={adminKey} />` visible on all screens.
   - Remove the inline mobile Refresh and Settings buttons from the top bar on secondary views (or collapse Refresh and System Config into the mobile `⋯` More menu so that on `playground` and primary views the `⋯` More menu is always available on mobile (`md:hidden`)).
   - Specifically: on mobile secondary views (`isMobileDetailActive`), only `HeaderModelUsage`, `HeaderQuickTranslate`, and the `⋯` More menu trigger (`data-testid="mobile-more-menu-trigger"`) appear on the right side of the header; inside the `⋯` More menu, include Refresh (`handleRefresh`) and System Config (`setIsConfigModalOpen(true)`) above Theme, Language, GitHub, and Logout.

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/App.tsx tests/mobileViewportHelper.test.ts docs/superpowers/plans/2026-11-01-unify-mobile-discover-secondary-header.md
git commit -m "$(cat <<'EOF'
feat(ui): unify mobile discover secondary header and collapse extra actions into more menu

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
