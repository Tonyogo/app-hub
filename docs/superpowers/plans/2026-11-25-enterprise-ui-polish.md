# Enterprise UI Polish (Option C — Stripe / Cloudflare Console) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Elevate the existing single-row top-nav `app-hub` SPA console to Stripe / Cloudflare enterprise visual quality via self-hosted typography, multi-layer surface elevation, a decluttered 2-group header with active nav underline, a seamless Dashboard Metric Strip + responsive Nice-Ticks APM chart, an Edge-to-Edge `LogsView` split pane, and an enterprise-aligned `DiscoverHubView`.

**Architecture:** All changes stay within the UI SPA (`ui/`) and test suites (`tests/`), introducing zero backend Worker changes and preserving existing routes, keyboard shortcuts (`⌘1`–`⌘3`), and mobile layouts. Shared foundations (self-hosted `@fontsource-variable/*` fonts, CSS elevation/control primitives, `computeNiceTicks`, `getStackedBarSegments(..., baseY)`, `resolveMainWorkspaceClass({ isEdgeToEdge })`) are established first and consumed cleanly by the Header, Dashboard, Logs, and Discover views.

**Tech Stack:** React 18, TypeScript (strict), Tailwind CSS 3, Vite 5, `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`, Lucide React, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-25-enterprise-ui-polish-design.md`

## Global Constraints

- Preserve the single-row `md:h-[52px]` desktop top navigation shell (`dashboard` / `logs` / `discover`) and existing mobile header/bottom-nav layout.
- Zero external font CDN URLs (no `fonts.googleapis.com`); fonts must be self-hosted in `dist/ui` via `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`.
- Zero new TypeScript `any` usages across all modified or added files (`npm run typecheck` must pass with 0 errors in both Worker and UI).
- Preserve all WCAG 2.1 AA contrast (`≥ 4.5:1` text/badges, `≥ 3.0:1` chart series) and anti-Indigo / anti-Slate guardrails in `tests/themeColorSystem.test.ts` (that test file must pass unmodified).
- Maintain backward compatibility for existing exported helper signatures (`getStackedBarSegments` 5-arg call, `resolveStackedHoverMarker` 6-arg call, `resolveMainWorkspaceClass` 3-field call, `ThemeSwitcher` `header` and `login` variants).
- Every task follows strict TDD (RED → verify FAIL → minimal GREEN → verify PASS → commit) and keeps Prettier formatting compliant (`npm run format:check`).

## Review Focus

- `computeNiceTicks` with degenerate inputs (`0`, negative values, `NaN`, `Infinity`, sub-unit decimals like `0.3`, and large counts like `1_250_000`) — must never loop infinitely, emit `NaN`, or drift with floating-point artifacts (pinned in Task 3).
- `DashboardView` SVG chart when `ResizeObserver` is unavailable or reports `0 × 0` (SSR, jsdom, hidden tab) — must fall back safely to positive dimensions (`920 × 240`) with finite coordinates and non-zero plot bounds (pinned in Task 3).
- `ThemeSwitcher` `variant="menu"` mounted inside `App.tsx` desktop utility popover — must expose `data-testid="theme-option-system|light|dark"` and `role="menuitemradio"` without breaking `variant="header"` or `variant="login"` or Escape key closing (pinned in Task 2).
- `resolveMainWorkspaceClass` called both with legacy 3-field objects (omitting `isEdgeToEdge`) and with `{ isEdgeToEdge: true }` across desktop and mobile detail states — must preserve existing outputs for non-edge-to-edge callers while making `LogsView` flush `p-0` (pinned in Task 5).
- Self-hosted font bundling and Clean Blue/Zinc surface token consistency — `npm run build` must emit local `.woff2` files into `dist/ui/assets` with zero Google Fonts links, while Light `--bg-canvas: #f7f8fa` stays synchronized between `index.css` and `themeHelpers.ts` (pinned in Task 1 & Task 6).

---

### Task 1: Foundation — Self-Hosted Fonts, Elevation Tokens & Clean Blue Favicon

**Files:**

- Modify: `ui/package.json`
- Modify: `ui/src/main.tsx:1-12`
- Modify: `ui/tailwind.config.js:1-36`
- Modify: `ui/index.html:35-48`
- Modify: `ui/src/index.css:5-98,210-292`
- Modify: `ui/src/theme/themeHelpers.ts:4-9`
- Modify: `tests/lightThemeTokens.test.ts:24-95,137-143`
- Create: `tests/enterpriseUiPolish.test.ts`

**Interfaces:**

- Consumes: existing CSS custom properties and Clean Blue `--accent-*` tokens in `ui/src/index.css`.
- Produces:
  - Self-hosted font imports in `ui/src/main.tsx` (`@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`).
  - CSS primitives in `ui/src/index.css`: `--shadow-card-hover`, `.ui-card-interactive`, `.ui-header-pill`, `.ui-header-icon`.
  - Updated `LIGHT_CANVAS_COLOR = '#f7f8fa'` exported via `getBrowserCanvasColor('light')` in `ui/src/theme/themeHelpers.ts`.

