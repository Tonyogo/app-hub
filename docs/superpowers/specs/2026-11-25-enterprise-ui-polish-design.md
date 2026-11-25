# Enterprise UI Polish Design Specification (Option C — Stripe / Cloudflare Console)

- **Date**: 2026-11-25
- **Status**: Draft — Pending Spec Review
- **Scope**: Typography & self-hosted fonts, Stripe/Cloudflare surface elevation & radius discipline, single-row top bar decluttering & active navigation anchor, Dashboard Metric Strip + responsive Nice-Ticks APM chart + table typography cleanup, LogsView Edge-to-Edge split pane + row de-noising, DiscoverHub enterprise alignment, and regression test coverage.

---

## 1. Context & Problem Statement

Prior UI iterations unified the theme color system (`system` / `light` / `dark`), migrated iconography to low-saturation Tinted containers, verified WCAG 2.1 AA contrast, and replaced purple-leaning Indigo with a Clean Blue cobalt palette (`091c591`). Despite accurate colors, the console still feels visually disjointed and developer-assembled rather than enterprise-grade for five structural reasons:

1. **Missing web fonts & broken typography hierarchy**: `ui/tailwind.config.js` declares `Inter` and `JetBrains Mono`, but neither font is actually loaded, falling back to OS defaults while `index.css` OpenType features (`cv02/cv03/cv04/cv11`) do nothing. Furthermore, `ModelPerformanceMatrix` applies `font-mono` to the entire `<table>`, forcing Chinese headers and status words into mismatched monospace fallbacks, while type scale remains overly flat (`10px–12px` everywhere).
2. **Overloaded, visually inconsistent desktop header**: The right side of the `52px` header packs 9 triggers with conflicting styles (colored borders, framed white boxes, ghost icons), and active top navigation items look indistinguishable from standard buttons.
3. **Redundant KPI cards & stretched fixed-aspect SVG chart**: `DashboardView` repeats `"在线"` in both the control strip and Card 1, duplicates `<Server />` across Card 1 and Card 4, uses 4 isolated boxes instead of a cohesive metric strip, and renders an SVG locked to `viewBox="1000 170"` that stretches typography and produces uneven `limit / 3` ticks. `ModelPerformanceMatrix` also colors the non-clickable request count column in accent blue.
4. **Card-in-card waste and badge clutter in `LogsView`**: The dual-pane log inspector wraps both panes in padded `ui-card` boxes inside `p-6`, wasting desktop viewport space, while each log row nests another rounded bordered sub-card stacked with up to 5 bordered pill badges.
5. **Visual mismatch on `DiscoverHubView` & stale details**: `DiscoverHubView` mixes `rounded-2xl` / `rounded-xl` cards with a giant dashed `+` card and colorful sparkle title chip that clash with the rest of the console; `ui/index.html` still embeds the legacy Indigo `%236366f1` inline SVG favicon.

---

## 2. Agreed Goals & Constraints

### Goals
- Preserve the existing **single-row desktop top navigation shell** (`概览 / 日志 / 发现`), keyboard shortcuts (`⌘1`–`⌘3`), and existing mobile layout/interactions.
- Elevate overall visual craft to a **Stripe / Cloudflare modern cloud console** standard: crisp self-hosted typography, bright breathable light mode with subtle multi-layer shadows, refined dark mode depth, restrained borders, clear hierarchy, and unified page structure across Dashboard, Logs, and Discover.

### Non-Goals / Constraints
- Do **not** convert the desktop shell to a left sidebar or move `ConfigModal` into a separate route.
- Do **not** alter backend Cloudflare Workers routes, KV/D1/R2 contracts, or API payloads.
- Do **not** regress WCAG 2.1 AA contrast (`≥ 4.5:1` for text/badges, `≥ 3.0:1` for chart series) or reintroduce Indigo hexes/Tailwind `indigo-*` classes (`tests/themeColorSystem.test.ts` must continue passing).
- Do **not** load external Google Fonts CDN URLs (must work reliably offline and in restricted network environments via Cloudflare Assets).
- Zero new TypeScript `any` usages; maintain strict compatibility for exported helper signatures consumed by existing tests (`chartHelpers.ts`, `fullscreenHelper.ts`, `themeHelpers.ts`).

