# Mobile Secondary Header Effort Selector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Display the reasoning effort selector (`EffortSelector`) in the mobile top navigation header when navigating to Discover secondary views ("AI 对话工作台" / `playground` and custom embedded apps / `embeddedWeb`).

**Architecture:** In `ui/src/utils/mobileViewportHelper.ts`, update `resolveMobileShellState` so `showEffortSelectorOnMobile` is `true` for `playground` and `embeddedWeb` subviews (while remaining `false` for system config and log details). In `ui/src/App.tsx`, render `EffortSelector` beside the mobile secondary view title when `mobileShellState.showEffortSelectorOnMobile` is active.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Mobile Secondary Header Effort Selector design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **Secondary view title truncation and button overflow on small viewports (≤ 375px):** The title span has `truncate min-w-0`, and the `EffortSelector` wrapper has `shrink-0`, ensuring the back button, title, and effort badge fit without wrapping or overlapping.
- **Exclusion of non-model secondary views:** `showEffortSelectorOnMobile` must remain `false` when opening `config` or `logDetail` where model reasoning effort selection is not applicable.

---

### Task 1: Update Mobile Shell State & Unit Tests (`mobileViewportHelper.ts` & `mobileViewportHelper.test.ts`)

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- `resolveMobileShellState(input: MobileNavigationInput): MobileShellState`
  - For `input.activeTab === 'discover' && input.discoverSubView === 'playground'`: `showEffortSelectorOnMobile: true`
  - For `input.activeTab === 'discover' && input.discoverSubView === 'embeddedWeb'`: `showEffortSelectorOnMobile: true`

- [x] **Step 1: Write failing unit test in `tests/mobileViewportHelper.test.ts`**

Add assertions in `describe('mobileViewportHelper - resolveMobileShellState', ...)`:
```ts
    expect(playgroundState.showEffortSelectorOnMobile).toBe(true);
    expect(embedState.showEffortSelectorOnMobile).toBe(true);
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL (`expected false to be true`)

- [x] **Step 3: Update `resolveMobileShellState` in `ui/src/utils/mobileViewportHelper.ts`**

In `ui/src/utils/mobileViewportHelper.ts`:
Set `showEffortSelectorOnMobile: true` in the `playground` and `embeddedWeb` branches of `resolveMobileShellState`.

- [x] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/mobileViewportHelper.ts tests/mobileViewportHelper.test.ts
git commit -m "$(cat <<'EOF'
feat(mobile): enable effort selector in mobile shell state for discover subviews

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Render Effort Selector in Mobile Header & Add Structural Invariant Tests (`App.tsx` & `mobileViewportHelper.test.ts`)

**Files:**
- Modify: `ui/src/App.tsx`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Consumes from `ui/src/components/EffortSelector.tsx`:
  - `<EffortSelector effortLevel={effortLevel} effortModelMappings={effortModelMappings} onSelectEffort={handleSelectEffort} onOpenMappingsConfig={...} />`

- [x] **Step 1: Add structural assertions in `tests/mobileViewportHelper.test.ts`**

Add assertions in `describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', ...)` verifying:
1. `ui/src/App.tsx` renders `mobileShellState.showEffortSelectorOnMobile` inside the `isMobileDetailActive` header branch.
2. `ui/src/App.tsx` passes `effortLevel`, `effortModelMappings`, and `handleSelectEffort` to the mobile secondary `EffortSelector`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mobileViewportHelper.test.ts`
Expected: FAIL on mobile secondary `EffortSelector` assertions.

- [x] **Step 3: Update `ui/src/App.tsx`**

In `ui/src/App.tsx` (inside the `isMobileDetailActive` block around line 810):
Add the `EffortSelector` rendering beside `getSecondaryViewTitle()`:
```tsx
                <span className="text-[var(--text-primary)] font-semibold text-xs truncate min-w-0">
                  {getSecondaryViewTitle()}
                </span>
                {mobileShellState.showEffortSelectorOnMobile && (
                  <div className="inline-flex shrink-0">
                    <EffortSelector
                      effortLevel={effortLevel}
                      effortModelMappings={effortModelMappings}
                      onSelectEffort={handleSelectEffort}
                      onOpenMappingsConfig={() => {
                        setConfigModalInitialTab('mappings');
                        setIsConfigModalOpen(true);
                      }}
                    />
                  </div>
                )}
```

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/App.tsx tests/mobileViewportHelper.test.ts docs/superpowers/plans/2026-11-01-mobile-secondary-header-effort-selector.md
git commit -m "$(cat <<'EOF'
fix(ui): render effort selector beside title on mobile discover secondary header

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
