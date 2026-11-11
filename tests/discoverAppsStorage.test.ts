import fs from 'fs';
import path from 'path';
import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_BUILTIN_APPS,
  sanitizeDiscoverAppsList,
  mergeBuiltinDiscoverApps,
  reindexApps,
  upsertCustomAppInList,
  deleteCustomAppInList,
  deriveCustomWebAppsFromDiscoverApps,
  persistLocalDiscoverApps,
  saveRemoteDiscoverApps,
  loadDiscoverApps,
  fetchRemoteDiscoverApps,
  DISCOVER_APPS_STORAGE_KEY,
} from '../ui/src/utils/discoverAppsStorage';
import {
  saveCustomWebApp,
  deleteCustomWebApp,
  CUSTOM_WEB_APPS_STORAGE_KEY,
} from '../ui/src/utils/customWebAppsStorage';
import { DiscoverAppItem } from '../ui/src/types/discoverApps';

describe('discoverAppsStorage', () => {
  it('defaultConfigJson and DEFAULT_BUILTIN_APPS use new AI 对话工作台 naming and omit REST & STREAM badge', () => {
    const defaultPlayground = DEFAULT_BUILTIN_APPS[0];
    expect(defaultPlayground.name).toBe('AI 对话工作台');
    expect(defaultPlayground.badge).toBeUndefined();

    const configRaw = fs.readFileSync(
      path.resolve(__dirname, '../config/defaultConfig.json'),
      'utf-8'
    );
    expect(configRaw).not.toContain('REST & STREAM');

    const zhRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts'), 'utf-8');
    const enRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/en.ts'), 'utf-8');

    expect(zhRaw).toContain("aiStudioTitle: 'AI 对话工作台'");
    expect(zhRaw).toContain("playgroundTitle: 'AI 对话工作台'");
    expect(enRaw).toContain("aiStudioTitle: 'AI Chat Workbench'");
    expect(enRaw).toContain("playgroundTitle: 'AI Chat Workbench'");
  });

  it('UI components use updated AI 对话工作台 naming and omit REST & STREAM badge', () => {
    const hubRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/DiscoverHubView.tsx'),
      'utf-8'
    );
    expect(hubRaw).not.toContain('REST & STREAM');
    expect(hubRaw).toContain("if (app.id === 'playground') return undefined;");
    expect(hubRaw).toContain("t('discover.playgroundTitle', 'AI 对话工作台')");

    const appRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appRaw).not.toContain("t('discover.playgroundTitle', '接口演练')");
    expect(appRaw).toContain("t('discover.playgroundTitle', 'AI 对话工作台')");

    const playgroundRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx'),
      'utf-8'
    );
    expect(playgroundRaw).toContain("t('playground.aiStudioTitle', 'AI Chat Workbench')");
    expect(playgroundRaw).toContain(
      "t(\n                  'playground.aiStudioSubtitle',\n                  'Interactive multi-turn chat and prototyping workbench'\n                )"
    );

    const configModalRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/DiscoverConfigModal.tsx'),
      'utf-8'
    );
    expect(configModalRaw).toContain("t('discover.playgroundTitle', 'AI 对话工作台')");
  });

  it('has playground and agentGroupChat in DEFAULT_BUILTIN_APPS', () => {
    expect(DEFAULT_BUILTIN_APPS).toHaveLength(2);
    expect(DEFAULT_BUILTIN_APPS.map((a) => a.id)).toEqual(['playground', 'agentGroupChat']);
    expect(DEFAULT_BUILTIN_APPS.every((a) => a.type === 'builtin')).toBe(true);
  });

  it('filters out legacy built-in applications while preserving playground, agentGroupChat and custom apps', () => {
    const legacyApps: DiscoverAppItem[] = [
      {
        id: 'systemLogs',
        type: 'builtin',
        name: '系统日志',
        icon: 'FileText',
        color: '',
        enabled: true,
        order: 0,
      },
      {
        id: 'playground',
        type: 'builtin',
        name: 'AI 对话工作台',
        icon: 'Play',
        color: '',
        enabled: true,
        order: 1,
      },
      {
        id: 'agentGroupChat',
        type: 'builtin',
        name: '多 Agent 圆桌群聊',
        icon: 'Users',
        color: '',
        enabled: true,
        order: 2,
      },
      {
        id: 'translate',
        type: 'builtin',
        name: '双语对照',
        icon: 'Languages',
        color: '',
        enabled: true,
        order: 3,
      },
      {
        id: 'tasks',
        type: 'builtin',
        name: '在线事项',
        icon: 'CheckSquare',
        color: '',
        enabled: true,
        order: 4,
      },
      {
        id: 'upstreamNodes',
        type: 'builtin',
        name: '上游节点信息',
        icon: 'Server',
        color: '',
        enabled: true,
        order: 5,
      },
      {
        id: 'custom_1',
        type: 'custom',
        name: 'My Tool',
        icon: 'Globe',
        color: '',
        enabled: true,
        order: 6,
        url: 'https://example.com',
      },
    ];

    const sanitized = sanitizeDiscoverAppsList(legacyApps);
    expect(sanitized).toHaveLength(3);
    expect(sanitized.map((a) => a.id)).toEqual(['playground', 'agentGroupChat', 'custom_1']);
  });

  it('merges playground and agentGroupChat into existing apps if missing and maintains continuous ordering', () => {
    const customOnly: DiscoverAppItem[] = [
      {
        id: 'custom_app',
        type: 'custom',
        name: 'External App',
        icon: 'Globe',
        color: '',
        enabled: true,
        order: 0,
        url: 'https://app.example.com',
      },
    ];

    const merged = mergeBuiltinDiscoverApps(customOnly);
    expect(merged.some((a) => a.id === 'playground')).toBe(true);
    expect(merged.some((a) => a.id === 'agentGroupChat')).toBe(true);
    expect(merged.some((a) => a.id === 'custom_app')).toBe(true);
    expect(merged.map((a) => a.order)).toEqual([0, 1, 2]);
  });

  it('upserts and deletes custom web apps properly', () => {
    let list: DiscoverAppItem[] = [...DEFAULT_BUILTIN_APPS];
    list = upsertCustomAppInList(list, {
      id: 'app_test_1',
      name: 'Test App',
      url: 'https://test.example.com',
    });

    expect(list.length).toBe(3);
    expect(list[2].id).toBe('app_test_1');
    expect(list[2].type).toBe('custom');
    expect(list[2].name).toBe('Test App');

    list = deleteCustomAppInList(list, 'app_test_1');
    expect(list.length).toBe(2);
    expect(list.map((a) => a.id)).toEqual(['playground', 'agentGroupChat']);

    // Trying to delete built-in apps should be rejected by deleteCustomAppInList
    list = deleteCustomAppInList(list, 'playground');
    expect(list.length).toBe(2);
    list = deleteCustomAppInList(list, 'agentGroupChat');
    expect(list.length).toBe(2);
    expect(list.map((a) => a.id)).toEqual(['playground', 'agentGroupChat']);
  });

  it('preserves useGateway flag when creating, updating, and deriving custom web apps', () => {
    let list = upsertCustomAppInList(DEFAULT_BUILTIN_APPS, {
      id: 'app_sso_1',
      name: 'SSO Sub App',
      url: 'https://sso.example.com',
      useGateway: true,
    });
    const created = list.find((a) => a.id === 'app_sso_1');
    expect(created?.useGateway).toBe(true);

    const derived = deriveCustomWebAppsFromDiscoverApps(list);
    expect(derived[0].useGateway).toBe(true);

    // Toggling useGateway to false updates the item
    list = upsertCustomAppInList(list, {
      id: 'app_sso_1',
      name: 'SSO Sub App',
      url: 'https://sso.example.com',
      useGateway: false,
    });
    expect(list.find((a) => a.id === 'app_sso_1')?.useGateway).toBe(false);
  });

  it('derives customWebApps from discoverApps and reconciles orphaned customWebApps into mergeBuiltinDiscoverApps', () => {
    const baseDiscover: DiscoverAppItem[] = [...DEFAULT_BUILTIN_APPS];
    const orphanedCustom = [
      {
        id: 'app_orphan_1',
        name: 'Zashboard',
        url: 'https://zash.example.com',
        description: 'Dashboard',
        icon: 'Globe',
        color: 'from-blue-500 to-cyan-600',
        createdAt: 1700000000000,
      },
    ];

    const merged = mergeBuiltinDiscoverApps(baseDiscover, orphanedCustom);
    expect(merged).toHaveLength(3);
    expect(merged[2]).toMatchObject({
      id: 'app_orphan_1',
      type: 'custom',
      name: 'Zashboard',
      url: 'https://zash.example.com',
      enabled: true,
      order: 2,
    });

    const derived = deriveCustomWebAppsFromDiscoverApps(merged);
    expect(derived).toHaveLength(1);
    expect(derived[0]).toMatchObject({
      id: 'app_orphan_1',
      name: 'Zashboard',
      url: 'https://zash.example.com',
    });
  });

  it('atomically sends both discoverApps and derived customWebApps in a single POST /api/admin/config call', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const apps = upsertCustomAppInList(DEFAULT_BUILTIN_APPS, {
      id: 'app_atomic_1',
      name: 'GT Hub',
      url: 'https://gt.example.com',
    });

    const ok = await saveRemoteDiscoverApps(apps, 'secret-key');
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, reqInit] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/admin/config');
    const body = JSON.parse(reqInit.body);
    expect(body.discoverApps).toHaveLength(3);
    expect(body.customWebApps).toHaveLength(1);
    expect(body.customWebApps[0].id).toBe('app_atomic_1');

    vi.unstubAllGlobals();
  });

  it('persists and loads discover apps in local storage with custom app cache syncing', () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, String(val)),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    };
    vi.stubGlobal('localStorage', fakeStorage);

    const apps = upsertCustomAppInList(DEFAULT_BUILTIN_APPS, {
      id: 'app_local_1',
      name: 'Local App',
      url: 'https://local.example.com',
    });

    persistLocalDiscoverApps(apps);

    expect(store.has(DISCOVER_APPS_STORAGE_KEY)).toBe(true);
    expect(store.has(CUSTOM_WEB_APPS_STORAGE_KEY)).toBe(true);

    const loaded = loadDiscoverApps();
    expect(loaded).toHaveLength(3);
    expect(loaded[2].id).toBe('app_local_1');

    vi.unstubAllGlobals();
  });

  it('supports skipRemoteSync in saveCustomWebApp and deleteCustomWebApp', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    saveCustomWebApp(
      {
        id: 'app_skip_1',
        name: 'Skip Sync App',
        url: 'https://skip.example.com',
      },
      'admin-key',
      { skipRemoteSync: true }
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    deleteCustomWebApp('app_skip_1', 'admin-key', { skipRemoteSync: true });
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('eliminates concurrent KV race and synchronizes discoverApps state across modals and App shell', () => {
    const modalRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/CustomWebAppModal.tsx'),
      'utf-8'
    );
    expect(modalRaw).toContain('skipRemoteSync: true');

    const hubRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/DiscoverHubView.tsx'),
      'utf-8'
    );
    expect(hubRaw).toContain('onAppsChange?: (apps: DiscoverAppItem[]) => void');
    expect(hubRaw).toContain('onAppsChange?.(');

    const appRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appRaw).toContain('onAppsChange={setCloudDiscoverApps}');
    expect(appRaw).toContain('persistLocalDiscoverApps(');
  });
});
