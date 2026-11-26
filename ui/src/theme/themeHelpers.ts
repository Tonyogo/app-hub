export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'app_hub_theme_mode';
export const DARK_CHROME_COLOR = '#121216';
export const LIGHT_CHROME_COLOR = '#ffffff';
export const DARK_CANVAS_COLOR = '#09090b';
export const LIGHT_CANVAS_COLOR = '#f2f4f7';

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

export interface EmbeddedUrlOptions {
  adminKey?: string;
  useGateway?: boolean;
}

export interface EmbeddedAuthMessage {
  type: 'app-hub:auth-init';
  adminKey: string;
  theme: ResolvedTheme;
  colorScheme: ResolvedTheme;
  colorMode: ResolvedTheme;
  isDark: boolean;
}

function appendHashParam(rawHash: string, key: string, value: string): string {
  const content = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!content) {
    const params = new URLSearchParams();
    params.set(key, value);
    return `#${params.toString()}`;
  }
  if (content.startsWith('/') || content.includes('?')) {
    const qIdx = content.indexOf('?');
    const routePart = qIdx !== -1 ? content.slice(0, qIdx) : content;
    const queryPart = qIdx !== -1 ? content.slice(qIdx + 1) : '';
    const params = new URLSearchParams(queryPart);
    params.set(key, value);
    return `#${routePart}?${params.toString()}`;
  }
  const params = new URLSearchParams(content);
  params.set(key, value);
  return `#${params.toString()}`;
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

export function getInitialThemeMode(storage?: MinimalStorageLike | null): ThemeMode {
  try {
    const globalScope = globalThis as unknown as GlobalScopeWithDOM;
    const currentStorage = storage !== undefined ? storage : globalScope.localStorage;
    if (currentStorage) {
      const saved = currentStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'system' || saved === 'light' || saved === 'dark') {
        return saved;
      }
    }
  } catch {
    // Ignore storage access or read errors
  }
  return 'system';
}

export function resolveEffectiveTheme(mode: ThemeMode, systemTheme: ResolvedTheme): ResolvedTheme {
  return mode === 'system' ? systemTheme : mode;
}

export function cycleThemeMode(current: ThemeMode): ThemeMode {
  if (current === 'system') return 'light';
  if (current === 'light') return 'dark';
  return 'system';
}

export function getInitialTheme(
  win?: MinimalWindowLike | null,
  storage?: MinimalStorageLike | null
): ResolvedTheme {
  return resolveEffectiveTheme(getInitialThemeMode(storage), resolveSystemTheme(win));
}

export function buildEmbeddedThemeUrl(
  rawUrl: string,
  resolvedTheme: ResolvedTheme,
  baseOrigin?: string,
  options?: EmbeddedUrlOptions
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
    if (options?.useGateway && options?.adminKey?.trim()) {
      parsed.hash = appendHashParam(parsed.hash, 'admin_key', options.adminKey.trim());
    }
    if (isAbsolute) {
      return parsed.toString();
    }
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return rawUrl;
  }
}

export function resolveEmbeddedTargetOrigin(rawUrl: string, baseOrigin?: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const globalScope = globalThis as unknown as GlobalScopeWithDOM;
    const origin =
      baseOrigin ||
      (globalScope.window?.location?.origin ? globalScope.window.location.origin : undefined);
    const parsed = origin ? new URL(rawUrl, origin) : new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function createEmbeddedAuthMessage(
  resolvedTheme: ResolvedTheme,
  adminKey: string
): EmbeddedAuthMessage {
  return {
    type: 'app-hub:auth-init',
    adminKey,
    theme: resolvedTheme,
    colorScheme: resolvedTheme,
    colorMode: resolvedTheme,
    isDark: resolvedTheme === 'dark',
  };
}

export function isEmbeddedAuthRequest(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: unknown }).type === 'app-hub:auth-request'
  );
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
