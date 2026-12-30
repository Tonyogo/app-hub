import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, Trash2, X } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';

export interface PlaygroundSystemModalProps {
  isOpen: boolean;
  onClose: () => void;
  value: string;
  onChange: (value: string) => void;
}

export const PlaygroundSystemModal: React.FC<PlaygroundSystemModalProps> = ({
  isOpen,
  onClose,
  value,
  onChange,
}) => {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const content = (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-xl flex items-center justify-center p-3 sm:p-4 select-none animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('playground.systemModalTitle', 'System Instructions')}
        className="w-full max-w-2xl ui-card ui-modal-shell overflow-hidden flex flex-col max-h-[88dvh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
              {t('playground.systemModalTitle', 'System Instructions')}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('playground.closeSettings', 'Close')}
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 p-4 min-h-0 flex flex-col bg-[var(--bg-canvas)]">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t(
              'playground.systemInstructionsPlaceholder',
              'Optional system instructions (e.g., You are a senior cloud-native architect, provide concise and accurate code snippets)...'
            )}
            className="w-full flex-1 min-h-[260px] text-base md:text-sm rounded-xl border border-[var(--border-input)] bg-[var(--bg-input)] px-3.5 py-3 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-fill)] focus:ring-2 focus:ring-blue-500/20 resize-none leading-relaxed select-text"
          />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {(() => {
              const countStr = String(value.length);
              const label = t('playground.systemModalChars', '{{count}} chars', {
                count: value.length,
              });
              return label.includes(countStr) ? label : `${countStr} ${label}`;
            })()}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={value.length === 0}
              onClick={() => {
                onChange('');
                textareaRef.current?.focus();
              }}
              className="ui-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('playground.systemModalClear', 'Clear')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="ui-btn-primary px-4 py-1.5 text-xs cursor-pointer"
            >
              {t('playground.closeSettings', 'Close')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
