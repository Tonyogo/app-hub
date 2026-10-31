# Light Mode Theme Overhaul (Linear / Stripe Palette) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the Light Mode color palette and component surface hierarchy into a crisp, high-contrast Linear / Stripe aesthetic (`#F3F5F9` canvas, `#FFFFFF` elevated cards, `#F8FAFC` subtle sub-panels, `#FFFFFF` crisp inputs, and deep `-600/-700` semantic accents).

**Architecture:** Centralize the 4-tier surface elevation tokens, shadow hierarchy, input/button/tab component styles, and Light Mode semantic color calibration inside `ui/src/index.css`. Audit and refine `App.tsx`, `DashboardView.tsx`, `ModelPerformanceMatrix.tsx`, `LogsView.tsx`, `SseStreamPreview.tsx`, `JsonTreeView.tsx`, and `ConfigModal.tsx` to eliminate muddy dark-mode glows, low-contrast pastel text, and heavy black modal backdrops in Light Mode. Add a unit test suite in `tests/lightThemeTokens.test.ts` that verifies the CSS token architecture and component class invariants.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Linear / Stripe Light Mode design (2026-10-31).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not break or alter the Dark Mode appearance (`:root.dark`, `:root[data-theme='dark']`); all Dark Mode tokens and styles must remain intact.
- Do not weaken or remove any existing test assertions (`AGENTS.md` Anti-Pattern 7).
- Ensure all 4 surface tiers (`--bg-canvas`, `--bg-surface`, `--bg-surface-sub`, `--bg-input`) have distinct hex values in Light Mode so nested cards and inputs never blend together.

## Review Focus

- `.ui-input` and `CustomSelect` trigger buttons inside `.ui-card-sub` (such as inside `ConfigModal` or `LogsView` sidebars) must have a crisp `#FFFFFF` (`var(--bg-input)`) background and visible `#CBD5E1` (`var(--border-input)`) border in Light Mode rather than blending into `#F8FAFC`.
- All pastel `-300` and `-400` semantic text utility classes (`text-indigo-400`, `text-emerald-400`, `text-amber-400`, `text-rose-400`, `text-blue-400`, `text-purple-400`, `text-cyan-400`, `text-fuchsia-400`) rendered without a `dark:` prefix must automatically map to readable `-600` / `-700` shades in `:root:not(.dark)`.
- Modal overlays (`ConfigModal`, `DiscoverConfigModal`, `CustomWebAppModal`) must use a lighter, refined glass backdrop (`bg-slate-900/30 dark:bg-black/60 backdrop-blur-sm`) in Light Mode instead of an oppressive `bg-black/60`.
- Active tab pills (`.ui-tab-pill-active`) and primary buttons (`.ui-btn-primary`) must replace muddy neon outer glows in Light Mode with crisp directional elevation shadows (`0 1px 2px rgba(79, 70, 229, 0.25)`).
- Hardcoded dark badges such as `bg-slate-700 text-slate-300` in `ModelPerformanceMatrix.tsx` or `bg-slate-700/30 text-slate-400` in `SseStreamPreview.tsx` must use theme-adaptive classes so they do not appear as dark blotches in Light Mode.

---

### Task 1: 4-Tier Surface Tokens, Component Classes & Semantic Color Calibration in `index.css`

**Files:**
- Modify: `ui/src/index.css`
- Modify: `ui/src/components/CustomSelect.tsx`
- Test: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Produces CSS custom properties in `:root` and `:root.dark` (`ui/src/index.css`):
  - `--bg-canvas`, `--bg-surface`, `--bg-surface-sub`, `--bg-input`, `--bg-surface-hover`
  - `--border-subtle`, `--border-hover`, `--border-input`
  - `--text-primary`, `--text-secondary`, `--text-muted`
  - `--shadow-card`, `--shadow-sub`, `--shadow-input`, `--shadow-popover`

