import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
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
import ThinkingBlock from './chat/ThinkingBlock';
import MarkdownContent from './chat/MarkdownContent';
import { CustomSelect } from './CustomSelect';
import {
  GroupAgentMember,
  GroupChatMessage,
  GroupChatSession,
  SpeakerQueueState,
  PRESET_GROUP_TEMPLATES,
  AVATAR_GRADIENT_OPTIONS,
  PLAYGROUND_DEFAULT_MODELS,
  createGroupChatSessionFromTemplate,
  extractMentionedAgentIds,
  parseAgentControlDirectives,
  buildGeminiGroupChatRequest,
  createInitialSpeakerQueue,
  advanceSpeakerQueue,
  loadGroupChatSessionsFromStorage,
  saveGroupChatSessionsToStorage,
  upsertGroupChatSession,
} from '../utils/agentGroupChatHelper';
import { extractSseDataDelta, type GroundingMetadata } from '../utils/playgroundChatHelper';
import {
  isMobileScreenOrDevice,
  getInitialGroupChatDrawers,
  resolveGroupChatDrawerToggle,
  syncMobileVisualViewport,
  resetMobileViewportScrollAndScale,
  syncChatContainerScrollToBottom,
} from '../utils/mobileViewportHelper';

interface GroupChatGroundingSourcesProps {
  metadata: GroundingMetadata;
}

