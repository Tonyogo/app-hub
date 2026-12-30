import React, { useEffect, useRef, useState } from 'react';
import { Code2, Terminal, Copy, Check, CheckCircle2, XCircle } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { PlaygroundExecutionBlock } from '../../utils/playgroundChatHelper';

export interface CodeExecutionBlockProps {
  blocks: PlaygroundExecutionBlock[];
  isStreaming?: boolean;
}

const CopySnippetButton: React.FC<{ text: string; title: string }> = ({ text, title }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = () => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors px-1.5 py-0.5 rounded-md text-[10px] shrink-0"
      title={title}
    >
      {copied ? (
        <>
          <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
          <span className="text-emerald-700 dark:text-emerald-400">
            {t('playground.copied', 'Copied!')}
          </span>
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          <span>{t('playground.copyTurn', 'Copy')}</span>
        </>
      )}
    </button>
  );
};

export const CodeExecutionBlock: React.FC<CodeExecutionBlockProps> = ({
  blocks,
  isStreaming = false,
}) => {
  const { t } = useTranslation();

  if (!blocks || blocks.length === 0) return null;

  return (
    <div className="my-2 space-y-2 w-full min-w-0">
      {blocks.map((block, idx) => {
        if (block.kind === 'code') {
          const langLabel = (block.language || 'python').toLowerCase();
          const codeText = block.code ?? '';
          const isActiveTail = isStreaming && idx === blocks.length - 1;

          return (
            <div
              key={idx}
              className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--code-bg)] text-xs w-full min-w-0"
            >
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-surface-sub)] border-b border-[var(--border-subtle)] text-[11px] select-none">
                <div className="flex items-center gap-2 min-w-0">
                  <Code2
                    className={`w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 ${
                      isActiveTail ? 'animate-pulse' : ''
                    }`}
                  />
                  <span className="font-medium text-[var(--text-primary)] truncate">
                    {t('playground.codeExecTitle', 'Code Execution')}
                  </span>
                  <span className="px-1.5 py-0.5 rounded font-mono text-[10px] text-[var(--text-muted)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] shrink-0">
                    {langLabel}
                  </span>
                </div>
                {codeText && (
                  <CopySnippetButton text={codeText} title={t('playground.copyCode', 'Copy Code')} />
                )}
              </div>
              <div className="p-3 overflow-x-auto overscroll-x-contain text-[11px] font-mono text-[var(--code-text)] leading-relaxed">
                <pre className="m-0 whitespace-pre">
                  <code>{codeText}</code>
                </pre>
              </div>
            </div>
          );
        }

        const rawOutcome = (block.outcome || '').trim();
        const upperOutcome = rawOutcome.toUpperCase();
        const isOk = !upperOutcome || upperOutcome === 'OK' || upperOutcome.includes('OUTCOME_OK');
        const outputText = block.output ?? '';

        return (
          <div
            key={idx}
            className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] text-xs w-full min-w-0"
          >
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-surface-sub)] border-b border-[var(--border-subtle)] text-[11px] select-none">
              <div className="flex items-center gap-2 min-w-0">
                <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                <span className="font-medium text-[var(--text-secondary)] truncate">
                  {t('playground.codeExecResult', 'Execution Result')}
                </span>
                <span
                  title={rawOutcome || undefined}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                    isOk ? 'ui-badge-success' : 'ui-badge-danger'
                  }`}
                >
                  {isOk ? (
                    <CheckCircle2 className="w-2.5 h-2.5" />
                  ) : (
                    <XCircle className="w-2.5 h-2.5" />
                  )}
                  <span>
                    {isOk
                      ? t('playground.codeExecOk', 'OK')
                      : t('playground.codeExecFailed', 'Failed')}
                  </span>
                </span>
              </div>
              {outputText && (
                <CopySnippetButton text={outputText} title={t('playground.copyTurn', 'Copy')} />
              )}
            </div>
            {outputText && (
              <div className="p-3 bg-[var(--code-bg)] overflow-x-auto overscroll-x-contain max-h-80 overflow-y-auto">
                <pre className="m-0 text-[11px] font-mono text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {outputText}
                </pre>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default CodeExecutionBlock;
