# App Hub UI Redesign — Phase 1: Obsidian Precision Design System, Top-Nav Desktop Shell, Login & Dashboard

**Date:** 2026-11-24
**Scope:** Phase 1 of a multi-phase SPA visual overhaul (`ui/`).
**Future Phases (Out of Scope for Phase 1):**
- Phase 2: `LogsView` + `ConfigModal` + `DiscoverConfigModal` / `CustomWebAppModal`
- Phase 3: `DiscoverHubView` + `PlaygroundView` + `AgentGroupChatView` + chat subcomponents

---

## 1. Intent, Goals & Constraints

### 1.1 Problem Statement
The current App Hub SPA suffers from:
1. **Dated "AI template" visual noise**: pervasive `indigo → purple` button gradients, glowing outer box-shadows (`glow-*`, `shadow-[0_0_20px...]`), ambient purple blur orbs on login, and excessive `animate-ping`/`animate-pulse` dots across sidebar, header, and KPI cards.
2. **Flat dark elevation & inconsistent light contrast**: Dark mode surfaces (`#090a0f`, `#0c0e14`, `#10121a`) lack clear luminance separation; desktop copy relies heavily on 12px (`text-xs`) and 9px–10px micro-badges.
3. **Overloaded & redundant chrome**: A 240px desktop sidebar hosts only 3 primary links while stacking 6 footer utility rows, and the 56px top bar packs 9 control groups — duplicating online status (3 locations), GitHub link (2 locations), and view titles (2 locations). Meanwhile, nested workspaces (`LogsView`, `PlaygroundView`, `AgentGroupChatView`) lose horizontal width to the outer sidebar.
4. **Badge-heavy dashboard & stacked-chart hover defect**: KPI cards, upstream node cards, and the model matrix over-index on bordered colored pills and emojis (`⚡`). In `DashboardView`, volume stacked-bar hover renders dots at unstacked per-model heights (`getYVolume(count)`) rather than the true stacked column top.

### 1.2 Agreed Design Direction & Scope
- **Visual Direction:** **Obsidian Precision** (Linear / Vercel aesthetic) — crisp neutral Zinc/Slate surfaces, hairline 1px borders, restrained Indigo (`#4f46e5` / `#6366f1`) primary accent, zero purple gradients, zero neon glow shadows, zero redundant blinking dots.
- **Desktop App Shell:** **Single-row Top Navigation Bar (`52px`)** replacing the desktop left sidebar (`<aside>`), freeing `240px` of workspace width for Dashboard, Logs, Playground, and Agent Roundtable.
- **Mobile App Shell (`< md`):** **Strictly preserve existing layout and interaction choreography** (mobile top bar with logo / secondary-view back button + conditional `EffortSelector` + utility icons + More menu, bottom 3-tab navigation bar, immersive mobile chat header/nav hiding, `visualViewport` keyboard offset guards, popstate back navigation) while applying Obsidian Precision tokens and removing glow noise.
- **Preserved Functionality & Contracts:** Every existing action, keyboard shortcut (`⌘1`–`⌘3`, `Esc`), SSE live notification stream, theme/SSO sync with `EmbeddedWebView`, `data-testid` hooks, and i18n keys (`zh`/`en`) must remain intact.

---

## 2. Architecture & Visual Token Foundation

### 2.1 Color & Surface Tokens (`ui/src/index.css`, `ui/src/theme/themeHelpers.ts`, `ui/index.html`)

Define a clear 4-tier surface hierarchy in both themes with unmistakable luminance separation:

| Token | Light Mode (`:root`) | Dark Mode (`:root.dark`, `[data-theme='dark']`) | Purpose |
| --- | --- | --- | --- |
| `--bg-canvas` | `#f8fafc` | `#09090b` | Outer application canvas |
| `--bg-surface` | `#ffffff` | `#111114` | Primary cards, top bar, modals, popovers |
| `--bg-surface-sub` | `#f4f4f5` | `#18181b` | Recessed controls, segmented tracks, table footers, subtle tags |
| `--bg-input` | `#ffffff` | `#09090b` | Form inputs and filter boxes |
| `--bg-surface-hover` | `rgba(9, 9, 11, 0.04)` | `rgba(255, 255, 255, 0.05)` | Subtle interactive hover fill |
| `--border-subtle` | `#e4e4e7` | `rgba(255, 255, 255, 0.09)` | Default hairline 1px card & divider border |
| `--border-hover` | `#d4d4d8` | `rgba(255, 255, 255, 0.16)` | Interactive hover border |
| `--border-input` | `#d4d4d8` | `rgba(255, 255, 255, 0.12)` | Input field border |
| `--text-primary` | `#09090b` | `#fafafa` | Primary headings, metrics, active nav |
| `--text-secondary` | `#52525b` | `#a1a1aa` | Body labels, table headers, secondary controls |
| `--text-muted` | `#71717a` | `#71717a` | Timestamps, URLs, inactive icons, placeholders |
| `--accent-primary` | `#4f46e5` | `#6366f1` | Primary CTA, active rings, key highlights |
| `--accent-hover` | `#4338ca` | `#818cf8` | Primary CTA hover |
| `--code-bg` | `#f4f4f5` | `#09090b` | Code and monospace value blocks |
| `--code-text` | `#18181b` | `#e4e4e7` | Code text |

**Shadow & Elevation Tokens:**
- Light mode uses whisper-quiet hairline depth (`--shadow-card: 0 1px 2px rgba(9, 9, 11, 0.04)`), `--shadow-popover: 0 12px 32px -8px rgba(9, 9, 11, 0.14), 0 4px 10px -2px rgba(9, 9, 11, 0.06)`.
- Dark mode relies on surface luminance + 1px borders (`--shadow-card: none`, `--shadow-sub: none`, `--shadow-input: none`, `--shadow-popover: 0 20px 48px -12px rgba(0, 0, 0, 0.75)`).
- Browser chrome sync constants in `ui/src/theme/themeHelpers.ts` and `ui/index.html`:
  - `DARK_CHROME_COLOR = '#111114'` (matches top bar & mobile nav surface)
  - `DARK_CANVAS_COLOR = '#09090b'`
  - `LIGHT_CHROME_COLOR = '#ffffff'`
  - `LIGHT_CANVAS_COLOR = '#f8fafc'`
  - `<meta name="theme-color" content="#111114" />` in `ui/index.html`.

### 2.2 Typography & Component Primitives (`ui/src/index.css`, `ui/tailwind.config.js`)
- **Font Stack:** Configure crisp system sans-serif stack (`Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`) and refined monospace (`"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`) in `ui/tailwind.config.js`. Apply `tabular-nums` on numeric displays.
- **Scale Guidelines (Phase 1 views):**
  - Page section headings: `16px–18px` (`text-base sm:text-lg font-semibold tracking-tight`)
  - Hero KPI figures: `24px` (`text-xl sm:text-2xl font-semibold tabular-nums tracking-tight`)
  - Primary navigation, controls & table body: `13px` (`text-[13px]`)
  - Secondary labels, metadata & monospace tags: `12px` (`text-xs`) — avoid `9px` micro-text in Phase 1 surfaces.