- [ ] **Step 1: Write failing foundation tests in `tests/enterpriseUiPolish.test.ts` and update `tests/lightThemeTokens.test.ts`**

Create `tests/enterpriseUiPolish.test.ts` with the Task 1 describe block asserting:

```ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');
const readUiRoot = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui', relPath), 'utf-8');

describe('Task 1 — Self-hosted fonts, Stripe/Cloudflare elevation tokens & favicon', () => {
  it('imports self-hosted Inter and JetBrains Mono variable fonts in main.tsx and maps them in tailwind.config.js without external font CDNs', () => {
    const mainSrc = readUi('main.tsx');
    const tailwindSrc = readUiRoot('tailwind.config.js');
    const htmlSrc = readUiRoot('index.html');
    const pkgJson = JSON.parse(readUiRoot('package.json')) as {
      dependencies?: Record<string, string>;
    };

    expect(pkgJson.dependencies?.['@fontsource-variable/inter']).toBeTruthy();
    expect(pkgJson.dependencies?.['@fontsource-variable/jetbrains-mono']).toBeTruthy();
    expect(mainSrc).toContain("import '@fontsource-variable/inter';");
    expect(mainSrc).toContain("import '@fontsource-variable/jetbrains-mono';");
    expect(tailwindSrc).toContain('"Inter Variable"');
    expect(tailwindSrc).toContain('"JetBrains Mono Variable"');
    expect(htmlSrc).not.toContain('fonts.googleapis.com');
    expect(htmlSrc).toContain('%232563eb');
    expect(htmlSrc).not.toContain('%236366f1');
  });

  it('defines multi-layer Stripe/Cloudflare elevation tokens and reusable header/card primitives in index.css', () => {
    const css = readUi('index.css');
    expect(css).toContain('--bg-canvas: #f7f8fa');
    expect(css).toContain('--border-subtle: #e6e8ec');
    expect(css).toContain('--border-hover: #d4d7dd');
    expect(css).toContain('--border-input: #d4d7dd');
    expect(css).toContain('--chart-grid: #e6e8ec');
    expect(css).toContain('--shadow-card: 0 1px 2px rgba(9, 9, 11, 0.04), 0 4px 12px -2px rgba(9, 9, 11, 0.04)');
    expect(css).toContain('--shadow-card-hover:');
    expect(css).toContain('inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 3px rgba(0, 0, 0, 0.35)');
    expect(css).toContain('.ui-card-interactive');
    expect(css).toContain('.ui-header-pill');
    expect(css).toContain('.ui-header-icon');
  });
});
```

Update `tests/lightThemeTokens.test.ts` lines 26, 30, 31, 42, and 141 to expect `#f7f8fa` for Light `--bg-canvas` / `getBrowserCanvasColor('light')`, `#e6e8ec` for `--border-subtle` / `--chart-grid`, and `#d4d7dd` for `--border-input`.

