import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveNodeDisplayInfo,
  aggregateModelStats,
  formatCompactModelLabel,
  extractTopModelsUsage,
  normalizeModelName,
  createEmptyModelTokenTotals,
  computeCacheHitRate,
  DEFAULT_THINKING_LEVEL,
  THINKING_LEVEL_OPTIONS,
  normalizeThinkingLevel,
  toGeminiThinkingLevel,
  formatThinkingLevelLabel,
} from '../ui/src/utils/modelHelpers';

describe('modelHelpers - normalizeModelName', () => {
  it('normalizeModelName strips -low, -medium, -high, and -xhigh suffixes accurately', () => {
    expect(normalizeModelName('gemini-4-argon-xhigh')).toEqual({
      baseModel: 'gemini-4-argon',
      isHigh: false,
      effortLevel: 'xhigh',
    });
    expect(normalizeModelName('gemini-4-argon-XHIGH')).toEqual({
      baseModel: 'gemini-4-argon',
      isHigh: false,
      effortLevel: 'xhigh',
    });
    expect(normalizeModelName('gemini-2.5-pro-high')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: true,
      effortLevel: 'high',
    });
  });
});

describe('modelHelpers - resolveNodeDisplayInfo', () => {
  const upstreamServers = [
    {
      index: 0,
      name: '香港主节点',
      url: 'https://hk.example.com/v1',
      type: 'direct',
      weight: 3,
      isIsolated: false,
    },
    {
      index: 1,
      name: '美国备用节点',
      url: 'https://us.example.com/v1',
      type: 'proxy',
      weight: 1,
      isIsolated: true,
    },
    {
      index: 2,
      url: 'https://jp.example.com/v1',
      type: 'direct',
    },
  ];

  it('correctly resolves nodeName when nodeKey is formatted as node_0, node_1', () => {
    const node0 = resolveNodeDisplayInfo('node_0', upstreamServers);
    expect(node0.nodeName).toBe('香港主节点');
    expect(node0.url).toBe('https://hk.example.com/v1');
    expect(node0.type).toBe('direct');
    expect(node0.weight).toBe(3);
    expect(node0.isIsolated).toBe(false);

    const node1 = resolveNodeDisplayInfo('node_1', upstreamServers);
    expect(node1.nodeName).toBe('美国备用节点');
    expect(node1.isIsolated).toBe(true);
  });

  it('correctly resolves fallback nodeName when server has no name', () => {
    const node2 = resolveNodeDisplayInfo('node_2', upstreamServers);
    expect(node2.nodeName).toBe('Node 3 (jp.example.com)');
  });

  it('correctly resolves plain numeric keys like "0" or "1"', () => {
    const node0 = resolveNodeDisplayInfo('0', upstreamServers);
    expect(node0.nodeName).toBe('香港主节点');
  });

  it('handles legacy and unassigned nodes', () => {
    const legacy = resolveNodeDisplayInfo('legacy', upstreamServers);
    expect(legacy.nodeName).toBe('未分配 / Legacy');
    expect(legacy.isLegacy).toBe(true);
  });

  it('provides clean fallback Node X when server index is not in upstreamServers', () => {
    const node99 = resolveNodeDisplayInfo('node_99', upstreamServers);
    expect(node99.nodeName).toBe('Node 100');
  });
});

