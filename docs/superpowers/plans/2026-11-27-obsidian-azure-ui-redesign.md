# Obsidian Azure Full-System UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform `app-hub` into the **Obsidian Azure · 极光曜石** dark-first atmospheric data console (with a layered crisp Light Mode companion) across tokens, login, top shell, Dashboard, two-tier Discover Hub, LogsView, ConfigModal, PlaygroundView, and AgentGroupChatView.

**Architecture:** Evolve the CSS custom property system in `ui/src/index.css` to introduce 4-tier dark obsidian & layered light surfaces, a recessed `--bg-sidebar` depth layer, separated high-contrast monochrome `--cta-*` buttons vs Azure/Cyan telemetry `--accent-*` indicators, specular top-rim shadows, and reusable atmospheric primitives (`.ui-ambient-stage`, `.ui-nav-indicator`, `.ui-spotlight-card`, `.ui-modal-shell`, `.ui-composer-shell`). Apply these primitives cleanly across each view while preserving all backend API contracts, mobile choreography, WCAG 2.1 AA contrast (`≥ 4.5:1`), and existing `data-testid` invariants.

**Tech Stack:** React 18, TypeScript (strict, zero new `any`), Tailwind CSS v3, Vite 5, Lucide icons, Monaco Editor, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-27-obsidian-azure-ui-redesign-design.md`

## Global Constraints

- Zero backend/Worker route, KV, D1, R2, or API payload changes.
- Zero external font/asset CDNs; keep self-hosted `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`.
- Zero new TypeScript `any` annotations (`AGENTS.md` Constraint 3).
- All text/surface foreground/background pairs must achieve WCAG 2.1 AA `≥ 4.5:1`; all chart series colors must remain `≥ 3.0:1` (`DASHBOARD_MODEL_PALETTES` unchanged).
- Zero Tailwind v3 unsupported `var(--...)/opacity` arbitrary utility classes anywhere in `ui/src` (use `color-mix(in srgb, ...)` inside `ui/src/index.css`).
- Zero `slate-*` classes, zero bare `text-zinc-400`, zero unpaired light pastel `text-*-300/400`, zero legacy `indigo-*` focus/accent classes, zero `:where(:root:not(.dark))` patches, and zero `border-white/[` in `ui/src/App.tsx`.
- Keep modal neutral glass backdrops (`bg-zinc-950/35` / `dark:bg-black/60`), existing `data-testid` selectors, single-row desktop top nav (`概览 / 日志 / 发现`), and mobile navigation layout intact.
- All animations and pulse/glow helpers must respect `@media (prefers-reduced-motion: reduce)`.

## Review Focus

1. **Tailwind v3 `var(--...)/opacity` silent drop**: Any `bg-[var(--bg-sidebar)]/80` or `border-[var(--cta-bg)]/20` produces invalid CSS in Tailwind v3 and renders transparent surfaces. Pinned by full-tree static scan in `tests/obsidianAzureUi.test.ts` (Task 1 & Task 5) and `tests/enterpriseUiPolish.test.ts`.
2. **Dark/Light WCAG AA contrast regressions on evolved surfaces**: Tuning `--text-muted` (`#646b7a` / `#858d9e`), `--cta-text` on `--cta-bg`, or `--status-*` tokens can silently dip below `4.5:1` on `#f5f6f8` canvas or `#161920` dark sub-surface. Pinned by programmatic WCAG luminance ratio matrix in `tests/obsidianAzureUi.test.ts` (Task 1).
3. **High-contrast monochrome `.ui-btn-primary` paired with `text-white` or `border-white` spinner**: Overriding `text-white` or using white spinner borders inside `.ui-btn-primary` renders invisible white-on-silver in Dark Mode (`--cta-bg: #f4f6f9`). Pinned by static check forbidding `ui-btn-primary` + `text-white` across `ui/src` and checking `border-current` spinner in `App.tsx` (Task 1 & Task 2).
4. **Ambient aura (`.ui-ambient-stage`) leaking into dense split-pane or fullscreen workbenches**: Applying radial glow unconditionally to `<main>` washes out JSON logs or embedded iframes. Pinned by scoped condition test on `App.tsx` restricting `.ui-ambient-stage` to `dashboard` and `discover` (`discoverSubView === 'hub'`) (Task 2).
5. **Discover Hub edge states when all built-in apps or all custom apps are hidden**: Splitting `visibleApps` into `builtinApps` and `customApps` must hide the Built-in section cleanly when `builtinApps.length === 0`, show a sleek single-row custom invite bar when `customApps.length === 0 && builtinApps.length > 0`, and preserve the full empty-state restore UI when `visibleApps.length === 0`. Pinned by structural branch tests in `tests/obsidianAzureUi.test.ts` (Task 4).

---

### Task 1: Obsidian Azure Design Tokens, CSS Primitives, Anti-FOUC Chrome & Monaco Sync

**Files:**
- Modify: `ui/src/index.css:6-100,249-447,562-573`
- Modify: `ui/src/theme/themeHelpers.ts:5-8`
- Modify: `ui/index.html:10,31`
- Modify: `ui/src/utils/monacoTheme.ts:20-58`
- Create: `tests/obsidianAzureUi.test.ts`
- Modify: `tests/lightThemeTokens.test.ts:24-83,144-150,287-352`
- Modify: `tests/enterpriseUiPolish.test.ts:31-48`
- Modify: `tests/themeColorSystem.test.ts:118-145`

**Interfaces:**
- Consumes: Existing `ThemeMode` / `ResolvedTheme` types in `ui/src/theme/themeHelpers.ts` and `MonacoEditorLike` in `ui/src/utils/monacoTheme.ts`.
- Produces:
  - CSS custom properties in `ui/src/index.css`: `--bg-canvas`, `--bg-sidebar`, `--bg-surface`, `--bg-surface-sub`, `--bg-input`, `--cta-bg`, `--cta-hover`, `--cta-text`, `--accent-*`, `--status-*`, `--shadow-card`, `--shadow-card-hover`, `--shadow-popover`.
  - CSS component/utility classes in `ui/src/index.css`: `.ui-ambient-stage`, `.ui-nav-indicator`, `.ui-spotlight-card`, `.ui-spotlight-azure`, `.ui-spotlight-violet`, `.ui-capability-chip`, `.ui-modal-shell`, `.ui-composer-shell`, `.ui-brand-medallion`, `.ui-row-indicator`, `.ui-dot-glow-emerald`, `.ui-dot-glow-amber`, `.ui-dot-glow-rose`, `.ui-node-topline-healthy`, `.ui-node-topline-warning`, `.ui-node-topline-danger`.
  - Exported constants in `ui/src/theme/themeHelpers.ts`: `DARK_CHROME_COLOR = '#101216'`, `LIGHT_CHROME_COLOR = '#ffffff'`, `DARK_CANVAS_COLOR = '#07080a'`, `LIGHT_CANVAS_COLOR = '#f5f6f8'`.

- [ ] **Step 1: Write failing tests in `tests/obsidianAzureUi.test.ts` and update intentional token snapshots**

Create `tests/obsidianAzureUi.test.ts` with:
1. A programmatic WCAG 2.1 relative-luminance contrast helper checking all Light & Dark token pairs from Spec Section 2.1 parsed directly out of `ui/src/index.css` (`>= 4.5:1` for `--text-primary/secondary/muted`, `--accent-text`, `--cta-text` on `--cta-bg`, `--text-muted` on `--bg-canvas` and `--bg-surface-sub`, and Dark `--status-*` text tokens on `--bg-surface`).
2. Assertions verifying all Obsidian Azure CSS variables (`--bg-canvas: #f5f6f8`, `--bg-sidebar: #fafbfc`, `--cta-bg: #111318`, `--cta-text: #ffffff`, Dark `--bg-canvas: #07080a`, `--bg-sidebar: #0b0d11`, `--bg-surface: #101216`, `--bg-surface-sub: #161920`, `--cta-bg: #f4f6f9`, `--cta-text: #09090b`) and all new CSS primitive classes (`.ui-ambient-stage`, `.ui-nav-indicator`, `.ui-spotlight-card`, `.ui-spotlight-azure`, `.ui-spotlight-violet`, `.ui-capability-chip`, `.ui-modal-shell`, `.ui-composer-shell`, `.ui-brand-medallion`, `.ui-row-indicator`, `.ui-dot-glow-emerald`, `.ui-node-topline-healthy`), plus `prefers-reduced-motion` coverage and zero `ui-btn-primary` + `text-white` conflicts across `ui/src`.
3. Assertions verifying `ui/index.html` (`content="#101216"`, `var chrome = isDark ? '#101216' : '#ffffff'`), `getBrowserChromeColor('dark') === '#101216'`, `getBrowserCanvasColor('dark') === '#07080a'`, `getBrowserCanvasColor('light') === '#f5f6f8'`, and `defineGeminiProxyTheme` emitting `'#0b0d11'` / `'#161920'` (dark) and `'#ffffff'` / `'#f5f6f8'` (light).

Also update the old hex snapshot assertions in `tests/lightThemeTokens.test.ts`, `tests/enterpriseUiPolish.test.ts`, and `tests/themeColorSystem.test.ts` to match Spec Section 5.1.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/obsidianAzureUi.test.ts tests/lightThemeTokens.test.ts tests/enterpriseUiPolish.test.ts tests/themeColorSystem.test.ts`
Expected: FAIL because `ui/src/index.css`, `themeHelpers.ts`, `ui/index.html`, and `monacoTheme.ts` still carry pre-Obsidian-Azure tokens.

- [ ] **Step 3: Implement Obsidian Azure tokens, primitives, anti-FOUC chrome, and Monaco theme sync**

1. Update `:root` and `:root.dark, :root[data-theme='dark']` in `ui/src/index.css` to the exact values in Spec Section 2.1, including `--bg-sidebar` and `--cta-bg` / `--cta-hover` / `--cta-text`.
2. Update `.ui-btn-primary` in `ui/src/index.css` to consume `var(--cta-bg)`, `var(--cta-hover)`, and `var(--cta-text)`.
3. Upgrade `.ui-card` (adding subtle dark-mode vertical top-sheen gradient), `.ui-tab-underline-active::after` (dark azure/cyan luminous bar), `.ui-login-backdrop` (architectural dot matrix + top radial azure spotlight in Dark Mode and soft tint in Light Mode), and add `.ui-ambient-stage`, `.ui-nav-indicator`, `.ui-spotlight-card` + `.ui-spotlight-azure` / `.ui-spotlight-violet`, `.ui-capability-chip`, `.ui-modal-shell`, `.ui-composer-shell`, `.ui-brand-medallion`, `.ui-row-indicator`, `.ui-dot-glow-emerald` / `.ui-dot-glow-amber` / `.ui-dot-glow-rose`, and `.ui-node-topline-healthy` / `.ui-node-topline-warning` / `.ui-node-topline-danger` using `color-mix()` / standard CSS (zero Tailwind v3 `var()/opacity`). Extend `@media (prefers-reduced-motion: reduce)` for any animated glow/pulse classes.
4. Update `DARK_CHROME_COLOR`, `DARK_CANVAS_COLOR`, and `LIGHT_CANVAS_COLOR` in `ui/src/theme/themeHelpers.ts`.
5. Update `meta[name="theme-color"]` and inline bootstrap `chrome` hex in `ui/index.html` from `#121216` to `#101216`.
6. Update `defineGeminiProxyTheme` in `ui/src/utils/monacoTheme.ts` to `#0b0d11` / `#161920` (dark) and `#ffffff` / `#f5f6f8` (light).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/obsidianAzureUi.test.ts tests/lightThemeTokens.test.ts tests/enterpriseUiPolish.test.ts tests/themeColorSystem.test.ts`
Expected: PASS (all 4 suites green).

- [ ] **Step 5: Commit**

```bash
git add ui/src/index.css ui/src/theme/themeHelpers.ts ui/index.html ui/src/utils/monacoTheme.ts tests/obsidianAzureUi.test.ts tests/lightThemeTokens.test.ts tests/enterpriseUiPolish.test.ts tests/themeColorSystem.test.ts
git commit -m "feat(ui): establish Obsidian Azure design tokens, specular surfaces, and chrome sync"
```

---

### Task 2: Global App Shell, Active Nav Glow, Scoped Ambient Stage & Focal Login Spotlight

**Files:**
- Modify: `ui/src/App.tsx:660-789,848-882,1286-1295`
- Test: `tests/obsidianAzureUi.test.ts`

**Interfaces:**
- Consumes: `.ui-ambient-stage`, `.ui-nav-indicator`, `.ui-brand-medallion`, `.ui-login-backdrop`, `.ui-modal-shell`, and `.ui-btn-primary` from Task 1 (`ui/src/index.css`).
- Produces: Scoped overview ambient backdrop on `<main>` (`isAmbientOverviewPage`), glowing desktop active nav anchor, focal Login card with `.ui-brand-medallion` and theme-adaptive `border-current` loading spinner.

- [ ] **Step 1: Add failing Task 2 tests to `tests/obsidianAzureUi.test.ts`**

Append `describe('Task 2 — App shell ambient stage, nav glow & focal Login spotlight')` asserting:
- `App.tsx` applies `ui-ambient-stage` conditionally only for `activeTab === 'dashboard'` or `activeTab === 'discover' && discoverSubView === 'hub'` (never leaking into `logs` or embedded/chat subviews).
- Desktop active nav underline in `App.tsx` includes `ui-nav-indicator` while preserving `bg-[var(--accent-fill)]`.
- Login card uses `ui-brand-medallion` and `ui-modal-shell`, and its submit loading spinner uses `border-current` instead of `border-white/30 border-t-white` (preventing invisible white-on-silver spinner in Dark Mode).
- `App.tsx` preserves zero `border-white/[` and zero `slate-*` / bare `text-zinc-400` / `var()/opacity` violations.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/obsidianAzureUi.test.ts`
Expected: FAIL on the new Task 2 assertions.

- [ ] **Step 3: Update `ui/src/App.tsx`**

1. On the Login screen (`App.tsx:675-788`), upgrade the card wrapper to `ui-card ui-modal-shell p-7 space-y-6`, wrap the login favicon inside `<div className="inline-flex items-center justify-center w-12 h-12 rounded-xl ui-brand-medallion mb-1">`, and change the authenticating spinner inside `.ui-btn-primary` (`App.tsx:730`) from `border-white/30 border-t-white` to `border-current border-t-transparent opacity-80`.
2. On the desktop active nav indicator (`App.tsx:875`), add `ui-nav-indicator` alongside `bg-[var(--accent-fill)]`.
3. Compute `const isAmbientOverviewPage = activeTab === 'dashboard' || (activeTab === 'discover' && discoverSubView === 'hub');` and conditionally include `'ui-ambient-stage'` on `<main>` (`App.tsx:1287-1294`) when `isAmbientOverviewPage && !isAppFullscreen`.

- [ ] **Step 4: Run test suites to verify pass**

Run: `npx vitest run tests/obsidianAzureUi.test.ts tests/lightThemeTokens.test.ts tests/enterpriseUiPolish.test.ts tests/themeColorSystem.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/App.tsx tests/obsidianAzureUi.test.ts
git commit -m "feat(ui): add Obsidian Azure nav glow, scoped ambient stage, and focal login spotlight"
```

---

### Task 3: Dashboard Atmospheric Hero, KPI Luminance & Upstream Node Top-Rim Status Glow

**Files:**
- Modify: `ui/src/components/DashboardView.tsx:596-766`
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx:118-148`
- Test: `tests/obsidianAzureUi.test.ts`

**Interfaces:**
- Consumes: `.ui-dot-glow-emerald`, `.ui-dot-glow-amber`, `.ui-dot-glow-rose`, `.ui-node-topline-healthy`, `.ui-node-topline-warning`, `.ui-node-topline-danger`, and `.ui-card-interactive` from Task 1 (`ui/src/index.css`).
- Produces: Luminous live status cues on `DashboardView` header and `UpstreamNodesOverview` cards while preserving `ui-card p-4 sm:p-5`, responsive Metric Strip borders, and zero `bg-[var(--bg-surface-sub)]` regressions in `DashboardView.tsx`.

- [ ] **Step 1: Add failing Task 3 tests to `tests/obsidianAzureUi.test.ts`**

Append `describe('Task 3 — Dashboard luminance & UpstreamNodesOverview top-rim glow')` asserting:
- `DashboardView.tsx` applies `ui-dot-glow-emerald` / `ui-dot-glow-amber` / `ui-dot-glow-rose` on the page header health dot, adds `hover:bg-[var(--bg-surface-hover)]` transition on KPI slots, and enhances the Slot 3 availability fill bar with dark emerald luminance while preserving `dashboard-metric-strip` and zero `bg-[var(--bg-surface-sub)]`.
- `UpstreamNodesOverview.tsx` keeps exact substring `ui-card p-4 sm:p-5` followed by `ui-card-interactive relative overflow-hidden`, renders `.ui-node-topline-healthy` / `.ui-node-topline-warning` / `.ui-node-topline-danger` for enabled nodes, applies glowing live status dots, and preserves `opacity-70 border-dashed` on disabled cards.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/obsidianAzureUi.test.ts`
Expected: FAIL on Task 3 assertions.

- [ ] **Step 3: Implement Dashboard & UpstreamNodesOverview polish**

1. In `ui/src/components/DashboardView.tsx`:
   - Attach status-matched glow class (`ui-dot-glow-emerald` / `ui-dot-glow-amber` / `ui-dot-glow-rose`) to the page header health indicator dot (`DashboardView.tsx:606`).
   - Add `hover:bg-[var(--bg-surface-hover)] transition-colors` to each of the 4 Metric Strip slot containers while keeping exact responsive borders (`border-b border-r border-[var(--border-subtle)] lg:border-b-0`, etc.).
   - Enhance Slot 3 availability fill (`DashboardView.tsx:732`) with `bg-emerald-500 dark:bg-gradient-to-r dark:from-emerald-500 dark:to-emerald-400 dark:shadow-[0_0_8px_rgba(52,211,153,0.45)]`.
2. In `ui/src/components/dashboard/UpstreamNodesOverview.tsx`:
   - Derive `dotGlowClass` (`ui-dot-glow-rose` / `ui-dot-glow-amber` / `ui-dot-glow-emerald`) and `topLineClass` (`ui-node-topline-danger` / `ui-node-topline-warning` / `ui-node-topline-healthy`, empty when disabled) from `visualState`.
   - Apply `ui-card p-4 sm:p-5 ui-card-interactive relative overflow-hidden` on each node card and apply `topLineClass` + `dotGlowClass` to the card and Row 1 dot respectively.

- [ ] **Step 4: Run test suites to verify pass**

Run: `npx vitest run tests/obsidianAzureUi.test.ts tests/enterpriseUiPolish.test.ts tests/themeColorSystem.test.ts tests/mobileViewportHelper.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/DashboardView.tsx ui/src/components/dashboard/UpstreamNodesOverview.tsx tests/obsidianAzureUi.test.ts
git commit -m "feat(ui): elevate dashboard KPI luminance and upstream node top-rim status glow"
```

---

### Task 4: Discover Hub Two-Tier Layout Redesign (Featured AI Workbenches + Custom Apps Directory) & i18n

**Files:**
- Modify: `ui/src/components/DiscoverHubView.tsx:185-384`
- Modify: `ui/src/i18n/locales/zh.ts:750-795`
- Modify: `ui/src/i18n/locales/en.ts:771-817`
- Test: `tests/obsidianAzureUi.test.ts`

**Interfaces:**
- Consumes: `.ui-spotlight-card`, `.ui-spotlight-azure`, `.ui-spotlight-violet`, `.ui-capability-chip`, `.ui-card`, `.ui-card-interactive`, `.ui-btn-primary`, `.ui-btn-secondary` from Task 1 (`ui/src/index.css`).
- Produces: Desktop two-tier Discover Hub (`data-testid="discover-builtin-section"` + `data-testid="discover-custom-section"`) with bilingual i18n keys (`builtinSectionTitle`, `customSectionTitle`, `builtinBadgePlayground`, `builtinBadgeRoundtable`, `playgroundCapProtocol`, `playgroundCapThinking`, `playgroundCapStream`, `roundtableCapRelay`, `roundtableCapAudit`, `roundtableCapSynthesis`, `enterWorkbench`, `startRoundtable`, `openEmbedded`, `emptyCustomPrompt`).

- [ ] **Step 1: Add failing Task 4 tests to `tests/obsidianAzureUi.test.ts`**

Append `describe('Task 4 — Discover Hub two-tier Spotlight + Custom Directory layout')` asserting:
- `DiscoverHubView.tsx` partitions `visibleApps` into `builtinApps` and `customApps`.
- Renders `data-testid="discover-builtin-section"` conditionally when `builtinApps.length > 0` using `lg:grid-cols-2`, `ui-spotlight-card`, `ui-spotlight-azure` / `ui-spotlight-violet`, and `ui-capability-chip`.
- Renders `data-testid="discover-custom-section"` with custom cards preserving `w-10 h-10 rounded-lg`, `discover-app-card-${app.id}`, `discover-open-external-${app.id}`, and a sleek horizontal invite bar (`data-testid="discover-custom-empty-bar"`) when `customApps.length === 0 && builtinApps.length > 0` without `border-dashed border-2` or `<Sparkles`.
- Preserves full empty state when `visibleApps.length === 0` and preserves mobile launcher list (`md:hidden`).
- Both `zh.ts` and `en.ts` define all new `discover.*` keys.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/obsidianAzureUi.test.ts`
Expected: FAIL on Task 4 assertions.

- [ ] **Step 3: Add bilingual i18n keys and reshape desktop layout in `DiscoverHubView.tsx`**

1. Add the new `discover.*` keys to `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`.
2. In `ui/src/components/DiscoverHubView.tsx`:
   - Keep mobile section (`md:hidden`) completely intact.
   - Partition `visibleApps` into `builtinApps = visibleApps.filter((app) => app.type === 'builtin')` and `customApps = visibleApps.filter((app) => app.type !== 'builtin')`.
   - Helper `getAppCapabilities(app: DiscoverAppItem): string[]` returns the 3 localized capability tags for `playground` and `agentGroupChat`.
   - Inside Desktop (`hidden md:block space-y-7`), when `visibleApps.length > 0`:
     - If `builtinApps.length > 0`, render `section[data-testid="discover-builtin-section"]` with header + count badge and `grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5` Spotlight cards (`ui-card ui-card-interactive ui-spotlight-card` + azure/violet variant), `w-11 h-11 rounded-xl` tinted icon, category badge (`CORE WORKBENCH` / `MULTI-AGENT`), title, 2-line description, `.ui-capability-chip` row, and bottom launch bar (`ArrowUpRight`).
     - Render `section[data-testid="discover-custom-section"]` with header + count badge: if `customApps.length > 0`, render `grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4` directory cards preserving `w-10 h-10 rounded-lg`, hostname mono caption, `内嵌打开` + `discover-open-external-${app.id}`; otherwise render sleek single-row `div[data-testid="discover-custom-empty-bar"]` (`ui-card px-5 py-4 flex items-center justify-between gap-4`) with button calling `handleOpenAddCustomApp`.

- [ ] **Step 4: Run test suites to verify pass**

Run: `npx vitest run tests/obsidianAzureUi.test.ts tests/enterpriseUiPolish.test.ts tests/discoverAppsStorage.test.ts tests/themeColorSystem.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/DiscoverHubView.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/obsidianAzureUi.test.ts
git commit -m "feat(ui): redesign Discover Hub with two-tier Spotlight workbenches and custom apps directory"
```

---

### Task 5: Unified Recessed-Sidebar Workbench Depth across LogsView, ConfigModal, PlaygroundView & AgentGroupChatView

**Files:**
- Modify: `ui/src/components/LogsView.tsx:543-550,805-820,1687-1692`
- Modify: `ui/src/components/ConfigModal.tsx:1001-1015,1075-1155,2720-2735`
- Modify: `ui/src/components/PlaygroundView.tsx:1270-1305,1653-1660,1791-1805,2107-2112`
- Modify: `ui/src/components/AgentGroupChatView.tsx:1655-1665,1964-1975,2135-2195`
- Test: `tests/obsidianAzureUi.test.ts`

**Interfaces:**
- Consumes: `--bg-sidebar`, `.ui-row-indicator`, `.ui-modal-shell`, `.ui-composer-shell`, `.ui-brand-medallion`, `.ui-ambient-stage`, and `.ui-btn-primary` from Task 1 (`ui/src/index.css`).
- Produces: Cohesive recessed-sidebar + elevated-main-stage hierarchy across all 4 high-frequency workbenches, verified by full `npm run check` and `npm run build`.

- [ ] **Step 1: Add failing Task 5 tests to `tests/obsidianAzureUi.test.ts`**

Append `describe('Task 5 — Recessed sidebar depth & unified workbench craft')` asserting:
- `LogsView.tsx` uses `bg-[var(--bg-sidebar)]` on the left master list (with zero `bg-[var(--bg-surface-sub)]`), `ui-row-indicator` on selected log rows, and `ui-brand-medallion` in the right unselected empty state.
- `ConfigModal.tsx` applies `ui-modal-shell` on the modal container (keeping `md:bg-zinc-950/35 md:dark:bg-black/60` backdrop), uses `bg-[var(--bg-sidebar)]` on the desktop vertical sidebar, and uses `ui-row-indicator` on the active sidebar item.
- `PlaygroundView.tsx` uses `bg-[var(--bg-sidebar)]` on both History and Run Settings drawers, `ui-btn-primary` on the New Chat button, `ui-brand-medallion` + `ui-ambient-stage` on the empty chat canvas, and `ui-composer-shell` on the floating prompt box (keeping zero `bg-[var(--bg-surface-sub)]`).
- `AgentGroupChatView.tsx` uses `bg-[var(--bg-sidebar)]` on the left sessions drawer, `ui-brand-medallion` + `ui-ambient-stage` on the empty roundtable canvas, and `ui-composer-shell` on the desktop composer area.
- Zero `var(--...)/opacity`, zero `slate-*`, zero bare `text-zinc-400`, zero unpaired light pastel text, and zero `ui-btn-primary` + `text-white` conflicts across all 4 files.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/obsidianAzureUi.test.ts`
Expected: FAIL on Task 5 assertions.

- [ ] **Step 3: Apply Obsidian Azure workbench polish across all 4 components**

1. **`ui/src/components/LogsView.tsx`**:
   - Switch left master list container (`LogsView.tsx:547`) and bottom pagination bar (`LogsView.tsx:887`) to `bg-[var(--bg-sidebar)]`.
   - Upgrade selected row left indicator (`LogsView.tsx:816`) to `ui-row-indicator`.
   - Upgrade unselected right-pane empty state (`LogsView.tsx:1688-1691`) to center a `w-12 h-12 rounded-xl ui-brand-medallion flex items-center justify-center` around `<FileText className="w-5 h-5 text-[var(--accent-text)]" />`.
2. **`ui/src/components/ConfigModal.tsx`**:
   - Add `ui-modal-shell` (without responsive prefix so `:root.dark .ui-modal-shell` matches cleanly in Tailwind v3) to the modal panel (`ConfigModal.tsx:1003`) while preserving `md:bg-zinc-950/35 md:dark:bg-black/60` on the outer backdrop.
   - Switch desktop sidebar `<aside>` (`ConfigModal.tsx:1076`) from `bg-[var(--bg-surface-sub)]` to `bg-[var(--bg-sidebar)]`.
   - In the active sidebar button (`ConfigModal.tsx:1096-1141`), render `<span aria-hidden="true" className="ui-row-indicator" />` when `isActive` and replace the heavy filled `bg-[var(--accent-fill)] text-white` icon box with `ui-badge-accent` for cleaner obsidian contrast.
   - Remove the blue-tinted `ring-blue-400/50 shadow-blue-500/20` on the monochrome Save `.ui-btn-primary` (`ConfigModal.tsx:2725-2727`), using a clean subtle `ring-1 ring-[var(--border-hover)] font-semibold` highlight when `isDirty`.
3. **`ui/src/components/PlaygroundView.tsx`**:
   - Switch History sidebar (`PlaygroundView.tsx:1271-1273`) and Run Settings sidebar (`PlaygroundView.tsx:2107-2109`) to `bg-[var(--bg-sidebar)]`.
   - Switch the `New Chat` button (`PlaygroundView.tsx:1294`) to `ui-btn-primary` (removing `text-white bg-[var(--accent-fill)] hover:bg-[var(--accent-hover)]`).
   - Add `ui-ambient-stage` to the empty-state wrapper and `ui-brand-medallion` to the zero-state icon badge (`PlaygroundView.tsx:1655-1658`).
   - Replace the prompt box outer border/focus classes (`PlaygroundView.tsx:1799`) with `ui-composer-shell`.
4. **`ui/src/components/AgentGroupChatView.tsx`**:
   - Switch the left sessions drawer (`AgentGroupChatView.tsx:1655`) and right roster drawer to `bg-[var(--bg-sidebar)]`.
   - Add `ui-ambient-stage` to the empty roundtable stage and `ui-brand-medallion` to the zero-state icon badge (`AgentGroupChatView.tsx:1967-1970`).
   - Apply `ui-composer-shell` (without responsive prefix so dark specular styles apply reliably) to the composer input box (`AgentGroupChatView.tsx:2115-2142`) and align the desktop Send button to `ui-btn-primary` without `text-white`.

- [ ] **Step 4: Run Prettier, full check suite, and production build**

Run:
```bash
npm run format && npm run check && npm run build
```
Expected:
- `npm run format:check` passes cleanly.
- `npm run typecheck` passes with 0 errors across Worker and UI.
- `npm test` passes 100% of test files and test cases (including `tests/obsidianAzureUi.test.ts`, `tests/lightThemeTokens.test.ts`, `tests/enterpriseUiPolish.test.ts`, `tests/themeColorSystem.test.ts`).
- `npm run build` compiles `dist/ui` cleanly with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/LogsView.tsx ui/src/components/ConfigModal.tsx ui/src/components/PlaygroundView.tsx ui/src/components/AgentGroupChatView.tsx tests/obsidianAzureUi.test.ts
git commit -m "feat(ui): unify recessed sidebar depth and Obsidian Azure craft across Logs, Config, and Chat workbenches"
```
