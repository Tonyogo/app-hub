import React from 'react';
import { Sun, Moon } from 'lucide-react';
import { useTheme } from '../theme/ThemeContext';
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

  const getLabel = () => {
    if (theme === 'light') return t('nav.themeLight', '浅色模式');
    return t('nav.themeDark', '深色模式');
  };

  const Icon = theme === 'light' ? Sun : Moon;

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        title={`${t('nav.themeToggle', '切换主题')}: ${getLabel()}`}
        className={`w-full flex items-center rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition-colors ${
          isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 space-x-2.5'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0 text-amber-500 dark:text-indigo-400 transition-transform duration-200 hover:rotate-12" />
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
        <Icon className="w-3.5 h-3.5 text-amber-500 dark:text-indigo-400" />
        <span>{getLabel()}</span>
      </button>
    );
  }

  // Header button (mobile & compact desktop)
  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={`${t('nav.themeToggle', '切换主题')}: ${getLabel()}`}
      className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
    >
      <Icon className="w-4 h-4 text-amber-500 dark:text-indigo-400 transition-transform duration-200 hover:rotate-12" />
    </button>
  );
};
