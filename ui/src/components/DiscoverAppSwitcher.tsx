import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Play,
  Users,
  Globe,
  Compass,
  ArrowLeft,
  Check,
  Plus,
  Maximize2,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { resolveTintedTone } from '../theme/toneHelpers';
import type { DiscoverAppItem, DiscoverToolId } from '../types/discoverApps';
import type { CustomWebAppItem } from '../types/customWebApps';
import { loadDiscoverApps } from '../utils/discoverAppsStorage';
import type { MobileDiscoverSubView } from '../utils/mobileViewportHelper';
import {
  resolveActiveDiscoverMeta,
  groupDiscoverSwitcherApps,
  filterAvailableSplitApps,
  toCustomWebAppItemFromDiscover,
} from '../utils/discoverSwitcherHelper';
import { MAX_DISCOVER_SPLIT_PANES } from '../utils/discoverWorkspaceHelper';
import ExternalAppFavicon from './ExternalAppFavicon';

export interface DiscoverAppSwitcherProps {
  variant?: 'desktop' | 'mobile';
  interactive?: boolean;
  children?: React.ReactNode;
  discoverSubView: MobileDiscoverSubView;
  activeEmbeddedApp: CustomWebAppItem | null;
  apps?: DiscoverAppItem[];
  keepAliveAppIds?: string[];
  splitPaneIds?: string[];
  maxSplitPanes?: number;
  adminKey: string;
  onBackToHub: () => void;
  onSelectTool: (tool: DiscoverToolId) => void;
  onSelectCustomApp: (app: CustomWebAppItem) => void;
  onAddSplitTool?: (tool: DiscoverToolId) => void;
  onAddSplitCustomApp?: (app: CustomWebAppItem) => void;
  onSoloFocusedPane?: () => void;
}

