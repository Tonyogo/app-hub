import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { CustomWebAppItem } from '../ui/src/types/customWebApps';
import type { DiscoverAppItem } from '../ui/src/types/discoverApps';
import {
  activateEmbeddedPoolApp,
  type EmbeddedAppPoolEntry,
} from '../ui/src/utils/embeddedAppPool';
import { filterAvailableSplitApps } from '../ui/src/utils/discoverSwitcherHelper';
import {
  MAX_DISCOVER_SPLIT_PANES,
  MIN_PANE_WIDTH_PCT,
  MIN_PANE_WIDTH_PX,
  SPLIT_DIVIDER_WIDTH_PX,
  createBuiltinPane,
  createEmbeddedPane,
  createInitialDiscoverWorkspace,
  createEqualPaneWidths,
  normalizePaneWidths,
  openSinglePane,
  addSplitPane,
  replaceFocusedPane,
  focusPane,
  closePane,
  soloPane,
  reorderPanes,
  resizeAdjacentPanes,
  resetPaneWidths,
  closeWorkspaceToHub,
  reconcileWorkspaceWithDiscoverApps,
  resolveVisiblePanesForViewport,
  deriveDiscoverSubView,
  deriveActiveEmbeddedApp,
  collectVisibleEmbeddedAppIds,
  computePaneFlexBasis,
} from '../ui/src/utils/discoverWorkspaceHelper';

const makeCustomApp = (
  id: string,
  overrides: Partial<CustomWebAppItem> = {}
): CustomWebAppItem => ({
  id,
  name: `App ${id}`,
  url: `https://${id}.example.com`,
  description: `Description ${id}`,
  icon: 'Globe',
  color: 'from-blue-500 to-cyan-600',
  useGateway: false,
  createdAt: 1700000000000,
  ...overrides,
});

const makeDiscoverCustomApp = (
  id: string,
  overrides: Partial<DiscoverAppItem> = {}
): DiscoverAppItem => ({
  id,
  type: 'custom',
  name: `App ${id}`,
  url: `https://${id}.example.com`,
  description: `Description ${id}`,
  icon: 'Globe',
  color: 'from-blue-500 to-cyan-600',
  enabled: true,
  order: 0,
  useGateway: false,
  createdAt: 1700000000000,
  ...overrides,
});

function sumWidths(widths: ReadonlyArray<number>): number {
  return widths.reduce((acc, w) => acc + w, 0);
}

