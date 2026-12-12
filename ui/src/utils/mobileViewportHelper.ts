interface WindowLike {
  innerWidth: number;
}

interface NavigatorLike {
  userAgent: string;
}

/**
 * Detects whether the current client is a mobile device or viewport (< 768px).
 * Safe for server-side evaluation.
 */
export function isMobileScreenOrDevice(): boolean {
  const globalScope = globalThis as unknown as {
    window?: WindowLike;
    navigator?: NavigatorLike;
  };

  if (!globalScope.window) {
    return false;
  }

  const win = globalScope.window;
  const nav = globalScope.navigator;
  const isNarrowScreen = typeof win.innerWidth === 'number' && win.innerWidth < 768;
  const isMobileUserAgent =
    typeof nav?.userAgent === 'string' &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(nav.userAgent);

  return isNarrowScreen || Boolean(isMobileUserAgent);
}

export type MobileTabType = 'dashboard' | 'logs' | 'discover';
export type MobileDiscoverSubView = 'hub' | 'playground' | 'agentGroupChat' | 'embeddedWeb';
export type MobileSecondaryViewType =
  'none' | 'config' | 'logDetail' | 'playground' | 'agentGroupChat' | 'embeddedWeb';

export interface MobileNavigationInput {
  activeTab: MobileTabType;
  mobileLogDetailOpen: boolean;
  discoverSubView: MobileDiscoverSubView;
  isConfigOpen: boolean;
}

export interface MobileShellState {
  isSecondaryView: boolean;
  secondaryViewType: MobileSecondaryViewType;
  showBottomNav: boolean;
  showEffortSelectorOnMobile: boolean;
}

export interface MobileBackTransitionResult {
  nextConfigOpen: boolean;
  nextMobileLogDetailOpen: boolean;
  nextDiscoverSubView: MobileDiscoverSubView;
  shouldResetEmbeddedFullscreen: boolean;
}

/**
 * Resolves current App Shell state (primary vs secondary views) for mobile viewports.
 */
export function resolveMobileShellState(input: MobileNavigationInput): MobileShellState {
  if (input.isConfigOpen) {
    return {
      isSecondaryView: true,
      secondaryViewType: 'config',
      showBottomNav: false,
      showEffortSelectorOnMobile: false,
    };
  }

  if (input.activeTab === 'logs' && input.mobileLogDetailOpen) {
    return {
      isSecondaryView: true,
      secondaryViewType: 'logDetail',
      showBottomNav: false,
      showEffortSelectorOnMobile: false,
    };
  }

  if (input.activeTab === 'discover' && input.discoverSubView === 'playground') {
    return {
      isSecondaryView: true,
      secondaryViewType: 'playground',
      showBottomNav: false,
      showEffortSelectorOnMobile: true,
    };
  }

  if (input.activeTab === 'discover' && input.discoverSubView === 'agentGroupChat') {
    return {
      isSecondaryView: true,
      secondaryViewType: 'agentGroupChat',
      showBottomNav: false,
      showEffortSelectorOnMobile: true,
    };
  }

  if (input.activeTab === 'discover' && input.discoverSubView === 'embeddedWeb') {
    return {
      isSecondaryView: true,
      secondaryViewType: 'embeddedWeb',
      showBottomNav: false,
      showEffortSelectorOnMobile: true,
    };
  }

  return {
    isSecondaryView: false,
    secondaryViewType: 'none',
    showBottomNav: true,
    showEffortSelectorOnMobile: true,
  };
}

/**
 * Determines the next navigation state when pressing the back button on mobile.
 */
export function resolveNextStateAfterMobileBack(
  input: MobileNavigationInput
): MobileBackTransitionResult {
  if (input.isConfigOpen) {
    return {
      nextConfigOpen: false,
      nextMobileLogDetailOpen: input.mobileLogDetailOpen,
      nextDiscoverSubView: input.discoverSubView,
      shouldResetEmbeddedFullscreen: false,
    };
  }

  if (input.activeTab === 'logs' && input.mobileLogDetailOpen) {
    return {
      nextConfigOpen: false,
      nextMobileLogDetailOpen: false,
      nextDiscoverSubView: input.discoverSubView,
      shouldResetEmbeddedFullscreen: false,
    };
  }

  if (input.activeTab === 'discover' && input.discoverSubView !== 'hub') {
    return {
      nextConfigOpen: false,
      nextMobileLogDetailOpen: false,
      nextDiscoverSubView: 'hub',
      shouldResetEmbeddedFullscreen: true,
    };
  }

  return {
    nextConfigOpen: false,
    nextMobileLogDetailOpen: false,
    nextDiscoverSubView: input.discoverSubView,
    shouldResetEmbeddedFullscreen: false,
  };
}

