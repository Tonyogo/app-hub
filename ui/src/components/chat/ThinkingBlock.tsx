import React, { useState, useEffect } from 'react';
import { Sparkles, ChevronDown, Copy, Check } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { extractLatestThoughtHeading } from '../../utils/playgroundChatHelper';

export interface ThinkingBlockProps {
  thinking: string;
  defaultExpanded?: boolean;
  isStreaming?: boolean;
  durationMs?: number;
  variant?: 'default' | 'studio';
}

export default function ThinkingBlock({
  thinking,
  defaultExpanded = false,
  isStreaming = false,
  durationMs,
  variant = 'default',
}: ThinkingBlockProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (defaultExpanded) {
      setExpanded(true);
    }
  }, [defaultExpanded]);

  if (!thinking || typeof thinking !== 'string' || !thinking.trim()) return null;

  const latestHeading = extractLatestThoughtHeading(thinking);
  const charCount = thinking.length;
  const formattedCount = t('logs.thinkingChars', `${charCount} chars`).replace(
    '{count}',
    charCount.toLocaleString()
  );
  const durationStr = typeof durationMs === 'number' ? `${(durationMs / 1000).toFixed(1)}s` : '';

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(thinking);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleToggle = () => {
    setExpanded((prev) => !prev);
  };

  if (variant === 'studio') {
    return (
      <div className="my-1.5 w-full min-w-0">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={handleToggle}
          className="inline-flex items-center gap-2 max-w-full px-3 py-1.5 rounded-full bg-[var(--bg-surface)] dark:bg-white/[0.04] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer select-none"
        >
          <Sparkles
            className={`w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 ${
              isStreaming ? 'animate-pulse' : ''
            }`}
          />
          <span className="font-medium text-[var(--text-primary)] shrink-0">
            {t('playground.thoughtsLabel', 'Thoughts')}
          </span>
          {durationStr && (
            <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
              {durationStr}
            </span>
          )}
          {!expanded && latestHeading && (
            <span className="text-[11px] text-[var(--text-muted)] truncate min-w-0">
              · {latestHeading}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-200 ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>

        {expanded && (
          <div className="mt-2 ml-2 pl-3.5 pr-3 py-2.5 border-l-2 border-[var(--accent-soft-border)] bg-[var(--code-bg)] rounded-r-xl text-xs font-mono text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-h-96 overflow-y-auto min-w-0">
            <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[var(--border-subtle)] select-none">
              <span className="text-[10px] text-[var(--text-muted)]">{formattedCount}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[10px] px-1.5 py-0.5 rounded-md hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer shrink-0"
                title="Copy thinking"
              >
                {copied ? (
                  <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>
                  {copied ? t('logs.messageCopied', 'Copied!') : t('logs.copyMessage', 'Copy')}
                </span>
              </button>
            </div>
            {thinking}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="my-2 rounded-xl border border-[var(--accent-soft-border)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] shadow-2xs overflow-hidden transition-all text-xs font-mono w-full min-w-0">
      {/* Top Header Bar */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleToggle();
          }
        }}
        className="flex items-center justify-between px-3 py-2 bg-[var(--accent-soft-bg)] hover:opacity-95 cursor-pointer transition-opacity select-none text-[var(--accent-text)]"
      >
        <div className="flex items-center space-x-2 min-w-0">
          <Sparkles
            className={`w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 ${
              isStreaming ? 'animate-pulse' : ''
            }`}
          />
          <span className="font-semibold text-[var(--text-primary)] truncate">
            {t('logs.thinking', 'Thinking Process')}
          </span>
          {durationStr && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full ui-badge-accent shrink-0">
              {durationStr}
            </span>
          )}
          <span className="text-[10px] px-1.5 py-0.5 rounded-full ui-badge-accent shrink-0">
            {formattedCount}
          </span>
        </div>

        <button
          onClick={handleCopy}
          className="flex items-center space-x-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[10px] px-1.5 py-0.5 rounded-md hover:bg-[var(--bg-surface-hover)] transition-colors shrink-0 ml-2"
          title="Copy thinking"
        >
          {copied ? (
            <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          <span>{copied ? t('logs.messageCopied', 'Copied!') : t('logs.copyMessage', 'Copy')}</span>
        </button>
      </div>

      {/* Collapsible Body */}
      {expanded && (
        <div className="p-3.5 bg-[var(--code-bg)] border-t border-[var(--border-subtle)] text-[var(--text-secondary)] text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-h-96 overflow-y-auto selection:bg-blue-500/20 min-w-0">
          {thinking}
        </div>
      )}

      {/* Bottom Footer Bar */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleToggle();
          }
        }}
        className="thought-panel-footer flex items-center justify-between px-3 py-1.5 bg-[var(--bg-surface-sub)] hover:bg-[var(--bg-surface-hover)] cursor-pointer transition-colors border-t border-[var(--border-subtle)] text-[var(--text-secondary)] select-none text-[11px]"
      >
        <div className="flex items-center space-x-1.5 min-w-0 flex-1 mr-2">
          {!expanded && latestHeading ? (
            <span className="font-semibold text-[var(--text-primary)] truncate">
              {latestHeading}
            </span>
          ) : (
            <span className="text-[var(--text-muted)] truncate">
              {expanded
                ? t('playground.collapseThoughts', 'Collapse model thoughts')
                : t('playground.expandThoughts', 'Expand to view model thoughts')}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[var(--accent-text)] transition-transform duration-200 ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </div>
    </div>
  );
}
