import type { GeminiThinkingLevel } from '../types';

export type { GeminiThinkingLevel };
export type ThinkingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh';

export interface ModelThinkingInfo {
  baseModel: string;
  isHigh: boolean;
}

export interface ModelEffortInfo {
  baseModel: string;
  effortLevel: ThinkingEffortLevel | null;
  isHigh: boolean;
}

export interface ThinkingTierDescriptor {
  suffix: ThinkingEffortLevel;
  displayLabel: string;
}

export const THINKING_TIER_DESCRIPTORS: readonly ThinkingTierDescriptor[] = [
  { suffix: 'low', displayLabel: 'Low' },
  { suffix: 'medium', displayLabel: 'Medium' },
  { suffix: 'high', displayLabel: 'High' },
  { suffix: 'xhigh', displayLabel: 'XHigh' },
] as const;

export const THINKING_LEVEL_BY_EFFORT: Record<ThinkingEffortLevel, GeminiThinkingLevel> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  xhigh: 'XHIGH',
};

/**
 * Parses a model name and detects whether it has a `-low`, `-medium`, `-high`, or `-xhigh` suffix.
 * Returns the base model name, effort level, and whether thinking level is high.
 */
export function parseModelEffortSuffix(model?: string): ModelEffortInfo {
  const trimmed = String(model || '').trim();
  const match = trimmed.match(/^(.+)-(low|medium|xhigh|high)$/i);
  if (match && match[1].trim().length > 0) {
    const effortLevel = match[2].toLowerCase() as ThinkingEffortLevel;
    return {
      baseModel: match[1].trim(),
      effortLevel,
      isHigh: effortLevel === 'high',
    };
  }
  return {
    baseModel: trimmed,
    effortLevel: null,
    isHigh: false,
  };
}

/**
 * Parses a model name and detects whether it has a thinking suffix.
 * Backward-compatible helper that returns { baseModel, isHigh }.
 */
export function parseModelThinkingSuffix(model?: string): ModelThinkingInfo {
  const info = parseModelEffortSuffix(model);
  return {
    baseModel: info.baseModel,
    isHigh: info.isHigh,
  };
}

/**
 * Resolves the Gemini 3 thinkingLevel enum value for an effort tier.
 */
export function resolveThinkingLevel(effort: ThinkingEffortLevel): GeminiThinkingLevel {
  return THINKING_LEVEL_BY_EFFORT[effort];
}

/**
 * Normalizes an effort string (case-insensitive, mapping Claude 'max' -> 'xhigh').
 */
export function normalizeThinkingEffort(raw?: unknown): ThinkingEffortLevel | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'low' ||
    normalized === 'medium' ||
    normalized === 'high' ||
    normalized === 'xhigh'
  ) {
    return normalized;
  }
  if (normalized === 'max') {
    return 'xhigh';
  }
  return null;
}

/**
 * Maps legacy numeric Claude thinking.budget_tokens into Gemini 3 thinkingLevel buckets.
 */
export function mapBudgetTokensToThinkingLevel(budgetTokens: number): GeminiThinkingLevel {
  if (budgetTokens <= 2048) return 'LOW';
  if (budgetTokens <= 12288) return 'MEDIUM';
  if (budgetTokens <= 28672) return 'HIGH';
  return 'XHIGH';
}

/**
 * Injects Gemini 3 thinkingConfig (`includeThoughts: true`, `thinkingLevel`) into generationConfig
 * while removing mutually exclusive budget or snake_case fields without mutating the input thinkingConfig.
 */
export function applyThinkingConfig(
  generationConfig: Record<string, unknown> = {},
  effortOrLevel: ThinkingEffortLevel | GeminiThinkingLevel = 'high'
): Record<string, unknown> {
  const normalizedEffort = normalizeThinkingEffort(effortOrLevel);
  const thinkingLevel: GeminiThinkingLevel = normalizedEffort
    ? resolveThinkingLevel(normalizedEffort)
    : 'HIGH';

  const existing =
    generationConfig.thinkingConfig &&
    typeof generationConfig.thinkingConfig === 'object' &&
    !Array.isArray(generationConfig.thinkingConfig)
      ? { ...(generationConfig.thinkingConfig as Record<string, unknown>) }
      : {};

  delete existing.thinkingBudget;
  delete existing.thinking_budget;
  delete existing.thinking_level;

  generationConfig.thinkingConfig = {
    ...existing,
    includeThoughts: true,
    thinkingLevel,
  };
  return generationConfig;
}

/**
 * Injects thinkingConfig for high effort level.
 */
export function applyThinkingConfigHigh(
  generationConfig: Record<string, unknown> = {}
): Record<string, unknown> {
  return applyThinkingConfig(generationConfig, 'high');
}

export const MAX_AUTO_EXPANDED_OUTPUT_TOKENS = 65536;

/**
 * Ensures maxOutputTokens is large enough when legacy pass-through thinkingBudget is active.
 * Copy-on-Write: returns the original generationConfig reference unchanged for thinkingLevel configs.
 */
