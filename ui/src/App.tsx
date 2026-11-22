import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  Suspense,
  lazy as reactLazy,
} from 'react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { createLazyWithRetry } from './utils/chunkRecoveryHelper';
import {
  LayoutDashboard,
  FileText,
  Settings,
  Globe,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  ShieldCheck,
  KeyRound,
  ChevronRight,
  ChevronLeft,
  Compass,
  Zap,
  Github,
  ExternalLink,
  Maximize2,
  Minimize2,
  Edit3,
  MoreHorizontal,
  Sun,
  Moon,
} from 'lucide-react';
import type { DiscoverToolId } from './components/DiscoverHubView';
import type { DiscoverAppItem } from './types/discoverApps';
import type { CustomWebAppItem } from './types/customWebApps';
import { syncCustomWebAppsFromRemote } from './utils/customWebAppsStorage';
import {
  mergeBuiltinDiscoverApps,
  upsertCustomAppInList,
  deleteCustomAppInList,
  saveRemoteDiscoverApps,
  persistLocalDiscoverApps,
  loadDiscoverApps,
} from './utils/discoverAppsStorage';
import { useTranslation } from './i18n/LanguageContext';
import { useTheme } from './theme/ThemeContext';
import { ThemeSwitcher } from './components/ThemeSwitcher';
import {
  isMobileScreenOrDevice,
  resolveMobileShellState,
  resolveNextStateAfterMobileBack,
  resolveNextDiscoverSubViewOnTabChange,
  resetMobileViewportScrollAndScale,
  syncMobileVisualViewport,
  getInitialEmbeddedFullscreen,
  createViewportRafScheduler,
  type ViewportMetricsSnapshot,
} from './utils/mobileViewportHelper';
import { EffortSelector, EffortLevel, EffortModelMappings } from './components/EffortSelector';
import {
  PLAYGROUND_DEFAULT_MODELS,
  resolveEffectivePresetModels,
} from './utils/playgroundChatHelper';
import { HeaderModelUsage } from './components/HeaderModelUsage';
import { HeaderQuickTranslate } from './components/HeaderQuickTranslate';
import { HeaderNotifications } from './components/HeaderNotifications';
import type { UpstreamProbeSummary } from './components/dashboard/UpstreamNodesOverview';
import { useToast } from './components/ToastContext';
import {
  buildNotifyStreamUrl,
  parseIncomingNotification,
  normalizeHistoryNotification,
  type NotificationHistoryItem,
} from './utils/toastHelpers';

const lazy = createLazyWithRetry(reactLazy);

const DashboardView = lazy(() => import('./components/DashboardView'));
const LogsView = lazy(() => import('./components/LogsView'));
const PlaygroundView = lazy(() => import('./components/PlaygroundView'));
const AgentGroupChatView = lazy(() => import('./components/AgentGroupChatView'));
const DiscoverHubView = lazy(() => import('./components/DiscoverHubView'));
const EmbeddedWebView = lazy(() => import('./components/EmbeddedWebView'));
const CustomWebAppModal = lazy(() => import('./components/CustomWebAppModal'));
const ConfigModal = lazy(() => import('./components/ConfigModal'));

const ViewLoadingFallback: React.FC = () => (
  <div className="flex-1 flex flex-col items-center justify-center min-h-[200px] h-full text-slate-400 gap-3">
    <div className="w-7 h-7 border-2 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin" />
  </div>
);

type TabType = 'dashboard' | 'logs' | 'discover';
export type DiscoverSubView = 'hub' | 'playground' | 'agentGroupChat' | 'embeddedWeb';

interface NavItem {
  id: TabType;
  icon: React.ElementType;
  shortcut: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', icon: LayoutDashboard, shortcut: '⌘1' },
  { id: 'logs', icon: FileText, shortcut: '⌘2' },
  { id: 'discover', icon: Compass, shortcut: '⌘3' },
];

const VALID_TABS: TabType[] = ['dashboard', 'logs', 'discover'];

const GITHUB_REPO_URL = 'https://github.com/Tonyogo/app-hub';