- [x] **Step 1: Write the failing test in `tests/lightThemeTokens.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Light Mode Linear/Stripe Theme Tokens & CSS Architecture', () => {
  const cssPath = path.resolve(__dirname, '../ui/src/index.css');
  const cssContent = fs.readFileSync(cssPath, 'utf-8');

  it('defines distinct 4-tier surface colors for Light Mode in :root', () => {
    expect(cssContent).toContain('--bg-canvas: #f3f5f9');
    expect(cssContent).toContain('--bg-surface: #ffffff');
    expect(cssContent).toContain('--bg-surface-sub: #f8fafc');
    expect(cssContent).toContain('--bg-input: #ffffff');
    expect(cssContent).toContain('--border-input: #cbd5e1');
  });

  it('defines crisp elevation shadow tokens for Light Mode cards and inputs', () => {
    expect(cssContent).toContain('--shadow-card:');
    expect(cssContent).toContain('--shadow-sub:');
    expect(cssContent).toContain('--shadow-input:');
  });

  it('calibrates pastel -300/-400 semantic text utilities to high-contrast -600/-700 shades in :root:not(.dark)', () => {
    expect(cssContent).toContain(':root:not(.dark)');
    expect(cssContent).toContain('.text-indigo-400');
    expect(cssContent).toContain('.text-emerald-400');
    expect(cssContent).toContain('.text-amber-400');
    expect(cssContent).toContain('.text-rose-400');
  });
});
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: FAIL because `--bg-canvas: #f3f5f9`, `--bg-input: #ffffff`, and `--shadow-card:` are not yet defined in `ui/src/index.css`.

- [x] **Step 3: Implement the Linear / Stripe Light Mode token system in `ui/src/index.css` and `ui/src/components/CustomSelect.tsx`**

In `ui/src/index.css`:
1. Update `:root` (Light Mode) variables:
```css
  :root {
    --bg-canvas: #f3f5f9;
    --bg-surface: #ffffff;
    --bg-surface-sub: #f8fafc;
    --bg-input: #ffffff;
    --bg-surface-hover: rgba(15, 23, 42, 0.04);
    --border-subtle: #e2e8f0;
    --border-hover: #cbd5e1;
    --border-input: #cbd5e1;
    --text-primary: #0f172a;
    --text-secondary: #475569;
    --text-muted: #64748b;
    --code-bg: #f1f5f9;
    --code-text: #0f172a;
    --shadow-card: 0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 2px rgba(15, 23, 42, 0.03);
    --shadow-sub: 0 1px 2px rgba(15, 23, 42, 0.03);
    --shadow-input: inset 0 1px 2px rgba(15, 23, 42, 0.02), 0 1px 1px rgba(15, 23, 42, 0.02);
    --shadow-popover: 0 12px 32px -4px rgba(15, 23, 42, 0.12), 0 4px 12px -2px rgba(15, 23, 42, 0.06);
    --scrollbar-thumb: rgba(15, 23, 42, 0.16);
    --scrollbar-thumb-hover: rgba(15, 23, 42, 0.28);
    color-scheme: light;
  }
```
2. Update `:root.dark, :root[data-theme='dark']` to include the matching dark variables (`--bg-input: #10121a`, `--border-input: rgba(255, 255, 255, 0.1)`, `--shadow-card: 0 20px 25px -5px rgba(0, 0, 0, 0.5)`, `--shadow-sub: none`, `--shadow-input: none`, `--shadow-popover: 0 25px 50px -12px rgba(0, 0, 0, 0.7)`).
3. Expand `:root:not(.dark)` in `ui/src/index.css` so all unprefixed dark-theme pastel text classes automatically calibrate to high-contrast shades on light backgrounds:
   - `.text-slate-100, .text-slate-200 { color: var(--text-primary); }`
   - `.text-slate-300 { color: #334155; }`
   - `.text-slate-400 { color: var(--text-secondary); }`
   - `.text-slate-500 { color: #64748b; }`
   - `.text-indigo-300, .text-indigo-400 { color: #4f46e5; }`
   - `.text-emerald-300, .text-emerald-400 { color: #059669; }`
   - `.text-amber-300, .text-amber-400 { color: #d97706; }`
   - `.text-rose-300, .text-rose-400 { color: #e11d48; }`
   - `.text-blue-300, .text-blue-400 { color: #2563eb; }`
   - `.text-purple-300, .text-purple-400 { color: #7c3aed; }`
   - `.text-cyan-300, .text-cyan-400 { color: #0891b2; }`
   - `.text-fuchsia-300, .text-fuchsia-400 { color: #c026d3; }`
