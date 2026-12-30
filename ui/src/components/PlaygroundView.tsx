import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Paperclip,
  SlidersHorizontal,
  Copy,
  Trash2,
  Code2,
  FileCode,
  Globe,
  Braces,
  Terminal,
  Link2,
  Users,
  RefreshCw,
  Layers,
  Lightbulb,
  Swords,
  TrendingUp,
  ShieldAlert,
  Scale,
  History,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { useToast } from './ToastContext';
import ConfirmDialog from './ConfirmDialog';
import { resolveTintedTone } from '../theme/toneHelpers';
import { PlaygroundAttachment, readFileAsAttachment } from '../utils/fileAttachmentHelper';
import {
  DEFAULT_THINKING_LEVEL,
  ModelEffortSuffix,
  normalizeThinkingLevel,
} from '../utils/modelHelpers';
import {
  AVATAR_GRADIENT_OPTIONS,
  PRESET_GROUP_TEMPLATES,
  loadWorkbenchMode,
  saveWorkbenchMode,
  type GroupAgentMember,
  type WorkbenchMode,
} from '../utils/agentGroupChatHelper';
import {
  DEFAULT_RESPONSE_SCHEMA,
  resolvePlaygroundSamplingPreset,
  calculateSessionTokenBreakdown,
  generatePlaygroundCodeSnippet,
  resolveEffectivePresetModels,
  validateJsonSchemaText,
  isPlaygroundSubmitShortcut,
  branchSessionFromTurn,
  mergeExecutionBlocks,
  loadStarredPlaygroundModels,
  saveStarredPlaygroundModels,
  PlaygroundCodeLanguage,
  PlaygroundChatTurn,
  PlaygroundExecutionBlock,
  PlaygroundUrlContextMetadata,
  PlaygroundSamplingPreset,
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
import { useChatScrollController } from '../hooks/useChatScrollController';
import { useAutoResizeTextarea } from '../hooks/useAutoResizeTextarea';
import { useRoundtableController } from '../hooks/useRoundtableController';
import type { ChatPlusTrayItem } from './chat/ChatPlusTray';
import { PlaygroundTurnItem } from './chat/PlaygroundTurnItem';
import { PlaygroundHeader } from './chat/PlaygroundHeader';
import { PlaygroundHistorySidebar } from './chat/PlaygroundHistorySidebar';
import { PlaygroundComposer } from './chat/PlaygroundComposer';
import { PlaygroundRunSettings } from './chat/PlaygroundRunSettings';
import { PlaygroundCodeModal } from './chat/PlaygroundCodeModal';
import { PlaygroundModelSelectorModal } from './chat/PlaygroundModelSelectorModal';
import { PlaygroundSystemModal } from './chat/PlaygroundSystemModal';
import { PlaygroundSchemaModal } from './chat/PlaygroundSchemaModal';
import {
  PlaygroundZeroState,
  type PlaygroundZeroStateChip,
} from './chat/PlaygroundZeroState';
import {
  PlaygroundTurnScrollbar,
  type TurnScrollbarItem,
} from './chat/PlaygroundTurnScrollbar';
import { RoundtableRosterPanel } from './chat/RoundtableRosterPanel';
import { RoundtableMemberModal } from './chat/RoundtableMemberModal';
import { RoundtableComposer } from './chat/RoundtableComposer';
import { GroupChatMessageItem } from './chat/GroupChatMessageItem';
import { ParallelAuditGroupCard } from './chat/ParallelAuditGroupCard';
import {
  formatPlaygroundSessionAsMarkdown,
  formatPlaygroundSessionAsJson,
  sanitizeExportFilename,
  triggerTextFileDownload,
  copyTextToClipboard,
  type ChatExportLabels,
} from '../utils/chatExportHelper';

export interface PlaygroundViewProps {
  adminKey?: string;
  onMobileBack?: () => void;
  presetModels?: ReadonlyArray<string>;
  isFullscreen?: boolean;
  isCompactPane?: boolean;
  initialMode?: WorkbenchMode;
  externalModeRequest?: { mode: WorkbenchMode; nonce: number };
}

const DEFAULT_TOP_P = 0.95;
const DEFAULT_TOP_K = 64;

function renderRoundtableTemplateIcon(templateId: string): React.ReactNode {
  switch (templateId) {
    case 'tech_review':
      return <Layers className="w-4 h-4 text-[var(--accent-text)] shrink-0" />;
    case 'brainstorm':
      return <Lightbulb className="w-4 h-4 text-[var(--accent-text)] shrink-0" />;
    case 'debate':
      return <Swords className="w-4 h-4 text-[var(--accent-text)] shrink-0" />;
    case 'stock_analysis':
      return <TrendingUp className="w-4 h-4 text-[var(--accent-text)] shrink-0" />;
    case 'stock_risk':
      return <ShieldAlert className="w-4 h-4 text-[var(--accent-text)] shrink-0" />;
    case 'legal_counsel':
      return <Scale className="w-4 h-4 text-[var(--accent-text)] shrink-0" />;
    default:
      return <Users className="w-4 h-4 text-[var(--accent-text)] shrink-0" />;
  }
}

export const PlaygroundView: React.FC<PlaygroundViewProps> = ({
  adminKey,
  onMobileBack,
  presetModels,
  isFullscreen = false,
  isCompactPane = false,
  initialMode,
  externalModeRequest,
}) => {
  const { t } = useTranslation();
  const {
    info: showInfoToast,
    warning: showWarningToast,
    success: showSuccessToast,
    error: showErrorToast,
  } = useToast();

  // Unified workbench mode ('single' | 'roundtable'), persisted locally
  const [mode, setMode] = useState<WorkbenchMode>(() => initialMode ?? loadWorkbenchMode());
  const isRoundtableMode = mode === 'roundtable';
  const lastExternalModeNonceRef = useRef<number | null>(null);

  const handleChangeMode = useCallback((nextMode: WorkbenchMode) => {
    setMode(nextMode);
    saveWorkbenchMode(nextMode);
    setIsMoreMenuOpen(false);
    setIsToolsPopoverOpen(false);
    setIsPlusTrayOpen(false);
    setIsRoundtablePlusTrayOpen(false);
    setIsEditingTitle(false);
  }, []);

  useEffect(() => {
    if (
      externalModeRequest &&
      externalModeRequest.nonce !== lastExternalModeNonceRef.current
    ) {
      lastExternalModeNonceRef.current = externalModeRequest.nonce;
      setMode(externalModeRequest.mode);
      saveWorkbenchMode(externalModeRequest.mode);
      setIsMoreMenuOpen(false);
      setIsToolsPopoverOpen(false);
      setIsPlusTrayOpen(false);
      setIsRoundtablePlusTrayOpen(false);
      setIsEditingTitle(false);
    }
  }, [externalModeRequest]);

  // Mount independent roundtable controller (keeps streaming alive across mode switches)
  const roundtable = useRoundtableController({
    adminKey: adminKey || '',
    presetModels,
    onSuccess: showSuccessToast,
    onError: showErrorToast,
  });

  // Multi-session state initialization
  const initialSessionsRef = useRef<PlaygroundChatSession[] | null>(null);
  if (initialSessionsRef.current === null) {
    const loaded = loadPlaygroundSessionsFromStorage();
    initialSessionsRef.current = loaded.length > 0 ? loaded : [createPlaygroundSession()];
  }
  const firstSession = initialSessionsRef.current[0] || createPlaygroundSession();

  const [sessions, setSessions] = useState<PlaygroundChatSession[]>(initialSessionsRef.current);
  const [activeSessionId, setActiveSessionId] = useState<string>(firstSession.id);

  // Starred models persisted locally
  const [starredModels, setStarredModels] = useState<string[]>(() => loadStarredPlaygroundModels());

  // Active session parameters
  const [searchEnabled, setSearchEnabled] = useState<boolean>(Boolean(firstSession.searchEnabled));
  const [urlContextEnabled, setUrlContextEnabled] = useState<boolean>(
    Boolean(firstSession.urlContextEnabled)
  );
  const [codeExecutionEnabled, setCodeExecutionEnabled] = useState<boolean>(
    Boolean(firstSession.codeExecutionEnabled)
  );
  const [structuredOutputEnabled, setStructuredOutputEnabled] = useState<boolean>(
    Boolean(firstSession.structuredOutputEnabled)
  );
  const [responseSchema, setResponseSchema] = useState<string>(
    firstSession.responseSchema ?? DEFAULT_RESPONSE_SCHEMA
  );
  const [model, setModel] = useState<string>(firstSession.model);
  const [isCustomModel, setIsCustomModel] = useState<boolean>(firstSession.isCustomModel);
  const [customModelName, setCustomModelName] = useState<string>(firstSession.customModelName);
  const [thinkingEnabled, setThinkingEnabled] = useState<boolean>(firstSession.thinkingEnabled);
  const [thinkingLevel, setThinkingLevel] = useState<ModelEffortSuffix>(() =>
    normalizeThinkingLevel(firstSession.thinkingLevel)
  );
  const [stream, setStream] = useState<boolean>(firstSession.stream);
  const [temperature, setTemperature] = useState<number>(firstSession.temperature);
  const [topP, setTopP] = useState<number>(
    typeof firstSession.topP === 'number' ? firstSession.topP : DEFAULT_TOP_P
  );
  const [topK, setTopK] = useState<number>(
    typeof firstSession.topK === 'number' ? firstSession.topK : DEFAULT_TOP_K
  );
  const [maxTokens, setMaxTokens] = useState<number>(firstSession.maxTokens);
  const [stopSequences, setStopSequences] = useState<string[]>(
    Array.isArray(firstSession.stopSequences) ? firstSession.stopSequences : []
  );
  const [apiKey, setApiKey] = useState<string>('');
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [turns, setTurns] = useState<PlaygroundChatTurn[]>(firstSession.turns);
  const [systemInstruction, setSystemInstruction] = useState<string>(
    firstSession.systemInstruction
  );
  const [sessionTitle, setSessionTitle] = useState<string>(firstSession.title);
  const [isCustomTitle, setIsCustomTitle] = useState<boolean>(Boolean(firstSession.isCustomTitle));

  // History sidebar & Title edit states
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(() =>
    getInitialPlaygroundHistoryOpen()
  );
  const [historySearch, setHistorySearch] = useState<string>('');
  const [isEditingTitle, setIsEditingTitle] = useState<boolean>(false);
  const [editingTitleText, setEditingTitleText] = useState<string>('');

  // UI state & panels
  const [inputPrompt, setInputPrompt] = useState<string>('');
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
  const [modelSelectorTarget, setModelSelectorTarget] = useState<
    'single' | 'roundtableMember' | null
  >(null);
  const [isSystemModalOpen, setIsSystemModalOpen] = useState<boolean>(false);
  const [isSchemaModalOpen, setIsSchemaModalOpen] = useState<boolean>(false);
  const [isClearAllConfirmOpen, setIsClearAllConfirmOpen] = useState<boolean>(false);
  const [codeLanguage, setCodeLanguage] = useState<PlaygroundCodeLanguage>('curl');
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  // Roundtable UI, modal, attachment, and action states (isolated from single chat)
  const [roundtableInputPrompt, setRoundtableInputPrompt] = useState<string>('');
  const [roundtableAttachments, setRoundtableAttachments] = useState<PlaygroundAttachment[]>([]);
  const [isRoundtablePlusTrayOpen, setIsRoundtablePlusTrayOpen] = useState<boolean>(false);
  const [activeRoundtableMessageActionsId, setActiveRoundtableMessageActionsId] = useState<
    string | null
  >(null);
  const [copiedRoundtableMessageId, setCopiedRoundtableMessageId] = useState<string | null>(null);
  const [editingMember, setEditingMember] = useState<GroupAgentMember | null>(null);
  const [isAddMemberOpen, setIsAddMemberOpen] = useState<boolean>(false);
  const [memberFormData, setMemberFormData] = useState<Partial<GroupAgentMember>>({});
  const isMemberModalOpen = Boolean(editingMember || isAddMemberOpen);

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

  // Separate roundtable refs so switching modes preserves scroll & input independently
  const roundtableContainerRef = useRef<HTMLDivElement | null>(null);
  const roundtableTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const roundtableFileInputRef = useRef<HTMLInputElement | null>(null);

  // Abort single-chat stream on true unmount only (never on mode switch)
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Multimodal file attachments state (single chat)
  const [stagedAttachments, setStagedAttachments] = useState<PlaygroundAttachment[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isPlusTrayOpen, setIsPlusTrayOpen] = useState<boolean>(false);
  const [activeTurnActionsId, setActiveTurnActionsId] = useState<string | null>(null);

  // Layered Escape closing order:
  // 1. previewImageUrl -> 2. modelSelectorTarget -> 3. isMemberModalOpen -> 4. isSchemaModalOpen
  // -> 5. isSystemModalOpen -> 6. isCodeModalOpen -> 7. popovers/trays -> 8. editingTurnId -> 9. mobile/compact drawers
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewImageUrl) {
        setPreviewImageUrl(null);
      } else if (modelSelectorTarget !== null) {
        setModelSelectorTarget(null);
      } else if (isMemberModalOpen) {
        setEditingMember(null);
        setIsAddMemberOpen(false);
      } else if (isSchemaModalOpen) {
        setIsSchemaModalOpen(false);
      } else if (isSystemModalOpen) {
        setIsSystemModalOpen(false);
      } else if (isCodeModalOpen) {
        setIsCodeModalOpen(false);
      } else if (
        isMoreMenuOpen ||
        isToolsPopoverOpen ||
        isPlusTrayOpen ||
        isRoundtablePlusTrayOpen
      ) {
        setIsMoreMenuOpen(false);
        setIsToolsPopoverOpen(false);
        setIsPlusTrayOpen(false);
        setIsRoundtablePlusTrayOpen(false);
      } else if (editingTurnId) {
        setEditingTurnId(null);
      } else if (isCompactPane || isMobileScreenOrDevice()) {
        if (isSettingsOpen) {
          setIsSettingsOpen(false);
        } else if (isHistoryOpen) {
          setIsHistoryOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    previewImageUrl,
    modelSelectorTarget,
    isMemberModalOpen,
    isSchemaModalOpen,
    isSystemModalOpen,
    isCodeModalOpen,
    isMoreMenuOpen,
    isToolsPopoverOpen,
    isPlusTrayOpen,
    isRoundtablePlusTrayOpen,
    editingTurnId,
    isCompactPane,
    isSettingsOpen,
    isHistoryOpen,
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

  const schemaValidation = useMemo(
    () => validateJsonSchemaText(responseSchema),
    [responseSchema]
  );
  const schemaError =
    structuredOutputEnabled && !schemaValidation.ok
      ? ('error' in schemaValidation ? schemaValidation.error : null) ||
        t('playground.schemaInvalidJson', 'Invalid JSON schema')
      : null;

  const handleToggleStarModel = useCallback((targetModel: string) => {
    setStarredModels((prev) => {
      const next = prev.includes(targetModel)
        ? prev.filter((m) => m !== targetModel)
        : [targetModel, ...prev];
      saveStarredPlaygroundModels(next);
      return next;
    });
  }, []);

  const handleFilesUpload = async (
    files: FileList | File[],
    targetMode: WorkbenchMode = mode
  ) => {
    const fileArray = Array.from(files);
    const setTargetAttachments =
      targetMode === 'roundtable' ? setRoundtableAttachments : setStagedAttachments;
    for (const file of fileArray) {
      try {
        const att = await readFileAsAttachment(file);
        setTargetAttachments((prev) => [...prev, att]);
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
      void handleFilesUpload(e.clipboardData.files, 'single');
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
      void handleFilesUpload([file], 'single');
    }
  };

  const handleRoundtablePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData && e.clipboardData.files && e.clipboardData.files.length > 0) {
      e.preventDefault();
      void handleFilesUpload(e.clipboardData.files, 'roundtable');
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
      void handleFilesUpload([file], 'roundtable');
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
      void handleFilesUpload(e.dataTransfer.files, mode);
    }
  };

  const handleInlineText = (attId: string) => {
    const att = stagedAttachments.find((a) => a.id === attId);
    if (att && att.textContent) {
      setInputPrompt((prev) => (prev ? `${prev}\n\n${att.textContent}` : att.textContent || ''));
      setStagedAttachments((prev) => prev.filter((a) => a.id !== attId));
    }
  };

  const handleRoundtableInlineText = (attId: string) => {
    const att = roundtableAttachments.find((a) => a.id === attId);
    if (att && att.textContent) {
      setRoundtableInputPrompt((prev) =>
        prev ? `${prev}\n\n${att.textContent}` : att.textContent || ''
      );
      setRoundtableAttachments((prev) => prev.filter((a) => a.id !== attId));
    }
  };

  const effectiveModel = isCustomModel
    ? customModelName.trim() || 'gemini-flash-lite-latest'
    : model;

  const currentRunSettings: PlaygroundRunSettingsType = useMemo(
    () => ({
      model: effectiveModel,
      temperature,
      topP,
      topK,
      maxTokens,
      stopSequences,
      stream,
      thinkingEnabled,
      thinkingLevel,
      searchEnabled,
      urlContextEnabled,
      codeExecutionEnabled,
      structuredOutputEnabled,
      responseSchema,
      systemInstruction,
      apiKey,
      adminKey,
    }),
    [
      effectiveModel,
      temperature,
      topP,
      topK,
      maxTokens,
      stopSequences,
      stream,
      thinkingEnabled,
      thinkingLevel,
      searchEnabled,
      urlContextEnabled,
      codeExecutionEnabled,
      structuredOutputEnabled,
      responseSchema,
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

  const handleSelectModelFromModal = useCallback(
    (selected: string) => {
      const trimmed = selected.trim();
      if (!trimmed) return;
      if (modelSelectorTarget === 'roundtableMember') {
        setMemberFormData((prev) => ({ ...prev, model: trimmed }));
        return;
      }
      if (effectivePresetModels.includes(trimmed)) {
        setModel(trimmed);
        setIsCustomModel(false);
      } else {
        setCustomModelName(trimmed);
        setIsCustomModel(true);
      }
    },
    [effectivePresetModels, modelSelectorTarget]
  );

  const displayTitle = useMemo(() => {
    if (isCustomTitle && sessionTitle.trim()) {
      return sessionTitle.trim();
    }
    return deriveSessionTitleFromTurns(turns, t('playground.untitledChat', 'New Chat'));
  }, [isCustomTitle, sessionTitle, turns, t]);

  const systemInstructionPreview = useMemo(
    () => formatSystemInstructionPreview(systemInstruction, 72),
    [systemInstruction]
  );

  const tokenBreakdown = useMemo(() => calculateSessionTokenBreakdown(turns), [turns]);

  const activeSamplingPreset = useMemo(
    () => resolvePlaygroundSamplingPreset(temperature, topP, topK),
    [temperature, topP, topK]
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

  const applySessionToState = useCallback((session: PlaygroundChatSession) => {
    setActiveSessionId(session.id);
    setSearchEnabled(Boolean(session.searchEnabled));
    setUrlContextEnabled(Boolean(session.urlContextEnabled));
    setCodeExecutionEnabled(Boolean(session.codeExecutionEnabled));
    setStructuredOutputEnabled(Boolean(session.structuredOutputEnabled));
    setResponseSchema(session.responseSchema ?? DEFAULT_RESPONSE_SCHEMA);
    setModel(session.model);
    setIsCustomModel(session.isCustomModel);
    setCustomModelName(session.customModelName);
    setThinkingEnabled(session.thinkingEnabled);
    setThinkingLevel(normalizeThinkingLevel(session.thinkingLevel));
    setStream(session.stream);
    setTemperature(session.temperature);
    setTopP(typeof session.topP === 'number' ? session.topP : DEFAULT_TOP_P);
    setTopK(typeof session.topK === 'number' ? session.topK : DEFAULT_TOP_K);
    setMaxTokens(session.maxTokens);
    setStopSequences(Array.isArray(session.stopSequences) ? session.stopSequences : []);
    setSystemInstruction(session.systemInstruction);
    setTurns(session.turns);
    setSessionTitle(session.title);
    setIsCustomTitle(Boolean(session.isCustomTitle));
    setIsEditingTitle(false);
    setInputPrompt('');
    setStagedAttachments([]);
  }, []);

  // Synchronize changes in active session into sessions array & localStorage
  useEffect(() => {
    if (isStreaming) return;

    setSessions((prevSessions) => {
      const existing = prevSessions.find((s) => s.id === activeSessionId);
      if (!existing) return prevSessions;

      const stopsEqual =
        JSON.stringify(existing.stopSequences ?? []) === JSON.stringify(stopSequences);
      const turnsEqual = existing.turns === turns;
      const settingsEqual =
        Boolean(existing.searchEnabled) === searchEnabled &&
        Boolean(existing.urlContextEnabled) === urlContextEnabled &&
        Boolean(existing.codeExecutionEnabled) === codeExecutionEnabled &&
        Boolean(existing.structuredOutputEnabled) === structuredOutputEnabled &&
        (existing.responseSchema ?? DEFAULT_RESPONSE_SCHEMA) === responseSchema &&
        existing.model === model &&
        existing.isCustomModel === isCustomModel &&
        existing.customModelName === customModelName &&
        existing.thinkingEnabled === thinkingEnabled &&
        normalizeThinkingLevel(existing.thinkingLevel) === thinkingLevel &&
        existing.stream === stream &&
        existing.temperature === temperature &&
        (typeof existing.topP === 'number' ? existing.topP : DEFAULT_TOP_P) === topP &&
        (typeof existing.topK === 'number' ? existing.topK : DEFAULT_TOP_K) === topK &&
        existing.maxTokens === maxTokens &&
        stopsEqual &&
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
        urlContextEnabled,
        codeExecutionEnabled,
        structuredOutputEnabled,
        responseSchema,
        model,
        isCustomModel,
        customModelName,
        temperature,
        topP,
        topK,
        maxTokens,
        stopSequences,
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
    urlContextEnabled,
    codeExecutionEnabled,
    structuredOutputEnabled,
    responseSchema,
    model,
    isCustomModel,
    customModelName,
    thinkingEnabled,
    thinkingLevel,
    stream,
    temperature,
    topP,
    topK,
    maxTokens,
    stopSequences,
    systemInstruction,
    turns,
    sessionTitle,
    isCustomTitle,
    t,
  ]);

  const contentVersion = useMemo(() => {
    const last = turns[turns.length - 1];
    return `${turns.length}_${last?.content?.length ?? 0}_${last?.thinking?.length ?? 0}_${
      last?.executionBlocks?.length ?? 0
    }`;
  }, [turns]);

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

  // Isolated scroll controller and textarea auto-resize for roundtable mode
  const roundtableScroll = useChatScrollController({
    containerRef: roundtableContainerRef,
    textareaRef: roundtableTextareaRef,
    isStreaming: roundtable.isStreaming,
    contentVersion: roundtable.scrollContentVersion,
    onDismissOverlay: () => {
      setIsRoundtablePlusTrayOpen(false);
      setActiveRoundtableMessageActionsId(null);
    },
  });

  useAutoResizeTextarea(roundtableTextareaRef, roundtableInputPrompt, {
    minHeightPx: 40,
    maxHeightPx: 140,
  });

  const handleRoundtablePromptFocus = () => {
    setIsRoundtablePlusTrayOpen(false);
    setActiveRoundtableMessageActionsId(null);
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      syncMobileVisualViewport(window, document);
    }
    if (
      roundtableScroll.isPinnedToBottom ||
      roundtable.activeSession.messages.length > 0
    ) {
      roundtableScroll.scrollToBottom('auto');
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          if (roundtableContainerRef.current) {
            syncChatContainerScrollToBottom(roundtableContainerRef.current, 'auto');
          }
        });
      }
    }
  };

  const handleRoundtablePromptBlur = () => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      resetMobileViewportScrollAndScale(window, document);
    }
    if (roundtableScroll.isPinnedToBottom && roundtableContainerRef.current) {
      requestAnimationFrame(() => {
        if (roundtableContainerRef.current) {
          syncChatContainerScrollToBottom(roundtableContainerRef.current, 'auto');
        }
      });
    }
  };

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

  const handleStartRename = () => {
    setEditingTitleText(isRoundtableMode ? roundtable.activeSession.title : displayTitle);
    setIsEditingTitle(true);
    setTimeout(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }, 50);
  };

  const handleSaveTitle = () => {
    const trimmed = editingTitleText.trim();
    if (isRoundtableMode) {
      if (trimmed) {
        roundtable.renameSession(roundtable.activeSession.id, trimmed);
      }
    } else if (trimmed) {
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
      urlContextEnabled,
      codeExecutionEnabled,
      structuredOutputEnabled,
      responseSchema,
      model,
      isCustomModel,
      customModelName,
      thinkingEnabled,
      thinkingLevel,
      topP,
      topK,
      stopSequences,
    });
    setSessions((prev) => {
      const next = upsertPlaygroundSession(prev, fresh);
      savePlaygroundSessionsToStorage(next);
      return next;
    });
    applySessionToState(fresh);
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
    applySessionToState(session);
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
      applySessionToState(fresh);
      return;
    }

    setSessions(remaining);
    savePlaygroundSessionsToStorage(remaining);

    if (sessionId === activeSessionId) {
      applySessionToState(remaining[0]);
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
    applySessionToState(fresh);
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
      urlContextEnabled,
      codeExecutionEnabled,
      structuredOutputEnabled,
      responseSchema,
      model,
      isCustomModel,
      customModelName,
      temperature,
      topP,
      topK,
      maxTokens,
      stopSequences,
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
    urlContextEnabled,
    codeExecutionEnabled,
    structuredOutputEnabled,
    responseSchema,
    model,
    isCustomModel,
    customModelName,
    temperature,
    topP,
    topK,
    maxTokens,
    stopSequences,
    stream,
    thinkingEnabled,
    thinkingLevel,
    systemInstruction,
    turns,
  ]);

  const handleMakeCopy = useCallback(() => {
    const cloned = createPlaygroundSession({
      title: displayTitle ? `${displayTitle} (Copy)` : 'Copy of Chat',
      isCustomTitle: true,
      model,
      isCustomModel,
      customModelName,
      temperature,
      topP,
      topK,
      maxTokens,
      stopSequences,
      stream,
      thinkingEnabled,
      thinkingLevel,
      searchEnabled,
      urlContextEnabled,
      codeExecutionEnabled,
      structuredOutputEnabled,
      responseSchema,
      systemInstruction,
      turns: JSON.parse(JSON.stringify(turns)),
    });
    setSessions((prev) => {
      const next = upsertPlaygroundSession(prev, cloned);
      savePlaygroundSessionsToStorage(next);
      return next;
    });
    applySessionToState(cloned);
    setIsMoreMenuOpen(false);
    showInfoToast(t('playground.copyCreated', 'Session copy created'));
  }, [
    displayTitle,
    model,
    isCustomModel,
    customModelName,
    temperature,
    topP,
    topK,
    maxTokens,
    stopSequences,
    stream,
    thinkingEnabled,
    thinkingLevel,
    searchEnabled,
    urlContextEnabled,
    codeExecutionEnabled,
    structuredOutputEnabled,
    responseSchema,
    systemInstruction,
    turns,
    applySessionToState,
    showInfoToast,
    t,
  ]);

  const handleBranchFromTurn = useCallback(
    (turnId: string) => {
      if (isStreaming) {
        handleStop();
      }
      const snapshot = buildActiveExportSession();
      const branched = branchSessionFromTurn(snapshot, turnId);
      setSessions((prev) => {
        const next = upsertPlaygroundSession(prev, branched);
        savePlaygroundSessionsToStorage(next);
        return next;
      });
      applySessionToState(branched);
      showSuccessToast(t('playground.branchTurn', 'Branched to new session'));
    },
    [isStreaming, buildActiveExportSession, applySessionToState, showSuccessToast, t]
  );

  const handleApplySamplingPreset = useCallback((preset: PlaygroundSamplingPreset) => {
    setTemperature(preset.temperature);
    setTopP(preset.topP);
    setTopK(preset.topK);
  }, []);

  // Reset Run Settings to defaults (preserves system instructions)
  const handleResetSettings = () => {
    setTemperature(1.0);
    setTopP(DEFAULT_TOP_P);
    setTopK(DEFAULT_TOP_K);
    setMaxTokens(8192);
    setStopSequences([]);
    setThinkingEnabled(false);
    setThinkingLevel(DEFAULT_THINKING_LEVEL);
    setSearchEnabled(false);
    setUrlContextEnabled(false);
    setCodeExecutionEnabled(false);
    setStructuredOutputEnabled(false);
    setResponseSchema(DEFAULT_RESPONSE_SCHEMA);
    setStream(true);
  };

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

  const handleCopyTurnMarkdown = useCallback(
    async (turn: PlaygroundChatTurn) => {
      const parts: string[] = [];
      if (turn.thinking) {
        parts.push(`<details><summary>Thoughts</summary>\n\n${turn.thinking}\n\n</details>`);
      }
      if (turn.content) {
        parts.push(turn.content);
      }
      const md = parts.join('\n\n');
      const copied = await copyTextToClipboard(md);
      if (copied) {
        showSuccessToast(t('playground.copiedMarkdown', 'Copied Markdown'));
      } else {
        showErrorToast(t('chatExport.copyFailedToast', 'Failed to copy to clipboard'));
      }
    },
    [showSuccessToast, showErrorToast, t]
  );

  // Mobile plus tray: updated tool toggles (no duplicate thinking toggle)
  const plusTrayItems: ChatPlusTrayItem[] = useMemo(
    () => [
      {
        id: 'attach',
        label: t('playground.attachFiles', 'Attach'),
        icon: <Paperclip className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          fileInputRef.current?.click();
        },
      },
      {
        id: 'schema',
        label: t('playground.structuredOutputs', 'JSON Schema'),
        icon: <Braces className="w-5 h-5" />,
        active: structuredOutputEnabled,
        activeTone: schemaError ? 'rose' : 'indigo',
        onClick: () => setStructuredOutputEnabled((prev) => !prev),
      },
      {
        id: 'codeExec',
        label: t('playground.codeExecution', 'Code Exec'),
        icon: <Terminal className="w-5 h-5" />,
        active: codeExecutionEnabled,
        activeTone: 'blue',
        onClick: () => setCodeExecutionEnabled((prev) => !prev),
      },
      {
        id: 'search',
        label: t('playground.searchSources', 'Search'),
        icon: <Globe className="w-5 h-5" />,
        active: searchEnabled,
        activeTone: 'blue',
        onClick: () => setSearchEnabled((prev) => !prev),
      },
      {
        id: 'urlContext',
        label: t('playground.urlContext', 'URL Context'),
        icon: <Link2 className="w-5 h-5" />,
        active: urlContextEnabled,
        activeTone: 'indigo',
        onClick: () => setUrlContextEnabled((prev) => !prev),
      },
      {
        id: 'settings',
        label: t('playground.runSettings', 'Settings'),
        icon: <SlidersHorizontal className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleToggleDrawer('settings');
        },
      },
      {
        id: 'copy',
        label: t('playground.makeCopy', 'Duplicate'),
        icon: <Copy className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleMakeCopy();
        },
      },
      {
        id: 'code',
        label: t('playground.getCode', 'Get code'),
        icon: <FileCode className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          setIsCodeModalOpen(true);
        },
      },
      {
        id: 'raw',
        label: t('playground.rawMode', 'Raw'),
        icon: <Code2 className="w-5 h-5" />,
        active: isRawMode,
        activeTone: 'blue',
        onClick: () => setIsRawMode((prev) => !prev),
      },
      {
        id: 'clear',
        label: t('playground.clearChat', 'Clear'),
        icon: <Trash2 className="w-5 h-5 text-rose-500" />,
        disabled: turns.length === 0,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleClearChat();
        },
      },
    ],
    [
      t,
      structuredOutputEnabled,
      schemaError,
      codeExecutionEnabled,
      searchEnabled,
      urlContextEnabled,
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
    void copyTextToClipboard(content);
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
    void copyTextToClipboard(codeSnippet.code);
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

    if (structuredOutputEnabled) {
      const check = validateJsonSchemaText(responseSchema);
      if (!check.ok) {
        const errMsg =
          ('error' in check ? check.error : undefined) ||
          t('playground.schemaInvalidJson', 'Invalid JSON schema');
        showErrorToast(`${t('playground.schemaInvalidJson', 'Invalid JSON schema')}: ${errMsg}`);
        setIsSchemaModalOpen(true);
        return;
      }
    }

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
      nonStream: !stream ? true : undefined,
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

      const statusCode = res.status;

      if (!res.ok) {
        const latencyMs = Date.now() - startTime;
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
        const latencyMs = Date.now() - startTime;
        const extracted = extractNonStreamResult(json);
        const hasError = Boolean(extracted.errorMessage && !extracted.text);
        const resolvedContent = hasError
          ? extracted.errorMessage!
          : !extracted.text &&
              !extracted.thinking &&
              !(extracted.executionBlocks && extracted.executionBlocks.length > 0) &&
              extracted.finishReason &&
              extracted.finishReason !== 'STOP'
            ? `[${extracted.finishReason}]`
            : extracted.text;
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: resolvedContent,
                  thinking: extracted.thinking || undefined,
                  groundingMetadata: extracted.groundingMetadata,
                  executionBlocks: extracted.executionBlocks,
                  urlContextMetadata: extracted.urlContextMetadata,
                  inputTokens: extracted.inputTokens,
                  outputTokens: extracted.outputTokens,
                  cachedTokens: extracted.cachedTokens,
                  thoughtsTokens: extracted.thoughtsTokens,
                  isError: hasError ? true : undefined,
                  latencyMs,
                  statusCode,
                  nonStream: true,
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
                  latencyMs: Date.now() - startTime,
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
      let latestExecutionBlocks: PlaygroundExecutionBlock[] | undefined;
      let latestUrlContextMetadata: PlaygroundUrlContextMetadata | undefined;
      let totalInputTokens: number | undefined;
      let totalOutputTokens: number | undefined;
      let totalCachedTokens: number | undefined;
      let totalThoughtsTokens: number | undefined;
      let ttftMs: number | undefined;
      let thinkingStartMs: number | undefined;
      let thinkingDurationMs: number | undefined;
      let lastOutputMs: number | undefined;
      let outputChunks = 0;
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
                  executionBlocks: latestExecutionBlocks,
                  urlContextMetadata: latestUrlContextMetadata,
                  inputTokens: totalInputTokens,
                  outputTokens: totalOutputTokens,
                  cachedTokens: totalCachedTokens,
                  thoughtsTokens: totalThoughtsTokens,
                  thinkingDurationMs,
                  ttftMs,
                  lastOutputMs,
                  outputChunks: outputChunks > 0 ? outputChunks : undefined,
                  latencyMs: Date.now() - startTime,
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

        const now = Date.now();
        const delta = extractSseDataDelta(trimmed);
        let changed = false;

        const hasVisibleChunk = Boolean(
          delta.textDelta ||
            delta.thinkingDelta ||
            (delta.executionBlocks && delta.executionBlocks.length > 0)
        );
        if (hasVisibleChunk) {
          if (ttftMs === undefined) {
            ttftMs = now - startTime;
          }
          lastOutputMs = now - startTime;
          outputChunks += 1;
        }

        if (delta.thinkingDelta) {
          if (thinkingStartMs === undefined) {
            thinkingStartMs = now;
          }
          thinkingDurationMs = now - thinkingStartMs;
          accumulatedThinking += delta.thinkingDelta;
          changed = true;
        }
        if (delta.textDelta) {
          if (thinkingStartMs !== undefined && !accumulatedText) {
            thinkingDurationMs = now - thinkingStartMs;
          }
          accumulatedText += delta.textDelta;
          changed = true;
        }
        if (delta.executionBlocks && delta.executionBlocks.length > 0) {
          if (thinkingStartMs !== undefined && !accumulatedText && !latestExecutionBlocks) {
            thinkingDurationMs = now - thinkingStartMs;
          }
          latestExecutionBlocks = mergeExecutionBlocks(
            latestExecutionBlocks,
            delta.executionBlocks
          );
          changed = true;
        }
        if (delta.groundingMetadata) {
          latestGroundingMetadata = delta.groundingMetadata;
          changed = true;
        }
        if (delta.urlContextMetadata) {
          latestUrlContextMetadata = delta.urlContextMetadata;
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
        if (delta.cachedTokens !== undefined) {
          totalCachedTokens = delta.cachedTokens;
          changed = true;
        }
        if (delta.thoughtsTokens !== undefined) {
          totalThoughtsTokens = delta.thoughtsTokens;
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

        if (
          !accumulatedText &&
          !accumulatedThinking &&
          !(latestExecutionBlocks && latestExecutionBlocks.length > 0) &&
          !streamErrorMessage &&
          rawResponseText
        ) {
          const fallback = parseStreamingFallbackPayload(rawResponseText);
          if (fallback) {
            if (fallback.text) accumulatedText = fallback.text;
            if (fallback.thinking) accumulatedThinking = fallback.thinking;
            if (fallback.groundingMetadata) latestGroundingMetadata = fallback.groundingMetadata;
            if (fallback.executionBlocks) {
              latestExecutionBlocks = mergeExecutionBlocks(
                latestExecutionBlocks,
                fallback.executionBlocks
              );
            }
            if (fallback.urlContextMetadata) latestUrlContextMetadata = fallback.urlContextMetadata;
            if (fallback.inputTokens !== undefined) totalInputTokens = fallback.inputTokens;
            if (fallback.outputTokens !== undefined) totalOutputTokens = fallback.outputTokens;
            if (fallback.cachedTokens !== undefined) totalCachedTokens = fallback.cachedTokens;
            if (fallback.thoughtsTokens !== undefined) totalThoughtsTokens = fallback.thoughtsTokens;
            if (fallback.errorMessage) streamErrorMessage = fallback.errorMessage;
            if (fallback.finishReason) latestFinishReason = fallback.finishReason;
          }
        }

        const hasError = Boolean(streamErrorMessage && !accumulatedText);
        const finalContent = hasError
          ? streamErrorMessage!
          : !accumulatedText &&
              !accumulatedThinking &&
              !(latestExecutionBlocks && latestExecutionBlocks.length > 0) &&
              latestFinishReason &&
              latestFinishReason !== 'STOP'
            ? `[${latestFinishReason}]`
            : accumulatedText;

        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === assistantTurnId
              ? {
                  ...turn,
                  content: finalContent,
                  thinking: accumulatedThinking || undefined,
                  groundingMetadata: latestGroundingMetadata,
                  executionBlocks: latestExecutionBlocks,
                  urlContextMetadata: latestUrlContextMetadata,
                  inputTokens: totalInputTokens,
                  outputTokens: totalOutputTokens,
                  cachedTokens: totalCachedTokens,
                  thoughtsTokens: totalThoughtsTokens,
                  thinkingDurationMs,
                  ttftMs,
                  lastOutputMs,
                  outputChunks: outputChunks > 0 ? outputChunks : undefined,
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
      void handleSend(baseTurns);
    } else {
      const baseTurns = turns.slice(0, turnIndex + 1);
      void handleSend(baseTurns);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isMobileScreenOrDevice()) {
      return;
    }
    if (isPlaygroundSubmitShortcut(e)) {
      e.preventDefault();
      if ((inputPrompt.trim() || stagedAttachments.length > 0) && !schemaError) {
        void handleSend();
      } else if (schemaError) {
        showErrorToast(`${t('playground.schemaInvalidJson', 'Invalid JSON schema')}: ${schemaError}`);
      }
    }
  };

  const handleJumpToTurn = useCallback((turnId: string) => {
    const el = document.getElementById(`turn-${turnId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  // Roundtable derived UI data & handlers
  const enabledRoundtableMembers = useMemo(
    () => roundtable.activeSession.members.filter((m) => m.enabled),
    [roundtable.activeSession.members]
  );

  const roundtableSpeakingStatusText = useMemo(() => {
    if (!roundtable.isStreaming || roundtable.speakingAgentIds.length === 0) {
      return undefined;
    }
    if (roundtable.speakingAgentIds.length > 1) {
      return t('groupChat.parallelSpeakingStatus', '{count} experts auditing in parallel...', {
        count: roundtable.speakingAgentIds.length,
      });
    }
    const speakerName =
      roundtable.activeSession.members.find((m) => m.id === roundtable.speakingAgentIds[0])
        ?.name || '';
    return t('groupChat.speakingStatus', '{name} is speaking · {count} remaining in queue', {
      name: speakerName,
      count: roundtable.speakerQueueState?.queue?.length || 0,
    });
  }, [
    roundtable.isStreaming,
    roundtable.speakingAgentIds,
    roundtable.activeSession.members,
    roundtable.speakerQueueState,
    t,
  ]);

  const roundtableStatusSlot = useMemo(
    () => (
      <div className="flex items-center gap-2 shrink-0">
        {roundtableSpeakingStatusText && (
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full ui-badge-accent text-[11px] animate-pulse max-w-[200px] truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] shrink-0" />
            <span className="truncate">{roundtableSpeakingStatusText}</span>
          </div>
        )}
        <div className="hidden xl:flex items-center -space-x-1.5 overflow-hidden">
          {enabledRoundtableMembers.slice(0, 5).map((m) => (
            <div
              key={m.id}
              title={`${m.name} (${m.roleTitle})`}
              className={`w-6 h-6 rounded-full ${resolveTintedTone(m.avatarColor).container} ring-2 ring-[var(--bg-surface)] flex items-center justify-center text-[10px] font-bold`}
            >
              {m.name.slice(0, 1)}
            </div>
          ))}
          {enabledRoundtableMembers.length > 5 && (
            <div className="w-6 h-6 rounded-full bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] ring-2 ring-[var(--bg-surface)] flex items-center justify-center text-[9px] font-bold text-[var(--text-secondary)]">
              +{enabledRoundtableMembers.length - 5}
            </div>
          )}
        </div>
      </div>
    ),
    [roundtableSpeakingStatusText, enabledRoundtableMembers]
  );

  const roundtableMobileStatus = useMemo(() => {
    if (roundtableSpeakingStatusText) {
      return (
        <span className="flex items-center gap-1 text-[var(--accent-text)] animate-pulse truncate font-sans">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] shrink-0" />
          <span className="truncate">{roundtableSpeakingStatusText}</span>
        </span>
      );
    }
    return undefined;
  }, [roundtableSpeakingStatusText]);

  const roundtableTurnScrollbarItems = useMemo<TurnScrollbarItem[]>(() => {
    return roundtable.displayItems.map((item) => {
      if (item.kind === 'parallel_batch') {
        const names = item.messages.map((m) => m.senderName).join(' / ');
        return {
          id: item.batchId,
          role: 'assistant',
          label: t('groupChat.parallelAuditTitle', 'Parallel Blind Audit · {count} Experts', {
            count: item.messages.length,
          }),
          snippet: names,
        };
      }
      const msg = item.message;
      const singleLine = (msg.content || '').replace(/\s+/g, ' ').trim();
      const snippet = singleLine
        ? singleLine.length > 56
          ? `${singleLine.slice(0, 55)}…`
          : singleLine
        : msg.attachments?.[0]?.name || msg.senderRole || msg.senderName;
      return {
        id: msg.id,
        role: msg.senderType === 'user' ? 'user' : 'assistant',
        label: msg.senderName,
        snippet,
      };
    });
  }, [roundtable.displayItems, t]);

  const roundtableZeroStateChips = useMemo<PlaygroundZeroStateChip[]>(
    () =>
      PRESET_GROUP_TEMPLATES.map((tmpl) => ({
        key: tmpl.id,
        icon: renderRoundtableTemplateIcon(tmpl.id),
        label: tmpl.name,
        prompt: tmpl.description,
        onClick: () => {
          roundtable.createFromTemplate(tmpl.id);
          roundtableTextareaRef.current?.focus();
        },
      })),
    [roundtable]
  );

  const handleRoundtableSend = useCallback(() => {
    if (roundtable.isStreaming) return;
    const sent = roundtable.sendMessage(roundtableInputPrompt, roundtableAttachments);
    if (sent) {
      setRoundtableInputPrompt('');
      setRoundtableAttachments([]);
      setIsRoundtablePlusTrayOpen(false);
      setActiveRoundtableMessageActionsId(null);
      roundtableScroll.scrollToBottom('auto');
      if (isMobileScreenOrDevice()) {
        roundtableTextareaRef.current?.blur();
      }
    }
  }, [roundtable, roundtableInputPrompt, roundtableAttachments, roundtableScroll]);

  const handleRoundtableQuickMention = useCallback((agentName: string) => {
    const mentionTag = `@${agentName} `;
    setRoundtableInputPrompt((prev) => {
      if (prev.endsWith(' ') || prev === '') return prev + mentionTag;
      return `${prev} ${mentionTag}`;
    });
    roundtableTextareaRef.current?.focus();
  }, []);

  const handleCopyRoundtableMessage = useCallback((msgId: string, text: string) => {
    void copyTextToClipboard(text);
    setCopiedRoundtableMessageId(msgId);
    setTimeout(() => setCopiedRoundtableMessageId(null), 2000);
  }, []);

  const roundtablePlusTrayItems: ChatPlusTrayItem[] = useMemo(
    () => [
      {
        id: 'attach',
        label: t('playground.attachFiles', 'Attach'),
        icon: <Paperclip className="w-5 h-5" />,
        onClick: () => {
          setIsRoundtablePlusTrayOpen(false);
          roundtableFileInputRef.current?.click();
        },
      },
      {
        id: 'discuss',
        label: t('groupChat.quickDiscussAgain', 'Another Round'),
        icon: <RefreshCw className="w-5 h-5" />,
        disabled: roundtable.isStreaming,
        onClick: () => {
          setIsRoundtablePlusTrayOpen(false);
          roundtable.discussAgain();
        },
      },
      {
        id: 'summarize',
        label: t('groupChat.quickSummarize', 'Summarize Roundtable'),
        icon: <Layers className="w-5 h-5" />,
        disabled: roundtable.isStreaming,
        onClick: () => {
          setIsRoundtablePlusTrayOpen(false);
          roundtable.summarize();
        },
      },
      {
        id: 'sessions',
        label: t('groupChat.sessions', 'Sessions'),
        icon: <History className="w-5 h-5" />,
        onClick: () => {
          setIsRoundtablePlusTrayOpen(false);
          handleToggleDrawer('history');
        },
      },
      {
        id: 'roster',
        label: t('groupChat.rosterAction', 'Roster'),
        icon: <Users className="w-5 h-5" />,
        onClick: () => {
          setIsRoundtablePlusTrayOpen(false);
          handleToggleDrawer('settings');
        },
      },
    ],
    [t, roundtable, handleToggleDrawer]
  );

  const handleOpenAddMember = useCallback(() => {
    setEditingMember(null);
    setIsAddMemberOpen(true);
    setMemberFormData({
      id: `agent_${Date.now()}`,
      name: '',
      roleTitle: '',
      avatarColor: AVATAR_GRADIENT_OPTIONS[0],
      systemPrompt: '',
      model: 'gemini-flash-latest',
      thinkingEnabled: false,
      thinkingLevel: DEFAULT_THINKING_LEVEL,
      searchEnabled: false,
      temperature: 0.8,
      enabled: true,
    });
  }, []);

  const handleOpenEditMember = useCallback((member: GroupAgentMember) => {
    setIsAddMemberOpen(false);
    setEditingMember(member);
    setMemberFormData({
      ...member,
      thinkingLevel: normalizeThinkingLevel(member.thinkingLevel),
    });
  }, []);

  const handleCloseMemberModal = useCallback(() => {
    setEditingMember(null);
    setIsAddMemberOpen(false);
  }, []);

  const handleSaveMember = useCallback(() => {
    if (!memberFormData.name?.trim()) return;
    roundtable.saveMember(memberFormData, editingMember?.id ?? null);
    setEditingMember(null);
    setIsAddMemberOpen(false);
    setMemberFormData({});
  }, [roundtable, memberFormData, editingMember]);

  const handleDeleteMember = useCallback(
    (agentId: string) => {
      roundtable.deleteMember(agentId);
      setEditingMember(null);
      setIsAddMemberOpen(false);
      setMemberFormData({});
    },
    [roundtable]
  );

  const canStartNewChat = turns.length > 0 || Boolean(inputPrompt) || stagedAttachments.length > 0;
  const hasActiveIndicators =
    urlContextEnabled ||
    codeExecutionEnabled ||
    structuredOutputEnabled ||
    Boolean(apiKey.trim());

  const activeHeaderTitle = isRoundtableMode ? roundtable.activeSession.title : displayTitle;
  const activeHeaderTokens = isRoundtableMode ? roundtable.tokenBreakdown : tokenBreakdown;
  const activeHeaderHasTurns = isRoundtableMode
    ? roundtable.activeSession.messages.length > 0
    : turns.length > 0;

  return (
    <div
      className={`relative flex-1 flex flex-row h-full min-h-0 min-w-0 bg-[var(--bg-canvas)] overflow-hidden ${
        isFullscreen || isCompactPane
          ? 'border-0 rounded-none'
          : 'md:rounded-xl md:border md:border-[var(--border-subtle)] md:shadow-sm'
      }`}
    >
      {/* Column 1: Left Unified History / Templates Sidebar */}
      <PlaygroundHistorySidebar
        mode={mode}
        onChangeMode={handleChangeMode}
        singleStreaming={isStreaming}
        roundtableStreaming={roundtable.isStreaming}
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
        roundtableSessions={roundtable.sessions}
        filteredRoundtableSessions={roundtable.filteredSessions}
        activeRoundtableSessionId={roundtable.activeSession.id}
        roundtableSearchQuery={roundtable.searchSessionQuery}
        onChangeRoundtableSearch={roundtable.setSearchSessionQuery}
        onSelectRoundtableSession={(sessionId) => {
          roundtable.selectSession(sessionId);
          if (isMobileScreenOrDevice()) {
            setIsHistoryOpen(false);
          }
        }}
        onCreateRoundtableFromTemplate={(templateId) => {
          roundtable.createFromTemplate(templateId);
          if (isMobileScreenOrDevice()) {
            setIsHistoryOpen(false);
          }
        }}
        onDeleteRoundtableSession={roundtable.deleteSession}
        onRenameRoundtableSession={roundtable.renameSession}
      />

      {/* Column 2: Center Main Workbench */}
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
          mode={mode}
          onChangeMode={handleChangeMode}
          singleStreaming={isStreaming}
          roundtableStreaming={roundtable.isStreaming}
          roundtableActiveCount={enabledRoundtableMembers.length}
          roundtableStatusSlot={roundtableStatusSlot}
          roundtableMobileStatus={roundtableMobileStatus}
          displayTitle={activeHeaderTitle}
          effectiveModel={effectiveModel}
          thinkingEnabled={thinkingEnabled}
          searchEnabled={searchEnabled}
          hasActiveIndicators={hasActiveIndicators}
          tokenBreakdown={activeHeaderTokens}
          hasTurns={activeHeaderHasTurns}
          canStartNewChat={canStartNewChat}
          isHistoryOpen={isHistoryOpen}
          isSettingsOpen={isSettingsOpen}
          isRawMode={isRawMode}
          isEditingTitle={isEditingTitle}
          editingTitleText={editingTitleText}
          titleInputRef={titleInputRef}
          isMoreMenuOpen={isMoreMenuOpen}
          onMobileBack={onMobileBack}
          onToggleHistory={() => handleToggleDrawer('history')}
          onToggleSettings={() => handleToggleDrawer('settings')}
          onStartRename={handleStartRename}
          onChangeEditingTitle={setEditingTitleText}
          onSaveTitle={handleSaveTitle}
          onCancelRename={() => setIsEditingTitle(false)}
          onNewChat={
            isRoundtableMode
              ? () => roundtable.createFromTemplate(roundtable.activeSession.templateId)
              : handleNewChat
          }
          onToggleMoreMenu={() => setIsMoreMenuOpen((prev) => !prev)}
          onCloseMoreMenu={() => setIsMoreMenuOpen(false)}
          onToggleRawMode={() => setIsRawMode((prev) => !prev)}
          onMakeCopy={handleMakeCopy}
          onClearChat={
            isRoundtableMode
              ? () => roundtable.createFromTemplate(roundtable.activeSession.templateId)
              : handleClearChat
          }
          onDiscussAgain={roundtable.discussAgain}
          onSummarize={roundtable.summarize}
          onExportMarkdown={
            isRoundtableMode ? roundtable.exportMarkdown : handleExportMarkdown
          }
          onExportJson={isRoundtableMode ? roundtable.exportJson : handleExportJson}
          onCopyMarkdown={() =>
            void (isRoundtableMode ? roundtable.copyMarkdown() : handleCopyMarkdown())
          }
        />

        {/* Center Workbench Stage (Single Chat or Agent Roundtable) */}
        {!isRoundtableMode ? (
          <div className="flex-1 min-h-0 flex flex-col relative bg-[var(--bg-surface)]">
            {turns.length === 0 ? (
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col justify-center">
                <PlaygroundZeroState
                  model={effectiveModel}
                  onSelectPrompt={(prompt) => {
                    setInputPrompt(prompt);
                    textareaRef.current?.focus();
                  }}
                />
              </div>
            ) : (
              <div
                ref={chatContainerRef}
                onScroll={handleScroll}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onClick={handleCanvasClick}
                className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-6 md:px-8 pt-5 pb-6 min-h-0 bg-[var(--bg-surface)]"
              >
                <div className="min-h-full flex flex-col justify-start max-w-[1000px] w-full mx-auto space-y-6">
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
                        onCopyMarkdown={(item) => void handleCopyTurnMarkdown(item)}
                        onBranch={handleBranchFromTurn}
                        onDelete={handleDeleteTurn}
                        onPreviewImage={(url) => setPreviewImageUrl(url)}
                      />
                    );
                  })}
                  <div ref={chatBottomRef} />
                </div>
              </div>
            )}

            {/* Right-edge turn scrollbar (desktop only, >= 2 turns) */}
            <PlaygroundTurnScrollbar
              turns={turns}
              onJumpToTurn={handleJumpToTurn}
              containerRef={chatContainerRef}
            />

            {/* Always-docked bottom composer */}
            <PlaygroundComposer
              textareaRef={textareaRef}
              fileInputRef={fileInputRef}
              toolsPopoverRef={toolsPopoverRef}
              inputPrompt={inputPrompt}
              stagedAttachments={stagedAttachments}
              isStreaming={isStreaming}
              searchEnabled={searchEnabled}
              urlContextEnabled={urlContextEnabled}
              codeExecutionEnabled={codeExecutionEnabled}
              structuredOutputEnabled={structuredOutputEnabled}
              schemaError={schemaError}
              isToolsPopoverOpen={isToolsPopoverOpen}
              isPlusTrayOpen={isPlusTrayOpen}
              plusTrayItems={plusTrayItems}
              showScrollToBottom={turns.length > 0 && !isPinnedToBottom}
              hasUnreadBelow={hasUnreadBelow}
              onScrollToBottom={() => scrollToBottom('smooth')}
              onChangePrompt={setInputPrompt}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              onPromptFocus={handlePromptFocus}
              onPromptBlur={handlePromptBlur}
              onFilesSelected={(files) => void handleFilesUpload(files, 'single')}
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
              onToggleStructuredOutput={() => setStructuredOutputEnabled((prev) => !prev)}
              onOpenSchemaModal={() => setIsSchemaModalOpen(true)}
              onToggleCodeExecution={() => setCodeExecutionEnabled((prev) => !prev)}
              onToggleSearch={() => setSearchEnabled((prev) => !prev)}
              onToggleUrlContext={() => setUrlContextEnabled((prev) => !prev)}
              onSend={() => void handleSend()}
              onStop={handleStop}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col relative bg-[var(--bg-surface)]">
            {roundtable.activeSession.messages.length === 0 ? (
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col justify-center">
                <PlaygroundZeroState
                  model={roundtable.activeSession.title}
                  badgeText={roundtable.activeSession.title}
                  heading={t('playground.roundtableStarterHeading', 'Start an Agent Roundtable')}
                  description={t(
                    'playground.roundtableStarterDesc',
                    'Pick a preset expert panel or enter a topic below for parallel blind audits, cross-review, and verdict synthesis.'
                  )}
                  chips={roundtableZeroStateChips}
                  footerActions={
                    <>
                      <button
                        type="button"
                        disabled={roundtable.isStreaming}
                        onClick={roundtable.discussAgain}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-40 transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('groupChat.quickDiscussAgain', 'Another Round')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={roundtable.isStreaming}
                        onClick={roundtable.summarize}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-40 transition-colors cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('groupChat.quickSummarize', 'Summarize Roundtable')}</span>
                      </button>
                    </>
                  }
                  onSelectPrompt={(prompt) => {
                    setRoundtableInputPrompt(prompt);
                    roundtableTextareaRef.current?.focus();
                  }}
                />
              </div>
            ) : (
              <div
                ref={roundtableContainerRef}
                onScroll={roundtableScroll.handleScroll}
                onTouchStart={roundtableScroll.handleTouchStart}
                onTouchMove={roundtableScroll.handleTouchMove}
                onClick={roundtableScroll.handleCanvasClick}
                className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-6 md:px-8 pt-5 pb-6 min-h-0 bg-[var(--bg-surface)]"
              >
                <div className="min-h-full flex flex-col justify-start max-w-[1000px] w-full mx-auto space-y-6">
                  {roundtable.displayItems.map((item) => {
                    if (item.kind === 'parallel_batch') {
                      const batchEndIdx = item.startIndex + item.messages.length;
                      const messagesAfterBatch =
                        roundtable.activeSession.messages.slice(batchEndIdx);
                      const nextUserIdx = messagesAfterBatch.findIndex(
                        (m) => m.senderType === 'user'
                      );
                      const turnWindow =
                        nextUserIdx === -1
                          ? messagesAfterBatch
                          : messagesAfterBatch.slice(0, nextUserIdx);
                      const hasSubsequentVerdict = turnWindow.some(
                        (m) => m.phase === 'synthesis' || Boolean(m.isSummary)
                      );

                      return (
                        <ParallelAuditGroupCard
                          key={item.batchId}
                          batchId={item.batchId}
                          messages={item.messages}
                          speakingAgentIds={roundtable.speakingAgentIds}
                          streamingMessageIds={roundtable.streamingMessageIds}
                          isStreaming={roundtable.isStreaming}
                          copiedMessageId={copiedRoundtableMessageId}
                          hasSubsequentVerdict={hasSubsequentVerdict}
                          onCopy={handleCopyRoundtableMessage}
                          onRetryMessage={(msgId) => void roundtable.retryBatchMessage(msgId)}
                          onDelete={roundtable.deleteMessage}
                          onRegenerateSynthesis={() =>
                            void roundtable.regenerateBatchSynthesis(item.batchId)
                          }
                        />
                      );
                    }

                    const msg = item.message;
                    const isStreamingMessage =
                      roundtable.isStreaming &&
                      (roundtable.streamingMessageIds.includes(msg.id) ||
                        (Boolean(msg.agentId && roundtable.speakingAgentIds.includes(msg.agentId)) &&
                          item.index === roundtable.activeSession.messages.length - 1));

                    return (
                      <GroupChatMessageItem
                        key={msg.id}
                        msg={msg}
                        isStreamingMessage={isStreamingMessage}
                        isCopied={copiedRoundtableMessageId === msg.id}
                        isActionsExpanded={activeRoundtableMessageActionsId === msg.id}
                        onToggleActions={(msgId) =>
                          setActiveRoundtableMessageActionsId((prev) =>
                            prev === msgId ? null : msgId
                          )
                        }
                        onCopy={handleCopyRoundtableMessage}
                        onDelete={roundtable.deleteMessage}
                        onRetryAgent={(agentId) => roundtable.singleSpeak(agentId)}
                        onPreviewImage={(url) => setPreviewImageUrl(url)}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            {/* Right-edge turn scrollbar for roundtable stream */}
            <PlaygroundTurnScrollbar
              items={roundtableTurnScrollbarItems}
              onJumpToTurn={handleJumpToTurn}
              containerRef={roundtableContainerRef}
            />

            {/* Always-docked roundtable composer */}
            <RoundtableComposer
              textareaRef={roundtableTextareaRef}
              fileInputRef={roundtableFileInputRef}
              inputPrompt={roundtableInputPrompt}
              stagedAttachments={roundtableAttachments}
              enabledMembers={enabledRoundtableMembers}
              isStreaming={roundtable.isStreaming}
              speakingStatusText={roundtableSpeakingStatusText}
              isPlusTrayOpen={isRoundtablePlusTrayOpen}
              plusTrayItems={roundtablePlusTrayItems}
              showScrollToBottom={
                roundtable.activeSession.messages.length > 0 && !roundtableScroll.isPinnedToBottom
              }
              hasUnreadBelow={roundtableScroll.hasUnreadBelow}
              onScrollToBottom={() => roundtableScroll.scrollToBottom('smooth')}
              onChangePrompt={setRoundtableInputPrompt}
              onPaste={handleRoundtablePaste}
              onPromptFocus={handleRoundtablePromptFocus}
              onPromptBlur={handleRoundtablePromptBlur}
              onFilesSelected={(files) => void handleFilesUpload(files, 'roundtable')}
              onInlineText={handleRoundtableInlineText}
              onRemoveAttachment={(id) =>
                setRoundtableAttachments((prev) => prev.filter((item) => item.id !== id))
              }
              onPreviewImage={(url) => setPreviewImageUrl(url || null)}
              onTogglePlusTray={() => {
                const next = !isRoundtablePlusTrayOpen;
                setIsRoundtablePlusTrayOpen(next);
                if (next) {
                  roundtableTextareaRef.current?.blur();
                }
              }}
              onClosePlusTray={() => setIsRoundtablePlusTrayOpen(false)}
              onDiscussAgain={roundtable.discussAgain}
              onSummarize={roundtable.summarize}
              onQuickMention={handleRoundtableQuickMention}
              onSend={handleRoundtableSend}
              onStop={roundtable.stop}
            />
          </div>
        )}
      </div>

      {/* Column 3: Right Panel (Run Settings or Roundtable Roster) */}
      {!isRoundtableMode ? (
        <PlaygroundRunSettings
          isOpen={isSettingsOpen}
          isCompactPane={isCompactPane}
          effectiveModel={effectiveModel}
          totalTokens={tokenBreakdown.total}
          temperature={temperature}
          topP={topP}
          topK={topK}
          maxTokens={maxTokens}
          stopSequences={stopSequences}
          stream={stream}
          thinkingEnabled={thinkingEnabled}
          thinkingLevel={thinkingLevel}
          searchEnabled={searchEnabled}
          urlContextEnabled={urlContextEnabled}
          codeExecutionEnabled={codeExecutionEnabled}
          structuredOutputEnabled={structuredOutputEnabled}
          schemaError={schemaError}
          systemInstruction={systemInstruction}
          systemInstructionPreview={systemInstructionPreview}
          isAdvancedGroupOpen={isAdvancedGroupOpen}
          activeSamplingPreset={activeSamplingPreset}
          apiKey={apiKey}
          showApiKey={showApiKey}
          onClose={() => setIsSettingsOpen(false)}
          onReset={handleResetSettings}
          onOpenCodeModal={() => setIsCodeModalOpen(true)}
          onOpenModelSelector={() => setModelSelectorTarget('single')}
          onOpenSystemModal={() => setIsSystemModalOpen(true)}
          onOpenSchemaModal={() => setIsSchemaModalOpen(true)}
          onApplySamplingPreset={handleApplySamplingPreset}
          onChangeTemperature={setTemperature}
          onChangeTopP={setTopP}
          onChangeTopK={setTopK}
          onChangeStopSequences={setStopSequences}
          onChangeThinkingSetting={(next) => {
            setThinkingEnabled(next.thinkingEnabled);
            setThinkingLevel(next.thinkingLevel);
          }}
          onToggleStructuredOutput={() => setStructuredOutputEnabled((prev) => !prev)}
          onToggleCodeExecution={() => setCodeExecutionEnabled((prev) => !prev)}
          onToggleSearch={() => setSearchEnabled((prev) => !prev)}
          onToggleUrlContext={() => setUrlContextEnabled((prev) => !prev)}
          onToggleAdvancedGroup={() => setIsAdvancedGroupOpen((prev) => !prev)}
          onChangeMaxTokens={setMaxTokens}
          onToggleStream={() => setStream((prev) => !prev)}
          onChangeApiKey={setApiKey}
          onToggleShowApiKey={() => setShowApiKey((prev) => !prev)}
        />
      ) : (
        <RoundtableRosterPanel
          isOpen={isSettingsOpen}
          isCompactPane={isCompactPane}
          topic={roundtable.activeSession.topic}
          maxAutoRounds={roundtable.activeSession.maxAutoRounds}
          maxTokens={roundtable.activeSession.maxTokens}
          orchestrationMode={roundtable.activeOrchestrationMode}
          members={roundtable.activeSession.members}
          activeSynthesizerId={roundtable.activeSynthesizer?.id}
          isStreaming={roundtable.isStreaming}
          onClose={() => setIsSettingsOpen(false)}
          onChangeTopic={roundtable.updateTopic}
          onChangeMaxAutoRounds={roundtable.updateMaxAutoRounds}
          onChangeMaxTokens={roundtable.updateMaxTokens}
          onAddMember={handleOpenAddMember}
          onEditMember={handleOpenEditMember}
          onToggleMember={roundtable.toggleMember}
          onMoveMember={roundtable.moveMember}
          onSingleSpeak={(agentId) => {
            if (isMobileScreenOrDevice()) {
              setIsSettingsOpen(false);
            }
            roundtable.singleSpeak(agentId);
          }}
        />
      )}

      {/* Render RoundtableMemberModal BEFORE PlaygroundModelSelectorModal so the selector stacks cleanly on top (both z-50) */}
      <RoundtableMemberModal
        isOpen={isMemberModalOpen}
        editingMember={editingMember}
        formData={memberFormData}
        onChangeFormData={setMemberFormData}
        onOpenModelSelector={() => setModelSelectorTarget('roundtableMember')}
        onSave={handleSaveMember}
        onDelete={handleDeleteMember}
        onClose={handleCloseMemberModal}
      />

      <PlaygroundModelSelectorModal
        isOpen={modelSelectorTarget !== null}
        onClose={() => setModelSelectorTarget(null)}
        currentModel={
          modelSelectorTarget === 'roundtableMember'
            ? memberFormData.model?.trim() || 'gemini-flash-latest'
            : effectiveModel
        }
        models={
          modelSelectorTarget === 'roundtableMember'
            ? roundtable.effectivePresetModels
            : effectivePresetModels
        }
        starredModels={starredModels}
        onToggleStar={handleToggleStarModel}
        onSelectModel={handleSelectModelFromModal}
      />

      <PlaygroundSystemModal
        isOpen={isSystemModalOpen}
        onClose={() => setIsSystemModalOpen(false)}
        value={systemInstruction}
        onChange={setSystemInstruction}
      />

      <PlaygroundSchemaModal
        isOpen={isSchemaModalOpen}
        onClose={() => setIsSchemaModalOpen(false)}
        value={responseSchema}
        onChange={setResponseSchema}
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
        title={t('playground.clearAllHistory', 'Clear All History')}
        message={t(
          'playground.confirmClearAllHistory',
          'Are you sure you want to delete all saved conversations from this browser?'
        )}
        confirmLabel={t('playground.clearAllHistory', 'Clear All History')}
        onCancel={() => setIsClearAllConfirmOpen(false)}
        onConfirm={executeClearAllHistory}
      />
    </div>
  );
};

export default PlaygroundView;
