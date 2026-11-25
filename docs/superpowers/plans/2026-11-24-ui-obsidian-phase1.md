# App Hub UI Redesign (Phase 1: Obsidian Precision) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Overhaul App Hub's design token foundation, desktop single-row top navigation shell, login/loading views, and dashboard (`DashboardView`, `UpstreamNodesOverview`, `ModelPerformanceMatrix`) into the clean **Obsidian Precision** (Linear/Vercel) visual system while strictly preserving the existing mobile layout and all functional/test contracts.

**Architecture:** Establish neutral Zinc/Slate 4-tier CSS custom properties and hairline `.ui-*` component primitives first, align all 5 header utility widgets to uniform `h-8` Obsidian styling, replace the desktop left sidebar in `App.tsx` with a 52px single-row top navigation bar (leaving `< md` mobile choreography untouched), and redesign the Dashboard around a KPI → Chart → Nodes → Matrix flow with a pure stacked-bar hover helper fixing floating hover dots.

**Tech Stack:** React 18, TypeScript 5.4 (strict, zero new `any`), Tailwind CSS 3.4, Lucide React icons, Vite 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-24-ui-obsidian-phase1-design.md`

## Global Constraints

- **TypeScript strictness:** Zero new `any` types in modified or added signatures, helpers, or props (`AGENTS.md` Constraint 3).
- **Theme token values (exact):**
  - Light (`:root`): `--bg-canvas: #f8fafc`, `--bg-surface: #ffffff`, `--bg-surface-sub: #f4f4f5`, `--bg-input: #ffffff`, `--bg-surface-hover: rgba(9, 9, 11, 0.04)`, `--border-subtle: #e4e4e7`, `--border-hover: #d4d4d8`, `--border-input: #d4d4d8`, `--text-primary: #09090b`, `--text-secondary: #52525b`, `--text-muted: #71717a`, `--accent-primary: #4f46e5`, `--accent-hover: #4338ca`, `--code-bg: #f4f4f5`, `--code-text: #18181b`.
  - Dark (`:root.dark`, `:root[data-theme='dark']`): `--bg-canvas: #09090b`, `--bg-surface: #111114`, `--bg-surface-sub: #18181b`, `--bg-input: #09090b`, `--bg-surface-hover: rgba(255, 255, 255, 0.05)`, `--border-subtle: rgba(255, 255, 255, 0.09)`, `--border-hover: rgba(255, 255, 255, 0.16)`, `--border-input: rgba(255, 255, 255, 0.12)`, `--text-primary: #fafafa`, `--text-secondary: #a1a1aa`, `--text-muted: #71717a`, `--accent-primary: #6366f1`, `--accent-hover: #818cf8`, `--code-bg: #09090b`, `--code-text: #e4e4e7`.
  - Browser chrome sync (`themeHelpers.ts` & `ui/index.html`): `DARK_CHROME_COLOR = '#111114'`, `DARK_CANVAS_COLOR = '#09090b'`, `LIGHT_CHROME_COLOR = '#ffffff'`, `LIGHT_CANVAS_COLOR = '#f8fafc'`, `<meta name="theme-color" content="#111114" />`.
- **Visual hygiene:** Zero `indigo → purple` button gradients, zero outer neon glow box-shadows (`glow-*`, `shadow-[0_0_*]`), zero `animate-ping` status dots, and zero emojis (`⚡`) in Phase 1 UI chrome.
- **Mobile preservation:** Keep `< md` mobile top bar, back navigation, conditional `EffortSelector`, bottom 3-tab bar, immersive chat hiding (`isMobileImmersiveChat`), `visualViewport` sync, `.ui-input` `text-base md:text-xs` + 16px mobile focus-zoom guard, and all `tests/mobileViewportHelper.test.ts` assertions passing verbatim.
- **Preserved contracts:** All existing `data-testid` attributes, i18n keys (`zh`/`en`), keyboard shortcuts (`⌘1`–`⌘3`, `Esc`), SSE live notifications, `EmbeddedWebView` theme/SSO sync, and `tests/modelHelpers.test.ts` / `tests/toastHelpers.test.ts` / `tests/mappingHelpers.test.ts` / `tests/discoverAppsStorage.test.ts` / `tests/playgroundChatHelper.test.ts` suites must pass unmodified.
- **Formatting & verification:** Prettier compliant (`npm run format:check`), TypeScript zero errors (`npm run typecheck`), full test suite passing (`npm test`), production build succeeding (`npm run build`).

## Review Focus

1. **Stacked-bar hover on empty buckets or absent `focusedModel`:** Hovering a time bucket where `total === 0` or where the currently focused model has `0` requests must not draw a phantom dot at `y = 0` or crash; `resolveStackedHoverMarker` must return `null` when empty or absent for the focused model. *(Pinned in Task 4)*
2. **Desktop utility menu vs. mobile More menu ref/Escape separation:** Having desktop (`⋯`) and mobile (`mobile-more-menu-trigger`) popovers share a single DOM ref or miss `Escape` key closing causes broken outside-click detection; each must use its own ref and close cleanly on outside click and `Escape`. *(Pinned in Task 3)*
3. **Desktop Embedded Web App fullscreen without `<aside>`:** When `discoverSubView === 'embeddedWeb'` and `isEmbeddedFullscreen === true`, desktop users must retain visible `embed-fullscreen-btn` in the top bar, `Esc` exit, and edge-to-edge `<main className="p-0 ...">` while mobile keeps default fullscreen with the toggle hidden. *(Pinned in Task 3)*
4. **Top-bar overflow at narrow desktop widths (`768px–1024px`) and zero-usage days:** `HeaderModelUsage` must render a compact single pill (never an inline 3-model string in the bar) that displays `0` gracefully while preserving `formatCompactModelLabel` in its `title` and popover. *(Pinned in Task 2)*
5. **Contrast continuity for Phase 2/3 unrefactored views in Light Mode:** Updating CSS variables must keep `:where(:root:not(.dark))` pastel-to-600/700 calibration, `.ui-input` `text-base md:text-xs` mobile zoom guard, and all chat/viewport CSS primitives intact so `LogsView`, `PlaygroundView`, `AgentGroupChatView`, and `ConfigModal` remain legible. *(Pinned in Task 1)*

---

## File Structure

