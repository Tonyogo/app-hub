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
  toCustomWebAppItemFromDiscover,
} from '../utils/discoverSwitcherHelper';
import ExternalAppFavicon from './ExternalAppFavicon';

export interface DiscoverAppSwitcherProps {
  variant?: 'desktop' | 'mobile';
  interactive?: boolean;
  children?: React.ReactNode;
  discoverSubView: MobileDiscoverSubView;
  activeEmbeddedApp: CustomWebAppItem | null;
  apps?: DiscoverAppItem[];
  keepAliveAppIds?: string[];
  adminKey: string;
  onBackToHub: () => void;
  onSelectTool: (tool: DiscoverToolId) => void;
  onSelectCustomApp: (app: CustomWebAppItem) => void;
}

export const DiscoverAppSwitcher: React.FC<DiscoverAppSwitcherProps> = ({
  variant = 'desktop',
  interactive = true,
  children,
  discoverSubView,
  activeEmbeddedApp,
  apps,
  keepAliveAppIds = [],
  adminKey,
  onBackToHub,
  onSelectTool,
  onSelectCustomApp,
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const resolvedApps = useMemo(() => (apps && apps.length > 0 ? apps : loadDiscoverApps()), [apps]);

  const groupedApps = useMemo(() => groupDiscoverSwitcherApps(resolvedApps), [resolvedApps]);

  const keepAliveSet = useMemo(() => new Set(keepAliveAppIds), [keepAliveAppIds]);

  const activeMeta = resolveActiveDiscoverMeta(discoverSubView, activeEmbeddedApp);
  const activeTitle =
    discoverSubView === 'embeddedWeb' && activeMeta.customApp?.name
      ? activeMeta.customApp.name
      : t(activeMeta.titleKey, activeMeta.fallbackTitle);

  useEffect(() => {
    setIsOpen(false);
  }, [discoverSubView, activeEmbeddedApp?.id]);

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
    if (app.type === 'builtin') {
      onSelectTool(app.id as DiscoverToolId);
      return;
    }
    onSelectCustomApp(toCustomWebAppItemFromDiscover(app));
  };

  const renderMenuItem = (app: DiscoverAppItem) => {
    const isCurrent = app.id === activeMeta.activeId;
    const isKeptAlive = app.type === 'custom' && keepAliveSet.has(app.id);
    const title = getItemTitle(app);

    return (
      <button
        key={app.id}
        type="button"
        role="menuitem"
        data-testid={`discover-switcher-item-${app.id}`}
        onClick={() => handleSelectMenuItem(app)}
        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors text-left cursor-pointer ${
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
    );
  };

  const isMobileVariant = variant === 'mobile';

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
        <button
          type="button"
          data-testid="discover-app-switcher-trigger"
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((prev) => !prev)}
          title={activeTitle}
          className={`ui-header-pill h-8 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium max-w-[168px] lg:max-w-[220px] min-w-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${
            isOpen ? 'ui-header-pill-active' : ''
          }`}
        >
          <span className="flex items-center justify-center shrink-0">
            {renderActiveTriggerIcon()}
          </span>
          <span className="truncate font-semibold text-[var(--text-primary)]">{activeTitle}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      )}

      {isOpen && (
        <div
          className="fixed inset-0 top-12 ui-mobile-below-header bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
          onClick={() => setIsOpen(false)}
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
              : 'absolute left-5 top-full mt-1.5 w-64 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans'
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
    </div>
  );
};

export default DiscoverAppSwitcher;
