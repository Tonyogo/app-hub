import React from 'react';
import { MessageSquare, Plus, Search, Trash2, X, Globe } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import {
  PlaygroundChatSession,
  deriveSessionTitleFromTurns,
} from '../../utils/playgroundChatHelper';

export interface PlaygroundHistorySidebarProps {
  isOpen: boolean;
  isCompactPane?: boolean;
  sessions: ReadonlyArray<PlaygroundChatSession>;
  filteredSessions: ReadonlyArray<PlaygroundChatSession>;
  activeSessionId: string;
  searchQuery: string;
  onChangeSearch: (query: string) => void;
  onClose: () => void;
  onNewChat: () => void;
  onSelectSession: (session: PlaygroundChatSession) => void;
  onDeleteSession: (sessionId: string, e: React.MouseEvent) => void;
  onClearAll: () => void;
}

export const PlaygroundHistorySidebar: React.FC<PlaygroundHistorySidebarProps> = ({
  isOpen,
  isCompactPane = false,
  sessions,
  filteredSessions,
  activeSessionId,
  searchQuery,
  onChangeSearch,
  onClose,
  onNewChat,
  onSelectSession,
  onDeleteSession,
  onClearAll,
}) => {
  const { t } = useTranslation();

  if (!isOpen) return null;

  return (
    <>
      {/* Mobile / compact-pane backdrop */}
      <div
        className={`${
          isCompactPane ? 'absolute' : 'fixed md:hidden'
        } inset-0 top-0 bottom-0 bg-black/40 backdrop-blur-[1px] z-20 mobile-drawer-backdrop`}
        onClick={onClose}
      />

      <div
        className={`${
          isCompactPane
            ? 'absolute left-0 top-0 bottom-0 z-30 w-72 max-w-[85%] shadow-2xl'
            : 'fixed left-0 top-0 bottom-0 z-30 w-72 max-w-[85vw] shadow-2xl md:static md:w-64 md:shadow-none md:z-auto'
        } border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col shrink-0 h-full select-none mobile-drawer-panel`}
      >
        {/* History Header */}
        <div className="p-3 border-b border-[var(--border-subtle)] flex flex-col gap-2 shrink-0 bg-[var(--bg-sidebar)]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-xs text-[var(--text-primary)] flex items-center space-x-1.5">
              <MessageSquare className="w-4 h-4 text-[var(--accent-text)]" />
              <span>{t('playground.historyTitle', 'Chat History')}</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-[var(--accent-soft-bg)] text-[var(--accent-text)] leading-none">
                {sessions.length}
              </span>
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              title="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* New Chat Button */}
          <button
            type="button"
            onClick={onNewChat}
            className="w-full flex items-center justify-center space-x-1.5 px-3 py-2 ui-btn-primary text-xs cursor-pointer"
            title={t('playground.newChat', 'New Chat')}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('playground.newChat', 'New Chat')}</span>
          </button>

          {/* Search History */}
          <div className="relative flex items-center mt-0.5">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder={t('playground.searchHistoryPlaceholder', 'Search conversations...')}
              className="w-full ui-input pl-8 pr-7 py-1.5 text-xs font-sans"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onChangeSearch('')}
                className="absolute right-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Sessions List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
          {filteredSessions.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-6 text-center text-xs text-[var(--text-muted)] space-y-1 select-none">
              <MessageSquare className="w-6 h-6 text-[var(--border-hover)] mb-1" />
              <span>{t('playground.noHistory', 'No saved conversations yet')}</span>
            </div>
          ) : (
            filteredSessions.map((sessionItem) => {
              const isActive = sessionItem.id === activeSessionId;
              const itemTitle =
                sessionItem.isCustomTitle && sessionItem.title.trim()
                  ? sessionItem.title.trim()
                  : deriveSessionTitleFromTurns(
                      sessionItem.turns,
                      t('playground.untitledChat', 'New Chat')
                    );
              return (
                <div
                  key={sessionItem.id}
                  onClick={() => onSelectSession(sessionItem)}
                  className={`group relative flex flex-col px-3 py-2 rounded-xl text-xs transition-all cursor-pointer border ${
                    isActive
                      ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)] font-medium shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border-transparent'
                  }`}
                >
                  <div className="flex items-center justify-between min-w-0 mb-1">
                    <div className="flex items-center space-x-1.5 min-w-0">
                      <MessageSquare
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                        }`}
                      />
                      <span className="truncate">{itemTitle}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => onDeleteSession(sessionItem.id, e)}
                      className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 p-1 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 transition-all shrink-0 ml-1 cursor-pointer"
                      title={t('playground.deleteSession', 'Delete conversation')}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex items-center space-x-1.5 text-[10px] font-mono text-[var(--text-muted)]">
                    <span className="truncate max-w-[120px]">{sessionItem.model}</span>
                    {sessionItem.searchEnabled && (
                      <span title={t('playground.searchGrounding', 'Google Search Grounding')}>
                        <Globe className="w-2.5 h-2.5 text-blue-500 shrink-0" />
                      </span>
                    )}
                    <span>•</span>
                    <span>
                      {t('playground.turnsCount', '{count} turns').replace(
                        '{count}',
                        String(sessionItem.turns.length)
                      )}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Clear All History Footer */}
        {sessions.length > 0 && (
          <div className="p-2 border-t border-[var(--border-subtle)] shrink-0 bg-[var(--bg-surface)]">
            <button
              type="button"
              onClick={onClearAll}
              className="w-full flex items-center justify-center space-x-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-all cursor-pointer"
              title={t('playground.clearAllHistory', 'Clear All History')}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('playground.clearAllHistory', 'Clear All History')}</span>
            </button>
          </div>
        )}
      </div>
    </>
  );
};
