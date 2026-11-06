import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BarChart3, RefreshCw, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import {
  extractTopModelsUsage,
  formatCompactModelLabel,
  detectModelFamily,
  TopModelsUsageSummary,
} from '../utils/modelHelpers';

export interface HeaderModelUsageProps {
  adminKey?: string;
  refreshTrigger?: number;
}

interface StatsApiResponse {
  timeSeries?: unknown;
  upstreamServers?: unknown[];
}

export const HeaderModelUsage: React.FC<HeaderModelUsageProps> = ({ adminKey, refreshTrigger }) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [usageSummary, setUsageSummary] = useState<TopModelsUsageSummary>({
    totalRequests: 0,
    topModels: [],
    nodeTotals: [],
  });

  const containerRef = useRef<HTMLDivElement>(null);

  const fetchTodayStats = useCallback(async () => {
    setIsLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (adminKey) {
        headers['x-admin-key'] = adminKey;
      }
      const res = await fetch('/api/admin/stats?range=today', { headers });
      if (!res.ok) {
        return;
      }
      const data: unknown = await res.json();
      if (data && typeof data === 'object' && 'timeSeries' in data) {
        const statsData = data as StatsApiResponse;
        const summary = extractTopModelsUsage(
          statsData.timeSeries,
          3,
          Array.isArray(statsData.upstreamServers) ? statsData.upstreamServers : undefined
        );
        setUsageSummary(summary);
      }
    } catch {
      // Graceful error isolation
    } finally {
      setIsLoading(false);
    }
  }, [adminKey]);

  // Fetch on mount, adminKey change, and external refreshTrigger
  useEffect(() => {
    void fetchTodayStats();
  }, [fetchTodayStats, refreshTrigger]);

  // Fetch when popover opens
  useEffect(() => {
    if (isOpen) {
      void fetchTodayStats();
    }
  }, [isOpen, fetchTodayStats]);

  // Background refresh every 60 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      void fetchTodayStats();
    }, 60_000);
    return () => clearInterval(timer);
  }, [fetchTodayStats]);

  // Click outside and escape key handling
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const { totalRequests, topModels } = usageSummary;

  const rankBadges = [
    'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
    'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
    'bg-amber-700/15 text-amber-700 dark:text-amber-600 border-amber-700/30',
  ];
  const rankLabels = ['#1', '#2', '#3'];

  return (
    <div ref={containerRef} className="relative inline-block text-left shrink-0">
      {/* Trigger Button */}
      <button
        type="button"
        data-testid="header-model-usage-trigger"
        onClick={() => setIsOpen((prev) => !prev)}
        title={t('modelUsage.todayTop3Title', '今日 Top 3 模型调用')}
        className={`px-2 sm:px-2.5 py-1.5 rounded-lg text-xs transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm active:scale-95 inline-flex border cursor-pointer ${
          isOpen
            ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 border-indigo-500/40'
            : 'bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <BarChart3 className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" />

        {/* Mobile / Tablet (< 1024px): compact total request count */}
        <span className="lg:hidden font-mono text-[11px] font-semibold tabular-nums">
          {totalRequests.toLocaleString()}
        </span>

        {/* Desktop (>= 1024px): inline Top 3 models summary */}
        <span className="hidden lg:inline-flex items-center gap-1.5">
          {topModels.length > 0 ? (
            topModels.map((item, index) => (
              <React.Fragment key={item.model}>
                {index > 0 && <span className="text-slate-300 dark:text-slate-600">·</span>}
                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)] font-semibold">
                    {formatCompactModelLabel(item.model)}
                  </strong>{' '}
                  <span className="text-indigo-600 dark:text-indigo-400 tabular-nums">
                    ({item.requests.toLocaleString()})
                  </span>
                </span>
              </React.Fragment>
            ))
          ) : (
            <span className="text-[11px] text-[var(--text-secondary)]">
              {t('modelUsage.todayShort', '今日')}: 0
            </span>
          )}
        </span>
      </button>

      {/* Click outside backdrop for mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Popover Card */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="header-model-usage-popover"
          className="fixed inset-x-3 top-14 sm:absolute sm:right-0 sm:left-auto sm:top-full sm:mt-2 sm:w-96 sm:max-w-[calc(100vw-24px)] ui-popover p-3 sm:p-3.5 z-50 shadow-2xl flex flex-col space-y-3 animate-in fade-in zoom-in-95 duration-100"
        >
          {/* Header Row */}
          <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <BarChart3 className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
              <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                {t('modelUsage.todayTop3Title', '今日 Top 3 模型调用')}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800/50 tabular-nums font-semibold">
                {t('modelUsage.totalCalls', '今日总计 {count} 次').replace(
                  '{count}',
                  totalRequests.toLocaleString()
                )}
              </span>
              <button
                type="button"
                onClick={() => void fetchTodayStats()}
                className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                title={t('modelUsage.refresh', '刷新统计')}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-indigo-500' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Model Breakdown List */}
          {topModels.length === 0 ? (
            <div className="py-4 text-center text-xs text-[var(--text-secondary)]">
              {t('modelUsage.noUsageToday', '今日暂无模型调用记录')}
            </div>
          ) : (
            <div className="space-y-2">
              {topModels.map((item, index) => {
                const family = detectModelFamily(item.model);
                return (
                  <div
                    key={item.model}
                    className="p-2 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            rankBadges[index] || rankBadges[0]
                          }`}
                        >
                          {rankLabels[index] || `#${index + 1}`}
                        </span>
                        <span
                          className="font-mono text-xs font-medium text-[var(--text-primary)] truncate"
                          title={item.model}
                        >
                          {item.model}
                        </span>
                        <span
                          className={`text-[9px] px-1 py-0.5 rounded border font-sans ${family.badgeClass}`}
                        >
                          {family.label}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-mono text-xs font-semibold text-[var(--text-primary)] tabular-nums">
                          {item.requests.toLocaleString()}
                        </span>
                        <span className="text-[10px] text-[var(--text-secondary)] ml-1">
                          {t('modelUsage.callsUnit', '次')}
                        </span>
                      </div>
                    </div>

                    {/* Per-Model Node Breakdown */}
                    {item.nodes && item.nodes.length > 0 && (
                      <div
                        data-testid="header-model-nodes"
                        className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]/60"
                      >
                        {item.nodes.map((node) => {
                          const styleClass = node.isIsolated
                            ? 'bg-rose-500/10 text-rose-400 border-rose-500/25'
                            : node.isLegacy
                              ? 'bg-slate-500/10 text-slate-400 border-slate-500/25'
                              : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25';

                          const dotClass = node.isIsolated
                            ? 'bg-rose-400 shadow-[0_0_5px_rgba(244,63,94,0.6)] animate-pulse'
                            : node.isLegacy
                              ? 'bg-slate-400'
                              : 'bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.5)]';

                          return (
                            <div
                              key={node.nodeKey}
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-medium flex items-center space-x-1.5 shrink-0 ${styleClass}`}
                              title={`${node.nodeName}: ${node.requests.toLocaleString()}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
                              <span className="truncate max-w-[110px] font-semibold text-[var(--text-primary)]">
                                {node.nodeName}
                              </span>
                              <span className="tabular-nums opacity-85 font-mono">
                                {node.requests.toLocaleString()}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
