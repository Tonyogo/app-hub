import React from 'react';
import {
  Check,
  Copy,
  Trash2,
  RotateCcw,
  Globe,
  AlertTriangle,
  AlertCircle,
  User,
  FileText,
  FileCode,
  Maximize2,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { resolveTintedTone } from '../../theme/toneHelpers';
import {
  groupChatMessageToStatsTurn,
  type GroupChatMessage,
} from '../../utils/agentGroupChatHelper';
import { formatFileSize } from '../../utils/fileAttachmentHelper';
import { hasActiveTextSelection } from '../../utils/chatScrollHelper';
import ThinkingBlock from './ThinkingBlock';
import MarkdownContent from './MarkdownContent';
import { GroundingSourcesBlock } from './GroundingSourcesBlock';
import { PlaygroundRunStatsPill } from './PlaygroundRunStatsPill';

export interface GroupChatMessageItemProps {
  msg: GroupChatMessage;
  isStreamingMessage: boolean;
  isCopied: boolean;
  isActionsExpanded: boolean;
  onToggleActions: (msgId: string) => void;
  onCopy: (msgId: string, content: string) => void;
  onRetryAgent: (agentId: string) => void;
  onDelete: (msgId: string) => void;
  onPreviewImage?: (url: string) => void;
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
    onPreviewImage,
  } = props;

  const { t } = useTranslation();
  const isUser = msg.senderType === 'user';

  const dateObj = new Date(msg.timestamp || Date.now());
  const timeFormatted = `${String(dateObj.getHours()).padStart(2, '0')}:${String(
    dateObj.getMinutes()
  ).padStart(2, '0')}`;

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
    const hasAttachments = Boolean(msg.attachments && msg.attachments.length > 0);
    return (
      <div
        id={`turn-${msg.id}`}
        data-turn-id={msg.id}
        className="chat-bubble-enter relative w-full group/userMsg flex flex-col items-start py-1 min-w-0"
      >
        {/* Left-aligned Host header row */}
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] mb-2 select-none">
          <div className="w-5 h-5 rounded-full bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
            <User className="w-3 h-3" />
          </div>
          <span className="font-semibold text-[var(--text-primary)]">{msg.senderName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-[10px] tabular-nums">{timeFormatted}</span>
        </div>

        {/* Attachments preview (left-aligned) */}
        {hasAttachments && msg.attachments && (
          <div className="flex flex-wrap justify-start gap-1.5 mb-2 max-w-full">
            {msg.attachments.map((att) => {
              if (att.category === 'image' && (att.dataUrl || att.base64Data)) {
                const imgSrc =
                  att.dataUrl || `data:${att.type || 'image/png'};base64,${att.base64Data}`;
                return (
                  <div
                    key={att.id}
                    onClick={onPreviewImage ? () => onPreviewImage(imgSrc) : undefined}
                    className={`group relative rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-black/5 dark:bg-white/5 max-w-[180px] md:max-w-[220px] ${
                      onPreviewImage ? 'cursor-pointer' : ''
                    }`}
                    title={t('playground.viewOriginalImage', 'View original image')}
                  >
                    <img
                      src={imgSrc}
                      alt={att.name}
                      className="max-h-36 md:max-h-44 w-auto object-contain"
                    />
                    {onPreviewImage && (
                      <div className="hidden md:flex absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 items-center justify-center transition-opacity">
                        <Maximize2 className="w-4 h-4 text-white drop-shadow" />
                      </div>
                    )}
                  </div>
                );
              }
              return (
                <div
                  key={att.id}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)]"
                >
                  {att.category === 'document' ? (
                    <FileText className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400 shrink-0" />
                  ) : (
                    <FileCode className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                  )}
                  <span className="font-medium truncate max-w-[180px]">{att.name}</span>
                  <span className="hidden sm:inline text-[10px] text-[var(--text-muted)] font-mono">
                    {formatFileSize(att.size)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Clean left-aligned body text */}
        {(msg.content || !hasAttachments) && (
          <div
            onClick={handleMessageClick}
            className="w-full rounded-xl bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] px-4 py-3 text-[15px] md:text-[14px] leading-[1.7] text-[var(--text-primary)] whitespace-pre-wrap break-words select-text"
          >
            {msg.content}
          </div>
        )}

        {/* Desktop hover + mobile tap actions */}
        <div
          className={`items-center gap-0.5 mt-2 text-[11px] text-[var(--text-muted)] transition-opacity select-none ${
            isActionsExpanded
              ? 'flex opacity-100'
              : 'hidden md:flex md:opacity-0 md:group-hover/userMsg:opacity-100 md:focus-within:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={() => onCopy(msg.id, msg.content)}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            title={t('common.copy', 'Copy')}
          >
            {isCopied ? (
              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onDelete(msg.id)}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-rose-700 dark:hover:text-rose-400 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            title={t('common.delete', 'Delete')}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // Agent message in left-aligned Studio document stream
  const statsTurn = groupChatMessageToStatsTurn(msg);
  const hasRunStats =
    msg.latencyMs !== undefined ||
    msg.ttftMs !== undefined ||
    msg.inputTokens !== undefined ||
    msg.outputTokens !== undefined ||
    msg.thoughtsTokens !== undefined ||
    msg.cachedTokens !== undefined ||
    msg.statusCode !== undefined;

  return (
    <div
      id={`turn-${msg.id}`}
      data-turn-id={msg.id}
      className="chat-bubble-enter relative w-full group/agentMsg flex flex-col items-start py-1 min-w-0"
    >
      {/* Left-aligned Agent Header Row */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs mb-2 select-none max-w-full">
        <div
          className={`w-6 h-6 rounded-full ${
            resolveTintedTone(msg.avatarColor || 'from-blue-500 to-cyan-600').container
          } flex items-center justify-center text-[11px] font-semibold shrink-0`}
        >
          {msg.senderName.slice(0, 1)}
        </div>
        <span className="font-semibold text-[var(--text-primary)]">{msg.senderName}</span>
        {msg.senderRole && (
          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            {msg.senderRole}
          </span>
        )}
        {msg.model && (
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded ui-badge-accent">
            {msg.model}
          </span>
        )}
        {msg.isSummary ? (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 font-medium">
            {t('groupChat.summaryBadge', '📝 总结')}
          </span>
        ) : msg.phase === 'synthesis' ? (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 font-medium">
            {t('groupChat.synthesisBadge', '📝 终审收口')}
          </span>
        ) : null}
        {msg.passed && (
          <span className="text-[10px] px-1.5 py-0.5 rounded ui-badge-neutral font-medium">
            {t('groupChat.passedBadge', '⏭️ 无补充')}
          </span>
        )}
        {(msg.searchEnabled || msg.groundingMetadata) && (
          <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded ui-badge-info font-medium">
            <Globe className="w-2.5 h-2.5" />
            <span>{t('groupChat.webSearchBadge', '联网搜索')}</span>
          </span>
        )}
        <span aria-hidden="true" className="text-[var(--text-muted)]">
          ·
        </span>
        <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
          {timeFormatted}
        </span>
      </div>

      {/* Thinking block */}
      {msg.thinking && (
        <div className="w-full mb-2.5">
          <ThinkingBlock
            variant="studio"
            thinking={msg.thinking}
            isStreaming={isStreamingMessage}
            durationMs={msg.thinkingDurationMs}
            tokens={msg.thoughtsTokens}
          />
        </div>
      )}

      {/* Open Document Prose Body (no heavy card border bubble) */}
      <div
        onClick={handleMessageClick}
        className={`w-full space-y-2 min-w-0 break-words text-[15px] md:text-[14px] leading-[1.7] text-[var(--text-primary)] ${
          msg.passed ? 'opacity-75' : ''
        }`}
      >
        {msg.isError ? (
          <div className="flex items-start space-x-2 text-[var(--status-danger-text)] font-mono text-xs whitespace-pre-wrap break-all rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{msg.content}</span>
          </div>
        ) : msg.content ? (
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

        {!isStreamingMessage && msg.finishReason && msg.finishReason !== 'STOP' && !msg.isError && (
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

      {/* RunStats while streaming */}
      {isStreamingMessage && hasRunStats && (
        <div className="flex items-center gap-2 mt-2">
          <PlaygroundRunStatsPill turn={statsTurn} isStreaming />
        </div>
      )}

      {/* Bottom Actions Bar */}
      {!isStreamingMessage && (
        <div
          className={`items-center gap-2 mt-2 text-[11px] text-[var(--text-muted)] transition-opacity select-none flex-wrap ${
            isActionsExpanded
              ? 'flex opacity-100'
              : 'flex opacity-70 sm:opacity-0 sm:group-hover/agentMsg:opacity-100 sm:focus-within:opacity-100'
          }`}
        >
          {hasRunStats && <PlaygroundRunStatsPill turn={statsTurn} isStreaming={false} />}

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onCopy(msg.id, msg.content)}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              title={t('common.copy', 'Copy')}
            >
              {isCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            {msg.agentId && (
              <button
                type="button"
                onClick={() => onRetryAgent(msg.agentId!)}
                className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-[var(--accent-text)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title={t('groupChat.retryTurn', '重新发言')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDelete(msg.id)}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-rose-700 dark:hover:text-rose-400 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              title={t('common.delete', 'Delete')}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
