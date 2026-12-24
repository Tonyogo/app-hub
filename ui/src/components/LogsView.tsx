import React, { useEffect, useState, useRef, useMemo } from 'react';
import Editor from '@monaco-editor/react';
import {
  FileText,
  RefreshCw,
  Copy,
  Check,
  PanelLeftClose,
  PanelLeftOpen,
  Calendar,
  Clock,
  Code,
  Eye,
  Search,
  Terminal,
  MessageSquare,
  ArrowUpRight,
  ArrowDownLeft,
  User,
  HardDrive,
  AlertCircle,
  ChevronsUpDown,
  Filter,
  Zap,
} from 'lucide-react';
import JsonTreeView, { JsonTreeExpandCommand } from './JsonTreeView';
import SseStreamPreview from './SseStreamPreview';
import ConversationView from './ConversationView';
import CustomSelect from './CustomSelect';
import { defineGeminiProxyTheme } from '../utils/monacoTheme';
import {
  calculatePayloadSize,
  formatBytes,
  formatDurationCompact,
  formatLogCardItem,
  formatTokenCount,
  isBodylessLogEntry,
  isCountTokensOnlyUsage,
  resolveLogInspectorTabOnSelect,
  resolveLogTokenUsage,
  isStreamPayload,
  resolveResponsePanelMeta,
  nextJsonTreeExpandCommand,
  buildLogDateOptions,
  buildCompactLogDateOptions,
  buildLogHourOptions,
  buildLogStatusOptions,
  type LogTokenUsage,
} from '../utils/logPayloadHelpers';
import { useTranslation } from '../i18n/LanguageContext';
import { useTheme } from '../theme/ThemeContext';
import { getLlmLatencyMetaByTier } from '../utils/latencyHelpers';

export interface LogsViewProps {
  adminKey: string;
  onMobileDetailChange?: (isOpen: boolean) => void;
  mobileDetailOpenControlled?: boolean;
  onBackToList?: () => void;
}

