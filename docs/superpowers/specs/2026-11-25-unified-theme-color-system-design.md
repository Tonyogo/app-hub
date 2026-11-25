# Unified UI Theme & Semantic Color System Design Spec

**Date:** 2026-11-25
**Scope:** Full-site unification of the `app-hub` SPA theme and color system — refactoring the CSS semantic token architecture to pure Obsidian/Zinc neutrals, upgrading to a 3-state theme engine (`system` / `light` / `dark`) with anti-FOUC bootstrap, calibrating Light/Dark WCAG AA contrast across all views, aligning dual-theme charts and Monaco/JsonTree syntax highlighting, introducing a legacy-compatible low-saturation Tinted tone resolver for Discover/Agent iconography, de-alerting `ThinkingBlock`, retiring the `:where(:root:not(.dark))` CSS patch layer, and adding automated contrast & static regression guardrails.

---

## 1. Problem Statement & Goals

### 1.1 Current Issues Identified in Codebase Audit
1. **Neutral Color Temperature Split (`Zinc` vs `Slate`)**: Token variables mostly use neutral Zinc, while `--bg-canvas: #f8fafc` (`ui/src/index.css:9`), `tailwind.config.js` shadows (`rgba(15, 23, 42, ...)`), `monacoTheme.ts` (`#020617` Slate 950), `ThinkingBlock.tsx` (`dark:bg-slate-950/70`), and 20+ components (`LogsView`, `PlaygroundView`, `ConfigModal`, `AgentGroupChatView`, `JsonTreeView`, `DashboardView` SVG grid/axis) remain cool-blue Slate.
2. **WCAG AA Contrast Failures (< 4.5:1)**:
   - Bare `text-zinc-400` on light surfaces (`#a1a1aa` on `#ffffff` = **2.56:1**) in `App.tsx`, `DashboardView.tsx`, and `ModelPerformanceMatrix.tsx` bypasses the `:where` patch (which only overrides `.text-slate-*`).
   - Dark mode `--text-muted: #71717a` renders at **3.90:1** on `#111114` and **3.67:1** on `#18181b`.
   - `modelHelpers.ts` uses `-500` shades on white (`amber-500`: **2.15:1**, `cyan-500`: **2.43:1**, `emerald-500`: **2.54:1**, `blue-500`: **3.68:1**).
   - Dark `--accent-primary: #6366f1` used as text on `#111114` measures **4.22:1** because fill and text accents are not separated.
3. **Fragile `:where(:root:not(.dark))` Patch & Missing Semantic Status Tokens**: A 50-line CSS override block attempts to invert dark-authored `text-*-300/400` classes in light mode, silently breaking on `hover:`, `-500`, `zinc-*`, and translucent pill combinations across 100+ sites. Meanwhile `index.css:379` references an undefined `--color-primary-500` variable.
4. **Weak Surface Elevation Separation**: Light `--bg-canvas` (`#f8fafc`) vs `--bg-surface` (`#ffffff`) has a **1.05:1** contrast ratio; dark `--bg-canvas` (`#09090b`) vs `--bg-surface` (`#111114`) is **1.06:1** with zero elevation cue, while `--bg-input` collapses to `#09090b`.
5. **High-Saturation Gradients & Semantic Color Collisions**: Discover cards, `CustomWebAppModal`, and `AgentGroupChat` render bright dual-color candy gradients (`from-orange-500 to-amber-600`, etc.) that clash with the restrained Obsidian aesthetic; `ThinkingBlock` uses full-surface Amber backgrounds, colliding with warning/4xx/high-latency semantics.
6. **Single-Theme Chart Palette**: `DASHBOARD_MODEL_PALETTE` uses one fixed hex array regardless of Light or Dark mode, and SVG grid/axis colors are hardcoded Slate.
7. **Theme Engine Gaps**: `ui/index.html` lacks a synchronous anti-FOUC bootstrap script (mismatching static `#111114` `theme-color` against `:root` light defaults); `ThemeContext` writes DOM side-effects during render and only exposes 2-state `dark | light` switching without a way to return to `system`.

