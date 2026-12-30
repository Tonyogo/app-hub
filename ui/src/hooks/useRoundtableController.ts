import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from '../i18n/LanguageContext';
import {
  GroupAgentMember,
  GroupChatMessage,
  GroupChatSession,
  GroupOrchestrationMode,
  SpeakerQueueState,
  SpeakerTurnPhase,
  ParsedAgentDirectives,
  GeminiGroupChatRequestSpec,
  AuditExecutionPlan,
  GroupedDisplayItem,
  PRESET_GROUP_TEMPLATES,
  AVATAR_GRADIENT_OPTIONS,
  DEFAULT_GROUP_CHAT_MAX_TOKENS,
  createGroupChatSessionFromTemplate,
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
  calculateGroupSessionTokenBreakdown,
} from '../utils/agentGroupChatHelper';
import {
  extractSseDataDelta,
  resolveEffectivePresetModels,
  type GroundingMetadata,
  type PlaygroundAttachment,
  type PlaygroundSessionTokenBreakdown,
} from '../utils/playgroundChatHelper';
import {
  DEFAULT_THINKING_LEVEL,
  normalizeThinkingLevel,
} from '../utils/modelHelpers';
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
  let statusCode: number | undefined;
  let accumulatedText = '';
  let accumulatedThinking = '';
  let latestGroundingMetadata: GroundingMetadata | undefined;
  let totalInputTokens: number | undefined;
  let totalOutputTokens: number | undefined;
  let totalCachedTokens: number | undefined;
  let totalThoughtsTokens: number | undefined;
  let ttftMs: number | undefined;
  let firstThinkingAt: number | undefined;
  let thinkingDurationMs: number | undefined;
  let thinkingEnded = false;
  let lastOutputMs: number | undefined;
  let outputChunks = 0;
  let latestFinishReason: string | undefined;
  let streamErrorMessage: string | undefined;
  let sseBuffer = '';

  const finalizeThinkingDuration = (now: number) => {
    if (firstThinkingAt !== undefined && !thinkingEnded) {
      thinkingDurationMs = Math.max(0, now - firstThinkingAt);
      thinkingEnded = true;
    }
  };

  try {
    const res = await fetch(reqSpec.url, {
      method: reqSpec.method,
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
      signal: abortSignal,
    });

    statusCode = res.status;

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

      const now = Date.now();
      const delta = extractSseDataDelta(trimmed, 'gemini');
      let changed = false;

      const hasVisibleDelta = Boolean(delta.textDelta || delta.thinkingDelta);
      if (hasVisibleDelta) {
        if (ttftMs === undefined) {
          ttftMs = Math.max(0, now - startTime);
        }
        lastOutputMs = Math.max(0, now - startTime);
        outputChunks += 1;
      }

      if (delta.thinkingDelta) {
        if (firstThinkingAt === undefined) {
          firstThinkingAt = now;
        }
        if (!thinkingEnded) {
          thinkingDurationMs = Math.max(0, now - firstThinkingAt);
        }
        accumulatedThinking += delta.thinkingDelta;
        changed = true;
      }
      if (delta.textDelta) {
        if (firstThinkingAt !== undefined && !thinkingEnded) {
          finalizeThinkingDuration(now);
        }
        accumulatedText += delta.textDelta;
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
          cachedTokens: totalCachedTokens,
          thoughtsTokens: totalThoughtsTokens,
          thinkingDurationMs,
          ttftMs,
          lastOutputMs,
          outputChunks: outputChunks > 0 ? outputChunks : undefined,
          statusCode,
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

    const finishedAt = Date.now();
    finalizeThinkingDuration(finishedAt);

    if (abortSignal.aborted) {
      return {
        messagePatch: {
          content: accumulatedText,
          thinking: accumulatedThinking || undefined,
          groundingMetadata: latestGroundingMetadata,
          phase,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          cachedTokens: totalCachedTokens,
          thoughtsTokens: totalThoughtsTokens,
          thinkingDurationMs,
          ttftMs,
          lastOutputMs,
          outputChunks: outputChunks > 0 ? outputChunks : undefined,
          statusCode,
          finishReason: latestFinishReason,
          latencyMs: finishedAt - startTime,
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
          cachedTokens: totalCachedTokens,
          thoughtsTokens: totalThoughtsTokens,
          thinkingDurationMs,
          ttftMs,
          lastOutputMs,
          outputChunks: outputChunks > 0 ? outputChunks : undefined,
          statusCode,
          finishReason: latestFinishReason,
          latencyMs: finishedAt - startTime,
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
        cachedTokens: totalCachedTokens,
        thoughtsTokens: totalThoughtsTokens,
        thinkingDurationMs,
        ttftMs,
        lastOutputMs,
        outputChunks: outputChunks > 0 ? outputChunks : undefined,
        statusCode,
        finishReason: latestFinishReason,
        latencyMs: finishedAt - startTime,
      },
    };
  } catch (err: unknown) {
    const finishedAt = Date.now();
    finalizeThinkingDuration(finishedAt);

    if (abortSignal.aborted) {
      return {
        messagePatch: {
          content: accumulatedText,
          thinking: accumulatedThinking || undefined,
          groundingMetadata: latestGroundingMetadata,
          phase,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          cachedTokens: totalCachedTokens,
          thoughtsTokens: totalThoughtsTokens,
          thinkingDurationMs,
          ttftMs,
          lastOutputMs,
          outputChunks: outputChunks > 0 ? outputChunks : undefined,
          statusCode,
          finishReason: latestFinishReason,
          latencyMs: finishedAt - startTime,
        },
      };
    }
    const errorMessage = err instanceof Error ? err.message : String(err);
    return {
      messagePatch: {
        content: `[${errorLabel}]: ${errorMessage}`,
        isError: true,
        phase,
        statusCode,
        latencyMs: finishedAt - startTime,
      },
    };
  }
}

export interface UseRoundtableControllerOptions {
  adminKey: string;
  presetModels?: ReadonlyArray<string>;
  onSuccess?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export interface RoundtableController {
  sessions: GroupChatSession[];
  activeSessionId: string;
  activeSession: GroupChatSession;
  activeSynthesizer: GroupAgentMember | undefined;
  activeOrchestrationMode: GroupOrchestrationMode;
  displayItems: GroupedDisplayItem[];
  tokenBreakdown: PlaygroundSessionTokenBreakdown;
  filteredSessions: GroupChatSession[];
  searchSessionQuery: string;
  setSearchSessionQuery: React.Dispatch<React.SetStateAction<string>>;
  effectivePresetModels: string[];
  isStreaming: boolean;
  speakingAgentIds: string[];
  streamingMessageIds: string[];
  speakerQueueState: SpeakerQueueState | null;
  scrollContentVersion: string;
  abortControllerRef: React.MutableRefObject<AbortController | null>;
  runIdRef: React.MutableRefObject<number>;
  activeStreamingSessionIdRef: React.MutableRefObject<string | null>;
  sendMessage: (rawText: string, attachments?: ReadonlyArray<PlaygroundAttachment>) => boolean;
  stop: () => void;
  discussAgain: () => void;
  summarize: () => void;
  singleSpeak: (agentId: string) => void;
  retryBatchMessage: (msgId: string) => Promise<void>;
  regenerateBatchSynthesis: (batchId: string) => Promise<void>;
  selectSession: (sessionId: string) => void;
  createFromTemplate: (templateId?: string) => void;
  deleteSession: (sessionId: string, e?: React.MouseEvent) => void;
  renameSession: (sessionId: string, title: string) => void;
  updateTopic: (topic: string) => void;
  updateMaxAutoRounds: (rounds: number) => void;
  updateMaxTokens: (maxTokens: number) => void;
  toggleMember: (agentId: string) => void;
  moveMember: (agentId: string, direction: 'up' | 'down') => void;
  saveMember: (member: Partial<GroupAgentMember>, editingMemberId?: string | null) => void;
  deleteMember: (agentId: string) => void;
  deleteMessage: (msgId: string) => void;
  exportMarkdown: () => void;
  exportJson: () => void;
  copyMarkdown: () => Promise<void>;
}

export function useRoundtableController(
  options: UseRoundtableControllerOptions
): RoundtableController {
  const { adminKey, presetModels, onSuccess, onError } = options;
  const { t } = useTranslation();

  // Read storage once on mount
  const [initialSessions] = useState<GroupChatSession[]>(() => loadGroupChatSessionsFromStorage());
  const [sessions, setSessions] = useState<GroupChatSession[]>(initialSessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => initialSessions[0]?.id || ''
  );
  const [searchSessionQuery, setSearchSessionQuery] = useState('');

  // Streaming / orchestration state
  const [isStreaming, setIsStreaming] = useState(false);
  const [speakingAgentIds, setSpeakingAgentIds] = useState<string[]>([]);
  const [streamingMessageIds, setStreamingMessageIds] = useState<string[]>([]);
  const [speakerQueueState, setSpeakerQueueState] = useState<SpeakerQueueState | null>(null);

  // Refs for lifecycle-safe streaming (never aborted on mode switch, only stop() or unmount)
  const sessionsRef = useRef<GroupChatSession[]>(sessions);
  sessionsRef.current = sessions;
  const abortControllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef<number>(0);
  const activeStreamingSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      abortControllerRef.current?.abort();
    };
  }, []);

  // Keep activeSessionId valid if sessions array mutates
  useEffect(() => {
    if (!sessions.some((s) => s.id === activeSessionId) && sessions.length > 0) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) || sessions[0];
  }, [sessions, activeSessionId]);

  const activeSynthesizer = useMemo(
    () => resolveSessionSynthesizer(activeSession),
    [activeSession]
  );

  const activeOrchestrationMode = useMemo<GroupOrchestrationMode>(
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

  const tokenBreakdown = useMemo(
    () => calculateGroupSessionTokenBreakdown(activeSession.messages),
    [activeSession.messages]
  );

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

  const scrollContentVersion = useMemo(() => {
    const totalLen = activeSession.messages.reduce(
      (sum, m) => sum + (m.content?.length ?? 0) + (m.thinking?.length ?? 0),
      0
    );
    return `${activeSession.messages.length}:${totalLen}`;
  }, [activeSession.messages]);

  // Safely mutate the active session functionally without clobbering concurrent stream patches
  const mutateActiveSession = useCallback(
    (updater: (current: GroupChatSession) => GroupChatSession | null) => {
      setSessions((prev) => {
        const target = prev.find((s) => s.id === activeSessionId) || prev[0];
        if (!target) return prev;
        const next = updater(target);
        if (!next) return prev;
        const nextList = upsertGroupChatSession(prev, next);
        saveGroupChatSessionsToStorage(nextList);
        return nextList;
      });
    },
    [activeSessionId]
  );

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
        } else if (!abortController.signal.aborted) {
          handoffToFollowUpQueue = buildAuditFollowUpQueue(currentSession.members, {
            maxRounds: totalRounds,
            spokenCount: parallelAgents.length,
            synthesizerAgentId: synthesizerAgent.id,
          });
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

  // Stop discussion (keep runIdRef intact so aborted turns persist partial content;
  // a subsequent run bumps runIdRef and supersedes cleanup cleanly)
  const stop = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    activeStreamingSessionIdRef.current = null;
    setIsStreaming(false);
    setSpeakingAgentIds([]);
    setStreamingMessageIds([]);
    setSpeakerQueueState(null);
  }, []);

  // Send user message and start discussion
  const sendMessage = useCallback(
    (rawText: string, attachments?: ReadonlyArray<PlaygroundAttachment>): boolean => {
      const trimmed = rawText.trim();
      const hasAttachments = Boolean(attachments && attachments.length > 0);
      if ((!trimmed && !hasAttachments) || isStreaming) {
        return false;
      }

      const userTurn: GroupChatMessage = {
        id: `turn_user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        senderType: 'user',
        senderName: t('groupChat.user', '主持人'),
        content: trimmed,
        attachments: hasAttachments ? attachments!.map((att) => ({ ...att })) : undefined,
        timestamp: Date.now(),
      };

      const nextSession: GroupChatSession = {
        ...activeSession,
        messages: [...activeSession.messages, userTurn],
      };
      const nextList = upsertGroupChatSession(sessionsRef.current, nextSession);
      sessionsRef.current = nextList;
      saveGroupChatSessionsToStorage(nextList);
      setSessions(nextList);

      const plan = resolveAuditExecutionPlan(nextSession, {
        mode: 'discussion',
        userText: userTurn.content,
      });

      if (plan.kind === 'parallel_map_reduce') {
        void executeParallelMapReduce(plan, nextSession);
        return true;
      }

      const initialQueue = createInitialSpeakerQueue(nextSession.members, {
        mode: 'discussion',
        userText: userTurn.content,
        maxAutoRounds: nextSession.maxAutoRounds,
        orchestrationMode: nextSession.orchestrationMode,
        synthesizerAgentId: resolveSessionSynthesizer(nextSession)?.id,
      });

      void executeSpeakerQueue(initialQueue, nextSession);
      return true;
    },
    [activeSession, executeParallelMapReduce, executeSpeakerQueue, isStreaming, t]
  );

  // In-place retry for a single specialist message inside a parallel batch
  const retryBatchMessage = useCallback(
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
        cachedTokens: undefined,
        thoughtsTokens: undefined,
        thinkingDurationMs: undefined,
        ttftMs: undefined,
        lastOutputMs: undefined,
        outputChunks: undefined,
        statusCode: undefined,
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
  const regenerateBatchSynthesis = useCallback(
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
  const discussAgain = useCallback(() => {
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
  const summarize = useCallback(() => {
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

  // Single speak triggered on a member
  const singleSpeak = useCallback(
    (agentId: string) => {
      if (isStreaming) return;
      const target = activeSession.members.find((m) => m.id === agentId && m.enabled);
      if (!target) return;

      const initialQueue = createInitialSpeakerQueue(activeSession.members, {
        mode: 'single',
        targetAgentId: target.id,
      });
      void executeSpeakerQueue(initialQueue, activeSession);
    },
    [activeSession, executeSpeakerQueue, isStreaming]
  );

  // Switch session without aborting background streaming
  const selectSession = useCallback((sessionId: string) => {
    setActiveSessionId(sessionId);
  }, []);

  // Create or reuse empty session from template without aborting background streaming
  const createFromTemplate = useCallback(
    (templateId?: string) => {
      const targetTemplateId = templateId || PRESET_GROUP_TEMPLATES[0].id;
      const result = resolveSessionForTemplateSelection(
        sessionsRef.current,
        activeSessionId,
        targetTemplateId
      );
      sessionsRef.current = result.sessions;
      saveGroupChatSessionsToStorage(result.sessions);
      setSessions(result.sessions);
      setActiveSessionId(result.activeSessionId);
    },
    [activeSessionId]
  );

  // Delete session (aborts stream only if deleting the actively streaming session)
  const deleteSession = useCallback((sessionId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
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
    const prev = sessionsRef.current;
    if (prev.length <= 1) {
      const fresh = createGroupChatSessionFromTemplate();
      const nextList = [fresh];
      sessionsRef.current = nextList;
      saveGroupChatSessionsToStorage(nextList);
      setSessions(nextList);
      setActiveSessionId(fresh.id);
      return;
    }
    const filtered = prev.filter((s) => s.id !== sessionId);
    sessionsRef.current = filtered;
    saveGroupChatSessionsToStorage(filtered);
    setSessions(filtered);
    setActiveSessionId((curr) => (curr === sessionId ? filtered[0].id : curr));
  }, []);

  const renameSession = useCallback((sessionId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    setSessions((prev) => {
      const target = prev.find((s) => s.id === sessionId);
      if (!target) return prev;
      const nextList = upsertGroupChatSession(prev, {
        ...target,
        title: trimmed,
        isCustomTitle: true,
      });
      saveGroupChatSessionsToStorage(nextList);
      return nextList;
    });
  }, []);

  const updateTopic = useCallback(
    (topic: string) => {
      mutateActiveSession((curr) => ({ ...curr, topic }));
    },
    [mutateActiveSession]
  );

  const updateMaxAutoRounds = useCallback(
    (rounds: number) => {
      mutateActiveSession((curr) => ({
        ...curr,
        maxAutoRounds: Number.isFinite(rounds) && rounds > 0 ? Math.round(rounds) : 2,
      }));
    },
    [mutateActiveSession]
  );

  const updateMaxTokens = useCallback(
    (maxTokens: number) => {
      mutateActiveSession((curr) => ({
        ...curr,
        maxTokens:
          Number.isFinite(maxTokens) && maxTokens > 0
            ? Math.round(maxTokens)
            : DEFAULT_GROUP_CHAT_MAX_TOKENS,
      }));
    },
    [mutateActiveSession]
  );

  const toggleMember = useCallback(
    (agentId: string) => {
      mutateActiveSession((curr) => ({
        ...curr,
        members: curr.members.map((m) => (m.id === agentId ? { ...m, enabled: !m.enabled } : m)),
      }));
    },
    [mutateActiveSession]
  );

  const moveMember = useCallback(
    (agentId: string, direction: 'up' | 'down') => {
      mutateActiveSession((curr) => {
        const list = [...curr.members];
        const idx = list.findIndex((m) => m.id === agentId);
        if (idx === -1) return null;

        if (direction === 'up' && idx > 0) {
          const prev = list[idx - 1];
          list[idx - 1] = list[idx];
          list[idx] = prev;
        } else if (direction === 'down' && idx < list.length - 1) {
          const next = list[idx + 1];
          list[idx + 1] = list[idx];
          list[idx] = next;
        } else {
          return null;
        }

        return { ...curr, members: list };
      });
    },
    [mutateActiveSession]
  );

  const saveMember = useCallback(
    (member: Partial<GroupAgentMember>, editingMemberId?: string | null) => {
      if (!member.name?.trim()) return;
      mutateActiveSession((curr) => {
        if (editingMemberId && curr.members.some((m) => m.id === editingMemberId)) {
          const nextMembers = curr.members.map((m) =>
            m.id === editingMemberId
              ? ({
                  ...m,
                  ...member,
                  name: member.name!.trim(),
                  roleTitle:
                    typeof member.roleTitle === 'string' ? member.roleTitle.trim() : m.roleTitle,
                  systemPrompt:
                    typeof member.systemPrompt === 'string'
                      ? member.systemPrompt.trim()
                      : m.systemPrompt,
                  thinkingLevel: normalizeThinkingLevel(member.thinkingLevel),
                  searchEnabled: Boolean(member.searchEnabled),
                } as GroupAgentMember)
              : m
          );
          return { ...curr, members: nextMembers };
        }

        const newMember: GroupAgentMember = {
          id: member.id || `agent_${Date.now()}`,
          name: member.name!.trim(),
          roleTitle: member.roleTitle?.trim() || '',
          avatarColor: member.avatarColor || AVATAR_GRADIENT_OPTIONS[0],
          systemPrompt: member.systemPrompt?.trim() || '',
          model: member.model?.trim() || 'gemini-flash-latest',
          isCustomModel: member.isCustomModel,
          thinkingEnabled: Boolean(member.thinkingEnabled),
          thinkingLevel: normalizeThinkingLevel(member.thinkingLevel ?? DEFAULT_THINKING_LEVEL),
          searchEnabled: Boolean(member.searchEnabled),
          temperature: typeof member.temperature === 'number' ? member.temperature : 0.8,
          enabled: true,
        };
        return { ...curr, members: [...curr.members, newMember] };
      });
    },
    [mutateActiveSession]
  );

  const deleteMember = useCallback(
    (agentId: string) => {
      mutateActiveSession((curr) => {
        if (curr.members.length <= 1) return null;
        return { ...curr, members: curr.members.filter((m) => m.id !== agentId) };
      });
    },
    [mutateActiveSession]
  );

  const deleteMessage = useCallback(
    (msgId: string) => {
      mutateActiveSession((curr) => ({
        ...curr,
        messages: curr.messages.filter((m) => m.id !== msgId),
      }));
    },
    [mutateActiveSession]
  );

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

  const exportMarkdown = useCallback(() => {
    if (activeSession.messages.length === 0) return;
    const markdown = formatGroupChatSessionAsMarkdown(activeSession, {
      labels: buildGroupChatExportLabels(),
    });
    const filename = sanitizeExportFilename(activeSession.title, 'roundtable-chat', 'md');
    triggerTextFileDownload(markdown, filename, 'text/markdown;charset=utf-8');
    onSuccess?.(t('chatExport.exportedMarkdownToast', 'Exported Markdown file'));
  }, [activeSession, buildGroupChatExportLabels, onSuccess, t]);

  const exportJson = useCallback(() => {
    if (activeSession.messages.length === 0) return;
    const json = formatGroupChatSessionAsJson(activeSession);
    const filename = sanitizeExportFilename(activeSession.title, 'roundtable-chat', 'json');
    triggerTextFileDownload(json, filename, 'application/json;charset=utf-8');
    onSuccess?.(t('chatExport.exportedJsonToast', 'Exported JSON file'));
  }, [activeSession, onSuccess, t]);

  const copyMarkdown = useCallback(async () => {
    if (activeSession.messages.length === 0) return;
    const markdown = formatGroupChatSessionAsMarkdown(activeSession, {
      labels: buildGroupChatExportLabels(),
    });
    const copied = await copyTextToClipboard(markdown);
    if (copied) {
      onSuccess?.(t('chatExport.copiedMarkdownToast', 'Copied Markdown transcript'));
    } else {
      onError?.(t('chatExport.copyFailedToast', 'Failed to copy to clipboard'));
    }
  }, [activeSession, buildGroupChatExportLabels, onError, onSuccess, t]);

  return {
    sessions,
    activeSessionId,
    activeSession,
    activeSynthesizer,
    activeOrchestrationMode,
    displayItems,
    tokenBreakdown,
    filteredSessions,
    searchSessionQuery,
    setSearchSessionQuery,
    effectivePresetModels,
    isStreaming,
    speakingAgentIds,
    streamingMessageIds,
    speakerQueueState,
    scrollContentVersion,
    abortControllerRef,
    runIdRef,
    activeStreamingSessionIdRef,
    sendMessage,
    stop,
    discussAgain,
    summarize,
    singleSpeak,
    retryBatchMessage,
    regenerateBatchSynthesis,
    selectSession,
    createFromTemplate,
    deleteSession,
    renameSession,
    updateTopic,
    updateMaxAutoRounds,
    updateMaxTokens,
    toggleMember,
    moveMember,
    saveMember,
    deleteMember,
    deleteMessage,
    exportMarkdown,
    exportJson,
    copyMarkdown,
  };
}
