import type { ComponentType, createElement as ReactCreateElement, lazy as ReactLazy } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'app_hub_chunk_reload_at';
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;
export const CHUNK_RELOAD_QUERY_PARAM = '_chunk_reload';
export const DEFAULT_RELOAD_FALLBACK_TIMEOUT_MS = 4_000;
const IN_FLIGHT_RELOAD_WINDOW_MS = 5_000;

let lastTriggeredReloadAt = 0;

export interface SessionStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface WindowNavigationLike {
  location?: {
    href?: string;
    reload?: () => void;
    replace?: (url: string) => void;
  };
  history?: {
    replaceState?: (data: unknown, unused: string, url?: string | URL | null) => void;
  };
}

const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /unable to preload css/i,
  /loading chunk[\s\S]*failed/i,
  /chunkloaderror/i,
  /^(?:typeerror:\s*)?load failed\.?$/i,
  /expected a javascript module script/i,
  /failed to load module script/i,
  /strict mime type checking/i,
  /unexpected token\s*['"]?<['"]?/i,
  /invalid or empty lazy module/i,
];

/**
 * Resets module-level reload tracking state (used by unit tests for isolation).
 */
export function resetChunkReloadRuntimeState(): void {
  lastTriggeredReloadAt = 0;
}

/**
 * Determines whether a thrown error represents a stale/failed dynamic JS or CSS chunk fetch
 * (typically occurring when an un-refreshed SPA tab requests an outdated build hash).
 */
export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  let name = '';
  let message = '';

  if (err instanceof Error) {
    name = err.name || '';
    message = err.message || '';
  } else if (typeof err === 'string') {
    message = err;
  } else if (typeof err === 'object') {
    const obj = err as { name?: unknown; message?: unknown };
    name = typeof obj.name === 'string' ? obj.name : '';
    message = typeof obj.message === 'string' ? obj.message : '';
  }

  const combined = `${name} ${message}`.trim();
  const trimmedMessage = message.trim();
  if (!combined && !trimmedMessage) return false;

  return CHUNK_ERROR_PATTERNS.some(
    (pattern) =>
      pattern.test(combined) || (trimmedMessage.length > 0 && pattern.test(trimmedMessage))
  );
}

/**
 * Checks whether a resolved dynamic import payload looks like a valid React.lazy default module.
 */
function isValidLazyModule(mod: unknown): boolean {
  return Boolean(mod && typeof mod === 'object' && 'default' in (mod as Record<string, unknown>));
}

function isRecentAutoReloadInFlight(now: number = Date.now()): boolean {
  return lastTriggeredReloadAt > 0 && now - lastTriggeredReloadAt <= IN_FLIGHT_RELOAD_WINDOW_MS;
}

