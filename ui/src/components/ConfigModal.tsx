import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Settings,
  Sliders,
  Globe,
  FileCode,
  ArrowRightLeft,
  Zap,
  Trash2,
  Plus,
  Minus,
  RefreshCw,
  RotateCcw,
  Check,
  AlertCircle,
  X,
  Code,
  List,
  Sparkles,
  Info,
  Github,
  ChevronDown,
  Search,
  ShieldAlert,
  Eye,
  EyeOff,
  Copy,
  Key,
  Download,
  ExternalLink,
  Clock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { useToast } from './ToastContext';
import type { EffortLevel } from './EffortSelector';
import CustomSelect, { SelectOptionItem } from './CustomSelect';
import ConfirmDialog from './ConfirmDialog';
import {
  getCompactHost,
  resolveServerDisplayName,
  parseServerApiKeysInput,
  clampServerWeight,
  maskServerApiKey,
  appendServerApiKeys,
  removeServerApiKeyAtIndex,
  shouldShowTrafficSplitPreview,
  reindexRecordAfterRemove,
} from '../utils/upstreamNodeHelpers';
import {
  ConfigTabId,
  LegacyConfigTabId,
  DEFAULT_PLAYGROUND_MODELS,
  COMMON_TIMEZONE_OPTIONS,
  resolveConfigTab,
  parseTagItemsInput,
  removeTagItemCaseInsensitive,
  formatUpdateBytes,
  stripHtmlToText,
  type UpdateStatus,
  type UpdateStage,
} from '../utils/configModalHelpers';
import {
  MappingEntry,
  detectTargetEffortSuffix,
  toggleTargetEffortSuffix,
  type MappingEffortLevel,
  parseMappingsObjectToEntries,
  serializeEntriesToMappingsObject,
} from '../utils/mappingHelpers';
import defaultConfigJson from '../../../config/defaultConfig.json';

export type { ConfigTabId, LegacyConfigTabId, MappingEntry };
export { parseMappingsObjectToEntries, serializeEntriesToMappingsObject };

export interface UpstreamServerConfig {
  url: string;
  weight: number;
  enabled: boolean;
  name?: string;
  type?: 'proxy' | 'direct';
  apiKeys?: string[];
}

const SPLIT_COLORS = [
  'bg-blue-500',
  'bg-emerald-500',
  'bg-purple-500',
  'bg-amber-500',
  'bg-cyan-500',
  'bg-rose-500',
  'bg-sky-500',
  'bg-teal-500',
];

const SPLIT_BORDER_COLORS = [
  'border-l-blue-500',
  'border-l-emerald-500',
  'border-l-purple-500',
  'border-l-amber-500',
  'border-l-cyan-500',
  'border-l-rose-500',
  'border-l-sky-500',
  'border-l-teal-500',
];

const DEFAULT_IGNORED_TOOLS: string[] = Array.isArray(defaultConfigJson.ignoredTools)
  ? [...defaultConfigJson.ignoredTools]
  : [];

interface ConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  adminKey: string;
  initialTab?: LegacyConfigTabId | string;
  onSaved?: () => void;
  onRegisterCloseHandler?: (handler: () => void) => void;
}

interface ConfigSnapshot {
  stripSystemFingerprints: boolean;
  stripGeminiLabels: boolean;
  ignoredTools: string[];
  customSystemInstruction: string;
  upstreamServers: UpstreamServerConfig[];
  serverKeyInputs: Record<number, string>;
  upstreamTimeoutMs: number;
  logLevel: string;
  logRetentionDays: number;
  enableTransactionLogs: boolean;
  countTokensModel: string;
  timeZone: string;
  playgroundModels: string[];
  geminiModelsThinkingTiersOnly: boolean;
  effortLevel: EffortLevel;
  effortMappingsRaw: Record<EffortLevel, string>;
}

