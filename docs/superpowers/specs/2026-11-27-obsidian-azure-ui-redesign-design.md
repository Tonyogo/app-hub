# Obsidian Azure Full-System UI Redesign Specification

- **Date**: 2026-11-27
- **Status**: Draft — Pending Spec Review
- **Direction**: **Obsidian Azure · 极光曜石** (Dark-first atmospheric data console inspired by Axiom & Vercel Pro, paired with a layered crisp Light Mode companion)
- **Scope**: Whole-system visual design language, CSS semantic token evolution, specular surface materiality, high-contrast primary CTA separation, Login hero spotlight, Dashboard ambient atmosphere, Discover Hub two-tier layout reshape, and unified recessed-sidebar depth across LogsView, ConfigModal, PlaygroundView, and AgentGroupChatView.

---

## 1. Context, Goals & Hard Constraints

### 1.1 Problem Statement
Previous iterations established WCAG AA contrast, Clean Blue (`#2563eb`) tokens, self-hosted `Inter Variable` + `JetBrains Mono Variable`, a 2-group single-row header, and dynamic Dashboard charting. However, the console still feels visually utilitarian and template-like across the full site:
1. **Flat Light Mode (`#ffffff` on `#ffffff`)** lacks spatial depth between canvas, cards, and header, reading like a wireframe form.
2. **Uniform default-blue primary buttons (`#2563eb`)** across every view give the app a generic SaaS template feel and compete visually with telemetry data.
3. **Dark Mode lacks atmospheric depth and edge sheen**: surfaces feel matte and uniform without focal lighting, specular top-edge rims, or foreground/background depth separation on split-pane workbenches.
4. **Discover Hub treats flagship AI workbenches identically to external bookmarks** in a single uniform grid, and Login / Logs / ConfigModal / Chat workbenches lack a cohesive visual signature.

### 1.2 Agreed Goals
- **Dark-first Axiom / Vercel Pro craft**: Deep obsidian surfaces (`#07080a` → `#0b0d11` → `#101216` → `#161920`), crisp `1px` top specular rim lighting, restrained top-edge azure radial aura, luminous live status indicators, and a layered Light Mode companion (`#f5f6f8` canvas + elevated `#ffffff` cards).
- **Separate Primary CTA from Telemetry Accent**: High-contrast monochrome CTAs (`#f4f6f9` / `#09090b` in Dark; `#111318` / `#ffffff` in Light) eliminate "default blue template" fatigue and make Azure/Cyan (`#3b82f6` / `#38bdf8`) own active nav anchors, charts, switches, focus rings, and live telemetry.
- **Reshape Flat Pages While Keeping Shell Ergonomics**: Keep the existing single-row desktop top navigation (`概览 / 日志 / 发现`), keyboard shortcuts (`⌘1`–`⌘3`), and mobile navigation choreography intact; elevate Login, Discover Hub (2-tier Featured Workbenches + Custom Apps directory), Dashboard, LogsView, ConfigModal, PlaygroundView, and AgentGroupChatView into one unmistakable visual system.

### 1.3 Non-Goals & Hard Constraints
- **Zero backend / API / schema changes**: Do not modify Cloudflare Worker routes, KV/D1/R2 contracts, or data payloads.
- **Zero external font or asset CDNs**: Continue serving `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` locally via Cloudflare Assets.
- **Strict WCAG 2.1 AA Compliance**: All text/surface pairs must meet `≥ 4.5:1`; all chart series must meet `≥ 3.0:1`.
- **Preserve Permanent Static Guardrails**:
  - Zero Tailwind v3 unsupported `var(--...)/opacity` arbitrary utility classes across `ui/src` (use `color-mix(in srgb, ...)` in `ui/src/index.css`).
  - Zero `slate-*` classes, zero bare `text-zinc-400`, zero unpaired light pastel `text-*-300/400`, zero legacy `indigo-*` focus/accent classes, zero `border-white/[` in `App.tsx`.
  - Zero `:where(:root:not(.dark))` override hacks; zero new TypeScript `any`.
  - Preserve existing `DASHBOARD_MODEL_PALETTES`, modal neutral backdrops (`bg-zinc-950/35` / `dark:bg-black/60`), existing `data-testid` attributes, and mobile layout contracts.
  - Respect `@media (prefers-reduced-motion: reduce)` for all animations and ambient pulse cues.

---

## 2. Section 1 — Obsidian Azure Design System, Header Glow & Login Spotlight

### 2.1 Complete Semantic Token Table (`ui/src/index.css`)

