import React from 'react';

export interface ChatPlusTrayItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  activeTone?: 'amber' | 'blue' | 'indigo' | 'rose';
  disabled?: boolean;
  onClick: () => void;
}

export interface ChatPlusTrayProps {
  open: boolean;
  items: ChatPlusTrayItem[];
  topSlot?: React.ReactNode;
}

const TONE_CLASSES: Record<
  NonNullable<ChatPlusTrayItem['activeTone']>,
  { activeBg: string; activeText: string; activeBorder: string }
> = {
  amber: {
    activeBg: 'bg-amber-500/15 dark:bg-amber-500/20',
    activeText: 'text-amber-600 dark:text-amber-400',
    activeBorder: 'border-amber-500/30',
  },
  blue: {
    activeBg: 'bg-sky-500/15 dark:bg-sky-500/20',
    activeText: 'text-sky-600 dark:text-sky-400',
    activeBorder: 'border-sky-500/30',
  },
  indigo: {
    activeBg: 'bg-indigo-500/15 dark:bg-indigo-500/20',
    activeText: 'text-indigo-600 dark:text-indigo-400',
    activeBorder: 'border-indigo-500/30',
  },
  rose: {
    activeBg: 'bg-rose-500/15 dark:bg-rose-500/20',
    activeText: 'text-rose-600 dark:text-rose-400',
    activeBorder: 'border-rose-500/30',
  },
};

export const ChatPlusTray: React.FC<ChatPlusTrayProps> = ({ open, items, topSlot }) => {
  if (!open) return null;

  return (
    <div className="md:hidden border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pt-3 pb-4 transition-all duration-200 ease-out select-none">
      {topSlot && <div className="mb-3">{topSlot}</div>}
      <div className="grid grid-cols-4 gap-3">
        {items.map((item) => {
          const tone = item.activeTone ? TONE_CLASSES[item.activeTone] : TONE_CLASSES.indigo;
          const isActive = Boolean(item.active);

          return (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              onClick={item.onClick}
              className={`flex flex-col items-center justify-center gap-1.5 p-2 rounded-2xl transition-all active:scale-95 disabled:opacity-40 disabled:pointer-events-none ${
                isActive
                  ? `${tone.activeBg} ${tone.activeText} border ${tone.activeBorder}`
                  : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                  isActive
                    ? tone.activeText
                    : 'text-[var(--text-primary)] bg-[var(--bg-surface)] shadow-2xs border border-[var(--border-subtle)]'
                }`}
              >
                {item.icon}
              </div>
              <span className="text-[11px] font-medium tracking-tight text-center leading-tight truncate w-full">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
