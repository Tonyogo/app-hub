import type { CustomWebAppItem } from '../types/customWebApps';
import type { DiscoverAppItem, DiscoverToolId } from '../types/discoverApps';
import type { MobileDiscoverSubView } from './mobileViewportHelper';

export const MAX_DISCOVER_SPLIT_PANES = 3;
export const MIN_PANE_WIDTH_PCT = 20;
export const MIN_PANE_WIDTH_PX = 280;
export const SPLIT_DIVIDER_WIDTH_PX = 8;

export type DiscoverPaneKind = 'playground' | 'embedded';

export interface LegacyBuiltinToolRedirect {
  tool: DiscoverToolId;
  workbenchMode?: 'roundtable';
}

export function resolveLegacyBuiltinToolRedirect(id: string): LegacyBuiltinToolRedirect | null {
  if (id === 'agentGroupChat') {
    return { tool: 'playground', workbenchMode: 'roundtable' };
  }
  return null;
}

export interface DiscoverPaneItem {
  id: string;
  kind: DiscoverPaneKind;
  customApp?: CustomWebAppItem;
}

export interface DiscoverWorkspaceState {
  isOpen: boolean;
  panes: DiscoverPaneItem[];
  focusedPaneId: string | null;
  paneWidths: number[];
}

export type AddSplitPaneStatus = 'added' | 'focused' | 'limit_reached';

export interface AddSplitPaneResult {
  state: DiscoverWorkspaceState;
  status: AddSplitPaneStatus;
}

export interface VisiblePaneProjection {
  panes: DiscoverPaneItem[];
  paneWidths: number[];
  focusedPaneId: string | null;
}

export function createBuiltinPane(tool: DiscoverToolId): DiscoverPaneItem {
  return {
    id: tool,
    kind: tool,
  };
}

export function createEmbeddedPane(app: CustomWebAppItem): DiscoverPaneItem | null {
  if (!app?.id?.trim() || !app?.url?.trim()) {
    return null;
  }
  return {
    id: app.id,
    kind: 'embedded',
    customApp: app,
  };
}

export function createInitialDiscoverWorkspace(initialTool?: string): DiscoverWorkspaceState {
  if (initialTool === 'playground' || initialTool === 'agentGroupChat') {
    const pane = createBuiltinPane('playground');
    return {
      isOpen: true,
      panes: [pane],
      focusedPaneId: pane.id,
      paneWidths: [100],
    };
  }

  return {
    isOpen: false,
    panes: [],
    focusedPaneId: null,
    paneWidths: [],
  };
}

export function createEqualPaneWidths(count: number): number[] {
  if (!Number.isFinite(count) || count <= 0) {
    return [];
  }
  const n = Math.floor(count);
  if (n === 1) return [100];
  if (n === 2) return [50, 50];
  if (n === 3) return [33.3333, 33.3333, 33.3334];

  const base = Number((100 / n).toFixed(4));
  const widths = Array<number>(n).fill(base);
  const sumWithoutLast = base * (n - 1);
  widths[n - 1] = Number((100 - sumWithoutLast).toFixed(4));
  return widths;
}

export function normalizePaneWidths(widths: ReadonlyArray<number>): number[] {
  if (!Array.isArray(widths) || widths.length === 0) {
    return [];
  }

  let sum = 0;
  for (const w of widths) {
    if (!Number.isFinite(w) || w <= 0) {
      return createEqualPaneWidths(widths.length);
    }
    sum += w;
  }

  if (sum <= 0) {
    return createEqualPaneWidths(widths.length);
  }

  const scaled = widths.map((w) => (w / sum) * 100);
  const rounded = scaled.map((w) => Number(w.toFixed(4)));
  const prefixSum = rounded.slice(0, -1).reduce((acc, w) => acc + w, 0);
  rounded[rounded.length - 1] = Number((100 - prefixSum).toFixed(4));
  return rounded;
}

export function openSinglePane(
  state: DiscoverWorkspaceState,
  pane: DiscoverPaneItem | null
): DiscoverWorkspaceState {
  if (!pane) {
    return state;
  }
  return {
    isOpen: true,
    panes: [pane],
    focusedPaneId: pane.id,
    paneWidths: [100],
  };
}

