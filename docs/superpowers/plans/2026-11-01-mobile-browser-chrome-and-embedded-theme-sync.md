# Mobile Browser Chrome & Embedded Theme Synchronization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure mobile browsers (iOS Safari, Android Chrome, WebViews) immediately repaint their top status/address bar and bottom toolbar/safe-area when toggling between Light and Dark themes without requiring a page refresh, while synchronizing `app-hub`'s active theme with embedded `<iframe />` web apps (`gt-hub`, `zashboard`, etc.) in real time.

**Architecture:** Extract pure, strictly typed theme resolution, browser chrome color calculation, and embedded URL/message helpers into `ui/src/theme/themeHelpers.ts`. Update `ui/index.html` and `ui/src/index.css` to declare `<meta name="color-scheme" content="light dark" />` and `<meta name="theme-color" content="#0c0e14" />`, bind `background-color: var(--bg-canvas)` to both `html` and `body`, and remove `transition-colors` on `<body>`. In `ui/src/theme/ThemeContext.tsx`, synchronously update `meta[name="theme-color"]` and root/body inline background colors on every theme change, and wire `ui/src/components/EmbeddedWebView.tsx` and `ui/src/App.tsx` so mobile bars and embedded iframes repaint in the same frame.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat Mobile Browser Chrome & Embedded Theme Sync design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).
- Preserve backward-compatible `useTheme()` exports (`theme`, `resolvedTheme`, `setTheme`, `toggleTheme`) in `ui/src/theme/ThemeContext.tsx`.

## Review Focus

- **Delayed `transition-colors` on `<body>`:** Mobile Safari samples `getComputedStyle(document.body).backgroundColor` at `t = 0ms` when a theme toggle occurs; `ui/index.html` must not have `transition-colors` or conflicting `bg-slate-50 dark:bg-slate-900` utilities on `<body>`.
- **Missing or cached `<meta name="theme-color">`:** iOS Safari 15–18+ and Android Chrome rely on `<meta name="theme-color">` to tint the top status bar and bottom address/navigation bar. `ThemeContext.tsx` must update `<meta name="theme-color">` dynamically (`#0c0e14` in dark mode, `#ffffff` in light mode) and set `document.documentElement.style.backgroundColor` and `document.body.style.backgroundColor` synchronously.
- **Semi-transparent mobile top/bottom fixed bars:** In `ui/src/App.tsx`, mobile `<header>` and bottom `<nav>` must use solid `bg-[var(--bg-surface)]` on mobile (`md:bg-[var(--bg-surface)]/95` on desktop) so iOS Safari does not reject bar color sampling due to alpha transparency over `overflow: hidden`.
- **Legacy 2-state `localStorage` lock (`gemini_proxy_theme`):** Using the new storage key `app_hub_theme_mode` ensures mobile devices previously locked to `'dark'` when the OS was in light mode now follow `matchMedia('(prefers-color-scheme: dark)')` by default until explicitly toggled.
- **Cross-origin `<iframe />` theme sync without full reload:** `EmbeddedWebView.tsx` must pass initial theme query params (`?theme=...&colorScheme=...`) on first load/reload and broadcast subsequent theme toggles via `contentWindow.postMessage` without resetting the iframe `src` mid-session.

---

### Task 1: Pure Theme Helpers & Unit Tests (`themeHelpers.ts` & `lightThemeTokens.test.ts`)

**Files:**
- Create: `ui/src/theme/themeHelpers.ts`
- Modify: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Produces in `ui/src/theme/themeHelpers.ts`:
  - `export type ThemeMode = 'dark' | 'light'`
  - `export type ResolvedTheme = 'dark' | 'light'`
  - `export const THEME_STORAGE_KEY = 'app_hub_theme_mode'`
  - `export const DARK_CHROME_COLOR = '#0c0e14'`
  - `export const LIGHT_CHROME_COLOR = '#ffffff'`
  - `export const DARK_CANVAS_COLOR = '#090a0f'`
  - `export const LIGHT_CANVAS_COLOR = '#f3f5f9'`
  - `export interface MinimalWindowLike { matchMedia?: (query: string) => { matches: boolean }; location?: { origin?: string } }`
  - `export interface MinimalStorageLike { getItem(key: string): string | null }`
  - `export interface EmbeddedThemeMessage { type: 'theme-change'; theme: ResolvedTheme; colorScheme: ResolvedTheme; colorMode: ResolvedTheme; isDark: boolean }`
  - `export function getBrowserChromeColor(resolvedTheme: ResolvedTheme): string`
  - `export function getBrowserCanvasColor(resolvedTheme: ResolvedTheme): string`
  - `export function resolveSystemTheme(win?: MinimalWindowLike | null): ResolvedTheme`
  - `export function getInitialTheme(win?: MinimalWindowLike | null, storage?: MinimalStorageLike | null): ResolvedTheme`
  - `export function buildEmbeddedThemeUrl(rawUrl: string, resolvedTheme: ResolvedTheme, baseOrigin?: string): string`
  - `export function createEmbeddedThemeMessage(resolvedTheme: ResolvedTheme): EmbeddedThemeMessage`