| File | Responsibility in Phase 1 |
| --- | --- |
| `ui/index.html` | Sync initial `<meta name="theme-color">` to `#111114`. |
| `ui/tailwind.config.js` | Configure crisp `sans` & `mono` system font stacks. |
| `ui/src/index.css` | Obsidian Precision Light/Dark CSS variables, elevation tokens, `.ui-*` component primitives (`.ui-card`, `.ui-tab-*`, `.ui-btn-primary`, `.ui-btn-secondary`, `.ui-btn-ghost`, `.ui-popover`, `.ui-input`), preserved `:where(:root:not(.dark))` and mobile/chat utilities. |
| `ui/src/theme/themeHelpers.ts` | Align `DARK_CHROME_COLOR`, `DARK_CANVAS_COLOR`, `LIGHT_CANVAS_COLOR` constants with Obsidian tokens. |
| `ui/src/components/ThemeSwitcher.tsx` | Ghost/hairline Obsidian button styling for `header` and `login` variants. |
| `ui/src/components/EffortSelector.tsx` | Compact `h-8` Obsidian trigger pill & clean neutral popover. |
| `ui/src/components/HeaderModelUsage.tsx` | Compact single-pill `h-8` trigger (removing wide inline 3-model bar text) + Obsidian popover cards while preserving `formatCompactModelLabel` and test contracts. |
| `ui/src/components/HeaderQuickTranslate.tsx` | Uniform `h-8` trigger & Obsidian popover surface (keeping `text-base md:text-xs` on source textarea). |
| `ui/src/components/HeaderNotifications.tsx` | Uniform `h-8 w-8` ghost bell trigger & Obsidian popover surface. |
| `ui/src/App.tsx` | Desktop 52px single-row top navigation bar + desktop utility `⋯` popover; preserved `< md` mobile shell with Obsidian styling; redesigned Login & Loading views. |
| `ui/src/utils/chartHelpers.ts` | Add `resolveStackedHoverMarker` pure helper + `DASHBOARD_MODEL_PALETTE` curated 7-color constant. |
| `ui/src/components/DashboardView.tsx` | Reordered KPI → Chart → Nodes → Matrix layout, de-badged KPI cards, curated 7-color palette, fixed stacked-bar hover top marker, dual-mode legend focus. |
| `ui/src/components/dashboard/UpstreamNodesOverview.tsx` | De-badged inline mode/weight metadata, emoji-free probe pill, unified `indigo-600` toggle switch (preserving responsive mobile short labels). |
| `ui/src/components/dashboard/ModelPerformanceMatrix.tsx` | Linear-style clean table, plain ranks, unbordered muted family labels, flat node capsules (no glow/pulse), 4px flat share track, dot-based latency, unified 3-column horizontal insights strip. |
| `tests/lightThemeTokens.test.ts` | Update intentional token hex and desktop active-nav assertions to Obsidian Precision values. |
| `tests/obsidianUiPhase1.test.ts` | New dedicated Vitest suite pinning `resolveStackedHoverMarker`, `DASHBOARD_MODEL_PALETTE`, header widget compactness, desktop shell/menu separation, login de-noising, and dashboard de-badging invariants. |

---

### Task 1: Obsidian Precision Design Tokens, Font Stack & Browser Chrome Sync

**Files:**
- Modify: `ui/index.html:10`
- Modify: `ui/tailwind.config.js:5-12`
- Modify: `ui/src/index.css:5-287`
- Modify: `ui/src/theme/themeHelpers.ts:4-8`
- Test: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Consumes: Existing `ThemeMode`, `ResolvedTheme`, `getBrowserChromeColor`, `getBrowserCanvasColor` exports in `ui/src/theme/themeHelpers.ts`.
- Produces:
  - Updated constants in `ui/src/theme/themeHelpers.ts`: `DARK_CHROME_COLOR = '#111114'`, `DARK_CANVAS_COLOR = '#09090b'`, `LIGHT_CHROME_COLOR = '#ffffff'`, `LIGHT_CANVAS_COLOR = '#f8fafc'`.
  - CSS utility classes in `ui/src/index.css`: `.ui-card`, `.ui-card-sub`, `.ui-popover`, `.ui-tab-container`, `.ui-tab-pill`, `.ui-tab-pill-active`, `.ui-btn-primary`, `.ui-btn-secondary`, `.ui-btn-ghost`, `.ui-input`, plus `--accent-primary` / `--accent-hover`.

- [ ] **Step 1: Update token & chrome assertions in `tests/lightThemeTokens.test.ts` (TDD red)**

Update the existing hex/class assertions in `tests/lightThemeTokens.test.ts` to pin the new Obsidian Precision values from Global Constraints (keeping every other test in that file untouched except the desktop nav class which belongs to Task 3 — keep Task 1 focused on tokens, shadows, chrome colors, meta tag, and `:where(:root:not(.dark))` continuity):

```ts
  it('defines distinct 4-tier Obsidian Precision surface colors for Light and Dark Mode', () => {
    expect(cssContent).toContain('--bg-canvas: #f8fafc');
    expect(cssContent).toContain('--bg-surface: #ffffff');
    expect(cssContent).toContain('--bg-surface-sub: #f4f4f5');
    expect(cssContent).toContain('--bg-input: #ffffff');
    expect(cssContent).toContain('--border-subtle: #e4e4e7');
    expect(cssContent).toContain('--border-input: #d4d4d8');
    expect(cssContent).toContain('--accent-primary: #4f46e5');
    expect(cssContent).toContain('--bg-canvas: #09090b');
    expect(cssContent).toContain('--bg-surface: #111114');
    expect(cssContent).toContain('--bg-surface-sub: #18181b');
    expect(cssContent).toContain('--accent-primary: #6366f1');
    expect(cssContent).toContain('.ui-btn-ghost');
    expect(cssContent).not.toContain('dark:from-indigo-600 dark:to-purple-600');
  });
```

And update the browser chrome + `index.html` assertions in `tests/lightThemeTokens.test.ts`:

```ts
  it('returns exact Obsidian solid surface and canvas hex colors for mobile browser chrome synchronization', () => {
    expect(getBrowserChromeColor('dark')).toBe('#111114');
    expect(getBrowserChromeColor('light')).toBe('#ffffff');
    expect(getBrowserCanvasColor('dark')).toBe('#09090b');
    expect(getBrowserCanvasColor('light')).toBe('#f8fafc');
  });
```

```ts
    expect(htmlContent).toMatch(/<meta\s+name="theme-color"\s+content="#111114"\s*\/?>/i);
```

- [ ] **Step 2: Run `tests/lightThemeTokens.test.ts` to verify expected failures**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: FAIL on the 3 updated token/chrome/meta assertions while other tests in the file pass.