4. Refine `@layer components` in `ui/src/index.css`:
   - `.ui-popover`: use `box-shadow: var(--shadow-popover);` and `bg-[var(--bg-surface)]/95 backdrop-blur-xl border border-[var(--border-subtle)]`.
   - `.ui-card`: use `box-shadow: var(--shadow-card);` and `bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] rounded-2xl`.
   - `.ui-card-sub`: use `box-shadow: var(--shadow-sub);` and `bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-primary)] rounded-xl`.
   - `.ui-tab-container`: use `bg-[#eaecf2] dark:bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-xl p-1`.
   - `.ui-tab-pill-active`: use `!bg-indigo-600 !text-white shadow-sm dark:shadow-[0_0_12px_rgba(99,102,241,0.35)]`.
   - `.ui-btn-primary`: use `bg-indigo-600 hover:bg-indigo-500 dark:bg-gradient-to-r dark:from-indigo-600 dark:to-purple-600 text-white rounded-xl font-medium text-xs shadow-sm dark:shadow-[0_0_15px_rgba(99,102,241,0.25)] transition-all active:scale-[0.98]`.
   - `.ui-btn-secondary`: use `bg-[var(--bg-input)] dark:bg-white/[0.04] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-xl text-xs font-medium shadow-2xs dark:shadow-none transition-all active:scale-[0.98]`.
   - `.ui-input`: use `bg-[var(--bg-input)] border border-[var(--border-input)] hover:border-slate-400/80 dark:hover:border-[var(--border-hover)] focus:border-indigo-500 rounded-xl px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-mono transition-all` with `box-shadow: var(--shadow-input);`.
5. In `ui/src/components/CustomSelect.tsx`:
   - Update the trigger `<button>` background and border from `bg-[var(--bg-surface-sub)] ... border-[var(--border-subtle)]` to `bg-[var(--bg-input)] hover:bg-slate-50/80 dark:hover:bg-[var(--bg-surface-hover)] border border-[var(--border-input)] hover:border-slate-400/80 dark:hover:border-[var(--border-hover)] shadow-2xs dark:shadow-none` so dropdown triggers match `.ui-input` and stand out cleanly inside sub-cards in Light Mode.

- [x] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: PASS (4 passed)

- [x] **Step 5: Commit Task 1**

```bash
git add ui/src/index.css ui/src/components/CustomSelect.tsx tests/lightThemeTokens.test.ts
git commit -m "feat(ui): establish 4-tier Linear/Stripe light mode tokens and semantic calibration"
```

---

### Task 2: App Shell, Modals & Navigation Light Mode Refinement

**Files:**
- Modify: `ui/src/App.tsx`
- Modify: `ui/src/components/ThemeSwitcher.tsx`
- Modify: `ui/src/components/ConfigModal.tsx`
- Modify: `ui/src/components/DiscoverConfigModal.tsx`
- Modify: `ui/src/components/CustomWebAppModal.tsx`
- Test: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- No changes to component props; refines Light Mode surfaces, active nav items, header buttons, and modal backdrops.

- [x] **Step 1: Add test assertions in `tests/lightThemeTokens.test.ts` verifying modal backdrops and sidebar active states**