| Category | CSS Variable | Light Value | Dark Value | Verified Contrast / Purpose |
| --- | --- | --- | --- | --- |
| **Surfaces** | `--bg-canvas` | `#f5f6f8` | `#07080a` | Layered page backdrop (lifts `#ffffff` / `#101216` cards cleanly) |
| | `--bg-sidebar` | `#fafbfc` | `#0b0d11` | Recessed split-pane sidebars (Logs list, Config sidebar, Chat drawers) |
| | `--bg-surface` | `#ffffff` | `#101216` | Primary cards, header chrome, main detail/chat stage |
| | `--bg-surface-sub` | `#f8f9fb` | `#161920` | Recessed table headers, secondary wells, dark neutral badges |
| | `--bg-input` | `#ffffff` | `#0b0d11` | Text inputs, Monaco editor, code surfaces |
| | `--bg-surface-hover` | `rgba(17, 19, 24, 0.04)` | `rgba(255, 255, 255, 0.045)` | Interactive row & button hover tint |
| **Borders** | `--border-subtle` | `#e2e5eb` | `rgba(255, 255, 255, 0.085)` | Hairline borders & dividers |
| | `--border-hover` | `#cfd5df` | `rgba(255, 255, 255, 0.16)` | Hover elevation borders |
| | `--border-input` | `#d5dbe4` | `rgba(255, 255, 255, 0.12)` | Input field borders |
| **Typography** | `--text-primary` | `#111318` | `#f4f6f9` | 18.58:1 Light / 17.32:1 Dark on `--bg-surface` |
| | `--text-secondary` | `#4b5262` | `#a1a8b8` | 7.83:1 Light / 7.86:1 Dark on `--bg-surface` |
| | `--text-muted` | `#646b7a` | `#858d9e` | 5.35:1 Light (`5.08:1` on sub, `4.95:1` on canvas) / 5.63:1 Dark (`5.28:1` on sub) |
| **Primary CTA** | `--cta-bg` | `#111318` | `#f4f6f9` | High-contrast monochrome primary button fill |
| | `--cta-hover` | `#262b36` | `#e2e7f0` | Primary button hover fill |
| | `--cta-text` | `#ffffff` | `#09090b` | 18.58:1 Light / 18.38:1 Dark on `--cta-bg` |
| **Telemetry Accent** | `--accent-primary` | `#2563eb` | `#3b82f6` | Legacy alias synced to `--accent-fill` |
| | `--accent-fill` | `#2563eb` | `#3b82f6` | Active nav anchor, progress bars, switches, focus rings |
| | `--accent-hover` | `#1d4ed8` | `#60a5fa` | Accent hover state |
| | `--accent-text` | `#1d4ed8` | `#60a5fa` | 6.70:1 Light / 7.37:1 Dark links, active icons, telemetry accents |
| | `--accent-soft-bg` | `#eff6ff` | `rgba(59, 130, 246, 0.14)` | Selected pills, active rows, soft accent chips |
| | `--accent-soft-border` | `#bfdbfe` | `rgba(96, 165, 250, 0.28)` | Soft accent borders |
| **Semantic Status** | `--status-success-*` | `#047857` / `#ecfdf5` / `#a7f3d0` | `#34d399` / `rgba(16,185,129,0.14)` / `rgba(52,211,153,0.28)` | Healthy / 2xx / Online (`9.75:1` Dark on surface) |
| | `--status-warning-*` | `#92400e` / `#fffbeb` / `#fde68a` | `#fbbf24` / `rgba(245,158,11,0.14)` / `rgba(251,191,36,0.28)` | Warning / 4xx / Degraded (`11.23:1` Dark on surface) |
| | `--status-danger-*` | `#be123c` / `#fff1f2` / `#fecdd3` | `#fb7185` / `rgba(244,63,94,0.14)` / `rgba(251,113,133,0.28)` | Error / 5xx / Isolated (`6.97:1` Dark on surface) |
| | `--status-info-*` | `#0369a1` / `#f0f9ff` / `#bae6fd` | `#38bdf8` / `rgba(56,189,248,0.14)` / `rgba(56,189,248,0.28)` | Info / STREAM / Probe (`8.75:1` Dark on surface) |
| **Code & Chart** | `--code-bg` / `--code-text` | `#ffffff` / `#111318` | `#0b0d11` / `#e5e9f0` | Unified with Monaco & JsonTree |
| | `--chart-grid` / `--chart-axis` | `#e7eaef` / `#646b7a` | `rgba(255, 255, 255, 0.07)` / `#858d9e` | Recessive solid hairline grid & legible axis ticks |
| **Shadows** | `--shadow-card` | `0 1px 2px rgba(17, 19, 24, 0.04), 0 6px 16px -4px rgba(17, 19, 24, 0.05)` | `inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 10px 28px -12px rgba(0, 0, 0, 0.68)` | Crisp Light float / Dark specular top rim |
| | `--shadow-card-hover` | `0 2px 6px rgba(17, 19, 24, 0.05), 0 12px 24px -6px rgba(17, 19, 24, 0.08)` | `inset 0 1px 0 rgba(255, 255, 255, 0.13), 0 14px 32px -10px rgba(0, 0, 0, 0.8)` | Interactive card hover lift |
| | `--shadow-popover` | `0 14px 34px -6px rgba(17, 19, 24, 0.12), 0 4px 12px -2px rgba(17, 19, 24, 0.06)` | `inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 22px 52px -12px rgba(0, 0, 0, 0.85)` | Floating popovers & modal shells |

