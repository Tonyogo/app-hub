import React, { useState, useEffect } from 'react';
import {
  FileText,
  Play,
  Users,
  Languages,
  CheckSquare,
  ChevronRight,
  ArrowUpRight,
  ExternalLink,
  Globe,
  Plus,
  Settings2,
  Server,
  Columns2,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { resolveTintedTone } from '../theme/toneHelpers';
import { DiscoverAppItem, DiscoverToolId } from '../types/discoverApps';
import { CustomWebAppItem } from '../types/customWebApps';
import { loadCustomWebApps } from '../utils/customWebAppsStorage';
import {
  DEFAULT_DISCOVER_APPS,
  loadDiscoverApps,
  fetchRemoteDiscoverApps,
  saveRemoteDiscoverApps,
  upsertCustomAppInList,
  deleteCustomAppInList,
} from '../utils/discoverAppsStorage';
import DiscoverConfigModal from './DiscoverConfigModal';
import CustomWebAppModal from './CustomWebAppModal';
import ExternalAppFavicon from './ExternalAppFavicon';

export const PRESET_APP_GRADIENTS = [
  'from-emerald-500 to-teal-600',
  'from-orange-500 to-amber-600',
  'from-violet-500 to-purple-600',
  'from-blue-500 to-cyan-600',
];

export type { DiscoverToolId };

export interface DiscoverHubViewProps {
  adminKey: string;
  initialApps?: DiscoverAppItem[];
  keepAliveAppIds?: string[];
  splitAppIds?: string[];
  onSelectTool: (tool: DiscoverToolId) => void;
  onSelectCustomApp?: (app: CustomWebAppItem) => void;
  onSplitSelectTool?: (tool: DiscoverToolId) => void;
  onSplitSelectCustomApp?: (app: CustomWebAppItem) => void;
  onAppsChange?: (apps: DiscoverAppItem[]) => void;
}

export const DiscoverHubView: React.FC<DiscoverHubViewProps> = ({
  adminKey,
  initialApps,
  keepAliveAppIds = [],
  splitAppIds = [],
  onSelectTool,
  onSelectCustomApp,
  onSplitSelectTool,
  onSplitSelectCustomApp,
  onAppsChange,
}) => {
  const { t } = useTranslation();
  const keepAliveSet = new Set(keepAliveAppIds);
  const splitSet = new Set(splitAppIds);
  const [apps, setApps] = useState<DiscoverAppItem[]>(() =>
    initialApps && initialApps.length > 0 ? initialApps : loadDiscoverApps()
  );
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [isCustomAppModalOpen, setIsCustomAppModalOpen] = useState(false);
  const [customAppToEdit, setCustomAppToEdit] = useState<CustomWebAppItem | null>(null);

  useEffect(() => {
    if (initialApps && initialApps.length > 0) {
      setApps(initialApps);
      return;
    }
    fetchRemoteDiscoverApps(adminKey).then((remoteApps) => {
      if (remoteApps && remoteApps.length > 0) {
        setApps(remoteApps);
        onAppsChange?.(remoteApps);
      }
    });
  }, [adminKey, initialApps, onAppsChange]);

  const refreshApps = () => {
    fetchRemoteDiscoverApps(adminKey).then((remoteApps) => {
      if (remoteApps && remoteApps.length > 0) {
        setApps(remoteApps);
        onAppsChange?.(remoteApps);
      }
    });
  };

  const applyAndSaveApps = async (nextApps: DiscoverAppItem[]) => {
    setApps(nextApps);
    onAppsChange?.(nextApps);
    await saveRemoteDiscoverApps(nextApps, adminKey);
  };

  const handleSaveApps = async (newApps: DiscoverAppItem[]) => {
    await applyAndSaveApps(newApps);
  };

  const visibleApps = apps.filter((app) => app.enabled).sort((a, b) => a.order - b.order);
  const builtinApps = visibleApps.filter((app) => app.type === 'builtin');
  const customApps = visibleApps.filter((app) => app.type !== 'builtin');

  const getAppCapabilities = (app: DiscoverAppItem): string[] => {
    if (app.id === 'playground') {
      return [
        t('discover.playgroundCapProtocol', 'Claude / Gemini 双协议'),
        t('discover.playgroundCapThinking', '思维链展开'),
        t('discover.playgroundCapStream', '实时流式 SSE'),
      ];
    }
    if (app.id === 'agentGroupChat') {
      return [
        t('discover.roundtableCapRelay', '多角色接力'),
        t('discover.roundtableCapAudit', '并行审计'),
        t('discover.roundtableCapSynthesis', '圆桌自动总结'),
      ];
    }
    return [];
  };

  const handleOpenExternalApp = (e: React.MouseEvent, rawUrl?: string): void => {
    e.stopPropagation();
    if (!rawUrl || typeof window === 'undefined') return;
    window.open(rawUrl, '_blank', 'noopener,noreferrer');
  };

  const handleLaunchApp = (app: DiscoverAppItem) => {
    if (app.type === 'builtin') {
      onSelectTool(app.id as DiscoverToolId);
    } else {
      if (onSelectCustomApp) {
        onSelectCustomApp({
          id: app.id,
          name: app.name,
          url: app.url || '',
          description: app.description,
          icon: app.icon,
          color: app.color,
          useGateway: app.useGateway,
          createdAt: app.createdAt || Date.now(),
        });
      } else if (app.url) {
        window.open(app.url, '_blank');
      }
    }
  };

  const handleSplitLaunchApp = (
    e: React.MouseEvent | React.KeyboardEvent,
    app: DiscoverAppItem
  ): void => {
    e.stopPropagation();
    if (app.type === 'builtin') {
      onSplitSelectTool?.(app.id as DiscoverToolId);
      return;
    }
    if (app.url?.trim()) {
      onSplitSelectCustomApp?.({
        id: app.id,
        name: app.name,
        url: app.url,
        description: app.description,
        icon: app.icon,
        color: app.color,
        useGateway: app.useGateway,
        createdAt: app.createdAt || Date.now(),
      });
    }
  };

  const handleOpenAddCustomApp = () => {
    setCustomAppToEdit(null);
    setIsCustomAppModalOpen(true);
  };

  const handleOpenEditCustomApp = (app: DiscoverAppItem) => {
    setCustomAppToEdit({
      id: app.id,
      name: app.name,
      url: app.url || '',
      description: app.description,
      icon: app.icon,
      color: app.color,
      useGateway: app.useGateway,
      createdAt: app.createdAt || Date.now(),
    });
    setIsCustomAppModalOpen(true);
  };

  const handleSaveCustomApp = async (savedApp: CustomWebAppItem) => {
    const updated = upsertCustomAppInList(apps, {
      id: savedApp.id,
      type: 'custom',
      name: savedApp.name,
      description: savedApp.description,
      url: savedApp.url,
      icon: savedApp.icon || 'Globe',
      color: savedApp.color || 'from-orange-500 to-amber-600',
      badge: undefined,
      enabled: true,
      useGateway: savedApp.useGateway,
      createdAt: savedApp.createdAt,
    });
    await applyAndSaveApps(updated);
  };

  const handleDeleteCustomApp = async (appId: string) => {
    const updated = deleteCustomAppInList(apps, appId);
    await applyAndSaveApps(updated);
  };

  const getHostname = (rawUrl?: string) => {
    if (!rawUrl) return '';
    try {
      return new URL(rawUrl).hostname;
    } catch {
      return rawUrl;
    }
  };

  const renderAppIcon = (app: DiscoverAppItem, sizeClass = 'w-6 h-6') => {
    if (app.id === 'playground' || app.icon === 'Play') {
      return <Play className={`${sizeClass} ml-0.5 fill-current`} />;
    }
    if (app.id === 'agentGroupChat' || app.icon === 'Users') {
      return <Users className={sizeClass} />;
    }
    if (app.type === 'custom' && app.url) {
      return (
        <ExternalAppFavicon
          url={app.url}
          name={app.name}
          adminKey={adminKey}
          sizeClass={sizeClass}
        />
      );
    }
    return <Globe className={sizeClass} />;
  };

  const getAppTitle = (app: DiscoverAppItem) => {
    if (app.id === 'playground') return t('discover.playgroundTitle', 'AI 对话工作台');
    if (app.id === 'agentGroupChat') return t('discover.agentGroupChatTitle', 'Agent 圆桌');
    return app.name;
  };

  const getAppDesc = (app: DiscoverAppItem) => {
    if (app.id === 'playground')
      return t('discover.playgroundDesc', '多轮对话工作台，支持双协议、思维链与流式生成');
    if (app.id === 'agentGroupChat')
      return t('discover.agentGroupChatDesc', '多角色 Agent 实时接力讨论、自主点名交锋与圆桌总结');
    if (app.description) return app.description;
    if (app.type === 'custom' && app.url) return getHostname(app.url);
    return '';
  };

  const getAppBadge = (app: DiscoverAppItem) => {
    if (app.id === 'playground') return undefined;
    if (app.id === 'agentGroupChat') return undefined;
    if (app.badge) return app.badge;
    return undefined;
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6 animate-fadeIn pb-12">
      {/* ========================================================================= */}
      {/* 1. Mobile WeChat Style Discover Page (Strictly Read-Only Launcher)         */}
      {/* ========================================================================= */}
      <div className="md:hidden space-y-3.5 pt-1">
        {visibleApps.length > 0 ? (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl overflow-hidden shadow-sm divide-y divide-black/[0.04] dark:divide-white/[0.04]">
            {visibleApps.map((app) => (
              <div
                key={app.id}
                role="button"
                tabIndex={0}
                onClick={() => handleLaunchApp(app)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleLaunchApp(app);
                  }
                }}
                className="w-full flex items-center justify-between p-3.5 text-left active:bg-[var(--bg-surface-hover)] transition-colors group cursor-pointer"
              >
                <div className="flex items-center space-x-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl ${
                      resolveTintedTone(app.color).container
                    } flex items-center justify-center shrink-0 group-active:scale-95 transition-transform`}
                  >
                    {renderAppIcon(app, 'w-5 h-5')}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)] flex items-center space-x-1.5">
                      <span className="truncate">{getAppTitle(app)}</span>
                      {app.type === 'custom' && keepAliveSet.has(app.id) && (
                        <span
                          data-testid={`discover-mobile-keepalive-badge-${app.id}`}
                          title={t('discover.keepAliveRunning', '后台保活运行中')}
                          className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                        />
                      )}
                      {getAppBadge(app) && (
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded ui-badge-accent shrink-0">
                          {getAppBadge(app)}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {getAppDesc(app)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center space-x-1 shrink-0 ml-2">
                  {app.type === 'custom' && app.url && (
                    <button
                      type="button"
                      data-testid={`discover-mobile-open-external-${app.id}`}
                      onClick={(e) => handleOpenExternalApp(e, app.url)}
                      onKeyDown={(e) => e.stopPropagation()}
                      title={t('discover.openExternal', '在新窗口打开')}
                      aria-label={t('discover.openExternal', '在新窗口打开')}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors shrink-0"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </button>
                  )}
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0 group-active:translate-x-0.5 transition-transform" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-8 text-center space-y-2">
            <p className="text-xs text-[var(--text-muted)]">
              {t('discover.allHiddenPrompt', '当前所有应用均已隐藏')}
            </p>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 2. Desktop Two-Tier Discover Hub (Spotlight + Custom Directory)           */}
      {/* ========================================================================= */}
      <div className="hidden md:block space-y-7">
        {/* Unified Enterprise Page Header */}
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-[var(--text-primary)] tracking-tight">
              {t('discover.title')}
            </h2>
            <p className="text-[13px] text-[var(--text-secondary)]">{t('discover.subtitle')}</p>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            <button
              type="button"
              data-testid="discover-manage-btn"
              onClick={() => setIsConfigModalOpen(true)}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg ui-btn-secondary text-xs cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{t('discover.managePage', '页面配置')}</span>
            </button>
            <button
              type="button"
              data-testid="discover-add-app-btn"
              onClick={handleOpenAddCustomApp}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg ui-btn-primary text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('discover.addCustomApp', '添加应用')}</span>
            </button>
          </div>
        </div>

        {/* Two-Tier Card Directory or Empty State */}
        {visibleApps.length === 0 ? (
          <div className="ui-card p-12 text-center flex flex-col items-center justify-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">
              {t('discover.allHiddenPrompt', '当前所有应用均已隐藏')}
            </p>
            <button
              type="button"
              onClick={() => setIsConfigModalOpen(true)}
              className="px-4 py-2 text-xs ui-btn-primary rounded-lg"
            >
              {t('discover.openSettings', '打开配置')}
            </button>
          </div>
        ) : (
          <div className="space-y-7">
            {/* Tier 1: Featured Built-in AI Workbenches */}
            {builtinApps.length > 0 && (
              <section data-testid="discover-builtin-section" className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">
                      {t('discover.builtinSectionTitle', '内置 AI 工作台')}
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                      {builtinApps.length}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
                  {builtinApps.map((app) => {
                    const spotlightVariant =
                      app.id === 'agentGroupChat' ? 'ui-spotlight-violet' : 'ui-spotlight-azure';
                    const categoryPill =
                      app.id === 'agentGroupChat'
                        ? t('discover.builtinBadgeRoundtable', 'MULTI-AGENT')
                        : t('discover.builtinBadgePlayground', 'CORE WORKBENCH');
                    const ctaLabel =
                      app.id === 'agentGroupChat'
                        ? t('discover.startRoundtable', '开启圆桌讨论')
                        : t('discover.enterWorkbench', '立即进入工作台');
                    const capabilities = getAppCapabilities(app);

                    return (
                      <div
                        key={app.id}
                        role="button"
                        tabIndex={0}
                        data-testid={`discover-app-card-${app.id} custom-app-card-${app.name}`}
                        onClick={() => handleLaunchApp(app)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleLaunchApp(app);
                          }
                        }}
                        className={`ui-card ui-card-interactive ui-spotlight-card ${spotlightVariant} p-5 sm:p-6 flex flex-col justify-between group cursor-pointer`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-3 mb-4">
                            <div
                              className={`w-11 h-11 rounded-xl ${
                                resolveTintedTone(app.color).container
                              } flex items-center justify-center group-hover:scale-105 transition-transform shrink-0`}
                            >
                              {renderAppIcon(app, 'w-5 h-5')}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {splitSet.has(app.id) && (
                                <span
                                  data-testid={`discover-split-badge-${app.id}`}
                                  className="text-[10px] font-medium px-2 py-0.5 rounded-md ui-badge-accent shrink-0"
                                >
                                  {t('discover.inSplitView', '已并列')}
                                </span>
                              )}
                              <span className="text-[10px] font-mono tracking-wider px-2 py-0.5 rounded-md ui-badge-neutral font-medium shrink-0">
                                {categoryPill}
                              </span>
                            </div>
                          </div>

                          <h4 className="text-base font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)] transition-colors truncate">
                            {getAppTitle(app)}
                          </h4>
                          <p className="text-[13px] text-[var(--text-secondary)] mt-1.5 leading-relaxed line-clamp-2">
                            {getAppDesc(app)}
                          </p>

                          {capabilities.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mt-4">
                              {capabilities.map((cap) => (
                                <span key={cap} className="ui-capability-chip">
                                  {cap}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="pt-4 mt-5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs font-medium text-[var(--accent-text)]">
                          <span>{ctaLabel}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            {onSplitSelectTool && (
                              <button
                                type="button"
                                data-testid={`discover-split-open-${app.id}`}
                                onClick={(e) => handleSplitLaunchApp(e, app)}
                                onKeyDown={(e) => e.stopPropagation()}
                                title={t('discover.splitOpen', '并列打开')}
                                aria-label={t('discover.splitOpen', '并列打开')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] transition-colors cursor-pointer shrink-0"
                              >
                                <Columns2 className="w-3.5 h-3.5 shrink-0" />
                                <span>{t('discover.splitOpen', '并列打开')}</span>
                              </button>
                            )}
                            <ArrowUpRight className="w-4 h-4 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Tier 2: Custom & Extended Web Apps Directory */}
            <section data-testid="discover-custom-section" className="space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">
                    {t('discover.customSectionTitle', '自定义与扩展应用')}
                  </h3>
                  <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                    {customApps.length}
                  </span>
                </div>
              </div>

              {customApps.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {customApps.map((app) => (
                    <div
                      key={app.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`discover-app-card-${app.id} custom-app-card-${app.name}`}
                      onClick={() => handleLaunchApp(app)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleLaunchApp(app);
                        }
                      }}
                      className="ui-card ui-card-interactive p-5 flex flex-col justify-between group cursor-pointer"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-4">
                          <div
                            className={`w-10 h-10 rounded-lg ${
                              resolveTintedTone(app.color).container
                            } flex items-center justify-center group-hover:scale-105 transition-transform shrink-0`}
                          >
                            {renderAppIcon(app, 'w-5 h-5')}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {splitSet.has(app.id) && (
                              <span
                                data-testid={`discover-split-badge-${app.id}`}
                                className="text-[10px] font-medium px-2 py-0.5 rounded-md ui-badge-accent shrink-0"
                              >
                                {t('discover.inSplitView', '已并列')}
                              </span>
                            )}
                            {keepAliveSet.has(app.id) && (
                              <span
                                data-testid={`discover-keepalive-badge-${app.id}`}
                                title={t('discover.keepAliveRunning', '后台保活运行中')}
                                className="inline-flex items-center gap-1.5 text-[10px] font-medium px-2 py-0.5 rounded-md ui-badge-success shrink-0"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                <span>{t('discover.keepAliveShort', '运行中')}</span>
                              </span>
                            )}
                            {getAppBadge(app) && (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded-md ui-badge-accent font-medium">
                                {getAppBadge(app)}
                              </span>
                            )}
                          </div>
                        </div>
                        <h4 className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)] transition-colors truncate">
                          {getAppTitle(app)}
                        </h4>
                        {app.description ? (
                          <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed line-clamp-2">
                            {app.description}
                          </p>
                        ) : app.url ? (
                          <p className="text-[11px] font-mono text-[var(--text-muted)] mt-1.5 truncate">
                            {getHostname(app.url)}
                          </p>
                        ) : null}
                      </div>
                      <div className="pt-4 mt-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs font-medium text-[var(--accent-text)]">
                        <span className="truncate">{t('discover.openEmbedded', '内嵌打开')}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onSplitSelectCustomApp && app.url && (
                            <button
                              type="button"
                              data-testid={`discover-split-open-${app.id}`}
                              onClick={(e) => handleSplitLaunchApp(e, app)}
                              onKeyDown={(e) => e.stopPropagation()}
                              title={t('discover.splitOpen', '并列打开')}
                              aria-label={t('discover.splitOpen', '并列打开')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] transition-colors cursor-pointer shrink-0"
                            >
                              <Columns2 className="w-3.5 h-3.5 shrink-0" />
                              <span>{t('discover.splitOpen', '并列打开')}</span>
                            </button>
                          )}
                          {app.url ? (
                            <button
                              type="button"
                              data-testid={`discover-open-external-${app.id}`}
                              onClick={(e) => handleOpenExternalApp(e, app.url)}
                              onKeyDown={(e) => e.stopPropagation()}
                              title={t('discover.openExternal', '在新窗口打开')}
                              aria-label={t('discover.openExternal', '在新窗口打开')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] transition-colors cursor-pointer shrink-0"
                            >
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden xl:inline">
                                {t('discover.openExternal', '在新窗口打开')}
                              </span>
                            </button>
                          ) : (
                            <ArrowUpRight className="w-4 h-4 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  data-testid="discover-custom-empty-bar"
                  className="ui-card px-5 py-4 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center space-x-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 text-[var(--text-muted)]">
                      <Globe className="w-4 h-4" />
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] truncate">
                      {t(
                        'discover.emptyCustomPrompt',
                        '将内部运维控制台或第三方 Web 工具接入同一网关视图，支持 SSO 凭证透传。'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenAddCustomApp}
                    className="ui-btn-secondary inline-flex items-center space-x-1.5 px-3 py-1.5 text-xs shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('discover.addCustomApp', '添加应用')}</span>
                  </button>
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Discover Hub Config Modal */}
      <DiscoverConfigModal
        isOpen={isConfigModalOpen}
        apps={apps}
        adminKey={adminKey}
        onClose={() => setIsConfigModalOpen(false)}
        onAppsUpdated={refreshApps}
        onSaveApps={handleSaveApps}
        onOpenAddCustomApp={handleOpenAddCustomApp}
        onOpenEditCustomApp={handleOpenEditCustomApp}
      />

      {/* Custom Web App Modal */}
      <CustomWebAppModal
        isOpen={isCustomAppModalOpen}
        appToEdit={customAppToEdit}
        adminKey={adminKey}
        onClose={() => setIsCustomAppModalOpen(false)}
        onSave={handleSaveCustomApp}
        onDelete={handleDeleteCustomApp}
      />
    </div>
  );
};

export default DiscoverHubView;