describe('modelHelpers - aggregateModelStats', () => {
  it('maps node_0 to configured server name in aggregated nodes list', () => {
    const upstreamServers = [
      {
        index: 0,
        name: '香港主节点',
        url: 'https://hk.example.com/v1',
      },
    ];

    const timeSeries = [
      {
        time: '12:00',
        total: 15,
        success: 15,
        error: 0,
        avgDurationMs: 320,
        models: {
          'gemini-2.5-pro': 15,
        },
        modelNodes: {
          'gemini-2.5-pro': {
            node_0: {
              requests: 15,
              success: 15,
              error: 0,
              totalDuration: 4800,
              durationCount: 15,
            },
          },
        },
      },
    ];

    const result = aggregateModelStats(timeSeries, upstreamServers);
    expect(result.totalRequests).toBe(15);
    expect(result.list).toHaveLength(1);
    const item = result.list[0]!;
    expect(item.model).toBe('gemini-2.5-pro');
    expect(item.nodes).toHaveLength(1);
    const node = item.nodes![0]!;
    expect(node.nodeName).toBe('香港主节点');
    expect(node.nodeKey).toBe('node_0');
    expect(node.requests).toBe(15);
    expect(item.tokens).toEqual(createEmptyModelTokenTotals());
  });

  it('merges modelTokens across thinking tiers into baseModel and handles modelTokens-only buckets', () => {
    const timeSeries = [
      {
        time: '12:00',
        total: 10,
        success: 10,
        error: 0,
        avgDurationMs: 200,
        models: {
          'gemini-2.5-pro-high': 4,
          'gemini-2.5-pro-low': 6,
        },
        modelTokens: {
          'gemini-2.5-pro-high': {
            inputTokens: 1000,
            outputTokens: 300,
            thoughtsTokens: 200,
            cachedTokens: 400,
            totalTokens: 1500,
          },
          'gemini-2.5-pro-low': {
            inputTokens: 500,
            outputTokens: 100,
            thoughtsTokens: 50,
            cachedTokens: 100,
            totalTokens: 650,
          },
          'claude-sonnet-4-5': {
            inputTokens: 200,
            outputTokens: 50,
            thoughtsTokens: 0,
            cachedTokens: 25,
            totalTokens: 250,
          },
        },
      },
    ];

    const result = aggregateModelStats(timeSeries);
    expect(result.list).toHaveLength(2);
    const gemini = result.list.find((m) => m.model === 'gemini-2.5-pro');
    expect(gemini?.requests).toBe(10);
    expect(gemini?.tokens).toEqual({
      inputTokens: 1500,
      outputTokens: 400,
      thoughtsTokens: 250,
      cachedTokens: 500,
      totalTokens: 2150,
    });

    const claude = result.list.find((m) => m.model === 'claude-sonnet-4-5');
    expect(claude?.requests).toBe(0);
    expect(claude?.tokens).toEqual({
      inputTokens: 200,
      outputTokens: 50,
      thoughtsTokens: 0,
      cachedTokens: 25,
      totalTokens: 250,
    });
  });
});

describe('modelHelpers - computeCacheHitRate', () => {
  it('calculates cache hit rate percentage, guards invalid inputs, and clamps to [0, 100]', () => {
    expect(computeCacheHitRate(1000, 400)).toBe(40);
    expect(computeCacheHitRate(1000, 0)).toBe(0);
    expect(computeCacheHitRate(0, 100)).toBeNull();
    expect(computeCacheHitRate(-10, 5)).toBeNull();
    expect(computeCacheHitRate(100, -5)).toBeNull();
    expect(computeCacheHitRate(100, 150)).toBe(100);
    expect(computeCacheHitRate(Number.NaN, 10)).toBeNull();
  });
});

