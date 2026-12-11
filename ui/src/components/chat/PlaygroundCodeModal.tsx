import React from 'react';
import { createPortal } from 'react-dom';
import { Code2, X, Download, Check, Copy } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { PlaygroundCodeLanguage } from '../../utils/playgroundChatHelper';

export interface PlaygroundCodeModalProps {
  isCodeModalOpen: boolean;
  codeLanguage: PlaygroundCodeLanguage;
  codeSnippet: { code: string; filename: string };
  copiedCode: boolean;
  onChangeCodeLanguage: (lang: PlaygroundCodeLanguage) => void;
  onCopyCode: () => void;
  onDownloadCode: () => void;
  onCloseCodeModal: () => void;
  previewImageUrl: string | null;
  onClosePreviewImage: () => void;
}

export const PlaygroundCodeModal: React.FC<PlaygroundCodeModalProps> = ({
  isCodeModalOpen,
  codeLanguage,
  codeSnippet,
  copiedCode,
  onChangeCodeLanguage,
  onCopyCode,
  onDownloadCode,
  onCloseCodeModal,
  previewImageUrl,
  onClosePreviewImage,
}) => {
  const { t } = useTranslation();

  const codeModal = isCodeModalOpen
    ? (() => {
        const content = (
          <div
            className="fixed inset-0 z-50 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-xl flex items-center justify-center p-3 sm:p-4 select-none animate-in fade-in duration-200"
            onClick={onCloseCodeModal}
          >
            <div
              role="dialog"
              aria-modal="true"
              className="w-full max-w-2xl ui-card ui-modal-shell overflow-hidden flex flex-col max-h-[88dvh] animate-in zoom-in-95 duration-200"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
                <div className="flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-[var(--accent-text)]" />
                  <span className="font-semibold text-sm text-[var(--text-primary)]">
                    {t('playground.codeDialogTitle', 'Get Code')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onCloseCodeModal}
                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Language Tabs */}
              <div className="flex items-center gap-2 px-4 pt-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
                {(['curl', 'javascript', 'python'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onChangeCodeLanguage(lang)}
                    className={`pb-2 px-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                      codeLanguage === lang
                        ? 'border-[var(--accent-fill)] text-[var(--accent-text)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {lang === 'curl'
                      ? 'cURL'
                      : lang === 'javascript'
                        ? 'JavaScript (Fetch)'
                        : 'Python (urllib)'}
                  </button>
                ))}
              </div>

              {/* Code Preview */}
              <div className="flex-1 p-4 overflow-y-auto overscroll-contain min-h-0 bg-[var(--bg-canvas)]">
                <pre className="font-mono text-xs text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap break-all p-3 rounded-xl bg-[var(--code-bg)] border border-[var(--border-subtle)] selection:bg-blue-500/30">
                  {codeSnippet.code}
                </pre>
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
                <span className="font-mono text-xs text-[var(--text-muted)]">
                  {codeSnippet.filename}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onDownloadCode}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t('playground.downloadCode', 'Download')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onCopyCode}
                    className="ui-btn-primary flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{t('playground.codeCopied', 'Copied!')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t('playground.copyCode', 'Copy Code')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );

        return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
      })()
    : null;

  const lightboxModal = previewImageUrl
    ? (() => {
        const content = (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 select-none animate-in fade-in duration-200"
            onClick={onClosePreviewImage}
          >
            <div
              className="relative max-w-4xl max-h-[90dvh] flex flex-col items-center"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={onClosePreviewImage}
                className="absolute -top-10 right-0 p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
              <img
                src={previewImageUrl}
                alt="High resolution preview"
                className="max-w-full max-h-[85dvh] object-contain rounded-lg shadow-2xl"
              />
            </div>
          </div>
        );

        return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
      })()
    : null;

  return (
    <>
      {codeModal}
      {lightboxModal}
    </>
  );
};
