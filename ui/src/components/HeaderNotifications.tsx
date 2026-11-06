import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Info,
  RefreshCw,
  Trash2,
  Copy,
  Check,
  X,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import {
  NotificationHistoryItem,
  mergeNotificationHistory,
  countUnreadNotifications,
  formatUnreadBadge,
  formatNotificationTimestamp,
} from '../utils/toastHelpers';

export interface HeaderNotificationsProps {
  adminKey?: string;
  liveNotification?: NotificationHistoryItem | null;
  refreshTrigger?: number;
}

const LOCAL_STORAGE_LAST_READ_KEY = 'admin_notifications_last_read_ts';

function getStoredLastReadTs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const val = localStorage.getItem(LOCAL_STORAGE_LAST_READ_KEY);
    if (!val) return 0;
    const num = Number(val);
    return Number.isFinite(num) ? num : 0;
  } catch {
    return 0;
  }
}

function setStoredLastReadTs(ts: number): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_STORAGE_LAST_READ_KEY, String(ts));
  } catch {
    // Ignore storage write failure
  }
}

const NOTIFICATION_ICONS: Record<
  NotificationHistoryItem['type'],
  {
    icon: React.ComponentType<{ className?: string }>;
    iconClass: string;
    bgTintClass: string;
    borderClass: string;
  }
> = {
  success: {
    icon: CheckCircle2,
    iconClass: 'text-emerald-500 dark:text-emerald-400',
    bgTintClass: 'bg-emerald-500/10',
    borderClass: 'border-emerald-500/30',
  },
  error: {
    icon: AlertCircle,
    iconClass: 'text-rose-500 dark:text-rose-400',
    bgTintClass: 'bg-rose-500/10',
    borderClass: 'border-rose-500/30',
  },
  warning: {
    icon: AlertTriangle,
    iconClass: 'text-amber-500 dark:text-amber-400',
    bgTintClass: 'bg-amber-500/10',
    borderClass: 'border-amber-500/30',
  },
  info: {
    icon: Info,
    iconClass: 'text-indigo-500 dark:text-indigo-400',
    bgTintClass: 'bg-indigo-500/10',
    borderClass: 'border-indigo-500/30',
  },
};