describe('modelHelpers - formatCompactModelLabel & extractTopModelsUsage', () => {
  it('shortens verbose Gemini and Claude model IDs into compact header labels', () => {
    expect(formatCompactModelLabel('gemini-3.8-flash-low')).toBe('3.8-flash');
    expect(formatCompactModelLabel('gemini-3.8-flash-medium')).toBe('3.8-flash');
    expect(formatCompactModelLabel('gemini-3.8-flash-high')).toBe('3.8-flash');
    expect(formatCompactModelLabel('gemini-flash-lite-latest')).toBe('flash-lite');
    expect(formatCompactModelLabel('claude-sonnet-4-5')).toBe('sonnet-4-5');
    expect(formatCompactModelLabel('claude-3-7-sonnet-latest')).toBe('3-7-sonnet');
    expect(formatCompactModelLabel('')).toBe('unknown');
  });

  it('extracts top 3 models sorted by requests descending and calculates totalRequests', () => {
    const timeSeries = [
      {
        models: {
          'gemini-3.7-flash': 30,
          'gemini-3.7-flash-low': 10,
          'gemini-3.8-flash-high': 80,
          'gemini-3.8-flash-medium': 15,
          'gemini-3.5-flash-lite': 15,
          'gemini-4-argon-high': 50,
        },
      },
      {
        models: {
          'gemini-3.8-flash': 20,
          'gemini-4-argon': 10,
        },
      },
    ];

    const summary = extractTopModelsUsage(timeSeries, 3);
    expect(summary.totalRequests).toBe(230);
    expect(summary.topModels).toHaveLength(3);
    expect(summary.topModels.map((m) => ({ model: m.model, requests: m.requests }))).toEqual([
      { model: 'gemini-3.8-flash', requests: 115 },
      { model: 'gemini-4-argon', requests: 60 },
      { model: 'gemini-3.7-flash', requests: 40 },
    ]);
  });

  it('extracts top 6 models sorted by requests descending when 6 or more models exist', () => {
    const timeSeries = [
      {
        models: {
          'gemini-2.5-pro': 120,
          'claude-sonnet-4-5': 95,
          'gemini-2.5-flash': 80,
          'deepseek-r1': 65,
          'gpt-4o': 45,
          'qwen-max': 30,
          'llama-3.3-70b': 15,
        },
      },
    ];

    const summary = extractTopModelsUsage(timeSeries, 6);
    expect(summary.totalRequests).toBe(450);
    expect(summary.topModels).toHaveLength(6);
    expect(summary.topModels.map((m) => ({ model: m.model, requests: m.requests }))).toEqual([
      { model: 'gemini-2.5-pro', requests: 120 },
      { model: 'claude-sonnet-4-5', requests: 95 },
      { model: 'gemini-2.5-flash', requests: 80 },
      { model: 'deepseek-r1', requests: 65 },
      { model: 'gpt-4o', requests: 45 },
      { model: 'qwen-max', requests: 30 },
    ]);
  });

  it('extracts top 3 models, resolves upstream node names, and aggregates nodeTotals sorted by requests descending', () => {
    const upstreamServers = [
      { index: 0, name: '香港主节点', url: 'https://hk.example.com', isIsolated: false },
      { index: 1, name: '美国备用节点', url: 'https://us.example.com', isIsolated: true },
    ];

    const timeSeries = [
      {
        models: {
          'gemini-3.8-flash-high': 80,
          'gemini-4-argon': 50,
        },
        modelNodes: {
          'gemini-3.8-flash-high': {
            node_0: { requests: 60, success: 60, error: 0, totalDuration: 6000, durationCount: 60 },
            node_1: { requests: 20, success: 19, error: 1, totalDuration: 4000, durationCount: 19 },
          },
          'gemini-4-argon': {
            node_0: { requests: 15, success: 15, error: 0, totalDuration: 3000, durationCount: 15 },
            node_1: { requests: 35, success: 35, error: 0, totalDuration: 7000, durationCount: 35 },
          },
        },
      },
    ];

    const summary = extractTopModelsUsage(timeSeries, 3, upstreamServers);
    expect(summary.totalRequests).toBe(130);
    expect(summary.topModels).toHaveLength(2);
    expect(
      summary.topModels[0]?.nodes?.map((n) => ({
        nodeKey: n.nodeKey,
        nodeName: n.nodeName,
        requests: n.requests,
      }))
    ).toEqual([
      { nodeKey: 'node_0', nodeName: '香港主节点', requests: 60 },
      { nodeKey: 'node_1', nodeName: '美国备用节点', requests: 20 },
    ]);

    expect(
      summary.nodeTotals.map((n) => ({
        nodeKey: n.nodeKey,
        nodeName: n.nodeName,
        requests: n.requests,
        isIsolated: n.isIsolated,
      }))
    ).toEqual([
      { nodeKey: 'node_0', nodeName: '香港主节点', requests: 75, isIsolated: false },
      { nodeKey: 'node_1', nodeName: '美国备用节点', requests: 55, isIsolated: true },
    ]);
  });

  it('safely handles empty or non-array timeSeries input', () => {
    expect(extractTopModelsUsage(null)).toEqual({
      totalRequests: 0,
      topModels: [],
      nodeTotals: [],
    });
    expect(extractTopModelsUsage([])).toEqual({
      totalRequests: 0,
      topModels: [],
      nodeTotals: [],
    });
  });
});