- [x] **Step 1: Add unit tests for browser chrome colors, system theme resolution, and embedded URL/message helpers in `tests/lightThemeTokens.test.ts`**

```ts
import {
  getBrowserChromeColor,
  getBrowserCanvasColor,
  resolveSystemTheme,
  getInitialTheme,
  buildEmbeddedThemeUrl,
  createEmbeddedThemeMessage,
} from '../ui/src/theme/themeHelpers';
```

And add test cases inside `describe('Light Mode Linear/Stripe Theme Tokens & CSS Architecture', ...)`:

```ts
  it('returns exact solid surface and canvas hex colors for mobile browser chrome synchronization', () => {
    expect(getBrowserChromeColor('dark')).toBe('#0c0e14');
    expect(getBrowserChromeColor('light')).toBe('#ffffff');
    expect(getBrowserCanvasColor('dark')).toBe('#090a0f');
    expect(getBrowserCanvasColor('light')).toBe('#f3f5f9');
  });

  it('resolves system theme via matchMedia and ignores legacy 2-state localStorage lock', () => {
    expect(
      resolveSystemTheme({
        matchMedia: (q: string) => ({ matches: q.includes('dark') ? false : true }),
      })
    ).toBe('light');
    expect(
      resolveSystemTheme({
        matchMedia: (q: string) => ({ matches: q.includes('dark') ? true : false }),
      })
    ).toBe('dark');

    const legacyStorage = {
      getItem: (k: string) => (k === 'gemini_proxy_theme' ? 'dark' : null),
    };
    const lightMobileWin = {
      matchMedia: (q: string) => ({ matches: q.includes('dark') ? false : true }),
    };
    expect(getInitialTheme(lightMobileWin, legacyStorage)).toBe('light');
  });

  it('builds theme-aware embedded URLs and postMessage payloads', () => {
    expect(buildEmbeddedThemeUrl('https://gt.example.com', 'dark')).toBe(
      'https://gt.example.com/?theme=dark&colorScheme=dark'
    );
    expect(buildEmbeddedThemeUrl('https://gt.example.com/#/setup?host=1', 'light')).toBe(
      'https://gt.example.com/?theme=light&colorScheme=light#/setup?host=1'
    );
    expect(createEmbeddedThemeMessage('dark')).toEqual({
      type: 'theme-change',
      theme: 'dark',
      colorScheme: 'dark',
      colorMode: 'dark',
      isDark: true,
    });
  });
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npm test -- tests/lightThemeTokens.test.ts`
Expected: FAIL (`Cannot find module '../ui/src/theme/themeHelpers'`)

- [x] **Step 3: Implement `ui/src/theme/themeHelpers.ts` with strict TypeScript types (zero `any`)**

Implement all exported constants, interfaces, and pure functions specified in the `Interfaces` section above.

- [x] **Step 4: Run the test to verify it passes**

