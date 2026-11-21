import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Send,
  Square,
  Sparkles,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Trash2,
  RotateCcw,
  Code2,
  Clock,
  AlertCircle,
  X,
  Eye,
  EyeOff,
  User,
  Bot,
  Plus,
  MessageSquare,
  PanelLeft,
  Search,
  Globe,
  ExternalLink,
  Edit3,
  Paperclip,
  FileText,
  FileCode,
  Maximize2,
  MoreHorizontal,
  Download,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { useToast } from './ToastContext';
import {
  PlaygroundAttachment,
  readFileAsAttachment,
  formatFileSize,
} from '../utils/fileAttachmentHelper';
import {
  PLAYGROUND_DEFAULT_MODELS,
  PLAYGROUND_CUSTOM_MODEL_VALUE,
  PLAYGROUND_SAMPLING_PRESETS,
  resolvePlaygroundSamplingPreset,
  calculateSessionTotalTokens,
  buildTurnScrollbarItems,
  generatePlaygroundCodeSnippet,
  PlaygroundCodeLanguage,
  PlaygroundChatTurn,
  PlaygroundRunSettings,
  GroundingMetadata,
  PlaygroundChatSession,
  buildPlaygroundRequest,
  extractSseDataDelta,
  extractNonStreamResult,
  parseStreamingFallbackPayload,
  buildPlaygroundCurlCommand,
  createPlaygroundSession,
  deriveSessionTitleFromTurns,
  formatSystemInstructionPreview,
  buildPlaygroundModelSelectOptions,
  upsertPlaygroundSession,
  loadPlaygroundSessionsFromStorage,
  savePlaygroundSessionsToStorage,
} from '../utils/playgroundChatHelper';
import {
  isMobileScreenOrDevice,
  getInitialPlaygroundSettingsOpen,
  getInitialPlaygroundHistoryOpen,
  resolvePlaygroundDrawerToggle,
  syncMobileVisualViewport,
  resetMobileViewportScrollAndScale,
  syncChatContainerScrollToBottom,
} from '../utils/mobileViewportHelper';
import MarkdownContent from './chat/MarkdownContent';
import ThinkingBlock from './chat/ThinkingBlock';
import CustomSelect from './CustomSelect';

interface GroundingSourcesBlockProps {
  metadata: GroundingMetadata;
}

