import React, { useState, useEffect } from 'react';
import { Sparkles, ChevronDown, Copy, Check } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { extractLatestThoughtHeading } from '../../utils/playgroundChatHelper';

export interface ThinkingBlockProps {
  thinking: string;
  defaultExpanded?: boolean;
  isStreaming?: boolean;
  durationMs?: number;
}

export default function ThinkingBlock({
  thinking,
  defaultExpanded = false,
  isStreaming = false,
  durationMs,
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

  return (
    <div className="my-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/70 shadow-2xs overflow-hidden transition-all text-xs font-mono w-full min-w-0 border-amber-500/25 bg-amber-500/[0.04] dark:bg-amber-500/[0.03]">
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
        className="flex items-center justify-between px-3 py-2 bg-amber-500/10 hover:bg-amber-500/15 cursor-pointer transition-colors select-none text-amber-700 dark:text-amber-300"
      >
        <div className="flex items-center space-x-2 min-w-0">
          <Sparkles
            className={`w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0 ${
              isStreaming ? 'animate-pulse' : ''
            }`}
          />
          <span className="font-semibold text-amber-800 dark:text-amber-300 truncate">
            {t('logs.thinking', 'Thinking Process')}
          </span>
          {durationStr && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30 shrink-0">
              {durationStr}
            </span>
          )}
          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30 shrink-0">
            {formattedCount}
          </span>
        </div>

        <button
          onClick={handleCopy}
          className="flex items-center space-x-1 text-amber-700/80 dark:text-amber-300/80 hover:text-amber-900 dark:hover:text-amber-100 text-[10px] px-1.5 py-0.5 rounded-md hover:bg-amber-500/20 transition-colors shrink-0 ml-2"
          title="Copy thinking"
        >
          {copied ? (
            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          <span>{copied ? t('logs.messageCopied', 'Copied!') : t('logs.copyMessage', 'Copy')}</span>
        </button>
      </div>

      {/* Collapsible Body */}
      {expanded && (
        <div className="p-3.5 bg-amber-500/[0.03] dark:bg-slate-950/70 border-t border-amber-500/20 text-[var(--text-secondary)] dark:text-slate-300 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-h-96 overflow-y-auto selection:bg-amber-500/30 min-w-0">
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
        className="thought-panel-footer flex items-center justify-between px-3 py-1.5 bg-amber-500/5 hover:bg-amber-500/10 cursor-pointer transition-colors border-t border-amber-500/15 text-amber-800/90 dark:text-amber-300/90 select-none text-[11px]"
      >
        <div className="flex items-center space-x-1.5 min-w-0 flex-1 mr-2">
          {!expanded && latestHeading ? (
            <span className="font-semibold text-amber-900 dark:text-amber-200 truncate">
              {latestHeading}
            </span>
          ) : (
            <span className="text-amber-700/80 dark:text-amber-400/80 truncate">
              {expanded
                ? t('playground.collapseThoughts', 'Collapse model thoughts')
                : t('playground.expandThoughts', 'Expand to view model thoughts')}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400 transition-transform duration-200 ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </div>
    </div>
  );
}
