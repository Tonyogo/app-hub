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
  generationConfig: Record<string, any> = {}
): Record<string, any> {
  const existing = generationConfig.thinkingConfig || {};
  generationConfig.thinkingConfig = {
    ...existing,
    includeThoughts: true,
    thinkingBudget: 24576,
  };
  return generationConfig;
}
