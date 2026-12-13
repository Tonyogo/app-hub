import React from 'react';
import { Check, Copy, Trash2, RotateCcw, Globe, AlertTriangle } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { resolveTintedTone } from '../../theme/toneHelpers';
import type { GroupChatMessage } from '../../utils/agentGroupChatHelper';
import { hasActiveTextSelection } from '../../utils/chatScrollHelper';
import ThinkingBlock from './ThinkingBlock';
import MarkdownContent from './MarkdownContent';
import { GroundingSourcesBlock } from './GroundingSourcesBlock';

export interface GroupChatMessageItemProps {
  msg: GroupChatMessage;
  isStreamingMessage: boolean;
  isCopied: boolean;
  isActionsExpanded: boolean;
  onToggleActions: (msgId: string) => void;
  onCopy: (msgId: string, content: string) => void;
  onRetryAgent: (agentId: string) => void;
  onDelete: (msgId: string) => void;
}

export const GroupChatMessageItem: React.FC<GroupChatMessageItemProps> = React.memo((props) => {
  const {
    msg,
    isStreamingMessage,
    isCopied,
    isActionsExpanded,
    onToggleActions,
    onCopy,
    onRetryAgent,
    onDelete,
  } = props;

  const { t } = useTranslation();
  const isUser = msg.senderType === 'user';

  const handleMessageClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const isInteractive = Boolean(
      target.closest('button, a, input, textarea, select, pre, code, [role="button"]')
    );
    if (!isInteractive && !hasActiveTextSelection()) {
      onToggleActions(msg.id);
    }
  };

  if (isUser) {
    return (
      <div className="chat-bubble-enter flex justify-end group/userMsg py-1">
        <div className="max-w-[85%] sm:max-w-[70%] space-y-1">
          <div className="flex items-center justify-end space-x-2 text-[10px] text-[var(--text-muted)] pr-1 select-none">
            <span className="font-semibold text-[var(--accent-text)]">{msg.senderName}</span>
            <span>{new Date(msg.timestamp).toLocaleTimeString()}</span>
          </div>

          <div
            onClick={handleMessageClick}
            className="relative p-3.5 rounded-2xl rounded-tr-sm bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--text-primary)] text-[15px] md:text-xs leading-relaxed shadow-xs break-words active:opacity-95"
          >
            {msg.content}
          </div>

          {/* Desktop Hover Actions + Mobile Tap Actions */}
          <div
            className={`flex justify-end pr-1 space-x-1 transition-opacity ${
              isActionsExpanded
                ? 'opacity-100'
                : 'opacity-0 sm:opacity-0 sm:group-hover/userMsg:opacity-100'
            }`}
          >
            <button
              type="button"
              onClick={() => onCopy(msg.id, msg.content)}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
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
              onClick={() => onDelete(msg.id)}
              className="p-1 rounded text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 transition-colors"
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
    <div className="chat-bubble-enter flex space-x-2.5 sm:space-x-3 group/agentMsg max-w-full min-w-0 py-1">
      <div
        className={`w-8 h-8 rounded-xl ${
          resolveTintedTone(msg.avatarColor || 'from-blue-500 to-cyan-600').container
        } flex items-center justify-center text-xs font-bold shrink-0 mt-1 select-none`}
      >
        {msg.senderName.slice(0, 1)}
      </div>

      <div className="flex-1 min-w-0 space-y-1.5 max-w-[92%] sm:max-w-[85%]">
        {/* Header line: name, role, model, latency, tokens */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] select-none">
          <span className="font-semibold text-[var(--text-primary)]">{msg.senderName}</span>
          {msg.senderRole && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] dark:bg-white/5 border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              {msg.senderRole}
            </span>
          )}
          {msg.model && (
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded ui-badge-accent">
              {msg.model}
            </span>
          )}
          {msg.isSummary ? (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 font-medium">
              {t('groupChat.summaryBadge', '📝 总结')}
            </span>
          ) : msg.phase === 'synthesis' ? (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 font-medium">
              {t('groupChat.synthesisBadge', '📝 终审收口')}
            </span>
          ) : null}
          {msg.passed && (
            <span className="text-[9px] px-1.5 py-0.5 rounded ui-badge-neutral font-medium">
              {t('groupChat.passedBadge', '⏭️ 无补充')}
            </span>
          )}
          {(msg.searchEnabled || msg.groundingMetadata) && (
            <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded ui-badge-info font-medium">
              <Globe className="w-2.5 h-2.5" />
              <span>{t('groupChat.webSearchBadge', '联网搜索')}</span>
            </span>
          )}
          {msg.latencyMs !== undefined && (
            <span className="text-[10px] text-[var(--text-muted)]">{msg.latencyMs}ms</span>
          )}
        </div>

        {/* Card Body */}
        <div
          onClick={handleMessageClick}
          className={`rounded-2xl rounded-tl-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs space-y-2 min-w-0 break-words text-[15px] md:text-xs leading-relaxed ${
            msg.passed ? 'opacity-80 py-2.5 px-3.5' : 'p-3.5 sm:p-4'
          }`}
        >
          {msg.thinking && (
            <ThinkingBlock thinking={msg.thinking} isStreaming={isStreamingMessage} />
          )}

          {msg.content ? (
            <MarkdownContent content={msg.content} isStreaming={isStreamingMessage} />
          ) : isStreamingMessage && !msg.thinking ? (
            <div className="chat-typing-dots text-[var(--accent-text)] py-1">
              <span />
              <span />
              <span />
            </div>
          ) : msg.passed ? (
            <span className="text-xs text-[var(--text-muted)]">
              {t('groupChat.passedBadge', '⏭️ 无补充')}
            </span>
          ) : null}

          {msg.groundingMetadata && <GroundingSourcesBlock metadata={msg.groundingMetadata} />}

          {!isStreamingMessage &&
            msg.finishReason &&
            msg.finishReason !== 'STOP' &&
            !msg.isError && (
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

          {/* Directive Indicators */}
          {(msg.nextAgentMention || msg.reachedConsensus) && (
            <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap gap-2 text-xs">
              {msg.nextAgentMention && (
                <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full ui-badge-accent text-[11px] font-medium">
                  <span>
                    {t('groupChat.nextBadge', '🎯 点名邀请 @{name} 发言', {
                      name: msg.nextAgentMention,
                    })}
                  </span>
                </span>
              )}
              {msg.reachedConsensus && (
                <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full ui-badge-success text-[11px] font-medium">
                  <span>{t('groupChat.consensusBadge', '✅ 达成共识')}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Action Bar */}
        <div
          className={`flex items-center space-x-2 text-[10px] text-[var(--text-muted)] transition-opacity pl-1 select-none ${
            isActionsExpanded
              ? 'opacity-100'
              : 'opacity-70 sm:opacity-0 sm:group-hover/agentMsg:opacity-100'
          }`}
        >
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
            onClick={() => onCopy(msg.id, msg.content)}
            className="p-1 rounded hover:text-[var(--text-primary)] transition-colors"
            title={t('common.copy', 'Copy')}
          >
            {isCopied ? (
              <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>
          {msg.agentId && (
            <button
              type="button"
              onClick={() => onRetryAgent(msg.agentId!)}
              className="p-1 rounded hover:text-[var(--accent-text)] transition-colors"
              title={t('groupChat.retryTurn', '重新发言')}
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onDelete(msg.id)}
            className="p-1 rounded hover:text-rose-700 dark:hover:text-rose-400 transition-colors"
            title={t('common.delete', 'Delete')}
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
});