/**
 * Resolves the next discover sub-view when switching tabs.
 * Preserves the current discover sub-view when navigating away and back to discover,
 * only resetting to 'hub' when clicking the discover tab while already viewing discover.
 */
export function resolveNextDiscoverSubViewOnTabChange(
  currentTab: MobileTabType,
  nextTab: MobileTabType,
  currentSubView: MobileDiscoverSubView
): MobileDiscoverSubView {
  if (nextTab === 'discover' && currentTab === 'discover') {
    return 'hub';
  }
  return currentSubView;
}

/**
 * Determines whether the playground settings panel should be initially open.
 * On mobile devices / screens (< 768px), it defaults to collapsed (false).
 */
export function getInitialPlaygroundSettingsOpen(
  isMobile: boolean = isMobileScreenOrDevice()
): boolean {
  return !isMobile;
}

/**
 * Determines whether the playground chat history sidebar should be initially open.
 * Following Google AI Studio layout conventions, history starts collapsed (false)
 * so the center chat canvas and right Run Settings panel have maximum width.
 */
export function getInitialPlaygroundHistoryOpen(): boolean {
  return false;
}

/**
 * Determines whether an embedded custom web app should default to fullscreen mode
 * when opened from the Discover Hub. On mobile viewports (< 768px or mobile UA),
 * it defaults to true so the secondary app fills the screen immediately.
 */
export function getInitialEmbeddedFullscreen(
  isMobile: boolean = isMobileScreenOrDevice()
): boolean {
  return isMobile;
}

export interface PlaygroundDrawerState {
  isHistoryOpen: boolean;
  isSettingsOpen: boolean;
}

/**
 * Resolves the next open/closed state when toggling either the History or Run Settings
 * drawer. On mobile viewports, opening one drawer automatically closes the other
 * to prevent overlapping full-screen drawers.
 */
export function resolvePlaygroundDrawerToggle(
  target: 'history' | 'settings',
  current: PlaygroundDrawerState,
  isMobile: boolean = isMobileScreenOrDevice()
): PlaygroundDrawerState {
  if (target === 'history') {
    const nextHistoryOpen = !current.isHistoryOpen;
    return {
      isHistoryOpen: nextHistoryOpen,
      isSettingsOpen: isMobile && nextHistoryOpen ? false : current.isSettingsOpen,
    };
  }

  const nextSettingsOpen = !current.isSettingsOpen;
  return {
    isHistoryOpen: isMobile && nextSettingsOpen ? false : current.isHistoryOpen,
    isSettingsOpen: nextSettingsOpen,
  };
}

export interface AgentGroupChatDrawerState {
  isLeftDrawerOpen: boolean;
  isRightDrawerOpen: boolean;
}

/**
 * Determines the initial open state for the Left (Sessions) and Right (Roster)
 * drawers in Multi-Agent Group Chat. On mobile viewports (< 768px or mobile UA),
 * both default to false so the center chat canvas has full width.
 */
export function getInitialGroupChatDrawers(
  isMobile: boolean = isMobileScreenOrDevice()
): AgentGroupChatDrawerState {
  return {
    isLeftDrawerOpen: !isMobile,
    isRightDrawerOpen: !isMobile,
  };
}

/**
 * Resolves the next open/closed state when toggling either the Left or Right
 * drawer in Multi-Agent Group Chat. On mobile viewports, opening one drawer
 * automatically closes the other to prevent overlapping full-screen overlays.
 */
export function resolveGroupChatDrawerToggle(
  target: 'left' | 'right',
  current: AgentGroupChatDrawerState,
  isMobile: boolean = isMobileScreenOrDevice()
): AgentGroupChatDrawerState {
  if (target === 'left') {
    const nextLeftOpen = !current.isLeftDrawerOpen;
    return {
      isLeftDrawerOpen: nextLeftOpen,
      isRightDrawerOpen: isMobile && nextLeftOpen ? false : current.isRightDrawerOpen,
    };
  }

  const nextRightOpen = !current.isRightDrawerOpen;
  return {
    isLeftDrawerOpen: isMobile && nextRightOpen ? false : current.isLeftDrawerOpen,
    isRightDrawerOpen: nextRightOpen,
  };
}

export const MOBILE_VIEWPORT_META_CONTENT =
  'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';

export interface MinimalStyleDeclarationLike {
  setProperty?: (property: string, value: string) => void;
  removeProperty?: (property: string) => void;
}

export interface MinimalViewportElementLike {
  scrollTop?: number;
  scrollLeft?: number;
  clientHeight?: number;
  style?: MinimalStyleDeclarationLike | null;
  setAttribute?: (name: string, value: string) => void;
  getAttribute?: (name: string) => string | null;
}