export default function LogsView({
  adminKey,
  onMobileDetailChange,
  mobileDetailOpenControlled,
  onBackToList,
}: LogsViewProps) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const monacoTheme = resolvedTheme === 'dark' ? 'gemini-proxy-dark' : 'gemini-proxy-light';
  const detailCacheRef = useRef<Map<string, any>>(new Map());
  const [logs, setLogs] = useState<any[]>([]);
  const [tree, setTree] = useState<Record<string, Record<string, number>>>({});
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedHour, setSelectedHour] = useState<string>('');
  const [selectedLog, setSelectedLog] = useState<any>(null);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailAbortControllerRef = useRef<AbortController | null>(null);
  const responseScrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Status Filter: 'all' | '2xx' | '4xx' | '5xx'
  const [statusFilter, setStatusFilter] = useState<'all' | '2xx' | '4xx' | '5xx'>('all');
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<'payload' | 'response' | 'chat'>('payload');
  const activeTabRef = useRef<'payload' | 'response' | 'chat'>('payload');
  const autoSwitchedFromPayloadRef = useRef<boolean>(false);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const handleSelectTab = (tab: 'payload' | 'response' | 'chat') => {
    autoSwitchedFromPayloadRef.current = false;
    activeTabRef.current = tab;
    setActiveTab(tab);
  };
  const [desktopPayloadLayout, setDesktopPayloadLayout] = useState<'split' | 'client' | 'upstream'>(
    'split'
  );
  const [mobilePayloadSubtab, setMobilePayloadSubtab] = useState<'client' | 'upstream'>('client');
  const [clientViewMode, setClientViewMode] = useState<'preview' | 'raw'>('preview');
  const [upstreamViewMode, setUpstreamViewMode] = useState<'preview' | 'raw'>('preview');
  const [responseViewMode, setResponseViewMode] = useState<'preview' | 'raw'>('preview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [internalMobileDetailOpen, setInternalMobileDetailOpen] = useState<boolean>(false);
  const mobileDetailOpen =
    mobileDetailOpenControlled !== undefined
      ? mobileDetailOpenControlled
      : internalMobileDetailOpen;

  const setMobileDetailOpen = (open: boolean) => {
    setInternalMobileDetailOpen(open);
    if (onMobileDetailChange) {
      onMobileDetailChange(open);
    }
  };
  const [hourCount, setHourCount] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [limit, setLimit] = useState<number>(50);
  const [totalLogs, setTotalLogs] = useState<number>(0);
  const [upstreamServers, setUpstreamServers] = useState<any[]>([]);

  const dateOptions = useMemo(() => buildLogDateOptions(tree), [tree]);
  const mobileDateOptions = useMemo(() => buildCompactLogDateOptions(tree), [tree]);
  const hourOptions = useMemo(
    () => buildLogHourOptions(tree, selectedDate, t('logs.allHours', '全部小时')),
    [tree, selectedDate, t]
  );
  const mobileHourOptions = useMemo(
    () => buildLogHourOptions(tree, selectedDate, t('logs.allHoursShort', '全部')),
    [tree, selectedDate, t]
  );
  const statusOptions = useMemo(() => buildLogStatusOptions(logs), [logs]);
  const limitOptions = useMemo(
    () => [
      { value: '30', label: '30 / page' },
      { value: '50', label: '50 / page' },
      { value: '100', label: '100 / page' },
      { value: '200', label: '200 / page' },
    ],
    []
  );

  // External expand/collapse commands for borderless JsonTreeView
  const [clientExpandCmd, setClientExpandCmd] = useState<JsonTreeExpandCommand>({
    action: 'expandAll',
    version: 0,
  });
  const [upstreamExpandCmd, setUpstreamExpandCmd] = useState<JsonTreeExpandCommand>({
    action: 'expandAll',
    version: 0,
  });
  const [responseExpandCmd, setResponseExpandCmd] = useState<JsonTreeExpandCommand>({
    action: 'expandAll',
    version: 0,
  });

  // Copy feedback states
  const [copiedClaudeCurl, setCopiedClaudeCurl] = useState(false);
  const [copiedGeminiCurl, setCopiedGeminiCurl] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedClientReqJson, setCopiedClientReqJson] = useState(false);
  const [copiedUpstreamReqJson, setCopiedUpstreamReqJson] = useState(false);
  const [copiedResponseJson, setCopiedResponseJson] = useState(false);
  const [copiedFileIndex, setCopiedFileIndex] = useState<number | null>(null);
  const [copiedDetailFile, setCopiedDetailFile] = useState(false);

  const handleCopyPanelJson = (data: unknown, panel: 'client' | 'upstream' | 'response') => {
    if (data === undefined || data === null) return;
    try {
      navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      if (panel === 'client') {
        setCopiedClientReqJson(true);
        setTimeout(() => setCopiedClientReqJson(false), 1500);
      } else if (panel === 'upstream') {
        setCopiedUpstreamReqJson(true);
        setTimeout(() => setCopiedUpstreamReqJson(false), 1500);
      } else {
        setCopiedResponseJson(true);
        setTimeout(() => setCopiedResponseJson(false), 1500);
      }
    } catch {
      // ignore
    }
  };

  const handleCopyFilename = (e: React.MouseEvent, filename: string, index: number) => {
    e.stopPropagation();
    navigator.clipboard.writeText(filename);
    setCopiedFileIndex(index);
    setTimeout(() => setCopiedFileIndex(null), 1500);
  };

  const handleCopyDetailFilename = () => {
    if (!selectedLog || !selectedLog.filename) return;
    navigator.clipboard.writeText(selectedLog.filename);
    setCopiedDetailFile(true);
    setTimeout(() => setCopiedDetailFile(false), 1500);
  };

  const fetchLogs = (
    forceAutoJump = false,
    customDate?: string,
    customHour?: string,
    pageNum?: number,
    limitNum = limit
  ) => {
    setLoading(true);
    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};

    const targetDate = customDate !== undefined ? customDate : selectedDate;
    const targetHour = customHour !== undefined ? customHour : selectedHour;

    const effectivePage = pageNum !== undefined ? pageNum : forceAutoJump ? 1 : page;

    let query = `/api/admin/logs?page=${effectivePage}&limit=${limitNum}`;
    if (!forceAutoJump) {
      if (targetDate) query += `&date=${targetDate}`;
      if (targetHour) query += `&hour=${targetHour}`;
    }

    fetch(query, { headers })
      .then((r) => r.json())
      .then((data) => {
        const logTree = data.tree || {};
        setTree(logTree);
        const totalCount = data.hourCount !== undefined ? data.hourCount : data.total || 0;
        setHourCount(totalCount);
        setTotalLogs(totalCount);
        setPage(data.page || effectivePage);
        setLimit(data.limit || limitNum);
        const fetchedLogs = data.logs || [];
        setLogs(fetchedLogs);

        if (fetchedLogs.length > 0) {
          // Sync dropdowns to the top log without secondary refetch
          setSelectedDate(fetchedLogs[0].date);
          if (forceAutoJump || !targetHour) {
            setSelectedHour(fetchedLogs[0].hour);
          } else if (targetHour === 'all') {
            setSelectedHour('all');
          } else {
            setSelectedHour(fetchedLogs[0].hour);
          }
          loadDetail(fetchedLogs[0], false);
        } else {
          setSelectedLog(null);
          setSelectedFile('');
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchLogs(true);
    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
    fetch('/api/admin/status', { headers })
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.config?.upstreamServers)) {
          setUpstreamServers(data.config.upstreamServers);
        }
      })
      .catch(() => {});
  }, [adminKey]);

  useEffect(() => {
    return () => {
      if (detailAbortControllerRef.current) {
        detailAbortControllerRef.current.abort();
      }
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'response') {
      responseScrollContainerRef.current?.scrollTo({ top: 0 });
    }
  }, [activeTab, selectedFile]);

  const loadDetail = (log: any, openMobile = true) => {
    setSelectedFile(log.path);
    if (openMobile) {
      setMobileDetailOpen(true);
    }
    // Cancel any pending in-flight request
    if (detailAbortControllerRef.current) {
      detailAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    detailAbortControllerRef.current = controller;

    // Reset expand commands so default expanded depth (1) is properly toggled on next click
    setClientExpandCmd({ action: 'expandAll', version: 0 });
    setUpstreamExpandCmd({ action: 'expandAll', version: 0 });
    setResponseExpandCmd({ action: 'expandAll', version: 0 });

    const applyLoadedLogDetail = (enriched: any) => {
      const { nextTab, autoSwitchedFromPayload } = resolveLogInspectorTabOnSelect({
        currentTab: activeTabRef.current,
        autoSwitchedFromPayload: autoSwitchedFromPayloadRef.current,
        log: enriched,
      });
      autoSwitchedFromPayloadRef.current = autoSwitchedFromPayload;
      if (nextTab !== activeTabRef.current) {
        activeTabRef.current = nextTab;
        setActiveTab(nextTab);
      }
      setSelectedLog(enriched);
      setDetailError(null);
      setDetailLoading(false);
    };

    if (detailCacheRef.current.has(log.path)) {
      applyLoadedLogDetail(detailCacheRef.current.get(log.path));
      return;
    }

    // Isolate previous state: clear previous selectedLog and errors
    setSelectedLog(null);
    setDetailError(null);
    setDetailLoading(true);

    const headers: Record<string, string> = adminKey ? { 'x-admin-key': adminKey } : {};
    fetch(`/api/admin/logs/${log.date}/${log.hour}/${log.filename}`, {
      headers,
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        return r.json();
      })
      .then((data) => {
        const enriched = {
          ...data,
          filename: log.filename || data.filename,
          originalModel: data.originalModel || log.originalModel || null,
          targetModel: data.targetModel || log.targetModel || null,
          serverName: data.serverName || log.serverName || null,
          account: data.account || log.account || null,
          isStream: data.isStream !== undefined ? data.isStream : log.isStream,
          durationMs:
            data.durationMs !== undefined && data.durationMs !== null
              ? data.durationMs
              : (log.durationMs ?? log.duration ?? null),
          tokenUsage: data.tokenUsage ?? log.tokenUsage ?? null,
        };
        detailCacheRef.current.set(log.path, enriched);
        applyLoadedLogDetail(enriched);
        const realReqBytes = calculatePayloadSize(enriched).reqBytes;
        const resolvedDetailTokens = resolveLogTokenUsage(enriched);
        if (realReqBytes > 0 || resolvedDetailTokens !== null) {
          setLogs((prevLogs) =>
            prevLogs.map((l) => {
              const isMatch =
                (log.path && l.path === log.path) || (log.filename && l.filename === log.filename);
              if (!isMatch) return l;
              const nextReqSize = realReqBytes > 0 ? realReqBytes : l.reqSize;
              if (resolvedDetailTokens !== null && resolveLogTokenUsage(l) === null) {
                return {
                  ...l,
                  reqSize: nextReqSize,
                  inputTokens: resolvedDetailTokens.inputTokens,
                  outputTokens: resolvedDetailTokens.outputTokens,
                  thoughtsTokens: resolvedDetailTokens.thoughtsTokens,
                  cachedTokens: resolvedDetailTokens.cachedTokens,
                  totalTokens: resolvedDetailTokens.totalTokens,
                };
              }
              return realReqBytes > 0 ? { ...l, reqSize: nextReqSize } : l;
            })
          );
        }
      })
      .catch((err: any) => {
        if (err.name === 'AbortError') {
          return; // Ignore aborted requests
        }
        setSelectedLog(null);
        setDetailError(t('logs.detailLoadError'));
      })
      .finally(() => {
        if (detailAbortControllerRef.current === controller) {
          setDetailLoading(false);
        }
      });
  };

  const handleDateChange = (date: string) => {
    setSelectedDate(date);
    const hours = Object.keys(tree[date] || {}).sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
    const newHour = hours.length > 0 ? (selectedHour === 'all' ? 'all' : hours[0]) : '';
    setSelectedHour(newHour);
    setPage(1);
    fetchLogs(false, date, newHour, 1, limit);
  };

  const handleHourChange = (hour: string) => {
    setSelectedHour(hour);
    setPage(1);
    fetchLogs(false, selectedDate, hour, 1, limit);
  };

  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    fetchLogs(false, selectedDate, selectedHour, newPage, limit);
  };

  const handleLimitChange = (newLimit: number) => {
    setLimit(newLimit);
    setPage(1);
    fetchLogs(false, selectedDate, selectedHour, 1, newLimit);
  };

  const responseMeta = useMemo(() => {
    return selectedLog
      ? resolveResponsePanelMeta(selectedLog)
      : { protocolLabel: 'Claude' as const, isStream: false };
  }, [selectedLog]);

  // Filter logs locally based on status filter & search string
  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      // Status filtering
      if (statusFilter === '2xx') {
        if (!log.status || log.status < 200 || log.status >= 300) return false;
      } else if (statusFilter === '4xx') {
        if (!log.status || log.status < 400 || log.status >= 500) return false;
      } else if (statusFilter === '5xx') {
        if (!log.status || log.status < 500) return false;
      }

      // Search keyword
      if (searchFilter.trim()) {
        const query = searchFilter.toLowerCase();
        const model = (log.model || '').toLowerCase();
        const path = (log.reqPath || log.path || '').toLowerCase();
        const filename = (log.filename || '').toLowerCase();
        const logId = (log.filename || '')
          .replace(/\.json$/, '')
          .replace(/^\d{4}_/, '')
          .replace(/^transaction_/, '')
          .toLowerCase();
        const account = (log.account || '').toLowerCase();

        if (
          !model.includes(query) &&
          !path.includes(query) &&
          !filename.includes(query) &&
          !logId.includes(query) &&
          !account.includes(query)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [logs, statusFilter, searchFilter]);

  const payloadSize = useMemo(() => calculatePayloadSize(selectedLog), [selectedLog]);
  const detailTokenUsage = useMemo(() => resolveLogTokenUsage(selectedLog), [selectedLog]);

  const formatTokenTooltip = (usage: LogTokenUsage): string => {
    const parts: string[] = [];
    if (usage.inputTokens !== null) {
      parts.push(`${t('logs.tokenTooltipInput', '输入')}: ${usage.inputTokens.toLocaleString()}`);
    }
    if (usage.outputTokens !== null) {
      parts.push(`${t('logs.tokenTooltipOutput', '输出')}: ${usage.outputTokens.toLocaleString()}`);
    }
    if (usage.thoughtsTokens !== null) {
      parts.push(
        `${t('logs.tokenTooltipThoughts', '思考')}: ${usage.thoughtsTokens.toLocaleString()}`
      );
    }
    if (usage.cachedTokens !== null) {
      parts.push(
        `${t('logs.tokenTooltipCached', '缓存命中')}: ${usage.cachedTokens.toLocaleString()}`
      );
    }
    if (usage.totalTokens !== null) {
      parts.push(`${t('logs.tokenTooltipTotal', '总计')}: ${usage.totalTokens.toLocaleString()}`);
    }
    return parts.join(' · ');
  };

  // Copy Claude cURL command for current log
  const handleCopyClaudeCurl = () => {
    if (!selectedLog) return;
    try {
      const origin = window.location.origin;
      const targetUrl = `${origin}${selectedLog.reqPath || '/v1/messages'}`;
      const method = selectedLog.method || 'POST';
      const clientReq = selectedLog.clientRequest;
      const body = clientReq ? JSON.stringify(clientReq, null, 2) : '';
      const apiKeyToUse = adminKey || 'YOUR_API_KEY';

      const curlCmd = `curl -X ${method} "${targetUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-api-key: ${apiKeyToUse}"${
        body ? ` \\\n  -d '${body.replace(/'/g, "'\\''")}'` : ''
      }`;

      navigator.clipboard.writeText(curlCmd);
      setCopiedClaudeCurl(true);
      setTimeout(() => setCopiedClaudeCurl(false), 2000);
    } catch {
      // fallback
    }
  };

  // Copy Upstream cURL command for current log
  const handleCopyGeminiCurl = () => {
    if (!selectedLog) return;
    try {
      const activeServer =
        (upstreamServers || []).find((s: any) => s.enabled) || upstreamServers?.[0];
      let baseUrl = 'https://generativelanguage.googleapis.com';
      if (activeServer) {
        baseUrl = activeServer.url || 'https://generativelanguage.googleapis.com';
      }
      baseUrl = baseUrl.replace(/\/+$/, '');
      const cleanModelName = (
        selectedLog.targetModel ||
        selectedLog.originalModel ||
        'gemini-2.5-pro'
      ).replace(/^models\//, '');
      const reqPath = selectedLog.reqPath || '/v1/messages';
      const isStream = Boolean(selectedLog.isStream || selectedLog.clientRequest?.stream);
      const apiKeyToUse = adminKey || 'YOUR_GEMINI_API_KEY';

      let targetUrl = `${baseUrl}/v1beta/models/${cleanModelName}:generateContent`;
      let method = 'POST';
      let bodyData = selectedLog.upstreamRequest;

      if (reqPath.startsWith('/v1beta/')) {
        targetUrl = `${baseUrl}${reqPath}`;
      } else if (reqPath.startsWith('/v1/models')) {
        method = 'GET';
        if (reqPath === '/v1/models' || reqPath === '/v1/models/') {
          targetUrl = `${baseUrl}/v1beta/models`;
        } else {
          const modelId = reqPath.replace(/^\/v1\/models\/?/, '');
          targetUrl = `${baseUrl}/v1beta/models/${modelId}`;
        }
        bodyData = null;
      } else if (reqPath.includes('count_tokens')) {
        targetUrl = `${baseUrl}/v1beta/models/${cleanModelName}:countTokens`;
      } else if (isStream) {
        targetUrl = `${baseUrl}/v1beta/models/${cleanModelName}:streamGenerateContent?alt=sse`;
      }

      const body = bodyData ? JSON.stringify(bodyData, null, 2) : '';
      const headers = [
        '-H "Content-Type: application/json"',
        `-H "x-goog-api-key: ${apiKeyToUse}"`,
      ];

      const curlCmd = `curl -X ${method} "${targetUrl}" \\\n  ${headers.join(' \\\n  ')}${
        body && method !== 'GET' ? ` \\\n  -d '${body.replace(/'/g, "'\\''")}'` : ''
      }`;

      navigator.clipboard.writeText(curlCmd);
      setCopiedGeminiCurl(true);
      setTimeout(() => setCopiedGeminiCurl(false), 2000);
    } catch {
      // fallback
    }
  };

  // Copy selected log JSON
  const handleCopyJson = () => {
    if (!selectedLog) return;
    try {
      navigator.clipboard.writeText(JSON.stringify(selectedLog, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      // fallback
    }
  };

  return (
    <div className="w-full flex-1 min-h-0 h-full flex flex-col md:flex-row gap-0 items-stretch overflow-hidden bg-[var(--bg-surface)]">
      {/* Left Column (Request Master List) */}
      {!sidebarCollapsed && (
        <div
          className={`w-full md:w-[340px] lg:w-[360px] xl:w-[380px] shrink-0 bg-[var(--bg-sidebar)] md:border-r md:border-[var(--border-subtle)] flex flex-col min-h-0 h-full overflow-hidden transition-all ${
            mobileDetailOpen ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Header Bar (Desktop only, hidden on mobile to avoid duplicate header with App bar) */}
          <div className="hidden md:flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border-subtle)] shrink-0">
            <div className="flex items-center space-x-2">
              <div className="w-6 h-6 rounded-md ui-badge-accent flex items-center justify-center">
                <FileText className="w-3.5 h-3.5" />
              </div>
              <h3 className="font-semibold text-[var(--text-primary)] text-xs font-sans">
                {t('logs.title')}
              </h3>
              {hourCount > 0 && (
                <span className="px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums font-medium ui-badge-accent">
                  {hourCount}
                </span>
              )}
            </div>

            <button
              onClick={() => {
                detailCacheRef.current.clear();
                fetchLogs(true);
              }}
              className="text-xs ui-btn-secondary px-2.5 py-1 flex items-center space-x-1.5"
              title="Refresh logs list"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{t('logs.refresh')}</span>
            </button>
          </div>

          {/* Mobile All-in-One Single-Row Bar (Date/Hour + Status + Search + Refresh) */}
          <div className="flex md:hidden items-center justify-between gap-1 px-3 pt-2.5 pb-2 border-b border-[var(--border-subtle)] shrink-0">
            {isMobileSearchOpen ? (
              <div className="flex items-center gap-1.5 w-full animate-in fade-in duration-150">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="text"
                    autoFocus
                    placeholder={t('logs.searchPlaceholder', 'Filter model / path / filename...')}
                    value={searchFilter}
                    onChange={(e) => setSearchFilter(e.target.value)}
                    className="w-full ui-input pl-7 pr-7 py-1 text-xs"
                  />
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  {searchFilter && (
                    <button
                      onClick={() => setSearchFilter('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchFilter('');
                    setIsMobileSearchOpen(false);
                  }}
                  className="px-2 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                >
                  {t('common.cancel', '取消')}
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                {/* Left: 3 Compact Dropdowns (Date + Hour + Status) */}
                <div className="grid grid-cols-3 gap-1 flex-1 min-w-0">
                  <CustomSelect
                    size="xs"
                    icon={<Calendar className="w-3 h-3" />}
                    value={selectedDate}
                    options={mobileDateOptions}
                    onChange={handleDateChange}
                    className="w-full min-w-0"
                    menuClassName="w-48 max-w-[80vw]"
                    ariaLabel={t('logs.dateLabel')}
                  />
                  <CustomSelect
                    size="xs"
                    icon={<Clock className="w-3 h-3" />}
                    value={selectedHour}
                    options={mobileHourOptions}
                    onChange={handleHourChange}
                    className="w-full min-w-0"
                    menuClassName="w-44 max-w-[80vw]"
                    ariaLabel={t('logs.hourLabel')}
                  />
                  <CustomSelect
                    size="xs"
                    align="right"
                    icon={<Filter className="w-3 h-3" />}
                    value={statusFilter}
                    options={statusOptions}
                    onChange={(val) => setStatusFilter(val as 'all' | '2xx' | '4xx' | '5xx')}
                    className="w-full min-w-0"
                    menuClassName="w-36"
                    triggerClassName={
                      statusFilter === '2xx'
                        ? '!border-[var(--status-success-border)] !bg-[var(--status-success-bg)] !text-[var(--status-success-text)] font-semibold'
                        : statusFilter === '4xx'
                          ? '!border-[var(--status-warning-border)] !bg-[var(--status-warning-bg)] !text-[var(--status-warning-text)] font-semibold'
                          : statusFilter === '5xx'
                            ? '!border-[var(--status-danger-border)] !bg-[var(--status-danger-bg)] !text-[var(--status-danger-text)] font-semibold'
                            : ''
                    }
                    ariaLabel="Filter by HTTP status"
                  />
                </div>

                {/* Right: Actions (Search + Refresh) */}
                <div className="flex items-center space-x-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsMobileSearchOpen(true)}
                    className={`p-1.5 rounded-lg border transition-all ${
                      searchFilter
                        ? 'ui-badge-accent'
                        : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    }`}
                    title={t('logs.searchPlaceholder', '搜索')}
                  >
                    <Search className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      detailCacheRef.current.clear();
                      fetchLogs(true);
                    }}
                    className="p-1.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] transition-all active:scale-95"
                    title="Refresh logs list"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[var(--accent-text)]' : ''}`}
                    />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Desktop Controls (Date & Hour Dropdown Pickers) */}
          <div
            className="hidden md:grid grid-cols-2 gap-2 px-3.5 pt-2.5 mb-2 shrink-0"
            aria-label="Date & Hour Dropdown Pickers"
          >
            <CustomSelect
              size="sm"
              icon={<Calendar className="w-3.5 h-3.5" />}
              value={selectedDate}
              options={dateOptions}
              onChange={handleDateChange}
              title={t('logs.dateLabel')}
              ariaLabel={t('logs.dateLabel')}
            />
            <CustomSelect
              size="sm"
              icon={<Clock className="w-3.5 h-3.5" />}
              value={selectedHour}
              options={hourOptions}
              onChange={handleHourChange}
              title={t('logs.hourLabel')}
              ariaLabel={t('logs.hourLabel')}
            />
          </div>

          {/* Desktop Status Filter Pills & Quick Search */}
          <div className="hidden md:block space-y-2 px-3.5 pb-2.5 border-b border-[var(--border-subtle)] shrink-0">
            <div className="ui-tab-container flex w-full text-[10px] font-medium">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`ui-tab-pill flex-1 py-1 text-center ${statusFilter === 'all' ? 'ui-tab-pill-active' : ''}`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('2xx')}
                className={`ui-tab-pill flex-1 py-1 text-center ${statusFilter === '2xx' ? 'ui-badge-success font-semibold' : 'hover:text-emerald-700 dark:hover:text-emerald-300'}`}
              >
                2xx
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('4xx')}
                className={`ui-tab-pill flex-1 py-1 text-center ${statusFilter === '4xx' ? 'ui-badge-warning font-semibold' : 'hover:text-amber-700 dark:hover:text-amber-300'}`}
              >
                4xx
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('5xx')}
                className={`ui-tab-pill flex-1 py-1 text-center ${statusFilter === '5xx' ? 'ui-badge-danger font-semibold' : 'hover:text-rose-700 dark:hover:text-rose-300'}`}
              >
                5xx
              </button>
            </div>

            <div className="relative">
              <input
                type="text"
                placeholder={t('logs.searchPlaceholder', 'Filter model / path / filename...')}
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="w-full ui-input pl-7 pr-2.5 py-1 text-[11px]"
              />
              <Search className="w-3 h-3 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              {searchFilter && (
                <button
                  onClick={() => setSearchFilter('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] text-[10px]"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Master Log Entries List */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-subtle)] text-xs overscroll-contain">
            {loading ? (
              <div className="flex flex-col items-center justify-center h-48 text-[var(--text-muted)] text-xs space-y-2">
                <RefreshCw className="w-5 h-5 animate-spin text-[var(--accent-text)]" />
                <span>{t('logs.loadingLogs')}</span>
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-[var(--text-muted)] text-xs text-center p-4">
                <FileText className="w-8 h-8 text-[var(--border-hover)] mb-2" />
                <span>{t('logs.noLogsFound')}</span>
              </div>
            ) : (
              filteredLogs.map((log, idx) => {
                const isSelected = selectedFile === log.path;
                const card = formatLogCardItem(log);

                const statusColorClass =
                  card.statusTone === '2xx'
                    ? 'ui-badge-success'
                    : card.statusTone === '4xx'
                      ? 'ui-badge-warning'
                      : card.statusTone === '5xx'
                        ? 'ui-badge-danger'
                        : 'ui-badge-neutral';

                const durationTextClass = getLlmLatencyMetaByTier(card.durationTone).textClass;

                return (
                  <div
                    key={idx}
                    onClick={() => loadDetail(log, true)}
                    className={`px-3.5 py-2.5 cursor-pointer transition-colors relative group ${
                      isSelected
                        ? 'bg-[var(--accent-soft-bg)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {/* Accent active indicator bar on selected item */}
                    {isSelected && <div className="ui-row-indicator" />}

                    {/* Row 1 (Primary Identity) */}
                    <div className="flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center space-x-2 min-w-0 flex-1">
                        {card.statusCode !== null && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md border font-mono text-[11px] font-semibold tabular-nums shrink-0 ${statusColorClass}`}
                          >
                            {card.statusCode}
                          </span>
                        )}
                        <span
                          className="text-xs font-mono font-medium text-[var(--text-primary)] truncate"
                          title={
                            card.isModelMapped
                              ? `${card.originalModel} → ${card.targetModel}`
                              : card.primaryModel
                          }
                        >
                          {card.primaryModel}
                        </span>
                        {card.isStream && (
                          <span className="text-[10px] font-mono font-semibold text-sky-700 dark:text-sky-400 shrink-0">
                            STREAM
                          </span>
                        )}
                      </div>
                      {card.durationText && (
                        <span
                          className={`text-[11px] font-mono font-medium tabular-nums shrink-0 ${durationTextClass}`}
                        >
                          {card.durationText}
                        </span>
                      )}
                    </div>

                    {/* Row 2 (Contextual Metadata) */}
                    <div className="flex items-center justify-between mt-1.5 text-[11px] gap-2">
                      <div className="flex items-center space-x-2 min-w-0 flex-1 text-[var(--text-secondary)]">
                        <span className="shrink-0 font-mono tabular-nums">
                          {card.formattedTime}
                        </span>
                        <span
                          className="font-mono text-[var(--text-secondary)] truncate max-w-[125px]"
                          title={log.reqPath || card.pathLabel}
                        >
                          {card.pathLabel}
                        </span>
                        {card.serverName && (
                          <span
                            className="text-emerald-700 dark:text-emerald-400 font-medium truncate max-w-[100px] shrink-0"
                            title={card.serverName}
                          >
                            {card.serverName}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                        {card.sizeText}
                      </span>
                    </div>

                    {/* Row 3 (Optional Token Usage Summary) */}
                    {card.tokenUsage !== null && (
                      <div className="flex items-center gap-2 mt-1 text-[10px] font-mono tabular-nums text-[var(--text-muted)] overflow-hidden whitespace-nowrap">
                        {isCountTokensOnlyUsage(card.tokenUsage) ? (
                          <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                            <Zap className="w-2.5 h-2.5 shrink-0 text-[var(--text-muted)]" />
                            <span>
                              {formatTokenCount(card.tokenUsage.inputTokens!)}{' '}
                              {t('logs.tokenUnit', 'tok')}
                            </span>
                          </span>
                        ) : (
                          <>
                            {card.tokenUsage.inputTokens !== null && (
                              <span className="text-[var(--text-secondary)] shrink-0">
                                ↑{formatTokenCount(card.tokenUsage.inputTokens)}
                              </span>
                            )}
                            {card.tokenUsage.outputTokens !== null && (
                              <span className="text-[var(--text-secondary)] shrink-0">
                                ↓{formatTokenCount(card.tokenUsage.outputTokens)}
                              </span>
                            )}
                            {card.tokenUsage.thoughtsTokens !== null &&
                              card.tokenUsage.thoughtsTokens > 0 && (
                                <span className="text-purple-700 dark:text-purple-300 shrink-0">
                                  · {t('logs.tokenThoughtsShort', '思')}{' '}
                                  {formatTokenCount(card.tokenUsage.thoughtsTokens)}
                                </span>
                              )}
                            {card.tokenUsage.cachedTokens !== null &&
                              card.tokenUsage.cachedTokens > 0 && (
                                <span className="text-cyan-700 dark:text-cyan-400 shrink-0">
                                  · {t('logs.tokenCachedShort', '缓')}{' '}
                                  {formatTokenCount(card.tokenUsage.cachedTokens)}
                                </span>
                              )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Pagination Bar (Compact Single-Row) */}
          {totalLogs > 0 && (
            <div className="px-3.5 py-2 mt-auto border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-1.5 font-mono text-[11px] text-[var(--text-secondary)] shrink-0">
              <div className="flex items-center space-x-1.5 min-w-0">
                <span className="truncate">
                  {t('logs.showingRange', `{start}-{end}/{total}`)
                    .replace('{start}', String((page - 1) * limit + 1))
                    .replace('{end}', String(Math.min(page * limit, totalLogs)))
                    .replace('{total}', String(totalLogs))}
                </span>
                <CustomSelect
                  size="xs"
                  placement="top"
                  value={String(limit)}
                  options={limitOptions}
                  onChange={(val) => handleLimitChange(Number(val))}
                  className="w-24 shrink-0"
                  ariaLabel="Logs per page"
                />
              </div>

              <div className="flex items-center space-x-1 shrink-0">
                <button
                  disabled={page <= 1 || loading}
                  onClick={() => handlePageChange(page - 1)}
                  className="px-2 py-0.5 rounded-lg ui-btn-secondary disabled:opacity-40 disabled:cursor-not-allowed text-[11px] transition-colors"
                  title={t('logs.prevPage', 'Prev')}
                >
                  ‹
                </button>

                <span className="text-[var(--text-primary)] font-semibold text-[10px] px-1">
                  {page} / {Math.ceil(totalLogs / limit) || 1}
                </span>

                <button
                  disabled={page >= Math.ceil(totalLogs / limit) || loading}
                  onClick={() => handlePageChange(page + 1)}
                  className="px-2 py-0.5 rounded-lg ui-btn-secondary disabled:opacity-40 disabled:cursor-not-allowed text-[11px] transition-colors"
                  title={t('logs.nextPage', 'Next')}
                >
                  ›
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Right Column (Detail Inspector) */}
      <div
        className={`flex-1 min-w-0 bg-[var(--bg-surface)] px-3 sm:px-5 pt-1 sm:pt-1.5 pb-3 flex flex-col min-h-0 h-full overflow-hidden ${
          !mobileDetailOpen ? 'hidden md:flex' : 'flex'
        }`}
      >
        {/* Top Header & Navigation Bar */}
        <div className="flex items-center justify-between mb-2.5 border-b border-[var(--border-subtle)] gap-2.5 shrink-0">
          <div className="flex items-center space-x-2 sm:space-x-3.5 min-w-0">
            {/* Desktop Sidebar toggle button */}
            <button
              type="button"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className={`hidden md:flex h-7 w-7 rounded-lg border text-xs transition-colors items-center justify-center shrink-0 ${
                sidebarCollapsed ? 'ui-badge-accent' : 'ui-btn-secondary'
              }`}
              title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            {/* Subtabs: Payload vs Response vs Chat */}
            <div
              role="tablist"
              className="flex items-center gap-4 sm:gap-5 overflow-x-auto no-scrollbar"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'payload'}
                onClick={() => handleSelectTab('payload')}
                className={`ui-tab-underline py-3 ${
                  activeTab === 'payload' ? 'ui-tab-underline-active' : ''
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                <span className="text-[11px] sm:text-xs">{t('logs.payloadRequest')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'response'}
                onClick={() => handleSelectTab('response')}
                className={`ui-tab-underline py-3 ${
                  activeTab === 'response' ? 'ui-tab-underline-active' : ''
                }`}
              >
                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="text-[11px] sm:text-xs">{t('logs.response')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'chat'}
                onClick={() => handleSelectTab('chat')}
                className={`ui-tab-underline py-3 ${
                  activeTab === 'chat' ? 'ui-tab-underline-active' : ''
                }`}
              >
                <MessageSquare
                  className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'chat' ? 'text-[var(--accent-text)]' : ''}`}
                />
                <span className="text-[11px] sm:text-xs">{t('logs.chatTab', '对话视图')}</span>
              </button>
            </div>
          </div>

          {/* Right Header Actions: Full Transaction JSON */}
          <div className="flex items-center space-x-2 shrink-0">
            {selectedLog && (
              <button
                type="button"
                onClick={handleCopyJson}
                className="px-2 sm:px-2.5 py-1.5 ui-btn-secondary text-[11px] sm:text-xs font-mono flex items-center space-x-1 shrink-0 whitespace-nowrap"
                title="Copy full transaction JSON"
              >
                {copiedJson ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold hidden sm:inline">
                      {t('logs.copied', '已复制')}
                    </span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">JSON</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Single-Line Horizontally Scrollable Metadata Ribbon */}
        {selectedLog && (
          <div className="ui-card-sub px-3 py-1.5 mb-2.5 flex items-center gap-1.5 text-[11px] font-mono shrink-0 overflow-x-auto no-scrollbar whitespace-nowrap">
            {/* 1. Status Code */}
            {selectedLog.status !== null && selectedLog.status !== undefined && (
              <span
                className={`px-2 py-0.5 rounded font-bold border text-[10px] shrink-0 ${
                  selectedLog.status >= 200 && selectedLog.status < 300
                    ? 'ui-badge-success'
                    : selectedLog.status >= 400 && selectedLog.status < 500
                      ? 'ui-badge-warning'
                      : 'ui-badge-danger'
                }`}
              >
                {selectedLog.status} {selectedLog.status === 200 ? 'OK' : ''}
              </span>
            )}

            {/* 2. Method + Request Path */}
            {selectedLog.reqPath && (
              <span
                className="ui-badge-accent px-2 py-0.5 rounded font-medium max-w-[280px] sm:max-w-[360px] truncate inline-flex items-center gap-1 text-[11px] shrink-0"
                title={selectedLog.reqPath}
              >
                <span className="font-bold opacity-75 shrink-0">
                  {selectedLog.method || 'POST'}
                </span>
                <span className="truncate">{selectedLog.reqPath}</span>
              </span>
            )}

            {/* 3. Stream Badge */}
            {selectedLog.isStream && (
              <span className="ui-badge-info px-1.5 py-0.5 rounded font-bold text-[10px] shrink-0">
                STREAM
              </span>
            )}

            {/* 4. Model / Mapping */}
            {selectedLog.originalModel &&
            selectedLog.targetModel &&
            selectedLog.originalModel !== selectedLog.targetModel ? (
              <span
                className="bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 px-2 py-0.5 rounded font-medium max-w-[260px] truncate inline-flex items-center gap-1 text-[11px] shrink-0"
                title={`${selectedLog.originalModel} → ${selectedLog.targetModel}`}
              >
                <span className="truncate">{selectedLog.originalModel}</span>
                <span className="text-purple-700 dark:text-purple-400 shrink-0">→</span>
                <span className="truncate">{selectedLog.targetModel}</span>
              </span>
            ) : selectedLog.targetModel || selectedLog.originalModel ? (
              <span
                className="bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 px-2 py-0.5 rounded font-medium max-w-[180px] truncate text-[11px] shrink-0"
                title={selectedLog.targetModel || selectedLog.originalModel}
              >
                {selectedLog.targetModel || selectedLog.originalModel}
              </span>
            ) : null}

            {/* 5. Server Name Badge */}
            {selectedLog.serverName && (
              <span
                className="ui-badge-success px-2 py-0.5 rounded font-medium max-w-[140px] truncate inline-flex items-center gap-1 text-[11px] shrink-0"
                title={selectedLog.serverName}
              >
                <span className="truncate">{selectedLog.serverName}</span>
              </span>
            )}

            {/* 6. Account */}
            {selectedLog.account && (
              <span
                className="ui-badge-info px-2 py-0.5 rounded font-medium max-w-[200px] truncate inline-flex items-center gap-1 text-[11px] shrink-0"
                title={selectedLog.account}
              >
                <User className="w-3 h-3 inline shrink-0" />
                <span className="truncate">{selectedLog.account}</span>
              </span>
            )}

            {/* 7. Latency */}
            {(() => {
              const detailDuration = formatDurationCompact(selectedLog.durationMs);
              if (!detailDuration.text) return null;
              return (
                <span
                  className={`border px-2 py-0.5 rounded font-medium text-[11px] shrink-0 ${
                    getLlmLatencyMetaByTier(detailDuration.tone).badgeClass
                  }`}
                >
                  {detailDuration.text}
                </span>
              );
            })()}

            {/* 8. Payload Size */}
            {payloadSize && payloadSize.totalBytes > 0 && (
              <span
                className="ui-badge-neutral px-2 py-0.5 rounded inline-flex items-center gap-1 text-[11px] font-mono shrink-0"
                title={t(
                  'logs.reqSizeTooltip',
                  `Req: ${payloadSize.formattedReq} / Res: ${payloadSize.formattedRes}`,
                  {
                    req: payloadSize.formattedReq,
                    res: payloadSize.formattedRes,
                  }
                )}
              >
                <HardDrive className="w-3 h-3 text-[var(--text-muted)] inline shrink-0" />
                <span>{payloadSize.formattedTotal}</span>
              </span>
            )}

            {/* 8b. Token Usage */}
            {detailTokenUsage !== null && (
              <span
                className="ui-badge-neutral px-2 py-0.5 rounded inline-flex items-center gap-1 text-[11px] font-mono tabular-nums shrink-0"
                title={formatTokenTooltip(detailTokenUsage)}
              >
                <Zap className="w-3 h-3 text-[var(--text-muted)] inline shrink-0" />
                {isCountTokensOnlyUsage(detailTokenUsage) ? (
                  <span>
                    {detailTokenUsage.inputTokens!.toLocaleString()} {t('logs.tokenUnit', 'tok')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    {detailTokenUsage.inputTokens !== null && (
                      <span>↑{detailTokenUsage.inputTokens.toLocaleString()}</span>
                    )}
                    {detailTokenUsage.outputTokens !== null && (
                      <span>↓{detailTokenUsage.outputTokens.toLocaleString()}</span>
                    )}
                    {detailTokenUsage.thoughtsTokens !== null &&
                      detailTokenUsage.thoughtsTokens > 0 && (
                        <span className="text-purple-700 dark:text-purple-300">
                          · {t('logs.tokenThoughtsShort', '思')}{' '}
                          {detailTokenUsage.thoughtsTokens.toLocaleString()}
                        </span>
                      )}
                    {detailTokenUsage.cachedTokens !== null &&
                      detailTokenUsage.cachedTokens > 0 && (
                        <span className="text-cyan-700 dark:text-cyan-400">
                          · {t('logs.tokenCachedShort', '缓')}{' '}
                          {detailTokenUsage.cachedTokens.toLocaleString()}
                        </span>
                      )}
                  </span>
                )}
              </span>
            )}

            {/* 9. Timestamp */}
            {selectedLog.timestamp && (
              <span
                className="ui-badge-neutral px-2 py-0.5 rounded text-[11px] shrink-0"
                title={new Date(selectedLog.timestamp).toLocaleString()}
              >
                <Clock className="w-3 h-3 inline mr-1 text-[var(--text-muted)] shrink-0" />
                {new Date(selectedLog.timestamp).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hour12: false,
                })}
              </span>
            )}

            {/* 10. Clickable Log ID Chip */}
            {selectedLog.filename && (
              <div
                onClick={handleCopyDetailFilename}
                className="flex items-center space-x-1 ui-badge-neutral hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] px-2 py-0.5 rounded cursor-pointer transition-colors text-[11px] shrink-0"
                title={`${t('logs.copyFilename', 'Copy filename')}: ${selectedLog.filename}`}
              >
                <FileText className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                <span className="max-w-[130px] truncate">
                  {selectedLog.filename.replace(/^transaction_/, '').replace(/\.json$/, '')}
                </span>
                {copiedDetailFile ? (
                  <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Copy className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                )}
              </div>
            )}
          </div>
        )}

        {/* Content Inspector Panel */}
        {detailLoading ? (
          <div className="flex flex-col items-center justify-center flex-1 text-[var(--text-muted)] text-xs space-y-2">
            <RefreshCw className="w-6 h-6 animate-spin text-[var(--accent-text)]" />
            <span>{t('logs.loadingDetail')}</span>
          </div>
        ) : detailError ? (
          <div className="flex flex-col items-center justify-center flex-1 text-[var(--text-muted)] text-xs space-y-2 p-6 text-center">
            <div className="w-12 h-12 rounded-xl ui-badge-danger flex items-center justify-center mb-2">
              <AlertCircle className="w-6 h-6" />
            </div>
            <span className="text-sm font-semibold text-[var(--text-primary)]">{detailError}</span>
            <span className="text-[var(--text-secondary)] text-xs max-w-sm">
              {t('logs.detailLoadErrorDesc')}
            </span>
          </div>
        ) : selectedLog ? (
          <div
            className={`flex-1 min-h-0 flex flex-col pr-1 ${
              activeTab === 'chat'
                ? 'overflow-y-auto overflow-x-hidden space-y-4'
                : 'overflow-hidden'
            }`}
          >
            {activeTab === 'payload' &&
              (isBodylessLogEntry(selectedLog) ? (
                <div className="flex-1 min-h-0 h-full flex flex-col items-center justify-center p-6 text-center select-none">
                  <div className="max-w-md w-full ui-card-sub rounded-2xl border border-[var(--border-subtle)] p-6 sm:p-8 flex flex-col items-center space-y-4 shadow-xs">
                    <div className="px-3 py-1 rounded-full text-xs font-mono font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400 mr-1.5">
                        {selectedLog?.method || 'GET'}
                      </span>
                      <span>{selectedLog?.reqPath || '/v1/models'}</span>
                    </div>
                    <div className="space-y-1.5">
                      <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                        {t('logs.getNoBodyTitle', '当前 GET 请求无 Body 请求载荷')}
                      </h4>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {t(
                          'logs.getNoBodyDesc',
                          '此类元数据查询接口通过 HTTP GET 发起调用，不包含客户端或上游 JSON 请求体，请在「响应结果」标签页中查看返回数据。'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectTab('response')}
                      className="ui-btn-primary px-4 py-2 text-xs font-medium rounded-xl flex items-center space-x-1.5 transition-all shadow-xs hover:shadow-md cursor-pointer"
                    >
                      <ArrowDownLeft className="w-4 h-4" />
                      <span>{t('logs.goToResponse', '查看响应数据')}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
                  {/* Dedicated Payload Sub-Toolbar */}
                  <div className="flex items-center justify-between mb-2 shrink-0">
                    {/* Desktop 3-Way Layout Switcher */}
                    <div className="hidden md:flex ui-tab-container p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setDesktopPayloadLayout('split')}
                        className={`ui-tab-pill px-2 py-0.5 text-[11px] font-medium transition-all whitespace-nowrap ${
                          desktopPayloadLayout === 'split' ? 'ui-tab-pill-active font-semibold' : ''
                        }`}
                      >
                        {t('logs.splitView', '双栏对比')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDesktopPayloadLayout('client')}
                        className={`ui-tab-pill px-2 py-0.5 text-[11px] font-medium transition-all whitespace-nowrap ${
                          desktopPayloadLayout === 'client'
                            ? 'ui-tab-pill-active font-semibold'
                            : ''
                        }`}
                      >
                        {t('logs.singleClientView', t('logs.clientReqTab', '仅客户端'))}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDesktopPayloadLayout('upstream')}
                        className={`ui-tab-pill px-2 py-0.5 text-[11px] font-medium transition-all whitespace-nowrap ${
                          desktopPayloadLayout === 'upstream'
                            ? 'ui-tab-pill-active font-semibold'
                            : ''
                        }`}
                      >
                        {t('logs.singleUpstreamView', t('logs.upstreamReqTab', '仅上游'))}
                      </button>
                    </div>

                    {/* Mobile 2-Way Subtab Switcher */}
                    <div className="flex md:hidden ui-tab-container p-0.5 text-[11px] w-full">
                      <button
                        type="button"
                        onClick={() => setMobilePayloadSubtab('client')}
                        className={`ui-tab-pill flex-1 text-center py-0.5 text-[11px] font-medium transition-all whitespace-nowrap ${
                          mobilePayloadSubtab === 'client' ? 'ui-tab-pill-active font-semibold' : ''
                        }`}
                      >
                        {t('logs.clientReqTab', '客户端请求')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMobilePayloadSubtab('upstream')}
                        className={`ui-tab-pill flex-1 text-center py-0.5 text-[11px] font-medium transition-all whitespace-nowrap ${
                          mobilePayloadSubtab === 'upstream'
                            ? 'ui-tab-pill-active font-semibold'
                            : ''
                        }`}
                      >
                        {t('logs.upstreamReqTab', '上游请求')}
                      </button>
                    </div>
                  </div>

                  <div
                    className={`flex-1 min-h-0 h-full overflow-hidden ${
                      desktopPayloadLayout === 'split'
                        ? 'grid grid-cols-1 md:grid-cols-2 gap-3.5'
                        : 'flex flex-col'
                    }`}
                  >
                    {/* Left Column / Full-Width: Claude Client Request */}
                    <div
                      className={`min-h-0 h-full flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-1 ${
                        mobilePayloadSubtab === 'client' ? 'flex' : 'hidden'
                      } ${
                        desktopPayloadLayout === 'split' || desktopPayloadLayout === 'client'
                          ? 'md:flex'
                          : 'md:hidden'
                      }`}
                    >
                      {/* VS Code Style Header Bar */}
                      <div className="flex items-center justify-between px-3 py-1.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] shrink-0 select-none">
                        <div className="flex items-center space-x-1.5 text-[11px] font-semibold text-[var(--accent-text)] min-w-0 truncate pr-2">
                          <span className="w-2 h-2 rounded-full bg-[var(--accent-text)] shrink-0" />
                          <span className="truncate">{t('logs.claudeClientReq')}</span>
                        </div>
                        <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0 whitespace-nowrap">
                          {clientViewMode === 'preview' && (
                            <button
                              type="button"
                              onClick={() =>
                                setClientExpandCmd((prev) => nextJsonTreeExpandCommand(prev))
                              }
                              className="p-1 rounded-lg ui-btn-secondary text-[10px] transition-colors shrink-0"
                              title={
                                clientExpandCmd.version > 0 &&
                                clientExpandCmd.action === 'expandAll'
                                  ? t('logs.collapseAll', '全部折叠')
                                  : t('logs.expandAll', '全部展开')
                              }
                            >
                              <ChevronsUpDown className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleCopyPanelJson(selectedLog.clientRequest, 'client')}
                            className="p-1 rounded-lg ui-btn-secondary text-[10px] font-mono flex items-center justify-center shrink-0"
                            title={t('logs.copy', '复制 JSON')}
                          >
                            {copiedClientReqJson ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <div className="w-[1px] h-3 bg-[var(--border-subtle)] shrink-0" />

                          {/* View Mode Pill */}
                          <div className="ui-tab-container text-[10px] font-medium p-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setClientViewMode('preview')}
                              className={`ui-tab-pill px-1.5 py-0.5 rounded-md flex items-center space-x-1 whitespace-nowrap ${
                                clientViewMode === 'preview'
                                  ? 'ui-tab-pill-active font-semibold'
                                  : ''
                              }`}
                            >
                              <Eye className="w-3 h-3 shrink-0" />
                              <span>{t('logs.previewShort', '预览')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setClientViewMode('raw')}
                              className={`ui-tab-pill px-1.5 py-0.5 rounded-md flex items-center space-x-1 whitespace-nowrap ${
                                clientViewMode === 'raw' ? 'ui-tab-pill-active font-semibold' : ''
                              }`}
                            >
                              <Code className="w-3 h-3 shrink-0" />
                              <span>{t('logs.rawShort', 'JSON')}</span>
                            </button>
                          </div>

                          <div className="w-[1px] h-3 bg-[var(--border-subtle)] shrink-0" />

                          {/* Action: Client cURL */}
                          <button
                            type="button"
                            onClick={handleCopyClaudeCurl}
                            className="px-1.5 py-1 rounded-lg ui-btn-secondary text-[10px] font-mono flex items-center space-x-1 shrink-0 whitespace-nowrap"
                            title={t('logs.copyClaudeCurl', 'Client cURL')}
                          >
                            {copiedClaudeCurl ? (
                              <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <Terminal className="w-3 h-3 text-[var(--accent-text)] shrink-0" />
                            )}
                            <span>cURL</span>
                          </button>
                        </div>
                      </div>

                      {/* Body Viewport */}
                      <div className="flex-1 min-h-0 overflow-hidden">
                        {clientViewMode === 'preview' ? (
                          <JsonTreeView
                            data={selectedLog.clientRequest}
                            hideHeader
                            expandCommand={clientExpandCmd}
                          />
                        ) : (
                          <Editor
                            height="100%"
                            language="json"
                            theme={monacoTheme}
                            beforeMount={defineGeminiProxyTheme}
                            value={JSON.stringify(selectedLog.clientRequest, null, 2)}
                            options={{
                              readOnly: true,
                              minimap: { enabled: false },
                              fontSize: 12,
                              scrollBeyondLastLine: false,
                              lineNumbers: 'on',
                              folding: true,
                              automaticLayout: true,
                            }}
                          />
                        )}
                      </div>
                    </div>

                    {/* Right Column / Full-Width: Gemini Upstream Request */}
                    <div
                      className={`min-h-0 h-full flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-1 ${
                        mobilePayloadSubtab === 'upstream' ? 'flex' : 'hidden'
                      } ${
                        desktopPayloadLayout === 'split' || desktopPayloadLayout === 'upstream'
                          ? 'md:flex'
                          : 'md:hidden'
                      }`}
                    >
                      {/* VS Code Style Header Bar */}
                      <div className="flex items-center justify-between px-3 py-1.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] shrink-0 select-none">
                        <div className="flex items-center space-x-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 min-w-0 truncate pr-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                          <span className="truncate">{t('logs.geminiUpstreamReq')}</span>
                        </div>
                        <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0 whitespace-nowrap">
                          {upstreamViewMode === 'preview' && (
                            <button
                              type="button"
                              onClick={() =>
                                setUpstreamExpandCmd((prev) => nextJsonTreeExpandCommand(prev))
                              }
                              className="p-1 rounded-lg ui-btn-secondary text-[10px] transition-colors shrink-0"
                              title={
                                upstreamExpandCmd.version > 0 &&
                                upstreamExpandCmd.action === 'expandAll'
                                  ? t('logs.collapseAll', '全部折叠')
                                  : t('logs.expandAll', '全部展开')
                              }
                            >
                              <ChevronsUpDown className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              handleCopyPanelJson(selectedLog.upstreamRequest, 'upstream')
                            }
                            className="p-1 rounded-lg ui-btn-secondary text-[10px] font-mono flex items-center justify-center shrink-0"
                            title={t('logs.copy', '复制 JSON')}
                          >
                            {copiedUpstreamReqJson ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <div className="w-[1px] h-3 bg-[var(--border-subtle)] shrink-0" />

                          {/* View Mode Pill */}
                          <div className="ui-tab-container text-[10px] font-medium p-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setUpstreamViewMode('preview')}
                              className={`ui-tab-pill px-1.5 py-0.5 rounded-md flex items-center space-x-1 whitespace-nowrap ${
                                upstreamViewMode === 'preview'
                                  ? 'ui-tab-pill-active font-semibold'
                                  : ''
                              }`}
                            >
                              <Eye className="w-3 h-3 shrink-0" />
                              <span>{t('logs.previewShort', '预览')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setUpstreamViewMode('raw')}
                              className={`ui-tab-pill px-1.5 py-0.5 rounded-md flex items-center space-x-1 whitespace-nowrap ${
                                upstreamViewMode === 'raw' ? 'ui-tab-pill-active font-semibold' : ''
                              }`}
                            >
                              <Code className="w-3 h-3 shrink-0" />
                              <span>{t('logs.rawShort', 'JSON')}</span>
                            </button>
                          </div>

                          <div className="w-[1px] h-3 bg-[var(--border-subtle)] shrink-0" />

                          {/* Action: Upstream cURL */}
                          <button
                            type="button"
                            onClick={handleCopyGeminiCurl}
                            className="px-1.5 py-1 rounded-lg ui-btn-secondary text-[10px] font-mono flex items-center space-x-1 shrink-0 whitespace-nowrap"
                            title={t('logs.copyGeminiCurl', 'Upstream cURL')}
                          >
                            {copiedGeminiCurl ? (
                              <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <Terminal className="w-3 h-3 text-emerald-700 dark:text-emerald-400 shrink-0" />
                            )}
                            <span>cURL</span>
                          </button>
                        </div>
                      </div>

                      {/* Body Viewport */}
                      <div className="flex-1 min-h-0 overflow-hidden">
                        {upstreamViewMode === 'preview' ? (
                          <JsonTreeView
                            data={selectedLog.upstreamRequest}
                            hideHeader
                            expandCommand={upstreamExpandCmd}
                          />
                        ) : (
                          <Editor
                            height="100%"
                            language="json"
                            theme={monacoTheme}
                            beforeMount={defineGeminiProxyTheme}
                            value={JSON.stringify(selectedLog.upstreamRequest, null, 2)}
                            options={{
                              readOnly: true,
                              minimap: { enabled: false },
                              fontSize: 12,
                              scrollBeyondLastLine: false,
                              lineNumbers: 'on',
                              folding: true,
                              automaticLayout: true,
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}

            {activeTab === 'response' && (
              <div className="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
                <div className="flex-1 min-h-0 h-full flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  {/* Unified Header */}
                  <div className="flex items-center justify-between px-3 py-1.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] shrink-0 select-none">
                    <div className="flex items-center space-x-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400 min-w-0 truncate pr-2">
                      <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                      <span className="truncate">
                        {responseMeta.protocolLabel === 'Gemini'
                          ? t('logs.geminiUpstreamRes', '上游响应')
                          : t('logs.claudeFinalRes', '客户端响应')}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-mono font-medium ui-badge-accent shrink-0">
                        {responseMeta.protocolLabel}
                      </span>
                      {responseMeta.isStream && (
                        <span className="text-[9px] ui-badge-success px-1.5 py-0.5 rounded font-semibold font-mono shrink-0">
                          SSE Stream
                        </span>
                      )}
                    </div>
                    <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0 whitespace-nowrap">
                      {responseViewMode === 'preview' && !responseMeta.isStream && (
                        <button
                          type="button"
                          onClick={() =>
                            setResponseExpandCmd((prev) => nextJsonTreeExpandCommand(prev))
                          }
                          className="p-1 rounded-lg ui-btn-secondary text-[10px] transition-colors shrink-0"
                          title={
                            responseExpandCmd.version > 0 &&
                            responseExpandCmd.action === 'expandAll'
                              ? t('logs.collapseAll', '全部折叠')
                              : t('logs.expandAll', '全部展开')
                          }
                        >
                          <ChevronsUpDown className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* Copy Response JSON button */}
                      <button
                        type="button"
                        onClick={() => handleCopyPanelJson(selectedLog.response, 'response')}
                        className="p-1 rounded-lg ui-btn-secondary text-[10px] font-mono flex items-center justify-center shrink-0"
                        title={t('logs.copy', '复制 JSON')}
                      >
                        {copiedResponseJson ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <div className="w-[1px] h-3 bg-[var(--border-subtle)] shrink-0" />

                      {/* View Mode Pill */}
                      <div className="ui-tab-container text-[10px] font-medium p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setResponseViewMode('preview')}
                          className={`ui-tab-pill px-1.5 py-0.5 rounded-md flex items-center space-x-1 whitespace-nowrap ${
                            responseViewMode === 'preview' ? 'ui-tab-pill-active font-semibold' : ''
                          }`}
                        >
                          <Eye className="w-3 h-3 shrink-0" />
                          <span>{t('logs.previewShort', '预览')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setResponseViewMode('raw')}
                          className={`ui-tab-pill px-1.5 py-0.5 rounded-md flex items-center space-x-1 whitespace-nowrap ${
                            responseViewMode === 'raw' ? 'ui-tab-pill-active font-semibold' : ''
                          }`}
                        >
                          <Code className="w-3 h-3 shrink-0" />
                          <span>{t('logs.rawShort', 'JSON')}</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Body Viewport */}
                  <div className="flex-1 min-h-0 overflow-hidden">
                    {responseViewMode === 'preview' ? (
                      responseMeta.isStream ? (
                        <div
                          ref={responseScrollContainerRef}
                          className="flex-1 min-h-0 h-full overflow-y-auto p-3"
                        >
                          <SseStreamPreview streamData={selectedLog.response} />
                        </div>
                      ) : (
                        <JsonTreeView
                          data={selectedLog.response}
                          hideHeader
                          expandCommand={responseExpandCmd}
                        />
                      )
                    ) : (
                      <Editor
                        height="100%"
                        language="json"
                        theme={monacoTheme}
                        beforeMount={defineGeminiProxyTheme}
                        value={JSON.stringify(selectedLog.response, null, 2)}
                        options={{
                          readOnly: true,
                          minimap: { enabled: false },
                          fontSize: 12,
                          scrollBeyondLastLine: false,
                          lineNumbers: 'on',
                          folding: true,
                          automaticLayout: true,
                        }}
                      />
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'chat' && <ConversationView log={selectedLog} />}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center flex-1 text-[var(--text-muted)] text-xs space-y-3">
            <div className="w-12 h-12 rounded-xl ui-brand-medallion flex items-center justify-center">
              <FileText className="w-5 h-5 text-[var(--accent-text)]" />
            </div>
            <span>{t('logs.selectPrompt')}</span>
          </div>
        )}
      </div>
    </div>
  );
}
