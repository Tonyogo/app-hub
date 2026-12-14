import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  isMobileScreenOrDevice,
  resolveMobileShellState,
  resolveNextStateAfterMobileBack,
  resolveNextDiscoverSubViewOnTabChange,
  getInitialPlaygroundSettingsOpen,
  getInitialPlaygroundHistoryOpen,
  resolvePlaygroundDrawerToggle,
  getInitialEmbeddedFullscreen,
  getInitialGroupChatDrawers,
  resolveGroupChatDrawerToggle,
  MOBILE_VIEWPORT_META_CONTENT,
  resetMobileViewportScrollAndScale,
  syncMobileVisualViewport,
  syncChatContainerScrollToBottom,
  createViewportRafScheduler,
} from '../ui/src/utils/mobileViewportHelper';

describe('mobileViewportHelper - resolveMobileShellState', () => {
  it('returns primary state with bottom nav visible on level-1 tabs', () => {
    for (const activeTab of ['dashboard', 'logs', 'discover'] as const) {
      const state = resolveMobileShellState({
        activeTab,
        mobileLogDetailOpen: false,
        discoverSubView: 'hub',
        isConfigOpen: false,
      });
      expect(state).toEqual({
        isSecondaryView: false,
        secondaryViewType: 'none',
        showBottomNav: true,
        showEffortSelectorOnMobile: true,
      });
    }
  });

  it('identifies log detail as a secondary view and hides bottom nav', () => {
    const state = resolveMobileShellState({
      activeTab: 'logs',
      mobileLogDetailOpen: true,
      discoverSubView: 'hub',
      isConfigOpen: false,
    });
    expect(state).toEqual({
      isSecondaryView: true,
      secondaryViewType: 'logDetail',
      showBottomNav: false,
      showEffortSelectorOnMobile: false,
    });
  });

  it('identifies discover playground, agentGroupChat and embeddedWeb as secondary views', () => {
    const playgroundState = resolveMobileShellState({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'playground',
      isConfigOpen: false,
    });
    expect(playgroundState.isSecondaryView).toBe(true);
    expect(playgroundState.secondaryViewType).toBe('playground');
    expect(playgroundState.showBottomNav).toBe(false);
    expect(playgroundState.showEffortSelectorOnMobile).toBe(true);

    const groupChatState = resolveMobileShellState({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'agentGroupChat',
      isConfigOpen: false,
    });
    expect(groupChatState.isSecondaryView).toBe(true);
    expect(groupChatState.secondaryViewType).toBe('agentGroupChat');
    expect(groupChatState.showBottomNav).toBe(false);
    expect(groupChatState.showEffortSelectorOnMobile).toBe(true);

    const embedState = resolveMobileShellState({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'embeddedWeb',
      isConfigOpen: false,
    });
    expect(embedState.isSecondaryView).toBe(true);
    expect(embedState.secondaryViewType).toBe('embeddedWeb');
    expect(embedState.showBottomNav).toBe(false);
    expect(embedState.showEffortSelectorOnMobile).toBe(true);
  });

  it('prioritizes config secondary view when isConfigOpen is true on any tab', () => {
    const state = resolveMobileShellState({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'playground',
      isConfigOpen: true,
    });
    expect(state).toEqual({
      isSecondaryView: true,
      secondaryViewType: 'config',
      showBottomNav: false,
      showEffortSelectorOnMobile: false,
    });
  });
});

describe('mobileViewportHelper - resolveNextStateAfterMobileBack', () => {
  it('closes only config when config is open over another view', () => {
    const next = resolveNextStateAfterMobileBack({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'playground',
      isConfigOpen: true,
    });
    expect(next).toEqual({
      nextConfigOpen: false,
      nextMobileLogDetailOpen: false,
      nextDiscoverSubView: 'playground',
      shouldResetEmbeddedFullscreen: false,
    });
  });

  it('exits log detail back to logs list when in logDetail view', () => {
    const next = resolveNextStateAfterMobileBack({
      activeTab: 'logs',
      mobileLogDetailOpen: true,
      discoverSubView: 'hub',
      isConfigOpen: false,
    });
    expect(next).toEqual({
      nextConfigOpen: false,
      nextMobileLogDetailOpen: false,
      nextDiscoverSubView: 'hub',
      shouldResetEmbeddedFullscreen: false,
    });
  });

  it('exits discover subview back to hub and resets fullscreen', () => {
    const next = resolveNextStateAfterMobileBack({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'embeddedWeb',
      isConfigOpen: false,
    });
    expect(next).toEqual({
      nextConfigOpen: false,
      nextMobileLogDetailOpen: false,
      nextDiscoverSubView: 'hub',
      shouldResetEmbeddedFullscreen: true,
    });
  });
});

