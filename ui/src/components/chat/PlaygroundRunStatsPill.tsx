import React, { useState } from 'react';
import { Gauge } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import {
  computePlaygroundSpeed,
  formatRunDuration,
  type PlaygroundChatTurn,
} from '../../utils/playgroundChatHelper';

export interface PlaygroundRunStatsPillProps {
  turn: PlaygroundChatTurn;
  isStreaming?: boolean;
}

export const PlaygroundRunStatsPill: React.FC<PlaygroundRunStatsPillProps> = ({
  turn,
  isStreaming = false,
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const speed = computePlaygroundSpeed(turn);
  const hasLatency = typeof turn.latencyMs === 'number' && turn.latencyMs > 0;
  const hasTtft = typeof turn.ttftMs === 'number' && turn.ttftMs > 0;
  const hasStatus = typeof turn.statusCode === 'number' && turn.statusCode > 0;
  const hasInput = typeof turn.inputTokens === 'number';
  const hasCached = typeof turn.cachedTokens === 'number' && turn.cachedTokens > 0;
  const hasOutput = typeof turn.outputTokens === 'number';
  const hasThoughts = typeof turn.thoughtsTokens === 'number' && turn.thoughtsTokens > 0;
  const hasAnyToken = hasInput || hasOutput || hasCached || hasThoughts;
  const totalTokens = hasInput || hasOutput ? (turn.inputTokens ?? 0) + (turn.outputTokens ?? 0) : null;

  if (!hasLatency && !hasTtft && !speed && !hasStatus && !hasAnyToken) {
    return null;
  }

  const isStatusOk = hasStatus && (turn.statusCode as number) >= 200 && (turn.statusCode as number) < 300;
  const isStatusErr = hasStatus && (turn.statusCode as number) >= 400;

  return (
    <div
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] hover:border-[var(--border-hover)] text-[10px] font-mono tabular-nums text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer select-none"
      >
        <Gauge
          className={`w-3 h-3 shrink-0 ${
            isStreaming ? 'text-[var(--accent-text)] animate-pulse' : 'text-[var(--text-muted)]'
          }`}
        />
        {hasLatency && <span>{formatRunDuration(turn.latencyMs as number)}</span>}
        {hasTtft && (
          <>
            {hasLatency && <span className="opacity-40">·</span>}
            <span>
              {t('playground.runStatsTtft', 'TTFT')} {formatRunDuration(turn.ttftMs as number)}
            </span>
          </>
        )}
        {speed && speed.tps > 0 && (
          <>
            {(hasLatency || hasTtft) && <span className="opacity-40">·</span>}
            <span className="text-[var(--text-secondary)]">
              {speed.tps.toFixed(1)} tok/s
            </span>
          </>
        )}
        {!hasLatency && !hasTtft && !speed && totalTokens !== null && (
          <span>{totalTokens.toLocaleString()} tok</span>
        )}
        {!hasLatency && !hasTtft && !speed && totalTokens === null && hasStatus && (
          <span
            className={
              isStatusOk
                ? 'text-[var(--status-success-text)]'
                : isStatusErr
                  ? 'text-[var(--status-danger-text)]'
                  : undefined
            }
          >
            HTTP {turn.statusCode}
          </span>
        )}
      </button>

      {open && (
        <div
          role="tooltip"
          className="ui-popover absolute bottom-full left-0 mb-1.5 z-30 min-w-[216px] p-2.5 text-[11px] font-mono tabular-nums pointer-events-none"
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-[var(--border-subtle)] font-sans">
            <span className="font-semibold text-[var(--text-primary)]">
              {t('playground.runStatsTitle', 'Run Stats')}
            </span>
            {isStreaming && (
              <span className="inline-flex items-center gap-1 text-[10px] text-[var(--accent-text)] font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-fill)] animate-pulse" />
                Live
              </span>
            )}
          </div>

          <div className="space-y-1">
            {hasStatus && (
              <StatRow
                label={t('playground.runStatsStatus', 'Status')}
                value={String(turn.statusCode)}
                valueClassName={
                  isStatusOk
                    ? 'text-[var(--status-success-text)]'
                    : isStatusErr
                      ? 'text-[var(--status-danger-text)]'
                      : 'text-[var(--text-primary)]'
                }
              />
            )}
            {hasLatency && (
              <StatRow
                label={t('playground.runStatsDuration', 'Duration')}
                value={formatRunDuration(turn.latencyMs as number)}
              />
            )}
            {hasTtft && (
              <StatRow
                label={t('playground.runStatsTtft', 'TTFT')}
                value={formatRunDuration(turn.ttftMs as number)}
              />
            )}
            {speed && speed.tps > 0 && (
              <StatRow
                label={t('playground.runStatsTps', 'Speed')}
                value={`${speed.tps.toFixed(1)} tok/s`}
              />
            )}
          </div>

          {hasAnyToken && (
            <div className="mt-1.5 pt-1.5 border-t border-[var(--border-subtle)] space-y-1">
              {hasInput && (
                <StatRow
                  label={t('playground.tokenInput', 'Input')}
                  value={(turn.inputTokens as number).toLocaleString()}
                />
              )}
              {hasCached && (
                <StatRow
                  label={t('playground.tokenCached', 'Cached')}
                  value={(turn.cachedTokens as number).toLocaleString()}
                />
              )}
              {hasOutput && (
                <StatRow
                  label={t('playground.tokenOutput', 'Output')}
                  value={(turn.outputTokens as number).toLocaleString()}
                />
              )}
              {hasThoughts && (
                <StatRow
                  label={t('playground.tokenThoughts', 'Thoughts')}
                  value={(turn.thoughtsTokens as number).toLocaleString()}
                />
              )}
              {totalTokens !== null && (
                <StatRow
                  label={t('playground.tokenTotal', 'Total')}
                  value={totalTokens.toLocaleString()}
                  valueClassName="font-semibold text-[var(--text-primary)]"
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function StatRow({
  label,
  value,
  valueClassName = 'text-[var(--text-primary)]',
}: {
  label: string;
  value: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="font-sans text-[var(--text-muted)]">{label}</span>
      <span className={valueClassName}>{value}</span>
    </div>
  );
}

export default PlaygroundRunStatsPill;