### 1.2 Design Goals & Hard Constraints
- **Pure Visual/Theme Scope**: Zero layout restructuring, zero interactive flow regressions, zero mobile choreography breakage.
- **100% Backward Compatibility with Persisted Configs**: Existing `color` / `avatarColor` strings stored in Cloudflare KV (`runtime_config`) or `localStorage` (e.g. `'from-orange-500 to-amber-600'`) must render seamlessly via a pure tone mapping helper without mutating stored schemas.
- **WCAG AA Compliance Everywhere**: Text and badge foreground/background pairs ≥ **4.5:1** in both Light and Dark modes; chart series colors ≥ **3.0:1** against card surface.
- **Zero `:where(:root:not(.dark))` Patch**: Completely delete the light-mode CSS override patch after migrating all components to explicit tokens/pairs.
- **Strict TypeScript Hygiene**: Zero new `any` types (`AGENTS.md` Constraint 3).

---

## 2. Section 1 — Semantic CSS Token System & 3-State Theme Engine

### 2.1 Dual-Theme CSS Variables (`ui/src/index.css` & `ui/tailwind.config.js`)

Define 4 structured token groups under `:root` (Light) and `:root.dark, :root[data-theme='dark']` (Dark):

| Category | Variable | Light Value | Dark Value | Verified Contrast / Purpose |
| --- | --- | --- | --- | --- |
| **Surfaces** | `--bg-canvas` | `#f4f4f5` | `#09090b` | Pure neutral Zinc canvas; crisp lift under `#ffffff` cards |
| | `--bg-surface` | `#ffffff` | `#121216` | Primary card & global header surface |
| | `--bg-surface-sub` | `#f8f8fa` | `#18181d` | Nested sub-panels, table headers, secondary wells |
| | `--bg-input` | `#ffffff` | `#0d0d10` | Input field well; distinct from `#09090b` canvas |
| | `--bg-surface-hover` | `rgba(9, 9, 11, 0.04)` | `rgba(255, 255, 255, 0.05)` | Hover highlight |
| **Borders & Elevation** | `--border-subtle` | `#e4e4e7` | `rgba(255, 255, 255, 0.08)` | Hairline dividers & card borders |
| | `--border-hover` | `#d4d4d8` | `rgba(255, 255, 255, 0.16)` | Interactive hover borders |
| | `--border-input` | `#d4d4d8` | `rgba(255, 255, 255, 0.12)` | Form input borders |
| | `--shadow-card` | `0 1px 2px rgba(9, 9, 11, 0.05)` | `inset 0 1px 0 rgba(255, 255, 255, 0.04)` | Light elevation shadow / Dark top rim sheen |
| | `--shadow-sub` | `0 1px 2px rgba(9, 9, 11, 0.02)` | `none` | Sub-card shadow |
| | `--shadow-input` | `inset 0 1px 2px rgba(9, 9, 11, 0.02)` | `none` | Input subtle depth |
| | `--shadow-popover` | `0 12px 32px -4px rgba(9, 9, 11, 0.12), 0 4px 12px -2px rgba(9, 9, 11, 0.06)` | `0 20px 48px -12px rgba(0, 0, 0, 0.75)` | Floating popovers & modals |
| **Typography** | `--text-primary` | `#09090b` | `#fafafa` | 19.90:1 Light / 17.90:1 Dark on surface |
| | `--text-secondary` | `#52525b` | `#a1a1aa` | 7.73:1 Light / 7.29:1 Dark on surface |
| | `--text-muted` | `#63636e` | `#8b8b97` | 5.93:1 Light / 5.55:1 Dark on surface (≥ 5.25:1 on sub) |
| **Brand Accent** | `--accent-primary` | `#4f46e5` | `#5b5ef0` | Legacy alias kept in sync with `--accent-fill` |
| | `--accent-fill` | `#4f46e5` | `#5b5ef0` | Primary button fill (white text: 6.29:1 Light / 4.88:1 Dark) |
| | `--accent-hover` | `#4338ca` | `#6366f1` | Primary button hover fill |
| | `--accent-text` | `#4338ca` | `#818cf8` | Links, active text & icons (7.90:1 Light / 6.26:1 Dark) |
| | `--accent-soft-bg` | `rgba(79, 70, 229, 0.09)` | `rgba(99, 102, 241, 0.14)` | Selected rows & soft accent tags |
| | `--accent-soft-border` | `rgba(79, 70, 229, 0.24)` | `rgba(129, 140, 248, 0.28)` | Soft accent border |
| **Semantic Status** | `--status-success-text` | `#047857` | `#34d399` | Healthy / 2xx / Online (4.88:1 Light / 7.98:1 Dark on bg) |
| | `--status-success-bg` | `rgba(5, 150, 105, 0.09)` | `rgba(16, 185, 129, 0.14)` | Success pill fill |
| | `--status-success-border` | `rgba(5, 150, 105, 0.24)` | `rgba(52, 211, 153, 0.28)` | Success pill border |
| | `--status-warning-text` | `#b45309` | `#fbbf24` | Warning / 4xx / Degraded (4.58:1 Light / 8.84:1 Dark on bg) |
| | `--status-warning-bg` | `rgba(217, 119, 6, 0.08)` | `rgba(245, 158, 11, 0.14)` | Warning pill fill |
| | `--status-warning-border` | `rgba(217, 119, 6, 0.25)` | `rgba(251, 191, 36, 0.28)` | Warning pill border |
| | `--status-danger-text` | `#be123c` | `#fb7185` | Error / 5xx / Isolated (5.36:1 Light / 6.06:1 Dark on bg) |
| | `--status-danger-bg` | `rgba(225, 29, 72, 0.09)` | `rgba(244, 63, 94, 0.14)` | Danger pill fill |
| | `--status-danger-border` | `rgba(225, 29, 72, 0.24)` | `rgba(251, 113, 133, 0.28)` | Danger pill border |
| | `--status-info-text` | `#0369a1` | `#38bdf8` | Info / Probe / Gemini (5.24:1 Light / 7.19:1 Dark on bg) |
| | `--status-info-bg` | `rgba(2, 132, 199, 0.09)` | `rgba(14, 165, 233, 0.14)` | Info pill fill |
| | `--status-info-border` | `rgba(2, 132, 199, 0.24)` | `rgba(56, 189, 248, 0.28)` | Info pill border |
| **Code & Chart** | `--code-bg` | `#f8f8fa` | `#0d0d10` | Unified code blocks, JsonTree, Monaco, Thinking body |
| | `--code-text` | `#18181b` | `#e4e4e7` | Primary code ink |
| | `--chart-grid` | `#e4e4e7` | `rgba(255, 255, 255, 0.07)` | SVG chart dashed gridlines |
| | `--chart-axis` | `#63636e` | `#8b8b97` | SVG chart axis ticks |

