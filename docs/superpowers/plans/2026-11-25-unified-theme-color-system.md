# Unified UI Theme & Semantic Color System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify the entire `app-hub` SPA onto one WCAG AA-compliant Obsidian/Zinc semantic color system with 3-state (`system` / `light` / `dark`) anti-FOUC theming, dual-theme charts and Monaco/JsonTree syntax highlighting, legacy-compatible Tinted iconography, de-alerted `ThinkingBlock`, complete removal of `:where(:root:not(.dark))`, and automated contrast/static regression guardrails.

**Architecture:** Build upward in 6 green-at-every-commit tasks: first establish semantic CSS variables, badge primitives, and the 3-state anti-FOUC theme engine; second create pure visual helpers (`toneHelpers`, dual-theme `chartHelpers`, Obsidian `monacoTheme`/`JsonTreeView`, WCAG `modelHelpers`); third through fifth migrate all UI components across Shell/Dashboard, Logs/SSE/Config, and Discover/Playground/AgentGroupChat; sixth delete the `:where(:root:not(.dark))` patch and lock everything in with programmatic WCAG contrast verification and whole-`ui/src` static regression tests.

**Tech Stack:** React 18, TypeScript (strict, zero new `any`), Tailwind CSS (`darkMode: 'class'`), CSS Custom Properties, Vitest, Prettier, Vite 5.

**Spec:** `docs/superpowers/specs/2026-11-25-unified-theme-color-system-design.md`

## Global Constraints

- Zero new `any` types anywhere in modified or created files (`AGENTS.md` Constraint 3).
- Preserve all existing layout geometry, mobile choreography, and interactive behavior; changes are strictly theme, color, and contrast unification.
- Maintain 100% backward compatibility with persisted KV / `localStorage` `color` and `avatarColor` values (e.g. `'from-orange-500 to-amber-600'`); map at render time via `resolveTintedTone()` without altering storage schemas.
- Preserve existing `DASHBOARD_MODEL_PALETTE` and `getInitialTheme` exports and 6-argument `resolveStackedHoverMarker` behavior so no existing consumer or test breaks.
- All Light and Dark text/accent/status semantic pairs must achieve WCAG 2.1 AA contrast ≥ **4.5:1**; all chart series colors ≥ **3.0:1** against card surface.
- Every task must keep `npm test` green at its commit boundary; final pipeline requires `npm run check` (`typecheck` + `format:check` + `vitest`) and `npm run build` passing with zero errors.

## Review Focus

- Corrupted/unexpected `localStorage` values (e.g. `'invalid'`) or throwing `localStorage` (Safari private/sandboxed iframe) in `getInitialThemeMode` and `ui/index.html` inline script must safely fall back to `'system'` / `matchMedia` without throwing or desyncing `.dark` and `meta[name="theme-color"]` (pinned in Task 1).
- OS color-scheme changes occurring while the user is locked to `'light'` or `'dark'` must still update live `systemTheme` in `ThemeContext` so switching back to `'system'` immediately reflects the current OS theme rather than a stale mount-time snapshot (pinned in Task 1).
- Legacy, empty, whitespace, or unknown `color` / `avatarColor` strings loaded from Cloudflare KV must map safely via `resolveTintedTone()` with visible foreground ink (`fill-current`, never `fill-white`) on both Light and Dark surfaces (pinned in Task 2).
- Pressing `Escape` while the 3-state `ThemeSwitcher` menu (`role="menu"`) is open in fallback desktop fullscreen must close only the theme menu and NOT exit fullscreen (pinned in Task 3).
- Removing `:where(:root:not(.dark))` must leave zero silent Light-mode contrast regressions (bare `text-zinc-400`, unprefixed `bg-slate-800/900/950`, Slate `#020617`, or unpaired dark pastel `text-*-300/400`) across every `.tsx` file under `ui/src/` (pinned in Task 6).

---

### Task 1: Semantic CSS Token Foundation & 3-State Anti-FOUC Theme Engine

**Files:**
- Modify: `ui/src/index.css:5-62,227-278,373-381`
- Modify: `ui/tailwind.config.js:28-31`
- Modify: `ui/index.html:1-23`
- Modify: `ui/src/theme/themeHelpers.ts:1-110`
- Modify: `ui/src/theme/ThemeContext.tsx:1-144`
- Modify: `ui/src/components/ThemeSwitcher.tsx:1-67`
- Test: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Consumes: Existing `ui/src/i18n/locales/{zh,en}.ts` keys (`nav.themeSystem`, `nav.themeLight`, `nav.themeDark`, `nav.themeToggle`).
- Produces:
  - CSS variables in `ui/src/index.css`: `--bg-canvas`, `--bg-surface`, `--bg-surface-sub`, `--bg-input`, `--bg-surface-hover`, `--border-subtle`, `--border-hover`, `--border-input`, `--text-primary`, `--text-secondary`, `--text-muted`, `--accent-primary`, `--accent-fill`, `--accent-hover`, `--accent-text`, `--accent-soft-bg`, `--accent-soft-border`, `--status-{success,warning,danger,info}-{text,bg,border}`, `--code-bg`, `--code-text`, `--chart-grid`, `--chart-axis`, `--shadow-card`.
  - CSS component classes in `ui/src/index.css`: `.ui-badge-success`, `.ui-badge-warning`, `.ui-badge-danger`, `.ui-badge-info`, `.ui-badge-accent`, `.ui-badge-neutral`.
  - Exports in `ui/src/theme/themeHelpers.ts` (and re-exported by `ThemeContext.tsx`):
    - `export type ThemeMode = 'system' | 'light' | 'dark';`
    - `export type ResolvedTheme = 'dark' | 'light';`
    - `export const DARK_CHROME_COLOR = '#121216';`
    - `export const LIGHT_CANVAS_COLOR = '#f4f4f5';`
    - `export function getInitialThemeMode(storage?: MinimalStorageLike | null): ThemeMode;`
    - `export function resolveEffectiveTheme(mode: ThemeMode, systemTheme: ResolvedTheme): ResolvedTheme;`
    - `export function cycleThemeMode(current: ThemeMode): ThemeMode;`
    - `export function getInitialTheme(win?: MinimalWindowLike | null, storage?: MinimalStorageLike | null): ResolvedTheme;`

