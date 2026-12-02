import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { DiscoverAppItem } from '../ui/src/types/discoverApps';
import type { CustomWebAppItem } from '../ui/src/types/customWebApps';
import {
  resolveActiveDiscoverMeta,
  groupDiscoverSwitcherApps,
  toCustomWebAppItemFromDiscover,
} from '../ui/src/utils/discoverSwitcherHelper';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('discoverSwitcherHelper — metadata & app grouping', () => {
  it('resolves active subview metadata cleanly for playground, agentGroupChat, and embeddedWeb', () => {
    expect(resolveActiveDiscoverMeta('playground', null)).toEqual({
      activeId: 'playground',
      titleKey: 'discover.playgroundTitle',
      fallbackTitle: 'AI 对话工作台',
      customApp: null,
    });

    expect(resolveActiveDiscoverMeta('agentGroupChat', null)).toEqual({
      activeId: 'agentGroupChat',
      titleKey: 'discover.agentGroupChatTitle',
      fallbackTitle: 'Agent 圆桌',
      customApp: null,
    });

    const embedded: CustomWebAppItem = {
      id: 'app-1',
      name: 'Ubuntu Web UI',
      url: 'https://ubuntu.example.com',
      createdAt: 1700000000000,
    };
    expect(resolveActiveDiscoverMeta('embeddedWeb', embedded)).toEqual({
      activeId: 'app-1',
      titleKey: 'discover.customAppsTitle',
      fallbackTitle: 'Ubuntu Web UI',
      customApp: embedded,
    });

    expect(resolveActiveDiscoverMeta('embeddedWeb', null)).toEqual({
      activeId: '',
      titleKey: 'discover.customAppsTitle',
      fallbackTitle: '自定义应用',
      customApp: null,
    });
  });

  it('filters out disabled apps, sorts by order, and groups builtin vs custom apps', () => {
    const apps: DiscoverAppItem[] = [
      {
        id: 'custom-b',
        type: 'custom',
        name: 'App B',
        url: 'https://b.example.com',
        icon: 'Globe',
        color: 'from-blue-500 to-cyan-600',
        enabled: true,
        order: 3,
      },
      {
        id: 'agentGroupChat',
        type: 'builtin',
        name: 'Agent 圆桌',
        icon: 'Users',
        color: 'from-violet-500 to-purple-600',
        enabled: true,
        order: 2,
      },
      {
        id: 'custom-hidden',
        type: 'custom',
        name: 'Hidden App',
        url: 'https://hidden.example.com',
        icon: 'Globe',
        color: 'from-blue-500 to-cyan-600',
        enabled: false,
        order: 1,
      },
      {
        id: 'playground',
        type: 'builtin',
        name: 'AI 对话工作台',
        icon: 'Play',
        color: 'from-emerald-500 to-teal-600',
        enabled: true,
        order: 0,
      },
      {
        id: 'custom-a',
        type: 'custom',
        name: 'App A',
        url: 'https://a.example.com',
        icon: 'Globe',
        color: 'from-orange-500 to-amber-600',
        enabled: true,
        order: 1,
      },
    ];

    const grouped = groupDiscoverSwitcherApps(apps);
    expect(grouped.totalCount).toBe(4);
    expect(grouped.builtinApps.map((a) => a.id)).toEqual(['playground', 'agentGroupChat']);
    expect(grouped.customApps.map((a) => a.id)).toEqual(['custom-a', 'custom-b']);
  });

  it('converts a DiscoverAppItem into a CustomWebAppItem cleanly', () => {
    const item: DiscoverAppItem = {
      id: 'custom-1',
      type: 'custom',
      name: 'My Console',
      url: 'https://console.example.com',
      description: 'Ops console',
      icon: 'Globe',
      color: 'from-blue-500 to-cyan-600',
      enabled: true,
      order: 2,
      useGateway: true,
      createdAt: 1712345678900,
    };

    expect(toCustomWebAppItemFromDiscover(item)).toEqual({
      id: 'custom-1',
      name: 'My Console',
      url: 'https://console.example.com',
      description: 'Ops console',
      icon: 'Globe',
      color: 'from-blue-500 to-cyan-600',
      useGateway: true,
      createdAt: 1712345678900,
    });
  });
});

describe('DiscoverAppSwitcher & App.tsx — Deduplicated h-8 pill header switcher', () => {
  it('replaces the redundant / Discover / text breadcrumb in App.tsx with DiscoverAppSwitcher', () => {
    const app = readUi('App.tsx');
    expect(app).toContain("from './components/DiscoverAppSwitcher'");
    expect(app).toContain('<DiscoverAppSwitcher');
    expect(app).toContain('keepAliveAppIds={');

    // Old duplicate text slash breadcrumb must be gone from desktop header
    expect(app).not.toMatch(
      /\{activeTab === 'discover' && discoverSubView !== 'hub' && \(\s*<div className="flex items-center space-x-1\.5 text-xs/
    );
  });

  it('uses unified Obsidian Azure h-8 pill, popover menu, app icons, keep-alive dot, and Escape closing in DiscoverAppSwitcher.tsx', () => {
    const switcher = readUi('components/DiscoverAppSwitcher.tsx');
    expect(switcher).toContain('data-testid="discover-app-switcher-trigger"');
    expect(switcher).toContain('data-testid="discover-app-switcher-popover"');
    expect(switcher).toContain('data-testid="discover-switcher-back-hub"');
    expect(switcher).toContain('data-testid={`discover-switcher-keepalive-${app.id}`}');
    expect(switcher).toContain('ui-header-pill h-8');
    expect(switcher).toContain('ui-header-pill-active');
    expect(switcher).toContain('ui-popover');
    expect(switcher).toContain('role="menu"');
    expect(switcher).toContain('role="menuitem"');
    expect(switcher).toContain('<ExternalAppFavicon');
    expect(switcher).toContain('ChevronRight');
    expect(switcher).toContain("e.key === 'Escape'");
    expect(switcher).not.toContain('text-zinc-400');
    expect(switcher).not.toMatch(/\bslate-/);
    expect(switcher).not.toContain('Monitor');
  });

  it('keeps all React hooks strictly before early loading/auth returns in App.tsx (prevents React #310)', () => {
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