const GroundingSourcesBlock: React.FC<GroundingSourcesBlockProps> = ({ metadata }) => {
  const [expanded, setExpanded] = useState<boolean>(false);
  const { t } = useTranslation();
  const chunks = metadata.groundingChunks || [];
  const queries = metadata.webSearchQueries || [];
  const count = chunks.length || queries.length;

  if (count === 0) return null;

  return (
    <div className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/60 text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors cursor-pointer select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Search className="w-3 h-3 text-blue-500 shrink-0" />
          <span className="font-semibold">{t('playground.searchSources', 'Sources')}</span>
          <span className="text-[10px] text-[var(--text-muted)] font-mono">({count})</span>
        </div>
        <ChevronRight
          className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 shrink-0 ${
            expanded ? 'rotate-90' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="px-3 pb-2.5 pt-1 border-t border-[var(--border-subtle)]/70 space-y-2">
          {queries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-[var(--text-muted)] font-medium">
                {t('playground.searchQueries', 'Search Queries')}:
              </span>
              {queries.map((q, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-blue-500/10 text-blue-600 dark:text-blue-300 border border-blue-500/20"
                >
                  <Search className="w-2.5 h-2.5 opacity-60" />
                  <span>{q}</span>
                </span>
              ))}
            </div>
          )}

          {chunks.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
              {chunks.map((chunk, idx) => {
                const uri = chunk.web?.uri || '';
                const title = chunk.web?.title?.trim() || uri || `Source #${idx + 1}`;
                let hostname = '';
                try {
                  if (uri) hostname = new URL(uri).hostname.replace(/^www\./, '');
                } catch {
                  hostname = '';
                }

                return (
                  <a
                    key={idx}
                    href={uri || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start justify-between gap-2 p-2 rounded-lg bg-[var(--bg-surface)] hover:bg-blue-500/[0.06] border border-[var(--border-subtle)] hover:border-blue-500/30 transition-all text-[11px] group min-w-0"
                    title={title}
                  >
                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="font-medium text-[var(--text-primary)] group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                        {title}
                      </span>
                      {hostname && (
                        <span className="text-[10px] text-[var(--text-muted)] font-mono truncate mt-0.5">
                          {hostname}
                        </span>
                      )}
                    </div>
                    <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-blue-500 shrink-0 mt-0.5" />
                  </a>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export interface PlaygroundViewProps {
  adminKey?: string;
  onMobileBack?: () => void;
}

export const PlaygroundView: React.FC<PlaygroundViewProps> = ({ adminKey, onMobileBack }) => {
  const { t } = useTranslation();
  const { info: showInfoToast, warning: showWarningToast } = useToast();

  // Multi-session state initialization
  const initialSessionsRef = useRef<PlaygroundChatSession[] | null>(null);
  if (initialSessionsRef.current === null) {
    const loaded = loadPlaygroundSessionsFromStorage();
    initialSessionsRef.current = loaded.length > 0 ? loaded : [createPlaygroundSession()];
  }
  const firstSession = initialSessionsRef.current[0] || createPlaygroundSession();

  const [sessions, setSessions] = useState<PlaygroundChatSession[]>(initialSessionsRef.current);
  const [activeSessionId, setActiveSessionId] = useState<string>(firstSession.id);

  // Active session parameters
  const [searchEnabled, setSearchEnabled] = useState<boolean>(Boolean(firstSession.searchEnabled));
  const [model, setModel] = useState<string>(firstSession.model);
  const [isCustomModel, setIsCustomModel] = useState<boolean>(firstSession.isCustomModel);
  const [customModelName, setCustomModelName] = useState<string>(firstSession.customModelName);
  const [thinkingEnabled, setThinkingEnabled] = useState<boolean>(firstSession.thinkingEnabled);
  const [stream, setStream] = useState<boolean>(firstSession.stream);
  const [temperature, setTemperature] = useState<number>(firstSession.temperature);
  const [maxTokens, setMaxTokens] = useState<number>(firstSession.maxTokens);
  const [apiKey, setApiKey] = useState<string>('');
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [turns, setTurns] = useState<PlaygroundChatTurn[]>(firstSession.turns);
  const [systemInstruction, setSystemInstruction] = useState<string>(
    firstSession.systemInstruction
  );
  const [sessionTitle, setSessionTitle] = useState<string>(firstSession.title);
  const [isCustomTitle, setIsCustomTitle] = useState<boolean>(Boolean(firstSession.isCustomTitle));

  // History sidebar & Title edit states (AI Studio style: History starts collapsed)
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(() =>
    getInitialPlaygroundHistoryOpen()
  );
  const [historySearch, setHistorySearch] = useState<string>('');
  const [isEditingTitle, setIsEditingTitle] = useState<boolean>(false);
  const [editingTitleText, setEditingTitleText] = useState<string>('');

  // UI state & panels (Desktop starts with Run Settings open; Mobile starts with both closed)
  const [inputPrompt, setInputPrompt] = useState<string>('');
  const [isSystemOpen, setIsSystemOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(() =>
    getInitialPlaygroundSettingsOpen()
  );
  const [isToolsGroupOpen, setIsToolsGroupOpen] = useState<boolean>(true);
  const [isAdvancedGroupOpen, setIsAdvancedGroupOpen] = useState<boolean>(false);
  const [isRawMode, setIsRawMode] = useState<boolean>(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState<boolean>(false);
  const [isToolsPopoverOpen, setIsToolsPopoverOpen] = useState<boolean>(false);
  const [isCodeModalOpen, setIsCodeModalOpen] = useState<boolean>(false);
  const [codeLanguage, setCodeLanguage] = useState<PlaygroundCodeLanguage>('curl');
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  // Turn inline editing state
  const [editingTurnId, setEditingTurnId] = useState<string | null>(null);
  const [editingTurnText, setEditingTurnText] = useState<string>('');

  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const chatContainerRef = useRef<HTMLDivElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const promptFocusTimersRef = useRef<number[]>([]);

  // Multimodal file attachments state
  const [stagedAttachments, setStagedAttachments] = useState<PlaygroundAttachment[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Esc key closes image lightbox preview and menus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewImageUrl) setPreviewImageUrl(null);
        if (isCodeModalOpen) setIsCodeModalOpen(false);
        if (isMoreMenuOpen) setIsMoreMenuOpen(false);
        if (isToolsPopoverOpen) setIsToolsPopoverOpen(false);
        if (editingTurnId) setEditingTurnId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewImageUrl, isCodeModalOpen, isMoreMenuOpen, isToolsPopoverOpen, editingTurnId]);

  const handleFilesUpload = async (files: FileList | File[]) => {
    const fileArray = Array.from(files);
    for (const file of fileArray) {
      try {
        const att = await readFileAsAttachment(file);
        setStagedAttachments((prev) => [...prev, att]);
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : t('playground.fileSizeExceeded', `File "${file.name}" exceeds 5MB limit`, {
                name: file.name,
              });
        showWarningToast(
          t('playground.fileSizeExceeded', `File "${file.name}" exceeds 5MB limit`, {
            name: file.name,
          }) || msg
        );
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData && e.clipboardData.files && e.clipboardData.files.length > 0) {
      e.preventDefault();
      void handleFilesUpload(e.clipboardData.files);
      return;
    }

    const text = e.clipboardData?.getData('text/plain') || '';
    if (text.length > 25000) {
      e.preventDefault();
      const now = new Date();
      const month = now.toLocaleString('en-US', { month: 'long' });
      const day = String(now.getDate()).padStart(2, '0');
      const minute = String(now.getMinutes()).padStart(2, '0');
      const meridiem = now.getHours() < 12 ? 'AM' : 'PM';
      const name = `Paste ${month} ${day}, ${now.getFullYear()} - ${now.getHours() % 12 || 12}:${minute}${meridiem}.txt`;
      const file = new File([text], name, { type: 'text/plain' });
      void handleFilesUpload([file]);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFilesUpload(e.dataTransfer.files);
    }
  };

  const handleInlineText = (attId: string) => {
    const att = stagedAttachments.find((a) => a.id === attId);
    if (att && att.textContent) {
      setInputPrompt((prev) => (prev ? `${prev}\n\n${att.textContent}` : att.textContent || ''));
      setStagedAttachments((prev) => prev.filter((a) => a.id !== attId));
    }
  };

  const effectiveModel = isCustomModel
    ? customModelName.trim() || 'gemini-flash-lite-latest'
    : model;

  const currentRunSettings: PlaygroundRunSettings = {
    model: effectiveModel,
    temperature,
    maxTokens,
    stream,
    thinkingEnabled,
    searchEnabled,
    systemInstruction,
    apiKey,
    adminKey,
  };

  // Model select options
  const modelSelectOptions = useMemo(
    () =>
      buildPlaygroundModelSelectOptions(
        PLAYGROUND_DEFAULT_MODELS,
        t('playground.customModel', 'Custom Model')
      ),
    [t]
  );

  const selectModelValue = isCustomModel ? PLAYGROUND_CUSTOM_MODEL_VALUE : model;

  // Derived display title
  const displayTitle = useMemo(() => {
    if (isCustomTitle && sessionTitle.trim()) {
      return sessionTitle.trim();
    }
    return deriveSessionTitleFromTurns(turns, t('playground.untitledChat', 'New Chat'));
  }, [isCustomTitle, sessionTitle, turns, t]);

  // System instruction single-line preview for collapsed card
  const systemInstructionPreview = useMemo(
    () => formatSystemInstructionPreview(systemInstruction, 60),
    [systemInstruction]
  );

  // Total session tokens badge count
  const totalTokens = useMemo(() => calculateSessionTotalTokens(turns), [turns]);

  // Items scrollbar navigation items
  const scrollbarItems = useMemo(
    () => buildTurnScrollbarItems(turns, t('playground.userRole', 'User')),
    [turns, t]
  );

  // Active sampling preset
  const activeSamplingPreset = useMemo(
    () => resolvePlaygroundSamplingPreset(temperature),
    [temperature]
  );

  // Mutual-exclusion drawer toggle handler for mobile & desktop
  const handleToggleDrawer = (target: 'history' | 'settings') => {
    const next = resolvePlaygroundDrawerToggle(
      target,
      { isHistoryOpen, isSettingsOpen },
      isMobileScreenOrDevice()
    );
    setIsHistoryOpen(next.isHistoryOpen);
    setIsSettingsOpen(next.isSettingsOpen);
  };

  // Synchronize changes in active session into sessions array & localStorage
  useEffect(() => {
    if (isStreaming) return;

    setSessions((prevSessions) => {
      const existing = prevSessions.find((s) => s.id === activeSessionId);
      if (!existing) return prevSessions;

      const turnsEqual = existing.turns === turns;
      const settingsEqual =
        Boolean(existing.searchEnabled) === searchEnabled &&
        existing.model === model &&
        existing.isCustomModel === isCustomModel &&
        existing.customModelName === customModelName &&
        existing.thinkingEnabled === thinkingEnabled &&
        existing.stream === stream &&
        existing.temperature === temperature &&
        existing.maxTokens === maxTokens &&
        existing.systemInstruction === systemInstruction &&
        existing.title === sessionTitle &&
        Boolean(existing.isCustomTitle) === Boolean(isCustomTitle);

      if (turnsEqual && settingsEqual) {
        return prevSessions;
      }

      const effectiveTitle =
        isCustomTitle && sessionTitle.trim()
          ? sessionTitle.trim()
          : deriveSessionTitleFromTurns(turns, t('playground.untitledChat', 'New Chat'));

      const updated: PlaygroundChatSession = {
        ...existing,
        title: effectiveTitle,
        isCustomTitle,
        updatedAt: Date.now(),
        protocol: 'gemini',
        searchEnabled,
        model,
        isCustomModel,
        customModelName,
        temperature,
        maxTokens,
        stream,
        thinkingEnabled,
        systemInstruction,
        turns,
      };

      const nextList = upsertPlaygroundSession(prevSessions, updated);
      savePlaygroundSessionsToStorage(nextList);
      return nextList;
    });
  }, [
    isStreaming,
    activeSessionId,
    searchEnabled,
    model,
    isCustomModel,
    customModelName,
    thinkingEnabled,
    stream,
    temperature,
    maxTokens,
    systemInstruction,
    turns,
    sessionTitle,
    isCustomTitle,
    t,
  ]);

  const wasStreamingRef = useRef<boolean>(false);

  // Scroll chat container to bottom without mobile viewport DOM thrashing
  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const container = chatContainerRef.current;
    if (!container) return;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    if (behavior === 'smooth' && typeof container.scrollTo === 'function') {
      container.scrollTo({ top: maxScrollTop, behavior: 'smooth' });
    } else {
      container.scrollTop = maxScrollTop;
    }
  }, []);

  const syncMobileKeyboardViewportAndScroll = useCallback(() => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      syncMobileVisualViewport(window, document);
    }
    if (chatContainerRef.current) {
      syncChatContainerScrollToBottom(chatContainerRef.current, 'auto');
    }
  }, []);

  // Scroll chat container to bottom during streaming or when new turns added
  useEffect(() => {
    const justFinishedStreaming = wasStreamingRef.current && !isStreaming;
    wasStreamingRef.current = isStreaming;

    if (isStreaming || turns.length > 0) {
      scrollChatToBottom(isStreaming || justFinishedStreaming ? 'auto' : 'smooth');
    }
  }, [turns, isStreaming, scrollChatToBottom]);

  // Keep chat stream pinned to bottom when visual viewport shrinks (e.g. mobile keyboard opens)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleViewportResize = () => {
      if (turns.length > 0 || isStreaming) {
        syncMobileKeyboardViewportAndScroll();
      }
    };

    window.visualViewport?.addEventListener('resize', handleViewportResize);

    return () => {
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
    };
  }, [turns.length, isStreaming, syncMobileKeyboardViewportAndScroll]);

  // Clean up focus timers on unmount
  useEffect(() => {
    return () => {
      promptFocusTimersRef.current.forEach((id) => clearTimeout(id));
      promptFocusTimersRef.current = [];
    };
  }, []);

  // Handle prompt input focus to smoothly scroll chat along with software keyboard slide-up
  const handlePromptFocus = () => {
    syncMobileKeyboardViewportAndScroll();
    promptFocusTimersRef.current.forEach((id) => clearTimeout(id));
    promptFocusTimersRef.current = [
      window.setTimeout(() => syncMobileKeyboardViewportAndScroll(), 60),
      window.setTimeout(() => syncMobileKeyboardViewportAndScroll(), 180),
      window.setTimeout(() => syncMobileKeyboardViewportAndScroll(), 320),
    ];
  };

  // Handle prompt input blur to reset scale/viewport and clamp chat scroll as software keyboard slides down
  const handlePromptBlur = () => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      resetMobileViewportScrollAndScale(window, document);
    }
    syncMobileKeyboardViewportAndScroll();
    promptFocusTimersRef.current.forEach((id) => clearTimeout(id));
    promptFocusTimersRef.current = [
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        syncMobileKeyboardViewportAndScroll();
      }, 60),
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        syncMobileKeyboardViewportAndScroll();
      }, 180),
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        syncMobileKeyboardViewportAndScroll();
      }, 320),
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        syncMobileKeyboardViewportAndScroll();
      }, 480),
    ];
  };

  // Stop active generation
  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
  };

  // Model selection handlers
  const handleSelectModel = (selected: string) => {
    setIsCustomModel(false);
    setModel(selected);
  };

  const handleSelectCustomModel = () => {
    setIsCustomModel(true);
    if (!customModelName && model) {
      setCustomModelName(model);
    }
  };

  const handleModelDropdownChange = (val: string) => {
    if (val === PLAYGROUND_CUSTOM_MODEL_VALUE) {
      handleSelectCustomModel();
    } else {
      handleSelectModel(val);
    }
  };

  // Title renaming handlers
  const handleStartRename = () => {
    setEditingTitleText(displayTitle);
    setIsEditingTitle(true);
    setTimeout(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }, 50);
  };

  const handleSaveTitle = () => {
    const trimmed = editingTitleText.trim();
    if (trimmed) {
      setIsCustomTitle(true);
      setSessionTitle(trimmed);
    } else {
      setIsCustomTitle(false);
      setSessionTitle('');
    }
    setIsEditingTitle(false);
  };

  // Session lifecycle actions
  const handleNewChat = () => {
    if (isStreaming) {
      handleStop();
    }
    const fresh = createPlaygroundSession({
      searchEnabled,
      model,
      isCustomModel,
      customModelName,
    });
    setSessions((prev) => {
      const next = upsertPlaygroundSession(prev, fresh);
      savePlaygroundSessionsToStorage(next);
      return next;
    });
    setActiveSessionId(fresh.id);
    setTurns([]);
    setSessionTitle('');
    setIsCustomTitle(false);
    setSystemInstruction('');
    setInputPrompt('');
    setStagedAttachments([]);
    setIsEditingTitle(false);
    if (isMobileScreenOrDevice()) {
      setIsHistoryOpen(false);
    }
  };

  const handleSelectSession = (session: PlaygroundChatSession) => {
    if (session.id === activeSessionId) {
      if (isMobileScreenOrDevice()) {
        setIsHistoryOpen(false);
      }
      return;
    }
    if (isStreaming) {
      handleStop();
    }
    setActiveSessionId(session.id);
    setSearchEnabled(Boolean(session.searchEnabled));
    setModel(session.model);
    setIsCustomModel(session.isCustomModel);
    setCustomModelName(session.customModelName);
    setThinkingEnabled(session.thinkingEnabled);
    setStream(session.stream);
    setTemperature(session.temperature);
    setMaxTokens(session.maxTokens);
    setSystemInstruction(session.systemInstruction);
    setTurns(session.turns);
    setSessionTitle(session.title);
    setIsCustomTitle(Boolean(session.isCustomTitle));
    setIsEditingTitle(false);
    setInputPrompt('');
    setStagedAttachments([]);
    if (isMobileScreenOrDevice()) {
      setIsHistoryOpen(false);
    }
  };

  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (sessionId === activeSessionId && isStreaming) {
      handleStop();
    }

    const remaining = sessions.filter((s) => s.id !== sessionId);

    if (remaining.length === 0) {
      const fresh = createPlaygroundSession({
        searchEnabled,
        model,
        isCustomModel,
        customModelName,
      });
      setSessions([fresh]);
      savePlaygroundSessionsToStorage([fresh]);
      setActiveSessionId(fresh.id);
      setTurns([]);
      setSessionTitle('');
      setIsCustomTitle(false);
      setSystemInstruction('');
      setInputPrompt('');
      return;
    }

    setSessions(remaining);
    savePlaygroundSessionsToStorage(remaining);

    if (sessionId === activeSessionId) {
      const nextActive = remaining[0];
      setActiveSessionId(nextActive.id);
      setSearchEnabled(Boolean(nextActive.searchEnabled));
      setModel(nextActive.model);
      setIsCustomModel(nextActive.isCustomModel);
      setCustomModelName(nextActive.customModelName);
      setThinkingEnabled(nextActive.thinkingEnabled);
      setStream(nextActive.stream);
      setTemperature(nextActive.temperature);
      setMaxTokens(nextActive.maxTokens);
      setSystemInstruction(nextActive.systemInstruction);
      setTurns(nextActive.turns);
      setSessionTitle(nextActive.title);
      setIsCustomTitle(Boolean(nextActive.isCustomTitle));
      setIsEditingTitle(false);
      setInputPrompt('');
    }
  };

  const handleClearAllHistory = () => {
    if (isStreaming) {
      handleStop();
    }
    const confirmed = window.confirm(
      t(
        'playground.confirmClearAllHistory',
        'Are you sure you want to delete all saved conversations from this browser?'
      )
    );
    if (!confirmed) return;

    const fresh = createPlaygroundSession({
      searchEnabled,
      model,
      isCustomModel,
      customModelName,
    });
    setSessions([fresh]);
    savePlaygroundSessionsToStorage([]);
    setActiveSessionId(fresh.id);
    setTurns([]);
    setSessionTitle('');
    setIsCustomTitle(false);
    setSystemInstruction('');
    setInputPrompt('');
    setIsEditingTitle(false);
  };

  // Clear current active session turns
  const handleClearChat = () => {
    if (isStreaming) {
      handleStop();
    }
    setTurns([]);
    setStagedAttachments([]);
    if (!isCustomTitle) {
      setSessionTitle('');
    }
  };

  // Make a copy of the active session
  const handleMakeCopy = () => {
    const cloned = createPlaygroundSession({
      title: sessionTitle ? `${sessionTitle} (Copy)` : 'Copy of Chat',
      isCustomTitle: true,
      model,
      isCustomModel,
      customModelName,
      temperature,
      maxTokens,
      stream,
      thinkingEnabled,
      searchEnabled,
      systemInstruction,
      turns: JSON.parse(JSON.stringify(turns)),
    });
    setSessions((prev) => {
      const next = upsertPlaygroundSession(prev, cloned);
      savePlaygroundSessionsToStorage(next);
      return next;
    });
    setActiveSessionId(cloned.id);
    setSessionTitle(cloned.title);
    setIsCustomTitle(true);
    setIsMoreMenuOpen(false);
    showInfoToast(t('playground.copyCreated', 'Session copy created'));
  };

  // Reset Run Settings to defaults (preserves system instructions)
  const handleResetSettings = () => {
    setTemperature(1.0);
    setMaxTokens(8192);
    setThinkingEnabled(false);
    setSearchEnabled(false);
    setStream(true);
  };

  // Filter sessions in history sidebar
  const filteredSessions = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const title = (
        s.isCustomTitle && s.title.trim()
          ? s.title.trim()
          : deriveSessionTitleFromTurns(s.turns, t('playground.untitledChat', 'New Chat'))
      ).toLowerCase();
      const turnsMatch = s.turns.some((tItem) => tItem.content.toLowerCase().includes(q));
      return title.includes(q) || turnsMatch || s.model.toLowerCase().includes(q);
    });
  }, [sessions, historySearch, t]);

  // Copy individual turn content
  const handleCopyTurn = (turnId: string, content: string) => {
    navigator.clipboard.writeText(content);
    setCopiedTurnId(turnId);
    setTimeout(() => setCopiedTurnId(null), 2000);
  };

  // Delete a turn
  const handleDeleteTurn = (turnId: string) => {
    if (isStreaming) return;
    setTurns((prev) => prev.filter((turn) => turn.id !== turnId));
  };

  // Save inline edit on a turn
  const handleSaveTurnEdit = (turnId: string) => {
    const trimmed = editingTurnText.trim();
    setTurns((prev) =>
      prev.map((turn) => (turn.id === turnId ? { ...turn, content: trimmed } : turn))
    );
    setEditingTurnId(null);
    setEditingTurnText('');
  };

  // Copy generated code in GetCode dialog
  const handleCopyGeneratedCode = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8787';
    const { code } = generatePlaygroundCodeSnippet(
      codeLanguage,
      origin,
      turns,
      currentRunSettings,
      inputPrompt
    );
    navigator.clipboard.writeText(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Download generated code in GetCode dialog
  const handleDownloadGeneratedCode = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8787';
    const { code, filename } = generatePlaygroundCodeSnippet(
      codeLanguage,
      origin,
      turns,
      currentRunSettings,
      inputPrompt
    );
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Execute or send prompt
  const handleSend = async (overrideBaseTurns?: PlaygroundChatTurn[]) => {
    if (isStreaming) return;

    let baseTurns = overrideBaseTurns ?? turns;

    if (!overrideBaseTurns) {
      const trimmed = inputPrompt.trim();
      const hasAttachments = stagedAttachments.length > 0;
      if (!trimmed && !hasAttachments) return;

      const userTurn: PlaygroundChatTurn = {
        id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        role: 'user',
        content: trimmed,
        attachments: hasAttachments ? [...stagedAttachments] : undefined,
        timestamp: Date.now(),
      };
      baseTurns = [...turns, userTurn];
      setInputPrompt('');
      setStagedAttachments([]);
    }

    const assistantTurnId = `asst-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const assistantTurn: PlaygroundChatTurn = {
      id: assistantTurnId,
      role: 'assistant',
      content: '',
      thinking: '',
      timestamp: Date.now(),
    };

    setTurns([...baseTurns, assistantTurn]);
    setIsStreaming(true);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const req = buildPlaygroundRequest(baseTurns, currentRunSettings);
    const startTime = Date.now();

    try {
      const res = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: abortController.signal,
      });

      const latencyMs = Date.now() - startTime;
      const statusCode = res.status;

      if (!res.ok) {
        const errText = await res.text();
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: `HTTP ${res.status}: ${errText}`,
                  isError: true,
                  latencyMs,
                  statusCode,
                }
              : turn
          )
        );
        setIsStreaming(false);
        return;
      }

      // Non-streaming response
      if (!stream) {
        const json: unknown = await res.json();
        const extracted = extractNonStreamResult(json);
        const hasError = Boolean(extracted.errorMessage && !extracted.text);
        const resolvedContent = hasError
          ? extracted.errorMessage!
          : !extracted.text &&
              !extracted.thinking &&
              extracted.finishReason &&
              extracted.finishReason !== 'STOP'
            ? `[生成中断: ${extracted.finishReason}]`
            : extracted.text;
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: resolvedContent,
                  thinking: extracted.thinking || undefined,
                  groundingMetadata: extracted.groundingMetadata,
                  inputTokens: extracted.inputTokens,
                  outputTokens: extracted.outputTokens,
                  isError: hasError ? true : undefined,
                  latencyMs,
                  statusCode,
                }
              : turn
          )
        );
        setIsStreaming(false);
        return;
      }

      // Streaming response
      if (!res.body) {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: 'Error: No response body received from server.',
                  isError: true,
                  latencyMs,
                  statusCode,
                }
              : turn
          )
        );
        setIsStreaming(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedText = '';
      let accumulatedThinking = '';
      let latestGroundingMetadata: GroundingMetadata | undefined;
      let totalInputTokens: number | undefined;
      let totalOutputTokens: number | undefined;
      let streamErrorMessage: string | undefined;
      let latestFinishReason: string | undefined;
      let sseBuffer = '';
      let rawResponseText = '';
      let rafUpdateId: number | null = null;

      const flushStreamingTurnState = () => {
        rafUpdateId = null;
        if (abortController.signal.aborted) return;
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: accumulatedText,
                  thinking: accumulatedThinking || undefined,
                  groundingMetadata: latestGroundingMetadata,
                  inputTokens: totalInputTokens,
                  outputTokens: totalOutputTokens,
                  statusCode,
                }
              : turn
          )
        );
      };

      const scheduleStreamingTurnState = () => {
        if (abortController.signal.aborted) return;
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          if (rafUpdateId === null) {
            rafUpdateId = window.requestAnimationFrame(flushStreamingTurnState);
          }
        } else {
          flushStreamingTurnState();
        }
      };

      const consumeSseLine = (rawLine: string): boolean => {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith(':')) return false;

        const delta = extractSseDataDelta(trimmed);
        let changed = false;
        if (delta.textDelta) {
          accumulatedText += delta.textDelta;
          changed = true;
        }
        if (delta.thinkingDelta) {
          accumulatedThinking += delta.thinkingDelta;
          changed = true;
        }
        if (delta.groundingMetadata) {
          latestGroundingMetadata = delta.groundingMetadata;
          changed = true;
        }
        if (delta.inputTokens !== undefined) {
          totalInputTokens = delta.inputTokens;
          changed = true;
        }
        if (delta.outputTokens !== undefined) {
          totalOutputTokens = delta.outputTokens;
          changed = true;
        }
        if (delta.errorMessage) {
          streamErrorMessage = delta.errorMessage;
          changed = true;
        }
        if (delta.finishReason) {
          latestFinishReason = delta.finishReason;
        }
        return changed;
      };

      while (true) {
        if (abortController.signal.aborted) break;
        const { done, value } = await reader.read();
        if (done || abortController.signal.aborted) break;

        const chunk = decoder.decode(value, { stream: true });
        sseBuffer += chunk;
        rawResponseText += chunk;

        const lines = sseBuffer.split(/\r?\n/);
        sseBuffer = lines.pop() ?? '';

        let updated = false;
        for (const line of lines) {
          if (consumeSseLine(line)) {
            updated = true;
          }
        }

        if (updated && !abortController.signal.aborted) {
          scheduleStreamingTurnState();
        }
      }

      if (rafUpdateId !== null && typeof window !== 'undefined' && window.cancelAnimationFrame) {
        window.cancelAnimationFrame(rafUpdateId);
        rafUpdateId = null;
      }

      // Flush decoder and process remaining trailing lines
      if (!abortController.signal.aborted) {
        const tail = decoder.decode();
        if (tail) {
          sseBuffer += tail;
          rawResponseText += tail;
        }
        if (sseBuffer.trim()) {
          for (const line of sseBuffer.split(/\r?\n/)) {
            consumeSseLine(line);
          }
        }

        // Fallback if upstream returned a multi-line JSON object or JSON array instead of SSE
        if (!accumulatedText && !accumulatedThinking && !streamErrorMessage && rawResponseText) {
          const fallback = parseStreamingFallbackPayload(rawResponseText);
          if (fallback) {
            if (fallback.text) accumulatedText = fallback.text;
            if (fallback.thinking) accumulatedThinking = fallback.thinking;
            if (fallback.groundingMetadata) latestGroundingMetadata = fallback.groundingMetadata;
            if (fallback.inputTokens !== undefined) totalInputTokens = fallback.inputTokens;
            if (fallback.outputTokens !== undefined) totalOutputTokens = fallback.outputTokens;
            if (fallback.errorMessage) streamErrorMessage = fallback.errorMessage;
            if (fallback.finishReason) latestFinishReason = fallback.finishReason;
          }
        }

        const hasError = Boolean(streamErrorMessage && !accumulatedText);
        const finalContent = hasError
          ? streamErrorMessage!
          : !accumulatedText &&
              !accumulatedThinking &&
              latestFinishReason &&
              latestFinishReason !== 'STOP'
            ? `[生成中断: ${latestFinishReason}]`
            : accumulatedText;

        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: finalContent,
                  thinking: accumulatedThinking || undefined,
                  groundingMetadata: latestGroundingMetadata,
                  inputTokens: totalInputTokens,
                  outputTokens: totalOutputTokens,
                  isError: hasError ? true : undefined,
                  latencyMs: Date.now() - startTime,
                  statusCode,
                }
              : turn
          )
        );
      }
    } catch (err: unknown) {
      const isAbort =
        err instanceof Error
          ? err.name === 'AbortError'
          : (err as { name?: string })?.name === 'AbortError';
      const errMsg =
        err instanceof Error ? err.message : typeof err === 'string' ? err : String(err);

      if (isAbort) {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  latencyMs: Date.now() - startTime,
                }
              : turn
          )
        );
      } else {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: `Error: ${errMsg}`,
                  isError: true,
                  latencyMs: Date.now() - startTime,
                }
              : turn
          )
        );
      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  // Regenerate from turn
  const handleRegenerate = (turnIndex: number) => {
    if (isStreaming) return;
    const targetTurn = turns[turnIndex];
    if (!targetTurn) return;

    if (targetTurn.role === 'assistant') {
      const baseTurns = turns.slice(0, turnIndex);
      handleSend(baseTurns);
    } else {
      const baseTurns = turns.slice(0, turnIndex + 1);
      handleSend(baseTurns);
    }
  };

  // Keyboard shortcut in composer
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (inputPrompt.trim() || stagedAttachments.length > 0) {
        handleSend();
      }
    }
  };

  // Starter prompts
  const starterPrompts = [
    {
      title: '绝句创作',
      prompt: t('playground.starterPoem', '写一首关于边缘计算和分布式网关的五言绝句。'),
    },
    {
      title: '代码生成',
      prompt: t(
        'playground.starterCode',
        '用 TypeScript 实现一个支持重试与指数退避的 fetchWithRetry 包装器。'
      ),
    },
    {
      title: '架构对比',
      prompt: t(
        'playground.starterAnalysis',
        '分析 Google Gemini 与 Claude 在思维链推理及代码生成上的架构差异与权衡。'
      ),
    },
  ];

  return (
    <div className="relative flex-1 flex flex-row h-full min-h-0 bg-[var(--bg-canvas)] overflow-hidden md:rounded-xl md:border md:border-[var(--border-subtle)] md:shadow-sm">
      {/* Column 1: Left Chat History Sidebar (Collapsible Drawer on Mobile) */}
      {isHistoryOpen && (
        <>
          {/* Mobile backdrop */}
          <div
            className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-20 md:hidden"
            onClick={() => setIsHistoryOpen(false)}
          />

          <div className="fixed left-0 top-12 bottom-0 z-30 w-72 max-w-[85vw] shadow-2xl md:static md:w-64 md:shadow-none md:z-auto border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col shrink-0 h-full select-none">
            {/* History Header */}
            <div className="p-3 border-b border-[var(--border-subtle)] flex flex-col gap-2 shrink-0 bg-[var(--bg-surface-sub)]/60">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-[var(--text-primary)] flex items-center space-x-1.5">
                  <MessageSquare className="w-4 h-4 text-indigo-500" />
                  <span>{t('playground.historyTitle', 'Chat History')}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                    {sessions.length}
                  </span>
                </span>
                <button
                  onClick={() => setIsHistoryOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                  title="Close sidebar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* New Chat Button */}
              <button
                onClick={handleNewChat}
                className="w-full flex items-center justify-center space-x-1.5 px-3 py-2 rounded-xl text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 transition-all shadow-xs active:scale-95 cursor-pointer"
                title={t('playground.newChat', 'New Chat')}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('playground.newChat', 'New Chat')}</span>
              </button>

              {/* Search History */}
              <div className="relative flex items-center mt-0.5">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder={t('playground.searchHistoryPlaceholder', 'Search conversations...')}
                  className="w-full ui-input pl-8 pr-7 py-1.5 text-xs font-sans"
                />
                {historySearch && (
                  <button
                    onClick={() => setHistorySearch('')}
                    className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Sessions List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
              {filteredSessions.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-6 text-center text-xs text-[var(--text-muted)] space-y-1 select-none">
                  <MessageSquare className="w-6 h-6 text-slate-300 dark:text-slate-600 mb-1" />
                  <span>{t('playground.noHistory', 'No saved conversations yet')}</span>
                </div>
              ) : (
                filteredSessions.map((sessionItem) => {
                  const isActive = sessionItem.id === activeSessionId;
                  const itemTitle =
                    sessionItem.isCustomTitle && sessionItem.title.trim()
                      ? sessionItem.title.trim()
                      : deriveSessionTitleFromTurns(
                          sessionItem.turns,
                          t('playground.untitledChat', 'New Chat')
                        );
                  return (
                    <div
                      key={sessionItem.id}
                      onClick={() => handleSelectSession(sessionItem)}
                      className={`group relative flex flex-col px-3 py-2 rounded-xl text-xs transition-all cursor-pointer border ${
                        isActive
                          ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30 font-medium shadow-2xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] border-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between min-w-0 mb-1">
                        <div className="flex items-center space-x-1.5 min-w-0">
                          <MessageSquare
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isActive ? 'text-indigo-500' : 'text-slate-400'
                            }`}
                          />
                          <span className="truncate">{itemTitle}</span>
                        </div>
                        <button
                          onClick={(e) => handleDeleteSession(sessionItem.id, e)}
                          className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 p-1 rounded hover:bg-rose-500/10 text-slate-400 hover:text-rose-500 transition-all shrink-0 ml-1 cursor-pointer"
                          title={t('playground.deleteSession', 'Delete conversation')}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="flex items-center space-x-1.5 text-[10px] font-mono text-[var(--text-muted)]">
                        <span className="truncate max-w-[120px]">{sessionItem.model}</span>
                        {sessionItem.searchEnabled && (
                          <span title={t('playground.searchGrounding', 'Google Search Grounding')}>
                            <Globe className="w-2.5 h-2.5 text-blue-500 shrink-0" />
                          </span>
                        )}
                        <span>•</span>
                        <span>
                          {t('playground.turnsCount', '{count} turns').replace(
                            '{count}',
                            String(sessionItem.turns.length)
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Clear All History Footer */}
            {sessions.length > 0 && (
              <div className="p-2 border-t border-[var(--border-subtle)] shrink-0 bg-[var(--bg-surface-sub)]/40">
                <button
                  onClick={handleClearAllHistory}
                  className="w-full flex items-center justify-center space-x-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-all cursor-pointer"
                  title={t('playground.clearAllHistory', 'Clear All History')}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('playground.clearAllHistory', 'Clear All History')}</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* Column 2: Center Main Chat Workbench */}
      <div
        className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-surface)] relative"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Drag and Drop Upload Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-40 bg-indigo-500/10 backdrop-blur-[2px] border-2 border-dashed border-indigo-500 rounded-xl flex flex-col items-center justify-center p-4 pointer-events-none transition-all">
            <div className="p-3 bg-white dark:bg-slate-900 rounded-full shadow-lg text-indigo-600 dark:text-indigo-400 mb-2">
              <Paperclip className="w-6 h-6 animate-bounce" />
            </div>
            <span className="text-sm font-medium text-indigo-700 dark:text-indigo-300">
              {t('playground.dragDropHint', 'Drop files to upload to chat')}
            </span>
          </div>
        )}

        {/* Top Header Bar (AI Studio v3 PlaygroundToolbar style) */}
        <div className="flex items-center justify-between px-2.5 sm:px-4 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/70 select-none shrink-0 gap-2">
          {/* Left: History Toggle + Editable Title + Total Tokens Badge */}
          <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
            <button
              onClick={() => handleToggleDrawer('history')}
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
                isHistoryOpen
                  ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30'
                  : 'bg-black/[0.03] dark:bg-white/[0.04] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
              }`}
              title={t('playground.toggleHistory', 'Toggle history sidebar')}
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            {/* Editable Title */}
            {isEditingTitle ? (
              <input
                ref={titleInputRef}
                type="text"
                value={editingTitleText}
                onChange={(e) => setEditingTitleText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveTitle();
                  if (e.key === 'Escape') setIsEditingTitle(false);
                }}
                onBlur={handleSaveTitle}
                className="ui-input px-2 py-0.5 text-xs font-semibold w-28 sm:w-44 max-w-full min-w-0"
                autoFocus
              />
            ) : (
              <button
                onClick={handleStartRename}
                className="group flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.04] text-xs font-semibold text-[var(--text-primary)] min-w-0 max-w-[140px] sm:max-w-[220px] lg:max-w-[320px] transition-colors text-left cursor-pointer"
                title={t('playground.renameSession', 'Rename chat')}
              >
                <span className="truncate">{displayTitle}</span>
                <Edit3 className="w-3 h-3 text-slate-400 opacity-60 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0" />
              </button>
            )}

            {/* Total Tokens Badge */}
            {totalTokens !== null && (
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono bg-black/[0.04] dark:bg-white/[0.05] text-[var(--text-secondary)] border border-[var(--border-subtle)] shrink-0">
                {t('playground.totalTokensBadge', '{count} tokens').replace(
                  '{count}',
                  totalTokens.toLocaleString()
                )}
              </span>
            )}
          </div>

          {/* Right: New Chat + More Menu (⋯) + Run Settings Toggle */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* New Chat Button */}
            <button
              onClick={handleNewChat}
              disabled={turns.length === 0 && !inputPrompt && stagedAttachments.length === 0}
              className="p-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] border border-[var(--border-subtle)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              title={t('playground.newChat', 'New Chat')}
            >
              <Plus className="w-4 h-4" />
            </button>

            {/* More Actions Dropdown (⋯) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsMoreMenuOpen(!isMoreMenuOpen)}
                className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                  isMoreMenuOpen
                    ? 'bg-black/[0.08] dark:bg-white/[0.1] text-[var(--text-primary)] border-[var(--border-subtle)]'
                    : 'bg-black/[0.03] dark:bg-white/[0.04] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                }`}
                title="More actions"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {isMoreMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setIsMoreMenuOpen(false)} />
                  <div className="absolute right-0 top-full mt-1.5 w-48 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl py-1 z-40 text-xs font-sans">
                    {/* Raw Mode Toggle */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsRawMode(!isRawMode);
                        setIsMoreMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                    >
                      <span>{t('playground.rawMode', 'Raw Mode')}</span>
                      {isRawMode && <Check className="w-3.5 h-3.5 text-indigo-500" />}
                    </button>

                    {/* Make a copy */}
                    <button
                      type="button"
                      onClick={handleMakeCopy}
                      className="w-full flex items-center gap-2 px-3 py-2 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5 text-slate-400" />
                      <span>{t('playground.makeCopy', 'Make a copy')}</span>
                    </button>

                    <div className="my-1 border-t border-[var(--border-subtle)]" />

                    {/* Clear chat */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        handleClearChat();
                      }}
                      disabled={turns.length === 0}
                      className="w-full flex items-center gap-2 px-3 py-2 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-left disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('playground.clearChat', 'Clear Chat')}</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Toggle Run Settings Sidebar */}
            <button
              onClick={() => handleToggleDrawer('settings')}
              className={`relative p-1.5 rounded-lg border transition-colors cursor-pointer ${
                isSettingsOpen
                  ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30'
                  : 'bg-black/[0.03] dark:bg-white/[0.04] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
              }`}
              title={t('playground.runSettings', 'Run Settings')}
            >
              <SlidersHorizontal className="w-4 h-4" />
              {(thinkingEnabled || Boolean(apiKey.trim())) && !isSettingsOpen && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-indigo-500 ring-2 ring-[var(--bg-surface)]" />
              )}
            </button>
          </div>
        </div>

        {/* Center Chat Area with Right ItemsScrollbar */}
        <div
          ref={chatContainerRef}
          className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5 space-y-4 min-h-0"
        >
          {turns.length === 0 ? (
            /* Empty State Canvas (ZeroState.vue style) */
            <div className="min-h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto px-2 sm:px-4 py-6 select-none">
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-3 shadow-inner">
                <Sparkles className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)] mb-1">
                {t('playground.aiStudioTitle', 'AI Chat Workbench')}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] max-w-md mb-5 leading-relaxed">
                {t(
                  'playground.aiStudioSubtitle',
                  'Interactive multi-turn chat and prototyping workbench'
                )}
              </p>

              {/* Quick Model Badge & Switcher */}
              <div className="flex items-center justify-center mb-4 w-full max-w-xs sm:w-72">
                <div className="w-full">
                  <CustomSelect
                    size="sm"
                    value={selectModelValue}
                    onChange={handleModelDropdownChange}
                    options={modelSelectOptions}
                    icon={<Sparkles className="w-3.5 h-3.5 text-indigo-500" />}
                  />
                </div>
              </div>

              {isCustomModel && (
                <div className="w-full max-w-md mb-5">
                  <input
                    type="text"
                    value={customModelName}
                    onChange={(e) => setCustomModelName(e.target.value)}
                    placeholder={t(
                      'playground.customModelPlaceholder',
                      'Enter model ID, e.g. gemini-2.5-pro'
                    )}
                    className="w-full ui-input px-3 py-2 text-xs font-mono"
                  />
                </div>
              )}

              {/* Clickable Starter Prompts */}
              <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-left">
                {starterPrompts.map((s, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setInputPrompt(s.prompt);
                      textareaRef.current?.focus();
                    }}
                    className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] hover:border-indigo-500/30 hover:bg-indigo-500/[0.04] transition-all group cursor-pointer text-left flex flex-col justify-between"
                  >
                    <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 mb-1">
                      {s.title}
                    </span>
                    <span className="text-xs text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] line-clamp-2 sm:line-clamp-3 leading-relaxed">
                      {s.prompt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Multi-turn Chat Conversation (ChatTurn.vue style) */
            <div className="min-h-full flex flex-col justify-end space-y-3">
              {turns.map((turn, index) => {
                const isUser = turn.role === 'user';
                const isLastAssistant =
                  !isUser &&
                  (index === turns.length - 1 ||
                    (index === turns.length - 2 && turns[turns.length - 1].role === 'user'));
                const prevTurn = index > 0 ? turns[index - 1] : null;
                const showAuthorHeader = !prevTurn || prevTurn.role !== turn.role;
                const dateObj = new Date(turn.timestamp || Date.now());
                const timeFormatted = `${String(dateObj.getHours()).padStart(2, '0')}:${String(
                  dateObj.getMinutes()
                ).padStart(2, '0')}`;
                const speedTokPerSec =
                  turn.outputTokens && turn.latencyMs && turn.latencyMs > 0
                    ? Math.round((turn.outputTokens / (turn.latencyMs / 1000)) * 10) / 10
                    : null;

                return (
                  <div
                    key={turn.id}
                    id={`turn-${turn.id}`}
                    data-turn-id={turn.id}
                    className="rounded-lg border border-transparent hover:border-[var(--border-subtle)] px-3 py-2.5 transition-colors group/turn relative"
                  >
                    {/* Top-right floating action pill */}
                    <div className="absolute top-2 right-2 opacity-0 group-hover/turn:opacity-100 transition-opacity bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs rounded-lg p-0.5 flex items-center gap-0.5 z-10">
                      {/* Inline Edit Toggle */}
                      {editingTurnId === turn.id ? (
                        <button
                          type="button"
                          onClick={() => handleSaveTurnEdit(turn.id)}
                          className="p-1 rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                          title="Save edit"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTurnId(turn.id);
                            setEditingTurnText(turn.content);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
                          title="Edit turn"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* Rerun */}
                      <button
                        type="button"
                        onClick={() => handleRegenerate(index)}
                        className="p-1 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
                        title="Rerun from here"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>

                      {/* Copy */}
                      <button
                        type="button"
                        onClick={() => handleCopyTurn(turn.id, turn.content)}
                        className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
                        title={t('playground.copyTurn', 'Copy')}
                      >
                        {copiedTurnId === turn.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {/* Delete */}
                      <button
                        type="button"
                        onClick={() => handleDeleteTurn(turn.id)}
                        className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                        title={t('playground.deleteTurn', 'Delete')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Author Header */}
                    {showAuthorHeader && (
                      <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] font-medium mb-1.5 select-none">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {isUser
                            ? t('playground.userRole', 'User')
                            : t('playground.modelRole', 'Model')}
                        </span>
                        <span>•</span>
                        <span className="font-mono text-[10px]">{timeFormatted}</span>
                      </div>
                    )}

                    {/* Attachments */}
                    {turn.attachments && turn.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-2">
                        {turn.attachments.map((att) => {
                          if (att.category === 'image' && (att.dataUrl || att.base64Data)) {
                            const imgSrc =
                              att.dataUrl ||
                              `data:${att.type || 'image/png'};base64,${att.base64Data}`;
                            return (
                              <div
                                key={att.id}
                                onClick={() => setPreviewImageUrl(imgSrc)}
                                className="group relative rounded-lg border border-[var(--border-subtle)] overflow-hidden bg-black/5 dark:bg-white/5 cursor-pointer max-w-[200px]"
                                title={t('playground.viewOriginalImage', 'View original image')}
                              >
                                <img
                                  src={imgSrc}
                                  alt={att.name}
                                  className="max-h-40 w-auto object-contain rounded-lg transition-transform group-hover:scale-105"
                                />
                                <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                  <Maximize2 className="w-4 h-4 text-white drop-shadow" />
                                </div>
                                <div className="p-1 text-[10px] text-[var(--text-muted)] truncate bg-[var(--bg-surface-sub)]/90 border-t border-[var(--border-subtle)]/50">
                                  {att.name} ({formatFileSize(att.size)})
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div
                              key={att.id}
                              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                            >
                              {att.category === 'document' ? (
                                <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                              ) : (
                                <FileCode className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                              )}
                              <span className="font-medium text-[11px] truncate max-w-[150px]">
                                {att.name}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)] font-mono">
                                {formatFileSize(att.size)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Thinking process card */}
                    {turn.thinking && (
                      <div className="mb-2">
                        <ThinkingBlock
                          thinking={turn.thinking}
                          defaultExpanded={
                            !turn.content && !(isStreaming && index === turns.length - 1)
                          }
                          isStreaming={isStreaming && index === turns.length - 1}
                          durationMs={turn.latencyMs}
                        />
                      </div>
                    )}

                    {/* Turn Body (Inline editor / Raw Mode / Markdown) */}
                    {editingTurnId === turn.id ? (
                      <div className="space-y-2 mt-1">
                        <textarea
                          value={editingTurnText}
                          onChange={(e) => setEditingTurnText(e.target.value)}
                          rows={3}
                          className="w-full text-xs font-mono rounded-lg border border-indigo-500/50 bg-[var(--bg-surface)] p-2 text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          autoFocus
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveTurnEdit(turn.id)}
                            className="px-2.5 py-1 rounded-md text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 cursor-pointer"
                          >
                            {t('common.save', 'Save')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTurnId(null)}
                            className="px-2.5 py-1 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
                          >
                            {t('common.cancel', 'Cancel')}
                          </button>
                        </div>
                      </div>
                    ) : turn.isError ? (
                      <div className="flex items-start space-x-2 text-rose-600 dark:text-rose-400 font-mono text-xs p-2 rounded bg-rose-500/10 border border-rose-500/20 whitespace-pre-wrap break-all">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{turn.content}</span>
                      </div>
                    ) : isRawMode ? (
                      <pre className="font-mono text-xs whitespace-pre-wrap break-words text-[var(--text-primary)] bg-[var(--bg-surface-sub)]/50 p-2.5 rounded-lg border border-[var(--border-subtle)]">
                        {turn.content}
                      </pre>
                    ) : turn.content ? (
                      <MarkdownContent content={turn.content} />
                    ) : isStreaming && index === turns.length - 1 ? (
                      <div className="flex items-center space-x-2 py-2 text-slate-400 text-xs font-mono">
                        <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping shrink-0" />
                        <span>{t('playground.sending', 'Generating response...')}</span>
                      </div>
                    ) : (turn.attachments && turn.attachments.length > 0) ||
                      Boolean(turn.thinking) ? null : (
                      <span className="text-slate-400 italic text-xs">
                        {t('playground.noContent', 'No content')}
                      </span>
                    )}

                    {/* Grounding sources */}
                    {!isUser && turn.groundingMetadata && (
                      <GroundingSourcesBlock metadata={turn.groundingMetadata} />
                    )}

                    {/* Bottom RunStats pill */}
                    {typeof turn.latencyMs === 'number' && (
                      <div className="group/stat relative inline-block mt-2">
                        <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-mono text-[var(--text-muted)] bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] cursor-default select-none">
                          <Clock className="w-3 h-3 text-slate-400" />
                          <span>{(turn.latencyMs / 1000).toFixed(1)}s</span>
                        </div>

                        {/* Hover Popover */}
                        <div className="absolute left-0 bottom-full mb-1 hidden group-hover/stat:block p-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-lg z-20 whitespace-nowrap text-[10px] font-mono space-y-1">
                          <div>Latency: {turn.latencyMs}ms</div>
                          <div>Input tokens: {turn.inputTokens ?? 0}</div>
                          <div>Output tokens: {turn.outputTokens ?? 0}</div>
                          {speedTokPerSec !== null && <div>Speed: {speedTokPerSec} tok/s</div>}
                          {turn.statusCode !== undefined && (
                            <div>Status: HTTP {turn.statusCode}</div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              <div ref={chatBottomRef} />
            </div>
          )}
        </div>

        {/* ItemsScrollbar Navigation along right edge */}
        {scrollbarItems.length > 0 && (
          <div className="absolute right-2 top-16 bottom-28 w-5 flex flex-col items-center justify-center pointer-events-none z-10 hidden sm:flex">
            <div className="flex flex-col items-center gap-2 py-2 px-1 rounded-full bg-[var(--bg-surface)]/80 backdrop-blur-xs border border-[var(--border-subtle)] shadow-2xs pointer-events-auto">
              {scrollbarItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    const el = document.getElementById(`turn-${item.id}`);
                    if (el) {
                      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }}
                  className="group/marker relative w-2.5 h-2.5 rounded-full bg-slate-300 dark:bg-slate-600 hover:bg-indigo-500 hover:scale-125 transition-all cursor-pointer"
                  title={item.label}
                >
                  <div className="absolute right-full mr-2 top-1/2 -translate-y-1/2 hidden group-hover/marker:block px-2 py-1 rounded bg-slate-900 text-white text-[10px] font-mono whitespace-nowrap shadow-md pointer-events-none z-30">
                    {item.label}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Bottom Centered Floating PromptBox (PromptBox.vue style) */}
        <div className="p-2 sm:p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/40 composer-safe-bottom shrink-0">
          <div className="max-w-[1000px] w-full mx-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xs focus-within:border-indigo-500/50 focus-within:ring-1 focus-within:ring-indigo-500/30 transition-all overflow-hidden flex flex-col">
            {/* Row 1: Textarea */}
            <textarea
              ref={textareaRef}
              value={inputPrompt}
              onChange={(e) => setInputPrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              onFocus={handlePromptFocus}
              onBlur={handlePromptBlur}
              placeholder={t(
                'playground.promptPlaceholder',
                'Type your message... (Shift + Enter for new line, Enter to send)'
              )}
              rows={2}
              className="w-full text-base md:text-xs p-3 bg-transparent text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none resize-none min-h-[56px] max-h-40 leading-relaxed font-sans"
            />

            {/* Row 2: Attachment Staging Cards (56px h-14) */}
            {stagedAttachments.length > 0 && (
              <div className="flex items-center gap-2 px-3 pb-2.5 pt-1 overflow-x-auto scrollbar-thin">
                {stagedAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="h-14 flex items-center gap-2 px-2 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-xs shrink-0 max-w-[220px] relative group"
                  >
                    {att.category === 'image' && att.dataUrl ? (
                      <div
                        className="w-8 h-8 rounded overflow-hidden shrink-0 cursor-pointer relative"
                        onClick={() => setPreviewImageUrl(att.dataUrl || null)}
                        title={t('playground.viewOriginalImage', 'View original image')}
                      >
                        <img
                          src={att.dataUrl}
                          alt={att.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ) : att.category === 'document' ? (
                      <div className="w-8 h-8 rounded bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                    ) : (
                      <div className="w-8 h-8 rounded bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0">
                        <FileCode className="w-4 h-4" />
                      </div>
                    )}

                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="truncate font-medium text-[11px] text-[var(--text-primary)]">
                        {att.name}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)] font-mono">
                        {formatFileSize(att.size)}
                      </span>
                    </div>

                    {/* Inline Text button for text files */}
                    {att.category === 'text' && (
                      <button
                        type="button"
                        onClick={() => handleInlineText(att.id)}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/20 cursor-pointer transition-colors shrink-0"
                        title={t('playground.inlineText', 'Inline text')}
                      >
                        {t('playground.inlineText', 'Inline text')}
                      </button>
                    )}

                    {/* Remove button */}
                    <button
                      type="button"
                      onClick={() =>
                        setStagedAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
                      title={t('playground.removeAttachment', 'Remove attachment')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Row 3: Action Buttons & Removable Tool Chips */}
            <div className="flex items-center justify-between px-3 py-2 border-t border-[var(--border-subtle)]/40 bg-[var(--bg-surface-sub)]/30 select-none gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                {/* Hidden File Input */}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,application/pdf,text/*,.txt,.md,.json,.csv,.py,.js,.ts,.tsx,.jsx,.html,.css,.yaml,.yml,.sh,.bash,.zsh,.sql,.xml,.env,.log,.toml,.rs,.go,.java,.c,.cpp,.h"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void handleFilesUpload(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                {/* + Attach files button */}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-all cursor-pointer shrink-0"
                  title={t('playground.attachFiles', 'Attach images or documents')}
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{t('playground.attachFiles', 'Attach')}</span>
                </button>

                {/* Tools Popover Button */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsToolsPopoverOpen(!isToolsPopoverOpen)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-all cursor-pointer shrink-0"
                    title={t('playground.tools', 'Tools')}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{t('playground.tools', 'Tools')}</span>
                  </button>

                  {isToolsPopoverOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => setIsToolsPopoverOpen(false)}
                      />
                      <div className="absolute left-0 bottom-full mb-1.5 w-60 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl p-3 z-40 text-xs space-y-3 font-sans">
                        <div className="font-semibold text-[var(--text-primary)]">
                          {t('playground.tools', 'Tools')}
                        </div>

                        {/* Thinking Mode toggle */}
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--text-secondary)]">
                            {t('playground.thinkingMode', 'Thinking Mode')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setThinkingEnabled(!thinkingEnabled)}
                            className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                              thinkingEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <div
                              className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                                thinkingEnabled ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>

                        {/* Google Search toggle */}
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--text-secondary)]">
                            {t('playground.googleSearch', 'Google Search')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSearchEnabled(!searchEnabled)}
                            className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                              searchEnabled ? 'bg-blue-500' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <div
                              className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                                searchEnabled ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Removable Active Tool Chips */}
                {thinkingEnabled && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30">
                    <Sparkles className="w-3 h-3 text-amber-500" />
                    <span>{t('playground.thinkingToolChip', 'Thinking')}</span>
                    <button
                      type="button"
                      onClick={() => setThinkingEnabled(false)}
                      className="p-0.5 hover:opacity-75 cursor-pointer"
                      title={t('playground.removeTool', 'Remove tool', { tool: 'Thinking' })}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}

                {searchEnabled && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/15 text-blue-800 dark:text-blue-200 border border-blue-500/30">
                    <Globe className="w-3 h-3 text-blue-500" />
                    <span>{t('playground.searchToolChip', 'Google Search')}</span>
                    <button
                      type="button"
                      onClick={() => setSearchEnabled(false)}
                      className="p-0.5 hover:opacity-75 cursor-pointer"
                      title={t('playground.removeTool', 'Remove tool', { tool: 'Google Search' })}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </div>

              {/* Run / Stop Button with Shortcut Hint */}
              <div className="flex items-center space-x-2 ml-auto shrink-0">
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 transition-colors shadow-sm active:scale-95 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>{t('playground.stop', 'Stop')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSend()}
                    disabled={!inputPrompt.trim() && stagedAttachments.length === 0}
                    className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm active:scale-95 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t('playground.run', 'Run')}</span>
                    <span className="hidden sm:inline text-[10px] opacity-75 font-mono">
                      {t('playground.runKeyHint', '⏎')}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Column 3: Right RunSettings Panel (RunSettings.vue + RunSettingsFrame.vue + SystemInstructions.vue sliding view) */}
      {isSettingsOpen && (
        <>
          {/* Mobile-only backdrop */}
          <div
            className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-20 md:hidden"
            onClick={() => setIsSettingsOpen(false)}
          />

          <div className="fixed right-0 top-12 bottom-0 z-30 w-80 max-w-[90vw] shadow-2xl md:static md:w-80 md:shadow-none md:z-auto border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col shrink-0 h-full overflow-y-auto select-none">
            {/* RunSettings Header */}
            <div className="flex items-center justify-between px-4 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/70 shrink-0">
              <div className="flex items-center space-x-2">
                <SlidersHorizontal className="w-4 h-4 text-indigo-500" />
                <span className="font-semibold text-xs text-[var(--text-primary)]">
                  {t('playground.runSettings', 'Run Settings')}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {/* </> Get code button */}
                <button
                  type="button"
                  onClick={() => setIsCodeModalOpen(true)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
                  title={t('playground.getCode', 'Get Code')}
                >
                  <Code2 className="w-3.5 h-3.5 text-indigo-500" />
                  <span className="font-mono text-[11px]">&lt;/&gt;</span>
                </button>

                {/* Reset button */}
                <button
                  type="button"
                  onClick={handleResetSettings}
                  className="px-2 py-1 rounded text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
                  title={t('playground.resetSettings', 'Reset')}
                >
                  {t('playground.resetSettings', 'Reset')}
                </button>

                {/* Close button */}
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                  title={t('playground.closeSettings', 'Close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-4 flex-1 overflow-y-auto">
              {/* Top Cards: Model Card */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/50 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {t('playground.model', 'Model')}
                  </span>
                  <span className="text-[10px] font-mono text-[var(--text-muted)] truncate max-w-[120px]">
                    {effectiveModel}
                  </span>
                </div>
                <CustomSelect
                  size="sm"
                  value={selectModelValue}
                  onChange={handleModelDropdownChange}
                  options={modelSelectOptions}
                  icon={<Sparkles className="w-3.5 h-3.5 text-indigo-500" />}
                />
                {isCustomModel && (
                  <input
                    type="text"
                    value={customModelName}
                    onChange={(e) => setCustomModelName(e.target.value)}
                    placeholder={t(
                      'playground.customModelPlaceholder',
                      'Enter model ID, e.g. gemini-2.5-pro'
                    )}
                    className="w-full ui-input px-2.5 py-1.5 text-xs font-mono mt-1"
                  />
                )}
              </div>

              {/* Top Cards: System Instructions Card (Sliding/Accordion Panel) */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/50 overflow-hidden transition-all">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setIsSystemOpen(!isSystemOpen)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setIsSystemOpen(!isSystemOpen);
                    }
                  }}
                  className="flex items-center justify-between p-3 cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.02] select-none"
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>{t('playground.systemInstructions', 'System Instructions')}</span>
                      {systemInstruction.trim() && (
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5 font-mono">
                      {systemInstructionPreview ||
                        t(
                          'playground.systemInstructionsCollapsedHint',
                          'Optional: set model persona, tone, and output constraints...'
                        )}
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                      isSystemOpen ? 'rotate-180' : ''
                    }`}
                  />
                </div>

                {/* System instruction editor textarea */}
                <div className={`px-3 pb-3 ${isSystemOpen ? 'block' : 'hidden'}`}>
                  <textarea
                    value={systemInstruction}
                    onChange={(e) => setSystemInstruction(e.target.value)}
                    placeholder={t(
                      'playground.systemInstructionsPlaceholder',
                      'Optional system instructions (e.g., You are a senior cloud-native architect, provide concise and accurate code snippets)...'
                    )}
                    rows={3}
                    className="w-full text-base md:text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-y transition-all leading-relaxed"
                  />
                </div>
              </div>

              {/* Temperature Slider + Number Input (ms-slider) */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">
                    {t('playground.temperature', 'Temperature')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="2"
                    step="0.05"
                    value={temperature}
                    onChange={(e) =>
                      setTemperature(Math.min(2, Math.max(0, parseFloat(e.target.value) || 0)))
                    }
                    className="w-14 ui-input px-1.5 py-0.5 text-xs font-mono text-center"
                  />
                </div>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.05"
                  value={temperature}
                  onChange={(e) => setTemperature(parseFloat(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg"
                />
                <div className="flex justify-between text-[10px] text-[var(--text-muted)] font-mono mt-1">
                  <span>0.0 (Precise)</span>
                  <span>1.0</span>
                  <span>2.0 (Creative)</span>
                </div>
              </div>

              {/* Thinking Mode Row */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center space-x-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>{t('playground.thinkingMode', 'Thinking Mode')}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {t('playground.thinkingModeDesc', 'Include chain-of-thought reasoning')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setThinkingEnabled(!thinkingEnabled)}
                    className={`w-10 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                      thinkingEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div
                      className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                        thinkingEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Collapsible Tools Group */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setIsToolsGroupOpen(!isToolsGroupOpen)}
                  className="w-full flex items-center justify-between text-xs font-semibold text-[var(--text-primary)] hover:text-indigo-600 transition-colors cursor-pointer select-none py-1"
                >
                  <span>{t('playground.tools', 'Tools')}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                      isToolsGroupOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isToolsGroupOpen && (
                  <div className="pt-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-blue-500" />
                          <span>{t('playground.googleSearch', 'Google Search')}</span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {t('playground.googleSearchSource', 'Source: Google Search')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSearchEnabled(!searchEnabled)}
                        className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                          searchEnabled ? 'bg-blue-500' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <div
                          className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                            searchEnabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Collapsible Advanced Settings Group */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setIsAdvancedGroupOpen(!isAdvancedGroupOpen)}
                  className="w-full flex items-center justify-between text-xs font-semibold text-[var(--text-primary)] hover:text-indigo-600 transition-colors cursor-pointer select-none py-1"
                >
                  <span>{t('playground.advancedSettings', 'Advanced settings')}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                      isAdvancedGroupOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isAdvancedGroupOpen && (
                  <div className="pt-3 space-y-3.5">
                    {/* Sampling Preset */}
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('playground.samplingPreset', 'Sampling preset')}
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {PLAYGROUND_SAMPLING_PRESETS.map((preset) => (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() => setTemperature(preset.temperature)}
                            className={`px-2 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                              activeSamplingPreset === preset.value
                                ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
                                : 'bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Output Length */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                          {t('playground.maxTokens', 'Max Output Tokens')}
                        </label>
                        <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                          {maxTokens}
                        </span>
                      </div>
                      <input
                        type="number"
                        min="1"
                        max="65536"
                        step="256"
                        value={maxTokens}
                        onChange={(e) => setMaxTokens(parseInt(e.target.value, 10) || 8192)}
                        className="w-full ui-input px-3 py-1.5 text-xs font-mono"
                      />
                    </div>

                    {/* Stream Toggle */}
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        {t('playground.streaming', 'Streaming')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setStream(!stream)}
                        className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                          stream ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <div
                          className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                            stream ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Custom API Key */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                          {t('playground.customApiKey', 'Custom API Key')}
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowApiKey(!showApiKey)}
                          className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs cursor-pointer"
                        >
                          {showApiKey ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder={t(
                          'playground.customApiKeyPlaceholder',
                          'Leave empty to use admin key or pool'
                        )}
                        className="w-full ui-input px-2.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* GetCodeDialog Modal (GetCodeDialog.vue style) */}
      {isCodeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 select-none"
          onClick={() => setIsCodeModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/70">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-indigo-500" />
                <span className="font-semibold text-sm text-[var(--text-primary)]">
                  {t('playground.codeDialogTitle', 'Get Code')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsCodeModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Language Tabs */}
            <div className="flex items-center gap-2 px-4 pt-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              {(['curl', 'javascript', 'python'] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setCodeLanguage(lang)}
                  className={`pb-2 px-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    codeLanguage === lang
                      ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {lang === 'curl'
                    ? 'cURL'
                    : lang === 'javascript'
                      ? 'JavaScript (Fetch)'
                      : 'Python (urllib)'}
                </button>
              ))}
            </div>

            {/* Code Preview */}
            <div className="flex-1 p-4 overflow-y-auto min-h-0 bg-[var(--bg-canvas)]">
              <pre className="font-mono text-xs text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap break-all p-3 rounded-xl bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] selection:bg-indigo-500/30">
                {
                  generatePlaygroundCodeSnippet(
                    codeLanguage,
                    typeof window !== 'undefined'
                      ? window.location.origin
                      : 'http://localhost:8787',
                    turns,
                    currentRunSettings,
                    inputPrompt
                  ).code
                }
              </pre>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/50">
              <span className="font-mono text-xs text-[var(--text-muted)]">
                {
                  generatePlaygroundCodeSnippet(
                    codeLanguage,
                    typeof window !== 'undefined'
                      ? window.location.origin
                      : 'http://localhost:8787',
                    turns,
                    currentRunSettings,
                    inputPrompt
                  ).filename
                }
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadGeneratedCode}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('playground.downloadCode', 'Download')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyGeneratedCode}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 cursor-pointer shadow-xs active:scale-95 transition-all"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>{t('playground.codeCopied', 'Copied!')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t('playground.copyCode', 'Copy Code')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* High-Resolution Image Lightbox Modal */}
      {previewImageUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 select-none"
          onClick={() => setPreviewImageUrl(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewImageUrl(null)}
              className="absolute -top-10 right-0 p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={previewImageUrl}
              alt="High resolution preview"
              className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default PlaygroundView;
