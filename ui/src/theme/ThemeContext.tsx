import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ThemeMode,
  ResolvedTheme,
  ThemeTransitionOrigin,
  THEME_STORAGE_KEY,
  THEME_TRANSITION_DURATION_MS,
  THEME_TRANSITION_FALLBACK_MS,
  getBrowserChromeColor,
  getBrowserCanvasColor,
  resolveSystemTheme,
  getInitialThemeMode,
  resolveEffectiveTheme,
  cycleThemeMode,
  resolveStorageThemeChange,
  computeThemeRevealGeometry,
  extractOriginFromElement,
} from './themeHelpers';

export type {
  ThemeMode,
  ResolvedTheme,
  ThemeTransitionOrigin,
  ThemeRevealGeometry,
  MinimalWindowLike,
  MinimalStorageLike,
  EmbeddedThemeMessage,
} from './themeHelpers';
export {
  THEME_STORAGE_KEY,
  THEME_TRANSITION_DURATION_MS,
  THEME_TRANSITION_FALLBACK_MS,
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
  resolveStorageThemeChange,
  getInitialTheme,
  computeThemeRevealGeometry,
  extractOriginFromElement,
  buildEmbeddedThemeUrl,
  createEmbeddedThemeMessage,
} from './themeHelpers';

export type ThemeSyncHook = (nextTheme: ResolvedTheme) => Promise<void> | void;

export interface ThemeContextType {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
  registerThemeSyncHook: (hook: ThemeSyncHook) => () => void;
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
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;
  const fallbackTimerRef = useRef<number | null>(null);
  const transitionSeqRef = useRef<number>(0);
  const syncHooksRef = useRef<Set<ThemeSyncHook>>(new Set());

  const resolvedTheme: ResolvedTheme = resolveEffectiveTheme(theme);

  const registerThemeSyncHook = useCallback((hook: ThemeSyncHook) => {
    syncHooksRef.current.add(hook);
    return () => {
      syncHooksRef.current.delete(hook);
    };
  }, []);

  const persistTheme = useCallback((nextTheme: ThemeMode) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const applyAnimatedTheme = useCallback(
    (nextTheme: ThemeMode, origin?: ThemeTransitionOrigin) => {
      if (nextTheme === themeRef.current) return;
      themeRef.current = nextTheme;
      persistTheme(nextTheme);
      const seq = ++transitionSeqRef.current;

      if (typeof document === 'undefined' || typeof window === 'undefined') {
        setThemeState(nextTheme);
        return;
      }

      const prefersReducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (prefersReducedMotion) {
        document.documentElement.classList.remove('ui-theme-vt-active');
        setThemeState(nextTheme);
        return;
      }

      const root = document.documentElement;

      if (typeof document.startViewTransition === 'function') {
        root.classList.add('ui-theme-vt-active');
        try {
          const transition = document.startViewTransition(async () => {
            flushSync(() => {
              setThemeState(nextTheme);
            });
            applyThemeToRootDocument(nextTheme);
            if (syncHooksRef.current.size > 0) {
              const hooks = Array.from(syncHooksRef.current);
              await Promise.allSettled(hooks.map((hook) => Promise.resolve(hook(nextTheme))));
            }
          });

          const { x, y, endRadius } = computeThemeRevealGeometry(origin, {
            width: window.innerWidth,
            height: window.innerHeight,
          });

          void transition.ready
            .then(() => {
              if (transitionSeqRef.current !== seq) return;
              if (typeof root.animate === 'function') {
                const animation = root.animate(
                  {
                    clipPath: [
                      `circle(0px at ${x}px ${y}px)`,
                      `circle(${endRadius}px at ${x}px ${y}px)`,
                    ],
                  },
                  {
                    duration: THEME_TRANSITION_DURATION_MS,
                    easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
                    pseudoElement: '::view-transition-new(root)',
                  }
                );
                void animation.finished.catch(() => {});
              }
            })
            .catch(() => {});

          void transition.finished
            .catch(() => {})
            .finally(() => {
              if (transitionSeqRef.current === seq) {
                root.classList.remove('ui-theme-vt-active');
              }
            });
          return;
        } catch {
          if (transitionSeqRef.current === seq) {
            root.classList.remove('ui-theme-vt-active');
          }
        }
      }

      // Smooth cross-fade fallback when View Transitions API is unavailable
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
      root.classList.add('ui-theme-transition');
      setThemeState(nextTheme);
      fallbackTimerRef.current = window.setTimeout(() => {
        if (transitionSeqRef.current === seq) {
          root.classList.remove('ui-theme-transition');
        }
        fallbackTimerRef.current = null;
      }, THEME_TRANSITION_FALLBACK_MS + 30);
    },
    [persistTheme]
  );

  const setTheme = useCallback(
    (newTheme: ThemeMode, origin?: ThemeTransitionOrigin) => {
      applyAnimatedTheme(newTheme, origin);
    },
    [applyAnimatedTheme]
  );

  const toggleTheme = useCallback(
    (origin?: ThemeTransitionOrigin) => {
      const next = cycleThemeMode(themeRef.current);
      applyAnimatedTheme(next, origin);
    },
    [applyAnimatedTheme]
  );

  useLayoutEffect(() => {
    applyThemeToRootDocument(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (event: StorageEvent) => {
      const next = resolveStorageThemeChange(event.key, event.newValue, window);
      if (next && next !== themeRef.current) {
        ++transitionSeqRef.current;
        if (typeof document !== 'undefined') {
          document.documentElement.classList.remove('ui-theme-vt-active', 'ui-theme-transition');
        }
        themeRef.current = next;
        setThemeState(next);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(fallbackTimerRef.current);
      }
    };
  }, []);

  return (
    <ThemeContext.Provider
      value={{ theme, resolvedTheme, setTheme, toggleTheme, registerThemeSyncHook }}
    >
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
