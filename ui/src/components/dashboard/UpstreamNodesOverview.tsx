import React, { useMemo } from 'react';
import { Server, ShieldCheck, ShieldAlert, KeyRound, RefreshCw } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import {
  calculateUpstreamNodeSummary,
  resolveProbeNodeVisualState,
  UpstreamNodeSummaryItem,
} from '../../utils/upstreamNodeHelpers';

export interface UpstreamProbeNodeResult {
  serverIndex: number;
  name: string;
  url: string;
  probeUrl: string;
  healthy: boolean;
  status?: number;
  latencyMs?: number;
  error?: string;
}

export interface UpstreamProbeSummary {
  total: number;
  healthyCount: number;
  degraded: boolean;
  summaryStatus: 'healthy' | 'degraded' | 'down' | 'no_nodes';
  timestamp: number;
  nodes: UpstreamProbeNodeResult[];
}

export interface UpstreamNodesOverviewProps {
  upstreamServers?: any[];
  timeSeries?: any[];
  range?: number | 'today';
  onEditNodes?: () => void;
  probeData?: UpstreamProbeSummary | null;
  probing?: boolean;
  onReprobe?: () => void;
  onToggleNode?: (serverIndex: number, enabled: boolean) => void;
  togglingIndexes?: Record<number, boolean>;
}

