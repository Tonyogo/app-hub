import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Clock, BarChart3, RefreshCw, ShieldCheck, Activity, Zap } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { useTheme } from '../theme/ThemeContext';
import { useToast } from './ToastContext';
import ModelPerformanceMatrix from './dashboard/ModelPerformanceMatrix';
import UpstreamNodesOverview, { UpstreamProbeSummary } from './dashboard/UpstreamNodesOverview';
import {
  formatUptime,
  formatThroughput,
  getSegmentedBezierPaths,
  getSegmentedBezierAreaPaths,
  getStackedBarSegments,
  computeNiceTicks,
  DASHBOARD_MODEL_PALETTES,
  getDashboardModelPalette,
  resolveStackedHoverMarker,
  getSlotCenterX,
  resolveHoveredSlotIndex,
  computeAdaptiveBarWidth,
  computeXAxisLabelIndices,
  formatBucketRangeLabel,
  formatCompactCount,
  formatLatencyTick,
  formatXAxisTimeLabel,
} from '../utils/chartHelpers';
import {
  aggregateModelStats,
  computeCacheHitRate,
  createEmptyModelTokenTotals,
  normalizeModelName,
  type ModelTokenTotals,
} from '../utils/modelHelpers';
import { formatTokenCount } from '../utils/logPayloadHelpers';
import { getLlmLatencyMeta } from '../utils/latencyHelpers';

interface TimeSeriesPoint {
  time: string;
  total: number;
  success: number;
  error: number;
  avgDurationMs: number;
  models?: Record<string, number>;
  modelDurations?: Record<string, number>;
  totalTokens?: number;
  tokens?: ModelTokenTotals;
  modelTokens?: Record<string, ModelTokenTotals>;
}