export function addSplitPane(
  state: DiscoverWorkspaceState,
  pane: DiscoverPaneItem | null,
  maxPanes: number = MAX_DISCOVER_SPLIT_PANES
): AddSplitPaneResult {
  if (!pane) {
    return { state, status: 'limit_reached' };
  }

  const existingIdx = state.panes.findIndex((p) => p.id === pane.id);
  if (existingIdx >= 0) {
    const nextPanes = state.panes.map((p, idx) => (idx === existingIdx ? pane : p));
    const nextWidths =
      state.paneWidths.length === nextPanes.length
        ? state.paneWidths
        : createEqualPaneWidths(nextPanes.length);
    return {
      state: {
        isOpen: true,
        panes: nextPanes,
        focusedPaneId: pane.id,
        paneWidths: nextWidths,
      },
      status: 'focused',
    };
  }

  const limit = Math.max(1, Math.floor(maxPanes));
  if (state.panes.length >= limit) {
    return { state, status: 'limit_reached' };
  }

  const nextPanes = [...state.panes, pane];
  return {
    state: {
      isOpen: true,
      panes: nextPanes,
      focusedPaneId: pane.id,
      paneWidths: createEqualPaneWidths(nextPanes.length),
    },
    status: 'added',
  };
}

export function replaceFocusedPane(
  state: DiscoverWorkspaceState,
  pane: DiscoverPaneItem | null
): DiscoverWorkspaceState {
  if (!pane) {
    return state;
  }

  const existingIdx = state.panes.findIndex((p) => p.id === pane.id);
  if (existingIdx >= 0) {
    const nextPanes = state.panes.map((p, idx) => (idx === existingIdx ? pane : p));
    const nextWidths =
      state.paneWidths.length === nextPanes.length
        ? state.paneWidths
        : createEqualPaneWidths(nextPanes.length);
    return {
      isOpen: true,
      panes: nextPanes,
      focusedPaneId: pane.id,
      paneWidths: nextWidths,
    };
  }

  if (state.panes.length === 0) {
    return openSinglePane(state, pane);
  }

  const targetIdx = state.panes.findIndex((p) => p.id === state.focusedPaneId);
  const replaceIdx = targetIdx >= 0 ? targetIdx : 0;
  const nextPanes = state.panes.map((p, idx) => (idx === replaceIdx ? pane : p));
  const nextWidths =
    state.paneWidths.length === nextPanes.length
      ? state.paneWidths
      : createEqualPaneWidths(nextPanes.length);

  return {
    isOpen: true,
    panes: nextPanes,
    focusedPaneId: pane.id,
    paneWidths: nextWidths,
  };
}

export function focusPane(state: DiscoverWorkspaceState, paneId: string): DiscoverWorkspaceState {
  if (state.focusedPaneId === paneId) {
    return state;
  }
  if (!state.panes.some((p) => p.id === paneId)) {
    return state;
  }
  return {
    ...state,
    focusedPaneId: paneId,
  };
}

export function closePane(state: DiscoverWorkspaceState, paneId: string): DiscoverWorkspaceState {
  const removeIdx = state.panes.findIndex((p) => p.id === paneId);
  if (removeIdx < 0) {
    return state;
  }

  const remainingPanes = state.panes.filter((_, idx) => idx !== removeIdx);
  if (remainingPanes.length === 0) {
    return {
      isOpen: false,
      panes: [],
      focusedPaneId: null,
      paneWidths: [],
    };
  }

  const rawRemainingWidths =
    state.paneWidths.length === state.panes.length
      ? state.paneWidths.filter((_, idx) => idx !== removeIdx)
      : createEqualPaneWidths(remainingPanes.length);
  const nextWidths = normalizePaneWidths(rawRemainingWidths);

  let nextFocusedPaneId = state.focusedPaneId;
  if (state.focusedPaneId === paneId || !remainingPanes.some((p) => p.id === nextFocusedPaneId)) {
    const neighborIdx = Math.min(removeIdx, remainingPanes.length - 1);
    nextFocusedPaneId = remainingPanes[neighborIdx].id;
  }

  return {
    ...state,
    panes: remainingPanes,
    paneWidths: nextWidths,
    focusedPaneId: nextFocusedPaneId,
  };
}

export function soloPane(state: DiscoverWorkspaceState, paneId: string): DiscoverWorkspaceState {
  const target = state.panes.find((p) => p.id === paneId);
  if (!target) {
    return state;
  }
  return {
    isOpen: true,
    panes: [target],
    focusedPaneId: target.id,
    paneWidths: [100],
  };
}