export default function App() {
  const { t, lang, setLang } = useTranslation();
  const { showToast } = useToast();
  const lastNotifyTimestampRef = useRef<number>(Date.now());
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const [latestNotification, setLatestNotification] = useState<NotificationHistoryItem | null>(
    null
  );
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    const rawSaved = localStorage.getItem('admin_active_tab');
    if (
      rawSaved === 'accounts' ||
      rawSaved === 'systemLogs' ||
      rawSaved === 'playground' ||
      rawSaved === 'translate' ||
      rawSaved === 'tasks' ||
      rawSaved === 'upstreamNodes'
    ) {
      return 'discover';
    }
    const saved = rawSaved as TabType;
    return VALID_TABS.includes(saved) ? saved : 'dashboard';
  });
  const [discoverSubView, setDiscoverSubView] = useState<DiscoverSubView>(() => {
    const rawSaved = localStorage.getItem('admin_active_tab');
    if (rawSaved === 'playground') {
      return 'playground';
    }
    return 'hub';
  });
  const [adminKey, setAdminKey] = useState(() => {
    const saved = localStorage.getItem('adminKey');
    if (saved !== null) return saved;
    const isLoggedOut = localStorage.getItem('admin_logged_out') === 'true';
    return isLoggedOut ? '' : 'app-hub';
  });
  const [inputKey, setInputKey] = useState(() => {
    const saved = localStorage.getItem('adminKey');
    if (saved !== null) return saved;
    const isLoggedOut = localStorage.getItem('admin_logged_out') === 'true';
    return isLoggedOut ? '' : 'app-hub';
  });
  const [probeSummary, setProbeSummary] = useState<UpstreamProbeSummary | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [authError, setAuthError] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [cloudDiscoverApps, setCloudDiscoverApps] = useState<DiscoverAppItem[] | undefined>(
    undefined
  );

  // Sidebar Collapse State (Desktop)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('sidebar_collapsed') === 'true';
  });

  const [mobileLogDetailOpen, setMobileLogDetailOpen] = useState<boolean>(false);
  const [activeEmbeddedApp, setActiveEmbeddedApp] = useState<CustomWebAppItem | null>(null);
  const [isEditEmbeddedAppModalOpen, setIsEditEmbeddedAppModalOpen] = useState<boolean>(false);
  const [embeddedReloadKey, setEmbeddedReloadKey] = useState<number>(0);
  const [isEmbeddedFullscreen, setIsEmbeddedFullscreen] = useState<boolean>(false);

  // Modal State
  const [isConfigModalOpen, setIsConfigModalOpen] = useState<boolean>(false);
  const [refreshTrigger, setRefreshTrigger] = useState<number>(0);
  const [effortLevel, setEffortLevel] = useState<EffortLevel>('medium');
  const [effortModelMappings, setEffortModelMappings] = useState<EffortModelMappings | undefined>(
    undefined
  );
  const [playgroundModels, setPlaygroundModels] = useState<string[]>(() => [
    ...PLAYGROUND_DEFAULT_MODELS,
  ]);
  const [configModalInitialTab, setConfigModalInitialTab] = useState<
    'general' | 'upstream' | 'instructions' | 'mappings' | 'security' | undefined
  >(undefined);

  const { theme, toggleTheme } = useTheme();

  const systemStatusUI = useMemo(() => {
    const status = probeSummary?.summaryStatus;
    if (status === 'degraded') {
      return {
        dotClass: 'bg-amber-400',
        textClass: 'text-amber-500 dark:text-amber-400',
        badgeClass: 'bg-amber-500/10 border border-amber-500/20 text-amber-500 dark:text-amber-400',
        label: t('dashboard.degraded', '部分降级'),
      };
    }
    if (status === 'down') {
      return {
        dotClass: 'bg-rose-400',
        textClass: 'text-rose-500 dark:text-rose-400',
        badgeClass: 'bg-rose-500/10 border border-rose-500/20 text-rose-500 dark:text-rose-400',
        label: t('dashboard.unhealthy', '服务异常'),
      };
    }
    if (status === 'no_nodes') {
      return {
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-500 dark:text-slate-400',
        badgeClass: 'bg-slate-500/10 border border-slate-500/20 text-slate-500 dark:text-slate-400',
        label: t('dashboard.probeNoNodes', '无活跃节点'),
      };
    }
    return {
      dotClass: 'bg-emerald-400',
      textClass: 'text-emerald-500 dark:text-emerald-400',
      badgeClass:
        'bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 dark:text-emerald-400',
      label: t('dashboard.online', '在线'),
    };
  }, [probeSummary?.summaryStatus, t]);

  const [isMoreOpen, setIsMoreOpen] = useState<boolean>(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const configCloseHandlerRef = useRef<(() => void) | null>(null);
  const hasHistoryPushedRef = useRef<boolean>(false);

  // Unified App Shell Navigation State Resolution
  const mobileShellState = resolveMobileShellState({
    activeTab,
    mobileLogDetailOpen,
    discoverSubView,
    isConfigOpen: isConfigModalOpen,
  });
  const isMobileDetailActive = mobileShellState.isSecondaryView;

  const handleMobileBack = useCallback(() => {
    if (mobileShellState.secondaryViewType === 'config') {
      if (configCloseHandlerRef.current) {
        configCloseHandlerRef.current();
      } else {
        setIsConfigModalOpen(false);
      }
      return;
    }

    const next = resolveNextStateAfterMobileBack({
      activeTab,
      mobileLogDetailOpen,
      discoverSubView,
      isConfigOpen: isConfigModalOpen,
    });

    setMobileLogDetailOpen(next.nextMobileLogDetailOpen);
    setDiscoverSubView(next.nextDiscoverSubView);
    if (next.shouldResetEmbeddedFullscreen) {
      setIsEmbeddedFullscreen(false);
    }
    if (next.nextConfigOpen !== isConfigModalOpen) {
      setIsConfigModalOpen(next.nextConfigOpen);
    }
  }, [
    mobileShellState.secondaryViewType,
    activeTab,
    mobileLogDetailOpen,
    discoverSubView,
    isConfigModalOpen,
  ]);

  const isMobileDetailActiveRef = useRef(isMobileDetailActive);
  isMobileDetailActiveRef.current = isMobileDetailActive;

  const handleMobileBackRef = useRef(handleMobileBack);
  handleMobileBackRef.current = handleMobileBack;

  useEffect(() => {
    if (isMobileDetailActive && isMobileScreenOrDevice()) {
      if (!hasHistoryPushedRef.current) {
        window.history.pushState({ mobileSecondary: true }, '');
        hasHistoryPushedRef.current = true;
      }
    } else {
      hasHistoryPushedRef.current = false;
    }
  }, [isMobileDetailActive]);

  useEffect(() => {
    const handlePopState = () => {
      if (isMobileScreenOrDevice() && isMobileDetailActiveRef.current) {
        hasHistoryPushedRef.current = false;
        handleMobileBackRef.current();
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Live admin notification SSE stream
  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }

    const streamUrl = buildNotifyStreamUrl(adminKey, lastNotifyTimestampRef.current);
    const es = new EventSource(streamUrl);

    es.addEventListener('notification', (event: Event) => {
      try {
        const rawData = (event as MessageEvent).data;
        if (typeof rawData !== 'string') return;
        const rawJson: unknown = JSON.parse(rawData);
        const parsed = parseIncomingNotification(rawJson);
        if (parsed) {
          if (parsed.id && seenNotificationIdsRef.current.has(parsed.id)) {
            return;
          }
          if (parsed.id) {
            seenNotificationIdsRef.current.add(parsed.id);
            if (seenNotificationIdsRef.current.size > 200) {
              const first = seenNotificationIdsRef.current.values().next().value;
              if (first !== undefined) seenNotificationIdsRef.current.delete(first);
            }
          }
          lastNotifyTimestampRef.current = Math.max(
            lastNotifyTimestampRef.current,
            parsed.timestamp || Date.now()
          );
          showToast(parsed.type, parsed.message, parsed.durationMs);

          const historyItem = normalizeHistoryNotification(rawJson);
          if (historyItem) {
            setLatestNotification(historyItem);
          }
        }
      } catch {
        // Ignore unparseable notification events
      }
    });

    return () => {
      es.close();
    };
  }, [isAuthenticated, adminKey, showToast]);

  // Guard against mobile root viewport displacement and auto-zoom (e.g. soft keyboard or child focus scrolling window)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let lastSnapshot: ViewportMetricsSnapshot | null = null;
    let focusOutSettleTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduler = createViewportRafScheduler((mode) => {
      if (mode === 'reset') {
        resetMobileViewportScrollAndScale(window, document);
        lastSnapshot = syncMobileVisualViewport(window, document, lastSnapshot);
      } else {
        lastSnapshot = syncMobileVisualViewport(window, document, lastSnapshot);
      }
    });

    scheduler.schedule('reset');

    const handleFocusIn = () => {
      if (focusOutSettleTimer) {
        clearTimeout(focusOutSettleTimer);
        focusOutSettleTimer = null;
      }
      scheduler.schedule('sync');
    };

    const handleFocusOut = () => {
      scheduler.schedule('reset');
      if (focusOutSettleTimer) clearTimeout(focusOutSettleTimer);
      focusOutSettleTimer = setTimeout(() => {
        scheduler.schedule('reset');
      }, 260);
    };

    const handleViewportChange = () => {
      scheduler.schedule('sync');
    };

    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);
    window.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('scroll', handleViewportChange);

    return () => {
      if (focusOutSettleTimer) clearTimeout(focusOutSettleTimer);
      scheduler.cancel();

      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('scroll', handleViewportChange);
    };
  }, [activeTab, discoverSubView, mobileLogDetailOpen, isConfigModalOpen]);

  // Close more menu when clicking outside
  useEffect(() => {
    if (!isMoreOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setIsMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isMoreOpen]);

  // Switch tab and persist to localStorage
  const handleTabChange = (tabId: TabType) => {
    setIsConfigModalOpen(false);
    setConfigModalInitialTab(undefined);
    setDiscoverSubView((prev) => resolveNextDiscoverSubViewOnTabChange(activeTab, tabId, prev));
    if (tabId !== 'logs') {
      setMobileLogDetailOpen(false);
    }
    setIsEmbeddedFullscreen(false);
    setActiveTab(tabId);
    localStorage.setItem('admin_active_tab', tabId);
  };

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isEmbeddedFullscreen) {
        setIsEmbeddedFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isEmbeddedFullscreen]);

  const handleSelectDiscoverTool = (tool: DiscoverToolId) => {
    setIsEmbeddedFullscreen(false);
    setDiscoverSubView(tool);
  };

  const handleSelectCustomApp = (app: CustomWebAppItem) => {
    setActiveEmbeddedApp(app);
    setIsEmbeddedFullscreen(getInitialEmbeddedFullscreen());
    setDiscoverSubView('embeddedWeb');
  };

  const syncEffortStateFromConfig = useCallback((cfg: any) => {
    if (!cfg) return;
    if (cfg.effortLevel && ['low', 'medium', 'high', 'xhigh'].includes(cfg.effortLevel)) {
      setEffortLevel(cfg.effortLevel as EffortLevel);
    }
    if (cfg.effortModelMappings && typeof cfg.effortModelMappings === 'object') {
      setEffortModelMappings(cfg.effortModelMappings);
    }
    if (Array.isArray(cfg.playgroundModels)) {
      setPlaygroundModels(resolveEffectivePresetModels(cfg.playgroundModels));
    }
  }, []);

  const handleSelectEffort = async (nextLevel: EffortLevel) => {
    const previousLevel = effortLevel;
    setEffortLevel(nextLevel);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (adminKey) {
        headers['x-admin-key'] = adminKey;
      }
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({ effortLevel: nextLevel }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.config) {
          syncEffortStateFromConfig(data.config);
        }
      } else {
        setEffortLevel(previousLevel);
      }
    } catch {
      setEffortLevel(previousLevel);
    }
  };

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('sidebar_collapsed', String(next));
      return next;
    });
  };

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    setRefreshTrigger((prev) => prev + 1);
    if (adminKey) {
      fetch('/api/admin/status', { headers: { 'x-admin-key': adminKey } })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.config) {
            syncEffortStateFromConfig(data.config);
            const mergedDiscover = mergeBuiltinDiscoverApps(
              Array.isArray(data.config.discoverApps) ? data.config.discoverApps : [],
              Array.isArray(data.config.customWebApps) ? data.config.customWebApps : undefined
            );
            persistLocalDiscoverApps(mergedDiscover);
            setCloudDiscoverApps(mergedDiscover);
          }
        })
        .catch(() => {});

      fetch('/api/admin/probe?force=1', { headers: { 'x-admin-key': adminKey } })
        .then((res) => (res.ok ? res.json() : null))
        .then((probe: UpstreamProbeSummary | null) => {
          if (probe) setProbeSummary(probe);
        })
        .catch(() => {});
    }
    setTimeout(() => setIsRefreshing(false), 600);
  }, [adminKey, syncEffortStateFromConfig]);

  const verifyAuth = async (keyToTest: string) => {
    setLoading(true);
    setAuthError('');
    try {
      const headers: Record<string, string> = keyToTest ? { 'x-admin-key': keyToTest } : {};
      const res = await fetch('/api/admin/status', { headers });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data?.config) {
          syncEffortStateFromConfig(data.config);
          if (data.config.customWebApps) {
            syncCustomWebAppsFromRemote(data.config.customWebApps);
          }
          const mergedDiscover = mergeBuiltinDiscoverApps(
            Array.isArray(data.config.discoverApps) ? data.config.discoverApps : [],
            Array.isArray(data.config.customWebApps) ? data.config.customWebApps : undefined
          );
          persistLocalDiscoverApps(mergedDiscover);
          setCloudDiscoverApps(mergedDiscover);
        }
        setIsAuthenticated(true);
        setAdminKey(keyToTest);
        localStorage.setItem('adminKey', keyToTest);
        localStorage.removeItem('admin_logged_out');

        if (keyToTest) {
          fetch('/api/admin/probe', { headers: { 'x-admin-key': keyToTest } })
            .then((res) => (res.ok ? res.json() : null))
            .then((probe: UpstreamProbeSummary | null) => {
              if (probe) setProbeSummary(probe);
            })
            .catch(() => {});
        }
      } else if (res.status === 401) {
        setIsAuthenticated(false);
        if (keyToTest === 'app-hub') {
          setInputKey('');
        }
        setAuthError('Invalid Admin Secret Key. Access Denied (401).');
      } else {
        setIsAuthenticated(false);
        setAuthError(`Authentication failed: Server returned ${res.status}`);
      }
    } catch (err: any) {
      setIsAuthenticated(false);
      setAuthError(`Connection error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    verifyAuth(adminKey);
  }, []);

  // Keyboard shortcut listeners (Cmd/Ctrl + 1..3)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= NAV_ITEMS.length) {
          e.preventDefault();
          handleTabChange(NAV_ITEMS[num - 1].id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    verifyAuth(inputKey);
  };

  const handleLogout = () => {
    setAdminKey('');
    setInputKey('');
    setProbeSummary(null);
    localStorage.removeItem('adminKey');
    localStorage.setItem('admin_logged_out', 'true');
    setIsAuthenticated(false);
  };

  // Loading Screen
  if (loading && isAuthenticated === null) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono text-xs selection:bg-indigo-500 selection:text-white">
        <div className="relative flex items-center justify-center mb-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
            <Zap className="w-6 h-6 animate-pulse text-indigo-400" />
          </div>
          <div className="absolute inset-0 rounded-2xl bg-indigo-500/20 blur-xl animate-pulse"></div>
        </div>
        <div className="flex items-center space-x-2 text-slate-400">
          <span className="inline-block w-2 h-2 rounded-full bg-indigo-500 animate-ping"></span>
          <span>{lang === 'zh' ? '正在验证安全凭据...' : 'Verifying Security Credentials...'}</span>
        </div>
      </div>
    );
  }

  // Modern Linear-style Authentication Screen
  if (!isAuthenticated) {
    return (
      <div className="relative flex items-center justify-center min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4 overflow-hidden selection:bg-indigo-500 selection:text-white">
        {/* Background ambient lighting */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-gradient-to-br from-indigo-500/10 dark:from-indigo-600/15 via-purple-500/5 dark:via-purple-600/10 to-transparent rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-10 right-10 w-80 h-80 bg-blue-500/5 dark:bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative w-full max-w-md bg-[var(--bg-surface)]/95 backdrop-blur-xl border border-[var(--border-subtle)] rounded-2xl p-8 shadow-2xl space-y-6">
          {/* Header & Brand Logo */}
          <div className="text-center space-y-3">
            <div className="inline-flex items-center justify-center p-1 mb-1 drop-shadow-[0_0_25px_rgba(99,102,241,0.4)]">
              <img src="/favicon.svg" alt="App Hub Logo" className="w-12 h-12 select-none" />
            </div>
            <div>
              <div className="flex items-center justify-center space-x-2">
                <h1 className="text-xl font-semibold text-[var(--text-primary)] tracking-tight">
                  {lang === 'zh' ? 'App Hub 控制台' : 'App Hub Console'}
                </h1>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                  v1.0
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {lang === 'zh'
                  ? '输入管理员密钥以访问控制台和调试器'
                  : 'Enter Admin Secret Key to access Dashboard & Debugger'}
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                <span className="flex items-center space-x-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                  <span>{t('nav.adminKeyPlaceholder')}</span>
                </span>
              </label>
              <div className="relative">
                <input
                  type="password"
                  value={inputKey}
                  onChange={(e) => setInputKey(e.target.value)}
                  placeholder={t('nav.adminKeyPlaceholder')}
                  autoFocus
                  className="w-full ui-input px-4 py-2.5"
                />
              </div>
            </div>

            {authError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs flex items-center space-x-2 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0 animate-ping" />
                <span className="truncate">{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-50 text-white rounded-xl font-medium text-xs transition-all shadow-[0_0_20px_rgba(99,102,241,0.25)] hover:shadow-[0_0_25px_rgba(99,102,241,0.4)] active:scale-[0.99] flex items-center justify-center space-x-2"
            >
              {loading ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>{lang === 'zh' ? '正在认证...' : 'Authenticating...'}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>{t('nav.login')}</span>
                </>
              )}
            </button>
          </form>

          {/* Language and Theme Switcher in Login */}
          <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)] text-xs">
            <div className="flex items-center space-x-1">
              <button
                type="button"
                onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center space-x-1.5 py-1 px-2 rounded-lg hover:bg-[var(--bg-surface-hover)]"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{lang === 'zh' ? 'Switch to English' : '切换至中文'}</span>
              </button>
              <ThemeSwitcher variant="login" />
            </div>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-slate-500 hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors flex items-center space-x-1 font-mono"
              title={t('nav.github')}
            >
              <Github className="w-3.5 h-3.5" />
              <span>GitHub</span>
            </a>
          </div>

          <p className="text-[11px] text-slate-500 text-center leading-relaxed">
            {lang === 'zh' ? (
              <>
                注意：如果后端环境变量中未设置{' '}
                <code className="text-[var(--text-secondary)] font-mono bg-[var(--bg-surface-sub)] px-1 py-0.5 rounded border border-[var(--border-subtle)]">
                  ADMIN_SECRET_KEY
                </code>
                ，请留空并直接点击登录。
              </>
            ) : (
              <>
                Note: If{' '}
                <code className="text-[var(--text-secondary)] font-mono bg-[var(--bg-surface-sub)] px-1 py-0.5 rounded border border-[var(--border-subtle)]">
                  ADMIN_SECRET_KEY
                </code>{' '}
                is not set in backend environment, leave blank and click Login directly.
              </>
            )}
          </p>
        </div>
      </div>
    );
  }

  // Active secondary view title mapping for mobile top bar
  const getSecondaryViewTitle = () => {
    switch (mobileShellState.secondaryViewType) {
      case 'config':
        return t('nav.configTitle', '系统配置');
      case 'logDetail':
        return t('logs.detailTitle', '请求详情');
      case 'playground':
        return t('discover.playgroundTitle', 'AI 对话工作台');
      case 'agentGroupChat':
        return t('discover.agentGroupChatTitle', 'Agent 圆桌');
      case 'embeddedWeb':
        return activeEmbeddedApp?.name || t('discover.customAppsTitle', '自定义应用');
      default:
        return '';
    }
  };

  // Active view title mapping for breadcrumbs
  const getActiveTabTitle = () => {
    return t(`nav.${activeTab}`);
  };

  const isWorkbenchTab =
    activeTab === 'logs' || (activeTab === 'discover' && discoverSubView !== 'hub');

  const isMobileImmersiveChat =
    activeTab === 'discover' &&
    (discoverSubView === 'playground' || discoverSubView === 'agentGroupChat') &&
    !isConfigModalOpen;

  return (
    <div
      className={`fixed left-0 right-0 flex bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans selection:bg-indigo-500 selection:text-white antialiased app-shell-viewport overflow-hidden`}
    >
      {/* Collapsible Sidebar (Desktop only) */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-40 hidden md:flex flex-col bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] transition-all duration-300 ease-in-out ${
          isEmbeddedFullscreen ? '!hidden' : isSidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        {/* Brand Logo Header */}
        <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center space-x-3 overflow-hidden">
            <img
              src="/favicon.svg"
              alt="App Hub Logo"
              className="w-7 h-7 shrink-0 drop-shadow-[0_0_10px_rgba(99,102,241,0.4)] select-none"
            />
            {!isSidebarCollapsed && (
              <div className="flex items-center space-x-2 min-w-0 overflow-hidden">
                <span className="font-semibold text-sm text-[var(--text-primary)] tracking-tight truncate">
                  App Hub
                </span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 shrink-0">
                  PRO
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 px-2.5 py-4 space-y-1.5 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const title = t(`nav.${item.id}`);

            return (
              <button
                key={item.id}
                onClick={() => handleTabChange(item.id)}
                title={isSidebarCollapsed ? `${title} (${item.shortcut})` : undefined}
                className={`relative w-full flex items-center rounded-xl text-xs font-medium transition-all group ${
                  isSidebarCollapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5 space-x-3'
                } ${
                  isActive
                    ? 'bg-indigo-50/90 dark:bg-transparent dark:bg-gradient-to-r dark:from-indigo-500/15 dark:via-purple-500/10 dark:to-transparent text-indigo-700 dark:text-white font-semibold border border-indigo-200/80 dark:border-indigo-500/20 shadow-2xs dark:shadow-[0_0_15px_rgba(99,102,241,0.08)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-transparent'
                }`}
              >
                {/* Active Indicator Bar */}
                {isActive && (
                  <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r bg-indigo-500 shadow-none dark:shadow-[0_0_10px_rgba(99,102,241,0.8)]" />
                )}

                <Icon
                  className={`w-4 h-4 shrink-0 transition-transform group-hover:scale-110 ${
                    isActive
                      ? 'text-indigo-500 dark:text-indigo-400'
                      : 'text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                  }`}
                />

                {!isSidebarCollapsed && (
                  <div className="flex items-center justify-between flex-1 min-w-0">
                    <span className="truncate">{title}</span>
                    <kbd
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded border transition-colors ${
                        isActive
                          ? 'bg-indigo-500/20 border-indigo-500/30 text-indigo-600 dark:text-indigo-300'
                          : 'bg-[var(--bg-surface-sub)] border-[var(--border-subtle)] text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]'
                      }`}
                    >
                      {item.shortcut}
                    </kbd>
                  </div>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer Controls */}
        <div className="p-2.5 border-t border-[var(--border-subtle)] space-y-1 shrink-0 bg-[var(--bg-surface-sub)]/50">
          {/* Live Connection Status */}
          <div
            className={`flex items-center px-3 py-2 rounded-xl text-xs text-slate-500 dark:text-slate-400 transition-colors ${
              isSidebarCollapsed ? 'justify-center px-0' : 'space-x-2.5'
            }`}
            title={systemStatusUI.label}
          >
            <div className="relative flex items-center justify-center shrink-0">
              <span className={`w-2 h-2 rounded-full ${systemStatusUI.dotClass}`} />
              <span
                className={`absolute w-2 h-2 rounded-full ${systemStatusUI.dotClass} animate-ping opacity-75`}
              />
            </div>
            {!isSidebarCollapsed && (
              <span className={`text-[11px] font-mono ${systemStatusUI.textClass} truncate`}>
                {systemStatusUI.label}
              </span>
            )}
          </div>

          {/* GitHub Repository Link */}
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            title={isSidebarCollapsed ? t('nav.github') : undefined}
            className={`w-full flex items-center rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-colors group ${
              isSidebarCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 space-x-2.5 justify-between'
            }`}
          >
            <div className="flex items-center space-x-2.5 min-w-0">
              <Github className="w-4 h-4 shrink-0 transition-transform group-hover:scale-110" />
              {!isSidebarCollapsed && <span className="truncate">{t('nav.github')}</span>}
            </div>
            {!isSidebarCollapsed && (
              <ExternalLink className="w-3 h-3 text-slate-400 opacity-60 group-hover:opacity-100 transition-opacity shrink-0" />
            )}
          </a>

          {/* Settings Button */}
          <button
            onClick={() => setIsConfigModalOpen(true)}
            title={isSidebarCollapsed ? t('nav.configTitle') : undefined}
            className={`w-full flex items-center rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-colors ${
              isSidebarCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 space-x-2.5'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            {!isSidebarCollapsed && <span className="truncate">{t('nav.configTitle')}</span>}
          </button>

          {/* Theme Switcher */}
          <ThemeSwitcher variant="sidebar" isCollapsed={isSidebarCollapsed} />

          {/* Language Switcher */}
          <button
            onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
            title={
              isSidebarCollapsed ? (lang === 'zh' ? 'Switch to English' : '切换至中文') : undefined
            }
            className={`w-full flex items-center rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-colors ${
              isSidebarCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 space-x-2.5'
            }`}
          >
            <Globe className="w-4 h-4 shrink-0" />
            {!isSidebarCollapsed && (
              <span className="truncate">{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
            )}
          </button>

          {/* Logout Button */}
          <button
            onClick={handleLogout}
            title={isSidebarCollapsed ? t('nav.logout') : undefined}
            className={`w-full flex items-center rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors ${
              isSidebarCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 space-x-2.5'
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!isSidebarCollapsed && <span className="truncate">{t('nav.logout')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-300 ease-in-out ${
          isEmbeddedFullscreen ? 'md:pl-0' : isSidebarCollapsed ? 'md:pl-16' : 'md:pl-60'
        } pl-0 h-full min-h-0 overflow-hidden`}
      >
        {/* Minimal Glass Top Bar */}
        <header
          className={`h-12 sm:h-14 backdrop-blur-md bg-[var(--bg-surface)] md:bg-[var(--bg-surface)]/95 border-b border-[var(--border-subtle)] px-3 sm:px-6 ${
            isMobileImmersiveChat ? 'hidden md:flex' : 'flex'
          } items-center justify-between sticky top-0 z-40 shrink-0 select-none shadow-xs`}
        >
          {/* Left Breadcrumbs & Brand / Sidebar Toggle */}
          <div className="flex items-center space-x-2 sm:space-x-3 min-w-0">
            {/* Mobile Header Left: Back Button + Title (Secondary) vs Logo (Primary) */}
            {isMobileDetailActive ? (
              <div className="flex items-center space-x-2 min-w-0 md:hidden">
                <button
                  type="button"
                  data-testid="embed-back-btn"
                  onClick={handleMobileBack}
                  className="flex items-center space-x-1 py-1 px-2 -ml-1 rounded-lg text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 hover:bg-indigo-500/15 border border-indigo-500/20 font-medium text-xs active:scale-95 transition-all shrink-0 shadow-xs"
                >
                  <ChevronLeft className="w-4 h-4 stroke-[2.5]" />
                  <span>{t('nav.back', '返回')}</span>
                </button>
                <div className="h-4 w-px bg-[var(--border-subtle)] shrink-0" />
                <span className="text-[var(--text-primary)] font-semibold text-xs truncate min-w-0">
                  {getSecondaryViewTitle()}
                </span>
                {mobileShellState.showEffortSelectorOnMobile && (
                  <div className="inline-flex shrink-0">
                    <EffortSelector
                      effortLevel={effortLevel}
                      effortModelMappings={effortModelMappings}
                      onSelectEffort={handleSelectEffort}
                      onOpenMappingsConfig={() => {
                        setConfigModalInitialTab('mappings');
                        setIsConfigModalOpen(true);
                      }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <img
                src="/favicon.svg"
                alt="App Hub Logo"
                className="w-7 h-7 shrink-0 md:hidden drop-shadow-[0_0_10px_rgba(99,102,241,0.4)] select-none"
              />
            )}

            {/* Desktop Sidebar Toggle */}
            <button
              onClick={toggleSidebar}
              title={isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              className="hidden md:inline-flex p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors border border-transparent hover:border-[var(--border-subtle)]"
            >
              {isSidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            <div className="h-4 w-px bg-[var(--border-subtle)] hidden sm:block shrink-0" />

            {/* Desktop Breadcrumbs (and Mobile Primary Tab Title) */}
            <div
              className={`items-center space-x-1.5 sm:space-x-2 text-xs font-medium min-w-0 ${
                isMobileDetailActive ? 'hidden md:flex' : 'flex'
              }`}
            >
              <span className="hidden sm:inline text-slate-500 shrink-0">App Hub</span>
              <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-400 dark:text-slate-600 shrink-0" />
              {activeTab === 'discover' && discoverSubView !== 'hub' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setDiscoverSubView('hub');
                      setIsEmbeddedFullscreen(false);
                    }}
                    className="text-slate-400 hover:text-indigo-400 transition-colors hidden sm:inline"
                  >
                    {t('nav.discover')}
                  </button>
                  <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-400 dark:text-slate-600 shrink-0" />
                  <span className="text-[var(--text-primary)] font-semibold truncate min-w-0">
                    {discoverSubView === 'playground' &&
                      t('discover.playgroundTitle', 'AI 对话工作台')}
                    {discoverSubView === 'agentGroupChat' &&
                      t('discover.agentGroupChatTitle', 'Agent 圆桌')}
                    {discoverSubView === 'embeddedWeb' &&
                      (activeEmbeddedApp?.name || t('discover.customAppsTitle', '自定义应用'))}
                  </span>
                </>
              ) : (
                <span className="text-[var(--text-primary)] font-semibold truncate min-w-0">
                  {getActiveTabTitle()}
                </span>
              )}
              <div className={isMobileDetailActive ? 'hidden md:inline-flex' : 'inline-flex'}>
                <EffortSelector
                  effortLevel={effortLevel}
                  effortModelMappings={effortModelMappings}
                  onSelectEffort={handleSelectEffort}
                  onOpenMappingsConfig={() => {
                    setConfigModalInitialTab('mappings');
                    setIsConfigModalOpen(true);
                  }}
                />
              </div>
            </div>
          </div>

          {/* Right Action Controls: Embedded Web Actions vs Standard Actions */}
          {activeTab === 'discover' && discoverSubView === 'embeddedWeb' && activeEmbeddedApp ? (
            <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0">
              {/* Header Top 3 Model Usage */}
              <HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />

              {/* AI Quick Translate */}
              <HeaderQuickTranslate adminKey={adminKey} presetModels={playgroundModels} />

              {/* Header Notifications */}
              <HeaderNotifications
                adminKey={adminKey}
                liveNotification={latestNotification}
                refreshTrigger={refreshTrigger}
              />

              <div className="hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

              <button
                type="button"
                data-testid="embed-refresh-btn"
                onClick={() => setEmbeddedReloadKey((prev) => prev + 1)}
                className="hidden md:inline-flex p-1.5 sm:p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 rounded-xl transition-colors"
                title={t('discover.refresh', '刷新')}
              >
                <RefreshCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                data-testid="embed-open-external-btn"
                onClick={() => {
                  if (typeof window !== 'undefined') {
                    window.open(activeEmbeddedApp.url, '_blank');
                  }
                }}
                className="hidden md:inline-flex p-1.5 sm:p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 rounded-xl transition-colors"
                title={t('discover.openExternal', '在新窗口打开')}
              >
                <ExternalLink className="w-4 h-4" />
              </button>

              <button
                type="button"
                data-testid="embed-fullscreen-btn"
                onClick={() => setIsEmbeddedFullscreen((prev) => !prev)}
                className="hidden md:inline-flex p-1.5 sm:p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 rounded-xl transition-colors"
                title={
                  isEmbeddedFullscreen
                    ? t('discover.exitFullscreen', '退出全屏')
                    : t('discover.fullscreen', '全屏沉浸')
                }
              >
                {isEmbeddedFullscreen ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                data-testid="embed-edit-btn"
                onClick={() => setIsEditEmbeddedAppModalOpen(true)}
                className="hidden md:inline-flex p-1.5 sm:p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 rounded-xl transition-colors"
                title={t('discover.editCustomApp', '编辑应用')}
              >
                <Edit3 className="w-4 h-4" />
              </button>

              {/* Mobile More Menu Popover for Embedded Web */}
              <div className="relative md:hidden" ref={moreMenuRef}>
                <button
                  type="button"
                  data-testid="mobile-more-menu-trigger"
                  onClick={() => setIsMoreOpen((prev) => !prev)}
                  aria-label={t('nav.more', '更多')}
                  title={t('nav.more', '更多')}
                  className="p-1.5 bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm active:scale-95"
                >
                  <MoreHorizontal className="w-3.5 h-3.5 text-slate-400" />
                </button>

                {isMoreOpen && (
                  <div className="absolute right-0 top-full mt-2 w-48 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans">
                    {/* Refresh App */}
                    <button
                      type="button"
                      data-testid="mobile-more-embed-refresh"
                      onClick={() => {
                        setEmbeddedReloadKey((prev) => prev + 1);
                        setIsMoreOpen(false);
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      <RefreshCw className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{t('discover.refresh', '刷新')}</span>
                    </button>

                    {/* Open External */}
                    <button
                      type="button"
                      data-testid="mobile-more-embed-external"
                      onClick={() => {
                        setIsMoreOpen(false);
                        if (typeof window !== 'undefined') {
                          window.open(activeEmbeddedApp.url, '_blank');
                        }
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{t('discover.openExternal', '在新窗口打开')}</span>
                    </button>

                    {/* Edit Custom App */}
                    <button
                      type="button"
                      data-testid="mobile-more-embed-edit"
                      onClick={() => {
                        setIsEditEmbeddedAppModalOpen(true);
                        setIsMoreOpen(false);
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      <Edit3 className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{t('discover.editCustomApp', '编辑应用')}</span>
                    </button>

                    {/* Divider */}
                    <div className="my-1 border-t border-[var(--border-subtle)]" />

                    {/* Theme Toggle */}
                    <button
                      type="button"
                      onClick={() => {
                        toggleTheme();
                        setIsMoreOpen(false);
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      {theme === 'light' ? (
                        <Sun className="w-4 h-4 text-amber-500 shrink-0" />
                      ) : (
                        <Moon className="w-4 h-4 text-indigo-400 shrink-0" />
                      )}
                      <span>{theme === 'light' ? t('nav.themeLight') : t('nav.themeDark')}</span>
                    </button>

                    {/* Language Switch */}
                    <button
                      type="button"
                      onClick={() => {
                        setLang(lang === 'zh' ? 'en' : 'zh');
                        setIsMoreOpen(false);
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                    </button>

                    {/* GitHub Repo */}
                    <a
                      href={GITHUB_REPO_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setIsMoreOpen(false)}
                      className="w-full flex items-center justify-between px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      <div className="flex items-center space-x-2.5">
                        <Github className="w-4 h-4 text-slate-400 shrink-0" />
                        <span>{t('nav.github')}</span>
                      </div>
                      <ExternalLink className="w-3 h-3 text-slate-400 opacity-60" />
                    </a>

                    {/* Divider */}
                    <div className="my-1 border-t border-[var(--border-subtle)]" />

                    {/* Logout */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreOpen(false);
                        handleLogout();
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-rose-500 hover:bg-rose-500/10 rounded-lg transition-colors text-left"
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span>{t('nav.logout')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center space-x-1 sm:space-x-2 shrink-0">
              {/* Header Top 3 Model Usage */}
              <HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />

              {/* AI Quick Translate */}
              <HeaderQuickTranslate adminKey={adminKey} presetModels={playgroundModels} />

              {/* Header Notifications */}
              <HeaderNotifications
                adminKey={adminKey}
                liveNotification={latestNotification}
                refreshTrigger={refreshTrigger}
              />

              {/* GitHub Repository Link (Desktop) */}
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                title={t('nav.github')}
                className="hidden md:flex px-2 sm:px-2.5 py-1.5 bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm active:scale-95"
              >
                <Github className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span className="hidden sm:inline text-[11px] font-medium">GitHub</span>
              </a>

              {/* Refresh Button (Desktop) */}
              <button
                onClick={handleRefresh}
                title={lang === 'zh' ? '刷新当前视图' : 'Refresh Active View'}
                className="hidden md:flex px-2 sm:px-2.5 py-1.5 bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm active:scale-95"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-slate-400 ${isRefreshing ? 'animate-spin text-indigo-400' : ''}`}
                />
                <span className="hidden sm:inline text-[11px]">
                  {lang === 'zh' ? '刷新' : 'Refresh'}
                </span>
              </button>

              {/* Status Badge (Desktop) */}
              <div
                className={`hidden sm:flex items-center space-x-1.5 px-2.5 py-1 rounded-lg ${systemStatusUI.badgeClass} text-[11px] font-mono`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${systemStatusUI.dotClass} animate-pulse`}
                />
                <span>{systemStatusUI.label}</span>
              </div>

              {/* Mobile Primary View Actions */}
              {!isMobileDetailActive && (
                <>
                  <button
                    onClick={handleRefresh}
                    title={lang === 'zh' ? '刷新' : 'Refresh'}
                    className="p-1.5 bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm md:hidden active:scale-95"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-slate-400 ${isRefreshing ? 'animate-spin text-indigo-400' : ''}`}
                    />
                  </button>

                  <button
                    onClick={() => setIsConfigModalOpen(true)}
                    title={t('nav.configTitle')}
                    className="p-1.5 bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm md:hidden active:scale-95"
                  >
                    <Settings className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                </>
              )}

              {/* More Menu Popover */}
              <div className="relative md:hidden" ref={moreMenuRef}>
                <button
                  type="button"
                  data-testid="mobile-more-menu-trigger"
                  onClick={() => setIsMoreOpen((prev) => !prev)}
                  aria-label={t('nav.more', '更多')}
                  title={t('nav.more', '更多')}
                  className="p-1.5 bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm active:scale-95"
                >
                  <MoreHorizontal className="w-3.5 h-3.5 text-slate-400" />
                </button>

                {isMoreOpen && (
                  <div className="absolute right-0 top-full mt-2 w-48 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans">
                    {/* On secondary views (playground), include Refresh and System Config */}
                    {isMobileDetailActive && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setIsMoreOpen(false);
                            handleRefresh();
                          }}
                          className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                        >
                          <RefreshCw
                            className={`w-4 h-4 text-slate-400 shrink-0 ${isRefreshing ? 'animate-spin text-indigo-400' : ''}`}
                          />
                          <span>{lang === 'zh' ? '刷新' : 'Refresh'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setIsMoreOpen(false);
                            setIsConfigModalOpen(true);
                          }}
                          className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                        >
                          <Settings className="w-4 h-4 text-slate-400 shrink-0" />
                          <span>{t('nav.configTitle')}</span>
                        </button>

                        <div className="my-1 border-t border-[var(--border-subtle)]" />
                      </>
                    )}

                    {/* Theme Toggle */}
                    <button
                      type="button"
                      onClick={() => {
                        toggleTheme();
                        setIsMoreOpen(false);
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      {theme === 'light' ? (
                        <Sun className="w-4 h-4 text-amber-500 shrink-0" />
                      ) : (
                        <Moon className="w-4 h-4 text-indigo-400 shrink-0" />
                      )}
                      <span>{theme === 'light' ? t('nav.themeLight') : t('nav.themeDark')}</span>
                    </button>

                    {/* Language Switch */}
                    <button
                      type="button"
                      onClick={() => {
                        setLang(lang === 'zh' ? 'en' : 'zh');
                        setIsMoreOpen(false);
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                    </button>

                    {/* GitHub Repo */}
                    <a
                      href={GITHUB_REPO_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setIsMoreOpen(false)}
                      className="w-full flex items-center justify-between px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                    >
                      <div className="flex items-center space-x-2.5">
                        <Github className="w-4 h-4 text-slate-400 shrink-0" />
                        <span>{t('nav.github')}</span>
                      </div>
                      <ExternalLink className="w-3 h-3 text-slate-400 opacity-60" />
                    </a>

                    {/* Divider */}
                    <div className="my-1 border-t border-[var(--border-subtle)]" />

                    {/* Logout */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreOpen(false);
                        handleLogout();
                      }}
                      className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-rose-500 hover:bg-rose-500/10 rounded-lg transition-colors text-left"
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span>{t('nav.logout')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </header>

        {/* Main View Workspace */}
        <main
          className={`flex-1 min-h-0 min-w-0 ${
            isEmbeddedFullscreen
              ? 'p-0 flex flex-col h-full overflow-hidden'
              : isMobileDetailActive
                ? 'p-0 md:p-6 flex flex-col h-full overflow-hidden'
                : isWorkbenchTab
                  ? 'p-2 sm:p-4 md:p-6 flex flex-col h-full overflow-hidden'
                  : 'p-2.5 sm:p-4 md:p-6 overflow-y-auto overscroll-contain'
          }`}
        >
          <AppErrorBoundary
            resetKey={`${activeTab}:${discoverSubView}:${refreshTrigger}:${activeEmbeddedApp?.id || ''}`}
          >
            <Suspense fallback={<ViewLoadingFallback />}>
              {activeTab === 'dashboard' && (
                <DashboardView
                  key={refreshTrigger}
                  adminKey={adminKey}
                  onProbeDataChange={setProbeSummary}
                  onEditNodes={() => {
                    setConfigModalInitialTab('upstream');
                    setIsConfigModalOpen(true);
                  }}
                />
              )}
              {activeTab === 'logs' && (
                <LogsView
                  key={refreshTrigger}
                  adminKey={adminKey}
                  mobileDetailOpenControlled={mobileLogDetailOpen}
                  onMobileDetailChange={setMobileLogDetailOpen}
                />
              )}
              {activeTab === 'discover' && (
                <>
                  {discoverSubView === 'hub' && (
                    <DiscoverHubView
                      adminKey={adminKey}
                      initialApps={cloudDiscoverApps}
                      onAppsChange={setCloudDiscoverApps}
                      onSelectTool={handleSelectDiscoverTool}
                      onSelectCustomApp={handleSelectCustomApp}
                    />
                  )}
                  {discoverSubView === 'playground' && (
                    <PlaygroundView
                      key={refreshTrigger}
                      adminKey={adminKey}
                      onMobileBack={handleMobileBack}
                      presetModels={playgroundModels}
                    />
                  )}
                  {discoverSubView === 'agentGroupChat' && (
                    <AgentGroupChatView
                      key={refreshTrigger}
                      adminKey={adminKey}
                      onMobileBack={handleMobileBack}
                      presetModels={playgroundModels}
                    />
                  )}
                  {discoverSubView === 'embeddedWeb' && activeEmbeddedApp && (
                    <EmbeddedWebView
                      key={`${activeEmbeddedApp.id}_${embeddedReloadKey}`}
                      app={activeEmbeddedApp}
                      reloadKey={embeddedReloadKey}
                      isFullscreen={isEmbeddedFullscreen}
                      adminKey={adminKey}
                      onBack={() => {
                        setDiscoverSubView('hub');
                        setIsEmbeddedFullscreen(false);
                      }}
                      onEditApp={(app) => {
                        setActiveEmbeddedApp(app);
                        setIsEditEmbeddedAppModalOpen(true);
                      }}
                    />
                  )}
                </>
              )}
            </Suspense>
          </AppErrorBoundary>
        </main>

        {/* Mobile Bottom Navigation Bar (Primary entry pages only) */}
        {mobileShellState.showBottomNav && (
          <nav className="shrink-0 md:hidden bg-[var(--bg-surface)] backdrop-blur-xl border-t border-[var(--border-subtle)] px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] flex items-center justify-around shadow-[0_-4px_20px_rgba(0,0,0,0.1)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.6)]">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const title = t(`nav.${item.id}`);

              return (
                <button
                  key={item.id}
                  onClick={() => handleTabChange(item.id)}
                  className={`relative flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-all ${
                    isActive
                      ? 'text-indigo-400 font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <div
                    className={`p-1 rounded-lg transition-transform ${
                      isActive
                        ? 'bg-indigo-500/15 scale-110 shadow-[0_0_12px_rgba(99,102,241,0.3)]'
                        : ''
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 ${isActive ? 'text-indigo-400' : 'text-slate-400'}`}
                    />
                  </div>
                  <span className="text-[10px] mt-0.5 tracking-tight truncate max-w-[56px]">
                    {title}
                  </span>
                  {isActive && (
                    <span className="w-1 h-1 rounded-full bg-indigo-500 mt-0.5 shadow-[0_0_6px_rgba(99,102,241,0.8)]" />
                  )}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Global Config Modal */}
      {isConfigModalOpen && (
        <AppErrorBoundary resetKey={`config:${isConfigModalOpen}`}>
          <Suspense fallback={null}>
            <ConfigModal
              isOpen={isConfigModalOpen}
              onClose={() => {
                setIsConfigModalOpen(false);
                setConfigModalInitialTab(undefined);
                configCloseHandlerRef.current = null;
              }}
              adminKey={adminKey}
              initialTab={configModalInitialTab}
              onRegisterCloseHandler={(handler) => {
                configCloseHandlerRef.current = handler;
              }}
              onSaved={() => {
                setRefreshTrigger((prev) => prev + 1);
                const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
                fetch('/api/admin/status', { headers })
                  .then((res) => (res.ok ? res.json() : null))
                  .then((data) => {
                    if (data?.config) {
                      syncEffortStateFromConfig(data.config);
                    }
                  })
                  .catch(() => {});
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {/* Edit Embedded App Modal */}
      {isEditEmbeddedAppModalOpen && activeEmbeddedApp && (
        <AppErrorBoundary resetKey={`embed:${isEditEmbeddedAppModalOpen}:${activeEmbeddedApp.id}`}>
          <Suspense fallback={null}>
            <CustomWebAppModal
              isOpen={isEditEmbeddedAppModalOpen}
              appToEdit={activeEmbeddedApp}
              adminKey={adminKey}
              onClose={() => setIsEditEmbeddedAppModalOpen(false)}
              onSave={(saved) => {
                setActiveEmbeddedApp(saved);
                setIsEditEmbeddedAppModalOpen(false);
                const base = cloudDiscoverApps || loadDiscoverApps();
                const updated = upsertCustomAppInList(base, {
                  ...saved,
                  type: 'custom',
                  enabled: true,
                });
                setCloudDiscoverApps(updated);
                void saveRemoteDiscoverApps(updated, adminKey);
                setRefreshTrigger((prev) => prev + 1);
              }}
              onDelete={() => {
                const base = cloudDiscoverApps || loadDiscoverApps();
                const updated = deleteCustomAppInList(base, activeEmbeddedApp.id);
                setCloudDiscoverApps(updated);
                void saveRemoteDiscoverApps(updated, adminKey);
                setIsEditEmbeddedAppModalOpen(false);
                setActiveEmbeddedApp(null);
                setDiscoverSubView('hub');
                setIsEmbeddedFullscreen(false);
                setRefreshTrigger((prev) => prev + 1);
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      )}
    </div>
  );
}
