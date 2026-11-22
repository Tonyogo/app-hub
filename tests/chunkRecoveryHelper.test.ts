import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_STORAGE_KEY,
  isChunkLoadError,
  attemptChunkErrorAutoReload,
  loadWithChunkRetry,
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
    expect(appRaw).toContain(
      "const AgentGroupChatView = lazy(() => import('./components/AgentGroupChatView'));"
    );

    const boundaryRaw = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/AppErrorBoundary.tsx'),
      'utf-8'
    );
    expect(boundaryRaw).toContain('getDerivedStateFromError');
    expect(boundaryRaw).toContain('isChunkLoadError');
  });
});
