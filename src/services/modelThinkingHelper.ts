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

export const THINKING_BUDGET_BY_EFFORT: Record<ThinkingEffortLevel, number> = {
  low: 1024,
  medium: 8192,
  high: 24576,
  xhigh: 32768,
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
 * Resolves the numeric thinking budget in tokens for an effort level.
 */
export function resolveThinkingBudget(effort: ThinkingEffortLevel): number {
  return THINKING_BUDGET_BY_EFFORT[effort];
}

/**
 * Injects thinkingConfig for the specified effort level or budget tokens into generationConfig.
 */
export function applyThinkingConfig(
  generationConfig: Record<string, unknown> = {},
  effortOrBudget: ThinkingEffortLevel | number = 'high'
): Record<string, unknown> {
  const budgetTokens =
    typeof effortOrBudget === 'number' ? effortOrBudget : resolveThinkingBudget(effortOrBudget);
  const existing = (
    generationConfig.thinkingConfig &&
    typeof generationConfig.thinkingConfig === 'object' &&
    !Array.isArray(generationConfig.thinkingConfig)
      ? generationConfig.thinkingConfig
      : {}
  ) as Record<string, unknown>;
  generationConfig.thinkingConfig = {
    ...existing,
    includeThoughts: true,
    thinkingBudget: budgetTokens,
  };
  return generationConfig;
}

/**
 * Injects thinkingConfig for high effort level.
 */
export function applyThinkingConfigHigh(
  generationConfig: Record<string, unknown> = {},
  budgetTokens: number = 24576
): Record<string, unknown> {
  return applyThinkingConfig(generationConfig, budgetTokens);
}

export const MAX_AUTO_EXPANDED_OUTPUT_TOKENS = 65536;

/**
 * Ensures maxOutputTokens is large enough when thinkingConfig is active so thinking budget does not starve text generation.
 * Copy-on-Write: returns the original generationConfig reference unchanged if no expansion is needed.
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