- [ ] **Step 3: Implement Obsidian tokens in `ui/src/index.css`, `ui/tailwind.config.js`, `ui/index.html`, and `ui/src/theme/themeHelpers.ts`**

1. In `ui/index.html:10`, update `<meta name="theme-color" content="#111114" />`.
2. In `ui/tailwind.config.js`, extend `theme.extend.fontFamily`:
   - `sans`: `['Inter', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', '"PingFang SC"', '"Hiragino Sans GB"', '"Microsoft YaHei"', 'sans-serif']`
   - `mono`: `['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace']`
3. In `ui/src/theme/themeHelpers.ts`, set `DARK_CHROME_COLOR = '#111114'`, `DARK_CANVAS_COLOR = '#09090b'`, `LIGHT_CHROME_COLOR = '#ffffff'`, `LIGHT_CANVAS_COLOR = '#f8fafc'`.
4. In `ui/src/index.css`:
   - Update `:root` and `:root.dark, :root[data-theme='dark']` custom properties to the exact Global Constraints table, including `--shadow-card: 0 1px 2px rgba(9, 9, 11, 0.04)` (light) and `--shadow-card: none` (dark), plus `--shadow-popover` per spec Section 2.1.
   - Keep `@media screen and (max-width: 767px)` 16px input guard, `:where(:root:not(.dark))` calibration block (Review Focus #5), and all mobile/chat utility classes (`.app-shell-viewport`, `.chat-header-safe-top`, `.composer-safe-bottom`, `.chat-bubble-enter`, `.chat-typing-dots`, `.streaming-cursor`, `.mobile-drawer-*`, `prefers-reduced-motion`) untouched.
   - Remove the unused `.glow-subtle`, `.glow-emerald`, `.glow-amber`, and `.glow-rose` utility classes (confirmed zero references in `ui/src/` and `tests/`).
   - Update `@layer components`:
     - `.ui-card`: `rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]` with `box-shadow: var(--shadow-card)`.
     - `.ui-card-sub`: `rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-primary)]`.
     - `.ui-popover`: `rounded-xl backdrop-blur-xl border border-[var(--border-subtle)] text-[var(--text-primary)] ring-1 ring-black/[0.04] dark:ring-white/[0.08]` with `background-color: color-mix(in srgb, var(--bg-surface) 96%, transparent)` and `box-shadow: var(--shadow-popover)`.
     - `.ui-tab-container`: `inline-flex items-center p-0.5 bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-lg`.
     - `.ui-tab-pill`: `px-2.5 py-1 rounded-md text-xs font-medium transition-colors text-[var(--text-secondary)] hover:text-[var(--text-primary)]`.
     - `.ui-tab-pill-active` (and `:hover`, `:focus`, `:active`): `!bg-[var(--bg-surface)] dark:!bg-zinc-800 !text-[var(--text-primary)] shadow-2xs ring-1 ring-black/[0.06] dark:ring-white/[0.08] font-semibold`.
     - `.ui-btn-primary`: `bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-medium text-[13px] transition-colors active:scale-[0.98]`.
     - `.ui-btn-secondary`: `bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-[13px] font-medium transition-colors active:scale-[0.98]`.
     - `.ui-btn-ghost`: `p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors active:scale-[0.98]`.
     - `.ui-input`: preserve `text-base md:text-xs` and update to `rounded-lg bg-[var(--bg-input)] border border-[var(--border-input)] hover:border-[var(--border-hover)] focus:border-indigo-500 px-3 py-2 text-base md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-mono transition-colors`.

- [ ] **Step 4: Run token and mobile viewport tests to verify pass**

Run: `npx vitest run tests/lightThemeTokens.test.ts tests/mobileViewportHelper.test.ts`
Expected: PASS (all assertions in both files green).

- [ ] **Step 5: Commit**

```bash
git add ui/index.html ui/tailwind.config.js ui/src/index.css ui/src/theme/themeHelpers.ts tests/lightThemeTokens.test.ts
git commit -m "feat(ui): establish Obsidian Precision design tokens and typography"
```

---

### Task 2: Header Utility Widgets Redesign (`ThemeSwitcher`, `EffortSelector`, `HeaderModelUsage`, `HeaderQuickTranslate`, `HeaderNotifications`)

**Files:**
- Modify: `ui/src/components/ThemeSwitcher.tsx`
- Modify: `ui/src/components/EffortSelector.tsx`
- Modify: `ui/src/components/HeaderModelUsage.tsx`
- Modify: `ui/src/components/HeaderQuickTranslate.tsx`
- Modify: `ui/src/components/HeaderNotifications.tsx`
- Create: `tests/obsidianUiPhase1.test.ts`

**Interfaces:**
- Consumes: `.ui-popover`, `.ui-btn-ghost`, `--bg-surface`, `--bg-surface-sub`, `--bg-surface-hover`, `--border-subtle`, `--border-hover`, `--text-primary`, `--text-secondary`, `--text-muted` from Task 1.
- Produces:
  - `ThemeSwitcher` (`variant?: 'sidebar' | 'header' | 'login'`, `isCollapsed?: boolean`) — `header` renders uniform `h-8 w-8` ghost icon button.
  - `EffortSelector` — unchanged prop interface (`EffortSelectorProps`), uniform `h-8` Obsidian trigger pill & clean neutral popover.
  - `HeaderModelUsage` — unchanged prop interface (`HeaderModelUsageProps`), compact single-pill `h-8` trigger displaying today's total calls (no wide 3-model inline text strip) while passing `formatCompactModelLabel` in tooltip summary and keeping popover intact.
  - `HeaderQuickTranslate` — unchanged prop interface, uniform `h-8` ghost/hairline trigger & Obsidian popover.
  - `HeaderNotifications` — unchanged prop interface, uniform `h-8 w-8` ghost icon trigger & Obsidian popover.

- [ ] **Step 1: Write failing tests in `tests/obsidianUiPhase1.test.ts` for header widget compactness & Obsidian styling**

Create `tests/obsidianUiPhase1.test.ts` asserting Review Focus #4 and Phase 1 widget hygiene:

```ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('Obsidian Phase 1 — Header utility widgets', () => {
  it('HeaderModelUsage renders a compact single-pill trigger without wide inline top-3 text strip or glowing dots', () => {
    const code = readUi('components/HeaderModelUsage.tsx');
    expect(code).toContain('formatCompactModelLabel');
    expect(code).not.toContain('hidden lg:inline-flex items-center gap-1.5');
    expect(code).not.toContain('shadow-[0_0_5px');
    expect(code).not.toContain('animate-pulse');
  });

  it('ThemeSwitcher, EffortSelector, HeaderQuickTranslate, and HeaderNotifications use uniform h-8 Obsidian triggers', () => {
    const switcher = readUi('components/ThemeSwitcher.tsx');
    const effort = readUi('components/EffortSelector.tsx');
    const translate = readUi('components/HeaderQuickTranslate.tsx');
    const notify = readUi('components/HeaderNotifications.tsx');

    expect(switcher).toContain('h-8 w-8');
    expect(effort).toContain('h-8');
    expect(effort).not.toContain('bg-indigo-950/60');
    expect(translate).toContain('h-8');
    expect(notify).toContain('h-8 w-8');
  });
});
```

- [ ] **Step 2: Run `tests/obsidianUiPhase1.test.ts` to verify failure**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts`
Expected: FAIL on all assertions in the new suite.

- [ ] **Step 3: Refactor all 5 header widget components to Obsidian Precision styling**

1. **`ui/src/components/ThemeSwitcher.tsx`:**
   - `variant === 'header'`: render `h-8 w-8 inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer` with crisp `w-4 h-4` icon (no heavy border/box-shadow).
   - `variant === 'login'`: keep clean ghost row using `text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]`.
   - Keep `variant === 'sidebar'` compatible without breaking its prop type.
2. **`ui/src/components/EffortSelector.tsx`:**
   - Replace `any` on line 7 `EffortModelMappings` (`Record<EffortLevel, Record<string, unknown>>` — verify `App.tsx` and callers remain type-safe; run `npm run typecheck` to confirm!).
   - Trigger button: `h-8 inline-flex items-center gap-1.5 px-2 sm:px-2.5 rounded-lg text-xs font-medium border transition-colors` with crisp restrained semantic tints (`emerald` / `indigo` / `amber`, no `shadow-sm`).
   - Popover items: replace `bg-indigo-50/90 dark:bg-indigo-950/60` with crisp neutral elevated active state `bg-[var(--bg-surface-sub)] border border-[var(--border-hover)]`, retaining `['low', 'medium', 'high']` and all `data-testid="effort-*"` attributes.
3. **`ui/src/components/HeaderModelUsage.tsx`:**
   - Build a concise `triggerTitle` string using `formatCompactModelLabel` (e.g., if `topModels.length > 0`, append top-3 compact summary to the tooltip title; also display compact label cleanly when needed) so narrow desktop viewports (`768px–1024px`) never overflow.
   - Trigger button: `h-8 px-2 sm:px-2.5 rounded-lg text-xs inline-flex items-center gap-1.5 border shrink-0 transition-colors cursor-pointer` showing `<BarChart3 className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />`, optional desktop label (`<span className="hidden sm:inline text-[var(--text-secondary)]">{t('modelUsage.todayShort', '今日')}</span>`), and `<span className="font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">{totalRequests.toLocaleString()}</span>`. Remove the `hidden lg:inline-flex items-center gap-1.5` wide 3-model strip.
   - Inside popover: retain `data-testid="header-model-usage-popover"`, `fixed inset-x-3 top-14`, `sm:absolute sm:right-0 sm:left-auto sm:top-full`, `data-testid="header-model-nodes"`, and `bg-emerald-500/10 text-emerald-400 border-emerald-500/25` (required by `tests/modelHelpers.test.ts`); remove `shadow-[0_0_5px...]` and `animate-pulse` from node dots; clean up rank badges and spacing.
4. **`ui/src/components/HeaderQuickTranslate.tsx`:**
   - Update trigger button to uniform `h-8 px-2 rounded-lg` ghost/subtle hairline button (`text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]`, active border tint when `isOpen`).
   - Preserve `data-testid="header-quick-translate-btn"`, `presetModels`, `resolveEffectivePresetModels`, and `text-base md:text-xs` on the source `<textarea>`.
5. **`ui/src/components/HeaderNotifications.tsx`:**
   - Update trigger button to `relative h-8 w-8 inline-flex items-center justify-center rounded-lg` ghost icon button with crisp unread badge (`-top-0.5 -right-0.5 min-w-[15px] h-[15px]`).
   - Preserve `data-testid="header-notifications-trigger"`, `data-testid="header-notifications-badge"`, `data-testid="header-notifications-popover"`, and `data-testid="header-notifications-clear-all"`.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts tests/modelHelpers.test.ts tests/mappingHelpers.test.ts tests/toastHelpers.test.ts tests/mobileViewportHelper.test.ts && npm run typecheck`
