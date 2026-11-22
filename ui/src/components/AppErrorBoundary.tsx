import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { isChunkLoadError } from '../utils/chunkRecoveryHelper';

interface FallbackCardProps {
  error: Error | null;
  onRetry: () => void;
}

const ErrorBoundaryFallbackCard: React.FC<FallbackCardProps> = ({ error, onRetry }) => {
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

  const handleHardReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center p-6 min-h-[260px] h-full w-full bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="max-w-md w-full ui-card p-6 text-center space-y-4 shadow-lg">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center">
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
    </div>
  );
};

export interface AppErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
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
      return <ErrorBoundaryFallbackCard error={this.state.error} onRetry={this.handleReset} />;
    }
    return this.props.children;
  }
}

export default AppErrorBoundary;
