import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown, ArrowRightLeft } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';

export type EffortLevel = 'low' | 'medium' | 'high';
export const EFFORT_LEVELS: EffortLevel[] = ['low', 'medium', 'high'];
export type EffortModelMappings = Record<EffortLevel, Record<string, unknown>>;

export interface EffortSelectorProps {
  effortLevel: EffortLevel;
  effortModelMappings?: EffortModelMappings;
  disabled?: boolean;
  onSelectEffort: (level: EffortLevel) => Promise<void> | void;
  onOpenMappingsConfig: () => void;
}

function SignalBars({ level, className }: { level: EffortLevel; className?: string }) {
  const litCount = level === 'low' ? 1 : level === 'medium' ? 2 : 3;
  const barColor =
    level === 'low' ? 'bg-emerald-500' : level === 'medium' ? 'bg-blue-500' : 'bg-amber-500';
  const dimColor = 'bg-zinc-300 dark:bg-zinc-700/60';

  return (
    <div
      className={`flex items-end space-x-[2.5px] h-[13px] ${className || ''}`}
      aria-hidden="true"
    >
      <span
        className={`w-[3px] h-[5px] rounded-full transition-colors ${litCount >= 1 ? barColor : dimColor}`}
      />
      <span
        className={`w-[3px] h-[9px] rounded-full transition-colors ${litCount >= 2 ? barColor : dimColor}`}
      />
      <span
        className={`w-[3px] h-[13px] rounded-full transition-colors ${litCount >= 3 ? barColor : dimColor}`}
      />
    </div>
  );
}

export const EffortSelector: React.FC<EffortSelectorProps> = ({
  effortLevel,
  effortModelMappings,
  disabled = false,
  onSelectEffort,
  onOpenMappingsConfig,
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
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

  const safeEffortLevel = (
    ['low', 'medium', 'high'].includes(effortLevel) ? effortLevel : 'medium'
  ) as EffortLevel;

  return (
    <div ref={containerRef} className="relative inline-block text-left shrink-0">
      <button
        type="button"
        disabled={disabled || isSwitching}
        onClick={() => setIsOpen(!isOpen)}
        className={`ui-header-pill ui-mobile-capsule-seg h-8 w-auto inline-flex items-center justify-center pl-2.5 pr-2 sm:px-2.5 sm:space-x-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${
          isOpen ? 'ui-header-pill-active' : ''
        } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
        title={`${t('effort.title')}: ${t(`effort.${safeEffortLevel}`)}`}
        aria-label={`${t('effort.title')}: ${t(`effort.${safeEffortLevel}`)}`}
        data-testid="effort-selector-trigger"
      >
        <SignalBars level={safeEffortLevel} />
        <span className="hidden sm:inline font-semibold">{t(`effort.${safeEffortLevel}`)}</span>
        <ChevronDown
          className={`hidden sm:inline w-3 h-3 transition-transform duration-200 opacity-60 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {isOpen && (
        <div
          role="menu"
          className="fixed inset-x-3 top-14 ui-mobile-popover-top sm:mt-1.5 sm:inset-x-auto sm:top-full sm:absolute sm:right-0 md:left-0 md:right-auto sm:w-72 ui-popover z-50 p-1.5 space-y-1 animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center justify-between select-none border-b border-[var(--border-subtle)] mb-1">
            <span>{t('effort.title')}</span>
            <span className="text-[9px] font-normal lowercase opacity-75">{t('effort.label')}</span>
          </div>

          {(['low', 'medium', 'high'] as EffortLevel[]).map((lvl) => {
            const isActive = safeEffortLevel === lvl;
            const ruleCount = Object.keys(effortModelMappings?.[lvl] || {}).length;
            return (
              <button
                key={lvl}
                type="button"
                role="menuitem"
                onClick={async () => {
                  setIsOpen(false);
                  if (safeEffortLevel !== lvl) {
                    setIsSwitching(true);
                    try {
                      await onSelectEffort(lvl);
                    } finally {
                      setIsSwitching(false);
                    }
                  }
                }}
                className={`flex items-start justify-between p-2 rounded-lg text-left transition-colors cursor-pointer w-full group ${
                  isActive
                    ? 'bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)]'
                    : 'hover:bg-[var(--bg-surface-hover)] border border-transparent'
                }`}
                data-testid={`effort-option-${lvl}`}
              >
                <div className="flex items-start space-x-2.5 min-w-0 flex-1">
                  <div className="pt-0.5 shrink-0 flex items-center space-x-1">
                    <SignalBars level={lvl} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs ${
                          isActive
                            ? 'text-[var(--accent-text)] font-semibold'
                            : 'text-[var(--text-primary)] font-semibold'
                        }`}
                      >
                        {t(`effort.${lvl}`)}
                      </span>
                      <span
                        className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded border transition-colors shrink-0 ${
                          isActive
                            ? 'ui-badge-accent font-semibold'
                            : 'bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                        }`}
                      >
                        {t('effort.rulesCount', { count: ruleCount })}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 line-clamp-1">
                      {t(`effort.${lvl}Desc`)}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}

          <div className="h-px bg-[var(--border-subtle)] my-1" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              onOpenMappingsConfig();
            }}
            className="w-full flex items-center justify-center space-x-1.5 px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors font-medium cursor-pointer"
            data-testid="effort-configure-mappings-btn"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>{t('effort.configureMappings')}</span>
          </button>
        </div>
      )}
    </div>
  );
};

export default EffortSelector;