export const HeaderNotifications: React.FC<HeaderNotificationsProps> = ({
  adminKey,
  liveNotification,
  refreshTrigger,
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [notifications, setNotifications] = useState<NotificationHistoryItem[]>([]);
  const [lastReadTimestamp, setLastReadTimestamp] = useState<number>(() => getStoredLastReadTs());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  const markAsRead = useCallback((targetItems: NotificationHistoryItem[]) => {
    const latestTs = targetItems.length > 0 ? targetItems[0].timestamp : 0;
    const nextReadTs = Math.max(Date.now(), latestTs);
    setLastReadTimestamp(nextReadTs);
    setStoredLastReadTs(nextReadTs);
  }, []);

  const fetchHistory = useCallback(async () => {
    setIsLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (adminKey) {
        headers['x-admin-key'] = adminKey;
      }
      const res = await fetch('/api/admin/notifications', { headers });
      if (!res.ok) return;
      const data: unknown = await res.json();
      if (data && typeof data === 'object' && 'notifications' in data) {
        const rawList = (data as { notifications: unknown }).notifications;
        if (Array.isArray(rawList)) {
          setNotifications((prev) => mergeNotificationHistory(prev, rawList));
        }
      }
    } catch {
      // Graceful error isolation
    } finally {
      setIsLoading(false);
    }
  }, [adminKey]);

  // Fetch on mount, adminKey change, and external refreshTrigger
  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory, refreshTrigger]);

  // Fetch when popover opens
  useEffect(() => {
    if (isOpen) {
      void fetchHistory();
    }
  }, [isOpen, fetchHistory]);

  // Merge live SSE notification and update lastReadTimestamp if popover is open
  useEffect(() => {
    if (!liveNotification) return;

    setNotifications((prev) => mergeNotificationHistory(prev, [liveNotification]));

    if (isOpen) {
      const nextReadTs = Math.max(Date.now(), liveNotification.timestamp);
      setLastReadTimestamp(nextReadTs);
      setStoredLastReadTs(nextReadTs);
    }
  }, [liveNotification, isOpen]);

  // Auto-advance lastReadTimestamp if open and new notifications exist
  useEffect(() => {
    if (isOpen && notifications.length > 0) {
      const latestTs = notifications[0].timestamp;
      if (latestTs > lastReadTimestamp) {
        const nextReadTs = Math.max(Date.now(), latestTs);
        setLastReadTimestamp(nextReadTs);
        setStoredLastReadTs(nextReadTs);
      }
    }
  }, [isOpen, notifications, lastReadTimestamp]);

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

  const handleToggleOpen = () => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        markAsRead(notifications);
      }
      return next;
    });
  };

  const handleDeleteItem = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setNotifications((prev) => prev.filter((item) => item.id !== id));
    try {
      const headers: Record<string, string> = {};
      if (adminKey) {
        headers['x-admin-key'] = adminKey;
      }
      await fetch(`/api/admin/notifications/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
      });
    } catch {
      // Deletion error handled silently
    }
  };

  const handleClearAll = async () => {
    setNotifications([]);
    try {
      const headers: Record<string, string> = {};
      if (adminKey) {
        headers['x-admin-key'] = adminKey;
      }
      await fetch('/api/admin/notifications', {
        method: 'DELETE',
        headers,
      });
    } catch {
      // Deletion error handled silently
    }
  };

  const handleCopyMessage = async (e: React.MouseEvent, item: NotificationHistoryItem) => {
    e.stopPropagation();
    const textToCopy = item.title ? `【${item.title}】${item.message}` : item.message;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedId(item.id);
      setTimeout(() => {
        setCopiedId((curr) => (curr === item.id ? null : curr));
      }, 2000);
    } catch {
      // Fallback
    }
  };

  const unreadCount = countUnreadNotifications(notifications, lastReadTimestamp);
  const unreadBadgeText = formatUnreadBadge(unreadCount);

  return (
    <div ref={containerRef} className="relative inline-block text-left shrink-0">
      {/* Trigger Button */}
      <button
        type="button"
        data-testid="header-notifications-trigger"
        onClick={handleToggleOpen}
        title={t('notifications.title', '消息通知')}
        className={`relative p-2 rounded-lg text-xs transition-all items-center shadow-2xs dark:shadow-sm active:scale-95 inline-flex border cursor-pointer ${
          isOpen
            ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 border-indigo-500/40'
            : 'bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Bell className="w-3.5 h-3.5 shrink-0" />
        {unreadCount > 0 && (
          <span
            data-testid="header-notifications-badge"
            className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-red-500 text-white font-mono text-[10px] font-bold flex items-center justify-center leading-none shadow-xs pointer-events-none"
          >
            {unreadBadgeText}
          </span>
        )}
      </button>

      {/* Click outside backdrop for mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Popover Panel */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="header-notifications-popover"
          className="fixed inset-x-3 top-14 sm:absolute sm:right-0 sm:left-auto sm:top-full mt-0 sm:mt-2 w-auto sm:w-96 ui-popover p-3 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans shadow-2xl flex flex-col space-y-2.5"
        >
          {/* Header Row */}
          <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Bell className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {t('notifications.title', '消息通知')}
              </span>
              <span className="text-[10px] text-[var(--text-secondary)] font-mono">
                {t('notifications.totalCount', '共 {count} 条').replace(
                  '{count}',
                  String(notifications.length)
                )}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {notifications.length > 0 && (
                <button
                  type="button"
                  data-testid="header-notifications-clear-all"
                  onClick={() => void handleClearAll()}
                  className="text-[11px] text-rose-500 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 px-1.5 py-0.5 rounded transition-colors flex items-center gap-1 cursor-pointer"
                  title={t('notifications.clearAll', '清空全部')}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t('notifications.clearAll', '清空全部')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void fetchHistory()}
                className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                title={t('notifications.refresh', '刷新通知')}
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

          {/* List Content */}
          <div className="max-h-80 sm:max-h-96 overflow-y-auto space-y-2 pr-0.5">
            {notifications.length === 0 ? (
              <div className="py-8 flex flex-col items-center justify-center text-center space-y-1.5 text-[var(--text-secondary)]">
                <BellOff className="w-8 h-8 stroke-1 text-slate-400 dark:text-slate-500 opacity-60" />
                <p className="text-xs">{t('notifications.empty', '暂无历史通知记录')}</p>
              </div>
            ) : (
              notifications.map((item) => {
                const isCopied = copiedId === item.id;
                const typeConfig = NOTIFICATION_ICONS[item.type] || NOTIFICATION_ICONS.info;
                const IconComponent = typeConfig.icon;

                return (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--border-hover)] transition-all group"
                  >
                    <div className="flex items-start gap-2">
                      <div className="mt-0.5 shrink-0">
                        <IconComponent className={`w-3.5 h-3.5 ${typeConfig.iconClass}`} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          {item.title && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-slate-100 dark:bg-white/[0.06] text-[var(--text-primary)] border-[var(--border-subtle)] truncate max-w-[140px]">
                              {item.title}
                            </span>
                          )}
                          <span className="text-[10px] text-[var(--text-secondary)] font-mono ml-auto">
                            {formatNotificationTimestamp(item.timestamp)}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-primary)] break-words leading-relaxed select-text">
                          {item.message}
                        </p>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={(e) => void handleCopyMessage(e, item)}
                          title={
                            isCopied
                              ? t('notifications.copied', '已复制')
                              : t('notifications.copy', '复制内容')
                          }
                          className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-testid={`header-notification-delete-${item.id}`}
                          onClick={(e) => void handleDeleteItem(e, item.id)}
                          title={t('notifications.delete', '删除此通知')}
                          className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