const GroupChatGroundingSources: React.FC<GroupChatGroundingSourcesProps> = ({ metadata }) => {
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

export interface AgentGroupChatViewProps {
  adminKey: string;
  onMobileBack?: () => void;
}

export const AgentGroupChatView: React.FC<AgentGroupChatViewProps> = ({
  adminKey,
  onMobileBack,
}) => {
  const { t } = useTranslation();

  // Sessions state
  const [sessions, setSessions] = useState<GroupChatSession[]>(() =>
    loadGroupChatSessionsFromStorage()
  );
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const list = loadGroupChatSessionsFromStorage();
    return list[0]?.id || '';
  });

  // Layout drawers
  const [isLeftDrawerOpen, setIsLeftDrawerOpen] = useState<boolean>(
    () => getInitialGroupChatDrawers().isLeftDrawerOpen
  );
  const [isRightDrawerOpen, setIsRightDrawerOpen] = useState<boolean>(
    () => getInitialGroupChatDrawers().isRightDrawerOpen
  );
  const [searchSessionQuery, setSearchSessionQuery] = useState('');

  const handleToggleDrawer = (target: 'left' | 'right') => {
    const next = resolveGroupChatDrawerToggle(
      target,
      { isLeftDrawerOpen, isRightDrawerOpen },
      isMobileScreenOrDevice()
    );
    setIsLeftDrawerOpen(next.isLeftDrawerOpen);
    setIsRightDrawerOpen(next.isRightDrawerOpen);
  };

  // Chat interaction state
  const [inputPrompt, setInputPrompt] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [speakingAgentId, setSpeakingAgentId] = useState<string | null>(null);
  const [speakerQueueState, setSpeakerQueueState] = useState<SpeakerQueueState | null>(null);

  // Modals & form state
  const [editingMember, setEditingMember] = useState<GroupAgentMember | null>(null);
  const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
  const [memberFormData, setMemberFormData] = useState<Partial<GroupAgentMember>>({});
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renamingTitle, setRenamingTitle] = useState('');
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  // References
  const abortControllerRef = useRef<AbortController | null>(null);
  const chatContainerRef = useRef<HTMLDivElement | null>(null);
  const promptFocusTimersRef = useRef<number[]>([]);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Active session accessor
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) || sessions[0];
  }, [sessions, activeSessionId]);

  // Keep activeSessionId in sync if sessions change
  useEffect(() => {
    if (!sessions.some((s) => s.id === activeSessionId) && sessions.length > 0) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  // Scroll chat container to bottom
  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      syncMobileVisualViewport(window, document);
    }
    const normalizedBehavior: 'auto' | 'smooth' = behavior === 'smooth' ? 'smooth' : 'auto';
    if (chatContainerRef.current) {
      syncChatContainerScrollToBottom(chatContainerRef.current, normalizedBehavior);
    }
    if (
      normalizedBehavior === 'auto' &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      window.requestAnimationFrame(() => {
        if (chatContainerRef.current) {
          syncChatContainerScrollToBottom(chatContainerRef.current, 'auto');
        }
      });
    }
  }, []);

  // Scroll chat container to bottom during streaming or when new messages are added
  useEffect(() => {
    if (isStreaming || (activeSession?.messages?.length ?? 0) > 0) {
      scrollChatToBottom(isStreaming ? 'auto' : 'smooth');
    }
  }, [activeSession?.messages?.length, isStreaming, speakingAgentId, scrollChatToBottom]);

  // Keep chat stream pinned to bottom when visual viewport shrinks (e.g. mobile keyboard opens)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleViewportResize = () => {
      if ((activeSession?.messages?.length ?? 0) > 0 || isStreaming) {
        scrollChatToBottom('auto');
      }
    };

    window.visualViewport?.addEventListener('resize', handleViewportResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && chatContainerRef.current) {
      resizeObserver = new ResizeObserver(() => {
        if ((activeSession?.messages?.length ?? 0) > 0 || isStreaming) {
          scrollChatToBottom('auto');
        }
      });
      resizeObserver.observe(chatContainerRef.current);
    }

    return () => {
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
      resizeObserver?.disconnect();
    };
  }, [activeSession?.messages?.length, isStreaming, scrollChatToBottom]);

  // Clean up focus timers on unmount
  useEffect(() => {
    return () => {
      promptFocusTimersRef.current.forEach((id) => clearTimeout(id));
      promptFocusTimersRef.current = [];
    };
  }, []);

  // Handle prompt input focus to smoothly scroll chat along with software keyboard slide-up
  const handlePromptFocus = () => {
    scrollChatToBottom('auto');
    promptFocusTimersRef.current.forEach((id) => clearTimeout(id));
    promptFocusTimersRef.current = [
      window.setTimeout(() => scrollChatToBottom('auto'), 60),
      window.setTimeout(() => scrollChatToBottom('auto'), 180),
      window.setTimeout(() => scrollChatToBottom('auto'), 320),
    ];
  };

  // Handle prompt input blur to reset scale/viewport and clamp chat scroll as software keyboard slides down
  const handlePromptBlur = () => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      resetMobileViewportScrollAndScale(window, document);
    }
    scrollChatToBottom('auto');
    promptFocusTimersRef.current.forEach((id) => clearTimeout(id));
    promptFocusTimersRef.current = [
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        scrollChatToBottom('auto');
      }, 60),
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        scrollChatToBottom('auto');
      }, 180),
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        scrollChatToBottom('auto');
      }, 320),
      window.setTimeout(() => {
        resetMobileViewportScrollAndScale(window, document);
        scrollChatToBottom('auto');
      }, 480),
    ];
  };

  // Save sessions helper
  const updateSession = (updated: GroupChatSession) => {
    const updatedList = upsertGroupChatSession(sessions, updated);
    setSessions(updatedList);
    saveGroupChatSessionsToStorage(updatedList);
  };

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

  // Create new session from template
  const handleCreateFromTemplate = (templateId: string) => {
    if (isStreaming) {
      handleStopDiscussion();
    }
    const newSession = createGroupChatSessionFromTemplate(templateId);
    const updated = [newSession, ...sessions];
    setSessions(updated);
    saveGroupChatSessionsToStorage(updated);
    setActiveSessionId(newSession.id);
    if (isMobileScreenOrDevice()) {
      setIsLeftDrawerOpen(false);
    }
  };

  // Delete session
  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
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
    setSpeakingAgentId(null);
    setSpeakerQueueState(null);
  };

  // Execute speaker turns sequentially through the queue state machine
  const executeSpeakerQueue = async (
    initialQueue: SpeakerQueueState,
    sessionState: GroupChatSession,
    isSummaryMode = false
  ) => {
    setIsStreaming(true);
    setSpeakerQueueState(initialQueue);

    let currentQueueState = { ...initialQueue };
    let currentSession = { ...sessionState };

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    try {
      while (currentQueueState.queue.length > 0 && !abortController.signal.aborted) {
        const currentAgentId = currentQueueState.queue[0];
        const currentAgent = currentSession.members.find(
          (m) => m.id === currentAgentId && m.enabled
        );

        if (!currentAgent) {
          // If agent is invalid or disabled, skip
          currentQueueState = advanceSpeakerQueue(currentQueueState, currentSession.members, {});
          setSpeakerQueueState(currentQueueState);
          continue;
        }

        setSpeakingAgentId(currentAgent.id);

        // Build empty placeholder message for current speaker
        const agentTurnId = `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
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
          timestamp: Date.now(),
        };

        currentSession = {
          ...currentSession,
          messages: [...currentSession.messages, initialTurn],
        };
        updateSession(currentSession);

        // Prepare request
        const reqSpec = buildGeminiGroupChatRequest(currentSession, currentAgent, {
          adminKey,
          isSummary: isSummaryMode || currentQueueState.mode === 'summary',
        });

        const startTime = Date.now();
        let accumulatedText = '';
        let accumulatedThinking = '';
        let latestGroundingMetadata: GroundingMetadata | undefined;
        let totalInputTokens: number | undefined;
        let totalOutputTokens: number | undefined;
        let sseBuffer = '';

        try {
          const res = await fetch(reqSpec.url, {
            method: reqSpec.method,
            headers: reqSpec.headers,
            body: JSON.stringify(reqSpec.body),
            signal: abortController.signal,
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

          while (true) {
            if (abortController.signal.aborted) break;
            const { done, value } = await reader.read();
            if (done || abortController.signal.aborted) break;

            const chunk = decoder.decode(value, { stream: true });
            sseBuffer += chunk;

            const lines = sseBuffer.split(/\r?\n/);
            sseBuffer = lines.pop() ?? '';

            let updated = false;
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith(':')) continue;

              const delta = extractSseDataDelta(trimmed, 'gemini');
              if (delta.textDelta) {
                accumulatedText += delta.textDelta;
                updated = true;
              }
              if (delta.thinkingDelta) {
                accumulatedThinking += delta.thinkingDelta;
                updated = true;
              }
              if (delta.groundingMetadata) {
                latestGroundingMetadata = delta.groundingMetadata;
                updated = true;
              }
              if (delta.inputTokens !== undefined) {
                totalInputTokens = delta.inputTokens;
                updated = true;
              }
              if (delta.outputTokens !== undefined) {
                totalOutputTokens = delta.outputTokens;
                updated = true;
              }
            }

            if (updated && !abortController.signal.aborted) {
              currentSession = {
                ...currentSession,
                messages: currentSession.messages.map((m) =>
                  m.id === agentTurnId
                    ? {
                        ...m,
                        content: accumulatedText,
                        thinking: accumulatedThinking || undefined,
                        groundingMetadata: latestGroundingMetadata,
                        inputTokens: totalInputTokens,
                        outputTokens: totalOutputTokens,
                        latencyMs: Date.now() - startTime,
                      }
                    : m
                ),
              };
              updateSession(currentSession);
            }
          }

          // Process remaining sseBuffer
          if (sseBuffer.trim() && !abortController.signal.aborted) {
            const delta = extractSseDataDelta(sseBuffer.trim(), 'gemini');
            if (delta.textDelta) accumulatedText += delta.textDelta;
            if (delta.thinkingDelta) accumulatedThinking += delta.thinkingDelta;
            if (delta.groundingMetadata) latestGroundingMetadata = delta.groundingMetadata;
            if (delta.inputTokens !== undefined) totalInputTokens = delta.inputTokens;
            if (delta.outputTokens !== undefined) totalOutputTokens = delta.outputTokens;
          }

          // Parse control directives from output
          const parsed = parseAgentControlDirectives(
            accumulatedText,
            currentSession.members,
            currentAgent.id
          );

          // Finalize agent turn
          currentSession = {
            ...currentSession,
            messages: currentSession.messages.map((m) =>
              m.id === agentTurnId
                ? {
                    ...m,
                    content: parsed.cleanContent,
                    thinking: accumulatedThinking || undefined,
                    groundingMetadata: latestGroundingMetadata,
                    nextAgentMention: parsed.nextAgentName,
                    reachedConsensus: parsed.reachedConsensus,
                    inputTokens: totalInputTokens,
                    outputTokens: totalOutputTokens,
                    latencyMs: Date.now() - startTime,
                  }
                : m
            ),
          };
          updateSession(currentSession);

          // Advance queue state machine
          currentQueueState = advanceSpeakerQueue(
            currentQueueState,
            currentSession.members,
            parsed
          );
          setSpeakerQueueState(currentQueueState);
        } catch (turnErr: unknown) {
          if (abortController.signal.aborted) {
            break;
          }
          const errorMessage = turnErr instanceof Error ? turnErr.message : String(turnErr);

          currentSession = {
            ...currentSession,
            messages: currentSession.messages.map((m) =>
              m.id === agentTurnId
                ? {
                    ...m,
                    content: `[${t('common.error', 'Error')}]: ${errorMessage}`,
                    isError: true,
                    latencyMs: Date.now() - startTime,
                  }
                : m
            ),
          };
          updateSession(currentSession);

          // Advance queue on error
          currentQueueState = advanceSpeakerQueue(currentQueueState, currentSession.members, {});
          setSpeakerQueueState(currentQueueState);
        }
      }
    } finally {
      setIsStreaming(false);
      setSpeakingAgentId(null);
      setSpeakerQueueState(null);
      abortControllerRef.current = null;
    }
  };

  // Send user message and start discussion
  const handleSendMessage = () => {
    if (!inputPrompt.trim() || isStreaming) return;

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

    const initialQueue = createInitialSpeakerQueue(nextSession.members, {
      mode: 'discussion',
      userText: userTurn.content,
      maxAutoRounds: nextSession.maxAutoRounds,
    });

    void executeSpeakerQueue(initialQueue, nextSession);
  };

  // Quick Action: Another round of discussion
  const handleDiscussAgain = () => {
    if (isStreaming) return;
    const initialQueue = createInitialSpeakerQueue(activeSession.members, {
      mode: 'discussion',
      maxAutoRounds: 1,
    });
    void executeSpeakerQueue(initialQueue, activeSession);
  };

  // Quick Action: Summarize roundtable
  const handleSummarizeRoundtable = () => {
    if (isStreaming) return;
    const enabledMembers = activeSession.members.filter((m) => m.enabled);
    if (enabledMembers.length === 0) return;

    const target = enabledMembers[0];
    const initialQueue = createInitialSpeakerQueue(activeSession.members, {
      mode: 'summary',
      targetAgentId: target.id,
    });
    void executeSpeakerQueue(initialQueue, activeSession, true);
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
  const handleCopyMessage = (msgId: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedMessageId(msgId);
    setTimeout(() => setCopiedMessageId(null), 2000);
  };

  // Delete message turn
  const handleDeleteMessage = (msgId: string) => {
    const nextMessages = activeSession.messages.filter((m) => m.id !== msgId);
    updateSession({
      ...activeSession,
      messages: nextMessages,
    });
  };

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
    setMemberFormData({ ...member });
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

  // Model options for select
  const modelOptions = useMemo(() => {
    return PLAYGROUND_DEFAULT_MODELS.map((m) => ({
      value: m,
      label: m,
    }));
  }, []);

  const roundsOptions = [
    { value: '1', label: t('groupChat.roundsUnit', '1 轮', { n: 1 }) },
    { value: '2', label: t('groupChat.roundsUnit', '2 轮', { n: 2 }) },
    { value: '3', label: t('groupChat.roundsUnit', '3 轮', { n: 3 }) },
    { value: '4', label: t('groupChat.roundsUnit', '4 轮', { n: 4 }) },
  ];

  return (
    <div className="relative flex-1 flex w-full h-full min-h-0 bg-[var(--bg-canvas)] overflow-hidden">
      {/* ========================================================================= */}
      {/* 1. Left Drawer: Sessions & Templates                                      */}
      {/* ========================================================================= */}
      {isLeftDrawerOpen && (
        <>
          <div
            className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-20 md:hidden"
            onClick={() => setIsLeftDrawerOpen(false)}
          />
          <div className="fixed left-0 top-12 bottom-0 z-30 w-72 max-w-[85vw] shadow-2xl md:static md:w-64 lg:w-72 md:shadow-none md:z-auto shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] flex flex-col overflow-hidden h-full">
            {/* Drawer Header */}
            <div className="p-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-indigo-500/10 text-indigo-400 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {t('groupChat.title', 'Agent 圆桌')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsLeftDrawerOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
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
                    className="w-full flex items-center space-x-2.5 px-2.5 py-1.5 rounded-xl text-left bg-[var(--bg-surface)] hover:bg-indigo-500/5 border border-[var(--border-subtle)] hover:border-indigo-500/30 transition-all group"
                  >
                    <div className="w-6 h-6 rounded-lg bg-indigo-500/10 text-indigo-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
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
                    <Plus className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                  </button>
                ))}
              </div>
            </div>

            {/* Search Input */}
            <div className="px-3 pt-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchSessionQuery}
                  onChange={(e) => setSearchSessionQuery(e.target.value)}
                  placeholder={t('groupChat.searchSessions', '搜索圆桌会话...')}
                  className="w-full pl-8 pr-3 py-1.5 text-base md:text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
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
                        ? 'bg-indigo-500/15 text-indigo-400 font-medium border border-indigo-500/30 shadow-xs'
                        : 'text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/5 border border-transparent'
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
                          className="w-full bg-[var(--bg-surface)] border border-indigo-500 rounded px-1.5 py-0.5 text-base md:text-xs text-[var(--text-primary)]"
                        />
                      ) : (
                        <div className="truncate min-w-0">
                          <div className="truncate">{s.title}</div>
                          <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate mt-0.5">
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
                          className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 text-slate-400 hover:text-[var(--text-primary)]"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteSession(s.id, e)}
                          className="p-1 rounded hover:bg-rose-500/10 text-slate-400 hover:text-rose-500"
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
        {/* Top Header Bar */}
        <div className="h-12 sm:h-14 px-2.5 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between shrink-0 z-10 gap-2">
          <div className="flex items-center space-x-2.5 min-w-0">
            <button
              type="button"
              onClick={() => handleToggleDrawer('left')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors shrink-0"
              title={t('groupChat.sessions', '会话列表')}
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {activeSession.title}
                </span>
                <span className="hidden sm:inline-flex text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 font-medium shrink-0">
                  {activeSession.members.filter((m) => m.enabled).length} 位专家在席
                </span>
              </div>
            </div>
          </div>

          {/* Active Members Avatar Stack & Live Status Indicator */}
          <div className="flex items-center space-x-2 sm:space-x-3 shrink-0">
            {isStreaming && speakingAgentId ? (
              <div className="flex items-center space-x-1.5 px-2 sm:px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 text-[11px] sm:text-xs animate-pulse max-w-[150px] sm:max-w-none truncate">
                <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
                <span className="truncate">
                  {t('groupChat.speakingStatus', '🎙️ 正在发言...', {
                    name: activeSession.members.find((m) => m.id === speakingAgentId)?.name || '',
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
                    className={`w-6 h-6 rounded-full bg-gradient-to-br ${m.avatarColor} ring-2 ring-[var(--bg-surface)] flex items-center justify-center text-[10px] font-bold text-white shadow-xs`}
                  >
                    {m.name.slice(0, 1)}
                  </div>
                ))}
              {activeSession.members.filter((m) => m.enabled).length > 5 && (
                <div className="w-6 h-6 rounded-full bg-slate-700 ring-2 ring-[var(--bg-surface)] flex items-center justify-center text-[9px] font-bold text-white">
                  +{activeSession.members.filter((m) => m.enabled).length - 5}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleToggleDrawer('right')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors shrink-0 flex items-center space-x-1"
              title={t('groupChat.rosterTitle', '在席成员阵容')}
            >
              <Users className="w-4 h-4" />
              <span className="text-[10px] font-semibold px-1 py-0.2 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                {activeSession.members.filter((m) => m.enabled).length}
              </span>
            </button>
          </div>
        </div>

        {/* Message Canvas */}
        <div ref={chatContainerRef} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 min-w-0">
          {activeSession.messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full min-h-[300px] text-center max-w-md mx-auto space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center shadow-inner">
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
                  className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-indigo-500/5 border border-[var(--border-subtle)] hover:border-indigo-500/30 text-xs font-medium text-[var(--text-primary)] transition-all shadow-xs"
                >
                  {t('groupChat.quickDiscussAgain', '🔄 再讨论一轮')}
                </button>
                <button
                  type="button"
                  onClick={handleSummarizeRoundtable}
                  className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-indigo-500/5 border border-[var(--border-subtle)] hover:border-indigo-500/30 text-xs font-medium text-[var(--text-primary)] transition-all shadow-xs"
                >
                  {t('groupChat.quickSummarize', '📝 总结圆桌纪要')}
                </button>
              </div>
            </div>
          ) : (
            activeSession.messages.map((msg) => {
              const isUser = msg.senderType === 'user';

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end group">
                    <div className="max-w-[85%] sm:max-w-[70%] space-y-1">
                      <div className="flex items-center justify-end space-x-2 text-[10px] text-slate-400 pr-1">
                        <span className="font-semibold text-indigo-400">{msg.senderName}</span>
                        <span>{new Date(msg.timestamp).toLocaleTimeString()}</span>
                      </div>
                      <div className="relative p-3.5 rounded-2xl bg-indigo-600 text-white text-xs leading-relaxed shadow-sm break-words">
                        {msg.content}
                      </div>
                      <div className="flex justify-end opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity pr-1 space-x-1">
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg.id, msg.content)}
                          className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)]"
                          title={t('common.copy', 'Copy')}
                        >
                          {copiedMessageId === msg.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteMessage(msg.id)}
                          className="p-1 rounded text-slate-400 hover:text-rose-400"
                          title={t('common.delete', 'Delete')}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              // Agent message card
              return (
                <div key={msg.id} className="flex space-x-3 group max-w-full min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl bg-gradient-to-br ${
                      msg.avatarColor || 'from-indigo-500 to-purple-600'
                    } flex items-center justify-center text-xs font-bold text-white shrink-0 shadow-sm mt-1`}
                  >
                    {msg.senderName.slice(0, 1)}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5 max-w-[90%] sm:max-w-[85%]">
                    {/* Header line: name, role, model, latency, tokens */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {msg.senderName}
                      </span>
                      {msg.senderRole && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded-md bg-black/5 dark:bg-white/5 text-[var(--text-secondary)]">
                          {msg.senderRole}
                        </span>
                      )}
                      {msg.model && (
                        <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                          {msg.model}
                        </span>
                      )}
                      {msg.isSummary && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-500/10 text-purple-400 border border-purple-500/20 font-medium">
                          {t('groupChat.summaryBadge', '📝 总结')}
                        </span>
                      )}
                      {(msg.searchEnabled || msg.groundingMetadata) && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.2 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20 font-medium">
                          <Globe className="w-2.5 h-2.5" />
                          <span>{t('groupChat.webSearchBadge', '联网搜索')}</span>
                        </span>
                      )}
                      {msg.latencyMs !== undefined && (
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">
                          {msg.latencyMs}ms
                        </span>
                      )}
                    </div>

                    {/* Card Body */}
                    <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs space-y-2 min-w-0 break-words">
                      {msg.thinking && <ThinkingBlock thinking={msg.thinking} />}
                      <MarkdownContent content={msg.content} />
                      {msg.groundingMetadata && (
                        <GroupChatGroundingSources metadata={msg.groundingMetadata} />
                      )}

                      {/* Directive Indicators */}
                      {(msg.nextAgentMention || msg.reachedConsensus) && (
                        <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap gap-2 text-xs">
                          {msg.nextAgentMention && (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-[11px] font-medium">
                              <span>
                                {t('groupChat.nextBadge', '🎯 点名邀请 @{name} 发言', {
                                  name: msg.nextAgentMention,
                                })}
                              </span>
                            </span>
                          )}
                          {msg.reachedConsensus && (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[11px] font-medium">
                              <span>{t('groupChat.consensusBadge', '✅ 达成共识')}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Action Bar */}
                    <div className="flex items-center space-x-2 text-[10px] text-slate-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity pl-1">
                      {msg.inputTokens !== undefined && msg.outputTokens !== undefined && (
                        <span>
                          {t('groupChat.tokensInfo', '{inTokens} 输入 / {outTokens} 输出 tokens', {
                            inTokens: msg.inputTokens,
                            outTokens: msg.outputTokens,
                          })}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.content)}
                        className="p-1 rounded hover:text-[var(--text-primary)]"
                        title={t('common.copy', 'Copy')}
                      >
                        {copiedMessageId === msg.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                      {msg.agentId && (
                        <button
                          type="button"
                          onClick={() => handleSingleSpeak(msg.agentId!)}
                          className="p-1 rounded hover:text-indigo-400"
                          title={t('groupChat.retryTurn', '重新发言')}
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(msg.id)}
                        className="p-1 rounded hover:text-rose-400"
                        title={t('common.delete', 'Delete')}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Bottom Control Bar */}
        <div className="p-2.5 sm:p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-2 shrink-0 composer-safe-bottom">
          {/* Quick Actions & Mentions Bar */}
          <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1 text-xs">
            <div className="flex items-center space-x-1.5 shrink-0">
              <button
                type="button"
                disabled={isStreaming}
                onClick={handleDiscussAgain}
                className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-sub)] hover:bg-black/5 dark:hover:bg-white/5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors text-xs font-medium shrink-0"
              >
                {t('groupChat.quickDiscussAgain', '🔄 再讨论一轮')}
              </button>
              <button
                type="button"
                disabled={isStreaming}
                onClick={handleSummarizeRoundtable}
                className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-sub)] hover:bg-black/5 dark:hover:bg-white/5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors text-xs font-medium shrink-0"
              >
                {t('groupChat.quickSummarize', '📝 总结圆桌纪要')}
              </button>
            </div>

            {/* Quick Mention Pills */}
            <div className="flex items-center space-x-1 shrink-0 overflow-x-auto">
              <span className="text-[10px] text-slate-400 shrink-0">@:</span>
              {activeSession.members
                .filter((m) => m.enabled)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleQuickMention(m.name)}
                    className="px-2 py-0.5 rounded-full bg-[var(--bg-surface-sub)] hover:bg-indigo-500/10 border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:text-indigo-400 transition-colors shrink-0"
                  >
                    @{m.name}
                  </button>
                ))}
            </div>
          </div>

          {/* Input Box & Action Buttons */}
          <div className="flex items-end space-x-2">
            <textarea
              ref={inputRef}
              rows={2}
              value={inputPrompt}
              onChange={(e) => setInputPrompt(e.target.value)}
              onFocus={handlePromptFocus}
              onBlur={handlePromptBlur}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              placeholder={t(
                'groupChat.inputPlaceholder',
                '发表主持观点或提出新议题... (Enter 发送，Shift+Enter 换行，支持 @成员名)'
              )}
              className="flex-1 p-2.5 text-base md:text-xs bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none min-h-[56px] max-h-32"
            />

            {isStreaming ? (
              <button
                type="button"
                onClick={handleStopDiscussion}
                className="h-[56px] px-4 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center justify-center space-x-1.5 shadow-sm transition-colors shrink-0"
              >
                <Square className="w-4 h-4 fill-white" />
                <span>{t('groupChat.stopDiscussion', '停止讨论')}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!inputPrompt.trim()}
                onClick={handleSendMessage}
                className="h-[56px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center justify-center space-x-1.5 shadow-sm disabled:opacity-40 transition-colors shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>{t('common.send', '发送')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. Right Drawer: Topic & Member Roster Management                         */}
      {/* ========================================================================= */}
      {isRightDrawerOpen && (
        <>
          <div
            className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-20 md:hidden"
            onClick={() => setIsRightDrawerOpen(false)}
          />
          <div className="fixed right-0 top-12 bottom-0 z-30 w-76 max-w-[88vw] shadow-2xl md:static md:w-72 lg:w-80 md:shadow-none md:z-auto shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] flex flex-col overflow-hidden h-full">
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
                className="p-1 rounded-lg text-slate-400 hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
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
                  className="w-full p-2.5 text-base md:text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                />
              </div>

              {/* Auto Rounds Selector */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-[var(--text-primary)]">
                  {t('groupChat.maxAutoRounds', '单次最大自动讨论轮数')}
                </label>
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

              {/* Member Roster List */}
              <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                    {t('groupChat.rosterTitle', '在席成员阵容')} ({activeSession.members.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenAddMember}
                    className="flex items-center space-x-1 text-[11px] font-medium text-indigo-400 hover:text-indigo-300"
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
                            : 'bg-black/[0.02] dark:bg-white/[0.02] border-dashed border-[var(--border-subtle)] opacity-60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center space-x-2.5 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-xl bg-gradient-to-br ${m.avatarColor} flex items-center justify-center text-xs font-bold text-white shrink-0 shadow-sm`}
                            >
                              {m.name.slice(0, 1)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center space-x-1.5">
                                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                  {m.name}
                                </span>
                                {m.thinkingEnabled && (
                                  <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                                )}
                                {m.searchEnabled && (
                                  <Globe className="w-3 h-3 text-blue-400 shrink-0" />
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
                              m.enabled
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                : 'bg-slate-500/10 text-slate-400 border-slate-500/20'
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
                            className="text-indigo-400 hover:text-indigo-300 disabled:opacity-40 font-medium"
                          >
                            {t('groupChat.speakSingle', '让 TA 单独发言')}
                          </button>

                          <div className="flex items-center space-x-1">
                            <button
                              type="button"
                              disabled={isFirst}
                              onClick={() => handleMoveMember(m.id, 'up')}
                              className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] disabled:opacity-20"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={isLast}
                              onClick={() => handleMoveMember(m.id, 'down')}
                              className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)] disabled:opacity-20"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditMember(m)}
                              className="p-1 rounded text-slate-400 hover:text-[var(--text-primary)]"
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
      {(editingMember || isAddMemberOpen) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div
            className="w-full max-w-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {editingMember
                  ? t('groupChat.editMember', '编辑成员')
                  : t('groupChat.addMember', '新增成员')}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingMember(null);
                  setIsAddMemberOpen(false);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Name & Role */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-medium text-[var(--text-primary)]">
                    {t('groupChat.memberName', '成员名称')} *
                  </label>
                  <input
                    type="text"
                    value={memberFormData.name || ''}
                    onChange={(e) => setMemberFormData({ ...memberFormData, name: e.target.value })}
                    placeholder="如 首席架构师"
                    className="w-full p-2 text-base md:text-xs bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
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
                    className="w-full p-2 text-base md:text-xs bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Avatar Color Picker */}
              <div className="space-y-1.5">
                <label className="font-medium text-[var(--text-primary)]">
                  {t('groupChat.avatarColor', '头像渐变配色')}
                </label>
                <div className="flex flex-wrap gap-2">
                  {AVATAR_GRADIENT_OPTIONS.map((grad) => (
                    <button
                      key={grad}
                      type="button"
                      onClick={() => setMemberFormData({ ...memberFormData, avatarColor: grad })}
                      className={`w-7 h-7 rounded-full bg-gradient-to-br ${grad} transition-transform ${
                        memberFormData.avatarColor === grad
                          ? 'ring-2 ring-indigo-500 scale-110 shadow-sm'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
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

                <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)]">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      {t('groupChat.thinkingEnabled', '思维链 (Thinking)')}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      开启后调用高思维预算输出深度推理过程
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
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                  />
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)]">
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
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Temperature Slider */}
              <div className="space-y-1">
                <div className="flex justify-between">
                  <label className="font-medium text-[var(--text-primary)]">
                    {t('groupChat.temperature', '采样温度')}
                  </label>
                  <span className="font-mono text-slate-400">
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
                  className="w-full accent-indigo-500 cursor-pointer"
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
                  className="w-full p-2.5 text-base md:text-xs bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] flex items-center justify-between">
              {editingMember ? (
                <button
                  type="button"
                  onClick={() => handleDeleteMember(editingMember.id)}
                  className="text-rose-500 hover:text-rose-400 text-xs font-medium"
                >
                  {t('groupChat.deleteMember', '移除成员')}
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingMember(null);
                    setIsAddMemberOpen(false);
                  }}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {t('groupChat.cancel', '取消')}
                </button>
                <button
                  type="button"
                  disabled={!memberFormData.name?.trim()}
                  onClick={handleSaveMember}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-40"
                >
                  {t('groupChat.save', '保存')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AgentGroupChatView;