- **Component Utility Classes (`@layer components` in `ui/src/index.css`):**
  - `.ui-card`: `rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]` with `var(--shadow-card)` (no heavy drop shadows).
  - `.ui-card-sub`: `rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-primary)]`.
  - `.ui-popover`: `rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-xl text-[var(--text-primary)]` with `var(--shadow-popover)`.
  - `.ui-tab-container`: `inline-flex items-center p-0.5 bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-lg`.
  - `.ui-tab-pill`: `px-2.5 py-1 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors`.
  - `.ui-tab-pill-active`: Crisp neutral elevated pill (`!bg-[var(--bg-surface)] !text-[var(--text-primary)] dark:!bg-zinc-800 shadow-2xs ring-1 ring-black/[0.06] dark:ring-white/[0.08] font-semibold`) instead of glowing bright-indigo pills everywhere.
  - `.ui-btn-primary`: Solid restrained Indigo (`bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-medium text-[13px] transition-colors active:scale-[0.98]`), zero purple gradient, zero neon shadow.
  - `.ui-btn-secondary`: Neutral hairline button (`bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-[13px] font-medium transition-colors`).
  - `.ui-btn-ghost`: Compact icon button (`p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors`).
  - `.ui-input`: Keep `text-base md:text-xs` and mobile `@media screen and (max-width: 767px) { input, textarea, select { font-size: 16px !important; } }` guard to prevent iOS WebKit focus zoom and preserve existing viewport tests.
- **Zero-Specificity Light Compatibility Layer:** Retain `:where(:root:not(.dark))` color calibration block in `ui/src/index.css` so Phase 2/3 pages not yet refactored remain high-contrast in Light Mode.
- **Mobile Viewport & Chat Primitives:** Retain all `.app-shell-viewport`, `.chat-header-safe-top`, `.composer-safe-bottom`, `html[data-keyboard-open='true']`, `.chat-bubble-enter`, `.chat-typing-dots`, `.streaming-cursor`, `.mobile-drawer-*`, and `prefers-reduced-motion` rules untouched.

---

## 3. Global App Shell & Login Redesign

### 3.1 Desktop Single-Row Top Navigation Bar (`ui/src/App.tsx`)
Replace the desktop `<aside>` sidebar (and unused `isSidebarCollapsed` desktop layout offset) with a unified **52px (`md:h-[52px]`) sticky top bar** (`bg-[var(--bg-surface)]/95 backdrop-blur-md border-b border-[var(--border-subtle)]`):

- **Left Zone (Brand + Primary Navigation + Sub-view Context):**
  1. Brand lockup: `favicon.svg` (`w-6 h-6`, drop glow shadow) + `App Hub` (`text-sm font-semibold tracking-tight`). Clicking brand navigates to `dashboard`.
  2. Vertical hairline divider (`h-4 w-px bg-[var(--border-subtle)]`).
  3. Primary horizontal tabs (`NAV_ITEMS`: 仪表盘 / 请求日志 / 发现):
     - Active tab: subtle surface fill `bg-zinc-100 dark:bg-white/[0.08] text-[var(--text-primary)] font-semibold` (no glow, no gradient, no left bar).
     - Inactive tab: `text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]`.
     - Tooltip shows keyboard shortcut (`⌘1`, `⌘2`, `⌘3`), keeping the horizontal bar uncluttered.
  4. Contextual Sub-View Breadcrumb (only when `activeTab === 'discover' && discoverSubView !== 'hub'`):
     - Shows hairline `/` separator + clickable sub-view title or compact back button to Discover Hub (`AI 对话工作台` / `Agent 圆桌` / `<Embedded App Name>`).
