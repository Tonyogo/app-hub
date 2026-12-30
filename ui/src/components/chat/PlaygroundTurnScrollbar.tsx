import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from '../../i18n/LanguageContext';
import type { PlaygroundChatTurn } from '../../utils/playgroundChatHelper';

export interface TurnScrollbarItem {
  id: string;
  role: 'user' | 'assistant';
  label?: string;
  snippet: string;
}

export interface PlaygroundTurnScrollbarProps {
  turns?: PlaygroundChatTurn[];
  items?: TurnScrollbarItem[];
  activeTurnId?: string | null;
  onJumpToTurn: (turnId: string) => void;
  containerRef?: React.RefObject<HTMLElement>;
}

function getTurnSnippet(turn: PlaygroundChatTurn, fallbackLabel: string): string {
  const singleLine = (turn.content || '').replace(/\s+/g, ' ').trim();
  if (singleLine) {
    return singleLine.length > 56 ? `${singleLine.slice(0, 55)}…` : singleLine;
  }
  const attName = turn.attachments?.[0]?.name?.trim();
  if (attName) return attName;
  if (turn.thinking?.trim()) {
    const cleanThought = turn.thinking.replace(/\s+/g, ' ').trim();
    return cleanThought.length > 56 ? `${cleanThought.slice(0, 55)}…` : cleanThought;
  }
  return fallbackLabel;
}

export const PlaygroundTurnScrollbar: React.FC<PlaygroundTurnScrollbarProps> = ({
  turns,
  items,
  activeTurnId,
  onJumpToTurn,
  containerRef,
}) => {
  const { t } = useTranslation();
  const [observedTurnId, setObservedTurnId] = useState<string | null>(null);

  const resolvedItems = useMemo<TurnScrollbarItem[]>(() => {
    if (items !== undefined) return items;
    const list = turns ?? [];
    return list.map((turn, idx) => {
      const label =
        turn.role === 'user'
          ? t('playground.userRole', 'User')
          : t('playground.modelRole', 'Model');
      return {
        id: turn.id,
        role: turn.role,
        label,
        snippet: getTurnSnippet(turn, `${label} #${idx + 1}`),
      };
    });
  }, [items, turns, t]);

  useEffect(() => {
    if (activeTurnId !== undefined) return;
    const container = containerRef?.current;
    if (!container || resolvedItems.length < 2) return;

    let rafId: number | null = null;
    const updateActiveTurn = () => {
      rafId = null;
      const containerRect = container.getBoundingClientRect();
      const targetY = containerRect.top + Math.min(120, containerRect.height * 0.25);
      const nodes = container.querySelectorAll<HTMLElement>('[data-turn-id]');
      let bestId: string | null = null;
      let bestDist = Number.POSITIVE_INFINITY;

      nodes.forEach((node) => {
        const rect = node.getBoundingClientRect();
        const dist = Math.abs(rect.top - targetY);
        if (dist < bestDist) {
          bestDist = dist;
          bestId = node.getAttribute('data-turn-id');
        }
      });

      if (bestId) {
        setObservedTurnId(bestId);
      }
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateActiveTurn);
    };

    updateActiveTurn();
    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [activeTurnId, containerRef, resolvedItems]);

  if (resolvedItems.length < 2) return null;

  const currentActiveId =
    activeTurnId ?? observedTurnId ?? resolvedItems[resolvedItems.length - 1]?.id ?? null;

  return (
    <nav
      aria-label="Conversation turns"
      className="hidden lg:flex flex-col items-end justify-center gap-1.5 absolute right-2 top-1/2 -translate-y-1/2 z-20 max-h-[68%] py-2 px-1 select-none"
    >
      {resolvedItems.map((item, idx) => {
        const isUser = item.role === 'user';
        const isActive = item.id === currentActiveId;
        const roleLabel =
          item.label ||
          (isUser ? t('playground.userRole', 'User') : t('playground.modelRole', 'Model'));
        const snippet = item.snippet || `${roleLabel} #${idx + 1}`;

        return (
          <button
            key={item.id}
            type="button"
            aria-label={`${roleLabel}: ${snippet}`}
            aria-current={isActive ? 'location' : undefined}
            onClick={() => onJumpToTurn(item.id)}
            className="group relative flex items-center justify-end w-6 h-2.5 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-fill)] rounded"
          >
            <span
              className={`block h-[2.5px] rounded-full transition-all duration-150 ${
                isActive
                  ? 'w-5 bg-[var(--accent-fill)]'
                  : isUser
                    ? 'w-3.5 bg-[var(--text-muted)] opacity-55 group-hover:w-5 group-hover:opacity-100 group-hover:bg-[var(--text-primary)]'
                    : 'w-2.5 bg-[var(--border-hover)] group-hover:w-4 group-hover:bg-[var(--text-secondary)]'
              }`}
            />
            <div className="ui-popover pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150 absolute right-full mr-2.5 top-1/2 -translate-y-1/2 w-56 px-2.5 py-1.5 text-left z-30">
              <div
                className={`text-[10px] font-semibold ${
                  isUser ? 'text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'
                }`}
              >
                {roleLabel}
              </div>
              <div className="text-[11px] text-[var(--text-primary)] truncate mt-0.5">{snippet}</div>
            </div>
          </button>
        );
      })}
    </nav>
  );
};

export default PlaygroundTurnScrollbar;
