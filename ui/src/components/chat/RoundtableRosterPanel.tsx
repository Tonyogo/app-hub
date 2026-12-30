import React, { useMemo } from 'react';
import {
  X,
  Plus,
  Sparkles,
  Globe,
  ArrowUp,
  ArrowDown,
  Edit3,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { resolveTintedTone } from '../../theme/toneHelpers';
import { CustomSelect } from '../CustomSelect';
import {
  DEFAULT_GROUP_CHAT_MAX_TOKENS,
  GROUP_CHAT_MAX_TOKENS_OPTIONS,
  type GroupAgentMember,
  type GroupOrchestrationMode,
} from '../../utils/agentGroupChatHelper';
import { formatThinkingLevelLabel } from '../../utils/modelHelpers';

export interface RoundtableRosterPanelProps {
  isOpen: boolean;
  isCompactPane?: boolean;
  topic: string;
  maxAutoRounds: number;
  maxTokens: number;
  orchestrationMode: GroupOrchestrationMode;
  members: ReadonlyArray<GroupAgentMember>;
  activeSynthesizerId?: string;
  isStreaming: boolean;
  onClose: () => void;
  onChangeTopic: (topic: string) => void;
  onChangeMaxAutoRounds: (rounds: number) => void;
  onChangeMaxTokens: (maxTokens: number) => void;
  onAddMember: () => void;
  onEditMember: (member: GroupAgentMember) => void;
  onToggleMember: (agentId: string) => void;
  onMoveMember: (agentId: string, direction: 'up' | 'down') => void;
  onSingleSpeak: (agentId: string) => void;
}

export const RoundtableRosterPanel: React.FC<RoundtableRosterPanelProps> = ({
  isOpen,
  isCompactPane = false,
  topic,
  maxAutoRounds,
  maxTokens,
  orchestrationMode,
  members,
  activeSynthesizerId,
  isStreaming,
  onClose,
  onChangeTopic,
  onChangeMaxAutoRounds,
  onChangeMaxTokens,
  onAddMember,
  onEditMember,
  onToggleMember,
  onMoveMember,
  onSingleSpeak,
}) => {
  const { t } = useTranslation();

  const roundsOptions = useMemo(
    () => [
      { value: '1', label: t('groupChat.roundsUnit', '1 轮', { n: 1 }) },
      { value: '2', label: t('groupChat.roundsUnit', '2 轮', { n: 2 }) },
      { value: '3', label: t('groupChat.roundsUnit', '3 轮', { n: 3 }) },
      { value: '4', label: t('groupChat.roundsUnit', '4 轮', { n: 4 }) },
    ],
    [t]
  );

  const effectiveMaxTokens = maxTokens || DEFAULT_GROUP_CHAT_MAX_TOKENS;

  const maxTokensOptions = useMemo(() => {
    const values = GROUP_CHAT_MAX_TOKENS_OPTIONS.includes(
      effectiveMaxTokens as (typeof GROUP_CHAT_MAX_TOKENS_OPTIONS)[number]
    )
      ? [...GROUP_CHAT_MAX_TOKENS_OPTIONS]
      : [...GROUP_CHAT_MAX_TOKENS_OPTIONS, effectiveMaxTokens].sort((a, b) => a - b);
    return values.map((val) => ({
      value: String(val),
      label:
        val === DEFAULT_GROUP_CHAT_MAX_TOKENS
          ? `${val.toLocaleString()} (${t('common.default', '默认')})`
          : val.toLocaleString(),
    }));
  }, [effectiveMaxTokens, t]);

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
            ? 'absolute right-0 top-0 bottom-0 z-30 w-80 max-w-[90%] shadow-2xl'
            : 'fixed right-0 top-0 bottom-0 z-30 w-80 max-w-[90vw] shadow-2xl md:static md:w-[308px] md:shadow-none md:z-auto'
        } border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col shrink-0 h-full overflow-hidden select-none mobile-drawer-panel`}
      >
        {/* Header Row: Title, + Add Member, Close */}
        <div className="flex items-center justify-between px-3.5 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shrink-0 gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {t('groupChat.rosterTitle', '在席成员阵容')}
            </span>
            <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] shrink-0">
              {members.length}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onAddMember}
              className="p-1.5 rounded-lg text-[var(--accent-text)] hover:bg-[var(--accent-soft-bg)] transition-colors cursor-pointer"
              title={t('groupChat.addMember', '新增成员')}
              aria-label={t('groupChat.addMember', '新增成员')}
            >
              <Plus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              title={t('playground.closeSettings', 'Close')}
              aria-label={t('playground.closeSettings', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {/* Shared Topic */}
          <div className="px-3.5 py-3.5 space-y-1.5">
            <label className="block text-xs font-semibold text-[var(--text-primary)]">
              {t('groupChat.sessionTopic', '圆桌共享议题 / 背景说明')}
            </label>
            <textarea
              rows={3}
              value={topic}
              onChange={(e) => onChangeTopic(e.target.value)}
              placeholder={t(
                'groupChat.sessionTopicPlaceholder',
                '输入本次圆桌讨论的共享议题、约束条件或背景材料...'
              )}
              className="w-full ui-input p-2.5 text-base md:text-xs font-sans resize-none select-text"
            />
          </div>

          {/* Orchestration & Token Budget */}
          <div className="px-3.5 py-3.5 space-y-3.5">
            {/* Auto Rounds Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[var(--text-primary)]">
                  {t('groupChat.maxAutoRounds', '单次最大自动讨论轮数')}
                </label>
                <span className="text-[10px] px-1.5 py-0.5 rounded-md ui-badge-accent font-medium shrink-0">
                  {orchestrationMode === 'audit_synthesis'
                    ? t('groupChat.modeAuditSynthesis', '分工收口')
                    : t('groupChat.modePhasedDebate', '阶段交锋')}
                </span>
              </div>
              <CustomSelect
                value={String(maxAutoRounds)}
                options={roundsOptions}
                onChange={(val) => onChangeMaxAutoRounds(parseInt(val, 10) || 2)}
              />
            </div>

            {/* Max Output Tokens Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[var(--text-primary)]">
                  {t('groupChat.maxTokens', '单次最大输出长度 (Tokens)')}
                </label>
                <span className="text-[10px] font-mono tabular-nums text-[var(--accent-text)] shrink-0">
                  {effectiveMaxTokens.toLocaleString()}
                </span>
              </div>
              <div data-testid="groupchat-max-tokens-select">
                <CustomSelect
                  value={String(effectiveMaxTokens)}
                  options={maxTokensOptions}
                  onChange={(val) =>
                    onChangeMaxTokens(parseInt(val, 10) || DEFAULT_GROUP_CHAT_MAX_TOKENS)
                  }
                />
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                {t(
                  'groupChat.maxTokensHint',
                  '含思维链推理消耗；开启思考模式或总结时会自动提升至安全下限。'
                )}
              </p>
            </div>
          </div>

          {/* Member Roster Cards */}
          <div className="px-3.5 py-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {t('groupChat.rosterTitle', '在席成员阵容')} ({members.length})
              </span>
              <button
                type="button"
                onClick={onAddMember}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:opacity-80 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('groupChat.addMember', '新增成员')}</span>
              </button>
            </div>

            <div className="space-y-2">
              {members.map((m, index) => {
                const isFirst = index === 0;
                const isLast = index === members.length - 1;

                return (
                  <div
                    key={m.id}
                    className={`p-3 rounded-xl border transition-all ${
                      m.enabled
                        ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] shadow-xs'
                        : 'bg-[var(--bg-surface)] dark:bg-white/[0.02] border-dashed border-[var(--border-subtle)] opacity-60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl ${resolveTintedTone(m.avatarColor).container} flex items-center justify-center text-xs font-bold shrink-0`}
                        >
                          {m.name.slice(0, 1)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {m.name}
                            </span>
                            {m.id === activeSynthesizerId && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/25 font-medium shrink-0">
                                {t('groupChat.synthesizerRoleBadge', '收口')}
                              </span>
                            )}
                            {m.thinkingEnabled && (
                              <span
                                className="inline-flex items-center gap-0.5 text-[9px] px-1 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/25 font-medium shrink-0"
                                title={`${t('groupChat.thinkingLevel', '思考等级')}: ${formatThinkingLevelLabel(m.thinkingLevel)}`}
                              >
                                <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                <span>{formatThinkingLevelLabel(m.thinkingLevel)}</span>
                              </span>
                            )}
                            {m.searchEnabled && (
                              <Globe className="w-3 h-3 text-sky-700 dark:text-sky-400 shrink-0" />
                            )}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                            {m.roleTitle}
                          </div>
                        </div>
                      </div>

                      {/* Enable/Standby Toggle */}
                      <button
                        type="button"
                        onClick={() => onToggleMember(m.id)}
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full border transition-colors shrink-0 cursor-pointer ${
                          m.enabled ? 'ui-badge-success' : 'ui-badge-neutral'
                        }`}
                      >
                        {m.enabled
                          ? t('groupChat.enabled', '在席')
                          : t('groupChat.disabled', '旁听')}
                      </button>
                    </div>

                    {/* Member Controls */}
                    <div className="flex items-center justify-between pt-2.5 mt-2.5 border-t border-[var(--border-subtle)] text-[10px]">
                      <button
                        type="button"
                        disabled={!m.enabled || isStreaming}
                        onClick={() => onSingleSpeak(m.id)}
                        className="text-[var(--accent-text)] hover:opacity-80 disabled:opacity-40 font-medium cursor-pointer disabled:cursor-not-allowed"
                      >
                        {t('groupChat.speakSingle', '让 TA 单独发言')}
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isFirst}
                          onClick={() => onMoveMember(m.id, 'up')}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 cursor-pointer disabled:cursor-not-allowed"
                          aria-label={t('common.moveUp', 'Move up')}
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={isLast}
                          onClick={() => onMoveMember(m.id, 'down')}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 cursor-pointer disabled:cursor-not-allowed"
                          aria-label={t('common.moveDown', 'Move down')}
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditMember(m)}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          title={t('groupChat.editMember', '编辑成员')}
                          aria-label={t('groupChat.editMember', '编辑成员')}
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