- [ ] **Step 2: Run tests to verify RED failure**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/lightThemeTokens.test.ts`
Expected: FAIL on missing `@fontsource-variable/*` dependencies, `#2563eb` favicon, `#f7f8fa` / `#e6e8ec` / `.ui-header-pill` tokens.

- [ ] **Step 3: Install local variable fonts and implement foundation updates**

1. Install packages inside `ui/`:
   `npm --prefix ui install @fontsource-variable/inter @fontsource-variable/jetbrains-mono`
2. In `ui/src/main.tsx`, add `import '@fontsource-variable/inter';` and `import '@fontsource-variable/jetbrains-mono';` immediately before `import './index.css';`.
3. In `ui/tailwind.config.js`, prepend `'"Inter Variable"'` to `fontFamily.sans` and `'"JetBrains Mono Variable"'` to `fontFamily.mono` (keep `rgba(9, 9, 11, ...)` Zinc shadows unchanged).
4. In `ui/index.html`, change the inline SVG favicon fill `%236366f1` to `%232563eb`.
5. In `ui/src/theme/themeHelpers.ts`, change `LIGHT_CANVAS_COLOR` from `'#f4f4f5'` to `'#f7f8fa'`.
6. In `ui/src/index.css`:
   - Light `:root`: set `--bg-canvas: #f7f8fa;`, `--border-subtle: #e6e8ec;`, `--border-hover: #d4d7dd;`, `--border-input: #d4d7dd;`, `--chart-grid: #e6e8ec;`, `--shadow-card: 0 1px 2px rgba(9, 9, 11, 0.04), 0 4px 12px -2px rgba(9, 9, 11, 0.04);`, `--shadow-card-hover: 0 2px 4px rgba(9, 9, 11, 0.05), 0 8px 20px -4px rgba(9, 9, 11, 0.07);`.
   - Dark `:root.dark, :root[data-theme='dark']`: set `--shadow-card: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 3px rgba(0, 0, 0, 0.35);` and `--shadow-card-hover: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 8px 24px -4px rgba(0, 0, 0, 0.55);`.
   - Add `@layer components` primitives `.ui-card-interactive`, `.ui-header-pill`, and `.ui-header-icon` per Spec Section 3.3.

- [ ] **Step 4: Run tests to verify GREEN + WCAG guardrails intact**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/lightThemeTokens.test.ts tests/themeColorSystem.test.ts`
Expected: PASS (all 3 test files green, including full WCAG AA contrast checks).

- [ ] **Step 5: Commit Task 1**

```bash
git add ui/package.json ui/package-lock.json ui/src/main.tsx ui/tailwind.config.js ui/index.html ui/src/index.css ui/src/theme/themeHelpers.ts tests/lightThemeTokens.test.ts tests/enterpriseUiPolish.test.ts
git commit -m "feat(ui): bundle self-hosted Inter/JetBrains Mono fonts and Stripe-style elevation tokens"
```

---

### Task 2: Global Header Decluttering, Active Nav Underline & Menu ThemeSwitcher

**Files:**

- Modify: `ui/src/components/ThemeSwitcher.tsx:6-151`
- Modify: `ui/src/components/EffortSelector.tsx:70-108`
- Modify: `ui/src/components/HeaderModelUsage.tsx:121-143`
- Modify: `ui/src/components/HeaderQuickTranslate.tsx:445-465`
- Modify: `ui/src/components/HeaderNotifications.tsx:253-277`
- Modify: `ui/src/App.tsx:825-1120`
- Modify: `tests/lightThemeTokens.test.ts:130-136`
- Modify: `tests/obsidianUiPhase1.test.ts:22-34`
- Modify: `tests/enterpriseUiPolish.test.ts`

**Interfaces:**

- Consumes: `.ui-header-pill` and `.ui-header-icon` from Task 1 (`ui/src/index.css`).
- Produces:
  - `ThemeSwitcherProps.variant?: 'sidebar' | 'header' | 'login' | 'menu'` (`variant="menu"` renders an inline 3-state segmented theme selector using `ui-tab-container`, preserving `data-testid="theme-option-system|light|dark"` and `role="menuitemradio"`).
  - Desktop header active nav underline (`h-[2px]` `bg-[var(--accent-fill)]`), 2-group right utility bar separated by `data-testid="header-control-divider"`, and desktop utility menu containing `<ThemeSwitcher variant="menu" />` and `data-testid="desktop-menu-refresh-btn"`.

- [ ] **Step 1: Write failing Task 2 assertions in `tests/enterpriseUiPolish.test.ts` and update `tests/lightThemeTokens.test.ts`**

Append to `tests/enterpriseUiPolish.test.ts`:

```ts
describe('Task 2 — Decluttered 2-group header, active nav underline & menu ThemeSwitcher', () => {
  it('renders desktop active nav underline and 2-group right utility bar without standalone desktop refresh/theme triggers', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('bg-[var(--accent-fill)]');
    expect(app).toContain('data-testid="header-control-divider"');
    expect(app).toContain('<ThemeSwitcher variant="menu" />');
    expect(app).toContain('data-testid="desktop-menu-refresh-btn"');
    expect(app).not.toContain('<ThemeSwitcher variant="header" />');
  });

  it('unifies status pills on .ui-header-pill and icon triggers on .ui-header-icon', () => {
    const effort = readUi('components/EffortSelector.tsx');
    const usage = readUi('components/HeaderModelUsage.tsx');
    const translate = readUi('components/HeaderQuickTranslate.tsx');
    const notify = readUi('components/HeaderNotifications.tsx');

    expect(effort).toContain('ui-header-pill');
    expect(effort).not.toContain('bg-emerald-500/10 hover:bg-emerald-500/15');
    expect(usage).toContain('ui-header-pill');
    expect(translate).toContain('ui-header-icon');
    expect(notify).toContain('ui-header-icon');
  });

  it('supports inline 3-state segmented menu variant in ThemeSwitcher without breaking header/login variants', () => {
    const switcher = readUi('components/ThemeSwitcher.tsx');
    expect(switcher).toContain("variant?: 'sidebar' | 'header' | 'login' | 'menu'");
    expect(switcher).toContain("if (variant === 'menu')");
    expect(switcher).toContain('data-testid={testId}');
    expect(switcher).toContain('role="menuitemradio"');
    expect(switcher).toContain('data-testid="theme-switcher-trigger"');
  });
});
```

Update `tests/lightThemeTokens.test.ts:130-135` to assert the new Clean Blue active bottom indicator (`bg-[var(--accent-fill)]`) instead of the retired `bg-zinc-100 dark:bg-white/[0.08]` block.

- [ ] **Step 2: Run tests to verify RED failure**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/lightThemeTokens.test.ts tests/obsidianUiPhase1.test.ts`
Expected: FAIL on missing `header-control-divider`, `variant="menu"`, `ui-header-pill`, `ui-header-icon`.

- [ ] **Step 3: Implement unified header triggers, `ThemeSwitcher` menu variant, and `App.tsx` header decluttering**

1. In `ui/src/components/ThemeSwitcher.tsx`:
   - Extend `ThemeSwitcherProps.variant` to `'sidebar' | 'header' | 'login' | 'menu'`.
   - When `variant === 'menu'`, render a compact labelled block containing a 3-column `ui-tab-container w-full grid grid-cols-3 gap-0.5` with buttons for `system`, `light`, `dark` carrying `role="menuitemradio"`, `aria-checked={isActive}`, `data-testid={testId}`, and `renderIcon(mode, 'w-3.5 h-3.5')` + short label. Keep `variant="header"` and `variant="login"` intact.
2. In `ui/src/components/EffortSelector.tsx`:
   - Replace the colored outer `pillColorStyles` badge with `ui-header-pill h-8 inline-flex items-center space-x-1 sm:space-x-1.5 px-2 sm:px-2.5 text-xs font-medium` (keeping `SignalBars` colors untouched as the compact semantic cue).
3. In `ui/src/components/HeaderModelUsage.tsx`:
   - Apply `ui-header-pill h-8 px-2 sm:px-2.5 text-xs inline-flex items-center gap-1.5 shrink-0` (with open state `bg-[var(--bg-surface-sub)] border-[var(--border-hover)] text-[var(--text-primary)]`).
4. In `ui/src/components/HeaderQuickTranslate.tsx`:
   - Convert trigger button to compact icon-only `ui-header-icon h-8 w-8` with `aria-label={t('quickTranslate.title')}` and `title={t('quickTranslate.title')}`, keeping `<Languages className="w-4 h-4" />` and active open tint `bg-[var(--bg-surface-sub)] text-[var(--text-primary)]`.
5. In `ui/src/components/HeaderNotifications.tsx`:
   - Convert trigger button to `relative ui-header-icon h-8 w-8` (removing the framed `border-[var(--border-input)]` box), keeping the unread rose counter badge intact.
6. In `ui/src/App.tsx`:
   - Upgrade desktop top nav buttons (`data-testid="desktop-top-nav"`) to full-height `h-[52px] relative inline-flex items-center gap-2 px-3 text-[13px] transition-colors` with active bottom underline `<span className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-[var(--accent-fill)]" />`.
   - Organize desktop right bar into Group 1 (`EffortSelector` + `HeaderModelUsage`), `<div data-testid="header-control-divider" className="hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-1 shrink-0" />`, and Group 2 (`HeaderQuickTranslate`, `HeaderNotifications`, fullscreen button `.ui-header-icon`, settings button `.ui-header-icon`, utility menu trigger `.ui-header-icon`).
   - Remove standalone desktop header Refresh button and standalone `<ThemeSwitcher variant="header" />`; inside the desktop utility popover (`w-56 ui-popover p-1.5`), place `<ThemeSwitcher variant="menu" />` below `gateway-health-row` and add `data-testid="desktop-menu-refresh-btn"` calling `handleRefresh()`.
   - Verify `tests/obsidianUiPhase1.test.ts` expectations (`h-8`, `h-8 w-8`, `header-fullscreen-btn`, `gateway-health-row`, `EffortSelector`, `Settings`) still pass cleanly.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/lightThemeTokens.test.ts tests/obsidianUiPhase1.test.ts tests/themeColorSystem.test.ts tests/fullscreenHelper.test.ts`
Expected: PASS (all 5 files green).

- [ ] **Step 5: Commit Task 2**

```bash
git add ui/src/components/ThemeSwitcher.tsx ui/src/components/EffortSelector.tsx ui/src/components/HeaderModelUsage.tsx ui/src/components/HeaderQuickTranslate.tsx ui/src/components/HeaderNotifications.tsx ui/src/App.tsx tests/lightThemeTokens.test.ts tests/enterpriseUiPolish.test.ts
git commit -m "feat(ui): declutter desktop header into 2 unified groups with active nav underline"
```

---

### Task 3: Chart Helpers (`computeNiceTicks`, `baseY`) & Responsive Dashboard Metric Strip + APM Chart

**Files:**

- Modify: `ui/src/utils/chartHelpers.ts:97-134`
- Modify: `ui/src/components/DashboardView.tsx:1-30,290-690,734-1010`
- Modify: `tests/enterpriseUiPolish.test.ts`

**Interfaces:**

- Consumes: `DASHBOARD_MODEL_PALETTES`, `getDashboardModelPalette`, `resolveStackedHoverMarker`, `getBezierSplinePath`, `getBezierAreaPath` in `ui/src/utils/chartHelpers.ts`.
- Produces:
  - `export interface NiceTicksResult { max: number; ticks: number[]; }`
  - `export function computeNiceTicks(maxValue: number, targetIntervals?: number, minCeiling?: number): NiceTicksResult`
  - Updated `getStackedBarSegments<T>(..., plottingHeight?: number, baseY?: number): StackedSegment[]` (6th arg defaults to `140`).
  - `DashboardView`: unified Page Header with `data-testid="dashboard-refresh-btn"`, seamless 4-column `data-testid="dashboard-metric-strip"`, and `ResizeObserver`-measured pixel SVG chart.

- [ ] **Step 1: Write failing Task 3 unit & structure tests in `tests/enterpriseUiPolish.test.ts`**

Import `computeNiceTicks` and `getStackedBarSegments` from `../ui/src/utils/chartHelpers` and add tests covering:

- `computeNiceTicks(0, 4, 4)` → `{ max: 4, ticks: [0, 1, 2, 3, 4] }`
- `computeNiceTicks(-10, 4, 100)` & `computeNiceTicks(Number.NaN, 4, 100)` & `computeNiceTicks(Number.POSITIVE_INFINITY, 4, 100)` → `{ max: 100, ticks: [0, 25, 50, 75, 100] }`
- `computeNiceTicks(73, 4, 4)` → `{ max: 80, ticks: [0, 20, 40, 60, 80] }`
- `computeNiceTicks(1350, 4, 4)` → `{ max: 1500, ticks: [0, 500, 1000, 1500] }`
- `computeNiceTicks(0.3, 4, 0.4)` → clean finite ticks without floating-point drift (`ticks[0] === 0`, `ticks[ticks.length - 1] === max`, `max >= 0.4`)
- `computeNiceTicks(1_250_000, 4, 4)` → `max >= 1_250_000`, `ticks.length <= 6`, all finite clean integers
- `getStackedBarSegments` 5-arg default still anchors to `baseY = 140`, while 6th arg `baseY = 212` anchors bottom of first segment to `212` (`seg.y + seg.height === 212`).
- `DashboardView.tsx` contains `data-testid="dashboard-refresh-btn"`, `data-testid="dashboard-metric-strip"`, `ShieldCheck`, `Activity`, `ResizeObserver`, `computeNiceTicks`, safe fallback dimensions (`{ width: 920, height: 240 }`), and does NOT hardcode `const svgWidth = 1000;` or `const svgHeight = 170;`.

- [ ] **Step 2: Run tests to verify RED failure**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/obsidianUiPhase1.test.ts`
Expected: FAIL on missing `computeNiceTicks`, missing `baseY` support, and legacy fixed `svgWidth = 1000` / isolated KPI cards in `DashboardView.tsx`.

- [ ] **Step 3: Implement `computeNiceTicks`, `getStackedBarSegments(..., baseY)`, and Dashboard Page Header + Metric Strip + Responsive Chart**

1. In `ui/src/utils/chartHelpers.ts`:
   - Add `NiceTicksResult` and `computeNiceTicks(maxValue: number, targetIntervals: number = 4, minCeiling: number = 4): NiceTicksResult`:
     - Normalize `safeIntervals = Number.isFinite(targetIntervals) && targetIntervals >= 1 ? Math.round(targetIntervals) : 4`, `safeMin = Number.isFinite(minCeiling) && minCeiling > 0 ? minCeiling : 4`, `effectiveMax = Number.isFinite(maxValue) && maxValue > 0 ? Math.max(maxValue, safeMin) : safeMin`.
     - Compute `rawStep = effectiveMax / safeIntervals`, `magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)))`, `normalized = rawStep / magnitude`, pick first `m` in `[1, 2, 2.5, 5, 10]` where `m >= normalized`, set `step = m * magnitude`, `max = Math.ceil(effectiveMax / step) * step`, and generate `ticks` from `0` to `max` stepping by `step` rounded via `Math.round(val * 1e6) / 1e6`.
   - Extend `getStackedBarSegments` signature with optional 6th parameter `baseY: number = 140` and replace `const baseY = 140;` with that parameter.
2. In `ui/src/components/DashboardView.tsx`:
   - Import `ShieldCheck`, `Activity` from `lucide-react` and `computeNiceTicks` from `../utils/chartHelpers`.
   - Upgrade Page Header: `text-xl font-semibold tracking-tight` title, inline health summary line (`dotColor` + `serverHealthState.label` + `healthyCount/total` + `probing` indicator), right-side time range selector + `data-testid="dashboard-refresh-btn"` (`ui-btn-secondary h-8 w-8`, triggers `loadData(range)` and `fetchProbe(true)`).
   - Replace the 4 isolated KPI cards with one `ui-card overflow-hidden` container (`data-testid="dashboard-metric-strip"`) with `grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-subtle)]` implementing the 4 slots from Spec Section 5.2 (`Total Requests` with `<BarChart3 />`, `Average Latency` with `<Clock />`, `Service Availability` with `<ShieldCheck />`, `Gateway Uptime` displaying `formatUptime(status.uptime)` with `<Activity />`), using `text-[26px] sm:text-[28px] font-semibold tracking-tight tabular-nums` and `font-sans` labels.
   - Measure chart plot wrapper via `useRef<HTMLDivElement>` + `ResizeObserver` into `chartSize` state initialized to `{ width: 920, height: 240 }` (guarded for missing `ResizeObserver` and ignoring `width <= 0 || height <= 0`), deriving dynamic `svgWidth`, `svgHeight`, `paddingLeft = 52`, `paddingRight = 20`, `paddingTop = 18`, `paddingBottom = 28`, `plottingWidth = Math.max(120, svgWidth - paddingLeft - paddingRight)`, `plottingHeight = Math.max(80, svgHeight - paddingTop - paddingBottom)`, `yMax = svgHeight - paddingBottom`.
   - Replace `limit / 3` ticks with `computeNiceTicks(maxVolume, 4, 4)` and `computeNiceTicks(maxLatency, 4, 100)`, passing `yMax` as the 6th argument to `getStackedBarSegments(...)`.
   - Preserve `<svg`, `resolveStackedHoverMarker(..., chartPrimaryColor)`, `stroke="var(--chart-grid)"`, `fill="var(--chart-axis)"`, hover crosshair, and tooltip positioning (computing pointer `svgX` cleanly against `rect.width` & `svgWidth`).

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/obsidianUiPhase1.test.ts tests/themeColorSystem.test.ts`
Expected: PASS (all 3 files green).

- [ ] **Step 5: Commit Task 3**

```bash
git add ui/src/utils/chartHelpers.ts ui/src/components/DashboardView.tsx tests/enterpriseUiPolish.test.ts
git commit -m "feat(ui): upgrade dashboard to seamless metric strip and responsive nice-ticks chart"
```

---

### Task 4: Dashboard Subcomponents — UpstreamNodesOverview & ModelPerformanceMatrix Polish

**Files:**

- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx:72-170,310-345`
- Modify: `ui/src/components/dashboard/ModelPerformanceMatrix.tsx:222-665`
- Modify: `tests/obsidianUiPhase1.test.ts:164-181`
- Modify: `tests/enterpriseUiPolish.test.ts`

**Interfaces:**

- Consumes: unified `rounded-xl` card radius and `font-sans` vs `font-mono tabular-nums` typography rules from Task 1.
- Produces: refined `UpstreamNodesOverview` and `ModelPerformanceMatrix` (zero `rounded-2xl` mismatch, zero table-wide `font-mono`, zero blue non-link request counts, subtle `thead` surface tint).

- [ ] **Step 1: Write failing Task 4 assertions in `tests/enterpriseUiPolish.test.ts` and update `tests/obsidianUiPhase1.test.ts`**

Append to `tests/enterpriseUiPolish.test.ts`:

```ts
describe('Task 4 — UpstreamNodesOverview & ModelPerformanceMatrix typography and radius polish', () => {
  it('unifies UpstreamNodesOverview card radius to rounded-xl without rounded-2xl', () => {
    const nodes = readUi('components/dashboard/UpstreamNodesOverview.tsx');
    expect(nodes).not.toContain('rounded-2xl');
    expect(nodes).toContain('ui-card p-4 sm:p-5');
  });

  it('removes table-wide font-mono, adds subtle thead surface tint, and stops coloring total requests in accent blue in ModelPerformanceMatrix', () => {
    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');
    expect(matrix).not.toContain('<table className="w-full text-left text-xs font-mono');
    expect(matrix).toContain('bg-[var(--bg-surface-sub)]/70');
    expect(matrix).not.toContain('font-bold tabular-nums text-[var(--accent-text)]');
    expect(matrix).not.toContain('font-bold text-[11px] tabular-nums text-[var(--accent-text)]');
  });
});
```

Update `tests/obsidianUiPhase1.test.ts:164-181` (`ModelPerformanceMatrix` `<thead>` check) so the updated `thead` row class matches the new subtle Stripe/Cloudflare header surface tint while still forbidding legacy heavy dark header styling and preserving all other assertions.

- [ ] **Step 2: Run tests to verify RED failure**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/obsidianUiPhase1.test.ts`
Expected: FAIL on `rounded-2xl` in `UpstreamNodesOverview.tsx` and table-wide `font-mono` / blue request counts in `ModelPerformanceMatrix.tsx`.

- [ ] **Step 3: Implement `UpstreamNodesOverview.tsx` and `ModelPerformanceMatrix.tsx` polish**

1. In `ui/src/components/dashboard/UpstreamNodesOverview.tsx`:
   - Replace `rounded-2xl` on node cards with standard `ui-card p-4 sm:p-5` (`rounded-xl`).
   - Simplify top section heading to `text-sm font-semibold text-[var(--text-primary)] tracking-tight` (keeping `<Server className="w-4 h-4 text-[var(--text-muted)]" />` quiet).
   - Keep node title, mode text, and key pool labels in `font-sans`; scope `font-mono tabular-nums` to weight number, URL, and latency ms.
2. In `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`:
   - Change `<table>` class from `text-xs font-mono` to `text-[13px] font-sans` so all Chinese column headers and status labels render cleanly in Inter / system CJK sans.
   - Add subtle `bg-[var(--bg-surface-sub)]/70` to `<thead>` row (`<tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/70 text-[var(--text-secondary)] text-xs">`).
   - Change Total Requests desktop cell (`<td>`) and mobile summary value from `text-[var(--accent-text)]` to `text-[var(--text-primary)] font-semibold font-mono tabular-nums`.
   - Apply `font-mono tabular-nums` locally to model names, numeric metrics, latency values, and throughput; keep Chinese tier labels (`极速`/`正常`/`较慢`) and footer labels (`主力模型`/`最快响应`/`系统总吞吐`) in `font-sans`.
   - Keep `UpstreamNodeCapsule` clean and lightweight (`rounded-md`).

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/obsidianUiPhase1.test.ts tests/themeColorSystem.test.ts`
Expected: PASS (all 3 files green).

- [ ] **Step 5: Commit Task 4**

```bash
git add ui/src/components/dashboard/UpstreamNodesOverview.tsx ui/src/components/dashboard/ModelPerformanceMatrix.tsx tests/obsidianUiPhase1.test.ts tests/enterpriseUiPolish.test.ts
git commit -m "refactor(ui): polish dashboard node cards and model matrix typography"
```

---

### Task 5: LogsView Edge-to-Edge Split Pane & Flat Scannable List

**Files:**

- Modify: `ui/src/utils/fullscreenHelper.ts:14-19,78-92`
- Modify: `ui/src/App.tsx:1265-1275`
- Modify: `ui/src/components/LogsView.tsx:542-960`
- Modify: `tests/fullscreenHelper.test.ts:69-114`
- Modify: `tests/enterpriseUiPolish.test.ts`

**Interfaces:**

- Consumes: existing `formatLogCardItem` and `ui-badge-*` classes in `LogsView.tsx`.
- Produces:
  - Extended `MainWorkspaceClassInput` with optional `isEdgeToEdge?: boolean` in `ui/src/utils/fullscreenHelper.ts`.
  - Edge-to-edge flush `LogsView` split pane with `divide-y` flat list rows and single semantic status badge per row.

- [ ] **Step 1: Write failing Task 5 tests in `tests/fullscreenHelper.test.ts` and `tests/enterpriseUiPolish.test.ts`**

Add to `tests/fullscreenHelper.test.ts`:

```ts
it('returns edge-to-edge p-0 layout when isEdgeToEdge is true while preserving legacy 3-field callers', () => {
  expect(
    resolveMainWorkspaceClass({
      isAppFullscreen: false,
      isWorkbenchTab: true,
      isMobileDetailActive: false,
      isEdgeToEdge: true,
    })
  ).toBe('p-0 flex flex-col h-full overflow-hidden');

  expect(
    resolveMainWorkspaceClass({
      isAppFullscreen: false,
      isWorkbenchTab: true,
      isMobileDetailActive: true,
      isEdgeToEdge: true,
    })
  ).toBe('p-0 flex flex-col h-full overflow-hidden');
});
```

Add to `tests/enterpriseUiPolish.test.ts`:

```ts
describe('Task 5 — LogsView Edge-to-Edge split pane & flat scannable list', () => {
  it('passes isEdgeToEdge for logs tab in App.tsx and renders flush split panes with flat divide-y list rows in LogsView', () => {
    const app = readUi('App.tsx');
    const logs = readUi('components/LogsView.tsx');

    expect(app).toContain("isEdgeToEdge: activeTab === 'logs'");
    expect(logs).toContain('md:border-r md:border-[var(--border-subtle)]');
    expect(logs).toContain('divide-y divide-[var(--border-subtle)]');
    expect(logs).not.toContain('ui-card-sub hover:bg-[var(--bg-surface-hover)]');
    expect(logs).not.toContain('md:ui-card p-2.5 sm:p-4');
  });
});
```

- [ ] **Step 2: Run tests to verify RED failure**

Run: `npx vitest run tests/fullscreenHelper.test.ts tests/enterpriseUiPolish.test.ts`
Expected: FAIL on `isEdgeToEdge` option and legacy boxed `LogsView` markup.

- [ ] **Step 3: Implement `isEdgeToEdge` workspace helper and `LogsView` Edge-to-Edge split pane**

1. In `ui/src/utils/fullscreenHelper.ts`:
   - Add `isEdgeToEdge?: boolean;` to `MainWorkspaceClassInput`.
   - Inside `resolveMainWorkspaceClass`, check `if (input.isEdgeToEdge) { return 'p-0 flex flex-col h-full overflow-hidden'; }` before the non-fullscreen branches (all existing 3-field calls remain unchanged).
2. In `ui/src/App.tsx`:
   - Pass `isEdgeToEdge: activeTab === 'logs'` into `resolveMainWorkspaceClass(...)`.
3. In `ui/src/components/LogsView.tsx`:
   - Outer container: `w-full flex-1 min-h-0 h-full flex flex-col md:flex-row gap-0 items-stretch overflow-hidden bg-[var(--bg-surface)]`.
   - Left master pane: replace `ui-card p-3.5` with `w-full md:w-[340px] lg:w-[360px] xl:w-[380px] shrink-0 bg-[var(--bg-surface)] md:border-r md:border-[var(--border-subtle)] flex flex-col min-h-0 h-full overflow-hidden transition-all`, keeping top filters and bottom pagination neatly padded (`px-3.5 py-2.5`).
   - Master list container: `flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-subtle)] overscroll-contain`.
   - Each log row: flat `px-3.5 py-2.5 cursor-pointer transition-colors relative group` (`isSelected ? 'bg-[var(--accent-soft-bg)] text-[var(--text-primary)]' : 'hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'`), with a `w-0.5 bg-[var(--accent-fill)]` left indicator bar when selected. Keep status code as the single bordered semantic pill (`rounded-md`), and render `STREAM`, duration, timestamp, path, server name, and payload size as clean typographic metadata (color-coded text for slow/medium durations, no extra bordered capsules).
   - Right inspector pane: replace `md:ui-card p-2.5 sm:p-4` with `flex-1 min-w-0 bg-[var(--bg-surface)] px-3 sm:px-5 py-3 flex flex-col min-h-0 h-full overflow-hidden`.
   - Preserve all mobile filter bar, mobile detail toggling, and bodyless-GET logic intact.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/fullscreenHelper.test.ts tests/enterpriseUiPolish.test.ts tests/logPayloadHelpers.test.ts tests/themeColorSystem.test.ts`
Expected: PASS (all 4 files green).

- [ ] **Step 5: Commit Task 5**

```bash
git add ui/src/utils/fullscreenHelper.ts ui/src/App.tsx ui/src/components/LogsView.tsx tests/fullscreenHelper.test.ts tests/enterpriseUiPolish.test.ts
git commit -m "feat(ui): upgrade LogsView to edge-to-edge split pane with flat scannable list"
```

---

### Task 6: DiscoverHub Enterprise Alignment & Full Verification Gate

**Files:**

- Modify: `ui/src/components/DiscoverHubView.tsx:1-20,282-395`
- Modify: `tests/enterpriseUiPolish.test.ts`

**Interfaces:**

- Consumes: `.ui-card-interactive` from Task 1 (`ui/src/index.css`) and existing `handleOpenAddCustomApp` / `setIsConfigModalOpen` handlers in `DiscoverHubView.tsx`.
- Produces: enterprise-aligned `DiscoverHubView` matching Dashboard Page Header and unified `rounded-xl` / `rounded-lg` radius hierarchy, verified end-to-end with `npm run check` and `npm run build` (including local `.woff2` bundle inspection).

- [ ] **Step 1: Write failing Task 6 assertions in `tests/enterpriseUiPolish.test.ts`**

Add to `tests/enterpriseUiPolish.test.ts`:

```ts
describe('Task 6 — DiscoverHubView enterprise directory alignment', () => {
  it('aligns DiscoverHubView desktop header and cards without Sparkles chip or giant dashed add card', () => {
    const discover = readUi('components/DiscoverHubView.tsx');
    expect(discover).not.toContain('<Sparkles');
    expect(discover).not.toContain('border-dashed border-2');
    expect(discover).toContain('ui-card ui-card-interactive');
    expect(discover).toContain('data-testid="discover-add-app-btn"');
    expect(discover).toContain('data-testid="discover-manage-btn"');
    expect(discover).toContain('w-10 h-10 rounded-lg');
  });
});
```

- [ ] **Step 2: Run test to verify RED failure**

Run: `npx vitest run tests/enterpriseUiPolish.test.ts`
Expected: FAIL on `<Sparkles`, `border-dashed border-2`, and missing `discover-add-app-btn` / `ui-card-interactive`.

- [ ] **Step 3: Implement `DiscoverHubView.tsx` enterprise alignment**

1. In `ui/src/components/DiscoverHubView.tsx`:
   - Remove unused `Sparkles` icon import and the colored badge wrapping the desktop header title.
   - Align desktop Page Header to `DashboardView`: left side `text-xl font-semibold text-[var(--text-primary)] tracking-tight` title + `text-[13px] text-[var(--text-secondary)]` subtitle; right side secondary button `data-testid="discover-manage-btn"` (`ui-btn-secondary px-3 py-1.5 text-xs`) for `页面配置` and primary button `data-testid="discover-add-app-btn"` (`ui-btn-primary px-3 py-1.5 text-xs`) calling `handleOpenAddCustomApp`.
   - Upgrade desktop app cards to `ui-card ui-card-interactive p-5 flex flex-col justify-between group cursor-pointer` (`rounded-xl`) with compact `w-10 h-10 rounded-lg` Tinted icon containers (`resolveTintedTone(app.color).container`, `renderAppIcon(app, 'w-5 h-5')`).
   - Remove the giant `border-dashed border-2` `+` card from the end of the desktop grid (keep the empty-state configure button when `visibleApps.length === 0`, keep external-open `ExternalLink` buttons with `e.stopPropagation()` and `'noopener,noreferrer'`, and keep mobile list view unchanged).

- [ ] **Step 4: Run targeted tests, format check, full `npm run check`, and production `npm run build`**

1. Run: `npx vitest run tests/enterpriseUiPolish.test.ts tests/discoverAppsStorage.test.ts tests/fullscreenHelper.test.ts tests/themeColorSystem.test.ts`
   Expected: PASS.
2. Run: `npm run format && npm run check && npm run build`
   Expected: Worker & UI `tsc --noEmit` exit 0, Prettier reports all matched files formatted, full Vitest suite passes with 0 failures, and `dist/ui/assets` builds cleanly.
3. Verify bundled self-hosted font assets exist in `dist/ui/assets`:
   Run: `ls dist/ui/assets/*.woff2`
   Expected: Lists `inter-latin-wght-normal-*.woff2` and `jetbrains-mono-latin-wght-normal-*.woff2` (local self-hosted assets with zero external CDN dependencies).

- [ ] **Step 5: Commit Task 6**

```bash
git add ui/src/components/DiscoverHubView.tsx tests/enterpriseUiPolish.test.ts
git commit -m "feat(ui): align DiscoverHubView to enterprise service directory layout"
```
