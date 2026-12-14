import type { CustomWebAppItem } from '../types/customWebApps';
import type { DiscoverAppItem } from '../types/discoverApps';
import type { MobileDiscoverSubView } from './mobileViewportHelper';

export interface DiscoverSwitcherMeta {
  activeId: string;
  titleKey: string;
  fallbackTitle: string;
  customApp: CustomWebAppItem | null;
}

export interface GroupedDiscoverSwitcherApps {
  builtinApps: DiscoverAppItem[];
  customApps: DiscoverAppItem[];
  totalCount: number;
}

export function resolveActiveDiscoverMeta(
  discoverSubView: MobileDiscoverSubView,
  activeEmbeddedApp: CustomWebAppItem | null
): DiscoverSwitcherMeta {
  switch (discoverSubView) {
    case 'playground':
      return {
        activeId: 'playground',
        titleKey: 'discover.playgroundTitle',
        fallbackTitle: 'AI 对话工作台',
        customApp: null,
      };
    case 'agentGroupChat':
      return {
        activeId: 'agentGroupChat',
        titleKey: 'discover.agentGroupChatTitle',
        fallbackTitle: 'Agent 圆桌',
        customApp: null,
      };
    case 'embeddedWeb':
      return {
        activeId: activeEmbeddedApp?.id || '',
        titleKey: 'discover.customAppsTitle',
        fallbackTitle: activeEmbeddedApp?.name || '自定义应用',
        customApp: activeEmbeddedApp,
      };
    default:
      return {
        activeId: '',
        titleKey: 'nav.discover',
        fallbackTitle: '发现',
        customApp: null,
      };
  }
}

export function groupDiscoverSwitcherApps(apps: DiscoverAppItem[]): GroupedDiscoverSwitcherApps {
  const visibleApps = Array.isArray(apps)
    ? apps.filter((app) => app.enabled).sort((a, b) => a.order - b.order)
    : [];

  const builtinApps = visibleApps.filter((app) => app.type === 'builtin');
  const customApps = visibleApps.filter((app) => app.type !== 'builtin');

  return {
    builtinApps,
    customApps,
    totalCount: visibleApps.length,
  };
}

export function filterAvailableSplitApps(
  apps: DiscoverAppItem[],
  openPaneIds: ReadonlyArray<string>
): GroupedDiscoverSwitcherApps {
  const openSet = new Set(openPaneIds);
  const filtered = Array.isArray(apps) ? apps.filter((app) => !openSet.has(app.id)) : [];
  return groupDiscoverSwitcherApps(filtered);
}

export function toCustomWebAppItemFromDiscover(app: DiscoverAppItem): CustomWebAppItem {
  return {
    id: app.id,
    name: app.name,
    url: app.url || '',
    description: app.description,
    icon: app.icon,
    color: app.color,
    useGateway: app.useGateway,
    createdAt: app.createdAt || Date.now(),
  };
}
