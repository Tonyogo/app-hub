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
  RefreshCw,
  ShieldCheck,
  KeyRound,
  ChevronRight,
  ChevronLeft,
  Compass,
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

  const [isDesktopMenuOpen, setIsDesktopMenuOpen] = useState<boolean>(false);
  const desktopMenuRef = useRef<HTMLDivElement>(null);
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

  // Close desktop utility menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!isDesktopMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (desktopMenuRef.current && !desktopMenuRef.current.contains(e.target as Node)) {
        setIsDesktopMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsDesktopMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDesktopMenuOpen]);

  // Close more menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!isMoreOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setIsMoreOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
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

  const syncEffortStateFromConfig = useCallback(
    (
      cfg:
        | {
            effortLevel?: unknown;
            effortModelMappings?: unknown;
            playgroundModels?: unknown;
          }
        | null
        | undefined
    ) => {
      if (!cfg || typeof cfg !== 'object') return;
      if (
        typeof cfg.effortLevel === 'string' &&
        ['low', 'medium', 'high'].includes(cfg.effortLevel)
      ) {
        setEffortLevel(cfg.effortLevel as EffortLevel);
      }
      if (cfg.effortModelMappings && typeof cfg.effortModelMappings === 'object') {
        setEffortModelMappings(cfg.effortModelMappings as EffortModelMappings);
      }
      if (Array.isArray(cfg.playgroundModels)) {
        setPlaygroundModels(resolveEffectivePresetModels(cfg.playgroundModels));
      }
    },
    []
  );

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
    } catch (err: unknown) {
      setIsAuthenticated(false);
      const msg = err instanceof Error ? err.message : String(err);
      setAuthError(`Connection error: ${msg}`);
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
        <div className="flex items-center justify-center mb-4">
          <img src="/favicon.svg" alt="App Hub Logo" className="w-10 h-10 select-none" />
        </div>
        <div className="flex items-center space-x-2 text-[var(--text-secondary)]">
          <div className="w-3.5 h-3.5 border-2 border-[var(--border-subtle)] border-t-indigo-500 rounded-full animate-spin" />
          <span>{lang === 'zh' ? '正在验证安全凭据...' : 'Verifying Security Credentials...'}</span>
        </div>
      </div>
    );
  }

  // Modern Linear-style Authentication Screen
  if (!isAuthenticated) {
    return (
      <div className="relative flex items-center justify-center min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4 overflow-hidden selection:bg-indigo-500 selection:text-white bg-[radial-gradient(rgba(128,128,128,0.14)_1px,transparent_1px)] [background-size:20px_20px]">
        <div className="relative w-full max-w-[380px] ui-card p-7 space-y-6">
          {/* Header & Brand Logo */}
          <div className="text-center space-y-2.5">
            <div className="inline-flex items-center justify-center mb-0.5">
              <img src="/favicon.svg" alt="App Hub Logo" className="w-10 h-10 select-none" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-[var(--text-primary)] tracking-tight">
                {lang === 'zh' ? 'App Hub 控制台' : 'App Hub Console'}
              </h1>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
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
                  <KeyRound className="w-3.5 h-3.5 text-[var(--text-muted)]" />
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
                  className="w-full ui-input px-3 py-2 text-sm"
                />
              </div>
            </div>

            {authError && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-500 dark:text-rose-400 text-xs flex items-center space-x-2 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                <span className="truncate">{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 ui-btn-primary disabled:opacity-50 flex items-center justify-center space-x-2 cursor-pointer"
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
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center space-x-1.5 py-1 px-2 rounded-lg hover:bg-[var(--bg-surface-hover)] cursor-pointer"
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
              className="text-[11px] text-[var(--text-muted)] hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors flex items-center space-x-1 font-mono"
              title={t('nav.github')}
            >
              <Github className="w-3.5 h-3.5" />
              <span>GitHub</span>
            </a>
          </div>

          <p className="text-[11px] text-[var(--text-muted)] text-center leading-relaxed">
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
    <div className="fixed left-0 right-0 flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans selection:bg-indigo-500 selection:text-white antialiased app-shell-viewport overflow-hidden">
      {/* Single-Row Top Navigation Bar (52px on desktop) */}
      <header
        className={`h-12 md:h-[52px] backdrop-blur-md bg-[var(--bg-surface)] md:bg-[var(--bg-surface)]/95 border-b border-[var(--border-subtle)] px-3 sm:px-4 ${
          isMobileImmersiveChat ? 'hidden md:flex' : 'flex'
        } items-center justify-between sticky top-0 z-40 shrink-0 select-none shadow-xs`}
      >
        {/* Left Zone: Brand + Desktop Nav Tabs / Mobile Title & Back */}
        <div className="flex items-center space-x-2 sm:space-x-3 min-w-0">
          {/* Desktop Left: Brand + Navigation + Subview Context */}
          <div className="hidden md:flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => handleTabChange('dashboard')}
              className="flex items-center space-x-2 py-1 px-1 rounded-lg hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer shrink-0"
              title="App Hub"
            >
              <img src="/favicon.svg" alt="App Hub Logo" className="w-6 h-6 select-none" />
              <span className="font-semibold text-sm text-[var(--text-primary)] tracking-tight">
                App Hub
              </span>
            </button>

            <div className="h-4 w-px bg-[var(--border-subtle)] mx-1 shrink-0" />

            <nav data-testid="desktop-top-nav" className="flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                const title = t(`nav.${item.id}`);

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleTabChange(item.id)}
                    title={`${title} (${item.shortcut})`}
                    className={`px-3 py-1.5 rounded-lg text-[13px] font-medium transition-colors flex items-center space-x-2 cursor-pointer ${
                      isActive
                        ? 'bg-zinc-100 dark:bg-white/[0.08] text-[var(--text-primary)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                      }`}
                    />
                    <span>{title}</span>
                  </button>
                );
              })}
            </nav>

            {activeTab === 'discover' && discoverSubView !== 'hub' && (
              <div className="flex items-center space-x-1.5 text-xs text-[var(--text-secondary)] shrink-0 ml-1">
                <span className="text-[var(--border-hover)]">/</span>
                <button
                  type="button"
                  onClick={() => {
                    setDiscoverSubView('hub');
                    setIsEmbeddedFullscreen(false);
                  }}
                  className="hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  {t('nav.discover')}
                </button>
                <span className="text-[var(--border-hover)]">/</span>
                <span className="text-[var(--text-primary)] font-semibold truncate max-w-[140px]">
                  {discoverSubView === 'playground' &&
                    t('discover.playgroundTitle', 'AI 对话工作台')}
                  {discoverSubView === 'agentGroupChat' &&
                    t('discover.agentGroupChatTitle', 'Agent 圆桌')}
                  {discoverSubView === 'embeddedWeb' &&
                    (activeEmbeddedApp?.name || t('discover.customAppsTitle', '自定义应用'))}
                </span>
              </div>
            )}
          </div>

          {/* Mobile Header Left: Back Button + Title (Secondary) vs Logo + Title + Effort (Primary) */}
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
            <div className="flex items-center space-x-2 min-w-0 md:hidden">
              <img src="/favicon.svg" alt="App Hub Logo" className="w-7 h-7 shrink-0 select-none" />
              <span className="text-[var(--text-primary)] font-semibold text-xs truncate min-w-0">
                {getActiveTabTitle()}
              </span>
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
            </div>
          )}
        </div>

        {/* Right Action Controls: Embedded Web Actions vs Standard Actions */}
        {activeTab === 'discover' && discoverSubView === 'embeddedWeb' && activeEmbeddedApp ? (
          <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0">
            {/* Group 1: Context (Desktop Effort Selector + Header Model Usage) */}
            <div className="hidden md:inline-flex shrink-0">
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
              className="hidden md:inline-flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              title={t('discover.refresh', '刷新')}
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-testid="embed-open-external-btn"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.open(activeEmbeddedApp.url, '_blank');
                }
              }}
              className="hidden md:inline-flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              title={t('discover.openExternal', '在新窗口打开')}
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-testid="embed-fullscreen-btn"
              onClick={() => setIsEmbeddedFullscreen((prev) => !prev)}
              className="hidden md:inline-flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              title={
                isEmbeddedFullscreen
                  ? t('discover.exitFullscreen', '退出全屏')
                  : t('discover.fullscreen', '全屏沉浸')
              }
            >
              {isEmbeddedFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              data-testid="embed-edit-btn"
              onClick={() => setIsEditEmbeddedAppModalOpen(true)}
              className="hidden md:inline-flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              title={t('discover.editCustomApp', '编辑应用')}
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>

            <div className="hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

            {/* Settings Button (Desktop) */}
            <button
              type="button"
              onClick={() => setIsConfigModalOpen(true)}
              title={t('nav.configTitle')}
              className="hidden md:inline-flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {/* Desktop Theme Switcher */}
            <div className="hidden md:inline-flex">
              <ThemeSwitcher variant="header" />
            </div>

            {/* Desktop Utility Menu Popover for Embedded Web */}
            <div className="relative hidden md:block" ref={desktopMenuRef}>
              <button
                type="button"
                data-testid="desktop-utility-menu-trigger"
                onClick={() => setIsDesktopMenuOpen((prev) => !prev)}
                aria-label={t('nav.more', '更多')}
                title={t('nav.more', '更多')}
                className="flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>

              {isDesktopMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-48 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans">
                  {/* Gateway Health Row */}
                  <div
                    data-testid="gateway-health-row"
                    className="px-3 py-2 flex items-center justify-between text-xs font-mono border-b border-[var(--border-subtle)] mb-1"
                  >
                    <span className="text-[var(--text-secondary)]">Gateway</span>
                    <span className="flex items-center space-x-1.5">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          probeSummary?.summaryStatus === 'down'
                            ? 'bg-rose-500'
                            : probeSummary?.summaryStatus === 'degraded'
                              ? 'bg-amber-500'
                              : probeSummary?.summaryStatus === 'no_nodes'
                                ? 'bg-zinc-400'
                                : 'bg-emerald-500'
                        }`}
                      />
                      <span className="text-[var(--text-primary)] font-medium">
                        {probeSummary?.summaryStatus === 'down'
                          ? t('dashboard.unhealthy', '服务异常')
                          : probeSummary?.summaryStatus === 'degraded'
                            ? t('dashboard.degraded', '部分降级')
                            : probeSummary?.summaryStatus === 'no_nodes'
                              ? t('dashboard.probeNoNodes', '无活跃节点')
                              : t('dashboard.online', '在线')}
                      </span>
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setLang(lang === 'zh' ? 'en' : 'zh');
                      setIsDesktopMenuOpen(false);
                    }}
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <Globe className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                  </button>

                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsDesktopMenuOpen(false)}
                    className="w-full flex items-center justify-between px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <div className="flex items-center space-x-2.5">
                      <Github className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span>{t('nav.github')}</span>
                    </div>
                    <ExternalLink className="w-3 h-3 text-zinc-400 opacity-60" />
                  </a>

                  <div className="my-1 border-t border-[var(--border-subtle)]" />

                  <button
                    type="button"
                    onClick={() => {
                      setIsDesktopMenuOpen(false);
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

            {/* Mobile More Menu Popover for Embedded Web */}
            <div className="relative md:hidden" ref={moreMenuRef}>
              <button
                type="button"
                data-testid="mobile-more-menu-trigger"
                onClick={() => setIsMoreOpen((prev) => !prev)}
                aria-label={t('nav.more', '更多')}
                title={t('nav.more', '更多')}
                className="p-1.5 ui-btn-ghost rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all flex items-center active:scale-95"
              >
                <MoreHorizontal className="w-3.5 h-3.5 text-zinc-400" />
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
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <RefreshCw className="w-4 h-4 text-zinc-400 shrink-0" />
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
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <ExternalLink className="w-4 h-4 text-zinc-400 shrink-0" />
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
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <Edit3 className="w-4 h-4 text-zinc-400 shrink-0" />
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
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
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
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <Globe className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                  </button>

                  {/* GitHub Repo */}
                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsMoreOpen(false)}
                    className="w-full flex items-center justify-between px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <div className="flex items-center space-x-2.5">
                      <Github className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span>{t('nav.github')}</span>
                    </div>
                    <ExternalLink className="w-3 h-3 text-zinc-400 opacity-60" />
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
          <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0">
            {/* Group 1: Context (Desktop Effort Selector + Header Model Usage) */}
            <div className="hidden md:inline-flex shrink-0">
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

            {/* Header Top 3 Model Usage */}
            <HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />

            {/* Group 2: Quick Tools */}
            {/* AI Quick Translate */}
            <HeaderQuickTranslate adminKey={adminKey} presetModels={playgroundModels} />

            {/* Header Notifications */}
            <HeaderNotifications
              adminKey={adminKey}
              liveNotification={latestNotification}
              refreshTrigger={refreshTrigger}
            />

            {/* Refresh Button (Desktop) */}
            <button
              type="button"
              onClick={handleRefresh}
              title={lang === 'zh' ? '刷新当前视图' : 'Refresh Active View'}
              className="hidden md:inline-flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-zinc-400 ${isRefreshing ? 'animate-spin text-indigo-400' : ''}`}
              />
            </button>

            {/* Group 3: System & Session */}
            {/* Settings Button (Desktop) */}
            <button
              type="button"
              onClick={() => setIsConfigModalOpen(true)}
              title={t('nav.configTitle')}
              className="hidden md:inline-flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {/* Desktop Theme Switcher */}
            <div className="hidden md:inline-flex">
              <ThemeSwitcher variant="header" />
            </div>

            {/* Desktop Utility Menu Popover */}
            <div className="relative hidden md:block" ref={desktopMenuRef}>
              <button
                type="button"
                data-testid="desktop-utility-menu-trigger"
                onClick={() => setIsDesktopMenuOpen((prev) => !prev)}
                aria-label={t('nav.more', '更多')}
                title={t('nav.more', '更多')}
                className="flex items-center justify-center h-8 w-8 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>

              {isDesktopMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-48 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans">
                  {/* Gateway Health Row */}
                  <div
                    data-testid="gateway-health-row"
                    className="px-3 py-2 flex items-center justify-between text-xs font-mono border-b border-[var(--border-subtle)] mb-1"
                  >
                    <span className="text-[var(--text-secondary)]">Gateway</span>
                    <span className="flex items-center space-x-1.5">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          probeSummary?.summaryStatus === 'down'
                            ? 'bg-rose-500'
                            : probeSummary?.summaryStatus === 'degraded'
                              ? 'bg-amber-500'
                              : probeSummary?.summaryStatus === 'no_nodes'
                                ? 'bg-zinc-400'
                                : 'bg-emerald-500'
                        }`}
                      />
                      <span className="text-[var(--text-primary)] font-medium">
                        {probeSummary?.summaryStatus === 'down'
                          ? t('dashboard.unhealthy', '服务异常')
                          : probeSummary?.summaryStatus === 'degraded'
                            ? t('dashboard.degraded', '部分降级')
                            : probeSummary?.summaryStatus === 'no_nodes'
                              ? t('dashboard.probeNoNodes', '无活跃节点')
                              : t('dashboard.online', '在线')}
                      </span>
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setLang(lang === 'zh' ? 'en' : 'zh');
                      setIsDesktopMenuOpen(false);
                    }}
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <Globe className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                  </button>

                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsDesktopMenuOpen(false)}
                    className="w-full flex items-center justify-between px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <div className="flex items-center space-x-2.5">
                      <Github className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span>{t('nav.github')}</span>
                    </div>
                    <ExternalLink className="w-3 h-3 text-zinc-400 opacity-60" />
                  </a>

                  <div className="my-1 border-t border-[var(--border-subtle)]" />

                  <button
                    type="button"
                    onClick={() => {
                      setIsDesktopMenuOpen(false);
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

            {/* Mobile Primary View Actions */}
            {!isMobileDetailActive && (
              <>
                <button
                  type="button"
                  onClick={handleRefresh}
                  title={lang === 'zh' ? '刷新' : 'Refresh'}
                  className="p-1.5 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all md:hidden active:scale-95"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-zinc-400 ${isRefreshing ? 'animate-spin text-indigo-400' : ''}`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => setIsConfigModalOpen(true)}
                  title={t('nav.configTitle')}
                  className="p-1.5 ui-btn-ghost rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all md:hidden active:scale-95"
                >
                  <Settings className="w-3.5 h-3.5 text-zinc-400" />
                </button>
              </>
            )}

            {/* Mobile More Menu Popover */}
            <div className="relative md:hidden" ref={moreMenuRef}>
              <button
                type="button"
                data-testid="mobile-more-menu-trigger"
                onClick={() => setIsMoreOpen((prev) => !prev)}
                aria-label={t('nav.more', '更多')}
                title={t('nav.more', '更多')}
                className="p-1.5 ui-btn-ghost rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all flex items-center active:scale-95"
              >
                <MoreHorizontal className="w-3.5 h-3.5 text-zinc-400" />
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
                        className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                      >
                        <RefreshCw
                          className={`w-4 h-4 text-zinc-400 shrink-0 ${isRefreshing ? 'animate-spin text-indigo-400' : ''}`}
                        />
                        <span>{lang === 'zh' ? '刷新' : 'Refresh'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsMoreOpen(false);
                          setIsConfigModalOpen(true);
                        }}
                        className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                      >
                        <Settings className="w-4 h-4 text-zinc-400 shrink-0" />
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
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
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
                    className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <Globe className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                  </button>

                  {/* GitHub Repo */}
                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsMoreOpen(false)}
                    className="w-full flex items-center justify-between px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] rounded-lg transition-colors text-left"
                  >
                    <div className="flex items-center space-x-2.5">
                      <Github className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span>{t('nav.github')}</span>
                    </div>
                    <ExternalLink className="w-3 h-3 text-zinc-400 opacity-60" />
                  </a>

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
        <nav className="shrink-0 md:hidden bg-[var(--bg-surface)] backdrop-blur-xl border-t border-[var(--border-subtle)] px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] flex items-center justify-around shadow-[0_-4px_20px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.4)]">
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
                    ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <div
                  className={`p-1 rounded-lg transition-colors ${
                    isActive ? 'bg-indigo-500/10' : ''
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-zinc-400'}`}
                  />
                </div>
                <span className="text-[10px] mt-0.5 tracking-tight truncate max-w-[56px]">
                  {title}
                </span>
                {isActive && (
                  <span className="w-1 h-1 rounded-full bg-indigo-600 dark:bg-indigo-400 mt-0.5" />
                )}
              </button>
            );
          })}
        </nav>
      )}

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
