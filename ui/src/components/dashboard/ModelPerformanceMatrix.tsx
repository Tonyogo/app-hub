import React, { useMemo, useState, useEffect } from 'react';
import {
  TrendingUp,
  Clock,
  Activity,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Copy,
  Check,
  Server,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { ModelStatItem, ModelNodeStatItem, detectModelFamily } from '../../utils/modelHelpers';
import { formatThroughput } from '../../utils/chartHelpers';
import { formatTokenCount } from '../../utils/logPayloadHelpers';
import { getLlmLatencyMeta } from '../../utils/latencyHelpers';

export type { ModelStatItem, ModelNodeStatItem };

export interface ModelPerformanceMatrixProps {
  modelStats: {
    totalRequests: number;
    list: ModelStatItem[];
  };
  getModelColor: (modelName: string, index: number) => string;
  range?: number | 'today';
}

interface UpstreamNodeCapsuleProps {
  node: ModelNodeStatItem;
  onHover: (node: ModelNodeStatItem, el: HTMLElement) => void;
  onLeave: () => void;
  onClick: (node: ModelNodeStatItem, el: HTMLElement, e: React.MouseEvent) => void;
}

const UpstreamNodeCapsule: React.FC<UpstreamNodeCapsuleProps> = ({
  node,
  onHover,
  onLeave,
  onClick,
}) => {
  const styleClass = node.isIsolated
    ? 'ui-badge-danger'
    : node.isLegacy
      ? 'ui-badge-neutral'
      : 'bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-hover)]';

  const dotClass = node.isIsolated
    ? 'bg-rose-500'
    : node.isLegacy
      ? 'bg-zinc-400 dark:bg-zinc-500'
      : 'bg-emerald-500';

  return (
    <button
      type="button"
      className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-medium flex items-center space-x-1.5 cursor-pointer transition-all shrink-0 ${styleClass}`}
      onMouseEnter={(e) => onHover(node, e.currentTarget)}
      onMouseLeave={onLeave}
      onClick={(e) => onClick(node, e.currentTarget, e)}
      title={`${node.nodeName}: ${node.requests.toLocaleString()} reqs (${node.percentage.toFixed(1)}%)`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
      <span className="truncate max-w-[90px] font-semibold text-[var(--text-primary)]">
        {node.nodeName}
      </span>
      <span className="tabular-nums opacity-85 font-mono">{node.requests.toLocaleString()}</span>
    </button>
  );
};

type SortField = 'model' | 'requests' | 'percentage' | 'tokens' | 'avgLatency' | 'throughput';
type SortDirection = 'asc' | 'desc';

export const ModelPerformanceMatrix: React.FC<ModelPerformanceMatrixProps> = ({
  modelStats,
  getModelColor,
  range = 24,
}) => {
  const { t } = useTranslation();
  const count = modelStats?.list?.length || 0;

  const [sortField, setSortField] = useState<SortField>('requests');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedModel, setCopiedModel] = useState<string | null>(null);

  const [activeTooltip, setActiveTooltip] = useState<{
    node: ModelNodeStatItem;
    rect: DOMRect;
  } | null>(null);

  useEffect(() => {
    if (!activeTooltip) return;
    const close = () => setActiveTooltip(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('click', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('click', close);
    };
  }, [activeTooltip]);

  const handleNodeHover = (node: ModelNodeStatItem, el: HTMLElement) => {
    setActiveTooltip({ node, rect: el.getBoundingClientRect() });
  };

  const handleNodeLeave = () => {
    setActiveTooltip(null);
  };

  const handleNodeClick = (node: ModelNodeStatItem, el: HTMLElement, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activeTooltip?.node.nodeKey === node.nodeKey) {
      setActiveTooltip(null);
    } else {
      setActiveTooltip({ node, rect: el.getBoundingClientRect() });
    }
  };

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection(field === 'avgLatency' ? 'asc' : 'desc');
    }
  };

  const handleCopy = (modelName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard
        .writeText(modelName)
        .then(() => {
          setCopiedModel(modelName);
          setTimeout(() => {
            setCopiedModel((prev) => (prev === modelName ? null : prev));
          }, 2000);
        })
        .catch(() => {});
    }
  };

  // Safe latency benchmark computations
  const validLatencies = useMemo(() => {
    return (modelStats?.list || []).filter(
      (item) =>
        (item.requests || 0) > 0 && typeof item.avgLatency === 'number' && item.avgLatency > 0
    );
  }, [modelStats?.list]);

  // Insights footer calculations (unfiltered true global metrics)
  const topModel = useMemo(() => {
    if (!modelStats?.list?.length) return null;
    return [...modelStats.list].sort((a, b) => (b.requests || 0) - (a.requests || 0))[0];
  }, [modelStats?.list]);

  const fastestModel = useMemo(() => {
    if (!validLatencies.length) return null;
    return [...validLatencies].sort((a, b) => a.avgLatency - b.avgLatency)[0];
  }, [validLatencies]);

  const totalThroughput = useMemo(() => {
    const total = modelStats?.totalRequests || 0;
    return formatThroughput(total, range);
  }, [modelStats?.totalRequests, range]);

  // Sorted and filtered list
  const displayList = useMemo(() => {
    let list = modelStats?.list || [];
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter((item) => item.model.toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => {
      const factor = sortDirection === 'asc' ? 1 : -1;
      switch (sortField) {
        case 'model':
          return factor * a.model.localeCompare(b.model);
        case 'requests':
        case 'throughput':
        case 'percentage':
          return factor * ((a.requests || 0) - (b.requests || 0));
        case 'tokens':
          return factor * ((a.tokens?.totalTokens || 0) - (b.tokens?.totalTokens || 0));
        case 'avgLatency': {
          const aVal = (a.requests || 0) > 0 && a.avgLatency > 0 ? a.avgLatency : 999999;
          const bVal = (b.requests || 0) > 0 && b.avgLatency > 0 ? b.avgLatency : 999999;
          return factor * (aVal - bVal);
        }
        default:
          return 0;
      }
    });
  }, [modelStats?.list, searchQuery, sortField, sortDirection]);

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return (
        <ArrowUpDown className="w-3 h-3 opacity-30 group-hover:opacity-75 transition-opacity" />
      );
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[var(--accent-text)] animate-in fade-in" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[var(--accent-text)] animate-in fade-in" />
    );
  };

  return (
    <div className="ui-card p-3 sm:p-5 flex flex-col w-full overflow-hidden">
      {/* Card Header & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-3 sm:mb-4 gap-2.5">
        <div className="flex items-center space-x-2">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight font-sans">
            {t('dashboard.modelPerformanceTitle')}
          </h3>
          <span className="text-xs text-[var(--text-secondary)] tabular-nums">
            ({count} {t('dashboard.modelsTracked')})
          </span>
        </div>

        {/* Search filter if models >= 3 or actively filtering */}
        {(count >= 3 || searchQuery) && (
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('dashboard.filterModelsPlaceholder', '搜索模型...')}
              className="w-full bg-[var(--bg-input)] border border-[var(--border-input)] hover:border-[var(--border-hover)] focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 rounded-lg pl-8 pr-6 py-1.5 text-xs font-sans text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-mono leading-none"
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>

      {!modelStats?.list || count === 0 ? (
        <div className="flex-1 flex items-center justify-center min-h-[140px] text-[var(--text-secondary)] text-xs font-sans">
          {t('dashboard.noData')}
        </div>
      ) : displayList.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center min-h-[140px] text-[var(--text-secondary)] text-xs font-sans space-y-1.5 py-6">
          <span>{t('logs.noLogsFound', '未找到匹配的模型。')}</span>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="text-xs text-[var(--accent-text)] hover:underline"
          >
            {t('common.clearFilter', '清除过滤条件')}
          </button>
        </div>
      ) : (
        <>
          {/* 1. Desktop Multi-column DataTable (Hidden on mobile) */}
          <div className="hidden md:block overflow-x-auto w-full no-scrollbar rounded-lg border border-[var(--border-subtle)]">
            <table className="w-full text-left text-[13px] font-sans border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] text-xs">
                  {/* Model Name */}
                  <th
                    className={`py-2.5 px-3 font-medium cursor-pointer select-none group hover:text-[var(--text-primary)] transition-colors ${
                      sortField === 'model' ? 'text-[var(--text-primary)] font-semibold' : ''
                    }`}
                    onClick={() => handleSort('model')}
                    title={t('dashboard.sortBy', '点击排序')}
                  >
                    <div className="flex items-center space-x-1.5">
                      <span>{t('dashboard.modelName', '模型名称')}</span>
                      {renderSortIcon('model')}
                    </div>
                  </th>

                  {/* Total Requests */}
                  <th
                    className={`py-2.5 px-3 font-medium cursor-pointer select-none group hover:text-[var(--text-primary)] transition-colors ${
                      sortField === 'requests' ? 'text-[var(--text-primary)] font-semibold' : ''
                    }`}
                    onClick={() => handleSort('requests')}
                    title={t('dashboard.sortBy', '点击排序')}
                  >
                    <div className="flex items-center space-x-1.5">
                      <span>{t('dashboard.totalTransactions', '总调用量')}</span>
                      {renderSortIcon('requests')}
                    </div>
                  </th>

                  {/* Upstream Nodes Comparison */}
                  <th className="py-2.5 px-3 font-medium min-w-[200px] select-none text-[var(--text-secondary)]">
                    <div className="flex items-center space-x-1.5">
                      <span>{t('dashboard.upstreamNodes', '上游节点对比')}</span>
                    </div>
                  </th>

                  {/* Traffic Share */}
                  <th
                    className={`py-2.5 px-4 font-medium min-w-[170px] cursor-pointer select-none group hover:text-[var(--text-primary)] transition-colors ${
                      sortField === 'percentage' ? 'text-[var(--text-primary)] font-semibold' : ''
                    }`}
                    onClick={() => handleSort('percentage')}
                    title={t('dashboard.sortBy', '点击排序')}
                  >
                    <div className="flex items-center space-x-1.5">
                      <span>{t('dashboard.trafficShare', '流量占比')}</span>
                      {renderSortIcon('percentage')}
                    </div>
                  </th>

                  {/* Token Usage */}
                  <th
                    className={`py-2.5 px-3 font-medium text-right min-w-[120px] cursor-pointer select-none group hover:text-[var(--text-primary)] transition-colors ${
                      sortField === 'tokens' ? 'text-[var(--text-primary)] font-semibold' : ''
                    }`}
                    onClick={() => handleSort('tokens')}
                    title={t('dashboard.sortBy', '点击排序')}
                  >
                    <div className="flex items-center justify-end space-x-1.5">
                      <span>{t('dashboard.tokenUsageColumn', 'Token 用量')}</span>
                      {renderSortIcon('tokens')}
                    </div>
                  </th>

                  {/* Average Latency */}
                  <th
                    className={`py-2.5 px-3 font-medium text-center min-w-[130px] cursor-pointer select-none group hover:text-[var(--text-primary)] transition-colors ${
                      sortField === 'avgLatency' ? 'text-[var(--text-primary)] font-semibold' : ''
                    }`}
                    onClick={() => handleSort('avgLatency')}
                    title={t('dashboard.sortBy', '点击排序')}
                  >
                    <div className="flex items-center justify-center space-x-1.5">
                      <span>{t('dashboard.averageLatency', '平均延迟')}</span>
                      {renderSortIcon('avgLatency')}
                    </div>
                  </th>

                  {/* Throughput */}
                  <th
                    className={`py-2.5 px-3 font-medium text-right cursor-pointer select-none group hover:text-[var(--text-primary)] transition-colors ${
                      sortField === 'throughput' ? 'text-[var(--text-primary)] font-semibold' : ''
                    }`}
                    onClick={() => handleSort('throughput')}
                    title={t('dashboard.sortBy', '点击排序')}
                  >
                    <div className="flex items-center justify-end space-x-1.5">
                      <span>{t('dashboard.throughputRate', '平均吞吐')}</span>
                      {renderSortIcon('throughput')}
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayList.map((item, index) => {
                  const color = getModelColor(item.model, index);
                  const family = detectModelFamily(item.model);

                  const latencyMeta = getLlmLatencyMeta(
                    item.avgLatency > 0 ? item.avgLatency : null
                  );
                  const latencyLabel =
                    latencyMeta.tier === 'fast'
                      ? t('dashboard.latencyScaleFast', '极速')
                      : latencyMeta.tier === 'normal'
                        ? t('dashboard.latencyScaleModerate', '正常')
                        : latencyMeta.tier === 'medium'
                          ? t('dashboard.latencyScaleElevated', '偏慢')
                          : latencyMeta.tier === 'slow'
                            ? t('dashboard.latencyScaleSlow', '较慢')
                            : t('dashboard.latencyScaleNone', '暂无');

                  const latencyTier = {
                    color: latencyMeta.badgeClass,
                    barColor: latencyMeta.barColor,
                    label: latencyLabel,
                  };

                  return (
                    <tr
                      key={item.model}
                      className="group/row border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-surface-hover)] transition-colors"
                    >
                      {/* Model Name & Rank */}
                      <td className="py-3 px-3 font-medium text-[var(--text-primary)]">
                        <div className="flex items-center space-x-2">
                          <span className="font-mono text-xs text-[var(--text-muted)] w-5 shrink-0 tabular-nums">
                            #{index + 1}
                          </span>
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: color,
                            }}
                          />
                          <span className="text-[11px] font-sans font-medium text-[var(--text-muted)] shrink-0">
                            {family.label}
                          </span>
                          <span
                            className="truncate max-w-[190px] font-mono font-medium text-[13px] text-[var(--text-primary)]"
                            title={item.model}
                          >
                            {item.model}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleCopy(item.model, e)}
                            className="opacity-0 group-hover/row:opacity-100 p-1 hover:bg-[var(--bg-surface-hover)] rounded-md text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-all shrink-0"
                            title={
                              copiedModel === item.model
                                ? t('dashboard.modelCopied', '已复制')
                                : t('dashboard.copyModelName', '复制模型名称')
                            }
                          >
                            {copiedModel === item.model ? (
                              <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </td>

                      {/* Total Requests */}
                      <td className="py-3 px-3 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                        {item.requests.toLocaleString()}
                      </td>

                      {/* Upstream Nodes Comparison */}
                      <td className="py-3 px-3">
                        {item.nodes && item.nodes.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5 items-center max-w-[340px]">
                            {item.nodes.map((node) => (
                              <UpstreamNodeCapsule
                                key={node.nodeKey}
                                node={node}
                                onHover={handleNodeHover}
                                onLeave={handleNodeLeave}
                                onClick={handleNodeClick}
                              />
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)] font-mono">-</span>
                        )}
                      </td>

                      {/* Traffic Share & Progress Capsule */}
                      <td className="py-3 px-4">
                        <div className="flex items-center space-x-2.5">
                          <span className="font-mono text-xs text-[var(--text-primary)] font-medium tabular-nums w-12 text-right shrink-0">
                            {item.percentage.toFixed(1)}%
                          </span>
                          <div className="flex-1 bg-zinc-100 dark:bg-white/[0.06] h-1 rounded-full overflow-hidden">
                            <div
                              className="h-full transition-all duration-500 rounded-full"
                              style={{
                                width: `${Math.max(item.percentage, 2)}%`,
                                backgroundColor: color,
                              }}
                            />
                          </div>
                        </div>
                      </td>

                      {/* Token Usage */}
                      <td className="py-3 px-3 text-right">
                        {item.tokens && item.tokens.totalTokens > 0 ? (
                          <div
                            className="inline-flex flex-col items-end font-mono tabular-nums"
                            title={`${t('dashboard.inputTokensLabel', '输入 Token')}: ${item.tokens.inputTokens.toLocaleString()} | ${t('dashboard.outputTokensLabel', '输出 Token')}: ${item.tokens.outputTokens.toLocaleString()}${
                              item.tokens.thoughtsTokens > 0
                                ? ` | ${t('dashboard.thoughtsTokensLabel', '思考 Token')}: ${item.tokens.thoughtsTokens.toLocaleString()}`
                                : ''
                            }${
                              item.tokens.cachedTokens > 0
                                ? ` | ${t('dashboard.cachedTokensLabel', '缓存命中')}: ${item.tokens.cachedTokens.toLocaleString()}`
                                : ''
                            } | ${t('dashboard.totalTokensLabel', '区间总 Token')}: ${item.tokens.totalTokens.toLocaleString()}`}
                          >
                            <span className="text-xs font-medium text-[var(--text-primary)]">
                              {formatTokenCount(item.tokens.totalTokens)}
                            </span>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              ↑{formatTokenCount(item.tokens.inputTokens)} ↓
                              {formatTokenCount(item.tokens.outputTokens)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)] font-mono">-</span>
                        )}
                      </td>

                      {/* Avg Latency & Relative Benchmark Bar */}
                      <td className="py-3 px-3 text-center">
                        <div className="inline-flex items-center justify-center space-x-1.5">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${latencyTier.barColor}`}
                          />
                          <span className="font-mono text-xs font-medium text-[var(--text-primary)] tabular-nums">
                            ~{item.avgLatency}ms
                          </span>
                          <span className="text-[11px] font-sans text-[var(--text-muted)]">
                            {latencyTier.label}
                          </span>
                        </div>
                      </td>

                      {/* Throughput */}
                      <td className="py-3 px-3 text-right font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                        {formatThroughput(item.requests, range)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 2. Mobile Redesigned Micro Dashboard Cards (Hidden on desktop) */}
          <div className="md:hidden space-y-2">
            {displayList.map((item, index) => {
              const color = getModelColor(item.model, index);
              const family = detectModelFamily(item.model);

              const latencyTier = getLlmLatencyMeta(
                item.avgLatency > 0 ? item.avgLatency : null
              ).badgeClass;

              return (
                <div
                  key={item.model}
                  className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5 transition-all hover:border-[var(--border-hover)]"
                >
                  {/* Header: Rank + Model Name + Latency Badge */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-1.5 min-w-0 flex-1 mr-2">
                      <span className="font-mono text-xs text-[var(--text-muted)] shrink-0 tabular-nums">
                        #{index + 1}
                      </span>
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: color,
                        }}
                      />
                      <span className="text-[10px] font-sans font-medium text-[var(--text-muted)] shrink-0">
                        {family.label}
                      </span>
                      <span
                        className="font-mono font-semibold text-[var(--text-primary)] truncate text-xs"
                        title={item.model}
                      >
                        {item.model}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleCopy(item.model, e)}
                        className="p-1 text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-colors shrink-0"
                        title={
                          copiedModel === item.model
                            ? t('dashboard.modelCopied', '已复制')
                            : t('dashboard.copyModelName', '复制模型名称')
                        }
                      >
                        {copiedModel === item.model ? (
                          <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-medium shrink-0 tabular-nums ${latencyTier}`}
                    >
                      ~{item.avgLatency}ms
                    </span>
                  </div>

                  {/* Requests Summary */}
                  <div className="flex items-center justify-between text-xs font-sans text-[var(--text-secondary)]">
                    <span className="text-[11px] text-[var(--text-secondary)] font-medium">
                      {t('dashboard.totalTransactions', '总调用量')}
                    </span>
                    <span className="font-mono font-semibold text-xs tabular-nums text-[var(--text-primary)]">
                      {item.requests.toLocaleString()} reqs ({item.percentage.toFixed(0)}%)
                    </span>
                  </div>

                  {/* Token Usage Summary */}
                  <div className="flex items-center justify-between text-xs font-sans text-[var(--text-secondary)]">
                    <span className="text-[11px] text-[var(--text-secondary)] font-medium">
                      {t('dashboard.tokenUsageColumn', 'Token 用量')}
                    </span>
                    {item.tokens && item.tokens.totalTokens > 0 ? (
                      <span className="font-mono font-medium text-xs tabular-nums text-[var(--text-primary)]">
                        {formatTokenCount(item.tokens.totalTokens)}{' '}
                        <span className="text-[10px] text-[var(--text-muted)]">
                          (↑{formatTokenCount(item.tokens.inputTokens)} ↓
                          {formatTokenCount(item.tokens.outputTokens)})
                        </span>
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-[var(--text-muted)]">-</span>
                    )}
                  </div>

                  {/* Upstream Nodes Comparison */}
                  {item.nodes && item.nodes.length > 0 && (
                    <div className="space-y-1.5 pt-1.5 border-t border-[var(--border-subtle)]">
                      <div className="flex items-center justify-between text-[11px] font-sans text-[var(--text-secondary)]">
                        <span className="font-medium">
                          {t('dashboard.upstreamNodes', '上游节点对比')}
                        </span>
                        <span className="opacity-75 tabular-nums">{item.nodes.length} 个节点</span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {item.nodes.map((node) => (
                          <UpstreamNodeCapsule
                            key={node.nodeKey}
                            node={node}
                            onHover={handleNodeHover}
                            onLeave={handleNodeLeave}
                            onClick={handleNodeClick}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Traffic Share & Throughput */}
                  <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)] text-[11px] font-sans text-[var(--text-secondary)]">
                    <div className="flex items-center space-x-2 flex-1 mr-3">
                      <span className="shrink-0">{t('dashboard.trafficShare', '流量占比')}</span>
                      <div className="flex-1 bg-zinc-100 dark:bg-white/[0.06] h-1 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.max(item.percentage, 2)}%`,
                            backgroundColor: color,
                          }}
                        />
                      </div>
                    </div>
                    <span className="shrink-0 font-mono font-medium text-[var(--text-primary)] tabular-nums">
                      {formatThroughput(item.requests, range)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 3. Footer Insights Summary Strip */}
          <div className="mt-3 sm:mt-4 pt-3 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-3 sm:divide-x sm:divide-[var(--border-subtle)] text-xs font-sans">
            {/* Top Model */}
            <div className="flex items-center space-x-2.5 py-2 px-3">
              <TrendingUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-[var(--text-secondary)] font-medium">
                  {t('dashboard.insightsPrimaryModel', '主力模型')}
                </div>
                <div
                  className="font-mono font-medium text-[var(--text-primary)] truncate text-xs"
                  title={topModel?.model}
                >
                  {topModel ? topModel.model : '-'}
                </div>
              </div>
              {topModel && (
                <span className="text-xs font-mono font-semibold text-[var(--text-primary)] shrink-0 tabular-nums">
                  {topModel.percentage.toFixed(1)}%
                </span>
              )}
            </div>

            {/* Fastest Model */}
            <div className="flex items-center space-x-2.5 py-2 px-3">
              <Clock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-[var(--text-secondary)] font-medium">
                  {t('dashboard.insightsFastest', '最快响应')}
                </div>
                <div
                  className="font-mono font-medium text-[var(--text-primary)] truncate text-xs"
                  title={fastestModel?.model}
                >
                  {fastestModel ? fastestModel.model : '-'}
                </div>
              </div>
              {fastestModel && (
                <span className="text-xs font-mono font-semibold text-[var(--text-primary)] shrink-0 tabular-nums">
                  ~{fastestModel.avgLatency}ms
                </span>
              )}
            </div>

            {/* Total Combined Throughput */}
            <div className="flex items-center space-x-2.5 py-2 px-3">
              <Activity className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-[var(--text-secondary)] font-medium">
                  {t('dashboard.insightsTotalThroughput', '系统总吞吐')}
                </div>
                <div className="font-mono font-medium text-[var(--text-primary)] truncate text-xs tabular-nums">
                  {totalThroughput}
                </div>
              </div>
              <span className="text-xs font-mono font-semibold text-[var(--text-primary)] shrink-0 tabular-nums">
                {(modelStats?.totalRequests || 0).toLocaleString()} reqs
              </span>
            </div>
          </div>
        </>
      )}

      {/* Floating Glassmorphic Tooltip Card */}
      {activeTooltip && (
        <div
          className="fixed z-[9999] pointer-events-none p-3 ui-popover text-[11px] font-mono text-[var(--text-primary)] transition-all duration-150 w-[270px] space-y-2 animate-in fade-in zoom-in-95 duration-100"
          style={{
            left: Math.max(
              12,
              Math.min(
                window.innerWidth - 282,
                activeTooltip.rect.left + activeTooltip.rect.width / 2 - 135
              )
            ),
            ...(activeTooltip.rect.top > 230
              ? { bottom: window.innerHeight - activeTooltip.rect.top + 8 }
              : { top: activeTooltip.rect.bottom + 8 }),
          }}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
            <div className="flex items-center space-x-1.5 min-w-0">
              <Server className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
              <span
                className="font-bold text-[var(--text-primary)] truncate max-w-[150px]"
                title={activeTooltip.node.nodeName}
              >
                {activeTooltip.node.nodeName}
              </span>
            </div>
            <div className="flex items-center space-x-1 shrink-0">
              {activeTooltip.node.type && (
                <span className="px-1.5 py-0.5 rounded text-[9px] uppercase font-semibold ui-badge-accent">
                  {activeTooltip.node.type}
                </span>
              )}
              {activeTooltip.node.isIsolated ? (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold ui-badge-danger">
                  {t('dashboard.upstreamNodeIsolated', '已熔断')}
                </span>
              ) : activeTooltip.node.isLegacy ? (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold ui-badge-neutral">
                  Legacy
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold ui-badge-success">
                  正常
                </span>
              )}
            </div>
          </div>

          {/* Metric Grid */}
          <div className="grid grid-cols-2 gap-2 text-[10px]">
            <div className="bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] p-1.5 rounded-lg border border-[var(--border-subtle)]">
              <div className="text-[var(--text-secondary)] text-[9px] uppercase">
                {t('dashboard.upstreamNodeShare', '流量占比')}
              </div>
              <div className="text-[var(--text-primary)] font-bold text-[11px] mt-0.5">
                {activeTooltip.node.percentage.toFixed(1)}%
              </div>
            </div>
            <div className="bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] p-1.5 rounded-lg border border-[var(--border-subtle)]">
              <div className="text-[var(--text-secondary)] text-[9px] uppercase">
                {t('dashboard.upstreamNodeLatency', '平均延迟')}
              </div>
              <div className="text-[var(--text-primary)] font-bold text-[11px] mt-0.5">
                ~{activeTooltip.node.avgLatency}ms
              </div>
            </div>
            <div className="bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] p-1.5 rounded-lg border border-[var(--border-subtle)] col-span-2">
              <div className="flex justify-between items-center text-[var(--text-secondary)] text-[9px] uppercase">
                <span>{t('dashboard.upstreamNodeSuccessRate', '成功率')}</span>
                <span className="text-[var(--text-secondary)]">
                  {activeTooltip.node.requests.toLocaleString()} 总请求
                </span>
              </div>
              <div className="flex justify-between items-center mt-0.5">
                <span
                  className={`font-bold text-[11px] ${activeTooltip.node.successRate >= 98 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}
                >
                  {activeTooltip.node.successRate.toFixed(1)}%
                </span>
                <span className="text-[10px] text-[var(--text-secondary)]">
                  ({activeTooltip.node.success.toLocaleString()} 成功 /{' '}
                  {activeTooltip.node.error.toLocaleString()} 失败)
                </span>
              </div>
            </div>
          </div>

          {/* Weight & URL */}
          {activeTooltip.node.weight !== undefined && (
            <div className="flex justify-between items-center text-[10px] text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)]">
              <span>{t('dashboard.upstreamNodeWeight', '调度权重')}:</span>
              <span className="text-[var(--text-primary)] font-semibold">
                {activeTooltip.node.weight}
              </span>
            </div>
          )}

          {activeTooltip.node.url && (
            <div className="text-[9px] text-[var(--text-secondary)] break-all bg-[var(--code-bg)] p-1.5 rounded border border-[var(--border-subtle)]">
              <span className="text-[var(--text-secondary)] mr-1">URL:</span>
              <span className="text-[var(--code-text)] select-all">{activeTooltip.node.url}</span>
            </div>
          )}

          {activeTooltip.node.isLegacy && (
            <div className="text-[9px] text-[var(--text-secondary)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] p-1.5 rounded border border-[var(--border-subtle)]">
              升级前或未绑定上游节点索引的历史请求
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ModelPerformanceMatrix;
