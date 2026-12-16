import defaultConfigJson from '../../config/defaultConfig.json';
import {
  CustomWebAppConfig,
  DefaultConfigFile,
  DiscoverAppConfig,
  EffortLevel,
  EffortModelMappings,
  Env,
  ModelMappingsConfig,
  RevisionAwareKVNamespace,
  RuntimeConfig,
  UpstreamServerConfig,
  UpstreamServerType,
} from '../types';

export const defaultFileConfig: DefaultConfigFile =
  defaultConfigJson as unknown as DefaultConfigFile;
export const DEFAULT_CONFIG = defaultConfigJson;

export const VALID_EFFORT_LEVELS: EffortLevel[] = ['low', 'medium', 'high'];

export const DEFAULT_IGNORED_TOOLS: string[] = [...(defaultFileConfig.ignoredTools || [])];

export function normalizeEffortLevel(
  raw?: unknown,
  fallback: EffortLevel = (defaultFileConfig.effortLevel as EffortLevel) || 'medium'
): EffortLevel {
  const normalized = String(raw || '')
    .trim()
    .toLowerCase();
  if (normalized === 'low' || normalized === 'medium' || normalized === 'high') {
    return normalized as EffortLevel;
  }
  return fallback;
}

export function sanitizeModelList(raw?: unknown): string[] | undefined {
  if (!raw) return undefined;
  if (Array.isArray(raw)) {
    const list = raw.map((s: unknown) => String(s).trim()).filter(Boolean);
    return list.length > 0 ? list : undefined;
  }
  if (typeof raw === 'string') {
    const list = raw
      .split(/[,|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return list.length > 0 ? list : undefined;
  }
  return undefined;
}

export function sanitizeApiKeys(raw?: unknown): string[] | undefined {
  if (!raw) return undefined;
  if (Array.isArray(raw)) {
    const list = raw.map((s: unknown) => String(s).trim()).filter(Boolean);
    return list.length > 0 ? list : undefined;
  }
  if (typeof raw === 'string') {
    const list = raw
      .split(/[,|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return list.length > 0 ? list : undefined;
  }
  return undefined;
}

export function normalizeUpstreamServerType(raw?: unknown): UpstreamServerType {
  const val = String(raw || '')
    .trim()
    .toLowerCase();
  if (val === 'proxy') return 'proxy';
  if (val === 'passthrough') return 'passthrough';
  return 'direct';
}

export function parseUpstreamServers(raw?: unknown): UpstreamServerConfig[] {
  const fallbackList: UpstreamServerConfig[] = [
    {
      url: 'https://generativelanguage.googleapis.com',
      weight: 1,
      enabled: true,
      name: 'Official Gemini API',
      type: 'direct',
    },
  ];
  const defaultFallback: UpstreamServerConfig[] = (
    Array.isArray(defaultFileConfig.upstreamServers) && defaultFileConfig.upstreamServers.length > 0
      ? defaultFileConfig.upstreamServers
      : fallbackList
  ).map((s: UpstreamServerConfig) => ({
    url: String(s.url || 'https://generativelanguage.googleapis.com'),
    weight: Number(s.weight) || 1,
    enabled: s.enabled !== false,
    ...(s.name ? { name: String(s.name) } : {}),
    type: normalizeUpstreamServerType(s.type),
    ...(Array.isArray(s.allowedModels) ? { allowedModels: [...s.allowedModels] } : {}),
    ...(Array.isArray(s.apiKeys) ? { apiKeys: [...s.apiKeys] } : {}),
  }));

  if (!raw) return defaultFallback;

  // 1. Array input
  if (Array.isArray(raw)) {
    const list = raw
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        let url = String(item.url || '').trim();
        let paramPart = '';
        const hashIdx = url.indexOf('#');
        if (hashIdx !== -1) {
          paramPart = url.slice(hashIdx + 1).trim();
          url = url.slice(0, hashIdx).trim();
        }
        url = url.replace(/\/+$/, '');
        if (!url) url = 'https://generativelanguage.googleapis.com';
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

        let weight = parseInt(String(item.weight), 10);
        if (isNaN(weight) || weight < 1) weight = 1;
        if (weight > 1000) weight = 1000;

        const enabled = item.enabled !== false;
        let name = item.name ? String(item.name).trim() : undefined;
        let allowedModels = sanitizeModelList(item.allowedModels);
        let apiKeys = sanitizeApiKeys(item.apiKeys || item.keys);
        let serverType: UpstreamServerType = normalizeUpstreamServerType(item.type);

        if (paramPart) {
          const params = new URLSearchParams(paramPart);
          const wStr = params.get('weight') || params.get('percent');
          if (wStr !== null) {
            const w = parseInt(wStr, 10);
            if (!isNaN(w)) weight = Math.max(1, Math.min(1000, w));
          }
          if (params.has('disabled') || params.get('enabled') === 'false') {
            // keep false
          }
          const nameParam = params.get('name');
          if (nameParam) name = decodeURIComponent(nameParam);
          const modelsParam = params.get('models') || params.get('allowedModels');
          if (modelsParam !== null) allowedModels = sanitizeModelList(modelsParam);
          const keysParam = params.get('keys') || params.get('apiKeys');
          if (keysParam !== null) apiKeys = sanitizeApiKeys(keysParam);
          if (params.has('type')) {
            serverType = normalizeUpstreamServerType(params.get('type'));
          }
        }

        const res: UpstreamServerConfig = {
          url,
          weight,
          enabled,
          type: serverType,
        };
        if (name) res.name = name;
        if (allowedModels) res.allowedModels = allowedModels;
        if (apiKeys) res.apiKeys = apiKeys;
        return res;
      })
      .filter(Boolean) as UpstreamServerConfig[];

    return list.length > 0 ? list : defaultFallback;
  }

  // 2. String input
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return defaultFallback;

    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parseUpstreamServers(parsed);
        }
      } catch {
        // Fall back to comma-separated
      }
    }

    const segments = trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const list = segments
      .map((seg) => {
        const hashIdx = seg.indexOf('#');
        let basePart = hashIdx !== -1 ? seg.slice(0, hashIdx).trim() : seg;
        const paramPart = hashIdx !== -1 ? seg.slice(hashIdx + 1).trim() : '';

        basePart = basePart.replace(/\/+$/, '');
        if (!basePart) basePart = 'https://generativelanguage.googleapis.com';
        if (!/^https?:\/\//i.test(basePart)) basePart = `https://${basePart}`;

        let weight = 1;
        let enabled = true;
        let name: string | undefined = undefined;
        let allowedModels: string[] | undefined = undefined;
        let apiKeys: string[] | undefined = undefined;
        let serverType: UpstreamServerType = 'direct';

        if (paramPart) {
          const params = new URLSearchParams(paramPart);
          const wStr = params.get('weight') || params.get('percent');
          if (wStr !== null) {
            const w = parseInt(wStr, 10);
            if (!isNaN(w)) weight = Math.max(1, Math.min(1000, w));
          }
          if (params.has('disabled') || params.get('enabled') === 'false') {
            enabled = false;
          }
          const nameParam = params.get('name');
          if (nameParam) name = decodeURIComponent(nameParam);
          const modelsParam = params.get('models') || params.get('allowedModels');
          if (modelsParam !== null) allowedModels = sanitizeModelList(modelsParam);
          const keysParam = params.get('keys') || params.get('apiKeys');
          if (keysParam !== null) apiKeys = sanitizeApiKeys(keysParam);
          if (params.has('type')) {
            serverType = normalizeUpstreamServerType(params.get('type'));
          }
        }

        const res: UpstreamServerConfig = {
          url: basePart,
          weight,
          enabled,
          type: serverType,
        };
        if (name) res.name = name;
        if (allowedModels) res.allowedModels = allowedModels;
        if (apiKeys) res.apiKeys = apiKeys;
        return res;
      })
      .filter(Boolean) as UpstreamServerConfig[];

    return list.length > 0 ? list : defaultFallback;
  }

  return defaultFallback;
}

