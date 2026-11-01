# Header Model Usage Mobile Popover Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure the Top 3 model usage popover card (`HeaderModelUsage`) displays completely without floating off-screen on mobile devices, aligning with the proven responsive positioning pattern used by `HeaderQuickTranslate`.

**Architecture:** Update `ui/src/components/HeaderModelUsage.tsx` so the popover uses `fixed inset-x-3 top-14` on mobile viewports (`< 640px`) and `sm:absolute sm:right-0 sm:left-auto sm:top-full sm:mt-2 sm:w-80` on desktop, accompanied by a full-screen dimmed backdrop on mobile. Add structural invariant tests in `tests/modelHelpers.test.ts`.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Mobile Header Popover Alignment design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **Mobile horizontal overflow:** In narrow mobile screens (375px–430px), local `absolute right-0` relative to the pill (which sits to the left of the Quick Translate button) pushes the card leftwards off-screen. `fixed inset-x-3 top-14` guarantees exact viewport bounding with 12px safe margins on both left and right.
- **Desktop non-regression:** On screens `>= 640px`, the card must remain an absolute popover pinned to `top-full mt-2 right-0`.

---

### Task 1: Responsive Dual-Positioning & Invariant Tests (`HeaderModelUsage.tsx` & `modelHelpers.test.ts`)

**Files:**
- Modify: `ui/src/components/HeaderModelUsage.tsx`
- Modify: `tests/modelHelpers.test.ts`

- [x] **Step 1: Add structural assertions in `tests/modelHelpers.test.ts`**

Add assertions in `describe('HeaderModelUsage component & App header integration invariants', ...)`:
```ts
    expect(headerModelUsageCode).toContain('fixed inset-x-3 top-14');
    expect(headerModelUsageCode).toContain('sm:absolute sm:right-0 sm:left-auto sm:top-full');
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/modelHelpers.test.ts`
Expected: FAIL on `fixed inset-x-3 top-14` assertion.

- [x] **Step 3: Update `ui/src/components/HeaderModelUsage.tsx`**

1. Update the popover dialog container className:
   ```tsx
   <div
     role="dialog"
     aria-modal="true"
     data-testid="header-model-usage-popover"
     className="fixed inset-x-3 top-14 sm:absolute sm:right-0 sm:left-auto sm:top-full sm:mt-2 sm:w-80 sm:max-w-[calc(100vw-24px)] ui-popover p-3 sm:p-3.5 z-50 shadow-2xl flex flex-col space-y-3 animate-in fade-in zoom-in-95 duration-100"
   >
   ```
2. Update the backdrop styling to match `HeaderQuickTranslate`:
   ```tsx
   {isOpen && (
     <div
       className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
       onClick={() => setIsOpen(false)}
       aria-hidden="true"
     />
   )}
   ```

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/HeaderModelUsage.tsx tests/modelHelpers.test.ts docs/superpowers/plans/2026-11-01-header-model-usage-mobile-popover-alignment.md
git commit -m "$(cat <<'EOF'
fix(ui): use responsive fixed inset-x-3 positioning for mobile model usage popover

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
