import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

const TOKEN_I18N_KEYS = [
  'chartTokensTab',
  'totalTokensLabel',
  'inputTokensLabel',
  'outputTokensLabel',
  'thoughtsTokensLabel',
  'cachedTokensLabel',
  'cacheHitRateLabel',
  'cacheInclusiveNote',
  'avgTokensPerReqLabel',
  'tokenUsageColumn',
  'noTokensInPeriod',
] as const;

describe('Dashboard Token Usage Statistics UI & i18n Contracts', () => {
  it('defines all 11 dashboard token translation keys in both zh.ts and en.ts', () => {
    const zh = readUi('i18n/locales/zh.ts');
    const en = readUi('i18n/locales/en.ts');

    for (const key of TOKEN_I18N_KEYS) {
      expect(zh, `zh.ts missing dashboard.${key}`).toContain(`${key}:`);
      expect(en, `en.ts missing dashboard.${key}`).toContain(`${key}:`);
    }
  });

  it('adds Tier 1b token summary strip, Tokens chart tab, unified paddingLeft=56, and theme-compliant accents in DashboardView.tsx', () => {
    const dash = readUi('components/DashboardView.tsx');

    const metricStripIdx = dash.indexOf('data-testid="dashboard-metric-strip"');
    const tokenStripIdx = dash.indexOf('data-testid="dashboard-token-strip"');
    const chartTabIdx = dash.indexOf('chartViewTab');
    expect(metricStripIdx).toBeGreaterThan(-1);
    expect(tokenStripIdx).toBeGreaterThan(metricStripIdx);
    expect(chartTabIdx).toBeGreaterThan(-1);

    // Chart tabs & unified plotting frame
    expect(dash).toContain("useState<'volume' | 'latency' | 'tokens'>('volume')");
    expect(dash).toContain("t('dashboard.chartTokensTab'");
    expect(dash).toContain('const paddingLeft = 56;');
    expect(dash).toContain('formatTokenCount');
    expect(dash).toContain('computeCacheHitRate');
    expect(dash).toContain('formatCompactCount');
    expect(dash).toContain('modelTokenTotalsMap');
    expect(dash).toContain('p.modelTokens');
    expect(dash).toContain("t('dashboard.noTokensInPeriod'");
    expect(dash).toContain('allModels.indexOf(');

    // Theme & layout guardrails
    expect(dash).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(dash).not.toMatch(/\bslate-/);
    expect(dash).not.toMatch(/\bindigo-/);
    expect(dash).toContain('text-purple-700 dark:text-purple-300');
    expect(dash).toContain('text-cyan-700 dark:text-cyan-400');
  });

  it('adds sortable Tokens column and mobile token row in ModelPerformanceMatrix.tsx while preserving table invariants', () => {
    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');

    expect(matrix).toContain("'tokens'");
    expect(matrix).toContain('tokens?.totalTokens');
    expect(matrix).toContain("t('dashboard.tokenUsageColumn'");
    expect(matrix).toContain('formatTokenCount');

    // Guardrails required by obsidianUiPhase1.test.ts and enterpriseUiPolish.test.ts
    expect(matrix).toMatch(
      /<tr className="border-b border-\[var\(--border-subtle\)\] bg-\[var\(--bg-surface-sub\)\] text-\[var\(--text-secondary\)\]/
    );
    expect(matrix).toMatch(/w-1\.5 h-1\.5 rounded-full shrink-0 \$\{latencyTier\.barColor\}/);
    expect(matrix).toContain('~{item.avgLatency}ms');
    expect(matrix).not.toContain('font-bold tabular-nums text-[var(--accent-text)]');
    expect(matrix).not.toContain('bg-[var(--bg-surface-sub)]/70');
  });
});