export interface MinimalViewportDocumentLike {
  documentElement?: MinimalViewportElementLike | null;
  body?: MinimalViewportElementLike | null;
  querySelector?: (selector: string) => MinimalViewportElementLike | null;
}

export interface MinimalViewportWindowLike {
  scrollX?: number;
  scrollY?: number;
  innerHeight?: number;
  scrollTo?: (x: number, y: number) => void;
  visualViewport?: {
    height?: number;
    offsetTop?: number;
    scale?: number;
  } | null;
}

export interface VisualViewportSyncResult {
  viewportHeight: number | null;
  offsetTop: number;
  isKeyboardOpen: boolean;
}

export type ViewportMetricsSnapshot = VisualViewportSyncResult;

export interface ViewportRafScheduler {
  schedule: (mode?: 'sync' | 'reset') => void;
  cancel: () => void;
}

/**
 * Creates a coalescing requestAnimationFrame scheduler for mobile viewport syncs.
 * Multiple schedule calls within the same frame collapse into 1 run;
 * 'reset' takes precedence over 'sync'.
 */
export function createViewportRafScheduler(
  onRun: (mode: 'sync' | 'reset') => void,
  raf?: (cb: () => void) => number,
  cancelRaf?: (id: number) => void
): ViewportRafScheduler {
  let pendingMode: 'sync' | 'reset' | null = null;
  let rafId: number | null = null;

  const defaultRaf = (cb: () => void): number => {
    const g = globalThis as unknown as { requestAnimationFrame?: (cb: () => void) => number };
    if (typeof g.requestAnimationFrame === 'function') {
      return g.requestAnimationFrame(cb);
    }
    return setTimeout(cb, 16) as unknown as number;
  };

  const defaultCancel = (id: number): void => {
    const g = globalThis as unknown as { cancelAnimationFrame?: (id: number) => void };
    if (typeof g.cancelAnimationFrame === 'function') {
      g.cancelAnimationFrame(id);
    } else {
      clearTimeout(id);
    }
  };

  const scheduleRaf = raf ?? defaultRaf;
  const cancelScheduledRaf = cancelRaf ?? defaultCancel;

  const flush = () => {
    const mode = pendingMode ?? 'sync';
    pendingMode = null;
    rafId = null;
    onRun(mode);
  };

  return {
    schedule: (mode = 'sync') => {
      if (pendingMode === 'reset' || mode === 'reset') {
        pendingMode = 'reset';
      } else {
        pendingMode = 'sync';
      }
      if (rafId === null) {
        rafId = scheduleRaf(flush);
      }
    },
    cancel: () => {
      if (rafId !== null) {
        cancelScheduledRaf(rafId);
        rafId = null;
      }
      pendingMode = null;
    },
  };
}

/**
 * Synchronizes mobile visual viewport metrics (--app-viewport-height, --app-viewport-offset-top)
 * and keyboard state (data-keyboard-open) onto documentElement, resetting any displaced window scroll.
 * When lastSnapshot matches current metrics, skips redundant DOM style/attribute mutations.
 */