---

## 3. Section 1 — Typography, Surface Elevation & Radius System

### 3.1 Self-Hosted Local Fonts
- Add `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` to `ui/package.json` (`dependencies`).
- Import both packages in `ui/src/main.tsx` before `./index.css`:
  ```ts
  import '@fontsource-variable/inter';
  import '@fontsource-variable/jetbrains-mono';
  ```
  Each package emits subsetted WOFF2 files with CSS `unicode-range`, so browsers automatically fetch only the Latin WOFF2 subset (~45–55KB each, served directly from Cloudflare Assets) while Chinese text falls through cleanly to OS native CJK fonts.
- Update `ui/tailwind.config.js`:
  - `fontFamily.sans`: `['"Inter Variable"', 'Inter', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', '"PingFang SC"', '"Hiragino Sans GB"', '"Microsoft YaHei"', 'sans-serif']`
  - `fontFamily.mono`: `['"JetBrains Mono Variable"', '"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace']`
  - Keep pure neutral Zinc shadows (`rgba(9, 9, 11, ...)`) in `boxShadow` extensions.
- Update `ui/index.html` inline `<link rel="icon">` SVG fill from `%236366f1` to Clean Blue `%232563eb`.

### 3.2 Typography Scale & Language Discipline
- **Scale**:
  - Primary page header title: `text-xl font-semibold tracking-tight` (`20px`)
  - Page subtitle: `text-[13px] text-[var(--text-secondary)]`
  - Section title: `text-sm font-semibold text-[var(--text-primary)]` (`14px`; no `uppercase tracking-wider` on Chinese headings)
  - Primary KPI value: `text-[26px] sm:text-[28px] font-semibold tracking-tight tabular-nums`
  - Table body & primary UI labels: `text-[13px]` or `text-xs` (`12px`), avoiding `9px` micro-text in main data views.
- **Strict Sans vs Mono Rule**:
  - All Chinese labels, table column headers, status descriptions, and navigation copy **must** use `font-sans`.
  - `font-mono` is strictly scoped to machine identifiers (model names, URLs, HTTP paths, filenames, JSON/code) and paired with `tabular-nums` for aligned numeric columns.

### 3.3 Surface Tokens, Multi-Layer Shadows & Unified Radius (`ui/src/index.css` & `ui/src/theme/themeHelpers.ts`)
- **Light Mode (`:root`)**:
  - `--bg-canvas: #f7f8fa` (synced to `LIGHT_CANVAS_COLOR = '#f7f8fa'` in `ui/src/theme/themeHelpers.ts`)
  - `--bg-surface: #ffffff` (unchanged)
  - `--bg-surface-sub: #f8f8fa` (unchanged, preserving verified badge/muted text WCAG AA contrast)
  - `--border-subtle: #e6e8ec`
  - `--border-hover: #d4d7dd`
  - `--border-input: #d4d7dd`
  - `--chart-grid: #e6e8ec`
  - `--shadow-card: 0 1px 2px rgba(9, 9, 11, 0.04), 0 4px 12px -2px rgba(9, 9, 11, 0.04)`
  - `--shadow-card-hover: 0 2px 4px rgba(9, 9, 11, 0.05), 0 8px 20px -4px rgba(9, 9, 11, 0.07)`
  - Clean Blue `--accent-*` and semantic `--status-*` tokens remain **unchanged**.