describe('discoverWorkspaceHelper — pure split-pane state machine', () => {
  it('exposes expected constants and initial states', () => {
    expect(MAX_DISCOVER_SPLIT_PANES).toBe(3);
    expect(MIN_PANE_WIDTH_PCT).toBe(20);
    expect(MIN_PANE_WIDTH_PX).toBe(280);
    expect(SPLIT_DIVIDER_WIDTH_PX).toBe(8);

    const empty = createInitialDiscoverWorkspace();
    expect(empty).toEqual({
      isOpen: false,
      panes: [],
      focusedPaneId: null,
      paneWidths: [],
    });

    const initialPg = createInitialDiscoverWorkspace('playground');
    expect(initialPg).toEqual({
      isOpen: true,
      panes: [{ id: 'playground', kind: 'playground' }],
      focusedPaneId: 'playground',
      paneWidths: [100],
    });
  });

  it('creates equal widths summing cleanly to 100 and normalizes invalid arrays', () => {
    expect(createEqualPaneWidths(0)).toEqual([]);
    expect(createEqualPaneWidths(1)).toEqual([100]);
    expect(createEqualPaneWidths(2)).toEqual([50, 50]);
    expect(createEqualPaneWidths(3)).toEqual([33.3333, 33.3333, 33.3334]);
    expect(sumWidths(createEqualPaneWidths(3))).toBeCloseTo(100, 6);

    const normalized = normalizePaneWidths([20, 60]);
    expect(normalized).toEqual([25, 75]);
    expect(normalizePaneWidths([0, -5])).toEqual([50, 50]);
    expect(normalizePaneWidths([Number.NaN, 50])).toEqual([50, 50]);
    expect(normalizePaneWidths([])).toEqual([]);
  });

  it('validates custom apps and supports openSinglePane / addSplitPane (1 -> 2 -> 3, dedupe, limit)', () => {
    expect(createEmbeddedPane(makeCustomApp('', { url: 'https://x.com' }))).toBeNull();
    expect(createEmbeddedPane(makeCustomApp('x', { url: '   ' }))).toBeNull();

    const pg = createBuiltinPane('playground');
    const roundTable = createBuiltinPane('agentGroupChat');
    const appA = makeCustomApp('app-a');
    const appB = makeCustomApp('app-b');
    const paneA = createEmbeddedPane(appA)!;
    const paneB = createEmbeddedPane(appB)!;

    // Single open
    let state = openSinglePane(createInitialDiscoverWorkspace(), pg);
    expect(state.isOpen).toBe(true);
    expect(state.panes.map((p) => p.id)).toEqual(['playground']);
    expect(state.focusedPaneId).toBe('playground');
    expect(state.paneWidths).toEqual([100]);

    // Append 2nd pane
    const r2 = addSplitPane(state, paneA);
    expect(r2.status).toBe('added');
    state = r2.state;
    expect(state.panes.map((p) => p.id)).toEqual(['playground', 'app-a']);
    expect(state.focusedPaneId).toBe('app-a');
    expect(state.paneWidths).toEqual([50, 50]);

    // Append 3rd pane
    const r3 = addSplitPane(state, roundTable);
    expect(r3.status).toBe('added');
    state = r3.state;
    expect(state.panes.map((p) => p.id)).toEqual(['playground', 'app-a', 'agentGroupChat']);
    expect(state.focusedPaneId).toBe('agentGroupChat');
    expect(state.paneWidths).toEqual([33.3333, 33.3333, 33.3334]);

    // Duplicate app focuses existing pane, updates metadata, and preserves order
    const updatedPaneA = createEmbeddedPane(makeCustomApp('app-a', { name: 'Updated App A' }))!;
    const rDup = addSplitPane(state, updatedPaneA);
    expect(rDup.status).toBe('focused');
    state = rDup.state;
    expect(state.panes.map((p) => p.id)).toEqual(['playground', 'app-a', 'agentGroupChat']);
    expect(state.panes[1].customApp?.name).toBe('Updated App A');
    expect(state.focusedPaneId).toBe('app-a');

    // 4th distinct app returns limit_reached without mutating state
    const r4 = addSplitPane(state, paneB);
    expect(r4.status).toBe('limit_reached');
    expect(r4.state).toBe(state);

    // Null pane is ignored
    const rNull = addSplitPane(state, null);
    expect(rNull.state).toBe(state);
  });

  it('replaces focused pane while preserving sibling order and widths, or focuses if already open', () => {
    const pg = createBuiltinPane('playground');
    const rt = createBuiltinPane('agentGroupChat');
    const paneA = createEmbeddedPane(makeCustomApp('a'))!;
    const paneB = createEmbeddedPane(makeCustomApp('b'))!;

    let state = openSinglePane(createInitialDiscoverWorkspace(), pg);
    state = addSplitPane(state, paneA).state;
    state = { ...state, paneWidths: [35, 65] };
    state = focusPane(state, 'playground');

    // Replace focused slot (playground) with paneB -> preserves [paneB, paneA] and [35, 65]
    const replaced = replaceFocusedPane(state, paneB);
    expect(replaced.panes.map((p) => p.id)).toEqual(['b', 'a']);
    expect(replaced.paneWidths).toEqual([35, 65]);
    expect(replaced.focusedPaneId).toBe('b');

    // Replacing with an already-open pane ('a') focuses it instead of duplicating
    const focusedExisting = replaceFocusedPane(replaced, paneA);
    expect(focusedExisting.panes.map((p) => p.id)).toEqual(['b', 'a']);
    expect(focusedExisting.focusedPaneId).toBe('a');

    // Replacing when panes is empty acts like openSinglePane
    const fromEmpty = replaceFocusedPane(createInitialDiscoverWorkspace(), rt);
    expect(fromEmpty.isOpen).toBe(true);
    expect(fromEmpty.panes.map((p) => p.id)).toEqual(['agentGroupChat']);
  });

  it('handles focusPane, closePane (right/left neighbor shift, normalization, collapse), soloPane, and closeWorkspaceToHub', () => {
    const pg = createBuiltinPane('playground');
    const rt = createBuiltinPane('agentGroupChat');
    const paneA = createEmbeddedPane(makeCustomApp('a'))!;

    let state = openSinglePane(createInitialDiscoverWorkspace(), pg);
    state = addSplitPane(state, paneA).state;
    state = addSplitPane(state, rt).state;
    state = { ...state, paneWidths: [20, 30, 50] };

    // focusPane returns exact reference if already focused
    const focusedMid = focusPane(state, 'a');
    expect(focusedMid.focusedPaneId).toBe('a');
    expect(focusPane(focusedMid, 'a')).toBe(focusedMid);

    // Close middle focused pane -> shifts focus to right neighbor ('agentGroupChat') and normalizes [20, 50] -> [28.57..., 71.42...]
    const afterCloseMid = closePane(focusedMid, 'a');
    expect(afterCloseMid.panes.map((p) => p.id)).toEqual(['playground', 'agentGroupChat']);
    expect(afterCloseMid.focusedPaneId).toBe('agentGroupChat');
    expect(sumWidths(afterCloseMid.paneWidths)).toBeCloseTo(100, 6);
    expect(afterCloseMid.paneWidths[0]).toBeCloseTo((20 / 70) * 100, 3);
    expect(afterCloseMid.paneWidths[1]).toBeCloseTo((50 / 70) * 100, 3);

    // Close right-most focused pane -> shifts focus to left neighbor ('playground')
    const afterCloseRight = closePane(afterCloseMid, 'agentGroupChat');
    expect(afterCloseRight.panes.map((p) => p.id)).toEqual(['playground']);
    expect(afterCloseRight.focusedPaneId).toBe('playground');
    expect(afterCloseRight.paneWidths).toEqual([100]);

    // Close last pane -> collapses to Hub
    const collapsed = closePane(afterCloseRight, 'playground');
    expect(collapsed).toEqual({
      isOpen: false,
      panes: [],
      focusedPaneId: null,
      paneWidths: [],
    });

    // soloPane collapses multi-pane to target single pane
    const soloed = soloPane(state, 'a');
    expect(soloed.isOpen).toBe(true);
    expect(soloed.panes.map((p) => p.id)).toEqual(['a']);
    expect(soloed.focusedPaneId).toBe('a');
    expect(soloed.paneWidths).toEqual([100]);

    // closeWorkspaceToHub sets isOpen: false while preserving panes so Hub split-open can append
    const hubState = closeWorkspaceToHub(state);
    expect(hubState.isOpen).toBe(false);
    expect(hubState.panes.map((p) => p.id)).toEqual(['playground', 'a', 'agentGroupChat']);
    expect(hubState.focusedPaneId).toBe('agentGroupChat');
  });

  it('reorders panes while carrying each pane width and preserving focus', () => {
    const pg = createBuiltinPane('playground');
    const rt = createBuiltinPane('agentGroupChat');
    const paneA = createEmbeddedPane(makeCustomApp('a'))!;

    let state = openSinglePane(createInitialDiscoverWorkspace(), pg);
    state = addSplitPane(state, paneA).state;
    state = addSplitPane(state, rt).state;
    state = { ...state, paneWidths: [25, 45, 30], focusedPaneId: 'a' };

    const reordered = reorderPanes(state, 0, 2);
    expect(reordered.panes.map((p) => p.id)).toEqual(['a', 'agentGroupChat', 'playground']);
    expect(reordered.paneWidths).toEqual([45, 30, 25]);
    expect(reordered.focusedPaneId).toBe('a');

    // No-op on invalid or equal indices
    expect(reorderPanes(state, 1, 1)).toBe(state);
    expect(reorderPanes(state, -1, 1)).toBe(state);
    expect(reorderPanes(state, 0, 5)).toBe(state);
  });

  it('resizes adjacent panes, clamps safely on narrow 768px 3-pane viewports, and resets widths', () => {
    const pg = createBuiltinPane('playground');
    const rt = createBuiltinPane('agentGroupChat');
    const paneA = createEmbeddedPane(makeCustomApp('a'))!;

    let state = openSinglePane(createInitialDiscoverWorkspace(), pg);
    state = addSplitPane(state, paneA).state;
    state = addSplitPane(state, rt).state;

    // Normal desktop drag (1200px container, divider 0)
    const resized = resizeAdjacentPanes(state, 0, 120, 1200);
    expect(resized.paneWidths[0]).toBeGreaterThan(33.3333);
    expect(resized.paneWidths[1]).toBeLessThan(33.3333);
    expect(resized.paneWidths[2]).toBe(33.3334);
    expect(sumWidths(resized.paneWidths)).toBeCloseTo(100, 6);

    // Review Focus #1: Narrow desktop 768px viewport where 3 * 280px = 840px > 768px
    const extremeLeft = resizeAdjacentPanes(state, 0, -5000, 768);
    const extremeRight = resizeAdjacentPanes(state, 0, 5000, 768);
    for (const candidate of [extremeLeft, extremeRight]) {
      expect(candidate.paneWidths.every((w) => Number.isFinite(w) && w > 0)).toBe(true);
      expect(sumWidths(candidate.paneWidths)).toBeCloseTo(100, 6);
    }

    const reset = resetPaneWidths(resized);
    expect(reset.paneWidths).toEqual([33.3333, 33.3333, 33.3334]);
  });

  it('reconciles workspace with cloud discover apps (Review Focus #3)', () => {
    const pg = createBuiltinPane('playground');
    const paneA = createEmbeddedPane(makeCustomApp('a'))!;
    const paneB = createEmbeddedPane(makeCustomApp('b'))!;

    let state = openSinglePane(createInitialDiscoverWorkspace(), pg);
    state = addSplitPane(state, paneA).state;
    state = addSplitPane(state, paneB).state;
    state = { ...state, paneWidths: [30, 40, 30], focusedPaneId: 'a' };

    // Disable focused custom app 'a', update 'b' metadata
    const reconciled = reconcileWorkspaceWithDiscoverApps(state, [
      makeDiscoverCustomApp('a', { enabled: false }),
      makeDiscoverCustomApp('b', { name: 'App B Renamed' }),
    ]);

    expect(reconciled.isOpen).toBe(true);
    expect(reconciled.panes.map((p) => p.id)).toEqual(['playground', 'b']);
    expect(reconciled.panes[1].customApp?.name).toBe('App B Renamed');
    expect(reconciled.focusedPaneId).toBe('b');
    expect(sumWidths(reconciled.paneWidths)).toBeCloseTo(100, 6);

    // When all remaining panes are removed, collapses to Hub (isOpen: false)
    const onlyCustom = openSinglePane(createInitialDiscoverWorkspace(), paneA);
    const allRemoved = reconcileWorkspaceWithDiscoverApps(onlyCustom, []);
    expect(allRemoved).toEqual({
      isOpen: false,
      panes: [],
      focusedPaneId: null,
      paneWidths: [],
    });
  });

  it('projects viewport visibility, derived sub-views, active embedded app, visible IDs, and flex-basis', () => {
    const pg = createBuiltinPane('playground');
    const paneA = createEmbeddedPane(makeCustomApp('a'))!;

    let state = openSinglePane(createInitialDiscoverWorkspace(), pg);
    state = addSplitPane(state, paneA).state;
    state = { ...state, paneWidths: [40, 60], focusedPaneId: 'a' };

    const desktopProj = resolveVisiblePanesForViewport(state, true);
    expect(desktopProj.panes.map((p) => p.id)).toEqual(['playground', 'a']);
    expect(desktopProj.paneWidths).toEqual([40, 60]);
    expect(desktopProj.focusedPaneId).toBe('a');

    const mobileProj = resolveVisiblePanesForViewport(state, false);
    expect(mobileProj.panes.map((p) => p.id)).toEqual(['a']);
    expect(mobileProj.paneWidths).toEqual([100]);
    expect(mobileProj.focusedPaneId).toBe('a');

    expect(deriveDiscoverSubView(state)).toBe('embeddedWeb');
    expect(deriveActiveEmbeddedApp(state)?.id).toBe('a');
    expect(deriveDiscoverSubView(focusPane(state, 'playground'))).toBe('playground');
    expect(deriveActiveEmbeddedApp(focusPane(state, 'playground'))).toBeNull();
    expect(deriveDiscoverSubView(closeWorkspaceToHub(state))).toBe('hub');
    expect(collectVisibleEmbeddedAppIds(state)).toEqual(new Set(['a']));
    expect(collectVisibleEmbeddedAppIds(closeWorkspaceToHub(state))).toEqual(new Set());

    expect(computePaneFlexBasis(100, 1)).toBe('100%');
    expect(computePaneFlexBasis(50, 2)).toBe('calc((100% - 8px) * 0.5)');
    expect(computePaneFlexBasis(33.3333, 3)).toBe('calc((100% - 16px) * 0.333333)');
  });

  it('protects currently visible split custom apps from LRU eviction (Review Focus #2)', () => {
    const appA = makeCustomApp('a');
    const appB = makeCustomApp('b');
    const appC = makeCustomApp('c');
    const appD = makeCustomApp('d');

    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, appA); // seq 1 (oldest LRU)
    pool = activateEmbeddedPoolApp(pool, appB); // seq 2
    pool = activateEmbeddedPoolApp(pool, appC); // seq 3

    // Protect a and b (even though a is oldest LRU), so activating d must evict c
    const nextPool = activateEmbeddedPoolApp(pool, appD, 3, new Set(['a', 'b']));
    expect(nextPool.map((e) => e.app.id)).toEqual(['a', 'b', 'd']);
  });
});

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('i18n & pane-ready view props', () => {
  const requiredDiscoverKeys = [
    'splitOpen',
    'inSplitView',
    'addSplitPane',
    'addSplitTitle',
    'noMoreAppsToSplit',
    'splitLimitReached',
    'soloFocusedPane',
    'soloPane',
    'closePane',
    'reloadPane',
    'dragToReorder',
    'dragToResize',
    'doubleClickResetWidths',
  ] as const;

  it('defines all 13 split-view i18n keys in both zh.ts and en.ts', () => {
    const zh = readUi('i18n/locales/zh.ts');
    const en = readUi('i18n/locales/en.ts');

    for (const key of requiredDiscoverKeys) {
      expect(zh).toContain(`${key}:`);
      expect(en).toContain(`${key}:`);
    }
  });

  it('updates EmbeddedWebView.tsx with isSplitPane, paneId, data-discover-pane-id, and border suppression', () => {
    const embedded = readUi('components/EmbeddedWebView.tsx');
    expect(embedded).toContain('isSplitPane?: boolean');
    expect(embedded).toContain('paneId?: string');
    expect(embedded).toContain('data-discover-pane-id={paneId ?? app.id}');
    expect(embedded).toContain('isFullscreen || isSplitPane');
  });

  it('updates PlaygroundView.tsx and AgentGroupChatView.tsx with isCompactPane overlay drawer mode', () => {
    const playground = readUi('components/PlaygroundView.tsx');
    expect(playground).toContain('isCompactPane?: boolean');
    expect(playground).toContain('wasCompactPaneRef');
    expect(playground).toContain('isCompactPane || isMobileScreenOrDevice()');
    expect(playground).toContain('isFullscreen || isCompactPane');

    const groupChat = readUi('components/AgentGroupChatView.tsx');
    expect(groupChat).toContain('isCompactPane?: boolean');
    expect(groupChat).toContain('wasCompactPaneRef');
    expect(groupChat).toContain('isCompactPane || isMobileScreenOrDevice()');
    expect(groupChat).toContain('absolute left-0 top-0 bottom-0 z-30');
    expect(groupChat).toContain('absolute right-0 top-0 bottom-0 z-30');
  });
});

