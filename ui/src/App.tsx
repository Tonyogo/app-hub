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
import ConfigModal from './components/ConfigModal';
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
  ChevronLeft,
  Compass,
  Github,
  ExternalLink,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Sun,
  Moon,
  Languages,
  Bell,
} from 'lucide-react';
import type { DiscoverToolId } from './components/DiscoverHubView';
import type { DiscoverAppItem } from './types/discoverApps';
import type { CustomWebAppItem } from './types/customWebApps';
import {
  MAX_EMBEDDED_KEEP_ALIVE,
  activateEmbeddedPoolApp,
  reloadEmbeddedPoolApp,
  reconcileEmbeddedPoolWithDiscoverApps,
  type EmbeddedAppPoolEntry,
} from './utils/embeddedAppPool';
import {
  MAX_DISCOVER_SPLIT_PANES,
  createBuiltinPane,
  createEmbeddedPane,
  createInitialDiscoverWorkspace,
  openSinglePane,
  addSplitPane,
  replaceFocusedPane,
  focusPane,
  closePane,
  soloPane,
  reorderPanes,
  resizeAdjacentPanes,
  resetPaneWidths,
  closeWorkspaceToHub,
  reconcileWorkspaceWithDiscoverApps,
  deriveDiscoverSubView,
  deriveActiveEmbeddedApp,
  collectVisibleEmbeddedAppIds,
  type DiscoverWorkspaceState,
} from './utils/discoverWorkspaceHelper';
import {
  DiscoverWorkspaceStage,
  type BuiltinWorkbenchReloadKeys,
} from './components/DiscoverWorkspaceStage';
import { syncCustomWebAppsFromRemote } from './utils/customWebAppsStorage';
import { mergeBuiltinDiscoverApps, persistLocalDiscoverApps } from './utils/discoverAppsStorage';
import { useTranslation } from './i18n/LanguageContext';
import { useTheme, extractOriginFromElement } from './theme/ThemeContext';
import { ThemeSwitcher } from './components/ThemeSwitcher';
import {
  isMobileScreenOrDevice,
  resolveMobileShellState,
  resolveNextStateAfterMobileBack,
  resolveNextDiscoverSubViewOnTabChange,
  resetMobileViewportScrollAndScale,
  syncMobileVisualViewport,
  createViewportRafScheduler,
  type ViewportMetricsSnapshot,
} from './utils/mobileViewportHelper';
import {
  isNativeFullscreenActive,
  enterNativeFullscreen,
  exitNativeFullscreen,
  resolveMainWorkspaceClass,
} from './utils/fullscreenHelper';
import { EffortSelector, EffortLevel, EffortModelMappings } from './components/EffortSelector';
import {
  PLAYGROUND_DEFAULT_MODELS,
  resolveEffectivePresetModels,
} from './utils/playgroundChatHelper';
import { HeaderModelUsage } from './components/HeaderModelUsage';
import {
  HeaderQuickTranslate,
  type HeaderQuickTranslateHandle,
} from './components/HeaderQuickTranslate';
import { HeaderNotifications } from './components/HeaderNotifications';
import ExternalAppFavicon from './components/ExternalAppFavicon';
import { DiscoverAppSwitcher } from './components/DiscoverAppSwitcher';
import type { UpstreamProbeSummary } from './components/dashboard/UpstreamNodesOverview';
import { useToast } from './components/ToastContext';
import {
  buildNotifyStreamUrl,
  parseIncomingNotification,
  normalizeHistoryNotification,
  formatUnreadBadge,
  type NotificationHistoryItem,
} from './utils/toastHelpers';

const lazy = createLazyWithRetry(reactLazy, React.createElement);

const DashboardView = lazy(() => import('./components/DashboardView'));
const LogsView = lazy(() => import('./components/LogsView'));
const DiscoverHubView = lazy(() => import('./components/DiscoverHubView'));

