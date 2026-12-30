import React from 'react';
import {
  Plus,
  Send,
  Square,
  Paperclip,
  SlidersHorizontal,
  Globe,
  X,
  FileText,
  FileCode,
  Braces,
  Terminal,
  Link2,
  AlertTriangle,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { PlaygroundAttachment, formatFileSize } from '../../utils/fileAttachmentHelper';
import { formatSubmitShortcutHint } from '../../utils/playgroundChatHelper';
import { isMobileScreenOrDevice } from '../../utils/mobileViewportHelper';
import { ChatPlusTray, ChatPlusTrayItem } from './ChatPlusTray';
import { ScrollToBottomPill } from './ScrollToBottomPill';

export interface PlaygroundComposerProps {
  textareaRef: React.RefObject<HTMLTextAreaElement>;
  fileInputRef: React.RefObject<HTMLInputElement>;
  toolsPopoverRef: React.RefObject<HTMLDivElement>;
  inputPrompt: string;
  stagedAttachments: ReadonlyArray<PlaygroundAttachment>;
  isStreaming: boolean;
  searchEnabled: boolean;
  urlContextEnabled: boolean;
  codeExecutionEnabled: boolean;
  structuredOutputEnabled: boolean;
  schemaError?: string | null;
  isToolsPopoverOpen: boolean;
  isPlusTrayOpen: boolean;
  plusTrayItems: ChatPlusTrayItem[];
  showScrollToBottom: boolean;
  hasUnreadBelow: boolean;
  onScrollToBottom: () => void;
  onChangePrompt: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  onPromptFocus: () => void;
  onPromptBlur: () => void;
  onFilesSelected: (files: FileList) => void;
  onInlineText: (attachmentId: string) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onPreviewImage: (url: string) => void;
  onTogglePlusTray: () => void;
  onToggleToolsPopover: () => void;
  onCloseToolsPopover: () => void;
  onToggleStructuredOutput: () => void;
  onOpenSchemaModal: () => void;
  onToggleCodeExecution: () => void;
  onToggleSearch: () => void;
  onToggleUrlContext: () => void;
  onSend: () => void;
  onStop: () => void;
}

const ToggleSwitch: React.FC<{
  checked: boolean;
  onClick: () => void;
  activeClass: string;
  ariaLabel: string;
}> = ({ checked, onClick, activeClass, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={onClick}
    className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
      checked ? activeClass : 'bg-zinc-300 dark:bg-zinc-700'
    }`}
  >
    <div
      className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
        checked ? 'translate-x-4' : 'translate-x-0'
      }`}
    />
  </button>
);