describe('DiscoverPaneFrame & DiscoverWorkspaceStage contracts', () => {
  it('DiscoverPaneFrame renders pass-through when !isSplitMode and framed header with actions when isSplitMode', () => {
    const frame = readUi('components/DiscoverPaneFrame.tsx');

    expect(frame).toContain('export interface DiscoverPaneFrameProps');
    expect(frame).toContain('if (!isSplitMode)');
    expect(frame).toContain('data-testid={`discover-pane-header-${paneId}`}');
    expect(frame).toContain("data-focused={isFocused ? 'true' : 'false'}");
    expect(frame).toContain('data-testid={`discover-pane-reload-${paneId}`}');
    expect(frame).toContain('data-testid={`discover-pane-solo-${paneId}`}');
    expect(frame).toContain('data-testid={`discover-pane-close-${paneId}`}');
    expect(frame).toContain('onPointerDownCapture={() => onFocus(paneId)}');
    expect(frame).toContain('onFocusCapture={() => onFocus(paneId)}');
    expect(frame).toContain('e.stopPropagation()');
  });

  it('DiscoverWorkspaceStage renders fixed-order keep-alive slots with CSS order, dividers, drag shield, and iframe blur focus detection (Review Focus #4)', () => {
    const stage = readUi('components/DiscoverWorkspaceStage.tsx');

    expect(stage).toContain('export interface BuiltinWorkbenchReloadKeys');
    expect(stage).toContain('export interface DiscoverWorkspaceStageProps');
    expect(stage).toContain('data-testid="discover-workspace-stage"');
    expect(stage).toContain('data-testid="builtin-keepalive-slot-playground"');
    expect(stage).toContain('data-testid="builtin-keepalive-slot-agentGroupChat"');
    expect(stage).toContain('data-testid={`embedded-keepalive-slot-${entry.app.id}`}');
    expect(stage).toContain('key={`${entry.app.id}_${entry.reloadKey}`}');
    expect(stage).toContain('order: visibleIndex * 2');
    expect(stage).toContain('data-testid={`discover-split-divider-${dividerIndex}`}');
    expect(stage).toContain('order: dividerIndex * 2 + 1');
    expect(stage).toContain('computePaneFlexBasis');
    expect(stage).toContain('el.inert = !isSlotVisible');
    expect(stage).toContain('aria-hidden={!isSlotVisible}');
    expect(stage).toContain('isActive={isSlotVisible}');
    expect(stage).toContain('data-testid="discover-drag-shield"');
    expect(stage).toContain("window.addEventListener('pointermove'");
    expect(stage).toContain("window.addEventListener('pointerup'");
    expect(stage).toContain("window.addEventListener('pointercancel'");
    expect(stage).toContain("window.addEventListener('blur'");
    expect(stage).toContain("window.removeEventListener('pointermove'");
    expect(stage).toContain("window.removeEventListener('pointerup'");
    expect(stage).toContain("window.removeEventListener('pointercancel'");
    expect(stage).toContain("window.removeEventListener('blur'");
    expect(stage).toContain('data-discover-pane-id');
    expect(stage).toContain("window.matchMedia('(min-width: 768px)')");
    expect(stage).toContain('resolveVisiblePanesForViewport(workspace, isDesktop)');
  });
});

