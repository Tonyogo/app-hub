# Discover Multi-App Split View (Max 3 Panes) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable desktop (`>= 768px`) users to display up to 3 distinct Discover apps (built-in AI workbenches and custom embedded web apps freely mixed) side-by-side with drag-to-resize, drag-to-reorder, per-pane refresh/focus/solo/close, and zero iframe reload.

**Architecture:** Introduce a pure workspace state machine (`discoverWorkspaceHelper.ts`) backed by a single unified Flex keep-alive stage (`DiscoverWorkspaceStage.tsx`) that mounts all built-in workbenches and the 3-slot LRU iframe pool in immutable DOM order. Visual ordering and widths are driven strictly via CSS `order` and percentage `flexBasis` so browsers never reparent or reload mounted iframes; inactive keep-alive slots retain `display: none` (`hidden`), `inert`, `tabIndex=-1`, and explicit blur isolation.

**Tech Stack:** React 18, TypeScript (strict, zero `any`), Tailwind CSS, Lucide React icons, Vitest (Node test environment).

**Spec:** `docs/superpowers/specs/2026-12-14-discover-multi-app-split-view-design.md`

## Global Constraints

- Desktop-only split view (`>= 768px` / `md:` breakpoint); mobile (`< 768px`) remains strictly single-app view with unchanged navigation and bottom bar.
- Maximum **3** simultaneous side-by-side panes (`MAX_DISCOVER_SPLIT_PANES = 3`); applications are strictly deduplicated by `app.id` (no duplicate instances of the same app).
- Zero iframe reload when toggling single/split view, adding/closing panes, reordering panes, resizing widths, or switching top-level tabs.
- Inactive keep-alive slots must remain completely isolated (`hidden` / `display: none`, `inert = true`, `aria-hidden="true"`, `tabIndex={-1}`, and `releaseEmbeddedIframeFocus()`).
- Zero `any` in new or modified TypeScript code; explicit return types on all exported helpers.
- All React hooks in `ui/src/App.tsx` must stay strictly before the first early return (`if (loading && isAuthenticated === null)`).
- Format compliance via Prettier (`npm run format:check`) and full test/typecheck/build pass (`npm run check && npm run build`).

## Review Focus

1. **Narrow desktop 3-pane resize clamping (768px viewport where `3 × 280px = 840px > 768px`):** `resizeAdjacentPanes` must cap `minPct` at `pairSum / 2` so dragging never produces negative widths, `NaN`, or a sum different from `100` — pinned in Task 1.
2. **LRU eviction while 2–3 custom embedded apps are simultaneously visible:** `activateEmbeddedPoolApp` must accept `protectedAppIds` and never evict a currently visible split custom app — pinned in Task 1.
3. **Cloud config deletion/disabling of the currently focused split pane while siblings remain:** `reconcileWorkspaceWithDiscoverApps` must drop only removed/disabled apps, re-normalize remaining widths to 100, reassign `focusedPaneId` to a surviving pane, and collapse to Hub only when 0 panes remain — pinned in Task 1.
4. **Mid-drag abort (window blur or unmount while dragging divider/header over cross-origin iframes):** `DiscoverWorkspaceStage` must clean up `window` pointer/blur listeners and unmount `discover-drag-shield` so the workspace never locks unclickable — pinned in Task 3.
5. **Discover Hub card "并列打开" click & keyboard bubbling:** clicking or pressing `Enter`/`Space` on the card's split button must `stopPropagation()` so it never triggers the parent card's single-open handler — pinned in Task 4.

---

### Task 1: Pure Workspace State Machine & Protected LRU Pool Eviction

**Files:**
- Create: `ui/src/utils/discoverWorkspaceHelper.ts`
- Modify: `ui/src/utils/embeddedAppPool.ts:36-111`
- Test: `tests/discoverWorkspace.test.ts`

**Interfaces:**
- Consumes: `CustomWebAppItem` (`ui/src/types/customWebApps.ts`), `DiscoverAppItem` & `DiscoverToolId` (`ui/src/types/discoverApps.ts`), `MobileDiscoverSubView` (`ui/src/utils/mobileViewportHelper.ts`).
- Produces (`ui/src/utils/discoverWorkspaceHelper.ts`):
  - Constants: `MAX_DISCOVER_SPLIT_PANES = 3`, `MIN_PANE_WIDTH_PCT = 20`, `MIN_PANE_WIDTH_PX = 280`, `SPLIT_DIVIDER_WIDTH_PX = 8`
  - Types: `DiscoverPaneKind`, `DiscoverPaneItem`, `DiscoverWorkspaceState`, `AddSplitPaneStatus`, `AddSplitPaneResult`, `VisiblePaneProjection`
  - Functions:
    - `createBuiltinPane(tool: DiscoverToolId): DiscoverPaneItem`
    - `createEmbeddedPane(app: CustomWebAppItem): DiscoverPaneItem | null`
    - `createInitialDiscoverWorkspace(initialTool?: DiscoverToolId): DiscoverWorkspaceState`
    - `createEqualPaneWidths(count: number): number[]`
    - `normalizePaneWidths(widths: ReadonlyArray<number>): number[]`
    - `openSinglePane(state: DiscoverWorkspaceState, pane: DiscoverPaneItem | null): DiscoverWorkspaceState`
    - `addSplitPane(state: DiscoverWorkspaceState, pane: DiscoverPaneItem | null, maxPanes?: number): AddSplitPaneResult`
    - `replaceFocusedPane(state: DiscoverWorkspaceState, pane: DiscoverPaneItem | null): DiscoverWorkspaceState`
    - `focusPane(state: DiscoverWorkspaceState, paneId: string): DiscoverWorkspaceState`
    - `closePane(state: DiscoverWorkspaceState, paneId: string): DiscoverWorkspaceState`
    - `soloPane(state: DiscoverWorkspaceState, paneId: string): DiscoverWorkspaceState`
    - `reorderPanes(state: DiscoverWorkspaceState, fromIndex: number, toIndex: number): DiscoverWorkspaceState`
    - `resizeAdjacentPanes(state: DiscoverWorkspaceState, dividerIndex: number, deltaPx: number, containerWidthPx: number): DiscoverWorkspaceState`
    - `resetPaneWidths(state: DiscoverWorkspaceState): DiscoverWorkspaceState`
    - `closeWorkspaceToHub(state: DiscoverWorkspaceState): DiscoverWorkspaceState`
    - `reconcileWorkspaceWithDiscoverApps(state: DiscoverWorkspaceState, discoverApps: ReadonlyArray<DiscoverAppItem>): DiscoverWorkspaceState`
    - `resolveVisiblePanesForViewport(state: DiscoverWorkspaceState, isDesktop: boolean): VisiblePaneProjection`
    - `deriveDiscoverSubView(state: DiscoverWorkspaceState): MobileDiscoverSubView`
    - `deriveActiveEmbeddedApp(state: DiscoverWorkspaceState): CustomWebAppItem | null`
    - `collectVisibleEmbeddedAppIds(state: DiscoverWorkspaceState): Set<string>`
    - `computePaneFlexBasis(widthPct: number, paneCount: number): string`