### 2.2 New & Upgraded CSS Component Primitives (`ui/src/index.css`)
- **`.ui-btn-primary`**: Uses `background-color: var(--cta-bg)`, `color: var(--cta-text)`, hover `var(--cta-hover)`, subtle crisp elevation shadow, `rounded-lg font-medium text-[13px] transition-colors active:scale-[0.98]`.
- **`.ui-card`**: Retains `rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]` with `box-shadow: var(--shadow-card)`; in Dark Mode adds subtle obsidian depth gradient (`background-image: linear-gradient(180deg, rgba(255, 255, 255, 0.025) 0%, rgba(255, 255, 255, 0) 100%)`).
- **`.ui-ambient-stage`**: Restrained top-edge atmospheric backdrop class for Dashboard & Discover Hub (`background-image` radial azure/cyan mist covering the top ~260px: `rgba(56, 189, 248, 0.13)` + `rgba(59, 130, 246, 0.09)` in Dark Mode; ultra-subtle `rgba(37, 99, 235, 0.045)` in Light Mode).
- **`.ui-nav-indicator`**: Active underline bar in desktop top navigation (`bg-[var(--accent-fill)]`), upgraded in Dark Mode to `linear-gradient(90deg, #38bdf8, #3b82f6)` with `box-shadow: 0 0 10px rgba(56, 189, 248, 0.8)`.
- **`.ui-tab-underline-active::after`**: Keeps `background-color: var(--accent-fill)` in Light Mode and adopts the same crisp azure/cyan luminous bar in Dark Mode.
- **`.ui-spotlight-card`**: Featured card surface for Discover Hub built-in AI workbenches with two subtle variant modifiers (`.ui-spotlight-azure` and `.ui-spotlight-violet`) using low-opacity top-right radial tints that remain WCAG-safe in both themes.
- **`.ui-modal-shell`**: Modal container elevation with dark specular top rim and `var(--shadow-popover)`.
- **`.ui-composer-shell`**: Unified chat composer wrapper with recessed `--bg-input` surface, subtle border, inner top sheen in dark mode, and `focus-within` azure border + soft outer focus ring (`0 0 0 3px rgba(59, 130, 246, 0.14)`).
- **`.ui-status-dot-live`**: Optional subtle luminous ring helper for dark-mode live status dots (`.ui-dot-glow-emerald`, `.ui-dot-glow-amber`, `.ui-dot-glow-rose`).

### 2.3 Theme Chrome, Anti-FOUC & Monaco Sync
- **`ui/src/theme/themeHelpers.ts`**:
  - `DARK_CHROME_COLOR = '#101216'`
  - `LIGHT_CHROME_COLOR = '#ffffff'`
  - `DARK_CANVAS_COLOR = '#07080a'`
  - `LIGHT_CANVAS_COLOR = '#f5f6f8'`
- **`ui/index.html`**:
  - Update `<meta name="theme-color" content="#101216" />` and inline anti-FOUC bootstrap `var chrome = isDark ? '#101216' : '#ffffff';` to match `--bg-surface` cleanly with zero flash.