**Additional CSS Layer Updates:**
- Replace `.streaming-cursor` background `var(--color-primary-500, #6366f1)` with `var(--accent-text)`.
- Update `.ui-btn-primary` to use `bg-[var(--accent-fill)] hover:bg-[var(--accent-hover)] text-white ...`.
- Add reusable semantic badge classes in `@layer components`:
  - `.ui-badge-success`, `.ui-badge-warning`, `.ui-badge-danger`, `.ui-badge-info`, `.ui-badge-accent`, `.ui-badge-neutral` (each wiring `color`, `background-color`, and `1px solid` border to its matching `--status-*` / `--accent-soft-*` / `--bg-surface-sub` tokens).
- Update `ui/tailwind.config.js` `boxShadow['2xs']` and `boxShadow['xs']` from Slate `rgba(15, 23, 42, ...)` to pure neutral `rgba(9, 9, 11, ...)`.
- Remove the entire `:where(:root:not(.dark))` block (`ui/src/index.css:115-166`) once all component migrations complete.

### 2.2 3-State Theme Engine & Anti-FOUC Bootstrap

#### Pure Helpers (`ui/src/theme/themeHelpers.ts`)
- Upgrade `ThemeMode`:
  ```ts
  export type ThemeMode = 'system' | 'light' | 'dark';
  export type ResolvedTheme = 'dark' | 'light';
  ```
- Update solid browser chrome & canvas constants to match new CSS tokens:
  - `DARK_CHROME_COLOR = '#121216'`
  - `LIGHT_CHROME_COLOR = '#ffffff'`
  - `DARK_CANVAS_COLOR = '#09090b'`
  - `LIGHT_CANVAS_COLOR = '#f4f4f5'`
