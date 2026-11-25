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
          MOBILE VIEW (< md): WeChat-Style Chat Bubbles & Touch Actions
          ========================================================================= */}
      <div className="md:hidden w-full flex flex-col py-1">
        {/* User Bubble */}
        {isUser && (
          <div className="flex flex-col items-end w-full">
            {/* Attachments preview */}
            {turn.attachments && turn.attachments.length > 0 && (
              <div className="flex flex-wrap justify-end gap-1.5 mb-1.5 max-w-[85%]">
                {turn.attachments.map((att) => {
                  if (att.category === 'image' && (att.dataUrl || att.base64Data)) {
                    const imgSrc =
                      att.dataUrl || `data:${att.type || 'image/png'};base64,${att.base64Data}`;
                    return (
                      <div
                        key={att.id}
                        onClick={() => onPreviewImage(imgSrc)}
                        className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-black/5 dark:bg-white/5 cursor-pointer max-w-[160px]"
                      >
                        <img
                          src={imgSrc}
                          alt={att.name}
                          className="max-h-32 w-auto object-contain"
                        />
                      </div>
                    );
                  }
                  return (
                    <div
                      key={att.id}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px]"
                    >
                      <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      <span className="font-medium truncate max-w-[120px]">{att.name}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Bubble Body */}
            {isEditing ? (
              <div className="w-full max-w-[90%] space-y-2">
                <textarea
                  value={editingText}
                  onChange={(e) => onChangeEditText(e.target.value)}
                  rows={3}
                  className="w-full text-sm font-mono rounded-xl border border-[var(--accent-fill)] bg-[var(--bg-surface)] p-2.5 text-[var(--text-primary)] focus:outline-none"
                  autoFocus
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="px-3 py-1 rounded-lg text-xs text-[var(--text-secondary)]"
                  >
                    {t('common.cancel', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSaveEdit(turn.id)}
                    className="px-3 py-1 rounded-lg text-xs text-white bg-[var(--accent-fill)] hover:bg-[var(--accent-hover)]"
                  >
                    {t('common.save', 'Save')}
                  </button>
                </div>
              </div>
            ) : (
              <div
                onClick={handleBubbleClick}
                className="ml-auto max-w-[82%] rounded-2xl rounded-tr-sm bg-[var(--accent-fill)] text-white px-3.5 py-2.5 text-[15px] leading-relaxed shadow-xs break-words active:opacity-90 select-text"
              >
                {turn.content}
              </div>
            )}

            {/* Mobile Touch Action Row (Toggled on tap) */}
            {isActionsExpanded && !isEditing && (
              <div className="flex items-center gap-2 mt-1.5 px-1 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs text-xs animate-in fade-in duration-150">
                <button
                  type="button"
                  onClick={() => onCopy(turn.id, turn.content)}
                  className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
                  className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onRegenerate(index)}
                  className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--accent-text)]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(turn.id)}
                  className="p-1 rounded-full text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Assistant Bubble */}
        {!isUser && (
          <div className="flex flex-col items-start w-full">
            {/* Thinking block */}
            {turn.thinking && (
              <div className="w-full max-w-[92%] mb-1.5">
                <ThinkingBlock
                  thinking={turn.thinking}
                  defaultExpanded={!turn.content && !isStreamingTurn}
                  isStreaming={isStreamingTurn}
                  durationMs={turn.latencyMs}
                />
              </div>
            )}

            {/* Bubble Body */}
            <div
              onClick={handleBubbleClick}
              className="mr-auto max-w-[92%] rounded-2xl rounded-tl-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-[15px] leading-relaxed shadow-2xs break-words active:opacity-95"
            >
              {turn.isError ? (
                <div className="flex items-start space-x-2 text-rose-600 dark:text-rose-400 font-mono text-xs whitespace-pre-wrap break-all">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{turn.content}</span>
                </div>
              ) : isRawMode ? (
                <pre className="font-mono text-xs whitespace-pre-wrap break-words text-[var(--text-primary)]">
                  {turn.content}
                </pre>
              ) : turn.content ? (
                <MarkdownContent content={turn.content} isStreaming={isStreamingTurn} />
              ) : isStreamingTurn ? (
                <div className="chat-typing-dots text-[var(--accent-text)] py-1">
                  <span />
                  <span />
                  <span />
                </div>
              ) : (
                <span className="text-[var(--text-muted)] italic text-xs">
                  {t('playground.noContent', 'No content')}
                </span>
              )}

              {turn.groundingMetadata && (
                <GroundingSourcesBlock metadata={turn.groundingMetadata} />
              )}
            </div>

            {/* Subtle Assistant Action Footer (for latest assistant turn or when tapped) */}
            {!isStreamingTurn && (isLatestAssistant || isActionsExpanded) && (
              <div className="flex items-center gap-3 mt-1.5 px-2 text-[11px] text-[var(--text-muted)] select-none">
                {typeof turn.latencyMs === 'number' && (
                  <span className="font-mono text-[10px]">
                    {(turn.latencyMs / 1000).toFixed(1)}s
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onCopy(turn.id, turn.content)}
                  className="flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors"
                >
                  {isCopied ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{t('playground.copyTurn', 'Copy')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRegenerate(index)}
                  className="flex items-center gap-1 hover:text-[var(--accent-text)] transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t('playground.rerun', 'Rerun')}</span>
                </button>
                {isActionsExpanded && (
                  <button
                    type="button"
                    onClick={() => onDelete(turn.id)}
                    className="flex items-center gap-1 hover:text-rose-500 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{t('playground.deleteTurn', 'Delete')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* =========================================================================
          DESKTOP VIEW (>= md): Full-Width AI Studio Workbench Row
          ========================================================================= */}
      <div className="hidden md:block rounded-lg border border-transparent hover:border-[var(--border-subtle)] px-3 py-2.5 transition-colors group/turn relative">
        {/* Top-right floating action pill */}
        <div className="absolute top-2 right-2 opacity-0 group-hover/turn:opacity-100 transition-opacity bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs rounded-lg p-0.5 flex items-center gap-0.5 z-10">
          {/* Inline Edit Toggle */}
          {isEditing ? (
            <button
              type="button"
              onClick={() => onSaveEdit(turn.id)}
              className="p-1 rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
              title="Save edit"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onStartEdit(turn.id, turn.content)}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              title="Edit turn"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Rerun */}
          <button
            type="button"
            onClick={() => onRegenerate(index)}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--accent-text)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
            title="Rerun from here"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* Copy */}
          <button
            type="button"
            onClick={() => onCopy(turn.id, turn.content)}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
            title={t('playground.copyTurn', 'Copy')}
          >
            {isCopied ? (
              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Delete */}
          <button
            type="button"
            onClick={() => onDelete(turn.id)}
            className="p-1 rounded text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
            title={t('playground.deleteTurn', 'Delete')}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Author Header */}
        {showAuthorHeader && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] font-medium mb-1.5 select-none">
            <span className="font-semibold text-[var(--text-primary)]">
              {isUser ? t('playground.userRole', 'User') : t('playground.modelRole', 'Model')}
            </span>
            <span>•</span>
            <span className="font-mono text-[10px]">{timeFormatted}</span>
          </div>
        )}

        {/* Attachments */}
        {turn.attachments && turn.attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {turn.attachments.map((att) => {
              if (att.category === 'image' && (att.dataUrl || att.base64Data)) {
                const imgSrc =
                  att.dataUrl || `data:${att.type || 'image/png'};base64,${att.base64Data}`;
                return (
                  <div
                    key={att.id}
                    onClick={() => onPreviewImage(imgSrc)}
                    className="group relative rounded-lg border border-[var(--border-subtle)] overflow-hidden bg-black/5 dark:bg-white/5 cursor-pointer max-w-[200px]"
                    title={t('playground.viewOriginalImage', 'View original image')}
                  >
                    <img
                      src={imgSrc}
                      alt={att.name}
                      className="max-h-40 w-auto object-contain rounded-lg transition-transform group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Maximize2 className="w-4 h-4 text-white drop-shadow" />
                    </div>
                    <div className="p-1 text-[10px] text-[var(--text-muted)] truncate bg-[var(--bg-surface-sub)]/90 border-t border-[var(--border-subtle)]/50">
                      {att.name} ({formatFileSize(att.size)})
                    </div>
                  </div>
                );
              }
              return (
                <div
                  key={att.id}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                >
                  {att.category === 'document' ? (
                    <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  ) : (
                    <FileCode className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                  )}
                  <span className="font-medium text-[11px] truncate max-w-[150px]">{att.name}</span>
                  <span className="text-[10px] text-[var(--text-muted)] font-mono">
                    {formatFileSize(att.size)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Thinking process card */}
        {turn.thinking && (
          <div className="mb-2">
            <ThinkingBlock
              thinking={turn.thinking}
              defaultExpanded={!turn.content && !isStreamingTurn}
              isStreaming={isStreamingTurn}
              durationMs={turn.latencyMs}
            />
          </div>
        )}

        {/* Turn Body (Inline editor / Raw Mode / Markdown) */}
        {isEditing ? (
          <div className="space-y-2 mt-1">
            <textarea
              value={editingText}
              onChange={(e) => onChangeEditText(e.target.value)}
              rows={3}
              className="w-full text-xs font-mono rounded-lg border border-[var(--accent-soft-border)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-blue-500"
              autoFocus
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSaveEdit(turn.id)}
                className="px-2.5 py-1 rounded-md text-xs font-medium text-white bg-[var(--accent-fill)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                {t('common.save', 'Save')}
              </button>
              <button
                type="button"
                onClick={onCancelEdit}
                className="px-2.5 py-1 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.04] cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
            </div>
          </div>
        ) : turn.isError ? (
          <div className="flex items-start space-x-2 text-rose-600 dark:text-rose-400 font-mono text-xs p-2 rounded bg-rose-500/10 border border-rose-500/20 whitespace-pre-wrap break-all">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{turn.content}</span>
          </div>
        ) : isRawMode ? (
          <pre className="font-mono text-xs whitespace-pre-wrap break-words text-[var(--text-primary)] bg-[var(--bg-surface-sub)]/50 p-2.5 rounded-lg border border-[var(--border-subtle)]">
            {turn.content}
          </pre>
        ) : turn.content ? (
          <MarkdownContent content={turn.content} isStreaming={isStreamingTurn} />
        ) : isStreamingTurn ? (
          <div className="flex items-center space-x-2 py-2 text-[var(--text-muted)] text-xs font-mono">
            <span className="w-2 h-2 rounded-full bg-[var(--accent-fill)] animate-ping shrink-0" />
            <span>{t('playground.sending', 'Generating response...')}</span>
          </div>
        ) : (turn.attachments && turn.attachments.length > 0) || Boolean(turn.thinking) ? null : (
          <span className="text-[var(--text-muted)] italic text-xs">
            {t('playground.noContent', 'No content')}
          </span>
        )}

        {/* Grounding sources */}
        {!isUser && turn.groundingMetadata && (
          <GroundingSourcesBlock metadata={turn.groundingMetadata} />
        )}

        {/* Bottom RunStats pill */}
        {typeof turn.latencyMs === 'number' && (
          <div className="group/stat relative inline-block mt-2">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-mono text-[var(--text-muted)] bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] cursor-default select-none">
              <Clock className="w-3 h-3 text-[var(--text-muted)]" />
              <span>{(turn.latencyMs / 1000).toFixed(1)}s</span>
            </div>

            {/* Hover Popover */}
            <div className="absolute left-0 bottom-full mb-1 hidden group-hover/stat:block p-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-lg z-20 whitespace-nowrap text-[10px] font-mono space-y-1">
              <div>Latency: {turn.latencyMs}ms</div>
              <div>Input tokens: {turn.inputTokens ?? 0}</div>
              <div>Output tokens: {turn.outputTokens ?? 0}</div>
              {speedTokPerSec !== null && <div>Speed: {speedTokPerSec} tok/s</div>}
              {turn.statusCode !== undefined && <div>Status: HTTP {turn.statusCode}</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