Expected: PASS with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/ThemeSwitcher.tsx ui/src/components/EffortSelector.tsx ui/src/components/HeaderModelUsage.tsx ui/src/components/HeaderQuickTranslate.tsx ui/src/components/HeaderNotifications.tsx tests/obsidianUiPhase1.test.ts
git commit -m "feat(ui): align header utility widgets to Obsidian Precision compact triggers"
```

---

### Task 3: Desktop Single-Row Top Navigation Shell, Preserved Mobile Shell & Login Screen (`App.tsx`)

**Files:**
- Modify: `ui/src/App.tsx`
- Modify: `tests/lightThemeTokens.test.ts:75-79`
- Modify: `tests/obsidianUiPhase1.test.ts`

**Interfaces:**
- Consumes: Task 1 tokens/classes and Task 2 header widgets (`ThemeSwitcher`, `EffortSelector`, `HeaderModelUsage`, `HeaderQuickTranslate`, `HeaderNotifications`).
- Produces:
  - Desktop 52px single-row `<header>` with horizontal `NAV_ITEMS` tabs, contextual Discover sub-view breadcrumb, 3 right-side tool groups, and dedicated desktop utility menu (`data-testid="desktop-utility-menu-trigger"`, `desktopMenuRef`, Escape + outside-click closing).
  - Preserved `< md` mobile top bar + mobile More menu (`moreMenuRef`, `data-testid="mobile-more-menu-trigger"`) + bottom 3-tab navigation bar.
  - Redesigned Obsidian Login & Loading screens (no purple ambient orbs, no gradient glow submit button, no `animate-ping`).

- [ ] **Step 1: Add failing shell & login tests in `tests/obsidianUiPhase1.test.ts` and update desktop active-nav test in `tests/lightThemeTokens.test.ts`**

In `tests/lightThemeTokens.test.ts:75-79`, update the sidebar-gradient test to verify the new Obsidian top-nav active style while keeping `:where(:root:not(.dark))` verification:

```ts
  it('uses crisp Obsidian Precision active nav styling without purple dark gradients and uses zero-specificity :where(:root:not(.dark))', () => {
    const appContent = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appContent).toContain('bg-zinc-100 dark:bg-white/[0.08]');
    expect(appContent).not.toContain('dark:bg-gradient-to-r dark:from-indigo-500/15');
    expect(cssContent).toContain(':where(:root:not(.dark))');
  });
