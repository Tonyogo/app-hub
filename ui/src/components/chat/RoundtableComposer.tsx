import React from 'react';
import {
  Plus,
  Send,
  Square,
  Paperclip,
  RefreshCw,
  Layers,
  X,
  FileText,
  FileCode,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { GroupAgentMember } from '../../utils/agentGroupChatHelper';
import { PlaygroundAttachment, formatFileSize } from '../../utils/fileAttachmentHelper';
import {
  formatSubmitShortcutHint,
  isPlaygroundSubmitShortcut,
} from '../../utils/playgroundChatHelper';
import { isMobileScreenOrDevice } from '../../utils/mobileViewportHelper';
import { ChatPlusTray, ChatPlusTrayItem } from './ChatPlusTray';
import { ScrollToBottomPill } from './ScrollToBottomPill';

export interface RoundtableComposerProps {
  textareaRef: React.RefObject<HTMLTextAreaElement>;
  fileInputRef: React.RefObject<HTMLInputElement>;
  inputPrompt: string;
  stagedAttachments: ReadonlyArray<PlaygroundAttachment>;
  enabledMembers: ReadonlyArray<GroupAgentMember>;
  isStreaming: boolean;
  speakingStatusText?: string;
  isPlusTrayOpen: boolean;
  plusTrayItems: ChatPlusTrayItem[];
  showScrollToBottom: boolean;
  hasUnreadBelow: boolean;
  onScrollToBottom: () => void;
  onChangePrompt: (value: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  onPromptFocus: () => void;
  onPromptBlur: () => void;
  onFilesSelected: (files: FileList) => void;
  onInlineText: (attachmentId: string) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onPreviewImage: (url: string) => void;
  onTogglePlusTray: () => void;
  onClosePlusTray?: () => void;
  onDiscussAgain: () => void;
  onSummarize: () => void;
  onQuickMention: (agentName: string) => void;
  onSend: () => void;
  onStop: () => void;
}

export const RoundtableComposer: React.FC<RoundtableComposerProps> = ({
  textareaRef,
  fileInputRef,
  inputPrompt,
  stagedAttachments,
  enabledMembers,
  isStreaming,
  speakingStatusText,
  isPlusTrayOpen,
  plusTrayItems,
  showScrollToBottom,
  hasUnreadBelow,
  onScrollToBottom,
  onChangePrompt,
  onKeyDown,
  onPaste,
  onPromptFocus,
  onPromptBlur,
  onFilesSelected,
  onInlineText,
  onRemoveAttachment,
  onPreviewImage,
  onTogglePlusTray,
  onClosePlusTray,
  onDiscussAgain,
  onSummarize,
  onQuickMention,
  onSend,
  onStop,
}) => {
  const { t } = useTranslation();
  const isMobile = isMobileScreenOrDevice();
  const submitHint = formatSubmitShortcutHint();
  const canSend = inputPrompt.trim().length > 0 || stagedAttachments.length > 0;

  const basePlaceholder = t(
    'groupChat.inputPlaceholder',
    '发表主持观点或提出新议题... (@成员名)'
  )
    .split('(')[0]
    .trim();

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (onKeyDown) {
      onKeyDown(e);
      if (e.defaultPrevented) return;
    }
    if (isMobile) return;
    if (isPlaygroundSubmitShortcut(e)) {
      e.preventDefault();
      if (canSend && !isStreaming) {
        onSend();
      }
    }
  };

  return (
    <div className="w-full px-3 sm:px-5 pt-2 pb-3 sm:pb-4 bg-[var(--bg-surface)] composer-safe-bottom shrink-0 relative z-20">
      <ScrollToBottomPill
        visible={showScrollToBottom}
        hasNewContent={hasUnreadBelow}
        label={t('playground.newMessagesBelow', 'New messages below')}
        onClick={onScrollToBottom}
      />

      <div className="max-w-[1000px] w-full mx-auto rounded-[20px] ui-composer-shell shadow-sm flex flex-col">
        {/* Desktop Quick Actions & @Mention Bar */}
        <div className="hidden md:flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-2 border-b border-[var(--border-subtle)] text-xs overflow-x-auto select-none">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isStreaming}
              onClick={onDiscussAgain}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors text-[11px] font-medium shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <RefreshCw className="w-3 h-3 shrink-0" />
              <span>{t('groupChat.quickDiscussAgain', '再讨论一轮')}</span>
            </button>
            <button
              type="button"
              disabled={isStreaming}
              onClick={onSummarize}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors text-[11px] font-medium shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <Layers className="w-3 h-3 shrink-0" />
              <span>{t('groupChat.quickSummarize', '总结圆桌纪要')}</span>
            </button>
          </div>

          {enabledMembers.length > 0 && (
            <div className="flex items-center gap-1 shrink-0 overflow-x-auto">
              <span className="text-[10px] text-[var(--text-muted)] shrink-0 font-medium">@:</span>
              {enabledMembers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onQuickMention(m.name)}
                  className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-colors shrink-0 cursor-pointer"
                >
                  @{m.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Attachment Staging Cards */}
        {stagedAttachments.length > 0 && (
          <div className="flex items-center gap-2 px-3.5 pb-2 pt-3 overflow-x-auto scrollbar-thin">
            {stagedAttachments.map((att) => (
              <div
                key={att.id}
                className="h-14 flex items-center gap-2 px-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs shrink-0 max-w-[220px] relative group"
              >
                {att.category === 'image' && att.dataUrl ? (
                  <div
                    className="w-8 h-8 rounded overflow-hidden shrink-0 cursor-pointer relative"
                    onClick={() => onPreviewImage(att.dataUrl || '')}
                    title={t('playground.viewOriginalImage', 'View original image')}
                  >
                    <img src={att.dataUrl} alt={att.name} className="w-full h-full object-cover" />
                  </div>
                ) : att.category === 'document' ? (
                  <div className="w-8 h-8 rounded ui-badge-danger flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                ) : (
                  <div className="w-8 h-8 rounded ui-badge-accent flex items-center justify-center shrink-0">
                    <FileCode className="w-4 h-4" />
                  </div>
                )}

                <div className="flex flex-col min-w-0 flex-1">
                  <span className="truncate font-medium text-[11px] text-[var(--text-primary)]">
                    {att.name}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)] font-mono">
                    {formatFileSize(att.size)}
                  </span>
                </div>

                {att.category === 'text' && (
                  <button
                    type="button"
                    onClick={() => onInlineText(att.id)}
                    className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft-bg)] text-[var(--accent-text)] hover:opacity-85 cursor-pointer transition-opacity shrink-0"
                    title={t('playground.inlineText', 'Inline text')}
                  >
                    {t('playground.inlineText', 'Inline text')}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  className="p-1 rounded text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 cursor-pointer"
                  title={t('playground.removeAttachment', 'Remove attachment')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Hidden File Input (shared by desktop toolbar button and mobile plus tray) */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,application/pdf,text/*,.txt,.md,.json,.csv,.py,.js,.ts,.tsx,.jsx,.html,.css,.yaml,.yml,.sh,.bash,.zsh,.sql,.xml,.env,.log,.toml,.rs,.go,.java,.c,.cpp,.h"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onFilesSelected(e.target.files);
              e.target.value = '';
            }
          }}
        />

        {/* Input Row */}
        <div
          onClick={(e) => {
            const target = e.target as HTMLElement | null;
            if (!target?.closest('button, textarea, input')) {
              textareaRef.current?.focus();
            }
          }}
          className="flex items-end gap-1.5 px-2.5 py-2 md:px-4 md:pt-3 md:pb-1.5 md:block"
        >
          {/* Mobile [ + ] toggle */}
          <button
            type="button"
            onClick={onTogglePlusTray}
            className="md:hidden p-2 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] shrink-0 transition-colors cursor-pointer"
            title={t('playground.plusTrayLabel', 'More features')}
            aria-label={t('playground.plusTrayLabel', 'More features')}
          >
            <Plus
              className={`w-5 h-5 transition-transform duration-200 ${
                isPlusTrayOpen ? 'rotate-45' : ''
              }`}
            />
          </button>

          <textarea
            ref={textareaRef}
            value={inputPrompt}
            onChange={(e) => onChangePrompt(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            onPaste={onPaste}
            onFocus={onPromptFocus}
            onBlur={onPromptBlur}
            enterKeyHint="enter"
            placeholder={
              isMobile
                ? t('groupChat.mobileInputPlaceholder', 'Share a thought or @mention...')
                : `${basePlaceholder} (${submitHint} ${t('playground.ctrlEnterHint', 'to send')})`
            }
            rows={1}
            className="flex-1 min-w-0 md:w-full text-base md:text-[13px] px-1.5 py-2 md:p-0 bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none leading-6 md:leading-relaxed font-sans"
          />

          {/* Mobile circular Send / Stop button */}
          <div className="md:hidden shrink-0">
            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="w-8 h-8 rounded-full flex items-center justify-center bg-rose-600 text-white shadow-sm active:scale-95 cursor-pointer"
                title={t('groupChat.stopDiscussion', '停止讨论')}
                aria-label={t('groupChat.stopDiscussion', '停止讨论')}
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onPointerDown={(e) => {
                  if (isMobile) {
                    e.preventDefault();
                  }
                }}
                onClick={onSend}
                disabled={!canSend}
                className="ui-btn-primary w-8 h-8 rounded-full flex items-center justify-center disabled:opacity-40 disabled:active:scale-100 cursor-pointer disabled:cursor-not-allowed"
                title={t('common.send', '发送')}
                aria-label={t('common.send', '发送')}
              >
                <Send className="w-3.5 h-3.5 ml-0.5" />
              </button>
            )}
          </div>
        </div>

        {/* Desktop Bottom Action Strip */}
        <div className="hidden md:flex items-center justify-between px-3 pb-2.5 pt-1.5 select-none gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-all cursor-pointer shrink-0"
              title={t('playground.attachFiles', 'Attach images or documents')}
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>{t('playground.attachFiles', 'Attach')}</span>
            </button>

            <span className="hidden xl:inline text-[11px] text-[var(--text-muted)] truncate">
              {t(
                'playground.roundtableAttachmentsHint',
                '支持图片、PDF 与文本附件，随主持人发言发送'
              )}
            </span>
          </div>

          <div className="flex items-center gap-2 ml-auto shrink-0">
            {isStreaming && speakingStatusText ? (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full ui-badge-accent text-[11px] animate-pulse max-w-[260px] truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] shrink-0" />
                <span className="truncate">{speakingStatusText}</span>
              </span>
            ) : !isStreaming ? (
              <span className="hidden lg:inline text-[10px] font-mono text-[var(--text-muted)]">
                {submitHint}
              </span>
            ) : null}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 transition-colors shadow-sm active:scale-95 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{t('groupChat.stopDiscussion', '停止讨论')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSend}
                disabled={!canSend}
                className="ui-btn-primary rounded-full flex items-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t('common.send', '发送')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Plus Tray underneath composer on mobile */}
      <ChatPlusTray
        open={isPlusTrayOpen}
        topSlot={
          enabledMembers.length > 0 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto py-1 px-1 scrollbar-thin">
              <span className="text-[10px] text-[var(--text-muted)] shrink-0 font-medium">@:</span>
              {enabledMembers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onQuickMention(m.name);
                    if (onClosePlusTray) {
                      onClosePlusTray();
                    } else if (isPlusTrayOpen) {
                      onTogglePlusTray();
                    }
                  }}
                  className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-colors shrink-0 cursor-pointer"
                >
                  @{m.name}
                </button>
              ))}
            </div>
          ) : undefined
        }
        items={plusTrayItems}
      />
    </div>
  );
};