export function reorderPanes(
  state: DiscoverWorkspaceState,
  fromIndex: number,
  toIndex: number
): DiscoverWorkspaceState {
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= state.panes.length ||
    toIndex >= state.panes.length ||
    fromIndex === toIndex
  ) {
    return state;
  }

  const nextPanes = [...state.panes];
  const [movedPane] = nextPanes.splice(fromIndex, 1);
  nextPanes.splice(toIndex, 0, movedPane);

  const baseWidths =
    state.paneWidths.length === state.panes.length
      ? [...state.paneWidths]
      : createEqualPaneWidths(state.panes.length);
  const [movedWidth] = baseWidths.splice(fromIndex, 1);
  baseWidths.splice(toIndex, 0, movedWidth);

  return {
    ...state,
    panes: nextPanes,
    paneWidths: baseWidths,
  };
}

export function resizeAdjacentPanes(
  state: DiscoverWorkspaceState,
  dividerIndex: number,
  deltaPx: number,
  containerWidthPx: number
): DiscoverWorkspaceState {
  if (
    !Number.isInteger(dividerIndex) ||
    dividerIndex < 0 ||
    dividerIndex >= state.panes.length - 1 ||
    !Number.isFinite(deltaPx) ||
    !Number.isFinite(containerWidthPx) ||
    containerWidthPx <= 0 ||
    deltaPx === 0
  ) {
    return state;
  }

  const widths =
    state.paneWidths.length === state.panes.length
      ? [...state.paneWidths]
      : createEqualPaneWidths(state.panes.length);

  const usableWidth = Math.max(
    1,
    containerWidthPx - (state.panes.length - 1) * SPLIT_DIVIDER_WIDTH_PX
  );
  const deltaPct = (deltaPx / usableWidth) * 100;

  const left = widths[dividerIndex];
  const right = widths[dividerIndex + 1];
  const pairSum = left + right;
  if (!Number.isFinite(pairSum) || pairSum <= 0) {
    return state;
  }

  const minPct = Math.min(
    pairSum / 2,
    Math.max(MIN_PANE_WIDTH_PCT, (MIN_PANE_WIDTH_PX / usableWidth) * 100)
  );

  const nextLeft = Math.max(minPct, Math.min(pairSum - minPct, left + deltaPct));
  const nextRight = pairSum - nextLeft;

  widths[dividerIndex] = nextLeft;
  widths[dividerIndex + 1] = nextRight;

  return {
    ...state,
    paneWidths: widths,
  };
}

export function resetPaneWidths(state: DiscoverWorkspaceState): DiscoverWorkspaceState {
  if (state.panes.length === 0) {
    return state;
  }
  return {
    ...state,
    paneWidths: createEqualPaneWidths(state.panes.length),
  };
}

export function closeWorkspaceToHub(state: DiscoverWorkspaceState): DiscoverWorkspaceState {
  if (!state.isOpen) {
    return state;
  }
  return {
    ...state,
    isOpen: false,
  };
}

function toCustomWebAppFromDiscover(
  item: DiscoverAppItem,
  fallbackCreatedAt?: number
): CustomWebAppItem {
  return {
    id: item.id,
    name: item.name,
    url: item.url || '',
    description: item.description,
    icon: item.icon,
    color: item.color,
    useGateway: item.useGateway,
    createdAt: item.createdAt ?? fallbackCreatedAt ?? Date.now(),
  };
}

function hasCustomAppChanged(prev: CustomWebAppItem | undefined, next: CustomWebAppItem): boolean {
  if (!prev) return true;
  return (
    prev.name !== next.name ||
    prev.url !== next.url ||
    prev.description !== next.description ||
    prev.icon !== next.icon ||
    prev.color !== next.color ||
    Boolean(prev.useGateway) !== Boolean(next.useGateway)
  );
}

