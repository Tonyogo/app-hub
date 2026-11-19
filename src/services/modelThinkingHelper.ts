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