describe('DiscoverHubView & DiscoverAppSwitcher desktop split entry points', () => {
  it('filterAvailableSplitApps excludes disabled apps and openPaneIds while preserving order and grouping', () => {
    const apps: DiscoverAppItem[] = [
      {
        id: 'playground',
        type: 'builtin',
        name: 'AI Playground',
        icon: 'Play',
        color: 'from-emerald-500 to-teal-600',
        enabled: true,
        order: 0,
      },
      {
        id: 'agentGroupChat',
        type: 'builtin',
        name: 'Agent Roundtable',
        icon: 'Users',
        color: 'from-violet-500 to-purple-600',
        enabled: true,
        order: 1,
      },
      makeDiscoverCustomApp('custom-1', { order: 2 }),
      makeDiscoverCustomApp('custom-disabled', { enabled: false, order: 3 }),
      makeDiscoverCustomApp('custom-2', { order: 4 }),
    ];

    const available = filterAvailableSplitApps(apps, ['playground', 'custom-1']);
    expect(available.builtinApps.map((a) => a.id)).toEqual(['agentGroupChat']);
    expect(available.customApps.map((a) => a.id)).toEqual(['custom-2']);
    expect(available.totalCount).toBe(2);
  });

  it('DiscoverHubView exposes desktop-only split buttons and badges with stopPropagation (Review Focus #5)', () => {
    const hub = readUi('components/DiscoverHubView.tsx');

    expect(hub).toContain('splitAppIds?: string[]');
    expect(hub).toContain('onSplitSelectTool?: (tool: DiscoverToolId) => void');
    expect(hub).toContain('onSplitSelectCustomApp?: (app: CustomWebAppItem) => void');
    expect(hub).toContain('data-testid={`discover-split-open-${app.id}`}');
    expect(hub).toContain('data-testid={`discover-split-badge-${app.id}`}');
    expect(hub).toContain('handleSplitLaunchApp');

    // Mobile section (md:hidden) must NOT contain split controls
    const mobileMarker = '1. Mobile WeChat Style Discover Page';
    const desktopMarker = '2. Desktop Two-Tier Discover Hub';
    const mobileStart = hub.indexOf(mobileMarker);
    const desktopStart = hub.indexOf(desktopMarker);
    expect(mobileStart).toBeGreaterThan(-1);
    expect(desktopStart).toBeGreaterThan(mobileStart);
    const mobileBlock = hub.slice(mobileStart, desktopStart);
    expect(mobileBlock).not.toContain('discover-split-open-');
    expect(mobileBlock).not.toContain('discover-split-badge-');

    // Desktop section split button stops propagation on click and keydown
    const desktopBlock = hub.slice(desktopStart);
    expect(desktopBlock).toContain('discover-split-open-');
    expect(desktopBlock).toContain('onKeyDown={(e) => e.stopPropagation()}');
  });

  it('DiscoverAppSwitcher provides desktop split count, add-split popover, row + button, and solo action without mobile leakage', () => {
    const switcher = readUi('components/DiscoverAppSwitcher.tsx');

    expect(switcher).toContain('splitPaneIds?: string[]');
    expect(switcher).toContain('maxSplitPanes?: number');
    expect(switcher).toContain('onAddSplitTool?: (tool: DiscoverToolId) => void');
    expect(switcher).toContain('onAddSplitCustomApp?: (app: CustomWebAppItem) => void');
    expect(switcher).toContain('onSoloFocusedPane?: () => void');
    expect(switcher).toContain('data-testid="discover-switcher-split-count"');
    expect(switcher).toContain('data-testid="discover-add-split-trigger"');
    expect(switcher).toContain('data-testid="discover-add-split-popover"');
    expect(switcher).toContain('data-testid={`discover-switcher-add-split-${app.id}`}');
    expect(switcher).toContain('data-testid="discover-switcher-solo-pane"');
    expect(switcher).toContain('filterAvailableSplitApps');
    expect(switcher).not.toContain('text-zinc-400');
    expect(switcher).not.toMatch(/\bslate-/);
    expect(switcher).not.toContain('Monitor');
  });
});

