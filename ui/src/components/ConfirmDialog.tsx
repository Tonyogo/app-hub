import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, HelpCircle, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';

export type ConfirmDialogTone = 'danger' | 'warning' | 'default';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmDialogTone;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = 'warning',
  onConfirm,
  onCancel,
}) => {
  const { t } = useTranslation();

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const badgeClass =
    tone === 'danger'
      ? 'ui-badge-danger'
      : tone === 'warning'
        ? 'ui-badge-warning'
        : 'ui-badge-accent';

  const Icon = tone === 'danger' ? Trash2 : tone === 'warning' ? AlertTriangle : HelpCircle;

  const confirmButtonClass =
    tone === 'danger'
      ? 'px-4 py-2 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer'
      : 'px-4 py-2 ui-btn-primary text-xs cursor-pointer';

  const content = (
    <div
      data-modal-layer="confirm-dialog"
      data-testid="confirm-dialog-backdrop"
      onClick={onCancel}
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-zinc-950/40 dark:bg-black/65 backdrop-blur-sm animate-in fade-in duration-150 font-sans"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message"
        data-testid="confirm-dialog"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md ui-card ui-modal-shell overflow-hidden animate-in zoom-in-95 duration-150"
      >
        <div className="p-5 flex items-start gap-3.5">
          <div
            className={`w-9 h-9 rounded-xl ${badgeClass} flex items-center justify-center shrink-0 mt-0.5`}
          >
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <h3
                id="confirm-dialog-title"
                className="text-sm font-semibold text-[var(--text-primary)] leading-snug"
              >
                {title}
              </h3>
              <button
                type="button"
                onClick={onCancel}
                aria-label={cancelLabel || t('common.cancel', '取消')}
                className="p-1 -mr-1 -mt-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p
              id="confirm-dialog-message"
              className="text-xs text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap"
            >
              {message}
            </p>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] flex items-center justify-end gap-2">
          <button
            type="button"
            data-testid="confirm-dialog-cancel-btn"
            onClick={onCancel}
            className="px-3.5 py-2 ui-btn-secondary text-xs cursor-pointer"
          >
            {cancelLabel || t('common.cancel', '取消')}
          </button>
          <button
            type="button"
            data-testid="confirm-dialog-confirm-btn"
            onClick={onConfirm}
            className={confirmButtonClass}
          >
            {confirmLabel || t('common.confirm', '确认')}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};

export default ConfirmDialog;
