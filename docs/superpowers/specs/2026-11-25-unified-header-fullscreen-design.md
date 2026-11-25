# Unified Global Header, App-Wide Fullscreen & External App Card Actions Design Spec

**Date:** 2026-11-25
**Scope:** Unify the global application header across all views (removing separate internal vs. external app header branches), introduce a global desktop fullscreen toggle (Browser Fullscreen API + edge-to-edge workspace), and add a direct "Open in New Window" action on external app cards in `DiscoverHubView`.

---

## 1. Problem Statement & Goals

### 1.1 Current Issues
1. **Divergent Global Headers (`ui/src/App.tsx`)**: The global `<header>` currently forks into two separate right-side control branches (`discoverSubView === 'embeddedWeb'` vs. all other views). This causes inconsistent toolbars between internal apps (`PlaygroundView`, `AgentGroupChatView`) and external apps (`EmbeddedWebView`), duplicates desktop utility menu & mobile More menu markup, and previously led to controls like `EffortSelector` and `Settings` drifting out of sync.
2. **Embedded-Only Fullscreen & Clutter**: Fullscreen mode (`isEmbeddedFullscreen`) is restricted to external embedded apps, while external-only buttons (`embed-refresh-btn`, `embed-open-external-btn`, `embed-edit-btn` and mobile `mobile-more-embed-*`) bloat `App.tsx` even though external app editing already lives in `DiscoverConfigModal`.
3. **Missing Direct External Launch on Discover Cards**: Users browsing `DiscoverHubView` must enter an embedded iframe first just to open an external custom web app in a new browser tab.

### 1.2 Design Goals & Constraints
- **One Unified Global Header**: Eliminate the `embeddedWeb` right-bar fork completely. Every view that renders the global `<header>` shows the exact same layout and controls.
- **Preserve Mobile Immersive Chat Choreography**: On `< md`, internal chat views (`playground`, `agentGroupChat`) continue hiding the global `<header>` (`isMobileImmersiveChat ? 'hidden md:flex' : 'flex'`) so their single-row mobile chat headers remain clean without double stacking.
- **Global Desktop Fullscreen (`Browser Fullscreen API + Edge-to-Edge`)**: Provide a single unified desktop fullscreen button (`data-testid="header-fullscreen-btn"`) in the global header usable across every tab, combining native browser fullscreen with edge-to-edge workspace layout and graceful fallback when the Fullscreen API is unavailable or blocked.
- **External App Card New-Window Button**: Expose a direct "Open in New Window" (`ExternalLink`) button on every custom external app card in `DiscoverHubView` (desktop cards & mobile list rows) without breaking in-app embedded launch on card click.
- **Strict TypeScript Hygiene**: Zero new `any` types (`AGENTS.md` Constraint 3).

---

## 2. Architecture & Component Design

### 2.1 Unified Global Header (`ui/src/App.tsx`)

Remove the `activeTab === 'discover' && discoverSubView === 'embeddedWeb' && activeEmbeddedApp ? (...) : (...)` branch in `<header>` so all non-immersive views share one single right-hand control bar:

- **Left Zone (Unchanged Structure):**
  - **Desktop (`hidden md:flex`)**: Brand button (`App Hub`) + hairline divider + horizontal 3-tab nav (`dashboard`, `logs`, `discover`) + contextual Discover sub-view breadcrumb (`/ 发现 / <subViewName>`). Clicking the Discover breadcrumb returns to `'hub'` (without force-exiting global fullscreen).
  - **Mobile (`md:hidden`)**: Secondary-view Back button (`data-testid="embed-back-btn"`) + title + conditional `EffortSelector` (`mobileShellState.showEffortSelectorOnMobile`), OR primary-view Logo + active tab title + `EffortSelector`.
