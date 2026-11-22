import type { lazy as ReactLazy } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'app_hub_chunk_reload_at';
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export interface SessionStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /unable to preload css/i,
  /loading chunk[\s\S]*failed/i,
  /chunkloaderror/i,
];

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
  if (!combined) return false;
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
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

function defaultReload(): void {
  try {
    const globalScope = globalThis as unknown as {
      window?: { location?: { reload?: () => void } };
    };
    globalScope.window?.location?.reload?.();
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

  const reload = options?.reloadFn ?? defaultReload;
  reload();
  return true;
}

/**
 * Loads a lazy module factory with one transient retry and automatic stale-chunk reload recovery.
 */
export async function loadWithChunkRetry<TModule>(
  factory: () => Promise<TModule>,
  options?: {
    retryDelayMs?: number;
    attemptReload?: () => boolean;
  }
): Promise<TModule> {
  try {
    return await factory();
  } catch (firstErr: unknown) {
    if (!isChunkLoadError(firstErr)) {
      throw firstErr;
    }

    const delayMs = options?.retryDelayMs ?? 250;
    if (delayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }

    try {
      return await factory();
    } catch (retryErr: unknown) {
      if (isChunkLoadError(retryErr)) {
        const triggerReload = options?.attemptReload ?? (() => attemptChunkErrorAutoReload());
        if (triggerReload()) {
          // Keep React Suspense showing fallback spinner smoothly while browser reloads
          return new Promise<TModule>(() => {});
        }
      }
      throw retryErr;
    }
  }
}

export type ReactLazyFn = typeof ReactLazy;

/**
 * Wraps React.lazy so every dynamic route/modal automatically retries transient failures
 * and triggers a safe rate-limited reload when an outdated deployment chunk is requested.
 */
export function createLazyWithRetry(reactLazy: ReactLazyFn): ReactLazyFn {
  return ((factory: Parameters<ReactLazyFn>[0]) =>
    reactLazy(() => loadWithChunkRetry(factory))) as ReactLazyFn;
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