export function normalizeEffortModelMappings(
  raw: unknown,
  fallbackMappings: ModelMappingsConfig = {},
  baseEffortMappings?: EffortModelMappings
): EffortModelMappings {
  const result: Record<EffortLevel, ModelMappingsConfig> = {
    low: {},
    medium: {},
    high: {},
  };
  const rawObj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : undefined;

  for (const lvl of VALID_EFFORT_LEVELS) {
    if (
      rawObj &&
      rawObj[lvl] !== undefined &&
      typeof rawObj[lvl] === 'object' &&
      rawObj[lvl] !== null &&
      !Array.isArray(rawObj[lvl])
    ) {
      result[lvl] = { ...(rawObj[lvl] as ModelMappingsConfig) };
    } else if (
      baseEffortMappings &&
      baseEffortMappings[lvl] !== undefined &&
      typeof baseEffortMappings[lvl] === 'object' &&
      baseEffortMappings[lvl] !== null
    ) {
      result[lvl] = { ...baseEffortMappings[lvl] };
    } else {
      result[lvl] = { ...fallbackMappings };
    }
  }
  return result;
}

function parseListEnv(
  envVal: string | undefined,
  defaultVal: string[],
  allowComma: boolean = false
): string[] {
  if (!envVal) return defaultVal;
  try {
    const parsed = JSON.parse(envVal);
    if (Array.isArray(parsed)) {
      return parsed.map((s: any) => String(s).trim()).filter(Boolean);
    }
  } catch {
    if (allowComma && envVal.includes(',')) {
      return envVal
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return envVal
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return defaultVal;
}

export class ConfigManager {
  private static readonly KV_KEY = 'runtime_config';
  private static readonly CACHE_TTL_MS = 5000;

  private memoryCache: RuntimeConfig | null = null;
  private cacheTimestamp: number = 0;
  private inMemoryOverrides: Partial<RuntimeConfig> = {};
  private inFlightConfig: Promise<RuntimeConfig> | null = null;
  private lastConfigRevision: number | null = null;
  private lastKvRef: unknown = null;

  public resetMemoryCache(): void {
    this.memoryCache = null;
    this.cacheTimestamp = 0;
    this.inMemoryOverrides = {};
    this.inFlightConfig = null;
    this.lastConfigRevision = null;
    this.lastKvRef = null;
  }

  public async getConfig(env?: Env): Promise<RuntimeConfig> {
    const now = Date.now();
    const kvMatches = !env?.CONFIG_KV || this.lastKvRef === env.CONFIG_KV;

    if (this.memoryCache && kvMatches && now - this.cacheTimestamp < ConfigManager.CACHE_TTL_MS) {
      return this.memoryCache;
    }

    if (this.memoryCache && kvMatches && env?.CONFIG_KV) {
      const revKv = env.CONFIG_KV as RevisionAwareKVNamespace;
      if (typeof revKv.getRevision === 'function' && this.lastConfigRevision !== null) {
        try {
          const currentRev = await revKv.getRevision(ConfigManager.KV_KEY);
          if (currentRev !== null && currentRev === this.lastConfigRevision) {
            this.cacheTimestamp = now;
            return this.memoryCache;
          }
        } catch {
          // Proceed to reload config on revision check failure
        }
      }
    }

    if (this.inFlightConfig) {
      return this.inFlightConfig;
    }

    this.inFlightConfig = this.loadConfig(env);
    try {
      return await this.inFlightConfig;
    } finally {
      this.inFlightConfig = null;
    }
  }

  private async loadConfig(env?: Env): Promise<RuntimeConfig> {
    const now = Date.now();
    let overrides: Partial<RuntimeConfig> = {};

    if (env?.CONFIG_KV) {
      this.lastKvRef = env.CONFIG_KV;
      const revKv = env.CONFIG_KV as RevisionAwareKVNamespace;
      if (typeof revKv.getRevision === 'function') {
        try {
          this.lastConfigRevision = await revKv.getRevision(ConfigManager.KV_KEY);
        } catch {
          this.lastConfigRevision = null;
        }
      } else {
        this.lastConfigRevision = null;
      }

      try {
        const raw = await env.CONFIG_KV.get(ConfigManager.KV_KEY);
        if (raw) {
          overrides = JSON.parse(raw);
        }
      } catch (err) {
        // Fall back gracefully on corrupt KV JSON
        console.warn('Failed to parse KV runtime_config, falling back to defaults:', err);
        overrides = {};
      }
    } else {
      this.lastKvRef = null;
      this.lastConfigRevision = null;
      overrides = this.inMemoryOverrides;
    }

    // Baseline from defaultConfig.json & env
    let parsedModelMappings: ModelMappingsConfig = {
      ...((defaultConfigJson.modelMappings as ModelMappingsConfig) || {}),
    };
    if (env?.MODEL_MAPPINGS) {
      try {
        parsedModelMappings = JSON.parse(env.MODEL_MAPPINGS);
      } catch {
        parsedModelMappings = {
          ...((defaultConfigJson.modelMappings as ModelMappingsConfig) || {}),
        };
      }
    }

    const defaultEffort = normalizeEffortLevel(defaultConfigJson.effortLevel, 'medium');
    const effortLevel = normalizeEffortLevel(
      overrides.effortLevel ?? env?.EFFORT_LEVEL,
      defaultEffort
    );

    const baseEffortModelMappings = normalizeEffortModelMappings(
      env?.MODEL_MAPPINGS ? undefined : defaultConfigJson.effortModelMappings,
      parsedModelMappings
    );

    const effortModelMappings = normalizeEffortModelMappings(
      overrides.effortModelMappings,
      parsedModelMappings,
      baseEffortModelMappings
    );

    let activeModelMappings: ModelMappingsConfig;
    if (overrides.modelMappings !== undefined) {
      activeModelMappings = overrides.modelMappings;
    } else {
      activeModelMappings = effortModelMappings[effortLevel];
    }

    const upstreamServers =
      overrides.upstreamServers !== undefined
        ? parseUpstreamServers(overrides.upstreamServers)
        : parseUpstreamServers(env?.GEMINI_BASE_URL ?? defaultConfigJson.upstreamServers);

    const defaultStripFingerprints =
      defaultConfigJson.stripSystemFingerprints !== undefined
        ? Boolean(defaultConfigJson.stripSystemFingerprints)
        : true;
    const stripSystemFingerprints =
      overrides.stripSystemFingerprints !== undefined
        ? Boolean(overrides.stripSystemFingerprints)
        : env?.STRIP_SYSTEM_FINGERPRINTS !== undefined
          ? env.STRIP_SYSTEM_FINGERPRINTS !== 'false'
          : defaultStripFingerprints;

    const defaultStripGeminiLabels =
      defaultFileConfig.stripGeminiLabels !== undefined
        ? Boolean(defaultFileConfig.stripGeminiLabels)
        : true;
    const stripGeminiLabels =
      overrides.stripGeminiLabels !== undefined
        ? Boolean(overrides.stripGeminiLabels)
        : env?.STRIP_GEMINI_LABELS !== undefined
          ? env.STRIP_GEMINI_LABELS !== 'false'
          : defaultStripGeminiLabels;

    const customSystemInstruction =
      overrides.customSystemInstruction !== undefined
        ? String(overrides.customSystemInstruction)
        : (env?.CUSTOM_SYSTEM_INSTRUCTION ?? (defaultConfigJson.customSystemInstruction || ''));

    const ignoredTools =
      overrides.ignoredTools !== undefined
        ? (overrides.ignoredTools as string[])
        : parseListEnv(env?.IGNORED_TOOLS, [...DEFAULT_IGNORED_TOOLS], true);

    const defaultTimeoutMs = Number(defaultConfigJson.upstreamTimeoutMs) || 180000;
    const upstreamTimeoutMs =
      overrides.upstreamTimeoutMs !== undefined
        ? Number(overrides.upstreamTimeoutMs)
        : parseInt(env?.UPSTREAM_TIMEOUT_MS || String(defaultTimeoutMs), 10);

    const countTokensModel =
      overrides.countTokensModel !== undefined
        ? String(overrides.countTokensModel)
        : (env?.COUNT_TOKENS_MODEL ?? (defaultConfigJson.countTokensModel || ''));

    const timeZone =
      overrides.timeZone !== undefined
        ? String(overrides.timeZone)
        : env?.TIME_ZONE || defaultConfigJson.timeZone || 'Asia/Shanghai';

    const defaultEnableLogs =
      defaultConfigJson.enableTransactionLogs !== undefined
        ? Boolean(defaultConfigJson.enableTransactionLogs)
        : true;
    const enableTransactionLogs =
      overrides.enableTransactionLogs !== undefined
        ? Boolean(overrides.enableTransactionLogs)
        : env?.ENABLE_TRANSACTION_LOGS !== undefined
          ? env.ENABLE_TRANSACTION_LOGS !== 'false'
          : defaultEnableLogs;

    const defaultRetentionDays = Number(defaultConfigJson.logRetentionDays) || 7;
    const parsedRetention =
      overrides.logRetentionDays !== undefined
        ? Number(overrides.logRetentionDays)
        : parseInt(env?.LOG_RETENTION_DAYS || String(defaultRetentionDays), 10);
    const logRetentionDays =
      isNaN(parsedRetention) || parsedRetention < 0 ? defaultRetentionDays : parsedRetention;

    const logLevel = (overrides.logLevel ??
      defaultFileConfig.logLevel ??
      'info') as RuntimeConfig['logLevel'];
    const playgroundModels = Array.isArray(overrides.playgroundModels)
      ? overrides.playgroundModels
      : Array.isArray(defaultFileConfig.playgroundModels)
        ? [...defaultFileConfig.playgroundModels]
        : undefined;

    const defaultGeminiModelsThinkingTiersOnly =
      defaultFileConfig.geminiModelsThinkingTiersOnly !== undefined
        ? Boolean(defaultFileConfig.geminiModelsThinkingTiersOnly)
        : true;
    const geminiModelsThinkingTiersOnly =
      overrides.geminiModelsThinkingTiersOnly !== undefined
        ? Boolean(overrides.geminiModelsThinkingTiersOnly)
        : env?.GEMINI_MODELS_THINKING_TIERS_ONLY !== undefined
          ? env.GEMINI_MODELS_THINKING_TIERS_ONLY !== 'false'
          : defaultGeminiModelsThinkingTiersOnly;

    const customWebApps = Array.isArray(overrides.customWebApps)
      ? overrides.customWebApps
      : Array.isArray(defaultFileConfig.customWebApps)
        ? [...defaultFileConfig.customWebApps]
        : [];

    const discoverApps = Array.isArray(overrides.discoverApps)
      ? overrides.discoverApps
      : Array.isArray(defaultFileConfig.discoverApps)
        ? [...defaultFileConfig.discoverApps]
        : [];

    const resolved: RuntimeConfig = {
      logLevel,
      effortLevel,
      effortModelMappings,
      modelMappings: activeModelMappings,
      upstreamServers,
      stripSystemFingerprints,
      stripGeminiLabels,
      customSystemInstruction,
      ignoredTools,
      upstreamTimeoutMs,
      countTokensModel,
      timeZone,
      enableTransactionLogs,
      logRetentionDays,
      playgroundModels,
      geminiModelsThinkingTiersOnly,
      customWebApps,
      discoverApps,
    };

    this.memoryCache = resolved;
    this.cacheTimestamp = now;
    return resolved;
  }

  public async updateConfig(
    env: Env | undefined,
    partial: Partial<RuntimeConfig>,
    options?: { resetToEnv?: boolean }
  ): Promise<RuntimeConfig> {
    if (options?.resetToEnv) {
      if (env?.CONFIG_KV) {
        await env.CONFIG_KV.delete(ConfigManager.KV_KEY);
      }
      this.resetMemoryCache();
      return this.getConfig(env);
    }

    // Read current overrides
    let currentOverrides: Partial<RuntimeConfig> = {};
    if (env?.CONFIG_KV) {
      try {
        const raw = await env.CONFIG_KV.get(ConfigManager.KV_KEY);
        if (raw) currentOverrides = JSON.parse(raw);
      } catch {
        currentOverrides = {};
      }
    } else {
      currentOverrides = { ...this.inMemoryOverrides };
    }

    const nextOverrides: Partial<RuntimeConfig> = {
      ...currentOverrides,
      ...partial,
    };

    if (partial.effortLevel !== undefined) {
      nextOverrides.effortLevel = normalizeEffortLevel(partial.effortLevel);
    } else if (nextOverrides.effortLevel !== undefined) {
      nextOverrides.effortLevel = normalizeEffortLevel(nextOverrides.effortLevel);
    }

    // If effortLevel changed and modelMappings not explicitly provided, update modelMappings to match new effort
    if (partial.effortLevel && !partial.modelMappings) {
      const currentLevel = nextOverrides.effortLevel || 'medium';
      const currentEffortMappings =
        nextOverrides.effortModelMappings || (await this.getConfig(env)).effortModelMappings;
      if (currentEffortMappings && currentEffortMappings[currentLevel]) {
        nextOverrides.modelMappings = currentEffortMappings[currentLevel];
      }
    }

    // If modelMappings changed, sync to current effort in effortModelMappings
    if (partial.modelMappings) {
      const currentLevel =
        nextOverrides.effortLevel || (await this.getConfig(env)).effortLevel || 'medium';
      const currentEffortMappings = {
        ...((await this.getConfig(env)).effortModelMappings || {
          low: {},
          medium: {},
          high: {},
        }),
        ...(nextOverrides.effortModelMappings || {}),
      };
      currentEffortMappings[currentLevel] = partial.modelMappings;
      nextOverrides.effortModelMappings = currentEffortMappings;
    }

    if (env?.CONFIG_KV) {
      await env.CONFIG_KV.put(ConfigManager.KV_KEY, JSON.stringify(nextOverrides));
    }
    this.inMemoryOverrides = nextOverrides;

    // Invalidate cache and reload
    this.memoryCache = null;
    this.cacheTimestamp = 0;
    this.inFlightConfig = null;
    return this.getConfig(env);
  }
}

export const configManager = new ConfigManager();