- **Right Zone (Single Unified Bar for ALL Views):**
  1. **Context Group:**
     - Desktop `<EffortSelector />` (`hidden md:inline-flex shrink-0`)
     - `<HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />`
  2. **Quick Tools Group:**
     - `<HeaderQuickTranslate adminKey={adminKey} presetModels={playgroundModels} />`
     - `<HeaderNotifications adminKey={adminKey} liveNotification={latestNotification} refreshTrigger={refreshTrigger} />`
     - **Desktop Refresh (`hidden md:inline-flex h-8 w-8 ui-btn-ghost`)**: Calls unified `handleRefresh()`.
     - **Desktop Fullscreen Toggle (`hidden md:inline-flex h-8 w-8 ui-btn-ghost`, `data-testid="header-fullscreen-btn"`)**: Calls `handleToggleFullscreen()`, showing `<Minimize2 />` (`t('discover.exitFullscreen', '退出全屏')`) when `isAppFullscreen` is true and `<Maximize2 />` (`t('discover.fullscreen', '全屏沉浸')`) when false.
  3. **System Group:**
     - **Desktop Settings (`hidden md:inline-flex h-8 w-8 ui-btn-ghost`)**: Opens `ConfigModal`.
     - **Desktop Theme Switcher (`hidden md:inline-flex`)**: `<ThemeSwitcher variant="header" />`.
     - **Desktop Utility Menu (`hidden md:block`, `ref={desktopMenuRef}`, `data-testid="desktop-utility-menu-trigger"`)**: Single instance containing `gateway-health-row`, Language switch, GitHub external link, and Logout.
  4. **Mobile Primary & More Controls (`md:hidden`):**
     - Primary views (`!isMobileDetailActive`): mobile Refresh + mobile Settings buttons.
     - Single Mobile More Menu (`ref={moreMenuRef}`, `data-testid="mobile-more-menu-trigger"`):
       - When `isMobileDetailActive` (covers `logDetail`, `embeddedWeb`, etc.): unified **Refresh** (`handleRefresh()`) + **Settings** + divider.
       - Always: Theme toggle, Language switch, GitHub external link, divider, Logout.
       - Removed completely: `embed-refresh-btn`, `embed-open-external-btn`, `embed-fullscreen-btn`, `embed-edit-btn`, `mobile-more-embed-refresh`, `mobile-more-embed-external`, `mobile-more-embed-edit`.

- **Unified `handleRefresh()` Behavior:**
  - When `activeTab === 'discover' && discoverSubView === 'embeddedWeb' && activeEmbeddedApp`:
    - Sets `isRefreshing = true`, increments `embeddedReloadKey` (`setEmbeddedReloadKey((prev) => prev + 1)`) to reload the active iframe cleanly, and resets `isRefreshing` after 600ms.
  - On all other views:
    - Retains existing behavior (`setRefreshTrigger((prev) => prev + 1)`, refreshes `/api/admin/status` and `/api/admin/probe?force=1`).

- **Dead Code Removal in `App.tsx`:**
  - Remove `isEditEmbeddedAppModalOpen` state, `CustomWebAppModal` lazy import/mount, `upsertCustomAppInList`/`deleteCustomAppInList`/`saveRemoteDiscoverApps`/`loadDiscoverApps` imports, and `Edit3` icon import from `App.tsx` (custom app add/edit/delete remains fully functional inside `DiscoverHubView` → `DiscoverConfigModal` / `CustomWebAppModal`).
  - Keep `EmbeddedWebView`'s `onEditApp` optional prop untouched for interface compatibility (simply do not pass it from `App.tsx`).

---

### 2.2 Global Fullscreen Helper & Workspace Layout (`ui/src/utils/fullscreenHelper.ts`, `App.tsx`, `PlaygroundView.tsx`)

Create a focused, strongly-typed pure helper module `ui/src/utils/fullscreenHelper.ts` to isolate browser Fullscreen API interactions and make them unit-testable in Node/Vitest without DOM globals:

```ts
export interface FullscreenElementLike {
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export interface FullscreenDocumentLike {
  fullscreenElement?: Element | object | null;
  webkitFullscreenElement?: Element | object | null;
  documentElement?: FullscreenElementLike | null;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
}

export function isNativeFullscreenActive(doc?: FullscreenDocumentLike | null): boolean;
export async function enterNativeFullscreen(doc?: FullscreenDocumentLike | null): Promise<boolean>;
export async function exitNativeFullscreen(doc?: FullscreenDocumentLike | null): Promise<boolean>;
```

