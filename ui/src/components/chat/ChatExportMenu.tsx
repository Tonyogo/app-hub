import React, { useState, useEffect } from 'react';
import { Download, FileText, FileCode, Copy } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';

export interface ChatExportMenuProps {
  disabled?: boolean;
  variant?: 'desktop' | 'mobile';
  testId?: string;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onCopyMarkdown: () => void | Promise<void>;
}

/**
 * Shared export dropdown menu for built-in Discover chats (Playground & Agent Roundtable).
 */
export const ChatExportMenu: React.FC<ChatExportMenuProps> = ({
  disabled = false,
  variant = 'desktop',
  testId,
  onExportMarkdown,
  onExportJson,
  onCopyMarkdown,
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
    }
  }, [disabled, isOpen]);

  const titleLabel = disabled
    ? t('chatExport.emptyDisabledHint', '暂无可导出的对话内容')
    : t('chatExport.exportChat', '导出对话');

  const triggerClass =
    variant === 'mobile'
      ? `ui-header-icon h-8 w-8 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
          isOpen ? 'ui-header-icon-active' : ''
        }`
      : `p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
          isOpen
            ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
            : 'bg-[var(--bg-surface)] dark:bg-white/[0.04] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)]'
        }`;

  return (
    <div className="relative">
      <button
        type="button"
        data-testid={testId}
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className={triggerClass}
        title={titleLabel}
        aria-label={titleLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
      >
        <Download className="w-4 h-4" />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setIsOpen(false)} />
          <div
            role="menu"
            aria-label={t('chatExport.exportChat', '导出对话')}
            className="absolute right-0 top-full mt-1.5 w-52 ui-popover py-1 z-40 text-xs font-sans animate-in fade-in zoom-in-95 duration-150"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onExportMarkdown();
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
            >
              <FileText className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
              <span>{t('chatExport.exportMarkdown', '导出为 Markdown (.md)')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onExportJson();
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
            >
              <FileCode className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span>{t('chatExport.exportJson', '导出为 JSON (.json)')}</span>
            </button>

            <div className="my-1 border-t border-[var(--border-subtle)]" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                void onCopyMarkdown();
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] text-left cursor-pointer transition-colors"
            >
              <Copy className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span>{t('chatExport.copyMarkdown', '复制为 Markdown')}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export default ChatExportMenu;