export const DiscoverAppSwitcher: React.FC<DiscoverAppSwitcherProps> = ({
  variant = 'desktop',
  interactive = true,
  children,
  discoverSubView,
  activeEmbeddedApp,
  apps,
  keepAliveAppIds = [],
  splitPaneIds = [],
  maxSplitPanes = MAX_DISCOVER_SPLIT_PANES,
  adminKey,
  onBackToHub,
  onSelectTool,
  onSelectCustomApp,
  onAddSplitTool,
  onAddSplitCustomApp,
  onSoloFocusedPane,
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [isAddSplitOpen, setIsAddSplitOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const isMobileVariant = variant === 'mobile';

  const resolvedApps = useMemo(() => (apps && apps.length > 0 ? apps : loadDiscoverApps()), [apps]);

  const groupedApps = useMemo(() => groupDiscoverSwitcherApps(resolvedApps), [resolvedApps]);

  const keepAliveSet = useMemo(() => new Set(keepAliveAppIds), [keepAliveAppIds]);
  const splitPaneSet = useMemo(() => new Set(splitPaneIds), [splitPaneIds]);
  const isMultiPane = !isMobileVariant && splitPaneIds.length >= 2;
  const canAddSplit =
    !isMobileVariant &&
    Boolean(onAddSplitTool || onAddSplitCustomApp) &&
    splitPaneIds.length < maxSplitPanes;
  const availableSplitApps = useMemo(
    () => filterAvailableSplitApps(resolvedApps, splitPaneIds),
    [resolvedApps, splitPaneIds]
  );

  const activeMeta = resolveActiveDiscoverMeta(discoverSubView, activeEmbeddedApp);
  const activeTitle =
    discoverSubView === 'embeddedWeb' && activeMeta.customApp?.name
      ? activeMeta.customApp.name
      : t(activeMeta.titleKey, activeMeta.fallbackTitle);

  useEffect(() => {
    setIsOpen(false);
    setIsAddSplitOpen(false);
  }, [discoverSubView, activeEmbeddedApp?.id, splitPaneIds.length]);

  useEffect(() => {
    if (!isOpen && !isAddSplitOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsAddSplitOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsAddSplitOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isAddSplitOpen]);

  const getItemTitle = (app: DiscoverAppItem): string => {
    if (app.id === 'playground') return t('discover.playgroundTitle', 'AI 对话工作台');
    if (app.id === 'agentGroupChat') return t('discover.agentGroupChatTitle', 'Agent 圆桌');
    return app.name;
  };

  const renderActiveTriggerIcon = () => {
    if (discoverSubView === 'playground') {
      return <Play className="w-3.5 h-3.5 text-[var(--accent-text)] fill-current shrink-0" />;
    }
    if (discoverSubView === 'agentGroupChat') {
      return <Users className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />;
    }
    if (discoverSubView === 'embeddedWeb' && activeEmbeddedApp?.url) {
      return (
        <ExternalAppFavicon
          url={activeEmbeddedApp.url}
          name={activeEmbeddedApp.name}
          adminKey={adminKey}
          sizeClass="w-4 h-4"
        />
      );
    }
    return <Globe className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />;
  };

  const renderMenuIcon = (app: DiscoverAppItem) => {
    if (app.id === 'playground' || app.icon === 'Play') {
      return <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />;
    }
    if (app.id === 'agentGroupChat' || app.icon === 'Users') {
      return <Users className="w-3.5 h-3.5" />;
    }
    if (app.type === 'custom' && app.url) {
      return (
        <ExternalAppFavicon
          url={app.url}
          name={app.name}
          adminKey={adminKey}
          sizeClass="w-3.5 h-3.5"
        />
      );
    }
    return <Globe className="w-3.5 h-3.5" />;
  };

  const handleSelectMenuItem = (app: DiscoverAppItem) => {
    setIsOpen(false);
    setIsAddSplitOpen(false);
    if (app.type === 'builtin') {
      onSelectTool(app.id as DiscoverToolId);
      return;
    }
    onSelectCustomApp(toCustomWebAppItemFromDiscover(app));
  };

  const handleAddSplitMenuItem = (app: DiscoverAppItem) => {
    setIsOpen(false);
    setIsAddSplitOpen(false);
    if (app.type === 'builtin') {
      onAddSplitTool?.(app.id as DiscoverToolId);
      return;
    }
    if (app.url?.trim()) {
      onAddSplitCustomApp?.(toCustomWebAppItemFromDiscover(app));
    }
  };

  const renderMenuItem = (app: DiscoverAppItem) => {
    const isCurrent = app.id === activeMeta.activeId;
    const isInSplit = !isMobileVariant && splitPaneSet.has(app.id);
    const isKeptAlive = app.type === 'custom' && keepAliveSet.has(app.id);
    const showRowAddSplit =
      !isMobileVariant &&
      canAddSplit &&
      !isInSplit &&
      (app.type === 'builtin' ? Boolean(onAddSplitTool) : Boolean(onAddSplitCustomApp && app.url));
    const title = getItemTitle(app);

    return (
      <div key={app.id} className="flex items-center gap-1">
        <button
          type="button"
          role="menuitem"
          data-testid={`discover-switcher-item-${app.id}`}
          onClick={() => handleSelectMenuItem(app)}
          className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors text-left cursor-pointer ${
            isCurrent
              ? 'bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--text-primary)] font-semibold'
              : 'hover:bg-[var(--bg-surface-hover)] border border-transparent text-[var(--text-primary)] font-medium'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div
              className={`w-6 h-6 rounded-md ${
                resolveTintedTone(app.color).container
              } flex items-center justify-center shrink-0`}
            >
              {renderMenuIcon(app)}
            </div>
            <span className="truncate">{title}</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isInSplit && !isCurrent && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded ui-badge-neutral shrink-0">
                {t('discover.inSplitView', '已并列')}
              </span>
            )}
            {isKeptAlive && (
              <span
                data-testid={`discover-switcher-keepalive-${app.id}`}
                title={t('discover.keepAliveRunning', '后台保活运行中')}
                className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
              />
            )}
            {isCurrent && <Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />}
          </div>
        </button>

        {showRowAddSplit && (
          <button
            type="button"
            data-testid={`discover-switcher-add-split-${app.id}`}
            title={t('discover.splitOpen', '并列打开')}
            aria-label={t('discover.splitOpen', '并列打开')}
            onClick={(e) => {
              e.stopPropagation();
              handleAddSplitMenuItem(app);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent-text)] hover:bg-[var(--accent-soft-bg)] border border-transparent hover:border-[var(--accent-soft-border)] transition-colors shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  };

  const renderAddSplitItem = (app: DiscoverAppItem) => {
    const title = getItemTitle(app);
    return (
      <button
        key={app.id}
        type="button"
        role="menuitem"
        data-testid={`discover-add-split-item-${app.id}`}
        onClick={() => handleAddSplitMenuItem(app)}
        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors text-left cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div
            className={`w-6 h-6 rounded-md ${
              resolveTintedTone(app.color).container
            } flex items-center justify-center shrink-0`}
          >
            {renderMenuIcon(app)}
          </div>
          <span className="truncate">{title}</span>
        </div>
        <Plus className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
      </button>
    );
  };

  if (isMobileVariant && !interactive) {
    return <div className="flex items-center gap-1.5 min-w-0 flex-1">{children}</div>;
  }

  return (
    <div
      ref={containerRef}
      data-testid={isMobileVariant ? 'mobile-discover-app-switcher' : 'discover-app-switcher'}
      className={
        isMobileVariant
          ? 'relative flex items-center min-w-0 flex-1'
          : 'relative flex items-center gap-1.5 ml-0.5 min-w-0'
      }
    >
      {!isMobileVariant && (
        <ChevronRight
          className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
          aria-hidden="true"
        />
      )}

      {isMobileVariant ? (
        <button
          type="button"
          data-testid="mobile-discover-app-switcher-trigger"
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((prev) => !prev)}
          title={activeTitle}
          className={`inline-flex items-center gap-1.5 min-w-0 max-w-full h-8 px-1.5 -ml-1 rounded-lg transition-colors cursor-pointer ${
            isOpen ? 'bg-[var(--bg-surface-hover)]' : 'hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          {children}
          <ChevronDown
            className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      ) : (
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            data-testid="discover-app-switcher-trigger"
            aria-haspopup="menu"
            aria-expanded={isOpen}
            onClick={() => {
              setIsAddSplitOpen(false);
              setIsOpen((prev) => !prev);
            }}
            title={activeTitle}
            className={`ui-header-pill h-8 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium ${
              isMultiPane ? 'max-w-[200px] lg:max-w-[250px]' : 'max-w-[168px] lg:max-w-[220px]'
            } min-w-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${
              isOpen ? 'ui-header-pill-active' : ''
            }`}
          >
            <span className="flex items-center justify-center shrink-0">
              {renderActiveTriggerIcon()}
            </span>
            <span className="truncate font-semibold text-[var(--text-primary)]">{activeTitle}</span>
            {isMultiPane && (
              <span
                data-testid="discover-switcher-split-count"
                className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-full ui-badge-accent leading-none shrink-0"
              >
                {splitPaneIds.length}/{maxSplitPanes}
              </span>
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-150 ${
                isOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {canAddSplit && availableSplitApps.totalCount > 0 && (
            <button
              type="button"
              data-testid="discover-add-split-trigger"
              aria-haspopup="menu"
              aria-expanded={isAddSplitOpen}
              title={t('discover.addSplitPane', '添加分屏')}
              aria-label={t('discover.addSplitPane', '添加分屏')}
              onClick={() => {
                setIsOpen(false);
                setIsAddSplitOpen((prev) => !prev);
              }}
              className={`ui-header-icon h-8 w-8 shrink-0 cursor-pointer ${
                isAddSplitOpen ? 'ui-header-icon-active' : ''
              }`}
            >
              <Plus className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {(isOpen || isAddSplitOpen) && (
        <div
          className="fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
          onClick={() => {
            setIsOpen(false);
            setIsAddSplitOpen(false);
          }}
          aria-hidden="true"
        />
      )}

      {isOpen && (
        <div
          role="menu"
          aria-label={t('nav.discover')}
          data-testid="discover-app-switcher-popover"
          className={
            isMobileVariant
              ? 'fixed inset-x-3 top-14 ui-mobile-popover-top w-auto ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans'
              : 'absolute left-5 top-full mt-1.5 w-72 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans'
          }
        >
          <button
            type="button"
            role="menuitem"
            data-testid="discover-switcher-back-hub"
            onClick={() => {
              setIsOpen(false);
              onBackToHub();
            }}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <ArrowLeft className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span className="truncate">{t('discover.backToDiscover', '返回发现')}</span>
            </span>
            <Compass className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          </button>

          {isMultiPane && onSoloFocusedPane && (
            <button
              type="button"
              role="menuitem"
              data-testid="discover-switcher-solo-pane"
              onClick={() => {
                setIsOpen(false);
                onSoloFocusedPane();
              }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Maximize2 className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                <span className="truncate">{t('discover.soloFocusedPane', '仅保留当前应用')}</span>
              </span>
            </button>
          )}

          {groupedApps.totalCount > 0 && (
            <div className="my-1 border-t border-[var(--border-subtle)]" />
          )}

          <div className="max-h-72 overflow-y-auto space-y-1">
            {groupedApps.builtinApps.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] select-none">
                  {t('discover.builtinSectionTitle', '内置 AI 工作台')}
                </div>
                {groupedApps.builtinApps.map((app) => renderMenuItem(app))}
              </div>
            )}

            {groupedApps.customApps.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] select-none">
                  {t('discover.customSectionTitle', '自定义与扩展应用')}
                </div>
                {groupedApps.customApps.map((app) => renderMenuItem(app))}
              </div>
            )}
          </div>
        </div>
      )}

      {!isMobileVariant && isAddSplitOpen && canAddSplit && (
        <div
          role="menu"
          aria-label={t('discover.addSplitTitle', '选择要并列打开的应用')}
          data-testid="discover-add-split-popover"
          className="absolute right-0 top-full mt-1.5 w-64 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans"
        >
          <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] border-b border-[var(--border-subtle)] mb-1">
            {t('discover.addSplitTitle', '选择要并列打开的应用')}
          </div>
          {availableSplitApps.totalCount === 0 ? (
            <div className="px-2.5 py-3 text-xs text-[var(--text-muted)] text-center">
              {t('discover.noMoreAppsToSplit', '没有更多可并列的应用')}
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-1">
              {availableSplitApps.builtinApps.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] select-none">
                    {t('discover.builtinSectionTitle', '内置 AI 工作台')}
                  </div>
                  {availableSplitApps.builtinApps.map((app) => renderAddSplitItem(app))}
                </div>
              )}

              {availableSplitApps.customApps.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] select-none">
                    {t('discover.customSectionTitle', '自定义与扩展应用')}
                  </div>
                  {availableSplitApps.customApps.map((app) => renderAddSplitItem(app))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default DiscoverAppSwitcher;