describe('HeaderModelUsage component & App header integration invariants', () => {
  const componentPath = path.resolve(__dirname, '../ui/src/components/HeaderModelUsage.tsx');
  const appPath = path.resolve(__dirname, '../ui/src/App.tsx');
  const zhPath = path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts');
  const enPath = path.resolve(__dirname, '../ui/src/i18n/locales/en.ts');

  it('ui/src/components/HeaderModelUsage.tsx exists and contains essential API and rendering invariants', () => {
    expect(fs.existsSync(componentPath)).toBe(true);
    const headerModelUsageCode = fs.readFileSync(componentPath, 'utf-8');
    expect(headerModelUsageCode).toContain('/api/admin/stats?range=today');
    expect(headerModelUsageCode).toContain('extractTopModelsUsage');
    expect(headerModelUsageCode).toContain('formatCompactModelLabel');
    expect(headerModelUsageCode).toContain('data-testid="header-model-usage-trigger"');
    expect(headerModelUsageCode).toContain('data-testid="header-model-usage-popover"');
    expect(headerModelUsageCode).toContain('fixed inset-x-3 top-14');
    expect(headerModelUsageCode).toContain('sm:absolute sm:right-0 sm:left-auto sm:top-full');
  });

  it('ui/src/App.tsx imports and mounts HeaderModelUsage in the header bar', () => {
    const appContent = fs.readFileSync(appPath, 'utf-8');
    expect(appContent).toContain(
      "import { HeaderModelUsage } from './components/HeaderModelUsage'"
    );
    expect(appContent).toContain('<HeaderModelUsage');
  });

  it('ui/src/components/HeaderModelUsage.tsx renders Top 6 models with #1-#6 ranks, neutral #4-#6 fallback, scrollable list, and simplified node capsules', () => {
    const headerModelUsageCode = fs.readFileSync(componentPath, 'utf-8');
    expect(headerModelUsageCode).toContain('statsData.upstreamServers');
    expect(headerModelUsageCode).toContain('data-testid="header-model-nodes"');
    expect(headerModelUsageCode).toContain('ui-badge-success');
    expect(headerModelUsageCode).toContain('ui-badge-danger');
    expect(headerModelUsageCode).not.toContain('data-testid="header-node-usage-summary"');
    expect(headerModelUsageCode).not.toContain('sharePercent');

    // Top 6 invariants
    expect(headerModelUsageCode).toMatch(/extractTopModelsUsage\(\s*statsData\.timeSeries,\s*6,/);
    expect(headerModelUsageCode).toContain("t('modelUsage.todayTop6Title', '今日 Top 6 模型调用')");
    expect(headerModelUsageCode).toContain("['#1', '#2', '#3', '#4', '#5', '#6']");
    expect(headerModelUsageCode).not.toContain('rankBadges[index] || rankBadges[0]');
    expect(headerModelUsageCode).toContain('overflow-y-auto');
  });

  it('ui/src/i18n/locales/zh.ts and ui/src/i18n/locales/en.ts define modelUsage locale keys including node usage labels', () => {
    const zhContent = fs.readFileSync(zhPath, 'utf-8');
    const enContent = fs.readFileSync(enPath, 'utf-8');
    for (const key of [
      'todayTop3Title',
      'todayTop6Title',
      'todayShort',
      'totalCalls',
      'noUsageToday',
      'nodeSummaryTitle',
      'modelNodesLabel',
    ]) {
      expect(zhContent).toContain(key);
      expect(enContent).toContain(key);
    }
  });
});

describe('chartHelpers - formatThroughput', () => {
  it('calculates throughput for "today" based on PST (UTC-8) elapsed hours', async () => {
    const { formatThroughput } = await import('../ui/src/utils/chartHelpers');
    const { vi } = await import('vitest');

    // 08:30 UTC -> 00:30 PST (0.5 hours elapsed in PST, clamped to min 1 hour)
    vi.setSystemTime(new Date('2026-11-06T08:30:00.000Z'));
    expect(formatThroughput(3600, 'today')).toBe('1.00 req/s');

    // 10:00 UTC -> 02:00 PST (2 hours elapsed in PST)
    vi.setSystemTime(new Date('2026-11-06T10:00:00.000Z'));
    expect(formatThroughput(7200, 'today')).toBe('1.00 req/s');

    vi.useRealTimers();
  });
});

describe('chartHelpers - dynamic slot layout, adaptive bar width, X ticks, and bucket labels', () => {
  it('centers bars within equal slots and resolves hover indices accurately across any count', async () => {
    const { getSlotCenterX, resolveHoveredSlotIndex } =
      await import('../ui/src/utils/chartHelpers');

    expect(getSlotCenterX(0, 1, 52, 800)).toBe(452);
    expect(getSlotCenterX(0, 2, 52, 800)).toBe(252);
    expect(getSlotCenterX(1, 2, 52, 800)).toBe(652);

    expect(resolveHoveredSlotIndex(-10, 4, 800)).toBe(0);
    expect(resolveHoveredSlotIndex(50, 4, 800)).toBe(0);
    expect(resolveHoveredSlotIndex(250, 4, 800)).toBe(1);
    expect(resolveHoveredSlotIndex(799, 4, 800)).toBe(3);
    expect(resolveHoveredSlotIndex(900, 4, 800)).toBe(3);
  });

  it('adapts bar width smoothly from sparse desktop charts to dense 48h mobile charts without overlap', async () => {
    const { computeAdaptiveBarWidth } = await import('../ui/src/utils/chartHelpers');

    const sparseDesktop = computeAdaptiveBarWidth(844, 3);
    expect(sparseDesktop).toBeLessThanOrEqual(32);
    expect(sparseDesktop).toBeGreaterThanOrEqual(24);

    const twelveDesktop = computeAdaptiveBarWidth(844, 12);
    expect(twelveDesktop).toBeLessThanOrEqual(24);
    expect(twelveDesktop).toBeGreaterThanOrEqual(18);

    const denseDesktop48 = computeAdaptiveBarWidth(844, 48);
    expect(denseDesktop48).toBeGreaterThan(8);
    expect(denseDesktop48).toBeLessThan(844 / 48);

    // Narrow mobile viewport (260px plotting width, 48 bars -> 5.41px per slot): must stay strictly narrower than slotWidth
    const denseMobile48 = computeAdaptiveBarWidth(260, 48);
    expect(denseMobile48).toBeGreaterThanOrEqual(2);
    expect(denseMobile48).toBeLessThan(260 / 48);
  });

  it('computes collision-free X-axis tick indices and formats bucket time intervals', async () => {
    const { computeXAxisLabelIndices, formatBucketRangeLabel } =
      await import('../ui/src/utils/chartHelpers');

    expect(computeXAxisLabelIndices(7, 844)).toEqual([0, 1, 2, 3, 4, 5, 6]);

    const dense48Desktop = computeXAxisLabelIndices(48, 844);
    expect(dense48Desktop[0]).toBe(0);
    expect(dense48Desktop[dense48Desktop.length - 1]).toBe(47);
    expect(dense48Desktop.length).toBeLessThanOrEqual(8);

    const dense48Mobile = computeXAxisLabelIndices(48, 260);
    expect(dense48Mobile[0]).toBe(0);
    expect(dense48Mobile[dense48Mobile.length - 1]).toBe(47);
    expect(dense48Mobile.length).toBeLessThanOrEqual(5);

    expect(formatBucketRangeLabel('2026-11-06 16:00', 1)).toBe('2026-11-06 16:00');
    expect(formatBucketRangeLabel('2026-11-06 16:00', 10)).toBe('2026-11-06 16:00–16:10');
    expect(formatBucketRangeLabel('2026-11-06 12:30', 30)).toBe('2026-11-06 12:30–13:00');
    expect(formatBucketRangeLabel('2026-11-06 23:00', 60)).toBe('2026-11-06 23:00–00:00');
  });

  it('formats compact volume & latency Y-axis ticks, multi-day X-axis labels, segmented Bezier paths, and 2px stacked gaps', async () => {
    const {
      formatCompactCount,
      formatLatencyTick,
      formatXAxisTimeLabel,
      getSegmentedBezierPaths,
      getSegmentedBezierAreaPaths,
      getStackedBarSegments,
    } = await import('../ui/src/utils/chartHelpers');

    expect(formatCompactCount(0)).toBe('0');
    expect(formatCompactCount(420)).toBe('420');
    expect(formatCompactCount(1000)).toBe('1K');
    expect(formatCompactCount(1200)).toBe('1.2K');
    expect(formatCompactCount(1_500_000)).toBe('1.5M');

    expect(formatLatencyTick(0)).toBe('0ms');
    expect(formatLatencyTick(450)).toBe('450ms');
    expect(formatLatencyTick(1000)).toBe('1s');
    expect(formatLatencyTick(1500)).toBe('1.5s');

    // Segmented Bezier splits across null (zero-request) gaps
    const paths = getSegmentedBezierPaths([
      { x: 10, y: 100 },
      { x: 30, y: 80 },
      null,
      { x: 70, y: 90 },
      null,
      { x: 110, y: 60 },
      { x: 130, y: 50 },
    ]);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain('M 10,100');
    expect(paths[1]).toContain('M 110,60');

    const areaPaths = getSegmentedBezierAreaPaths(
      [{ x: 10, y: 100 }, { x: 30, y: 80 }, null, { x: 70, y: 90 }],
      200
    );
    expect(areaPaths).toHaveLength(1);
    expect(areaPaths[0]).toContain('200 Z');

    // Stacked bar 2px surface gap preserves exact top cap while separating adjacent segments
    const segs = getStackedBarSegments(
      { counts: { claude: 50, gemini: 50 } },
      ['claude', 'gemini'],
      (p, m) => p.counts[m as keyof typeof p.counts] || 0,
      100,
      100,
      200,
      2
    );
    expect(segs).toHaveLength(2);
    expect(segs[0].y + segs[0].height).toBe(200);
    expect(segs[0].y - (segs[1].y + segs[1].height)).toBeCloseTo(2, 5);
    expect(segs[1].y).toBeCloseTo(100, 5);

    // X-axis label formatting: intraday uses HH:mm, multi-day shows MM-DD HH:mm on day transitions
    const singleDay = ['2026-11-06 16:00', '2026-11-06 17:00'];
    expect(formatXAxisTimeLabel(singleDay[0], null, false)).toBe('16:00');

    expect(formatXAxisTimeLabel('2026-11-05 16:00', null, true)).toBe('11-05 16:00');
    expect(formatXAxisTimeLabel('2026-11-05 22:00', '2026-11-05 16:00', true)).toBe('22:00');
    expect(formatXAxisTimeLabel('2026-11-06 04:00', '2026-11-05 22:00', true)).toBe('11-06 04:00');
  });
});

describe('thinking level helpers', () => {
  it('exposes the 4 Gemini 3 thinking level options in order', () => {
    expect(DEFAULT_THINKING_LEVEL).toBe('high');
    expect(THINKING_LEVEL_OPTIONS).toEqual([
      { value: 'low', label: 'Low', apiValue: 'LOW' },
      { value: 'medium', label: 'Medium', apiValue: 'MEDIUM' },
      { value: 'high', label: 'High', apiValue: 'HIGH' },
      { value: 'xhigh', label: 'XHigh', apiValue: 'XHIGH' },
    ]);
  });

  it('normalizes valid/case-insensitive values and falls back safely on missing or invalid values', () => {
    expect(normalizeThinkingLevel('LOW')).toBe('low');
    expect(normalizeThinkingLevel(' medium ')).toBe('medium');
    expect(normalizeThinkingLevel('High')).toBe('high');
    expect(normalizeThinkingLevel('XHIGH')).toBe('xhigh');
    expect(normalizeThinkingLevel(undefined)).toBe('high');
    expect(normalizeThinkingLevel('')).toBe('high');
    expect(normalizeThinkingLevel('ultra')).toBe('high');
    expect(normalizeThinkingLevel(null, 'medium')).toBe('medium');
  });

  it('converts to uppercase Gemini API enum and display labels', () => {
    expect(toGeminiThinkingLevel('low')).toBe('LOW');
    expect(toGeminiThinkingLevel('medium')).toBe('MEDIUM');
    expect(toGeminiThinkingLevel('high')).toBe('HIGH');
    expect(toGeminiThinkingLevel('xhigh')).toBe('XHIGH');
    expect(toGeminiThinkingLevel(undefined)).toBe('HIGH');
    expect(toGeminiThinkingLevel('invalid')).toBe('HIGH');

    expect(formatThinkingLevelLabel('low')).toBe('Low');
    expect(formatThinkingLevelLabel('xhigh')).toBe('XHigh');
    expect(formatThinkingLevelLabel(undefined)).toBe('High');
  });
});