- **`ui/src/utils/monacoTheme.ts`**:
  - Sync `gemini-proxy-dark`: `'editor.background': '#0b0d11'`, `'editorGutter.background': '#0b0d11'`, `'editor.lineHighlightBackground': '#161920'`, `'editorLineNumber.foreground': '#525a6a'`, `'editorLineNumber.activeForeground': '#a1a8b8'`, null token `'858d9e'`.
  - Sync `gemini-proxy-light`: `'editor.background': '#ffffff'`, `'editorGutter.background': '#ffffff'`, `'editor.lineHighlightBackground': '#f5f6f8'`, `'editorLineNumber.foreground': '#949ba8'`, `'editorLineNumber.activeForeground': '#4b5262'`, null token `'646b7a'`.

### 2.4 Global Header & Focal Login Screen (`ui/src/App.tsx`)
- **Single-Row Desktop Header**: Preserve `md:h-[52px]`, `data-testid="desktop-top-nav"`, 2-group right utility bar, and `ThemeSwitcher variant="menu"`. Upgrade active tab indicator to `.ui-nav-indicator` (keeping `bg-[var(--accent-fill)]` base class for static contract clarity and enhancing dark-mode glow via CSS).
- **Ambient Workspace Canvas**: Apply `.ui-ambient-stage` to `<main>` when on non-workbench overview pages (`activeTab === 'dashboard'` or `(activeTab === 'discover' && discoverSubView === 'hub')`).
- **Focal Login Screen**: Upgrade `.ui-login-backdrop` with architectural dot matrix + top radial azure spotlight in Dark Mode (and crisp subtle top glow on `#f5f6f8` in Light Mode). Wrap the login brand icon in a refined `.ui-brand-medallion` (luminous subtle azure border & dark halo), keep the existing form fields/error alert/language+theme footer intact, and let `.ui-btn-primary` deliver the sharp silver/charcoal sign-in CTA.

---

## 3. Section 2 — Dashboard Atmosphere & Discover Hub Two-Tier Redesign

### 3.1 Dashboard Atmosphere & Card Luminance
- **`ui/src/components/DashboardView.tsx`**:
  - Page header health dot adds status-matched glow class (`.ui-dot-glow-emerald` / `.ui-dot-glow-amber` / `.ui-dot-glow-rose`) in Dark Mode so live gateway status reads unmistakably at a glance.
  - Tier 1 Metric Strip (`data-testid="dashboard-metric-strip"`): Each of the 4 KPI slots gains subtle hover luminance (`hover:bg-[var(--bg-surface-hover)] transition-colors`), preserving exact responsive border structure (`border-b border-r border-[var(--border-subtle)] lg:border-b-0`, etc.). Availability bar in Slot 3 adopts luminous emerald gradient fill in Dark Mode (`dark:shadow-[0_0_8px_rgba(52,211,153,0.45)]`).
  - Tier 2 Telemetry Chart: Preserves 5-tier dynamic bucketing (`resolveDynamicBucketMinutes`), flicker-free stale-while-revalidate refresh, 2px stacked segment gaps, segmented Bezier latency spline, and pinned `DASHBOARD_MODEL_PALETTES`. Benefits automatically from upgraded `.ui-card` obsidian depth, `.ui-popover` tooltip specular sheen, and crisp `--chart-grid`.
- **`ui/src/components/dashboard/UpstreamNodesOverview.tsx`**:
  - Upgrade node cards to `ui-card p-4 sm:p-5 ui-card-interactive relative overflow-hidden` (preserving the exact `ui-card p-4 sm:p-5` class order checked by `tests/enterpriseUiPolish.test.ts`) with a subtle `1px` top edge status luminance line (`.ui-node-topline-healthy`, `.ui-node-topline-warning`, `.ui-node-topline-danger`) visible in Dark Mode, plus glowing live status dots. Disabled nodes retain `opacity-70 border-dashed` without muddy gray fills.
- **`ui/src/components/dashboard/ModelPerformanceMatrix.tsx`**:
  - Inherits recessed `--bg-surface-sub` table header (`#161920` Dark / `#f8f9fb` Light), crisp search focus ring, and smooth row hover feedback; preserves all existing table semantics and test contracts.

