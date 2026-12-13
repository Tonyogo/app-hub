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

function normalizeGeminiModelIdLower(rawName: string): string {
  return rawName
    .trim()
    .replace(/^models\//i, '')
    .toLowerCase();
}

/**
 * Expands matching preset models in a Gemini GET /v1beta/models response into
 * `[original, -low, -medium, -high, -xhigh]` variants while preserving metadata and order.
 */
export function expandGeminiModelsWithThinkingTiers(
  rawBody: unknown,
  presetModels?: readonly string[]
): { data: unknown; changed: boolean } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { data: rawBody, changed: false };
  }

  const bodyObj = rawBody as Record<string, unknown>;
  if (!Array.isArray(bodyObj.models) || !Array.isArray(presetModels) || presetModels.length === 0) {
    return { data: rawBody, changed: false };
  }

  const presetSet = new Set<string>();
  for (const item of presetModels) {
    if (typeof item !== 'string') continue;
    const normalized = normalizeGeminiModelIdLower(item);
    if (normalized) {
      presetSet.add(normalized);
    }
  }
  if (presetSet.size === 0) {
    return { data: rawBody, changed: false };
  }

  const existingNames = new Set<string>();
  for (const entry of bodyObj.models) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rawName = (entry as Record<string, unknown>).name;
    if (typeof rawName === 'string') {
      const normalized = normalizeGeminiModelIdLower(rawName);
      if (normalized) {
        existingNames.add(normalized);
      }
    }
  }

  const expandedModels: unknown[] = [];
  let changed = false;

  for (const entry of bodyObj.models) {
    expandedModels.push(entry);

    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }

    const rec = entry as Record<string, unknown>;
    const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!rawName) {
      continue;
    }

    const prefixMatch = rawName.match(/^(models\/)/i);
    const prefix = prefixMatch ? prefixMatch[1] : '';
    const bareName = prefix ? rawName.slice(prefix.length) : rawName;
    const bareLower = bareName.toLowerCase();

    if (!bareName || !presetSet.has(bareLower)) {
      continue;
    }

    if (parseModelEffortSuffix(bareName).effortLevel !== null) {
      continue;
    }

    const baseDisplayName = typeof rec.displayName === 'string' ? rec.displayName.trim() : '';

    for (const tier of THINKING_TIER_DESCRIPTORS) {
      const suffixedBare = `${bareName}-${tier.suffix}`;
      const suffixedBareLower = suffixedBare.toLowerCase();
      if (existingNames.has(suffixedBareLower)) {
        continue;
      }

      existingNames.add(suffixedBareLower);
      const expandedItem: Record<string, unknown> = {
        ...rec,
        name: `${prefix}${suffixedBare}`,
        ...(baseDisplayName ? { displayName: `${baseDisplayName} (${tier.displayLabel})` } : {}),
      };
      expandedModels.push(expandedItem);
      changed = true;
    }
  }

  if (!changed) {
    return { data: rawBody, changed: false };
  }

  return {
    data: {
      ...bodyObj,
      models: expandedModels,
    },
    changed: true,
  };
}