export const UpstreamNodesOverview: React.FC<UpstreamNodesOverviewProps> = ({
  upstreamServers,
  timeSeries,
  onEditNodes,
  probeData,
  probing,
  onReprobe,
  onToggleNode,
  togglingIndexes,
}) => {
  const { t } = useTranslation();

  const summary = useMemo(() => {
    return calculateUpstreamNodeSummary(upstreamServers, timeSeries);
  }, [upstreamServers, timeSeries]);

  const probeMap = useMemo(() => {
    const map = new Map<number, UpstreamProbeNodeResult>();
    if (probeData?.nodes) {
      probeData.nodes.forEach((n) => {
        map.set(n.serverIndex, n);
      });
    }
    return map;
  }, [probeData]);

  if (!summary || summary.length === 0) {
    return null;
  }

  return (
    <div className="space-y-3">
      {/* Top Section Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <Server className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
          <h3 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">
            {t('dashboard.upstreamNodesTitle', '上游节点')}
          </h3>
        </div>
        <div className="flex items-center space-x-3">
          {onReprobe && (
            <button
              type="button"
              onClick={onReprobe}
              disabled={probing}
              className="inline-flex items-center space-x-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer disabled:opacity-50"
              title={t('dashboard.reprobe', '重新探测')}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${probing ? 'animate-spin text-indigo-500' : ''}`}
              />
              <span className="hidden sm:inline">
                {probing ? t('dashboard.probing', '探测中...') : t('dashboard.reprobe', '重新探测')}
              </span>
            </button>
          )}
          {onReprobe && onEditNodes && (
            <span className="text-slate-300 dark:text-slate-600">|</span>
          )}
          {onEditNodes && (
            <button
              type="button"
              onClick={onEditNodes}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 transition-colors cursor-pointer"
            >
              {t('dashboard.editClusterNodes', '系统配置')}
            </button>
          )}
        </div>
      </div>

      {/* 2-Column Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        {summary.map((node: UpstreamNodeSummaryItem) => {
          const probe = probeMap.get(node.serverIndex);
          const visualState = resolveProbeNodeVisualState(node, probe, probing);

          return (
            <div
              key={node.serverIndex}
              className={`ui-card p-4 sm:p-5 rounded-2xl transition-all ${
                node.isIsolated || visualState === 'down'
                  ? 'border-rose-500/30'
                  : visualState === 'no_health_endpoint'
                    ? 'border-amber-500/30'
                    : ''
              } ${!node.enabled ? 'opacity-65 bg-[var(--bg-surface-sub)]/50' : ''}`}
            >
              {/* Row 1: Node Title, Weight & Status Pill */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center space-x-2 min-w-0">
                  <span className="text-sm sm:text-base font-bold text-[var(--text-primary)] truncate">
                    {node.name}
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-black/[0.04] dark:bg-white/[0.06] text-[var(--text-secondary)] shrink-0">
                    {t('dashboard.nodeWeightLabel', '权重')}: {node.weight}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium shrink-0 border ${
                      node.type === 'proxy'
                        ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20'
                        : node.type === 'passthrough'
                          ? 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/20'
                          : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--text-secondary)] border-transparent'
                    }`}
                  >
                    <span className="sm:hidden">
                      {node.type === 'proxy'
                        ? t('config.modeProxyShort', '代理')
                        : node.type === 'passthrough'
                          ? t('config.modePassthroughShort', '透传')
                          : t('config.modeDirectShort', '直连')}
                    </span>
                    <span className="hidden sm:inline">
                      {node.type === 'proxy'
                        ? t('config.serverTypeProxy', '代理模式 (Proxy)')
                        : node.type === 'passthrough'
                          ? t('config.serverTypePassthrough', '透传模式 (Passthrough)')
                          : t('config.serverTypeDirect', '直连模式 (Direct)')}
                    </span>
                  </span>
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  {visualState === 'isolated' ? (
                    <button
                      type="button"
                      onClick={onReprobe}
                      disabled={probing}
                      className="inline-flex items-center space-x-0 sm:space-x-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30 shrink-0 hover:bg-rose-500/20 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
                      title={`${t('dashboard.nodesIsolated', '熔断隔离')} (${t('dashboard.clickToReprobe', '点击重新检测')})`}
                    >
                      <ShieldAlert className="hidden sm:inline-block w-3.5 h-3.5" />
                      <span className="sm:hidden">{t('dashboard.nodesIsolatedShort', '熔断')}</span>
                      <span className="hidden sm:inline">
                        {t('dashboard.nodesIsolated', '熔断隔离')}
                      </span>
                    </button>
                  ) : visualState === 'disabled' ? (
                    <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-500/10 text-slate-500 dark:text-slate-400 border border-slate-500/30 shrink-0">
                      <span>{t('dashboard.nodeDisabled', '已禁用')}</span>
                    </span>
                  ) : visualState === 'probing' ? (
                    <span className="inline-flex items-center space-x-0 sm:space-x-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 shrink-0 animate-pulse">
                      <RefreshCw className="hidden sm:inline-block w-3 h-3 animate-spin" />
                      <span className="sm:hidden">{t('dashboard.probingShort', '探测中')}</span>
                      <span className="hidden sm:inline">
                        {t('dashboard.probing', '探测中...')}
                      </span>
                    </span>
                  ) : visualState === 'no_health_endpoint' && probe ? (
                    <button
                      type="button"
                      onClick={onReprobe}
                      disabled={probing}
                      className="inline-flex items-center space-x-0 sm:space-x-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 shrink-0 hover:bg-amber-500/20 active:scale-95 transition-all cursor-pointer group"
                      title={`探测目标: ${probe.probeUrl}\n状态: 404\n说明: ${t('dashboard.probeNoHealthTooltip', '节点网络可达，仅未实现 /health 探测接口，不影响正常调用')}\nRTT: ${probe.latencyMs ?? 0}ms\n${t('dashboard.clickToReprobe', '点击重新检测')}`}
                    >
                      <ShieldAlert className="hidden sm:inline-block w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                      <span className="sm:hidden">
                        {t('dashboard.probeNoHealthEndpointShort', '无探针')}
                      </span>
                      <span className="hidden sm:inline">
                        {t('dashboard.probeNoHealthEndpoint', '未实现 /health (404)')}
                      </span>
                      {probe.latencyMs !== undefined && (
                        <span className="hidden sm:inline text-[10px] font-mono opacity-80">
                          ({probe.latencyMs}ms)
                        </span>
                      )}
                    </button>
                  ) : visualState === 'down' ? (
                    <button
                      type="button"
                      onClick={onReprobe}
                      disabled={probing}
                      className="inline-flex items-center space-x-0 sm:space-x-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30 shrink-0 hover:bg-rose-500/20 active:scale-95 transition-all cursor-pointer group"
                      title={`探测目标: ${probe?.probeUrl ?? ''}\n状态: ${probe?.status ?? 'N/A'}\n错误: ${probe?.error ?? 'Unknown'}\nRTT: ${probe?.latencyMs ?? 0}ms\n${t('dashboard.clickToReprobe', '点击重新检测')}`}
                    >
                      <ShieldAlert className="hidden sm:inline-block w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                      <span className="sm:hidden">{t('dashboard.probeDownShort', '异常')}</span>
                      <span className="hidden sm:inline">
                        {probe?.error || t('dashboard.probeDown', '离线/异常')}
                      </span>
                      {probe?.latencyMs !== undefined && (
                        <span className="hidden sm:inline text-[10px] font-mono opacity-80">
                          ({probe.latencyMs}ms)
                        </span>
                      )}
                    </button>
                  ) : probe?.healthy ? (
                    <button
                      type="button"
                      onClick={onReprobe}
                      disabled={probing}
                      className="inline-flex items-center space-x-0 sm:space-x-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shrink-0 hover:bg-emerald-500/20 active:scale-95 transition-all cursor-pointer group"
                      title={`探测目标: ${probe.probeUrl}\n状态: ${probe.status ?? 200}\nRTT: ${probe.latencyMs ?? 0}ms\n${t('dashboard.clickToReprobe', '点击重新检测')}`}
                    >
                      <ShieldCheck className="hidden sm:inline-block w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                      <span className="sm:hidden">
                        {t('dashboard.nodeHealthyOnlineShort', '在线')}
                      </span>
                      <span className="hidden sm:inline">
                        {t('dashboard.nodeHealthyOnline', '健康在线')}
                      </span>
                      {probe.latencyMs !== undefined && (
                        <span className="hidden sm:inline text-[10px] font-mono opacity-80">
                          ⚡{probe.latencyMs}ms
                        </span>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onReprobe}
                      disabled={probing}
                      className="inline-flex items-center space-x-0 sm:space-x-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shrink-0 hover:bg-emerald-500/20 active:scale-95 transition-all cursor-pointer group"
                      title={t('dashboard.clickToReprobe', '点击重新检测')}
                    >
                      <ShieldCheck className="hidden sm:inline-block w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                      <span className="sm:hidden">
                        {t('dashboard.nodeHealthyOnlineShort', '在线')}
                      </span>
                      <span className="hidden sm:inline">
                        {t('dashboard.nodeHealthyOnline', '健康在线')}
                      </span>
                    </button>
                  )}

                  {/* Quick Toggle Switch */}
                  {onToggleNode && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={node.enabled}
                      aria-label={
                        node.enabled
                          ? t('dashboard.nodeEnabled', '已启用')
                          : t('dashboard.nodeDisabled', '已禁用')
                      }
                      disabled={togglingIndexes?.[node.serverIndex]}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleNode(node.serverIndex, !node.enabled);
                      }}
                      className="flex items-center cursor-pointer group focus:outline-none p-1 -m-1 sm:p-0 sm:m-0 disabled:opacity-50"
                      title={
                        node.enabled
                          ? t('dashboard.nodeEnabled', '已启用')
                          : t('dashboard.nodeDisabled', '已禁用')
                      }
                    >
                      <div
                        className={`w-7 h-4 rounded-full transition-colors relative ${
                          node.enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <div
                          className={`w-3 h-3 rounded-full bg-white absolute top-0.5 transition-transform ${
                            node.enabled ? 'translate-x-3.5' : 'translate-x-0.5'
                          }`}
                        />
                      </div>
                    </button>
                  )}
                </div>
              </div>

              {/* Row 2: Full URL */}
              <div
                className="mt-1.5 text-xs sm:text-sm font-mono text-[var(--text-secondary)] truncate"
                title={node.url || node.host}
              >
                {node.url || node.host}
              </div>

              {/* Divider + Bottom Row: Key Pool & Average Latency */}
              <div className="mt-3.5 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <div className="flex items-center space-x-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    {t('dashboard.nodeKeyPoolPolling', '密钥池: {count} 个轮询').replace(
                      '{count}',
                      String(node.keyCount ?? 0)
                    )}
                  </span>
                </div>

                <div className="flex items-center space-x-1.5 font-mono tabular-nums">
                  <span>
                    {t('dashboard.nodeAvgLatencyItem', '平均延迟: {ms}ms').replace(
                      '{ms}',
                      String(node.avgLatency)
                    )}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default UpstreamNodesOverview;