```

In `tests/obsidianUiPhase1.test.ts`, append tests covering Review Focus #2, #3, and Login/Shell specs:

```ts
describe('Obsidian Phase 1 — App Shell & Login', () => {
  it('removes desktop left sidebar <aside> and renders single-row desktop top nav tabs', () => {
    const app = readUi('App.tsx');
    expect(app).not.toContain('<aside');
    expect(app).toContain('md:h-[52px]');
    expect(app).toContain('data-testid="desktop-top-nav"');
  });

  it('uses separate refs and Escape handling for desktop utility menu and mobile more menu', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('desktopMenuRef');
    expect(app).toContain('moreMenuRef');
    expect(app).toContain('data-testid="desktop-utility-menu-trigger"');
    expect(app).toContain('data-testid="mobile-more-menu-trigger"');
    expect(app).toMatch(/isDesktopMenuOpen[\s\S]*?Escape/);
  });

  it('preserves desktop embedded fullscreen controls and edge-to-edge workspace without sidebar offsets', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('data-testid="embed-fullscreen-btn"');
    expect(app).toMatch(/isEmbeddedFullscreen\s*\?\s*'p-0 flex flex-col h-full overflow-hidden'/);
    expect(app).not.toContain('md:pl-60');
  });

  it('removes ambient glow orbs, purple login button gradients, and animate-ping from App.tsx', () => {
    const app = readUi('App.tsx');
    expect(app).not.toContain('from-indigo-600 via-indigo-500 to-purple-600');
    expect(app).not.toContain('blur-3xl');
    expect(app).not.toContain('animate-ping');
  });
});
```

- [ ] **Step 2: Run tests to verify expected failures**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts tests/lightThemeTokens.test.ts`
Expected: FAIL on the new App Shell & Login assertions.

- [ ] **Step 3: Refactor `ui/src/App.tsx`**

1. **Remove desktop sidebar state & UI:**
   - Remove `<aside>` block, `isSidebarCollapsed` state/localStorage toggle, `PanelLeftClose`/`PanelLeftOpen` imports, and `md:pl-60` / `md:pl-16` wrapper offsets.
   - Change root shell wrapper to `fixed left-0 right-0 flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans selection:bg-indigo-500 selection:text-white antialiased app-shell-viewport overflow-hidden` (preserves `fixed left-0 right-0` and `app-shell-viewport` required by `tests/mobileViewportHelper.test.ts`).
2. **Add separate desktop utility menu state:**
   - `const [isDesktopMenuOpen, setIsDesktopMenuOpen] = useState<boolean>(false);`
   - `const desktopMenuRef = useRef<HTMLDivElement>(null);`
   - Add `useEffect` closing `isDesktopMenuOpen` on outside `mousedown` and `Escape` key (and also add `Escape` closing to `isMoreOpen` effect for mobile hygiene).
3. **Upgrade `<header>` (`h-12 md:h-[52px]`):**
   - Keep `isMobileImmersiveChat ? 'hidden md:flex' : 'flex'` exact ternary structure for `tests/mobileViewportHelper.test.ts:749`.
   - **Desktop Left (`hidden md:flex items-center gap-2 min-w-0`):**
     - Clickable Brand button (`onClick={() => handleTabChange('dashboard')}`) with `favicon.svg` (`w-6 h-6`) + `App Hub` (`text-sm font-semibold tracking-tight`).
     - Vertical hairline separator (`h-4 w-px bg-[var(--border-subtle)] mx-1`).
     - `<nav data-testid="desktop-top-nav" className="flex items-center gap-1">` rendering `NAV_ITEMS` (`dashboard`, `logs`, `discover`), active style `bg-zinc-100 dark:bg-white/[0.08] text-[var(--text-primary)] font-semibold`, inactive `text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]`, `title={`${title} (${item.shortcut})`}`.
     - When `activeTab === 'discover' && discoverSubView !== 'hub'`: hairline `/` separator + compact current sub-view label (`AI 对话工作台` / `Agent 圆桌` / embedded app name) and subtle clickable return to `t('nav.discover')` (preserving `t('discover.playgroundTitle', 'AI 对话工作台')` verbatim for `tests/discoverAppsStorage.test.ts`).
   - **Mobile Left (`md:hidden`):** Preserve exact existing secondary-view Back button (`data-testid="embed-back-btn"`), title, conditional `<EffortSelector>` (`mobileShellState.showEffortSelectorOnMobile`), and primary-view Logo + tab title + `<EffortSelector>`, updated to Obsidian neutral styling.
   - **Right Controls (Standard Views):**
     - Group 1 (Context): Desktop `<EffortSelector />` (`hidden md:inline-flex`), `<HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />`.
     - Hairline divider (`hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-0.5`).
     - Group 2 (Quick Tools): `<HeaderQuickTranslate adminKey={adminKey} presetModels={playgroundModels} />`, `<HeaderNotifications adminKey={adminKey} liveNotification={latestNotification} refreshTrigger={refreshTrigger} />`, Desktop Refresh ghost button (`hidden md:inline-flex h-8 w-8 items-center justify-center rounded-lg ui-btn-ghost`).
     - Hairline divider (`hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-0.5`).
     - Group 3 (Desktop System): Settings ghost button (`hidden md:inline-flex h-8 w-8`), `<div className="hidden md:inline-flex"><ThemeSwitcher variant="header" /></div>`, Desktop Utility Menu (`hidden md:block relative`, `ref={desktopMenuRef}`, `data-testid="desktop-utility-menu-trigger"`): opens `.ui-popover w-52 p-1.5` containing static solid health status dot + `systemStatusUI.label`, Language switch (`English (EN)` / `中文 (ZH)`), GitHub external link, divider, and Logout.
     - Mobile Primary Actions & Mobile More Menu (`md:hidden`, `ref={moreMenuRef}`, `data-testid="mobile-more-menu-trigger"`): preserve exact existing structure and actions.
   - **Right Controls (Embedded Web View):**
     - Preserve `<HeaderModelUsage />`, `<HeaderQuickTranslate />`, `<HeaderNotifications />`, plus desktop embedded action buttons (`embed-refresh-btn`, `embed-open-external-btn`, `embed-fullscreen-btn`, `embed-edit-btn`, all `hidden md:inline-flex`) styled as uniform `h-8 w-8` ghost buttons, plus Desktop Utility Menu (`hidden md:block`) and Mobile More Menu (`md:hidden` with `mobile-more-embed-*` testids intact).
