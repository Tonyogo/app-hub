# Unified Global Header, App-Wide Fullscreen & External App Card Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate the separate internal vs. external app global header fork in `App.tsx`, add a unified desktop fullscreen toggle (Browser Fullscreen API + edge-to-edge workspace with graceful fallback) across all views, and place a direct "Open in New Window" action on external custom app cards in `DiscoverHubView`.

**Architecture:** Extract Browser Fullscreen API and `<main>` workspace class resolution into a pure, unit-testable `ui/src/utils/fullscreenHelper.ts` module, add non-bubbling external-open triggers on custom app cards in `DiscoverHubView.tsx`, then collapse the dual right-bar branch in `App.tsx` into one unified header wired to `isAppFullscreen` and view-aware `handleRefresh` while preserving mobile immersive chat choreography.

**Tech Stack:** React 18, TypeScript 5.4 (strict, zero new `any`), Tailwind CSS 3.4, Lucide React icons, Vite 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-25-unified-header-fullscreen-design.md`

## Global Constraints

- **TypeScript strictness:** Zero new `any` types in modified or added code (`AGENTS.md` Constraint 3).
- **Single unified global header:** Zero `discoverSubView === 'embeddedWeb'` right-bar or mobile `⋯` menu branching in `ui/src/App.tsx`; remove `embed-refresh-btn`, `embed-open-external-btn`, `embed-fullscreen-btn`, `embed-edit-btn`, `mobile-more-embed-*`, and dead `CustomWebAppModal` wiring from `App.tsx`.
- **Unified fullscreen trigger:** Desktop header renders one `data-testid="header-fullscreen-btn"` (`hidden md:inline-flex`), combining native Browser Fullscreen API (`requestFullscreen` / `webkitRequestFullscreen`) with edge-to-edge workspace layout and graceful fallback.
- **Mobile preservation:** Keep `isMobileImmersiveChat ? 'hidden md:flex' : 'flex'` header hiding on mobile internal chats (`playground` / `agentGroupChat`), mobile secondary `< Back` bar, conditional mobile `EffortSelector`, bottom 3-tab nav, `visualViewport` guards, and existing pure unit tests in `mobileViewportHelper.ts`.
- **External app cards:** Strictly render `discover-open-external-${app.id}` (desktop) and `discover-mobile-open-external-${app.id}` (mobile) only when `app.type === 'custom' && app.url`, using `e.stopPropagation()` and `window.open(rawUrl, '_blank', 'noopener,noreferrer')`.
- **Formatting & verification:** `npm run format:check`, `npm run check`, and `npm run build` must all pass cleanly.

## Review Focus

1. **Scroll lock on Dashboard / Discover Hub in fullscreen:** `resolveMainWorkspaceClass` must keep `overflow-y-auto overscroll-contain` for non-workbench tabs (`dashboard`, `discover` hub) during `isAppFullscreen === true` while workbench tabs (`logs`, `playground`, `agentGroupChat`, `embeddedWeb`) get `p-0 flex flex-col h-full overflow-hidden`. *(Pinned in Task 1)*
2. **Browser rejects or lacks Fullscreen API (headless / sandboxed iframe / iOS):** `enterNativeFullscreen` and `exitNativeFullscreen` must catch rejected promises and missing methods, returning `false` without throwing so fallback edge-to-edge fullscreen still works and exits on `Escape`. *(Pinned in Task 1)*
3. **`Escape` key while `ConfigModal` is open in fallback fullscreen:** Pressing `Escape` when `isConfigModalOpen === true` must not exit `isAppFullscreen` prematurely while closing `ConfigModal`. *(Pinned in Task 3)*
4. **External app card button bubbling & invalid nested `<button>` on mobile:** Clicking the new-window button must call `e.stopPropagation()` so it does not also open the embedded iframe, and mobile rows must use `<div role="button" tabIndex={0}>` instead of nesting `<button>` inside `<button>`. *(Pinned in Task 2)*
5. **Unified Refresh inside an external app:** Clicking Refresh (desktop icon or mobile `⋯` menu) while on `embeddedWeb` must increment `embeddedReloadKey` to reload the iframe rather than skipping iframe refresh. *(Pinned in Task 3)*

---

## File Structure

| File | Responsibility |
| --- | --- |
| `ui/src/utils/fullscreenHelper.ts` | Pure Browser Fullscreen API wrapper (`isNativeFullscreenActive`, `enterNativeFullscreen`, `exitNativeFullscreen`) + `<main>` workspace class resolver (`resolveMainWorkspaceClass`). |
| `ui/src/components/DiscoverHubView.tsx` | Add `ExternalLink` "Open in New Window" button on desktop custom app cards and mobile custom app rows (converting mobile row wrapper to accessible `div[role="button"]`). |
| `ui/src/components/PlaygroundView.tsx` | Accept optional `isFullscreen?: boolean` prop to drop desktop outer border/radius when app-wide fullscreen is active. |
| `ui/src/App.tsx` | Unify global `<header>` and mobile `⋯` menu across all views, integrate `isAppFullscreen` + `header-fullscreen-btn` + `fullscreenchange`/`Escape` sync, make `handleRefresh` reload `embeddedReloadKey` on `embeddedWeb`, remove dead embedded edit modal code. |
| `tests/fullscreenHelper.test.ts` | Unit tests for `fullscreenHelper.ts`, `DiscoverHubView` external-open cards, and unified header / fullscreen integration in `App.tsx`. |
| `tests/mobileViewportHelper.test.ts` | Update superseded lines 618–640 from old `embed-*` header branch checks to unified header & mobile edge-to-edge assertions. |
| `tests/obsidianUiPhase1.test.ts` | Update superseded lines 53–58 and 76–87 from old `embed-fullscreen-btn` / `embeddedWeb` branch checks to unified global header assertions. |

---

### Task 1: Pure Browser Fullscreen API & Workspace Class Helper (`ui/src/utils/fullscreenHelper.ts`)

**Files:**
- Create: `ui/src/utils/fullscreenHelper.ts`
- Test: `tests/fullscreenHelper.test.ts`

**Interfaces:**
- Consumes: None (pure browser-safe helper module).
- Produces:
  - `export interface FullscreenElementLike { requestFullscreen?: () => Promise<void> | void; webkitRequestFullscreen?: () => Promise<void> | void; }`
  - `export interface FullscreenDocumentLike { fullscreenElement?: Element | object | null; webkitFullscreenElement?: Element | object | null; documentElement?: FullscreenElementLike | null; exitFullscreen?: () => Promise<void> | void; webkitExitFullscreen?: () => Promise<void> | void; }`
  - `export interface MainWorkspaceClassInput { isAppFullscreen: boolean; isWorkbenchTab: boolean; isMobileDetailActive: boolean; }`
  - `export function isNativeFullscreenActive(doc?: FullscreenDocumentLike | null): boolean`
  - `export async function enterNativeFullscreen(doc?: FullscreenDocumentLike | null): Promise<boolean>`
  - `export async function exitNativeFullscreen(doc?: FullscreenDocumentLike | null): Promise<boolean>`
  - `export function resolveMainWorkspaceClass(input: MainWorkspaceClassInput): string`

- [ ] **Step 1: Write failing unit tests in `tests/fullscreenHelper.test.ts`**

Create `tests/fullscreenHelper.test.ts` pinning standard API, Safari webkit prefix, rejected/missing API graceful fallback (Review Focus #2), and `resolveMainWorkspaceClass` across workbench vs. scrollable vs. mobile detail views (Review Focus #1):

```ts
import { describe, it, expect, vi } from 'vitest';
import {
  isNativeFullscreenActive,
  enterNativeFullscreen,
  exitNativeFullscreen,
  resolveMainWorkspaceClass,
  type FullscreenDocumentLike,
} from '../ui/src/utils/fullscreenHelper';