- **Dark Mode (`:root.dark, :root[data-theme='dark']`)**:
  - Keep `--bg-canvas: #09090b`, `--bg-surface: #121216`, `--bg-surface-sub: #18181d`, `--bg-input: #0d0d10` (preserving `DARK_CHROME_COLOR`, anti-FOUC `meta[name="theme-color"]`, Monaco theme alignment, and WCAG contrast).
  - Upgrade card elevation to `--shadow-card: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 3px rgba(0, 0, 0, 0.35)` and `--shadow-card-hover: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 8px 24px -4px rgba(0, 0, 0, 0.55)`.
- **Three-Tier Radius Discipline**:
  - Cards / panels: `rounded-xl` (`12px`)
  - Buttons / inputs / dropdowns / header controls: `rounded-lg` (`8px`)
  - Badges / chips: `rounded-md` (`6px`; `rounded-full` reserved for status dots and toggle switches)
- **New Reusable Component Primitives in `ui/src/index.css`**:
  - `.ui-card-interactive`: applies `transition-all duration-150`, hover border `var(--border-hover)`, and `box-shadow: var(--shadow-card-hover)`.
  - `.ui-header-pill`: unified subtle framed control for status triggers (`EffortSelector`, `HeaderModelUsage`): `h-8 rounded-lg bg-[var(--bg-surface-sub)]/80 hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]`.
  - `.ui-header-icon`: unified borderless ghost control for icon triggers (`HeaderQuickTranslate`, `HeaderNotifications`, Fullscreen, Settings, More): `h-8 w-8 rounded-lg inline-flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]`.

---

## 4. Section 2 — Global Top Navigation & Header Decluttering

### 4.1 Desktop Left Navigation with Active Underline Anchor (`ui/src/App.tsx`)
- Keep `md:h-[52px]` single-row header and `data-testid="desktop-top-nav"`.
- Navigation buttons span full header height (`h-[52px] relative inline-flex items-center gap-2 px-3 text-[13px] transition-colors`):
  - Active item: `text-[var(--text-primary)] font-semibold`, accompanied by a crisp `2px` bottom indicator bar (`absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-[var(--accent-fill)]`).
  - Inactive item: `text-[var(--text-secondary)] hover:text-[var(--text-primary)]` with a subtle inner hover pill/text transition.
- Breadcrumb context for Discover subviews (`/ 发现 / 应用名`) remains right after the nav links.

### 4.2 Desktop Right Utility Bar: 2 Groups, 7 Unified Controls (Down from 9)
Reorganize desktop right header into two visually calm groups separated by a single `h-4 w-px bg-[var(--border-subtle)] mx-1` divider:
- **Group 1 — Runtime Context (`.ui-header-pill`)**:
  1. `EffortSelector` (`ui/src/components/EffortSelector.tsx`): remove colored outer pill background/border (`bg-emerald-500/10 border-emerald-500/30` etc.) and adopt `.ui-header-pill`, keeping the 3-bar `SignalBars` as the sole compact semantic color cue.
  2. `HeaderModelUsage` (`ui/src/components/HeaderModelUsage.tsx`): adopt `.ui-header-pill` for identical surface/border/height harmony.
- **Vertical Divider** (`hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-1`)
- **Group 2 — Tools & System (`.ui-header-icon`)**:
  3. `HeaderQuickTranslate` (`ui/src/components/HeaderQuickTranslate.tsx`): switch trigger to `.ui-header-icon` (preserving `h-8` and active open background).
  4. `HeaderNotifications` (`ui/src/components/HeaderNotifications.tsx`): remove the framed white border box and switch trigger to `.ui-header-icon` (preserving unread rose badge and `h-8 w-8`).
  5. Fullscreen toggle (`data-testid="header-fullscreen-btn"`): `.ui-header-icon`.
  6. Settings (`setIsConfigModalOpen(true)`): `.ui-header-icon`.
  7. Desktop utility menu trigger (`data-testid="desktop-utility-menu-trigger"`): `.ui-header-icon`.

