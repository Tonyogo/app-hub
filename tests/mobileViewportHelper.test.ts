import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  isMobileScreenOrDevice,
  resolveMobileShellState,
  resolveNextStateAfterMobileBack,
  getInitialPlaygroundSettingsOpen,
  getInitialPlaygroundHistoryOpen,
  resolvePlaygroundDrawerToggle,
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

  it('identifies discover playground and embeddedWeb as secondary views', () => {
    const playgroundState = resolveMobileShellState({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'playground',
      isConfigOpen: false,
    });
    expect(playgroundState.isSecondaryView).toBe(true);
    expect(playgroundState.secondaryViewType).toBe('playground');
    expect(playgroundState.showBottomNav).toBe(false);

    const embedState = resolveMobileShellState({
      activeTab: 'discover',
      mobileLogDetailOpen: false,
      discoverSubView: 'embeddedWeb',
      isConfigOpen: false,
    });
    expect(embedState.isSecondaryView).toBe(true);
    expect(embedState.secondaryViewType).toBe('embeddedWeb');
    expect(embedState.showBottomNav).toBe(false);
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

describe('mobileViewportHelper - getInitialPlaygroundSettingsOpen & History / Drawer Toggle', () => {
  it('returns false on mobile and true on desktop for Run Settings', () => {
    expect(getInitialPlaygroundSettingsOpen(true)).toBe(false);
    expect(getInitialPlaygroundSettingsOpen(false)).toBe(true);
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
