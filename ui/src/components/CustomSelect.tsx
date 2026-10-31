import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import type { SelectOptionItem } from '../utils/logPayloadHelpers';

export type { SelectOptionItem };

export interface CustomSelectProps {
  value: string;
  options: SelectOptionItem[];
  onChange: (value: string) => void;
  icon?: React.ReactNode;
  placeholder?: string;
  size?: 'xs' | 'sm' | 'md';
  placement?: 'bottom' | 'top';
  align?: 'left' | 'right';
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
}

const sizeStyles: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'px-2 py-1 text-[11px] rounded-lg gap-1',
  sm: 'px-2.5 py-1.5 text-xs rounded-xl gap-1.5',
  md: 'px-3 py-2 text-xs rounded-xl gap-2',
};

const placementStyles: Record<'bottom' | 'top', string> = {
  top: 'bottom-full mb-1.5',
  bottom: 'top-full mt-1.5',
};

const alignStyles: Record<'left' | 'right', string> = {
  left: 'left-0',
  right: 'right-0',
};

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  options,
  onChange,
  icon,
  placeholder,
  size = 'sm',
  placement = 'bottom',
  align = 'left',
  className = '',
  triggerClassName = '',
  menuClassName = '',
  disabled = false,
  title,
  ariaLabel,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const isDisabled = disabled || options.length === 0;
  const selectedOption =
    options.find((o) => o.value === value) ?? (placeholder ? undefined : options[0]);

  return (
    <div ref={containerRef} className={`relative ${className || 'w-full'}`}>
      <button
        type="button"
        disabled={isDisabled}
        onClick={() => setIsOpen((prev) => !prev)}
        title={title}
        aria-label={ariaLabel || title}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        className={`w-full flex items-center justify-between font-mono bg-[var(--bg-input)] hover:bg-slate-50/80 dark:hover:bg-[var(--bg-surface-hover)] border border-[var(--border-input)] hover:border-slate-400/80 dark:hover:border-[var(--border-hover)] shadow-2xs dark:shadow-none text-[var(--text-primary)] transition-all focus:outline-none focus:ring-1 focus:ring-indigo-500/40 focus:border-indigo-500/80 select-none ${sizeStyles[size]} ${
          isDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
        } ${triggerClassName}`}
      >
        <div className="flex items-center space-x-1.5 min-w-0 truncate">
          {icon && <span className="shrink-0 text-slate-400 dark:text-slate-500">{icon}</span>}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder || '-'}
          </span>
        </div>
        <div className="flex items-center space-x-1 shrink-0">
          {selectedOption?.badge !== undefined && (
            <span className="text-[9px] px-1 py-0.2 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20 hidden sm:inline-block">
              {selectedOption.badge}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
              isOpen ? 'rotate-180 text-indigo-400' : ''
            }`}
          />
        </div>
      </button>

      {isOpen && !isDisabled && (
        <div
          role="listbox"
          className={`absolute z-50 min-w-full w-max max-w-[260px] max-h-60 overflow-y-auto overscroll-contain ui-popover p-1 space-y-0.5 animate-in fade-in zoom-in-95 duration-100 ${placementStyles[placement]} ${alignStyles[align]} ${menuClassName}`}
        >
          {options.map((opt) => {
            const isActive = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => {
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left font-mono text-xs transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold border border-indigo-500/20'
                    : 'text-[var(--text-primary)] hover:bg-slate-100/80 dark:hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                <div className="flex flex-col min-w-0">
                  <span className="truncate">{opt.label}</span>
                  {opt.description && (
                    <span className="text-[10px] text-[var(--text-secondary)] font-normal truncate">
                      {opt.description}
                    </span>
                  )}
                </div>
                <div className="flex items-center space-x-1.5 shrink-0">
                  {opt.badge !== undefined && (
                    <span
                      className={`text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded border transition-colors ${
                        isActive
                          ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-500/40 font-semibold'
                          : 'bg-slate-100 dark:bg-slate-800 text-[var(--text-secondary)] border-slate-200/70 dark:border-slate-700/70'
                      }`}
                    >
                      {opt.badge}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default CustomSelect;
