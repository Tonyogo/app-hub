import React from 'react';
import { Sun, Moon } from 'lucide-react';
import { useTheme, ThemeMode, extractOriginFromElement } from '../theme/ThemeContext';
import { useTranslation } from '../i18n/LanguageContext';

export interface ThemeSwitcherProps {
  variant?: 'sidebar' | 'header' | 'login';
  isCollapsed?: boolean;
}

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({
  variant = 'header',
  isCollapsed = false,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { t } = useTranslation();

  const getLabel = (mode: ThemeMode = theme) =>
    mode === 'light' ? t('nav.themeLight', '浅色模式') : t('nav.themeDark', '深色模式');

  const getToggleTitle = () => {
    const nextLabel = theme === 'light' ? getLabel('dark') : getLabel('light');
    return `${t('nav.themeToggle', '切换浅色 / 深色模式')} (${nextLabel})`;
  };

  const renderIcon = (mode: ThemeMode, sizeClass = 'w-4 h-4') => {
    if (mode === 'light') {
      return (
        <Sun
          key="light"
          className={`${sizeClass} shrink-0 text-amber-600 dark:text-amber-400 ui-theme-icon-swap`}
        />
      );
    }
    return (
      <Moon
        key="dark"
        className={`${sizeClass} shrink-0 text-[var(--accent-text)] ui-theme-icon-swap`}
      />
    );
  };

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    toggleTheme(extractOriginFromElement(e.currentTarget));
  };

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={handleToggle}
        title={getToggleTitle()}
        aria-label={getToggleTitle()}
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
        onClick={handleToggle}
        title={getToggleTitle()}
        aria-label={getToggleTitle()}
        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors flex items-center space-x-1.5 py-1 px-2 rounded-lg cursor-pointer"
      >
        {renderIcon(theme, 'w-3.5 h-3.5')}
        <span>{getLabel()}</span>
      </button>
    );
  }

  // Header button (direct 1-click light/dark toggle with origin circular reveal)
  return (
    <button
      type="button"
      data-testid="theme-switcher-trigger"
      onClick={handleToggle}
      title={getToggleTitle()}
      aria-label={getToggleTitle()}
      aria-pressed={theme === 'dark'}
      className="ui-header-icon h-8 w-8 cursor-pointer"
    >
      {renderIcon(theme, 'w-4 h-4')}
    </button>
  );
};