export function syncMobileVisualViewport(
  win?: MinimalViewportWindowLike | null,
  doc?: MinimalViewportDocumentLike | null,
  lastSnapshot?: ViewportMetricsSnapshot | null
): VisualViewportSyncResult {
  const globalScope = globalThis as unknown as {
    window?: MinimalViewportWindowLike;
    document?: MinimalViewportDocumentLike;
  };

  const targetWin: MinimalViewportWindowLike | null | undefined =
    win === undefined ? (globalScope.window ?? null) : win;

  const targetDoc: MinimalViewportDocumentLike | null | undefined =
    doc === undefined ? (globalScope.document ?? null) : doc;

  if (!targetWin && !targetDoc) {
    return {
      viewportHeight: null,
      offsetTop: 0,
      isKeyboardOpen: false,
    };
  }

  const docEl = targetDoc?.documentElement;
  const bodyEl = targetDoc?.body;
  const isWindowScrolled =
    (typeof targetWin?.scrollX === 'number' && targetWin.scrollX !== 0) ||
    (typeof targetWin?.scrollY === 'number' && targetWin.scrollY !== 0);

  const isDocScrolled =
    (typeof docEl?.scrollTop === 'number' && docEl.scrollTop !== 0) ||
    (typeof docEl?.scrollLeft === 'number' && docEl.scrollLeft !== 0) ||
    (typeof bodyEl?.scrollTop === 'number' && bodyEl.scrollTop !== 0) ||
    (typeof bodyEl?.scrollLeft === 'number' && bodyEl.scrollLeft !== 0);

  // Reset layout viewport scroll before reading visualViewport.offsetTop so
  // --app-viewport-offset-top does not capture a stale pre-reset offset on iOS Safari.
  if (isWindowScrolled || isDocScrolled) {
    targetWin?.scrollTo?.(0, 0);
    if (docEl) {
      docEl.scrollTop = 0;
      docEl.scrollLeft = 0;
    }
    if (bodyEl) {
      bodyEl.scrollTop = 0;
      bodyEl.scrollLeft = 0;
    }
  }

  const rawHeight =
    targetWin?.visualViewport?.height ??
    targetWin?.innerHeight ??
    targetDoc?.documentElement?.clientHeight;
  const viewportHeight =
    typeof rawHeight === 'number' && rawHeight > 0 ? Math.round(rawHeight) : null;

  const rawOffsetTop = targetWin?.visualViewport?.offsetTop ?? 0;
  const offsetTop = Math.max(0, Math.round(rawOffsetTop));

  const layoutHeight =
    typeof targetWin?.innerHeight === 'number' && targetWin.innerHeight > 0
      ? targetWin.innerHeight
      : (viewportHeight ?? 0);

  const isKeyboardOpen = viewportHeight !== null && layoutHeight - viewportHeight > 100;

  const isMetricsUnchanged =
    lastSnapshot !== null &&
    lastSnapshot !== undefined &&
    lastSnapshot.viewportHeight === viewportHeight &&
    lastSnapshot.offsetTop === offsetTop &&
    lastSnapshot.isKeyboardOpen === isKeyboardOpen;

  if (docEl && !isMetricsUnchanged) {
    if (viewportHeight !== null) {
      docEl.style?.setProperty?.('--app-viewport-height', `${viewportHeight}px`);
      docEl.style?.setProperty?.('--app-viewport-offset-top', `${offsetTop}px`);
    }
    docEl.setAttribute?.('data-keyboard-open', isKeyboardOpen ? 'true' : 'false');
  }

  return {
    viewportHeight,
    offsetTop,
    isKeyboardOpen,
  };
}

/**
 * Ensures mobile viewports cleanly reset scroll coordinates to (0, 0)
 * and restores meta viewport scale when visualViewport is zoomed.
 */
export function resetMobileViewportScrollAndScale(
  win?: MinimalViewportWindowLike | null,
  doc?: MinimalViewportDocumentLike | null
): void {
  const globalScope = globalThis as unknown as {
    window?: MinimalViewportWindowLike;
    document?: MinimalViewportDocumentLike;
  };

  const targetWin: MinimalViewportWindowLike | null | undefined =
    win === undefined ? (globalScope.window ?? null) : win;

  const targetDoc: MinimalViewportDocumentLike | null | undefined =
    doc === undefined ? (globalScope.document ?? null) : doc;

  if (!targetWin && !targetDoc) {
    return;
  }

  syncMobileVisualViewport(targetWin, targetDoc);

  const metaEl = targetDoc?.querySelector?.('meta[name="viewport"]');
  if (metaEl) {
    const scale = targetWin?.visualViewport?.scale;
    const isScaleDisplaced = typeof scale === 'number' && scale > 1.01;
    const currentContent = metaEl.getAttribute?.('content');
    if (isScaleDisplaced || currentContent !== MOBILE_VIEWPORT_META_CONTENT) {
      metaEl.setAttribute?.('content', MOBILE_VIEWPORT_META_CONTENT);
    }
  }
}

export interface MinimalScrollContainerLike {
  scrollHeight?: number;
  clientHeight?: number;
  scrollTop?: number;
  scrollTo?: (options: { top: number; behavior?: 'auto' | 'smooth' }) => void;
}

/**
 * Synchronizes and clamps chat container scrollTop to bottom when mobile viewport
 * geometry changes (e.g., keyboard dismissal). Awakens iOS WebKit UIScrollView
 * compositing layer by performing a 1px nudge before fixing maxScrollTop.
 */
export function syncChatContainerScrollToBottom(
  container?: MinimalScrollContainerLike | null,
  behavior: 'auto' | 'smooth' = 'auto'
): number {
  if (!container) {
    return 0;
  }

  const scrollHeight = typeof container.scrollHeight === 'number' ? container.scrollHeight : 0;
  const clientHeight = typeof container.clientHeight === 'number' ? container.clientHeight : 0;
  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);

  if (behavior === 'auto') {
    container.scrollTop = maxScrollTop > 0 ? maxScrollTop - 1 : 1;
    container.scrollTop = maxScrollTop;
  }

  container.scrollTo?.({ top: maxScrollTop, behavior });

  if (behavior === 'auto') {
    container.scrollTop = maxScrollTop;
  }

  return maxScrollTop;
}