describe('mobileViewportHelper - resolveNextDiscoverSubViewOnTabChange', () => {
  it('preserves discoverSubView when switching away to dashboard/logs and back to discover, only resetting to hub when clicking discover while already on discover', () => {
    // Switching from discover (playground) -> dashboard keeps playground
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'dashboard', 'playground')).toBe(
      'playground'
    );
    // Switching from dashboard -> discover keeps playground
    expect(resolveNextDiscoverSubViewOnTabChange('dashboard', 'discover', 'playground')).toBe(
      'playground'
    );
    // Switching from discover (agentGroupChat) -> logs -> discover keeps agentGroupChat
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'logs', 'agentGroupChat')).toBe(
      'agentGroupChat'
    );
    expect(resolveNextDiscoverSubViewOnTabChange('logs', 'discover', 'agentGroupChat')).toBe(
      'agentGroupChat'
    );
    // Clicking discover again while already on discover resets to hub
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'discover', 'playground')).toBe('hub');
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'discover', 'embeddedWeb')).toBe(
      'hub'
    );
  });
});

describe('mobileViewportHelper - getInitialPlaygroundSettingsOpen & History / Drawer Toggle', () => {
  it('returns false on mobile and true on desktop for Run Settings', () => {
    expect(getInitialPlaygroundSettingsOpen(true)).toBe(false);
    expect(getInitialPlaygroundSettingsOpen(false)).toBe(true);
  });

  it('returns true on mobile and false on desktop for getInitialEmbeddedFullscreen', () => {
    expect(getInitialEmbeddedFullscreen(true)).toBe(true);
    expect(getInitialEmbeddedFullscreen(false)).toBe(false);
    expect(getInitialEmbeddedFullscreen()).toBe(false);
  });

  it('defaults to true when executed in Node/SSR environment (window undefined)', () => {
    expect(getInitialPlaygroundSettingsOpen()).toBe(true);
  });

  it('starts Playground History sidebar collapsed by default on both desktop and mobile', () => {
    expect(getInitialPlaygroundHistoryOpen()).toBe(false);
  });

  it('enforces mutual exclusion between History and Settings drawers on mobile', () => {
    const mobileWithSettings = { isHistoryOpen: false, isSettingsOpen: true };
    expect(resolvePlaygroundDrawerToggle('history', mobileWithSettings, true)).toEqual({
      isHistoryOpen: true,
      isSettingsOpen: false,
    });

    const mobileWithHistory = { isHistoryOpen: true, isSettingsOpen: false };
    expect(resolvePlaygroundDrawerToggle('settings', mobileWithHistory, true)).toEqual({
      isHistoryOpen: false,
      isSettingsOpen: true,
    });
  });

  it('allows independent toggling of History and Settings panels on desktop', () => {
    const desktopWithSettings = { isHistoryOpen: false, isSettingsOpen: true };
    expect(resolvePlaygroundDrawerToggle('history', desktopWithSettings, false)).toEqual({
      isHistoryOpen: true,
      isSettingsOpen: true,
    });

    const desktopBothOpen = { isHistoryOpen: true, isSettingsOpen: true };
    expect(resolvePlaygroundDrawerToggle('settings', desktopBothOpen, false)).toEqual({
      isHistoryOpen: true,
      isSettingsOpen: false,
    });
  });

  it('defaults both group chat drawers closed on mobile and open on desktop', () => {
    expect(getInitialGroupChatDrawers(true)).toEqual({
      isLeftDrawerOpen: false,
      isRightDrawerOpen: false,
    });
    expect(getInitialGroupChatDrawers(false)).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: true,
    });
    expect(getInitialGroupChatDrawers()).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: true,
    });
  });

  it('enforces mutual exclusion between left and right group chat drawers on mobile only', () => {
    expect(
      resolveGroupChatDrawerToggle(
        'left',
        { isLeftDrawerOpen: false, isRightDrawerOpen: true },
        true
      )
    ).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: false,
    });

    expect(
      resolveGroupChatDrawerToggle(
        'right',
        { isLeftDrawerOpen: true, isRightDrawerOpen: false },
        true
      )
    ).toEqual({
      isLeftDrawerOpen: false,
      isRightDrawerOpen: true,
    });

    expect(
      resolveGroupChatDrawerToggle(
        'left',
        { isLeftDrawerOpen: false, isRightDrawerOpen: true },
        false
      )
    ).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: true,
    });
  });
});

