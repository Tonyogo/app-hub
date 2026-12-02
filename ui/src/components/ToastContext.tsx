import React, { createContext, useContext, useState, useCallback, useMemo, useEffect } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import {
  ToastType,
  ToastItem,
  enqueueToast,
  removeToastById,
  parseIncomingNotification,
} from '../utils/toastHelpers';

export interface ToastContextValue {
  toasts: ToastItem[];
  showToast: (type: ToastType, message: string, durationMs?: number) => void;
  dismissToast: (id: string) => void;
  success: (message: string, durationMs?: number) => void;
  error: (message: string, durationMs?: number) => void;
  warning: (message: string, durationMs?: number) => void;
  info: (message: string, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_TYPE_CONFIG: Record<
  ToastType,
  {
    icon: React.ComponentType<{ className?: string }>;
    iconClass: string;
    iconWrapClass: string;
    borderClass: string;
  }
> = {
  success: {
    icon: CheckCircle2,
    iconClass: 'text-emerald-700 dark:text-emerald-400',
    iconWrapClass: 'bg-emerald-50 dark:bg-emerald-500/15',
    borderClass: 'border-emerald-200 dark:border-emerald-500/35',
  },
  error: {
    icon: AlertCircle,
    iconClass: 'text-rose-700 dark:text-rose-400',
    iconWrapClass: 'bg-rose-50 dark:bg-rose-500/15',
    borderClass: 'border-rose-200 dark:border-rose-500/35',
  },
  warning: {
    icon: AlertTriangle,
    iconClass: 'text-amber-700 dark:text-amber-400',
    iconWrapClass: 'bg-amber-50 dark:bg-amber-500/15',
    borderClass: 'border-amber-200 dark:border-amber-500/35',
  },
  info: {
    icon: Info,
    iconClass: 'text-blue-700 dark:text-blue-400',
    iconWrapClass: 'bg-blue-50 dark:bg-blue-500/15',
    borderClass: 'border-blue-200 dark:border-blue-500/35',
  },
};

interface ToastCardProps {
  item: ToastItem;
  onDismiss: (id: string) => void;
}

const ToastCard: React.FC<ToastCardProps> = ({ item, onDismiss }) => {
  useEffect(() => {
    const timer = setTimeout(() => {
      onDismiss(item.id);
    }, item.durationMs);

    return () => {
      clearTimeout(timer);
    };
  }, [item.id, item.durationMs, onDismiss]);

  const config = TOAST_TYPE_CONFIG[item.type];
  const IconComponent = config.icon;

  return (
    <div
      role="alert"
      style={{ boxShadow: 'var(--shadow-popover)' }}
      className={`pointer-events-auto bg-[var(--bg-surface)] rounded-xl px-3.5 py-2.5 border flex items-start gap-2.5 text-xs text-[var(--text-primary)] animate-in fade-in duration-150 ${config.borderClass}`}
    >
      <span className={`p-1 rounded-lg shrink-0 ${config.iconWrapClass}`}>
        <IconComponent className={`w-3.5 h-3.5 ${config.iconClass}`} />
      </span>
      <span className="flex-1 break-words leading-relaxed select-text pt-0.5">{item.message}</span>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] p-0.5 rounded-md transition-colors shrink-0 -mr-1 -mt-0.5"
        aria-label="Close notification"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string): void => {
    setToasts((prev) => removeToastById(prev, id));
  }, []);

  const showToast = useCallback((type: ToastType, message: string, durationMs?: number): void => {
    setToasts((prev) => enqueueToast(prev, { type, message, durationMs }));
  }, []);

  const success = useCallback(
    (message: string, durationMs?: number): void => {
      showToast('success', message, durationMs);
    },
    [showToast]
  );

  const error = useCallback(
    (message: string, durationMs?: number): void => {
      showToast('error', message, durationMs);
    },
    [showToast]
  );

  const warning = useCallback(
    (message: string, durationMs?: number): void => {
      showToast('warning', message, durationMs);
    },
    [showToast]
  );

  const info = useCallback(
    (message: string, durationMs?: number): void => {
      showToast('info', message, durationMs);
    },
    [showToast]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleMessage = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      const record = data as Record<string, unknown>;
      if (record.type === 'APP_HUB_TOAST') {
        const payload = record.payload ?? record;
        const parsed = parseIncomingNotification(payload);
        if (parsed) {
          showToast(parsed.type, parsed.message, parsed.durationMs);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [showToast]);

  const contextValue = useMemo<ToastContextValue>(
    () => ({
      toasts,
      showToast,
      dismissToast,
      success,
      error,
      warning,
      info,
    }),
    [toasts, showToast, dismissToast, success, error, warning, info]
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        className="fixed top-14 ui-mobile-popover-top inset-x-3 sm:top-4 sm:right-4 sm:left-auto sm:w-[22rem] z-[100] flex flex-col gap-2 pointer-events-none"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((toast) => (
          <ToastCard key={toast.id} item={toast} onDismiss={dismissToast} />
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
