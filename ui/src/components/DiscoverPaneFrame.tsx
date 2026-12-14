import React from 'react';
import { GripVertical, Maximize2, Play, RefreshCw, Users, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import type { CustomWebAppItem } from '../types/customWebApps';
import type { DiscoverPaneKind } from '../utils/discoverWorkspaceHelper';
import ExternalAppFavicon from './ExternalAppFavicon';

export interface DiscoverPaneFrameProps {
  paneId: string;
  kind: DiscoverPaneKind;
  title: string;
  customApp?: CustomWebAppItem;
  adminKey: string;
  isSplitMode: boolean;
  isFocused: boolean;
  isFullscreen: boolean;
  isDragging?: boolean;
  dropIndicatorSide?: 'left' | 'right' | null;
  onFocus: (paneId: string) => void;
  onReload: (paneId: string) => void;
  onSolo: (paneId: string) => void;
  onClose: (paneId: string) => void;
  onHeaderPointerDown?: (paneId: string, e: React.PointerEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}

export const DiscoverPaneFrame: React.FC<DiscoverPaneFrameProps> = ({
  paneId,
  kind,
  title,
  customApp,
  adminKey,
  isSplitMode,
  isFocused,
  isFullscreen,
  isDragging = false,
  dropIndicatorSide = null,
  onFocus,
  onReload,
  onSolo,
  onClose,
  onHeaderPointerDown,
  children,
}) => {
  const { t } = useTranslation();

  if (!isSplitMode) {
    return <div className="w-full h-full flex flex-col min-h-0 min-w-0">{children}</div>;
  }

  return (
    <div
      data-focused={isFocused ? 'true' : 'false'}
      onPointerDownCapture={() => onFocus(paneId)}
      onFocusCapture={() => onFocus(paneId)}
      className={`relative w-full h-full flex flex-col min-h-0 min-w-0 overflow-hidden bg-[var(--bg-surface)] border transition-colors ${
        isFullscreen ? 'rounded-none' : 'rounded-2xl shadow-sm'
      } ${
        isFocused
          ? 'border-[var(--accent-soft-border)]'
          : 'border-[var(--border-subtle)] hover:border-[var(--border-default,var(--border-subtle))]'
      } ${isDragging ? 'opacity-80' : ''}`}
    >
      {dropIndicatorSide && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute top-0 bottom-0 z-20 w-[2px] bg-[var(--accent-fill)] ${
            dropIndicatorSide === 'left' ? 'left-0' : 'right-0'
          }`}
        />
      )}

      <div
        data-testid={`discover-pane-header-${paneId}`}
        data-focused={isFocused ? 'true' : 'false'}
        className={`relative h-9 shrink-0 flex items-center justify-between gap-2 px-2.5 border-b border-[var(--border-subtle)] select-none ${
          isFocused ? 'bg-[var(--accent-soft-bg)]/50' : 'bg-[var(--bg-sidebar)]'
        }`}
      >
        {isFocused && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 right-0 h-[2px] bg-[var(--accent-fill)]"
          />
        )}

        <div
          onPointerDown={(e) => onHeaderPointerDown?.(paneId, e)}
          title={t('discover.dragToReorder', '拖拽调整左右顺序')}
          className="flex items-center gap-1.5 min-w-0 flex-1 cursor-grab active:cursor-grabbing py-1 touch-none"
        >
          <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          {kind === 'playground' ? (
            <Play className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
          ) : kind === 'agentGroupChat' ? (
            <Users className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
          ) : (
            <ExternalAppFavicon
              url={customApp?.url}
              name={title}
              adminKey={adminKey}
              sizeClass="w-3.5 h-3.5 shrink-0"
            />
          )}
          <span
            className={`text-xs font-medium truncate ${
              isFocused ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            {title}
          </span>
        </div>

        <div
          className="flex items-center gap-0.5 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            data-testid={`discover-pane-reload-${paneId}`}
            onClick={(e) => {
              e.stopPropagation();
              onReload(paneId);
            }}
            title={t('discover.reloadPane', '刷新此应用')}
            aria-label={t('discover.reloadPane', '刷新此应用')}
            className="h-6 w-6 rounded-md inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid={`discover-pane-solo-${paneId}`}
            onClick={(e) => {
              e.stopPropagation();
              onSolo(paneId);
            }}
            title={t('discover.soloPane', '独占展开')}
            aria-label={t('discover.soloPane', '独占展开')}
            className="h-6 w-6 rounded-md inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid={`discover-pane-close-${paneId}`}
            onClick={(e) => {
              e.stopPropagation();
              onClose(paneId);
            }}
            title={t('discover.closePane', '关闭分屏')}
            aria-label={t('discover.closePane', '关闭分屏')}
            className="h-6 w-6 rounded-md inline-flex items-center justify-center text-[var(--text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        {children}
      </div>
    </div>
  );
};

export default DiscoverPaneFrame;
