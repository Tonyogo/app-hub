import React, { useState, useEffect, useRef } from 'react';
import { Monitor, Sun, Moon, Check } from 'lucide-react';
import { useTheme, ThemeMode } from '../theme/ThemeContext';
import { useTranslation } from '../i18n/LanguageContext';

export interface ThemeSwitcherProps {
  variant?: 'sidebar' | 'header' | 'login' | 'menu';
  isCollapsed?: boolean;
}

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({
  variant = 'header',
  isCollapsed = false,
}) => {
  const { theme, setTheme, toggleTheme } = useTheme();
  const { t } = useTranslation();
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
        e.stopPropagation();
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

  const getLabel = (mode: ThemeMode = theme) => {
    if (mode === 'light') return t('nav.themeLight', '浅色模式');
    if (mode === 'dark') return t('nav.themeDark', '深色模式');
    return t('nav.themeSystem', '跟随系统');
  };

  const renderIcon = (mode: ThemeMode, sizeClass = 'w-4 h-4') => {
    if (mode === 'light') {
      return <Sun className={`${sizeClass} shrink-0 text-amber-600 dark:text-amber-400`} />;
    }
    if (mode === 'dark') {
      return <Moon className={`${sizeClass} shrink-0 text-[var(--accent-text)]`} />;
    }
    return <Monitor className={`${sizeClass} shrink-0 text-[var(--text-secondary)]`} />;
  };

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        title={`${t('nav.themeToggle', '切换主题')}: ${getLabel()}`}
        className={`w-full flex items-center rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
          isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 space-x-2.5'
        }`}
      >
        {renderIcon(theme, 'w-4 h-4')}
        {!isCollapsed && <span className="truncate">{getLabel()}</span>}
      </button>
    );
  }

  if (variant === 'login') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        title={`${t('nav.themeToggle', '切换主题')}: ${getLabel()}`}
        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors flex items-center space-x-1.5 py-1 px-2 rounded-lg cursor-pointer"
      >
        {renderIcon(theme, 'w-3.5 h-3.5')}
        <span>{getLabel()}</span>
      </button>
    );
  }

  const options: ReadonlyArray<{ mode: ThemeMode; testId: string }> = [
    { mode: 'system', testId: 'theme-option-system' },
    { mode: 'light', testId: 'theme-option-light' },
    { mode: 'dark', testId: 'theme-option-dark' },
  ];

  const getShortMenuLabel = (mode: ThemeMode) =>
    getLabel(mode)
      .replace(/ Default|跟随/g, '')
      .replace(/ Mode|模式/g, '');

  if (variant === 'menu') {
    return (
      <div className="px-2 py-1.5" data-testid="theme-switcher-inline-menu">
        <div
          role="group"
          aria-label={t('nav.themeToggle', '切换主题')}
          className="ui-tab-container w-full grid grid-cols-3 gap-0.5"
        >
          {options.map(({ mode, testId }) => {
            const isActive = theme === mode;
            return (
              <button
                key={mode}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                data-testid={testId}
                title={getLabel(mode)}
                onClick={() => setTheme(mode)}
                className={`ui-tab-pill flex items-center justify-center space-x-1 px-1 py-1 text-[11px] cursor-pointer ${
                  isActive ? 'ui-tab-pill-active' : ''
                }`}
              >
                {renderIcon(mode, 'w-3 h-3')}
                <span className="truncate">{getShortMenuLabel(mode)}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Header button (compact desktop 3-state selector popover)
  return (
    <div ref={containerRef} className="relative inline-block text-left shrink-0">
      <button
        type="button"
        data-testid="theme-switcher-trigger"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        title={`${t('nav.themeToggle', '切换主题')}: ${getLabel()}`}
        aria-label={`${t('nav.themeToggle', '切换主题')}: ${getLabel()}`}
        className={`h-8 w-8 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
          isOpen
            ? 'bg-[var(--bg-surface-sub)] text-[var(--text-primary)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
        }`}
      >
        {renderIcon(theme, 'w-4 h-4')}
      </button>

      {isOpen && (
        <div
          role="menu"
          data-testid="theme-switcher-menu"
          className="absolute right-0 mt-1.5 w-40 ui-popover p-1.5 z-50 space-y-0.5 animate-in fade-in zoom-in-95 duration-100"
        >
          {options.map(({ mode, testId }) => {
            const isActive = theme === mode;
            return (
              <button
                key={mode}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                data-testid={testId}
                onClick={() => {
                  setTheme(mode);
                  setIsOpen(false);
                }}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[var(--bg-surface-sub)] text-[var(--text-primary)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] font-medium'
                }`}
              >
                <span className="flex items-center space-x-2 min-w-0">
                  {renderIcon(mode, 'w-3.5 h-3.5')}
                  <span className="truncate">{getLabel(mode)}</span>
                </span>
                {isActive && <Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
