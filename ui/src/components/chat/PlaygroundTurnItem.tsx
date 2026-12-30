import React, { useState } from 'react';
import {
  Check,
  Edit3,
  RotateCcw,
  Copy,
  Trash2,
  FileText,
  FileCode,
  Maximize2,
  AlertCircle,
  Sparkles,
  User,
  MoreHorizontal,
  GitBranch,
  FileType,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { PlaygroundChatTurn } from '../../utils/playgroundChatHelper';
import { formatFileSize } from '../../utils/fileAttachmentHelper';
import { hasActiveTextSelection } from '../../utils/chatScrollHelper';
import ThinkingBlock from './ThinkingBlock';
import MarkdownContent from './MarkdownContent';
import { GroundingSourcesBlock } from './GroundingSourcesBlock';
import { CodeExecutionBlock } from './CodeExecutionBlock';
import { UrlContextSourcesBlock } from './UrlContextSourcesBlock';
import { PlaygroundRunStatsPill } from './PlaygroundRunStatsPill';

export interface PlaygroundTurnItemProps {
  turn: PlaygroundChatTurn;
  index: number;
  showAuthorHeader: boolean;
  isStreamingTurn: boolean;
  isLatestAssistant: boolean;
  isRawMode: boolean;
  isEditing: boolean;
  editingText: string;
  isCopied: boolean;
  isActionsExpanded: boolean;
  onToggleActions: (turnId: string) => void;
  onStartEdit: (turnId: string, content: string) => void;
  onChangeEditText: (text: string) => void;
  onSaveEdit: (turnId: string) => void;
  onCancelEdit: () => void;
  onRegenerate: (index: number) => void;
  onCopy: (turnId: string, content: string) => void;
  onCopyMarkdown: (turn: PlaygroundChatTurn) => void;
  onBranch: (turnId: string) => void;
  onDelete: (turnId: string) => void;
  onPreviewImage: (url: string) => void;
}

export const PlaygroundTurnItem: React.FC<PlaygroundTurnItemProps> = React.memo((props) => {
  const {
    turn,
    index,
    showAuthorHeader,
    isStreamingTurn,
    isLatestAssistant,
    isRawMode,
    isEditing,
    editingText,
    isCopied,
    isActionsExpanded,
    onToggleActions,
    onStartEdit,
    onChangeEditText,
    onSaveEdit,
    onCancelEdit,
    onRegenerate,
    onCopy,
    onCopyMarkdown,
    onBranch,
    onDelete,
    onPreviewImage,
  } = props;

  const { t } = useTranslation();
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const isUser = turn.role === 'user';
  const dateObj = new Date(turn.timestamp || Date.now());
  const timeFormatted = `${String(dateObj.getHours()).padStart(2, '0')}:${String(
    dateObj.getMinutes()
  ).padStart(2, '0')}`;

  const hasExecutionBlocks = Boolean(turn.executionBlocks && turn.executionBlocks.length > 0);
  const hasUrlContext = Boolean(turn.urlContextMetadata?.urlMetadata?.length);
  const hasRunStats =
    !isUser &&
    (turn.latencyMs !== undefined ||
      turn.ttftMs !== undefined ||
      turn.inputTokens !== undefined ||
      turn.outputTokens !== undefined ||
      turn.thoughtsTokens !== undefined ||
      turn.cachedTokens !== undefined);

  const handleContentClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const isInteractive = Boolean(
      target.closest('button, a, input, textarea, select, pre, code, [role="button"]')
    );
    if (!isInteractive && !hasActiveTextSelection()) {
      onToggleActions(turn.id);
    }
  };

  const renderActionsBar = () => {
    if (isStreamingTurn || isEditing) return null;

    const visibilityClass =
      isMenuOpen || isLatestAssistant || isActionsExpanded
        ? 'flex opacity-100'
        : 'hidden md:flex md:opacity-0 md:group-hover/turn:opacity-100 md:focus-within:opacity-100';

    return (
      <div
        className={`items-center gap-2 mt-2 text-[11px] text-[var(--text-muted)] select-none transition-opacity flex-wrap ${visibilityClass}`}
      >
        {hasRunStats && <PlaygroundRunStatsPill turn={turn} isStreaming={isStreamingTurn} />}

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onCopy(turn.id, turn.content)}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            title={t('playground.copyTurnText', 'Copy text')}
          >
            {isCopied ? (
              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onStartEdit(turn.id, turn.content)}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            title={t('common.edit', 'Edit')}
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onRegenerate(index)}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:text-[var(--accent-text)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            title={t('playground.rerun', 'Rerun')}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* Overflow ⋯ menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMenuOpen((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && isMenuOpen) {
                  e.stopPropagation();
                  setIsMenuOpen(false);
                }
              }}
              aria-expanded={isMenuOpen}
              aria-haspopup="menu"
              className={`inline-flex items-center justify-center p-1 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
                isMenuOpen ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]' : ''
              }`}
              title={t('playground.moreOptions', 'More options')}
              aria-label={t('playground.moreOptions', 'More options')}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {isMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setIsMenuOpen(false)} />
                <div
                  role="menu"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setIsMenuOpen(false);
                    }
                  }}
                  className="absolute left-0 bottom-full mb-1.5 w-48 ui-popover py-1 z-40 text-xs font-sans animate-in fade-in zoom-in-95 duration-150"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onBranch(turn.id);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                  >
                    <GitBranch className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>{t('playground.branchTurn', 'Branch from here')}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onCopy(turn.id, turn.content);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>{t('playground.copyTurnText', 'Copy text')}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onCopyMarkdown(turn);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                  >
                    <FileType className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>{t('playground.copyMarkdown', 'Copy markdown')}</span>
                  </button>

                  <div className="my-1 border-t border-[var(--border-subtle)]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onDelete(turn.id);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-left cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('playground.deleteTurn', 'Delete')}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      id={`turn-${turn.id}`}
      data-turn-id={turn.id}
      className="chat-bubble-enter relative w-full group/turn flex flex-col items-start py-1"
    >
      {/* Left-aligned Role + Timestamp header row for BOTH User & Model turns */}
      {showAuthorHeader && (
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] mb-2 select-none">
          {isUser ? (
            <div className="w-5 h-5 rounded-full bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
              <User className="w-3 h-3" />
            </div>
          ) : (
            <div className="w-5 h-5 rounded-full bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Sparkles className="w-3 h-3" />
            </div>
          )}
          <span className="font-semibold text-[var(--text-primary)]">
            {isUser ? t('playground.userRole', 'User') : t('playground.modelRole', 'Model')}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-[10px] tabular-nums">{timeFormatted}</span>
        </div>
      )}

      {/* Attachments preview (left-aligned for User turns) */}
      {isUser && turn.attachments && turn.attachments.length > 0 && (
        <div className="flex flex-wrap justify-start gap-1.5 mb-2 max-w-full">
          {turn.attachments.map((att) => {
            if (att.category === 'image' && (att.dataUrl || att.base64Data)) {
              const imgSrc =
                att.dataUrl || `data:${att.type || 'image/png'};base64,${att.base64Data}`;
              return (
                <div
                  key={att.id}
                  onClick={() => onPreviewImage(imgSrc)}
                  className="group relative rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-black/5 dark:bg-white/5 cursor-pointer max-w-[180px] md:max-w-[220px]"
                  title={t('playground.viewOriginalImage', 'View original image')}
                >
                  <img
                    src={imgSrc}
                    alt={att.name}
                    className="max-h-36 md:max-h-44 w-auto object-contain"
                  />
                  <div className="hidden md:flex absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 items-center justify-center transition-opacity">
                    <Maximize2 className="w-4 h-4 text-white drop-shadow" />
                  </div>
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

      {/* Thinking process (Model turns) */}
      {!isUser && turn.thinking && (
        <div className="w-full mb-2.5">
          <ThinkingBlock
            variant="studio"
            thinking={turn.thinking}
            defaultExpanded={!turn.content && !hasExecutionBlocks && !isStreamingTurn}
            isStreaming={isStreamingTurn && !turn.content && !hasExecutionBlocks}
            durationMs={turn.thinkingDurationMs}
            tokens={turn.thoughtsTokens}
          />
        </div>
      )}

      {/* Code execution blocks (Model turns) */}
      {!isUser && hasExecutionBlocks && turn.executionBlocks && (
        <div className="w-full mb-2.5">
          <CodeExecutionBlock blocks={turn.executionBlocks} isStreaming={isStreamingTurn} />
        </div>
      )}

      {/* Document Body or Inline Editor */}
      <div
        onClick={handleContentClick}
        className={`w-full text-[15px] md:text-[14px] leading-[1.7] text-[var(--text-primary)] break-words ${
          isUser && !isEditing
            ? 'rounded-xl bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] px-4 py-3 whitespace-pre-wrap select-text'
            : ''
        }`}
      >
        {isEditing ? (
          <div className="w-full space-y-2">
            <textarea
              value={editingText}
              onChange={(e) => onChangeEditText(e.target.value)}
              rows={isUser ? 3 : 5}
              className="w-full text-base md:text-xs font-mono rounded-xl border border-[var(--accent-fill)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              autoFocus
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSaveEdit(turn.id)}
                className="px-3 py-1 ui-btn-primary text-xs cursor-pointer"
              >
                {t('common.save', 'Save')}
              </button>
              <button
                type="button"
                onClick={onCancelEdit}
                className="px-3 py-1 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
            </div>
          </div>
        ) : isUser ? (
          turn.content
        ) : turn.isError ? (
          <div className="flex items-start space-x-2 text-[var(--status-danger-text)] font-mono text-xs whitespace-pre-wrap break-all rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{turn.content}</span>
          </div>
        ) : isRawMode ? (
          <pre className="font-mono text-xs whitespace-pre-wrap break-words text-[var(--text-primary)] bg-[var(--code-bg)] p-3 rounded-xl border border-[var(--border-subtle)]">
            {turn.content}
          </pre>
        ) : turn.content ? (
          <MarkdownContent content={turn.content} isStreaming={isStreamingTurn} />
        ) : isStreamingTurn ? (
          <div className="flex items-center space-x-2 py-1 text-[var(--accent-text)] text-xs font-mono">
            <div className="chat-typing-dots">
              <span />
              <span />
              <span />
            </div>
            <span className="hidden md:inline text-[var(--text-muted)]">
              {t('playground.sending', 'Generating response...')}
            </span>
          </div>
        ) : (turn.attachments && turn.attachments.length > 0) ||
          Boolean(turn.thinking) ||
          hasExecutionBlocks ? null : (
          <span className="text-[var(--text-muted)] italic text-xs">
            {t('playground.noContent', 'No content')}
          </span>
        )}

        {!isUser && turn.groundingMetadata && (
          <GroundingSourcesBlock metadata={turn.groundingMetadata} />
        )}
        {!isUser && hasUrlContext && turn.urlContextMetadata && (
          <UrlContextSourcesBlock metadata={turn.urlContextMetadata} />
        )}
      </div>

      {/* RunStats (streaming or complete) & Actions Row */}
      {isStreamingTurn && !isUser && hasRunStats && (
        <div className="flex items-center gap-2 mt-2">
          <PlaygroundRunStatsPill turn={turn} isStreaming />
        </div>
      )}
      {renderActionsBar()}
    </div>
  );
});
