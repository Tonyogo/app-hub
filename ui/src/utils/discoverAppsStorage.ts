import defaultConfigJson from '../../../config/defaultConfig.json';
import { DiscoverAppItem } from '../types/discoverApps';
import { CustomWebAppItem } from '../types/customWebApps';
import {
  normalizeWebAppUrl,
  CUSTOM_WEB_APPS_STORAGE_KEY,
  loadCustomWebApps,
} from './customWebAppsStorage';

export { normalizeWebAppUrl };

export const DISCOVER_APPS_STORAGE_KEY = 'discover_apps_cache';

export const BUILTIN_DISCOVER_IDS = ['playground'] as const;

export const LEGACY_REDIRECT_BUILTIN_IDS = ['agentGroupChat'] as const;

const rawDefaultDiscoverApps: DiscoverAppItem[] = Array.isArray(defaultConfigJson.discoverApps)
  ? (defaultConfigJson.discoverApps as DiscoverAppItem[])
  : [];

export const DEFAULT_BUILTIN_APPS: DiscoverAppItem[] = rawDefaultDiscoverApps
  .filter((a) => a.type === 'builtin' && (BUILTIN_DISCOVER_IDS as readonly string[]).includes(a.id))
  .map((a, i) => ({ ...a, order: i }));

const rawDefaultCustomApps: DiscoverAppItem[] = rawDefaultDiscoverApps.filter(
  (a) => a.type === 'custom'
);

export const PRESET_CUSTOM_APP: DiscoverAppItem = rawDefaultCustomApps[0] || {
  id: 'preset_ubuntu_ui',
  type: 'custom',
  name: 'Ubuntu Web UI',
  description: '快捷访问内网或外部 Web 页面',
  icon: 'Globe',
  color: 'from-orange-500 to-amber-600',
  badge: undefined,
  enabled: true,
  order: 1,
  url: 'https://ubuntu.yatao.cc.cd/ui/',
  createdAt: 1726045000000,
};

export const DEFAULT_DISCOVER_APPS: DiscoverAppItem[] = [
  ...DEFAULT_BUILTIN_APPS.map((a, i) => ({ ...a, order: i })),
  ...rawDefaultCustomApps.map((a, i) => ({ ...a, order: DEFAULT_BUILTIN_APPS.length + i })),
];

const getLocalStorage = (): any => (globalThis as any).localStorage;

export function sanitizeDiscoverAppsList(apps: DiscoverAppItem[]): DiscoverAppItem[] {
  if (!Array.isArray(apps)) return [];
  return apps.filter(
    (app) =>
      !(app.type === 'builtin' && !(BUILTIN_DISCOVER_IDS as readonly string[]).includes(app.id))
  );
}

export function reindexApps(apps: DiscoverAppItem[]): DiscoverAppItem[] {
  return sanitizeDiscoverAppsList(apps).map((app, index) => ({
    ...app,
    order: index,
  }));
}

export function deriveCustomWebAppsFromDiscoverApps(apps: DiscoverAppItem[]): CustomWebAppItem[] {
  if (!Array.isArray(apps)) return [];
  return apps
    .filter((a) => a.type === 'custom')
    .map((a) => ({
      id: a.id,
      name: a.name,
      url: a.url || '',
      description: a.description?.trim() ? a.description.trim() : undefined,
      icon: a.icon || 'Globe',
      color: a.color || 'from-orange-500 to-amber-600',
      ...(a.useGateway !== undefined ? { useGateway: a.useGateway } : {}),
      createdAt: a.createdAt || Date.now(),
    }));
}

