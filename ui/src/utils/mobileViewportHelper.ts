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
export type MobileDiscoverSubView = 'hub' | 'playground' | 'embeddedWeb';
export type MobileSecondaryViewType =
  'none' | 'config' | 'logDetail' | 'playground' | 'embeddedWeb';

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
      showEffortSelectorOnMobile: false,
    };
  }

  if (input.activeTab === 'discover' && input.discoverSubView === 'embeddedWeb') {
    return {
      isSecondaryView: true,
      secondaryViewType: 'embeddedWeb',
      showBottomNav: false,
      showEffortSelectorOnMobile: false,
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

export const MOBILE_VIEWPORT_META_CONTENT =
  'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';

export interface MinimalViewportElementLike {
  scrollTop?: number;
  scrollLeft?: number;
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
  scrollTo?: (x: number, y: number) => void;
  visualViewport?: { scale?: number } | null;
}

/**
 * Ensures mobile viewports cleanly reset scroll coordinates to (0, 0)
 * and restores meta viewport scale when visualViewport is zoomed.
 */
export function resetMobileViewportScrollAndScale(
  win?: MinimalViewportWindowLike | null,
  doc?: MinimalViewportDocumentLike | null
): void {
  const targetWin: MinimalViewportWindowLike | null | undefined =
    win === undefined
      ? typeof window !== 'undefined'
        ? (window as unknown as MinimalViewportWindowLike)
        : null
      : win;

  const targetDoc: MinimalViewportDocumentLike | null | undefined =
    doc === undefined
      ? typeof document !== 'undefined'
        ? (document as unknown as MinimalViewportDocumentLike)
        : null
      : doc;

  if (!targetWin && !targetDoc) {
    return;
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