### 4.3 Consolidating Theme Switcher & Global Refresh into Desktop Utility Menu
- Remove the standalone desktop header `Refresh` button and standalone desktop header `<ThemeSwitcher variant="header" />` from the top bar.
- Inside the desktop utility menu popover (`isDesktopMenuOpen`, `w-56 ui-popover p-1.5`):
  - Keep `Gateway` status row (`data-testid="gateway-health-row"`).
  - Add an inline **3-state segmented theme switcher** via `<ThemeSwitcher variant="menu" />` (`ui/src/components/ThemeSwitcher.tsx`): renders a compact 3-column `ui-tab-container` row (`跟随系统` / `浅色` / `深色` with `Monitor` / `Sun` / `Moon` icons, preserving `data-testid="theme-option-system|light|dark"` and `role="menuitemradio"`). Existing `variant="header"` and `variant="login"` remain intact for backward compatibility.
  - Add a **Refresh current view** action row (`data-testid="desktop-menu-refresh-btn"`) calling `handleRefresh()`.
  - Keep language switcher, GitHub link, and Logout action.
- Mobile header & bottom navigation remain unchanged.

---

## 5. Section 3 — Dashboard Redesign

### 5.1 Unified Enterprise Page Header (`ui/src/components/DashboardView.tsx`)
- Left: `text-xl font-semibold text-[var(--text-primary)] tracking-tight` page title + subtle status summary line (`dotColor` + `{serverHealthState.label}` + `healthyCount/total` nodes, and inline spinning indicator when `probing`).
- Right: time range segmented selector (`today / 6h / 12h / 24h / 48h`, `ui-tab-container` with clean `font-sans` labels and `tabular-nums`) + local refresh button (`data-testid="dashboard-refresh-btn"`, `ui-btn-secondary h-8 w-8 inline-flex items-center justify-center`, triggers both `loadData(range)` and `fetchProbe(true)`).

### 5.2 Tier 1 — Seamless 4-Column Metric Strip
Replace the 4 isolated KPI cards with a single unified `ui-card overflow-hidden` container (`data-testid="dashboard-metric-strip"`) divided cleanly via `grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-subtle)]`:
1. **Total Requests**: `<BarChart3 />` icon, `26px–28px font-semibold tabular-nums` count, `font-sans` throughput subtitle (`平均吞吐: {formatThroughput}`).
2. **Average Latency**: `<Clock />` icon, `26px–28px font-semibold tabular-nums` `{avgLatency}` + `ms` unit, subtle quality badge (`ui-badge-success/warning/danger`) + timeout caption.
3. **Service Availability**: `<ShieldCheck />` icon (fixing the duplicate `<Server />` icon), `26px–28px font-semibold tabular-nums` `{availabilityRate}%`, crisp `3px` progress bar, and success/error breakdown.
4. **Gateway Uptime**: `<Activity />` icon, primary value promoted to `formatUptime(status.uptime)` (eliminating duplicate `"在线"` headline), with compact live health dot + probe status caption below.

### 5.3 Tier 2 — Responsive Real-Pixel APM Chart & Nice Ticks (`DashboardView.tsx` + `chartHelpers.ts`)
- **`computeNiceTicks` in `ui/src/utils/chartHelpers.ts`**:
  ```ts
  export interface NiceTicksResult {
    max: number;
    ticks: number[];
  }

  export function computeNiceTicks(
    maxValue: number,
    targetIntervals: number = 4,
    minCeiling: number = 4
  ): NiceTicksResult
  ```
  - Handles non-finite / `<= 0` inputs safely using `minCeiling`.
  - Selects a clean step from `{1, 2, 2.5, 5, 10} × 10^k`, computes `max = Math.ceil(effectiveMax / step) * step`, and emits evenly spaced `ticks` from `0` to `max` without floating-point drift.