### 3.2 Discover Hub Two-Tier Architectural Layout (`ui/src/components/DiscoverHubView.tsx`)
- **Mobile (`md:hidden`)**: Preserve existing clean single-column WeChat-style launcher list and `discover-mobile-open-external-{id}` actions untouched.
- **Desktop (`hidden md:block space-y-7`)**:
  - Partition `visibleApps` cleanly into:
    - `builtinApps = visibleApps.filter((app) => app.type === 'builtin')`
    - `customApps = visibleApps.filter((app) => app.type !== 'builtin')`
  - Keep existing header controls (`data-testid="discover-manage-btn"` secondary + `data-testid="discover-add-app-btn"` primary monochrome CTA).
  - **Tier 1 — Built-in AI Workbenches (`data-testid="discover-builtin-section"`)**:
    - Rendered when `builtinApps.length > 0`.
    - Section heading (`内置 AI 工作台` / `Built-in AI Workbenches`) with subtle mono count label.
    - `grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5` of spacious **Spotlight Hero Cards** (`ui-card ui-card-interactive ui-spotlight-card` + `.ui-spotlight-azure` for `playground` / `.ui-spotlight-violet` for `agentGroupChat`), preserving `data-testid="discover-app-card-${app.id} custom-app-card-${app.name}"`:
      - Top row: `w-11 h-11 rounded-xl` tinted icon container (`resolveTintedTone(app.color).container`) + subtle category mono pill (`CORE WORKBENCH` / `MULTI-AGENT`).
      - Title (`text-base font-semibold`) + breathable description (`text-[13px] leading-relaxed`).
      - Quiet capability tag chips (`.ui-capability-chip`, localized via `zh.ts` & `en.ts`):
        - Playground: `Claude / Gemini 双协议`, `思维链展开`, `实时流式 SSE` (EN: `Dual Protocol`, `Thinking Trace`, `Live SSE Stream`)
        - Agent Roundtable: `多角色接力`, `并行审计`, `圆桌自动总结` (EN: `Multi-Role Relay`, `Parallel Audit`, `Auto Synthesis`)
      - Bottom launch bar (`立即进入工作台` / `开启圆桌讨论` + animated `ArrowUpRight`).
  - **Tier 2 — Custom & External Web Apps (`data-testid="discover-custom-section"`)**:
    - Section heading (`自定义与扩展应用` / `Custom & Extended Apps`) with mono count label.
    - When `customApps.length > 0`: renders `grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4` with crisp `ui-card ui-card-interactive` cards keeping `w-10 h-10 rounded-lg` tinted icon containers, clean hostname mono subtitle, and dual actions (`内嵌打开` + `data-testid="discover-open-external-${app.id}"`).
    - When `customApps.length === 0` (and `builtinApps.length > 0`): renders a sleek single-row horizontal invite strip (`ui-card px-5 py-4 flex items-center justify-between gap-4`, zero `border-dashed border-2`) explaining SSO/embedded web app integration with a compact secondary trigger calling `handleOpenAddCustomApp`.
  - Keep zero `<Sparkles` imports/usages in `DiscoverHubView.tsx`.

---

## 4. Section 3 — High-Frequency Workbench Depth Unification

### 4.1 Logs Inspector (`ui/src/components/LogsView.tsx`)
- **Split-Pane Depth**: Left master list container switches background to `bg-[var(--bg-sidebar)]` (`#0b0d11` Dark / `#fafbfc` Light) while the right detail inspector remains elevated on `bg-[var(--bg-surface)]` (`#101216` Dark / `#ffffff` Light). Neither pane uses `bg-[var(--bg-surface-sub)]` (preserving existing guardrail).
- **Luminous Selected Row Anchor**: Selected row indicator bar upgrades to `.ui-row-indicator` (`w-[2px] bg-[var(--accent-fill)]` with subtle dark cyan-blue glow).
- **Tabs, Metadata Ribbon & Empty State**: Detail subtabs (`请求数据 / 响应数据 / 对话视图`) automatically inherit the dark glowing underline from `.ui-tab-underline-active`. The single-line metadata ribbon (`ui-card-sub`) gets dark specular top-edge sheen, and the unselected right-pane empty state upgrades to a centered `.ui-brand-medallion` icon card + clear prompt copy.

### 4.2 System Configuration Modal (`ui/src/components/ConfigModal.tsx`)
- **Modal Shell**: Preserves outer neutral glass backdrop (`md:bg-zinc-950/35 md:dark:bg-black/60`) and upgrades modal panel to `.ui-modal-shell` (dark top rim highlight + elevated popover shadow).
- **Recessed Sidebar & Sleek Active Indicator**: Desktop vertical sidebar (`w-60`) switches from `bg-[var(--bg-surface-sub)]` to `bg-[var(--bg-sidebar)]`. Active nav button replaces the heavy solid-blue icon block with a crisp obsidian active surface (`bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)]`) + a `2.5px` left `.ui-row-indicator` vertical bar + refined tinted icon container.
- **Sticky Save Bar**: Save button uses `.ui-btn-primary` (monochrome high-contrast CTA) so save actions stand out cleanly from section badges.

