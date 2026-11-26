import React, { useState } from 'react';
import { Search, ChevronRight, ExternalLink } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { GroundingMetadata } from '../../utils/playgroundChatHelper';

export interface GroundingSourcesBlockProps {
  metadata: GroundingMetadata;
}

export const GroundingSourcesBlock: React.FC<GroundingSourcesBlockProps> = ({ metadata }) => {
  const [expanded, setExpanded] = useState<boolean>(false);
  const { t } = useTranslation();
  const chunks = metadata.groundingChunks || [];
  const queries = metadata.webSearchQueries || [];
  const count = chunks.length || queries.length;

  if (count === 0) return null;

  return (
    <div className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors cursor-pointer select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Search className="w-3 h-3 text-blue-500 shrink-0" />
          <span className="font-semibold">{t('playground.searchSources', 'Sources')}</span>
          <span className="text-[10px] text-[var(--text-muted)] font-mono">({count})</span>
        </div>
        <ChevronRight
          className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-200 shrink-0 ${
            expanded ? 'rotate-90' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="px-3 pb-2.5 pt-1 border-t border-[var(--border-subtle)] space-y-2">
          {queries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-[var(--text-muted)] font-medium">
                {t('playground.searchQueries', 'Search Queries')}:
              </span>
              {queries.map((q, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-blue-500/10 text-blue-600 dark:text-blue-300 border border-blue-500/20"
                >
                  <Search className="w-2.5 h-2.5 opacity-60" />
                  <span>{q}</span>
                </span>
              ))}
            </div>
          )}

          {chunks.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
              {chunks.map((chunk, idx) => {
                const uri = chunk.web?.uri || '';
                const title = chunk.web?.title?.trim() || uri || `Source #${idx + 1}`;
                let hostname = '';
                try {
                  if (uri) hostname = new URL(uri).hostname.replace(/^www\./, '');
                } catch {
                  hostname = '';
                }

                return (
                  <a
                    key={idx}
                    href={uri || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start justify-between gap-2 p-2 rounded-lg bg-[var(--bg-surface)] hover:bg-blue-500/[0.06] border border-[var(--border-subtle)] hover:border-blue-500/30 transition-all text-[11px] group min-w-0"
                    title={title}
                  >
                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="font-medium text-[var(--text-primary)] group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                        {title}
                      </span>
                      {hostname && (
                        <span className="text-[10px] text-[var(--text-muted)] font-mono truncate mt-0.5">
                          {hostname}
                        </span>
                      )}
                    </div>
                    <ExternalLink className="w-3 h-3 text-[var(--text-muted)] group-hover:text-sky-600 dark:group-hover:text-sky-400 shrink-0 mt-0.5" />
                  </a>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