4. **Mobile Bottom Navigation Bar (`mobileShellState.showBottomNav`):**
   - Preserve exact 3-tab structure, remove indigo glow shadow (`shadow-[0_0_12px...]`) and `scale-110`, apply crisp active tint (`text-indigo-600 dark:text-indigo-400`, subtle `bg-indigo-500/10` icon pill).
5. **Loading & Login Screens:**
   - Loading screen: centered `favicon.svg` + clean border spinner + `text-xs text-[var(--text-secondary)]` text (no glowing box or `animate-ping`).
   - Login screen: clean dot-grid background (`bg-[radial-gradient(rgba(128,128,128,0.14)_1px,transparent_1px)] [background-size:20px_20px]`), centered `max-w-[380px] ui-card p-7`, clean brand header without `v1.0` neon pill, `.ui-input`, solid `.ui-btn-primary w-full py-2.5` submit button, solid rose dot on error (no `animate-ping`), and clean footer row (`lang`, `ThemeSwitcher variant="login"`, GitHub, note).
6. **Type hygiene:** Replace `syncEffortStateFromConfig = useCallback((cfg: any) => ...` and `catch (err: any)` in touched sections with typed/unknown guards (`err instanceof Error ? err.message : String(err)`).

- [ ] **Step 4: Run all App & Shell tests and typecheck**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts tests/lightThemeTokens.test.ts tests/mobileViewportHelper.test.ts tests/modelHelpers.test.ts tests/toastHelpers.test.ts tests/mappingHelpers.test.ts tests/discoverAppsStorage.test.ts tests/playgroundChatHelper.test.ts && npm run typecheck`
Expected: PASS across all 8 test files with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/App.tsx tests/lightThemeTokens.test.ts tests/obsidianUiPhase1.test.ts
git commit -m "feat(ui): replace desktop sidebar with 52px top nav shell and Obsidian login"
```

---

### Task 4: Stacked-Bar Hover Helper & Dashboard Redesign (`chartHelpers.ts`, `DashboardView.tsx`)

**Files:**
- Modify: `ui/src/utils/chartHelpers.ts`
- Modify: `ui/src/components/DashboardView.tsx`
- Modify: `tests/obsidianUiPhase1.test.ts`

