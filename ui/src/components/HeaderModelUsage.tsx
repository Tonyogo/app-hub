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
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideMobileTrigger?: boolean;
  onTotalRequestsChange?: (totalRequests: number) => void;
}

interface StatsApiResponse {
  timeSeries?: unknown;
  upstreamServers?: unknown[];
}

export const HeaderModelUsage: React.FC<HeaderModelUsageProps> = ({
  adminKey,
  refreshTrigger,
  open,
  onOpenChange,
  hideMobileTrigger = false,
  onTotalRequestsChange,
}) => {
  const { t } = useTranslation();
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;
  const setIsOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === 'function' ? next(isOpen) : next;
      if (!isControlled) {
        setInternalOpen(resolved);
      }
      onOpenChange?.(resolved);
    },
    [isControlled, isOpen, onOpenChange]
  );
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
          6,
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

  // Notify parent when totalRequests updates (for mobile menu entry badge)
  useEffect(() => {
    onTotalRequestsChange?.(usageSummary.totalRequests);
  }, [usageSummary.totalRequests, onTotalRequestsChange]);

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
  }, [isOpen, setIsOpen]);

  const { totalRequests, topModels } = usageSummary;

  const triggerTitle =
    topModels.length > 0
      ? `${t('modelUsage.todayTop6Title', '今日 Top 6 模型调用')}: ${topModels
          .map((m) => `${formatCompactModelLabel(m.model)} (${m.requests})`)
          .join(', ')}`
      : t('modelUsage.todayTop6Title', '今日 Top 6 模型调用');

  const rankBadges = [
    'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
    'ui-badge-neutral',
    'bg-orange-50 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-200 dark:border-orange-500/30',
  ];
  const neutralRankBadge =
    'bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border-[var(--border-subtle)]';
  const rankLabels = ['#1', '#2', '#3', '#4', '#5', '#6'];

  return (
    <div
      ref={containerRef}
      className={`relative text-left shrink-0 ${
        hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'
      }`}
    >
      {/* Trigger Button */}
      <button
        type="button"
        data-testid="header-model-usage-trigger"
        onClick={() => setIsOpen((prev) => !prev)}
        title={triggerTitle}
        aria-label={triggerTitle}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={`ui-header-pill ui-mobile-capsule-seg h-8 pl-2 pr-2.5 sm:px-2.5 text-xs ${
          hideMobileTrigger ? 'hidden md:inline-flex' : 'inline-flex'
        } items-center gap-1 sm:gap-1.5 shrink-0 cursor-pointer ${isOpen ? 'ui-header-pill-active' : ''}`}
      >
        <BarChart3 className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
        <span className="hidden sm:inline text-[var(--text-secondary)]">
          {t('modelUsage.todayShort', '今日')}
        </span>
        <span className="font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
          {totalRequests.toLocaleString()}
        </span>
      </button>

      {/* Click outside backdrop for mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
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
          className="fixed inset-x-3 top-14 ui-mobile-popover-top sm:absolute sm:right-0 sm:left-auto sm:top-full sm:mt-2 sm:w-96 sm:max-w-[calc(100vw-24px)] ui-popover p-3 sm:p-3.5 z-50 flex flex-col space-y-3 animate-in fade-in zoom-in-95 duration-100"
        >
          {/* Header Row */}
          <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <BarChart3 className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                {t('modelUsage.todayTop6Title', '今日 Top 6 模型调用')}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded ui-badge-accent tabular-nums font-semibold">
                {t('modelUsage.totalCalls', '今日总计 {count} 次').replace(
                  '{count}',
                  totalRequests.toLocaleString()
                )}
              </span>
              <button
                type="button"
                onClick={() => void fetchTodayStats()}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title={t('modelUsage.refresh', '刷新统计')}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-[var(--accent-text)]' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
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
            <div className="max-h-[min(65dvh,26rem)] sm:max-h-[28rem] overflow-y-auto space-y-2 pr-0.5">
              {topModels.map((item, index) => {
                const family = detectModelFamily(item.model);
                return (
                  <div
                    key={item.model}
                    className="p-2 rounded-lg bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            rankBadges[index] || neutralRankBadge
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
                        className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]"
                      >
                        {item.nodes.map((node) => {
                          const styleClass = node.isIsolated
                            ? 'ui-badge-danger'
                            : node.isLegacy
                              ? 'ui-badge-neutral'
                              : 'ui-badge-success';

                          const dotClass = node.isIsolated
                            ? 'bg-rose-500'
                            : node.isLegacy
                              ? 'bg-zinc-400 dark:bg-zinc-500'
                              : 'bg-emerald-500';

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
