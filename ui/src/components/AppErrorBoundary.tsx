import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { isChunkLoadError, triggerHardReload } from '../utils/chunkRecoveryHelper';

interface FallbackCardProps {
  error: Error | null;
  onRetry: () => void;
  variant: 'inline' | 'modal';
  onClose?: () => void;
}

const ErrorBoundaryFallbackCard: React.FC<FallbackCardProps> = ({
  error,
  onRetry,
  variant,
  onClose,
}) => {
  const { t } = useTranslation();
  const isChunkErr = isChunkLoadError(error);

  const title = isChunkErr
    ? t('nav.appUpdatedTitle', '检测到新版本或页面资源已更新')
    : t('nav.renderErrorTitle', '页面加载出现异常');

  const description = isChunkErr
    ? t(
        'nav.appUpdatedDesc',
        '当前打开的页面引用了旧版资源分包，请点击下方按钮刷新页面以加载最新版本。'
      )
    : t('nav.renderErrorDesc', '渲染当前视图时遇到意外错误，你可以尝试重新加载或刷新页面。');

  useEffect(() => {
    if (variant !== 'modal' || !onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [variant, onClose]);

  const handleHardReload = () => {
    triggerHardReload();
  };

  const cardBody = (
    <div
      role={variant === 'modal' ? 'dialog' : undefined}
      aria-modal={variant === 'modal' ? 'true' : undefined}
      className={`relative max-w-md w-full ui-card ${
        variant === 'modal' ? 'ui-modal-shell' : ''
      } p-6 text-center space-y-4 shadow-lg`}
      onClick={variant === 'modal' ? (e) => e.stopPropagation() : undefined}
    >
      {variant === 'modal' && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close', '关闭')}
          title={t('common.close', '关闭')}
          className="absolute top-3 right-3 text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1.5 rounded-xl hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      <div className="w-12 h-12 mx-auto rounded-2xl ui-badge-warning flex items-center justify-center">
        <AlertTriangle className="w-6 h-6" />
      </div>
      <div className="space-y-1.5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{description}</p>
        {error?.message && (
          <p className="text-[11px] font-mono text-[var(--text-muted)] bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 break-all mt-2">
            {error.message}
          </p>
        )}
      </div>
      <div className="flex items-center justify-center gap-2.5 pt-1">
        <button
          type="button"
          onClick={onRetry}
          className="ui-btn-secondary px-3.5 py-2 flex items-center space-x-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{t('nav.retryLoad', '重试')}</span>
        </button>
        <button
          type="button"
          onClick={handleHardReload}
          className="ui-btn-primary px-4 py-2 flex items-center space-x-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{t('nav.reloadNow', '立即刷新')}</span>
        </button>
      </div>
    </div>
  );

  if (variant === 'modal') {
    const overlay = (
      <div
        className="fixed inset-0 z-50 backdrop-blur-xl bg-zinc-950/35 dark:bg-black/60 flex items-center justify-center p-4 animate-in fade-in duration-150 font-sans"
        onClick={onClose}
      >
        {cardBody}
      </div>
    );
    return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay;
  }

  return (
    <div className="flex-1 flex items-center justify-center p-6 min-h-[260px] h-full w-full bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {cardBody}
    </div>
  );
};

export interface AppErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  variant?: 'inline' | 'modal';
  onClose?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <ErrorBoundaryFallbackCard
          error={this.state.error}
          onRetry={this.handleReset}
          variant={this.props.variant ?? 'inline'}
          onClose={this.props.onClose}
        />
      );
    }
    return this.props.children;
  }
}

export default AppErrorBoundary;