export default function ConfigModal({
  isOpen,
  onClose,
  adminKey,
  initialTab,
  onSaved,
  onRegisterCloseHandler,
}: ConfigModalProps) {
  const { t } = useTranslation();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<ConfigTabId>(() => {
    if (initialTab) {
      return resolveConfigTab(initialTab);
    }
    const saved = localStorage.getItem('admin_config_tab');
    return resolveConfigTab(saved);
  });

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(resolveConfigTab(initialTab));
    }
  }, [isOpen, initialTab]);

  const handleTabChange = (tabId: ConfigTabId) => {
    setActiveTab(tabId);
    localStorage.setItem('admin_config_tab', tabId);
  };

  const initialConfigRef = useRef<ConfigSnapshot | null>(null);
  const [snapshotRevision, setSnapshotRevision] = useState<number>(0);

  // Upstream Servers State
  const [expandedServers, setExpandedServers] = useState<Record<number, boolean>>({});
  const [revealedServerKeys, setRevealedServerKeys] = useState<Record<number, boolean>>({});
  const [copiedKeyBadge, setCopiedKeyBadge] = useState<string | null>(null);
  const [upstreamServers, setUpstreamServers] = useState<UpstreamServerConfig[]>([]);
  const [serverKeyInputs, setServerKeyInputs] = useState<Record<number, string>>({});
  const [upstreamTimeoutMs, setUpstreamTimeoutMs] = useState<number>(180000);
  const [countTokensModel, setCountTokensModel] = useState<string>('');

  // Instructions & Cleanroom State
  const [stripSystemFingerprints, setStripSystemFingerprints] = useState<boolean>(true);
  const [stripGeminiLabels, setStripGeminiLabels] = useState<boolean>(true);
  const [ignoredTools, setIgnoredTools] = useState<string[]>(DEFAULT_IGNORED_TOOLS);
  const [toolInputText, setToolInputText] = useState<string>('');
  const [customSystemInstruction, setCustomSystemInstruction] = useState<string>('');

  // Mappings State
  const [mappingSearchQuery, setMappingSearchQuery] = useState<string>('');
  const [activeEffortLevel, setActiveEffortLevel] = useState<EffortLevel>('medium');
  const [editingEffortTab, setEditingEffortTab] = useState<EffortLevel>('medium');
  const [effortMappingEntries, setEffortMappingEntries] = useState<
    Record<EffortLevel, MappingEntry[]>
  >({
    low: [],
    medium: [],
    high: [],
  });
  const [effortMappingsRaw, setEffortMappingsRaw] = useState<Record<EffortLevel, string>>({
    low: '{}',
    medium: '{}',
    high: '{}',
  });
  const [showAdvancedJson, setShowAdvancedJson] = useState<boolean>(false);
  const [focusedTargetId, setFocusedTargetId] = useState<string | null>(null);

  // General & Logs State
  const [logLevel, setLogLevel] = useState<string>('info');
  const [logRetentionDays, setLogRetentionDays] = useState<number>(7);
  const [enableTransactionLogs, setEnableTransactionLogs] = useState<boolean>(true);
  const [timeZone, setTimeZone] = useState<string>('Asia/Shanghai');
  const [playgroundModels, setPlaygroundModels] = useState<string[]>([
    ...DEFAULT_PLAYGROUND_MODELS,
  ]);
  const [geminiModelsThinkingTiersOnly, setGeminiModelsThinkingTiersOnly] = useState<boolean>(true);
  const [playgroundModelInput, setPlaygroundModelInput] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  // Version & Online Update State
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateLoading, setUpdateLoading] = useState<boolean>(false);
  const [updateStarting, setUpdateStarting] = useState<boolean>(false);
  const [updateFetchError, setUpdateFetchError] = useState<string | null>(null);
  const [restartPhase, setRestartPhase] = useState<'idle' | 'waiting' | 'ready' | 'timeout'>(
    'idle'
  );
  const [restartElapsedSec, setRestartElapsedSec] = useState<number>(0);

  const updateAbortRef = useRef<AbortController | null>(null);
  const updatePollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const healthAbortRef = useRef<AbortController | null>(null);
  const healthPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const restartPhaseRef = useRef<'idle' | 'waiting' | 'ready' | 'timeout'>('idle');
  restartPhaseRef.current = restartPhase;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tRef = useRef(t);
  tRef.current = t;

  const activeTotalWeight = useMemo(() => {
    return upstreamServers
      .filter((s) => s.enabled)
      .reduce((sum, s) => sum + (Number(s.weight) || 1), 0);
  }, [upstreamServers]);

  const getEffectivePercent = (server: UpstreamServerConfig) => {
    if (!server.enabled || activeTotalWeight === 0) return 0;
    const w = Number(server.weight) || 1;
    return parseFloat(((w / activeTotalWeight) * 100).toFixed(1));
  };

  const handleOfficialDefault = () => {
    const official: UpstreamServerConfig[] = [
      {
        url: 'https://generativelanguage.googleapis.com',
        weight: 1,
        enabled: true,
        name: 'Official Gemini API',
        type: 'direct',
      },
    ];
    setUpstreamServers(official);
    setServerKeyInputs({});
  };

  // Tag helper actions for ignoredTools
  const handleAddTool = () => {
    const next = parseTagItemsInput(ignoredTools, toolInputText);
    setIgnoredTools(next);
    setToolInputText('');
  };

  const handleRemoveTool = (toolToRemove: string) => {
    setIgnoredTools(removeTagItemCaseInsensitive(ignoredTools, toolToRemove));
  };

  const handleResetDefaultTools = () => {
    setIgnoredTools([...DEFAULT_IGNORED_TOOLS]);
  };

  const handleClearTools = () => {
    setIgnoredTools([]);
  };

  // Tag helper actions for playgroundModels
  const handleAddPlaygroundModel = () => {
    const next = parseTagItemsInput(playgroundModels, playgroundModelInput);
    setPlaygroundModels(next);
    setPlaygroundModelInput('');
  };

  const handleRemovePlaygroundModel = (modelToRemove: string) => {
    setPlaygroundModels(removeTagItemCaseInsensitive(playgroundModels, modelToRemove));
  };

  const handleResetDefaultPlaygroundModels = () => {
    setPlaygroundModels([...DEFAULT_PLAYGROUND_MODELS]);
  };

  const handleClearPlaygroundModels = () => {
    setPlaygroundModels([]);
  };

  const logLevelOptions = useMemo(
    () => [
      { value: 'error', label: t('config.logLevelError') },
      { value: 'warn', label: t('config.logLevelWarn') },
      { value: 'info', label: t('config.logLevelInfo') },
      { value: 'debug', label: t('config.logLevelDebug') },
    ],
    [t]
  );

  const timezoneOptions = useMemo<SelectOptionItem[]>(() => {
    const exists = COMMON_TIMEZONE_OPTIONS.some((tz) => tz.value === timeZone);
    if (exists || !timeZone) {
      return [...COMMON_TIMEZONE_OPTIONS];
    }
    return [{ value: timeZone, label: timeZone }, ...COMMON_TIMEZONE_OPTIONS];
  }, [timeZone]);

  const fetchConfig = () => {
    setLoading(true);
    setLoadError(null);
    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
    fetch('/api/admin/status', { headers })
      .then((r) => {
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        return r.json();
      })
      .then((data) => {
        if (!data?.config) {
          throw new Error('Invalid status payload');
        }
        if (data?.config) {
          setStripSystemFingerprints(data.config.stripSystemFingerprints !== false);
          setStripGeminiLabels(data.config.stripGeminiLabels !== false);
          if (Array.isArray(data.config.ignoredTools)) {
            setIgnoredTools(data.config.ignoredTools);
          } else {
            setIgnoredTools(DEFAULT_IGNORED_TOOLS);
          }
          setCustomSystemInstruction(data.config.customSystemInstruction || '');
          let normalizedServers: UpstreamServerConfig[] = [];

          if (
            data.config.upstreamServers &&
            Array.isArray(data.config.upstreamServers) &&
            data.config.upstreamServers.length > 0
          ) {
            const normalized = data.config.upstreamServers.map((srv: any) => ({
              ...srv,
              enabled: srv.enabled !== false,
              weight: clampServerWeight(srv.weight, 1),
              apiKeys:
                Array.isArray(srv.apiKeys) && srv.apiKeys.length > 0
                  ? parseServerApiKeysInput(undefined, srv.apiKeys)
                  : undefined,
            }));
            normalizedServers = normalized;
            setUpstreamServers(normalized);
            setServerKeyInputs({});
          } else {
            normalizedServers = [
              {
                url: 'https://generativelanguage.googleapis.com',
                weight: 1,
                enabled: true,
                name: 'Official Gemini API',
                type: 'direct',
              },
            ];
            setUpstreamServers(normalizedServers);
            setServerKeyInputs({});
          }
          setUpstreamTimeoutMs(data.config.upstreamTimeoutMs || 180000);
          setLogLevel(data.config.logLevel || 'info');
          setLogRetentionDays(
            typeof data.config.logRetentionDays === 'number' ? data.config.logRetentionDays : 7
          );
          setEnableTransactionLogs(data.config.enableTransactionLogs !== false);
          setCountTokensModel(data.config.countTokensModel || '');
          const tz = data.config.timeZone || 'Asia/Shanghai';
          setTimeZone(tz);

          const presetModels = Array.isArray(data.config.playgroundModels)
            ? data.config.playgroundModels
            : [...DEFAULT_PLAYGROUND_MODELS];
          setPlaygroundModels(presetModels);
          const tiersOnly = data.config.geminiModelsThinkingTiersOnly !== false;
          setGeminiModelsThinkingTiersOnly(tiersOnly);

          const lvl: EffortLevel =
            data.config.effortLevel && ['low', 'medium', 'high'].includes(data.config.effortLevel)
              ? data.config.effortLevel
              : 'medium';
          setActiveEffortLevel(lvl);
          setEditingEffortTab(lvl);

          const rawEffortMappings: Record<string, any> = data.config.effortModelMappings || {};
          const fallbackMappings = data.config.modelMappings || {};

          const initialEntries: Record<EffortLevel, MappingEntry[]> = {
            low: [],
            medium: [],
            high: [],
          };
          const initialRaw: Record<EffortLevel, string> = {
            low: '{}',
            medium: '{}',
            high: '{}',
          };

          for (const el of ['low', 'medium', 'high'] as EffortLevel[]) {
            const m =
              rawEffortMappings[el] !== undefined ? rawEffortMappings[el] : fallbackMappings;
            initialRaw[el] = JSON.stringify(m || {}, null, 2);
            initialEntries[el] = parseMappingsObjectToEntries(m || {});
          }

          setEffortMappingEntries(initialEntries);
          setEffortMappingsRaw(initialRaw);

          // Capture initial pristine snapshot for dirty checking
          initialConfigRef.current = {
            stripSystemFingerprints: data.config.stripSystemFingerprints !== false,
            stripGeminiLabels: data.config.stripGeminiLabels !== false,
            ignoredTools: Array.isArray(data.config.ignoredTools)
              ? [...data.config.ignoredTools]
              : [...DEFAULT_IGNORED_TOOLS],
            customSystemInstruction: data.config.customSystemInstruction || '',
            upstreamServers: JSON.parse(JSON.stringify(normalizedServers)),
            serverKeyInputs: {},
            upstreamTimeoutMs: data.config.upstreamTimeoutMs || 180000,
            logLevel: data.config.logLevel || 'info',
            logRetentionDays:
              typeof data.config.logRetentionDays === 'number' ? data.config.logRetentionDays : 7,
            enableTransactionLogs: data.config.enableTransactionLogs !== false,
            countTokensModel: data.config.countTokensModel || '',
            timeZone: tz,
            playgroundModels: [...presetModels],
            geminiModelsThinkingTiersOnly: tiersOnly,
            effortLevel: lvl,
            effortMappingsRaw: { ...initialRaw },
          };
          setSnapshotRevision((prev) => prev + 1);
          setExpandedServers({});
          setRevealedServerKeys({});
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        setLoadError(msg || 'Failed to load configuration');
      })
      .finally(() => setLoading(false));
  };

  const plainReleaseNotes = useMemo(
    () => stripHtmlToText(updateStatus?.notes || ''),
    [updateStatus?.notes]
  );

  const formatUpdateTimestamp = useCallback((iso?: string): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString();
  }, []);

  const getUpdateStageLabel = useCallback(
    (stage?: UpdateStage): string => {
      switch (stage) {
        case 'checking':
          return t('config.updateStageChecking');
        case 'downloading':
          return t('config.updateStageDownloading');
        case 'verifying':
          return t('config.updateStageVerifying');
        case 'patching':
          return t('config.updateStagePatching');
        case 'extracting':
          return t('config.updateStageExtracting');
        case 'replacing':
          return t('config.updateStageReplacing');
        case 'restarting':
          return t('config.updateStageRestarting');
        case 'failed':
          return t('config.updateStageFailed');
        default:
          return t('config.updateBadgeUpdating');
      }
    },
    [t]
  );

  const cleanupUpdateLifecycle = useCallback(() => {
    if (updateAbortRef.current) {
      updateAbortRef.current.abort();
      updateAbortRef.current = null;
    }
    if (updatePollTimerRef.current !== null) {
      clearTimeout(updatePollTimerRef.current);
      updatePollTimerRef.current = null;
    }
    if (healthAbortRef.current) {
      healthAbortRef.current.abort();
      healthAbortRef.current = null;
    }
    if (healthPollTimerRef.current !== null) {
      clearInterval(healthPollTimerRef.current);
      healthPollTimerRef.current = null;
    }
  }, []);

  const startHealthPolling = useCallback(() => {
    if (updateAbortRef.current) {
      updateAbortRef.current.abort();
      updateAbortRef.current = null;
    }
    if (updatePollTimerRef.current !== null) {
      clearTimeout(updatePollTimerRef.current);
      updatePollTimerRef.current = null;
    }
    if (healthAbortRef.current) {
      healthAbortRef.current.abort();
      healthAbortRef.current = null;
    }
    if (healthPollTimerRef.current !== null) {
      clearInterval(healthPollTimerRef.current);
      healthPollTimerRef.current = null;
    }

    setRestartPhase('waiting');
    setRestartElapsedSec(0);

    const startedAt = Date.now();
    let healthInFlight = false;

    const probeHealth = async () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      if (elapsed >= 60) {
        if (healthPollTimerRef.current !== null) {
          clearInterval(healthPollTimerRef.current);
          healthPollTimerRef.current = null;
        }
        if (healthAbortRef.current) {
          healthAbortRef.current.abort();
          healthAbortRef.current = null;
        }
        setRestartElapsedSec(60);
        setRestartPhase('timeout');
        return;
      }

      setRestartElapsedSec(elapsed);
      if (healthInFlight) return;
      healthInFlight = true;

      const controller = new AbortController();
      healthAbortRef.current = controller;

      try {
        const res = await fetch('/health', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (res.status === 200) {
          if (healthPollTimerRef.current !== null) {
            clearInterval(healthPollTimerRef.current);
            healthPollTimerRef.current = null;
          }
          healthAbortRef.current = null;
          setRestartPhase('ready');
          setUpdateStatus((prev) => (prev ? { ...prev, updating: false } : prev));
          toastRef.current.success(tRef.current('config.updateToastRestarted'));
        }
      } catch {
        // Server is still restarting; keep polling until 60s timeout
      } finally {
        healthInFlight = false;
      }
    };

    healthPollTimerRef.current = setInterval(() => {
      void probeHealth();
    }, 1000);
  }, []);

  const fetchUpdateStatus = useCallback(
    async (refresh: boolean) => {
      if (updateAbortRef.current) {
        updateAbortRef.current.abort();
      }
      const controller = new AbortController();
      updateAbortRef.current = controller;

      setUpdateLoading(true);
      setUpdateFetchError(null);

      const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
      const endpoint = refresh ? '/api/admin/update?refresh=1' : '/api/admin/update';

      try {
        const res = await fetch(endpoint, {
          headers,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errBody = await res.json();
            if (errBody && typeof errBody.error === 'string' && errBody.error) {
              errMsg = errBody.error;
            }
          } catch {
            // ignore non-json error response
          }
          setUpdateFetchError(errMsg);
          return;
        }

        const data = (await res.json()) as UpdateStatus;
        if (controller.signal.aborted) return;

        setUpdateStatus(data);
        if (data.progress?.stage === 'restarting') {
          startHealthPolling();
        } else if (refresh && !data.available && !data.error && !data.rateLimited) {
          toastRef.current.info(tRef.current('config.updateToastUpToDate'));
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : String(err);
        setUpdateFetchError(msg || 'Failed to check updates');
      } finally {
        if (!controller.signal.aborted) {
          setUpdateLoading(false);
        }
      }
    },
    [adminKey, startHealthPolling]
  );

  const executeStartUpdate = useCallback(async () => {
    if (updateAbortRef.current) {
      updateAbortRef.current.abort();
    }
    const controller = new AbortController();
    updateAbortRef.current = controller;

    setUpdateStarting(true);
    setUpdateFetchError(null);

    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};

    try {
      const res = await fetch('/api/admin/update', {
        method: 'POST',
        headers,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      if (res.status === 202 || res.ok) {
        const data = (await res.json()) as UpdateStatus;
        if (controller.signal.aborted) return;
        setUpdateStatus(data);
        toastRef.current.info(tRef.current('config.updateToastStarted'));
        if (data.progress?.stage === 'restarting') {
          startHealthPolling();
        }
      } else {
        let errMsg = `HTTP ${res.status}`;
        try {
          const errBody = await res.json();
          if (errBody && typeof errBody.error === 'string' && errBody.error) {
            errMsg = errBody.error;
          }
        } catch {
          // ignore non-json error response
        }
        toastRef.current.error(`${tRef.current('config.updateToastStartFailed')}${errMsg}`);
        void fetchUpdateStatus(false);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : String(err);
      toastRef.current.error(`${tRef.current('config.updateToastStartFailed')}${msg}`);
    } finally {
      if (!controller.signal.aborted) {
        setUpdateStarting(false);
      }
    }
  }, [adminKey, fetchUpdateStatus, startHealthPolling]);

  useEffect(() => {
    if (!isOpen) {
      cleanupUpdateLifecycle();
      setUpdateLoading(false);
      setUpdateStarting(false);
      setRestartPhase('idle');
      setRestartElapsedSec(0);
    }
  }, [isOpen, cleanupUpdateLifecycle]);

  useEffect(() => {
    return () => {
      cleanupUpdateLifecycle();
    };
  }, [cleanupUpdateLifecycle]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'general') return;
    if (restartPhaseRef.current !== 'idle') return;
    void fetchUpdateStatus(false);
  }, [isOpen, activeTab, fetchUpdateStatus]);

  useEffect(() => {
    if (!isOpen || !updateStatus?.updating || restartPhase !== 'idle') return;

    let cancelled = false;
    const pollController = new AbortController();
    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};

    const pollOnce = async () => {
      if (cancelled) return;
      try {
        const res = await fetch('/api/admin/update', {
          headers,
          signal: pollController.signal,
        });
        if (cancelled || pollController.signal.aborted) return;

        if (!res.ok) {
          startHealthPolling();
          return;
        }

        const data = (await res.json()) as UpdateStatus;
        if (cancelled || pollController.signal.aborted) return;

        setUpdateStatus(data);

        if (data.progress?.stage === 'restarting') {
          startHealthPolling();
          return;
        }

        if (!data.updating) {
          if (data.progress?.stage === 'failed' || data.error) {
            if (data.error) {
              toastRef.current.error(`${tRef.current('config.updateErrorPrefix')}${data.error}`);
            }
          } else {
            startHealthPolling();
          }
          return;
        }

        updatePollTimerRef.current = setTimeout(() => {
          void pollOnce();
        }, 800);
      } catch (err: unknown) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        startHealthPolling();
      }
    };

    updatePollTimerRef.current = setTimeout(() => {
      void pollOnce();
    }, 800);

    return () => {
      cancelled = true;
      pollController.abort();
      if (updatePollTimerRef.current !== null) {
        clearTimeout(updatePollTimerRef.current);
        updatePollTimerRef.current = null;
      }
    };
  }, [isOpen, updateStatus?.updating, restartPhase, adminKey, startHealthPolling]);

  useEffect(() => {
    if (!isOpen) return;
    fetchConfig();
  }, [isOpen, adminKey]);

  const [confirmAction, setConfirmAction] = useState<'reset' | 'revert' | 'close' | 'update' | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen]);

  const currentEntries = effortMappingEntries[editingEffortTab] || [];

  const updateCurrentEntriesAndRaw = (newEntries: MappingEntry[]) => {
    const rawObj = serializeEntriesToMappingsObject(newEntries);
    const rawStr = JSON.stringify(rawObj, null, 2);
    setEffortMappingEntries((prev) => ({
      ...prev,
      [editingEffortTab]: newEntries,
    }));
    setEffortMappingsRaw((prev) => ({
      ...prev,
      [editingEffortTab]: rawStr,
    }));
  };

  const handleAddMapping = () => {
    const newEntries: MappingEntry[] = [
      ...currentEntries,
      { id: Math.random().toString(36).substring(2, 9), source: '', target: '', strategy: '' },
    ];
    updateCurrentEntriesAndRaw(newEntries);
  };

  const handleRemoveMapping = (id: string) => {
    const newEntries = currentEntries.filter((e) => e.id !== id);
    updateCurrentEntriesAndRaw(newEntries);
  };

  const handleEntryChange = (
    id: string,
    field: 'source' | 'target' | 'strategy',
    value: string
  ) => {
    const newEntries = currentEntries.map((e) => (e.id === id ? { ...e, [field]: value } : e));
    updateCurrentEntriesAndRaw(newEntries);
  };

  const handleToggleEffort = (id: string, target: string, level: MappingEffortLevel) => {
    const newTarget = toggleTargetEffortSuffix(target, level);
    handleEntryChange(id, 'target', newTarget);
  };

  const handleRawJsonChange = (val: string) => {
    setEffortMappingsRaw((prev) => ({
      ...prev,
      [editingEffortTab]: val,
    }));
    try {
      const parsed = JSON.parse(val);
      if (typeof parsed === 'object' && parsed !== null) {
        const entries = parseMappingsObjectToEntries(parsed);
        setEffortMappingEntries((prev) => ({
          ...prev,
          [editingEffortTab]: entries,
        }));
      }
    } catch {
      // Ignore JSON parse error while user is typing
    }
  };

  const handleCopyFromEffort = (sourceLevel: EffortLevel) => {
    const srcRaw = effortMappingsRaw[sourceLevel] || '{}';
    try {
      const parsed = JSON.parse(srcRaw);
      const clonedEntries = parseMappingsObjectToEntries(parsed);
      const clonedRaw = JSON.stringify(parsed, null, 2);
      setEffortMappingEntries((prev) => ({
        ...prev,
        [editingEffortTab]: clonedEntries,
      }));
      setEffortMappingsRaw((prev) => ({
        ...prev,
        [editingEffortTab]: clonedRaw,
      }));
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      toast.error(
        `${t('effort.invalidJsonInLevel', { level: sourceLevel.toUpperCase() })}${errMsg}`
      );
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    const parsedEffortMappings: Record<EffortLevel, any> = {
      low: {},
      medium: {},
      high: {},
    };

    for (const lvl of ['low', 'medium', 'high'] as EffortLevel[]) {
      try {
        parsedEffortMappings[lvl] = JSON.parse(effortMappingsRaw[lvl] || '{}');
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        toast.error(`${t('effort.invalidJsonInLevel', { level: lvl.toUpperCase() })}${errMsg}`);
        setEditingEffortTab(lvl);
        return;
      }
    }

    setSaving(true);

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(adminKey ? { 'x-admin-key': adminKey } : {}),
    };

    const normalizedServers: UpstreamServerConfig[] = upstreamServers.map((s, idx) => {
      const mergedKeys = appendServerApiKeys(s.apiKeys, serverKeyInputs[idx] || '');

      return {
        url: s.url.trim().replace(/\/+$/, ''),
        weight: clampServerWeight(s.weight, 1),
        enabled: s.enabled !== false,
        type: s.type || 'direct',
        ...(s.name?.trim() ? { name: s.name.trim() } : {}),
        ...(mergedKeys.length > 0 ? { apiKeys: mergedKeys } : {}),
      };
    });

    try {
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          stripSystemFingerprints,
          stripGeminiLabels,
          ignoredTools,
          customSystemInstruction,
          upstreamServers: normalizedServers,
          upstreamTimeoutMs,
          logLevel,
          logRetentionDays,
          enableTransactionLogs: Boolean(enableTransactionLogs),
          countTokensModel,
          timeZone,
          playgroundModels,
          geminiModelsThinkingTiersOnly,
          effortLevel: activeEffortLevel,
          effortModelMappings: parsedEffortMappings,
          modelMappings: parsedEffortMappings[activeEffortLevel],
        }),
      });

      if (res.ok) {
        toast.success(t('config.toastSaved'));
        setUpstreamServers(normalizedServers);
        setServerKeyInputs({});
        initialConfigRef.current = {
          stripSystemFingerprints,
          stripGeminiLabels,
          ignoredTools: [...ignoredTools],
          customSystemInstruction,
          upstreamServers: JSON.parse(JSON.stringify(normalizedServers)),
          serverKeyInputs: {},
          upstreamTimeoutMs,
          logLevel,
          logRetentionDays,
          enableTransactionLogs: Boolean(enableTransactionLogs),
          countTokensModel,
          timeZone,
          playgroundModels: [...playgroundModels],
          geminiModelsThinkingTiersOnly,
          effortLevel: activeEffortLevel,
          effortMappingsRaw: { ...effortMappingsRaw },
        };
        setSnapshotRevision((prev) => prev + 1);
        if (onSaved) onSaved();
      } else {
        toast.error(t('config.alertSaveFail'));
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      toast.error(`${t('config.alertSaveError')}${errMsg}`);
    } finally {
      setSaving(false);
    }
  };

  const executeResetToEnv = async () => {
    setSaving(true);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(adminKey ? { 'x-admin-key': adminKey } : {}),
    };
    try {
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({ resetToEnv: true }),
      });
      if (res.ok) {
        toast.success(t('config.toastReset'));
        if (onSaved) onSaved();
        fetchConfig();
      } else {
        toast.error(t('config.alertResetFail'));
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      toast.error(`${t('config.alertResetError')}${errMsg}`);
    } finally {
      setSaving(false);
    }
  };

  const handleResetToEnv = () => {
    setConfirmAction('reset');
  };

  const executeRevertChanges = () => {
    const snap = initialConfigRef.current;
    if (!snap) return;
    setStripSystemFingerprints(snap.stripSystemFingerprints);
    setStripGeminiLabels(snap.stripGeminiLabels !== false);
    setIgnoredTools([...snap.ignoredTools]);
    setCustomSystemInstruction(snap.customSystemInstruction);
    setUpstreamServers(JSON.parse(JSON.stringify(snap.upstreamServers)));
    setServerKeyInputs({ ...snap.serverKeyInputs });
    setUpstreamTimeoutMs(snap.upstreamTimeoutMs);
    setLogLevel(snap.logLevel);
    setLogRetentionDays(snap.logRetentionDays);
    setEnableTransactionLogs(snap.enableTransactionLogs !== false);
    setCountTokensModel(snap.countTokensModel);
    setTimeZone(snap.timeZone || 'Asia/Shanghai');
    setPlaygroundModels([...(snap.playgroundModels || DEFAULT_PLAYGROUND_MODELS)]);
    setGeminiModelsThinkingTiersOnly(snap.geminiModelsThinkingTiersOnly !== false);
    setPlaygroundModelInput('');
    setActiveEffortLevel(snap.effortLevel);
    setEditingEffortTab(snap.effortLevel);
    setEffortMappingsRaw({ ...snap.effortMappingsRaw });
    const revertedEntries: Record<EffortLevel, MappingEntry[]> = {
      low: [],
      medium: [],
      high: [],
    };
    for (const el of ['low', 'medium', 'high'] as EffortLevel[]) {
      try {
        const parsed = JSON.parse(snap.effortMappingsRaw[el]);
        revertedEntries[el] = parseMappingsObjectToEntries(parsed);
      } catch {
        revertedEntries[el] = [];
      }
    }
    setEffortMappingEntries(revertedEntries);
  };

  const handleRevertChanges = () => {
    if (!initialConfigRef.current) return;
    setConfirmAction('revert');
  };

  const { isDirty, dirtyCount, tabDirtyMap } = useMemo(() => {
    const snap = initialConfigRef.current;
    if (!snap) {
      return {
        isDirty: false,
        dirtyCount: 0,
        tabDirtyMap: {
          upstream: false,
          mappings: false,
          instructions: false,
          general: false,
        },
      };
    }

    let count = 0;
    const dirtyTabs: Record<ConfigTabId, boolean> = {
      upstream: false,
      mappings: false,
      instructions: false,
      general: false,
    };

    let generalDirty = false;
    if (logLevel !== snap.logLevel) {
      count++;
      generalDirty = true;
    }
    if (logRetentionDays !== snap.logRetentionDays) {
      count++;
      generalDirty = true;
    }
    if (enableTransactionLogs !== snap.enableTransactionLogs) {
      count++;
      generalDirty = true;
    }
    if (timeZone !== snap.timeZone) {
      count++;
      generalDirty = true;
    }
    if (JSON.stringify(playgroundModels) !== JSON.stringify(snap.playgroundModels)) {
      count++;
      generalDirty = true;
    }
    if (geminiModelsThinkingTiersOnly !== snap.geminiModelsThinkingTiersOnly) {
      count++;
      generalDirty = true;
    }
    dirtyTabs.general = generalDirty;

    let upstreamDirty = false;
    const hasPendingKeyDraft = Object.values(serverKeyInputs).some((v) => Boolean(v && v.trim()));
    const serversChanged =
      hasPendingKeyDraft ||
      JSON.stringify(upstreamServers) !== JSON.stringify(snap.upstreamServers);
    if (serversChanged) {
      count++;
      upstreamDirty = true;
    }
    if (countTokensModel !== snap.countTokensModel) {
      count++;
      upstreamDirty = true;
    }
    if (upstreamTimeoutMs !== snap.upstreamTimeoutMs) {
      count++;
      upstreamDirty = true;
    }
    dirtyTabs.upstream = upstreamDirty;

    let instructionsDirty = false;
    if (stripSystemFingerprints !== snap.stripSystemFingerprints) {
      count++;
      instructionsDirty = true;
    }
    if (stripGeminiLabels !== snap.stripGeminiLabels) {
      count++;
      instructionsDirty = true;
    }
    if (JSON.stringify(ignoredTools) !== JSON.stringify(snap.ignoredTools)) {
      count++;
      instructionsDirty = true;
    }
    if (customSystemInstruction !== snap.customSystemInstruction) {
      count++;
      instructionsDirty = true;
    }
    dirtyTabs.instructions = instructionsDirty;

    let mappingsDirty = false;
    if (activeEffortLevel !== snap.effortLevel) {
      count++;
      mappingsDirty = true;
    }
    for (const lvl of ['low', 'medium', 'high'] as EffortLevel[]) {
      if ((effortMappingsRaw[lvl] || '').trim() !== (snap.effortMappingsRaw[lvl] || '').trim()) {
        count++;
        mappingsDirty = true;
      }
    }
    dirtyTabs.mappings = mappingsDirty;

    return {
      isDirty: count > 0,
      dirtyCount: count,
      tabDirtyMap: dirtyTabs,
    };
  }, [
    logLevel,
    logRetentionDays,
    enableTransactionLogs,
    timeZone,
    playgroundModels,
    geminiModelsThinkingTiersOnly,
    countTokensModel,
    upstreamTimeoutMs,
    upstreamServers,
    serverKeyInputs,
    stripSystemFingerprints,
    stripGeminiLabels,
    ignoredTools,
    customSystemInstruction,
    activeEffortLevel,
    effortMappingsRaw,
    snapshotRevision,
  ]);

  const toggleServerExpand = (idx: number) => {
    setExpandedServers((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const toggleServerKeyVisibility = (idx: number) => {
    setRevealedServerKeys((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const handleUpdateServerWeight = (idx: number, nextWeight: unknown) => {
    setUpstreamServers((prev) => {
      const updated = [...prev];
      if (!updated[idx]) return prev;
      const clamped = clampServerWeight(nextWeight, 1);
      updated[idx] = { ...updated[idx], weight: clamped };
      return updated;
    });
  };

  const handleAddServerKeys = (idx: number, rawOverride?: string) => {
    const raw = rawOverride !== undefined ? rawOverride : serverKeyInputs[idx] || '';
    if (!raw.trim()) return;
    setUpstreamServers((prev) => {
      const updated = [...prev];
      if (!updated[idx]) return prev;
      const nextKeys = appendServerApiKeys(updated[idx].apiKeys, raw);
      updated[idx] = {
        ...updated[idx],
        apiKeys: nextKeys.length > 0 ? nextKeys : undefined,
      };
      return updated;
    });
    setServerKeyInputs((prev) => ({
      ...prev,
      [idx]: '',
    }));
  };

  const handleRemoveServerKey = (serverIdx: number, keyIdx: number) => {
    setUpstreamServers((prev) => {
      const updated = [...prev];
      if (!updated[serverIdx]) return prev;
      const nextKeys = removeServerApiKeyAtIndex(updated[serverIdx].apiKeys, keyIdx);
      updated[serverIdx] = {
        ...updated[serverIdx],
        apiKeys: nextKeys.length > 0 ? nextKeys : undefined,
      };
      return updated;
    });
  };

  const handleClearServerKeys = (idx: number) => {
    setUpstreamServers((prev) => {
      const updated = [...prev];
      if (!updated[idx]) return prev;
      updated[idx] = {
        ...updated[idx],
        apiKeys: undefined,
      };
      return updated;
    });
    setServerKeyInputs((prev) => ({
      ...prev,
      [idx]: '',
    }));
  };

  const handleCopyServerKey = (serverIdx: number, keyIdx: number, keyText: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(keyText).catch(() => {});
    }
    const badgeKey = `${serverIdx}-${keyIdx}`;
    setCopiedKeyBadge(badgeKey);
    setTimeout(() => {
      setCopiedKeyBadge((prev) => (prev === badgeKey ? null : prev));
    }, 1500);
  };

  const handleExpandAllServers = () => {
    const all: Record<number, boolean> = {};
    upstreamServers.forEach((_, idx) => {
      all[idx] = true;
    });
    setExpandedServers(all);
  };

  const handleCollapseAllServers = () => {
    setExpandedServers({});
  };

  const handleAddServer = () => {
    const newIndex = upstreamServers.length;
    const updated: UpstreamServerConfig[] = [
      ...upstreamServers,
      {
        url: 'https://generativelanguage.googleapis.com',
        weight: 1,
        enabled: true,
        name: '',
        type: 'direct',
      },
    ];
    setUpstreamServers(updated);
    setExpandedServers((prev) => ({ ...prev, [newIndex]: true }));
  };

  const handleDeleteServer = (idx: number) => {
    if (upstreamServers.length <= 1) return;
    const updated = upstreamServers.filter((_, i) => i !== idx);
    setUpstreamServers(updated);
    setServerKeyInputs((prev) => reindexRecordAfterRemove(prev, idx));
    setExpandedServers((prev) => reindexRecordAfterRemove(prev, idx));
    setRevealedServerKeys((prev) => reindexRecordAfterRemove(prev, idx));
  };

  const filteredMappingEntries = useMemo(() => {
    const q = mappingSearchQuery.trim().toLowerCase();
    if (!q) return currentEntries;
    return currentEntries.filter(
      (e) => e.source.toLowerCase().includes(q) || e.target.toLowerCase().includes(q)
    );
  }, [currentEntries, mappingSearchQuery]);

  const handleCloseModal = useCallback(() => {
    if (isDirty) {
      setConfirmAction('close');
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  useEffect(() => {
    if (onRegisterCloseHandler) {
      onRegisterCloseHandler(handleCloseModal);
    }
  }, [onRegisterCloseHandler, handleCloseModal]);

  useEffect(() => {
    if (!isOpen || confirmAction !== null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        handleCloseModal();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, confirmAction, handleCloseModal, handleSave]);

  if (!isOpen) return null;

  const TABS = [
    {
      id: 'upstream' as ConfigTabId,
      label: t('config.tabUpstream'),
      shortLabel: t('config.tabUpstreamShort', '节点'),
      desc: t('config.tabUpstreamDesc', '上游网关池、流量权重与超时策略'),
      icon: Globe,
    },
    {
      id: 'mappings' as ConfigTabId,
      label: t('config.tabMappings'),
      shortLabel: t('config.tabMappingsShort', '路由'),
      desc: t('config.tabMappingsDesc', '思考档位切换与模型重定向规则'),
      icon: ArrowRightLeft,
    },
    {
      id: 'instructions' as ConfigTabId,
      label: t('config.tabInstructions'),
      shortLabel: t('config.tabInstructionsShort', '协议'),
      desc: t('config.tabInstructionsDesc', '指纹脱敏、工具拦截与系统指令注入'),
      icon: FileCode,
    },
    {
      id: 'general' as ConfigTabId,
      label: t('config.tabGeneral'),
      shortLabel: t('config.tabGeneralShort', '系统'),
      desc: t('config.tabGeneralDesc', '审计日志、时区、预设模型与重置'),
      icon: Sliders,
    },
  ];

  const currentTabObj = TABS.find((tab) => tab.id === activeTab) || TABS[0];
  const CurrentTabIcon = currentTabObj.icon;

  const modalContent = (
    <div className="fixed inset-x-0 top-12 ui-mobile-below-header-md bottom-0 z-40 bg-[var(--bg-canvas)] md:inset-0 md:z-50 md:backdrop-blur-xl md:bg-zinc-950/35 md:dark:bg-black/60 overflow-hidden overscroll-none flex items-stretch md:items-center justify-center p-0 md:p-4 animate-in fade-in duration-200 font-sans">
      <div
        role="dialog"
        aria-modal="true"
        className="relative bg-[var(--bg-surface)] md:ui-card ui-modal-shell rounded-none md:rounded-2xl w-full max-w-5xl overflow-hidden flex flex-col h-full md:h-[86dvh] md:max-h-[880px]"
      >
        {/* Mobile Drag Handle Pill */}
        <div className="w-10 h-1 bg-black/20 dark:bg-white/20 rounded-full mx-auto my-1.5 hidden shrink-0" />

        {/* Header (Desktop only) */}
        <div className="hidden md:flex items-center justify-between px-3.5 sm:px-6 py-3 sm:py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl ui-badge-accent flex items-center justify-center font-bold shrink-0">
              <Settings className="w-4 h-4 text-[var(--accent-text)]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center space-x-2 truncate">
                <span>{t('config.modalTitle')}</span>
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                {t('config.modalSub')}
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-1.5 sm:space-x-1 shrink-0">
            <a
              href="https://github.com/Tonyogo/app-hub"
              target="_blank"
              rel="noopener noreferrer"
              title={t('nav.github', 'GitHub Repository')}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1.5 rounded-xl hover:bg-[var(--bg-surface-hover)] transition-colors shrink-0 flex items-center"
            >
              <Github className="w-4 h-4" />
            </a>
            <button
              onClick={handleCloseModal}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1.5 rounded-xl hover:bg-[var(--bg-surface-hover)] transition-colors shrink-0 cursor-pointer"
              title="ESC"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Linear Styled Tab Bar */}
        <div role="tablist" className="ui-tab-underline-bar md:hidden px-3 gap-4 shrink-0 w-full">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const hasTabDirty = tabDirtyMap[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleTabChange(tab.id)}
                className={`ui-tab-underline ${isActive ? 'ui-tab-underline-active' : ''}`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'}`}
                />
                <span className="text-xs">{tab.shortLabel}</span>
                {hasTabDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Modal Body / Dual Column Workbench Layout */}
        {loading ? (
          <div className="p-16 text-center text-[var(--text-muted)] text-xs flex flex-col items-center justify-center space-y-3 flex-1">
            <RefreshCw className="w-6 h-6 animate-spin text-[var(--accent-text)]" />
            <span>{t('config.loading')}</span>
          </div>
        ) : loadError ? (
          <div className="p-12 text-center flex flex-col items-center justify-center space-y-4 flex-1">
            <div className="w-11 h-11 rounded-2xl ui-badge-danger flex items-center justify-center">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1 max-w-sm">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {t('config.loadErrorTitle', '加载系统配置失败')}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {t('config.loadErrorDesc', '无法获取最新配置，可能是服务正在重启或网络异常。')}
              </p>
              <p className="text-[11px] font-mono text-[var(--text-muted)] bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 break-all">
                {loadError}
              </p>
            </div>
            <button
              type="button"
              onClick={fetchConfig}
              className="ui-btn-primary px-4 py-2 text-xs flex items-center space-x-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t('nav.retryLoad', '重试')}</span>
            </button>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
            {/* Desktop Vertical Sidebar Navigation */}
            <aside className="hidden md:flex flex-col w-60 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shrink-0 select-none p-3 justify-between">
              <div className="space-y-1">
                {TABS.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  const hasTabDirty = tabDirtyMap[tab.id];
                  const badgeText =
                    tab.id === 'upstream'
                      ? t('config.nodesBadge', '{count} 节点').replace(
                          '{count}',
                          String(upstreamServers.length)
                        )
                      : tab.id === 'mappings'
                        ? t('config.rulesBadge', '{count} 规则').replace(
                            '{count}',
                            String(effortMappingEntries[activeEffortLevel]?.length || 0)
                          )
                        : null;

                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleTabChange(tab.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-xl transition-all flex items-start space-x-2.5 group relative overflow-hidden cursor-pointer ${
                        isActive
                          ? 'bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--accent-text)] font-semibold shadow-2xs'
                          : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                      }`}
                    >
                      {isActive && <span aria-hidden="true" className="ui-row-indicator" />}
                      <div
                        className={`mt-0.5 p-1.5 rounded-lg shrink-0 transition-colors ${
                          isActive
                            ? 'ui-badge-accent shadow-xs'
                            : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs truncate">{tab.label}</span>
                          <div className="flex items-center space-x-1 shrink-0">
                            {hasTabDirty && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 animate-pulse"
                                title="Unsaved changes"
                              />
                            )}
                            {badgeText && (
                              <span
                                className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md ${
                                  isActive ? 'ui-badge-accent' : 'ui-badge-neutral'
                                }`}
                              >
                                {badgeText}
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-[10px] text-[var(--text-secondary)] opacity-75 truncate mt-0.5">
                          {tab.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Sidebar Footer Info */}
              <div className="pt-3 border-t border-[var(--border-subtle)] px-1">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span className="font-mono text-[10px]">App Hub</span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono ui-badge-success">
                    Edge Native
                  </span>
                </div>
              </div>
            </aside>

            {/* Main Config Form Area */}
            <form onSubmit={handleSave} className="flex flex-col flex-1 min-w-0 overflow-hidden">
              <div className="p-3.5 sm:p-6 overflow-y-auto overscroll-contain flex-1 space-y-4 sm:space-y-5">
                {/* Desktop Tab Header Banner */}
                <div className="hidden sm:flex items-center justify-between pb-3.5 mb-1 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center space-x-2.5">
                    <div className="p-1.5 rounded-lg ui-badge-accent">
                      <CurrentTabIcon className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        {currentTabObj.label}
                      </h3>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {currentTabObj.desc}
                      </p>
                    </div>
                  </div>
                  {activeTab === 'upstream' && (
                    <span className="text-[11px] font-mono text-[var(--text-secondary)] bg-[var(--bg-surface)] px-2 py-0.5 rounded border border-[var(--border-subtle)]">
                      {t('config.nodesBadge', '{count} 节点').replace(
                        '{count}',
                        String(upstreamServers.length)
                      )}
                    </span>
                  )}
                  {activeTab === 'mappings' && (
                    <span className="text-[11px] font-mono text-[var(--text-secondary)] bg-[var(--bg-surface)] px-2 py-0.5 rounded border border-[var(--border-subtle)]">
                      {t('config.rulesBadge', '{count} 规则').replace(
                        '{count}',
                        String((effortMappingEntries[editingEffortTab] || []).length)
                      )}
                    </span>
                  )}
                </div>

                {/* ========================================================
                    TAB 1: UPSTREAM (节点与连接)
                    ======================================================== */}
                {activeTab === 'upstream' && (
                  <div className="space-y-4 animate-in fade-in duration-150">
                    {/* Section 1: Upstream Gateway Nodes */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <label className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.upstreamServersTitle', '上游服务节点')}
                          </label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <button
                            type="button"
                            onClick={handleExpandAllServers}
                            className="text-[10px] font-mono text-[var(--accent-text)] hover:opacity-80 transition-opacity flex items-center space-x-1 cursor-pointer whitespace-nowrap"
                          >
                            <span>{t('config.expandAll', '全部展开')}</span>
                          </button>
                          <span className="text-[var(--text-muted)]">|</span>
                          <button
                            type="button"
                            onClick={handleCollapseAllServers}
                            className="text-[10px] font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center space-x-1 cursor-pointer whitespace-nowrap"
                          >
                            <span>{t('config.collapseAll', '全部折叠')}</span>
                          </button>
                          <span className="text-[var(--text-muted)]">|</span>
                          <button
                            type="button"
                            onClick={handleOfficialDefault}
                            className="text-[10px] font-mono text-sky-700 dark:text-sky-400 hover:opacity-80 transition-opacity flex items-center space-x-1 flex-shrink-0 cursor-pointer whitespace-nowrap"
                          >
                            <Zap className="w-2.5 h-2.5" />
                            <span>{t('config.useOfficialDefault', '填入官方默认')}</span>
                          </button>
                        </div>
                      </div>

                      {/* Traffic Split Preview Bar */}
                      {shouldShowTrafficSplitPreview(upstreamServers) && (
                        <div className="space-y-2 p-3 rounded-lg bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)]">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-[var(--text-primary)] flex items-center space-x-1.5">
                              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                              <span>{t('config.trafficSplitPreview', '实时流量分配预览')}</span>
                            </span>
                            <span className="text-[11px] text-[var(--text-secondary)] font-mono">
                              {activeTotalWeight > 0
                                ? `Total Weight: ${activeTotalWeight}`
                                : t('config.nodeDisabled', '已禁用')}
                            </span>
                          </div>

                          <div className="h-2.5 w-full bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden flex border border-[var(--border-subtle)]">
                            {upstreamServers.map((server, idx) => {
                              const pct = getEffectivePercent(server);
                              if (!server.enabled || pct <= 0) return null;
                              const color = SPLIT_COLORS[idx % SPLIT_COLORS.length];
                              const displayName = resolveServerDisplayName(
                                server,
                                idx,
                                t('config.nodeFallbackPrefix', '节点')
                              );
                              return (
                                <div
                                  key={idx}
                                  style={{ width: `${pct}%` }}
                                  className={`${color} h-full transition-all duration-300 relative group`}
                                  title={`${displayName}: ${pct}%`}
                                />
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap gap-2 pt-1">
                            {upstreamServers.map((server, idx) => {
                              const pct = getEffectivePercent(server);
                              const color = SPLIT_COLORS[idx % SPLIT_COLORS.length];
                              const displayName = resolveServerDisplayName(
                                server,
                                idx,
                                t('config.nodeFallbackPrefix', '节点')
                              );
                              return (
                                <div
                                  key={idx}
                                  className="flex items-center space-x-1.5 text-[11px] text-[var(--text-secondary)]"
                                >
                                  <span
                                    className={`w-2 h-2 rounded-full ${server.enabled ? color : 'bg-zinc-400 dark:bg-zinc-600'}`}
                                  />
                                  <span className="font-medium truncate max-w-[140px] text-[var(--text-primary)]">
                                    {displayName}
                                  </span>
                                  <span
                                    className={`font-mono ${server.enabled ? 'text-sky-700 dark:text-sky-400' : 'text-[var(--text-muted)]'}`}
                                  >
                                    {pct}%
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Gateway Nodes List */}
                      <div className="space-y-2.5">
                        {upstreamServers.map((server, idx) => {
                          const pct = getEffectivePercent(server);
                          const color = SPLIT_COLORS[idx % SPLIT_COLORS.length];
                          const borderColor = SPLIT_BORDER_COLORS[idx % SPLIT_BORDER_COLORS.length];
                          const isExpanded = Boolean(expandedServers[idx]);
                          const isRevealed = Boolean(revealedServerKeys[idx]);
                          const compactHost = getCompactHost(server.url);
                          const displayName = resolveServerDisplayName(
                            server,
                            idx,
                            t('config.nodeFallbackPrefix', '节点')
                          );
                          const currentKeys = Array.isArray(server.apiKeys) ? server.apiKeys : [];
                          const currentKeyCount = currentKeys.length;
                          const hasCustomName = Boolean(server.name?.trim());

                          return (
                            <div
                              key={idx}
                              className={`relative p-3 rounded-xl border border-l-4 transition-all ${
                                server.enabled
                                  ? `bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-hover)] ${borderColor}`
                                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] opacity-60 border-l-zinc-400 dark:border-l-zinc-600'
                              }`}
                            >
                              <div
                                onClick={() => toggleServerExpand(idx)}
                                className={`cursor-pointer select-none ${isExpanded ? 'pb-2.5 mb-2.5 border-b border-[var(--border-subtle)]' : ''}`}
                              >
                                {/* Collapsed Node Row */}
                                <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-2">
                                  {/* Order 1: Node Identity (Left on Mobile Row 1 & Desktop) */}
                                  <div className="order-1 flex items-center space-x-1.5 sm:space-x-2 min-w-0 flex-1">
                                    <span className="text-[10px] font-mono font-bold text-[var(--text-secondary)] bg-[var(--bg-surface)] dark:bg-white/[0.06] px-1.5 py-0.5 rounded border border-[var(--border-subtle)] shrink-0">
                                      #{idx + 1}
                                    </span>
                                    <span
                                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${server.enabled ? color : 'bg-zinc-400 dark:bg-zinc-600'}`}
                                    />
                                    <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] truncate">
                                      {displayName}
                                    </span>
                                    {hasCustomName && compactHost && (
                                      <span
                                        className="font-mono text-[11px] text-[var(--text-secondary)] truncate hidden lg:inline max-w-[160px]"
                                        title={server.url}
                                      >
                                        {compactHost}
                                      </span>
                                    )}
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                                        server.type === 'proxy'
                                          ? 'bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30'
                                          : 'ui-badge-accent'
                                      }`}
                                    >
                                      {server.type === 'proxy'
                                        ? t('config.modeProxyShort', '代理')
                                        : t('config.modeDirectShort', '直连')}
                                    </span>
                                    {currentKeyCount > 0 && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono ui-badge-success shrink-0 hidden sm:inline">
                                        Key ×{currentKeyCount}
                                      </span>
                                    )}
                                  </div>

                                  {/* Order 2 on Mobile (Right of Row 1), Order 3 on Desktop: Switch + Delete + Chevron */}
                                  <div
                                    className="order-2 sm:order-3 flex items-center space-x-1.5 sm:space-x-2 shrink-0"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={server.enabled}
                                      aria-label={
                                        server.enabled
                                          ? t('config.nodeEnabled', '已启用')
                                          : t('config.nodeDisabled', '已禁用')
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const updated = [...upstreamServers];
                                        const isEnabled = server.enabled !== false;
                                        updated[idx] = { ...updated[idx], enabled: !isEnabled };
                                        setUpstreamServers(updated);
                                      }}
                                      className="flex items-center space-x-1.5 cursor-pointer group focus:outline-none p-1 -m-1 sm:p-0 sm:m-0"
                                      title={
                                        server.enabled
                                          ? t('config.nodeEnabled', '已启用')
                                          : t('config.nodeDisabled', '已禁用')
                                      }
                                    >
                                      <div
                                        className={`w-7 h-4 rounded-full transition-colors relative ${server.enabled ? 'bg-[var(--accent-fill)]' : 'bg-zinc-300 dark:bg-zinc-700'}`}
                                      >
                                        <div
                                          className={`w-3 h-3 rounded-full bg-white absolute top-0.5 transition-transform ${server.enabled ? 'translate-x-3.5' : 'translate-x-0.5'}`}
                                        />
                                      </div>
                                      <span className="hidden sm:inline text-[11px] text-[var(--text-secondary)]">
                                        {server.enabled
                                          ? t('config.nodeEnabled', '已启用')
                                          : t('config.nodeDisabled', '已禁用')}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      disabled={upstreamServers.length <= 1}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteServer(idx);
                                      }}
                                      className={`p-1 text-[var(--text-secondary)] hover:text-rose-700 dark:hover:text-rose-400 transition-colors ${
                                        upstreamServers.length <= 1
                                          ? 'opacity-30 cursor-not-allowed'
                                          : 'cursor-pointer'
                                      }`}
                                      title={
                                        upstreamServers.length <= 1
                                          ? t(
                                              'config.atLeastOneServer',
                                              '至少需要保留一个上游网关节点'
                                            )
                                          : 'Delete'
                                      }
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>

                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleServerExpand(idx);
                                      }}
                                      className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                      title={
                                        isExpanded
                                          ? t('config.collapseAll', '折叠')
                                          : t('config.expandAll', '展开')
                                      }
                                    >
                                      <ChevronDown
                                        className={`w-3.5 h-3.5 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
                                      />
                                    </button>
                                  </div>

                                  {/* Order 3 on Mobile (Full-Width Row 2), Order 2 on Desktop: Mobile Badges + Weight Stepper + Share Pill */}
                                  <div
                                    className="order-3 sm:order-2 w-full basis-full sm:w-auto sm:basis-auto flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t border-[var(--border-subtle)] sm:border-t-0 shrink-0"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {/* Mobile-only summary badges on left of Row 2 */}
                                    <div className="flex items-center space-x-1.5 sm:hidden min-w-0 overflow-hidden">
                                      {currentKeyCount > 0 && (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono ui-badge-success shrink-0">
                                          Key ×{currentKeyCount}
                                        </span>
                                      )}
                                      {currentKeyCount === 0 && (
                                        <span className="text-[10px] font-mono text-[var(--text-secondary)] truncate">
                                          {hasCustomName && compactHost
                                            ? compactHost
                                            : t('config.nodeWeight', '权重')}
                                        </span>
                                      )}
                                    </div>

                                    {/* Weight Stepper + Effective Share Pill */}
                                    <div className="flex items-center space-x-1.5 shrink-0 ml-auto sm:ml-0">
                                      <div className="inline-flex items-center h-6 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 space-x-0.5 shadow-xs">
                                        <span className="text-[10px] text-[var(--text-secondary)] px-1 select-none">
                                          {t('config.nodeWeight', '权重')}
                                        </span>
                                        <button
                                          type="button"
                                          data-testid={`server-weight-dec-${idx}`}
                                          disabled={server.weight <= 1}
                                          onClick={() =>
                                            handleUpdateServerWeight(
                                              idx,
                                              (Number(server.weight) || 1) - 1
                                            )
                                          }
                                          title={t('config.weightDecrease', '减小权重')}
                                          className="w-5 h-5 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                        >
                                          <Minus className="w-2.5 h-2.5" />
                                        </button>
                                        <input
                                          type="number"
                                          min={1}
                                          max={1000}
                                          data-testid={`server-weight-input-${idx}`}
                                          value={server.weight}
                                          onChange={(e) =>
                                            handleUpdateServerWeight(idx, e.target.value)
                                          }
                                          className="w-9 sm:w-10 h-5 p-0 text-center text-[11px] leading-none font-mono font-semibold bg-transparent text-[var(--text-primary)] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                        />
                                        <button
                                          type="button"
                                          data-testid={`server-weight-inc-${idx}`}
                                          disabled={server.weight >= 1000}
                                          onClick={() =>
                                            handleUpdateServerWeight(
                                              idx,
                                              (Number(server.weight) || 1) + 1
                                            )
                                          }
                                          title={t('config.weightIncrease', '增加权重')}
                                          className="w-5 h-5 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                        >
                                          <Plus className="w-2.5 h-2.5" />
                                        </button>
                                      </div>

                                      <span
                                        className={`px-1.5 py-0.5 text-[10px] rounded font-mono font-medium shrink-0 ${
                                          server.enabled
                                            ? 'ui-badge-accent'
                                            : 'bg-[var(--bg-surface)] dark:bg-white/[0.06] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                                        }`}
                                      >
                                        {server.enabled
                                          ? `${pct}%`
                                          : t('config.nodeDisabled', '已禁用')}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* Flattened Expanded Node Body */}
                              {isExpanded && (
                                <div className="space-y-3 pt-1 animate-in fade-in duration-150">
                                  {/* Row 1: Node Name, URL, Server Type */}
                                  <div className="grid grid-cols-12 gap-2 sm:gap-2.5">
                                    <div className="col-span-12 sm:col-span-4 space-y-1">
                                      <label className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                                        {t('config.nodeName', '节点名称')}
                                      </label>
                                      <input
                                        type="text"
                                        value={server.name || ''}
                                        onChange={(e) => {
                                          const updated = [...upstreamServers];
                                          updated[idx] = {
                                            ...updated[idx],
                                            name: e.target.value,
                                          };
                                          setUpstreamServers(updated);
                                        }}
                                        placeholder="e.g. Gemini-Official"
                                        className="w-full ui-input py-1.5 px-2.5 text-xs text-[var(--text-primary)]"
                                      />
                                    </div>
                                    <div className="col-span-12 sm:col-span-5 space-y-1">
                                      <label className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                                        {t('config.nodeUrl', '接口地址 (URL)')}
                                      </label>
                                      <input
                                        type="text"
                                        value={server.url}
                                        onChange={(e) => {
                                          const updated = [...upstreamServers];
                                          updated[idx] = {
                                            ...updated[idx],
                                            url: e.target.value,
                                          };
                                          setUpstreamServers(updated);
                                        }}
                                        placeholder="https://generativelanguage.googleapis.com"
                                        className="w-full ui-input py-1.5 px-2.5 text-xs font-mono text-[var(--text-primary)]"
                                      />
                                    </div>
                                    <div className="col-span-12 sm:col-span-3 space-y-1">
                                      <label className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                                        {t('config.serverType', '服务器类型')}
                                      </label>
                                      <CustomSelect
                                        size="xs"
                                        value={server.type || 'direct'}
                                        onChange={(val) => {
                                          const updated = [...upstreamServers];
                                          updated[idx] = {
                                            ...updated[idx],
                                            type: (val as 'proxy' | 'direct') || 'direct',
                                          };
                                          setUpstreamServers(updated);
                                        }}
                                        options={[
                                          {
                                            value: 'direct',
                                            label: t(
                                              'config.serverTypeDirect',
                                              '直连模式 (Direct)'
                                            ),
                                          },
                                          {
                                            value: 'proxy',
                                            label: t('config.serverTypeProxy', '代理模式 (Proxy)'),
                                          },
                                        ]}
                                        ariaLabel={t('config.serverType', '服务器类型')}
                                      />
                                    </div>
                                  </div>

                                  {/* Row 2: API Keys Capsule Manager */}
                                  <div className="space-y-2 p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                      <div className="flex items-center space-x-2 min-w-0">
                                        <Key className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                                        <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                          {t(
                                            'config.serverApiKeys',
                                            'Gemini API Keys (直连密钥池)'
                                          )}
                                        </span>
                                        {currentKeyCount > 0 && (
                                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono ui-badge-success shrink-0">
                                            {t(
                                              'config.serverApiKeysHelp',
                                              '{count} 个密钥'
                                            ).replace('{count}', String(currentKeyCount))}
                                          </span>
                                        )}
                                      </div>

                                      {currentKeyCount > 0 && (
                                        <div className="flex items-center space-x-1.5 shrink-0 ml-auto">
                                          <button
                                            type="button"
                                            data-testid={`server-keys-toggle-visibility-${idx}`}
                                            onClick={() => toggleServerKeyVisibility(idx)}
                                            className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                                            title={
                                              isRevealed
                                                ? t('config.serverApiKeysHidePlain', '隐藏明文')
                                                : t('config.serverApiKeysShowPlain', '显示明文')
                                            }
                                          >
                                            {isRevealed ? (
                                              <EyeOff className="w-3 h-3" />
                                            ) : (
                                              <Eye className="w-3 h-3" />
                                            )}
                                            <span className="hidden sm:inline">
                                              {isRevealed
                                                ? t('config.serverApiKeysHidePlain', '隐藏明文')
                                                : t('config.serverApiKeysShowPlain', '显示明文')}
                                            </span>
                                          </button>

                                          <button
                                            type="button"
                                            data-testid={`server-keys-clear-${idx}`}
                                            onClick={() => handleClearServerKeys(idx)}
                                            className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[11px] font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                            title={t('config.serverApiKeysClearAll', '清空')}
                                          >
                                            <Trash2 className="w-3 h-3" />
                                            <span className="hidden sm:inline">
                                              {t('config.serverApiKeysClearAll', '清空')}
                                            </span>
                                          </button>
                                        </div>
                                      )}
                                    </div>

                                    {/* Add Key Input Bar */}
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        data-testid={`server-key-input-${idx}`}
                                        value={serverKeyInputs[idx] || ''}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setServerKeyInputs((prev) => ({
                                            ...prev,
                                            [idx]: val,
                                          }));
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleAddServerKeys(idx);
                                          }
                                        }}
                                        onPaste={(e) => {
                                          const pastedText = e.clipboardData?.getData('text');
                                          if (pastedText && /[\n,\s]/.test(pastedText)) {
                                            e.preventDefault();
                                            handleAddServerKeys(idx, pastedText);
                                          }
                                        }}
                                        placeholder={t(
                                          'config.serverApiKeysAddPlaceholder',
                                          '输入或粘贴 API Key（支持多行/逗号/空格批量粘贴），回车添加...'
                                        )}
                                        className="flex-1 min-w-0 ui-input py-1.5 px-2.5 text-xs font-mono text-[var(--text-primary)]"
                                      />
                                      <button
                                        type="button"
                                        data-testid={`server-key-add-btn-${idx}`}
                                        onClick={() => handleAddServerKeys(idx)}
                                        disabled={!Boolean((serverKeyInputs[idx] || '').trim())}
                                        className="inline-flex items-center space-x-1 px-3 py-1.5 ui-btn-primary text-xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>{t('config.serverApiKeysAddBtn', '添加')}</span>
                                      </button>
                                    </div>

                                    {/* Capsule List or Empty State */}
                                    {currentKeys.length > 0 ? (
                                      <div className="flex flex-wrap gap-1.5 pt-1 max-h-48 overflow-y-auto">
                                        {currentKeys.map((keyStr, kIdx) => {
                                          const isCopied = copiedKeyBadge === `${idx}-${kIdx}`;
                                          const displayedKey = isRevealed
                                            ? keyStr
                                            : maskServerApiKey(keyStr);

                                          return (
                                            <div
                                              key={`${idx}-${kIdx}-${keyStr.slice(-6)}`}
                                              className="inline-flex items-center space-x-1.5 px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-hover)] transition-colors text-xs font-mono shadow-xs group max-w-full min-w-0"
                                            >
                                              <span className="text-[10px] text-[var(--text-muted)] select-none shrink-0">
                                                #{kIdx + 1}
                                              </span>
                                              <span
                                                className="text-[var(--text-primary)] select-all truncate max-w-[170px] sm:max-w-[320px]"
                                                title={keyStr}
                                              >
                                                {displayedKey}
                                              </span>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleCopyServerKey(idx, kIdx, keyStr)
                                                }
                                                className="p-0.5 rounded text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer shrink-0"
                                                title={
                                                  isCopied
                                                    ? t('config.serverApiKeysCopied', '已复制')
                                                    : t('config.serverApiKeysCopy', '复制密钥')
                                                }
                                              >
                                                {isCopied ? (
                                                  <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                                                ) : (
                                                  <Copy className="w-3 h-3 opacity-60 group-hover:opacity-100" />
                                                )}
                                              </button>
                                              <button
                                                type="button"
                                                data-testid={`server-key-remove-${idx}-${kIdx}`}
                                                onClick={() => handleRemoveServerKey(idx, kIdx)}
                                                className="p-0.5 rounded text-[var(--text-secondary)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                                                title={t(
                                                  'config.serverApiKeysRemove',
                                                  '删除此密钥'
                                                )}
                                              >
                                                <X className="w-3 h-3" />
                                              </button>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    ) : (
                                      <div className="py-2 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-dashed border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                                        {t(
                                          'config.serverApiKeysEmpty',
                                          '未配置专属密钥，将默认透传客户端请求携带的 API Key'
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          onClick={handleAddServer}
                          className="w-full py-2.5 px-3 border border-dashed border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-colors flex items-center justify-center space-x-1.5 bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] cursor-pointer"
                          title={t('config.addUpstreamServer', '添加上游节点')}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{t('config.addUpstreamServer', '添加上游节点')}</span>
                        </button>
                      </div>
                    </div>

                    {/* Section 2: Network & Token Counting Policy (Directly visible 2-column card) */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-3.5">
                      <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--text-primary)]">
                        <Sliders className="w-4 h-4 text-[var(--accent-text)]" />
                        <span>{t('config.networkAndTokensSection', '网络超时与 Token 统计')}</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.upstreamTimeoutTitle', '请求超时时间')}
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              value={upstreamTimeoutMs}
                              onChange={(e) =>
                                setUpstreamTimeoutMs(parseInt(e.target.value, 10) || 0)
                              }
                              className="w-full ui-input p-2 text-xs font-mono text-[var(--text-primary)]"
                            />
                            <span className="absolute right-2.5 top-2 text-[11px] text-[var(--text-secondary)] font-mono">
                              ms
                            </span>
                          </div>
                          <p className="text-[10px] text-[var(--text-secondary)]">
                            {t('config.upstreamTimeoutDesc')}
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.countTokensModelTitle', 'Token 计数模型')}
                          </label>
                          <input
                            type="text"
                            value={countTokensModel}
                            onChange={(e) => setCountTokensModel(e.target.value)}
                            placeholder="e.g. gemini-flash-lite-latest"
                            className="w-full ui-input p-2 text-xs font-mono text-[var(--text-primary)]"
                          />
                          <p className="text-[10px] text-[var(--text-secondary)]">
                            {t('config.countTokensDesc')}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ========================================================
                    TAB 2: MAPPINGS (模型路由)
                    ======================================================== */}
                {activeTab === 'mappings' && (
                  <div className="space-y-4 animate-in fade-in duration-150">
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2 text-xs font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wider">
                          <ArrowRightLeft className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                          <span className="hidden sm:inline">{t('config.modelMappingsGroup')}</span>
                          <span className="sm:hidden text-xs">模型映射规则</span>
                          <span className="text-[11px] font-mono text-amber-700/80 dark:text-amber-400/80 lowercase">
                            ({(effortMappingEntries[editingEffortTab] || []).length})
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setShowAdvancedJson(!showAdvancedJson)}
                          className="px-2.5 py-1 ui-btn-secondary text-[11px] font-semibold text-[var(--text-secondary)] hover:text-amber-700 dark:hover:text-amber-300 flex items-center space-x-1.5 cursor-pointer"
                        >
                          {showAdvancedJson ? (
                            <>
                              <List className="w-3 h-3 text-amber-700 dark:text-amber-400" />
                              <span className="hidden sm:inline">{t('config.toggleKv')}</span>
                              <span className="sm:hidden">可视化</span>
                            </>
                          ) : (
                            <>
                              <Code className="w-3 h-3 text-amber-700 dark:text-amber-400" />
                              <span className="hidden sm:inline">{t('config.toggleJson')}</span>
                              <span className="sm:hidden">JSON</span>
                            </>
                          )}
                        </button>
                      </div>

                      {/* Effort Level Switcher Bar */}
                      <div className="p-2 sm:p-2.5 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--border-subtle)] space-y-2.5">
                        <div className="flex items-center justify-between gap-1 sm:gap-2">
                          <div className="grid grid-cols-3 gap-1 sm:gap-1.5 flex-1">
                            {(['low', 'medium', 'high'] as EffortLevel[]).map((lvl) => {
                              const isEditing = editingEffortTab === lvl;
                              const isActiveEffort = activeEffortLevel === lvl;
                              const ruleCount = (effortMappingEntries[lvl] || []).length;
                              const litCount = lvl === 'low' ? 1 : lvl === 'medium' ? 2 : 3;
                              const barColor =
                                lvl === 'low'
                                  ? 'bg-emerald-500'
                                  : lvl === 'medium'
                                    ? 'bg-blue-500'
                                    : 'bg-amber-500';
                              const dimColor = 'bg-zinc-300 dark:bg-zinc-700/60';

                              return (
                                <button
                                  key={lvl}
                                  type="button"
                                  onClick={() => setEditingEffortTab(lvl)}
                                  className={`px-2 py-1.5 rounded-lg border text-xs font-medium transition-all flex items-center justify-between gap-1 cursor-pointer ${
                                    isEditing
                                      ? 'bg-[var(--accent-soft-bg)] border-[var(--accent-soft-border)] text-[var(--accent-text)] font-semibold'
                                      : 'border-transparent hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                  data-testid={`config-effort-tab-${lvl}`}
                                >
                                  <div className="flex items-center space-x-1.5 min-w-0">
                                    <div
                                      className="flex items-end space-x-[2px] h-3 shrink-0"
                                      aria-hidden="true"
                                    >
                                      <span
                                        className={`w-[2px] h-1.5 rounded-full ${litCount >= 1 ? barColor : dimColor}`}
                                      />
                                      <span
                                        className={`w-[2px] h-2 rounded-full ${litCount >= 2 ? barColor : dimColor}`}
                                      />
                                      <span
                                        className={`w-[2px] h-2.5 rounded-full ${litCount >= 3 ? barColor : dimColor}`}
                                      />
                                    </div>
                                    <span className="truncate">{t(`effort.${lvl}`)}</span>
                                  </div>
                                  <div className="flex items-center space-x-1 shrink-0">
                                    <span
                                      className={`text-[10px] font-mono border px-1 py-0.5 rounded leading-none ${
                                        isEditing
                                          ? 'bg-[var(--bg-surface)] dark:bg-white/10 border-[var(--accent-soft-border)] text-[var(--accent-text)]'
                                          : 'bg-[var(--bg-surface)] dark:bg-white/10 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                                      }`}
                                    >
                                      {ruleCount}
                                    </span>
                                    {isActiveEffort && (
                                      <span
                                        className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 shadow-[0_0_6px_rgba(16,185,129,0.8)]"
                                        title={t('effort.activeBadge')}
                                      />
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Editing Toolbar: Set Active & Copy From */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
                          <div className="flex items-center space-x-2 min-w-0">
                            {activeEffortLevel === editingEffortTab ? (
                              <span className="inline-flex items-center space-x-1 font-medium text-[11px] ui-badge-success px-2 py-0.5 rounded-full">
                                <Check className="w-3 h-3 shrink-0" />
                                <span>{t('effort.isCurrentlyActive')}</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setActiveEffortLevel(editingEffortTab)}
                                className="px-2.5 py-0.5 rounded-full text-[11px] font-medium ui-badge-accent hover:opacity-90 transition-opacity flex items-center space-x-1 cursor-pointer"
                                data-testid="set-active-effort-btn"
                              >
                                <span>{t('effort.setActive')}</span>
                              </button>
                            )}
                          </div>

                          {/* Quick Copy Buttons */}
                          <div className="flex items-center space-x-1 text-[11px] text-[var(--text-muted)]">
                            <span className="hidden sm:inline">{t('effort.copyFrom')}</span>
                            {(['low', 'medium', 'high'] as EffortLevel[])
                              .filter((lvl) => lvl !== editingEffortTab)
                              .map((sourceLvl) => (
                                <button
                                  key={sourceLvl}
                                  type="button"
                                  onClick={() => handleCopyFromEffort(sourceLvl)}
                                  className="px-2 py-0.5 rounded bg-[var(--bg-surface)] dark:bg-white/5 hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors border border-[var(--border-subtle)] hover:border-[var(--border-hover)] cursor-pointer"
                                  title={t('effort.copyFromLevel', {
                                    level: t(`effort.${sourceLvl}`),
                                  })}
                                >
                                  {t(`effort.${sourceLvl}Short`)}
                                </button>
                              ))}
                          </div>
                        </div>
                      </div>

                      {!showAdvancedJson && (
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={mappingSearchQuery}
                            onChange={(e) => setMappingSearchQuery(e.target.value)}
                            placeholder={t('config.filterMappingsPlaceholder', '过滤模型规则...')}
                            className="w-full ui-input pl-8 pr-3 py-1.5 text-xs"
                          />
                        </div>
                      )}

                      {showAdvancedJson ? (
                        <div className="space-y-1.5">
                          <textarea
                            rows={6}
                            value={effortMappingsRaw[editingEffortTab] || '{}'}
                            onChange={(e) => handleRawJsonChange(e.target.value)}
                            placeholder={t('config.mappingsPlaceholder')}
                            className="w-full ui-input p-3 text-xs text-amber-700 dark:text-amber-300 leading-relaxed font-mono"
                          />
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {(effortMappingEntries[editingEffortTab] || []).length === 0 ? (
                            <div className="p-6 text-center border border-dashed border-[var(--border-subtle)] rounded-xl text-xs text-[var(--text-muted)]">
                              {t('config.emptyMappings')}
                            </div>
                          ) : filteredMappingEntries.length === 0 ? (
                            <div className="p-6 text-center border border-dashed border-[var(--border-subtle)] rounded-xl text-xs text-[var(--text-muted)]">
                              未找到匹配的模型映射规则
                            </div>
                          ) : (
                            <div className="space-y-2.5 sm:space-y-2">
                              {filteredMappingEntries.map((entry, index) => {
                                const targets = entry.target
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                const isMultiTarget = targets.length > 1;

                                return (
                                  <div
                                    key={entry.id}
                                    className={`p-2 rounded-xl transition-all ${
                                      isMultiTarget
                                        ? 'border border-amber-500/40 border-l-4 border-l-amber-500 bg-amber-500/[0.04] shadow-[0_0_12px_rgba(245,158,11,0.08)]'
                                        : 'ui-card-sub'
                                    }`}
                                  >
                                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-start gap-y-2 sm:gap-y-0 sm:gap-x-1.5">
                                      {/* Index Badge */}
                                      <div className="order-1 flex items-center space-x-1 shrink-0">
                                        <span className="text-[10px] font-mono font-bold text-[var(--text-muted)] bg-[var(--bg-surface)] dark:bg-white/[0.06] px-1.5 py-0.5 rounded border border-[var(--border-subtle)]">
                                          #{index + 1}
                                        </span>
                                      </div>

                                      {/* Compact Action Buttons */}
                                      <div className="order-2 sm:order-3 flex items-center gap-1.5 sm:gap-1 shrink-0 ml-auto sm:ml-0">
                                        <div
                                          className="inline-flex items-center rounded-lg p-0.5 bg-[var(--bg-surface)] dark:bg-white/[0.05] border border-[var(--border-subtle)] shrink-0"
                                          role="group"
                                          aria-label="Thinking effort level"
                                        >
                                          {(['low', 'medium', 'high', 'xhigh'] as const).map(
                                            (lvl) => {
                                              const activeEffort = detectTargetEffortSuffix(
                                                entry.target
                                              );
                                              const isSelected = activeEffort === lvl;
                                              const shortText =
                                                lvl === 'low'
                                                  ? 'L'
                                                  : lvl === 'medium'
                                                    ? 'M'
                                                    : lvl === 'high'
                                                      ? 'H'
                                                      : 'XH';
                                              const tooltipKey =
                                                lvl === 'low'
                                                  ? 'config.effortLowTooltip'
                                                  : lvl === 'medium'
                                                    ? 'config.effortMediumTooltip'
                                                    : lvl === 'high'
                                                      ? 'config.effortHighTooltip'
                                                      : 'config.effortXhighTooltip';
                                              const activeClass =
                                                lvl === 'low'
                                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40'
                                                  : lvl === 'medium'
                                                    ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/35'
                                                    : lvl === 'high'
                                                      ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40'
                                                      : 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/40';

                                              return (
                                                <button
                                                  key={lvl}
                                                  type="button"
                                                  data-testid={`mapping-effort-${lvl}-${index}`}
                                                  onClick={() =>
                                                    handleToggleEffort(entry.id, entry.target, lvl)
                                                  }
                                                  disabled={!entry.target.trim()}
                                                  title={t(tooltipKey)}
                                                  className={`h-6 sm:h-7 min-w-[1.5rem] sm:min-w-[1.75rem] px-1 text-[10px] sm:text-[11px] font-mono font-bold rounded-md transition-all border flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                                    isSelected
                                                      ? activeClass
                                                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                                                  }`}
                                                >
                                                  {shortText}
                                                </button>
                                              );
                                            }
                                          )}
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveMapping(entry.id)}
                                          className="h-7 w-7 sm:h-8 sm:w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors text-xs shrink-0 active:scale-95 cursor-pointer"
                                          title="Remove mapping"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>

                                      {/* Source -> Target Input Fields */}
                                      <div className="order-3 sm:order-2 w-full basis-full sm:basis-auto sm:w-auto sm:flex-1 min-w-0 flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
                                        <div className="flex-[2] min-w-0">
                                          <label className="text-[10px] text-[var(--text-muted)] block sm:hidden mb-0.5 font-semibold">
                                            {t('config.sourceModelShort', '源模型')}
                                          </label>
                                          <input
                                            type="text"
                                            value={entry.source}
                                            onChange={(e) =>
                                              handleEntryChange(entry.id, 'source', e.target.value)
                                            }
                                            placeholder={t(
                                              'config.sourceModelPlaceholder',
                                              '如 claude-3-5-sonnet'
                                            )}
                                            className="w-full ui-input p-1.5 sm:p-2 text-xs"
                                          />
                                        </div>
                                        <span className="hidden sm:inline text-[var(--text-muted)] font-bold text-xs shrink-0">
                                          →
                                        </span>
                                        <div className="flex-[3] min-w-0">
                                          <label className="text-[10px] text-[var(--text-muted)] block sm:hidden mb-0.5 font-semibold">
                                            {t('config.targetModelShort', '重定向至')}
                                          </label>
                                          <div className="relative flex items-center">
                                            <input
                                              type="text"
                                              value={entry.target}
                                              onChange={(e) =>
                                                handleEntryChange(
                                                  entry.id,
                                                  'target',
                                                  e.target.value
                                                )
                                              }
                                              onFocus={() => setFocusedTargetId(entry.id)}
                                              onBlur={() => setFocusedTargetId(null)}
                                              placeholder={t(
                                                'config.targetModelPlaceholder',
                                                '如 gemini-2.5-pro'
                                              )}
                                              className={`w-full ui-input p-1.5 sm:p-2 text-xs text-amber-700 dark:text-amber-300 ${
                                                isMultiTarget && focusedTargetId !== entry.id
                                                  ? 'pr-6'
                                                  : ''
                                              }`}
                                            />
                                            {isMultiTarget && focusedTargetId !== entry.id && (
                                              <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none z-10 flex items-center">
                                                <span
                                                  className="text-[9px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-[var(--bg-surface)] border border-amber-500/60 shadow-sm px-1 py-0.5 rounded leading-none flex items-center select-none"
                                                  title={`${targets.length} targets configured`}
                                                >
                                                  ×{targets.length}
                                                </span>
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={handleAddMapping}
                            className="w-full py-2 ui-btn-secondary text-amber-700 dark:text-amber-400 flex items-center justify-center space-x-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{t('config.addMapping')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ========================================================
                    TAB 3: INSTRUCTIONS (协议与上下文)
                    ======================================================== */}
                {activeTab === 'instructions' && (
                  <div className="space-y-4 animate-in fade-in duration-150">
                    {/* Section 1: Cleanroom toggle & Ignored Tools tag editor */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-4">
                      <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--text-primary)]">
                        <FileCode className="w-4 h-4 text-[var(--accent-text)]" />
                        <span>{t('config.contextCleanroomSection', '协议净室与工具拦截')}</span>
                      </div>

                      {/* Strip fingerprints switch row */}
                      <div className="flex items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <span className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.stripFingerprintsTitle')}
                          </span>
                          <p className="text-[10px] text-[var(--text-secondary)] leading-relaxed">
                            {t('config.stripFingerprintsDesc')}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setStripSystemFingerprints(!stripSystemFingerprints)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            stripSystemFingerprints
                              ? 'bg-emerald-500'
                              : 'bg-zinc-300 dark:bg-zinc-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                              stripSystemFingerprints ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {/* Strip Gemini labels switch row */}
                      <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <span className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.stripGeminiLabelsTitle')}
                          </span>
                          <p className="text-[10px] text-[var(--text-secondary)] leading-relaxed">
                            {t('config.stripGeminiLabelsDesc')}
                          </p>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={stripGeminiLabels}
                          data-testid="strip-gemini-labels-toggle"
                          onClick={() => setStripGeminiLabels(!stripGeminiLabels)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            stripGeminiLabels ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                              stripGeminiLabels ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {/* Ignored Tools Tag Editor */}
                      <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                        <div className="flex items-start sm:items-center justify-between gap-2 flex-col sm:flex-row">
                          <div>
                            <span className="text-xs font-semibold text-[var(--text-primary)] block">
                              {t('config.ignoredToolsTitle')}
                            </span>
                            <p className="text-[10px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                              {t('config.ignoredToolsDesc')}
                            </p>
                          </div>
                          <div className="flex items-center space-x-2 shrink-0">
                            <button
                              type="button"
                              onClick={handleResetDefaultTools}
                              className="px-2.5 py-1 text-[11px] font-medium ui-badge-accent hover:opacity-90 rounded-lg transition-opacity flex items-center space-x-1 cursor-pointer"
                              title={t('config.ignoredToolsResetDefault')}
                            >
                              <Sparkles className="w-3 h-3" />
                              <span>{t('config.ignoredToolsResetDefault')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleClearTools}
                              className="px-2.5 py-1 text-[11px] font-medium ui-badge-danger hover:opacity-90 rounded-lg transition-opacity flex items-center space-x-1 cursor-pointer"
                              title={t('config.ignoredToolsClear')}
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{t('config.ignoredToolsClear')}</span>
                            </button>
                          </div>
                        </div>

                        {/* Tag list */}
                        <div className="min-h-[38px] p-2 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl flex flex-wrap items-center gap-1.5">
                          {ignoredTools.length > 0 ? (
                            ignoredTools.map((tool) => (
                              <span
                                key={tool}
                                className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-mono ui-badge-accent"
                              >
                                <span>{tool}</span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveTool(tool)}
                                  className="hover:text-rose-700 dark:hover:text-rose-400 p-0.5 rounded-full transition-colors ml-0.5 cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)] italic px-1">
                              {t('config.ignoredToolsEmpty')}
                            </span>
                          )}
                        </div>

                        {/* Input bar */}
                        <div className="flex items-center space-x-2">
                          <input
                            type="text"
                            value={toolInputText}
                            onChange={(e) => setToolInputText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddTool();
                              }
                            }}
                            placeholder={t('config.ignoredToolsPlaceholder')}
                            className="flex-1 ui-input p-2 text-xs font-mono"
                          />
                          <button
                            type="button"
                            onClick={handleAddTool}
                            className="px-3.5 py-2 ui-btn-primary text-xs flex items-center space-x-1 shrink-0 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{t('config.ignoredToolsAdd')}</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Section 2: Global Supplementary System Prompt */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-2">
                      <div className="space-y-0.5">
                        <label className="text-xs font-semibold text-[var(--text-primary)] block">
                          {t('config.customInstructionTitle')}
                        </label>
                        <p className="text-[10px] text-[var(--text-secondary)]">
                          {t('config.customInstructionDesc')}
                        </p>
                      </div>
                      <textarea
                        rows={3}
                        value={customSystemInstruction}
                        onChange={(e) => setCustomSystemInstruction(e.target.value)}
                        placeholder={t('config.customInstructionPlaceholder')}
                        className="w-full ui-input p-2.5 text-xs text-[var(--text-primary)] leading-relaxed"
                      />
                    </div>
                  </div>
                )}

                {/* ========================================================
                    TAB 4: GENERAL (日志与系统)
                    ======================================================== */}
                {activeTab === 'general' && (
                  <div className="space-y-4 animate-in fade-in duration-150">
                    {/* Section 1: Audit Logging & Runtime Policy */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-4">
                      <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--text-primary)]">
                        <Sliders className="w-4 h-4 text-[var(--accent-text)]" />
                        <span>{t('config.auditAndRuntimeSection', '审计日志与运行时策略')}</span>
                      </div>

                      {/* Enable logs toggle row */}
                      <div className="flex items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="text-xs font-semibold text-[var(--text-primary)]">
                            {t('config.enableTransactionLogs', '记录请求审计日志')}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)] leading-relaxed">
                            {t(
                              'config.enableTransactionLogsDesc',
                              '将每次 API 调用的完整请求、响应载荷及耗时指标异步归档至本地 SQLite 与文件存储。'
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEnableTransactionLogs(!enableTransactionLogs)}
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            enableTransactionLogs
                              ? 'bg-[var(--accent-fill)]'
                              : 'bg-zinc-300 dark:bg-zinc-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              enableTransactionLogs ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {/* 3-column parameters grid: Log Level + Retention + Timezone */}
                      <div className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4">
                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.logLevelTitle', '日志输出级别')}
                          </label>
                          <CustomSelect
                            size="md"
                            value={logLevel}
                            onChange={setLogLevel}
                            options={logLevelOptions}
                            ariaLabel={t('config.logLevelTitle', '日志输出级别')}
                          />
                          <p className="text-[10px] text-[var(--text-secondary)]">
                            {t('config.logLevelDesc')}
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.logRetentionDaysTitle', '日志保留周期（天）')}
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={logRetentionDays}
                            onChange={(e) => setLogRetentionDays(parseInt(e.target.value, 10) || 0)}
                            className="w-full ui-input p-2.5 text-xs text-[var(--text-primary)]"
                          />
                          <p className="text-[10px] text-[var(--text-secondary)]">
                            {t('config.logRetentionDesc')}
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.timeZoneTitle', '统计与日志时区')}
                          </label>
                          <CustomSelect
                            size="md"
                            value={timeZone}
                            onChange={setTimeZone}
                            options={timezoneOptions}
                            ariaLabel={t('config.timeZoneTitle', '统计与日志时区')}
                          />
                          <p className="text-[10px] text-[var(--text-secondary)]">
                            {t('config.timeZoneDesc')}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Section 2: Common Model Aliases */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-3">
                      <div className="flex items-start sm:items-center justify-between gap-2 flex-col sm:flex-row">
                        <div>
                          <span className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.playgroundModelsTitle', '常用模型别名')}
                          </span>
                          <p className="text-[10px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                            {t('config.playgroundModelsDesc')}
                          </p>
                        </div>
                        <div className="flex items-center space-x-2 shrink-0">
                          <button
                            type="button"
                            onClick={handleResetDefaultPlaygroundModels}
                            className="px-2.5 py-1 text-[11px] font-medium ui-badge-accent hover:opacity-90 rounded-lg transition-opacity flex items-center space-x-1 cursor-pointer"
                            title={t('config.playgroundModelsLoadDefault', '加载预设')}
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>{t('config.playgroundModelsLoadDefault', '加载预设')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleClearPlaygroundModels}
                            className="px-2.5 py-1 text-[11px] font-medium ui-badge-danger hover:opacity-90 rounded-lg transition-opacity flex items-center space-x-1 cursor-pointer"
                            title={t('config.playgroundModelsClear', '清空')}
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{t('config.playgroundModelsClear', '清空')}</span>
                          </button>
                        </div>
                      </div>

                      {/* Playground models tag list */}
                      <div className="min-h-[38px] p-2 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl flex flex-wrap items-center gap-1.5">
                        {playgroundModels.length > 0 ? (
                          playgroundModels.map((model) => (
                            <span
                              key={model}
                              className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-mono ui-badge-accent"
                            >
                              <span>{model}</span>
                              <button
                                type="button"
                                onClick={() => handleRemovePlaygroundModel(model)}
                                className="hover:text-rose-700 dark:hover:text-rose-400 p-0.5 rounded-full transition-colors ml-0.5 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-[var(--text-muted)] italic px-1">
                            {t('config.playgroundModelsEmpty')}
                          </span>
                        )}
                      </div>

                      {/* Playground model input bar */}
                      <div className="flex items-center space-x-2">
                        <input
                          type="text"
                          value={playgroundModelInput}
                          onChange={(e) => setPlaygroundModelInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddPlaygroundModel();
                            }
                          }}
                          placeholder={t('config.playgroundModelsPlaceholder')}
                          className="flex-1 ui-input p-2 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={handleAddPlaygroundModel}
                          className="px-3.5 py-2 ui-btn-primary text-xs flex items-center space-x-1 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{t('config.playgroundModelsAdd', '添加')}</span>
                        </button>
                      </div>

                      {/* Toggle: Return only 4 thinking-tier variants on GET /v1beta/models */}
                      <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <span className="text-xs font-semibold text-[var(--text-primary)] block">
                            {t('config.geminiModelsThinkingTiersOnlyTitle')}
                          </span>
                          <p className="text-[10px] text-[var(--text-secondary)] leading-relaxed">
                            {t('config.geminiModelsThinkingTiersOnlyDesc')}
                          </p>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={geminiModelsThinkingTiersOnly}
                          data-testid="gemini-models-thinking-tiers-only-toggle"
                          onClick={() =>
                            setGeminiModelsThinkingTiersOnly(!geminiModelsThinkingTiersOnly)
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            geminiModelsThinkingTiersOnly
                              ? 'bg-emerald-500'
                              : 'bg-zinc-300 dark:bg-zinc-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                              geminiModelsThinkingTiersOnly ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {/* Section 3: Version & Online Update */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--text-primary)]">
                          <Download className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                          <span>{t('config.updateSectionTitle')}</span>
                          {updateStatus?.mode && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                updateStatus.mode === 'binary'
                                  ? 'ui-badge-success'
                                  : 'ui-badge-neutral'
                              }`}
                            >
                              {updateStatus.mode === 'binary'
                                ? t('config.updateModeBinary')
                                : updateStatus.mode === 'container'
                                  ? t('config.updateModeContainer')
                                  : t('config.updateModeDevelopment')}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center space-x-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void fetchUpdateStatus(true)}
                            disabled={
                              updateLoading ||
                              Boolean(updateStatus?.updating) ||
                              updateStarting ||
                              restartPhase === 'waiting'
                            }
                            className="px-3 py-1.5 ui-btn-secondary text-xs flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${updateLoading ? 'animate-spin' : ''}`}
                            />
                            <span>
                              {updateLoading
                                ? t('config.updateCheckingBtn')
                                : t('config.updateCheckBtn')}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setConfirmAction('update')}
                            disabled={
                              !updateStatus ||
                              updateStatus.mode !== 'binary' ||
                              !updateStatus.available ||
                              updateStatus.updating ||
                              updateStarting ||
                              restartPhase !== 'idle'
                            }
                            className="px-3 py-1.5 ui-btn-primary text-xs flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{t('config.updateApplyBtn')}</span>
                          </button>
                        </div>
                      </div>

                      {/* Version Summary Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-3 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--border-subtle)] space-y-1">
                          <span className="text-[10px] font-medium text-[var(--text-secondary)] block">
                            {t('config.updateCurrentVersion')}
                          </span>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-bold text-[var(--text-primary)]">
                              {updateStatus?.current || '—'}
                            </span>
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--border-subtle)] space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                              {t('config.updateLatestVersion')}
                            </span>
                            {updateStatus?.url && (
                              <a
                                href={updateStatus.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center space-x-1 text-[10px] font-medium text-[var(--accent-text)] hover:underline"
                              >
                                <span>{t('config.updateViewRelease')}</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-mono font-bold text-[var(--text-primary)]">
                              {updateStatus?.latest || '—'}
                            </span>
                            {updateStatus?.updating ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium ui-badge-accent">
                                {t('config.updateBadgeUpdating')}
                              </span>
                            ) : updateStatus?.rateLimited ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium ui-badge-warning">
                                {t('config.updateBadgeRateLimited')}
                              </span>
                            ) : updateStatus?.available ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium ui-badge-accent">
                                {t('config.updateBadgeAvailable')}
                              </span>
                            ) : updateStatus?.latest ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium ui-badge-success">
                                {t('config.updateBadgeUpToDate')}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      {/* Timestamps */}
                      {(updateStatus?.publishedAt || updateStatus?.checkedAt) && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[var(--text-muted)]">
                          {updateStatus.publishedAt && (
                            <span className="inline-flex items-center space-x-1">
                              <Clock className="w-3 h-3" />
                              <span>
                                {t('config.updatePublishedAt')}:{' '}
                                {formatUpdateTimestamp(updateStatus.publishedAt)}
                              </span>
                            </span>
                          )}
                          {updateStatus.checkedAt && (
                            <span className="inline-flex items-center space-x-1">
                              <Clock className="w-3 h-3" />
                              <span>
                                {t('config.updateCheckedAt')}:{' '}
                                {formatUpdateTimestamp(updateStatus.checkedAt)}
                              </span>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Non-binary mode notice */}
                      {updateStatus && updateStatus.mode !== 'binary' && (
                        <div className="p-3 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--border-subtle)] flex items-start space-x-2 text-[11px] text-[var(--text-secondary)] leading-relaxed">
                          <Info className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
                          <span>
                            {updateStatus.mode === 'container'
                              ? t('config.updateNonUpdatableContainer')
                              : t('config.updateNonUpdatableDevelopment')}
                          </span>
                        </div>
                      )}

                      {/* Rate limit notice */}
                      {updateStatus?.rateLimited && (
                        <div className="p-3 rounded-xl ui-badge-warning flex items-start space-x-2 text-[11px] leading-relaxed">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            {updateStatus.retryAt
                              ? t('config.updateRetryAtNotice', {
                                  time: formatUpdateTimestamp(updateStatus.retryAt),
                                })
                              : updateStatus.error || t('config.updateBadgeRateLimited')}
                          </span>
                        </div>
                      )}

                      {/* Error notice */}
                      {((!updateStatus?.rateLimited && updateStatus?.error) || updateFetchError) && (
                        <div className="p-3 rounded-xl ui-badge-danger flex items-start space-x-2 text-[11px] leading-relaxed">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span className="break-all">
                            {t('config.updateErrorPrefix')}
                            {updateFetchError || updateStatus?.error}
                          </span>
                        </div>
                      )}

                      {/* Live Update Progress */}
                      {updateStatus?.updating &&
                        updateStatus.progress &&
                        restartPhase === 'idle' && (
                          <div className="p-3.5 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--accent-soft-border)] space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center space-x-2 min-w-0">
                                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--accent-text)] shrink-0" />
                                <span className="font-semibold text-[var(--text-primary)] truncate">
                                  {getUpdateStageLabel(updateStatus.progress.stage)}
                                </span>
                                {updateStatus.progress.method && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium ui-badge-accent shrink-0">
                                    {updateStatus.progress.method === 'delta'
                                      ? t('config.updateMethodDelta')
                                      : t('config.updateMethodFull')}
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] font-mono text-[var(--text-secondary)] shrink-0">
                                {updateStatus.progress.bytesTotal > 0
                                  ? `${formatUpdateBytes(updateStatus.progress.bytesDone)} / ${formatUpdateBytes(updateStatus.progress.bytesTotal)} (${Math.min(100, Math.round((updateStatus.progress.bytesDone / updateStatus.progress.bytesTotal) * 100))}%)`
                                  : formatUpdateBytes(updateStatus.progress.bytesDone)}
                              </span>
                            </div>

                            <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                              {updateStatus.progress.bytesTotal > 0 ? (
                                <div
                                  className="h-full bg-[var(--accent-fill)] transition-all duration-200 rounded-full"
                                  style={{
                                    width: `${Math.min(100, Math.max(2, Math.round((updateStatus.progress.bytesDone / updateStatus.progress.bytesTotal) * 100)))}%`,
                                  }}
                                />
                              ) : (
                                <div className="h-full w-1/3 bg-[var(--accent-fill)] rounded-full animate-pulse" />
                              )}
                            </div>
                          </div>
                        )}

                      {/* Restart Waiting / Complete / Timeout States */}
                      {restartPhase === 'waiting' && (
                        <div className="p-3.5 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--accent-soft-border)] space-y-2.5">
                          <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--text-primary)]">
                            <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--accent-text)] shrink-0" />
                            <span>{t('config.updateWaitingRestartTitle')}</span>
                          </div>
                          <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                            {t('config.updateWaitingRestartDesc', {
                              elapsed: String(restartElapsedSec),
                            })}
                          </p>
                          <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full bg-[var(--accent-fill)] transition-all duration-300 rounded-full"
                              style={{
                                width: `${Math.min(100, Math.round((restartElapsedSec / 60) * 100))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {restartPhase === 'ready' && (
                        <div className="p-3.5 rounded-xl ui-badge-success flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start space-x-2.5">
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                            <div className="space-y-0.5">
                              <div className="text-xs font-semibold">
                                {t('config.updateRestartSuccessTitle')}
                              </div>
                              <div className="text-[11px] opacity-90">
                                {t('config.updateRestartSuccessDesc')}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="px-3.5 py-1.5 ui-btn-primary text-xs flex items-center space-x-1.5 shrink-0 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>{t('config.updateReloadPageBtn')}</span>
                          </button>
                        </div>
                      )}

                      {restartPhase === 'timeout' && (
                        <div className="p-3.5 rounded-xl ui-badge-warning flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start space-x-2.5">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <div className="space-y-0.5">
                              <div className="text-xs font-semibold">
                                {t('config.updateRestartTimeoutTitle')}
                              </div>
                              <div className="text-[11px] opacity-90">
                                {t('config.updateRestartTimeoutDesc')}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center space-x-2 shrink-0">
                            <button
                              type="button"
                              onClick={startHealthPolling}
                              className="px-3 py-1.5 ui-btn-secondary text-xs cursor-pointer"
                            >
                              {t('config.updateRetryHealthBtn')}
                            </button>
                            <button
                              type="button"
                              onClick={() => window.location.reload()}
                              className="px-3 py-1.5 ui-btn-primary text-xs cursor-pointer"
                            >
                              {t('config.updateReloadPageBtn')}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Release Notes (Plain Text Only) */}
                      {plainReleaseNotes && (
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold text-[var(--text-primary)] block">
                            {t('config.updateNotesTitle')}
                          </span>
                          <div className="max-h-40 overflow-y-auto p-3 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] font-mono whitespace-pre-wrap break-words leading-relaxed">
                            {plainReleaseNotes}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Section 4: Security & Baseline Recovery */}
                    <div className="ui-card-sub p-3.5 sm:p-5 space-y-3.5">
                      <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--text-primary)]">
                        <ShieldAlert className="w-4 h-4 text-[var(--accent-text)]" />
                        <span>{t('config.dangerZoneSection', '系统重置与安全防护')}</span>
                      </div>

                      {/* Admin Key explanation */}
                      <div className="p-3 sm:p-4 rounded-xl bg-[var(--bg-surface)] dark:bg-white/[0.03] border border-[var(--border-subtle)] space-y-1">
                        <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--text-primary)]">
                          <Info className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                          <span>{t('config.adminSecretTitle')}</span>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                          {t('config.adminSecretDesc')}
                        </p>
                      </div>

                      {/* Factory Reset Danger Zone */}
                      <div className="bg-rose-500/[0.06] dark:bg-rose-950/20 border border-rose-500/25 p-3.5 sm:p-4 rounded-xl space-y-2 sm:space-y-3">
                        <div className="flex items-center space-x-2 text-xs font-bold text-rose-700 dark:text-rose-300">
                          <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />
                          <span>{t('config.factoryResetTitle')}</span>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                          {t('config.factoryResetDesc')}
                        </p>
                        <button
                          type="button"
                          onClick={handleResetToEnv}
                          disabled={saving}
                          className="px-3.5 sm:px-4 py-2 ui-badge-danger hover:opacity-90 rounded-xl font-semibold text-xs transition-opacity flex items-center space-x-1.5 active:scale-95 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t('config.resetDefault')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Sticky Footer */}
              <div
                className={`sticky bottom-0 border-t transition-colors p-3 sm:p-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-3 shrink-0 ${
                  isDirty
                    ? 'border-amber-500/40 bg-amber-50 dark:bg-amber-950/25'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                }`}
              >
                {/* Left Status Area */}
                <div className="flex items-center space-x-2.5 min-w-0">
                  {isDirty ? (
                    <div className="flex items-center space-x-2 text-xs">
                      <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0 animate-pulse" />
                      <span className="text-amber-700 dark:text-amber-400 font-medium truncate">
                        {t('config.unsavedChanges').replace('{count}', String(dirtyCount))}
                      </span>
                      <button
                        type="button"
                        onClick={handleRevertChanges}
                        className="hidden sm:inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[11px] text-[var(--text-secondary)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors ml-1 border border-[var(--border-subtle)] cursor-pointer"
                        title={t('config.confirmRevert')}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('config.revertChanges')}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center space-x-2 text-xs text-[var(--text-secondary)]">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        {t('config.configSynced')}
                      </span>
                      <span className="hidden md:inline text-[11px] text-[var(--text-muted)] font-mono ml-2">
                        {t('config.shortcutSave')}
                      </span>
                    </div>
                  )}
                </div>

                {/* Right Action Buttons */}
                <div className="flex items-center space-x-2.5 sm:space-x-3 shrink-0">
                  {isDirty && (
                    <button
                      type="button"
                      onClick={handleRevertChanges}
                      className="md:hidden px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors border border-[var(--border-subtle)] flex items-center space-x-1 cursor-pointer"
                      title={t('config.confirmRevert')}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span className="text-[11px]">{t('config.revertChanges')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCloseModal}
                    className="px-3.5 sm:px-4 py-2 ui-btn-secondary text-center text-xs cursor-pointer"
                  >
                    {t('config.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className={`px-4 sm:px-5 py-2 ui-btn-primary flex items-center justify-center space-x-1.5 disabled:opacity-50 text-xs cursor-pointer ${
                      isDirty ? 'ring-1 ring-[var(--border-hover)] font-semibold' : ''
                    }`}
                  >
                    {saving ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>{t('config.applying')}</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{t('config.save')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );

  const confirmDialogEl = (
    <ConfirmDialog
      isOpen={confirmAction !== null}
      tone={confirmAction === 'reset' ? 'danger' : 'warning'}
      title={
        confirmAction === 'reset'
          ? t('config.resetToEnv', '恢复默认配置')
          : confirmAction === 'update'
            ? t('config.updateConfirmTitle')
            : t('config.discardChangesTitle', '放弃未保存更改')
      }
      message={
        confirmAction === 'reset'
          ? t('config.confirmReset')
          : confirmAction === 'update'
            ? t('config.updateConfirmMessage', {
                version: updateStatus?.latest || '',
              })
            : t('config.confirmRevert')
      }
      confirmLabel={
        confirmAction === 'reset'
          ? t('config.resetToEnv', '确认重置')
          : confirmAction === 'update'
            ? t('config.updateConfirmAction')
            : t('common.confirm', '确认放弃')
      }
      onCancel={() => setConfirmAction(null)}
      onConfirm={() => {
        const action = confirmAction;
        setConfirmAction(null);
        if (action === 'reset') {
          void executeResetToEnv();
        } else if (action === 'revert') {
          executeRevertChanges();
        } else if (action === 'update') {
          void executeStartUpdate();
        } else if (action === 'close') {
          onClose();
        }
      }}
    />
  );

  return (
    <>
      {typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent}
      {confirmDialogEl}
    </>
  );
}