- Add / update pure helper exports:
  - `getInitialThemeMode(storage?: MinimalStorageLike | null): ThemeMode` — returns saved `'system' | 'light' | 'dark'` from `THEME_STORAGE_KEY`, defaulting to `'system'` (ignoring legacy `gemini_proxy_theme`).
  - `resolveEffectiveTheme(mode: ThemeMode, systemTheme: ResolvedTheme): ResolvedTheme` — returns `mode === 'system' ? systemTheme : mode`.
  - `cycleThemeMode(current: ThemeMode): ThemeMode` — deterministic cycle `'system' -> 'light' -> 'dark' -> 'system'`.
  - `getInitialTheme(win?: MinimalWindowLike | null, storage?: MinimalStorageLike | null): ResolvedTheme` — preserved backward-compatible helper delegating to `resolveEffectiveTheme(getInitialThemeMode(storage), resolveSystemTheme(win))`.

#### React Context (`ui/src/theme/ThemeContext.tsx`)
- Maintain both `theme: ThemeMode` (initialized via `getInitialThemeMode()`) and `systemTheme: ResolvedTheme` (initialized via `resolveSystemTheme()`, kept live via `matchMedia('(prefers-color-scheme: dark)')` listener regardless of current `theme`).
- Compute `resolvedTheme = resolveEffectiveTheme(theme, systemTheme)`.
- Move `applyThemeToRootDocument(resolvedTheme)` out of the render body into `useLayoutEffect` so DOM/meta updates run synchronously before paint without render-phase side-effects.
- `setTheme(newTheme: ThemeMode)` persists `'system' | 'light' | 'dark'` to `localStorage`.
- `toggleTheme()` cycles `theme` via `cycleThemeMode(current)` and persists the new value.

#### Anti-FOUC Inline Bootstrap (`ui/index.html`)
- Keep `<meta name="color-scheme" content="light dark" />` and `<meta name="theme-color" content="#121216" />`.
- Insert a synchronous inline `<script>` inside `<head>` right after the `<meta>` tags that reads `localStorage.getItem('app_hub_theme_mode')` and `window.matchMedia('(prefers-color-scheme: dark)').matches`, resolves `'dark'` vs `'light'`, and immediately sets `documentElement.classList.toggle('dark', isDark)`, `data-theme`, `style.colorScheme`, `style.backgroundColor` (`#121216` / `#ffffff`), and `meta[name="theme-color"]` before first paint (wrapped in `try {} catch {}` for sandboxed/private browsers).

#### Theme Switcher UI (`ui/src/components/ThemeSwitcher.tsx` & `ui/src/App.tsx`)
- Uses existing i18n keys (`nav.themeSystem`, `nav.themeLight`, `nav.themeDark`, `nav.themeToggle`).
- Icons: `Monitor` (`system`), `Sun` (`light`), `Moon` (`dark`).
- `variant="header"` (Desktop top bar):
  - `h-8 w-8` trigger button (`data-testid="theme-switcher-trigger"`) displaying current mode icon.
  - Clicking toggles a compact `.ui-popover` menu (`role="menu"`, `data-testid="theme-switcher-menu"`) with 3 buttons (`data-testid="theme-option-system"`, `theme-option-light`, `theme-option-dark`), highlighting the active mode with `Check` and closing on selection, outside click, or `Escape`.
- `variant="login"` & `variant="sidebar"`: Cycles `system → light → dark` via `toggleTheme()` showing active mode icon + localized label.
- Mobile More Menu (`ui/src/App.tsx`): Shows active mode icon (`Monitor` / `Sun` / `Moon`) + localized label (`nav.themeSystem` / `nav.themeLight` / `nav.themeDark`) and invokes `toggleTheme()` in-place without closing the menu so mobile users can step through 3 states cleanly.

---

## 3. Section 2 — Dual-Theme Charts, Obsidian Monaco/JsonTree, Tinted Iconography & Model Badges

### 3.1 Dual-Theme Chart Palette (`ui/src/utils/chartHelpers.ts` & `ui/src/components/DashboardView.tsx`)
- Export theme-aware 7-color categorical palettes alongside backward-compatible `DASHBOARD_MODEL_PALETTE`:
  ```ts
  export const DASHBOARD_MODEL_PALETTES: Readonly<Record<'light' | 'dark', readonly string[]>> = {
    light: ['#4F46E5', '#0284C7', '#059669', '#D97706', '#7C3AED', '#0D9488', '#E11D48'],
    dark: ['#818CF8', '#38BDF8', '#34D399', '#FBBF24', '#A78BFA', '#2DD4BF', '#FB7185'],
  };

  export function getDashboardModelPalette(resolvedTheme: 'light' | 'dark'): readonly string[];
  ```
  - Every Light series color achieves ≥ **3.19:1** on `#ffffff`; every Dark series color achieves ≥ **6.26:1** on `#121216`.
