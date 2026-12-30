import React from 'react';
import {
  ChevronLeft,
  PanelLeft,
  Plus,
  SlidersHorizontal,
  Edit3,
  MoreHorizontal,
  Check,
  Copy,
  Trash2,
  FileText,
  Users,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { PlaygroundSessionTokenBreakdown } from '../../utils/playgroundChatHelper';
import type { WorkbenchMode } from '../../utils/agentGroupChatHelper';
import { ChatExportMenu } from './ChatExportMenu';

export interface PlaygroundHeaderProps {
  mode: WorkbenchMode;
  onChangeMode: (mode: WorkbenchMode) => void;
  singleStreaming?: boolean;
  roundtableStreaming?: boolean;
  roundtableActiveCount?: number;
  roundtableStatusSlot?: React.ReactNode;
  roundtableMobileStatus?: React.ReactNode;
  displayTitle: string;
  effectiveModel: string;
  thinkingEnabled: boolean;
  searchEnabled: boolean;
  hasActiveIndicators?: boolean;
  tokenBreakdown: PlaygroundSessionTokenBreakdown;
  hasTurns: boolean;
  canStartNewChat: boolean;
  isHistoryOpen: boolean;
  isSettingsOpen: boolean;
  isRawMode: boolean;
  isEditingTitle: boolean;
  editingTitleText: string;
  titleInputRef: React.RefObject<HTMLInputElement>;
  isMoreMenuOpen: boolean;
  onMobileBack?: () => void;
  onToggleHistory: () => void;
  onToggleSettings: () => void;
  onStartRename: () => void;
  onChangeEditingTitle: (value: string) => void;
  onSaveTitle: () => void;
  onCancelRename: () => void;
  onNewChat: () => void;
  onToggleMoreMenu: () => void;
  onCloseMoreMenu: () => void;
  onToggleRawMode: () => void;
  onMakeCopy: () => void;
  onClearChat: () => void;
  onDiscussAgain?: () => void;
  onSummarize?: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onCopyMarkdown: () => void;
}

export const PlaygroundHeader: React.FC<PlaygroundHeaderProps> = ({
  mode,
  onChangeMode,
  singleStreaming = false,
  roundtableStreaming = false,
  roundtableActiveCount = 0,
  roundtableStatusSlot,
  roundtableMobileStatus,
  displayTitle,
  effectiveModel,
  thinkingEnabled,
  searchEnabled,
  hasActiveIndicators = false,
  tokenBreakdown,
  hasTurns,
  canStartNewChat,
  isHistoryOpen,
  isSettingsOpen,
  isRawMode,
  isEditingTitle,
  editingTitleText,
  titleInputRef,
  isMoreMenuOpen,
  onMobileBack,
  onToggleHistory,
  onToggleSettings,
  onStartRename,
  onChangeEditingTitle,
  onSaveTitle,
  onCancelRename,
  onNewChat,
  onToggleMoreMenu,
  onCloseMoreMenu,
  onToggleRawMode,
  onMakeCopy,
  onClearChat,
  onDiscussAgain,
  onSummarize,
  onExportMarkdown,
  onExportJson,
  onCopyMarkdown,
}) => {
  const { t } = useTranslation();

  const isRoundtable = mode === 'roundtable';
  const totalTokens = tokenBreakdown.total;
  const showSettingsDot =
    !isRoundtable &&
    !isSettingsOpen &&
    (thinkingEnabled || searchEnabled || hasActiveIndicators);
  const hasOtherModeStreaming = isRoundtable ? singleStreaming : roundtableStreaming;
  const runningHint = t('playground.modeRunningHint', 'Running in background');
  const newActionLabel = isRoundtable
    ? t('groupChat.newRoundtable', 'New Roundtable')
    : t('playground.newChat', 'New Chat');
  const rightDrawerLabel = isRoundtable
    ? t('groupChat.rosterTitle', 'Roster & Members')
    : t('playground.runSettings', 'Run Settings');
  const exportDesktopTestId = isRoundtable
    ? 'groupchat-export-desktop-btn'
    : 'playground-export-desktop-btn';
  const exportMobileTestId = isRoundtable
    ? 'groupchat-export-mobile-btn'
    : 'playground-export-mobile-btn';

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
            className={`relative ui-header-icon h-8 w-8 cursor-pointer ${
              isHistoryOpen ? 'ui-header-icon-active' : ''
            }`}
            title={
              hasOtherModeStreaming
                ? `${t('playground.toggleHistory', 'Toggle history sidebar')} · ${runningHint}`
                : t('playground.toggleHistory', 'Toggle history sidebar')
            }
            aria-label={t('playground.toggleHistory', 'Toggle history sidebar')}
          >
            <PanelLeft className="w-4 h-4" />
            {hasOtherModeStreaming && (
              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] animate-pulse ring-2 ring-[var(--bg-surface)]" />
            )}
          </button>
        </div>

        {/* Center: Title + Subtitle (model or active experts / live speaking status) */}
        <div className="flex flex-col items-center min-w-0 flex-1">
          <span
            onClick={isRoundtable ? onToggleHistory : onStartRename}
            className="text-sm font-semibold tracking-tight text-[var(--text-primary)] truncate max-w-full cursor-pointer"
          >
            {displayTitle}
          </span>
          <button
            type="button"
            onClick={onToggleSettings}
            className="flex items-center gap-1 text-[11px] font-mono text-[var(--text-muted)] truncate max-w-full cursor-pointer"
          >
            {isRoundtable ? (
              roundtableMobileStatus ?? (
                <span className="truncate font-sans">
                  {t('groupChat.activeExpertsShort', '{count} experts', {
                    count: roundtableActiveCount,
                  })}
                </span>
              )
            ) : (
              <>
                {thinkingEnabled && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                )}
                {searchEnabled && (
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
                )}
                <span className="truncate">{effectiveModel}</span>
              </>
            )}
          </button>
        </div>

        {/* Right: Export + New (+) + Right Drawer Toggle */}
        <div className="flex items-center gap-1 shrink-0">
          <ChatExportMenu
            variant="mobile"
            testId={exportMobileTestId}
            disabled={!hasTurns}
            onExportMarkdown={onExportMarkdown}
            onExportJson={onExportJson}
            onCopyMarkdown={onCopyMarkdown}
          />
          <button
            type="button"
            onClick={onNewChat}
            disabled={!isRoundtable && !canStartNewChat}
            className="ui-header-icon h-8 w-8 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            title={newActionLabel}
            aria-label={newActionLabel}
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleSettings}
            className={`relative ui-header-icon h-8 cursor-pointer ${
              isRoundtable ? 'w-auto px-2 gap-1' : 'w-8'
            } ${isSettingsOpen ? 'ui-header-icon-active' : ''}`}
            title={rightDrawerLabel}
            aria-label={rightDrawerLabel}
          >
            {isRoundtable ? (
              <>
                <Users className="w-4 h-4 shrink-0" />
                <span className="text-[11px] font-mono font-semibold tabular-nums leading-none">
                  {roundtableActiveCount}
                </span>
              </>
            ) : (
              <>
                <SlidersHorizontal className="w-4 h-4" />
                {showSettingsDot && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] ring-2 ring-[var(--bg-surface)]" />
                )}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Top Header Bar (Desktop >= md) */}
      <div className="hidden md:flex items-center justify-between px-4 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] select-none shrink-0 gap-2">
        {/* Left: History Toggle + Mode Switcher + Session Title */}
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
            aria-label={t('playground.toggleHistory', 'Toggle history sidebar')}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {/* Unified Single / Roundtable Mode Switcher */}
          <div
            role="tablist"
            aria-label={t('playground.title', 'AI Workbench')}
            className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)] shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single'}
              data-testid="workbench-mode-single"
              onClick={() => onChangeMode('single')}
              title={mode !== 'single' && singleStreaming ? runningHint : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                mode === 'single'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <span>{t('playground.modeSingle', 'Single')}</span>
              {mode !== 'single' && singleStreaming && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] animate-pulse shrink-0"
                  title={runningHint}
                />
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'roundtable'}
              data-testid="workbench-mode-roundtable"
              onClick={() => onChangeMode('roundtable')}
              title={mode !== 'roundtable' && roundtableStreaming ? runningHint : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                mode === 'roundtable'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <span>{t('playground.modeRoundtable', 'Roundtable')}</span>
              {mode !== 'roundtable' && roundtableStreaming && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] animate-pulse shrink-0"
                  title={runningHint}
                />
              )}
            </button>
          </div>

          {isEditingTitle ? (
            <input
              ref={titleInputRef}
              type="text"
              value={editingTitleText}
              onChange={(e) => onChangeEditingTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onSaveTitle();
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  onCancelRename();
                }
              }}
              onBlur={onSaveTitle}
              className="ui-input px-2 py-0.5 text-xs font-semibold w-40 sm:w-56 max-w-full min-w-0"
              autoFocus
            />
          ) : (
            <button
              type="button"
              onClick={onStartRename}
              className="group flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-[var(--bg-surface-hover)] text-xs font-semibold text-[var(--text-primary)] min-w-0 max-w-[260px] lg:max-w-[360px] transition-colors text-left cursor-pointer"
              title={
                isRoundtable
                  ? t('groupChat.renameSession', 'Rename')
                  : t('playground.renameSession', 'Rename chat')
              }
            >
              <span className="truncate">{displayTitle}</span>
              <Edit3 className="w-3 h-3 text-[var(--text-muted)] opacity-60 group-hover:opacity-100 transition-opacity shrink-0" />
            </button>
          )}
        </div>

        {/* Right: Roundtable Status + Token Count HoverCard + New + Export + More Menu (⋯) + Right Drawer Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isRoundtable && roundtableStatusSlot}

          {(totalTokens > 0 || hasTurns) && (
            <div className="group/tok relative hidden sm:block">
              <button
                type="button"
                className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-mono tabular-nums bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] transition-colors cursor-default shrink-0"
                aria-label={t('playground.tokenUsageHeader', 'Token usage')}
              >
                {t('playground.totalTokensBadge', '{count} tokens').replace(
                  '{count}',
                  totalTokens.toLocaleString()
                )}
              </button>

              <div className="pointer-events-none opacity-0 group-hover/tok:opacity-100 group-focus-within/tok:opacity-100 transition-opacity duration-150 absolute right-0 top-full mt-1.5 w-52 ui-popover p-3 z-40 text-[11px]">
                <div className="font-semibold text-[var(--text-primary)] pb-1.5 mb-1.5 border-b border-[var(--border-subtle)]">
                  {t('playground.tokenUsageHeader', 'Token usage')}
                </div>
                <div className="space-y-1 font-mono tabular-nums">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-secondary)] font-sans">
                      {t('playground.tokenTotal', 'Total')}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {tokenBreakdown.total.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-muted)] font-sans">
                      {t('playground.tokenInput', 'Input')}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {tokenBreakdown.input.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-muted)] font-sans">
                      {t('playground.tokenCached', 'Cached')}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {tokenBreakdown.cached.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-muted)] font-sans">
                      {t('playground.tokenOutput', 'Output')}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {tokenBreakdown.output.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-muted)] font-sans">
                      {t('playground.tokenThoughts', 'Thoughts')}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {tokenBreakdown.thoughts.toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* New Session Button */}
          <button
            type="button"
            onClick={onNewChat}
            disabled={!isRoundtable && !canStartNewChat}
            className="p-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface)] dark:bg-white/[0.04] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)] border border-[var(--border-subtle)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            title={newActionLabel}
            aria-label={newActionLabel}
          >
            <Plus className="w-4 h-4" />
          </button>

          {/* Export Chat Menu */}
          <ChatExportMenu
            variant="desktop"
            testId={exportDesktopTestId}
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
              aria-expanded={isMoreMenuOpen}
              aria-haspopup="menu"
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                isMoreMenuOpen
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] border-[var(--border-hover)]'
                  : 'bg-[var(--bg-surface)] dark:bg-white/[0.04] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)]'
              }`}
              title={t('playground.moreOptions', 'More options')}
              aria-label={t('playground.moreOptions', 'More options')}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {isMoreMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={onCloseMoreMenu} />
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1.5 w-52 ui-popover py-1 z-40 text-xs font-sans animate-in fade-in zoom-in-95 duration-150"
                >
                  {/* Copy Conversation Markdown */}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasTurns}
                    onClick={() => {
                      onCloseMoreMenu();
                      onCopyMarkdown();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>{t('chatExport.copyMarkdown', 'Copy as Markdown')}</span>
                  </button>

                  {isRoundtable ? (
                    <>
                      {/* Discuss Again */}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={roundtableStreaming || !onDiscussAgain}
                        onClick={() => {
                          onCloseMoreMenu();
                          onDiscussAgain?.();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>{t('groupChat.quickDiscussAgain', 'Another Round')}</span>
                      </button>

                      {/* Summarize */}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={roundtableStreaming || !onSummarize}
                        onClick={() => {
                          onCloseMoreMenu();
                          onSummarize?.();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>{t('groupChat.quickSummarize', 'Summarize Roundtable')}</span>
                      </button>

                      <div className="my-1 border-t border-[var(--border-subtle)]" />

                      {/* New / Clear Roundtable */}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onCloseMoreMenu();
                          onClearChat();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>{t('groupChat.newRoundtable', 'New Roundtable')}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      {/* Raw Mode Toggle */}
                      <button
                        type="button"
                        role="menuitem"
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
                        role="menuitem"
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
                        role="menuitem"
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
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Toggle Right Drawer (Run Settings or Roundtable Roster) */}
          <button
            type="button"
            onClick={onToggleSettings}
            className={`relative p-1.5 rounded-lg border transition-colors cursor-pointer flex items-center gap-1 ${
              isSettingsOpen
                ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                : 'bg-[var(--bg-surface)] dark:bg-white/[0.04] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)]'
            }`}
            title={rightDrawerLabel}
            aria-label={rightDrawerLabel}
          >
            {isRoundtable ? (
              <>
                <Users className="w-4 h-4 shrink-0" />
                <span className="text-[10px] font-semibold font-mono tabular-nums px-1.5 py-0.5 rounded-full ui-badge-accent leading-none">
                  {roundtableActiveCount}
                </span>
              </>
            ) : (
              <>
                <SlidersHorizontal className="w-4 h-4" />
                {showSettingsDot && (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[var(--accent-fill)] ring-2 ring-[var(--bg-surface)]" />
                )}
              </>
            )}
          </button>
        </div>
      </div>
    </>
  );
};
