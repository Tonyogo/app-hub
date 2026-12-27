import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { CustomWebAppItem } from '../ui/src/types/customWebApps';
import type { DiscoverAppItem } from '../ui/src/types/discoverApps';
import {
  MAX_EMBEDDED_KEEP_ALIVE,
  MIN_DISCOVER_KEEP_ALIVE,
  EMBEDDED_KEEP_ALIVE_TTL_MS,
  EMBEDDED_TTL_SWEEP_INTERVAL_MS,
  isBuiltinWorkbenchId,
  getNextKeepAliveSeq,
  recordBuiltinWorkbenchAccess,
  refreshBuiltinWorkbenchTimestamps,
  activateEmbeddedPoolApp,
  touchEmbeddedPoolApp,
  refreshEmbeddedPoolTimestamps,
  pruneExpiredEmbeddedPoolApps,
  pruneExpiredKeepAlivePool,
  reloadEmbeddedPoolApp,
  reconcileEmbeddedPoolWithDiscoverApps,
  reconcileActiveEmbeddedApp,
  resolveEmbeddedLayerClass,
  resolveEmbeddedSlotClass,
  releaseEmbeddedIframeFocus,
  type BuiltinWorkbenchAccessMap,
  type EmbeddedAppPoolEntry,
} from '../ui/src/utils/embeddedAppPool';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

const makeCustomApp = (
  id: string,
  overrides: Partial<CustomWebAppItem> = {}
): CustomWebAppItem => ({
  id,
  name: `App ${id}`,
  url: `https://${id}.example.com`,
  description: `Description ${id}`,
  icon: 'Globe',
  color: 'from-blue-500 to-cyan-600',
  useGateway: false,
  createdAt: 1700000000000,
  ...overrides,
});

const makeDiscoverCustomApp = (
  id: string,
  overrides: Partial<DiscoverAppItem> = {}
): DiscoverAppItem => ({
  id,
  type: 'custom',
  name: `App ${id}`,
  url: `https://${id}.example.com`,
  description: `Description ${id}`,
  icon: 'Globe',
  color: 'from-blue-500 to-cyan-600',
  enabled: true,
  order: 0,
  useGateway: false,
  createdAt: 1700000000000,
  ...overrides,
});