### 4.3 Playground & Agent Roundtable (`PlaygroundView.tsx`, `AgentGroupChatView.tsx`)
- **Recessed Drawers vs Main Reading Stage**: Left history/template drawers and right Run Settings sidebar use `bg-[var(--bg-sidebar)]`, while the central chat transcript canvas uses `bg-[var(--bg-surface)]` on desktop.
- **Unified Atmospheric Zero-State**: Empty chat canvases adopt `.ui-ambient-stage` + `.ui-brand-medallion` icon framing so Playground and Roundtable share the exact visual signature of Login, Dashboard, and Discover Hub.
- **Primary Actions & Composer**: `New Chat` button and primary send/create actions adopt `.ui-btn-primary` (keeping stop/destructive actions in rose semantics). Bottom composer card adopts `.ui-composer-shell` for crisp focus glow and dark top-rim depth.

---

## 5. Verification, Contrast Invariants & Test Migration Plan

### 5.1 Intentional Test Migrations (Updating Old Token Snapshots)
Because this architectural redesign intentionally upgrades Light canvas (`#ffffff` → `#f5f6f8`), Dark canvas/surfaces (`#09090b`/`#121216`/`#18181d`/`#0d0d10` → `#07080a`/`#101216`/`#161920`/`#0b0d11`), and Monaco dark editor background (`#0d0d10` → `#0b0d11`), the following existing snapshot assertions will be updated to pin the new **Obsidian Azure** values:
- `tests/lightThemeTokens.test.ts`: Update expected Light & Dark CSS variable strings, `getBrowserChromeColor` / `getBrowserCanvasColor` hex expectations (`#101216`, `#ffffff`, `#07080a`, `#f5f6f8`), and `ui/index.html` anti-FOUC inline script `meta[name="theme-color"]` / `backgroundColor` dark-chrome assertions (`#121216` → `#101216`).
- `tests/enterpriseUiPolish.test.ts`: Update Task 1 CSS variable snapshot assertions (`--bg-canvas: #f5f6f8`, `--border-subtle: #e2e5eb`, `--shadow-card`, dark specular shadow) while preserving all structural & anti-regression checks (zero `var()/opacity`, no `bg-[var(--bg-surface-sub)]` regressions in Logs/Playground/Dashboard, two-tier tabs, Discover testids & zero `<Sparkles` / `border-dashed border-2`).
- `tests/themeColorSystem.test.ts`: Update Monaco dark background assertion (`#0d0d10` → `#0b0d11`, line highlight `#18181d` → `#161920`, light line highlight `#f5f5f5` → `#f5f6f8`).

### 5.2 New Automated Guardrails (`tests/obsidianAzureUi.test.ts`)
Add a dedicated test suite verifying:
1. **Programmatic WCAG 2.1 AA Contrast Matrix**: Compute relative luminance and assert `>= 4.5:1` for every Light and Dark foreground/background token pair (`--text-primary/secondary/muted`, `--accent-text`, `--cta-text` on `--cta-bg`, and all 4 `--status-*` text tokens on their surfaces).
2. **Design System Primitives**: Verify `--cta-bg`, `--cta-text`, `--bg-sidebar`, `.ui-ambient-stage`, `.ui-nav-indicator`, `.ui-spotlight-card`, `.ui-modal-shell`, `.ui-composer-shell`, and `prefers-reduced-motion` safety in `ui/src/index.css`.
3. **Anti-FOUC & Chrome Sync**: Verify `ui/index.html` inline script & `meta[name="theme-color"]` match `DARK_CHROME_COLOR` (`#101216`) and `LIGHT_CHROME_COLOR` (`#ffffff`).
4. **Discover Hub Two-Tier Architecture**: Verify `discover-builtin-section`, `discover-custom-section`, `.ui-spotlight-card`, capability chips, zero `<Sparkles`, and zero `border-dashed border-2`.
5. **Workbench Depth & Zero Color Violations**: Verify `--bg-sidebar` usage in `LogsView.tsx`, `ConfigModal.tsx`, `PlaygroundView.tsx`, `AgentGroupChatView.tsx`, and zero `slate-*` / bare `text-zinc-400` / unpaired pastel text / `var()/opacity` violations across all touched files.

### 5.3 Full Build & Suite Gate
Before completion:
- `npm run check` (TypeScript typecheck across Worker + UI, Prettier formatting, and full Vitest suite) must pass 100%.
- `npm run build` (UI Vite production bundle + Worker typecheck) must succeed with zero errors.