- Extend `resolveStackedHoverMarker` with an optional 7th parameter `defaultMarkerColor: string = '#6366F1'` to preserve 100% compatibility with existing 6-argument calls while enabling `DashboardView` to pass `resolvedTheme === 'dark' ? '#818CF8' : '#4F46E5'`.
- Update `DashboardView.tsx` to read `resolvedTheme` via `useTheme()`, color chart series via `getDashboardModelPalette(resolvedTheme)`, replace SVG grid/axis `text-slate-200` / `fill-slate-500` with `stroke="var(--chart-grid)"` and `fill="var(--chart-axis)"`, and align area-chart SVG linearGradient stops with the active theme primary.

### 3.2 Monaco Editor & `JsonTreeView` Alignment (`ui/src/utils/monacoTheme.ts` & `ui/src/components/JsonTreeView.tsx`)
- Align `gemini-proxy-dark` to Obsidian `--code-bg`:
  - `editor.background`: `#0d0d10` (replaces Slate 950 `#020617`)
  - `editorGutter.background`: `#0d0d10`
  - `editor.lineHighlightBackground`: `#18181d`
  - `editorLineNumber.foreground`: `#52525b`
  - `editorLineNumber.activeForeground`: `#a1a1aa`
  - JSON token rules: key `a5b4fc` (indigo-300), string `34d399` (emerald-400), number `38bdf8` (sky-400), keyword `fbbf24` (amber-400), null `8b8b97` (muted).
- Align `gemini-proxy-light` to Light `--code-bg`:
  - `editor.background`: `#f8f8fa`
  - `editorGutter.background`: `#f8f8fa`
  - `editor.lineHighlightBackground`: `#f0f0f4`
  - `editorLineNumber.foreground`: `#a1a1aa`
  - `editorLineNumber.activeForeground`: `#52525b`
  - JSON token rules: key `4338ca` (indigo-700), string `047857` (emerald-700), number `0369a1` (sky-700), keyword `b45309` (amber-700), null `63636e` (muted).
- Update `JsonTreeView.tsx` to mirror the exact same syntax hue roles (`text-indigo-700 dark:text-indigo-300` keys, `text-emerald-700 dark:text-emerald-400` strings, `text-sky-700 dark:text-sky-400` numbers, `text-amber-700 dark:text-amber-400` booleans, `text-[var(--text-muted)]` nulls/punctuation) and replace `dark:hover:bg-slate-800/50` and `text-slate-*` with `hover:bg-[var(--bg-surface-hover)]` and `text-[var(--text-muted)]`.

### 3.3 Low-Saturation Tinted Icon Resolver (`ui/src/theme/toneHelpers.ts`)
- Create a pure, zero-dependency helper module `ui/src/theme/toneHelpers.ts`:
  ```ts
  export type TintedToneKey =
    | 'indigo'
    | 'blue'
    | 'cyan'
    | 'emerald'
    | 'teal'
    | 'amber'
    | 'violet'
    | 'rose';

  export interface TintedToneClasses {
    key: TintedToneKey;
    container: string;
    swatch: string;
    dot: string;
  }

  export function normalizeTintedToneKey(rawColor?: string): TintedToneKey;
  export function resolveTintedTone(rawColor?: string): TintedToneClasses;
  ```
- Maps all 12 legacy gradient presets (`from-orange-500 to-amber-600`, `from-emerald-500 to-teal-600`, `from-indigo-500 to-purple-600`, `from-blue-500 to-cyan-600`, `from-violet-500 to-fuchsia-600`, `from-rose-500 to-pink-600`, `from-teal-500 to-emerald-600`, `from-cyan-500 to-blue-600`, `from-blue-500 to-indigo-600`, `from-rose-500 to-red-600`, `from-amber-500 to-yellow-600`, `from-violet-500 to-purple-600`) and bare tone names onto restrained Tinted surface classes:
  - Formula: `bg-{hue}-500/10 dark:bg-{hue}-500/15 border border-{hue}-500/25 dark:border-{hue}-400/25 text-{hue}-700 dark:text-{hue}-300` (defaults to `indigo` for unknown/empty values).