export function ensureMaxOutputTokensForThinking(
  generationConfig: Record<string, unknown>
): Record<string, unknown> {
  const thinkingCfg =
    generationConfig.thinkingConfig &&
    typeof generationConfig.thinkingConfig === 'object' &&
    !Array.isArray(generationConfig.thinkingConfig)
      ? (generationConfig.thinkingConfig as Record<string, unknown>)
      : null;

  const budget =
    typeof thinkingCfg?.thinkingBudget === 'number' && thinkingCfg.thinkingBudget > 0
      ? thinkingCfg.thinkingBudget
      : 0;
  const maxOut =
    typeof generationConfig.maxOutputTokens === 'number' && generationConfig.maxOutputTokens > 0
      ? generationConfig.maxOutputTokens
      : 0;

  if (budget > 0 && maxOut > 0 && maxOut <= budget) {
    const expanded =
      budget < MAX_AUTO_EXPANDED_OUTPUT_TOKENS
        ? Math.min(budget + maxOut, MAX_AUTO_EXPANDED_OUTPUT_TOKENS)
        : budget + maxOut;
    return {
      ...generationConfig,
      maxOutputTokens: expanded,
    };
  }

  return generationConfig;
}

export interface ExpandGeminiModelsOptions {
  resolveMappedTarget?: (alias: string) => string | undefined;
}

export const DEFAULT_SYNTHETIC_GEMINI_MODEL_METADATA: Readonly<Record<string, unknown>> = {
  version: '001',
  inputTokenLimit: 1048576,
  outputTokenLimit: 65536,
  supportedGenerationMethods: ['generateContent', 'countTokens'],
};

function normalizeGeminiModelIdLower(rawName: string): string {
  return rawName
    .trim()
    .replace(/^models\//i, '')
    .toLowerCase();
}

/**
 * Builds a Gemini GET /v1beta/models response strictly from `presetModels` in configured order,
 * expanding unsuffixed aliases into 4 thinking-tier variants (`-low`, `-medium`, `-high`, `-xhigh`),
 * inheriting metadata directly or via `resolveMappedTarget`, and synthesizing standard Gemini defaults
 * otherwise. Strips `nextPageToken` so clients do not fetch raw upstream pages.
 */
export function expandGeminiModelsWithThinkingTiers(
  rawBody: unknown,
  presetModels?: readonly string[],
  options?: ExpandGeminiModelsOptions
): { data: unknown; changed: boolean } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { data: rawBody, changed: false };
  }

  const bodyObj = rawBody as Record<string, unknown>;
  if (!Array.isArray(bodyObj.models) || !Array.isArray(presetModels) || presetModels.length === 0) {
    return { data: rawBody, changed: false };
  }

  const upstreamById = new Map<string, Record<string, unknown>>();
  for (const entry of bodyObj.models) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const rec = entry as Record<string, unknown>;
    const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!rawName) {
      continue;
    }
    const key = normalizeGeminiModelIdLower(rawName);
    if (key && !upstreamById.has(key)) {
      upstreamById.set(key, rec);
    }
  }

  const seenAliases = new Set<string>();
  const emittedNames = new Set<string>();
  const expandedModels: unknown[] = [];

  for (const item of presetModels) {
    if (typeof item !== 'string') continue;
    const bareAlias = item
      .trim()
      .replace(/^models\//i, '')
      .trim();
    if (!bareAlias) continue;

    const bareLower = bareAlias.toLowerCase();
    if (seenAliases.has(bareLower)) {
      continue;
    }
    seenAliases.add(bareLower);

    const directMatch = upstreamById.get(bareLower);
    let mappedMatch: Record<string, unknown> | undefined;
    if (!directMatch && options?.resolveMappedTarget) {
      const mapped = options.resolveMappedTarget(bareAlias);
      if (typeof mapped === 'string' && mapped.trim().length > 0) {
        const mappedClean = mapped
          .trim()
          .replace(/^models\//i, '')
          .trim();
        const mappedBase = parseModelEffortSuffix(mappedClean).baseModel || mappedClean;
        const mappedKey = normalizeGeminiModelIdLower(mappedBase);
        if (mappedKey) {
          mappedMatch = upstreamById.get(mappedKey);
        }
      }
    }

    const template: Record<string, unknown> =
      directMatch ?? mappedMatch ?? DEFAULT_SYNTHETIC_GEMINI_MODEL_METADATA;
    const directDisplayName =
      directMatch && typeof directMatch.displayName === 'string' && directMatch.displayName.trim()
        ? directMatch.displayName.trim()
        : '';
    const baseDisplayName = directDisplayName || bareAlias;

    if (parseModelEffortSuffix(bareAlias).effortLevel !== null) {
      if (!emittedNames.has(bareLower)) {
        emittedNames.add(bareLower);
        expandedModels.push({
          ...template,
          name: `models/${bareAlias}`,
          displayName: baseDisplayName,
        });
      }
      continue;
    }

    for (const tier of THINKING_TIER_DESCRIPTORS) {
      const suffixedBare = `${bareAlias}-${tier.suffix}`;
      const suffixedBareLower = suffixedBare.toLowerCase();
      if (emittedNames.has(suffixedBareLower)) {
        continue;
      }

      emittedNames.add(suffixedBareLower);
      expandedModels.push({
        ...template,
        name: `models/${suffixedBare}`,
        displayName: `${baseDisplayName} (${tier.displayLabel})`,
      });
    }
  }

  if (expandedModels.length === 0) {
    return { data: rawBody, changed: false };
  }

  const { nextPageToken: _omitted, ...restBody } = bodyObj;
  return {
    data: {
      ...restBody,
      models: expandedModels,
    },
    changed: true,
  };
}