- **Right Zone — Standard Views (3 Cleanly Separated Groups):**
  1. **Context Group:**
     - `EffortSelector`: Refined compact trigger (`h-8`, hairline border, clean 3-bar signal icon + current tier label). Popover uses clean neutral active state (`bg-[var(--bg-surface-sub)]`) instead of heavy indigo wash.
     - `HeaderModelUsage`: Compact trigger pill on all breakpoints (`h-8`, `BarChart3` icon + today's compact call total e.g. `今日 1,240`, while keeping `formatCompactModelLabel` inside the button `title` attribute and popover). Clicking opens the existing full Top-3 model & per-node breakdown popover (`data-testid="header-model-usage-popover"`). Removes the wide inline 3-model string from the top bar so header width never overflows.
  2. **Quick Tools Group** (separated by hairline divider, uniform `h-8` ghost buttons):
     - `HeaderQuickTranslate`: Clean icon + compact label/tooltip trigger; popover refined to Obsidian Precision surfaces.
     - `HeaderNotifications`: Clean bell ghost icon button (`h-8 w-8`) with crisp red unread badge; popover uses clean zinc dividers.
     - `Refresh` button: `h-8 w-8` ghost icon button with spin feedback.
  3. **System Group** (separated by hairline divider):
     - `Settings` button: `h-8 w-8` ghost icon button opening `ConfigModal`.
     - `ThemeSwitcher` (`variant="header"`): `h-8 w-8` ghost icon button toggling Light/Dark.
     - **Desktop Account / Utility Menu (`⋯` button)**: Opens a clean `ui-popover` (`w-52`) containing:
       - Live Gateway Health row (static solid colored dot + `systemStatusUI.label` — zero `animate-ping`)
       - Language switch (`English (EN)` / `中文 (ZH)`)
       - GitHub repository external link (single occurrence, no duplication)
       - Divider + Logout action (`text-rose-500`)
- **Right Zone — Embedded Web View (`discoverSubView === 'embeddedWeb'`):**
  - Retains desktop-only embedded actions (`data-testid="embed-refresh-btn"`, `embed-open-external-btn`, `embed-fullscreen-btn`, `embed-edit-btn` with `hidden md:inline-flex`) styled as matching `h-8 w-8` ghost icon buttons, separated cleanly from `HeaderModelUsage`, `HeaderQuickTranslate`, `HeaderNotifications`, and the utility menu.
  - When `isEmbeddedFullscreen` is active on desktop, the top bar remains clean (`md:pl-0` is naturally eliminated since the desktop sidebar no longer exists, and `<main>` switches to `p-0` full-height mode).
- **Workspace Container (`<main>`):**
  - Because the left sidebar is gone on desktop, `<main>` owns 100% viewport width (`px-4 sm:px-6 lg:px-8 py-5` for scrolling pages like Dashboard & Discover; compact padding for full-height workbenches like Logs/Playground/GroupChat). Dashboard & Discover cap content at `max-w-[1280px] mx-auto` for balanced wide-screen line lengths.

### 3.2 Mobile App Shell (`< md`) — Preserved Structure, Upgraded Skin
- Retain all mobile structural logic in `ui/src/App.tsx`:
  - Root container: `fixed left-0 right-0 flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] antialiased app-shell-viewport overflow-hidden` (Wait: changing outer root from `flex` to `flex flex-col` is cleaner without desktop `<aside>` while preserving `fixed left-0 right-0` and `app-shell-viewport`!).
  - Mobile top bar (`h-12`): hides automatically when `isMobileImmersiveChat` (`isMobileImmersiveChat ? 'hidden md:flex' : 'flex'`).
    - Left: Secondary view Back button (`data-testid="embed-back-btn"`) + title + conditional `<EffortSelector>` (`mobileShellState.showEffortSelectorOnMobile`), OR primary Logo + active tab title + `<EffortSelector>`.
    - Right: `HeaderModelUsage`, `HeaderQuickTranslate`, `HeaderNotifications`, primary mobile Refresh & Settings buttons, and mobile More menu (`data-testid="mobile-more-menu-trigger"` with all `mobile-more-embed-*` actions intact).
  - Mobile bottom navigation bar (`mobileShellState.showBottomNav`): Keep 3 tabs (`仪表盘`, `请求日志`, `发现`), remove indigo glow shadow (`shadow-[0_0_12px...]`) and bouncing scale; use crisp active icon/text color (`text-indigo-600 dark:text-indigo-400`) and subtle `bg-indigo-500/10` pill behind the active icon.

### 3.3 Login & Loading Screens (`ui/src/App.tsx`)
- **Loading Screen:** Remove blurred glowing halo and `animate-ping` dot; render clean centered logo mark + crisp spinner ring + quiet `text-xs text-[var(--text-secondary)]` status text.
- **Authentication Screen:**
  - Replace blurred purple/blue radial orbs with a subtle architectural dot grid (`radial-gradient` dots at ~6% opacity) over `--bg-canvas`.
  - Centered `max-w-[380px]` `.ui-card` (`p-7`) with left-aligned or clean centered header (`favicon.svg`, `App Hub 控制台`, concise subtitle — no `v1.0` neon pill).
  - Clean password input (`.ui-input`) + solid `.ui-btn-primary` submit button (`bg-indigo-600 hover:bg-indigo-500`, zero gradient/glow).
  - Error banner: clean solid rose dot (no `animate-ping`) with high-contrast rose tint border/text.
  - Footer row: Language toggle, `ThemeSwitcher` (`variant="login"`), GitHub link, plus quiet `ADMIN_SECRET_KEY` helper note.

---

## 4. Dashboard Redesign (`DashboardView`, `UpstreamNodesOverview`, `ModelPerformanceMatrix`)

### 4.1 Vertical Information Flow (`ui/src/components/DashboardView.tsx`)
Reorganize the Dashboard into a clear top-to-bottom analytical hierarchy:
1. **Control Strip:** Left shows `运行概览` heading + quiet inline static health summary (`● 2/2 节点正常` or degraded/down status, zero `v1.0.0` badge, zero blinking dot); right shows clean segmented time-range control (`今日 | 6H | 12H | 24H | 48H` using `.ui-tab-container` without uppercase `TIME RANGE` prefix clutter).
2. **Tier 1 — 4 KPI Summary Cards (`grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4`):**
   - Uniform `.ui-card p-4 sm:p-5` structure, no colored icon tile boxes, no `TODAY` / `EXCELLENT` / `HEALTHY (...)` loud pill tags, no `animate-ping`:
     - **Card 1 (Gateway Status):** Label + muted `Server` icon; Hero solid 8px status dot + status text (`在线` / `部分降级` / `服务异常` / `无活跃节点`); Footer `运行 <uptime>` on left + `healthyCount/total` (or subtle spinning probe icon while probing) on right.
     - **Card 2 (Total Requests):** Label + muted `Zap` icon; Hero `totalLogsCount.toLocaleString()`; Footer `平均吞吐` + `formatThroughput(...)` in `font-mono`.
     - **Card 3 (Average Latency):** Label + muted `Clock` icon; Hero `{avgLatency}` + muted `ms` unit; Footer `超时上限 {limit}ms` on left + quiet colored text status (`极速` / `正常` / `较慢`, no bordered box) on right.
     - **Card 4 (Service Availability):** Label + muted `CheckCircle2`/`AlertCircle` icon; Hero `{availabilityRate}%`; Slim `3px` availability bar (`bg-rose-500/20` track, `bg-emerald-500` fill); Footer `成功 {n}` · `异常 {m}` (rose text only when `m > 0`).
3. **Tier 2 — Interactive APM Traffic & Latency Chart (Promoted Above Nodes & Matrix):**
   - `.ui-card p-4 sm:p-5` with clean toolbar:
     - Left: Segmented switcher (`请求量` | `响应延迟`) + quiet divider + concise metric summary (`总计 X 次` or `平均 Y ms`).
     - Right: Inline flat legend buttons (8px color dot + truncated base model name — no rounded-full pill borders or purple focus rings!). Hovering or clicking any model legend focuses that model in **both** Volume and Latency modes, dimming other series to `opacity: 0.22`. Clicking again (or pressing a clean `重置` link) clears focus.
   - **Curated 7-Color Categorical Palette** (harmonized for `#111114` dark and `#ffffff` light, no hot pink/neon glare):
     `['#6366F1', '#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#14B8A6', '#F43F5E']`
   - **Stacked Volume Chart Hover Fix:**
     - Remove the broken loop that drew floating circles at `getYVolume(count)` for each model on top of stacked bars.
     - Instead, on hover (`hoveredIndex !== null`), render:
       1. A soft column highlight band behind the hovered bar;
       2. A single crisp marker dot positioned at the **true top of the stacked bar**:
          - If `focusedModel` is set and has a segment in that bucket, anchor the marker at that segment's `y` (top edge of the focused segment) using that model's color;
          - Otherwise anchor at `segments[segments.length - 1].y` (true stacked top, or `getYVolume(p.total)` when unsegmented) using crisp primary ink + surface stroke (`r="4"`, no `animate-pulse`).
     - In Latency mode, render crisp hover markers (`r="4"`, `r="5"` when focused, no `animate-pulse`) on the active polyline points, and tone down overall average spline to subtle neutral dashed hairline (`stroke="var(--text-muted)" strokeOpacity="0.45"`).
   - **Hover Tooltip:** `.ui-popover` with crisp header (`time` + total/avg), tabular numbers, and subtle focus highlight matching the chart color.
4. **Tier 3 — Upstream Nodes Overview (`ui/src/components/dashboard/UpstreamNodesOverview.tsx`):**
   - Section header: Quiet title `上游节点` + muted count on left; subtle `重新探测` ghost button + `系统配置` link on right.
   - 2-column `.ui-card` grid (`grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4`):
     - Row 1: Solid 7px status dot + Node Name (`text-sm font-semibold`) + inline plain-text metadata (`Proxy · 权重 3` using responsive `sm:hidden` short mode keys `config.modeProxyShort`/`config.modeDirectShort` and `hidden sm:inline` full labels to preserve mobile contract) — eliminating separate bordered weight & mode pill boxes. Right side holds the clickable probe status/RTT pill (removing the `⚡` emoji and replacing with crisp Lucide icon + `{latencyMs}ms`, while keeping all `dashboard.*Short` mobile strings) + unified Indigo toggle switch (`bg-indigo-600` when enabled, replacing inconsistent `bg-blue-600`).
     - Row 2: Monospace URL (`text-xs text-[var(--text-muted)] truncate`).
     - Row 3 (hairline top border): Key pool count (`KeyRound` + text) on left, average latency (`tabular-nums`) on right.
5. **Tier 4 — Model Performance Matrix (`ui/src/components/dashboard/ModelPerformanceMatrix.tsx`):**
   - Header: Clean `模型性能矩阵` title + subtle count text (`N 个模型`) on left (drop icon box & bordered pill), compact search input (`.ui-input`) on right.
   - Desktop Table:
     - Clean header row (`border-b border-[var(--border-subtle)]`, `bg-transparent`, `text-[11px] font-medium text-[var(--text-muted)]`).
     - Row cells:
       - **Model:** Plain tabular rank index (`1`, `2`, `3` in `text-[var(--text-muted)]`, drop bordered rank square) + 8px solid color dot (drop `boxShadow` glow) + Model name (`text-[13px] font-mono font-medium`) + subtle muted family label (`text-[11px] text-[var(--text-muted)]`, drop bordered family badge) + hover copy button.
       - **Total Requests:** Crisp `font-mono font-semibold text-[var(--text-primary)] tabular-nums`.
       - **Upstream Nodes:** Minimal flat node capsules (`bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)]`, solid 6px status dot without glow shadow or `animate-pulse`, node name + tabular count). Preserves hover/click floating detail popover (`activeTooltip`).
       - **Traffic Share:** Right-aligned percentage + clean `4px` flat progress bar (`bg-zinc-200 dark:bg-zinc-800` track, flat series fill, zero outer border/padding/glow).
       - **Average Latency:** Single crisp row with colored 6px status dot + `~{ms}ms` (`tabular-nums`) + subtle muted tier label (drop bordered latency pill and redundant second micro progress bar).
       - **Throughput:** Right-aligned `font-mono text-[var(--text-secondary)] tabular-nums`.
   - Mobile Cards (`md:hidden`): Maintain full information density with the same de-badged Obsidian Precision styling.
   - **Footer Insights Strip:** Replace 3 nested bordered mini-cards with a single horizontal hairline-separated 3-column summary bar (`border-t border-[var(--border-subtle)] pt-3.5 grid-cols-1 sm:grid-cols-3 sm:divide-x sm:divide-[var(--border-subtle)]`), displaying `主力模型`, `最快响应`, and `系统总吞吐` cleanly in one scan.

---

## 5. Files Modified & Contract Compatibility

### 5.1 Production Files (Phase 1)
- `ui/index.html` — update `theme-color` meta tag to `#111114`.
- `ui/tailwind.config.js` — add crisp `sans` & `mono` font family stacks.
- `ui/src/index.css` — Obsidian Precision tokens, refined `.ui-*` component classes, removal of glowing/gradient defaults, preservation of light compatibility layer & mobile viewport/chat CSS.
- `ui/src/theme/themeHelpers.ts` — align `DARK_CHROME_COLOR` (`#111114`), `DARK_CANVAS_COLOR` (`#09090b`), `LIGHT_CANVAS_COLOR` (`#f8fafc`).
- `ui/src/components/ThemeSwitcher.tsx` — update `header` & `login` button variants to ghost/hairline Obsidian styling.
- `ui/src/App.tsx` — desktop single-row 52px Top Navigation Bar + utility popover; preserved mobile shell with updated skin; redesigned Login & Loading views.
- `ui/src/components/EffortSelector.tsx` — crisp trigger pill & neutral Obsidian popover.
- `ui/src/components/HeaderModelUsage.tsx` — compact header trigger pill + Obsidian popover cards (retaining all `data-testid`, `formatCompactModelLabel`, and node status styling contracts).
- `ui/src/components/HeaderQuickTranslate.tsx` — align trigger & popover surfaces to Obsidian tokens (preserving `text-base md:text-xs` on source textarea).
- `ui/src/components/HeaderNotifications.tsx` — align trigger & popover surfaces to Obsidian tokens.
- `ui/src/components/DashboardView.tsx` — reordered tiers (KPI → Chart → Nodes → Matrix), de-badged KPI cards, curated 7-color palette, fixed stacked-bar hover top marker, dual-mode legend focus.
- `ui/src/components/dashboard/UpstreamNodesOverview.tsx` — de-badged header metadata, emoji-free probe pill, unified Indigo toggle (preserving mobile short i18n labels).
- `ui/src/components/dashboard/ModelPerformanceMatrix.tsx` — clean Linear-style table, flat progress bar, dot-based latency indicator, flat node capsules, unified horizontal insights strip.

### 5.2 Test Updates & Verification
- **`tests/lightThemeTokens.test.ts`:** Update exact token hex assertions (`#f8fafc`, `#ffffff`, `#f4f4f5`, `#09090b`, `#111114`, `#d4d4d8`) and the desktop active nav assertion (from old sidebar `bg-indigo-50/90 dark:bg-transparent dark:bg-gradient-to-r` to the new Obsidian top-nav active style), while preserving every contrast calibration, modal backdrop, embedded theme/SSO, and `meta[name="theme-color"]` guarantee.
- **Unmodified Test Suites That Must Pass Verbatim:**
  - `tests/mobileViewportHelper.test.ts` (verifies mobile layout preservation, viewport guards, `.ui-input` 16px guard, `UpstreamNodesOverview` compact mobile labels, embedded mobile controls).
  - `tests/modelHelpers.test.ts` (verifies `HeaderModelUsage` API/rendering invariants and `formatThroughput`).
  - `tests/toastHelpers.test.ts`, `tests/mappingHelpers.test.ts`, `tests/discoverAppsStorage.test.ts`, `tests/playgroundChatHelper.test.ts`, `tests/upstreamNodeHelpers.test.ts`, and all backend Worker tests.
- **Verification Commands:**
  - `npm run check` (`typecheck` + `format:check` + `vitest`)
  - `npm run build` (full Vite + TS SPA production bundle)
  - Real browser check across Desktop Dark, Desktop Light, and Mobile (`390×844`) viewports verifying Login, Top Nav, Dashboard KPIs, Chart hover/focus, Nodes, and Matrix.