Run: `npm test -- tests/lightThemeTokens.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/theme/themeHelpers.ts tests/lightThemeTokens.test.ts
git commit -m "$(cat <<'EOF'
feat(theme): add pure theme resolution, browser chrome color, and embedded sync helpers

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Mobile Browser Chrome Repaint & Embedded Iframe Sync (`index.html`, `index.css`, `ThemeContext.tsx`, `App.tsx`, `EmbeddedWebView.tsx`)

**Files:**
- Modify: `ui/index.html`
- Modify: `ui/src/index.css`
- Modify: `ui/src/theme/ThemeContext.tsx`
- Modify: `ui/src/App.tsx`
- Modify: `ui/src/components/EmbeddedWebView.tsx`
- Modify: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Consumes from `ui/src/theme/themeHelpers.ts`:
  - `getBrowserChromeColor`, `getBrowserCanvasColor`, `resolveSystemTheme`, `getInitialTheme`, `buildEmbeddedThemeUrl`, `createEmbeddedThemeMessage`, `THEME_STORAGE_KEY`, `ThemeMode`, `ResolvedTheme`
- Produces:
  - Dynamic `<meta name="theme-color">` and root/body background synchronization in `ui/src/theme/ThemeContext.tsx`
  - Solid mobile top/bottom bar surfaces in `ui/src/App.tsx`
  - Real-time URL + `postMessage` theme sync in `ui/src/components/EmbeddedWebView.tsx`

- [x] **Step 1: Add structural assertions in `tests/lightThemeTokens.test.ts` for `index.html`, `index.css`, `ThemeContext.tsx`, `App.tsx`, and `EmbeddedWebView.tsx`**

```ts
  it('declares color-scheme and theme-color meta tags in index.html and removes body transition-colors', () => {
    const htmlContent = fs.readFileSync(path.resolve(__dirname, '../ui/index.html'), 'utf-8');
    expect(htmlContent).toMatch(/<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/i);
    expect(htmlContent).toMatch(/<meta\s+name="theme-color"\s+content="#0c0e14"\s*\/?>/i);
    expect(htmlContent).not.toContain('transition-colors');
    expect(cssContent).toContain('color-scheme: light dark;');
  });

  it('synchronizes meta[name="theme-color"] and html/body backgroundColor in ThemeContext and wires EmbeddedWebView', () => {
    const themeContextCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/theme/ThemeContext.tsx'),
      'utf-8'
    );
    const embeddedViewCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/EmbeddedWebView.tsx'),
      'utf-8'
    );
    expect(themeContextCode).toContain('meta[name="theme-color"]');
    expect(themeContextCode).toContain('getBrowserChromeColor');
    expect(themeContextCode).toContain('root.style.backgroundColor');
    expect(embeddedViewCode).toContain('useTheme');
    expect(embeddedViewCode).toContain('buildEmbeddedThemeUrl');
    expect(embeddedViewCode).toContain('postMessage');
    expect(embeddedViewCode).not.toContain('bg-white');
  });
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npm test -- tests/lightThemeTokens.test.ts`
Expected: FAIL on `<meta name="color-scheme">`, `<meta name="theme-color">`, `meta[name="theme-color"]`, and `EmbeddedWebView` assertions.

- [x] **Step 3: Update `ui/index.html`, `ui/src/index.css`, `ui/src/theme/ThemeContext.tsx`, `ui/src/App.tsx`, and `ui/src/components/EmbeddedWebView.tsx`**

1. In `ui/index.html`:
   - Add `<meta name="color-scheme" content="light dark" />` and `<meta name="theme-color" content="#0c0e14" />` in `<head>`.
   - Change `<body>` class to `class="bg-[var(--bg-canvas)] text-[var(--text-primary)]"`.
2. In `ui/src/index.css`:
   - Set `:root { color-scheme: light dark; }` and add `:root[data-theme='light'] { color-scheme: light; }`.
   - Update `body { background-color: var(--bg-canvas); ... }` to `html, body { background-color: var(--bg-canvas); color: var(--text-primary); ... }`.
3. In `ui/src/theme/ThemeContext.tsx`:
   - Import helpers from `./themeHelpers` and re-export them.
   - Implement `applyThemeToRootDocument(resolved: ResolvedTheme)`:
     - Toggle `.dark` class, set `data-theme`, set `root.style.colorScheme = resolved`.
     - Set `root.style.backgroundColor = getBrowserChromeColor(resolved)` and `document.body.style.backgroundColor = getBrowserCanvasColor(resolved)`.
     - Query `document.querySelectorAll('meta[name="theme-color"]')`; update `meta.setAttribute('content', getBrowserChromeColor(resolved))` on all existing tags (or create and append one to `document.head` if none exist).
   - Call `applyThemeToRootDocument(resolvedTheme)` synchronously during render and inside `useEffect([resolvedTheme])`.
   - Listen to `window.matchMedia('(prefers-color-scheme: dark)')` changes to keep system theme in sync.
4. In `ui/src/App.tsx`:
   - Update `<header>` class from `bg-[var(--bg-surface)]/95` to `bg-[var(--bg-surface)] md:bg-[var(--bg-surface)]/95`.
   - Update mobile bottom `<nav>` class from `bg-[var(--bg-surface)]/95` to `bg-[var(--bg-surface)]`.
5. In `ui/src/components/EmbeddedWebView.tsx`:
   - Consume `useTheme()`, compute initial `themedSrc` via `buildEmbeddedThemeUrl(app.url, initialUrlTheme)`, and send `createEmbeddedThemeMessage(resolvedTheme)` via `iframeRef.current?.contentWindow?.postMessage(..., '*')` on `onLoad` and whenever `resolvedTheme` changes.
   - Replace `bg-white` on `<iframe>` with `bg-[var(--bg-canvas)]` and `style={{ colorScheme: resolvedTheme }}`.

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all 15 test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/index.html ui/src/index.css ui/src/theme/ThemeContext.tsx ui/src/App.tsx ui/src/components/EmbeddedWebView.tsx tests/lightThemeTokens.test.ts docs/superpowers/plans/2026-11-01-mobile-browser-chrome-and-embedded-theme-sync.md
git commit -m "$(cat <<'EOF'
fix(theme): sync mobile browser top/bottom chrome colors and embedded iframe theme in real time

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