- Stored KV / `localStorage` data schemas (`DiscoverAppItem.color`, `CustomWebAppItem.color`, `GroupAgentMember.avatarColor`) remain untouched for 100% backward compatibility.
- Update `DiscoverHubView.tsx` `Play` icon from `fill-white` to `fill-current` so it adopts the tinted foreground ink in both Light and Dark modes.

### 3.4 Model Family Badges (`ui/src/utils/modelHelpers.ts`)
- Upgrade `detectModelFamily` light-mode text classes from `-500` to `-700` (all ≥ **5.02:1** on `#ffffff`) and switch fallback `LLM` from `slate` to `zinc`:
  - `Gemini`: `bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/25`
  - `Claude`: `bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25`
  - `OpenAI`: `bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25`
  - `DeepSeek`: `bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border-cyan-500/25`
  - `Qwen`: `bg-violet-500/10 text-violet-700 dark:text-violet-400 border-violet-500/25`
  - `Llama`: `bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border-indigo-500/25`
  - `LLM`: `bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/25`

---

## 4. Section 3 — Full-Site Component Unification, Patch Retirement & Guardrails

### 4.1 Component Migration by Domain

1. **Shell, Navigation & Header Utilities** (`App.tsx`, `EffortSelector.tsx`, `HeaderModelUsage.tsx`, `HeaderNotifications.tsx`, `HeaderQuickTranslate.tsx`, `CustomSelect.tsx`, `ToastContext.tsx`):
   - Replace all bare `text-zinc-400` icons in `App.tsx` with `text-[var(--text-secondary)]` / `text-[var(--text-muted)]` and pair any `text-indigo-400` spinners with `text-[var(--accent-text)]`.
   - Migrate `HeaderModelUsage` node badges & rank badges, `HeaderNotifications`, `HeaderQuickTranslate`, `EffortSelector` dim bars/pills, `CustomSelect` option hovers, and `ToastContext` icons off `slate-*` and unpaired `-400` onto semantic tokens / `.ui-badge-*` / paired `-700 dark:-400`.

2. **Dashboard Views** (`DashboardView.tsx`, `UpstreamNodesOverview.tsx`, `ModelPerformanceMatrix.tsx`):
   - Replace bare `text-zinc-400 dark:text-zinc-500`, residual `slate-*`, and unpaired `text-{indigo,emerald,amber,rose}-400` with `var(--text-secondary)`, `var(--text-muted)`, `var(--accent-text)`, and `.ui-badge-{success,warning,danger}`.
   - Preserve all Phase 1 layout, de-badging, and structural test invariants.

3. **Logs, SSE & System Config** (`LogsView.tsx`, `SseStreamPreview.tsx`, `ConfigModal.tsx`, `ConversationView.tsx`):
   - `LogsView`: Migrate `2xx / 4xx / 5xx` filter pills, list status/latency/path badges, selected log item highlight (`bg-[var(--accent-soft-bg)] border-[var(--accent-soft-border)]`), and empty-state icons to `.ui-badge-*` and neutral Zinc tokens. Remove `bg-slate-800` and bare `text-*-300/400`.
   - `SseStreamPreview`: Replace all 11 unpaired `text-*-400` event badge styles with explicit high-contrast Light `-700` / Dark `-300/-400` pairs.
   - `ConfigModal`: Replace `from-indigo-600/30 to-purple-600/30` icon box with Tinted accent container (`bg-[var(--accent-soft-bg)] border-[var(--accent-soft-border)] text-[var(--accent-text)]`), eliminate all 31 unpaired `-300/-400` accents and `slate-*` text/borders.
   - Standardize modal backdrops across `ConfigModal`, `DiscoverConfigModal`, and `CustomWebAppModal` from cold Slate (`bg-slate-900/30 dark:bg-black/60`) to pure neutral Zinc (`bg-zinc-950/35 dark:bg-black/60`).

