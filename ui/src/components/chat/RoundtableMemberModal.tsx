import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Globe, Sparkles, X } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { resolveTintedTone } from '../../theme/toneHelpers';
import {
  AVATAR_GRADIENT_OPTIONS,
  type GroupAgentMember,
} from '../../utils/agentGroupChatHelper';
import {
  resolveThinkingLevelSetting,
  applyThinkingLevelSetting,
  type PlaygroundThinkingLevelSetting,
} from '../../utils/playgroundChatHelper';

export interface RoundtableMemberModalProps {
  isOpen: boolean;
  editingMember: GroupAgentMember | null;
  formData: Partial<GroupAgentMember>;
  onChangeFormData: (next: Partial<GroupAgentMember>) => void;
  onOpenModelSelector: () => void;
  onSave: () => void;
  onDelete: (agentId: string) => void;
  onClose: () => void;
}

export const RoundtableMemberModal: React.FC<RoundtableMemberModalProps> = ({
  isOpen,
  editingMember,
  formData,
  onChangeFormData,
  onOpenModelSelector,
  onSave,
  onDelete,
  onClose,
}) => {
  const { t } = useTranslation();

  if (!isOpen) return null;

  const currentModel = formData.model?.trim() || 'gemini-flash-latest';
  const thinkingValue = resolveThinkingLevelSetting(
    Boolean(formData.thinkingEnabled),
    formData.thinkingLevel
  );

  // NOTE: Do NOT attach a global Escape key listener here; PlaygroundView owns layered Escape closing.
  const content = (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-xl flex items-center justify-center p-3 sm:p-4 select-none animate-in fade-in duration-200"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          editingMember
            ? t('groupChat.editMember', '编辑成员')
            : t('groupChat.addMember', '新增成员')
        }
        className="w-full max-w-lg ui-card ui-modal-shell overflow-hidden flex flex-col max-h-[88dvh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">
            {editingMember
              ? t('groupChat.editMember', '编辑成员')
              : t('groupChat.addMember', '新增成员')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('playground.closeSettings', 'Close')}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <div className="p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 text-xs bg-[var(--bg-canvas)]">
          {/* Name & Role */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-[var(--text-primary)]">
                {t('groupChat.memberName', '成员名称')} *
              </label>
              <input
                type="text"
                value={formData.name || ''}
                onChange={(e) => onChangeFormData({ ...formData, name: e.target.value })}
                placeholder="如 首席架构师"
                className="w-full ui-input p-2 text-base md:text-xs font-sans select-text"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-[var(--text-primary)]">
                {t('groupChat.roleTitle', '角色头衔')}
              </label>
              <input
                type="text"
                value={formData.roleTitle || ''}
                onChange={(e) => onChangeFormData({ ...formData, roleTitle: e.target.value })}
                placeholder="如 系统高可用架构"
                className="w-full ui-input p-2 text-base md:text-xs font-sans select-text"
              />
            </div>
          </div>

          {/* Avatar Color Picker */}
          <div className="space-y-1.5">
            <label className="font-medium text-[var(--text-primary)]">
              {t('groupChat.avatarColor', '头像渐变配色')}
            </label>
            <div className="flex flex-wrap gap-2">
              {AVATAR_GRADIENT_OPTIONS.map((grad) => {
                const tone = resolveTintedTone(grad);
                return (
                  <button
                    key={grad}
                    type="button"
                    onClick={() => onChangeFormData({ ...formData, avatarColor: grad })}
                    className={`w-7 h-7 rounded-full ${tone.swatch} flex items-center justify-center transition-transform cursor-pointer ${
                      formData.avatarColor === grad
                        ? 'ring-2 ring-blue-500 scale-110 shadow-sm'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                    aria-label={grad}
                  >
                    <span className={`w-2 h-2 rounded-full ${tone.dot}`} />
                  </button>
                );
              })}
            </div>
          </div>

          {/* ModelCard + Unified Thinking Select + Google Search */}
          <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
            {/* ModelCard trigger opening shared PlaygroundModelSelectorModal */}
            <div className="space-y-1.5">
              <label className="font-medium text-[var(--text-primary)]">
                {t('groupChat.model', 'Gemini 模型')}
              </label>
              <button
                type="button"
                onClick={onOpenModelSelector}
                className="w-full text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-hover)] p-3 transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold text-[var(--text-primary)] truncate">
                        {currentModel}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5 font-sans">
                        {t('playground.roundtableSelectModel', '点击选择或搜索模型')}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] shrink-0 transition-colors" />
                </div>
              </button>
            </div>

            {/* Unified Thinking Level Select */}
            <div className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1.5">
              <label
                htmlFor="roundtable-member-thinking-select"
                className="font-medium text-[var(--text-primary)] flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>{t('playground.thinkingLevel', 'Thinking level')}</span>
              </label>
              <div className="relative">
                <select
                  id="roundtable-member-thinking-select"
                  data-testid="roundtable-member-thinking-select"
                  value={thinkingValue}
                  onChange={(e) => {
                    const nextThinking = applyThinkingLevelSetting(
                      e.target.value as PlaygroundThinkingLevelSetting
                    );
                    onChangeFormData({
                      ...formData,
                      thinkingEnabled: nextThinking.thinkingEnabled,
                      thinkingLevel: nextThinking.thinkingLevel,
                    });
                  }}
                  className="w-full ui-input appearance-none pr-8 py-1.5 text-base md:text-xs font-sans cursor-pointer"
                >
                  <option value="off">{t('playground.thinkingOff', 'Off')}</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="xhigh">XHigh</option>
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                {t(
                  'playground.roundtableThinkingHint',
                  'Off 关闭；Low–XHigh 控制推理强度'
                )}
              </p>
            </div>

            {/* Google Search Toggle */}
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <div className="min-w-0">
                <div className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>{t('groupChat.searchEnabled', 'Google 联网搜索 (Web Search)')}</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] leading-snug mt-0.5">
                  {t(
                    'groupChat.searchEnabledDesc',
                    '开启后发言时自动调用 Google 搜索检索最新财报、公告与实时新闻舆情'
                  )}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(formData.searchEnabled)}
                aria-label={t('groupChat.searchEnabled', 'Google 联网搜索 (Web Search)')}
                onClick={() =>
                  onChangeFormData({
                    ...formData,
                    searchEnabled: !formData.searchEnabled,
                  })
                }
                className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                  formData.searchEnabled ? 'bg-sky-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <div
                  className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                    formData.searchEnabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Temperature Slider */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-medium text-[var(--text-primary)]">
                {t('groupChat.temperature', '采样温度')}
              </label>
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                {formData.temperature ?? 0.8}
              </span>
            </div>
            <input
              type="range"
              min="0.0"
              max="2.0"
              step="0.1"
              value={formData.temperature ?? 0.8}
              onChange={(e) =>
                onChangeFormData({
                  ...formData,
                  temperature: parseFloat(e.target.value),
                })
              }
              className="w-full accent-[var(--accent-fill)] cursor-pointer h-1.5 bg-zinc-200 dark:bg-zinc-700 rounded-lg"
            />
          </div>

          {/* System Prompt / Persona */}
          <div className="space-y-1">
            <label className="font-medium text-[var(--text-primary)]">
              {t('groupChat.systemPrompt', '专属人设与职责')}
            </label>
            <textarea
              rows={4}
              value={formData.systemPrompt || ''}
              onChange={(e) =>
                onChangeFormData({
                  ...formData,
                  systemPrompt: e.target.value,
                })
              }
              placeholder={t(
                'groupChat.systemPromptPlaceholder',
                '设定该角色的专业视角、论证风格与核心关切...'
              )}
              className="w-full ui-input p-2.5 text-base md:text-xs font-sans resize-none leading-relaxed select-text"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          {editingMember ? (
            <button
              type="button"
              onClick={() => onDelete(editingMember.id)}
              className="text-rose-700 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300 text-xs font-medium cursor-pointer"
            >
              {t('groupChat.deleteMember', '移除成员')}
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="ui-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
            >
              {t('groupChat.cancel', '取消')}
            </button>
            <button
              type="button"
              disabled={!formData.name?.trim()}
              onClick={onSave}
              className="ui-btn-primary px-4 py-1.5 text-xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {t('groupChat.save', '保存')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
