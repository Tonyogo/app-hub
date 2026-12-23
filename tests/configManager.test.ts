import { describe, it, expect, beforeEach } from 'vitest';
import defaultConfigJson from '../config/defaultConfig.json';
import type { Env } from '../src/types';
import { configManager, parseUpstreamServers } from '../src/config/configManager';
import {
  parseModelThinkingSuffix,
  parseModelEffortSuffix,
  applyThinkingConfig,
  applyThinkingConfigHigh,
  THINKING_LEVEL_BY_EFFORT,
  resolveThinkingLevel,
  normalizeThinkingEffort,
  mapBudgetTokensToThinkingLevel,
  ensureMaxOutputTokensForThinking,
  expandGeminiModelsWithThinkingTiers,
  resolveModelSupportedThinkingTiers,
  THINKING_TIER_DESCRIPTORS,
} from '../src/services/modelThinkingHelper';

describe('modelThinkingHelper & ConfigManager', () => {
  beforeEach(() => {
    configManager.resetMemoryCache();
  });

  it('parses -high suffix and injects thinkingLevel HIGH', () => {
    expect(parseModelThinkingSuffix('gemini-4-argon-high')).toEqual({
      baseModel: 'gemini-4-argon',
      isHigh: true,
    });
    const genCfg: Record<string, unknown> = {};
    applyThinkingConfigHigh(genCfg);
    expect(genCfg.thinkingConfig).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' });
  });

  it('parses -low, -medium, -high, -xhigh suffixes and maps to uppercase Gemini thinkingLevel while stripping mutually exclusive keys immutably', () => {
    expect(parseModelEffortSuffix('gemini-2.5-pro-low')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'low',
      isHigh: false,
    });
    expect(parseModelEffortSuffix('gemini-2.5-pro-medium')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'medium',
      isHigh: false,
    });
    expect(parseModelEffortSuffix('gemini-2.5-pro-HIGH')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'high',
      isHigh: true,
    });
    expect(parseModelEffortSuffix('gemini-2.5-pro-XHIGH')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'xhigh',
      isHigh: false,
    });
    expect(parseModelEffortSuffix('gemini-2.5-pro')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: null,
      isHigh: false,
    });
    expect(parseModelEffortSuffix('-high')).toEqual({
      baseModel: '-high',
      effortLevel: null,
      isHigh: false,
    });
    expect(parseModelEffortSuffix('-xhigh')).toEqual({
      baseModel: '-xhigh',
      effortLevel: null,
      isHigh: false,
    });

    // Backward-compatible parseModelThinkingSuffix strips all suffixes for baseModel
    expect(parseModelThinkingSuffix('gemini-2.5-pro-low')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: false,
    });
    expect(parseModelThinkingSuffix('gemini-2.5-pro-medium')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: false,
    });
    expect(parseModelThinkingSuffix('gemini-2.5-pro-xhigh')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: false,
    });

    expect(THINKING_LEVEL_BY_EFFORT).toEqual({
      low: 'LOW',
      medium: 'MEDIUM',
      high: 'HIGH',
      xhigh: 'XHIGH',
    });
    expect(resolveThinkingLevel('low')).toBe('LOW');
    expect(resolveThinkingLevel('xhigh')).toBe('XHIGH');

    expect(normalizeThinkingEffort('LOW')).toBe('low');
    expect(normalizeThinkingEffort(' Medium ')).toBe('medium');
    expect(normalizeThinkingEffort('HIGH')).toBe('high');
    expect(normalizeThinkingEffort('XHIGH')).toBe('xhigh');
    expect(normalizeThinkingEffort('max')).toBe('xhigh');
    expect(normalizeThinkingEffort('MAX')).toBe('xhigh');
    expect(normalizeThinkingEffort('EXTRA_HIGH')).toBe('xhigh');
    expect(normalizeThinkingEffort('extra_high')).toBe('xhigh');
    expect(normalizeThinkingEffort('extra-high')).toBe('xhigh');
    expect(normalizeThinkingEffort('extrahigh')).toBe('xhigh');
    expect(normalizeThinkingEffort('unknown')).toBeNull();
    expect(normalizeThinkingEffort(null)).toBeNull();

    expect(mapBudgetTokensToThinkingLevel(1024)).toBe('LOW');
    expect(mapBudgetTokensToThinkingLevel(2048)).toBe('LOW');
    expect(mapBudgetTokensToThinkingLevel(2049)).toBe('MEDIUM');
    expect(mapBudgetTokensToThinkingLevel(8192)).toBe('MEDIUM');
    expect(mapBudgetTokensToThinkingLevel(12288)).toBe('MEDIUM');
    expect(mapBudgetTokensToThinkingLevel(12289)).toBe('HIGH');
    expect(mapBudgetTokensToThinkingLevel(24576)).toBe('HIGH');
    expect(mapBudgetTokensToThinkingLevel(28672)).toBe('HIGH');
    expect(mapBudgetTokensToThinkingLevel(28673)).toBe('XHIGH');
    expect(mapBudgetTokensToThinkingLevel(32768)).toBe('XHIGH');

    expect(applyThinkingConfig({}, 'low').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'LOW',
    });
    expect(applyThinkingConfig({}, 'medium').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'MEDIUM',
    });
    expect(applyThinkingConfig({}, 'high').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'HIGH',
    });
    expect(applyThinkingConfig({}, 'xhigh').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'XHIGH',
    });

    const originalThinking = {
      thinkingBudget: 8192,
      thinking_budget: 4096,
      thinking_level: 'LOW',
      customFlag: true,
    };
    const genCfg: Record<string, unknown> = { thinkingConfig: originalThinking };
    applyThinkingConfig(genCfg, 'xhigh');

    expect(genCfg.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'XHIGH',
      customFlag: true,
    });
    expect(originalThinking.thinkingBudget).toBe(8192);
    expect(genCfg.thinkingConfig).not.toBe(originalThinking);

    const levelCfg = {
      maxOutputTokens: 4096,
      thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' },
    };
    expect(ensureMaxOutputTokensForThinking(levelCfg)).toBe(levelCfg);
  });

  it('falls back legacy xhigh effortLevel to medium and normalizes legacy updates back to medium', async () => {
    const kv = new Map<string, string>([
      [
        'runtime_config',
        JSON.stringify({
          effortLevel: 'xhigh',
          effortModelMappings: {
            low: { a: 'b-low' },
            medium: { a: 'b-medium' },
            high: { a: 'b-high' },
            xhigh: { a: 'b-xhigh' },
          },
        }),
      ],
    ]);
    const mockEnv = {
      CONFIG_KV: {
        get: async (k: string) => kv.get(k) ?? null,
        put: async (k: string, v: string) => {
          kv.set(k, v);
        },
        delete: async (k: string) => {
          kv.delete(k);
        },
      } as unknown as KVNamespace,
    };

    const cfg = await configManager.getConfig(mockEnv);
    expect(cfg.effortLevel).toBe('medium');
    expect(Object.keys(cfg.effortModelMappings).sort()).toEqual(['high', 'low', 'medium']);
    expect((cfg.effortModelMappings as Record<string, unknown>).xhigh).toBeUndefined();
    expect(cfg.modelMappings).toEqual(cfg.effortModelMappings.medium);

    const updated = await configManager.updateConfig(mockEnv, {
      effortLevel: 'xhigh' as any,
    });
    expect(updated.effortLevel).toBe('medium');
    expect(updated.modelMappings).toEqual(updated.effortModelMappings.medium);

    const storedKv = JSON.parse(kv.get('runtime_config') || '{}');
    expect(storedKv.effortLevel).toBe('medium');
  });

  it('parses upstream servers from string and array and defaults type to direct', () => {
    const servers = parseUpstreamServers(
      'https://node1.example.com#weight=3&name=Node1&models=claude-sonnet-4-5&keys=k1|k2'
    );
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      url: 'https://node1.example.com',
      weight: 3,
      name: 'Node1',
      type: 'direct',
      allowedModels: ['claude-sonnet-4-5'],
      apiKeys: ['k1', 'k2'],
      enabled: true,
    });
  });

  it('parses upstream server type proxy and direct from both URL hash and object input', () => {
    const fromUrl = parseUpstreamServers(
      'https://gemini-proxy.example.com#weight=2&name=GemProxy&type=proxy,https://direct.example.com#type=direct'
    );
    expect(fromUrl).toHaveLength(2);
    expect(fromUrl[0].type).toBe('proxy');
    expect(fromUrl[1].type).toBe('direct');

    const fromArray = parseUpstreamServers([
      { url: 'https://p1.example.com', weight: 1, enabled: true, type: 'proxy' },
      { url: 'https://p2.example.com#type=proxy', weight: 1, enabled: true },
      { url: 'https://d1.example.com', weight: 1, enabled: true, type: 'direct' },
    ]);
    expect(fromArray[0].type).toBe('proxy');
    expect(fromArray[1].type).toBe('proxy');
    expect(fromArray[2].type).toBe('direct');
  });

  it('loads defaults from env, persists updates to KV, and falls back gracefully on corrupt KV JSON', async () => {
    const store = new Map<string, string>();
    const mockKv = {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string) => {
        store.set(k, v);
      },
      delete: async (k: string) => {
        store.delete(k);
      },
    } as unknown as KVNamespace;

    const env = {
      GEMINI_BASE_URL: 'https://api.example.com',
      EFFORT_LEVEL: 'high',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-opus': 'gemini-2.5-pro-high' }),
      CONFIG_KV: mockKv,
    };

    const initial = await configManager.getConfig(env);
    expect(initial.effortLevel).toBe('high');
    expect(initial.modelMappings['claude-opus']).toBe('gemini-2.5-pro-high');

    const updated = await configManager.updateConfig(env, {
      effortLevel: 'low',
      customSystemInstruction: 'Be concise',
    });
    expect(updated.effortLevel).toBe('low');
    expect(updated.customSystemInstruction).toBe('Be concise');
    expect(store.has('runtime_config')).toBe(true);

    // Corrupt KV payload resilience
    store.set('runtime_config', '{corrupt-json');
    configManager.resetMemoryCache();
    const recovered = await configManager.getConfig(env);
    expect(recovered.effortLevel).toBe('high');
  });

  it('persists and loads customWebApps and discoverApps in config', async () => {
    const store = new Map<string, string>();
    const mockKv = {
      get: async (key: string) => store.get(key) || null,
      put: async (key: string, val: string) => {
        store.set(key, val);
      },
      delete: async (key: string) => {
        store.delete(key);
      },
    } as unknown as KVNamespace;

    const env = { CONFIG_KV: mockKv };
    const customWebApps = [
      { id: 'app_1', name: 'Chat App', url: 'https://example.com', createdAt: 1700000000000 },
    ];
    const discoverApps = [
      {
        id: 'playground',
        type: 'builtin' as const,
        name: '演练',
        icon: 'Play',
        color: 'from-orange-500 to-amber-600',
        enabled: true,
        order: 0,
      },
    ];

    await configManager.updateConfig(env, { customWebApps, discoverApps });
    const loaded = await configManager.getConfig(env);
    expect(loaded.customWebApps).toEqual(customWebApps);
    expect(loaded.discoverApps).toEqual(discoverApps);
  });

  it('resolves baseline defaults directly from config/defaultConfig.json when env and KV are empty', async () => {
    const cfg = await configManager.getConfig(undefined);
    expect(cfg.logLevel).toBe(defaultConfigJson.logLevel);
    expect(cfg.effortLevel).toBe(defaultConfigJson.effortLevel);
    expect(cfg.timeZone).toBe(defaultConfigJson.timeZone);
    expect(cfg.upstreamTimeoutMs).toBe(defaultConfigJson.upstreamTimeoutMs);
    expect(cfg.enableTransactionLogs).toBe(defaultConfigJson.enableTransactionLogs);
    expect(cfg.logRetentionDays).toBe(defaultConfigJson.logRetentionDays);
    expect(cfg.stripSystemFingerprints).toBe(defaultConfigJson.stripSystemFingerprints);
    expect(cfg.ignoredTools).toEqual(defaultConfigJson.ignoredTools);
    expect(cfg.upstreamServers).toEqual(defaultConfigJson.upstreamServers);
    expect(cfg.discoverApps).toEqual(defaultConfigJson.discoverApps);
    expect(cfg.customWebApps).toEqual(defaultConfigJson.customWebApps);
    expect(cfg.playgroundModels).toEqual(defaultConfigJson.playgroundModels);
    expect(cfg.geminiModelsThinkingTiersOnly).toBe(true);
    expect(cfg.geminiModelsThinkingTiersOnly).toBe(defaultConfigJson.geminiModelsThinkingTiersOnly);
    expect(cfg.stripGeminiLabels).toBe(true);
    expect(cfg.stripGeminiLabels).toBe(defaultConfigJson.stripGeminiLabels);

    configManager.resetMemoryCache();
    const envDisabledCfg = await configManager.getConfig({
      GEMINI_MODELS_THINKING_TIERS_ONLY: 'false',
      STRIP_GEMINI_LABELS: 'false',
    });
    expect(envDisabledCfg.geminiModelsThinkingTiersOnly).toBe(false);
    expect(envDisabledCfg.stripGeminiLabels).toBe(false);

    const mockStore = new Map<string, string>();
    const kvEnv: Env = {
      STRIP_GEMINI_LABELS: 'true',
      CONFIG_KV: {
        get: async (key: string) => mockStore.get(key) ?? null,
        put: async (key: string, value: string) => {
          mockStore.set(key, value);
        },
        delete: async (key: string) => {
          mockStore.delete(key);
        },
      } as unknown as KVNamespace,
    };
    configManager.resetMemoryCache();
    const kvUpdated = await configManager.updateConfig(kvEnv, { stripGeminiLabels: false });
    expect(kvUpdated.stripGeminiLabels).toBe(false);
    const kvReset = await configManager.updateConfig(kvEnv, {}, { resetToEnv: true });
    expect(kvReset.stripGeminiLabels).toBe(true);
  });

  it('coalesces concurrent getConfig calls onto a single in-flight KV read on cold start', async () => {
    let kvGetCount = 0;
    const mockKv = {
      get: async () => {
        kvGetCount += 1;
        await new Promise((r) => setTimeout(r, 20));
        return JSON.stringify({ effortLevel: 'high' });
      },
      put: async () => {},
      delete: async () => {},
    } as unknown as KVNamespace;

    const env = { CONFIG_KV: mockKv };
    configManager.resetMemoryCache();

    const [c1, c2, c3] = await Promise.all([
      configManager.getConfig(env),
      configManager.getConfig(env),
      configManager.getConfig(env),
    ]);

    expect(kvGetCount).toBe(1);
    expect(c1.effortLevel).toBe('high');
    expect(c2.effortLevel).toBe('high');
    expect(c3.effortLevel).toBe('high');
  });

  it('normalizes passthrough server type from array config and URL hash fragment', async () => {
    const parsed = parseUpstreamServers(
      'https://claude-raw.example.com#type=passthrough&weight=3&name=RawClaude,https://gem.example.com#type=proxy'
    );
    expect(parsed).toHaveLength(2);
    expect(parsed[0].type).toBe('passthrough');
    expect(parsed[0].weight).toBe(3);
    expect(parsed[0].name).toBe('RawClaude');
    expect(parsed[1].type).toBe('proxy');
  });

  it('expands only upstream-matched thinking-capable preset models according to their supported tiers, keeps matched non-thinking/suffixed entries single, and omits unmatched aliases', () => {
    expect(THINKING_TIER_DESCRIPTORS.map((d) => d.suffix)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ]);

    expect(
      resolveModelSupportedThinkingTiers({
        supportedThinkingLevels: ['MINIMAL', 'LOW', 'HIGH', 'EXTRA_HIGH'],
      }).map((t) => t.suffix)
    ).toEqual(['low', 'high', 'xhigh']);

    expect(
      resolveModelSupportedThinkingTiers({
        thinking: { levels: ['medium', 'extra-high'] },
      }).map((t) => t.suffix)
    ).toEqual(['medium', 'xhigh']);

    expect(resolveModelSupportedThinkingTiers({ supportedThinkingLevels: ['MINIMAL'] })).toEqual(
      []
    );
    expect(resolveModelSupportedThinkingTiers({ thinking: true }).map((t) => t.suffix)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ]);
    expect(resolveModelSupportedThinkingTiers({ thinking: false })).toEqual([]);

    const upstreamPayload = {
      models: [
        {
          // Explicit supportedThinkingLevels subset (ignores MINIMAL, keeps low & high)
          name: 'models/gemini-pro',
          version: '002',
          displayName: 'Gemini Pro',
          inputTokenLimit: 2000000,
          outputTokenLimit: 32768,
          supportedGenerationMethods: ['generateContent'],
          thinking: true,
          supportedThinkingLevels: ['MINIMAL', 'LOW', 'HIGH'],
        },
        {
          // thinking: true without explicit array -> expands all 4 tiers
          name: 'models/gemini-flash',
          version: '001',
          displayName: 'Gemini Flash',
          inputTokenLimit: 1048576,
          outputTokenLimit: 65536,
          supportedGenerationMethods: ['generateContent', 'countTokens'],
          thinking: true,
        },
        {
          // Matched upstream ending in -latest -> must be excluded when expansion is enabled
          name: 'models/gemini-pro-latest',
          version: '002',
          displayName: 'Gemini Pro Latest',
          inputTokenLimit: 2000000,
          outputTokenLimit: 32768,
          supportedGenerationMethods: ['generateContent'],
          thinking: true,
        },
        {
          // Matched upstream without thinking support -> stays single entry
          name: 'models/gemini-flash-lite',
          version: '001',
          displayName: 'Gemini Flash Lite',
          inputTokenLimit: 1048576,
          outputTokenLimit: 8192,
          supportedGenerationMethods: ['generateContent'],
          thinking: false,
        },
        {
          // Explicit empty intersection -> stays single entry
          name: 'models/gemini-minimal-only',
          displayName: 'Minimal Only',
          supportedThinkingLevels: ['MINIMAL'],
        },
        {
          // Explicitly suffixed model present in upstream -> stays single entry
          name: 'models/gemini-custom-xhigh',
          displayName: 'Gemini Custom XHigh',
          inputTokenLimit: 1048576,
          thinking: true,
        },
      ],
      nextPageToken: 'page-token-2',
    };

    const expanded = expandGeminiModelsWithThinkingTiers(upstreamPayload, [
      'models/gemini-pro',
      'models/gemini-pro-latest',
      'GEMINI-FLASH-LATEST',
      'gemini-flash',
      'GEMINI-FLASH',
      'gemini-flash-lite',
      'gemini-minimal-only',
      'gemini-unmatched-alias',
      'gemini-custom-xhigh',
    ]);

    expect(expanded.changed).toBe(true);
    const data = expanded.data as {
      models: Array<Record<string, unknown>>;
      nextPageToken?: string;
    };
    expect(data.nextPageToken).toBeUndefined();
    expect('nextPageToken' in data).toBe(false);
    expect(data.models.map((m) => m.name)).toEqual([
      'models/gemini-pro-low',
      'models/gemini-pro-high',
      'models/gemini-flash-low',
      'models/gemini-flash-medium',
      'models/gemini-flash-high',
      'models/gemini-flash-xhigh',
      'models/gemini-flash-lite',
      'models/gemini-minimal-only',
      'models/gemini-custom-xhigh',
    ]);

    // Explicit supported tier expansion inherits upstream metadata & displayName
    expect(data.models[0]).toEqual({
      name: 'models/gemini-pro-low',
      version: '002',
      displayName: 'Gemini Pro (Low)',
      inputTokenLimit: 2000000,
      outputTokenLimit: 32768,
      supportedGenerationMethods: ['generateContent'],
      thinking: true,
      supportedThinkingLevels: ['MINIMAL', 'LOW', 'HIGH'],
    });
    expect(data.models[1]).toMatchObject({
      name: 'models/gemini-pro-high',
      displayName: 'Gemini Pro (High)',
    });

    // thinking: true without array expands all 4 tiers
    expect(data.models[5]).toMatchObject({
      name: 'models/gemini-flash-xhigh',
      displayName: 'Gemini Flash (XHigh)',
    });

    // Matched non-thinking model stays single entry with upstream metadata
    expect(data.models[6]).toEqual({
      name: 'models/gemini-flash-lite',
      version: '001',
      displayName: 'Gemini Flash Lite',
      inputTokenLimit: 1048576,
      outputTokenLimit: 8192,
      supportedGenerationMethods: ['generateContent'],
      thinking: false,
    });

    // Empty supported-tier intersection stays single entry
    expect(data.models[7]).toEqual({
      name: 'models/gemini-minimal-only',
      displayName: 'Minimal Only',
      supportedThinkingLevels: ['MINIMAL'],
    });

    // Explicitly suffixed matched preset emits once without double-suffixing
    expect(data.models[8]).toEqual({
      name: 'models/gemini-custom-xhigh',
      displayName: 'Gemini Custom XHigh',
      inputTokenLimit: 1048576,
      thinking: true,
    });

    // All -latest presets still return changed: true with empty models array and strip nextPageToken
    const allLatestExpanded = expandGeminiModelsWithThinkingTiers(upstreamPayload, [
      'gemini-pro-latest',
      'GEMINI-FLASH-LATEST',
    ]);
    expect(allLatestExpanded.changed).toBe(true);
    const allLatestData = allLatestExpanded.data as {
      models: Array<Record<string, unknown>>;
      nextPageToken?: string;
    };
    expect(allLatestData.nextPageToken).toBeUndefined();
    expect('nextPageToken' in allLatestData).toBe(false);
    expect(allLatestData.models).toEqual([]);

    // Zero-overlap upstream and empty upstream omit unmatched aliases, return empty models array, and strip nextPageToken
    for (const edgePayload of [
      { models: [{ name: 'models/gemini-2.5-pro', thinking: true }], nextPageToken: 'p2' },
      { models: [] },
    ]) {
      const edgeExpanded = expandGeminiModelsWithThinkingTiers(edgePayload, ['gemini-pro']);
      expect(edgeExpanded.changed).toBe(true);
      const edgeData = edgeExpanded.data as {
        models: Array<Record<string, unknown>>;
        nextPageToken?: string;
      };
      expect(edgeData.nextPageToken).toBeUndefined();
      expect('nextPageToken' in edgeData).toBe(false);
      expect(edgeData.models).toEqual([]);
    }

    // Guard cases return rawBody unchanged
    expect(expandGeminiModelsWithThinkingTiers(upstreamPayload, [])).toEqual({
      data: upstreamPayload,
      changed: false,
    });
    expect(expandGeminiModelsWithThinkingTiers(upstreamPayload, ['   ', ''])).toEqual({
      data: upstreamPayload,
      changed: false,
    });
    expect(expandGeminiModelsWithThinkingTiers(['not-an-object'], ['gemini-pro-latest'])).toEqual({
      data: ['not-an-object'],
      changed: false,
    });
    expect(expandGeminiModelsWithThinkingTiers(null, ['gemini-pro-latest'])).toEqual({
      data: null,
      changed: false,
    });
    expect(expandGeminiModelsWithThinkingTiers({ error: 'bad' }, ['gemini-pro-latest'])).toEqual({
      data: { error: 'bad' },
      changed: false,
    });
  });
});