export const PlaygroundComposer: React.FC<PlaygroundComposerProps> = ({
  textareaRef,
  fileInputRef,
  toolsPopoverRef,
  inputPrompt,
  stagedAttachments,
  isStreaming,
  searchEnabled,
  urlContextEnabled,
  codeExecutionEnabled,
  structuredOutputEnabled,
  schemaError,
  isToolsPopoverOpen,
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
  onToggleToolsPopover,
  onCloseToolsPopover,
  onToggleStructuredOutput,
  onOpenSchemaModal,
  onToggleCodeExecution,
  onToggleSearch,
  onToggleUrlContext,
  onSend,
  onStop,
}) => {
  const { t } = useTranslation();
  const isMobile = isMobileScreenOrDevice();
  const submitHint = formatSubmitShortcutHint();
  const hasInvalidSchema = structuredOutputEnabled && Boolean(schemaError);
  const canSend =
    (inputPrompt.trim().length > 0 || stagedAttachments.length > 0) && !hasInvalidSchema;

  const activeToolsCount =
    Number(structuredOutputEnabled) +
    Number(codeExecutionEnabled) +
    Number(searchEnabled) +
    Number(urlContextEnabled);

  return (
    <div className="w-full px-3 sm:px-5 pt-2 pb-3 sm:pb-4 bg-[var(--bg-surface)] composer-safe-bottom shrink-0 relative z-20">
      <ScrollToBottomPill
        visible={showScrollToBottom}
        hasNewContent={hasUnreadBelow}
        label={t('playground.newMessagesBelow', 'New messages below')}
        onClick={onScrollToBottom}
      />

      <div className="max-w-[1000px] w-full mx-auto rounded-[20px] ui-composer-shell shadow-sm flex flex-col">
        {/* Invalid JSON Schema Inline Warning */}
        {hasInvalidSchema && (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] rounded-t-[19px] text-[11px] text-[var(--status-danger-text)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-medium">
                {t('playground.schemaInvalidJson', 'Invalid JSON schema')}: {schemaError}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenSchemaModal}
              className="px-2 py-0.5 rounded-md border border-[var(--status-danger-border)] bg-[var(--bg-surface)] text-[var(--status-danger-text)] hover:opacity-90 font-medium shrink-0 cursor-pointer"
            >
              {t('playground.editSchema', 'Edit')}
            </button>
          </div>
        )}

        {/* Attachment Staging Cards */}
        {stagedAttachments.length > 0 && (
          <div
            className={`flex items-center gap-2 px-3.5 pb-2 pt-3 overflow-x-auto scrollbar-thin ${
              hasInvalidSchema ? '' : 'rounded-t-[19px]'
            }`}
          >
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

        {/* Input Row */}
        <div
          onClick={(e) => {
            const target = e.target as HTMLElement | null;
            if (!target?.closest('button, textarea, input')) {
              textareaRef.current?.focus();
            }
          }}
          className="flex items-end gap-1.5 px-2.5 py-2 md:px-4 md:pt-3.5 md:pb-1.5 md:block"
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
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onFocus={onPromptFocus}
            onBlur={onPromptBlur}
            enterKeyHint="enter"
            placeholder={
              isMobile
                ? t('playground.mobilePromptPlaceholder', 'Message...')
                : `${t('playground.promptPlaceholder', 'Type your message...').split('(')[0].trim()} (${submitHint} ${t('playground.ctrlEnterHint', 'to send')})`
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
                title={t('playground.stop', 'Stop')}
                aria-label={t('playground.stop', 'Stop')}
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
                title={t('playground.run', 'Run')}
                aria-label={t('playground.run', 'Run')}
              >
                <Send className="w-3.5 h-3.5 ml-0.5" />
              </button>
            )}
          </div>
        </div>

        {/* Desktop Bottom Action Strip */}
        <div className="hidden md:flex items-center justify-between px-3 pb-2.5 pt-1.5 select-none gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {/* Hidden File Input */}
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

            {/* + Attach files button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-all cursor-pointer shrink-0"
              title={t('playground.attachFiles', 'Attach images or documents')}
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>{t('playground.attachFiles', 'Attach')}</span>
            </button>

            {/* Tools Popover Button (no Thinking toggle here) */}
            <div ref={toolsPopoverRef} className="relative">
              <button
                type="button"
                data-testid="playground-tools-trigger"
                onClick={onToggleToolsPopover}
                aria-expanded={isToolsPopoverOpen}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all cursor-pointer shrink-0 ${
                  isToolsPopoverOpen || activeToolsCount > 0
                    ? 'bg-[var(--bg-surface-hover)] border-[var(--border-hover)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
                title={t('playground.tools', 'Tools')}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{t('playground.tools', 'Tools')}</span>
                {activeToolsCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-[var(--accent-soft-bg)] text-[var(--accent-text)] text-[10px] font-mono">
                    {activeToolsCount}
                  </span>
                )}
              </button>

              {isToolsPopoverOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={onCloseToolsPopover} />
                  <div
                    data-testid="playground-tools-popover"
                    className="absolute left-0 bottom-full mb-1.5 w-72 ui-popover p-3 z-40 text-xs space-y-3 font-sans animate-in fade-in zoom-in-95 duration-150"
                  >
                    <div className="font-semibold text-[var(--text-primary)]">
                      {t('playground.tools', 'Tools')}
                    </div>

                    {/* Structured Outputs */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <Braces className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                        <span className="text-[var(--text-secondary)] truncate">
                          {t('playground.structuredOutputs', 'Structured outputs')}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onCloseToolsPopover();
                            onOpenSchemaModal();
                          }}
                          className="px-1.5 py-0.5 rounded text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft-bg)] transition-colors cursor-pointer"
                        >
                          {t('playground.editSchema', 'Edit')}
                        </button>
                        <ToggleSwitch
                          checked={structuredOutputEnabled}
                          onClick={onToggleStructuredOutput}
                          activeClass="bg-[var(--accent-fill)]"
                          ariaLabel={t('playground.structuredOutputs', 'Structured outputs')}
                        />
                      </div>
                    </div>

                    {/* Code Execution */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <Terminal className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="text-[var(--text-secondary)] truncate">
                          {t('playground.codeExecution', 'Code execution')}
                        </span>
                      </div>
                      <ToggleSwitch
                        checked={codeExecutionEnabled}
                        onClick={onToggleCodeExecution}
                        activeClass="bg-emerald-500"
                        ariaLabel={t('playground.codeExecution', 'Code execution')}
                      />
                    </div>

                    {/* Google Search */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                        <span className="text-[var(--text-secondary)] truncate">
                          {t('playground.googleSearch', 'Google Search')}
                        </span>
                      </div>
                      <ToggleSwitch
                        checked={searchEnabled}
                        onClick={onToggleSearch}
                        activeClass="bg-sky-500"
                        ariaLabel={t('playground.googleSearch', 'Google Search')}
                      />
                    </div>

                    {/* URL Context */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <Link2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span className="text-[var(--text-secondary)] truncate">
                          {t('playground.urlContext', 'URL context')}
                        </span>
                      </div>
                      <ToggleSwitch
                        checked={urlContextEnabled}
                        onClick={onToggleUrlContext}
                        activeClass="bg-indigo-500"
                        ariaLabel={t('playground.urlContext', 'URL context')}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Removable Active Tool Chips */}
            {structuredOutputEnabled && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                  hasInvalidSchema ? 'ui-badge-danger' : 'ui-badge-accent'
                }`}
              >
                <button
                  type="button"
                  onClick={onOpenSchemaModal}
                  className="inline-flex items-center gap-1 hover:opacity-80 cursor-pointer"
                  title={t('playground.editSchema', 'Edit schema')}
                >
                  {hasInvalidSchema ? (
                    <AlertTriangle className="w-3 h-3" />
                  ) : (
                    <Braces className="w-3 h-3" />
                  )}
                  <span>{t('playground.structuredOutputs', 'JSON Schema')}</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleStructuredOutput}
                  className="p-0.5 hover:opacity-75 cursor-pointer"
                  title={t('playground.removeTool', 'Remove tool', { tool: 'Structured outputs' })}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {codeExecutionEnabled && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium ui-badge-success">
                <Terminal className="w-3 h-3" />
                <span>{t('playground.codeExecution', 'Code execution')}</span>
                <button
                  type="button"
                  onClick={onToggleCodeExecution}
                  className="p-0.5 hover:opacity-75 cursor-pointer"
                  title={t('playground.removeTool', 'Remove tool', { tool: 'Code execution' })}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {searchEnabled && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium ui-badge-info">
                <Globe className="w-3 h-3" />
                <span>{t('playground.searchToolChip', 'Google Search')}</span>
                <button
                  type="button"
                  onClick={onToggleSearch}
                  className="p-0.5 hover:opacity-75 cursor-pointer"
                  title={t('playground.removeTool', 'Remove tool', { tool: 'Google Search' })}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {urlContextEnabled && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium ui-badge-neutral">
                <Link2 className="w-3 h-3 text-[var(--accent-text)]" />
                <span>{t('playground.urlContext', 'URL context')}</span>
                <button
                  type="button"
                  onClick={onToggleUrlContext}
                  className="p-0.5 hover:opacity-75 cursor-pointer"
                  title={t('playground.removeTool', 'Remove tool', { tool: 'URL context' })}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>

          {/* Run / Stop Button with Shortcut Hint */}
          <div className="flex items-center gap-2 ml-auto shrink-0">
            {!isStreaming && (
              <span className="hidden lg:inline text-[10px] font-mono text-[var(--text-muted)]">
                {submitHint}
              </span>
            )}
            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="flex items-center space-x-1.5 px-4 py-1.5 rounded-full text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 transition-colors shadow-sm active:scale-95 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{t('playground.stop', 'Stop')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSend}
                disabled={!canSend}
                className="ui-btn-primary rounded-full flex items-center space-x-1.5 px-4 py-1.5 text-xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t('playground.run', 'Run')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Plus Tray underneath composer on mobile */}
      <ChatPlusTray open={isPlusTrayOpen} items={plusTrayItems} />
    </div>
  );
};