**State & Synchronization Rules in `App.tsx`:**
1. State: `const [isAppFullscreen, setIsAppFullscreen] = useState<boolean>(false);`
2. **Toggle handler (`handleToggleFullscreen`)**:
   - If `!isAppFullscreen`: sets `isAppFullscreen = true`, then calls `void enterNativeFullscreen(document)`. If the browser supports Fullscreen API and allows it, enters OS/browser fullscreen; if unsupported or rejected (e.g., headless browser, restricted iframe, user agent policy), stays in `isAppFullscreen = true` (graceful fallback to edge-to-edge workspace, never throws).
   - If `isAppFullscreen`: sets `isAppFullscreen = false`, then calls `void exitNativeFullscreen(document)` if `isNativeFullscreenActive(document)` is true.
3. **Browser `fullscreenchange` Synchronization:**
   - Register listeners for both `'fullscreenchange'` and `'webkitfullscreenchange'` on `document`.
   - Track whether native fullscreen was actually entered (`wasNativeFullscreenRef.current = true` whenever `isNativeFullscreenActive(document)` becomes `true`).
   - When `fullscreenchange` fires and `isNativeFullscreenActive(document)` transitions from `true` → `false` (for example, user presses `Esc` or exits via OS chrome), reset `wasNativeFullscreenRef.current = false` and set `isAppFullscreen = false`.
4. **Fallback `Escape` Key Handler:**
   - When `isAppFullscreen === true` and `!isNativeFullscreenActive(document)` (fallback edge-to-edge mode without native fullscreen), pressing `Escape` sets `isAppFullscreen = false` (provided no modal like `ConfigModal` is open; `ConfigModal` handles its own `Escape` independently).
5. **Tab Switching & Navigation Persistence:**
   - Switching tabs (`handleTabChange`) or navigating within Discover (`handleSelectDiscoverTool`, `handleSelectCustomApp`, clicking the Discover breadcrumb) **does NOT reset `isAppFullscreen`**, so global fullscreen persists seamlessly across all views until explicitly exited.
   - Logging out (`handleLogout`) cleanly exits fullscreen (`setIsAppFullscreen(false)` + `void exitNativeFullscreen(document)`).