- [ ] **Step 1: Write failing tests in `tests/lightThemeTokens.test.ts`**

Update and expand `tests/lightThemeTokens.test.ts` to assert:
1. New Light & Dark CSS variables in `ui/src/index.css`:
   - Light: `--bg-canvas: #f4f4f5`, `--bg-surface: #ffffff`, `--bg-surface-sub: #f8f8fa`, `--text-muted: #63636e`, `--accent-fill: #4f46e5`, `--accent-text: #4338ca`, `--status-success-text: #047857`, `--status-warning-text: #b45309`, `--status-danger-text: #be123c`, `--status-info-text: #0369a1`, `--code-bg: #f8f8fa`, `--chart-grid: #e4e4e7`, `--chart-axis: #63636e`.
   - Dark: `--bg-canvas: #09090b`, `--bg-surface: #121216`, `--bg-surface-sub: #18181d`, `--bg-input: #0d0d10`, `--text-muted: #8b8b97`, `--accent-fill: #5b5ef0`, `--accent-text: #818cf8`, `--status-success-text: #34d399`, `--status-warning-text: #fbbf24`, `--status-danger-text: #fb7185`, `--status-info-text: #38bdf8`, `--code-bg: #0d0d10`, `--chart-grid: rgba(255, 255, 255, 0.07)`, `--chart-axis: #8b8b97`.
   - `.ui-badge-success`, `.ui-badge-warning`, `.ui-badge-danger`, `.ui-badge-info`, `.ui-badge-accent`, `.ui-badge-neutral`, and absence of `--color-primary-500`.
