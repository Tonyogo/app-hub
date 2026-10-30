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