**Interfaces:**
- Consumes: `getStackedBarSegments`, `StackedSegment`, `getBezierSplinePath`, `getBezierAreaPath`, `formatUptime`, `formatThroughput` in `ui/src/utils/chartHelpers.ts`; Task 1 `.ui-card`, `.ui-tab-container`, `.ui-popover`.
- Produces:
  - In `ui/src/utils/chartHelpers.ts`:
    - `export const DASHBOARD_MODEL_PALETTE: readonly string[] = ['#6366F1', '#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#14B8A6', '#F43F5E'];`
    - `export interface StackedHoverMarker { y: number; color: string; }`
    - `export function resolveStackedHoverMarker(segments: StackedSegment[], total: number, focusedModel: string | null, getYVolume: (value: number) => number, getModelColor: (model: string, index: number) => string, allModels: string[]): StackedHoverMarker | null`
      - Returns `null` when `total <= 0` and `segments.length === 0`.
      - When `focusedModel !== null`: finds the segment matching `focusedModel`; if found returns `{ y: seg.y, color: getModelColor(focusedModel, idx) }`; if not present in this bucket returns `null` (Review Focus #1).
      - When `focusedModel === null`: if `segments.length > 0`, returns `{ y: segments[segments.length - 1].y, color: '#6366F1' }`; else if `total > 0`, returns `{ y: getYVolume(total), color: '#6366F1' }`.

- [ ] **Step 1: Write failing unit & structural tests in `tests/obsidianUiPhase1.test.ts`**

Add tests for `resolveStackedHoverMarker` (including Review Focus #1 empty & absent-focus boundaries) and `DashboardView.tsx` layout/de-noising:

```ts
import {
  DASHBOARD_MODEL_PALETTE,
  getStackedBarSegments,
  resolveStackedHoverMarker,
} from '../ui/src/utils/chartHelpers';

describe('Obsidian Phase 1 — Dashboard chart helper & view structure', () => {
  const models = ['claude-sonnet-4-5', 'gemini-2.5-pro'];
  const getColor = (_m: string, i: number) =>
    DASHBOARD_MODEL_PALETTE[i % DASHBOARD_MODEL_PALETTE.length];
  const getY = (v: number) => 140 - (v / 100) * 105;

  it('resolveStackedHoverMarker returns top-of-stack y by default, focused segment y when focused, and null for empty/missing buckets', () => {
    const bucket = { counts: { 'claude-sonnet-4-5': 30, 'gemini-2.5-pro': 20 } };
    const segs = getStackedBarSegments(
      bucket,
      models,
      (p, m) => p.counts[m as keyof typeof p.counts] || 0,
      100,
      105
    );

    // Unfocused: anchors to true stacked top (last segment y)
    const topMarker = resolveStackedHoverMarker(segs, 50, null, getY, getColor, models);
    expect(topMarker).toEqual({ y: segs[segs.length - 1].y, color: '#6366F1' });

    // Focused present model: anchors to focused segment top with model color
    const focusedMarker = resolveStackedHoverMarker(
      segs,
      50,
      'claude-sonnet-4-5',
      getY,
      getColor,
      models
    );
    expect(focusedMarker).toEqual({ y: segs[0].y, color: '#6366F1' });

    // Focused absent model: returns null instead of floating at baseline/0
    const missingFocus = resolveStackedHoverMarker(
      segs,
      50,
      'gpt-5',
      getY,
      getColor,
      models
    );
    expect(missingFocus).toBeNull();

    // Empty bucket: returns null
    expect(resolveStackedHoverMarker([], 0, null, getY, getColor, models)).toBeNull();

    // Unsegmented fallback (total > 0, no per-model breakdown): uses getYVolume(total)
    expect(resolveStackedHoverMarker([], 40, null, getY, getColor, models)).toEqual({
      y: getY(40),
      color: '#6366F1',
    });
  });

  it('DashboardView promotes interactive chart above UpstreamNodesOverview and ModelPerformanceMatrix and removes ping/pulse noise', () => {
    const code = readUi('components/DashboardView.tsx');
    expect(code).toContain('resolveStackedHoverMarker');
    expect(code).toContain('DASHBOARD_MODEL_PALETTE');
    expect(code).not.toContain('animate-ping');
    expect(code).not.toContain('hover-vol-');
    expect(code).not.toContain('v1.0.0');

    const chartIdx = code.indexOf('chartViewTab');
    const svgIdx = code.indexOf('<svg');
    const nodesIdx = code.indexOf('<UpstreamNodesOverview');
    const matrixIdx = code.indexOf('<ModelPerformanceMatrix');
    expect(chartIdx).toBeGreaterThan(-1);
    expect(svgIdx).toBeGreaterThan(-1);
    expect(svgIdx).toBeLessThan(nodesIdx);
    expect(nodesIdx).toBeLessThan(matrixIdx);
  });
});
```

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts`
Expected: FAIL because `resolveStackedHoverMarker` and `DASHBOARD_MODEL_PALETTE` do not exist yet.

- [ ] **Step 3: Implement `resolveStackedHoverMarker` & `DASHBOARD_MODEL_PALETTE` in `ui/src/utils/chartHelpers.ts` and redesign `ui/src/components/DashboardView.tsx`**

1. **`ui/src/utils/chartHelpers.ts`:**
   - Export `DASHBOARD_MODEL_PALETTE` (`['#6366F1', '#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#14B8A6', '#F43F5E']`), `StackedHoverMarker`, and `resolveStackedHoverMarker` per the exact contract in Interfaces above.
2. **`ui/src/components/DashboardView.tsx`:**
   - Replace `modelColors` inline array with `DASHBOARD_MODEL_PALETTE`.
   - **Control Strip:** Left displays clean `t('dashboard.title')` (`text-base sm:text-lg font-semibold tracking-tight`) + inline static health summary (`● {serverHealthState.label}` + healthy node ratio when `probeData` exists; remove `v1.0.0` badge and `TIME RANGE` label). Right displays segmented time range buttons (`today`, `6`, `12`, `24`, `48`) in `.ui-tab-container`.
   - **Tier 1 — 4 KPI Cards (`grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4`):**
     - Clean `.ui-card p-4 sm:p-5`: quiet top label + muted monochrome icon (remove colored bordered square icon containers); 24px bold `tabular-nums` value (Card 1 has solid 8px status dot with NO `animate-ping`; Card 3 has muted `ms` unit); quiet bottom metadata row (remove loud bordered `TODAY`, `HEALTHY`, `EXCELLENT`, `ok/total` pills; keep slim 3px availability bar in Card 4).
   - **Tier 2 — Interactive APM Chart (moved ABOVE `<UpstreamNodesOverview />` and `<ModelPerformanceMatrix />`):**
     - Clean toolbar: left has segmented `volume` / `latency` switcher + concise metric summary; right has flat legend items (8px dot + truncated model name, no pill border or purple focus ring) that dim non-focused models in **both** Volume stacked segments (`opacity: isDimmed ? 0.22 : isHovered ? 1 : 0.9`) and Latency polylines (`opacity: isDimmed ? 0.2 : 0.95`), plus a quiet `重置` text button when `focusedModel` is active.
     - In Volume mode hover (`hoveredIndex !== null`): compute `segments` once for the hovered point and call `resolveStackedHoverMarker(...)`; render a single crisp marker circle (`r="4"`, `stroke="var(--bg-surface)"`, `strokeWidth="2"`, NO `animate-pulse`) only when non-null. Remove the old `hover-vol-${model}` loop.
     - In Latency mode: neutral dashed hairline overall average spline (`stroke="var(--text-muted)" strokeOpacity="0.45"`), clean per-model splines without purple `drop-shadow`, crisp hover dots without `animate-pulse`.
     - Crisp `.ui-popover` hover tooltip with `tabular-nums`.
   - **Tier 3 — `<UpstreamNodesOverview ... />`**
   - **Tier 4 — `<ModelPerformanceMatrix ... />`**

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts tests/uptime.test.ts tests/modelHelpers.test.ts && npm run typecheck`
Expected: PASS with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/chartHelpers.ts ui/src/components/DashboardView.tsx tests/obsidianUiPhase1.test.ts
git commit -m "feat(ui): redesign Dashboard layout, KPIs, and fix stacked-bar hover markers"
```

---

### Task 5: Upstream Nodes & Model Performance Matrix De-Badging (`UpstreamNodesOverview.tsx`, `ModelPerformanceMatrix.tsx`)

**Files:**
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx`
- Modify: `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`
- Modify: `tests/obsidianUiPhase1.test.ts`

**Interfaces:**
- Consumes: `UpstreamNodesOverviewProps`, `ModelPerformanceMatrixProps`, `DASHBOARD_MODEL_PALETTE` colors passed from `DashboardView`, Task 1 `.ui-card` / `.ui-popover` / `.ui-input`.
- Produces: De-badged Obsidian Precision `UpstreamNodesOverview` and `ModelPerformanceMatrix` components with all props, callbacks, hover/click node tooltips, sort/search/copy actions, and responsive mobile short-label contracts preserved.

- [ ] **Step 1: Add failing de-badging assertions to `tests/obsidianUiPhase1.test.ts`**

```ts
describe('Obsidian Phase 1 — UpstreamNodesOverview & ModelPerformanceMatrix', () => {
  it('UpstreamNodesOverview removes lightning emoji and blue-600 switch while keeping compact mobile labels', () => {
    const code = readUi('components/dashboard/UpstreamNodesOverview.tsx');
    expect(code).not.toContain('⚡');
    expect(code).not.toContain('bg-blue-600');
    expect(code).toContain('bg-indigo-600');
    expect(code).toContain("t('config.modeProxyShort'");
    expect(code).toContain("t('dashboard.nodeHealthyOnlineShort'");
  });

  it('ModelPerformanceMatrix removes glowing dots/bars, nested summary cards, and bordered rank badges', () => {
    const code = readUi('components/dashboard/ModelPerformanceMatrix.tsx');
    expect(code).not.toContain('shadow-[0_0_5px');
    expect(code).not.toContain('shadow-[0_0_6px');
    expect(code).not.toContain('boxShadow:');
    expect(code).not.toContain('animate-pulse');
    expect(code).toContain('sm:divide-x');
  });
});
```

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts`
Expected: FAIL on both new assertions.

- [ ] **Step 3: Redesign `UpstreamNodesOverview.tsx` and `ModelPerformanceMatrix.tsx`**

1. **`ui/src/components/dashboard/UpstreamNodesOverview.tsx`:**
   - Section header: clean title `t('dashboard.upstreamNodesTitle', '上游节点')` + muted count (`summary.length`), quiet `重新探测` ghost action + `系统配置` link.
   - Node cards (`.ui-card p-4`):
     - Row 1 left: solid 7px status dot (`emerald` / `amber` / `rose` / `zinc`), Node Name (`text-sm font-semibold truncate`), and inline plain-text metadata (`Proxy · 权重 3`, using responsive `sm:hidden` `config.modeProxyShort`/`config.modePassthroughShort`/`config.modeDirectShort` and `hidden sm:inline` full labels — no bordered weight/mode pill boxes).
     - Row 1 right: clickable probe status/RTT pill without `⚡` emoji (use clean `{probe.latencyMs}ms`, preserving `dashboard.nodeHealthyOnlineShort`, `probeNoHealthEndpointShort`, `probeDownShort`, `nodesIsolatedShort` for `tests/mobileViewportHelper.test.ts`) + toggle switch using `bg-indigo-600` when enabled (replacing `bg-blue-600`).
     - Row 2: monospace URL (`text-xs text-[var(--text-muted)] truncate`).
     - Row 3 (hairline top border): key pool count on left, average latency (`tabular-nums`) on right.
2. **`ui/src/components/dashboard/ModelPerformanceMatrix.tsx`:**
   - Card header: clean `t('dashboard.modelPerformanceTitle')` (`text-sm font-semibold`) + quiet count (`{count} {t('dashboard.modelsTracked')}`) — remove icon square box and indigo bordered pill; compact search input styled cleanly.
   - `UpstreamNodeCapsule`: flat neutral pill (`bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)]`) with solid 6px semantic status dot (no `shadow-[0_0_5px...]` or `animate-pulse`), preserving hover/click popover behavior.
   - Desktop table:
     - Transparent header row with hairline bottom border and `text-[11px] font-medium text-[var(--text-muted)]`.
     - Model cell: plain tabular rank (`index + 1` in `text-xs text-[var(--text-muted)]`, removing `getRankBadgeClass` bordered boxes) + 8px solid color dot (no `boxShadow`) + model name (`text-[13px] font-mono font-medium`) + subtle muted family text (`{family.label}` in `text-[11px] text-[var(--text-muted)]`) + hover copy icon.
     - Requests cell: crisp `font-mono font-semibold text-[var(--text-primary)] tabular-nums`.
     - Share cell: right-aligned percentage + slim `4px` flat bar (`bg-zinc-200 dark:bg-zinc-800` track, flat fill color, zero outer border/padding/glow).
     - Latency cell: right/center aligned solid 6px status dot + `~{item.avgLatency}ms` (`tabular-nums`) + subtle muted tier text (remove bordered pill and second micro progress bar).
   - Mobile cards (`md:hidden`): clean de-badged cards with plain rank, solid dot (no `boxShadow`), flat 4px share track, and crisp typography.
   - Footer Insights Strip: single horizontal summary strip (`mt-4 pt-3.5 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x sm:divide-[var(--border-subtle)]`) showing `主力模型`, `最快响应`, and `系统总吞吐` cleanly without 3 nested bordered boxes.
   - Retain floating `.ui-popover` node tooltip (`activeTooltip`), keeping clean Zinc tokens and ensuring no `bg-slate-700 text-slate-300` exists (`tests/lightThemeTokens.test.ts:71`).

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `npx vitest run tests/obsidianUiPhase1.test.ts tests/mobileViewportHelper.test.ts tests/lightThemeTokens.test.ts tests/upstreamNodeHelpers.test.ts && npm run typecheck`
Expected: PASS across all suites with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/dashboard/UpstreamNodesOverview.tsx ui/src/components/dashboard/ModelPerformanceMatrix.tsx tests/obsidianUiPhase1.test.ts
git commit -m "feat(ui): de-badge UpstreamNodesOverview and ModelPerformanceMatrix"
```