describe('mobileViewportHelper - isMobileScreenOrDevice', () => {
  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
    delete (globalThis as unknown as { navigator?: unknown }).navigator;
  });

  it('returns false when window is undefined', () => {
    delete (globalThis as unknown as { window?: unknown }).window;
    expect(isMobileScreenOrDevice()).toBe(false);
  });

  it('returns true when window.innerWidth is less than 768px', () => {
    (globalThis as unknown as { window?: { innerWidth: number } }).window = {
      innerWidth: 480,
    };
    expect(isMobileScreenOrDevice()).toBe(true);
  });

  it('returns false when window.innerWidth >= 768px and userAgent is desktop', () => {
    (globalThis as unknown as { window?: { innerWidth: number } }).window = {
      innerWidth: 1024,
    };
    (globalThis as unknown as { navigator?: { userAgent: string } }).navigator = {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    };
    expect(isMobileScreenOrDevice()).toBe(false);
  });

  it('returns true when userAgent matches mobile device even if innerWidth >= 768', () => {
    (globalThis as unknown as { window?: { innerWidth: number } }).window = {
      innerWidth: 800,
    };
    (globalThis as unknown as { navigator?: { userAgent: string } }).navigator = {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X)',
    };
    expect(isMobileScreenOrDevice()).toBe(true);
  });
});

describe('mobileViewportHelper - resetMobileViewportScrollAndScale', () => {
  it('resets window and document scroll offsets when displaced', () => {
    const scrollTo = vi.fn();
    const docEl = { scrollTop: 48, scrollLeft: 12 };
    const bodyEl = { scrollTop: 24, scrollLeft: 6 };
    const metaEl = {
      getAttribute: () => MOBILE_VIEWPORT_META_CONTENT,
      setAttribute: vi.fn(),
    };

    resetMobileViewportScrollAndScale(
      { scrollX: 12, scrollY: 48, scrollTo, visualViewport: { scale: 1 } },
      {
        documentElement: docEl,
        body: bodyEl,
        querySelector: () => metaEl,
      }
    );

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    expect(docEl.scrollTop).toBe(0);
    expect(docEl.scrollLeft).toBe(0);
    expect(bodyEl.scrollTop).toBe(0);
    expect(bodyEl.scrollLeft).toBe(0);
  });

  it('forces viewport meta scale reset when visualViewport.scale > 1.01', () => {
    const setAttribute = vi.fn();
    const metaEl = {
      getAttribute: () => 'width=device-width, initial-scale=1.0, viewport-fit=cover',
      setAttribute,
    };

    resetMobileViewportScrollAndScale(
      { scrollX: 0, scrollY: 0, scrollTo: vi.fn(), visualViewport: { scale: 1.33 } },
      {
        documentElement: { scrollTop: 0, scrollLeft: 0 },
        body: { scrollTop: 0, scrollLeft: 0 },
        querySelector: (sel: string) => (sel === 'meta[name="viewport"]' ? metaEl : null),
      }
    );

    expect(setAttribute).toHaveBeenCalledWith('content', MOBILE_VIEWPORT_META_CONTENT);
  });

  it('safely no-ops when window or document is null/undefined', () => {
    expect(() => resetMobileViewportScrollAndScale(null, null)).not.toThrow();
  });
});