export function reconcileWorkspaceWithDiscoverApps(
  state: DiscoverWorkspaceState,
  discoverApps: ReadonlyArray<DiscoverAppItem>
): DiscoverWorkspaceState {
  if (state.panes.length === 0 || !Array.isArray(discoverApps)) {
    return state;
  }

  const activeCustomMap = new Map<string, DiscoverAppItem>();
  for (const item of discoverApps) {
    if (item.type === 'custom' && item.enabled && item.url?.trim()) {
      activeCustomMap.set(item.id, item);
    }
  }

  let changed = false;
  const nextPanes: DiscoverPaneItem[] = [];
  const nextRawWidths: number[] = [];
  const sourceWidths =
    state.paneWidths.length === state.panes.length
      ? state.paneWidths
      : createEqualPaneWidths(state.panes.length);

  const seenIds = new Set<string>();
  let remappedFocusedPaneId = state.focusedPaneId;

  for (let i = 0; i < state.panes.length; i += 1) {
    const pane = state.panes[i];
    if ((pane.kind as string) === 'agentGroupChat') {
      changed = true;
      if (state.focusedPaneId === pane.id) {
        remappedFocusedPaneId = 'playground';
      }
      if (seenIds.has('playground')) {
        continue;
      }
      seenIds.add('playground');
      nextPanes.push(createBuiltinPane('playground'));
      nextRawWidths.push(sourceWidths[i]);
      continue;
    }

    if (pane.kind !== 'embedded') {
      if (seenIds.has(pane.id)) {
        changed = true;
        continue;
      }
      seenIds.add(pane.id);
      nextPanes.push(pane);
      nextRawWidths.push(sourceWidths[i]);
      continue;
    }

    const matched = activeCustomMap.get(pane.id);
    if (!matched) {
      changed = true;
      continue;
    }

    if (seenIds.has(pane.id)) {
      changed = true;
      continue;
    }
    seenIds.add(pane.id);
    const nextApp = toCustomWebAppFromDiscover(matched, pane.customApp?.createdAt);
    if (hasCustomAppChanged(pane.customApp, nextApp)) {
      changed = true;
      nextPanes.push({ ...pane, customApp: nextApp });
    } else {
      nextPanes.push(pane);
    }
    nextRawWidths.push(sourceWidths[i]);
  }

  if (!changed) {
    return state;
  }

  if (nextPanes.length === 0) {
    return {
      isOpen: false,
      panes: [],
      focusedPaneId: null,
      paneWidths: [],
    };
  }

  let nextFocusedPaneId = remappedFocusedPaneId;
  if (!nextFocusedPaneId || !nextPanes.some((p) => p.id === nextFocusedPaneId)) {
    const oldFocusIdx = state.panes.findIndex((p) => p.id === state.focusedPaneId);
    const fallbackIdx = oldFocusIdx >= 0 ? Math.min(oldFocusIdx, nextPanes.length - 1) : 0;
    nextFocusedPaneId = nextPanes[fallbackIdx].id;
  }

  return {
    ...state,
    panes: nextPanes,
    paneWidths: normalizePaneWidths(nextRawWidths),
    focusedPaneId: nextFocusedPaneId,
  };
}

export function resolveVisiblePanesForViewport(
  state: DiscoverWorkspaceState,
  isDesktop: boolean
): VisiblePaneProjection {
  if (!state.isOpen || state.panes.length === 0) {
    return {
      panes: [],
      paneWidths: [],
      focusedPaneId: null,
    };
  }

  const focusedPane = state.panes.find((p) => p.id === state.focusedPaneId) ?? state.panes[0];

  if (!isDesktop) {
    return {
      panes: [focusedPane],
      paneWidths: [100],
      focusedPaneId: focusedPane.id,
    };
  }

  const widths =
    state.paneWidths.length === state.panes.length
      ? state.paneWidths
      : createEqualPaneWidths(state.panes.length);

  return {
    panes: state.panes,
    paneWidths: widths,
    focusedPaneId: focusedPane.id,
  };
}

export function deriveDiscoverSubView(state: DiscoverWorkspaceState): MobileDiscoverSubView {
  if (!state.isOpen || state.panes.length === 0) {
    return 'hub';
  }
  const focusedPane = state.panes.find((p) => p.id === state.focusedPaneId) ?? state.panes[0];
  if (focusedPane.kind === 'playground' || (focusedPane.kind as string) === 'agentGroupChat') {
    return 'playground';
  }
  return 'embeddedWeb';
}

export function deriveActiveEmbeddedApp(state: DiscoverWorkspaceState): CustomWebAppItem | null {
  if (!state.isOpen || state.panes.length === 0) {
    return null;
  }
  const focusedPane = state.panes.find((p) => p.id === state.focusedPaneId) ?? state.panes[0];
  if (focusedPane.kind === 'embedded' && focusedPane.customApp) {
    return focusedPane.customApp;
  }
  return null;
}

export function collectVisibleEmbeddedAppIds(state: DiscoverWorkspaceState): Set<string> {
  const ids = new Set<string>();
  if (!state.isOpen) {
    return ids;
  }
  for (const pane of state.panes) {
    if (pane.kind === 'embedded') {
      ids.add(pane.id);
    }
  }
  return ids;
}

export function computePaneFlexBasis(widthPct: number, paneCount: number): string {
  if (paneCount <= 1) {
    return '100%';
  }
  const totalDividerPx = (paneCount - 1) * SPLIT_DIVIDER_WIDTH_PX;
  const ratio = Number((widthPct / 100).toFixed(6));
  return `calc((100% - ${totalDividerPx}px) * ${ratio})`;
}