Append a test to `tests/lightThemeTokens.test.ts`:
```ts
  it('uses refined slate glass backdrop on modals in Light Mode instead of heavy black/60', () => {
    const configModal = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx'),
      'utf-8'
    );
    const discoverModal = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/DiscoverConfigModal.tsx'),
      'utf-8'
    );
    const customAppModal = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/CustomWebAppModal.tsx'),
      'utf-8'
    );

    expect(configModal).toContain('md:bg-slate-900/30 md:dark:bg-black/60');
    expect(discoverModal).toContain('bg-slate-900/30 dark:bg-black/60');
    expect(customAppModal).toContain('bg-slate-900/30 dark:bg-black/60');
  });
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: FAIL because the modal files currently use `bg-black/60`.

- [x] **Step 3: Refine Light Mode classes in `App.tsx`, `ThemeSwitcher.tsx`, `ConfigModal.tsx`, `DiscoverConfigModal.tsx`, and `CustomWebAppModal.tsx`**

1. **`ui/src/App.tsx`**:
   - Login screen background ambient blobs (`bg-indigo-600/15`, `bg-purple-600/10`): change to `bg-indigo-500/10 dark:bg-indigo-600/15` and `bg-purple-500/5 dark:bg-purple-600/10` so the login canvas stays clean in Light Mode.
   - Sidebar active nav item (line 608): change from `'bg-gradient-to-r from-indigo-500/15 via-purple-500/10 to-transparent text-indigo-600 dark:text-white border border-indigo-500/20 shadow-[0_0_15px_rgba(99,102,241,0.08)]'` to `'bg-indigo-50/90 dark:bg-gradient-to-r dark:from-indigo-500/15 dark:via-purple-500/10 dark:to-transparent text-indigo-700 dark:text-white font-semibold border border-indigo-200/80 dark:border-indigo-500/20 shadow-2xs dark:shadow-[0_0_15px_rgba(99,102,241,0.08)]'`.
   - Active indicator bar (line 614): change shadow to `shadow-none dark:shadow-[0_0_10px_rgba(99,102,241,0.8)]`.
   - Desktop sidebar collapse button in top header (line 767): change from `text-slate-400 hover:text-slate-200 hover:bg-white/[0.05] ... hover:border-white/[0.06]` to `text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors border border-transparent hover:border-[var(--border-subtle)]`.
   - Top bar action buttons (lines 887, 897, 919, 929, 941): use `bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm active:scale-95`.
   - Mobile bottom navigation inactive tab (line 1097): change `text-slate-400 hover:text-slate-200` to `text-[var(--text-secondary)] hover:text-[var(--text-primary)]`.
2. **`ui/src/components/ThemeSwitcher.tsx`**:
   - Compact header button (line 61): use `bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-white/[0.08] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] shadow-2xs dark:shadow-none transition-all active:scale-95`.
3. **`ui/src/components/ConfigModal.tsx`**:
   - Outer backdrop (line 863): change `md:bg-black/60` to `md:bg-slate-900/30 md:dark:bg-black/60`.
   - Active sidebar tab button (line 963): change `'bg-indigo-600/10 border border-indigo-500/30 text-indigo-400 dark:text-indigo-300 font-semibold shadow-xs'` to `'bg-indigo-50 dark:bg-indigo-600/10 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 font-semibold shadow-2xs'`.
4. **`ui/src/components/DiscoverConfigModal.tsx` & `ui/src/components/CustomWebAppModal.tsx`**:
   - Change modal backdrop `bg-black/60` to `bg-slate-900/30 dark:bg-black/60`.

- [x] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: PASS (5 passed)

- [x] **Step 5: Commit Task 2**

```bash
git add ui/src/App.tsx ui/src/components/ThemeSwitcher.tsx ui/src/components/ConfigModal.tsx ui/src/components/DiscoverConfigModal.tsx ui/src/components/CustomWebAppModal.tsx tests/lightThemeTokens.test.ts
git commit -m "feat(ui): refine app shell, header controls, and modal backdrops for light mode"
```

---

### Task 3: Dashboard, Logs & Inspector Components Light Mode Polish

**Files:**
- Modify: `ui/src/components/DashboardView.tsx`
- Modify: `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`
- Modify: `ui/src/components/LogsView.tsx`
- Modify: `ui/src/components/SseStreamPreview.tsx`
- Modify: `ui/src/components/JsonTreeView.tsx`
- Test: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Preserves all existing component props and data structures while eliminating remaining dark-only badge classes in Light Mode.

- [x] **Step 1: Add test assertions in `tests/lightThemeTokens.test.ts` checking that hardcoded dark badges in `ModelPerformanceMatrix` and `SseStreamPreview` are gone**

Append to `tests/lightThemeTokens.test.ts`:
```ts
  it('eliminates hardcoded dark slate badges in ModelPerformanceMatrix and SseStreamPreview', () => {
    const matrix = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/dashboard/ModelPerformanceMatrix.tsx'),
      'utf-8'
    );
    const ssePreview = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/SseStreamPreview.tsx'),
      'utf-8'
    );

    expect(matrix).not.toContain('bg-slate-700 text-slate-300');
    expect(ssePreview).not.toContain('bg-slate-700/30 text-slate-400');
  });
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: FAIL because `ModelPerformanceMatrix.tsx` contains `bg-slate-700 text-slate-300` and `SseStreamPreview.tsx` contains `bg-slate-700/30 text-slate-400`.