describe('mobileViewportHelper - syncMobileVisualViewport', () => {
  it('writes shrunk visualViewport height CSS variable and marks data-keyboard-open="true" when keyboard opens', () => {
    const setProperty = vi.fn();
    const setAttribute = vi.fn();
    const scrollTo = vi.fn();
    const docEl = {
      scrollTop: 32,
      scrollLeft: 0,
      style: { setProperty },
      setAttribute,
    };

    const result = syncMobileVisualViewport(
      {
        innerHeight: 844,
        scrollX: 0,
        scrollY: 32,
        scrollTo,
        visualViewport: { height: 508.4, offsetTop: 0, scale: 1 },
      },
      {
        documentElement: docEl,
        body: { scrollTop: 0, scrollLeft: 0 },
      }
    );

    expect(result).toEqual({
      viewportHeight: 508,
      offsetTop: 0,
      isKeyboardOpen: true,
    });
    expect(setProperty).toHaveBeenCalledWith('--app-viewport-height', '508px');
    expect(setProperty).toHaveBeenCalledWith('--app-viewport-offset-top', '0px');
    expect(setAttribute).toHaveBeenCalledWith('data-keyboard-open', 'true');
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('marks data-keyboard-open="false" when visualViewport height matches full window innerHeight', () => {
    const setProperty = vi.fn();
    const setAttribute = vi.fn();
    const docEl = {
      scrollTop: 0,
      scrollLeft: 0,
      style: { setProperty },
      setAttribute,
    };

    const result = syncMobileVisualViewport(
      {
        innerHeight: 844,
        scrollX: 0,
        scrollY: 0,
        visualViewport: { height: 844, offsetTop: 0, scale: 1 },
      },
      {
        documentElement: docEl,
        body: { scrollTop: 0, scrollLeft: 0 },
      }
    );

    expect(result).toEqual({
      viewportHeight: 844,
      offsetTop: 0,
      isKeyboardOpen: false,
    });
    expect(setProperty).toHaveBeenCalledWith('--app-viewport-height', '844px');
    expect(setAttribute).toHaveBeenCalledWith('data-keyboard-open', 'false');
  });

  it('reads visualViewport.offsetTop after resetting displaced window scroll so --app-viewport-offset-top does not capture stale offset', () => {
    const setProperty = vi.fn();
    const setAttribute = vi.fn();
    let currentScrollY = 180;
    let currentOffsetTop = 180;

    const win = {
      innerHeight: 844,
      get scrollX() {
        return 0;
      },
      get scrollY() {
        return currentScrollY;
      },
      scrollTo: vi.fn(() => {
        currentScrollY = 0;
        currentOffsetTop = 0;
      }),
      visualViewport: {
        height: 508,
        get offsetTop() {
          return currentOffsetTop;
        },
        scale: 1,
      },
    };
    const docEl = {
      scrollTop: 0,
      scrollLeft: 0,
      style: { setProperty },
      setAttribute,
    };

    const result = syncMobileVisualViewport(win, {
      documentElement: docEl,
      body: { scrollTop: 0, scrollLeft: 0 },
    });

    expect(win.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(result).toEqual({
      viewportHeight: 508,
      offsetTop: 0,
      isKeyboardOpen: true,
    });
    expect(setProperty).toHaveBeenCalledWith('--app-viewport-offset-top', '0px');
  });

  it('safely returns default result when window and document are null', () => {
    expect(syncMobileVisualViewport(null, null)).toEqual({
      viewportHeight: null,
      offsetTop: 0,
      isKeyboardOpen: false,
    });
  });
});

describe('mobileViewportHelper - syncChatContainerScrollToBottom', () => {
  it('clamps over-scrolled scrollTop down to exact maxScrollTop when container expands on keyboard dismiss', () => {
    const scrollHistory: number[] = [];
    const scrollTo = vi.fn();
    let internalScrollTop = 540;

    const container = {
      scrollHeight: 800,
      clientHeight: 600,
      get scrollTop() {
        return internalScrollTop;
      },
      set scrollTop(val: number) {
        internalScrollTop = val;
        scrollHistory.push(val);
      },
      scrollTo,
    };

    const targetTop = syncChatContainerScrollToBottom(container, 'auto');

    expect(targetTop).toBe(200);
    expect(internalScrollTop).toBe(200);
    expect(scrollHistory.length).toBeGreaterThanOrEqual(2);
    expect(scrollHistory[scrollHistory.length - 1]).toBe(200);
    expect(scrollTo).toHaveBeenCalledWith({ top: 200, behavior: 'auto' });
  });

  it('resets scrollTop to 0 when expanded container height exceeds content scrollHeight', () => {
    const scrollHistory: number[] = [];
    const scrollTo = vi.fn();
    let internalScrollTop = 220;

    const container = {
      scrollHeight: 360,
      clientHeight: 600,
      get scrollTop() {
        return internalScrollTop;
      },
      set scrollTop(val: number) {
        internalScrollTop = val;
        scrollHistory.push(val);
      },
      scrollTo,
    };

    const targetTop = syncChatContainerScrollToBottom(container, 'auto');

    expect(targetTop).toBe(0);
    expect(internalScrollTop).toBe(0);
    expect(scrollHistory).toContain(1);
    expect(scrollHistory[scrollHistory.length - 1]).toBe(0);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('safely returns 0 when container is null or undefined', () => {
    expect(syncChatContainerScrollToBottom(null)).toBe(0);
    expect(syncChatContainerScrollToBottom(undefined)).toBe(0);
  });
});

describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', () => {
  const indexHtmlPath = path.resolve(__dirname, '../ui/index.html');
  const indexCssPath = path.resolve(__dirname, '../ui/src/index.css');
  const playgroundViewPath = path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx');
  const playgroundComposerPath = path.resolve(
    __dirname,
    '../ui/src/components/chat/PlaygroundComposer.tsx'
  );
  const playgroundSystemBarPath = path.resolve(
    __dirname,
    '../ui/src/components/chat/PlaygroundSystemBar.tsx'
  );
  const playgroundRunSettingsPath = path.resolve(
    __dirname,
    '../ui/src/components/chat/PlaygroundRunSettings.tsx'
  );
  const playgroundHistorySidebarPath = path.resolve(
    __dirname,
    '../ui/src/components/chat/PlaygroundHistorySidebar.tsx'
  );
  const headerQuickTranslatePath = path.resolve(
    __dirname,
    '../ui/src/components/HeaderQuickTranslate.tsx'
  );
  const appPath = path.resolve(__dirname, '../ui/src/App.tsx');

  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
  const indexCss = fs.readFileSync(indexCssPath, 'utf-8');
  const playgroundView = fs.readFileSync(playgroundViewPath, 'utf-8');
  const playgroundComposer = fs.readFileSync(playgroundComposerPath, 'utf-8');
  const playgroundSystemBar = fs.readFileSync(playgroundSystemBarPath, 'utf-8');
  const playgroundRunSettings = fs.readFileSync(playgroundRunSettingsPath, 'utf-8');
  const playgroundHistorySidebar = fs.readFileSync(playgroundHistorySidebarPath, 'utf-8');
  const headerQuickTranslate = fs.readFileSync(headerQuickTranslatePath, 'utf-8');
  const appTsx = fs.readFileSync(appPath, 'utf-8');

  it('ui/index.html locks viewport with maximum-scale=1.0 and user-scalable=no', () => {
    expect(indexHtml).toContain('maximum-scale=1.0');
    expect(indexHtml).toContain('user-scalable=no');
    expect(indexHtml).toContain(
      'content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"'
    );
  });

  it('ui/src/index.css enforces 16px font-size on mobile inputs/textareas/selects and text-base md:text-xs on .ui-input', () => {
    expect(indexCss).toContain('@media screen and (max-width: 767px)');
    expect(indexCss).toContain('font-size: 16px !important;');
    expect(indexCss).toMatch(/\.ui-input\s*\{[^}]*text-base\s+md:text-xs/);
  });

  it('ui/src/components/PlaygroundView.tsx uses text-base md:text-xs on composer and system instruction textareas', () => {
    expect(playgroundComposer).toContain('text-base md:text-xs');
    expect(playgroundSystemBar).toMatch(
      /<textarea[\s\S]*?placeholder=\{t\(\s*['"]playground\.systemInstructionsPlaceholder['"][\s\S]*?className="[^"]*text-base md:text-xs/
    );
    expect(playgroundRunSettings).toMatch(
      /<textarea[\s\S]*?placeholder=\{t\(\s*['"]playground\.systemInstructionsPlaceholder['"][\s\S]*?className="[^"]*text-base md:text-xs/
    );
    expect(playgroundComposer).toMatch(
      /<textarea[\s\S]*?playground\.mobilePromptPlaceholder[\s\S]*?playground\.promptPlaceholder[\s\S]*?className="[^"]*text-base md:text-xs/
    );
  });

  it('ui/src/components/HeaderQuickTranslate.tsx uses text-base md:text-xs on source textarea', () => {
    expect(headerQuickTranslate).toMatch(
      /<textarea[\s\S]*?placeholder=\{t\(['"]quickTranslate\.sourcePlaceholder['"]\)[\s\S]*?className="[^"]*text-base md:text-xs/
    );
  });

  it('ui/src/App.tsx imports and calls resetMobileViewportScrollAndScale', () => {
    expect(appTsx).toMatch(
      /import\s*\{[^}]*resetMobileViewportScrollAndScale[^}]*\}\s*from\s*['"]\.\/utils\/mobileViewportHelper['"]/
    );
    expect(appTsx).toContain('resetMobileViewportScrollAndScale(window, document)');
  });

  it('ui/src/index.css defines --app-viewport-height, .app-shell-viewport, and .composer-safe-bottom', () => {
    expect(indexCss).toContain('--app-viewport-height: 100dvh;');
    expect(indexCss).toContain('--app-viewport-offset-top: 0px;');
    expect(indexCss).toMatch(
      /\.app-shell-viewport\s*\{[^}]*var\(--app-viewport-height,\s*100dvh\)/
    );
    expect(indexCss).toContain('.composer-safe-bottom');
    expect(indexCss).toMatch(/html\[data-keyboard-open=['"]true['"]\]\s+\.composer-safe-bottom/);
  });

  it('ui/src/App.tsx integrates syncMobileVisualViewport, settle timers on focusin, window scroll guard, and app-shell-viewport class', () => {
    expect(appTsx).toMatch(
      /import\s*\{[^}]*syncMobileVisualViewport[^}]*\}\s*from\s*['"]\.\/utils\/mobileViewportHelper['"]/
    );
    expect(appTsx).toContain('syncMobileVisualViewport(window, document');
    expect(appTsx).toContain('app-shell-viewport');
    expect(appTsx).toContain("'focusin'");
    expect(appTsx).toContain('focusInSettleTimers');
    expect(appTsx).toMatch(/window\.addEventListener\(['"]scroll['"]/);
    expect(appTsx).toMatch(/visualViewport\??\.addEventListener\(['"]resize['"]/);
    expect(appTsx).toMatch(/visualViewport\??\.addEventListener\(['"]scroll['"]/);
  });

  it('ui/src/components/PlaygroundView.tsx applies composer-safe-bottom, pins empty-state composer outside mobile scroll area, and scrolls on prompt focus', () => {
    expect(playgroundComposer).toContain('composer-safe-bottom');
    expect(playgroundComposer).toMatch(
      /<textarea[\s\S]*?onFocus=\{onPromptFocus\}[\s\S]*?playground\.mobilePromptPlaceholder[\s\S]*?playground\.promptPlaceholder/
    );
    expect(playgroundView).toContain('onPromptFocus={handlePromptFocus}');
    expect(playgroundView).toContain(
      'flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col justify-between md:contents'
    );
  });

  it('ui/src/components/PlaygroundView.tsx recovers scroll and anchors conversation on keyboard dismiss', () => {
    expect(playgroundView).toMatch(
      /import\s*\{[^}]*syncChatContainerScrollToBottom[^}]*\}\s*from\s*['"]\.\.\/utils\/mobileViewportHelper['"]/
    );
    expect(playgroundView).toMatch(
      /import\s*\{[^}]*syncMobileVisualViewport[^}]*\}\s*from\s*['"]\.\.\/utils\/mobileViewportHelper['"]/
    );
    expect(playgroundComposer).toMatch(
      /<textarea[\s\S]*?onBlur=\{onPromptBlur\}[\s\S]*?playground\.mobilePromptPlaceholder[\s\S]*?playground\.promptPlaceholder/
    );
    expect(playgroundView).toContain('onPromptBlur={handlePromptBlur}');
    expect(playgroundView).toContain('min-h-full flex flex-col justify-end');
  });

  it('ui/src/components/PlaygroundView.tsx implements WeChat-style mobile shell, smart scroll, memoized turns, plus tray, and full-height drawers', () => {
    expect(playgroundView).toContain('useChatScrollController');
    expect(playgroundView).toContain('useAutoResizeTextarea');
    expect(playgroundComposer).toContain('ScrollToBottomPill');
    expect(playgroundComposer).toContain('ChatPlusTray');
    expect(playgroundView).toContain('PlaygroundTurnItem');
    expect(playgroundView).toContain('onMobileBack');
    expect(playgroundComposer).toMatch(/onPointerDown=\{[^}]*preventDefault/);
    expect(playgroundHistorySidebar).toContain('top-0 bottom-0');
    expect(playgroundRunSettings).toContain('top-0 bottom-0');
    expect(playgroundView).not.toContain('focusTimer60');
    expect(playgroundView).not.toContain('blurTimer60');
  });

  it('ui/src/App.tsx mounts a single responsive EffortSelector on primary and external embedded views and always on desktop', () => {
    expect(appTsx).toMatch(
      /data-testid="header-effort-slot"[\s\S]*?hideMobileExtraControls \? 'hidden md:inline-flex' : 'inline-flex'[\s\S]*?<EffortSelector[\s\S]*?effortLevel=\{effortLevel\}[\s\S]*?effortModelMappings=\{effortModelMappings\}[\s\S]*?onSelectEffort=\{handleSelectEffort\}/
    );
  });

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

  it('ui/src/components/ConfigModal.tsx uses responsive flex-wrap two-row mobile layout for upstream node header and min-w-0 on key input', () => {
    const configModalPath = path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx');
    const configModal = fs.readFileSync(configModalPath, 'utf-8');

    // Collapsed node header wraps into 2 rows on mobile (order-3 sm:order-2 basis-full sm:basis-auto)
    expect(configModal).toContain('flex-wrap sm:flex-nowrap');
    expect(configModal).toContain('order-3 sm:order-2 w-full basis-full sm:w-auto sm:basis-auto');

    // Key input has min-w-0 so 16px mobile font-size does not push the Add button out of the card
    expect(configModal).toMatch(
      /data-testid=\{`server-key-input-\$\{idx\}`\}[\s\S]*?className="[^"]*min-w-0/
    );

    // Key capsule text truncates on mobile so revealed plaintext keys do not overflow horizontally
    expect(configModal).toContain('truncate max-w-[170px] sm:max-w-[320px]');
  });

  it('ui/src/components/dashboard/UpstreamNodesOverview.tsx simplifies mobile node status and mode badges to compact size', () => {
    const overviewPath = path.resolve(
      __dirname,
      '../ui/src/components/dashboard/UpstreamNodesOverview.tsx'
    );
    const overviewCode = fs.readFileSync(overviewPath, 'utf-8');

    // Mode badge uses short label on mobile and full label on sm+
    expect(overviewCode).toContain("t('config.modeProxyShort'");
    expect(overviewCode).toContain("t('config.modeDirectShort'");

    // Status pills use compact mobile labels on <sm and hide icons/latency on mobile
    expect(overviewCode).toContain("t('dashboard.nodeHealthyOnlineShort'");
    expect(overviewCode).toContain("t('dashboard.probeNoHealthEndpointShort'");
    expect(overviewCode).toContain("t('dashboard.probeDownShort'");
    expect(overviewCode).toContain("t('dashboard.nodesIsolatedShort'");
  });

  describe('createViewportRafScheduler & diff guard', () => {
    it('coalesces multiple calls in one frame, upgrades sync to reset, and supports cancel', () => {
      const callbacks: Array<() => void> = [];
      const canceled: number[] = [];
      const onRun = vi.fn();
      const scheduler = createViewportRafScheduler(
        onRun,
        (cb) => {
          callbacks.push(cb);
          return callbacks.length;
        },
        (id) => {
          canceled.push(id);
        }
      );

      scheduler.schedule('sync');
      scheduler.schedule('sync');
      scheduler.schedule('reset');
      expect(callbacks).toHaveLength(1);
      callbacks[0]();
      expect(onRun).toHaveBeenCalledTimes(1);
      expect(onRun).toHaveBeenCalledWith('reset');

      scheduler.schedule('sync');
      scheduler.cancel();
      expect(canceled).toEqual([2]);
    });

    it('skips redundant DOM mutations when metrics match lastSnapshot while still resetting displaced scroll', () => {
      const setProperty = vi.fn();
      const setAttribute = vi.fn();
      const scrollTo = vi.fn();
      const docEl = { scrollTop: 0, scrollLeft: 0, style: { setProperty }, setAttribute };
      const win = {
        innerHeight: 844,
        scrollX: 0,
        scrollY: 16,
        scrollTo,
        visualViewport: { height: 508, offsetTop: 24, scale: 1 },
      };
      const prev = { viewportHeight: 508, offsetTop: 24, isKeyboardOpen: true };

      const next = syncMobileVisualViewport(
        win,
        { documentElement: docEl, body: { scrollTop: 0, scrollLeft: 0 } },
        prev
      );
      expect(next).toEqual(prev);
      expect(setProperty).not.toHaveBeenCalled();
      expect(setAttribute).not.toHaveBeenCalled();
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    });
  });

  describe('mobile chat CSS and App.tsx shell invariants', () => {
    it('ui/src/index.css defines top offset binding, safe top, and chat animation primitives', () => {
      expect(indexCss).toContain('top: var(--app-viewport-offset-top, 0px);');
      expect(indexCss).toContain('bottom: auto;');
      expect(indexCss).toContain('.chat-header-safe-top');
      expect(indexCss).toContain('.chat-bubble-enter');
      expect(indexCss).toContain('.chat-typing-dots');
      expect(indexCss).toContain('.streaming-cursor');
      expect(indexCss).toContain('prefers-reduced-motion: reduce');
    });

    it('ui/src/App.tsx uses fixed left-0 right-0 root shell, createViewportRafScheduler, hides header on mobile chat, and passes onMobileBack', () => {
      expect(appTsx).toContain('fixed left-0 right-0');
      expect(appTsx).not.toContain('fixed inset-0 flex bg-[var(--bg-canvas)]');
      expect(appTsx).toContain('createViewportRafScheduler');
      expect(appTsx).toContain('isMobileImmersiveChat');
      expect(appTsx).toMatch(
        /<header[\s\S]*?isMobileImmersiveChat\s*\?\s*['"]hidden md:flex['"]\s*:\s*['"]flex['"]/
      );
      const stageTsx = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/DiscoverWorkspaceStage.tsx'),
        'utf-8'
      );
      expect(appTsx).toMatch(
        /<DiscoverWorkspaceStage[\s\S]*?adminKey=\{adminKey\}[\s\S]*?onMobileBack=\{handleMobileBack\}/
      );
      expect(stageTsx).toMatch(
        /<PlaygroundView[\s\S]*?key=\{builtinReloadKeys\.playground\}[\s\S]*?adminKey=\{adminKey\}[\s\S]*?onMobileBack=\{onMobileBack\}/
      );
      expect(stageTsx).toMatch(
        /<AgentGroupChatView[\s\S]*?key=\{builtinReloadKeys\.agentGroupChat\}[\s\S]*?adminKey=\{adminKey\}[\s\S]*?onMobileBack=\{onMobileBack\}/
      );
    });
  });
});
