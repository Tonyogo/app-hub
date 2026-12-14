import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_QUERY_PARAM,
  CHUNK_RELOAD_STORAGE_KEY,
  isChunkLoadError,
  attemptChunkErrorAutoReload,
  buildCacheBustedReloadUrl,
  cleanChunkReloadQueryParam,
  createLazyWithRetry,
  loadWithChunkRetry,
  resetChunkReloadRuntimeState,
} from '../ui/src/utils/chunkRecoveryHelper';

describe('chunkRecoveryHelper', () => {
  it('identifies dynamic import / chunk load errors across Chrome, Safari, Firefox, and Vite CSS preload', () => {
    expect(
      isChunkLoadError(
        new TypeError(
          'Failed to fetch dynamically imported module: https://example.com/assets/LogsView-abc.js'
        )
      )
    ).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/index-123.css'))).toBe(
      true
    );

    const webpackLike = new Error('Loading chunk 42 failed.');
    webpackLike.name = 'ChunkLoadError';
    expect(isChunkLoadError(webpackLike)).toBe(true);

    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError('')).toBe(false);
  });

  it('rate-limits automatic page reloads using sessionStorage cooldown to prevent reload loops', () => {
    const store: Record<string, string> = {};
    const mockStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, val: string) => {
        store[key] = val;
      },
    };
    const reloadFn = vi.fn();

    // First attempt at t=100_000 -> reloads and stores timestamp
    expect(attemptChunkErrorAutoReload({ storage: mockStorage, reloadFn, now: 100_000 })).toBe(
      true
    );
    expect(reloadFn).toHaveBeenCalledTimes(1);
    expect(store[CHUNK_RELOAD_STORAGE_KEY]).toBe('100000');

    // Second attempt within cooldown -> blocked (returns false so ErrorBoundary shows manual refresh)
    expect(
      attemptChunkErrorAutoReload({
        storage: mockStorage,
        reloadFn,
        now: 100_000 + CHUNK_RELOAD_COOLDOWN_MS - 1,
      })
    ).toBe(false);
    expect(reloadFn).toHaveBeenCalledTimes(1);

    // Attempt after cooldown expires -> allowed again
    expect(
      attemptChunkErrorAutoReload({
        storage: mockStorage,
        reloadFn,
        now: 100_000 + CHUNK_RELOAD_COOLDOWN_MS + 1,
      })
    ).toBe(true);
    expect(reloadFn).toHaveBeenCalledTimes(2);
  });

  it('retries transient chunk load errors once, triggers auto-reload when persistent, and rethrows when cooldown is active or error is non-chunk', async () => {
    // 1. Transient failure -> succeeds on retry without reload
    const reloadSpy = vi.fn();
    let attempts = 0;
    const recovered = await loadWithChunkRetry(
      async () => {
        attempts++;
        if (attempts === 1) {
          throw new TypeError('Failed to fetch dynamically imported module');
        }
        return { default: 'ok-module' };
      },
      { retryDelayMs: 0, attemptReload: () => (reloadSpy(), true) }
    );
    expect(recovered).toEqual({ default: 'ok-module' });
    expect(attempts).toBe(2);
    expect(reloadSpy).not.toHaveBeenCalled();

    // 2. Non-chunk error -> rethrows immediately without retry or reload
    let nonChunkCalls = 0;
    await expect(
      loadWithChunkRetry(
        async () => {
          nonChunkCalls++;
          throw new Error('Syntax or runtime bug');
        },
        { retryDelayMs: 0, attemptReload: () => (reloadSpy(), true) }
      )
    ).rejects.toThrow('Syntax or runtime bug');
    expect(nonChunkCalls).toBe(1);
    expect(reloadSpy).not.toHaveBeenCalled();

    // 3. Persistent chunk error with cooldown active (attemptReload returns false) -> rethrows to ErrorBoundary
    await expect(
      loadWithChunkRetry(
        async () => {
          throw new Error('Importing a module script failed.');
        },
        { retryDelayMs: 0, attemptReload: () => false }
      )
    ).rejects.toThrow('Importing a module script failed.');

    // 4. Persistent chunk error when auto-reload triggers -> stays pending while browser reloads
    let triggered = false;
    const pendingPromise = loadWithChunkRetry(
      async () => {
        throw new Error('Failed to fetch dynamically imported module');
      },
      {
        retryDelayMs: 0,
        attemptReload: () => {
          triggered = true;
          return true;
        },
      }
    );
    const raced = await Promise.race([
      pendingPromise.then(() => 'resolved').catch(() => 'rejected'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 20)),
    ]);
    expect(triggered).toBe(true);
    expect(raced).toBe('pending');
  });

  it('wires vite:preloadError, AppErrorBoundary, and createLazyWithRetry across main.tsx and App.tsx while keeping existing lazy declarations intact', () => {
    const mainRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/main.tsx'), 'utf-8');
    expect(mainRaw).toContain('installChunkPreloadErrorListener');
    expect(mainRaw).toContain('AppErrorBoundary');

    const appRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appRaw).toContain('createLazyWithRetry');
    expect(appRaw).toContain('AppErrorBoundary');
    expect(appRaw).toContain('<DiscoverWorkspaceStage');

    const stageRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/DiscoverWorkspaceStage.tsx'),
      'utf-8'
    );
    expect(stageRaw).toContain('createLazyWithRetry');
    expect(stageRaw).toContain('AppErrorBoundary');
    expect(stageRaw).toContain(
      "const AgentGroupChatView = lazy(() => import('./AgentGroupChatView'));"
    );

    const boundaryRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/AppErrorBoundary.tsx'),
      'utf-8'
    );
    expect(boundaryRaw).toContain('getDerivedStateFromError');
    expect(boundaryRaw).toContain('isChunkLoadError');
  });

  it('recognizes Safari Load failed, MIME mismatch HTML fallback, and invalid lazy module errors', () => {
    expect(isChunkLoadError(new TypeError('Load failed'))).toBe(true);
    expect(
      isChunkLoadError(
        new TypeError(
          'Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of "text/html".'
        )
      )
    ).toBe(true);
    expect(isChunkLoadError(new SyntaxError("Unexpected token '<'"))).toBe(true);
    expect(isChunkLoadError(new Error('Invalid or empty lazy module (stale chunk preload)'))).toBe(
      true
    );
    expect(isChunkLoadError(new Error('Failed to load user profile'))).toBe(false);
  });

  it('builds cache-busted reload URLs preserving query/hash and strips the reload query param on boot', () => {
    const busted = buildCacheBustedReloadUrl(
      'https://hub.example.com/?tab=logs#top',
      1700000000000
    );
    expect(busted).toBe(
      `https://hub.example.com/?tab=logs&${CHUNK_RELOAD_QUERY_PARAM}=1700000000000#top`
    );

    const replaceState = vi.fn();
    const cleaned = cleanChunkReloadQueryParam({
      location: {
        href: `https://hub.example.com/?tab=logs&${CHUNK_RELOAD_QUERY_PARAM}=1700000000000#top`,
      },
      history: { replaceState },
    });
    expect(cleaned).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?tab=logs#top');

    const untouched = cleanChunkReloadQueryParam({
      location: { href: 'https://hub.example.com/?tab=logs' },
      history: { replaceState },
    });
    expect(untouched).toBe(false);
  });

  it('treats undefined/invalid lazy module resolution as a chunk error and falls back after reload timeout instead of hanging forever', async () => {
    resetChunkReloadRuntimeState();

    // 1. Factory resolves to undefined (e.g. vite:preloadError called preventDefault) with cooldown active -> rejects with chunk error
    await expect(
      loadWithChunkRetry(async () => undefined as unknown as { default: string }, {
        retryDelayMs: 0,
        attemptReload: () => false,
        reloadFallbackTimeoutMs: 10,
      })
    ).rejects.toThrow(/Invalid or empty lazy module/i);

    // 2. When auto-reload triggers but browser fails to unload -> rejects cleanly after reloadFallbackTimeoutMs
    const reloadSpy = vi.fn(() => true);
    await expect(
      loadWithChunkRetry(
        async () => {
          throw new TypeError('Failed to fetch dynamically imported module');
        },
        { retryDelayMs: 0, attemptReload: reloadSpy, reloadFallbackTimeoutMs: 15 }
      )
    ).rejects.toThrow(/Failed to fetch dynamically imported module/i);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // 3. When vite:preloadError just triggered reload, undefined module waits briefly without double-reloading
    const store: Record<string, string> = {};
    const mockStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, val: string) => {
        store[key] = val;
      },
    };
    const preloadReloadFn = vi.fn();
    expect(
      attemptChunkErrorAutoReload({
        storage: mockStorage,
        reloadFn: preloadReloadFn,
        now: Date.now(),
      })
    ).toBe(true);

    const secondReloadAttempt = vi.fn(() => true);
    await expect(
      loadWithChunkRetry(async () => undefined as unknown as { default: string }, {
        retryDelayMs: 0,
        attemptReload: secondReloadAttempt,
        reloadFallbackTimeoutMs: 15,
      })
    ).rejects.toThrow(/Invalid or empty lazy module/i);
    expect(secondReloadAttempt).not.toHaveBeenCalled();

    resetChunkReloadRuntimeState();
  });

  it('rebuilds the inner lazy component after a failed load so ErrorBoundary retries execute factory fresh', async () => {
    resetChunkReloadRuntimeState();
    let createdCount = 0;
    const loadedFactories: Array<() => Promise<{ default: () => null }>> = [];
    const fakeReactLazy = ((factory: () => Promise<{ default: () => null }>) => {
      createdCount += 1;
      loadedFactories.push(factory);
      return function FakeLazy() {
        return null;
      };
    }) as unknown as Parameters<typeof createLazyWithRetry>[0];

    let attempt = 0;
    const renderedTypes: unknown[] = [];
    const fakeCreateElement = ((type: unknown, props: unknown) => {
      renderedTypes.push(type);
      return { type, props };
    }) as unknown as Parameters<typeof createLazyWithRetry>[1];

    const retryableLazy = createLazyWithRetry(fakeReactLazy, fakeCreateElement);
    const Wrapped = retryableLazy(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('non-chunk boom');
      }
      return { default: () => null };
    }) as unknown as (props: Record<string, unknown>) => unknown;

    expect(createdCount).toBe(1);
    Wrapped({ adminKey: 'k' });
    await expect(loadedFactories[0]()).rejects.toThrow('non-chunk boom');
    // After failure, a fresh lazy instance must have been prepared for the next render/retry
    expect(createdCount).toBe(2);
    Wrapped({ adminKey: 'k' });
    expect(renderedTypes).toHaveLength(2);
    expect(renderedTypes[0]).not.toBe(renderedTypes[1]);

    const recovered = await loadedFactories[1]();
    expect(typeof recovered.default).toBe('function');
  });

  it('statically bundles ConfigModal with modal AppErrorBoundary and handles config fetch failures gracefully', () => {
    const appRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appRaw).toContain("import ConfigModal from './components/ConfigModal';");
    expect(appRaw).not.toContain("lazy(() => import('./components/ConfigModal'))");
    expect(appRaw).toContain('variant="modal"');
    expect(appRaw).not.toMatch(/<Suspense\s+fallback=\{null\}>\s*<ConfigModal/);

    const mainRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/main.tsx'), 'utf-8');
    expect(mainRaw).toContain('cleanChunkReloadQueryParam');

    const boundaryRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/AppErrorBoundary.tsx'),
      'utf-8'
    );
    expect(boundaryRaw).toContain("variant?: 'inline' | 'modal'");
    expect(boundaryRaw).toContain('createPortal');
    expect(boundaryRaw).toContain('triggerHardReload');

    const configModalRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx'),
      'utf-8'
    );
    expect(configModalRaw).toContain('loadError');
    expect(configModalRaw).toContain('if (!r.ok)');
  });
});
