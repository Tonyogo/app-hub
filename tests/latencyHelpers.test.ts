import { describe, it, expect } from 'vitest';
import {
  LLM_LATENCY_THRESHOLDS_MS,
  classifyLlmLatencyTier,
  getLlmLatencyMetaByTier,
  getLlmLatencyMeta,
} from '../ui/src/utils/latencyHelpers';

describe('latencyHelpers - 4-tier LLM latency classification', () => {
  it('exposes canonical LLM latency threshold constants (5s / 15s / 30s)', () => {
    expect(LLM_LATENCY_THRESHOLDS_MS).toEqual({
      fastMax: 5000,
      normalMax: 15000,
      mediumMax: 30000,
    });
  });

  it('classifies exact boundary and fractional durations into fast / normal / medium / slow', () => {
    expect(classifyLlmLatencyTier(0)).toBe('fast');
    expect(classifyLlmLatencyTier(4999.9)).toBe('fast');
    expect(classifyLlmLatencyTier(5000)).toBe('normal');
    expect(classifyLlmLatencyTier(14999.9)).toBe('normal');
    expect(classifyLlmLatencyTier(15000)).toBe('medium');
    expect(classifyLlmLatencyTier(29999.9)).toBe('medium');
    expect(classifyLlmLatencyTier(30000)).toBe('slow');
    expect(classifyLlmLatencyTier(120000)).toBe('slow');
  });

  it('returns none for null, undefined, negative, NaN, and non-finite inputs', () => {
    expect(classifyLlmLatencyTier(null)).toBe('none');
    expect(classifyLlmLatencyTier(undefined)).toBe('none');
    expect(classifyLlmLatencyTier(-1)).toBe('none');
    expect(classifyLlmLatencyTier(Number.NaN)).toBe('none');
    expect(classifyLlmLatencyTier(Number.POSITIVE_INFINITY)).toBe('none');
    expect(classifyLlmLatencyTier(Number.NEGATIVE_INFINITY)).toBe('none');
  });

  it('maps each tier to non-alarmist semantic badge, dot bar, and log text classes', () => {
    expect(getLlmLatencyMetaByTier('fast')).toEqual({
      tier: 'fast',
      badgeClass: 'ui-badge-success',
      barColor: 'bg-emerald-500',
      textClass: 'text-emerald-700 dark:text-emerald-400',
    });
    expect(getLlmLatencyMetaByTier('normal')).toEqual({
      tier: 'normal',
      badgeClass: 'ui-badge-accent',
      barColor: 'bg-blue-500',
      textClass: 'text-[var(--text-secondary)]',
    });
    expect(getLlmLatencyMetaByTier('medium')).toEqual({
      tier: 'medium',
      badgeClass: 'ui-badge-warning',
      barColor: 'bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
    });
    expect(getLlmLatencyMetaByTier('slow')).toEqual({
      tier: 'slow',
      badgeClass: 'ui-badge-danger',
      barColor: 'bg-rose-500',
      textClass: 'text-rose-700 dark:text-rose-400',
    });
    expect(getLlmLatencyMetaByTier('none')).toEqual({
      tier: 'none',
      badgeClass: 'ui-badge-neutral',
      barColor: 'bg-zinc-400 dark:bg-zinc-500',
      textClass: 'text-[var(--text-muted)]',
    });
  });

  it('combines classification and metadata resolution via getLlmLatencyMeta', () => {
    expect(getLlmLatencyMeta(8200).tier).toBe('normal');
    expect(getLlmLatencyMeta(8200).badgeClass).toBe('ui-badge-accent');
    expect(getLlmLatencyMeta(null).tier).toBe('none');
  });
});