---

### Task 6: Full Verification Pipeline & Real-Browser Visual Inspection

**Files:**
- Verify only (or apply Prettier formatting if needed across touched files).

- [ ] **Step 1: Format code and verify Prettier compliance**

Run: `npm run format && npm run format:check`
Expected: `All matched files use Prettier code style!`

- [ ] **Step 2: Run full project verification pipeline and production build**

Run: `npm run check && npm run build`
Expected:
- `npm run typecheck`: zero errors in both Worker (`src/`) and UI (`ui/src/`).
- `npm run format:check`: clean.
- `npm test`: all test suites pass with zero skipped or failing assertions.
- `npm run build`: Vite SPA builds cleanly into `dist/ui`.

- [ ] **Step 3: Real-browser visual inspection (Desktop Dark, Desktop Light, Mobile 390×844)**

Launch the local dev/preview app (`npm run dev` or Vite preview) and verify visually across:
1. **Login screen** (Dark & Light): crisp dot-grid background, clean card, solid Indigo button, no blurred orbs or glow.
2. **Desktop Top Navigation Bar (`1280×800` & `900×768`)**: 52px single row, zero wrapping/overflow, `HeaderModelUsage` compact pill, `⋯` utility popover open/close via click-outside and `Escape`, Discover sub-view breadcrumb return, Embedded Web App fullscreen toggle.
3. **Dashboard (Dark & Light)**: KPI → Chart → Upstream Nodes → Model Matrix order, stacked-bar hover marker aligned accurately to top of stack (and silent on empty buckets), legend click/hover focus in both Volume and Latency modes, node toggle & reprobe, matrix sort/search/node-tooltip.
4. **Mobile (`390×844`)**: original top bar + back button + bottom 3-tab nav preserved, Obsidian Precision palette cleanly applied, no horizontal overflow.
5. **Phase 2/3 unrefactored pages smoke check (`LogsView`, `DiscoverHubView`, `PlaygroundView`, `ConfigModal`)**: confirm Light and Dark contrast remain clean and legible under the new CSS variables.

- [ ] **Step 4: Final commit (if formatting adjustments occurred)**

```bash
git status
```
If clean, ready for branch review / merge.
