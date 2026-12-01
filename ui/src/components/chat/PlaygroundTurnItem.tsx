import React from 'react';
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
  Clock,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { PlaygroundChatTurn } from '../../utils/playgroundChatHelper';
import { formatFileSize } from '../../utils/fileAttachmentHelper';
import { hasActiveTextSelection } from '../../utils/chatScrollHelper';
import ThinkingBlock from './ThinkingBlock';
import MarkdownContent from './MarkdownContent';
import { GroundingSourcesBlock } from './GroundingSourcesBlock';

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
    onDelete,
    onPreviewImage,
  } = props;

  const { t } = useTranslation();
  const isUser = turn.role === 'user';
  const dateObj = new Date(turn.timestamp || Date.now());
  const timeFormatted = `${String(dateObj.getHours()).padStart(2, '0')}:${String(
    dateObj.getMinutes()
  ).padStart(2, '0')}`;
  const speedTokPerSec =
    turn.outputTokens && turn.latencyMs && turn.latencyMs > 0
      ? Math.round((turn.outputTokens / (turn.latencyMs / 1000)) * 10) / 10
      : null;

  const handleBubbleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const isInteractive = Boolean(
      target.closest('button, a, input, textarea, select, pre, code, [role="button"]')
    );
    if (!isInteractive && !hasActiveTextSelection()) {
      onToggleActions(turn.id);
    }
  };

  return (
    <div
      id={`turn-${turn.id}`}
      data-turn-id={turn.id}
      className="chat-bubble-enter relative w-full group/turn"
    >
      {/* =========================================================================
          USER TURN (Right-aligned across Mobile & Desktop)
          ========================================================================= */}
      {isUser && (
        <div className="flex flex-col items-end w-full py-1">
          {showAuthorHeader && (
            <div className="hidden md:flex items-center justify-end gap-1.5 text-[11px] text-[var(--text-muted)] mb-1 pr-1 select-none">
              <span className="font-semibold text-[var(--accent-text)]">
                {t('playground.userRole', 'User')}
              </span>
              <span>•</span>
              <span className="font-mono text-[10px]">{timeFormatted}</span>
            </div>
          )}

          {/* Attachments preview */}
          {turn.attachments && turn.attachments.length > 0 && (
            <div className="flex flex-wrap justify-end gap-1.5 mb-1.5 max-w-[85%] md:max-w-[75%]">
              {turn.attachments.map((att) => {
                if (att.category === 'image' && (att.dataUrl || att.base64Data)) {
                  const imgSrc =
                    att.dataUrl || `data:${att.type || 'image/png'};base64,${att.base64Data}`;
                  return (
                    <div
                      key={att.id}
                      onClick={() => onPreviewImage(imgSrc)}
                      className="group relative rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-black/5 dark:bg-white/5 cursor-pointer max-w-[160px] md:max-w-[200px]"
                      title={t('playground.viewOriginalImage', 'View original image')}
                    >
                      <img
                        src={imgSrc}
                        alt={att.name}
                        className="max-h-32 md:max-h-40 w-auto object-contain"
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
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)]"
                  >
                    {att.category === 'document' ? (
                      <FileText className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400 shrink-0" />
                    ) : (
                      <FileCode className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                    )}
                    <span className="font-medium truncate max-w-[140px]">{att.name}</span>
                    <span className="hidden sm:inline text-[10px] text-[var(--text-muted)] font-mono">
                      {formatFileSize(att.size)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Bubble Body or Inline Editor */}
          {isEditing ? (
            <div className="ml-auto w-full max-w-[90%] md:max-w-[75%] space-y-2">
              <textarea
                value={editingText}
                onChange={(e) => onChangeEditText(e.target.value)}
                rows={3}
                className="w-full text-sm md:text-xs font-mono rounded-xl border border-[var(--accent-fill)] bg-[var(--bg-surface)] p-2.5 text-[var(--text-primary)] focus:outline-none"
                autoFocus
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="px-3 py-1 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                >
                  {t('common.cancel', 'Cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => onSaveEdit(turn.id)}
                  className="px-3 py-1 ui-btn-primary text-xs cursor-pointer"
                >
                  {t('common.save', 'Save')}
                </button>
              </div>
            </div>
          ) : (
            <div
              onClick={handleBubbleClick}
              className="ml-auto max-w-[82%] md:max-w-[75%] rounded-2xl rounded-tr-sm bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--text-primary)] px-3.5 py-2.5 md:px-4 md:py-3 text-[15px] md:text-[13px] leading-relaxed shadow-xs break-words whitespace-pre-wrap active:opacity-90 select-text"
            >
              {turn.content}
            </div>
          )}

          {/* User Action Row (Tap-to-reveal on mobile, hover-reveal on desktop) */}
          {!isEditing && (
            <div
              className={`items-center justify-end gap-1.5 mt-1.5 px-1.5 py-0.5 md:p-0 md:pr-1 rounded-full md:rounded-none bg-[var(--bg-surface)] md:bg-transparent border border-[var(--border-subtle)] md:border-0 shadow-xs md:shadow-none text-xs text-[var(--text-muted)] transition-opacity select-none ${
                isActionsExpanded
                  ? 'flex opacity-100 animate-in fade-in duration-150'
                  : 'hidden md:flex md:opacity-0 md:group-hover/turn:opacity-100'
              }`}
            >
              <button
                type="button"
                onClick={() => onCopy(turn.id, turn.content)}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] md:hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title={t('playground.copyTurn', 'Copy')}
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
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] md:hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title={t('common.edit', 'Edit')}
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onRegenerate(index)}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--accent-text)] md:hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title={t('playground.rerun', 'Rerun')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDelete(turn.id)}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 md:hover:bg-rose-500/10 transition-colors cursor-pointer"
                title={t('playground.deleteTurn', 'Delete')}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          MODEL / ASSISTANT TURN (Left-aligned across Mobile & Desktop)
          ========================================================================= */}
      {!isUser && (
        <div className="flex flex-col items-start w-full py-1">
          {showAuthorHeader && (
            <div className="hidden md:flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mb-1.5 pl-1 select-none">
              <span className="font-semibold text-[var(--text-primary)]">
                {t('playground.modelRole', 'Model')}
              </span>
              <span>•</span>
              <span className="font-mono text-[10px]">{timeFormatted}</span>
            </div>
          )}

          {/* Thinking process card */}
          {turn.thinking && (
            <div className="w-full max-w-[92%] md:max-w-[88%] mb-1.5">
              <ThinkingBlock
                thinking={turn.thinking}
                defaultExpanded={!turn.content && !isStreamingTurn}
                isStreaming={isStreamingTurn}
                durationMs={turn.latencyMs}
              />
            </div>
          )}

          {/* Model Bubble Body */}
          <div
            onClick={handleBubbleClick}
            className={`mr-auto max-w-[92%] md:max-w-[88%] rounded-2xl rounded-tl-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)] md:hover:border-[var(--border-hover)] px-3.5 py-2.5 md:px-4 md:py-3.5 text-[15px] md:text-xs leading-relaxed shadow-xs break-words transition-colors active:opacity-95 ${
              isEditing ? 'w-full' : ''
            }`}
          >
            {isEditing ? (
              <div className="space-y-2">
                <textarea
                  value={editingText}
                  onChange={(e) => onChangeEditText(e.target.value)}
                  rows={4}
                  className="w-full text-sm md:text-xs font-mono rounded-lg border border-[var(--accent-soft-border)] bg-[var(--bg-input)] p-2 text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-blue-500"
                  autoFocus
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSaveEdit(turn.id)}
                    className="px-2.5 py-1 rounded-md ui-btn-primary text-xs cursor-pointer"
                  >
                    {t('common.save', 'Save')}
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="px-2.5 py-1 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  >
                    {t('common.cancel', 'Cancel')}
                  </button>
                </div>
              </div>
            ) : turn.isError ? (
              <div className="flex items-start space-x-2 text-[var(--status-danger-text)] font-mono text-xs whitespace-pre-wrap break-all">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{turn.content}</span>
              </div>
            ) : isRawMode ? (
              <pre className="font-mono text-xs whitespace-pre-wrap break-words text-[var(--text-primary)] bg-[var(--code-bg)] p-2.5 rounded-lg border border-[var(--border-subtle)]">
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
              Boolean(turn.thinking) ? null : (
              <span className="text-[var(--text-muted)] italic text-xs">
                {t('playground.noContent', 'No content')}
              </span>
            )}

            {turn.groundingMetadata && <GroundingSourcesBlock metadata={turn.groundingMetadata} />}
          </div>

          {/* Bottom RunStats & Actions Row */}
          {!isStreamingTurn && !isEditing && (
            <div
              className={`items-center gap-3 mt-1.5 px-1.5 text-[11px] text-[var(--text-muted)] select-none transition-opacity ${
                isLatestAssistant || isActionsExpanded
                  ? 'flex opacity-100'
                  : 'hidden md:flex md:opacity-0 md:group-hover/turn:opacity-100'
              }`}
            >
              {typeof turn.latencyMs === 'number' && (
                <div className="group/stat relative inline-block">
                  <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono text-[var(--text-muted)] bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] cursor-default">
                    <Clock className="w-3 h-3 text-[var(--text-muted)]" />
                    <span>{(turn.latencyMs / 1000).toFixed(1)}s</span>
                  </div>

                  {/* Hover Popover */}
                  <div className="absolute left-0 bottom-full mb-1 hidden md:group-hover/stat:block p-2 ui-popover text-[10px] font-mono z-20 whitespace-nowrap space-y-1 animate-in fade-in zoom-in-95 duration-100">
                    <div>Latency: {turn.latencyMs}ms</div>
                    <div>Input tokens: {turn.inputTokens ?? 0}</div>
                    <div>Output tokens: {turn.outputTokens ?? 0}</div>
                    {speedTokPerSec !== null && <div>Speed: {speedTokPerSec} tok/s</div>}
                    {turn.statusCode !== undefined && <div>Status: HTTP {turn.statusCode}</div>}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => onCopy(turn.id, turn.content)}
                className="flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                title={t('playground.copyTurn', 'Copy')}
              >
                {isCopied ? (
                  <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{t('playground.copyTurn', 'Copy')}</span>
              </button>

              <button
                type="button"
                onClick={() => onStartEdit(turn.id, turn.content)}
                className="hidden md:flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                title={t('common.edit', 'Edit')}
              >
                <Edit3 className="w-3 h-3" />
                <span>{t('common.edit', 'Edit')}</span>
              </button>

              <button
                type="button"
                onClick={() => onRegenerate(index)}
                className="flex items-center gap-1 hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                title={t('playground.rerun', 'Rerun')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('playground.rerun', 'Rerun')}</span>
              </button>

              <button
                type="button"
                onClick={() => onDelete(turn.id)}
                className={`items-center gap-1 hover:text-rose-700 dark:hover:text-rose-400 transition-colors cursor-pointer ${
                  isActionsExpanded ? 'flex' : 'hidden md:flex'
                }`}
                title={t('playground.deleteTurn', 'Delete')}
              >
                <Trash2 className="w-3 h-3" />
                <span>{t('playground.deleteTurn', 'Delete')}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