- [x] **Step 3: Update `ModelPerformanceMatrix.tsx`, `SseStreamPreview.tsx`, `DashboardView.tsx`, `LogsView.tsx`, and `JsonTreeView.tsx`**

1. **`ui/src/components/dashboard/ModelPerformanceMatrix.tsx`**:
   - Line 762 (`UNASSIGNED` badge in tooltip): replace `bg-slate-700 text-slate-300` with `bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300`.
   - Progress bar tracks (lines 481, 634): replace `bg-black/5 dark:bg-white/5 ... border-black/5 dark:border-white/5` with `bg-slate-200/70 dark:bg-white/5 ... border-slate-300/60 dark:border-white/5`.
2. **`ui/src/components/SseStreamPreview.tsx`**:
   - Line 187 (`content_block_stop` badge): replace `'bg-slate-700/30 text-slate-400 border-slate-700/40'` with `'bg-slate-200/70 dark:bg-slate-700/30 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700/40'`.
   - Assembled output card & event list items: ensure borders and code text use high-contrast adaptive tokens (`text-[var(--text-primary)]`, `bg-[var(--bg-surface)]`).
3. **`ui/src/components/DashboardView.tsx`**:
   - KPI cards: refine badge backgrounds (`bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-200/80 dark:border-indigo-500/20`, `bg-purple-50 dark:bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-200/80 dark:border-purple-500/20`).
   - SVG chart gridlines (line 327): update `text-black/[0.06] dark:text-white/[0.06]` to `text-slate-200 dark:text-white/[0.06]` so chart gridlines are crisp on white cards.
4. **`ui/src/components/LogsView.tsx`**:
   - Empty state icon (line 744): change `text-slate-700` to `text-slate-300 dark:text-slate-700`.
   - Clear search button (lines 559, 727): change `text-slate-500 hover:text-slate-300` to `text-[var(--text-muted)] hover:text-[var(--text-primary)]`.
   - Selected log item card (line 785): refine Light Mode active state to `'bg-indigo-50/90 border-indigo-300 text-slate-900 dark:bg-indigo-600/15 dark:border-indigo-500/80 dark:text-indigo-100 shadow-xs ring-1 ring-indigo-500/20'`.
5. **`ui/src/components/JsonTreeView.tsx`**:
   - Refine Light Mode syntax colors for crisp VS Code Light+ / Linear readability:
     - String (`valueColor` default): `'text-emerald-700 dark:text-emerald-300'`
     - Number: `'text-blue-700 dark:text-blue-300 font-semibold'`
     - Boolean: `'text-amber-700 dark:text-amber-400 font-semibold'`
     - Property key (`name`): `'text-violet-700 dark:text-indigo-300 font-semibold'`

- [x] **Step 4: Run full verification (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck`: 0 errors
- `npm run format:check`: All matched files use Prettier code style!
- `npm test`: All 12 test suites pass
- `npm run build`: Production bundle builds cleanly

- [x] **Step 5: Commit Task 3**

```bash
git add ui/src/components/DashboardView.tsx ui/src/components/dashboard/ModelPerformanceMatrix.tsx ui/src/components/LogsView.tsx ui/src/components/SseStreamPreview.tsx ui/src/components/JsonTreeView.tsx tests/lightThemeTokens.test.ts
git commit -m "feat(ui): polish dashboard, logs, and json inspector contrast in light mode"
```