const ViewLoadingFallback: React.FC = () => (
  <div className="flex-1 flex flex-col items-center justify-center min-h-[200px] h-full text-[var(--text-muted)] gap-3">
    <div className="w-7 h-7 border-2 border-[var(--accent-soft-border)] border-t-[var(--accent-fill)] rounded-full animate-spin" />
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
  const [discoverWorkspace, setDiscoverWorkspace] = useState<DiscoverWorkspaceState>(() => {
    const rawSaved = localStorage.getItem('admin_active_tab');
    return createInitialDiscoverWorkspace(rawSaved === 'playground' ? 'playground' : undefined);
  });
  const discoverSubView = deriveDiscoverSubView(discoverWorkspace);
  const activeEmbeddedApp = deriveActiveEmbeddedApp(discoverWorkspace);
  const splitPaneIds = useMemo(
    () => discoverWorkspace.panes.map((pane) => pane.id),
    [discoverWorkspace.panes]
  );
  const [builtinReloadKeys, setBuiltinReloadKeys] = useState<BuiltinWorkbenchReloadKeys>({
    playground: 0,
    agentGroupChat: 0,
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
  const [embeddedPool, setEmbeddedPool] = useState<EmbeddedAppPoolEntry[]>([]);
  const keepAliveAppIds = useMemo(() => embeddedPool.map((entry) => entry.app.id), [embeddedPool]);
  const [mountedWorkbenches, setMountedWorkbenches] = useState<{
    playground: boolean;
    agentGroupChat: boolean;
  }>(() => ({
    playground:
      activeTab === 'discover' &&
      discoverWorkspace.isOpen &&
      discoverWorkspace.panes.some((pane) => pane.kind === 'playground'),
    agentGroupChat:
      activeTab === 'discover' &&
      discoverWorkspace.isOpen &&
      discoverWorkspace.panes.some((pane) => pane.kind === 'agentGroupChat'),
  }));
  const [isAppFullscreen, setIsAppFullscreen] = useState<boolean>(false);
  const wasNativeFullscreenRef = useRef<boolean>(false);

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
  const [isMobileModelUsageOpen, setIsMobileModelUsageOpen] = useState<boolean>(false);
  const [isMobileQuickTranslateOpen, setIsMobileQuickTranslateOpen] = useState<boolean>(false);
  const quickTranslateRef = useRef<HeaderQuickTranslateHandle>(null);
  const [isMobileNotificationsOpen, setIsMobileNotificationsOpen] = useState<boolean>(false);
  const [mobileUnreadCount, setMobileUnreadCount] = useState<number>(0);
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
    setIsMoreOpen(false);
    setIsMobileModelUsageOpen(false);
    setIsMobileQuickTranslateOpen(false);
    setIsMobileNotificationsOpen(false);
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
    if (next.nextDiscoverSubView === 'hub' && discoverSubView !== 'hub') {
      setDiscoverWorkspace((prev) => closeWorkspaceToHub(prev));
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
    let focusInSettleTimers: ReturnType<typeof setTimeout>[] = [];

    const clearFocusInSettleTimers = () => {
      for (const timer of focusInSettleTimers) {
        clearTimeout(timer);
      }
      focusInSettleTimers = [];
    };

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
      clearFocusInSettleTimers();
      scheduler.schedule('sync');
      // iOS Safari / PWA keyboard animation takes ~250-350ms; schedule settle syncs
      // (diff-guarded via lastSnapshot) so displaced layout scroll or final height never sticks.
      focusInSettleTimers = [
        setTimeout(() => scheduler.schedule('sync'), 120),
        setTimeout(() => scheduler.schedule('sync'), 320),
      ];
    };

    const handleFocusOut = () => {
      clearFocusInSettleTimers();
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
    window.addEventListener('scroll', handleViewportChange, { passive: true });
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('scroll', handleViewportChange);

    return () => {
      clearFocusInSettleTimers();
      if (focusOutSettleTimer) clearTimeout(focusOutSettleTimer);
      scheduler.cancel();

      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange);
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
  const handleTabChange = useCallback(
    (tabId: TabType) => {
      setIsDesktopMenuOpen(false);
      setIsMoreOpen(false);
      setIsMobileModelUsageOpen(false);
      setIsMobileQuickTranslateOpen(false);
      setIsMobileNotificationsOpen(false);
      setIsConfigModalOpen(false);
      setConfigModalInitialTab(undefined);
      const nextSubView = resolveNextDiscoverSubViewOnTabChange(activeTab, tabId, discoverSubView);
      if (nextSubView === 'hub' && discoverSubView !== 'hub') {
        setDiscoverWorkspace((prev) => closeWorkspaceToHub(prev));
      }
      if (tabId !== 'logs') {
        setMobileLogDetailOpen(false);
      }
      setActiveTab(tabId);
      localStorage.setItem('admin_active_tab', tabId);
    },
    [activeTab, discoverSubView]
  );

  // Lazily mount built-in AI workbenches on first visit and keep them alive across tab switches
  useEffect(() => {
    if (activeTab !== 'discover' || !discoverWorkspace.isOpen) return;
    const needsPlayground = discoverWorkspace.panes.some((pane) => pane.kind === 'playground');
    const needsAgentGroupChat = discoverWorkspace.panes.some(
      (pane) => pane.kind === 'agentGroupChat'
    );
    if (!needsPlayground && !needsAgentGroupChat) return;
    setMountedWorkbenches((prev) => {
      const nextPlayground = prev.playground || needsPlayground;
      const nextAgentGroupChat = prev.agentGroupChat || needsAgentGroupChat;
      if (nextPlayground === prev.playground && nextAgentGroupChat === prev.agentGroupChat) {
        return prev;
      }
      return { playground: nextPlayground, agentGroupChat: nextAgentGroupChat };
    });
  }, [activeTab, discoverWorkspace.isOpen, discoverWorkspace.panes]);

  const handleToggleFullscreen = useCallback(() => {
    if (!isAppFullscreen) {
      setIsAppFullscreen(true);
      void enterNativeFullscreen(document).then((entered) => {
        if (entered) {
          wasNativeFullscreenRef.current = true;
        }
      });
    } else {
      wasNativeFullscreenRef.current = false;
      setIsAppFullscreen(false);
      void exitNativeFullscreen(document);
    }
  }, [isAppFullscreen]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const nativeActive = isNativeFullscreenActive(document);
      if (nativeActive) {
        wasNativeFullscreenRef.current = true;
        setIsAppFullscreen(true);
      } else if (wasNativeFullscreenRef.current) {
        wasNativeFullscreenRef.current = false;
        setIsAppFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        isAppFullscreen &&
        !isConfigModalOpen &&
        !isDesktopMenuOpen &&
        !isMoreOpen &&
        !(
          typeof document !== 'undefined' &&
          document.querySelector('[role="dialog"], [role="menu"]')
        ) &&
        !isNativeFullscreenActive(document)
      ) {
        setIsAppFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isAppFullscreen, isConfigModalOpen, isDesktopMenuOpen, isMoreOpen]);

  const handleSelectDiscoverTool = useCallback((tool: DiscoverToolId) => {
    setDiscoverWorkspace((prev) => openSinglePane(prev, createBuiltinPane(tool)));
  }, []);

  const handleSelectCustomApp = useCallback(
    (app: CustomWebAppItem) => {
      const pane = createEmbeddedPane(app);
      if (!pane) return;
      const nextWorkspace = openSinglePane(discoverWorkspace, pane);
      setDiscoverWorkspace(nextWorkspace);
      const protectedIds = collectVisibleEmbeddedAppIds(nextWorkspace);
      setEmbeddedPool((prev) =>
        activateEmbeddedPoolApp(prev, app, MAX_EMBEDDED_KEEP_ALIVE, protectedIds)
      );
    },
    [discoverWorkspace]
  );

  const handleSwitchDiscoverTool = useCallback((tool: DiscoverToolId) => {
    const pane = createBuiltinPane(tool);
    setDiscoverWorkspace((prev) =>
      prev.panes.length >= 2 ? replaceFocusedPane(prev, pane) : openSinglePane(prev, pane)
    );
  }, []);

  const handleSwitchCustomApp = useCallback(
    (app: CustomWebAppItem) => {
      const pane = createEmbeddedPane(app);
      if (!pane) return;
      const nextWorkspace =
        discoverWorkspace.panes.length >= 2
          ? replaceFocusedPane(discoverWorkspace, pane)
          : openSinglePane(discoverWorkspace, pane);
      setDiscoverWorkspace(nextWorkspace);
      const protectedIds = collectVisibleEmbeddedAppIds(nextWorkspace);
      setEmbeddedPool((prev) =>
        activateEmbeddedPoolApp(prev, app, MAX_EMBEDDED_KEEP_ALIVE, protectedIds)
      );
    },
    [discoverWorkspace]
  );

  const handleAddSplitTool = useCallback(
    (tool: DiscoverToolId) => {
      const result = addSplitPane(
        discoverWorkspace,
        createBuiltinPane(tool),
        MAX_DISCOVER_SPLIT_PANES
      );
      if (result.status === 'limit_reached') {
        showToast(
          'warning',
          t('discover.splitLimitReached', '最多同时并列显示 3 个应用，请先关闭其中一个应用')
        );
        return;
      }
      setDiscoverWorkspace(result.state);
    },
    [discoverWorkspace, showToast, t]
  );

  const handleAddSplitCustomApp = useCallback(
    (app: CustomWebAppItem) => {
      const pane = createEmbeddedPane(app);
      if (!pane) return;
      const result = addSplitPane(discoverWorkspace, pane, MAX_DISCOVER_SPLIT_PANES);
      if (result.status === 'limit_reached') {
        showToast(
          'warning',
          t('discover.splitLimitReached', '最多同时并列显示 3 个应用，请先关闭其中一个应用')
        );
        return;
      }
      setDiscoverWorkspace(result.state);
      const protectedIds = collectVisibleEmbeddedAppIds(result.state);
      setEmbeddedPool((prev) =>
        activateEmbeddedPoolApp(prev, app, MAX_EMBEDDED_KEEP_ALIVE, protectedIds)
      );
    },
    [discoverWorkspace, showToast, t]
  );

  const handleFocusPane = useCallback((paneId: string) => {
    setDiscoverWorkspace((prev) => focusPane(prev, paneId));
  }, []);

  const handleClosePane = useCallback((paneId: string) => {
    setDiscoverWorkspace((prev) => closePane(prev, paneId));
  }, []);

  const handleSoloPane = useCallback((paneId: string) => {
    setDiscoverWorkspace((prev) => soloPane(prev, paneId));
  }, []);

  const handleSoloFocusedPane = useCallback(() => {
    setDiscoverWorkspace((prev) =>
      prev.focusedPaneId ? soloPane(prev, prev.focusedPaneId) : prev
    );
  }, []);

  const handleReorderPanes = useCallback((fromIndex: number, toIndex: number) => {
    setDiscoverWorkspace((prev) => reorderPanes(prev, fromIndex, toIndex));
  }, []);

  const handleResizeAdjacentPanes = useCallback(
    (dividerIndex: number, deltaPx: number, containerWidthPx: number) => {
      setDiscoverWorkspace((prev) =>
        resizeAdjacentPanes(prev, dividerIndex, deltaPx, containerWidthPx)
      );
    },
    []
  );

  const handleResetPaneWidths = useCallback(() => {
    setDiscoverWorkspace((prev) => resetPaneWidths(prev));
  }, []);

  const handleBackToHub = useCallback(() => {
    setDiscoverWorkspace((prev) => closeWorkspaceToHub(prev));
  }, []);

  const handleReloadPane = useCallback((paneId: string) => {
    if (paneId === 'playground') {
      setBuiltinReloadKeys((prev) => ({ ...prev, playground: prev.playground + 1 }));
      return;
    }
    if (paneId === 'agentGroupChat') {
      setBuiltinReloadKeys((prev) => ({ ...prev, agentGroupChat: prev.agentGroupChat + 1 }));
      return;
    }
    setEmbeddedPool((prev) => reloadEmbeddedPoolApp(prev, paneId));
  }, []);

  useEffect(() => {
    if (!cloudDiscoverApps) return;
    setEmbeddedPool((prev) => reconcileEmbeddedPoolWithDiscoverApps(prev, cloudDiscoverApps));
    setDiscoverWorkspace((prev) => reconcileWorkspaceWithDiscoverApps(prev, cloudDiscoverApps));
  }, [cloudDiscoverApps]);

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
    if (activeTab === 'discover' && discoverWorkspace.isOpen && discoverWorkspace.focusedPaneId) {
      handleReloadPane(discoverWorkspace.focusedPaneId);
      setTimeout(() => setIsRefreshing(false), 600);
      return;
    }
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
  }, [
    activeTab,
    discoverWorkspace.isOpen,
    discoverWorkspace.focusedPaneId,
    handleReloadPane,
    adminKey,
    syncEffortStateFromConfig,
  ]);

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
    if (!isAuthenticated) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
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
  }, [isAuthenticated, handleTabChange]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    verifyAuth(inputKey);
  };

  const handleLogout = () => {
    setAdminKey('');
    setInputKey('');
    setProbeSummary(null);
    setDiscoverWorkspace(createInitialDiscoverWorkspace());
    setBuiltinReloadKeys({ playground: 0, agentGroupChat: 0 });
    setEmbeddedPool([]);
    setMountedWorkbenches({ playground: false, agentGroupChat: false });
    wasNativeFullscreenRef.current = false;
    setIsAppFullscreen(false);
    void exitNativeFullscreen(document);
    localStorage.removeItem('adminKey');
    localStorage.setItem('admin_logged_out', 'true');
    setIsAuthenticated(false);
  };

  // Loading Screen
  if (loading && isAuthenticated === null) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono text-xs selection:bg-blue-600 selection:text-white">
        <div className="flex items-center justify-center mb-4">
          <img src="/favicon.svg" alt="App Hub Logo" className="w-10 h-10 select-none" />
        </div>
        <div className="flex items-center space-x-2 text-[var(--text-secondary)]">
          <div className="w-3.5 h-3.5 border-2 border-[var(--border-subtle)] border-t-[var(--accent-fill)] rounded-full animate-spin" />
          <span>{lang === 'zh' ? '正在验证安全凭据...' : 'Verifying Security Credentials...'}</span>
        </div>
      </div>
    );
  }

  // Modern Linear-style Authentication Screen
  if (!isAuthenticated) {
    return (
      <div className="relative flex items-center justify-center min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4 overflow-hidden selection:bg-blue-600 selection:text-white ui-login-backdrop">
        <div className="relative w-full max-w-[380px] ui-card ui-modal-shell p-7 space-y-6">
          {/* Header & Brand Logo */}
          <div className="text-center space-y-2.5">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl ui-brand-medallion mb-1">
              <img src="/favicon.svg" alt="App Hub Logo" className="w-7 h-7 select-none" />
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
              <div className="p-2.5 rounded-lg ui-badge-danger text-xs flex items-center space-x-2 font-medium">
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
                  <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent opacity-80 rounded-full animate-spin" />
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
              className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-text)] transition-colors flex items-center space-x-1 font-mono"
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

  const themeToggleTitle = `${t('nav.themeToggle', '切换浅色 / 深色模式')} (${
    theme === 'light' ? t('nav.themeDark') : t('nav.themeLight')
  })`;

  const isWorkbenchTab =
    activeTab === 'logs' || (activeTab === 'discover' && discoverSubView !== 'hub');

  const isAmbientOverviewPage =
    activeTab === 'dashboard' || (activeTab === 'discover' && discoverSubView === 'hub');

  const isMobileImmersiveChat =
    activeTab === 'discover' &&
    (discoverSubView === 'playground' || discoverSubView === 'agentGroupChat') &&
    !isConfigModalOpen;

  const hideMobileExtraControls =
    isMobileDetailActive &&
    mobileShellState.secondaryViewType !== 'embeddedWeb' &&
    mobileShellState.secondaryViewType !== 'logDetail';

  const isDiscoverWorkspaceVisible =
    activeTab === 'discover' && discoverWorkspace.isOpen && discoverWorkspace.panes.length > 0;

  return (
    <div className="fixed left-0 right-0 flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans selection:bg-blue-600 selection:text-white antialiased app-shell-viewport overflow-hidden">
      {/* Single-Row Top Navigation Bar (52px on desktop) */}
      <header
        className={`pt-[env(safe-area-inset-top,0px)] h-[calc(3rem+env(safe-area-inset-top,0px))] md:pt-0 md:h-[52px] border-b border-[var(--border-subtle)] px-3 sm:px-4 ${
          isMobileImmersiveChat ? 'hidden md:flex' : 'flex'
        } items-center justify-between sticky top-0 z-40 shrink-0 select-none`}
      >
        <div
          aria-hidden="true"
          data-testid="header-backdrop-surface"
          className="pointer-events-none absolute inset-0 -z-10 backdrop-blur-md bg-[var(--bg-surface)] md:ui-frosted-surface"
        />
        {/* Left Zone: Brand + Desktop Nav Tabs / Mobile Title & Back */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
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

            <nav data-testid="desktop-top-nav" className="flex items-center gap-1 shrink-0">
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
                    className={`relative h-[52px] px-3 text-[13px] transition-colors inline-flex items-center space-x-2 cursor-pointer ${
                      isActive
                        ? 'text-[var(--text-primary)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                      }`}
                    />
                    <span>{title}</span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-[var(--accent-fill)] ui-nav-indicator"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {activeTab === 'discover' && discoverSubView !== 'hub' && (
              <DiscoverAppSwitcher
                discoverSubView={discoverSubView}
                activeEmbeddedApp={activeEmbeddedApp}
                apps={cloudDiscoverApps}
                keepAliveAppIds={keepAliveAppIds}
                splitPaneIds={splitPaneIds}
                maxSplitPanes={MAX_DISCOVER_SPLIT_PANES}
                adminKey={adminKey}
                onBackToHub={handleBackToHub}
                onSelectTool={handleSwitchDiscoverTool}
                onSelectCustomApp={handleSwitchCustomApp}
                onAddSplitTool={handleAddSplitTool}
                onAddSplitCustomApp={handleAddSplitCustomApp}
                onSoloFocusedPane={handleSoloFocusedPane}
              />
            )}
          </div>

          {/* Mobile Header Left: Lightweight Back + 15px Title (Secondary) vs Brand Medallion + 15px Title (Primary) */}
          {isMobileDetailActive ? (
            <div className="flex items-center gap-1.5 min-w-0 flex-1 pr-1 sm:pr-2 md:hidden">
              <button
                type="button"
                data-testid="embed-back-btn"
                onClick={handleMobileBack}
                title={t('nav.back', '返回')}
                aria-label={t('nav.back', '返回')}
                className="ui-header-icon h-8 w-8 -ml-1.5 shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5 stroke-[2.25]" />
              </button>
              <DiscoverAppSwitcher
                variant="mobile"
                interactive={
                  mobileShellState.secondaryViewType === 'embeddedWeb' && Boolean(activeEmbeddedApp)
                }
                discoverSubView={discoverSubView}
                activeEmbeddedApp={activeEmbeddedApp}
                apps={cloudDiscoverApps}
                keepAliveAppIds={keepAliveAppIds}
                adminKey={adminKey}
                onBackToHub={handleBackToHub}
                onSelectTool={handleSelectDiscoverTool}
                onSelectCustomApp={handleSelectCustomApp}
              >
                {mobileShellState.secondaryViewType === 'embeddedWeb' && activeEmbeddedApp && (
                  <div
                    data-testid="embed-header-favicon"
                    className="w-6 h-6 rounded-md bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0"
                  >
                    <ExternalAppFavicon
                      url={activeEmbeddedApp.url}
                      name={activeEmbeddedApp.name}
                      adminKey={adminKey}
                      sizeClass="w-4 h-4"
                    />
                  </div>
                )}
                {mobileShellState.secondaryViewType === 'logDetail' && (
                  <div
                    data-testid="log-detail-header-icon"
                    className="w-6 h-6 rounded-md bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0"
                  >
                    <FileText className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  </div>
                )}
                <span className="text-[var(--text-primary)] font-semibold text-[15px] tracking-tight truncate min-w-0">
                  {getSecondaryViewTitle()}
                </span>
              </DiscoverAppSwitcher>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0 flex-1 pr-1 sm:pr-2 md:hidden">
              <div
                data-testid="mobile-brand-badge"
                className="w-7 h-7 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0"
              >
                <img
                  src="/favicon.svg"
                  alt="App Hub Logo"
                  className="w-[18px] h-[18px] select-none"
                />
              </div>
              <span className="text-[var(--text-primary)] font-semibold text-[15px] tracking-tight truncate min-w-0">
                {getActiveTabTitle()}
              </span>
            </div>
          )}
        </div>

        {/* Right Action Controls: Unified Global Header Bar (Desktop 2 Groups / Mobile Fused Status Capsule + More) */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Group 1: Runtime Context (Fused Status Capsule on mobile; Dual Pills on desktop) */}
          <div
            data-testid="mobile-status-capsule"
            className={`${
              hideMobileExtraControls ? 'hidden md:inline-flex' : 'inline-flex'
            } items-center h-8 rounded-full bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] p-0.5 md:h-auto md:rounded-none md:bg-transparent md:border-0 md:p-0 md:gap-1.5 shrink-0`}
          >
            <div
              data-testid="header-effort-slot"
              className={`${hideMobileExtraControls ? 'hidden md:inline-flex' : 'inline-flex'} shrink-0`}
            >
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

            <div
              aria-hidden="true"
              className="md:hidden h-3.5 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0"
            />

            {/* Header Top 6 Model Usage (Trigger on desktop & primary/embedded mobile views; hidden on logDetail/config headers) */}
            <HeaderModelUsage
              adminKey={adminKey}
              refreshTrigger={refreshTrigger}
              open={isMobileModelUsageOpen}
              onOpenChange={(nextOpen) => {
                if (nextOpen) {
                  setIsMoreOpen(false);
                  setIsMobileQuickTranslateOpen(false);
                  setIsMobileNotificationsOpen(false);
                }
                setIsMobileModelUsageOpen(nextOpen);
              }}
              hideMobileTrigger={hideMobileExtraControls}
            />
          </div>

          {/* Group Divider */}
          <div
            data-testid="header-control-divider"
            className="hidden md:block h-4 w-px bg-[var(--border-subtle)] mx-1 shrink-0"
          />

          {/* Group 2: Tools & System */}
          {/* AI Quick Translate (Direct trigger on desktop; controlled via More menu on mobile) */}
          <HeaderQuickTranslate
            ref={quickTranslateRef}
            adminKey={adminKey}
            presetModels={playgroundModels}
            open={isMobileQuickTranslateOpen}
            onOpenChange={(nextOpen) => {
              if (nextOpen) {
                setIsMoreOpen(false);
                setIsMobileModelUsageOpen(false);
                setIsMobileNotificationsOpen(false);
              }
              setIsMobileQuickTranslateOpen(nextOpen);
            }}
            hideMobileTrigger
          />

          {/* Header Notifications (Direct trigger on desktop; controlled via More menu on mobile) */}
          <HeaderNotifications
            adminKey={adminKey}
            liveNotification={latestNotification}
            refreshTrigger={refreshTrigger}
            open={isMobileNotificationsOpen}
            onOpenChange={(nextOpen) => {
              if (nextOpen) {
                setIsMoreOpen(false);
                setIsMobileModelUsageOpen(false);
                setIsMobileQuickTranslateOpen(false);
              }
              setIsMobileNotificationsOpen(nextOpen);
            }}
            hideMobileTrigger
            onUnreadCountChange={setMobileUnreadCount}
          />

          {/* Direct Header Refresh Button (Desktop only; mobile accesses refresh inside More menu) */}
          <button
            type="button"
            data-testid="header-refresh-btn"
            onClick={handleRefresh}
            title={t('nav.refreshView', '刷新当前视图')}
            aria-label={t('nav.refreshView', '刷新当前视图')}
            className="hidden md:inline-flex ui-header-icon cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-[var(--accent-text)]' : ''}`}
            />
          </button>

          {/* Fullscreen Button (Desktop) */}
          <button
            type="button"
            data-testid="header-fullscreen-btn"
            onClick={handleToggleFullscreen}
            title={
              isAppFullscreen
                ? t('discover.exitFullscreen', '退出全屏')
                : t('discover.fullscreen', '全屏沉浸')
            }
            aria-label={
              isAppFullscreen
                ? t('discover.exitFullscreen', '退出全屏')
                : t('discover.fullscreen', '全屏沉浸')
            }
            className={`hidden md:inline-flex ui-header-icon ${
              isAppFullscreen ? 'ui-header-icon-active' : ''
            }`}
          >
            {isAppFullscreen ? (
              <Minimize2 className="w-4 h-4 text-[var(--accent-text)]" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          {/* Settings Button (Desktop) */}
          <button
            type="button"
            onClick={() => setIsConfigModalOpen(true)}
            title={t('nav.configTitle')}
            aria-label={t('nav.configTitle')}
            className="hidden md:inline-flex ui-header-icon"
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Desktop Utility Menu Popover */}
          <div className="relative hidden md:block" ref={desktopMenuRef}>
            <button
              type="button"
              data-testid="desktop-utility-menu-trigger"
              onClick={() => setIsDesktopMenuOpen((prev) => !prev)}
              aria-label={t('nav.more', '更多')}
              title={t('nav.more', '更多')}
              className={`ui-header-icon ${isDesktopMenuOpen ? 'ui-header-icon-active' : ''}`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {isDesktopMenuOpen && (
              <div
                className="fixed inset-0 top-[52px] bg-transparent z-40"
                onClick={() => setIsDesktopMenuOpen(false)}
                aria-hidden="true"
              />
            )}

            {isDesktopMenuOpen && (
              <div
                role="menu"
                aria-label={t('nav.more', '更多')}
                className="absolute right-0 top-full mt-1.5 w-64 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans"
              >
                {/* Gateway Health Row */}
                <div
                  data-testid="gateway-health-row"
                  className="px-3 py-2 flex items-center justify-between text-xs font-mono border-b border-[var(--border-subtle)] mb-1"
                >
                  <span className="font-sans text-[var(--text-secondary)]">Gateway</span>
                  <span className="flex items-center space-x-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        probeSummary?.summaryStatus === 'down'
                          ? 'bg-rose-500'
                          : probeSummary?.summaryStatus === 'degraded'
                            ? 'bg-amber-500'
                            : probeSummary?.summaryStatus === 'no_nodes'
                              ? 'bg-zinc-400 dark:bg-zinc-500'
                              : 'bg-emerald-500'
                      }`}
                    />
                    <span className="font-sans text-[var(--text-primary)] font-medium">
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

                {/* Theme Toggle (Collapsed into desktop utility menu, 2-state light/dark with circular reveal) */}
                <button
                  type="button"
                  data-testid="desktop-menu-theme-btn"
                  onClick={(e) => {
                    toggleTheme(extractOriginFromElement(e.currentTarget));
                  }}
                  title={themeToggleTitle}
                  aria-label={themeToggleTitle}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left cursor-pointer"
                >
                  {theme === 'light' ? (
                    <Sun
                      key="light"
                      className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 ui-theme-icon-swap"
                    />
                  ) : (
                    <Moon
                      key="dark"
                      className="w-4 h-4 text-[var(--accent-text)] shrink-0 ui-theme-icon-swap"
                    />
                  )}
                  <span>{theme === 'light' ? t('nav.themeLight') : t('nav.themeDark')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setLang(lang === 'zh' ? 'en' : 'zh');
                    setIsDesktopMenuOpen(false);
                  }}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left"
                >
                  <Globe className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                  <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                </button>

                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setIsDesktopMenuOpen(false)}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left"
                >
                  <div className="flex items-center space-x-2.5">
                    <Github className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                    <span>{t('nav.github')}</span>
                  </div>
                  <ExternalLink className="w-3 h-3 text-[var(--text-muted)]" />
                </a>

                <div className="my-1 border-t border-[var(--border-subtle)]" />

                <button
                  type="button"
                  onClick={() => {
                    setIsDesktopMenuOpen(false);
                    handleLogout();
                  }}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors text-left"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>{t('nav.logout')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Mobile More Menu Popover */}
          <div className="relative md:hidden" ref={moreMenuRef}>
            <button
              type="button"
              data-testid="mobile-more-menu-trigger"
              onClick={() => setIsMoreOpen((prev) => !prev)}
              aria-label={t('nav.more', '更多')}
              title={t('nav.more', '更多')}
              className={`relative ui-header-icon h-8 w-8 rounded-full cursor-pointer ${
                isMoreOpen ? 'ui-header-icon-active' : ''
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
              {mobileUnreadCount > 0 && (
                <span
                  data-testid="mobile-more-unread-dot"
                  className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-[var(--bg-surface)] pointer-events-none"
                />
              )}
            </button>

            {isMoreOpen && (
              <div
                className="fixed inset-0 top-12 ui-mobile-below-header-md bg-black/40 backdrop-blur-[1px] md:hidden z-40"
                onClick={() => setIsMoreOpen(false)}
                aria-hidden="true"
              />
            )}

            {isMoreOpen && (
              <div
                role="menu"
                aria-label={t('nav.more', '更多')}
                data-testid="mobile-more-menu-popover"
                className="absolute right-0 top-full mt-2 w-64 ui-popover p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans"
              >
                {/* Gateway Health Row */}
                <div className="px-3 py-2 flex items-center justify-between text-xs font-mono border-b border-[var(--border-subtle)] mb-1">
                  <span className="font-sans text-[var(--text-secondary)]">Gateway</span>
                  <span className="flex items-center space-x-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        probeSummary?.summaryStatus === 'down'
                          ? 'bg-rose-500'
                          : probeSummary?.summaryStatus === 'degraded'
                            ? 'bg-amber-500'
                            : probeSummary?.summaryStatus === 'no_nodes'
                              ? 'bg-zinc-400 dark:bg-zinc-500'
                              : 'bg-emerald-500'
                      }`}
                    />
                    <span className="font-sans text-[var(--text-primary)] font-medium">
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

                {/* Quick Actions Grid (Quick Translate & Notifications) */}
                <div
                  data-testid="mobile-menu-quick-actions"
                  className="grid grid-cols-2 gap-1.5 py-1"
                >
                  <button
                    type="button"
                    data-testid="mobile-menu-translate-btn"
                    onClick={() => {
                      setIsMoreOpen(false);
                      setIsMobileModelUsageOpen(false);
                      setIsMobileNotificationsOpen(false);
                      quickTranslateRef.current?.open();
                    }}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    <Languages className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                    <span className="truncate">{t('quickTranslate.title', '快捷翻译')}</span>
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-menu-notifications-btn"
                    onClick={() => {
                      setIsMoreOpen(false);
                      setIsMobileModelUsageOpen(false);
                      setIsMobileQuickTranslateOpen(false);
                      setIsMobileNotificationsOpen(true);
                    }}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                    <span className="truncate">{t('notifications.title', '消息通知')}</span>
                    {mobileUnreadCount > 0 && (
                      <span
                        data-testid="mobile-menu-notifications-badge"
                        className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white font-mono text-[10px] font-bold leading-none tabular-nums shrink-0"
                      >
                        {formatUnreadBadge(mobileUnreadCount)}
                      </span>
                    )}
                  </button>
                </div>

                <div className="my-1 border-t border-[var(--border-subtle)]" />

                {/* Refresh Current View */}
                <button
                  type="button"
                  data-testid="mobile-menu-refresh-btn"
                  onClick={() => {
                    setIsMoreOpen(false);
                    handleRefresh();
                  }}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left"
                >
                  <RefreshCw
                    className={`w-4 h-4 text-[var(--text-secondary)] shrink-0 ${isRefreshing ? 'animate-spin text-[var(--accent-text)]' : ''}`}
                  />
                  <span>{t('nav.refreshView', '刷新当前视图')}</span>
                </button>

                {/* System Config */}
                <button
                  type="button"
                  data-testid="mobile-menu-config-btn"
                  onClick={() => {
                    setIsMoreOpen(false);
                    setIsConfigModalOpen(true);
                  }}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left"
                >
                  <Settings className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                  <span>{t('nav.configTitle')}</span>
                </button>

                {/* Theme Toggle (Single mobile entry, 2-state light/dark with circular reveal) */}
                <button
                  type="button"
                  data-testid="mobile-menu-theme-btn"
                  onClick={(e) => {
                    toggleTheme(extractOriginFromElement(e.currentTarget));
                  }}
                  title={themeToggleTitle}
                  aria-label={themeToggleTitle}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left"
                >
                  {theme === 'light' ? (
                    <Sun
                      key="light"
                      className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 ui-theme-icon-swap"
                    />
                  ) : (
                    <Moon
                      key="dark"
                      className="w-4 h-4 text-[var(--accent-text)] shrink-0 ui-theme-icon-swap"
                    />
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
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left"
                >
                  <Globe className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                  <span>{lang === 'zh' ? 'English (EN)' : '中文 (ZH)'}</span>
                </button>

                {/* GitHub Repo */}
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setIsMoreOpen(false)}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors text-left"
                >
                  <div className="flex items-center space-x-2.5">
                    <Github className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                    <span>{t('nav.github')}</span>
                  </div>
                  <ExternalLink className="w-3 h-3 text-[var(--text-muted)]" />
                </a>

                <div className="my-1 border-t border-[var(--border-subtle)]" />

                {/* Logout */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMoreOpen(false);
                    handleLogout();
                  }}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors text-left"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>{t('nav.logout')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Workspace Container: Main Views + Persistent Keep-Alive Layers */}
      <div className="relative flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        {/* Main View Workspace */}
        <main
          aria-hidden={isDiscoverWorkspaceVisible}
          className={`flex-1 min-h-0 min-w-0 ${
            isAmbientOverviewPage && !isAppFullscreen ? 'ui-ambient-stage' : ''
          } ${resolveMainWorkspaceClass({
            isAppFullscreen,
            isWorkbenchTab,
            isMobileDetailActive,
            isEdgeToEdge: activeTab === 'logs',
          })}`}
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
              {activeTab === 'discover' && discoverSubView === 'hub' && (
                <DiscoverHubView
                  adminKey={adminKey}
                  initialApps={cloudDiscoverApps}
                  keepAliveAppIds={keepAliveAppIds}
                  splitAppIds={splitPaneIds}
                  onAppsChange={setCloudDiscoverApps}
                  onSelectTool={handleSelectDiscoverTool}
                  onSelectCustomApp={handleSelectCustomApp}
                  onSplitSelectTool={handleAddSplitTool}
                  onSplitSelectCustomApp={handleAddSplitCustomApp}
                />
              )}
            </Suspense>
          </AppErrorBoundary>
        </main>

        {/* Unified Multi-App Discover Keep-Alive Workspace Stage */}
        {(mountedWorkbenches.playground ||
          mountedWorkbenches.agentGroupChat ||
          embeddedPool.length > 0) && (
          <DiscoverWorkspaceStage
            isVisible={isDiscoverWorkspaceVisible}
            isFullscreen={isAppFullscreen}
            adminKey={adminKey}
            presetModels={playgroundModels}
            workspace={discoverWorkspace}
            mountedWorkbenches={mountedWorkbenches}
            builtinReloadKeys={builtinReloadKeys}
            embeddedPool={embeddedPool}
            onFocusPane={handleFocusPane}
            onReloadPane={handleReloadPane}
            onSoloPane={handleSoloPane}
            onClosePane={handleClosePane}
            onReorderPanes={handleReorderPanes}
            onResizeAdjacentPanes={handleResizeAdjacentPanes}
            onResetPaneWidths={handleResetPaneWidths}
            onBackToHub={handleBackToHub}
            onMobileBack={handleMobileBack}
          />
        )}
      </div>

      {/* Mobile Bottom Navigation Bar (Primary entry pages only) */}
      {mobileShellState.showBottomNav && (
        <nav className="shrink-0 md:hidden bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] flex items-center justify-around shadow-[0_-4px_20px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.4)]">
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
                    ? 'text-[var(--accent-text)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <div
                  className={`p-1 rounded-lg transition-colors ${
                    isActive ? 'bg-[var(--accent-soft-bg)]' : ''
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'}`}
                  />
                </div>
                <span className="text-[10px] mt-0.5 tracking-tight truncate max-w-[56px]">
                  {title}
                </span>
                {isActive && (
                  <span className="w-1 h-1 rounded-full bg-[var(--accent-text)] mt-0.5" />
                )}
              </button>
            );
          })}
        </nav>
      )}

      {/* Global Config Modal */}
      {isConfigModalOpen && (
        <AppErrorBoundary
          variant="modal"
          resetKey={`config:${isConfigModalOpen}`}
          onClose={() => {
            setIsConfigModalOpen(false);
            setConfigModalInitialTab(undefined);
            configCloseHandlerRef.current = null;
          }}
        >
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
        </AppErrorBoundary>
      )}
    </div>
  );
}
