/**
 * Unified 4-Tier LLM Latency Classification & Styling Tokens
 *
 * Provides a single source of truth for LLM latency thresholds,
 * semantic badge classes, dot bar indicator colors, and text classes.
 */

export type LlmLatencyTier = 'fast' | 'normal' | 'medium' | 'slow' | 'none';

export const LLM_LATENCY_THRESHOLDS_MS = {
  fastMax: 5000,
  normalMax: 15000,
  mediumMax: 30000,
} as const;

export interface LlmLatencyMeta {
  tier: LlmLatencyTier;
  badgeClass: string;
  barColor: string;
  textClass: string;
}

const LATENCY_META_BY_TIER: Record<LlmLatencyTier, LlmLatencyMeta> = {
  fast: {
    tier: 'fast',
    badgeClass: 'ui-badge-success',
    barColor: 'bg-emerald-500',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
  normal: {
    tier: 'normal',
    badgeClass: 'ui-badge-accent',
    barColor: 'bg-blue-500',
    textClass: 'text-[var(--text-secondary)]',
  },
  medium: {
    tier: 'medium',
    badgeClass: 'ui-badge-warning',
    barColor: 'bg-amber-500',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  slow: {
    tier: 'slow',
    badgeClass: 'ui-badge-danger',
    barColor: 'bg-rose-500',
    textClass: 'text-rose-700 dark:text-rose-400',
  },
  none: {
    tier: 'none',
    badgeClass: 'ui-badge-neutral',
    barColor: 'bg-zinc-400 dark:bg-zinc-500',
    textClass: 'text-[var(--text-muted)]',
  },
};

/**
 * Classifies duration into one of the four LLM latency tiers or 'none'.
 *
 * Fast:   [0, 5000ms)
 * Normal: [5000ms, 15000ms)
 * Medium: [15000ms, 30000ms)
 * Slow:   >= 30000ms
 * None:   null, undefined, NaN, negative, or non-finite
 */
export function classifyLlmLatencyTier(durationMs: number | null | undefined): LlmLatencyTier {
  if (
    durationMs === null ||
    durationMs === undefined ||
    typeof durationMs !== 'number' ||
    !Number.isFinite(durationMs) ||
    Number.isNaN(durationMs) ||
    durationMs < 0
  ) {
    return 'none';
  }

  if (durationMs < LLM_LATENCY_THRESHOLDS_MS.fastMax) {
    return 'fast';
  }
  if (durationMs < LLM_LATENCY_THRESHOLDS_MS.normalMax) {
    return 'normal';
  }
  if (durationMs < LLM_LATENCY_THRESHOLDS_MS.mediumMax) {
    return 'medium';
  }
  return 'slow';
}

/**
 * Resolves styling and token metadata for a given latency tier.
 */
export function getLlmLatencyMetaByTier(tier: LlmLatencyTier): LlmLatencyMeta {
  return LATENCY_META_BY_TIER[tier] ?? LATENCY_META_BY_TIER.none;
}

/**
 * Classifies duration and returns its styling metadata in a single call.
 */
export function getLlmLatencyMeta(durationMs: number | null | undefined): LlmLatencyMeta {
  const tier = classifyLlmLatencyTier(durationMs);
  return getLlmLatencyMetaByTier(tier);
}