- **Backward-compatible `getStackedBarSegments` in `ui/src/utils/chartHelpers.ts`**:
  - Add optional 6th parameter `baseY: number = 140` so legacy 5-argument callers keep existing behavior while responsive pixel charts pass the dynamic baseline `yMax`.
- **Responsive `ResizeObserver` SVG Canvas in `DashboardView.tsx`**:
  - Attach a `ResizeObserver` ref to the chart plot container (with fallback `{ width: 920, height: 240 }` when `ResizeObserver` is unavailable or width/height is `0`).
  - Set `<svg width={chartSize.width} height={chartSize.height} viewBox={`0 0 ${chartSize.width} ${chartSize.height}`}>` so axis labels (`11px`), gridlines (`1px`), bars, and rounded corners render at crisp native CSS pixel fidelity across all desktop and mobile widths.
  - Keep volume stacked bars / latency Bezier curves, interactive model legend focus, and synchronized hover crosshair + floating glass tooltip.

### 5.4 Tier 3 — Upstream Nodes & Model Performance Matrix Polish
- **`UpstreamNodesOverview.tsx`**:
  - Unify card radius from `rounded-2xl` to `rounded-xl` (`ui-card`).
  - Section heading aligned to `text-sm font-semibold` (dropping accent-colored icon chrome in heading).
  - Node name, mode text, and key pool copy use `font-sans`; URL, weight, and average latency use `font-mono tabular-nums`.
- **`ModelPerformanceMatrix.tsx`**:
  - Remove `font-mono` from `<table>`; Chinese column headers, latency tier labels, and footer summary strip all render in crisp `font-sans`.
  - Apply `font-mono tabular-nums` locally to model names, request counts, percentages, latency numbers, and throughput.
  - Change the Total Requests column color from `text-[var(--accent-text)]` (misleading link blue) to `text-[var(--text-primary)] font-semibold tabular-nums` on both desktop table and mobile cards.
  - Give `<thead>` a subtle `bg-[var(--bg-surface-sub)]/70` surface tint with refined row spacing (`py-3`) and lighter `UpstreamNodeCapsule` styling.

---

## 6. Section 4 — Logs Edge-to-Edge Workbench & Discover Hub Alignment

### 6.1 Workspace Class Extension (`ui/src/utils/fullscreenHelper.ts`)
- Extend `MainWorkspaceClassInput` with optional `isEdgeToEdge?: boolean` (defaults to `false`):
  - When `isEdgeToEdge` is `true` (or `isAppFullscreen && isWorkbenchTab`), return `'p-0 flex flex-col h-full overflow-hidden'`.
  - All existing 3-field callers preserve exact previous return values.
- In `ui/src/App.tsx`, pass `isEdgeToEdge: activeTab === 'logs'` to `resolveMainWorkspaceClass(...)`.

### 6.2 `LogsView.tsx` — Edge-to-Edge Split Pane & Flat Scannable List
- Outer desktop container removes `gap-4` (`gap-0`) and switches both panes from floating `ui-card` boxes to flush workspace panels:
  - Left pane: `w-full md:w-[340px] lg:w-[360px] xl:w-[380px] shrink-0 bg-[var(--bg-surface)] md:border-r md:border-[var(--border-subtle)] flex flex-col min-h-0 h-full overflow-hidden` (with clean internal header/filter padding `px-3.5 py-3`).
  - Right pane: `flex-1 min-w-0 bg-[var(--bg-surface)] px-3 sm:px-5 py-3 flex flex-col min-h-0 h-full overflow-hidden`.
- Master list entries switch from spaced nested `ui-card-sub rounded-xl border` boxes to a flat `divide-y divide-[var(--border-subtle)]` list:
  - Selected item: `bg-[var(--accent-soft-bg)]` + `2px` left Clean Blue accent bar (`w-0.5 bg-[var(--accent-fill)]`).
  - Unselected item: transparent background with `hover:bg-[var(--bg-surface-hover)]`.
  - Row badge de-noising: keep **status code** (`200`, `4xx`, `5xx`) as the single bordered semantic badge (`rounded-md`); render duration, timestamp, path, upstream server name, and payload size as clean typographic metadata (color-tinted text for slow duration / subtle `STREAM` text tag) instead of 5 competing bordered pills.
