import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Sparkles, Paperclip } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { useToast } from './ToastContext';
import ConfirmDialog from './ConfirmDialog';
import { PlaygroundAttachment, readFileAsAttachment } from '../utils/fileAttachmentHelper';
import {
  DEFAULT_THINKING_LEVEL,
  ModelEffortSuffix,
  normalizeThinkingLevel,
} from '../utils/modelHelpers';
import {
  PLAYGROUND_CUSTOM_MODEL_VALUE,
  resolvePlaygroundSamplingPreset,
  calculateSessionTotalTokens,
  buildTurnScrollbarItems,
  generatePlaygroundCodeSnippet,
  resolveEffectivePresetModels,
  PlaygroundCodeLanguage,
  PlaygroundChatTurn,
  PlaygroundRunSettings as PlaygroundRunSettingsType,
  GroundingMetadata,
  PlaygroundChatSession,
  buildPlaygroundRequest,
  extractSseDataDelta,
  extractNonStreamResult,
  parseStreamingFallbackPayload,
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
import CustomSelect from './CustomSelect';
import { useChatScrollController } from '../hooks/useChatScrollController';
import { useAutoResizeTextarea } from '../hooks/useAutoResizeTextarea';
import type { ChatPlusTrayItem } from './chat/ChatPlusTray';
import { PlaygroundTurnItem } from './chat/PlaygroundTurnItem';
import { PlaygroundHeader } from './chat/PlaygroundHeader';
import { PlaygroundSystemBar } from './chat/PlaygroundSystemBar';
import { PlaygroundHistorySidebar } from './chat/PlaygroundHistorySidebar';
import { PlaygroundComposer } from './chat/PlaygroundComposer';
import { PlaygroundRunSettings } from './chat/PlaygroundRunSettings';
import { PlaygroundCodeModal } from './chat/PlaygroundCodeModal';
import {
  formatPlaygroundSessionAsMarkdown,
  formatPlaygroundSessionAsJson,
  sanitizeExportFilename,
  triggerTextFileDownload,
  copyTextToClipboard,
  type ChatExportLabels,
} from '../utils/chatExportHelper';
import { SlidersHorizontal, Copy, Trash2, Code2, FileCode, Globe } from 'lucide-react';

export interface PlaygroundViewProps {
  adminKey?: string;
  onMobileBack?: () => void;
  presetModels?: ReadonlyArray<string>;
  isFullscreen?: boolean;
  isCompactPane?: boolean;
}

export const PlaygroundView: React.FC<PlaygroundViewProps> = ({
  adminKey,
  onMobileBack,
  presetModels,
  isFullscreen = false,
  isCompactPane = false,
}) => {
  const { t } = useTranslation();
  const {
    info: showInfoToast,
    warning: showWarningToast,
    success: showSuccessToast,
    error: showErrorToast,
  } = useToast();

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
  const [thinkingLevel, setThinkingLevel] = useState<ModelEffortSuffix>(() =>
    normalizeThinkingLevel(firstSession.thinkingLevel)
  );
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

  // UI state & panels (Desktop starts with Run Settings open; Mobile/compact split starts with both closed)
  const [inputPrompt, setInputPrompt] = useState<string>('');
  const [isSystemBarOpen, setIsSystemBarOpen] = useState<boolean>(false);
  const [isSystemOpen, setIsSystemOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(() =>
    isCompactPane ? false : getInitialPlaygroundSettingsOpen()
  );
  const wasCompactPaneRef = useRef<boolean>(isCompactPane);

  useEffect(() => {
    if (!wasCompactPaneRef.current && isCompactPane) {
      setIsHistoryOpen(false);
      setIsSettingsOpen(false);
    }
    wasCompactPaneRef.current = isCompactPane;
  }, [isCompactPane]);
  const [isAdvancedGroupOpen, setIsAdvancedGroupOpen] = useState<boolean>(false);
  const [isRawMode, setIsRawMode] = useState<boolean>(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState<boolean>(false);
  const [isToolsPopoverOpen, setIsToolsPopoverOpen] = useState<boolean>(false);
  const [isCodeModalOpen, setIsCodeModalOpen] = useState<boolean>(false);
  const [isClearAllConfirmOpen, setIsClearAllConfirmOpen] = useState<boolean>(false);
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
  const toolsPopoverRef = useRef<HTMLDivElement | null>(null);

  // Multimodal file attachments state
  const [stagedAttachments, setStagedAttachments] = useState<PlaygroundAttachment[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Layered Escape closing order
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewImageUrl) {
        setPreviewImageUrl(null);
      } else if (isCodeModalOpen) {
        setIsCodeModalOpen(false);
      } else if (isMoreMenuOpen || isToolsPopoverOpen) {
        setIsMoreMenuOpen(false);
        setIsToolsPopoverOpen(false);
      } else if (editingTurnId) {
        setEditingTurnId(null);
      } else if (isSystemBarOpen) {
        setIsSystemBarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    previewImageUrl,
    isCodeModalOpen,
    isMoreMenuOpen,
    isToolsPopoverOpen,
    editingTurnId,
    isSystemBarOpen,
  ]);

  useEffect(() => {
    if (!isToolsPopoverOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (toolsPopoverRef.current && !toolsPopoverRef.current.contains(e.target as Node)) {
        setIsToolsPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [isToolsPopoverOpen]);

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

  const currentRunSettings: PlaygroundRunSettingsType = useMemo(
    () => ({
      model: effectiveModel,
      temperature,
      maxTokens,
      stream,
      thinkingEnabled,
      thinkingLevel,
      searchEnabled,
      systemInstruction,
      apiKey,
      adminKey,
    }),
    [
      effectiveModel,
      temperature,
      maxTokens,
      stream,
      thinkingEnabled,
      thinkingLevel,
      searchEnabled,
      systemInstruction,
      apiKey,
      adminKey,
    ]
  );

  const effectivePresetModels = useMemo(
    () => resolveEffectivePresetModels(presetModels),
    [presetModels]
  );

  // Sync preset vs custom selection when runtime presetModels change
  useEffect(() => {
    if (isCustomModel) {
      const trimmedCustom = customModelName.trim();
      if (trimmedCustom && effectivePresetModels.includes(trimmedCustom)) {
        setModel(trimmedCustom);
        setIsCustomModel(false);
      }
    } else if (model && !effectivePresetModels.includes(model)) {
      setCustomModelName(model);
      setIsCustomModel(true);
    }
  }, [effectivePresetModels, isCustomModel, customModelName, model]);

  const modelSelectOptions = useMemo(
    () =>
      buildPlaygroundModelSelectOptions(
        effectivePresetModels,
        t('playground.customModel', 'Custom Model')
      ),
    [effectivePresetModels, t]
  );

  const selectModelValue =
    !isCustomModel && effectivePresetModels.includes(model) ? model : PLAYGROUND_CUSTOM_MODEL_VALUE;

  const displayTitle = useMemo(() => {
    if (isCustomTitle && sessionTitle.trim()) {
      return sessionTitle.trim();
    }
    return deriveSessionTitleFromTurns(turns, t('playground.untitledChat', 'New Chat'));
  }, [isCustomTitle, sessionTitle, turns, t]);

  const systemInstructionPreview = useMemo(
    () => formatSystemInstructionPreview(systemInstruction, 60),
    [systemInstruction]
  );

  const totalTokens = useMemo(() => calculateSessionTotalTokens(turns), [turns]);

  const scrollbarItems = useMemo(
    () => buildTurnScrollbarItems(turns, t('playground.userRole', 'User')),
    [turns, t]
  );

  const activeSamplingPreset = useMemo(
    () => resolvePlaygroundSamplingPreset(temperature),
    [temperature]
  );

  const codeSnippet = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8787';
    return generatePlaygroundCodeSnippet(
      codeLanguage,
      origin,
      turns,
      currentRunSettings,
      inputPrompt
    );
  }, [codeLanguage, turns, currentRunSettings, inputPrompt]);

  const handleToggleDrawer = useCallback(
    (target: 'history' | 'settings') => {
      const next = resolvePlaygroundDrawerToggle(
        target,
        { isHistoryOpen, isSettingsOpen },
        isCompactPane || isMobileScreenOrDevice()
      );
      setIsHistoryOpen(next.isHistoryOpen);
      setIsSettingsOpen(next.isSettingsOpen);
    },
    [isHistoryOpen, isSettingsOpen, isCompactPane]
  );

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
        normalizeThinkingLevel(existing.thinkingLevel) === thinkingLevel &&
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
        thinkingLevel,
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
    thinkingLevel,
    stream,
    temperature,
    maxTokens,
    systemInstruction,
    turns,
    sessionTitle,
    isCustomTitle,
    t,
  ]);

  const contentVersion = useMemo(
    () =>
      `${turns.length}_${turns[turns.length - 1]?.content?.length ?? 0}_${
        turns[turns.length - 1]?.thinking?.length ?? 0
      }`,
    [turns]
  );

  const [isPlusTrayOpen, setIsPlusTrayOpen] = useState<boolean>(false);
  const [activeTurnActionsId, setActiveTurnActionsId] = useState<string | null>(null);

  const {
    isPinnedToBottom,
    hasUnreadBelow,
    scrollToBottom,
    handleScroll,
    handleTouchStart,
    handleTouchMove,
    handleCanvasClick,
  } = useChatScrollController({
    containerRef: chatContainerRef,
    textareaRef,
    isStreaming,
    contentVersion,
    onDismissOverlay: () => {
      setIsPlusTrayOpen(false);
      setActiveTurnActionsId(null);
    },
  });

  useAutoResizeTextarea(textareaRef, inputPrompt, { minHeightPx: 40, maxHeightPx: 140 });

  const handlePromptFocus = () => {
    setIsPlusTrayOpen(false);
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      syncMobileVisualViewport(window, document);
    }
    if (isPinnedToBottom || turns.length > 0) {
      scrollToBottom('auto');
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          if (chatContainerRef.current) {
            syncChatContainerScrollToBottom(chatContainerRef.current, 'auto');
          }
        });
      }
    }
  };

  const handlePromptBlur = () => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      resetMobileViewportScrollAndScale(window, document);
    }
    if (isPinnedToBottom && chatContainerRef.current) {
      requestAnimationFrame(() => {
        if (chatContainerRef.current) {
          syncChatContainerScrollToBottom(chatContainerRef.current, 'auto');
        }
      });
    }
  };

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
  };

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

  const handleNewChat = () => {
    if (isStreaming) {
      handleStop();
    }
    const fresh = createPlaygroundSession({
      searchEnabled,
      model,
      isCustomModel,
      customModelName,
      thinkingEnabled,
      thinkingLevel,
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
    setThinkingLevel(normalizeThinkingLevel(session.thinkingLevel));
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
      setThinkingLevel(normalizeThinkingLevel(nextActive.thinkingLevel));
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
    setIsClearAllConfirmOpen(true);
  };

  const executeClearAllHistory = () => {
    setIsClearAllConfirmOpen(false);
    const fresh = createPlaygroundSession({
      searchEnabled,
      model,
      isCustomModel,
      customModelName,
      thinkingEnabled,
      thinkingLevel,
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

  const handleClearChat = useCallback(() => {
    if (isStreaming) {
      handleStop();
    }
    setTurns([]);
    setStagedAttachments([]);
    if (!isCustomTitle) {
      setSessionTitle('');
    }
  }, [isStreaming, isCustomTitle]);

  const handleMakeCopy = useCallback(() => {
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
      thinkingLevel,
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
  }, [
    sessionTitle,
    model,
    isCustomModel,
    customModelName,
    temperature,
    maxTokens,
    stream,
    thinkingEnabled,
    thinkingLevel,
    searchEnabled,
    systemInstruction,
    turns,
    showInfoToast,
    t,
  ]);

  // Reset Run Settings to defaults (preserves system instructions)
  const handleResetSettings = () => {
    setTemperature(1.0);
    setMaxTokens(8192);
    setThinkingEnabled(false);
    setThinkingLevel(DEFAULT_THINKING_LEVEL);
    setSearchEnabled(false);
    setStream(true);
  };

  const buildActiveExportSession = useCallback((): PlaygroundChatSession => {
    const existing = sessions.find((s) => s.id === activeSessionId);
    const now = Date.now();
    return {
      id: activeSessionId,
      title: displayTitle,
      isCustomTitle,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      protocol: 'gemini',
      searchEnabled,
      model,
      isCustomModel,
      customModelName,
      temperature,
      maxTokens,
      stream,
      thinkingEnabled,
      thinkingLevel,
      systemInstruction,
      turns,
    };
  }, [
    sessions,
    activeSessionId,
    displayTitle,
    isCustomTitle,
    searchEnabled,
    model,
    isCustomModel,
    customModelName,
    temperature,
    maxTokens,
    stream,
    thinkingEnabled,
    thinkingLevel,
    systemInstruction,
    turns,
  ]);

  const buildPlaygroundExportLabels = useCallback(
    (): ChatExportLabels => ({
      userRole: t('playground.userRole', 'User'),
      modelRole: t('playground.modelRole', 'Model'),
      systemInstruction: t('playground.systemInstructions', 'System Instructions'),
      thinkingProcess: t('chatExport.thinkingProcess', 'Thinking Process'),
      attachments: t('chatExport.attachments', 'Attachments'),
      searchSources: t('playground.searchSources', 'Search Sources'),
      searchQueries: t('playground.searchQueries', 'Search Queries'),
      modelLabel: t('playground.model', 'Model'),
      exportedAtLabel: t('chatExport.exportedAtLabel', 'Exported At'),
      temperatureLabel: t('playground.temperature', 'Temperature'),
      maxTokensLabel: t('playground.maxTokens', 'Max Output Tokens'),
      thinkingLabel: t('playground.thinkingToolChip', 'Thinking'),
      searchLabel: t('playground.searchToolChip', 'Google Search'),
      enabledLabel: t('chatExport.enabledLabel', 'On'),
      disabledLabel: t('chatExport.disabledLabel', 'Off'),
      errorLabel: t('common.error', 'Error'),
      untitledPlayground: t('playground.untitledChat', 'New Chat'),
    }),
    [t]
  );

  const handleExportMarkdown = useCallback(() => {
    if (turns.length === 0) return;
    const snapshot = buildActiveExportSession();
    const markdown = formatPlaygroundSessionAsMarkdown(snapshot, {
      labels: buildPlaygroundExportLabels(),
      effectiveModel,
    });
    const filename = sanitizeExportFilename(snapshot.title, 'playground-chat', 'md');
    triggerTextFileDownload(markdown, filename, 'text/markdown;charset=utf-8');
    showSuccessToast(t('chatExport.exportedMarkdownToast', 'Exported Markdown file'));
  }, [
    turns.length,
    buildActiveExportSession,
    buildPlaygroundExportLabels,
    effectiveModel,
    showSuccessToast,
    t,
  ]);

  const handleExportJson = useCallback(() => {
    if (turns.length === 0) return;
    const snapshot = buildActiveExportSession();
    const json = formatPlaygroundSessionAsJson(snapshot, { effectiveModel });
    const filename = sanitizeExportFilename(snapshot.title, 'playground-chat', 'json');
    triggerTextFileDownload(json, filename, 'application/json;charset=utf-8');
    showSuccessToast(t('chatExport.exportedJsonToast', 'Exported JSON file'));
  }, [turns.length, buildActiveExportSession, effectiveModel, showSuccessToast, t]);

  const handleCopyMarkdown = useCallback(async () => {
    if (turns.length === 0) return;
    const snapshot = buildActiveExportSession();
    const markdown = formatPlaygroundSessionAsMarkdown(snapshot, {
      labels: buildPlaygroundExportLabels(),
      effectiveModel,
    });
    const copied = await copyTextToClipboard(markdown);
    if (copied) {
      showSuccessToast(t('chatExport.copiedMarkdownToast', 'Copied Markdown transcript'));
    } else {
      showErrorToast(t('chatExport.copyFailedToast', 'Failed to copy to clipboard'));
    }
  }, [
    turns.length,
    buildActiveExportSession,
    buildPlaygroundExportLabels,
    effectiveModel,
    showSuccessToast,
    showErrorToast,
    t,
  ]);

  const plusTrayItems: ChatPlusTrayItem[] = useMemo(
    () => [
      {
        id: 'attach',
        label: t('playground.attachFiles', '图片/文件'),
        icon: <Paperclip className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          fileInputRef.current?.click();
        },
      },
      {
        id: 'thinking',
        label: t('playground.thinkingMode', '深度思考'),
        icon: <Sparkles className="w-5 h-5" />,
        active: thinkingEnabled,
        activeTone: 'amber',
        onClick: () => setThinkingEnabled(!thinkingEnabled),
      },
      {
        id: 'search',
        label: t('playground.searchSources', '联网搜索'),
        icon: <Globe className="w-5 h-5" />,
        active: searchEnabled,
        activeTone: 'blue',
        onClick: () => setSearchEnabled(!searchEnabled),
      },
      {
        id: 'settings',
        label: t('playground.runSettings', '模型设置'),
        icon: <SlidersHorizontal className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleToggleDrawer('settings');
        },
      },
      {
        id: 'copy',
        label: t('playground.makeCopy', '复制会话'),
        icon: <Copy className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleMakeCopy();
        },
      },
      {
        id: 'clear',
        label: t('playground.clearChat', '清空消息'),
        icon: <Trash2 className="w-5 h-5 text-rose-500" />,
        disabled: turns.length === 0,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleClearChat();
        },
      },
      {
        id: 'raw',
        label: t('playground.rawMode', '原始模式'),
        icon: <Code2 className="w-5 h-5" />,
        active: isRawMode,
        activeTone: 'blue',
        onClick: () => setIsRawMode(!isRawMode),
      },
      {
        id: 'code',
        label: t('playground.getCode', '导出代码'),
        icon: <FileCode className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          setIsCodeModalOpen(true);
        },
      },
    ],
    [
      t,
      thinkingEnabled,
      searchEnabled,
      turns.length,
      isRawMode,
      handleMakeCopy,
      handleClearChat,
      handleToggleDrawer,
    ]
  );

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

  const handleCopyTurn = (turnId: string, content: string) => {
    navigator.clipboard.writeText(content);
    setCopiedTurnId(turnId);
    setTimeout(() => setCopiedTurnId(null), 2000);
  };

  const handleDeleteTurn = (turnId: string) => {
    if (isStreaming) return;
    setTurns((prev) => prev.filter((turn) => turn.id !== turnId));
  };

  const handleSaveTurnEdit = (turnId: string) => {
    const trimmed = editingTurnText.trim();
    setTurns((prev) =>
      prev.map((turn) => (turn.id === turnId ? { ...turn, content: trimmed } : turn))
    );
    setEditingTurnId(null);
    setEditingTurnText('');
  };

  const handleCopyGeneratedCode = () => {
    navigator.clipboard.writeText(codeSnippet.code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleDownloadGeneratedCode = () => {
    const blob = new Blob([codeSnippet.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = codeSnippet.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSend = async (overrideBaseTurns?: PlaygroundChatTurn[]) => {
    if (isStreaming) return;

    scrollToBottom('auto');
    setIsPlusTrayOpen(false);
    setActiveTurnActionsId(null);
    if (isMobileScreenOrDevice() && typeof window !== 'undefined') {
      textareaRef.current?.blur();
    }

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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isMobileScreenOrDevice()) {
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (inputPrompt.trim() || stagedAttachments.length > 0) {
        handleSend();
      }
    }
  };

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

  const canStartNewChat = turns.length > 0 || Boolean(inputPrompt) || stagedAttachments.length > 0;

  return (
    <div
      className={`relative flex-1 flex flex-row h-full min-h-0 min-w-0 bg-[var(--bg-canvas)] overflow-hidden ${
        isFullscreen || isCompactPane
          ? 'border-0 rounded-none'
          : 'md:rounded-xl md:border md:border-[var(--border-subtle)] md:shadow-sm'
      }`}
    >
      {/* Column 1: Left Chat History Sidebar */}
      <PlaygroundHistorySidebar
        isOpen={isHistoryOpen}
        isCompactPane={isCompactPane}
        sessions={sessions}
        filteredSessions={filteredSessions}
        activeSessionId={activeSessionId}
        searchQuery={historySearch}
        onChangeSearch={setHistorySearch}
        onClose={() => setIsHistoryOpen(false)}
        onNewChat={handleNewChat}
        onSelectSession={handleSelectSession}
        onDeleteSession={handleDeleteSession}
        onClearAll={handleClearAllHistory}
      />

      {/* Column 2: Center Main Chat Workbench */}
      <div
        className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-surface)] relative"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Drag and Drop Upload Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-40 bg-[var(--accent-soft-bg)] backdrop-blur-[2px] border-2 border-dashed border-[var(--accent-fill)] rounded-xl flex flex-col items-center justify-center p-4 pointer-events-none transition-all">
            <div className="p-3 bg-[var(--bg-surface)] rounded-full shadow-lg text-[var(--accent-text)] mb-2 border border-[var(--border-subtle)]">
              <Paperclip className="w-6 h-6 animate-bounce" />
            </div>
            <span className="text-sm font-medium text-[var(--accent-text)]">
              {t('playground.dragDropHint', 'Drop files to upload to chat')}
            </span>
          </div>
        )}

        <PlaygroundHeader
          displayTitle={displayTitle}
          effectiveModel={effectiveModel}
          thinkingEnabled={thinkingEnabled}
          searchEnabled={searchEnabled}
          totalTokens={totalTokens}
          hasTurns={turns.length > 0}
          canStartNewChat={canStartNewChat}
          hasSystemInstruction={Boolean(systemInstruction.trim())}
          isSystemBarOpen={isSystemBarOpen}
          isHistoryOpen={isHistoryOpen}
          isSettingsOpen={isSettingsOpen}
          isRawMode={isRawMode}
          hasCustomApiKey={Boolean(apiKey.trim())}
          isEditingTitle={isEditingTitle}
          editingTitleText={editingTitleText}
          titleInputRef={titleInputRef}
          isMoreMenuOpen={isMoreMenuOpen}
          onMobileBack={onMobileBack}
          onToggleHistory={() => handleToggleDrawer('history')}
          onToggleSettings={() => handleToggleDrawer('settings')}
          onToggleSystemBar={() => setIsSystemBarOpen((prev) => !prev)}
          onStartRename={handleStartRename}
          onChangeEditingTitle={setEditingTitleText}
          onSaveTitle={handleSaveTitle}
          onCancelRename={() => setIsEditingTitle(false)}
          onNewChat={handleNewChat}
          onOpenCodeModal={() => setIsCodeModalOpen(true)}
          onToggleMoreMenu={() => setIsMoreMenuOpen((prev) => !prev)}
          onCloseMoreMenu={() => setIsMoreMenuOpen(false)}
          onToggleRawMode={() => setIsRawMode((prev) => !prev)}
          onMakeCopy={handleMakeCopy}
          onClearChat={handleClearChat}
          onExportMarkdown={handleExportMarkdown}
          onExportJson={handleExportJson}
          onCopyMarkdown={handleCopyMarkdown}
        />

        <PlaygroundSystemBar
          isOpen={isSystemBarOpen}
          value={systemInstruction}
          onChange={setSystemInstruction}
          onClose={() => setIsSystemBarOpen(false)}
        />

        {/* Center Workbench Stage (Single-DOM Composer across Hero and Docked states) */}
        <div
          className={`flex-1 min-h-0 flex flex-col relative bg-[var(--bg-surface)] ${
            turns.length === 0 ? 'md:justify-center' : ''
          }`}
        >
          {turns.length === 0 ? (
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col justify-between md:contents">
              <div className="order-1 ui-ambient-stage rounded-xl flex flex-col items-center justify-center text-center max-w-xl w-full mx-auto px-4 pt-6 pb-4 md:pb-6 select-none">
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl ui-brand-medallion text-[var(--accent-text)] flex items-center justify-center mb-3">
                  <Sparkles className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)] mb-1">
                  {t('playground.aiStudioTitle', 'AI Chat Workbench')}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] max-w-md mb-4 leading-relaxed">
                  {t(
                    'playground.aiStudioSubtitle',
                    'Interactive multi-turn chat and prototyping workbench'
                  )}
                </p>

                {/* Inline Model Switcher */}
                <div className="flex items-center justify-center w-full max-w-xs sm:w-72">
                  <div className="w-full">
                    <CustomSelect
                      size="sm"
                      value={selectModelValue}
                      onChange={handleModelDropdownChange}
                      options={modelSelectOptions}
                      icon={<Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
                    />
                  </div>
                </div>

                {isCustomModel && (
                  <div className="w-full max-w-xs sm:w-72 mt-2.5">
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
              </div>

              {/* Starter Prompt Pills (Empty state: above composer on mobile, below composer on desktop) */}
              <div className="order-2 md:order-3 px-3 sm:px-5 pb-2 md:pt-4">
                <div className="max-w-[840px] w-full mx-auto flex flex-wrap items-center justify-center gap-2">
                  {starterPrompts.map((s, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setInputPrompt(s.prompt);
                        textareaRef.current?.focus();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-soft-border)] hover:bg-[var(--accent-soft-bg)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer max-w-full"
                      title={s.prompt}
                    >
                      <span className="font-semibold text-[var(--accent-text)] shrink-0">
                        {s.title}
                      </span>
                      <span className="text-[var(--text-muted)]">·</span>
                      <span className="truncate max-w-[200px] sm:max-w-[230px]">{s.prompt}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={chatContainerRef}
              onScroll={handleScroll}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onClick={handleCanvasClick}
              className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-5 pt-4 pb-6 min-h-0 bg-[var(--bg-surface)]"
            >
              <div className="min-h-full flex flex-col justify-end max-w-[840px] w-full mx-auto space-y-6">
                {turns.map((turn, index) => {
                  const prevTurn = index > 0 ? turns[index - 1] : null;
                  const showAuthorHeader = !prevTurn || prevTurn.role !== turn.role;
                  const isLatestAssistant =
                    turn.role === 'assistant' &&
                    (index === turns.length - 1 ||
                      (index === turns.length - 2 && turns[turns.length - 1].role === 'user'));

                  return (
                    <PlaygroundTurnItem
                      key={turn.id}
                      turn={turn}
                      index={index}
                      showAuthorHeader={showAuthorHeader}
                      isStreamingTurn={isStreaming && index === turns.length - 1}
                      isLatestAssistant={isLatestAssistant}
                      isRawMode={isRawMode}
                      isEditing={editingTurnId === turn.id}
                      editingText={editingTurnText}
                      isCopied={copiedTurnId === turn.id}
                      isActionsExpanded={activeTurnActionsId === turn.id}
                      onToggleActions={(turnId) =>
                        setActiveTurnActionsId((prev) => (prev === turnId ? null : turnId))
                      }
                      onStartEdit={(turnId, content) => {
                        setEditingTurnId(turnId);
                        setEditingTurnText(content);
                      }}
                      onChangeEditText={setEditingTurnText}
                      onSaveEdit={handleSaveTurnEdit}
                      onCancelEdit={() => setEditingTurnId(null)}
                      onRegenerate={handleRegenerate}
                      onCopy={handleCopyTurn}
                      onDelete={handleDeleteTurn}
                      onPreviewImage={(url) => setPreviewImageUrl(url)}
                    />
                  );
                })}
                <div ref={chatBottomRef} />
              </div>
            </div>
          )}

          {/* ItemsScrollbar Navigation along right edge */}
          {turns.length > 0 && scrollbarItems.length > 0 && (
            <div className="absolute right-2 top-4 bottom-28 w-5 flex-col items-center justify-center pointer-events-none z-10 hidden sm:flex">
              <div className="flex flex-col items-center gap-2 py-2 px-1 rounded-full ui-frosted-surface-soft backdrop-blur-sm border border-[var(--border-subtle)] shadow-2xs pointer-events-auto">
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
                    className="group/marker relative w-2.5 h-2.5 rounded-full bg-zinc-300 dark:bg-zinc-600 hover:bg-[var(--accent-fill)] hover:scale-125 transition-all cursor-pointer"
                    title={item.label}
                  >
                    <div className="absolute right-full mr-2 top-1/2 -translate-y-1/2 hidden group-hover/marker:block px-2 py-1 rounded bg-zinc-900 dark:bg-zinc-100 text-zinc-50 dark:text-zinc-900 text-[10px] font-mono whitespace-nowrap shadow-md pointer-events-none z-30">
                      {item.label}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Single-DOM Composer Slot */}
          <div
            key="playground-composer-slot"
            className={
              turns.length === 0 ? 'order-3 md:order-2 w-full shrink-0' : 'w-full shrink-0'
            }
          >
            <PlaygroundComposer
              variant={turns.length === 0 ? 'hero' : 'docked'}
              textareaRef={textareaRef}
              fileInputRef={fileInputRef}
              toolsPopoverRef={toolsPopoverRef}
              inputPrompt={inputPrompt}
              stagedAttachments={stagedAttachments}
              isStreaming={isStreaming}
              thinkingEnabled={thinkingEnabled}
              thinkingLevel={thinkingLevel}
              searchEnabled={searchEnabled}
              isToolsPopoverOpen={isToolsPopoverOpen}
              isPlusTrayOpen={isPlusTrayOpen}
              plusTrayItems={plusTrayItems}
              showScrollToBottom={!isPinnedToBottom}
              hasUnreadBelow={hasUnreadBelow}
              onScrollToBottom={() => scrollToBottom('smooth')}
              onChangePrompt={setInputPrompt}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              onPromptFocus={handlePromptFocus}
              onPromptBlur={handlePromptBlur}
              onFilesSelected={(files) => void handleFilesUpload(files)}
              onInlineText={handleInlineText}
              onRemoveAttachment={(id) =>
                setStagedAttachments((prev) => prev.filter((item) => item.id !== id))
              }
              onPreviewImage={(url) => setPreviewImageUrl(url || null)}
              onTogglePlusTray={() => {
                const next = !isPlusTrayOpen;
                setIsPlusTrayOpen(next);
                if (next) {
                  textareaRef.current?.blur();
                }
              }}
              onToggleToolsPopover={() => setIsToolsPopoverOpen((prev) => !prev)}
              onCloseToolsPopover={() => setIsToolsPopoverOpen(false)}
              onToggleThinking={() => setThinkingEnabled((prev) => !prev)}
              onChangeThinkingLevel={setThinkingLevel}
              onToggleSearch={() => setSearchEnabled((prev) => !prev)}
              onSend={() => void handleSend()}
              onStop={handleStop}
            />
          </div>
        </div>
      </div>

      {/* Column 3: Right RunSettings Panel */}
      <PlaygroundRunSettings
        isOpen={isSettingsOpen}
        isCompactPane={isCompactPane}
        effectiveModel={effectiveModel}
        selectModelValue={selectModelValue}
        modelSelectOptions={modelSelectOptions}
        isCustomModel={isCustomModel}
        customModelName={customModelName}
        totalTokens={totalTokens}
        temperature={temperature}
        maxTokens={maxTokens}
        stream={stream}
        thinkingEnabled={thinkingEnabled}
        thinkingLevel={thinkingLevel}
        searchEnabled={searchEnabled}
        systemInstruction={systemInstruction}
        systemInstructionPreview={systemInstructionPreview}
        isSystemOpen={isSystemOpen}
        isAdvancedGroupOpen={isAdvancedGroupOpen}
        activeSamplingPreset={activeSamplingPreset}
        apiKey={apiKey}
        showApiKey={showApiKey}
        onClose={() => setIsSettingsOpen(false)}
        onReset={handleResetSettings}
        onModelDropdownChange={handleModelDropdownChange}
        onChangeCustomModelName={setCustomModelName}
        onChangeTemperature={setTemperature}
        onToggleThinking={() => setThinkingEnabled((prev) => !prev)}
        onChangeThinkingLevel={setThinkingLevel}
        onToggleSearch={() => setSearchEnabled((prev) => !prev)}
        onToggleSystemOpen={() => setIsSystemOpen((prev) => !prev)}
        onChangeSystemInstruction={setSystemInstruction}
        onToggleAdvancedGroup={() => setIsAdvancedGroupOpen((prev) => !prev)}
        onChangeMaxTokens={setMaxTokens}
        onToggleStream={() => setStream((prev) => !prev)}
        onChangeApiKey={setApiKey}
        onToggleShowApiKey={() => setShowApiKey((prev) => !prev)}
      />

      <PlaygroundCodeModal
        isCodeModalOpen={isCodeModalOpen}
        codeLanguage={codeLanguage}
        codeSnippet={codeSnippet}
        copiedCode={copiedCode}
        onChangeCodeLanguage={setCodeLanguage}
        onCopyCode={handleCopyGeneratedCode}
        onDownloadCode={handleDownloadGeneratedCode}
        onCloseCodeModal={() => setIsCodeModalOpen(false)}
        previewImageUrl={previewImageUrl}
        onClosePreviewImage={() => setPreviewImageUrl(null)}
      />

      <ConfirmDialog
        isOpen={isClearAllConfirmOpen}
        tone="danger"
        title={t('playground.clearAllHistory', '清空全部历史记录')}
        message={t(
          'playground.confirmClearAllHistory',
          'Are you sure you want to delete all saved conversations from this browser?'
        )}
        confirmLabel={t('playground.clearAllHistory', '确认清空')}
        onCancel={() => setIsClearAllConfirmOpen(false)}
        onConfirm={executeClearAllHistory}
      />
    </div>
  );
};

export default PlaygroundView;