describe('App.tsx — unified discover split workspace wiring', () => {
  it('wires DiscoverWorkspaceStage and discoverWorkspaceHelper state machine in App.tsx', () => {
    const app = readUi('App.tsx');

    expect(app).toContain("from './components/DiscoverWorkspaceStage'");
    expect(app).toContain("from './utils/discoverWorkspaceHelper'");
    expect(app).toContain('<DiscoverWorkspaceStage');

    for (const fnName of [
      'openSinglePane',
      'addSplitPane',
      'replaceFocusedPane',
      'focusPane',
      'closePane',
      'soloPane',
      'reorderPanes',
      'resizeAdjacentPanes',
      'resetPaneWidths',
      'reconcileWorkspaceWithDiscoverApps',
      'closeWorkspaceToHub',
    ]) {
      expect(app).toContain(fnName);
    }

    expect(app).toContain('builtinReloadKeys');
    expect(app).toContain('discover.splitLimitReached');
    expect(app).toContain('collectVisibleEmbeddedAppIds');
    expect(app).toContain('setEmbeddedPool([])');
    expect(app).toContain('setMountedWorkbenches({ playground: false, agentGroupChat: false })');
  });

  it('keeps all React hooks strictly before early loading/auth return in App.tsx', () => {
    const app = readUi('App.tsx');
    const firstEarlyReturnIdx = app.indexOf('if (loading && isAuthenticated === null)');
    expect(firstEarlyReturnIdx).toBeGreaterThan(0);

    const codeAfterFirstEarlyReturn = app.slice(firstEarlyReturnIdx);
    const hookCallMatch = codeAfterFirstEarlyReturn.match(
      /\buse(?:State|Effect|LayoutEffect|Memo|Callback|Ref|Context|Reducer)\s*\(/
    );
    expect(hookCallMatch).toBeNull();
  });
});
