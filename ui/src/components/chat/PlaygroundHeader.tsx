import React from 'react';
import {
  ChevronLeft,
  PanelLeft,
  Plus,
  SlidersHorizontal,
  Edit3,
  Code2,
  MoreHorizontal,
  Check,
  Copy,
  Trash2,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { ChatExportMenu } from './ChatExportMenu';

export interface PlaygroundHeaderProps {
  displayTitle: string;
  effectiveModel: string;
  thinkingEnabled: boolean;
  searchEnabled: boolean;
  totalTokens: number | null;
  hasTurns: boolean;
  canStartNewChat: boolean;
  hasSystemInstruction: boolean;
  isSystemBarOpen: boolean;
  isHistoryOpen: boolean;
  isSettingsOpen: boolean;
  isRawMode: boolean;
  hasCustomApiKey: boolean;
  isEditingTitle: boolean;
  editingTitleText: string;
  titleInputRef: React.RefObject<HTMLInputElement>;
  isMoreMenuOpen: boolean;
  onMobileBack?: () => void;
  onToggleHistory: () => void;
  onToggleSettings: () => void;
  onToggleSystemBar: () => void;
  onStartRename: () => void;
  onChangeEditingTitle: (value: string) => void;
  onSaveTitle: () => void;
  onCancelRename: () => void;
  onNewChat: () => void;
  onOpenCodeModal: () => void;
  onToggleMoreMenu: () => void;
  onCloseMoreMenu: () => void;
  onToggleRawMode: () => void;
  onMakeCopy: () => void;
  onClearChat: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onCopyMarkdown: () => void;
}

export const PlaygroundHeader: React.FC<PlaygroundHeaderProps> = ({
  displayTitle,
  effectiveModel,
  thinkingEnabled,
  searchEnabled,
  totalTokens,
  hasTurns,
  canStartNewChat,
  hasSystemInstruction,
  isSystemBarOpen,
  isHistoryOpen,
  isSettingsOpen,
  isRawMode,
  hasCustomApiKey,
  isEditingTitle,
  editingTitleText,
  titleInputRef,
  isMoreMenuOpen,
  onMobileBack,
  onToggleHistory,
  onToggleSettings,
  onToggleSystemBar,
  onStartRename,
  onChangeEditingTitle,
  onSaveTitle,
  onCancelRename,
  onNewChat,
  onOpenCodeModal,
  onToggleMoreMenu,
  onCloseMoreMenu,
  onToggleRawMode,
  onMakeCopy,
  onClearChat,
  onExportMarkdown,
  onExportJson,
  onCopyMarkdown,
}) => {
  const { t } = useTranslation();

  return (
    <>
      {/* Mobile Single Header (< md) */}
      <div className="md:hidden h-12 chat-header-safe-top flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 select-none">
        {/* Left: Back + History Drawer Toggle */}
        <div className="flex items-center gap-1 shrink-0">
          {onMobileBack && (
            <button
              type="button"
              onClick={onMobileBack}
              className="ui-header-icon h-8 w-8 -ml-1.5 cursor-pointer"
              title={t('nav.back', 'Back')}
              aria-label={t('nav.back', 'Back')}
            >
              <ChevronLeft className="w-5 h-5 stroke-[2.25]" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleHistory}
            className={`ui-header-icon h-8 w-8 cursor-pointer ${
              isHistoryOpen ? 'ui-header-icon-active' : ''
            }`}
            title={t('playground.toggleHistory', 'Toggle history sidebar')}
            aria-label={t('playground.toggleHistory', 'Toggle history sidebar')}
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        </div>

        {/* Center: Title + Model subtitle */}
        <div className="flex flex-col items-center min-w-0 flex-1">
          <span
            onClick={onStartRename}
            className="text-sm font-semibold tracking-tight text-[var(--text-primary)] truncate max-w-full cursor-pointer"
          >
            {displayTitle}
          </span>
          <button
            type="button"
            onClick={onToggleSettings}
            className="flex items-center gap-1 text-[11px] font-mono text-[var(--text-muted)] truncate max-w-full"
          >
            {thinkingEnabled && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
            )}
            {searchEnabled && <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />}
            <span className="truncate">{effectiveModel}</span>
          </button>
        </div>

        {/* Right: Export + New Chat (+) + Settings */}
        <div className="flex items-center gap-1 shrink-0">
          <ChatExportMenu
            variant="mobile"
            testId="playground-export-mobile-btn"
            disabled={!hasTurns}
            onExportMarkdown={onExportMarkdown}
            onExportJson={onExportJson}
            onCopyMarkdown={onCopyMarkdown}
          />
          <button
            type="button"
            onClick={onNewChat}
            disabled={!canStartNewChat}
            className="ui-header-icon h-8 w-8 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            title={t('playground.newChat', 'New Chat')}
            aria-label={t('playground.newChat', 'New Chat')}
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleSettings}
            className={`ui-header-icon h-8 w-8 cursor-pointer ${
              isSettingsOpen ? 'ui-header-icon-active' : ''
            }`}
            title={t('playground.runSettings', 'Run Settings')}
            aria-label={t('playground.runSettings', 'Run Settings')}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Top Header Bar (Desktop >= md) */}
      <div className="hidden md:flex items-center justify-between px-4 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] select-none shrink-0 gap-2">
        {/* Left: History Toggle + Editable Title + System Instructions Pill */}
        <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
          <button
            type="button"
            onClick={onToggleHistory}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              isHistoryOpen
                ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                : 'bg-[var(--bg-surface)] dark:bg-white/[0.04] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)]'
            }`}
            title={t('playground.toggleHistory', 'Toggle history sidebar')}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {/* Editable Title */}
          {isEditingTitle ? (
            <input
              ref={titleInputRef}
              type="text"
              value={editingTitleText}
              onChange={(e) => onChangeEditingTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onSaveTitle();
                if (e.key === 'Escape') onCancelRename();
              }}
              onBlur={onSaveTitle}
              className="ui-input px-2 py-0.5 text-xs font-semibold w-28 sm:w-44 max-w-full min-w-0"
              autoFocus
            />
          ) : (
            <button
              type="button"
              onClick={onStartRename}
              className="group flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-[var(--bg-surface-hover)] text-xs font-semibold text-[var(--text-primary)] min-w-0 max-w-[160px] lg:max-w-[280px] transition-colors text-left cursor-pointer"
              title={t('playground.renameSession', 'Rename chat')}
            >
              <span className="truncate">{displayTitle}</span>
              <Edit3 className="w-3 h-3 text-[var(--text-muted)] opacity-60 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0" />
            </button>
          )}

          {/* System Instructions Quick Toggle */}
          <button
            type="button"
            data-testid="playground-system-trigger"
            aria-expanded={isSystemBarOpen}
            onClick={onToggleSystemBar}
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition-colors cursor-pointer shrink-0 ${
              isSystemBarOpen
                ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                : 'bg-[var(--bg-surface)] dark:bg-white/[0.04] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)]'
            }`}
            title={t('playground.systemInstructions', 'System Instructions')}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{t('playground.systemChip', 'System')}</span>
            {hasSystemInstruction && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
            )}
          </button>
        </div>

        {/* Right: Token Badge + New Chat + Get Code + Export + More Menu (⋯) + Run Settings */}
        <div className="flex items-center gap-1.5 shrink-0">
          {totalTokens !== null && (
            <span className="hidden lg:inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-[var(--bg-surface)] dark:bg-white/[0.05] text-[var(--text-secondary)] border border-[var(--border-subtle)] shrink-0">
              {t('playground.totalTokensBadge', '{count} tokens').replace(
                '{count}',
                totalTokens.toLocaleString()
              )}
            </span>
          )}

          {/* New Chat Button */}
          <button
            type="button"
            onClick={onNewChat}
            disabled={!canStartNewChat}
            className="p-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface)] dark:bg-white/[0.04] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)] border border-[var(--border-subtle)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            title={t('playground.newChat', 'New Chat')}
          >
            <Plus className="w-4 h-4" />
          </button>

          {/* Get Code Button */}
          <button
            type="button"
            data-testid="playground-get-code-btn"
            onClick={onOpenCodeModal}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface)] dark:bg-white/[0.04] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)] border border-[var(--border-subtle)] transition-colors cursor-pointer"
            title={t('playground.getCode', 'Get Code')}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{t('playground.getCode', 'Get Code')}</span>
          </button>

          {/* Export Chat Menu */}
          <ChatExportMenu
            variant="desktop"
            testId="playground-export-desktop-btn"
            disabled={!hasTurns}
            onExportMarkdown={onExportMarkdown}
            onExportJson={onExportJson}
            onCopyMarkdown={onCopyMarkdown}
          />

          {/* More Actions Dropdown (⋯) */}
          <div className="relative">
            <button
              type="button"
              onClick={onToggleMoreMenu}
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                isMoreMenuOpen
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] border-[var(--border-hover)]'
                  : 'bg-[var(--bg-surface)] dark:bg-white/[0.04] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)]'
              }`}
              title="More actions"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {isMoreMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={onCloseMoreMenu} />
                <div className="absolute right-0 top-full mt-1.5 w-48 ui-popover py-1 z-40 text-xs font-sans animate-in fade-in zoom-in-95 duration-150">
                  {/* Raw Mode Toggle */}
                  <button
                    type="button"
                    onClick={() => {
                      onToggleRawMode();
                      onCloseMoreMenu();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                  >
                    <span>{t('playground.rawMode', 'Raw Mode')}</span>
                    {isRawMode && <Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
                  </button>

                  {/* Make a copy */}
                  <button
                    type="button"
                    onClick={onMakeCopy}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>{t('playground.makeCopy', 'Make a copy')}</span>
                  </button>

                  <div className="my-1 border-t border-[var(--border-subtle)]" />

                  {/* Clear chat */}
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMoreMenu();
                      onClearChat();
                    }}
                    disabled={!hasTurns}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-left disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('playground.clearChat', 'Clear Chat')}</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Toggle Run Settings Sidebar */}
          <button
            type="button"
            onClick={onToggleSettings}
            className={`relative p-1.5 rounded-lg border transition-colors cursor-pointer ${
              isSettingsOpen
                ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                : 'bg-[var(--bg-surface)] dark:bg-white/[0.04] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)]'
            }`}
            title={t('playground.runSettings', 'Run Settings')}
          >
            <SlidersHorizontal className="w-4 h-4" />
            {(thinkingEnabled || hasCustomApiKey) && !isSettingsOpen && (
              <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[var(--accent-fill)] ring-2 ring-[var(--bg-surface)]" />
            )}
          </button>
        </div>
      </div>
    </>
  );
};
