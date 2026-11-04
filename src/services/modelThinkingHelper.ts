export interface ModelThinkingInfo {
  baseModel: string;
  isHigh: boolean;
}

/**
 * Parses a model name and detects whether it has a `-high` suffix.
 * Returns the base model name and whether thinking level is high.
 */
export function parseModelThinkingSuffix(model?: string): ModelThinkingInfo {
  const trimmed = String(model || '').trim();
  if (trimmed.toLowerCase().endsWith('-high')) {
    return {
      baseModel: trimmed.slice(0, -5),
      isHigh: true,
    };
  }
  return {
    baseModel: trimmed,
    isHigh: false,
  };
}

/**
 * Injects thinkingConfig for high effort level.
 */
export function applyThinkingConfigHigh(
  generationConfig: Record<string, unknown> = {},
  budgetTokens: number = 24576
): Record<string, unknown> {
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
