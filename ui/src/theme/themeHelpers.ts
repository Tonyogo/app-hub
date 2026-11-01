export type ThemeMode = 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'app_hub_theme_mode';
export const DARK_CHROME_COLOR = '#0c0e14';
export const LIGHT_CHROME_COLOR = '#ffffff';
export const DARK_CANVAS_COLOR = '#090a0f';
export const LIGHT_CANVAS_COLOR = '#f3f5f9';

export interface MinimalWindowLike {
  matchMedia?: (query: string) => { matches: boolean };
  location?: { origin?: string };
}

export interface MinimalStorageLike {
  getItem(key: string): string | null;
}

interface GlobalScopeWithDOM {
  window?: MinimalWindowLike;
  localStorage?: MinimalStorageLike;
}

export interface EmbeddedThemeMessage {
  type: 'theme-change';
  theme: ResolvedTheme;
  colorScheme: ResolvedTheme;
  colorMode: ResolvedTheme;
  isDark: boolean;
}

export function getBrowserChromeColor(resolvedTheme: ResolvedTheme): string {
  return resolvedTheme === 'dark' ? DARK_CHROME_COLOR : LIGHT_CHROME_COLOR;
}

export function getBrowserCanvasColor(resolvedTheme: ResolvedTheme): string {
  return resolvedTheme === 'dark' ? DARK_CANVAS_COLOR : LIGHT_CANVAS_COLOR;
}

export function resolveSystemTheme(win?: MinimalWindowLike | null): ResolvedTheme {
  const globalScope = globalThis as unknown as GlobalScopeWithDOM;
  const currentWin = win !== undefined ? win : globalScope.window;
  if (currentWin && typeof currentWin.matchMedia === 'function') {
    try {
      const mql = currentWin.matchMedia('(prefers-color-scheme: dark)');
      if (mql && typeof mql.matches === 'boolean') {
        return mql.matches ? 'dark' : 'light';
      }
    } catch {
      // Ignore matchMedia errors
    }
  }
  return 'dark';
}

export function getInitialTheme(
  win?: MinimalWindowLike | null,
  storage?: MinimalStorageLike | null
): ResolvedTheme {
  const globalScope = globalThis as unknown as GlobalScopeWithDOM;
  const currentStorage = storage !== undefined ? storage : globalScope.localStorage;
  if (currentStorage) {
    try {
      const saved = currentStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
  }
  return resolveSystemTheme(win);
}

export function buildEmbeddedThemeUrl(
  rawUrl: string,
  resolvedTheme: ResolvedTheme,
  baseOrigin?: string
): string {
  if (!rawUrl) return '';
  try {
    const globalScope = globalThis as unknown as GlobalScopeWithDOM;
    const origin =
      baseOrigin ||
      (globalScope.window?.location?.origin
        ? globalScope.window.location.origin
        : 'http://localhost');
    const isAbsolute = /^[a-zA-Z][a-zA-Z\d+\-.]*?:/.test(rawUrl);
    const parsed = new URL(rawUrl, origin);
    parsed.searchParams.set('theme', resolvedTheme);
    parsed.searchParams.set('colorScheme', resolvedTheme);
    if (isAbsolute) {
      return parsed.toString();
    }
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return rawUrl;
  }
}

export function createEmbeddedThemeMessage(resolvedTheme: ResolvedTheme): EmbeddedThemeMessage {
  return {
    type: 'theme-change',
    theme: resolvedTheme,
    colorScheme: resolvedTheme,
    colorMode: resolvedTheme,
    isDark: resolvedTheme === 'dark',
  };
}
