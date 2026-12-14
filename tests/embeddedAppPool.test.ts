import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { CustomWebAppItem } from '../ui/src/types/customWebApps';
import type { DiscoverAppItem } from '../ui/src/types/discoverApps';
import {
  MAX_EMBEDDED_KEEP_ALIVE,
  activateEmbeddedPoolApp,
  reloadEmbeddedPoolApp,
  reconcileEmbeddedPoolWithDiscoverApps,
  reconcileActiveEmbeddedApp,
  resolveEmbeddedLayerClass,
  resolveEmbeddedSlotClass,
  releaseEmbeddedIframeFocus,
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

describe('embeddedAppPool — LRU keep-alive pool (max 3)', () => {
  it('sets default capacity to 3', () => {
    expect(MAX_EMBEDDED_KEEP_ALIVE).toBe(3);
  });

  it('activates up to 3 distinct apps in stable slot order and preserves reloadKey on revisit', () => {
    const appA = makeCustomApp('a');
    const appB = makeCustomApp('b');
    const appC = makeCustomApp('c');

    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, appA);
    pool = activateEmbeddedPoolApp(pool, appB);
    pool = activateEmbeddedPoolApp(pool, appC);

    expect(pool.map((e) => e.app.id)).toEqual(['a', 'b', 'c']);
    expect(pool.map((e) => e.reloadKey)).toEqual([0, 0, 0]);

    // Re-visiting appA must keep its DOM slot order ['a', 'b', 'c'] to avoid iframe reload
    const revisited = activateEmbeddedPoolApp(pool, appA);
    expect(revisited.map((e) => e.app.id)).toEqual(['a', 'b', 'c']);
    expect(revisited[0].reloadKey).toBe(0);
    expect(revisited[0].lastAccessedSeq).toBeGreaterThan(revisited[2].lastAccessedSeq);
  });

  it('evicts the least recently accessed app when opening a 4th app without reordering survivors', () => {
    const appA = makeCustomApp('a');
    const appB = makeCustomApp('b');
    const appC = makeCustomApp('c');
    const appD = makeCustomApp('d');

    let pool: EmbeddedAppPoolEntry[] = [];
    pool = activateEmbeddedPoolApp(pool, appA); // seq 1
    pool = activateEmbeddedPoolApp(pool, appB); // seq 2
    pool = activateEmbeddedPoolApp(pool, appC); // seq 3
    pool = activateEmbeddedPoolApp(pool, appA); // seq 4 -> LRU is now appB (seq 2)

    const nextPool = activateEmbeddedPoolApp(pool, appD); // evicts appB, keeps a, c in order
    expect(nextPool.map((e) => e.app.id)).toEqual(['a', 'c', 'd']);
    expect(nextPool.map((e) => e.reloadKey)).toEqual([0, 0, 0]);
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
  it('App.tsx & DiscoverWorkspaceStage.tsx mount a persistent keep-alive stage outside discover tab switching with max 3 LRU slots', () => {
    const app = readUi('App.tsx');
    const stage = readUi('components/DiscoverWorkspaceStage.tsx');

    expect(app).toContain("from './utils/embeddedAppPool'");
    expect(app).toContain('MAX_EMBEDDED_KEEP_ALIVE');
    expect(app).toContain('activateEmbeddedPoolApp');
    expect(app).toContain('reloadEmbeddedPoolApp');
    expect(app).toContain('reconcileEmbeddedPoolWithDiscoverApps');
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
