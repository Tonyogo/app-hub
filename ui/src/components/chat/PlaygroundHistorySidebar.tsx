import React, { useState } from 'react';
import {
  MessageSquare,
  Plus,
  Search,
  Trash2,
  X,
  Globe,
  Users,
  Edit3,
  Layers,
  Lightbulb,
  Swords,
  TrendingUp,
  ShieldAlert,
  Scale,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import {
  PlaygroundChatSession,
  deriveSessionTitleFromTurns,
} from '../../utils/playgroundChatHelper';
import {
  PRESET_GROUP_TEMPLATES,
  type GroupChatSession,
  type WorkbenchMode,
} from '../../utils/agentGroupChatHelper';

export interface PlaygroundHistorySidebarProps {
  mode: WorkbenchMode;
  onChangeMode: (mode: WorkbenchMode) => void;
  singleStreaming?: boolean;
  roundtableStreaming?: boolean;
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
  roundtableSessions: ReadonlyArray<GroupChatSession>;
  filteredRoundtableSessions: ReadonlyArray<GroupChatSession>;
  activeRoundtableSessionId: string;
  roundtableSearchQuery: string;
  onChangeRoundtableSearch: (query: string) => void;
  onSelectRoundtableSession: (sessionId: string) => void;
  onCreateRoundtableFromTemplate: (templateId: string) => void;
  onDeleteRoundtableSession: (sessionId: string, e: React.MouseEvent) => void;
  onRenameRoundtableSession: (sessionId: string, title: string) => void;
}

function renderTemplateIcon(templateId: string): React.ReactNode {
  switch (templateId) {
    case 'tech_review':
      return <Layers className="w-3.5 h-3.5" />;
    case 'brainstorm':
      return <Lightbulb className="w-3.5 h-3.5" />;
    case 'debate':
      return <Swords className="w-3.5 h-3.5" />;
    case 'stock_analysis':
      return <TrendingUp className="w-3.5 h-3.5" />;
    case 'stock_risk':
      return <ShieldAlert className="w-3.5 h-3.5" />;
    case 'legal_counsel':
      return <Scale className="w-3.5 h-3.5" />;
    default:
      return <Users className="w-3.5 h-3.5" />;
  }
}

export const PlaygroundHistorySidebar: React.FC<PlaygroundHistorySidebarProps> = ({
  mode,
  onChangeMode,
  singleStreaming = false,
  roundtableStreaming = false,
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
  roundtableSessions,
  filteredRoundtableSessions,
  activeRoundtableSessionId,
  roundtableSearchQuery,
  onChangeRoundtableSearch,
  onSelectRoundtableSession,
  onCreateRoundtableFromTemplate,
  onDeleteRoundtableSession,
  onRenameRoundtableSession,
}) => {
  const { t } = useTranslation();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingText, setRenamingText] = useState('');

  if (!isOpen) return null;

  const isRoundtable = mode === 'roundtable';
  const runningHint = t('playground.modeRunningHint', 'Running in background');

  const handleStartRename = (sessionId: string, currentTitle: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingId(sessionId);
    setRenamingText(currentTitle);
  };

  const handleCommitRename = (sessionId: string) => {
    const trimmed = renamingText.trim();
    if (trimmed) {
      onRenameRoundtableSession(sessionId, trimmed);
    }
    setRenamingId(null);
    setRenamingText('');
  };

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
        {/* Top Segmented Mode Switcher (Always visible on mobile & desktop) */}
        <div className="px-3 pt-3 pb-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shrink-0">
          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label={t('playground.title', 'AI Workbench')}
              className="flex-1 grid grid-cols-2 p-0.5 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'single'}
                data-testid="sidebar-mode-single"
                onClick={() => onChangeMode('single')}
                title={mode !== 'single' && singleStreaming ? runningHint : undefined}
                className={`inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  mode === 'single'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                }`}
              >
                <MessageSquare className="w-3 h-3 shrink-0" />
                <span className="truncate">{t('playground.modeSingle', 'Single')}</span>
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
                data-testid="sidebar-mode-roundtable"
                onClick={() => onChangeMode('roundtable')}
                title={mode !== 'roundtable' && roundtableStreaming ? runningHint : undefined}
                className={`inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  mode === 'roundtable'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                }`}
              >
                <Users className="w-3 h-3 shrink-0" />
                <span className="truncate">{t('playground.modeRoundtable', 'Roundtable')}</span>
                {mode !== 'roundtable' && roundtableStreaming && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] animate-pulse shrink-0"
                    title={runningHint}
                  />
                )}
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer shrink-0"
              title="Close sidebar"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!isRoundtable ? (
          <>
            {/* Single Chat History Header */}
            <div className="p-3 border-b border-[var(--border-subtle)] flex flex-col gap-2 shrink-0 bg-[var(--bg-sidebar)]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-[var(--text-primary)] flex items-center space-x-1.5">
                  <MessageSquare className="w-4 h-4 text-[var(--accent-text)]" />
                  <span>{t('playground.historyTitle', 'Chat History')}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-[var(--accent-soft-bg)] text-[var(--accent-text)] leading-none">
                    {sessions.length}
                  </span>
                </span>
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

            {/* Scrollable Single Sessions List */}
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
          </>
        ) : (
          <>
            {/* Roundtable Header & Preset Template Launcher Grid */}
            <div className="p-3 border-b border-[var(--border-subtle)] flex flex-col gap-2 shrink-0 bg-[var(--bg-sidebar)]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-[var(--text-primary)] flex items-center space-x-1.5">
                  <Users className="w-4 h-4 text-[var(--accent-text)]" />
                  <span>{t('groupChat.title', 'Agent Roundtable')}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-[var(--accent-soft-bg)] text-[var(--accent-text)] leading-none">
                    {roundtableSessions.length}
                  </span>
                </span>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                  {t('groupChat.fromTemplate', 'From Preset Template')}
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {PRESET_GROUP_TEMPLATES.map((tmpl) => (
                    <button
                      key={tmpl.id}
                      type="button"
                      onClick={() => onCreateRoundtableFromTemplate(tmpl.id)}
                      title={`${tmpl.name} — ${tmpl.description}`}
                      className="flex items-start gap-1.5 px-2 py-1.5 rounded-xl text-left bg-[var(--bg-surface)] hover:bg-[var(--accent-soft-bg)] border border-[var(--border-subtle)] hover:border-[var(--accent-soft-border)] transition-all group cursor-pointer"
                    >
                      <span className="w-5 h-5 rounded-md ui-badge-accent flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                        {renderTemplateIcon(tmpl.id)}
                      </span>
                      <span className="text-[10px] font-medium leading-tight text-[var(--text-primary)] line-clamp-2 min-w-0">
                        {tmpl.name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Search Roundtable Sessions */}
              <div className="relative flex items-center mt-0.5">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={roundtableSearchQuery}
                  onChange={(e) => onChangeRoundtableSearch(e.target.value)}
                  placeholder={t('groupChat.searchSessions', 'Search sessions...')}
                  className="w-full ui-input pl-8 pr-7 py-1.5 text-xs font-sans"
                />
                {roundtableSearchQuery && (
                  <button
                    type="button"
                    onClick={() => onChangeRoundtableSearch('')}
                    className="absolute right-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Roundtable Sessions List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
              {filteredRoundtableSessions.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-6 text-center text-xs text-[var(--text-muted)] space-y-1 select-none">
                  <Users className="w-6 h-6 text-[var(--border-hover)] mb-1" />
                  <span>{t('groupChat.noSessions', 'No roundtable sessions yet')}</span>
                </div>
              ) : (
                filteredRoundtableSessions.map((s) => {
                  const isActive = s.id === activeRoundtableSessionId;
                  const isRenaming = renamingId === s.id;
                  const activeCount = s.members.filter((m) => m.enabled).length;

                  return (
                    <div
                      key={s.id}
                      onClick={() => onSelectRoundtableSession(s.id)}
                      className={`group relative flex flex-col px-3 py-2 rounded-xl text-xs transition-all cursor-pointer border ${
                        isActive
                          ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)] font-medium shadow-2xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between min-w-0 mb-1">
                        <div className="flex items-center space-x-1.5 min-w-0 flex-1">
                          <Users
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                            }`}
                          />
                          {isRenaming ? (
                            <input
                              type="text"
                              value={renamingText}
                              autoFocus
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setRenamingText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCommitRename(s.id);
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  setRenamingId(null);
                                  setRenamingText('');
                                }
                              }}
                              onBlur={() => handleCommitRename(s.id)}
                              className="w-full ui-input px-1.5 py-0.5 text-xs text-[var(--text-primary)]"
                            />
                          ) : (
                            <span className="truncate">{s.title}</span>
                          )}
                        </div>

                        {!isRenaming && (
                          <div className="flex items-center space-x-0.5 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity ml-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => handleStartRename(s.id, s.title, e)}
                              className="p-1 rounded hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                              title={t('groupChat.renameSession', 'Rename')}
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => onDeleteRoundtableSession(s.id, e)}
                              className="p-1 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 cursor-pointer"
                              title={t('groupChat.deleteSession', 'Delete Session')}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center space-x-1.5 text-[10px] font-mono text-[var(--text-muted)]">
                        <span>{s.messages.length} msgs</span>
                        <span>•</span>
                        <span>
                          {t('groupChat.activeExpertsShort', '{count} experts', {
                            count: activeCount,
                          })}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
};