2. Pure neutral shadow in `ui/tailwind.config.js` (`rgba(9, 9, 11,` and no `rgba(15, 23, 42,`).
3. 3-state `themeHelpers` exports and edge cases (Review Focus #1):
   - `getBrowserChromeColor('dark') === '#121216'`, `getBrowserCanvasColor('light') === '#f4f4f5'`.
   - `getInitialThemeMode({ getItem: () => null }) === 'system'`, `getInitialThemeMode({ getItem: () => 'invalid' }) === 'system'`, `getInitialThemeMode({ getItem: () => { throw new Error('blocked'); } }) === 'system'`, `getInitialThemeMode({ getItem: () => 'light' }) === 'light'`, `getInitialThemeMode({ getItem: () => 'dark' }) === 'dark'`, `getInitialThemeMode({ getItem: () => 'system' }) === 'system'`.
   - `resolveEffectiveTheme('system', 'light') === 'light'`, `resolveEffectiveTheme('system', 'dark') === 'dark'`, `resolveEffectiveTheme('light', 'dark') === 'light'`, `resolveEffectiveTheme('dark', 'light') === 'dark'`.
   - `cycleThemeMode('system') === 'light'`, `cycleThemeMode('light') === 'dark'`, `cycleThemeMode('dark') === 'system'`.
4. Anti-FOUC inline `<script>` in `ui/index.html` containing `app_hub_theme_mode`, `prefers-color-scheme: dark`, `meta[name="theme-color"]`, `#121216`, `#ffffff`, and static `<meta name="theme-color" content="#121216" />`.
5. `ThemeContext.tsx` uses `useLayoutEffect`, tracks live `systemTheme` continuously in the `matchMedia` listener (Review Focus #2), and does not invoke `applyThemeToRootDocument` directly in the render body.
6. `ThemeSwitcher.tsx` renders `data-testid="theme-switcher-trigger"`, `data-testid="theme-switcher-menu"`, `data-testid="theme-option-system"`, `data-testid="theme-option-light"`, `data-testid="theme-option-dark"`, `Monitor` icon, and `Escape` close handling.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: FAIL with missing `getInitialThemeMode` / `resolveEffectiveTheme` / `cycleThemeMode` exports and mismatched token/HTML assertions.

- [ ] **Step 3: Implement semantic tokens & `.ui-badge-*` in `ui/src/index.css` and neutral shadows in `ui/tailwind.config.js`**

- Update `:root` and `:root.dark, :root[data-theme='dark']` in `ui/src/index.css` with every exact Light and Dark token value from Spec Section 2.1 (temporarily keep `:where(:root:not(.dark))` intact until Task 6 so existing unmigrated views stay green during Tasks 1–5).
- Replace `var(--color-primary-500, #6366f1)` on `.streaming-cursor` with `var(--accent-text)`.
- Update `.ui-btn-primary` to use `bg-[var(--accent-fill)] hover:bg-[var(--accent-hover)] text-white`.
- Add `.ui-badge-success`, `.ui-badge-warning`, `.ui-badge-danger`, `.ui-badge-info`, `.ui-badge-accent`, `.ui-badge-neutral` in `@layer components` using `color`, `background-color`, and `border: 1px solid` bound to their respective CSS variables.
- Update `ui/tailwind.config.js` `boxShadow['2xs']` and `boxShadow['xs']` from `rgba(15, 23, 42, ...)` to `rgba(9, 9, 11, ...)`.

- [ ] **Step 4: Implement 3-state theme engine & anti-FOUC bootstrap**

- Update `ui/src/theme/themeHelpers.ts`:
  - Set `ThemeMode = 'system' | 'light' | 'dark'`, `DARK_CHROME_COLOR = '#121216'`, `LIGHT_CANVAS_COLOR = '#f4f4f5'`.
  - Implement `getInitialThemeMode`, `resolveEffectiveTheme`, `cycleThemeMode`, and delegate `getInitialTheme` to them.
- Update `ui/src/theme/ThemeContext.tsx`:
  - Re-export `getInitialThemeMode`, `resolveEffectiveTheme`, `cycleThemeMode`.
  - Track `theme: ThemeMode` via `useState(() => getInitialThemeMode())` and `systemTheme: ResolvedTheme` via `useState(() => resolveSystemTheme())`.
  - Compute `resolvedTheme = resolveEffectiveTheme(theme, systemTheme)`.
  - Remove the render-body `if (typeof document !== 'undefined') { applyThemeToRootDocument(...); }` call and run `applyThemeToRootDocument(resolvedTheme)` inside `useLayoutEffect` (falling back safely in non-DOM environments).
  - Keep the `matchMedia('(prefers-color-scheme: dark)')` listener updating `setSystemTheme(e.matches ? 'dark' : 'light')` unconditionally so switching back to `'system'` always reflects current OS preference.
  - Update `toggleTheme` to cycle using `cycleThemeMode(current)` and persist to `THEME_STORAGE_KEY`.
- Update `ui/index.html`:
  - Set `<meta name="theme-color" content="#121216" />`.
  - Add a compact synchronous inline `<script>` in `<head>` wrapped in `try { ... } catch {}` that resolves stored `'light' | 'dark'` or `'system'`/`matchMedia('(prefers-color-scheme: dark)')`, applies `.dark`, `data-theme`, `style.colorScheme`, `style.backgroundColor` (`#121216` / `#ffffff`), and updates `meta[name="theme-color"]`.
- Update `ui/src/components/ThemeSwitcher.tsx`:
  - Import `Monitor`, `Sun`, `Moon`, `Check` from `lucide-react`.
  - For `variant === 'header'`: keep the `h-8 w-8` trigger (`data-testid="theme-switcher-trigger"`) showing `Monitor` (`system`) / `Sun` (`light`) / `Moon` (`dark`) with high-contrast color (`text-[var(--text-secondary)]` or `text-amber-600 dark:text-amber-400` for Sun, `text-[var(--accent-text)]` for Moon); toggle a compact `.ui-popover` `role="menu"` (`data-testid="theme-switcher-menu"`) with 3 buttons (`data-testid="theme-option-system"`, `theme-option-light`, `theme-option-dark`), active checkmark, outside-click & `Escape` (with `e.stopPropagation()`) dismissal.
  - For `variant === 'login'` and `variant === 'sidebar'`: show current mode icon + localized label (`nav.themeSystem` / `nav.themeLight` / `nav.themeDark`) and call `toggleTheme` on click; remove `text-slate-*` from `sidebar` variant.

- [ ] **Step 5: Run tests to verify Task 1 passes**

Run: `npx vitest run tests/lightThemeTokens.test.ts tests/obsidianUiPhase1.test.ts && npm run typecheck`
Expected: PASS (all tests green, zero TypeScript errors).

- [ ] **Step 6: Commit**

```bash
git add ui/src/index.css ui/tailwind.config.js ui/index.html ui/src/theme/themeHelpers.ts ui/src/theme/ThemeContext.tsx ui/src/components/ThemeSwitcher.tsx tests/lightThemeTokens.test.ts
git commit -m "feat(ui): establish semantic Obsidian color tokens and 3-state anti-FOUC theme engine"
```

---

### Task 2: Pure Visual Helpers — Dual-Theme Charts, Obsidian Monaco/JsonTree, Tinted Tone Resolver & Model Family Badges

**Files:**
- Create: `ui/src/theme/toneHelpers.ts`
- Modify: `ui/src/utils/chartHelpers.ts:135-194`
- Modify: `ui/src/utils/monacoTheme.ts:1-38`
- Modify: `ui/src/components/JsonTreeView.tsx:40-106,195-285`
- Modify: `ui/src/utils/modelHelpers.ts:46-94`
- Create: `tests/themeColorSystem.test.ts`

**Interfaces:**
- Consumes: `ResolvedTheme` from `ui/src/theme/themeHelpers.ts`; `--code-bg`, `--bg-surface-hover`, `--text-muted` from Task 1.
- Produces:
  - `ui/src/theme/toneHelpers.ts`:
    - `export type TintedToneKey = 'indigo' | 'blue' | 'cyan' | 'emerald' | 'teal' | 'amber' | 'violet' | 'rose';`
    - `export interface TintedToneClasses { key: TintedToneKey; container: string; swatch: string; dot: string; }`
    - `export function normalizeTintedToneKey(rawColor?: string): TintedToneKey;`
    - `export function resolveTintedTone(rawColor?: string): TintedToneClasses;`
  - `ui/src/utils/chartHelpers.ts`:
    - `export const DASHBOARD_MODEL_PALETTES: Readonly<Record<'light' | 'dark', readonly string[]>>;`
    - `export function getDashboardModelPalette(resolvedTheme: 'light' | 'dark'): readonly string[];`
    - `export function resolveStackedHoverMarker(..., defaultMarkerColor?: string): StackedHoverMarker | null;`
  - `ui/src/utils/monacoTheme.ts`:
    - `export interface MonacoEditorLike` (strict typed parameter replacing `any` if unused externally, or strict structural interface compatible with `monaco-editor`).

- [ ] **Step 1: Write failing tests in `tests/themeColorSystem.test.ts`**

Create `tests/themeColorSystem.test.ts` testing:
1. `toneHelpers.ts` (Review Focus #3):
   - Maps all 12 legacy KV/localStorage gradient presets (`from-orange-500 to-amber-600`, `from-emerald-500 to-teal-600`, `from-indigo-500 to-purple-600`, `from-blue-500 to-cyan-600`, `from-violet-500 to-fuchsia-600`, `from-rose-500 to-pink-600`, `from-teal-500 to-emerald-600`, `from-cyan-500 to-blue-600`, `from-blue-500 to-indigo-600`, `from-rose-500 to-red-600`, `from-amber-500 to-yellow-600`, `from-violet-500 to-purple-600`) to expected `TintedToneKey` values (`amber`, `emerald`, `indigo`, `blue`, `violet`, `rose`, `teal`, `cyan`, etc.).
   - Handles `undefined`, `''`, whitespace, and unknown strings safely by returning `'indigo'` with non-empty `container`, `swatch`, and `dot` classes containing explicit light `-700` and dark `-300` ink classes (never `text-white`).
2. `chartHelpers.ts`:
   - `getDashboardModelPalette('light')` equals `['#4F46E5', '#0284C7', '#059669', '#D97706', '#7C3AED', '#0D9488', '#E11D48']`.
   - `getDashboardModelPalette('dark')` equals `['#818CF8', '#38BDF8', '#34D399', '#FBBF24', '#A78BFA', '#2DD4BF', '#FB7185']`.
   - `resolveStackedHoverMarker` keeps `#6366F1` default when 7th arg is omitted, and uses custom `defaultMarkerColor` (`'#4F46E5'` / `'#818CF8'`) when passed.
3. `monacoTheme.ts`:
   - Calling `defineGeminiProxyTheme(mockMonaco)` defines `gemini-proxy-dark` with `'editor.background': '#0d0d10'`, `'editor.lineHighlightBackground': '#18181d'` (no `#020617` or `#0f172a`), and `gemini-proxy-light` with `'editor.background': '#f8f8fa'`.
4. `JsonTreeView.tsx`:
   - Uses `hover:bg-[var(--bg-surface-hover)]`, `text-indigo-700 dark:text-indigo-300`, `text-sky-700 dark:text-sky-400`, `text-[var(--text-muted)]`, and contains zero `slate-800` or `text-slate-` classes.
5. `modelHelpers.ts`:
   - `detectModelFamily` returns `-700` light text classes for Gemini (`text-blue-700`), Claude (`text-amber-700`), OpenAI (`text-emerald-700`), DeepSeek (`text-cyan-700`), Qwen (`text-violet-700`), Llama (`text-indigo-700`), and `zinc` (`text-zinc-600`) for LLM fallback (zero `text-*-500` or `slate-500`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/themeColorSystem.test.ts`
Expected: FAIL because `ui/src/theme/toneHelpers.ts` does not exist and `chartHelpers` / `monacoTheme` / `modelHelpers` assertions fail.

- [ ] **Step 3: Implement `toneHelpers.ts`, dual-theme `chartHelpers.ts`, Obsidian `monacoTheme.ts` + `JsonTreeView.tsx`, and `modelHelpers.ts`**

- Create `ui/src/theme/toneHelpers.ts` implementing `normalizeTintedToneKey(rawColor?: string): TintedToneKey` and `resolveTintedTone(rawColor?: string): TintedToneClasses` for all 8 tone keys (`indigo`, `blue`, `cyan`, `emerald`, `teal`, `amber`, `violet`, `rose`) using explicit static Tailwind class literals (so Tailwind JIT never purges dynamic classes!).
- Update `ui/src/utils/chartHelpers.ts` to add `DASHBOARD_MODEL_PALETTES`, `getDashboardModelPalette`, and optional `defaultMarkerColor: string = '#6366F1'` on `resolveStackedHoverMarker` (preserving `DASHBOARD_MODEL_PALETTE`).
- Update `ui/src/utils/monacoTheme.ts` to use Obsidian `#0d0d10` / `#18181d` dark and `#f8f8fa` / `#f0f0f4` light surfaces plus synchronized JSON syntax colors (and typed `MonacoLike` interface instead of `any`).
- Update `ui/src/components/JsonTreeView.tsx` to align JSON key/string/number/boolean/null syntax tokens with `monacoTheme.ts` and replace all `slate-*` classes with `var(--bg-surface-hover)` and `var(--text-muted)` / `var(--text-secondary)`.
- Update `ui/src/utils/modelHelpers.ts` `detectModelFamily` badge classes to the Spec Section 3.4 `-700 dark:-400` / `zinc` values.

- [ ] **Step 4: Run tests to verify Task 2 passes**

Run: `npx vitest run tests/themeColorSystem.test.ts tests/obsidianUiPhase1.test.ts tests/modelHelpers.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/theme/toneHelpers.ts ui/src/utils/chartHelpers.ts ui/src/utils/monacoTheme.ts ui/src/components/JsonTreeView.tsx ui/src/utils/modelHelpers.ts tests/themeColorSystem.test.ts
git commit -m "feat(ui): add Tinted tone resolver, dual-theme chart palettes, Obsidian Monaco theme, and WCAG model badges"
```

---

### Task 3: Shell, Header Utilities & Dashboard Color Unification

**Files:**
- Modify: `ui/src/App.tsx`
- Modify: `ui/src/components/EffortSelector.tsx`
- Modify: `ui/src/components/HeaderModelUsage.tsx`
- Modify: `ui/src/components/HeaderNotifications.tsx`
- Modify: `ui/src/components/HeaderQuickTranslate.tsx`
- Modify: `ui/src/components/CustomSelect.tsx`
- Modify: `ui/src/components/ToastContext.tsx`
- Modify: `ui/src/components/DashboardView.tsx`
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx`
- Modify: `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`
- Test: `tests/themeColorSystem.test.ts`

**Interfaces:**
- Consumes: CSS tokens & `.ui-badge-*` (Task 1); `getDashboardModelPalette`, `resolveStackedHoverMarker(..., defaultMarkerColor)` (Task 2); `useTheme()` 3-state `theme` / `resolvedTheme` / `toggleTheme` (Task 1).
- Produces: Zero bare `text-zinc-400`, zero `slate-*`, zero unpaired `-300/-400` across Shell, Header widgets, and Dashboard; fullscreen `Escape` guard aware of `[role="menu"]`.

- [ ] **Step 1: Add failing assertions for Shell, Header & Dashboard in `tests/themeColorSystem.test.ts`**

Add a `describe('Task 3 — Shell, Header & Dashboard semantic color unification', ...)` block asserting:
1. `App.tsx`:
   - Contains zero bare `text-zinc-400` without dark pairing.
   - Mobile More menu theme row renders `Monitor` (`theme === 'system'`) / `Sun` (`theme === 'light'`) / `Moon` (`theme === 'dark'`) with `t('nav.themeSystem')`, and toggles in-place without closing `setIsMoreOpen(false)`.
   - Fullscreen fallback `Escape` guard checks `[role="dialog"], [role="menu"]` so pressing `Escape` on the open `ThemeSwitcher` menu does not exit fullscreen (Review Focus #4).
2. `DashboardView.tsx`:
   - Uses `useTheme()` + `getDashboardModelPalette(resolvedTheme)`, `stroke="var(--chart-grid)"`, `fill="var(--chart-axis)"`, and passes theme-aware `defaultMarkerColor` to `resolveStackedHoverMarker`.
   - Zero `text-slate-`, `fill-slate-`, or unpaired `text-{emerald,amber,rose,indigo}-400`.
3. `ModelPerformanceMatrix.tsx`, `UpstreamNodesOverview.tsx`, `EffortSelector.tsx`, `HeaderModelUsage.tsx`, `HeaderNotifications.tsx`, `HeaderQuickTranslate.tsx`, `CustomSelect.tsx`, `ToastContext.tsx`:
   - Zero `slate-` classes, zero bare `text-zinc-400`, and zero unpaired `text-{indigo,emerald,amber,rose,blue,purple,cyan,fuchsia}-{300,400}`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/themeColorSystem.test.ts`
Expected: FAIL on existing `text-zinc-400`, `text-slate-*`, and unpaired `-400` in Shell/Header/Dashboard files.

- [ ] **Step 3: Migrate Shell, Header Utilities & Dashboard components**

- `ui/src/App.tsx`:
  - Replace all bare `text-zinc-400` icons (refresh, fullscreen, settings, desktop utility menu icons, mobile more menu icons, bottom nav inactive icons) with `text-[var(--text-secondary)]` or `text-[var(--text-muted)]` and spinners with `text-[var(--accent-text)]`.
  - Update mobile More menu theme toggle row to import/use `Monitor` (`theme === 'system'`), `Sun` (`theme === 'light'`), `Moon` (`theme === 'dark'`), render `t('nav.themeSystem')` / `t('nav.themeLight')` / `t('nav.themeDark')`, and call `toggleTheme()` without immediately closing `isMoreOpen`.
  - Update fallback `Escape` fullscreen check to `document.querySelector('[role="dialog"], [role="menu"]')` (preserving `tests/fullscreenHelper.test.ts` regex match on `[role="dialog"]`!).
  - Replace any remaining `text-slate-*` or `border-white/` in `App.tsx` with CSS tokens (`var(--border-subtle)`, `var(--text-secondary)`).
- `ui/src/components/EffortSelector.tsx`, `HeaderModelUsage.tsx`, `HeaderNotifications.tsx`, `HeaderQuickTranslate.tsx`, `CustomSelect.tsx`, `ToastContext.tsx`:
  - Replace all `slate-*` classes (`bg-slate-300 dark:bg-slate-700/60`, `text-slate-400`, `hover:bg-slate-100/80 dark:hover:bg-slate-800/70`, etc.) with `zinc-*` or `var(--bg-surface-hover)` / `var(--text-secondary)` / `var(--text-muted)`.
  - Upgrade light-mode semantic badge/icon colors from `-500/-600` or unpaired `-400` to `.ui-badge-*` or WCAG AA `-700 dark:-400` pairs (including `HeaderModelUsage` node capsules and rank badges, `EffortSelector` pills, `ToastContext` icons).
- `ui/src/components/DashboardView.tsx`, `UpstreamNodesOverview.tsx`, `ModelPerformanceMatrix.tsx`:
  - Wire `useTheme()` and `getDashboardModelPalette(resolvedTheme)` into `DashboardView.tsx`, keeping `DASHBOARD_MODEL_PALETTE` imported/referenced if needed or verifying `tests/obsidianUiPhase1.test.ts` compatibility (note: `tests/obsidianUiPhase1.test.ts:133` asserts `expect(code).toContain('DASHBOARD_MODEL_PALETTE')` — importing `DASHBOARD_MODEL_PALETTES` or calling `getDashboardModelPalette` alongside `DASHBOARD_MODEL_PALETTES` satisfies substring `'DASHBOARD_MODEL_PALETTE'`!).
  - Replace SVG grid/axis `text-slate-200 dark:text-white/[0.06]` / `fill-slate-500` with `stroke="var(--chart-grid)"` and `fill="var(--chart-axis)"`, pass theme-aware marker accent to `resolveStackedHoverMarker`, and update area SVG gradient stops to match `resolvedTheme`.
  - Replace all `text-zinc-400 dark:text-zinc-500`, `text-slate-*`, and unpaired `text-{emerald,amber,rose,indigo}-400` across `DashboardView`, `UpstreamNodesOverview`, and `ModelPerformanceMatrix` with `var(--text-secondary)` / `var(--text-muted)` / `var(--accent-text)` / `.ui-badge-*`, preserving every Phase 1 layout assertion in `tests/obsidianUiPhase1.test.ts`.

- [ ] **Step 4: Run tests to verify Task 3 passes**

Run: `npx vitest run tests/themeColorSystem.test.ts tests/obsidianUiPhase1.test.ts tests/fullscreenHelper.test.ts tests/lightThemeTokens.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/App.tsx ui/src/components/EffortSelector.tsx ui/src/components/HeaderModelUsage.tsx ui/src/components/HeaderNotifications.tsx ui/src/components/HeaderQuickTranslate.tsx ui/src/components/CustomSelect.tsx ui/src/components/ToastContext.tsx ui/src/components/DashboardView.tsx ui/src/components/dashboard/UpstreamNodesOverview.tsx ui/src/components/dashboard/ModelPerformanceMatrix.tsx tests/themeColorSystem.test.ts
git commit -m "feat(ui): unify shell, header utilities, and dashboard colors to semantic tokens"
```

---

### Task 4: Logs, SSE Stream Preview, Conversation & Config Modal Color Unification

**Files:**
- Modify: `ui/src/components/LogsView.tsx`
- Modify: `ui/src/components/SseStreamPreview.tsx`
- Modify: `ui/src/components/ConfigModal.tsx`
- Modify: `ui/src/components/ConversationView.tsx`
- Modify: `tests/lightThemeTokens.test.ts` (update `ConfigModal` backdrop expectation to `md:bg-zinc-950/35 md:dark:bg-black/60`)
- Test: `tests/themeColorSystem.test.ts`

**Interfaces:**
- Consumes: CSS semantic tokens & `.ui-badge-{success,warning,danger,info,accent,neutral}` (Task 1).
- Produces: Fully semantic Light/Dark parity across `LogsView`, `SseStreamPreview`, `ConfigModal`, and `ConversationView` with zero `slate-*` or unpaired `-300/-400` shades.

- [ ] **Step 1: Add failing assertions for Logs, SSE, Conversation & ConfigModal in `tests/themeColorSystem.test.ts`**

Add a `describe('Task 4 — Logs, SSE, Conversation & ConfigModal unification', ...)` block asserting:
- Across `LogsView.tsx`, `SseStreamPreview.tsx`, `ConfigModal.tsx`, and `ConversationView.tsx`:
  - Zero `slate-` color classes (`bg-slate-`, `text-slate-`, `border-slate-`).
  - Zero unpaired dark pastel `text-{indigo,emerald,amber,rose,blue,purple,cyan,fuchsia}-{300,400}` without a Light `-600/-700` or `dark:` partner.
  - `ConfigModal.tsx` removes `from-indigo-600/30 to-purple-600/30` gradient box and uses neutral `md:bg-zinc-950/35 md:dark:bg-black/60` backdrop.
- Update `tests/lightThemeTokens.test.ts` line 64 expectation for `ConfigModal` to `md:bg-zinc-950/35 md:dark:bg-black/60`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/themeColorSystem.test.ts tests/lightThemeTokens.test.ts`
Expected: FAIL on existing `slate-*`, gradient box, and unpaired `-300/-400` in Logs/SSE/ConfigModal/ConversationView.

- [ ] **Step 3: Migrate `LogsView.tsx`, `SseStreamPreview.tsx`, `ConfigModal.tsx`, and `ConversationView.tsx`**

- `LogsView.tsx`:
  - Replace desktop `2xx/4xx/5xx` filter pills, list status/latency/path badges, selected log item highlight (`bg-[var(--accent-soft-bg)] border-[var(--accent-soft-border)] text-[var(--text-primary)]`), empty/loading icons, and all `slate-*` classes with `.ui-badge-*`, `var(--accent-text)`, `var(--text-secondary)`, `var(--text-muted)`, and neutral `zinc` shades.
- `SseStreamPreview.tsx`:
  - Replace all 11 unpaired `text-*-400` badge styles (`blue`, `purple`, `emerald`, `fuchsia`, `amber`, `rose`) with paired WCAG AA `text-{hue}-700 dark:text-{hue}-300` (or `.ui-badge-*`) and remove all `text-slate-*`.
- `ConfigModal.tsx`:
  - Replace header `bg-gradient-to-tr from-indigo-600/30 to-purple-600/30` icon box with `bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--accent-text)]`.
  - Change backdrop to `md:bg-zinc-950/35 md:dark:bg-black/60`.
  - Replace all 31 unpaired `-300/-400` text accents and 22 `text-slate-*` / `bg-slate-*` classes with semantic tokens (`.ui-badge-*`, `var(--accent-text)`, `var(--text-secondary)`, `var(--text-muted)`, paired `-700 dark:-400`).
- `ConversationView.tsx`:
  - Replace `text-slate-*` empty-state colors with `var(--text-muted)` / `var(--border-hover)`.

- [ ] **Step 4: Run tests to verify Task 4 passes**

Run: `npx vitest run tests/themeColorSystem.test.ts tests/lightThemeTokens.test.ts tests/conversationView.test.ts tests/logPayloadHelpers.test.ts tests/configModalHelpers.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/LogsView.tsx ui/src/components/SseStreamPreview.tsx ui/src/components/ConfigModal.tsx ui/src/components/ConversationView.tsx tests/themeColorSystem.test.ts tests/lightThemeTokens.test.ts
git commit -m "feat(ui): unify LogsView, SseStreamPreview, ConfigModal, and ConversationView colors"
```

---

### Task 5: Discover Hub, Playground, Agent Group Chat & ThinkingBlock Unification

**Files:**
- Modify: `ui/src/components/DiscoverHubView.tsx`
- Modify: `ui/src/components/DiscoverConfigModal.tsx`
- Modify: `ui/src/components/CustomWebAppModal.tsx`
- Modify: `ui/src/components/PlaygroundView.tsx`
- Modify: `ui/src/components/AgentGroupChatView.tsx`
- Modify: `ui/src/components/chat/ThinkingBlock.tsx`
- Modify: `ui/src/components/chat/MessageBubble.tsx`
- Modify: `ui/src/components/chat/MarkdownContent.tsx`
- Modify: `ui/src/components/chat/ToolCallCard.tsx`
- Modify: `ui/src/components/chat/PlaygroundTurnItem.tsx`
- Modify: `ui/src/components/chat/GroupChatMessageItem.tsx`
- Modify: `ui/src/components/chat/ParallelAuditGroupCard.tsx`
- Modify: `ui/src/components/chat/GroundingSourcesBlock.tsx`
- Modify: `ui/src/components/chat/ChatPlusTray.tsx`
- Modify: `tests/lightThemeTokens.test.ts` (update `DiscoverConfigModal` & `CustomWebAppModal` backdrops to `bg-zinc-950/35 dark:bg-black/60`)
- Test: `tests/themeColorSystem.test.ts`

**Interfaces:**
- Consumes: `resolveTintedTone` from `ui/src/theme/toneHelpers.ts` (Task 2); CSS semantic tokens & `.ui-badge-*` (Task 1).
- Produces: Tinted low-saturation iconography across Discover & Agent Group Chat, de-alerted neutral `ThinkingBlock`, zero `slate-*` or unpaired `-300/-400` across all remaining UI components.

- [ ] **Step 1: Add failing assertions for Discover, Playground, AgentGroupChat & `chat/*` in `tests/themeColorSystem.test.ts`**

Add a `describe('Task 5 — Discover, Playground, AgentGroupChat & ThinkingBlock unification', ...)` block asserting:
1. `ThinkingBlock.tsx`:
   - No `bg-amber-` / `border-amber-` / `dark:bg-slate-950` classes; uses `bg-[var(--bg-surface-sub)]`, `border-[var(--accent-soft-border)]`, `text-[var(--accent-text)]`, and `bg-[var(--code-bg)]`.
2. `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, `CustomWebAppModal.tsx`, `AgentGroupChatView.tsx`, `GroupChatMessageItem.tsx`, `ParallelAuditGroupCard.tsx`:
   - Import and use `resolveTintedTone` (no `bg-gradient-to-br` icon/avatar containers).
   - `DiscoverHubView.tsx` uses `fill-current` instead of `fill-white` on `Play`.
   - `DiscoverConfigModal.tsx` and `CustomWebAppModal.tsx` use `bg-zinc-950/35 dark:bg-black/60`.
3. All 14 files in this task contain zero `slate-` classes and zero unpaired dark pastel `text-{indigo,emerald,amber,rose,blue,purple,cyan,fuchsia}-{300,400}`.
- Update `tests/lightThemeTokens.test.ts` lines 65–66 to assert `bg-zinc-950/35 dark:bg-black/60` on `DiscoverConfigModal` and `CustomWebAppModal`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/themeColorSystem.test.ts tests/lightThemeTokens.test.ts`
Expected: FAIL on existing `bg-amber-` in `ThinkingBlock`, `bg-gradient-to-br` in Discover/AgentGroupChat, and `slate-*` / unpaired `-400` classes.

- [ ] **Step 3: Migrate Discover, Modals, Playground, Agent Group Chat & `chat/*` components**

- `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, `CustomWebAppModal.tsx`:
  - Import `resolveTintedTone` from `../theme/toneHelpers` and replace `bg-gradient-to-br ${app.color} text-white` icon containers and color picker swatches with `resolveTintedTone(...).container` / `.swatch` (preserving persisted `item.value` gradient strings for KV compatibility!).
  - Switch `<Play className="... fill-white" />` to `<Play className="... fill-current" />`.
  - Update modal backdrops to `bg-zinc-950/35 dark:bg-black/60` and replace all `text-slate-*`, `bg-slate-*`, and unpaired `text-indigo-400`.
- `ThinkingBlock.tsx`:
  - Replace full-amber styling with neutral soft card (`bg-[var(--bg-surface-sub)] border border-[var(--accent-soft-border)]`), subtle accent header (`bg-[var(--accent-soft-bg)] text-[var(--accent-text)]`), unified code body (`bg-[var(--code-bg)] text-[var(--text-secondary)]`, eliminating `dark:bg-slate-950/70`), and subtle footer (`bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)]`).
- `AgentGroupChatView.tsx`, `GroupChatMessageItem.tsx`, `ParallelAuditGroupCard.tsx`:
  - Import `resolveTintedTone` and replace every `bg-gradient-to-br ${...avatarColor...}` avatar tile with `resolveTintedTone(...).container` and every `w-2 h-2 rounded-full bg-gradient-to-br ...` dot with `resolveTintedTone(...).dot` (preserving stored `AVATAR_GRADIENT_OPTIONS` values!).
  - Replace all `text-slate-*`, `bg-slate-*`, and unpaired `text-{indigo,purple,blue,emerald,rose}-400/300` with semantic tokens or explicit `-700 dark:-400` pairs.
- `PlaygroundView.tsx`, `PlaygroundTurnItem.tsx`, `MessageBubble.tsx`, `MarkdownContent.tsx`, `ToolCallCard.tsx`, `GroundingSourcesBlock.tsx`, `ChatPlusTray.tsx`:
  - Replace `bg-slate-900` floating marker tooltip in `PlaygroundView.tsx:1781` with `bg-zinc-900 dark:bg-zinc-100 text-zinc-50 dark:text-zinc-900`.
  - Replace all `slate-*` classes (`dark:text-slate-200/300`, `text-slate-400/500`, `bg-slate-300 dark:bg-slate-600`, etc.) with CSS tokens (`var(--text-primary)`, `var(--text-secondary)`, `var(--text-muted)`) or neutral `zinc` shades; calibrate `ChatPlusTray` active amber text to `text-amber-700 dark:text-amber-400`.

- [ ] **Step 4: Run tests to verify Task 5 passes**

Run: `npx vitest run tests/themeColorSystem.test.ts tests/lightThemeTokens.test.ts tests/fullscreenHelper.test.ts tests/discoverAppsStorage.test.ts tests/agentGroupChat.test.ts tests/playgroundChatHelper.test.ts tests/conversationView.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/DiscoverHubView.tsx ui/src/components/DiscoverConfigModal.tsx ui/src/components/CustomWebAppModal.tsx ui/src/components/PlaygroundView.tsx ui/src/components/AgentGroupChatView.tsx ui/src/components/chat/ tests/themeColorSystem.test.ts tests/lightThemeTokens.test.ts
git commit -m "feat(ui): apply Tinted iconography, de-alert ThinkingBlock, and unify chat/discover colors"
```

---

### Task 6: Retire `:where(:root:not(.dark))` Patch, Add Programmatic WCAG AA + Whole-UI Static Guardrails & Full Verification

**Files:**
- Modify: `ui/src/index.css` (delete `:where(:root:not(.dark))` block)
- Modify: `tests/lightThemeTokens.test.ts` (replace `:where` existence assertions with removal assertions)
- Modify: `tests/themeColorSystem.test.ts` (add programmatic WCAG 2.1 contrast tests + whole-`ui/src` static regression scanner)

**Interfaces:**
- Consumes: Finalized `ui/src/index.css` tokens, `chartHelpers.ts` palettes, `monacoTheme.ts`, and all migrated `ui/src/**/*.tsx` components from Tasks 1–5.
- Produces: Patch-free `ui/src/index.css` and permanent automated WCAG AA + static regression protection across the entire `ui/src/` tree.

- [ ] **Step 1: Write failing retirement, WCAG contrast, and whole-UI static guardrail tests**

1. Update `tests/lightThemeTokens.test.ts`:
   - Replace the old `:where(:root:not(.dark))` presence assertions with explicit retirement assertions: `expect(cssContent).not.toContain(':where(:root:not(.dark))')` and `expect(cssContent).not.toContain(':root:not(.dark)')`.
2. Append to `tests/themeColorSystem.test.ts` (Review Focus #5):
   - **Programmatic WCAG 2.1 Contrast Suite**:
     - Parse Light (`:root { ... }`) and Dark (`:root.dark, :root[data-theme='dark'] { ... }`) CSS custom properties directly from `ui/src/index.css`.
     - Implement a pure alpha-compositing relative-luminance contrast calculator in the test file.
     - Assert ≥ **4.5:1** for every Light and Dark pair:
       - `--text-primary`, `--text-secondary`, `--text-muted`, `--accent-text` on both `--bg-surface` and `--bg-surface-sub` (and `--text-muted` on `--bg-canvas`).
       - `#ffffff` on `--accent-fill`.
       - `--status-{success,warning,danger,info}-text` over alpha-composited `--status-{success,warning,danger,info}-bg` on `--bg-surface`.
     - Assert ≥ **3.0:1** for all 7 `DASHBOARD_MODEL_PALETTES.light` colors on Light `--bg-surface` and all 7 `DASHBOARD_MODEL_PALETTES.dark` colors on Dark `--bg-surface`.
   - **Whole-`ui/src` Static Regression Guard**:
     - Recursively read every `.tsx` file under `ui/src/` and assert:
       1. Zero occurrences of `bg-slate-800`, `bg-slate-900`, `bg-slate-950` (unprefixed) or `slate-` color utilities across `ui/src/components/` and `ui/src/App.tsx`.
       2. Zero bare `text-zinc-400` tokens on any line lacking a Light/Dark counterpart (`dark:text-` or `text-[var(`) on that line.
       3. Zero unpaired dark pastel text tokens (`(?<!dark:)\btext-(?:indigo|emerald|amber|rose|blue|purple|cyan|fuchsia)-(?:300|400)\b`) on lines without a `dark:text-` companion (excluding `hover:dark:`/`dark:hover:` prefixed tokens).
       4. Zero `#020617` / `#0f172a` in `ui/src/utils/monacoTheme.ts` and zero `:where(:root:not(.dark))` / `--color-primary-500` in `ui/src/index.css`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lightThemeTokens.test.ts tests/themeColorSystem.test.ts`
Expected: FAIL because `:where(:root:not(.dark))` is still present in `ui/src/index.css` (and surface any straggler class in any remaining `.tsx` file).

- [ ] **Step 3: Delete `:where(:root:not(.dark))` from `ui/src/index.css` and fix any remaining stragglers surfaced by the static scanner**

- Remove the entire `:where(:root:not(.dark)) { ... }` block from `ui/src/index.css`.
- If the whole-`ui/src` scanner reports any leftover `slate-*`, bare `text-zinc-400`, or unpaired `-300/-400` in any `.tsx` file (e.g. `AppErrorBoundary.tsx`, `EmbeddedWebView.tsx`, or any missed line), replace it cleanly with the matching semantic token.

- [ ] **Step 4: Run Prettier formatting and full verification pipeline**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck`: 0 errors (Worker + UI)
- `npm run format:check`: `All matched files use Prettier code style!`
- `npm test`: ALL test files & test cases PASS (0 failures, 0 skipped)
- `npm run build`: clean Vite bundle output in `dist/ui`

- [ ] **Step 5: Commit**

```bash
git add ui/src/index.css tests/lightThemeTokens.test.ts tests/themeColorSystem.test.ts
git commit -m "refactor(ui): retire :where light-theme patch and enforce WCAG + static color guardrails"
```
