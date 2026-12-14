import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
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

    expect(
      resolveMainWorkspaceClass({
        isAppFullscreen: false,
        isWorkbenchTab: true,
        isMobileDetailActive: false,
        isEdgeToEdge: true,
      })
    ).toBe('p-0 flex flex-col h-full overflow-hidden');

    expect(
      resolveMainWorkspaceClass({
        isAppFullscreen: false,
        isWorkbenchTab: true,
        isMobileDetailActive: true,
        isEdgeToEdge: true,
      })
    ).toBe('p-0 flex flex-col h-full overflow-hidden');
  });
});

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

  it('uses role="button" div for mobile app rows and guards keyboard bubbling from nested external-open buttons', () => {
    const code = fs.readFileSync(discoverPath, 'utf-8');
    expect(code).toMatch(/visibleApps\.map\(\(app\)\s*=>\s*\(\s*<div[\s\S]*?role="button"/);
    expect(code).toMatch(
      /onKeyDown=\{\(e\)\s*=>\s*\{\s*if \(e\.target !== e\.currentTarget\) return;/
    );
    expect(code).toMatch(
      /discover-mobile-open-external-\$\{app\.id\}[\s\S]*?onKeyDown=\{\(e\)\s*=>\s*e\.stopPropagation\(\)\}/
    );
  });
});

describe('App.tsx — Unified global header & app-wide fullscreen', () => {
  const appPath = path.resolve(__dirname, '../ui/src/App.tsx');
  const playgroundPath = path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx');
  const embeddedPath = path.resolve(__dirname, '../ui/src/components/EmbeddedWebView.tsx');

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

  it('wires fullscreenHelper, fullscreenchange sync, overlay-safe Escape fallback, and embedded iframe refresh', () => {
    const app = fs.readFileSync(appPath, 'utf-8');
    expect(app).toContain("from './utils/fullscreenHelper'");
    expect(app).toContain('fullscreenchange');
    expect(app).toContain('webkitfullscreenchange');
    expect(app).toMatch(
      /e\.key === 'Escape'\s*&&\s*isAppFullscreen\s*&&\s*!isConfigModalOpen\s*&&\s*!isDesktopMenuOpen\s*&&\s*!isMoreOpen[\s\S]*?\[role="dialog"\]/
    );
    expect(app).toContain('resolveMainWorkspaceClass(');
    expect(app).toMatch(
      /handleRefresh[\s\S]*?handleReloadPane\(discoverWorkspace\.focusedPaneId\)/
    );
    expect(app).toMatch(/handleReloadPane[\s\S]*?reloadEmbeddedPoolApp/);
  });

  it('does not hardcode 480px minHeight in EmbeddedWebView so short mobile viewports never clip', () => {
    const embedded = fs.readFileSync(embeddedPath, 'utf-8');
    expect(embedded).not.toContain("'480px'");
    expect(embedded).not.toContain('minHeight:');
  });

  it('supports optional isFullscreen prop on PlaygroundView for edge-to-edge desktop fullscreen', () => {
    const playground = fs.readFileSync(playgroundPath, 'utf-8');
    expect(playground).toContain('isFullscreen?: boolean');
    expect(playground).toMatch(/isFullscreen\s*\?/);
  });
});
