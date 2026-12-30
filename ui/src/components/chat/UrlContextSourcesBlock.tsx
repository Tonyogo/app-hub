import React, { useState } from 'react';
import { Globe, ChevronRight, ExternalLink, CheckCircle2, XCircle } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { PlaygroundUrlContextMetadata } from '../../utils/playgroundChatHelper';

export interface UrlContextSourcesBlockProps {
  metadata: PlaygroundUrlContextMetadata;
}

function parseSafeHttpUrl(rawUrl: string): { safeHref: string | null; hostname: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { safeHref: null, hostname: '' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return {
        safeHref: parsed.href,
        hostname: parsed.hostname.replace(/^www\./, ''),
      };
    }
    return { safeHref: null, hostname: '' };
  } catch {
    return { safeHref: null, hostname: '' };
  }
}

export const UrlContextSourcesBlock: React.FC<UrlContextSourcesBlockProps> = ({ metadata }) => {
  const [expanded, setExpanded] = useState(false);
  const { t } = useTranslation();
  const items = metadata?.urlMetadata || [];

  if (items.length === 0) return null;

  return (
    <div className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] text-xs overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Globe className="w-3 h-3 text-[var(--accent-text)] shrink-0" />
          <span className="font-semibold">
            {t('playground.urlContextSources', 'URL Context Sources')}
          </span>
          <span className="text-[10px] text-[var(--text-muted)] font-mono">({items.length})</span>
        </div>
        <ChevronRight
          className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-200 shrink-0 ${
            expanded ? 'rotate-90' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="px-3 pb-2.5 pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
          {items.map((item, idx) => {
            const rawUrl = item.retrievedUrl || '';
            const { safeHref, hostname } = parseSafeHttpUrl(rawUrl);
            const rawStatus = (item.urlRetrievalStatus || '').trim();
            const upperStatus = rawStatus.toUpperCase();
            const isRetrieved =
              !upperStatus || upperStatus.includes('SUCCESS') || upperStatus.includes('OK');

            const statusBadge = (
              <span
                title={rawStatus || undefined}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                  isRetrieved ? 'ui-badge-success' : 'ui-badge-danger'
                }`}
              >
                {isRetrieved ? (
                  <CheckCircle2 className="w-2.5 h-2.5" />
                ) : (
                  <XCircle className="w-2.5 h-2.5" />
                )}
                <span>
                  {isRetrieved
                    ? t('playground.urlContextRetrieved', 'Retrieved')
                    : t('playground.urlContextFailed', 'Failed')}
                </span>
              </span>
            );

            if (safeHref) {
              return (
                <a
                  key={idx}
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--border-hover)] transition-colors text-[11px] group min-w-0"
                  title={rawUrl}
                >
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-text)] truncate">
                      {hostname || rawUrl}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)] font-mono truncate mt-0.5">
                      {rawUrl}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {statusBadge}
                    <ExternalLink className="w-3 h-3 text-[var(--text-muted)] group-hover:text-[var(--accent-text)] shrink-0" />
                  </div>
                </a>
              );
            }

            return (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] min-w-0"
                title={rawUrl}
              >
                <span className="text-[10px] text-[var(--text-muted)] font-mono truncate min-w-0 flex-1">
                  {rawUrl}
                </span>
                {statusBadge}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default UrlContextSourcesBlock;