export default function DashboardView({
  adminKey,
  onEditNodes,
  onProbeDataChange,
}: {
  adminKey: string;
  onEditNodes?: () => void;
  onProbeDataChange?: (data: UpstreamProbeSummary) => void;
}) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const toast = useToast();
  const [status, setStatus] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [statsRefreshing, setStatsRefreshing] = useState(false);
  const [range, setRange] = useState<number | 'today'>('today');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [chartViewTab, setChartViewTab] = useState<'volume' | 'latency' | 'tokens'>('volume');
  const [focusedModel, setFocusedModel] = useState<string | null>(null);
  const [probeData, setProbeData] = useState<UpstreamProbeSummary | null>(null);
  const [probing, setProbing] = useState<boolean>(false);
  const [togglingIndexes, setTogglingIndexes] = useState<Record<number, boolean>>({});
  const chartWrapperRef = useRef<HTMLDivElement>(null);
  const statsRequestIdRef = useRef(0);
  const statsAbortRef = useRef<AbortController | null>(null);
  const [chartSize, setChartSize] = useState<{ width: number; height: number }>({
    width: 920,
    height: 240,
  });

  const fetchProbe = useCallback(
    (force = false) => {
      const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
      setProbing(true);
      fetch(`/api/admin/probe${force ? '?force=1' : ''}`, { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: UpstreamProbeSummary | null) => {
          if (data) {
            setProbeData(data);
            onProbeDataChange?.(data);
          }
        })
        .catch(() => {})
        .finally(() => {
          setProbing(false);
        });
    },
    [adminKey, onProbeDataChange]
  );

  const fetchStatus = useCallback(async () => {
    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
    try {
      const res = await fetch('/api/admin/status', { headers });
      if (!res.ok) return;
      const statusData = await res.json();
      setStatus(statusData);
    } catch {
      // Keep existing status snapshot if transient fetch fails
    }
  }, [adminKey]);

  const fetchStats = useCallback(
    async (targetRange: number | 'today') => {
      statsAbortRef.current?.abort();
      const controller = new AbortController();
      statsAbortRef.current = controller;
      const reqId = ++statsRequestIdRef.current;

      setStatsRefreshing(true);
      const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};

      try {
        const res = await fetch(`/api/admin/stats?range=${targetRange}`, {
          headers,
          signal: controller.signal,
        });
        if (!res.ok) return;
        const statsData = await res.json();
        if (controller.signal.aborted || reqId !== statsRequestIdRef.current) {
          return;
        }

        setStats(statsData);
        setHoveredIndex(null);

        const nextSeries: TimeSeriesPoint[] = Array.isArray(statsData?.timeSeries)
          ? statsData.timeSeries
          : [];
        const nextModels = new Set(
          nextSeries.flatMap((p) => [
            ...Object.keys(p.models || {}).map((m) => normalizeModelName(m).baseModel),
            ...Object.keys(p.modelTokens || {}).map((m) => normalizeModelName(m).baseModel),
          ])
        );
        setFocusedModel((prev) => (prev && !nextModels.has(prev) ? null : prev));
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      } finally {
        if (reqId === statsRequestIdRef.current) {
          setStatsRefreshing(false);
          setInitialLoading(false);
        }
      }
    },
    [adminKey]
  );

  useEffect(() => {
    void fetchStatus();
    fetchProbe(false);
  }, [fetchStatus, fetchProbe]);

  useEffect(() => {
    void fetchStats(range);
    return () => {
      statsAbortRef.current?.abort();
    };
  }, [fetchStats, range]);

  const serverHealthState = useMemo(() => {
    if (probing && !probeData) {
      return {
        pingColor: 'bg-blue-400',
        dotColor: 'bg-blue-500',
        badgeBg: 'ui-badge-accent',
        iconBg: 'ui-badge-accent',
        label: t('dashboard.probing', '探测中...'),
        badgeText: 'PROBING',
      };
    }
    if (!probeData) {
      return {
        pingColor: 'bg-emerald-400',
        dotColor: 'bg-emerald-500 ui-dot-glow-emerald',
        badgeBg: 'ui-badge-success',
        iconBg: 'ui-badge-success',
        label: t('dashboard.online', '在线'),
        badgeText: t('dashboard.healthy', 'HEALTHY'),
      };
    }
    if (probeData.summaryStatus === 'healthy') {
      return {
        pingColor: 'bg-emerald-400',
        dotColor: 'bg-emerald-500 ui-dot-glow-emerald',
        badgeBg: 'ui-badge-success',
        iconBg: 'ui-badge-success',
        label: t('dashboard.online', '在线'),
        badgeText: `HEALTHY (${probeData.healthyCount}/${probeData.total})`,
      };
    }
    if (probeData.summaryStatus === 'degraded') {
      return {
        pingColor: 'bg-amber-400',
        dotColor: 'bg-amber-500 ui-dot-glow-amber',
        badgeBg: 'ui-badge-warning',
        iconBg: 'ui-badge-warning',
        label: t('dashboard.degraded', '部分降级'),
        badgeText: `DEGRADED (${probeData.healthyCount}/${probeData.total})`,
      };
    }
    if (probeData.summaryStatus === 'down') {
      return {
        pingColor: 'bg-rose-400',
        dotColor: 'bg-rose-500 ui-dot-glow-rose',
        badgeBg: 'ui-badge-danger',
        iconBg: 'ui-badge-danger',
        label: t('dashboard.unhealthy', '服务异常'),
        badgeText: `DOWN (0/${probeData.total})`,
      };
    }
    return {
      pingColor: 'bg-zinc-400',
      dotColor: 'bg-zinc-500',
      badgeBg: 'ui-badge-neutral',
      iconBg: 'ui-badge-neutral',
      label: t('dashboard.probeNoNodes', '无活跃节点'),
      badgeText: 'NO NODES',
    };
  }, [probing, probeData, t]);

  const cfg = status?.config || {};
  const timeSeries: TimeSeriesPoint[] = stats?.timeSeries || [];
  const N = timeSeries.length;

  useEffect(() => {
    const el = chartWrapperRef.current;
    if (!el) return;

    const updateSize = (width: number, height: number) => {
      const nextWidth = Math.round(width);
      const nextHeight = Math.round(height);
      if (nextWidth > 0 && nextHeight > 0) {
        setChartSize((prev) =>
          prev.width === nextWidth && prev.height === nextHeight
            ? prev
            : { width: nextWidth, height: nextHeight }
        );
      }
    };

    const rect = el.getBoundingClientRect();
    updateSize(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [initialLoading, N === 0]);

  const upstreamServers =
    stats?.upstreamServers ||
    status?.upstreamStatus ||
    status?.nodes ||
    status?.config?.upstreamServers ||
    probeData?.nodes;

  // Cumulative model metrics summary with model normalization
  const modelStatsSummary = useMemo(() => {
    return aggregateModelStats(timeSeries, upstreamServers);
  }, [timeSeries, upstreamServers]);

  const tokenTotals = useMemo<ModelTokenTotals>(() => {
    const raw = stats?.tokenUsage;
    if (raw && typeof raw === 'object') {
      return {
        inputTokens: Number(raw.inputTokens) || 0,
        outputTokens: Number(raw.outputTokens) || 0,
        thoughtsTokens: Number(raw.thoughtsTokens) || 0,
        cachedTokens: Number(raw.cachedTokens) || 0,
        totalTokens: Number(raw.totalTokens) || 0,
      };
    }
    const acc = createEmptyModelTokenTotals();
    for (const p of timeSeries) {
      if (p.tokens) {
        acc.inputTokens += Number(p.tokens.inputTokens) || 0;
        acc.outputTokens += Number(p.tokens.outputTokens) || 0;
        acc.thoughtsTokens += Number(p.tokens.thoughtsTokens) || 0;
        acc.cachedTokens += Number(p.tokens.cachedTokens) || 0;
        acc.totalTokens += Number(p.tokens.totalTokens) || 0;
      } else if (typeof p.totalTokens === 'number' && p.totalTokens > 0) {
        acc.totalTokens += p.totalTokens;
      }
    }
    return acc;
  }, [stats?.tokenUsage, timeSeries]);

  const handleToggleNode = useCallback(
    async (serverIndex: number, nextEnabled: boolean) => {
      const currentServers = Array.isArray(upstreamServers) ? upstreamServers : [];
      const activeCount = currentServers.filter((s: any) => s.enabled !== false).length;
      const isCurrentActive = currentServers[serverIndex]?.enabled !== false;
      if (!nextEnabled && isCurrentActive && activeCount <= 1) {
        toast.warning(t('dashboard.cannotDisableLastNode', '至少需要保留一个启用的上游节点'));
        return;
      }

      setTogglingIndexes((prev) => ({ ...prev, [serverIndex]: true }));

      const prevStatus = status;
      const prevStats = stats;

      const updateServerList = (list: any[]) =>
        list.map((s, idx) => (idx === serverIndex ? { ...s, enabled: nextEnabled } : s));

      if (status) {
        setStatus((prev: any) => {
          if (!prev) return prev;
          const nextConfigServers = prev.config?.upstreamServers
            ? updateServerList(prev.config.upstreamServers)
            : prev.config?.upstreamServers;
          const nextNodes = prev.nodes ? updateServerList(prev.nodes) : prev.nodes;
          const nextUpstreamStatus = prev.upstreamStatus
            ? updateServerList(prev.upstreamStatus)
            : prev.upstreamStatus;
          return {
            ...prev,
            nodes: nextNodes,
            upstreamStatus: nextUpstreamStatus,
            config: prev.config
              ? {
                  ...prev.config,
                  upstreamServers: nextConfigServers,
                }
              : prev.config,
          };
        });
      }

      if (stats) {
        setStats((prev: any) => {
          if (!prev) return prev;
          const nextUpstreamServers = prev.upstreamServers
            ? updateServerList(prev.upstreamServers)
            : prev.upstreamServers;
          return {
            ...prev,
            upstreamServers: nextUpstreamServers,
          };
        });
      }

      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(adminKey ? { 'x-admin-key': adminKey } : {}),
        };
        const res = await fetch(`/api/admin/upstream/${serverIndex}/toggle`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ enabled: nextEnabled }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(
            errData.error || t('dashboard.nodeToggleFailed', '切换节点状态失败，请重试')
          );
        }

        const data = await res.json();
        if (data.config) {
          setStatus((prev: any) =>
            prev
              ? {
                  ...prev,
                  config: data.config,
                  nodes: data.nodes || prev.nodes,
                  upstreamStatus: data.nodes || prev.upstreamStatus,
                }
              : prev
          );
        }
        if (data.nodes) {
          setStats((prev: any) => (prev ? { ...prev, upstreamServers: data.nodes } : prev));
        }
        fetchProbe(true);
      } catch (err: unknown) {
        setStatus(prevStatus);
        setStats(prevStats);
        const errMsg = err instanceof Error ? err.message : String(err);
        toast.error(errMsg || t('dashboard.nodeToggleFailed', '切换节点状态失败，请重试'));
      } finally {
        setTogglingIndexes((prev) => {
          const next = { ...prev };
          delete next[serverIndex];
          return next;
        });
      }
    },
    [upstreamServers, status, stats, adminKey, t, fetchProbe, toast]
  );

  if (initialLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-72 text-[var(--text-muted)] space-y-3">
        <div className="w-8 h-8 border-2 border-[var(--accent-soft-border)] border-t-[var(--accent-fill)] rounded-full animate-spin"></div>
        <span className="text-xs font-mono tracking-wide text-[var(--text-muted)]">
          {t('dashboard.loading')}
        </span>
      </div>
    );
  }

  const bucketMinutes =
    typeof stats?.bucketMinutes === 'number' && stats.bucketMinutes > 0 ? stats.bucketMinutes : 60;
  const bucketUnitLabel =
    bucketMinutes >= 60
      ? `${Math.round(bucketMinutes / 60)}${t('dashboard.bucketHourUnit', '小时')}`
      : `${bucketMinutes}${t('dashboard.bucketMinuteUnit', '分钟')}`;

  // Responsive pixel SVG dimensions & margins
  const svgWidth = chartSize.width;
  const svgHeight = chartSize.height;
  const paddingLeft = 56;
  const paddingRight = 24;
  const paddingTop = 18;
  const paddingBottom = 28;
  const plottingWidth = Math.max(120, svgWidth - paddingLeft - paddingRight);
  const plottingHeight = Math.max(80, svgHeight - paddingTop - paddingBottom);
  const yMin = paddingTop;
  const yMax = svgHeight - paddingBottom;
  const slotWidth = N > 0 ? plottingWidth / N : plottingWidth;
  const barWidth = computeAdaptiveBarWidth(plottingWidth, N);
  const barRadius = Math.min(3, barWidth * 0.25);
  const guideWidth = Math.min(slotWidth, Math.max(barWidth + 6, slotWidth * 0.88));

  // Helper: Get slot-centered X coordinate for a timeSeries index
  const getX = (index: number) => getSlotCenterX(index, N, paddingLeft, plottingWidth);

  // Synchronized hover calculations for Mouse & Touch
  const updateHoveredIndex = (clientX: number, target: SVGSVGElement) => {
    if (N === 0) return;
    const rect = target.getBoundingClientRect();
    const mouseX = clientX - rect.left;
    const svgX = (mouseX / rect.width) * svgWidth;
    const relativeX = svgX - paddingLeft;
    setHoveredIndex(resolveHoveredSlotIndex(relativeX, N, plottingWidth));
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    updateHoveredIndex(e.clientX, e.currentTarget);
  };

  const handleTouchMove = (e: React.TouchEvent<SVGSVGElement>) => {
    if (e.touches.length > 0) {
      updateHoveredIndex(e.touches[0].clientX, e.currentTarget);
    }
  };

  const handleMouseLeave = () => {
    setHoveredIndex(null);
  };

  // Determine collision-free X-axis labels dynamically based on available width
  const firstBucketDate =
    N > 0 && timeSeries[0].time.includes(' ') ? timeSeries[0].time.split(' ')[0] : '';
  const lastBucketDate =
    N > 0 && timeSeries[N - 1].time.includes(' ') ? timeSeries[N - 1].time.split(' ')[0] : '';
  const isMultiDaySeries = Boolean(
    firstBucketDate && lastBucketDate && firstBucketDate !== lastBucketDate
  );
  const labelIndices = computeXAxisLabelIndices(N, plottingWidth, isMultiDaySeries ? 72 : 58);

  // Volume Chart calculations
  const maxVolume = Math.max(...timeSeries.map((p) => p.total), 0);
  const volumeTickSet = computeNiceTicks(maxVolume, 4, 4);
  const volumeLimit = volumeTickSet.max;
  const getYVolume = (v: number) => yMax - (v / volumeLimit) * plottingHeight;

  // Latency Chart calculations
  let maxLatency = 0;
  timeSeries.forEach((p) => {
    if (p.modelDurations) {
      Object.values(p.modelDurations).forEach((dur) => {
        if (dur > maxLatency) maxLatency = dur;
      });
    }
    if (p.avgDurationMs > maxLatency) maxLatency = p.avgDurationMs;
  });
  const latencyTickSet = computeNiceTicks(maxLatency, 4, 100);
  const latencyLimit = latencyTickSet.max;
  const getYLatency = (v: number) => yMax - (v / latencyLimit) * plottingHeight;

  // Model Distribution Chart calculations (normalized base models, sorted by volume desc)
  const modelTotalsMap: Record<string, number> = {};
  timeSeries.forEach((p) => {
    if (!p.models) return;
    for (const [rawModel, num] of Object.entries(p.models)) {
      const baseModel = normalizeModelName(rawModel).baseModel;
      modelTotalsMap[baseModel] = (modelTotalsMap[baseModel] || 0) + (Number(num) || 0);
    }
  });
  const allModels = Object.keys(modelTotalsMap).sort(
    (a, b) => (modelTotalsMap[b] || 0) - (modelTotalsMap[a] || 0) || a.localeCompare(b)
  );

  // Token Chart calculations (normalized base models, sorted by token volume desc)
  const modelTokenTotalsMap: Record<string, number> = {};
  timeSeries.forEach((p) => {
    if (!p.modelTokens) return;
    for (const [rawModel, tok] of Object.entries(p.modelTokens)) {
      const baseModel = normalizeModelName(rawModel).baseModel;
      modelTokenTotalsMap[baseModel] =
        (modelTokenTotalsMap[baseModel] || 0) + (Number(tok?.totalTokens) || 0);
    }
  });
  const tokenModels = Object.keys(modelTokenTotalsMap)
    .filter((m) => modelTokenTotalsMap[m] > 0)
    .sort(
      (a, b) => (modelTokenTotalsMap[b] || 0) - (modelTokenTotalsMap[a] || 0) || a.localeCompare(b)
    );

  const getBucketTotalTokens = (p: TimeSeriesPoint): number => {
    if (typeof p.totalTokens === 'number' && Number.isFinite(p.totalTokens)) {
      return Math.max(0, p.totalTokens);
    }
    if (p.tokens && typeof p.tokens.totalTokens === 'number') {
      return Math.max(0, p.tokens.totalTokens);
    }
    if (p.modelTokens) {
      let sum = 0;
      for (const tok of Object.values(p.modelTokens)) {
        sum += Number(tok?.totalTokens) || 0;
      }
      return Math.max(0, sum);
    }
    return 0;
  };

  const maxTokens = Math.max(...timeSeries.map(getBucketTotalTokens), 0);
  const tokensTickSet = computeNiceTicks(maxTokens, 4, 1000);
  const tokensLimit = tokensTickSet.max;
  const getYTokens = (v: number) => yMax - (v / tokensLimit) * plottingHeight;

  const chartPalette =
    getDashboardModelPalette(resolvedTheme) || DASHBOARD_MODEL_PALETTES[resolvedTheme];
  const chartPrimaryColor = resolvedTheme === 'dark' ? '#60A5FA' : '#2563EB';
  const chartPrimaryTokenColor = resolvedTheme === 'dark' ? '#22D3EE' : '#0891B2';
  const getModelColor = (_modelName: string, index: number) => {
    return chartPalette[index % chartPalette.length];
  };
  const getStableModelColor = (modelName: string, fallbackIndex: number) => {
    const idx = allModels.indexOf(modelName);
    return getModelColor(modelName, idx >= 0 ? idx : fallbackIndex);
  };

  const getModelBucketTokens = (p: TimeSeriesPoint, baseModel: string): number => {
    if (!p.modelTokens) return 0;
    let total = 0;
    for (const [rawModel, tok] of Object.entries(p.modelTokens)) {
      if (normalizeModelName(rawModel).baseModel === baseModel) {
        total += Number(tok?.totalTokens) || 0;
      }
    }
    return total;
  };

  const getModelBucketCount = (p: TimeSeriesPoint, baseModel: string): number => {
    if (!p.models) return 0;
    let count = 0;
    for (const [rawModel, num] of Object.entries(p.models)) {
      if (normalizeModelName(rawModel).baseModel === baseModel) {
        count += Number(num) || 0;
      }
    }
    return count;
  };

  const getModelBucketLatency = (p: TimeSeriesPoint, baseModel: string): number => {
    if (!p.modelDurations) return 0;
    let totalDur = 0;
    let count = 0;
    for (const [rawModel, dur] of Object.entries(p.modelDurations)) {
      if (normalizeModelName(rawModel).baseModel === baseModel) {
        totalDur += Number(dur) || 0;
        count += 1;
      }
    }
    return count > 0 ? Math.round(totalDur / count) : 0;
  };

  // Stacked/Bar top-rounded path generator
  const getRoundedTopBarPath = (x: number, y: number, w: number, h: number, r: number) => {
    if (h <= 0) return '';
    const radius = Math.min(r, h, w / 2);
    if (radius <= 0) {
      return `M ${x} ${y + h} L ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} Z`;
    }
    return `
      M ${x} ${y + h}
      L ${x} ${y + radius}
      A ${radius} ${radius} 0 0 1 ${x + radius} ${y}
      L ${x + w - radius} ${y}
      A ${radius} ${radius} 0 0 1 ${x + w} ${y + radius}
      L ${x + w} ${y + h}
      Z
    `
      .replace(/\s+/g, ' ')
      .trim();
  };

  // Hairline solid horizontal grid lines using nice ticks
  const renderGridLines = (ticks: number[], limit: number, formatVal: (v: number) => string) => {
    return ticks.map((tick, i) => {
      const y = yMax - (tick / limit) * plottingHeight;
      const formatted = formatVal(tick);
      return (
        <g key={i}>
          <line
            x1={paddingLeft}
            y1={y}
            x2={svgWidth - paddingRight}
            y2={y}
            stroke="var(--chart-grid)"
            strokeWidth="1"
          />
          <text
            x={paddingLeft - 10}
            y={y + 4}
            textAnchor="end"
            fill="var(--chart-axis)"
            className="text-[11px] font-mono tabular-nums select-none"
          >
            {formatted}
          </text>
        </g>
      );
    });
  };

  const getModelLatencyPaths = (modelName: string) => {
    if (N === 0) return [];
    const points = timeSeries.map((p, i) => {
      const dur = getModelBucketLatency(p, modelName);
      return dur > 0 ? { x: getX(i), y: getYLatency(dur) } : null;
    });
    return getSegmentedBezierPaths(points);
  };

  // Calculations for APM KPI Cards
  const totalLogsCount = stats?.totalLogs || 0;
  const totalSuccessCount = stats?.successCount || 0;
  const totalErrorCount = stats?.errorCount || 0;
  const availabilityRate =
    totalLogsCount > 0 ? ((totalSuccessCount / totalLogsCount) * 100).toFixed(2) : '100.00';
  const cacheHitRate = computeCacheHitRate(tokenTotals.inputTokens, tokenTotals.cachedTokens);
  const avgTokensPerReq =
    totalSuccessCount > 0 && tokenTotals.totalTokens > 0
      ? Math.round(tokenTotals.totalTokens / totalSuccessCount)
      : null;
  const formatTokenShare = (part: number): string =>
    tokenTotals.totalTokens > 0 ? `${((part / tokenTotals.totalTokens) * 100).toFixed(1)}%` : '-';
  const avgLatency = stats ? stats.avgDurationMs : 0;
  const hasLatencySample = Boolean(
    stats &&
    (typeof stats.sampleSize === 'number'
      ? stats.sampleSize > 0
      : totalLogsCount > 0 && avgLatency > 0)
  );
  const latencyMeta = getLlmLatencyMeta(hasLatencySample ? avgLatency : null);
  const latencyQuality =
    latencyMeta.tier === 'fast'
      ? t('dashboard.excellent', '极佳')
      : latencyMeta.tier === 'normal'
        ? t('dashboard.good', '良好')
        : latencyMeta.tier === 'medium'
          ? t('dashboard.fair', '偏慢')
          : latencyMeta.tier === 'slow'
            ? t('dashboard.slow', '缓慢')
            : null;
  const latencyQualityColor = latencyMeta.badgeClass;
  const deployedAtLabel = (() => {
    if (!status?.deployedAt) return null;
    const ms = Date.parse(status.deployedAt);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${min}`;
  })();

  return (
    <div className="space-y-5 sm:space-y-6 max-w-7xl mx-auto font-sans pb-8">
      {/* Unified Enterprise Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold text-[var(--text-primary)] tracking-tight">
            {t('dashboard.title')}
          </h2>
          <div className="flex items-center space-x-2 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center space-x-1.5">
              <span className={`w-2 h-2 rounded-full ${serverHealthState.dotColor}`} />
              <span className="font-medium text-[var(--text-primary)]">
                {serverHealthState.label}
              </span>
            </span>
            {probeData && (
              <span className="text-[var(--text-muted)] font-mono tabular-nums">
                · {probeData.healthyCount}/{probeData.total}
              </span>
            )}
            {probing && (
              <span className="inline-flex items-center space-x-1 text-[var(--accent-text)]">
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>{t('dashboard.probing', '探测中...')}</span>
              </span>
            )}
          </div>
        </div>

        {/* Time Range Selector + Local Refresh */}
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="ui-tab-container flex-1 sm:flex-initial justify-between sm:justify-start">
            {(['today', 6, 12, 24, 48] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`ui-tab-pill font-sans tabular-nums px-2.5 sm:px-3 py-1 text-xs flex-1 sm:flex-initial text-center ${
                  range === r ? 'ui-tab-pill-active' : ''
                }`}
              >
                {r === 'today' ? t('dashboard.rangeToday') : t(`dashboard.range${r}h`)}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="dashboard-refresh-btn"
            onClick={() => {
              void fetchStatus();
              void fetchStats(range);
              fetchProbe(true);
            }}
            disabled={initialLoading || statsRefreshing || probing}
            title={t('logs.refresh', '刷新')}
            aria-label={t('logs.refresh', '刷新')}
            className="ui-btn-secondary h-8 w-8 inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                statsRefreshing || probing ? 'animate-spin text-[var(--accent-text)]' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {/* Tier 1: Seamless 4-Column Enterprise Metric Strip */}
      <div
        data-testid="dashboard-metric-strip"
        className={`ui-card overflow-hidden grid grid-cols-2 lg:grid-cols-4 transition-opacity duration-150 ${
          statsRefreshing ? 'opacity-70' : 'opacity-100'
        }`}
      >
        {/* Slot 1: Total Requests & Throughput */}
        <div className="p-4 sm:p-5 flex flex-col justify-between min-w-0 border-b border-r border-[var(--border-subtle)] lg:border-b-0 hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[var(--text-secondary)] text-xs font-medium">
              {t('dashboard.totalTransactions')}
            </span>
            <BarChart3 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          </div>
          <div className="text-[26px] sm:text-[28px] leading-tight font-semibold tracking-tight text-[var(--text-primary)]">
            {totalLogsCount.toLocaleString()}
          </div>
          <div className="text-xs text-[var(--text-secondary)] mt-2.5 flex items-center space-x-1.5 truncate">
            <span>{t('dashboard.avgThroughput')}:</span>
            <span className="text-[var(--text-primary)] font-mono font-medium tabular-nums">
              {formatThroughput(totalLogsCount, range)}
            </span>
          </div>
        </div>

        {/* Slot 2: Average Latency */}
        <div className="p-4 sm:p-5 flex flex-col justify-between min-w-0 border-b border-[var(--border-subtle)] lg:border-b-0 lg:border-r hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[var(--text-secondary)] text-xs font-medium">
              {t('dashboard.averageLatency')}
            </span>
            <Clock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline space-x-1">
              <span className="text-[26px] sm:text-[28px] leading-tight font-semibold tracking-tight text-[var(--text-primary)]">
                {avgLatency.toLocaleString()}
              </span>
              <span className="text-xs font-mono text-[var(--text-muted)]">ms</span>
            </div>
            {latencyQuality && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium shrink-0 ${latencyQualityColor}`}
              >
                {latencyQuality}
              </span>
            )}
          </div>
          <div className="text-xs text-[var(--text-secondary)] mt-2.5 truncate">
            {t('dashboard.upstreamTimeoutLimit').replace(
              '{limit}',
              String(cfg.upstreamTimeoutMs || 180000)
            )}
          </div>
        </div>

        {/* Slot 3: Service Availability */}
        <div className="p-4 sm:p-5 flex flex-col justify-between min-w-0 border-r border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[var(--text-secondary)] text-xs font-medium">
              {t('dashboard.serviceAvailability')}
            </span>
            <ShieldCheck className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          </div>
          <div className="text-[26px] sm:text-[28px] leading-tight font-semibold tracking-tight text-[var(--text-primary)]">
            {availabilityRate}%
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="w-full bg-emerald-500/15 h-[3px] rounded-full overflow-hidden flex">
              <div
                className="bg-emerald-500 dark:bg-gradient-to-r dark:from-emerald-500 dark:to-emerald-400 dark:shadow-[0_0_8px_rgba(52,211,153,0.45)] h-full rounded-full transition-all"
                style={{ width: `${availabilityRate}%` }}
              />
            </div>
            <div className="flex justify-between items-center text-[11px] text-[var(--text-secondary)] tabular-nums">
              <span>
                {t('dashboard.successCountLabel')}: {totalSuccessCount}
              </span>
              <span
                className={
                  totalErrorCount > 0 ? 'text-rose-700 dark:text-rose-400 font-medium' : ''
                }
              >
                {t('dashboard.errorCountLabel')}: {totalErrorCount}
              </span>
            </div>
          </div>
        </div>

        {/* Slot 4: Gateway Uptime */}
        <div className="p-4 sm:p-5 flex flex-col justify-between min-w-0 hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[var(--text-secondary)] text-xs font-medium">
              {t('dashboard.uptime')}
            </span>
            <Activity className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          </div>
          <div className="text-[26px] sm:text-[28px] leading-tight font-semibold tracking-tight text-[var(--text-primary)] truncate">
            {status ? formatUptime(status.uptime) : 'N/A'}
          </div>
          <div className="text-xs text-[var(--text-secondary)] mt-2.5 flex items-center justify-between gap-2">
            <span className="truncate">
              {deployedAtLabel
                ? `${t('dashboard.deployedAtLabel', '部署')}: ${deployedAtLabel}`
                : t('dashboard.localGatewayRuntime', '本地网关运行时')}
            </span>
            {probeData && (
              <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0 tabular-nums">
                {probeData.healthyCount}/{probeData.total}{' '}
                {t('dashboard.nodesHealthyShort', '节点在线')}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Tier 1b: Compact Token Usage Summary Strip */}
      <div
        data-testid="dashboard-token-strip"
        className={`ui-card overflow-hidden grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 transition-opacity duration-150 ${
          statsRefreshing ? 'opacity-70' : 'opacity-100'
        }`}
      >
        {/* Slot 1: Total Tokens */}
        <div className="col-span-2 sm:col-span-1 px-4 py-3 sm:px-5 sm:py-3.5 flex flex-col justify-between min-w-0 border-b border-[var(--border-subtle)] sm:border-r lg:border-b-0 hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[var(--text-secondary)] text-xs font-medium truncate">
              {t('dashboard.totalTokensLabel', '区间总 Token')}
            </span>
            <Zap className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          </div>
          <div
            className="text-lg sm:text-xl leading-tight font-semibold tracking-tight tabular-nums text-[var(--text-primary)]"
            title={tokenTotals.totalTokens.toLocaleString()}
          >
            {formatTokenCount(tokenTotals.totalTokens)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1.5 truncate font-mono tabular-nums">
            {avgTokensPerReq !== null
              ? `${t('dashboard.avgTokensPerReqLabel', '均/请求')}: ${formatTokenCount(avgTokensPerReq)}`
              : '-'}
          </div>
        </div>

        {/* Slot 2: Input Tokens */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex flex-col justify-between min-w-0 border-b border-r border-[var(--border-subtle)] lg:border-b-0 hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[var(--text-secondary)] text-xs font-medium truncate">
              {t('dashboard.inputTokensLabel', '输入 Token')}
            </span>
          </div>
          <div
            className="text-lg sm:text-xl leading-tight font-semibold tracking-tight tabular-nums text-[var(--text-primary)]"
            title={tokenTotals.inputTokens.toLocaleString()}
          >
            {formatTokenCount(tokenTotals.inputTokens)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1.5 truncate font-mono tabular-nums">
            {tokenTotals.totalTokens > 0
              ? `${formatTokenShare(tokenTotals.inputTokens)}${
                  tokenTotals.cachedTokens > 0
                    ? ` · ${t('dashboard.cacheInclusiveNote', '含缓存')}`
                    : ''
                }`
              : '-'}
          </div>
        </div>

        {/* Slot 3: Output Tokens */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex flex-col justify-between min-w-0 border-b border-[var(--border-subtle)] lg:border-b-0 lg:border-r hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[var(--text-secondary)] text-xs font-medium truncate">
              {t('dashboard.outputTokensLabel', '输出 Token')}
            </span>
          </div>
          <div
            className="text-lg sm:text-xl leading-tight font-semibold tracking-tight tabular-nums text-[var(--text-primary)]"
            title={tokenTotals.outputTokens.toLocaleString()}
          >
            {formatTokenCount(tokenTotals.outputTokens)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1.5 truncate font-mono tabular-nums">
            {formatTokenShare(tokenTotals.outputTokens)}
          </div>
        </div>

        {/* Slot 4: Thinking Tokens */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex flex-col justify-between min-w-0 border-r border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[var(--text-secondary)] text-xs font-medium truncate">
              {t('dashboard.thoughtsTokensLabel', '思考 Token')}
            </span>
          </div>
          <div
            className={`text-lg sm:text-xl leading-tight font-semibold tracking-tight tabular-nums ${
              tokenTotals.thoughtsTokens > 0
                ? 'text-purple-700 dark:text-purple-300'
                : 'text-[var(--text-primary)]'
            }`}
            title={tokenTotals.thoughtsTokens.toLocaleString()}
          >
            {formatTokenCount(tokenTotals.thoughtsTokens)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1.5 truncate font-mono tabular-nums">
            {tokenTotals.thoughtsTokens > 0 ? formatTokenShare(tokenTotals.thoughtsTokens) : '-'}
          </div>
        </div>

        {/* Slot 5: Cached Tokens */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex flex-col justify-between min-w-0 hover:bg-[var(--bg-surface-hover)] transition-colors">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[var(--text-secondary)] text-xs font-medium truncate">
              {t('dashboard.cachedTokensLabel', '缓存命中')}
            </span>
          </div>
          <div
            className={`text-lg sm:text-xl leading-tight font-semibold tracking-tight tabular-nums ${
              tokenTotals.cachedTokens > 0
                ? 'text-cyan-700 dark:text-cyan-400'
                : 'text-[var(--text-primary)]'
            }`}
            title={tokenTotals.cachedTokens.toLocaleString()}
          >
            {formatTokenCount(tokenTotals.cachedTokens)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1.5 truncate font-mono tabular-nums">
            {cacheHitRate !== null
              ? `${t('dashboard.cacheHitRateLabel', '命中率')}: ${cacheHitRate.toFixed(1)}%`
              : '-'}
          </div>
        </div>
      </div>

      {/* Tier 2: Unified Full-Width Interactive APM Chart */}
      <div className="ui-card p-3.5 sm:p-6 relative flex flex-col transition-colors group">
        {statsRefreshing && (
          <div
            data-testid="dashboard-stats-loading-bar"
            aria-hidden="true"
            className="absolute top-0 left-0 right-0 h-[2px] bg-[var(--accent-soft-bg)] overflow-hidden rounded-t-xl z-20 pointer-events-none"
          >
            <div className="ui-indeterminate-bar" />
          </div>
        )}
        {/* Unified APM Toolbar Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between mb-4 gap-3">
          {/* Left: View Switcher Tabs & Active Metric Preview */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="ui-tab-container text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setChartViewTab('volume');
                  setFocusedModel(null);
                }}
                className={`ui-tab-pill px-3 py-1 flex items-center space-x-1.5 ${
                  chartViewTab === 'volume' ? 'ui-tab-pill-active' : ''
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>{t('dashboard.chartVolumeTab', '请求量')}</span>
              </button>
              <button
                type="button"
                onClick={() => setChartViewTab('latency')}
                className={`ui-tab-pill px-3 py-1 flex items-center space-x-1.5 ${
                  chartViewTab === 'latency' ? 'ui-tab-pill-active' : ''
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{t('dashboard.chartLatencyTab', '响应延迟')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setChartViewTab('tokens');
                  setFocusedModel(null);
                }}
                className={`ui-tab-pill px-3 py-1 flex items-center space-x-1.5 ${
                  chartViewTab === 'tokens' ? 'ui-tab-pill-active' : ''
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{t('dashboard.chartTokensTab', 'Token 用量')}</span>
              </button>
            </div>

            {/* Subtitle / Metric Preview (Static Anti-Shift) */}
            <div className="text-xs font-mono text-[var(--text-secondary)] pl-2 border-l border-[var(--border-subtle)] flex items-center space-x-2">
              {chartViewTab === 'volume' ? (
                <>
                  <span className="text-[var(--text-secondary)]">
                    {t('dashboard.totalReqsLabel', '区间总请求')}:
                  </span>
                  <span className="font-bold text-[var(--accent-text)] tabular-nums">
                    {totalLogsCount.toLocaleString()}
                  </span>
                </>
              ) : chartViewTab === 'tokens' ? (
                <>
                  <span className="text-[var(--text-secondary)]">
                    {t('dashboard.totalTokensLabel', '区间总 Token')}:
                  </span>
                  <span
                    className="font-bold text-cyan-700 dark:text-cyan-400 tabular-nums"
                    title={tokenTotals.totalTokens.toLocaleString()}
                  >
                    {formatTokenCount(tokenTotals.totalTokens)}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[var(--text-secondary)]">
                    {t('dashboard.averageLatency', '总体平均延迟')}:
                  </span>
                  <span className="font-bold text-violet-700 dark:text-purple-400 tabular-nums">
                    {avgLatency} ms
                  </span>
                </>
              )}
              <span
                data-testid="dashboard-bucket-badge"
                className="ui-badge-neutral px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums"
                title={t('dashboard.bucketGranularity', '统计粒度')}
              >
                {bucketUnitLabel}
              </span>
            </div>
          </div>

          {/* Right: Sub-controls & Model Legends */}
          <div className="flex flex-wrap items-center gap-2.5">
            {focusedModel && (
              <button
                type="button"
                onClick={() => setFocusedModel(null)}
                className="text-[10px] font-mono px-2 py-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                重置
              </button>
            )}

            {/* Model Legend with Interactive Focus */}
            {(chartViewTab === 'tokens' ? tokenModels.length >= 2 : allModels.length >= 2) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-2 border-l border-[var(--border-subtle)]">
                {(chartViewTab === 'tokens' ? tokenModels : allModels).map((model, idx) => {
                  const mColor =
                    chartViewTab === 'tokens'
                      ? getStableModelColor(model, idx)
                      : getModelColor(model, idx);
                  const isFocused = focusedModel === model;
                  const isDimmed = focusedModel !== null && !isFocused;
                  const modelCount =
                    chartViewTab === 'tokens'
                      ? modelTokenTotalsMap[model] || 0
                      : modelTotalsMap[model] || 0;
                  const formattedCount =
                    chartViewTab === 'tokens'
                      ? formatTokenCount(modelCount)
                      : formatCompactCount(modelCount);
                  return (
                    <button
                      key={model}
                      type="button"
                      onMouseEnter={() => setFocusedModel(model)}
                      onMouseLeave={() => setFocusedModel(null)}
                      onClick={() => setFocusedModel(focusedModel === model ? null : model)}
                      className={`flex items-center space-x-1.5 py-0.5 text-[11px] transition-opacity ${
                        isFocused
                          ? 'opacity-100 font-semibold text-[var(--text-primary)]'
                          : isDimmed
                            ? 'opacity-35 text-[var(--text-secondary)] hover:opacity-75'
                            : 'opacity-85 text-[var(--text-secondary)] hover:opacity-100 hover:text-[var(--text-primary)]'
                      }`}
                      title={`${model} (${modelCount.toLocaleString()})`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: mColor }}
                      />
                      <span className="font-mono truncate max-w-[110px] sm:max-w-[150px]">
                        {model}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                        {formattedCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Chart Visualization Area (Dedicated plot height unaffected by legend wrap) */}
        {N === 0 ? (
          <div className="h-[210px] sm:h-[260px] flex items-center justify-center text-[var(--text-muted)] text-xs italic bg-[var(--bg-surface)] rounded-lg border border-[var(--border-subtle)]">
            {t('dashboard.noData')}
          </div>
        ) : (
          <div
            className={`relative w-full min-w-0 h-[210px] sm:h-[260px] transition-opacity duration-150 ${
              statsRefreshing ? 'opacity-65' : 'opacity-100'
            }`}
          >
            <div ref={chartWrapperRef} className="w-full h-full relative">
              <svg
                width={svgWidth}
                height={svgHeight}
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full h-full overflow-visible touch-none"
                onMouseMove={handleMouseMove}
                onMouseLeave={handleMouseLeave}
                onTouchStart={handleTouchMove}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleMouseLeave}
              >
                <defs>
                  <linearGradient id="volumeBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chartPrimaryColor} stopOpacity="0.95" />
                    <stop
                      offset="100%"
                      stopColor={resolvedTheme === 'dark' ? '#3b82f6' : '#1d4ed8'}
                      stopOpacity="0.70"
                    />
                  </linearGradient>
                  <linearGradient id="volumeBarHoverGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor={resolvedTheme === 'dark' ? '#93c5fd' : '#3b82f6'}
                      stopOpacity="1"
                    />
                    <stop offset="100%" stopColor={chartPrimaryColor} stopOpacity="0.85" />
                  </linearGradient>
                  <linearGradient id="volumeAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chartPrimaryColor} stopOpacity="0.40" />
                    <stop offset="80%" stopColor={chartPrimaryColor} stopOpacity="0.05" />
                    <stop offset="100%" stopColor={chartPrimaryColor} stopOpacity="0.0" />
                  </linearGradient>
                  <linearGradient id="latencyAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor={resolvedTheme === 'dark' ? '#a78bfa' : '#7c3aed'}
                      stopOpacity="0.25"
                    />
                    <stop
                      offset="80%"
                      stopColor={resolvedTheme === 'dark' ? '#a78bfa' : '#7c3aed'}
                      stopOpacity="0.04"
                    />
                    <stop
                      offset="100%"
                      stopColor={resolvedTheme === 'dark' ? '#a78bfa' : '#7c3aed'}
                      stopOpacity="0.0"
                    />
                  </linearGradient>
                </defs>

                {/* Gridlines */}
                {chartViewTab === 'volume'
                  ? renderGridLines(volumeTickSet.ticks, volumeLimit, formatCompactCount)
                  : chartViewTab === 'tokens'
                    ? renderGridLines(tokensTickSet.ticks, tokensLimit, formatCompactCount)
                    : renderGridLines(latencyTickSet.ticks, latencyLimit, formatLatencyTick)}

                {/* X-axis baseline */}
                <line
                  x1={paddingLeft}
                  y1={yMax}
                  x2={svgWidth - paddingRight}
                  y2={yMax}
                  stroke="var(--chart-grid)"
                  strokeWidth="1"
                />

                {/* VIEW 1: Volume Mode - Multi-Model Stacked Bars */}
                {chartViewTab === 'volume' &&
                  timeSeries.map((p, i) => {
                    const x = getX(i) - barWidth / 2;
                    const isHovered = hoveredIndex === i;
                    const segments = getStackedBarSegments(
                      p,
                      allModels,
                      getModelBucketCount,
                      volumeLimit,
                      plottingHeight,
                      yMax,
                      2
                    );

                    return (
                      <g key={i}>
                        {/* Column Hover Background Guide */}
                        {isHovered && (
                          <rect
                            x={getX(i) - guideWidth / 2}
                            y={yMin}
                            width={guideWidth}
                            height={plottingHeight}
                            fill={
                              resolvedTheme === 'dark'
                                ? 'rgba(96, 165, 250, 0.08)'
                                : 'rgba(37, 99, 235, 0.06)'
                            }
                            rx="4"
                            className="pointer-events-none"
                          />
                        )}

                        {/* Stacked multi-model segments */}
                        {segments.length > 0
                          ? segments.map((seg, sIdx) => {
                              const mIdx = allModels.indexOf(seg.model);
                              const color = getModelColor(seg.model, mIdx >= 0 ? mIdx : 0);
                              const isTop = sIdx === segments.length - 1;
                              const isFocused = focusedModel === seg.model;
                              const isDimmed = focusedModel !== null && !isFocused;
                              const opacity = isDimmed ? 0.22 : isHovered ? 1 : 0.9;
                              return isTop ? (
                                <path
                                  key={`seg-${seg.model}-${i}`}
                                  d={getRoundedTopBarPath(
                                    x,
                                    seg.y,
                                    barWidth,
                                    seg.height,
                                    Math.min(4, barRadius * 1.35)
                                  )}
                                  fill={color}
                                  className="transition-all duration-150"
                                  style={{ opacity }}
                                />
                              ) : (
                                <rect
                                  key={`seg-${seg.model}-${i}`}
                                  x={x}
                                  y={seg.y}
                                  width={barWidth}
                                  height={seg.height}
                                  fill={color}
                                  className="transition-all duration-150"
                                  style={{ opacity }}
                                />
                              );
                            })
                          : p.total > 0
                            ? (() => {
                                const h = (p.total / volumeLimit) * plottingHeight;
                                const y = yMax - h;
                                return (
                                  <path
                                    d={getRoundedTopBarPath(
                                      x,
                                      y,
                                      barWidth,
                                      h,
                                      Math.min(4, barRadius * 1.35)
                                    )}
                                    fill={
                                      isHovered ? 'url(#volumeBarHoverGrad)' : 'url(#volumeBarGrad)'
                                    }
                                    className="transition-all duration-150"
                                  />
                                );
                              })()
                            : null}
                      </g>
                    );
                  })}

                {/* VIEW 2: Latency Mode */}
                {chartViewTab === 'latency' && (
                  <>
                    {/* Overall Average Latency Smooth Area & Baseline Spline (gaps break cleanly) */}
                    {(() => {
                      const overallLatencyPoints = timeSeries.map((p, i) =>
                        p.avgDurationMs > 0 ? { x: getX(i), y: getYLatency(p.avgDurationMs) } : null
                      );
                      const areaPaths = getSegmentedBezierAreaPaths(overallLatencyPoints, yMax);
                      const splinePaths = getSegmentedBezierPaths(overallLatencyPoints);
                      return (
                        <g
                          className="transition-opacity duration-200"
                          style={{ opacity: focusedModel !== null ? 0.35 : 0.85 }}
                        >
                          {areaPaths.map((d, idx) => (
                            <path key={`lat-area-${idx}`} d={d} fill="url(#latencyAreaGrad)" />
                          ))}
                          {splinePaths.map((d, idx) => (
                            <path
                              key={`lat-base-${idx}`}
                              d={d}
                              fill="none"
                              stroke="var(--text-muted)"
                              strokeOpacity="0.45"
                              strokeWidth={focusedModel === null ? 1.5 : 1.25}
                              strokeDasharray="3 3"
                            />
                          ))}
                        </g>
                      );
                    })()}

                    {/* Polylines for each active model with interactive focus */}
                    {allModels.length > 0 ? (
                      allModels.map((model, idx) => {
                        const mPaths = getModelLatencyPaths(model);
                        const mColor = getModelColor(model, idx);
                        const isFocused = focusedModel === model;

                        return (
                          <g key={`latency-line-${model}`}>
                            {mPaths.map((d, segIdx) => (
                              <path
                                key={`latency-seg-${model}-${segIdx}`}
                                d={d}
                                fill="none"
                                stroke={mColor}
                                strokeWidth={isFocused ? 2.5 : 2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="transition-all duration-200"
                                style={{
                                  opacity: focusedModel === null ? 0.88 : isFocused ? 1 : 0.2,
                                }}
                              />
                            ))}
                            {timeSeries.map((p, i) => {
                              const dur = getModelBucketLatency(p, model);
                              if (dur <= 0) return null;
                              return (
                                <circle
                                  key={`dot-${model}-${i}`}
                                  cx={getX(i)}
                                  cy={getYLatency(dur)}
                                  r={isFocused ? 4 : 3}
                                  fill={mColor}
                                  stroke="var(--bg-surface)"
                                  strokeWidth="2"
                                  className="transition-all duration-200"
                                  style={{
                                    opacity: focusedModel === null ? 0.9 : isFocused ? 1 : 0.2,
                                  }}
                                />
                              );
                            })}
                          </g>
                        );
                      })
                    ) : (
                      <>
                        {getSegmentedBezierPaths(
                          timeSeries.map((p, i) =>
                            p.avgDurationMs > 0
                              ? { x: getX(i), y: getYLatency(p.avgDurationMs) }
                              : null
                          )
                        ).map((d, idx) => (
                          <path
                            key={`latency-fallback-${idx}`}
                            d={d}
                            fill="none"
                            stroke={chartPrimaryColor}
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        ))}
                      </>
                    )}
                  </>
                )}

                {/* VIEW 3: Tokens Mode - Multi-Model Stacked Bars */}
                {chartViewTab === 'tokens' &&
                  timeSeries.map((p, i) => {
                    const x = getX(i) - barWidth / 2;
                    const isHovered = hoveredIndex === i;
                    const bucketTokens = getBucketTotalTokens(p);
                    const segments = getStackedBarSegments(
                      p,
                      tokenModels,
                      getModelBucketTokens,
                      tokensLimit,
                      plottingHeight,
                      yMax,
                      2
                    );

                    return (
                      <g key={i}>
                        {/* Column Hover Background Guide */}
                        {isHovered && (
                          <rect
                            x={getX(i) - guideWidth / 2}
                            y={yMin}
                            width={guideWidth}
                            height={plottingHeight}
                            fill={
                              resolvedTheme === 'dark'
                                ? 'rgba(34, 211, 238, 0.08)'
                                : 'rgba(8, 145, 178, 0.06)'
                            }
                            rx="4"
                            className="pointer-events-none"
                          />
                        )}

                        {/* Stacked multi-model token segments */}
                        {segments.length > 0
                          ? segments.map((seg, sIdx) => {
                              const color = getStableModelColor(seg.model, sIdx);
                              const isTop = sIdx === segments.length - 1;
                              const isFocused = focusedModel === seg.model;
                              const isDimmed = focusedModel !== null && !isFocused;
                              const opacity = isDimmed ? 0.22 : isHovered ? 1 : 0.9;
                              return isTop ? (
                                <path
                                  key={`tok-seg-${seg.model}-${i}`}
                                  d={getRoundedTopBarPath(
                                    x,
                                    seg.y,
                                    barWidth,
                                    seg.height,
                                    Math.min(4, barRadius * 1.35)
                                  )}
                                  fill={color}
                                  className="transition-all duration-150"
                                  style={{ opacity }}
                                />
                              ) : (
                                <rect
                                  key={`tok-seg-${seg.model}-${i}`}
                                  x={x}
                                  y={seg.y}
                                  width={barWidth}
                                  height={seg.height}
                                  fill={color}
                                  className="transition-all duration-150"
                                  style={{ opacity }}
                                />
                              );
                            })
                          : bucketTokens > 0
                            ? (() => {
                                const h = (bucketTokens / tokensLimit) * plottingHeight;
                                const y = yMax - h;
                                return (
                                  <path
                                    d={getRoundedTopBarPath(
                                      x,
                                      y,
                                      barWidth,
                                      h,
                                      Math.min(4, barRadius * 1.35)
                                    )}
                                    fill={
                                      isHovered ? 'url(#volumeBarHoverGrad)' : 'url(#volumeBarGrad)'
                                    }
                                    className="transition-all duration-150"
                                  />
                                );
                              })()
                            : null}
                      </g>
                    );
                  })}

                {/* Common X-axis labels */}
                {labelIndices.map((idx, pos) => {
                  const rawTime = timeSeries[idx].time;
                  const prevShown = pos > 0 ? timeSeries[labelIndices[pos - 1]].time : null;
                  const displayLabel = formatXAxisTimeLabel(rawTime, prevShown, isMultiDaySeries);
                  return (
                    <text
                      key={idx}
                      x={getX(idx)}
                      y={yMax + 16}
                      textAnchor="middle"
                      fill="var(--chart-axis)"
                      className="text-[10px] font-mono select-none"
                    >
                      {displayLabel}
                    </text>
                  );
                })}

                {/* Common Active Hover Crosshair Line */}
                {hoveredIndex !== null && (
                  <line
                    x1={getX(hoveredIndex)}
                    y1={yMin}
                    x2={getX(hoveredIndex)}
                    y2={yMax}
                    stroke={
                      chartViewTab === 'volume'
                        ? resolvedTheme === 'dark'
                          ? 'rgba(96, 165, 250, 0.65)'
                          : 'rgba(37, 99, 235, 0.55)'
                        : chartViewTab === 'tokens'
                          ? resolvedTheme === 'dark'
                            ? 'rgba(34, 211, 238, 0.65)'
                            : 'rgba(8, 145, 178, 0.55)'
                          : resolvedTheme === 'dark'
                            ? 'rgba(167, 139, 250, 0.65)'
                            : 'rgba(124, 58, 237, 0.55)'
                    }
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                )}

                {/* Highlighted active node dots on hover */}
                {hoveredIndex !== null &&
                  timeSeries[hoveredIndex] &&
                  (chartViewTab === 'volume' ? (
                    (() => {
                      const p = timeSeries[hoveredIndex];
                      const segments = getStackedBarSegments(
                        p,
                        allModels,
                        getModelBucketCount,
                        volumeLimit,
                        plottingHeight,
                        yMax,
                        2
                      );
                      const marker = resolveStackedHoverMarker(
                        segments,
                        p.total,
                        focusedModel,
                        getYVolume,
                        getModelColor,
                        allModels,
                        chartPrimaryColor
                      );
                      if (!marker) return null;
                      return (
                        <circle
                          cx={getX(hoveredIndex)}
                          cy={marker.y}
                          r="4"
                          fill={marker.color}
                          stroke="var(--bg-surface)"
                          strokeWidth="2"
                        />
                      );
                    })()
                  ) : chartViewTab === 'tokens' ? (
                    (() => {
                      const p = timeSeries[hoveredIndex];
                      const bucketTokens = getBucketTotalTokens(p);
                      const segments = getStackedBarSegments(
                        p,
                        tokenModels,
                        getModelBucketTokens,
                        tokensLimit,
                        plottingHeight,
                        yMax,
                        2
                      );
                      const marker = resolveStackedHoverMarker(
                        segments,
                        bucketTokens,
                        focusedModel,
                        getYTokens,
                        getStableModelColor,
                        tokenModels,
                        chartPrimaryTokenColor
                      );
                      if (!marker) return null;
                      return (
                        <circle
                          cx={getX(hoveredIndex)}
                          cy={marker.y}
                          r="4"
                          fill={marker.color}
                          stroke="var(--bg-surface)"
                          strokeWidth="2"
                        />
                      );
                    })()
                  ) : allModels.length > 0 ? (
                    allModels.map((model, mIdx) => {
                      const dur = getModelBucketLatency(timeSeries[hoveredIndex], model);
                      if (dur <= 0) return null;
                      const mColor = getModelColor(model, mIdx);
                      const isFocused = focusedModel === model;
                      if (focusedModel !== null && !isFocused) return null;
                      return (
                        <circle
                          key={`hover-lat-${model}`}
                          cx={getX(hoveredIndex)}
                          cy={getYLatency(dur)}
                          r={isFocused ? 5 : 4}
                          fill={mColor}
                          stroke="var(--bg-surface)"
                          strokeWidth="2"
                        />
                      );
                    })
                  ) : timeSeries[hoveredIndex].avgDurationMs > 0 ? (
                    <circle
                      cx={getX(hoveredIndex)}
                      cy={getYLatency(timeSeries[hoveredIndex].avgDurationMs)}
                      r="4"
                      fill={chartPrimaryColor}
                      stroke="var(--bg-surface)"
                      strokeWidth="2"
                    />
                  ) : null)}
              </svg>

              {/* Glassmorphic Hover Tooltip Overlay */}
              {hoveredIndex !== null &&
                timeSeries[hoveredIndex] &&
                (() => {
                  const ratio = N > 1 ? (hoveredIndex + 0.5) / N : 0.5;
                  const isRightHalf = ratio > 0.5;
                  const percentX = Math.round(
                    ((getX(hoveredIndex) - paddingLeft) / plottingWidth) * 100
                  );

                  return (
                    <div
                      className={`absolute z-30 ui-popover p-3 text-xs pointer-events-none space-y-2 w-[calc(100%-2rem)] max-w-[280px] sm:max-w-[300px] transition-all duration-75 ${
                        isRightHalf ? 'right-2 sm:right-auto' : 'left-2 sm:left-auto'
                      }`}
                      style={{
                        top: '6%',
                        ...(typeof window !== 'undefined' && window.innerWidth >= 640
                          ? {
                              left: `${percentX}%`,
                              right: 'auto',
                              transform: isRightHalf ? 'translateX(-105%)' : 'translateX(5%)',
                            }
                          : {}),
                      }}
                    >
                      <div className="font-semibold text-[var(--text-primary)] font-mono border-b border-[var(--border-subtle)] pb-1.5 mb-1 flex items-center justify-between gap-2">
                        <span className="truncate">
                          {formatBucketRangeLabel(timeSeries[hoveredIndex].time, bucketMinutes)}
                        </span>
                        <span className="text-[10px] text-[var(--text-secondary)] tabular-nums shrink-0">
                          {chartViewTab === 'volume'
                            ? `${timeSeries[hoveredIndex].total} reqs`
                            : chartViewTab === 'tokens'
                              ? `${formatTokenCount(getBucketTotalTokens(timeSeries[hoveredIndex]))} tok`
                              : `${timeSeries[hoveredIndex].avgDurationMs} ms avg`}
                        </span>
                      </div>

                      {chartViewTab === 'tokens' ? (
                        (() => {
                          const pt = timeSeries[hoveredIndex];
                          const bucketTotalTokens = getBucketTotalTokens(pt);
                          const bucketInput = Number(pt.tokens?.inputTokens) || 0;
                          const bucketOutput = Number(pt.tokens?.outputTokens) || 0;
                          const bucketThoughts = Number(pt.tokens?.thoughtsTokens) || 0;
                          const bucketCached = Number(pt.tokens?.cachedTokens) || 0;
                          if (bucketTotalTokens === 0) {
                            return (
                              <div className="text-center text-[var(--text-muted)] italic py-1">
                                {t('dashboard.noTokensInPeriod', '该时段无 Token 记录')}
                              </div>
                            );
                          }
                          return (
                            <div className="space-y-1.5 font-mono">
                              <div className="flex justify-between items-center text-[11px]">
                                <span className="text-[var(--text-secondary)]">Total:</span>
                                <span className="font-bold text-cyan-700 dark:text-cyan-400 tabular-nums">
                                  {bucketTotalTokens.toLocaleString()}
                                </span>
                              </div>
                              <div className="flex justify-between items-center text-[11px]">
                                <span className="text-[var(--text-secondary)]">
                                  Input / Output:
                                </span>
                                <span className="tabular-nums text-[var(--text-primary)]">
                                  <span className="font-semibold">
                                    {bucketInput.toLocaleString()}
                                  </span>
                                  <span className="text-[var(--text-muted)] mx-1">/</span>
                                  <span className="font-semibold">
                                    {bucketOutput.toLocaleString()}
                                  </span>
                                </span>
                              </div>
                              {bucketThoughts > 0 && (
                                <div className="flex justify-between items-center text-[11px]">
                                  <span className="text-[var(--text-secondary)]">Thinking:</span>
                                  <span className="font-semibold text-purple-700 dark:text-purple-300 tabular-nums">
                                    {bucketThoughts.toLocaleString()}
                                  </span>
                                </div>
                              )}
                              {bucketCached > 0 && (
                                <div className="flex justify-between items-center text-[11px]">
                                  <span className="text-[var(--text-secondary)]">Cached:</span>
                                  <span className="font-semibold text-cyan-700 dark:text-cyan-400 tabular-nums">
                                    {bucketCached.toLocaleString()}
                                  </span>
                                </div>
                              )}

                              {tokenModels.length > 0 && (
                                <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1 max-h-36 overflow-y-auto no-scrollbar">
                                  {tokenModels.map((model, mIdx) => {
                                    const tok = getModelBucketTokens(pt, model);
                                    const mColor = getStableModelColor(model, mIdx);
                                    const percent =
                                      bucketTotalTokens > 0
                                        ? ((tok / bucketTotalTokens) * 100).toFixed(0)
                                        : '0';
                                    return (
                                      <div
                                        key={model}
                                        className="flex items-center justify-between gap-3 text-[11px]"
                                        title={`${model}: ${tok.toLocaleString()}`}
                                      >
                                        <div className="flex items-center space-x-1.5 min-w-0 text-[var(--text-secondary)]">
                                          <span
                                            className="w-1.5 h-1.5 rounded-full shrink-0"
                                            style={{ backgroundColor: mColor }}
                                          />
                                          <span className="truncate max-w-[130px]">{model}:</span>
                                        </div>
                                        <div className="flex items-center space-x-1.5 shrink-0 tabular-nums">
                                          <span className="font-semibold text-[var(--text-primary)]">
                                            {formatTokenCount(tok)}
                                          </span>
                                          <span className="text-[10px] text-[var(--text-muted)]">
                                            ({percent}%)
                                          </span>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })()
                      ) : timeSeries[hoveredIndex].total === 0 ? (
                        <div className="text-center text-[var(--text-muted)] italic py-1">
                          {chartViewTab === 'volume'
                            ? t('dashboard.noRequestsInPeriod')
                            : t('dashboard.noSampling')}
                        </div>
                      ) : chartViewTab === 'volume' ? (
                        <div className="space-y-1.5 font-mono">
                          <div className="flex justify-between items-center text-[11px]">
                            <span className="text-[var(--text-secondary)]">Total:</span>
                            <span className="font-bold text-[var(--accent-text)] tabular-nums">
                              {timeSeries[hoveredIndex].total}
                            </span>
                          </div>
                          <div className="flex justify-between items-center text-[11px]">
                            <span className="text-[var(--text-secondary)]">Success / Err:</span>
                            <span className="tabular-nums">
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                {timeSeries[hoveredIndex].success}
                              </span>
                              <span className="text-[var(--text-muted)] mx-1">/</span>
                              <span
                                className={`font-bold ${timeSeries[hoveredIndex].error > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-[var(--text-muted)]'}`}
                              >
                                {timeSeries[hoveredIndex].error}
                              </span>
                            </span>
                          </div>

                          {/* Model Breakdown in Volume Mode */}
                          {allModels.length > 0 && (
                            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1 max-h-36 overflow-y-auto no-scrollbar">
                              {allModels.map((model, mIdx) => {
                                const count = getModelBucketCount(timeSeries[hoveredIndex], model);
                                const mColor = getModelColor(model, mIdx);
                                const percent =
                                  timeSeries[hoveredIndex].total > 0
                                    ? ((count / timeSeries[hoveredIndex].total) * 100).toFixed(0)
                                    : '0';
                                return (
                                  <div
                                    key={model}
                                    className="flex items-center justify-between gap-3 text-[11px]"
                                    title={model}
                                  >
                                    <div className="flex items-center space-x-1.5 min-w-0 text-[var(--text-secondary)]">
                                      <span
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ backgroundColor: mColor }}
                                      />
                                      <span className="truncate max-w-[130px]">{model}:</span>
                                    </div>
                                    <div className="flex items-center space-x-1.5 shrink-0 tabular-nums">
                                      <span className="font-semibold text-[var(--text-primary)]">
                                        {count}
                                      </span>
                                      <span className="text-[10px] text-[var(--text-muted)]">
                                        ({percent}%)
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      ) : (
                        /* Model Breakdown in Latency Mode */
                        <div className="space-y-1.5 font-mono">
                          <div className="flex justify-between items-center text-[11px] border-b border-[var(--border-subtle)] pb-1">
                            <span className="text-[var(--text-secondary)] font-medium">
                              Overall Avg:
                            </span>
                            <span className="font-bold text-violet-700 dark:text-purple-400 tabular-nums">
                              {timeSeries[hoveredIndex].avgDurationMs} ms
                            </span>
                          </div>
                          <div className="space-y-1 max-h-36 overflow-y-auto no-scrollbar">
                            {allModels.map((model, mIdx) => {
                              const mDur = getModelBucketLatency(timeSeries[hoveredIndex], model);
                              const mColor = getModelColor(model, mIdx);
                              const isFocused = focusedModel === model;
                              return (
                                <div
                                  key={model}
                                  className={`flex items-center justify-between gap-3 text-[11px] transition-colors ${
                                    isFocused
                                      ? 'bg-purple-50 dark:bg-purple-500/15 px-1 py-0.5 rounded font-semibold'
                                      : ''
                                  }`}
                                  title={model}
                                >
                                  <span className="flex items-center space-x-1.5 min-w-0 text-[var(--text-secondary)]">
                                    <span
                                      className="w-1.5 h-1.5 rounded-full shrink-0"
                                      style={{ backgroundColor: mColor }}
                                    />
                                    <span className="truncate max-w-[130px]">{model}:</span>
                                  </span>
                                  <span className="font-semibold shrink-0 tabular-nums text-[var(--text-primary)]">
                                    {mDur > 0 ? `${mDur} ms` : '-'}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
            </div>
          </div>
        )}
      </div>

      {/* Tier 3: Upstream Nodes Health & Traffic Overview */}
      <UpstreamNodesOverview
        upstreamServers={upstreamServers}
        timeSeries={timeSeries}
        range={range}
        onEditNodes={onEditNodes}
        probeData={probeData}
        probing={probing}
        onReprobe={() => fetchProbe(true)}
        onToggleNode={handleToggleNode}
        togglingIndexes={togglingIndexes}
      />

      {/* Tier 4: Full-width Model Performance DataTable & Matrix */}
      <ModelPerformanceMatrix
        modelStats={modelStatsSummary}
        getModelColor={getModelColor}
        range={range}
      />
    </div>
  );
}