describe('embeddedAppPool — Unified LRU + TTL keep-alive pool (min 2, unbounded max)', () => {
  it('removes default capacity cap (Infinity), sets minimum keep-alive floor to 2, and default idle TTL to 10 minutes', () => {
    expect(MAX_EMBEDDED_KEEP_ALIVE).toBe(Number.POSITIVE_INFINITY);
    expect(MIN_DISCOVER_KEEP_ALIVE).toBe(2);
    expect(EMBEDDED_KEEP_ALIVE_TTL_MS).toBe(10 * 60 * 1000);
    expect(EMBEDDED_TTL_SWEEP_INTERVAL_MS).toBe(30 * 1000);
    expect(isBuiltinWorkbenchId('playground')).toBe(true);
    expect(isBuiltinWorkbenchId('agentGroupChat')).toBe(true);
    expect(isBuiltinWorkbenchId('custom_1')).toBe(false);
  });

  it('recycles expired built-in workbenches and embedded apps together while keeping at least 2 resident apps', () => {
    const t0 = 1_700_000_000_000;
    const ttl = 10 * 60 * 1000;
    let builtinAccess: BuiltinWorkbenchAccessMap = {};
    let pool: EmbeddedAppPoolEntry[] = [];

    // Open playground (t0), agentGroupChat (t0+1m), app A (t0+2m), app B (t0+3m)
    builtinAccess = recordBuiltinWorkbenchAccess(builtinAccess, pool, 'playground', t0);
    builtinAccess = recordBuiltinWorkbenchAccess(
      builtinAccess,
      pool,
      'agentGroupChat',
      t0 + 60_000
    );
    pool = activateEmbeddedPoolApp(
      pool,
      makeCustomApp('a'),
      3,
      undefined,
      t0 + 2 * 60_000,
      ttl,
      getNextKeepAliveSeq(builtinAccess, pool)
    );
    pool = activateEmbeddedPoolApp(
      pool,
      makeCustomApp('b'),
      3,
      undefined,
      t0 + 3 * 60_000,
      ttl,
      getNextKeepAliveSeq(builtinAccess, pool)
    );

    // At t0 + 11m: playground & agentGroupChat are both expired; both can be evicted because A & B remain (total 2)
    const after11m = pruneExpiredKeepAlivePool({
      mountedWorkbenches: { playground: true, agentGroupChat: true },
      builtinAccess,
      embeddedPool: pool,
      now: t0 + 11 * 60_000,
      ttlMs: ttl,
      minKeepAlive: 2,
    });
    expect(after11m.evictedIds).toEqual(['playground', 'agentGroupChat']);
    expect(after11m.mountedWorkbenches).toEqual({ playground: false, agentGroupChat: false });
    expect(after11m.builtinAccess).toEqual({});
    expect(after11m.embeddedPool.map((e) => e.app.id)).toEqual(['a', 'b']);

    // Even at t0 + 60m with nothing protected, floor of 2 keeps both A & B resident
    const after60m = pruneExpiredKeepAlivePool({
      mountedWorkbenches: after11m.mountedWorkbenches,
      builtinAccess: after11m.builtinAccess,
      embeddedPool: after11m.embeddedPool,
      now: t0 + 60 * 60_000,
      ttlMs: ttl,
      minKeepAlive: 2,
    });
    expect(after60m.evictedIds).toEqual([]);
    expect(after60m.embeddedPool).toBe(after11m.embeddedPool);
  });

  it('evicts the oldest unprotected app across built-in and embedded while respecting protectedIds and floor=2', () => {
    const t0 = 1_700_000_000_000;
    const ttl = 10 * 60 * 1000;
    let builtinAccess: BuiltinWorkbenchAccessMap = {};
    let pool: EmbeddedAppPoolEntry[] = [];

    // Resident order by idle time (oldest -> newest): app A (t0), playground (t0+1m), app B (t0+2m)
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'), 3, undefined, t0, ttl);
    builtinAccess = recordBuiltinWorkbenchAccess(builtinAccess, pool, 'playground', t0 + 60_000);
    pool = activateEmbeddedPoolApp(
      pool,
      makeCustomApp('b'),
      3,
      undefined,
      t0 + 2 * 60_000,
      ttl,
      getNextKeepAliveSeq(builtinAccess, pool)
    );

    // At t0 + 60m, app A is currently visible (protected), so playground (oldest unprotected) is evicted
    // and app B stays to satisfy minKeepAlive=2
    const result = pruneExpiredKeepAlivePool({
      mountedWorkbenches: { playground: true, agentGroupChat: false },
      builtinAccess,
      embeddedPool: pool,
      protectedIds: new Set(['a']),
      now: t0 + 60 * 60_000,
      ttlMs: ttl,
      minKeepAlive: 2,
    });
    expect(result.evictedIds).toEqual(['playground']);
    expect(result.mountedWorkbenches.playground).toBe(false);
    expect(result.embeddedPool.map((e) => e.app.id)).toEqual(['a', 'b']);

    // refreshBuiltinWorkbenchTimestamps only bumps hiding entries forward
    const stamped = refreshBuiltinWorkbenchTimestamps(
      builtinAccess,
      new Set(['playground', 'custom_ignored']),
      t0 + 5 * 60_000
    );
    expect(stamped.playground?.lastAccessedAt).toBe(t0 + 5 * 60_000);
    expect(stamped.agentGroupChat).toBeUndefined();
    expect(
      refreshBuiltinWorkbenchTimestamps(stamped, new Set(['playground']), t0 + 2 * 60_000)
    ).toBe(stamped);
  });

  it('respects minKeepAlive floor inside pruneExpiredEmbeddedPoolApps', () => {
    const t0 = 1_700_000_000_000;
    const ttl = 10 * 60 * 1000;
    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'), 3, undefined, t0, ttl);
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('b'), 3, undefined, t0 + 1_000, ttl);
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('c'), 3, undefined, t0 + 2_000, ttl);

    const pruned = pruneExpiredEmbeddedPoolApps(pool, t0 + 60 * 60_000, ttl, undefined, 2);
    expect(pruned.map((e) => e.app.id)).toEqual(['b', 'c']);
  });

  it('prunes expired background apps while protecting visible apps and preserving DOM order', () => {
    const t0 = 1_700_000_000_000;
    const ttl = 10 * 60 * 1000;
    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'), 3, undefined, t0, ttl);
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('b'), 3, undefined, t0 + 1_000, ttl);
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('c'), 3, undefined, t0 + 8 * 60 * 1000, ttl);

    // Before expiration -> returns exact same array reference
    expect(pruneExpiredEmbeddedPoolApps(pool, t0 + 9 * 60 * 1000, ttl)).toBe(pool);

    // At t0 + 10m: 'a' is expired (protected so kept), 'b' is within TTL by 1s, 'c' is fresh
    const protectedSet = new Set(['a']);
    const withProtection = pruneExpiredEmbeddedPoolApps(pool, t0 + ttl, ttl, protectedSet);
    expect(withProtection).toBe(pool);

    // Without protection: 'a' expires, 'b' & 'c' survive in original DOM order
    const evictedA = pruneExpiredEmbeddedPoolApps(pool, t0 + ttl, ttl);
    expect(evictedA.map((e) => e.app.id)).toEqual(['b', 'c']);

    // At t0 + 10m + 5s with 'b' protected: 'a' evicted, 'b' protected, 'c' fresh
    const evictedAOnly = pruneExpiredEmbeddedPoolApps(pool, t0 + ttl + 5_000, ttl, new Set(['b']));
    expect(evictedAOnly.map((e) => e.app.id)).toEqual(['b', 'c']);
  });

  it('combines TTL sweeping with LRU activation without disturbing surviving slot order', () => {
    const t0 = 1_700_000_000_000;
    const ttl = 10 * 60 * 1000;
    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'), 3, undefined, t0, ttl);
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('b'), 3, undefined, t0 + 9 * 60 * 1000, ttl);

    // Activate 'c' at t0 + 10m: pool only has 2 items (< maxSize 3), but 'a' is TTL-expired and swept
    const nextPool = activateEmbeddedPoolApp(pool, makeCustomApp('c'), 3, undefined, t0 + ttl, ttl);
    expect(nextPool.map((e) => e.app.id)).toEqual(['b', 'c']);
    expect(nextPool[1].lastAccessedAt).toBe(t0 + ttl);
  });

  it('updates lastAccessedSeq and lastAccessedAt via touchEmbeddedPoolApp with optional throttling', () => {
    const t0 = 1_700_000_000_000;
    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'), 3, undefined, t0);
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('b'), 3, undefined, t0 + 500);

    // Unknown id returns original reference
    expect(touchEmbeddedPoolApp(pool, 'missing', t0 + 1_000)).toBe(pool);

    // Already most-recent within throttle window returns original reference
    expect(touchEmbeddedPoolApp(pool, 'b', t0 + 700, 1_000)).toBe(pool);

    // Focusing older entry 'a' refreshes its seq & timestamp without reordering DOM slots
    const touchedA = touchEmbeddedPoolApp(pool, 'a', t0 + 2_000, 1_000);
    expect(touchedA.map((e) => e.app.id)).toEqual(['a', 'b']);
    expect(touchedA[0].lastAccessedAt).toBe(t0 + 2_000);
    expect(touchedA[0].lastAccessedSeq).toBeGreaterThan(touchedA[1].lastAccessedSeq);

    // Reload also refreshes lastAccessedSeq and lastAccessedAt
    const reloadedB = reloadEmbeddedPoolApp(touchedA, 'b', t0 + 5_000);
    expect(reloadedB[1].reloadKey).toBe(1);
    expect(reloadedB[1].lastAccessedAt).toBe(t0 + 5_000);
    expect(reloadedB[1].lastAccessedSeq).toBeGreaterThan(reloadedB[0].lastAccessedSeq);
  });

  it('refreshes timestamps only for specified entries when transitioning to background', () => {
    const t0 = 1_700_000_000_000;
    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'), 3, undefined, t0);
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('b'), 3, undefined, t0 + 5_000);

    // Empty set or backward timestamp -> exact same array reference
    expect(refreshEmbeddedPoolTimestamps(pool, new Set(), t0 + 10_000)).toBe(pool);
    expect(refreshEmbeddedPoolTimestamps(pool, new Set(['a']), t0 - 1_000)).toBe(pool);

    const refreshed = refreshEmbeddedPoolTimestamps(pool, new Set(['a']), t0 + 60_000);
    expect(refreshed[0].lastAccessedAt).toBe(t0 + 60_000);
    expect(refreshed[1].lastAccessedAt).toBe(t0 + 5_000);
  });

  it('keeps more than 3 active apps resident by default without LRU count eviction', () => {
    const t0 = 1_700_000_000_000;
    const ttl = 10 * 60 * 1000;
    const appA = makeCustomApp('a');
    const appB = makeCustomApp('b');
    const appC = makeCustomApp('c');
    const appD = makeCustomApp('d');
    const appE = makeCustomApp('e');

    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, appA, undefined, undefined, t0, ttl);
    pool = activateEmbeddedPoolApp(pool, appB, undefined, undefined, t0 + 1_000, ttl);
    pool = activateEmbeddedPoolApp(pool, appC, undefined, undefined, t0 + 2_000, ttl);
    pool = activateEmbeddedPoolApp(pool, appD, undefined, undefined, t0 + 3_000, ttl);
    pool = activateEmbeddedPoolApp(pool, appE, undefined, undefined, t0 + 4_000, ttl);

    expect(pool.map((e) => e.app.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(pool.map((e) => e.reloadKey)).toEqual([0, 0, 0, 0, 0]);

    // Re-visiting appA must keep its DOM slot order to avoid iframe reload
    const revisited = activateEmbeddedPoolApp(pool, appA, undefined, undefined, t0 + 5_000, ttl);
    expect(revisited.map((e) => e.app.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(revisited[0].reloadKey).toBe(0);
    expect(revisited[0].lastAccessedSeq).toBeGreaterThan(revisited[4].lastAccessedSeq);
  });

  it('still evicts the least recently accessed app when an explicit finite maxSize is provided', () => {
    const appA = makeCustomApp('a');
    const appB = makeCustomApp('b');
    const appC = makeCustomApp('c');
    const appD = makeCustomApp('d');

    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, appA, 3); // seq 1
    pool = activateEmbeddedPoolApp(pool, appB, 3); // seq 2
    pool = activateEmbeddedPoolApp(pool, appC, 3); // seq 3
    pool = activateEmbeddedPoolApp(pool, appA, 3); // seq 4 -> LRU is now appB (seq 2)

    const nextPool = activateEmbeddedPoolApp(pool, appD, 3); // evicts appB, keeps a, c in order
    expect(nextPool.map((e) => e.app.id)).toEqual(['a', 'c', 'd']);
    expect(nextPool.map((e) => e.reloadKey)).toEqual([0, 0, 0]);
  });

  it('rejects NaN and < 1 maxSize values cleanly', () => {
    const pool = activateEmbeddedPoolApp([], makeCustomApp('a'));
    expect(activateEmbeddedPoolApp(pool, makeCustomApp('b'), Number.NaN)).toEqual([]);
    expect(activateEmbeddedPoolApp(pool, makeCustomApp('b'), 0)).toEqual([]);
  });

  it('increments reloadKey when re-activating an app whose url or useGateway changed', () => {
    const appA = makeCustomApp('a', { url: 'https://a.example.com', useGateway: false });
    let pool = activateEmbeddedPoolApp([], appA);

    // URL changed -> reloadKey increments
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a', { url: 'https://a2.example.com' }));
    expect(pool[0].reloadKey).toBe(1);
    expect(pool[0].app.url).toBe('https://a2.example.com');

    // useGateway changed -> reloadKey increments again
    pool = activateEmbeddedPoolApp(
      pool,
      makeCustomApp('a', { url: 'https://a2.example.com', useGateway: true })
    );
    expect(pool[0].reloadKey).toBe(2);
    expect(pool[0].app.useGateway).toBe(true);
  });

  it('ignores invalid apps without id or url', () => {
    const appA = makeCustomApp('a');
    const pool = activateEmbeddedPoolApp([], appA);
    expect(activateEmbeddedPoolApp(pool, makeCustomApp('', { url: 'https://x.com' }))).toBe(pool);
    expect(activateEmbeddedPoolApp(pool, makeCustomApp('b', { url: '   ' }))).toBe(pool);
  });

  it('reloads only the targeted app entry via reloadEmbeddedPoolApp', () => {
    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'));
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('b'));

    const reloaded = reloadEmbeddedPoolApp(pool, 'b');
    expect(reloaded[0].reloadKey).toBe(0);
    expect(reloaded[1].reloadKey).toBe(1);

    // Unknown id returns exact same array reference
    expect(reloadEmbeddedPoolApp(pool, 'missing')).toBe(pool);
  });

  it('reconciles pool entries with updated discoverApps (removes deleted/disabled, reloads on url/useGateway change, updates metadata silently)', () => {
    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('a'));
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('b'));
    pool = activateEmbeddedPoolApp(pool, makeCustomApp('c'));

    const unchangedDiscover: DiscoverAppItem[] = [
      makeDiscoverCustomApp('a'),
      makeDiscoverCustomApp('b'),
      makeDiscoverCustomApp('c'),
    ];
    expect(reconcileEmbeddedPoolWithDiscoverApps(pool, unchangedDiscover)).toBe(pool);

    const updatedDiscover: DiscoverAppItem[] = [
      // 'a': metadata-only change -> no reload
      makeDiscoverCustomApp('a', { name: 'App A Renamed', icon: 'Terminal' }),
      // 'b': disabled -> evicted
      makeDiscoverCustomApp('b', { enabled: false }),
      // 'c': url changed -> reloadKey increments
      makeDiscoverCustomApp('c', { url: 'https://c-new.example.com' }),
    ];
    const reconciled = reconcileEmbeddedPoolWithDiscoverApps(pool, updatedDiscover);
    expect(reconciled.map((e) => e.app.id)).toEqual(['a', 'c']);
    expect(reconciled[0].app.name).toBe('App A Renamed');
    expect(reconciled[0].reloadKey).toBe(0);
    expect(reconciled[1].app.url).toBe('https://c-new.example.com');
    expect(reconciled[1].reloadKey).toBe(1);
  });

  it('reconciles activeEmbeddedApp reference cleanly', () => {
    const active = makeCustomApp('a');
    expect(reconcileActiveEmbeddedApp(null, [makeDiscoverCustomApp('a')])).toBeNull();
    expect(reconcileActiveEmbeddedApp(active, [makeDiscoverCustomApp('a')])).toBe(active);
    expect(
      reconcileActiveEmbeddedApp(active, [makeDiscoverCustomApp('a', { enabled: false })])
    ).toBeNull();

    const renamed = reconcileActiveEmbeddedApp(active, [
      makeDiscoverCustomApp('a', { name: 'Updated A' }),
    ]);
    expect(renamed?.name).toBe('Updated A');
    expect(renamed?.url).toBe(active.url);
  });
});