describe('fullscreenHelper — Browser Fullscreen API & fallback', () => {
  it('detects standard and webkit native fullscreen state cleanly', () => {
    expect(isNativeFullscreenActive(null)).toBe(false);
    expect(isNativeFullscreenActive({})).toBe(false);
    expect(isNativeFullscreenActive({ fullscreenElement: {} })).toBe(true);
    expect(isNativeFullscreenActive({ webkitFullscreenElement: {} })).toBe(true);
  });

  it('calls standard requestFullscreen and exitFullscreen when available', async () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    const doc: FullscreenDocumentLike = {
      documentElement: { requestFullscreen },
      exitFullscreen,
      fullscreenElement: {},
    };

    expect(await enterNativeFullscreen(doc)).toBe(true);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    expect(await exitNativeFullscreen(doc)).toBe(true);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('falls back to Safari webkitRequestFullscreen / webkitExitFullscreen', async () => {
    const webkitRequestFullscreen = vi.fn();
    const webkitExitFullscreen = vi.fn();
    const doc: FullscreenDocumentLike = {
      documentElement: { webkitRequestFullscreen },
      webkitExitFullscreen,
      webkitFullscreenElement: {},
    };

    expect(await enterNativeFullscreen(doc)).toBe(true);
    expect(webkitRequestFullscreen).toHaveBeenCalledTimes(1);

    expect(await exitNativeFullscreen(doc)).toBe(true);
    expect(webkitExitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('returns false without throwing when API is missing, inactive on exit, or rejects', async () => {
    expect(await enterNativeFullscreen(null)).toBe(false);
    expect(await enterNativeFullscreen({})).toBe(false);
    expect(await exitNativeFullscreen({})).toBe(false);

    const failingDoc: FullscreenDocumentLike = {
      documentElement: {
        requestFullscreen: vi.fn().mockRejectedValue(new Error('NotAllowedError')),
      },
      exitFullscreen: vi.fn().mockRejectedValue(new Error('ExitFailed')),
      fullscreenElement: {},
    };
    expect(await enterNativeFullscreen(failingDoc)).toBe(false);
    expect(await exitNativeFullscreen(failingDoc)).toBe(false);
  });
});

describe('fullscreenHelper — resolveMainWorkspaceClass', () => {
  it('uses edge-to-edge p-0 overflow-hidden for workbench tabs in fullscreen and preserves scrolling for non-workbench tabs', () => {
    expect(
      resolveMainWorkspaceClass({
        isAppFullscreen: true,
        isWorkbenchTab: true,
        isMobileDetailActive: false,
      })
    ).toBe('p-0 flex flex-col h-full overflow-hidden');

    expect(
      resolveMainWorkspaceClass({
        isAppFullscreen: true,
        isWorkbenchTab: false,
        isMobileDetailActive: false,
      })
    ).toBe('p-3 sm:p-4 overflow-y-auto overscroll-contain');
  });

  it('preserves standard non-fullscreen classes for mobile detail, workbench, and scrollable views', () => {
    expect(
      resolveMainWorkspaceClass({
        isAppFullscreen: false,
        isWorkbenchTab: true,
        isMobileDetailActive: true,
      })
    ).toBe('p-0 md:p-6 flex flex-col h-full overflow-hidden');

    expect(
      resolveMainWorkspaceClass({
        isAppFullscreen: false,
        isWorkbenchTab: true,
        isMobileDetailActive: false,
      })
    ).toBe('p-2 sm:p-4 md:p-6 flex flex-col h-full overflow-hidden');

    expect(
      resolveMainWorkspaceClass({
        isAppFullscreen: false,
        isWorkbenchTab: false,
        isMobileDetailActive: false,
      })
    ).toBe('p-2.5 sm:p-4 md:p-6 overflow-y-auto overscroll-contain');
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/fullscreenHelper.test.ts`
Expected: FAIL because `ui/src/utils/fullscreenHelper.ts` does not exist yet.

- [ ] **Step 3: Implement `ui/src/utils/fullscreenHelper.ts`**

Implement the exact exported interfaces and functions above:
- Resolve `doc` defaulting to `(globalThis as unknown as { document?: FullscreenDocumentLike }).document ?? null` when `doc === undefined`.
- `isNativeFullscreenActive`: returns `Boolean(targetDoc?.fullscreenElement || targetDoc?.webkitFullscreenElement)`.
- `enterNativeFullscreen`: invokes `targetDoc?.documentElement?.requestFullscreen?.()` (or `webkitRequestFullscreen?.()`), awaits the result inside `try/catch`, returns `true` if a fullscreen method existed and succeeded, `false` otherwise.
- `exitNativeFullscreen`: returns `false` immediately if `!isNativeFullscreenActive(targetDoc)`; otherwise invokes `targetDoc?.exitFullscreen?.()` (or `webkitExitFullscreen?.()`), awaits inside `try/catch`, returns `true` on success and `false` on missing API or error.
- `resolveMainWorkspaceClass`: returns the exact Tailwind class strings asserted in Step 1.

- [ ] **Step 4: Run test and typecheck to verify pass**

Run: `npx vitest run tests/fullscreenHelper.test.ts && npm run typecheck`
Expected: PASS with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/fullscreenHelper.ts tests/fullscreenHelper.test.ts
git commit -m "feat(ui): add pure browser fullscreen and workspace layout helper"
```

---

### Task 2: External App Card "Open in New Window" Button (`ui/src/components/DiscoverHubView.tsx`)

**Files:**
- Modify: `ui/src/components/DiscoverHubView.tsx`
- Test: `tests/fullscreenHelper.test.ts`

**Interfaces:**
- Consumes: Existing `DiscoverAppItem` (`type: 'builtin' | 'custom'`, `url?: string`) and i18n key `discover.openExternal`.
- Produces:
  - Desktop card external-open button (`data-testid={`discover-open-external-${app.id}`}`) strictly when `app.type === 'custom' && app.url`.
  - Mobile row external-open button (`data-testid={`discover-mobile-open-external-${app.id}`}`) inside an accessible `<div role="button" tabIndex={0}>` row (no button-in-button nesting).

- [ ] **Step 1: Add failing tests for `DiscoverHubView.tsx` external-open buttons in `tests/fullscreenHelper.test.ts`**

Append a `describe('DiscoverHubView — external app card new-window action', ...)` block to `tests/fullscreenHelper.test.ts` pinning Review Focus #4:

```ts
import fs from 'node:fs';
import path from 'node:path';

describe('DiscoverHubView — external app card new-window action', () => {
  const discoverPath = path.resolve(__dirname, '../ui/src/components/DiscoverHubView.tsx');

  it('renders dedicated non-bubbling external-open buttons with noopener,noreferrer only for custom apps with url', () => {
    const code = fs.readFileSync(discoverPath, 'utf-8');
    expect(code).toContain('ExternalLink');
    expect(code).toContain('discover-open-external-${app.id}');
    expect(code).toContain('discover-mobile-open-external-${app.id}');
    expect(code).toContain("app.type === 'custom' && app.url");
    expect(code).toContain('e.stopPropagation()');
    expect(code).toContain("'noopener,noreferrer'");
  });

  it('uses role="button" div for mobile app rows to avoid invalid nested <button> elements', () => {
    const code = fs.readFileSync(discoverPath, 'utf-8');
    expect(code).toMatch(/visibleApps\.map\(\(app\)\s*=>\s*\(\s*<div[\s\S]*?role="button"/);
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/fullscreenHelper.test.ts`
Expected: FAIL on both new `DiscoverHubView` assertions.

- [ ] **Step 3: Implement external-open buttons in `ui/src/components/DiscoverHubView.tsx`**

1. Import `ExternalLink` from `lucide-react`.
2. Add `handleOpenExternalApp = (e: React.MouseEvent, rawUrl?: string): void => { e.stopPropagation(); if (!rawUrl || typeof window === 'undefined') return; window.open(rawUrl, '_blank', 'noopener,noreferrer'); };`.
3. In the **mobile list (`md:hidden`)**:
   - Replace the row `<button>` with `<div key={app.id} role="button" tabIndex={0} onClick={() => handleLaunchApp(app)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleLaunchApp(app); } }} className="w-full flex items-center justify-between p-3.5 text-left active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors group cursor-pointer">`.
   - On the right side (before `<ChevronRight />`), when `app.type === 'custom' && app.url`, render a compact `<button type="button" data-testid={`discover-mobile-open-external-${app.id}`} onClick={(e) => handleOpenExternalApp(e, app.url)} title={t('discover.openExternal', '在新窗口打开')} aria-label={t('discover.openExternal', '在新窗口打开')} className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors shrink-0"><ExternalLink className="w-4 h-4" /></button>`.
4. In the **desktop card footer (`hidden md:block`)**:
   - Keep `<span>{t('discover.launch', '立即启动')}</span>` on the left.
   - On the right: when `app.type === 'custom' && app.url`, render `<button type="button" data-testid={`discover-open-external-${app.id}`} onClick={(e) => handleOpenExternalApp(e, app.url)} title={t('discover.openExternal', '在新窗口打开')} aria-label={t('discover.openExternal', '在新窗口打开')} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] transition-colors cursor-pointer"><ExternalLink className="w-3.5 h-3.5 shrink-0" /><span>{t('discover.openExternal', '在新窗口打开')}</span></button>`; otherwise keep `<ArrowUpRight className="w-4 h-4 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />`.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `npx vitest run tests/fullscreenHelper.test.ts tests/discoverAppsStorage.test.ts && npm run typecheck`
Expected: PASS with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/DiscoverHubView.tsx tests/fullscreenHelper.test.ts
git commit -m "feat(ui): add open-in-new-window action on external app cards in DiscoverHubView"
```

---

### Task 3: Unified Global Header & App-Wide Fullscreen Integration (`App.tsx`, `PlaygroundView.tsx`)

**Files:**
- Modify: `ui/src/components/PlaygroundView.tsx:89-99,1252-1255`
- Modify: `ui/src/App.tsx`
- Modify: `tests/fullscreenHelper.test.ts`
- Modify: `tests/mobileViewportHelper.test.ts:618-640`
- Modify: `tests/obsidianUiPhase1.test.ts:53-58,76-87`

**Interfaces:**
- Consumes: `isNativeFullscreenActive`, `enterNativeFullscreen`, `exitNativeFullscreen`, `resolveMainWorkspaceClass` from Task 1 (`ui/src/utils/fullscreenHelper.ts`).
- Produces:
  - `PlaygroundViewProps`: adds optional `isFullscreen?: boolean` (defaults to `false`).
  - `App.tsx`: single unified `<header>` with `data-testid="header-fullscreen-btn"` (`hidden md:inline-flex`), unified `handleRefresh` reloading `embeddedReloadKey` when on `embeddedWeb`, `isAppFullscreen` synchronized with `fullscreenchange`/`webkitfullscreenchange` and fallback `Escape` (guarded by `!isConfigModalOpen`).

- [ ] **Step 1: Add unified header & fullscreen tests in `tests/fullscreenHelper.test.ts` and update superseded branch assertions in `tests/mobileViewportHelper.test.ts` & `tests/obsidianUiPhase1.test.ts`**

1. Append `describe('App.tsx — Unified global header & app-wide fullscreen', ...)` in `tests/fullscreenHelper.test.ts` pinning Review Focus #3 and #5:

```ts
describe('App.tsx — Unified global header & app-wide fullscreen', () => {
  const appPath = path.resolve(__dirname, '../ui/src/App.tsx');
  const playgroundPath = path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx');

  it('removes the embeddedWeb right-header branch and mounts one unified header-fullscreen-btn', () => {
    const app = fs.readFileSync(appPath, 'utf-8');
    expect(app).not.toContain('data-testid="embed-refresh-btn"');
    expect(app).not.toContain('data-testid="embed-open-external-btn"');
    expect(app).not.toContain('data-testid="embed-fullscreen-btn"');
    expect(app).not.toContain('data-testid="embed-edit-btn"');
    expect(app).not.toContain('data-testid="mobile-more-embed-refresh"');
    expect(app).not.toContain('data-testid="mobile-more-embed-external"');
    expect(app).not.toContain('data-testid="mobile-more-embed-edit"');
    expect(app).toMatch(/data-testid="header-fullscreen-btn"[\s\S]*?hidden md:inline-flex/);
    expect(app.match(/data-testid="desktop-utility-menu-trigger"/g)?.length).toBe(1);
    expect(app.match(/data-testid="mobile-more-menu-trigger"/g)?.length).toBe(1);
  });

  it('wires fullscreenHelper, fullscreenchange sync, ConfigModal-safe Escape fallback, and embedded iframe refresh', () => {
    const app = fs.readFileSync(appPath, 'utf-8');
    expect(app).toContain("from './utils/fullscreenHelper'");
    expect(app).toContain('fullscreenchange');
    expect(app).toContain('webkitfullscreenchange');
    expect(app).toMatch(/Escape[\s\S]*?!isConfigModalOpen/);
    expect(app).toContain('resolveMainWorkspaceClass(');
    expect(app).toMatch(/discoverSubView === 'embeddedWeb'[\s\S]*?setEmbeddedReloadKey/);
  });

  it('supports optional isFullscreen prop on PlaygroundView for edge-to-edge desktop fullscreen', () => {
    const playground = fs.readFileSync(playgroundPath, 'utf-8');
    expect(playground).toContain('isFullscreen?: boolean');
    expect(playground).toContain('isFullscreen ?');
  });
});
```

2. In `tests/mobileViewportHelper.test.ts:618-640`, replace the superseded `embed-*` branch test with:

```ts
  it('ui/src/App.tsx uses a unified global header with desktop-only fullscreen toggle and edge-to-edge EmbeddedWebView on mobile', () => {
    const embeddedWebViewPath = path.resolve(__dirname, '../ui/src/components/EmbeddedWebView.tsx');
    const embeddedWebView = fs.readFileSync(embeddedWebViewPath, 'utf-8');

    expect(appTsx).toMatch(/data-testid="header-fullscreen-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toContain('data-testid="mobile-more-menu-trigger"');
    expect(appTsx).not.toContain('data-testid="mobile-more-embed-fullscreen"');

    expect(embeddedWebView).toContain(
      'border-0 rounded-none md:border md:border-[var(--border-subtle)] md:rounded-2xl md:shadow-sm'
    );
  });
```

3. In `tests/obsidianUiPhase1.test.ts`, update lines 53–58 and 76–87 to verify unified global fullscreen & single EffortSelector/Settings header without the removed `embeddedWeb` branch:

```ts
  it('uses unified desktop fullscreen control and workspace layout without sidebar offsets', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('data-testid="header-fullscreen-btn"');
    expect(app).toContain('resolveMainWorkspaceClass(');
    expect(app).not.toContain('md:pl-60');
  });
```

```ts
  it('renders one unified desktop header bar with EffortSelector and Settings across both internal and external apps', () => {
    const app = readUi('App.tsx');
    expect(app).not.toContain("discoverSubView === 'embeddedWeb' && activeEmbeddedApp ?");
    expect(app).toContain('<EffortSelector');
    expect(app).toMatch(
      /setIsConfigModalOpen\(true\)[\s\S]*?t\('nav\.configTitle'\)[\s\S]*?hidden md:inline-flex/
    );
  });
```

- [ ] **Step 2: Run tests to verify expected failures**

Run: `npx vitest run tests/fullscreenHelper.test.ts tests/mobileViewportHelper.test.ts tests/obsidianUiPhase1.test.ts`
Expected: FAIL on the new unified header & `PlaygroundView` assertions.

- [ ] **Step 3: Implement `PlaygroundView.tsx` optional `isFullscreen` prop and unify `App.tsx`**

1. **`ui/src/components/PlaygroundView.tsx`:**
   - Add `isFullscreen?: boolean;` to `PlaygroundViewProps` (default `isFullscreen = false`).
   - On the root container (`line 1253`), switch desktop border/rounding conditionally: `isFullscreen ? 'border-0 rounded-none' : 'md:rounded-xl md:border md:border-[var(--border-subtle)] md:shadow-sm'`.
2. **`ui/src/App.tsx`:**
   - Import `isNativeFullscreenActive`, `enterNativeFullscreen`, `exitNativeFullscreen`, `resolveMainWorkspaceClass` from `./utils/fullscreenHelper`.
   - Remove unused imports: `Edit3`, `CustomWebAppModal`, `upsertCustomAppInList`, `deleteCustomAppInList`, `saveRemoteDiscoverApps`, `loadDiscoverApps`, `getInitialEmbeddedFullscreen`.
   - Replace `isEmbeddedFullscreen` with `const [isAppFullscreen, setIsAppFullscreen] = useState<boolean>(false);` and `const wasNativeFullscreenRef = useRef<boolean>(false);`.
   - Remove `isEditEmbeddedAppModalOpen` state and the bottom `{isEditEmbeddedAppModalOpen && activeEmbeddedApp && ...}` modal block.
   - Add `handleToggleFullscreen`:
     - When entering (`!isAppFullscreen`): `setIsAppFullscreen(true)` and `void enterNativeFullscreen(document).then((entered) => { if (entered) wasNativeFullscreenRef.current = true; })`.
     - When exiting (`isAppFullscreen`): `wasNativeFullscreenRef.current = false`, `setIsAppFullscreen(false)`, and `void exitNativeFullscreen(document)`.
   - Sync `fullscreenchange` + `webkitfullscreenchange` on `document`:
     - If `isNativeFullscreenActive(document)` becomes `true`, set `wasNativeFullscreenRef.current = true` and `setIsAppFullscreen(true)`.
     - If it becomes `false` and `wasNativeFullscreenRef.current` was `true`, reset `wasNativeFullscreenRef.current = false` and `setIsAppFullscreen(false)`.
   - Fallback `Escape` key listener: when `e.key === 'Escape' && isAppFullscreen && !isConfigModalOpen && !isNativeFullscreenActive(document)`, call `setIsAppFullscreen(false)`.
   - Do NOT reset `isAppFullscreen` in `handleTabChange`, `handleSelectDiscoverTool`, `handleSelectCustomApp`, `handleMobileBack`, or Discover breadcrumb click; DO reset & call `void exitNativeFullscreen(document)` in `handleLogout`.
   - Update `handleRefresh` (depend on `activeTab`, `discoverSubView`, `activeEmbeddedApp`, `adminKey`, `syncEffortStateFromConfig`):
     - If `activeTab === 'discover' && discoverSubView === 'embeddedWeb' && activeEmbeddedApp`, set `isRefreshing = true`, increment `embeddedReloadKey`, reset `isRefreshing` after 600ms, and return early.
     - Otherwise run the existing status/probe/refreshTrigger refresh logic.
   - Replace the two right-header branches in `<header>` with ONE unified right action container containing:
     - Desktop `<EffortSelector />` (`hidden md:inline-flex shrink-0`)
     - `<HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />`
     - `<HeaderQuickTranslate adminKey={adminKey} presetModels={playgroundModels} />`
     - `<HeaderNotifications adminKey={adminKey} liveNotification={latestNotification} refreshTrigger={refreshTrigger} />`
     - Desktop Refresh button (`hidden md:inline-flex h-8 w-8 ui-btn-ghost`)
     - Desktop Fullscreen Toggle button (`data-testid="header-fullscreen-btn"`, `hidden md:inline-flex h-8 w-8 ui-btn-ghost`, `<Minimize2 />` vs `<Maximize2 />`)
     - Desktop Settings button (`hidden md:inline-flex h-8 w-8 ui-btn-ghost`)
     - Desktop `<ThemeSwitcher variant="header" />` (`hidden md:inline-flex`)
     - Single Desktop Utility Menu (`hidden md:block`, `ref={desktopMenuRef}`, `data-testid="desktop-utility-menu-trigger"`, with `gateway-health-row`, Language, GitHub, Logout)
     - Mobile Primary Refresh & Settings buttons (`!isMobileDetailActive`)
     - Single Mobile More Menu (`md:hidden`, `ref={moreMenuRef}`, `data-testid="mobile-more-menu-trigger"`, showing unified Refresh + Settings when `isMobileDetailActive`, plus Theme, Language, GitHub, Logout).
   - Apply `resolveMainWorkspaceClass({ isAppFullscreen, isWorkbenchTab, isMobileDetailActive })` on `<main>`.
   - Pass `isFullscreen={isAppFullscreen}` to `EmbeddedWebView` (drop `onEditApp`) and to `PlaygroundView` (after `presetModels={playgroundModels}`, preserving existing prop order before it).

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `npx vitest run tests/fullscreenHelper.test.ts tests/mobileViewportHelper.test.ts tests/obsidianUiPhase1.test.ts tests/discoverAppsStorage.test.ts tests/playgroundChatHelper.test.ts tests/lightThemeTokens.test.ts && npm run typecheck`
Expected: PASS across all test files with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/App.tsx ui/src/components/PlaygroundView.tsx tests/fullscreenHelper.test.ts tests/mobileViewportHelper.test.ts tests/obsidianUiPhase1.test.ts
git commit -m "feat(ui): unify global header across all apps and add app-wide desktop fullscreen"
```

---

### Task 4: Full Verification Pipeline & Build

**Files:**
- Verify only (or apply Prettier formatting if needed).

- [ ] **Step 1: Run formatting check & full verification pipeline**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck`: zero errors in both Worker and UI.
- `npm run format:check`: `All matched files use Prettier code style!`
- `npm test`: all 34 test files pass cleanly with zero failures or skipped assertions.
- `npm run build`: production UI bundle builds cleanly into `dist/ui`.

- [ ] **Step 2: Check `git status` and commit any formatting diff if needed**

```bash
git status -sb
```
Expected: clean working tree on feature branch (or ready to push/merge per user instruction).
