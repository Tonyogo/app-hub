import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
} from 'react';
import {
  ThemeMode,
  ResolvedTheme,
  THEME_STORAGE_KEY,
  getBrowserChromeColor,
  getBrowserCanvasColor,
  resolveSystemTheme,
  getInitialThemeMode,
  resolveEffectiveTheme,
  cycleThemeMode,
} from './themeHelpers';

export type {
  ThemeMode,
  ResolvedTheme,
  MinimalWindowLike,
  MinimalStorageLike,
  EmbeddedThemeMessage,
} from './themeHelpers';
export {
  THEME_STORAGE_KEY,
  DARK_CHROME_COLOR,
  LIGHT_CHROME_COLOR,
  DARK_CANVAS_COLOR,
  LIGHT_CANVAS_COLOR,
  getBrowserChromeColor,
  getBrowserCanvasColor,
  resolveSystemTheme,
  getInitialThemeMode,
  resolveEffectiveTheme,
  cycleThemeMode,
  getInitialTheme,
  buildEmbeddedThemeUrl,
  createEmbeddedThemeMessage,
} from './themeHelpers';

export interface ThemeContextType {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function applyThemeToRootDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  root.classList.toggle('dark', resolved === 'dark');
  root.setAttribute('data-theme', resolved);
  root.style.colorScheme = resolved;
  root.style.backgroundColor = getBrowserChromeColor(resolved);

  if (document.body) {
    document.body.style.backgroundColor = getBrowserCanvasColor(resolved);
  }

  const chromeColor = getBrowserChromeColor(resolved);
  const metaThemeColorTags = document.querySelectorAll('meta[name="theme-color"]');
  if (metaThemeColorTags.length > 0) {
    metaThemeColorTags.forEach((tag) => {
      tag.setAttribute('content', chromeColor);
    });
  } else if (document.head) {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', chromeColor);
    document.head.appendChild(meta);
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(() => getInitialThemeMode());
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => resolveSystemTheme());

  const resolvedTheme: ResolvedTheme = resolveEffectiveTheme(theme, systemTheme);

  const setTheme = useCallback((newTheme: ThemeMode) => {
    setThemeState(newTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, newTheme);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((current) => {
      const next = cycleThemeMode(current);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    applyThemeToRootDocument(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemTheme(mql.matches ? 'dark' : 'light');

    const handler = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };

    const mqlWithLegacy = mql as MediaQueryList & {
      addListener?: (listener: (e: MediaQueryListEvent) => void) => void;
      removeListener?: (listener: (e: MediaQueryListEvent) => void) => void;
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    } else if (typeof mqlWithLegacy.addListener === 'function') {
      mqlWithLegacy.addListener(handler);
      return () => mqlWithLegacy.removeListener?.(handler);
    }
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
