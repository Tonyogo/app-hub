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
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideMobileTrigger?: boolean;
  onUnreadCountChange?: (unreadCount: number) => void;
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
  }
> = {
  success: {
    icon: CheckCircle2,
    iconClass: 'text-emerald-700 dark:text-emerald-400',
  },
  error: {
    icon: AlertCircle,
    iconClass: 'text-rose-700 dark:text-rose-400',
  },
  warning: {
    icon: AlertTriangle,
    iconClass: 'text-amber-700 dark:text-amber-400',
  },
  info: {
    icon: Info,
    iconClass: 'text-blue-700 dark:text-blue-400',
  },
};

export const HeaderNotifications: React.FC<HeaderNotificationsProps> = ({
  adminKey,
  liveNotification,
  refreshTrigger,
  open,
  onOpenChange,
  hideMobileTrigger = false,
  onUnreadCountChange,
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
  }, [isOpen, setIsOpen]);

  const handleToggleOpen = () => {
    const next = !isOpen;
    if (next) {
      markAsRead(notifications);
    }
    setIsOpen(next);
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

  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [unreadCount, onUnreadCountChange]);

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
        data-testid="header-notifications-trigger"
        onClick={handleToggleOpen}
        title={t('notifications.title', '消息通知')}
        aria-label={t('notifications.title', '消息通知')}
        className={`relative ui-header-icon h-8 w-8 text-xs cursor-pointer ${
          hideMobileTrigger ? 'hidden md:inline-flex' : ''
        } ${isOpen ? 'ui-header-icon-active' : ''}`}
      >
        <Bell className="w-4 h-4 shrink-0" />
        {unreadCount > 0 && (
          <span
            data-testid="header-notifications-badge"
            className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-0.5 rounded-full bg-rose-600 text-white font-mono text-[9px] font-bold flex items-center justify-center leading-none pointer-events-none"
          >
            {unreadBadgeText}
          </span>
        )}
      </button>

      {/* Click outside backdrop for mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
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
          className="fixed inset-x-3 top-14 ui-mobile-popover-top sm:absolute sm:right-0 sm:left-auto sm:top-full mt-0 sm:mt-2 w-auto sm:w-96 ui-popover p-3 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans flex flex-col space-y-2.5"
        >
          {/* Header Row */}
          <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Bell className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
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
                  className="text-[11px] text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 px-1.5 py-0.5 rounded transition-colors flex items-center gap-1 cursor-pointer"
                  title={t('notifications.clearAll', '清空全部')}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t('notifications.clearAll', '清空全部')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void fetchHistory()}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title={t('notifications.refresh', '刷新通知')}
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

          {/* List Content */}
          <div className="max-h-80 sm:max-h-96 overflow-y-auto space-y-2 pr-0.5">
            {notifications.length === 0 ? (
              <div className="py-8 flex flex-col items-center justify-center text-center space-y-1.5 text-[var(--text-secondary)]">
                <BellOff className="w-8 h-8 stroke-1 text-[var(--text-muted)] opacity-60" />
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
                    className="p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] hover:border-[var(--border-hover)] transition-all group"
                  >
                    <div className="flex items-start gap-2">
                      <div className="mt-0.5 shrink-0">
                        <IconComponent className={`w-3.5 h-3.5 ${typeConfig.iconClass}`} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          {item.title && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] truncate max-w-[140px]">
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
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-testid={`header-notification-delete-${item.id}`}
                          onClick={(e) => void handleDeleteItem(e, item.id)}
                          title={t('notifications.delete', '删除此通知')}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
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
