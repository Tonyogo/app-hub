import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  Globe,
  Copy,
  Check,
  RotateCcw,
  Trash2,
  Columns2,
  PanelTop,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { resolveTintedTone } from '../../theme/toneHelpers';
import {
  extractAuditPreviewLine,
  groupChatMessageToStatsTurn,
  type GroupChatMessage,
} from '../../utils/agentGroupChatHelper';
import ThinkingBlock from './ThinkingBlock';
import MarkdownContent from './MarkdownContent';
import { GroundingSourcesBlock } from './GroundingSourcesBlock';
import { PlaygroundRunStatsPill } from './PlaygroundRunStatsPill';

export interface ParallelAuditGroupCardProps {
  batchId: string;
  messages: GroupChatMessage[];
  speakingAgentIds: string[];
  streamingMessageIds?: string[];
  isStreaming: boolean;
  copiedMessageId: string | null;
  hasSubsequentVerdict: boolean;
  onCopy: (msgId: string, content: string) => void;
  onRetryMessage: (msgId: string) => void;
  onDelete: (msgId: string) => void;
  onRegenerateSynthesis: () => void;
}

export const ParallelAuditGroupCard: React.FC<ParallelAuditGroupCardProps> = React.memo(
  ({
    batchId,
    messages,
    speakingAgentIds,
    streamingMessageIds,
    isStreaming,
    copiedMessageId,
    hasSubsequentVerdict,
    onCopy,
    onRetryMessage,
    onDelete,
    onRegenerateSynthesis,
  }) => {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [activeTabId, setActiveTabId] = useState<string>(() => messages[0]?.id || '');
    const [layoutPreference, setLayoutPreference] = useState<'auto' | 'grid' | 'tabs'>('auto');
    const [isWideCanvas, setIsWideCanvas] = useState<boolean>(false);
    const [hasRetried, setHasRetried] = useState<boolean>(false);

    const cardRootRef = useRef<HTMLDivElement | null>(null);
    const autoExpandedErrorRef = useRef<boolean>(false);

    // Measure card width via ResizeObserver so narrow desktop side-by-side drawered canvases stay in Tabs mode
    useEffect(() => {
      const el = cardRootRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;

      const updateWidth = (width: number) => {
        setIsWideCanvas(width >= 760);
      };

      updateWidth(el.getBoundingClientRect().width);

      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          updateWidth(entry.contentRect.width);
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    // Keep activeTabId valid if messages change
    useEffect(() => {
      if (messages.length > 0 && !messages.some((m) => m.id === activeTabId)) {
        setActiveTabId(messages[0].id);
      }
    }, [messages, activeTabId]);

    const isMessageStreaming = (msg: GroupChatMessage): boolean => {
      if (!isStreaming) return false;
      if (streamingMessageIds) {
        return streamingMessageIds.includes(msg.id);
      }
      return Boolean(msg.agentId && speakingAgentIds.includes(msg.agentId));
    };

    const anyMemberStreaming = useMemo(
      () =>
        Boolean(
          isStreaming &&
          messages.some((m) =>
            streamingMessageIds
              ? streamingMessageIds.includes(m.id)
              : Boolean(m.agentId && speakingAgentIds.includes(m.agentId))
          )
        ),
      [isStreaming, messages, speakingAgentIds, streamingMessageIds]
    );

    // Auto-expand once if every parallel specialist failed so errors & retry buttons are immediately actionable
    useEffect(() => {
      const allFailed = messages.length > 0 && messages.every((m) => m.isError);
      if (!anyMemberStreaming && allFailed && !autoExpandedErrorRef.current) {
        autoExpandedErrorRef.current = true;
        setExpanded(true);
      } else if (!allFailed) {
        autoExpandedErrorRef.current = false;
      }
    }, [anyMemberStreaming, messages]);

    const failedCount = messages.filter((m) => m.isError).length;
    const completedMessages = messages.filter(
      (m) =>
        !m.isError &&
        !isMessageStreaming(m) &&
        (Boolean(m.content.trim()) || typeof m.latencyMs === 'number')
    );
    const okCount = completedMessages.length;
    const settledCount = okCount + failedCount;

    const maxLatencyMs = messages.reduce(
      (max, m) => (typeof m.latencyMs === 'number' && m.latencyMs > max ? m.latencyMs : max),
      0
    );
    const maxLatencySec = (maxLatencyMs / 1000).toFixed(1);

    const effectiveLayout = isWideCanvas && layoutPreference !== 'tabs' ? 'grid' : 'tabs';

    const livePreviewText = useMemo(() => {
      if (anyMemberStreaming) {
        let activeStreamingCount = 0;
        for (let idx = messages.length - 1; idx >= 0; idx--) {
          const msg = messages[idx];
          const msgActive = streamingMessageIds
            ? streamingMessageIds.includes(msg.id)
            : Boolean(msg.agentId && speakingAgentIds.includes(msg.agentId));
          if (!msgActive) continue;
          activeStreamingCount++;
          const preview = extractAuditPreviewLine(msg.content, msg.thinking);
          if (preview) {
            return `${msg.senderName} — ${preview}`;
          }
        }
        return t('groupChat.parallelSpeakingStatus', '🎙️ {count} 位专家并行盲审中...', {
          count: activeStreamingCount || messages.length,
        });
      }

      if (failedCount > 0 && okCount === 0) {
        return (
          messages.find((m) => m.isError)?.content || t('groupChat.parallelStatusFailed', '失败')
        );
      }

      return t('groupChat.parallelExpandHint', '点击展开查看 {count} 位专家独立分析与来源', {
        count: messages.length,
      });
    }, [
      anyMemberStreaming,
      failedCount,
      messages,
      okCount,
      speakingAgentIds,
      streamingMessageIds,
      t,
    ]);

    const handleTriggerRetry = (msgId: string) => {
      setHasRetried(true);
      onRetryMessage(msgId);
    };

    const renderSpecialistPanel = (msg: GroupChatMessage, inGrid: boolean) => {
      const isMsgStreaming = isMessageStreaming(msg);
      const isCopied = copiedMessageId === msg.id;

      return (
        <div
          key={msg.id}
          className={`flex flex-col min-w-0 ${
            inGrid
              ? 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 max-h-[420px]'
              : 'p-3.5 sm:p-4 bg-[var(--bg-surface)]'
          }`}
        >
          {/* Specialist Sub-Header */}
          <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[var(--border-subtle)] shrink-0">
            <div className="flex items-center space-x-2 min-w-0">
              <div
                className={`w-6 h-6 rounded-lg ${
                  resolveTintedTone(msg.avatarColor || 'from-blue-500 to-cyan-600').container
                } flex items-center justify-center text-[10px] font-bold shrink-0`}
              >
                {msg.senderName.slice(0, 1)}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {msg.senderName}
                  </span>
                  {msg.model && (
                    <span className="text-[9px] font-mono px-1 py-0.5 rounded ui-badge-accent shrink-0 leading-none">
                      {msg.model}
                    </span>
                  )}
                  {(msg.searchEnabled || msg.groundingMetadata) && (
                    <Globe className="w-3 h-3 text-sky-700 dark:text-sky-400 shrink-0" />
                  )}
                </div>
                {msg.senderRole && (
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    {msg.senderRole}
                  </div>
                )}
              </div>
            </div>

            {typeof msg.latencyMs === 'number' && !isMsgStreaming && (
              <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
                {(msg.latencyMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>

          {/* Scrollable Specialist Body */}
          <div
            className={`space-y-2 min-w-0 break-words text-[15px] md:text-xs leading-relaxed ${
              inGrid ? 'flex-1 overflow-y-auto pr-1' : ''
            }`}
          >
            {msg.thinking && (
              <ThinkingBlock
                variant="studio"
                thinking={msg.thinking}
                isStreaming={isMsgStreaming}
                durationMs={msg.thinkingDurationMs}
                tokens={msg.thoughtsTokens}
              />
            )}

            {msg.isError ? (
              <div className="p-3 rounded-xl ui-badge-danger text-xs space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-all">{msg.content}</span>
                </div>
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => handleTriggerRetry(msg.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg ui-badge-danger hover:opacity-90 text-[11px] font-medium disabled:opacity-40 transition-opacity cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t('groupChat.retryTurn', '重新发言')}</span>
                </button>
              </div>
            ) : msg.content ? (
              <MarkdownContent content={msg.content} isStreaming={isMsgStreaming} />
            ) : isMsgStreaming && !msg.thinking ? (
              <div className="chat-typing-dots text-[var(--accent-text)] py-2">
                <span />
                <span />
                <span />
              </div>
            ) : null}

            {msg.groundingMetadata && <GroundingSourcesBlock metadata={msg.groundingMetadata} />}

            {!isMsgStreaming && msg.finishReason && msg.finishReason !== 'STOP' && !msg.isError && (
              <div
                data-testid="groupchat-truncated-badge"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg ui-badge-warning text-[11px] font-medium"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {msg.finishReason === 'MAX_TOKENS'
                    ? t(
                        'groupChat.truncatedMaxTokens',
                        '输出达到最大长度上限 (MAX_TOKENS)，内容可能未说完，可在右侧调高最大输出长度后重试。'
                      )
                    : t('groupChat.interruptedReason', '生成中断: {reason}', {
                        reason: msg.finishReason,
                      })}
                </span>
              </div>
            )}
          </div>

          {/* Per-Specialist Action Bar */}
          <div className="flex items-center justify-between gap-2 pt-2 mt-2 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)] shrink-0 select-none">
            <div className="min-w-0">
              <PlaygroundRunStatsPill
                turn={groupChatMessageToStatsTurn(msg)}
                isStreaming={isMsgStreaming}
              />
            </div>

            <div className="flex items-center space-x-1 shrink-0">
              <button
                type="button"
                onClick={() => onCopy(msg.id, msg.content)}
                className="p-1 rounded hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                title={t('common.copy', 'Copy')}
              >
                {isCopied ? (
                  <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => handleTriggerRetry(msg.id)}
                className="p-1 rounded hover:text-[var(--accent-text)] disabled:opacity-40 transition-colors cursor-pointer"
                title={t('groupChat.retryTurn', '重新发言')}
              >
                <RotateCcw className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => onDelete(msg.id)}
                className="p-1 rounded hover:text-rose-700 dark:hover:text-rose-400 disabled:opacity-40 transition-colors cursor-pointer"
                title={t('common.delete', 'Delete')}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      );
    };

    const activeTabMessage = messages.find((m) => m.id === activeTabId) || messages[0];

    return (
      <div
        id={`turn-${batchId}`}
        data-turn-id={batchId}
        ref={cardRootRef}
        className="chat-bubble-enter w-full max-w-full min-w-0 py-1"
      >
        <div
          className={`rounded-2xl border shadow-xs transition-colors ${
            anyMemberStreaming
              ? 'border-[var(--accent-soft-border)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)]'
              : failedCount > 0
                ? 'border-[var(--status-warning-border)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)]'
          }`}
        >
          {/* Card Header */}
          <div
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpanded((prev) => !prev);
              }
            }}
            className="flex flex-col gap-2 px-3.5 py-2.5 rounded-t-[15px] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] cursor-pointer transition-colors select-none"
          >
            {/* Top Row: Aggregate Title + Status + Desktop Grid/Tabs Switcher + Chevron */}
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center space-x-2 min-w-0">
                {anyMemberStreaming ? (
                  <Sparkles className="w-4 h-4 text-[var(--accent-text)] animate-pulse shrink-0" />
                ) : failedCount > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-[var(--status-warning-text)] shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)] shrink-0" />
                )}

                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {t('groupChat.parallelAuditTitle', '并行盲审 · {count} 位专家', {
                    count: messages.length,
                  })}
                </span>

                {/* Aggregate Progress / Result Pill */}
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full border shrink-0 ${
                    anyMemberStreaming
                      ? 'ui-badge-accent'
                      : failedCount > 0
                        ? 'ui-badge-warning'
                        : 'ui-badge-success'
                  }`}
                >
                  {anyMemberStreaming
                    ? t('groupChat.parallelInProgress', '进行中 {done}/{total}', {
                        done: settledCount,
                        total: messages.length,
                      })
                    : failedCount > 0
                      ? t('groupChat.parallelPartialFail', '{ok}/{total} 完成 · {failed} 失败', {
                          ok: okCount,
                          total: messages.length,
                          failed: failedCount,
                        })
                      : t('groupChat.parallelCompleted', '已完成 · {seconds}s', {
                          seconds: maxLatencySec,
                        })}
                </span>
              </div>

              <div className="flex items-center space-x-1.5 shrink-0">
                {expanded && isWideCanvas && (
                  <div
                    className="hidden md:inline-flex ui-tab-container text-[10px]"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setLayoutPreference('grid')}
                      className={`ui-tab-pill flex items-center gap-1 px-1.5 py-0.5 text-[10px] ${
                        effectiveLayout === 'grid' ? 'ui-tab-pill-active' : ''
                      }`}
                    >
                      <Columns2 className="w-3 h-3" />
                      <span>{t('groupChat.parallelLayoutGrid', '分栏')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutPreference('tabs')}
                      className={`ui-tab-pill flex items-center gap-1 px-1.5 py-0.5 text-[10px] ${
                        effectiveLayout === 'tabs' ? 'ui-tab-pill-active' : ''
                      }`}
                    >
                      <PanelTop className="w-3 h-3" />
                      <span>{t('groupChat.parallelLayoutTabs', '标签')}</span>
                    </button>
                  </div>
                )}

                <ChevronDown
                  className={`w-4 h-4 text-[var(--text-muted)] transition-transform duration-200 ${
                    expanded ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </div>

            {/* Specialist Status Pills Row */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {messages.map((msg) => {
                const isMsgStreaming = isMessageStreaming(msg);
                const isSelected = expanded && effectiveLayout === 'tabs' && msg.id === activeTabId;

                let statusLabel: string;
                let pillClass: string;
                if (msg.isError) {
                  statusLabel = `! ${t('groupChat.parallelStatusFailed', '失败')}`;
                  pillClass = 'ui-badge-danger';
                } else if (isMsgStreaming) {
                  statusLabel = msg.content.trim()
                    ? t('groupChat.parallelStatusStreaming', '输出中')
                    : t('groupChat.parallelStatusSearching', '搜索/分析中');
                  pillClass = 'ui-badge-accent animate-pulse';
                } else {
                  const sec =
                    typeof msg.latencyMs === 'number'
                      ? `${(msg.latencyMs / 1000).toFixed(1)}s`
                      : '';
                  statusLabel = sec ? `✓ ${sec}` : '✓';
                  pillClass =
                    'bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border-[var(--border-subtle)]';
                }

                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveTabId(msg.id);
                      setExpanded(true);
                    }}
                    className={`inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium shrink-0 transition-all cursor-pointer ${pillClass} ${
                      isSelected
                        ? 'ring-1 ring-[var(--accent-fill)]'
                        : 'hover:border-[var(--border-hover)]'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        resolveTintedTone(msg.avatarColor || 'from-blue-500 to-cyan-600').dot
                      } shrink-0`}
                    />
                    <span className="truncate max-w-[96px]">{msg.senderName}</span>
                    <span className="font-mono opacity-85">{statusLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expanded Area */}
          {expanded && (
            <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]">
              {effectiveLayout === 'grid' ? (
                <div
                  className={`grid gap-3 p-3 ${
                    messages.length === 2 || messages.length === 4 ? 'grid-cols-2' : 'grid-cols-3'
                  }`}
                >
                  {messages.map((msg) => renderSpecialistPanel(msg, true))}
                </div>
              ) : (
                <div className="flex flex-col">
                  {/* Horizontal Tab Strip */}
                  <div role="tablist" className="ui-tab-underline-bar px-3.5 gap-4">
                    {messages.map((msg) => {
                      const isActive = msg.id === activeTabMessage?.id;
                      return (
                        <button
                          key={msg.id}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          onClick={() => setActiveTabId(msg.id)}
                          className={`ui-tab-underline text-[11px] ${
                            isActive ? 'ui-tab-underline-active' : ''
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              resolveTintedTone(msg.avatarColor || 'from-blue-500 to-cyan-600').dot
                            } shrink-0`}
                          />
                          <span>{msg.senderName}</span>
                          {msg.isError && (
                            <AlertTriangle className="w-3 h-3 text-rose-700 dark:text-rose-400" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {activeTabMessage && renderSpecialistPanel(activeTabMessage, false)}
                </div>
              )}

              {/* Regenerate Final Verdict Bar after partial error / retry */}
              {!isStreaming && hasSubsequentVerdict && (failedCount > 0 || hasRetried) && (
                <div className="px-3.5 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] flex items-center justify-end">
                  <button
                    type="button"
                    onClick={onRegenerateSynthesis}
                    className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-lg ui-badge-accent hover:opacity-90 text-xs font-medium transition-opacity cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t('groupChat.regenerateSynthesis', '🔄 重新生成终审收口')}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Bottom Single-Line Live Preview Strip (ThinkingBlock-style) */}
          <div
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpanded((prev) => !prev);
              }
            }}
            className="flex items-center justify-between px-3.5 py-1.5 rounded-b-[15px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] text-[11px] text-[var(--text-secondary)] cursor-pointer transition-colors select-none"
          >
            <span className="truncate mr-2">{livePreviewText}</span>
            <span className="text-[10px] text-[var(--accent-text)] font-medium shrink-0">
              {expanded
                ? t('playground.collapseThoughts', '收起')
                : t('playground.expandThoughts', '展开')}
            </span>
          </div>
        </div>
      </div>
    );
  }
);