function resolveSessionStorage(override?: SessionStorageLike | null): SessionStorageLike | null {
  if (override !== undefined) return override;
  try {
    const globalScope = globalThis as unknown as { sessionStorage?: SessionStorageLike };
    return globalScope.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function resolveBrowserWindow(override?: WindowNavigationLike | null): WindowNavigationLike | null {
  if (override !== undefined) return override;
  try {
    const globalScope = globalThis as unknown as { window?: WindowNavigationLike };
    return globalScope.window ?? null;
  } catch {
    return null;
  }
}

/**
 * Appends/replaces a cache-busting query param so browsers, PWAs, and intermediate proxies
 * fetch a fresh index.html rather than reusing a cached document on reload.
 */
export function buildCacheBustedReloadUrl(href: string, now: number = Date.now()): string {
  try {
    const url = new URL(href);
    url.searchParams.set(CHUNK_RELOAD_QUERY_PARAM, String(now));
    return url.toString();
  } catch {
    const [withoutHash, hash] = href.split('#', 2);
    const separator = withoutHash.includes('?') ? '&' : '?';
    const nextBase = `${withoutHash}${separator}${CHUNK_RELOAD_QUERY_PARAM}=${now}`;
    return hash !== undefined ? `${nextBase}#${hash}` : nextBase;
  }
}

/**
 * Strips the transient cache-busting query param from the browser URL after reload completes.
 * Returns true if the URL was cleaned, false if the param was not present.
 */
export function cleanChunkReloadQueryParam(winOverride?: WindowNavigationLike | null): boolean {
  const win = resolveBrowserWindow(winOverride);
  const href = win?.location?.href;
  if (!href || typeof win?.history?.replaceState !== 'function') {
    return false;
  }

  try {
    const url = new URL(href);
    if (!url.searchParams.has(CHUNK_RELOAD_QUERY_PARAM)) {
      return false;
    }
    url.searchParams.delete(CHUNK_RELOAD_QUERY_PARAM);
    const search = url.searchParams.toString();
    const cleanedPath = `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
    win.history.replaceState(null, '', cleanedPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Performs a cache-busted page reload when a URL is available, falling back to location.reload().
 */
export function triggerHardReload(options?: {
  win?: WindowNavigationLike | null;
  now?: number;
}): void {
  try {
    const win = resolveBrowserWindow(options?.win);
    const loc = win?.location;
    if (!loc) return;

    if (typeof loc.href === 'string' && loc.href.length > 0 && typeof loc.replace === 'function') {
      const nextUrl = buildCacheBustedReloadUrl(loc.href, options?.now ?? Date.now());
      loc.replace(nextUrl);
      return;
    }
    loc.reload?.();
  } catch {
    // Ignore reload errors outside browser environment
  }
}

/**
 * Attempts a rate-limited hard page reload (at most once per CHUNK_RELOAD_COOLDOWN_MS)
 * to fetch the latest index.html and hashed asset manifest after a deployment.
 * Returns true if a reload was triggered, false if skipped due to cooldown.
 */
export function attemptChunkErrorAutoReload(options?: {
  storage?: SessionStorageLike | null;
  reloadFn?: () => void;
  now?: number;
  cooldownMs?: number;
}): boolean {
  const storage = resolveSessionStorage(options?.storage);
  const now = options?.now ?? Date.now();
  const cooldownMs = options?.cooldownMs ?? CHUNK_RELOAD_COOLDOWN_MS;

  try {
    const rawLast = storage?.getItem(CHUNK_RELOAD_STORAGE_KEY);
    if (rawLast) {
      const lastTs = Number.parseInt(rawLast, 10);
      if (Number.isFinite(lastTs) && now - lastTs <= cooldownMs) {
        return false;
      }
    }
    storage?.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
  } catch {
    // If sessionStorage is unavailable/blocked, fall through and still reload once cautiously
  }

  lastTriggeredReloadAt = now;
  const reload = options?.reloadFn ?? (() => triggerHardReload({ now }));
  reload();
  return true;
}

function waitForReloadOrReject<TModule>(err: unknown, timeoutMs: number): Promise<TModule> {
  if (timeoutMs <= 0) {
    return Promise.reject(err);
  }
  return new Promise<TModule>((_, reject) => {
    setTimeout(() => {
      reject(err);
    }, timeoutMs);
  });
}

/**
 * Loads a lazy module factory with module validation, one transient retry,
 * and automatic stale-chunk reload recovery with a bounded fallback timeout.
 */
export async function loadWithChunkRetry<TModule>(
  factory: () => Promise<TModule>,
  options?: {
    retryDelayMs?: number;
    attemptReload?: () => boolean;
    reloadFallbackTimeoutMs?: number;
  }
): Promise<TModule> {
  const fallbackTimeoutMs = options?.reloadFallbackTimeoutMs ?? DEFAULT_RELOAD_FALLBACK_TIMEOUT_MS;

  const invokeAndValidate = async (): Promise<TModule> => {
    const mod = await factory();
    if (!isValidLazyModule(mod)) {
      throw new Error('Invalid or empty lazy module (stale chunk preload)');
    }
    return mod;
  };

  try {
    return await invokeAndValidate();
  } catch (firstErr: unknown) {
    if (!isChunkLoadError(firstErr)) {
      throw firstErr;
    }

    // If vite:preloadError already triggered a hard reload milliseconds ago,
    // keep Suspense spinning cleanly instead of double-reloading or throwing immediately.
    if (isRecentAutoReloadInFlight()) {
      return waitForReloadOrReject<TModule>(firstErr, fallbackTimeoutMs);
    }

    const delayMs = options?.retryDelayMs ?? 250;
    if (delayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }

    try {
      return await invokeAndValidate();
    } catch (retryErr: unknown) {
      if (isChunkLoadError(retryErr)) {
        if (isRecentAutoReloadInFlight()) {
          return waitForReloadOrReject<TModule>(retryErr, fallbackTimeoutMs);
        }
        const triggerReload = options?.attemptReload ?? (() => attemptChunkErrorAutoReload());
        if (triggerReload()) {
          // Keep React Suspense showing fallback spinner smoothly while browser reloads,
          // falling back to ErrorBoundary if reload is blocked or fails to unload.
          return waitForReloadOrReject<TModule>(retryErr, fallbackTimeoutMs);
        }
      }
      throw retryErr;
    }
  }
}

export type ReactLazyFn = typeof ReactLazy;
export type ReactCreateElementFn = typeof ReactCreateElement;

/**
 * Wraps React.lazy so every dynamic route/modal automatically retries transient failures,
 * triggers a safe rate-limited reload when an outdated deployment chunk is requested,
 * and rebuilds its inner lazy instance on failure so ErrorBoundary retries execute fresh.
 */
export function createLazyWithRetry(
  reactLazy: ReactLazyFn,
  createElementFn?: ReactCreateElementFn
): ReactLazyFn {
  return ((factory: Parameters<ReactLazyFn>[0]) => {
    const buildLazy = (): ReturnType<ReactLazyFn> =>
      reactLazy(() =>
        loadWithChunkRetry(factory).catch((err: unknown) => {
          currentLazy = buildLazy();
          throw err;
        })
      );

    let currentLazy = buildLazy();

    if (!createElementFn) {
      return currentLazy;
    }

    const RetryableLazyWrapper = (props: Record<string, unknown>) =>
      createElementFn(currentLazy as unknown as ComponentType<Record<string, unknown>>, props);

    return RetryableLazyWrapper as unknown as ReturnType<ReactLazyFn>;
  }) as ReactLazyFn;
}

/**
 * Installs a global Vite `vite:preloadError` listener to catch stale chunk preload failures
 * immediately and trigger safe auto-reload recovery. Returns an unsubscribe callback.
 */
export function installChunkPreloadErrorListener(): () => void {
  const globalScope = globalThis as unknown as {
    window?: {
      addEventListener?: (type: string, listener: (event: Event) => void) => void;
      removeEventListener?: (type: string, listener: (event: Event) => void) => void;
    };
  };
  const win = globalScope.window;
  if (!win || typeof win.addEventListener !== 'function') {
    return () => {};
  }

  const handler = (event: Event): void => {
    if (attemptChunkErrorAutoReload()) {
      event.preventDefault();
    }
  };

  win.addEventListener('vite:preloadError', handler);
  return () => {
    win.removeEventListener?.('vite:preloadError', handler);
  };
}