describe('App.tsx & EmbeddedWebView.tsx — Persistent external app keep-alive wiring', () => {
  it('App.tsx & DiscoverWorkspaceStage.tsx mount a persistent keep-alive stage outside discover tab switching with TTL-managed slots', () => {
    const app = readUi('App.tsx');
    const stage = readUi('components/DiscoverWorkspaceStage.tsx');

    expect(app).toContain("from './utils/embeddedAppPool'");
    expect(app).toContain('MAX_EMBEDDED_KEEP_ALIVE');
    expect(app).toContain('MIN_DISCOVER_KEEP_ALIVE');
    expect(app).toContain('EMBEDDED_KEEP_ALIVE_TTL_MS');
    expect(app).toContain('EMBEDDED_TTL_SWEEP_INTERVAL_MS');
    expect(app).toContain('recordBuiltinWorkbenchAccess');
    expect(app).toContain('refreshBuiltinWorkbenchTimestamps');
    expect(app).toContain('activateEmbeddedPoolApp');
    expect(app).toContain('touchEmbeddedPoolApp');
    expect(app).toContain('refreshEmbeddedPoolTimestamps');
    expect(app).toContain('pruneExpiredKeepAlivePool');
    expect(app).toContain('reloadEmbeddedPoolApp');
    expect(app).toContain('reconcileEmbeddedPoolWithDiscoverApps');
    expect(app).toContain('visibilitychange');
    expect(app).toContain('<DiscoverWorkspaceStage');
    expect(app).toContain('setEmbeddedPool([])');
    expect(app).toMatch(
      /handleRefresh[\s\S]*?handleReloadPane\(discoverWorkspace\.focusedPaneId\)/
    );
    expect(app).toMatch(/handleReloadPane[\s\S]*?reloadEmbeddedPoolApp/);

    expect(stage).toContain('data-testid="discover-workspace-stage"');
    expect(stage).toContain('data-testid={`embedded-keepalive-slot-${entry.app.id}`}');
    expect(stage).toContain('key={`${entry.app.id}_${entry.reloadKey}`}');
    expect(stage).toContain('el.inert = !isSlotVisible');

    // Keep-alive layer must not stay inside conditional discoverSubView === 'embeddedWeb'
    expect(app).not.toMatch(/\{discoverSubView === 'embeddedWeb' && activeEmbeddedApp && \(/);
  });

  it('EmbeddedWebView.tsx gates View Transition sync hook by isActive and keeps theme sync across keep-alive slots', () => {
    const embedded = readUi('components/EmbeddedWebView.tsx');
    expect(embedded).toContain('isActive?: boolean');
    expect(embedded).toContain('if (!isActive)');
    expect(embedded).toContain('[reloadKey, app.url, app.useGateway]');
  });

  it('isolates inactive embedded iframes with display:none, explicit blur, tabIndex=-1, and active-only postMessage sync', () => {
    // 1. Layer & slot class helpers use `hidden` (display: none) when inactive to prevent cross-iframe focus/IME leaks
    expect(resolveEmbeddedLayerClass(false, false)).toBe('hidden');
    expect(resolveEmbeddedLayerClass(false, true)).toBe('hidden');
    expect(resolveEmbeddedLayerClass(true, false)).toContain('z-10');
    expect(resolveEmbeddedLayerClass(true, false)).toContain('p-0 md:p-6');
    expect(resolveEmbeddedLayerClass(true, true)).toContain('p-0');
    expect(resolveEmbeddedLayerClass(true, true)).not.toContain('md:p-6');

    expect(resolveEmbeddedSlotClass(false)).toBe('hidden');
    expect(resolveEmbeddedSlotClass(true)).toBe(
      'relative z-10 w-full h-full flex flex-col min-h-0'
    );

    // 2. releaseEmbeddedIframeFocus safely blurs iframe and handles null / errors
    let blurCount = 0;
    const fakeIframe = {
      blur: () => {
        blurCount += 1;
      },
    };
    expect(releaseEmbeddedIframeFocus(fakeIframe, { activeElement: fakeIframe })).toBe(true);
    expect(blurCount).toBe(1);

    // Also blurs activeElement when iframe ref was detached or differs
    let activeBlurCount = 0;
    const otherActive = {
      blur: () => {
        activeBlurCount += 1;
      },
    };
    expect(releaseEmbeddedIframeFocus(null, { activeElement: otherActive })).toBe(false);
    expect(activeBlurCount).toBe(0);

    expect(
      releaseEmbeddedIframeFocus(
        {
          blur: () => {
            throw new Error('restricted');
          },
        },
        null
      )
    ).toBe(false);

    // 3. DiscoverWorkspaceStage wires hidden, inert, aria-hidden, and active state into embedded keep-alive slots
    const stage = readUi('components/DiscoverWorkspaceStage.tsx');
    expect(stage).toContain('hidden={!isSlotVisible}');
    expect(stage).toContain('aria-hidden={!isSlotVisible}');
    expect(stage).toContain('isActive={isSlotVisible}');

    // 4. EmbeddedWebView releases focus on deactivation, skips background postMessage, and sets tabIndex=-1
    const embedded = readUi('components/EmbeddedWebView.tsx');
    expect(embedded).toContain('releaseEmbeddedIframeFocus(iframeRef.current)');
    expect(embedded).toMatch(
      /if\s*\(!isActive\)\s*\{\s*releaseEmbeddedIframeFocus\(iframeRef\.current\);\s*return;\s*\}/
    );
    expect(embedded).toMatch(/handleIframeLoad[\s\S]*?if\s*\(isActive\)\s*\{\s*syncIframeState/);
    expect(embedded).toContain('tabIndex={isActive ? undefined : -1}');
    expect(embedded).toContain('aria-hidden={!isActive}');
  });
});
