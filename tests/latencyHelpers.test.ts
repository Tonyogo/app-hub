import * as fs from 'fs';
import * as path from 'path';
import { describe, it, expect } from 'vitest';
import {
  LLM_LATENCY_THRESHOLDS_MS,
  classifyLlmLatencyTier,
  getLlmLatencyMetaByTier,
  getLlmLatencyMeta,
} from '../ui/src/utils/latencyHelpers';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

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

describe('Dashboard & i18n 4-tier LLM latency integration', () => {
  it('defines all new 4-tier latency i18n keys in both zh.ts and en.ts', () => {
    const zh = readUi('i18n/locales/zh.ts');
    const en = readUi('i18n/locales/en.ts');

    for (const entry of [
      "fair: '偏慢'",
      "latencyScaleElevated: '偏慢'",
      "latencyScaleNone: '暂无'",
    ]) {
      expect(zh).toContain(entry);
    }
    for (const entry of [
      "fair: 'MODERATE'",
      "latencyScaleElevated: 'Moderate'",
      "latencyScaleNone: 'N/A'",
    ]) {
      expect(en).toContain(entry);
    }
  });

  it('wires DashboardView and ModelPerformanceMatrix to getLlmLatencyMeta without legacy 1s/3s thresholds', () => {
    const dash = readUi('components/DashboardView.tsx');
    expect(dash).toContain('getLlmLatencyMeta');
    expect(dash).toContain('sampleSize');
    expect(dash).toContain("t('dashboard.excellent'");
    expect(dash).toContain("t('dashboard.good'");
    expect(dash).toContain("t('dashboard.fair'");
    expect(dash).toContain("t('dashboard.slow'");
    expect(dash).not.toContain('avgLatency < 1000');
    expect(dash).not.toContain('avgLatency < 3000');

    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');
    expect(matrix).toContain('getLlmLatencyMeta');
    expect(matrix).toContain('item.avgLatency > 0 ? item.avgLatency : null');
    expect(matrix).toContain('latencyTier.barColor');
    expect(matrix).toContain("t('dashboard.latencyScaleFast'");
    expect(matrix).toContain("t('dashboard.latencyScaleModerate'");
    expect(matrix).toContain("t('dashboard.latencyScaleElevated'");
    expect(matrix).toContain("t('dashboard.latencyScaleSlow'");
    expect(matrix).toContain("t('dashboard.latencyScaleNone'");
    expect(matrix).not.toContain('item.avgLatency < 1000');
    expect(matrix).not.toContain('item.avgLatency < 3000');
  });
});
