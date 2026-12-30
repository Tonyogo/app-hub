import React from 'react';
import { Sparkles, Code2, GitCompareArrows, Feather, ArrowUpRight } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';

export interface PlaygroundZeroStateProps {
  model: string;
  onSelectPrompt: (prompt: string) => void;
}

export const PlaygroundZeroState: React.FC<PlaygroundZeroStateProps> = ({
  model,
  onSelectPrompt,
}) => {
  const { t } = useTranslation();

  const starterChips = [
    {
      key: 'code',
      icon: Code2,
      prompt: t(
        'playground.starterCode',
        'Implement a robust TypeScript fetchWithRetry wrapper with exponential backoff.'
      ),
    },
    {
      key: 'analysis',
      icon: GitCompareArrows,
      prompt: t(
        'playground.starterAnalysis',
        'Compare Gemini and Claude architecture tradeoffs in reasoning effort and code generation.'
      ),
    },
    {
      key: 'poem',
      icon: Feather,
      prompt: t(
        'playground.starterPoem',
        'Write a 5-character quatrain about edge computing and distributed gateways.'
      ),
    },
  ];

  return (
    <div className="w-full max-w-[1000px] mx-auto px-4 sm:px-6 md:px-8 pt-10 sm:pt-14 pb-6 flex flex-col items-start text-left">
      {model && (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono ui-badge-accent select-none">
          <Sparkles className="w-3 h-3 shrink-0" />
          <span className="truncate max-w-[260px] sm:max-w-none">{model}</span>
        </span>
      )}

      <h2 className="mt-3.5 text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
        {t('playground.starterHeading', 'What would you like to build?')}
      </h2>
      <p className="mt-2 text-sm text-[var(--text-secondary)] max-w-xl leading-relaxed">
        {t(
          'playground.starterDesc',
          'Prompt models, test reasoning effort, execute code, and inspect streaming metrics.'
        )}
      </p>

      <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full">
        {starterChips.map(({ key, icon: Icon, prompt }) => (
          <button
            key={key}
            type="button"
            onClick={() => onSelectPrompt(prompt)}
            className="group flex flex-col items-start justify-between gap-3 p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-hover)] text-left transition-colors cursor-pointer min-w-0"
          >
            <div className="flex items-center justify-between w-full">
              <Icon className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
            </div>
            <span className="text-xs leading-relaxed text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] line-clamp-3 break-words">
              {prompt}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

export default PlaygroundZeroState;