export function persistLocalDiscoverApps(apps: DiscoverAppItem[]): DiscoverAppItem[] {
  const normalized = reindexApps(apps);
  const storage = getLocalStorage();
  if (storage) {
    try {
      storage.setItem(DISCOVER_APPS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore potential quota error
    }
    try {
      const customApps = deriveCustomWebAppsFromDiscoverApps(normalized);
      storage.setItem(CUSTOM_WEB_APPS_STORAGE_KEY, JSON.stringify(customApps));
    } catch {
      // ignore potential quota error
    }
  }
  return normalized;
}

export function mergeBuiltinDiscoverApps(
  existingApps: DiscoverAppItem[],
  customWebApps?: CustomWebAppItem[]
): DiscoverAppItem[] {
  let result: DiscoverAppItem[];
  if (!Array.isArray(existingApps) || existingApps.length === 0) {
    result = [...DEFAULT_DISCOVER_APPS];
  } else {
    result = sanitizeDiscoverAppsList(existingApps);
  }

  for (const builtin of DEFAULT_BUILTIN_APPS) {
    const found = result.some((a) => a.id === builtin.id);
    if (!found) {
      const lastBuiltinIdx = result
        .map((a, i) => (a.type === 'builtin' ? i : -1))
        .filter((i) => i >= 0)
        .pop();
      if (lastBuiltinIdx !== undefined && lastBuiltinIdx >= 0) {
        result.splice(lastBuiltinIdx + 1, 0, { ...builtin });
      } else {
        result.unshift({ ...builtin });
      }
    }
  }

  if (Array.isArray(customWebApps)) {
    for (const custom of customWebApps) {
      if (!custom || !custom.id) continue;
      let customNormUrl = '';
      try {
        customNormUrl = custom.url ? normalizeWebAppUrl(custom.url) : '';
      } catch {
        customNormUrl = custom.url || '';
      }
      const exists = result.some((a) => {
        if (a.id === custom.id) return true;
        if (customNormUrl && a.url) {
          try {
            return normalizeWebAppUrl(a.url) === customNormUrl;
          } catch {
            return a.url === customNormUrl;
          }
        }
        return false;
      });
      if (!exists) {
        result.push({
          id: custom.id,
          type: 'custom',
          name: custom.name ? custom.name.trim() : 'Custom App',
          description: custom.description?.trim() ? custom.description.trim() : undefined,
          icon: custom.icon || 'Globe',
          color: custom.color || 'from-orange-500 to-amber-600',
          badge: undefined,
          enabled: true,
          order: result.length,
          url: customNormUrl || custom.url || '',
          ...(custom.useGateway !== undefined ? { useGateway: Boolean(custom.useGateway) } : {}),
          createdAt: custom.createdAt || Date.now(),
        });
      }
    }
  }

  return reindexApps(result);
}

export function moveAppInList(
  apps: DiscoverAppItem[],
  id: string,
  direction: 'up' | 'down'
): DiscoverAppItem[] {
  const list = sanitizeDiscoverAppsList(apps);
  const index = list.findIndex((a) => a.id === id);
  if (index === -1) return reindexApps(list);

  if (direction === 'up') {
    if (index === 0) return reindexApps(list);
    const prev = list[index - 1];
    list[index - 1] = list[index];
    list[index] = prev;
  } else if (direction === 'down') {
    if (index === list.length - 1) return reindexApps(list);
    const next = list[index + 1];
    list[index + 1] = list[index];
    list[index] = next;
  }

  return reindexApps(list);
}

export function toggleAppVisibilityInList(apps: DiscoverAppItem[], id: string): DiscoverAppItem[] {
  return reindexApps(
    sanitizeDiscoverAppsList(apps).map((app) =>
      app.id === id ? { ...app, enabled: !app.enabled } : app
    )
  );
}

export function upsertCustomAppInList(
  apps: DiscoverAppItem[],
  app: Partial<DiscoverAppItem>
): DiscoverAppItem[] {
  const list = sanitizeDiscoverAppsList(apps);
  if (app.id) {
    const index = list.findIndex((a) => a.id === app.id);
    if (index !== -1) {
      list[index] = {
        ...list[index],
        ...app,
        type: 'custom',
        name: app.name ? app.name.trim() : list[index].name,
        description:
          app.description !== undefined ? app.description.trim() : list[index].description,
        url: app.url ? normalizeWebAppUrl(app.url) : list[index].url,
        badge: app.badge !== undefined ? app.badge : list[index].badge,
        ...(app.useGateway !== undefined ? { useGateway: Boolean(app.useGateway) } : {}),
      };
      return reindexApps(list);
    }
  }

  const newItem: DiscoverAppItem = {
    id: app.id || `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: 'custom',
    name: app.name ? app.name.trim() : 'Custom App',
    description: app.description ? app.description.trim() : '',
    icon: app.icon || 'Globe',
    color: app.color || 'from-orange-500 to-amber-600',
    badge: app.badge,
    enabled: app.enabled !== undefined ? app.enabled : true,
    order: list.length,
    url: app.url ? normalizeWebAppUrl(app.url) : '',
    ...(app.useGateway !== undefined ? { useGateway: Boolean(app.useGateway) } : {}),
    createdAt: app.createdAt || Date.now(),
  };
  list.push(newItem);
  return reindexApps(list);
}

export function deleteCustomAppInList(apps: DiscoverAppItem[], id: string): DiscoverAppItem[] {
  const filtered = sanitizeDiscoverAppsList(apps).filter(
    (a) => a.id !== id || a.type === 'builtin'
  );
  return reindexApps(filtered);
}

export async function fetchRemoteDiscoverApps(adminKey?: string): Promise<DiscoverAppItem[]> {
  if (typeof fetch === 'undefined') return loadDiscoverApps();
  try {
    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
    const res = await fetch('/api/admin/status', { headers });
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as any;
      if (data?.config) {
        const rawDiscover = Array.isArray(data.config.discoverApps)
          ? (data.config.discoverApps as DiscoverAppItem[])
          : [];
        const rawCustom = Array.isArray(data.config.customWebApps)
          ? (data.config.customWebApps as CustomWebAppItem[])
          : undefined;
        const merged = mergeBuiltinDiscoverApps(rawDiscover, rawCustom);
        persistLocalDiscoverApps(merged);
        return merged;
      }
    }
  } catch {
    // network failure fallback
  }
  return loadDiscoverApps();
}

export async function saveRemoteDiscoverApps(
  apps: DiscoverAppItem[],
  adminKey?: string
): Promise<boolean> {
  const normalized = persistLocalDiscoverApps(apps);
  if (typeof fetch === 'undefined') return false;
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (adminKey) {
      headers['x-admin-key'] = adminKey;
    }
    const res = await fetch('/api/admin/config', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        discoverApps: normalized,
        customWebApps: deriveCustomWebAppsFromDiscoverApps(normalized),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Local cache / remote backward compatibility helpers
export function loadDiscoverApps(): DiscoverAppItem[] {
  const storage = getLocalStorage();
  const customWebApps = loadCustomWebApps();
  if (!storage) {
    return mergeBuiltinDiscoverApps([...DEFAULT_DISCOVER_APPS], customWebApps);
  }
  try {
    const raw = storage.getItem(DISCOVER_APPS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return mergeBuiltinDiscoverApps(parsed, customWebApps);
      }
    }
  } catch {
    // fallback
  }
  return mergeBuiltinDiscoverApps([...DEFAULT_DISCOVER_APPS], customWebApps);
}

export function saveDiscoverApps(apps: DiscoverAppItem[], adminKey?: string): void {
  saveRemoteDiscoverApps(apps, adminKey).catch(() => {});
}

export function resetDiscoverAppsToDefault(adminKey?: string): DiscoverAppItem[] {
  persistLocalDiscoverApps(DEFAULT_DISCOVER_APPS);
  saveRemoteDiscoverApps(DEFAULT_DISCOVER_APPS, adminKey).catch(() => {});
  return [...DEFAULT_DISCOVER_APPS];
}

export function moveDiscoverApp(
  id: string,
  direction: 'up' | 'down',
  adminKey?: string
): DiscoverAppItem[] {
  const current = loadDiscoverApps();
  const updated = moveAppInList(current, id, direction);
  saveRemoteDiscoverApps(updated, adminKey).catch(() => {});
  return updated;
}

export function toggleDiscoverAppVisibility(id: string, adminKey?: string): DiscoverAppItem[] {
  const current = loadDiscoverApps();
  const updated = toggleAppVisibilityInList(current, id);
  saveRemoteDiscoverApps(updated, adminKey).catch(() => {});
  return updated;
}

export function saveOrUpdateCustomApp(
  app: Partial<DiscoverAppItem>,
  adminKey?: string
): DiscoverAppItem[] {
  const current = loadDiscoverApps();
  const updated = upsertCustomAppInList(current, app);
  saveRemoteDiscoverApps(updated, adminKey).catch(() => {});
  return updated;
}

export function deleteCustomApp(id: string, adminKey?: string): DiscoverAppItem[] {
  const current = loadDiscoverApps();
  const updated = deleteCustomAppInList(current, id);
  saveRemoteDiscoverApps(updated, adminKey).catch(() => {});
  return updated;
}
