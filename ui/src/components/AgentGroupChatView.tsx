import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Users,
  PanelLeft,
  Plus,
  Trash2,
  Edit3,
  RefreshCw,
  Square,
  Send,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ArrowUp,
  ArrowDown,
  Sparkles,
  MessageSquare,
  Check,
  Copy,
  Swords,
  Lightbulb,
  Layers,
  TrendingUp,
  Scale,
  ShieldAlert,
  Globe,
  ExternalLink,
  Search,
  Bot,
  User,
  X,
  Compass,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { useToast } from './ToastContext';
import { resolveTintedTone } from '../theme/toneHelpers';
import ThinkingBlock from './chat/ThinkingBlock';
import MarkdownContent from './chat/MarkdownContent';
import { CustomSelect } from './CustomSelect';
import {
  GroupAgentMember,
  GroupChatMessage,
  GroupChatSession,
  SpeakerQueueState,
  SpeakerTurnPhase,
  ParsedAgentDirectives,
  GeminiGroupChatRequestSpec,
  AuditExecutionPlan,
  PRESET_GROUP_TEMPLATES,
  AVATAR_GRADIENT_OPTIONS,
  PLAYGROUND_DEFAULT_MODELS,
  DEFAULT_GROUP_CHAT_MAX_TOKENS,
  GROUP_CHAT_MAX_TOKENS_OPTIONS,
  createGroupChatSessionFromTemplate,
  extractMentionedAgentIds,
  parseAgentControlDirectives,
  buildGeminiGroupChatRequest,
  createInitialSpeakerQueue,
  advanceSpeakerQueue,
  loadGroupChatSessionsFromStorage,
  saveGroupChatSessionsToStorage,
  upsertGroupChatSession,
  resolveSessionSynthesizer,
  resolveTurnPhase,
  resolveAuditExecutionPlan,
  buildAuditFollowUpQueue,
  groupMessagesForDisplay,
  buildRegenerateSynthesisContext,
  patchSessionMessagesIfPresent,
  resolveSessionForTemplateSelection,
} from '../utils/agentGroupChatHelper';
import {
  extractSseDataDelta,
  resolveEffectivePresetModels,
  type GroundingMetadata,
} from '../utils/playgroundChatHelper';
import {
  DEFAULT_THINKING_LEVEL,
  THINKING_LEVEL_OPTIONS,
  formatThinkingLevelLabel,
  normalizeThinkingLevel,
} from '../utils/modelHelpers';
import {
  isMobileScreenOrDevice,
  getInitialGroupChatDrawers,
  resolveGroupChatDrawerToggle,
  syncMobileVisualViewport,
  resetMobileViewportScrollAndScale,
  syncChatContainerScrollToBottom,
} from '../utils/mobileViewportHelper';
import { useChatScrollController } from '../hooks/useChatScrollController';
import { useAutoResizeTextarea } from '../hooks/useAutoResizeTextarea';
import { ScrollToBottomPill } from './chat/ScrollToBottomPill';
import { ChatPlusTray, type ChatPlusTrayItem } from './chat/ChatPlusTray';
import { GroupChatMessageItem } from './chat/GroupChatMessageItem';
import { ParallelAuditGroupCard } from './chat/ParallelAuditGroupCard';
import { ChatExportMenu } from './chat/ChatExportMenu';
import {
  formatGroupChatSessionAsMarkdown,
  formatGroupChatSessionAsJson,
  sanitizeExportFilename,
  triggerTextFileDownload,
  copyTextToClipboard,
  type ChatExportLabels,
} from '../utils/chatExportHelper';

interface StreamSingleTurnResult {
  messagePatch: Partial<GroupChatMessage>;
  parsed?: ParsedAgentDirectives;
}

async function streamSingleAgentTurn(params: {
  agent: GroupAgentMember;
  members: ReadonlyArray<GroupAgentMember>;
  turnId: string;
  phase: SpeakerTurnPhase;
  reqSpec: GeminiGroupChatRequestSpec;
  abortSignal: AbortSignal;
  errorLabel: string;
  onStreamPatch: (turnId: string, patch: Partial<GroupChatMessage>) => void;
}): Promise<StreamSingleTurnResult> {
  const { agent, members, turnId, phase, reqSpec, abortSignal, errorLabel, onStreamPatch } = params;
  const startTime = Date.now();
  let accumulatedText = '';
  let accumulatedThinking = '';
  let latestGroundingMetadata: GroundingMetadata | undefined;
  let totalInputTokens: number | undefined;
  let totalOutputTokens: number | undefined;
  let latestFinishReason: string | undefined;
  let streamErrorMessage: string | undefined;
  let sseBuffer = '';

  try {
    const res = await fetch(reqSpec.url, {
      method: reqSpec.method,
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
      signal: abortSignal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`HTTP ${res.status}: ${errText}`);
    }

    if (!res.body) {
      throw new Error('Response body is null');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    const consumeLine = (rawLine: string): boolean => {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith(':')) return false;

      const delta = extractSseDataDelta(trimmed, 'gemini');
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
        changed = true;
      }
      return changed;
    };

    while (true) {
      if (abortSignal.aborted) break;
      const { done, value } = await reader.read();
      if (done || abortSignal.aborted) break;

      const chunk = decoder.decode(value, { stream: true });
      sseBuffer += chunk;

      const lines = sseBuffer.split(/\r?\n/);
      sseBuffer = lines.pop() ?? '';

      let updated = false;
      for (const line of lines) {
        if (consumeLine(line)) {
          updated = true;
        }
      }

      if (updated && !abortSignal.aborted) {
        onStreamPatch(turnId, {
          content: accumulatedText,
          thinking: accumulatedThinking || undefined,
          groundingMetadata: latestGroundingMetadata,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          finishReason: latestFinishReason,
          latencyMs: Date.now() - startTime,
        });
      }
    }

    if (!abortSignal.aborted) {
      const tail = decoder.decode();
      if (tail) {
        sseBuffer += tail;
      }
      if (sseBuffer.trim()) {
        for (const line of sseBuffer.split(/\r?\n/)) {
          consumeLine(line);
        }
      }
    }

    if (abortSignal.aborted) {
      return {
        messagePatch: {
          content: accumulatedText,
          thinking: accumulatedThinking || undefined,
          groundingMetadata: latestGroundingMetadata,
          phase,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          finishReason: latestFinishReason,
          latencyMs: Date.now() - startTime,
        },
      };
    }

    if (streamErrorMessage && !accumulatedText) {
      return {
        messagePatch: {
          content: `[${errorLabel}]: ${streamErrorMessage}`,
          isError: true,
          phase,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          finishReason: latestFinishReason,
          latencyMs: Date.now() - startTime,
        },
      };
    }

    const parsed = parseAgentControlDirectives(accumulatedText, members, agent.id);
    return {
      parsed,
      messagePatch: {
        content: parsed.cleanContent,
        thinking: accumulatedThinking || undefined,
        groundingMetadata: latestGroundingMetadata,
        nextAgentMention: parsed.nextAgentName,
        reachedConsensus: parsed.reachedConsensus,
        passed: parsed.passed,
        phase,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        finishReason: latestFinishReason,
        latencyMs: Date.now() - startTime,
      },
    };
  } catch (err: unknown) {
    if (abortSignal.aborted) {
      return {
        messagePatch: {
          content: accumulatedText,
          thinking: accumulatedThinking || undefined,
          groundingMetadata: latestGroundingMetadata,
          phase,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          finishReason: latestFinishReason,
          latencyMs: Date.now() - startTime,
        },
      };
    }
    const errorMessage = err instanceof Error ? err.message : String(err);
    return {
      messagePatch: {
        content: `[${errorLabel}]: ${errorMessage}`,
        isError: true,
        phase,
        latencyMs: Date.now() - startTime,
      },
    };
  }
}

export interface AgentGroupChatViewProps {
  adminKey: string;
  onMobileBack?: () => void;
  presetModels?: ReadonlyArray<string>;
  isCompactPane?: boolean;
}

