import React from 'react';
import { Sparkles, X } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';

export interface PlaygroundSystemBarProps {
  isOpen: boolean;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
}

export const PlaygroundSystemBar: React.FC<PlaygroundSystemBarProps> = ({
  isOpen,
  value,
  onChange,
  onClose,
}) => {
  const { t } = useTranslation();

  if (!isOpen) return null;

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 sm:px-5 py-3 shrink-0 animate-fadeIn">
      <div className="max-w-[840px] mx-auto space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] select-none">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
            <span>{t('playground.systemInstructions', 'System Instructions')}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            title={t('playground.closeSettings', 'Close')}
            aria-label={t('playground.closeSettings', 'Close')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t(
            'playground.systemInstructionsPlaceholder',
            'Optional system instructions (e.g., You are a senior cloud-native architect, provide concise and accurate code snippets)...'
          )}
          rows={3}
          className="w-full text-base md:text-xs font-mono rounded-xl border border-[var(--border-input)] bg-[var(--bg-input)] px-3 py-2 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-fill)] resize-y leading-relaxed"
        />
      </div>
    </div>
  );
};