- Produces (`ui/src/utils/embeddedAppPool.ts`):
  - `activateEmbeddedPoolApp(pool: EmbeddedAppPoolEntry[], app: CustomWebAppItem, maxSize?: number, protectedAppIds?: ReadonlySet<string>): EmbeddedAppPoolEntry[]`

- [ ] **Step 1: Write failing unit tests in `tests/discoverWorkspace.test.ts`**

Create `tests/discoverWorkspace.test.ts` testing:
- `openSinglePane`, `addSplitPane` (1 -> 2 -> 3 with `status: 'added'` and equalized widths, duplicate app returning `status: 'focused'` with updated metadata and unchanged order, 4th app returning `status: 'limit_reached'` without mutating state, invalid/empty custom app ignored)
- `replaceFocusedPane` (replaces focused slot preserving sibling panes & widths; if target already in `panes`, focuses it without duplicating)
- `focusPane`, `closePane` (shifts focus to right neighbor or left neighbor, re-normalizes remaining widths to sum to 100, closes to Hub when 0 panes remain), `soloPane`, `closeWorkspaceToHub` (sets `isOpen: false` while preserving `panes` so Hub "并列打开" appends onto prior split session)
- `reorderPanes` (moves both `panes[from]` and `paneWidths[from]` together, preserves `focusedPaneId`, no-op on invalid/equal indices)
- `resizeAdjacentPanes` & `resetPaneWidths` (normal drag updates adjacent pair only; clamps to `MIN_PANE_WIDTH_PCT` / `MIN_PANE_WIDTH_PX`; Review Focus #1: narrow `768px` 3-pane container where `3 * 280 > 768` clamps safely without negative widths or `NaN`, sum stays `100` within `1e-6`)
- `reconcileWorkspaceWithDiscoverApps` (Review Focus #3: deletes disabled/removed focused custom app, re-normalizes remaining panes, shifts `focusedPaneId` to surviving pane, updates metadata in-place, sets `isOpen: false` only when 0 panes remain)
- `resolveVisiblePanesForViewport`, `deriveDiscoverSubView`, `deriveActiveEmbeddedApp`, `computePaneFlexBasis` (desktop shows all `panes` + `paneWidths`, mobile `< 768px` projects only `focusedPaneId` with `[100]`)
- `activateEmbeddedPoolApp` with `protectedAppIds` (Review Focus #2: when pool has `a, b, c` with `a` oldest LRU and `protectedAppIds = new Set(['a', 'b'])`, activating `d` evicts `c` rather than protected `a`)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discoverWorkspace.test.ts`
Expected: FAIL with module import error (`Cannot find module '../ui/src/utils/discoverWorkspaceHelper'`).

- [ ] **Step 3: Implement `ui/src/utils/discoverWorkspaceHelper.ts` and update `ui/src/utils/embeddedAppPool.ts`**

1. Create `ui/src/utils/discoverWorkspaceHelper.ts` implementing all exported constants, types, and pure functions from the Interfaces block above. Ensure:
   - `createEqualPaneWidths(3)` returns `[33.3333, 33.3333, 33.3334]` so the array sums cleanly to `100`.
   - `resizeAdjacentPanes` computes `usableWidth = Math.max(1, containerWidthPx - (state.panes.length - 1) * SPLIT_DIVIDER_WIDTH_PX)`, `pairSum = left + right`, and `minPct = Math.min(pairSum / 2, Math.max(MIN_PANE_WIDTH_PCT, (MIN_PANE_WIDTH_PX / usableWidth) * 100))`, then clamps `nextLeft` in `[minPct, pairSum - minPct]` and sets `nextRight = pairSum - nextLeft`.
   - `computePaneFlexBasis(widthPct, paneCount)` returns `'100%'` for `paneCount <= 1` and `` `calc((100% - ${(paneCount - 1) * SPLIT_DIVIDER_WIDTH_PX}px) * ${widthPct / 100})` `` for `paneCount > 1`.
2. Update `findLowestSeqIndex` and `activateEmbeddedPoolApp` in `ui/src/utils/embeddedAppPool.ts` to accept `protectedAppIds?: ReadonlySet<string>` (backward compatible with existing 3-argument calls), skipping any entry whose `app.id` is in `protectedAppIds` or equals `app.id`, falling back to lowest-seq non-current entry only if every entry is protected and eviction is forced.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/discoverWorkspace.test.ts tests/embeddedAppPool.test.ts`
Expected: PASS (all tests in both files pass).

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/discoverWorkspaceHelper.ts ui/src/utils/embeddedAppPool.ts tests/discoverWorkspace.test.ts
git commit -m "feat(discover): add workspace split-pane state machine and protected LRU eviction"
```

---

### Task 2: i18n Copy & Compact/Split Pane Props on EmbeddedWebView and Built-in Workbenches

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:794-828`
- Modify: `ui/src/i18n/locales/en.ts:818-853`
- Modify: `ui/src/components/EmbeddedWebView.tsx:17-36,196-235`
- Modify: `ui/src/components/PlaygroundView.tsx:66-140,375-395,1405-1415`
- Modify: `ui/src/components/AgentGroupChatView.tsx:307-355,1783-1796,2397-2406`
- Test: `tests/discoverWorkspace.test.ts`

**Interfaces:**
- Consumes: none from earlier tasks.
- Produces:
  - i18n keys under `discover`: `splitOpen`, `inSplitView`, `addSplitPane`, `addSplitTitle`, `noMoreAppsToSplit`, `splitLimitReached`, `soloFocusedPane`, `soloPane`, `closePane`, `reloadPane`, `dragToReorder`, `dragToResize`, `doubleClickResetWidths` (both `zh.ts` and `en.ts`)
  - `EmbeddedWebViewProps`: adds optional `isSplitPane?: boolean` and `paneId?: string`; sets `data-discover-pane-id={paneId ?? app.id}` on `<iframe>` and removes outer card border/rounded corners when `isFullscreen || isSplitPane`.
  - `PlaygroundViewProps`: adds optional `isCompactPane?: boolean`; collapses `isHistoryOpen` and `isSettingsOpen` once on `false -> true` transition; treats `isCompactPane` as overlay-drawer mode and suppresses outer card border/rounded corners when `isFullscreen || isCompactPane`.
  - `AgentGroupChatViewProps`: adds optional `isCompactPane?: boolean`; collapses `isLeftDrawerOpen` and `isRightDrawerOpen` once on `false -> true` transition; renders left/right drawers as pane-local `absolute` overlays instead of static columns when `isCompactPane` is true.

- [ ] **Step 1: Add failing contract tests to `tests/discoverWorkspace.test.ts`**

Append a `describe('i18n & pane-ready view props')` block asserting:
- Both `zh.ts` and `en.ts` define all 13 new `discover.*` keys (`splitOpen`, `inSplitView`, `addSplitPane`, `addSplitTitle`, `noMoreAppsToSplit`, `splitLimitReached`, `soloFocusedPane`, `soloPane`, `closePane`, `reloadPane`, `dragToReorder`, `dragToResize`, `doubleClickResetWidths`).
- `EmbeddedWebView.tsx` accepts `isSplitPane?: boolean` and `paneId?: string`, sets `data-discover-pane-id={paneId ?? app.id}` on `<iframe>`, and uses `isFullscreen || isSplitPane` to drop outer card borders.
- `PlaygroundView.tsx` and `AgentGroupChatView.tsx` accept `isCompactPane?: boolean` and track transition via ref to collapse drawers on entering compact split mode without clobbering manual user toggles.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discoverWorkspace.test.ts`
Expected: FAIL on the newly added contract assertions.

- [ ] **Step 3: Implement i18n keys and component props**

1. Add the 13 `discover.*` keys in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`:
   - `splitOpen`: `'并列打开'` / `'Open Side-by-Side'`
   - `inSplitView`: `'已并列'` / `'In Split'`
   - `addSplitPane`: `'添加分屏'` / `'Add Split'`
   - `addSplitTitle`: `'选择要并列打开的应用'` / `'Add app to split view'`
   - `noMoreAppsToSplit`: `'没有更多可并列的应用'` / `'No more apps available'`
   - `splitLimitReached`: `'最多同时并列显示 3 个应用，请先关闭其中一个应用'` / `'Up to 3 apps can be shown side-by-side. Close one first.'`
   - `soloFocusedPane`: `'仅保留当前应用'` / `'Keep Only Focused App'`
   - `soloPane`: `'独占展开'` / `'Expand Single'`
   - `closePane`: `'关闭分屏'` / `'Close Pane'`
   - `reloadPane`: `'刷新此应用'` / `'Reload App'`
   - `dragToReorder`: `'拖拽调整左右顺序'` / `'Drag to reorder'`
   - `dragToResize`: `'拖拽调整列宽（双击恢复均分）'` / `'Drag to resize (double-click to reset)'`
   - `doubleClickResetWidths`: `'双击恢复均分'` / `'Double-click to equalize'`
2. Update `ui/src/components/EmbeddedWebView.tsx`: add `isSplitPane = false` and `paneId` to `EmbeddedWebViewProps`, pass `data-discover-pane-id={paneId ?? app.id}` to `<iframe>`, and update container border check to `isFullscreen || isSplitPane`.
3. Update `ui/src/components/PlaygroundView.tsx`: add `isCompactPane = false` to `PlaygroundViewProps`; add a `wasCompactPaneRef = useRef(isCompactPane)` `useEffect` that sets `setIsHistoryOpen(false)` and `setIsSettingsOpen(false)` only when `!wasCompactPaneRef.current && isCompactPane`, updating the ref; pass `isCompactPane || isMobileScreenOrDevice()` to `resolvePlaygroundDrawerToggle`; update outer border condition to `isFullscreen || isCompactPane`.
4. Update `ui/src/components/AgentGroupChatView.tsx`: add `isCompactPane = false` to `AgentGroupChatViewProps`; add matching `wasCompactPaneRef` `useEffect` that sets `setIsLeftDrawerOpen(false)` and `setIsRightDrawerOpen(false)` on `false -> true` transition; pass `isCompactPane || isMobileScreenOrDevice()` to `resolveGroupChatDrawerToggle`; when `isCompactPane` is true, use `absolute` pane-local backdrop (`z-20`) and drawer classes (`absolute left-0`/`absolute right-0 top-0 bottom-0 z-30 shadow-2xl`) instead of `md:static` so manually opening a drawer overlays inside that pane without crushing the chat column.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/discoverWorkspace.test.ts tests/embeddedAppPool.test.ts tests/playgroundStudioComponents.test.ts tests/agentGroupChat.test.ts && npm run typecheck`
Expected: PASS with zero type errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/components/EmbeddedWebView.tsx ui/src/components/PlaygroundView.tsx ui/src/components/AgentGroupChatView.tsx tests/discoverWorkspace.test.ts
git commit -m "feat(discover): add split-view i18n keys and compact pane props for views"
```

---

### Task 3: `DiscoverPaneFrame` & Unified `DiscoverWorkspaceStage`

**Files:**
- Create: `ui/src/components/DiscoverPaneFrame.tsx`
- Create: `ui/src/components/DiscoverWorkspaceStage.tsx`
- Test: `tests/discoverWorkspace.test.ts`

**Interfaces:**
- Consumes:
  - `discoverWorkspaceHelper.ts`: `DiscoverWorkspaceState`, `DiscoverPaneItem`, `SPLIT_DIVIDER_WIDTH_PX`, `resolveVisiblePanesForViewport`, `computePaneFlexBasis`
  - `embeddedAppPool.ts`: `EmbeddedAppPoolEntry`, `resolveEmbeddedSlotClass`
  - `EmbeddedWebView`, `PlaygroundView`, `AgentGroupChatView`, `AppErrorBoundary`, `ExternalAppFavicon`
- Produces:
  - `DiscoverPaneFrameProps` & `DiscoverPaneFrame` (`ui/src/components/DiscoverPaneFrame.tsx`):
    ```ts
    export interface DiscoverPaneFrameProps {
      paneId: string;
      kind: DiscoverPaneKind;
      title: string;
      customApp?: CustomWebAppItem;
      adminKey: string;
      isSplitMode: boolean;
      isFocused: boolean;
      isFullscreen: boolean;
      isDragging?: boolean;
      dropIndicatorSide?: 'left' | 'right' | null;
      onFocus: (paneId: string) => void;
      onReload: (paneId: string) => void;
      onSolo: (paneId: string) => void;
      onClose: (paneId: string) => void;
      onHeaderPointerDown?: (paneId: string, e: React.PointerEvent<HTMLDivElement>) => void;
      children: React.ReactNode;
    }
    ```
  - `DiscoverWorkspaceStageProps` & `DiscoverWorkspaceStage` (`ui/src/components/DiscoverWorkspaceStage.tsx`):
    ```ts
    export interface BuiltinWorkbenchReloadKeys {
      playground: number;
      agentGroupChat: number;
    }

    export interface DiscoverWorkspaceStageProps {
      isVisible: boolean;
      isFullscreen: boolean;
      adminKey: string;
      presetModels: ReadonlyArray<string>;
      workspace: DiscoverWorkspaceState;
      mountedWorkbenches: { playground: boolean; agentGroupChat: boolean };
      builtinReloadKeys: BuiltinWorkbenchReloadKeys;
      embeddedPool: ReadonlyArray<EmbeddedAppPoolEntry>;
      onFocusPane: (paneId: string) => void;
      onReloadPane: (paneId: string) => void;
      onSoloPane: (paneId: string) => void;
      onClosePane: (paneId: string) => void;
      onReorderPanes: (fromIndex: number, toIndex: number) => void;
      onResizeAdjacentPanes: (dividerIndex: number, deltaPx: number, containerWidthPx: number) => void;
      onResetPaneWidths: () => void;
      onBackToHub: () => void;
      onMobileBack: () => void;
    }
    ```

- [ ] **Step 1: Add failing contract tests to `tests/discoverWorkspace.test.ts`**

Append a `describe('DiscoverPaneFrame & DiscoverWorkspaceStage contracts')` block asserting:
- `DiscoverPaneFrame.tsx`:
  - Returns pass-through layout (no `data-testid={`discover-pane-header-${paneId}`}`) when `!isSplitMode`.
  - Renders `data-testid={`discover-pane-header-${paneId}`}`, focus highlight (`data-focused={isFocused ? 'true' : 'false'}`), grip handle, reload (`discover-pane-reload-${paneId}`), solo (`discover-pane-solo-${paneId}`), and close (`discover-pane-close-${paneId}`) buttons with `e.stopPropagation()` when `isSplitMode`.
  - Calls `onFocus(paneId)` via `onPointerDownCapture` and `onFocusCapture`.
- `DiscoverWorkspaceStage.tsx`:
  - Renders `data-testid="discover-workspace-stage"`, `data-testid="builtin-keepalive-slot-playground"`, `data-testid="builtin-keepalive-slot-agentGroupChat"`, `data-testid={`embedded-keepalive-slot-${entry.app.id}`}` with `key={`${entry.app.id}_${entry.reloadKey}`}` in fixed DOM order inside one Flex container.
  - Uses CSS `order: visibleIndex * 2` for visible panes and `order: dividerIndex * 2 + 1` for `data-testid={`discover-split-divider-${dividerIndex}`}` dividers, plus `computePaneFlexBasis`.
  - Sets `hidden`, `el.inert = !isSlotVisible`, `aria-hidden={!isSlotVisible}`, and `isActive={isSlotVisible}` on embedded slots.
  - Renders `data-testid="discover-drag-shield"` during resize/reorder drag and cleans up `window` listeners (`pointermove`, `pointerup`, `pointercancel`, `blur`) on end and unmount (Review Focus #4).
  - Subscribes to `window.addEventListener('blur', ...)` in split mode to detect clicks inside cross-origin `<iframe data-discover-pane-id="...">` and call `onFocusPane`.
  - Subscribes to `window.matchMedia('(min-width: 768px)')` to drive `resolveVisiblePanesForViewport(workspace, isDesktop)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discoverWorkspace.test.ts`
Expected: FAIL (`ENOENT` reading `DiscoverPaneFrame.tsx` and `DiscoverWorkspaceStage.tsx`).

- [ ] **Step 3: Implement `DiscoverPaneFrame.tsx` and `DiscoverWorkspaceStage.tsx`**

1. Create `ui/src/components/DiscoverPaneFrame.tsx`:
   - When `!isSplitMode`: render `<div className="w-full h-full flex flex-col min-h-0 min-w-0">{children}</div>`.
   - When `isSplitMode`: render a framed flex column container (`relative w-full h-full flex flex-col min-h-0 min-w-0 overflow-hidden bg-[var(--bg-surface)] border` + `isFullscreen ? 'rounded-none' : 'rounded-2xl shadow-sm'` + focus border/ring styling) with `onPointerDownCapture={() => onFocus(paneId)}` and `onFocusCapture={() => onFocus(paneId)}`, optional `2px` left/right Accent drop-indicator bar when `dropIndicatorSide` is set, a `h-9` (`36px`) top header bar (`border-b`, top `2px` Accent focus bar when `isFocused`, draggable left title area with `GripVertical` + icon + truncated title, right button group for reload/solo/close with `onPointerDown={(e) => e.stopPropagation()}` and `onClick={(e) => { e.stopPropagation(); ... }}`), and `<div className="relative flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">{children}</div>`.
2. Create `ui/src/components/DiscoverWorkspaceStage.tsx`:
   - Lazy-load `PlaygroundView`, `AgentGroupChatView`, and `EmbeddedWebView` via `createLazyWithRetry(reactLazy, React.createElement)` (matching `App.tsx`).
   - Track `isDesktop` via `window.matchMedia('(min-width: 768px)')` (defaulting to `typeof window === 'undefined' ? true : window.innerWidth >= 768`).
   - Compute `projection = resolveVisiblePanesForViewport(workspace, isDesktop)` and `isSplitMode = isDesktop && projection.panes.length >= 2`.
   - Map `visibleIndexById` and `widthById` from `projection.panes` / `projection.paneWidths`.
   - Maintain `dragMode: 'none' | 'resize' | 'reorder'`, `reorderDragState` (`fromPaneId`, `fromIndex`, `targetIndex`), and a ref map of slot DOM elements for hit-testing pane bounding boxes during drag-to-reorder.
   - Implement pointer-based resize (from divider `onPointerDown`, calling `onResizeAdjacentPanes` on `pointermove` using incremental delta from previous `clientX` and stage container `clientWidth`) and double-click reset (`onResetPaneWidths`).
   - Implement pointer-based reorder (from `DiscoverPaneFrame.onHeaderPointerDown`, activating reorder mode once `Math.abs(e.clientX - startX) >= 6`, computing target index from sorted visible pane midpoints, calling `onReorderPanes(fromIndex, targetIndex)` on `pointerup`).
   - Ensure both resize and reorder register `pointermove`, `pointerup`, `pointercancel`, and `blur` listeners on `window` and clean them up in both finish handler and `useEffect` unmount cleanup (Review Focus #4).
   - Register `window` `'blur'` listener while `isVisible && isSplitMode`: check `document.activeElement?.getAttribute?.('data-discover-pane-id')`; if present and in `visibleIndexById`, invoke `onFocusPane(paneId)`.
   - Render single `<section data-testid="discover-workspace-stage" ...>` containing:
     1. `mountedWorkbenches.playground` slot (`data-testid="builtin-keepalive-slot-playground"`)
     2. `mountedWorkbenches.agentGroupChat` slot (`data-testid="builtin-keepalive-slot-agentGroupChat"`)
     3. `embeddedPool.map(...)` slots (`key={`${entry.app.id}_${entry.reloadKey}`}`, `data-testid={`embedded-keepalive-slot-${entry.app.id}`}`)
     4. For `isSplitMode`, `projection.panes.length - 1` divider buttons (`data-testid={`discover-split-divider-${i}`}`, `style={{ order: i * 2 + 1 }}`, `role="separator"`, `aria-orientation="vertical"`).
     5. When `dragMode !== 'none'`, transparent `<div data-testid="discover-drag-shield" className="absolute inset-0 z-30 ..." />`.
   - Wrap each slot's inner view in its own `AppErrorBoundary` + `Suspense`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/discoverWorkspace.test.ts && npm run typecheck`
Expected: PASS with zero type errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/components/DiscoverPaneFrame.tsx ui/src/components/DiscoverWorkspaceStage.tsx tests/discoverWorkspace.test.ts
git commit -m "feat(discover): implement DiscoverPaneFrame and unified DiscoverWorkspaceStage"
```

---

### Task 4: Desktop Split Entry Points in `DiscoverHubView` & `DiscoverAppSwitcher`

**Files:**
- Modify: `ui/src/components/DiscoverHubView.tsx:42-65,445-458,500-552`
- Modify: `ui/src/utils/discoverSwitcherHelper.ts:1-81`
- Modify: `ui/src/components/DiscoverAppSwitcher.tsx:1-322`
- Test: `tests/discoverWorkspace.test.ts`, `tests/discoverAppSwitcher.test.ts`

**Interfaces:**
- Consumes: `DiscoverAppItem`, `DiscoverToolId`, `CustomWebAppItem`, `MAX_DISCOVER_SPLIT_PANES` (`ui/src/utils/discoverWorkspaceHelper.ts`).
- Produces (`ui/src/components/DiscoverHubView.tsx`):
  - `DiscoverHubViewProps` adds optional:
    - `splitAppIds?: string[]`
    - `onSplitSelectTool?: (tool: DiscoverToolId) => void`
    - `onSplitSelectCustomApp?: (app: CustomWebAppItem) => void`
- Produces (`ui/src/utils/discoverSwitcherHelper.ts`):
  - `filterAvailableSplitApps(apps: DiscoverAppItem[], openPaneIds: ReadonlyArray<string>): GroupedDiscoverSwitcherApps`
- Produces (`ui/src/components/DiscoverAppSwitcher.tsx`):
  - `DiscoverAppSwitcherProps` adds optional:
    - `splitPaneIds?: string[]`
    - `maxSplitPanes?: number`
    - `onAddSplitTool?: (tool: DiscoverToolId) => void`
    - `onAddSplitCustomApp?: (app: CustomWebAppItem) => void`
    - `onSoloFocusedPane?: () => void`

- [ ] **Step 1: Add failing tests to `tests/discoverWorkspace.test.ts`**

Append tests asserting:
- `filterAvailableSplitApps` filters out disabled apps and already-open `openPaneIds`, preserves ordering, and separates `builtinApps` / `customApps`.
- `DiscoverHubView.tsx`:
  - Declares `splitAppIds?: string[]`, `onSplitSelectTool?`, `onSplitSelectCustomApp?`.
  - Renders desktop-only split buttons `data-testid={`discover-split-open-${app.id}`}` and badges `data-testid={`discover-split-badge-${app.id}`}` inside the `hidden md:block` desktop branch and NOT inside the `md:hidden` mobile branch.
  - Review Focus #5: both `onClick` and `onKeyDown` on the split button call `e.stopPropagation()` so parent card single-open click never fires.
- `DiscoverAppSwitcher.tsx`:
  - Renders `data-testid="discover-switcher-split-count"` when `variant === 'desktop'` and `splitPaneIds.length >= 2`.
  - Renders quick add-split button `data-testid="discover-add-split-trigger"` and popover `data-testid="discover-add-split-popover"` on desktop when `splitPaneIds.length < maxSplitPanes` and `availableSplitApps.totalCount > 0`.
  - Renders per-row `+` split action `data-testid={`discover-switcher-add-split-${app.id}`}` (with `e.stopPropagation()`) and solo action `data-testid="discover-switcher-solo-pane"` when `splitPaneIds.length >= 2`.
  - Does NOT render split buttons in `isMobileVariant`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discoverWorkspace.test.ts`
Expected: FAIL (`filterAvailableSplitApps` missing and component contract assertions fail).

- [ ] **Step 3: Implement `discoverSwitcherHelper.ts`, `DiscoverHubView.tsx`, and `DiscoverAppSwitcher.tsx`**

1. Add `filterAvailableSplitApps(apps, openPaneIds)` in `ui/src/utils/discoverSwitcherHelper.ts` reusing `groupDiscoverSwitcherApps` after excluding IDs present in `openPaneIds`.
2. Update `ui/src/components/DiscoverHubView.tsx`:
   - Add `splitAppIds = []`, `onSplitSelectTool`, `onSplitSelectCustomApp` props and `splitSet = new Set(splitAppIds)`.
   - Add `handleSplitLaunchApp(e: React.MouseEvent | React.KeyboardEvent, app: DiscoverAppItem)` that calls `e.stopPropagation()` and dispatches to `onSplitSelectTool` or `onSplitSelectCustomApp`.
   - In desktop Tier 1 (builtin) cards: display `data-testid={`discover-split-badge-${app.id}`}` when `splitSet.has(app.id)`; in the card footer, place `data-testid={`discover-split-open-${app.id}`}` button (`Columns2` icon + `t('discover.splitOpen', '并列打开')`) next to the CTA arrow with `onClick={(e) => handleSplitLaunchApp(e, app)}` and `onKeyDown={(e) => e.stopPropagation()}`.
   - In desktop Tier 2 (custom) cards: display `data-testid={`discover-split-badge-${app.id}`}` alongside keep-alive badge when `splitSet.has(app.id)`; in the card footer, add `data-testid={`discover-split-open-${app.id}`}` button (`Columns2` icon, `title={t('discover.splitOpen', '并列打开')}`) alongside `discover-open-external-${app.id}` with `onClick` + `onKeyDown={(e) => e.stopPropagation()}`.
   - Leave the `md:hidden` mobile block untouched.
3. Update `ui/src/components/DiscoverAppSwitcher.tsx`:
   - Add optional split props (`splitPaneIds = []`, `maxSplitPanes = MAX_DISCOVER_SPLIT_PANES`, `onAddSplitTool`, `onAddSplitCustomApp`, `onSoloFocusedPane`).
   - Add `isAddSplitOpen` state (closes on outside click, `Escape`, or `discoverSubView`/`activeEmbeddedApp?.id`/`splitPaneIds.length` change; opening one popover closes the other).
   - Compute `splitPaneSet = new Set(splitPaneIds)`, `isMultiPane = !isMobileVariant && splitPaneIds.length >= 2`, `canAddSplit = !isMobileVariant && Boolean(onAddSplitTool || onAddSplitCustomApp) && splitPaneIds.length < maxSplitPanes`, and `availableSplitApps = filterAvailableSplitApps(resolvedApps, splitPaneIds)`.
   - Preserve every existing `data-testid`, `ui-header-pill h-8`, `ui-popover`, `role="menu"`, `role="menuitem"`, and styling rule checked by `tests/discoverAppSwitcher.test.ts` (avoid `text-zinc-400`, `slate-*`, `Monitor`).
   - In desktop trigger pill: when `isMultiPane`, append `<span data-testid="discover-switcher-split-count" ...>{splitPaneIds.length}/{maxSplitPanes}</span>`.
   - In desktop main popover:
     - When `isMultiPane && onSoloFocusedPane`, render `data-testid="discover-switcher-solo-pane"` button below "返回发现".
     - On each app row: keep main `<button role="menuitem">` for selecting/focusing/replacing; when `!isMobileVariant && canAddSplit && !splitPaneSet.has(app.id)`, render a sibling compact `+` button (`data-testid={`discover-switcher-add-split-${app.id}`}`, `onClick={(e) => { e.stopPropagation(); handleAddSplitMenuItem(app); }}`) inside a flex row wrapper; when `splitPaneSet.has(app.id) && !isCurrent`, show subtle `t('discover.inSplitView', '已并列')` pill.
   - Next to desktop trigger pill: when `canAddSplit && availableSplitApps.totalCount > 0`, render `data-testid="discover-add-split-trigger"` (`Plus` icon, `ui-header-icon h-8 w-8`) and its `data-testid="discover-add-split-popover"` listing `availableSplitApps.builtinApps` and `availableSplitApps.customApps`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/discoverWorkspace.test.ts tests/discoverAppSwitcher.test.ts && npm run typecheck`
Expected: PASS (both test suites and typecheck pass).

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/discoverSwitcherHelper.ts ui/src/components/DiscoverHubView.tsx ui/src/components/DiscoverAppSwitcher.tsx tests/discoverWorkspace.test.ts
git commit -m "feat(discover): add desktop split-view entry points in Hub and AppSwitcher"
```

---

### Task 5: Wire Unified Discover Workspace in `App.tsx`, Align Legacy Layer Contract Tests & Full Verification

**Files:**
- Modify: `ui/src/App.tsx`
- Modify: `tests/embeddedAppPool.test.ts:179-267`
- Modify: `tests/p0p1Consolidation.test.ts:94-113`
- Test: `tests/discoverWorkspace.test.ts`

**Interfaces:**
- Consumes:
  - `discoverWorkspaceHelper.ts` (all workspace state functions & derivations)
  - `DiscoverWorkspaceStage` (`ui/src/components/DiscoverWorkspaceStage.tsx`)
  - Updated `DiscoverHubView`, `DiscoverAppSwitcher`, `activateEmbeddedPoolApp`
- Produces: complete working feature integrated into `ui/src/App.tsx`.

- [ ] **Step 1: Add integration contract test to `tests/discoverWorkspace.test.ts`**

Append a `describe('App.tsx — unified discover split workspace wiring')` block verifying:
- `App.tsx` imports and uses `DiscoverWorkspaceStage` and `discoverWorkspaceHelper` (`openSinglePane`, `addSplitPane`, `replaceFocusedPane`, `focusPane`, `closePane`, `soloPane`, `reorderPanes`, `resizeAdjacentPanes`, `resetPaneWidths`, `reconcileWorkspaceWithDiscoverApps`, `closeWorkspaceToHub`).
- `App.tsx` maintains `builtinReloadKeys` so refreshing a focused pane only reloads that pane (`reloadEmbeddedPoolApp` for embedded, per-workbench reload key for `playground`/`agentGroupChat`).
- `App.tsx` displays a warning toast on `status === 'limit_reached'` (`discover.splitLimitReached`).
- `App.tsx` passes `protectedAppIds` (derived via `collectVisibleEmbeddedAppIds`) into `activateEmbeddedPoolApp`.
- `App.tsx` clears workspace, `embeddedPool`, and `mountedWorkbenches` on logout, and keeps all React hooks before `if (loading && isAuthenticated === null)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discoverWorkspace.test.ts`
Expected: FAIL on the `App.tsx` wiring assertions.

- [ ] **Step 3: Wire `DiscoverWorkspaceStage` and `DiscoverWorkspaceState` into `ui/src/App.tsx`**

Update `ui/src/App.tsx`:
1. Replace `discoverSubView` and `activeEmbeddedApp` state with `discoverWorkspace` initialized via `createInitialDiscoverWorkspace(rawSaved === 'playground' ? 'playground' : undefined)` plus `builtinReloadKeys: BuiltinWorkbenchReloadKeys` (`{ playground: 0, agentGroupChat: 0 }`).
2. Derive `discoverSubView = deriveDiscoverSubView(discoverWorkspace)`, `activeEmbeddedApp = deriveActiveEmbeddedApp(discoverWorkspace)`, `splitPaneIds = useMemo(() => discoverWorkspace.panes.map((p) => p.id), [discoverWorkspace.panes])`, and `isDiscoverWorkspaceVisible = activeTab === 'discover' && discoverWorkspace.isOpen && discoverWorkspace.panes.length > 0`.
3. Keep `mountedWorkbenches` synced whenever `discoverWorkspace.panes` includes `'playground'` or `'agentGroupChat'` while `activeTab === 'discover' && discoverWorkspace.isOpen`.
4. Implement workspace action handlers (all hooks strictly before `if (loading && isAuthenticated === null)`):
   - `handleSelectDiscoverTool(tool)` & `handleSelectCustomApp(app)` (for Discover Hub card primary click & mobile switcher: `openSinglePane`, activating `embeddedPool` with `protectedAppIds` when custom).
   - `handleSwitchDiscoverTool(tool)` & `handleSwitchCustomApp(app)` (for `DiscoverAppSwitcher` menu click: when `discoverWorkspace.panes.length >= 2`, calls `replaceFocusedPane`; otherwise `openSinglePane`, syncing `embeddedPool` with `protectedAppIds`).
   - `handleAddSplitTool(tool)` & `handleAddSplitCustomApp(app)` (calls `addSplitPane`; if `status === 'limit_reached'`, calls `showToast('warning', t('discover.splitLimitReached', '最多同时并列显示 3 个应用，请先关闭其中一个应用'))`; otherwise commits next state and activates `embeddedPool` with `protectedAppIds`).
   - `handleFocusPane`, `handleClosePane`, `handleSoloPane`, `handleReorderPanes`, `handleResizeAdjacentPanes`, `handleResetPaneWidths`, `handleReloadPane`.
   - `handleBackToHub`: `setDiscoverWorkspace((prev) => closeWorkspaceToHub(prev))`.
   - Update `handleTabChange` and `handleMobileBack`: when `resolveNextDiscoverSubViewOnTabChange` / `resolveNextStateAfterMobileBack` transitions to `'hub'`, call `closeWorkspaceToHub`.
   - Update `handleRefresh`: when `activeTab === 'discover' && discoverWorkspace.isOpen && discoverWorkspace.focusedPaneId`, call `handleReloadPane(discoverWorkspace.focusedPaneId)` and return early without refreshing sibling panes or dashboard.
   - Update `useEffect` on `cloudDiscoverApps`: call `reconcileEmbeddedPoolWithDiscoverApps` and `reconcileWorkspaceWithDiscoverApps`.
   - Update `handleLogout`: reset `discoverWorkspace` to `createInitialDiscoverWorkspace()`, `builtinReloadKeys` to `{ playground: 0, agentGroupChat: 0 }`, `embeddedPool` to `[]`, and `mountedWorkbenches` to `{ playground: false, agentGroupChat: false }`.
5. Pass split props to desktop `DiscoverAppSwitcher` and `DiscoverHubView` (keep mobile `DiscoverAppSwitcher` single-app behavior).
6. Replace the old dual `<section data-testid="builtin-keepalive-layer">` and `<section data-testid="embedded-keepalive-layer">` blocks with `<DiscoverWorkspaceStage ... />` (rendered whenever `mountedWorkbenches.playground || mountedWorkbenches.agentGroupChat || embeddedPool.length > 0`). Remove now-unused lazy imports of `PlaygroundView`, `AgentGroupChatView`, `EmbeddedWebView` from `App.tsx` (they live in `DiscoverWorkspaceStage.tsx`).

- [ ] **Step 4: Align static-string layer assertions in `tests/embeddedAppPool.test.ts` & `tests/p0p1Consolidation.test.ts`**

Inspect `tests/embeddedAppPool.test.ts:179-267` and `tests/p0p1Consolidation.test.ts:94-113`:
- Keep every behavioral & isolation unit assertion (`MAX_EMBEDDED_KEEP_ALIVE`, LRU eviction, `resolveEmbeddedLayerClass`, `resolveEmbeddedSlotClass`, `releaseEmbeddedIframeFocus`, `EmbeddedWebView` focus release & `tabIndex=-1`) 100% untouched.
- Update the source-string assertions that looked specifically inside `App.tsx` for the old split-out `<section>` slot markup so they verify the slot markup inside `DiscoverWorkspaceStage.tsx` (while still verifying `App.tsx` mounts `DiscoverWorkspaceStage`, wires `MAX_EMBEDDED_KEEP_ALIVE`, `activateEmbeddedPoolApp`, `reloadEmbeddedPoolApp`, `reconcileEmbeddedPoolWithDiscoverApps`, `setEmbeddedPool([])`, and `setMountedWorkbenches({ playground: false, agentGroupChat: false })`).

- [ ] **Step 5: Run full verification pipeline (`npm run format && npm run check && npm run build`)**

Run:
```bash
npm run format
npm run check
npm run build
```
Expected:
- `npm run typecheck`: 0 errors (Worker + UI)
- `npm run format:check`: `All matched files use Prettier code style!`
- `npm test`: All test files and test cases PASS (0 failed, 0 skipped)
- `npm run build`: Vite SPA build + tsc succeed cleanly.

- [ ] **Step 6: Commit**

```bash
git add ui/src/App.tsx tests/discoverWorkspace.test.ts tests/embeddedAppPool.test.ts tests/p0p1Consolidation.test.ts
git commit -m "feat(discover): wire unified multi-app split workspace in App"
```