export const AgentGroupChatView: React.FC<AgentGroupChatViewProps> = ({
  adminKey,
  onMobileBack,
  presetModels,
  isCompactPane = false,
}) => {
  const { t } = useTranslation();
  const { success: showSuccessToast, error: showErrorToast } = useToast();

  // Sessions state
  const [sessions, setSessions] = useState<GroupChatSession[]>(() =>
    loadGroupChatSessionsFromStorage()
  );
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const list = loadGroupChatSessionsFromStorage();
    return list[0]?.id || '';
  });

  // Layout drawers
  const [isLeftDrawerOpen, setIsLeftDrawerOpen] = useState<boolean>(() =>
    isCompactPane ? false : getInitialGroupChatDrawers().isLeftDrawerOpen
  );
  const [isRightDrawerOpen, setIsRightDrawerOpen] = useState<boolean>(() =>
    isCompactPane ? false : getInitialGroupChatDrawers().isRightDrawerOpen
  );
  const wasCompactPaneRef = useRef<boolean>(isCompactPane);

  useEffect(() => {
    if (!wasCompactPaneRef.current && isCompactPane) {
      setIsLeftDrawerOpen(false);
      setIsRightDrawerOpen(false);
    }
    wasCompactPaneRef.current = isCompactPane;
  }, [isCompactPane]);

  const [searchSessionQuery, setSearchSessionQuery] = useState('');

  const handleToggleDrawer = useCallback(
    (target: 'left' | 'right') => {
      const next = resolveGroupChatDrawerToggle(
        target,
        { isLeftDrawerOpen, isRightDrawerOpen },
        isCompactPane || isMobileScreenOrDevice()
      );
      setIsLeftDrawerOpen(next.isLeftDrawerOpen);
      setIsRightDrawerOpen(next.isRightDrawerOpen);
    },
    [isLeftDrawerOpen, isRightDrawerOpen, isCompactPane]
  );

  // Chat interaction state
  const [inputPrompt, setInputPrompt] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [speakingAgentIds, setSpeakingAgentIds] = useState<string[]>([]);
  const [streamingMessageIds, setStreamingMessageIds] = useState<string[]>([]);
  const [speakerQueueState, setSpeakerQueueState] = useState<SpeakerQueueState | null>(null);
  const [isPlusTrayOpen, setIsPlusTrayOpen] = useState(false);
  const [activeMessageActionsId, setActiveMessageActionsId] = useState<string | null>(null);

  // Modals & form state
  const [editingMember, setEditingMember] = useState<GroupAgentMember | null>(null);
  const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
  const [memberFormData, setMemberFormData] = useState<Partial<GroupAgentMember>>({});
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renamingTitle, setRenamingTitle] = useState('');
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  // References
  const abortControllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef<number>(0);
  const activeStreamingSessionIdRef = useRef<string | null>(null);
  const chatContainerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Abort active streams cleanly if view unmounts
  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      abortControllerRef.current?.abort();
    };
  }, []);

  // Active session accessor
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) || sessions[0];
  }, [sessions, activeSessionId]);

  const activeSynthesizer = useMemo(
    () => resolveSessionSynthesizer(activeSession),
    [activeSession]
  );

  const activeOrchestrationMode = useMemo(
    () =>
      activeSession.orchestrationMode ??
      PRESET_GROUP_TEMPLATES.find((tmpl) => tmpl.id === activeSession.templateId)
        ?.orchestrationMode ??
      'phased_debate',
    [activeSession.orchestrationMode, activeSession.templateId]
  );

  const displayItems = useMemo(
    () => groupMessagesForDisplay(activeSession.messages),
    [activeSession.messages]
  );

  const lastMessage = activeSession.messages[activeSession.messages.length - 1];
  const scrollContentVersion = `${activeSession.messages.length}:${lastMessage?.content?.length ?? 0}:${lastMessage?.thinking?.length ?? 0}`;

  // Keep activeSessionId in sync if sessions change
  useEffect(() => {
    if (!sessions.some((s) => s.id === activeSessionId) && sessions.length > 0) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  // Scroll & Gestures Controller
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
    textareaRef: inputRef,
    isStreaming,
    contentVersion: scrollContentVersion,
    onDismissOverlay: () => {
      setIsPlusTrayOpen(false);
      setActiveMessageActionsId(null);
    },
  });

  // Clamped auto-resize for prompt textarea
  useAutoResizeTextarea(inputRef, inputPrompt, { minHeightPx: 40, maxHeightPx: 120 });

  // Handle prompt input focus
  const handlePromptFocus = () => {
    setIsPlusTrayOpen(false);
    setActiveMessageActionsId(null);
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      syncMobileVisualViewport(window, document);
    }
    if (isPinnedToBottom || (activeSession?.messages?.length ?? 0) > 0) {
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

  // Handle prompt input blur
  const handlePromptBlur = () => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      resetMobileViewportScrollAndScale(window, document);
    }
    if (
      isPinnedToBottom &&
      chatContainerRef.current &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      window.requestAnimationFrame(() => {
        if (chatContainerRef.current) {
          syncChatContainerScrollToBottom(chatContainerRef.current, 'auto');
        }
      });
    }
  };

  // Update session in memory only (UI state) without touching localStorage
  const setSessionInMemory = useCallback((updated: GroupChatSession) => {
    setSessions((prev) => upsertGroupChatSession(prev, updated));
  }, []);

  // Update session state AND persist to storage using functional updater
  const updateSession = useCallback((updated: GroupChatSession) => {
    setSessions((prev) => {
      const nextList = upsertGroupChatSession(prev, updated);
      saveGroupChatSessionsToStorage(nextList);
      return nextList;
    });
  }, []);

  // Safely patch existing session messages without clobbering concurrent edits or resurrecting deleted sessions
  const applySessionPatches = useCallback(
    (
      sessionId: string,
      patches: ReadonlyMap<string, Partial<GroupChatMessage>>,
      persist: boolean
    ) => {
      setSessions((prev) => {
        const nextList = patchSessionMessagesIfPresent(prev, sessionId, patches);
        if (persist && nextList.some((s) => s.id === sessionId)) {
          saveGroupChatSessionsToStorage(nextList);
        }
        return nextList;
      });
    },
    []
  );

  // Safely append placeholder message(s) to an existing session without overwriting concurrent metadata edits
  const appendSessionMessages = useCallback(
    (sessionId: string, newMessages: ReadonlyArray<GroupChatMessage>, persist: boolean) => {
      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === sessionId);
        if (idx === -1) return prev;
        const nextList = [...prev];
        nextList[idx] = {
          ...prev[idx],
          messages: [...prev[idx].messages, ...newMessages],
          updatedAt: Date.now(),
        };
        if (persist) {
          saveGroupChatSessionsToStorage(nextList);
        }
        return nextList;
      });
    },
    []
  );

  // Execute speaker turns sequentially through the queue state machine
  const executeSpeakerQueue = useCallback(
    async (
      initialQueue: SpeakerQueueState,
      sessionState: GroupChatSession,
      isSummaryMode = false,
      inheritedRunId?: number
    ) => {
      const myRunId = inheritedRunId ?? ++runIdRef.current;
      activeStreamingSessionIdRef.current = sessionState.id;
      setIsStreaming(true);
      setSpeakerQueueState(initialQueue);

      let currentQueueState = { ...initialQueue };
      let currentSession = { ...sessionState };

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      let rafUpdateId: number | null = null;
      const pendingPatches = new Map<string, Partial<GroupChatMessage>>();

      const cancelStreamingRaf = () => {
        if (
          rafUpdateId !== null &&
          typeof window !== 'undefined' &&
          typeof window.cancelAnimationFrame === 'function'
        ) {
          window.cancelAnimationFrame(rafUpdateId);
          rafUpdateId = null;
        }
      };

      const flushPatchesInMemory = () => {
        if (pendingPatches.size === 0 || runIdRef.current !== myRunId) return;
        const snapshot = new Map(pendingPatches);
        pendingPatches.clear();
        currentSession = {
          ...currentSession,
          messages: currentSession.messages.map((m) => {
            const patch = snapshot.get(m.id);
            return patch ? { ...m, ...patch } : m;
          }),
        };
        applySessionPatches(sessionState.id, snapshot, false);
      };

      const scheduleStreamingFlush = (turnId: string, patch: Partial<GroupChatMessage>) => {
        if (runIdRef.current !== myRunId) return;
        pendingPatches.set(turnId, patch);
        if (rafUpdateId !== null) return;
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          rafUpdateId = window.requestAnimationFrame(() => {
            rafUpdateId = null;
            flushPatchesInMemory();
          });
        } else {
          flushPatchesInMemory();
        }
      };

      try {
        while (
          currentQueueState.queue.length > 0 &&
          !abortController.signal.aborted &&
          runIdRef.current === myRunId
        ) {
          const currentAgentId = currentQueueState.queue[0];
          const currentAgent = currentSession.members.find(
            (m) => m.id === currentAgentId && m.enabled
          );

          if (!currentAgent) {
            currentQueueState = advanceSpeakerQueue(currentQueueState, currentSession.members, {});
            if (runIdRef.current === myRunId) {
              setSpeakerQueueState(currentQueueState);
            }
            continue;
          }

          if (runIdRef.current === myRunId) {
            setSpeakingAgentIds([currentAgent.id]);
          }

          const turnPhase = resolveTurnPhase(currentQueueState, currentAgent.id);
          const isFinalTurn =
            currentQueueState.queue.length === 1 &&
            currentQueueState.currentRound === currentQueueState.maxRounds;

          const agentTurnId = `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          if (runIdRef.current === myRunId) {
            setStreamingMessageIds([agentTurnId]);
          }

          const initialTurn: GroupChatMessage = {
            id: agentTurnId,
            senderType: 'agent',
            agentId: currentAgent.id,
            senderName: currentAgent.name,
            senderRole: currentAgent.roleTitle,
            avatarColor: currentAgent.avatarColor,
            model: currentAgent.model,
            content: '',
            thinking: '',
            searchEnabled: Boolean(currentAgent.searchEnabled),
            isSummary: isSummaryMode || currentQueueState.mode === 'summary',
            phase: turnPhase,
            timestamp: Date.now(),
          };

          currentSession = {
            ...currentSession,
            messages: [...currentSession.messages, initialTurn],
          };
          if (runIdRef.current === myRunId) {
            appendSessionMessages(sessionState.id, [initialTurn], false);
          }

          const reqSpec = buildGeminiGroupChatRequest(currentSession, currentAgent, {
            adminKey,
            isSummary: isSummaryMode || currentQueueState.mode === 'summary',
            turnContext: {
              phase: turnPhase,
              currentRound: currentQueueState.currentRound,
              maxRounds: currentQueueState.maxRounds,
              isFinalTurn,
            },
          });

          const turnResult = await streamSingleAgentTurn({
            agent: currentAgent,
            members: currentSession.members,
            turnId: agentTurnId,
            phase: turnPhase,
            reqSpec,
            abortSignal: abortController.signal,
            errorLabel: t('common.error', 'Error'),
            onStreamPatch: scheduleStreamingFlush,
          });

          cancelStreamingRaf();
          pendingPatches.clear();

          if (runIdRef.current !== myRunId) {
            break;
          }

          currentSession = {
            ...currentSession,
            messages: currentSession.messages.map((m) =>
              m.id === agentTurnId ? { ...m, ...turnResult.messagePatch } : m
            ),
          };
          applySessionPatches(
            sessionState.id,
            new Map([[agentTurnId, turnResult.messagePatch]]),
            true
          );

          if (abortController.signal.aborted) {
            break;
          }

          currentQueueState = advanceSpeakerQueue(
            currentQueueState,
            currentSession.members,
            turnResult.parsed ?? {}
          );
          if (runIdRef.current === myRunId) {
            setSpeakerQueueState(currentQueueState);
          }
        }
      } finally {
        cancelStreamingRaf();
        if (runIdRef.current === myRunId) {
          setIsStreaming(false);
          setSpeakingAgentIds([]);
          setStreamingMessageIds([]);
          setSpeakerQueueState(null);
          abortControllerRef.current = null;
          activeStreamingSessionIdRef.current = null;
        }
      }
    },
    [adminKey, appendSessionMessages, applySessionPatches, t]
  );

  // Execute concurrent Map-Reduce blind audit followed by Reduce synthesis
  const executeParallelMapReduce = useCallback(
    async (
      plan: Extract<AuditExecutionPlan, { kind: 'parallel_map_reduce' }>,
      sessionState: GroupChatSession
    ) => {
      const myRunId = ++runIdRef.current;
      activeStreamingSessionIdRef.current = sessionState.id;
      setIsStreaming(true);

      const parallelAgents = plan.parallelAgentIds
        .map((id) => sessionState.members.find((m) => m.id === id && m.enabled))
        .filter((m): m is GroupAgentMember => Boolean(m));

      const synthesizerAgent = sessionState.members.find(
        (m) => m.id === plan.synthesizerAgentId && m.enabled
      );

      if (parallelAgents.length < 2 || !synthesizerAgent) {
        const fallbackQueue = createInitialSpeakerQueue(sessionState.members, {
          mode: 'discussion',
          maxAutoRounds: sessionState.maxAutoRounds,
          orchestrationMode: sessionState.orchestrationMode,
          synthesizerAgentId: synthesizerAgent?.id,
        });
        await executeSpeakerQueue(fallbackQueue, sessionState, false, myRunId);
        return;
      }

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const totalRounds = plan.followUpRounds + 1;
      const placeholders: GroupChatMessage[] = parallelAgents.map((agent, idx) => ({
        id: `turn_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        senderType: 'agent',
        agentId: agent.id,
        senderName: agent.name,
        senderRole: agent.roleTitle,
        avatarColor: agent.avatarColor,
        model: agent.model,
        content: '',
        thinking: '',
        searchEnabled: Boolean(agent.searchEnabled),
        isSummary: false,
        phase: 'audit',
        batchId,
        timestamp: Date.now() + idx,
      }));

      setSpeakingAgentIds(parallelAgents.map((a) => a.id));
      setStreamingMessageIds(placeholders.map((p) => p.id));

      let currentSession: GroupChatSession = {
        ...sessionState,
        messages: [...sessionState.messages, ...placeholders],
      };
      appendSessionMessages(sessionState.id, placeholders, false);

      let rafId: number | null = null;
      const pendingPatches = new Map<string, Partial<GroupChatMessage>>();

      const cancelSharedRaf = () => {
        if (
          rafId !== null &&
          typeof window !== 'undefined' &&
          typeof window.cancelAnimationFrame === 'function'
        ) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };

      const flushSharedPatches = () => {
        if (pendingPatches.size === 0 || runIdRef.current !== myRunId) return;
        const snapshot = new Map(pendingPatches);
        pendingPatches.clear();
        currentSession = {
          ...currentSession,
          messages: currentSession.messages.map((m) => {
            const patch = snapshot.get(m.id);
            return patch ? { ...m, ...patch } : m;
          }),
        };
        applySessionPatches(sessionState.id, snapshot, false);
      };

      const scheduleSharedFlush = (turnId: string, patch: Partial<GroupChatMessage>) => {
        if (runIdRef.current !== myRunId) return;
        pendingPatches.set(turnId, patch);
        if (rafId !== null) return;
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            flushSharedPatches();
          });
        } else {
          flushSharedPatches();
        }
      };

      let handoffToFollowUpQueue: SpeakerQueueState | null = null;

      try {
        // 1. Map Phase: Concurrent physically-blind specialist audits
        const parallelTasks = parallelAgents.map(async (agent, idx) => {
          const turnId = placeholders[idx].id;
          const reqSpec = buildGeminiGroupChatRequest(currentSession, agent, {
            adminKey,
            isSummary: false,
            blindBatchId: batchId,
            turnContext: {
              phase: 'audit',
              currentRound: 1,
              maxRounds: totalRounds,
              isFinalTurn: false,
            },
          });

          const res = await streamSingleAgentTurn({
            agent,
            members: currentSession.members,
            turnId,
            phase: 'audit',
            reqSpec,
            abortSignal: abortController.signal,
            errorLabel: t('common.error', 'Error'),
            onStreamPatch: scheduleSharedFlush,
          });

          if (runIdRef.current === myRunId) {
            scheduleSharedFlush(turnId, res.messagePatch);
            setSpeakingAgentIds((prev) => prev.filter((id) => id !== agent.id));
            setStreamingMessageIds((prev) => prev.filter((id) => id !== turnId));
          }
          return { turnId, result: res };
        });

        const settled = await Promise.allSettled(parallelTasks);
        cancelSharedRaf();
        flushSharedPatches();

        if (runIdRef.current !== myRunId) {
          return;
        }

        const finalPatchMap = new Map<string, Partial<GroupChatMessage>>();
        for (const item of settled) {
          if (item.status === 'fulfilled') {
            finalPatchMap.set(item.value.turnId, item.value.result.messagePatch);
          }
        }
        currentSession = {
          ...currentSession,
          messages: currentSession.messages.map((m) => {
            const patch = finalPatchMap.get(m.id);
            return patch ? { ...m, ...patch } : m;
          }),
        };
        applySessionPatches(sessionState.id, finalPatchMap, true);

        const batchResults = currentSession.messages.filter((m) => m.batchId === batchId);
        if (abortController.signal.aborted || batchResults.every((m) => m.isError)) {
          return;
        }

        // 2. Reduce Phase or Multi-Round Handoff
        if (plan.followUpRounds === 0) {
          // 1-round fast path: Synthesizer sees all parallel reports and runs closing synthesis
          const synthTurnId = `turn_${Date.now()}_synth_${Math.random().toString(36).slice(2, 6)}`;
          if (runIdRef.current === myRunId) {
            setSpeakingAgentIds([synthesizerAgent.id]);
            setStreamingMessageIds([synthTurnId]);
          }

          const synthPlaceholder: GroupChatMessage = {
            id: synthTurnId,
            senderType: 'agent',
            agentId: synthesizerAgent.id,
            senderName: synthesizerAgent.name,
            senderRole: synthesizerAgent.roleTitle,
            avatarColor: synthesizerAgent.avatarColor,
            model: synthesizerAgent.model,
            content: '',
            thinking: '',
            searchEnabled: Boolean(synthesizerAgent.searchEnabled),
            isSummary: false,
            phase: 'synthesis',
            timestamp: Date.now(),
          };

          currentSession = {
            ...currentSession,
            messages: [...currentSession.messages, synthPlaceholder],
          };
          appendSessionMessages(sessionState.id, [synthPlaceholder], false);

          const synthReqSpec = buildGeminiGroupChatRequest(currentSession, synthesizerAgent, {
            adminKey,
            isSummary: false,
            turnContext: {
              phase: 'synthesis',
              currentRound: 1,
              maxRounds: 1,
              isFinalTurn: true,
            },
          });

          const synthResult = await streamSingleAgentTurn({
            agent: synthesizerAgent,
            members: currentSession.members,
            turnId: synthTurnId,
            phase: 'synthesis',
            reqSpec: synthReqSpec,
            abortSignal: abortController.signal,
            errorLabel: t('common.error', 'Error'),
            onStreamPatch: scheduleSharedFlush,
          });

          cancelSharedRaf();
          pendingPatches.clear();

          if (runIdRef.current !== myRunId) {
            return;
          }

          currentSession = {
            ...currentSession,
            messages: currentSession.messages.map((m) =>
              m.id === synthTurnId ? { ...m, ...synthResult.messagePatch } : m
            ),
          };
          applySessionPatches(
            sessionState.id,
            new Map([[synthTurnId, synthResult.messagePatch]]),
            true
          );
        } else {
          // Multi-round: synthesizer already completed independent blind audit in Round 1 Map batch
          // Handoff directly to Round 2 sequential cross-audit queue
          if (!abortController.signal.aborted) {
            handoffToFollowUpQueue = buildAuditFollowUpQueue(currentSession.members, {
              maxRounds: totalRounds,
              spokenCount: parallelAgents.length,
              synthesizerAgentId: synthesizerAgent.id,
            });
          }
        }
      } finally {
        cancelSharedRaf();
        if (runIdRef.current === myRunId && !handoffToFollowUpQueue) {
          setIsStreaming(false);
          setSpeakingAgentIds([]);
          setStreamingMessageIds([]);
          setSpeakerQueueState(null);
          abortControllerRef.current = null;
          activeStreamingSessionIdRef.current = null;
        }
      }

      if (handoffToFollowUpQueue && runIdRef.current === myRunId) {
        await executeSpeakerQueue(handoffToFollowUpQueue, currentSession, false, myRunId);
      }
    },
    [adminKey, appendSessionMessages, applySessionPatches, executeSpeakerQueue, t]
  );

  // In-place retry for a single specialist message inside a parallel batch
  const handleRetryBatchMessage = useCallback(
    async (msgId: string) => {
      if (isStreaming) return;
      const targetIdx = activeSession.messages.findIndex((m) => m.id === msgId);
      if (targetIdx === -1) return;

      const targetMsg = activeSession.messages[targetIdx];
      if (!targetMsg.agentId || !targetMsg.batchId) return;

      const targetAgent = activeSession.members.find(
        (m) => m.id === targetMsg.agentId && m.enabled
      );
      if (!targetAgent) return;

      let batchStartIdx = targetIdx;
      while (
        batchStartIdx > 0 &&
        activeSession.messages[batchStartIdx - 1].senderType === 'agent' &&
        activeSession.messages[batchStartIdx - 1].batchId === targetMsg.batchId
      ) {
        batchStartIdx--;
      }

      const preBatchSession: GroupChatSession = {
        ...activeSession,
        messages: activeSession.messages.slice(0, batchStartIdx),
      };

      const retryPhase: SpeakerTurnPhase = targetMsg.phase ?? 'audit';
      const reqSpec = buildGeminiGroupChatRequest(preBatchSession, targetAgent, {
        adminKey,
        isSummary: false,
        blindBatchId: targetMsg.batchId,
        turnContext: {
          phase: retryPhase,
          currentRound: 1,
          maxRounds: Math.max(1, activeSession.maxAutoRounds ?? 1),
          isFinalTurn: false,
        },
      });

      const myRunId = ++runIdRef.current;
      activeStreamingSessionIdRef.current = activeSession.id;
      const abortController = new AbortController();
      abortControllerRef.current = abortController;
      setIsStreaming(true);
      setSpeakingAgentIds([targetAgent.id]);
      setStreamingMessageIds([msgId]);

      const resetPatch: Partial<GroupChatMessage> = {
        content: '',
        thinking: '',
        groundingMetadata: undefined,
        isError: undefined,
        latencyMs: undefined,
        inputTokens: undefined,
        outputTokens: undefined,
      };
      applySessionPatches(activeSession.id, new Map([[msgId, resetPatch]]), false);

      let rafId: number | null = null;
      let pendingPatch: Partial<GroupChatMessage> | null = null;

      const cancelRetryRaf = () => {
        if (
          rafId !== null &&
          typeof window !== 'undefined' &&
          typeof window.cancelAnimationFrame === 'function'
        ) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };

      const flushRetryPatch = () => {
        if (!pendingPatch || runIdRef.current !== myRunId) return;
        const patch = pendingPatch;
        pendingPatch = null;
        applySessionPatches(activeSession.id, new Map([[msgId, patch]]), false);
      };

      try {
        const res = await streamSingleAgentTurn({
          agent: targetAgent,
          members: activeSession.members,
          turnId: msgId,
          phase: retryPhase,
          reqSpec,
          abortSignal: abortController.signal,
          errorLabel: t('common.error', 'Error'),
          onStreamPatch: (_id, patch) => {
            if (runIdRef.current !== myRunId) return;
            pendingPatch = patch;
            if (rafId !== null) return;
            if (
              typeof window !== 'undefined' &&
              typeof window.requestAnimationFrame === 'function'
            ) {
              rafId = window.requestAnimationFrame(() => {
                rafId = null;
                flushRetryPatch();
              });
            } else {
              flushRetryPatch();
            }
          },
        });

        cancelRetryRaf();
        pendingPatch = null;
        if (runIdRef.current === myRunId) {
          applySessionPatches(activeSession.id, new Map([[msgId, res.messagePatch]]), true);
        }
      } finally {
        cancelRetryRaf();
        if (runIdRef.current === myRunId) {
          setIsStreaming(false);
          setSpeakingAgentIds([]);
          setStreamingMessageIds([]);
          abortControllerRef.current = null;
          activeStreamingSessionIdRef.current = null;
        }
      }
    },
    [activeSession, adminKey, applySessionPatches, isStreaming, t]
  );

  // Scoped batch synthesis regeneration (replaces/inserts Final Verdict using pre-synthesis messages only)
  const handleRegenerateBatchSynthesis = useCallback(
    async (batchId: string) => {
      if (isStreaming) return;
      const ctx = buildRegenerateSynthesisContext(activeSession.messages, batchId);
      if (!ctx) return;

      const synthesizer = resolveSessionSynthesizer(activeSession);
      if (!synthesizer) return;

      const myRunId = ++runIdRef.current;
      activeStreamingSessionIdRef.current = activeSession.id;
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      const targetTurnId =
        ctx.staleVerdictId || `turn_${Date.now()}_synth_${Math.random().toString(36).slice(2, 6)}`;

      setIsStreaming(true);
      setSpeakingAgentIds([synthesizer.id]);
      setStreamingMessageIds([targetTurnId]);

      const synthSessionContext: GroupChatSession = {
        ...activeSession,
        messages: ctx.preSynthesisMessages,
      };

      const effectiveMaxRounds = Math.max(1, activeSession.maxAutoRounds ?? 1);
      const reqSpec = buildGeminiGroupChatRequest(synthSessionContext, synthesizer, {
        adminKey,
        isSummary: false,
        turnContext: {
          phase: 'synthesis',
          currentRound: effectiveMaxRounds,
          maxRounds: effectiveMaxRounds,
          isFinalTurn: true,
        },
      });

      const freshPlaceholder: GroupChatMessage = {
        id: targetTurnId,
        senderType: 'agent',
        agentId: synthesizer.id,
        senderName: synthesizer.name,
        senderRole: synthesizer.roleTitle,
        avatarColor: synthesizer.avatarColor,
        model: synthesizer.model,
        content: '',
        thinking: '',
        searchEnabled: Boolean(synthesizer.searchEnabled),
        isSummary: false,
        phase: 'synthesis',
        timestamp: Date.now(),
      };

      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === activeSession.id);
        if (idx === -1) return prev;
        const target = prev[idx];
        const nextMessages = [...target.messages];
        if (ctx.staleVerdictId) {
          const staleIdx = nextMessages.findIndex((m) => m.id === ctx.staleVerdictId);
          if (staleIdx !== -1) {
            nextMessages[staleIdx] = freshPlaceholder;
          } else {
            nextMessages.splice(ctx.insertIdx, 0, freshPlaceholder);
          }
        } else {
          nextMessages.splice(ctx.insertIdx, 0, freshPlaceholder);
        }
        const nextList = [...prev];
        nextList[idx] = { ...target, messages: nextMessages, updatedAt: Date.now() };
        return nextList;
      });

      let rafId: number | null = null;
      let pendingPatch: Partial<GroupChatMessage> | null = null;

      const cancelSynthRaf = () => {
        if (
          rafId !== null &&
          typeof window !== 'undefined' &&
          typeof window.cancelAnimationFrame === 'function'
        ) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };

      const flushSynthPatch = () => {
        if (!pendingPatch || runIdRef.current !== myRunId) return;
        const patch = pendingPatch;
        pendingPatch = null;
        applySessionPatches(activeSession.id, new Map([[targetTurnId, patch]]), false);
      };

      try {
        const res = await streamSingleAgentTurn({
          agent: synthesizer,
          members: activeSession.members,
          turnId: targetTurnId,
          phase: 'synthesis',
          reqSpec,
          abortSignal: abortController.signal,
          errorLabel: t('common.error', 'Error'),
          onStreamPatch: (_id, patch) => {
            if (runIdRef.current !== myRunId) return;
            pendingPatch = patch;
            if (rafId !== null) return;
            if (
              typeof window !== 'undefined' &&
              typeof window.requestAnimationFrame === 'function'
            ) {
              rafId = window.requestAnimationFrame(() => {
                rafId = null;
                flushSynthPatch();
              });
            } else {
              flushSynthPatch();
            }
          },
        });

        cancelSynthRaf();
        pendingPatch = null;
        if (runIdRef.current === myRunId) {
          applySessionPatches(
            activeSession.id,
            new Map([
              [targetTurnId, { ...res.messagePatch, isSummary: false, phase: 'synthesis' }],
            ]),
            true
          );
        }
      } finally {
        cancelSynthRaf();
        if (runIdRef.current === myRunId) {
          setIsStreaming(false);
          setSpeakingAgentIds([]);
          setStreamingMessageIds([]);
          abortControllerRef.current = null;
          activeStreamingSessionIdRef.current = null;
        }
      }
    },
    [activeSession, adminKey, applySessionPatches, isStreaming, t]
  );

  // Quick Action: Another round of discussion
  const handleDiscussAgain = useCallback(() => {
    if (isStreaming) return;
    const initialQueue = createInitialSpeakerQueue(activeSession.members, {
      mode: 'discussion',
      isFollowUpRound: activeSession.messages.length > 0,
      orchestrationMode: activeSession.orchestrationMode,
      synthesizerAgentId: activeSynthesizer?.id,
    });
    void executeSpeakerQueue(initialQueue, activeSession);
  }, [activeSession, activeSynthesizer, executeSpeakerQueue, isStreaming]);

  // Quick Action: Summarize roundtable
  const handleSummarizeRoundtable = useCallback(() => {
    if (isStreaming) return;
    const target = resolveSessionSynthesizer(activeSession);
    if (!target) return;

    const initialQueue = createInitialSpeakerQueue(activeSession.members, {
      mode: 'summary',
      targetAgentId: target.id,
      orchestrationMode: activeSession.orchestrationMode,
      synthesizerAgentId: target.id,
    });
    void executeSpeakerQueue(initialQueue, activeSession, true);
  }, [activeSession, executeSpeakerQueue, isStreaming]);

  const buildGroupChatExportLabels = useCallback(
    (): ChatExportLabels => ({
      thinkingProcess: t('chatExport.thinkingProcess', 'Thinking Process'),
      searchSources: t('playground.searchSources', 'Search Sources'),
      searchQueries: t('playground.searchQueries', 'Search Queries'),
      roundtableTopic: t('groupChat.sessionTopic', 'Roundtable Topic'),
      participants: t('chatExport.participants', 'Participants'),
      orchestrationMode: t('chatExport.orchestrationMode', 'Orchestration Mode'),
      modeAuditSynthesis: t('groupChat.modeAuditSynthesis', 'Audit & Verdict'),
      modePhasedDebate: t('groupChat.modePhasedDebate', 'Phased Debate'),
      phaseAudit: t('chatExport.phaseAudit', 'Parallel Audit'),
      phaseRebuttal: t('chatExport.phaseRebuttal', 'Cross-Review'),
      phaseSynthesis: t('chatExport.phaseSynthesis', 'Final Verdict'),
      summaryBadge: t('chatExport.summaryBadge', 'Roundtable Summary'),
      consensusBadge: t('chatExport.consensusBadge', 'Consensus Reached'),
      passedBadge: t('chatExport.passedBadge', 'Passed'),
      nextMentionPrefix: t('chatExport.nextMentionPrefix', 'Invited'),
      modelLabel: t('groupChat.model', 'Model'),
      exportedAtLabel: t('chatExport.exportedAtLabel', 'Exported At'),
      thinkingLabel: t('groupChat.thinkingEnabled', 'Thinking'),
      searchLabel: t('groupChat.webSearchBadge', 'Web Search'),
      maxAutoRoundsLabel: t('groupChat.maxAutoRounds', 'Max Auto Rounds'),
      standbyLabel: t('chatExport.standbyLabel', 'Standby'),
      errorLabel: t('common.error', 'Error'),
      untitledRoundtable: t('groupChat.title', 'Agent Roundtable'),
    }),
    [t]
  );

  const handleExportMarkdown = useCallback(() => {
    if (activeSession.messages.length === 0) return;
    const markdown = formatGroupChatSessionAsMarkdown(activeSession, {
      labels: buildGroupChatExportLabels(),
    });
    const filename = sanitizeExportFilename(activeSession.title, 'roundtable-chat', 'md');
    triggerTextFileDownload(markdown, filename, 'text/markdown;charset=utf-8');
    showSuccessToast(t('chatExport.exportedMarkdownToast', 'Exported Markdown file'));
  }, [activeSession, buildGroupChatExportLabels, showSuccessToast, t]);

  const handleExportJson = useCallback(() => {
    if (activeSession.messages.length === 0) return;
    const json = formatGroupChatSessionAsJson(activeSession);
    const filename = sanitizeExportFilename(activeSession.title, 'roundtable-chat', 'json');
    triggerTextFileDownload(json, filename, 'application/json;charset=utf-8');
    showSuccessToast(t('chatExport.exportedJsonToast', 'Exported JSON file'));
  }, [activeSession, showSuccessToast, t]);

  const handleCopyMarkdown = useCallback(async () => {
    if (activeSession.messages.length === 0) return;
    const markdown = formatGroupChatSessionAsMarkdown(activeSession, {
      labels: buildGroupChatExportLabels(),
    });
    const copied = await copyTextToClipboard(markdown);
    if (copied) {
      showSuccessToast(t('chatExport.copiedMarkdownToast', 'Copied Markdown transcript'));
    } else {
      showErrorToast(t('chatExport.copyFailedToast', 'Failed to copy to clipboard'));
    }
  }, [activeSession, buildGroupChatExportLabels, showSuccessToast, showErrorToast, t]);

  // Plus tray items for mobile quick actions
  const plusTrayItems: ChatPlusTrayItem[] = useMemo(
    () => [
      {
        id: 'discussAgain',
        label: t('groupChat.quickDiscussAgain', '再讨论一轮'),
        icon: <RefreshCw className="w-5 h-5" />,
        disabled: isStreaming,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleDiscussAgain();
        },
      },
      {
        id: 'summarize',
        label: t('groupChat.quickSummarize', '总结圆桌纪要'),
        icon: <Layers className="w-5 h-5" />,
        disabled: isStreaming,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleSummarizeRoundtable();
        },
      },
      {
        id: 'roster',
        label: t('groupChat.rosterAction', '成员阵容'),
        icon: <Users className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleToggleDrawer('right');
        },
      },
      {
        id: 'templates',
        label: t('groupChat.templatesAction', '切换模板'),
        icon: <Compass className="w-5 h-5" />,
        onClick: () => {
          setIsPlusTrayOpen(false);
          handleToggleDrawer('left');
        },
      },
    ],
    [t, isStreaming, handleDiscussAgain, handleSummarizeRoundtable, handleToggleDrawer]
  );

  // Switch session
  const handleSelectSession = (sessionId: string) => {
    if (isStreaming) {
      handleStopDiscussion();
    }
    setActiveSessionId(sessionId);
    if (isMobileScreenOrDevice()) {
      setIsLeftDrawerOpen(false);
    }
  };

  // Create or reuse empty session from template
  const handleCreateFromTemplate = (templateId: string) => {
    if (isStreaming) {
      handleStopDiscussion();
    }
    const { sessions: updated, activeSessionId: nextActiveId } = resolveSessionForTemplateSelection(
      sessions,
      activeSessionId,
      templateId
    );
    setSessions(updated);
    saveGroupChatSessionsToStorage(updated);
    setActiveSessionId(nextActiveId);
    if (isMobileScreenOrDevice()) {
      setIsLeftDrawerOpen(false);
    }
  };

  // Delete session
  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activeStreamingSessionIdRef.current === sessionId) {
      runIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      activeStreamingSessionIdRef.current = null;
      setIsStreaming(false);
      setSpeakingAgentIds([]);
      setStreamingMessageIds([]);
      setSpeakerQueueState(null);
    }
    if (sessions.length <= 1) {
      // If deleting the only session, recreate default
      const fresh = createGroupChatSessionFromTemplate();
      setSessions([fresh]);
      saveGroupChatSessionsToStorage([fresh]);
      setActiveSessionId(fresh.id);
      return;
    }
    const filtered = sessions.filter((s) => s.id !== sessionId);
    setSessions(filtered);
    saveGroupChatSessionsToStorage(filtered);
    if (activeSessionId === sessionId) {
      setActiveSessionId(filtered[0].id);
    }
  };

  // Rename session
  const handleStartRename = (sessionId: string, currentTitle: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingSessionId(sessionId);
    setRenamingTitle(currentTitle);
  };

  const handleSaveRename = (sessionId: string) => {
    if (renamingTitle.trim()) {
      const target = sessions.find((s) => s.id === sessionId);
      if (target) {
        updateSession({
          ...target,
          title: renamingTitle.trim(),
          isCustomTitle: true,
        });
      }
    }
    setRenamingSessionId(null);
    setRenamingTitle('');
  };

  // Stop discussion
  const handleStopDiscussion = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
    setSpeakingAgentIds([]);
    setStreamingMessageIds([]);
    setSpeakerQueueState(null);
  };

  // Keyboard shortcut in composer
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isMobileScreenOrDevice()) {
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Send user message and start discussion
  const handleSendMessage = () => {
    if (!inputPrompt.trim() || isStreaming) return;

    scrollToBottom('auto');
    setIsPlusTrayOpen(false);
    setActiveMessageActionsId(null);

    const userTurn: GroupChatMessage = {
      id: `turn_user_${Date.now()}`,
      senderType: 'user',
      senderName: t('groupChat.user', '主持人'),
      content: inputPrompt.trim(),
      timestamp: Date.now(),
    };

    const nextSession = {
      ...activeSession,
      messages: [...activeSession.messages, userTurn],
    };
    updateSession(nextSession);
    setInputPrompt('');

    if (isMobileScreenOrDevice()) {
      inputRef.current?.blur();
    }

    const plan = resolveAuditExecutionPlan(nextSession, {
      mode: 'discussion',
      userText: userTurn.content,
    });

    if (plan.kind === 'parallel_map_reduce') {
      void executeParallelMapReduce(plan, nextSession);
      return;
    }

    const initialQueue = createInitialSpeakerQueue(nextSession.members, {
      mode: 'discussion',
      userText: userTurn.content,
      maxAutoRounds: nextSession.maxAutoRounds,
      orchestrationMode: nextSession.orchestrationMode,
      synthesizerAgentId: resolveSessionSynthesizer(nextSession)?.id,
    });

    void executeSpeakerQueue(initialQueue, nextSession);
  };

  // Single speak triggered on a member
  const handleSingleSpeak = (agentId: string) => {
    if (isStreaming) return;
    const target = activeSession.members.find((m) => m.id === agentId && m.enabled);
    if (!target) return;

    if (isMobileScreenOrDevice()) {
      setIsRightDrawerOpen(false);
    }

    const initialQueue = createInitialSpeakerQueue(activeSession.members, {
      mode: 'single',
      targetAgentId: target.id,
    });
    void executeSpeakerQueue(initialQueue, activeSession);
  };

  // Quick Mention: append @name to prompt input
  const handleQuickMention = (agentName: string) => {
    const mentionTag = `@${agentName} `;
    setInputPrompt((prev) => {
      if (prev.endsWith(' ') || prev === '') return prev + mentionTag;
      return `${prev} ${mentionTag}`;
    });
    inputRef.current?.focus();
  };

  // Copy message
  const handleCopyMessage = useCallback((msgId: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedMessageId(msgId);
    setTimeout(() => setCopiedMessageId(null), 2000);
  }, []);

  // Delete message turn
  const handleDeleteMessage = useCallback(
    (msgId: string) => {
      setSessions((prev) => {
        const target = prev.find((s) => s.id === activeSession.id);
        if (!target) return prev;
        const nextList = upsertGroupChatSession(prev, {
          ...target,
          messages: target.messages.filter((m) => m.id !== msgId),
        });
        saveGroupChatSessionsToStorage(nextList);
        return nextList;
      });
    },
    [activeSession.id]
  );

  // Toggle member enabled
  const handleToggleMember = (agentId: string) => {
    const nextMembers = activeSession.members.map((m) =>
      m.id === agentId ? { ...m, enabled: !m.enabled } : m
    );
    updateSession({
      ...activeSession,
      members: nextMembers,
    });
  };

  // Reorder member in roster
  const handleMoveMember = (agentId: string, direction: 'up' | 'down') => {
    const list = [...activeSession.members];
    const idx = list.findIndex((m) => m.id === agentId);
    if (idx === -1) return;

    if (direction === 'up' && idx > 0) {
      const prev = list[idx - 1];
      list[idx - 1] = list[idx];
      list[idx] = prev;
    } else if (direction === 'down' && idx < list.length - 1) {
      const next = list[idx + 1];
      list[idx + 1] = list[idx];
      list[idx] = next;
    }

    updateSession({
      ...activeSession,
      members: list,
    });
  };

  // Open member edit modal
  const handleOpenEditMember = (member: GroupAgentMember) => {
    setEditingMember(member);
    setMemberFormData({
      ...member,
      thinkingLevel: normalizeThinkingLevel(member.thinkingLevel),
    });
  };

  // Open add member modal
  const handleOpenAddMember = () => {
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
  };

  // Save member edits
  const handleSaveMember = () => {
    if (!memberFormData.name?.trim()) return;

    if (editingMember) {
      const nextMembers = activeSession.members.map((m) =>
        m.id === editingMember.id
          ? ({
              ...m,
              ...memberFormData,
              thinkingLevel: normalizeThinkingLevel(memberFormData.thinkingLevel),
              searchEnabled: Boolean(memberFormData.searchEnabled),
            } as GroupAgentMember)
          : m
      );
      updateSession({
        ...activeSession,
        members: nextMembers,
      });
      setEditingMember(null);
    } else if (isAddMemberOpen) {
      const newMember: GroupAgentMember = {
        id: memberFormData.id || `agent_${Date.now()}`,
        name: memberFormData.name.trim(),
        roleTitle: memberFormData.roleTitle?.trim() || '',
        avatarColor: memberFormData.avatarColor || AVATAR_GRADIENT_OPTIONS[0],
        systemPrompt: memberFormData.systemPrompt?.trim() || '',
        model: memberFormData.model || 'gemini-flash-latest',
        isCustomModel: memberFormData.isCustomModel,
        thinkingEnabled: Boolean(memberFormData.thinkingEnabled),
        thinkingLevel: normalizeThinkingLevel(memberFormData.thinkingLevel),
        searchEnabled: Boolean(memberFormData.searchEnabled),
        temperature:
          typeof memberFormData.temperature === 'number' ? memberFormData.temperature : 0.8,
        enabled: true,
      };
      updateSession({
        ...activeSession,
        members: [...activeSession.members, newMember],
      });
      setIsAddMemberOpen(false);
    }
    setMemberFormData({});
  };

  // Delete member from roster
  const handleDeleteMember = (agentId: string) => {
    if (activeSession.members.length <= 1) return;
    const nextMembers = activeSession.members.filter((m) => m.id !== agentId);
    updateSession({
      ...activeSession,
      members: nextMembers,
    });
    setEditingMember(null);
  };

  // Filtered sessions for sidebar search
  const filteredSessions = useMemo(() => {
    if (!searchSessionQuery.trim()) return sessions;
    const q = searchSessionQuery.toLowerCase();
    return sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || s.topic.toLowerCase().includes(q)
    );
  }, [sessions, searchSessionQuery]);

  const effectivePresetModels = useMemo(
    () => resolveEffectivePresetModels(presetModels),
    [presetModels]
  );

  // Model options for select
  const modelOptions = useMemo(() => {
    const current = memberFormData.model?.trim();
    const list =
      current && !effectivePresetModels.includes(current)
        ? [current, ...effectivePresetModels]
        : effectivePresetModels;
    return list.map((m) => ({
      value: m,
      label: m,
    }));
  }, [effectivePresetModels, memberFormData.model]);

  const roundsOptions = [
    { value: '1', label: t('groupChat.roundsUnit', '1 轮', { n: 1 }) },
    { value: '2', label: t('groupChat.roundsUnit', '2 轮', { n: 2 }) },
    { value: '3', label: t('groupChat.roundsUnit', '3 轮', { n: 3 }) },
    { value: '4', label: t('groupChat.roundsUnit', '4 轮', { n: 4 }) },
  ];

  const maxTokensOptions = useMemo(() => {
    const current = activeSession.maxTokens || DEFAULT_GROUP_CHAT_MAX_TOKENS;
    const values = GROUP_CHAT_MAX_TOKENS_OPTIONS.includes(
      current as (typeof GROUP_CHAT_MAX_TOKENS_OPTIONS)[number]
    )
      ? [...GROUP_CHAT_MAX_TOKENS_OPTIONS]
      : [...GROUP_CHAT_MAX_TOKENS_OPTIONS, current].sort((a, b) => a - b);
    return values.map((val) => ({
      value: String(val),
      label:
        val === DEFAULT_GROUP_CHAT_MAX_TOKENS
          ? `${val.toLocaleString()} (${t('common.default', '默认')})`
          : val.toLocaleString(),
    }));
  }, [activeSession.maxTokens, t]);

  const isMemberModalOpen = Boolean(editingMember || isAddMemberOpen);
  const handleCloseMemberModal = useCallback(() => {
    setEditingMember(null);
    setIsAddMemberOpen(false);
  }, []);

  useEffect(() => {
    if (!isMemberModalOpen || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCloseMemberModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMemberModalOpen, handleCloseMemberModal]);

  return (
    <div className="relative flex-1 flex w-full h-full min-h-0 min-w-0 bg-[var(--bg-canvas)] overflow-hidden">
      {/* ========================================================================= */}
      {/* 1. Left Drawer: Sessions & Templates                                      */}
      {/* ========================================================================= */}
      {isLeftDrawerOpen && (
        <>
          <div
            className={`${
              isCompactPane ? 'absolute' : 'fixed md:hidden'
            } inset-0 top-0 bottom-0 bg-black/40 backdrop-blur-[1px] z-20 mobile-drawer-backdrop`}
            onClick={() => setIsLeftDrawerOpen(false)}
          />
          <div
            className={`${
              isCompactPane
                ? 'absolute left-0 top-0 bottom-0 z-30 w-72 max-w-[85%] shadow-2xl'
                : 'fixed left-0 top-0 bottom-0 z-30 w-72 max-w-[85vw] shadow-2xl md:static md:w-64 lg:w-72 md:shadow-none md:z-auto'
            } shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col overflow-hidden h-full mobile-drawer-panel`}
          >
            {/* Drawer Header */}
            <div className="p-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2 min-w-0">
                <div className="w-7 h-7 rounded-lg ui-badge-accent flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {t('groupChat.title', 'Agent 圆桌')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsLeftDrawerOpen(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            {/* Preset Templates Quick Launcher */}
            <div className="p-3 border-b border-[var(--border-subtle)] space-y-2">
              <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                {t('groupChat.fromTemplate', '从预设模板新建')}
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {PRESET_GROUP_TEMPLATES.map((tmpl) => (
                  <button
                    key={tmpl.id}
                    type="button"
                    onClick={() => handleCreateFromTemplate(tmpl.id)}
                    className="w-full flex items-center space-x-2.5 px-2.5 py-1.5 rounded-xl text-left bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] transition-all group"
                  >
                    <div className="w-6 h-6 rounded-lg ui-badge-accent flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                      {tmpl.id === 'tech_review' && <Layers className="w-3.5 h-3.5" />}
                      {tmpl.id === 'brainstorm' && <Lightbulb className="w-3.5 h-3.5" />}
                      {tmpl.id === 'debate' && <Swords className="w-3.5 h-3.5" />}
                      {tmpl.id === 'stock_analysis' && <TrendingUp className="w-3.5 h-3.5" />}
                      {tmpl.id === 'stock_risk' && <ShieldAlert className="w-3.5 h-3.5" />}
                      {tmpl.id === 'legal_counsel' && <Scale className="w-3.5 h-3.5" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                        {tmpl.name}
                      </div>
                    </div>
                    <Plus className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-0 group-hover:opacity-100 transition-opacity" />
                  </button>
                ))}
              </div>
            </div>

            {/* Search Input */}
            <div className="px-3 pt-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
                <input
                  type="text"
                  value={searchSessionQuery}
                  onChange={(e) => setSearchSessionQuery(e.target.value)}
                  placeholder={t('groupChat.searchSessions', '搜索圆桌会话...')}
                  className="w-full pl-8 pr-3 py-1.5 text-base md:text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Sessions List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {filteredSessions.map((s) => {
                const isActive = s.id === activeSession.id;
                const isRenaming = renamingSessionId === s.id;

                return (
                  <div
                    key={s.id}
                    onClick={() => handleSelectSession(s.id)}
                    className={`group relative flex items-center justify-between px-3 py-2.5 rounded-xl cursor-pointer text-xs transition-all ${
                      isActive
                        ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] font-medium border border-[var(--accent-soft-border)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] border border-transparent'
                    }`}
                  >
                    <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      {isRenaming ? (
                        <input
                          type="text"
                          value={renamingTitle}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenamingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveRename(s.id);
                            if (e.key === 'Escape') setRenamingSessionId(null);
                          }}
                          onBlur={() => handleSaveRename(s.id)}
                          className="w-full bg-[var(--bg-surface)] border border-[var(--accent-fill)] rounded px-1.5 py-0.5 text-base md:text-xs text-[var(--text-primary)]"
                        />
                      ) : (
                        <div className="truncate min-w-0">
                          <div className="truncate">{s.title}</div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                            {s.messages.length} 条消息 · {s.members.filter((m) => m.enabled).length}{' '}
                            人参会
                          </div>
                        </div>
                      )}
                    </div>

                    {!isRenaming && (
                      <div className="flex items-center space-x-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity ml-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => handleStartRename(s.id, s.title, e)}
                          className="p-1 rounded hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteSession(s.id, e)}
                          className="p-1 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* ========================================================================= */}
      {/* 2. Center Stage: Chat Canvas & Controls                                  */}
      {/* ========================================================================= */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative">
        {/* Mobile Single Header (< md) */}
        <div className="md:hidden h-12 chat-header-safe-top flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 select-none">
          {/* Left: Back + Sessions Drawer Toggle */}
          <div className="flex items-center gap-1 shrink-0">
            {onMobileBack && (
              <button
                type="button"
                onClick={onMobileBack}
                className="ui-header-icon h-8 w-8 -ml-1.5 cursor-pointer"
                title={t('nav.back', 'Back')}
                aria-label={t('nav.back', 'Back')}
              >
                <ChevronLeft className="w-5 h-5 stroke-[2.25]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleToggleDrawer('left')}
              className={`ui-header-icon h-8 w-8 cursor-pointer ${
                isLeftDrawerOpen ? 'ui-header-icon-active' : ''
              }`}
              title={t('groupChat.sessions', '会话列表')}
              aria-label={t('groupChat.sessions', '会话列表')}
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          </div>

          {/* Center: Title + Dynamic Subtitle */}
          <div className="flex flex-col items-center min-w-0 flex-1">
            <span
              onClick={() => handleToggleDrawer('left')}
              className="text-sm font-semibold tracking-tight text-[var(--text-primary)] truncate max-w-full cursor-pointer"
            >
              {activeSession.title}
            </span>
            <button
              type="button"
              onClick={() => handleToggleDrawer('right')}
              className="flex items-center gap-1 text-[11px] font-mono text-[var(--text-muted)] truncate max-w-full"
            >
              {isStreaming && speakingAgentIds.length > 0 ? (
                <span className="flex items-center gap-1 text-[var(--accent-text)] animate-pulse truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] shrink-0" />
                  <span className="truncate">
                    {speakingAgentIds.length > 1
                      ? t('groupChat.parallelSpeakingStatus', '🎙️ {count} 位专家并行盲审中...', {
                          count: speakingAgentIds.length,
                        })
                      : `${
                          activeSession.members.find((m) => m.id === speakingAgentIds[0])?.name ||
                          ''
                        } 正在发言...`}
                  </span>
                </span>
              ) : (
                <span>
                  {t('groupChat.activeExpertsShort', '{count} 位专家在席', {
                    count: activeSession.members.filter((m) => m.enabled).length,
                  })}
                </span>
              )}
            </button>
          </div>

          {/* Right: Export + Roster Toggle with Active Count */}
          <div className="flex items-center gap-1 shrink-0">
            <ChatExportMenu
              variant="mobile"
              testId="groupchat-export-mobile-btn"
              disabled={activeSession.messages.length === 0}
              onExportMarkdown={handleExportMarkdown}
              onExportJson={handleExportJson}
              onCopyMarkdown={handleCopyMarkdown}
            />
            <button
              type="button"
              onClick={() => handleToggleDrawer('right')}
              className={`ui-header-icon h-8 w-auto px-2 gap-1 cursor-pointer ${
                isRightDrawerOpen ? 'ui-header-icon-active' : ''
              }`}
              title={t('groupChat.rosterTitle', '在席成员阵容')}
              aria-label={t('groupChat.rosterTitle', '在席成员阵容')}
            >
              <Users className="w-4 h-4 shrink-0" />
              <span className="text-[11px] font-mono font-semibold tabular-nums leading-none">
                {activeSession.members.filter((m) => m.enabled).length}
              </span>
            </button>
          </div>
        </div>

        {/* Desktop Header Bar (>= md) */}
        <div className="hidden md:flex h-12 sm:h-14 px-2.5 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] items-center justify-between shrink-0 z-10 gap-2">
          <div className="flex items-center space-x-2.5 min-w-0">
            <button
              type="button"
              onClick={() => handleToggleDrawer('left')}
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors shrink-0"
              title={t('groupChat.sessions', '会话列表')}
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {activeSession.title}
                </span>
                <span className="hidden sm:inline-flex text-[10px] px-2 py-0.5 rounded-full ui-badge-accent font-medium shrink-0">
                  {activeSession.members.filter((m) => m.enabled).length} 位专家在席
                </span>
              </div>
            </div>
          </div>

          {/* Active Members Avatar Stack & Live Status Indicator */}
          <div className="flex items-center space-x-2 sm:space-x-3 shrink-0">
            {isStreaming && speakingAgentIds.length > 0 ? (
              <div className="flex items-center space-x-1.5 px-2 sm:px-2.5 py-1 rounded-full ui-badge-accent text-[11px] sm:text-xs animate-pulse max-w-[180px] sm:max-w-none truncate">
                <span className="w-2 h-2 rounded-full bg-[var(--accent-fill)] shrink-0" />
                <span className="truncate">
                  {speakingAgentIds.length > 1
                    ? t('groupChat.parallelSpeakingStatus', '🎙️ {count} 位专家并行盲审中...', {
                        count: speakingAgentIds.length,
                      })
                    : t('groupChat.speakingStatus', '🎙️ 正在发言...', {
                        name:
                          activeSession.members.find((m) => m.id === speakingAgentIds[0])?.name ||
                          '',
                        count: speakerQueueState?.queue?.length || 0,
                      })}
                </span>
              </div>
            ) : null}

            {/* Avatar Stack */}
            <div className="hidden sm:flex items-center -space-x-1.5 overflow-hidden">
              {activeSession.members
                .filter((m) => m.enabled)
                .slice(0, 5)
                .map((m) => (
                  <div
                    key={m.id}
                    title={`${m.name} (${m.roleTitle})`}
                    className={`w-6 h-6 rounded-full ${resolveTintedTone(m.avatarColor).container} ring-2 ring-[var(--bg-surface)] flex items-center justify-center text-[10px] font-bold`}
                  >
                    {m.name.slice(0, 1)}
                  </div>
                ))}
              {activeSession.members.filter((m) => m.enabled).length > 5 && (
                <div className="w-6 h-6 rounded-full bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] ring-2 ring-[var(--bg-surface)] flex items-center justify-center text-[9px] font-bold text-[var(--text-secondary)]">
                  +{activeSession.members.filter((m) => m.enabled).length - 5}
                </div>
              )}
            </div>

            <ChatExportMenu
              variant="desktop"
              testId="groupchat-export-desktop-btn"
              disabled={activeSession.messages.length === 0}
              onExportMarkdown={handleExportMarkdown}
              onExportJson={handleExportJson}
              onCopyMarkdown={handleCopyMarkdown}
            />

            <button
              type="button"
              onClick={() => handleToggleDrawer('right')}
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors shrink-0 flex items-center space-x-1"
              title={t('groupChat.rosterTitle', '在席成员阵容')}
            >
              <Users className="w-4 h-4" />
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ui-badge-accent leading-none">
                {activeSession.members.filter((m) => m.enabled).length}
              </span>
            </button>
          </div>
        </div>

        {/* Message Canvas */}
        <div
          ref={chatContainerRef}
          onScroll={handleScroll}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onClick={handleCanvasClick}
          className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-6 space-y-3 sm:space-y-4 min-w-0 bg-[var(--bg-canvas)] md:bg-[var(--bg-surface)]"
        >
          {activeSession.messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center min-h-full py-6 ui-ambient-stage rounded-xl text-center max-w-md mx-auto space-y-4">
              <div className="w-14 h-14 rounded-2xl ui-brand-medallion text-[var(--accent-text)] flex items-center justify-center">
                <Users className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  {t('groupChat.title', 'Agent 圆桌')}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  {t(
                    'groupChat.emptyChatHint',
                    '在下方输入议题发起讨论，或点击快捷动作让在席专家破冰交流。'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleDiscussAgain}
                  className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] text-xs font-medium text-[var(--text-primary)] transition-all shadow-xs"
                >
                  {t('groupChat.quickDiscussAgain', '🔄 再讨论一轮')}
                </button>
                <button
                  type="button"
                  onClick={handleSummarizeRoundtable}
                  className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] text-xs font-medium text-[var(--text-primary)] transition-all shadow-xs"
                >
                  {t('groupChat.quickSummarize', '📝 总结圆桌纪要')}
                </button>
              </div>
            </div>
          ) : (
            displayItems.map((item) => {
              if (item.kind === 'parallel_batch') {
                const batchEndIdx = item.startIndex + item.messages.length;
                const messagesAfterBatch = activeSession.messages.slice(batchEndIdx);
                const nextUserIdx = messagesAfterBatch.findIndex((m) => m.senderType === 'user');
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
                    speakingAgentIds={speakingAgentIds}
                    streamingMessageIds={streamingMessageIds}
                    isStreaming={isStreaming}
                    copiedMessageId={copiedMessageId}
                    hasSubsequentVerdict={hasSubsequentVerdict}
                    onCopy={handleCopyMessage}
                    onRetryMessage={handleRetryBatchMessage}
                    onDelete={handleDeleteMessage}
                    onRegenerateSynthesis={() => void handleRegenerateBatchSynthesis(item.batchId)}
                  />
                );
              }

              const msg = item.message;
              return (
                <GroupChatMessageItem
                  key={msg.id}
                  msg={msg}
                  isStreamingMessage={
                    isStreaming &&
                    Boolean(msg.agentId && speakingAgentIds.includes(msg.agentId)) &&
                    item.index === activeSession.messages.length - 1
                  }
                  isCopied={copiedMessageId === msg.id}
                  isActionsExpanded={activeMessageActionsId === msg.id}
                  onToggleActions={(msgId) =>
                    setActiveMessageActionsId((prev) => (prev === msgId ? null : msgId))
                  }
                  onCopy={handleCopyMessage}
                  onDelete={handleDeleteMessage}
                  onRetryAgent={(agentId) => handleSingleSpeak(agentId)}
                />
              );
            })
          )}
        </div>

        {/* Bottom Control Bar */}
        <div className="p-2 sm:p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 composer-safe-bottom relative">
          <ScrollToBottomPill
            visible={!isPinnedToBottom}
            hasNewContent={hasUnreadBelow}
            label={t('playground.newMessagesBelow', '有新消息')}
            onClick={() => scrollToBottom('smooth')}
          />

          {/* Desktop Quick Actions & Mentions Bar */}
          <div className="hidden md:flex items-center justify-between gap-2 overflow-x-auto pb-2 text-xs">
            <div className="flex items-center space-x-1.5 shrink-0">
              <button
                type="button"
                disabled={isStreaming}
                onClick={handleDiscussAgain}
                className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors text-xs font-medium shrink-0 cursor-pointer"
              >
                {t('groupChat.quickDiscussAgain', '🔄 再讨论一轮')}
              </button>
              <button
                type="button"
                disabled={isStreaming}
                onClick={handleSummarizeRoundtable}
                className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors text-xs font-medium shrink-0 cursor-pointer"
              >
                {t('groupChat.quickSummarize', '📝 总结圆桌纪要')}
              </button>
            </div>

            {/* Quick Mention Pills */}
            <div className="flex items-center space-x-1 shrink-0 overflow-x-auto">
              <span className="text-[10px] text-[var(--text-muted)] shrink-0 font-medium">@:</span>
              {activeSession.members
                .filter((m) => m.enabled)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleQuickMention(m.name)}
                    className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-colors shrink-0 cursor-pointer"
                  >
                    @{m.name}
                  </button>
                ))}
            </div>
          </div>

          {/* Input Box & Action Buttons */}
          <div className="rounded-[24px] md:rounded-xl ui-composer-shell overflow-hidden flex flex-col">
            <div
              onClick={(e) => {
                const target = e.target as HTMLElement | null;
                if (!target?.closest('button, textarea, input')) {
                  inputRef.current?.focus();
                }
              }}
              className="flex items-end gap-1.5 px-2.5 py-2 md:p-0 md:block"
            >
              {/* Mobile [ + ] toggle */}
              <button
                type="button"
                onClick={() => {
                  const next = !isPlusTrayOpen;
                  setIsPlusTrayOpen(next);
                  if (next) {
                    inputRef.current?.blur();
                  }
                }}
                className="md:hidden p-2 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] shrink-0 transition-colors"
                title={t('playground.plusTrayLabel', '更多功能')}
              >
                <Plus
                  className={`w-5 h-5 transition-transform duration-200 ${
                    isPlusTrayOpen ? 'rotate-45' : ''
                  }`}
                />
              </button>

              <textarea
                ref={inputRef}
                rows={1}
                value={inputPrompt}
                onChange={(e) => setInputPrompt(e.target.value)}
                onFocus={handlePromptFocus}
                onBlur={handlePromptBlur}
                onKeyDown={handleKeyDown}
                enterKeyHint={isMobileScreenOrDevice() ? 'enter' : 'send'}
                placeholder={
                  isMobileScreenOrDevice()
                    ? t('groupChat.mobileInputPlaceholder', 'Share a thought or @mention...')
                    : t(
                        'groupChat.inputPlaceholder',
                        '发表主持观点或提出新议题... (Enter 发送，Shift+Enter 换行，支持 @成员名)'
                      )
                }
                className="flex-1 min-w-0 md:w-full px-1.5 py-2 md:p-3 text-base md:text-xs bg-transparent border-0 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none leading-6 md:leading-relaxed font-sans"
              />

              {/* Mobile Circular Send / Stop */}
              <div className="md:hidden shrink-0">
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopDiscussion}
                    className="w-8 h-8 rounded-full flex items-center justify-center bg-rose-600 text-white shadow-sm active:scale-95 cursor-pointer"
                    title={t('groupChat.stopDiscussion', '停止讨论')}
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      if (isMobileScreenOrDevice()) {
                        e.preventDefault();
                      }
                    }}
                    onClick={handleSendMessage}
                    disabled={!inputPrompt.trim()}
                    className="ui-btn-primary w-8 h-8 rounded-full flex items-center justify-center disabled:opacity-40 disabled:active:scale-100 cursor-pointer disabled:cursor-not-allowed"
                    title={t('common.send', '发送')}
                  >
                    <Send className="w-3.5 h-3.5 ml-0.5" />
                  </button>
                )}
              </div>

              {/* Desktop Send / Stop button */}
              <div className="hidden md:flex justify-end px-2.5 pb-2.5 pt-1">
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopDiscussion}
                    className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium flex items-center justify-center space-x-1.5 shadow-sm transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>{t('groupChat.stopDiscussion', '停止讨论')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!inputPrompt.trim()}
                    onClick={handleSendMessage}
                    className="h-9 px-4 ui-btn-primary text-xs flex items-center justify-center space-x-1.5 shadow-sm disabled:opacity-40 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t('common.send', '发送')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Mobile Plus Tray */}
          <ChatPlusTray
            open={isPlusTrayOpen}
            topSlot={
              <div className="flex items-center gap-1.5 overflow-x-auto py-1 px-1 scrollbar-thin">
                <span className="text-[10px] text-[var(--text-muted)] shrink-0 font-medium">
                  @:
                </span>
                {activeSession.members
                  .filter((m) => m.enabled)
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        handleQuickMention(m.name);
                        setIsPlusTrayOpen(false);
                      }}
                      className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-colors shrink-0 cursor-pointer"
                    >
                      @{m.name}
                    </button>
                  ))}
              </div>
            }
            items={plusTrayItems}
          />
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. Right Drawer: Topic & Member Roster Management                         */}
      {/* ========================================================================= */}
      {isRightDrawerOpen && (
        <>
          <div
            className={`${
              isCompactPane ? 'absolute' : 'fixed md:hidden'
            } inset-0 top-0 bottom-0 bg-black/40 backdrop-blur-[1px] z-20 mobile-drawer-backdrop`}
            onClick={() => setIsRightDrawerOpen(false)}
          />
          <div
            className={`${
              isCompactPane
                ? 'absolute right-0 top-0 bottom-0 z-30 w-[19rem] max-w-[88%] shadow-2xl'
                : 'fixed right-0 top-0 bottom-0 z-30 w-[19rem] max-w-[88vw] shadow-2xl md:static md:w-72 lg:w-80 md:shadow-none md:z-auto'
            } shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col overflow-hidden h-full mobile-drawer-panel`}
          >
            {/* Drawer Header */}
            <div className="p-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2 min-w-0">
                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {t('groupChat.rosterTitle', '在席成员阵容')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsRightDrawerOpen(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Settings Content */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
              {/* Shared Topic / Background */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-[var(--text-primary)]">
                  {t('groupChat.sessionTopic', '圆桌共享议题 / 背景说明')}
                </label>
                <textarea
                  rows={3}
                  value={activeSession.topic}
                  onChange={(e) =>
                    updateSession({
                      ...activeSession,
                      topic: e.target.value,
                    })
                  }
                  placeholder={t(
                    'groupChat.sessionTopicPlaceholder',
                    '输入本次圆桌讨论的共享议题、约束条件或背景材料...'
                  )}
                  className="w-full p-2.5 text-base md:text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-blue-500 resize-none"
                />
              </div>

              {/* Auto Rounds Selector */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[var(--text-primary)]">
                    {t('groupChat.maxAutoRounds', '单次最大自动讨论轮数')}
                  </label>
                  <span className="text-[10px] px-1.5 py-0.5 rounded-md ui-badge-accent font-medium shrink-0">
                    {activeOrchestrationMode === 'audit_synthesis'
                      ? t('groupChat.modeAuditSynthesis', '分工收口')
                      : t('groupChat.modePhasedDebate', '阶段交锋')}
                  </span>
                </div>
                <CustomSelect
                  value={String(activeSession.maxAutoRounds)}
                  options={roundsOptions}
                  onChange={(val) =>
                    updateSession({
                      ...activeSession,
                      maxAutoRounds: parseInt(val, 10) || 2,
                    })
                  }
                />
              </div>

              {/* Max Output Tokens Selector */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[var(--text-primary)]">
                    {t('groupChat.maxTokens', '单次最大输出长度 (Tokens)')}
                  </label>
                  <span className="text-[10px] font-mono text-[var(--accent-text)] shrink-0">
                    {(activeSession.maxTokens || DEFAULT_GROUP_CHAT_MAX_TOKENS).toLocaleString()}
                  </span>
                </div>
                <div data-testid="groupchat-max-tokens-select">
                  <CustomSelect
                    value={String(activeSession.maxTokens || DEFAULT_GROUP_CHAT_MAX_TOKENS)}
                    options={maxTokensOptions}
                    onChange={(val) =>
                      updateSession({
                        ...activeSession,
                        maxTokens: parseInt(val, 10) || DEFAULT_GROUP_CHAT_MAX_TOKENS,
                      })
                    }
                  />
                </div>
                <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">
                  {t(
                    'groupChat.maxTokensHint',
                    '含思维链推理消耗；开启思考模式或总结时会自动提升至安全下限。'
                  )}
                </p>
              </div>

              {/* Member Roster List */}
              <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                    {t('groupChat.rosterTitle', '在席成员阵容')} ({activeSession.members.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenAddMember}
                    className="flex items-center space-x-1 text-[11px] font-medium text-[var(--accent-text)] hover:opacity-80"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('groupChat.addMember', '新增成员')}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {activeSession.members.map((m, index) => {
                    const isFirst = index === 0;
                    const isLast = index === activeSession.members.length - 1;

                    return (
                      <div
                        key={m.id}
                        className={`p-3 rounded-xl border transition-all ${
                          m.enabled
                            ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] shadow-xs'
                            : 'bg-[var(--bg-surface)] dark:bg-white/[0.02] border-dashed border-[var(--border-subtle)] opacity-60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center space-x-2.5 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-xl ${resolveTintedTone(m.avatarColor).container} flex items-center justify-center text-xs font-bold shrink-0`}
                            >
                              {m.name.slice(0, 1)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center space-x-1.5">
                                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                  {m.name}
                                </span>
                                {m.id === activeSynthesizer?.id && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 font-medium shrink-0">
                                    {t('groupChat.synthesizerRoleBadge', '收口')}
                                  </span>
                                )}
                                {m.thinkingEnabled && (
                                  <span
                                    className="inline-flex items-center gap-0.5 text-[9px] px-1 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/25 font-medium shrink-0"
                                    title={`${t('groupChat.thinkingLevel', '思考等级')}: ${formatThinkingLevelLabel(m.thinkingLevel)}`}
                                  >
                                    <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                    <span>{formatThinkingLevelLabel(m.thinkingLevel)}</span>
                                  </span>
                                )}
                                {m.searchEnabled && (
                                  <Globe className="w-3 h-3 text-sky-700 dark:text-sky-400 shrink-0" />
                                )}
                              </div>
                              <div className="text-[10px] text-[var(--text-muted)] truncate">
                                {m.roleTitle}
                              </div>
                            </div>
                          </div>

                          {/* Enable/Disable toggle */}
                          <button
                            type="button"
                            onClick={() => handleToggleMember(m.id)}
                            className={`text-[10px] font-medium px-2 py-0.5 rounded-full border transition-colors shrink-0 ${
                              m.enabled ? 'ui-badge-success' : 'ui-badge-neutral'
                            }`}
                          >
                            {m.enabled
                              ? t('groupChat.enabled', '在席')
                              : t('groupChat.disabled', '旁听')}
                          </button>
                        </div>

                        {/* Member Controls (Single speak, edit, reorder) */}
                        <div className="flex items-center justify-between pt-2.5 mt-2.5 border-t border-[var(--border-subtle)] text-[10px]">
                          <button
                            type="button"
                            disabled={!m.enabled || isStreaming}
                            onClick={() => handleSingleSpeak(m.id)}
                            className="text-[var(--accent-text)] hover:opacity-80 disabled:opacity-40 font-medium"
                          >
                            {t('groupChat.speakSingle', '让 TA 单独发言')}
                          </button>

                          <div className="flex items-center space-x-1">
                            <button
                              type="button"
                              disabled={isFirst}
                              onClick={() => handleMoveMember(m.id, 'up')}
                              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={isLast}
                              onClick={() => handleMoveMember(m.id, 'down')}
                              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditMember(m)}
                              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ========================================================================= */}
      {/* 4. Member Edit & Add Modal                                                */}
      {/* ========================================================================= */}
      {isMemberModalOpen &&
        (() => {
          const memberModalContent = (
            <div
              onClick={handleCloseMemberModal}
              className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-xl animate-in fade-in duration-200"
            >
              <div
                role="dialog"
                aria-modal="true"
                className="w-full max-w-lg ui-card ui-modal-shell overflow-hidden flex flex-col max-h-[88dvh] animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Modal Header */}
                <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between shrink-0">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    {editingMember
                      ? t('groupChat.editMember', '编辑成员')
                      : t('groupChat.addMember', '新增成员')}
                  </h3>
                  <button
                    type="button"
                    onClick={handleCloseMemberModal}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Modal Form */}
                <div className="p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 text-xs">
                  {/* Name & Role */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="font-medium text-[var(--text-primary)]">
                        {t('groupChat.memberName', '成员名称')} *
                      </label>
                      <input
                        type="text"
                        value={memberFormData.name || ''}
                        onChange={(e) =>
                          setMemberFormData({ ...memberFormData, name: e.target.value })
                        }
                        placeholder="如 首席架构师"
                        className="w-full p-2 text-base md:text-xs bg-[var(--bg-input)] border border-[var(--border-input)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium text-[var(--text-primary)]">
                        {t('groupChat.roleTitle', '角色头衔')}
                      </label>
                      <input
                        type="text"
                        value={memberFormData.roleTitle || ''}
                        onChange={(e) =>
                          setMemberFormData({ ...memberFormData, roleTitle: e.target.value })
                        }
                        placeholder="如 系统高可用架构"
                        className="w-full p-2 text-base md:text-xs bg-[var(--bg-input)] border border-[var(--border-input)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  {/* Avatar Color Picker */}
                  <div className="space-y-1.5">
                    <label className="font-medium text-[var(--text-primary)]">
                      {t('groupChat.avatarColor', '头像渐变配色')}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {AVATAR_GRADIENT_OPTIONS.map((grad) => {
                        const tone = resolveTintedTone(grad);
                        return (
                          <button
                            key={grad}
                            type="button"
                            onClick={() =>
                              setMemberFormData({ ...memberFormData, avatarColor: grad })
                            }
                            className={`w-7 h-7 rounded-full ${tone.swatch} flex items-center justify-center transition-transform cursor-pointer ${
                              memberFormData.avatarColor === grad
                                ? 'ring-2 ring-blue-500 scale-110 shadow-sm'
                                : 'opacity-80 hover:opacity-100'
                            }`}
                          >
                            <span className={`w-2 h-2 rounded-full ${tone.dot}`} />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Model & Thinking */}
                  <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
                    <div className="space-y-1">
                      <label className="font-medium text-[var(--text-primary)]">
                        {t('groupChat.model', 'Gemini 模型')}
                      </label>
                      <CustomSelect
                        value={memberFormData.model || 'gemini-flash-latest'}
                        options={modelOptions}
                        onChange={(val) => setMemberFormData({ ...memberFormData, model: val })}
                      />
                    </div>

                    <div className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="font-medium text-[var(--text-primary)]">
                            {t('groupChat.thinkingEnabled', '思维链 (Thinking)')}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {t('groupChat.thinkingEnabledDesc', '开启后按所选思考等级输出推理过程')}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(memberFormData.thinkingEnabled)}
                          onChange={(e) =>
                            setMemberFormData({
                              ...memberFormData,
                              thinkingEnabled: e.target.checked,
                            })
                          }
                          className="w-4 h-4 rounded accent-[var(--accent-fill)] focus:ring-blue-500/20 cursor-pointer"
                        />
                      </div>
                      {Boolean(memberFormData.thinkingEnabled) && (
                        <div className="grid grid-cols-4 gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
                          {THINKING_LEVEL_OPTIONS.map((opt) => {
                            const activeLevel = normalizeThinkingLevel(
                              memberFormData.thinkingLevel
                            );
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                data-testid={`groupchat-thinking-level-${opt.value}`}
                                onClick={() =>
                                  setMemberFormData({
                                    ...memberFormData,
                                    thinkingLevel: opt.value,
                                  })
                                }
                                className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                                  activeLevel === opt.value
                                    ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                                    : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      <div>
                        <div className="font-medium text-[var(--text-primary)]">
                          {t('groupChat.searchEnabled', 'Google 联网搜索 (Web Search)')}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t(
                            'groupChat.searchEnabledDesc',
                            '开启后发言时自动调用 Google 搜索检索最新财报、公告与实时新闻舆情'
                          )}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(memberFormData.searchEnabled)}
                        onChange={(e) =>
                          setMemberFormData({
                            ...memberFormData,
                            searchEnabled: e.target.checked,
                          })
                        }
                        className="w-4 h-4 rounded accent-[var(--accent-fill)] focus:ring-blue-500/20 cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Temperature Slider */}
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <label className="font-medium text-[var(--text-primary)]">
                        {t('groupChat.temperature', '采样温度')}
                      </label>
                      <span className="font-mono text-[var(--text-muted)]">
                        {memberFormData.temperature ?? 0.8}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0.0"
                      max="2.0"
                      step="0.1"
                      value={memberFormData.temperature ?? 0.8}
                      onChange={(e) =>
                        setMemberFormData({
                          ...memberFormData,
                          temperature: parseFloat(e.target.value),
                        })
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>

                  {/* System Prompt / Persona */}
                  <div className="space-y-1">
                    <label className="font-medium text-[var(--text-primary)]">
                      {t('groupChat.systemPrompt', '专属人设与职责')}
                    </label>
                    <textarea
                      rows={4}
                      value={memberFormData.systemPrompt || ''}
                      onChange={(e) =>
                        setMemberFormData({
                          ...memberFormData,
                          systemPrompt: e.target.value,
                        })
                      }
                      placeholder={t(
                        'groupChat.systemPromptPlaceholder',
                        '设定该角色的专业视角、论证风格与核心关切...'
                      )}
                      className="w-full p-2.5 text-base md:text-xs bg-[var(--bg-input)] border border-[var(--border-input)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-blue-500 resize-none"
                    />
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between shrink-0">
                  {editingMember ? (
                    <button
                      type="button"
                      onClick={() => handleDeleteMember(editingMember.id)}
                      className="text-rose-700 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300 text-xs font-medium cursor-pointer"
                    >
                      {t('groupChat.deleteMember', '移除成员')}
                    </button>
                  ) : (
                    <div />
                  )}

                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={handleCloseMemberModal}
                      className="px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                    >
                      {t('groupChat.cancel', '取消')}
                    </button>
                    <button
                      type="button"
                      disabled={!memberFormData.name?.trim()}
                      onClick={handleSaveMember}
                      className="px-3.5 py-1.5 rounded-xl ui-btn-primary text-xs disabled:opacity-40 cursor-pointer"
                    >
                      {t('groupChat.save', '保存')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
          return typeof document !== 'undefined'
            ? createPortal(memberModalContent, document.body)
            : memberModalContent;
        })()}
    </div>
  );
};

export default AgentGroupChatView;