**Workspace `<main>` Layout under `isAppFullscreen`:**
- **Workbench Views** (`isWorkbenchTab`: `logs`, `playground`, `agentGroupChat`, `embeddedWeb`):
  - When `isAppFullscreen` is true: `<main>` uses `p-0 flex flex-col h-full overflow-hidden` (edge-to-edge on desktop and mobile).
  - Pass `isFullscreen={isAppFullscreen}` to `EmbeddedWebView` (already strips `md:border md:rounded-2xl md:shadow-sm` when true) and add optional `isFullscreen?: boolean` prop to `PlaygroundView` so it strips `md:rounded-xl md:border md:border-[var(--border-subtle)] md:shadow-sm` when `isFullscreen` is true (`AgentGroupChatView` is already edge-to-edge with no outer border/rounding).
  - When `isAppFullscreen` is false: preserves existing responsive paddings (`isMobileDetailActive ? 'p-0 md:p-6 flex flex-col h-full overflow-hidden' : 'p-2 sm:p-4 md:p-6 flex flex-col h-full overflow-hidden'`), keeping mobile external apps edge-to-edge by default (`p-0` + `EmbeddedWebView`'s `border-0 rounded-none` on `< md`).
- **Scrollable Views** (`dashboard`, `discover` hub):
  - When `isAppFullscreen` is true: `<main>` keeps `overflow-y-auto overscroll-contain` with compact padding (`p-3 sm:p-4`) so long pages remain scrollable while gaining wider viewport area.
  - When `isAppFullscreen` is false: preserves `p-2.5 sm:p-4 md:p-6 overflow-y-auto overscroll-contain`.

---

### 2.3 External App Card "Open in New Window" Action (`ui/src/components/DiscoverHubView.tsx`)

Add a direct new-window trigger strictly for external custom apps (`app.type === 'custom' && Boolean(app.url)`):

- **Helper (`handleOpenExternalApp`)**:
  ```ts
  const handleOpenExternalApp = (e: React.MouseEvent, rawUrl?: string) => {
    e.stopPropagation();
    if (!rawUrl || typeof window === 'undefined') return;
    window.open(rawUrl, '_blank', 'noopener,noreferrer');
  };
  ```
- **Desktop Custom App Card (`hidden md:block`, inside card footer):**
  - Left side keeps `<span>{t('discover.launch', '立即启动')}</span>` (clicking anywhere on the card launches the embedded view).
  - Right side:
    - For **external custom apps (`app.type === 'custom' && app.url`)**: renders a dedicated clickable ghost button:
      - `type="button"`
      - `data-testid={`discover-open-external-${app.id}`}`
      - `onClick={(e) => handleOpenExternalApp(e, app.url)}`
      - `title={t('discover.openExternal', '在新窗口打开')}`
      - `aria-label={t('discover.openExternal', '在新窗口打开')}`
      - Crisp Obsidian pill/ghost styling (`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] transition-colors`) with `<ExternalLink className="w-3.5 h-3.5 shrink-0" />` + `<span>{t('discover.openExternal', '在新窗口打开')}</span>`.
    - For **built-in apps (`playground`, `agentGroupChat`)**: keeps the clean `<ArrowUpRight className="w-4 h-4 ..." />` indicator.
- **Mobile Custom App List Row (`md:hidden`):**
  - Convert each row wrapper from `<button>` to `<div role="button" tabIndex={0}>` (supporting `onClick` and `Enter`/`Space` keyboard activation) so the nested external-open `<button>` is valid, accessible HTML without button-in-button nesting.
  - For external custom apps (`app.type === 'custom' && app.url`), render a compact right-side `<button type="button" data-testid={`discover-mobile-open-external-${app.id}`} onClick={(e) => handleOpenExternalApp(e, app.url)} title={t('discover.openExternal', '在新窗口打开')} aria-label={t('discover.openExternal', '在新窗口打开')}>` with `<ExternalLink className="w-4 h-4" />` immediately before `<ChevronRight />`.

---

## 3. Files Modified & Test Plan

### 3.1 Production Files
- **Create:** `ui/src/utils/fullscreenHelper.ts` — pure Browser Fullscreen API helper (`isNativeFullscreenActive`, `enterNativeFullscreen`, `exitNativeFullscreen`).
- **Modify:** `ui/src/App.tsx` — remove `embeddedWeb` header & mobile menu branch, unify global header with `header-fullscreen-btn` and view-aware `handleRefresh`, wire `isAppFullscreen` + `fullscreenchange` + `Escape` fallback, remove dead embedded edit modal wiring.
- **Modify:** `ui/src/components/DiscoverHubView.tsx` — add `ExternalLink` "Open in New Window" button to desktop external app cards and mobile external app rows (`noopener,noreferrer`, `stopPropagation`), fix mobile row container semantics (`div[role="button"]`).
- **Modify:** `ui/src/components/PlaygroundView.tsx` — accept optional `isFullscreen?: boolean` prop to drop desktop outer border/rounding when in global fullscreen.

### 3.2 Test Updates & Additions
- **Create:** `tests/fullscreenHelper.test.ts` — unit tests covering:
  - Standard `requestFullscreen` / `exitFullscreen` / `fullscreenElement`
  - Safari `webkitRequestFullscreen` / `webkitExitFullscreen` / `webkitFullscreenElement`
  - Missing API & rejected Promise graceful fallback (returns `false`, never throws)
  - `App.tsx` unified header invariants (no `embeddedWeb` right-bar fork, single `header-fullscreen-btn`, `fullscreenchange` listener, `isAppFullscreen` preserves scrolling on non-workbench views, `handleRefresh` reloads `embeddedReloadKey` when on `embeddedWeb`)
  - `DiscoverHubView.tsx` external app card new-window button invariants (`discover-open-external-`, `discover-mobile-open-external-`, `stopPropagation`, `noopener,noreferrer`, no nested `<button>` inside `<button>`).
- **Modify:** `tests/mobileViewportHelper.test.ts` — update the superseded `embeddedWeb` header test block (lines 618–640) to assert unified header (`header-fullscreen-btn` hidden on mobile, `mobile-more-menu-trigger` unified, `EmbeddedWebView` edge-to-edge on mobile) while preserving all pure `mobileViewportHelper` unit tests (`getInitialEmbeddedFullscreen`, `resolveNextStateAfterMobileBack`, viewport sync, chat shell) untouched.
- **Modify:** `tests/obsidianUiPhase1.test.ts` — update lines 53–58 and 76–87 from old `embed-fullscreen-btn` / `embeddedWeb` branch checks to assert the unified global header (`header-fullscreen-btn`, single `<EffortSelector`, single desktop `Settings` button, zero `embeddedWeb` header fork).
- **Verification:** `npm run check` (`typecheck` + `format:check` + `vitest`) and `npm run build`.