4. **Discover Hub, Playground & Agent Group Chat** (`DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, `CustomWebAppModal.tsx`, `PlaygroundView.tsx`, `AgentGroupChatView.tsx`, `chat/*`):
   - **De-Alert `ThinkingBlock.tsx`**:
     - Replace full-amber container, header, pills, and footer with neutral soft surface (`bg-[var(--bg-surface-sub)] border border-[var(--accent-soft-border)]`) + subtle accent header (`bg-[var(--accent-soft-bg)] text-[var(--accent-text)]`) and unified code body (`bg-[var(--code-bg)] text-[var(--text-secondary)]`, eliminating `dark:bg-slate-950/70`).
   - **Tinted Iconography**: Wire `resolveTintedTone()` into `DiscoverHubView` (desktop cards & mobile rows), `DiscoverConfigModal`, `CustomWebAppModal` (color selector swatches & preview), `AgentGroupChatView`, `GroupChatMessageItem`, and `ParallelAuditGroupCard`.
   - **Chat Sub-Components** (`PlaygroundView`, `PlaygroundTurnItem`, `MessageBubble`, `MarkdownContent`, `ToolCallCard`, `GroundingSourcesBlock`, `ChatPlusTray`):
     - Replace `bg-slate-900` floating marker tooltip in `PlaygroundView` with neutral `bg-zinc-900 dark:bg-zinc-100 text-zinc-50 dark:text-zinc-900`.
     - Replace `dark:text-slate-200/300`, `text-slate-400/500`, and all unpaired `text-*-300/400` in `AgentGroupChatView`, `GroupChatMessageItem`, `ParallelAuditGroupCard`, `MessageBubble`, `MarkdownContent`, `ToolCallCard`, `PlaygroundTurnItem`, and `GroundingSourcesBlock` with CSS variables or explicit Light/Dark pairs.

### 4.2 Complete Retirement of `:where(:root:not(.dark))`
- After all 4 domains are migrated, delete lines 115–166 (`:where(:root:not(.dark))`) from `ui/src/index.css`.

### 4.3 Verification & Automated Regression Guardrails
1. **Update `tests/lightThemeTokens.test.ts`**:
   - Assert the new Obsidian/Zinc Light & Dark surface, typography, accent, status, code, and chart CSS variables in `ui/src/index.css`.
   - Assert `:where(:root:not(.dark))` is removed and `.ui-badge-{success,warning,danger,info,accent,neutral}` classes exist.
   - Assert `bg-zinc-950/35` neutral modal backdrops across `ConfigModal`, `DiscoverConfigModal`, and `CustomWebAppModal`.
   - Assert 3-state `ThemeMode` (`getInitialThemeMode`, `resolveEffectiveTheme`, `cycleThemeMode`), anti-FOUC inline `<script>` in `ui/index.html`, `useLayoutEffect` in `ThemeContext.tsx`, and updated `#121216` / `#f4f4f5` chrome/canvas hex constants.
2. **Create `tests/themeColorSystem.test.ts`**:
   - Unit-test `toneHelpers.ts` across all 12 legacy gradient presets, bare hue names, and fallback behavior.
   - Unit-test `getDashboardModelPalette('light' | 'dark')` and `resolveStackedHoverMarker` custom `defaultMarkerColor` + default backward compatibility.
   - **Programmatic WCAG Contrast Tests**: Parse Light and Dark CSS variables directly from `ui/src/index.css` (and hex arrays from `chartHelpers.ts` & `monacoTheme.ts`), computing alpha-blended WCAG 2.1 contrast ratios to assert ≥ **4.5:1** for all text/accent/status pairs and ≥ **3.0:1** for all chart series colors.
   - **Whole-UI Static Regression Guard**: Scan all `ui/src/**/*.tsx` and `ui/src/utils/monacoTheme.ts` to assert:
     - Zero occurrences of `:where(:root:not(.dark))` or `--color-primary-500` in `ui/src/index.css`.
     - Zero occurrences of `#020617` or `#0f172a` in `ui/src/utils/monacoTheme.ts`.
     - Zero bare `text-zinc-400` without a light/dark override on the same element.
     - Zero unprefixed `bg-slate-800` / `bg-slate-900` / `bg-slate-950` in UI components.
     - Zero unpaired dark-authored pastel text classes (`text-{indigo,emerald,amber,rose,blue,purple,cyan,fuchsia}-{300,400}` without a companion `dark:text-` class or `hover:` paired light shade).
3. **Full Verification Pipeline**: `npm run check` (`typecheck` + `format:check` + `vitest`) and `npm run build` must pass with zero warnings or errors.
