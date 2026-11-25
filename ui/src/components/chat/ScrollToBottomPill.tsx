import React from 'react';
import { ArrowDown } from 'lucide-react';

export interface ScrollToBottomPillProps {
  visible: boolean;
  hasNewContent: boolean;
  label: string;
  onClick: () => void;
}

export const ScrollToBottomPill: React.FC<ScrollToBottomPillProps> = ({
  visible,
  hasNewContent,
  label,
  onClick,
}) => {
  if (!visible) return null;

  return (
    <div className="absolute right-4 bottom-2 z-20 pointer-events-auto">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md bg-[var(--bg-surface)]/90 dark:bg-[var(--bg-surface)]/85 text-[var(--text-primary)] border border-[var(--border-subtle)] shadow-md hover:bg-[var(--bg-surface-hover)] active:scale-95 transition-all text-xs font-medium"
      >
        {hasNewContent && (
          <span className="w-2 h-2 rounded-full bg-[var(--accent-fill)] animate-pulse shrink-0" />
        )}
        <ArrowDown className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
        {hasNewContent && <span className="text-xs truncate max-w-[120px]">{label}</span>}
      </button>
    </div>
  );
};