- Mobile list/detail toggle and compact single-row filter bar remain unchanged.

### 6.3 `DiscoverHubView.tsx` — Enterprise Service Directory Alignment
- Desktop Page Header matches `DashboardView`: `text-xl font-semibold tracking-tight` title + `text-[13px]` subtitle (removing the colored `<Sparkles />` icon box).
- Top-right actions provide a clean secondary `"页面配置"` button and primary `"+ 添加应用"` button (`handleOpenAddCustomApp`), removing the giant dashed `+` card at the end of the grid (empty state when all apps are hidden retains its CTA button).
- App cards use standard `ui-card ui-card-interactive p-5 rounded-xl` with a compact `w-10 h-10 rounded-lg` Tinted icon container and subtle bottom action bar; custom external apps retain their dedicated non-bubbling `ExternalLink` new-window button (`noopener,noreferrer`).
- Mobile WeChat-style list layout remains unchanged.

---

## 7. Testing & Verification Strategy

1. **New Unit Tests**:
   - `tests/chartHelpers.test.ts` (or `tests/enterpriseUiPolish.test.ts`): thorough coverage of `computeNiceTicks` (zero, negative, NaN, small integers, medium values, thousands, custom `targetIntervals` / `minCeiling`) and `getStackedBarSegments` 6th `baseY` parameter + 5-arg default backward compatibility.
   - `tests/fullscreenHelper.test.ts`: cover `isEdgeToEdge: true` while verifying existing 3-field cases stay unchanged.
2. **New Enterprise UI Polish Guardrail Suite (`tests/enterpriseUiPolish.test.ts`)**:
   - Asserts `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` imports in `ui/src/main.tsx` and matching font stacks in `ui/tailwind.config.js`.
   - Asserts `ui/index.html` favicon uses Clean Blue `%232563eb` and has no `%236366f1`.
   - Asserts desktop header active underline, 2-group structure, unified `.ui-header-pill` / `.ui-header-icon`, and `ThemeSwitcher` `variant="menu"` inside desktop utility popover.
   - Asserts `DashboardView` seamless Metric Strip, `<ShieldCheck />` / `<Activity />` distinct icons, `ResizeObserver` responsive chart + `computeNiceTicks`, and local refresh button.
   - Asserts `UpstreamNodesOverview` uses `rounded-xl` (not `rounded-2xl`) and `ModelPerformanceMatrix` drops table-wide `font-mono` and removes blue `text-[var(--accent-text)]` from total requests.
   - Asserts `LogsView` uses flush `md:border-r` split pane and flat `divide-y` list rows without `ui-card-sub`.
   - Asserts `DiscoverHubView` uses unified page header without `<Sparkles` icon box or dashed `+` card.
3. **Evolved Existing Snapshot Tests**:
   - Update `tests/lightThemeTokens.test.ts` for `#f7f8fa` Light canvas (`index.css` + `getBrowserCanvasColor`), `#e6e8ec` subtle border, dual-layer card shadow, and new desktop active nav underline check.
   - Update `tests/obsidianUiPhase1.test.ts` to reflect consolidated header menu (`ThemeSwitcher` menu variant) and seamless Dashboard Metric Strip.
   - Keep `tests/themeColorSystem.test.ts` passing **unchanged** (all WCAG 2.1 AA contrast & anti-Indigo static scanners remain strictly enforced).
4. **Full Build & Quality Gate**:
   - Run `npm run check` (`typecheck` across Worker + UI, Prettier `format:check`, full Vitest suite) and `npm run build` (confirming Vite bundles local WOFF2 fonts cleanly into `dist/ui`).
