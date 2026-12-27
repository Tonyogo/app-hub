import type { CustomWebAppItem } from '../types/customWebApps';
import type { DiscoverAppItem } from '../types/discoverApps';

export const MAX_EMBEDDED_KEEP_ALIVE = Number.POSITIVE_INFINITY;
export const MIN_DISCOVER_KEEP_ALIVE = 2;
export const EMBEDDED_KEEP_ALIVE_TTL_MS = 10 * 60 * 1000;
export const EMBEDDED_TTL_SWEEP_INTERVAL_MS = 30 * 1000;

export type BuiltinWorkbenchId = 'playground' | 'agentGroupChat';

export interface BuiltinWorkbenchAccessEntry {
  lastAccessedAt: number;
  lastAccessedSeq: number;
}

export type BuiltinWorkbenchAccessMap = Partial<
  Record<BuiltinWorkbenchId, BuiltinWorkbenchAccessEntry>
>;

export interface MountedWorkbenchesState {
  playground: boolean;
  agentGroupChat: boolean;
}

export interface EmbeddedAppPoolEntry {
  app: CustomWebAppItem;
  reloadKey: number;
  lastAccessedSeq: number;
  lastAccessedAt: number;
}

export function isBuiltinWorkbenchId(paneId: string): paneId is BuiltinWorkbenchId {
  return paneId === 'playground' || paneId === 'agentGroupChat';
}

function toCustomWebAppItem(item: DiscoverAppItem, fallbackCreatedAt?: number): CustomWebAppItem {
  return {
    id: item.id,
    name: item.name,
    url: item.url || '',
    description: item.description,
    icon: item.icon,
    color: item.color,
    useGateway: item.useGateway,
    createdAt: item.createdAt ?? fallbackCreatedAt ?? Date.now(),
  };
}

function hasCustomAppChanged(prev: CustomWebAppItem, next: CustomWebAppItem): boolean {
  return (
    prev.name !== next.name ||
    prev.url !== next.url ||
    prev.description !== next.description ||
    prev.icon !== next.icon ||
    prev.color !== next.color ||
    Boolean(prev.useGateway) !== Boolean(next.useGateway)
  );
}

function isEntryProtected(
  appId: string,
  protectedAppId?: string,
  protectedAppIds?: ReadonlySet<string>
): boolean {
  if (protectedAppId && appId === protectedAppId) {
    return true;
  }
  return Boolean(protectedAppIds?.has(appId));
}

function findLowestSeqIndex(
  entries: EmbeddedAppPoolEntry[],
  protectedAppId?: string,
  protectedAppIds?: ReadonlySet<string>
): number {
  let targetIndex = -1;
  let lowestSeq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (isEntryProtected(entry.app.id, protectedAppId, protectedAppIds)) {
      continue;
    }
    if (entry.lastAccessedSeq < lowestSeq) {
      lowestSeq = entry.lastAccessedSeq;
      targetIndex = i;
    }
  }

  return targetIndex;
}

/**
 * Computes the next global monotonic access sequence number across both
 * built-in workbenches and external embedded apps.
 */
export function getNextKeepAliveSeq(
  builtinAccess: BuiltinWorkbenchAccessMap,
  embeddedPool: ReadonlyArray<EmbeddedAppPoolEntry>
): number {
  let maxSeq = 0;
  for (const entry of Object.values(builtinAccess)) {
    if (entry && entry.lastAccessedSeq > maxSeq) {
      maxSeq = entry.lastAccessedSeq;
    }
  }
  for (const entry of embeddedPool) {
    if (entry.lastAccessedSeq > maxSeq) {
      maxSeq = entry.lastAccessedSeq;
    }
  }
  return maxSeq + 1;
}

/**
 * Records access timestamp and global sequence for a built-in workbench.
 * Returns the original map reference when already most-recent within `minIntervalMs`.
 */
export function recordBuiltinWorkbenchAccess(
  builtinAccess: BuiltinWorkbenchAccessMap,
  embeddedPool: ReadonlyArray<EmbeddedAppPoolEntry>,
  workbenchId: BuiltinWorkbenchId,
  now: number = Date.now(),
  minIntervalMs: number = 0
): BuiltinWorkbenchAccessMap {
  const maxSeq = getNextKeepAliveSeq(builtinAccess, embeddedPool) - 1;
  const existing = builtinAccess[workbenchId];
  if (
    minIntervalMs > 0 &&
    existing &&
    existing.lastAccessedSeq === maxSeq &&
    now - existing.lastAccessedAt < minIntervalMs
  ) {
    return builtinAccess;
  }

  return {
    ...builtinAccess,
    [workbenchId]: {
      lastAccessedAt: now,
      lastAccessedSeq: maxSeq + 1,
    },
  };
}

/**
 * Refreshes `lastAccessedAt` for built-in workbenches transitioning to background
 * so their idle TTL starts from the hide time.
 */
export function refreshBuiltinWorkbenchTimestamps(
  builtinAccess: BuiltinWorkbenchAccessMap,
  workbenchIds: ReadonlySet<string>,
  now: number = Date.now()
): BuiltinWorkbenchAccessMap {
  if (workbenchIds.size === 0) {
    return builtinAccess;
  }

  let changed = false;
  const next: BuiltinWorkbenchAccessMap = { ...builtinAccess };

  for (const id of workbenchIds) {
    if (!isBuiltinWorkbenchId(id)) continue;
    const existing = next[id];
    if (!existing) {
      changed = true;
      next[id] = { lastAccessedAt: now, lastAccessedSeq: 0 };
      continue;
    }
    if (existing.lastAccessedAt < now) {
      changed = true;
      next[id] = { ...existing, lastAccessedAt: now };
    }
  }

  return changed ? next : builtinAccess;
}

/**
 * Refreshes `lastAccessedSeq` and `lastAccessedAt` for an existing pool entry
 * (e.g., when focusing/soloing a split pane) without reordering surviving slots.
 * Returns the original reference if the entry is already most-recent and was touched within `minIntervalMs`.
 */
export function touchEmbeddedPoolApp(
  pool: EmbeddedAppPoolEntry[],
  appId: string,
  now: number = Date.now(),
  minIntervalMs: number = 0,
  minNextSeq?: number
): EmbeddedAppPoolEntry[] {
  if (!appId) {
    return pool;
  }
  const existingIndex = pool.findIndex((entry) => entry.app.id === appId);
  if (existingIndex < 0) {
    return pool;
  }

  const maxSeq = pool.reduce((max, entry) => Math.max(max, entry.lastAccessedSeq), 0);
  const existing = pool[existingIndex];
  if (
    minIntervalMs > 0 &&
    existing.lastAccessedSeq === maxSeq &&
    (minNextSeq === undefined || existing.lastAccessedSeq >= minNextSeq - 1) &&
    now - existing.lastAccessedAt < minIntervalMs
  ) {
    return pool;
  }

  const nextSeq = Math.max(maxSeq + 1, minNextSeq ?? 0);
  return pool.map((entry, idx) =>
    idx === existingIndex
      ? {
          ...entry,
          lastAccessedSeq: nextSeq,
          lastAccessedAt: now,
        }
      : entry
  );
}

/**
 * Removes background embedded apps that have been idle longer than `ttlMs`.
 * Visible/protected apps remain mounted and have their timestamp preserved.
 * Respects `minKeepAlive` floor (evicting oldest expired entries first).
 * Returns the original array reference when nothing expires.
 */
export function pruneExpiredEmbeddedPoolApps(
  pool: EmbeddedAppPoolEntry[],
  now: number = Date.now(),
  ttlMs: number = EMBEDDED_KEEP_ALIVE_TTL_MS,
  protectedAppIds?: ReadonlySet<string>,
  minKeepAlive: number = 0
): EmbeddedAppPoolEntry[] {
  if (pool.length === 0 || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    return pool;
  }

  const floor = Number.isFinite(minKeepAlive) ? Math.max(0, Math.floor(minKeepAlive)) : 0;
  const maxEvictions = Math.max(0, pool.length - floor);
  if (maxEvictions === 0) {
    return pool;
  }

  const expiredCandidates = pool
    .filter((entry) => !protectedAppIds?.has(entry.app.id) && now - entry.lastAccessedAt >= ttlMs)
    .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt || a.lastAccessedSeq - b.lastAccessedSeq);

  if (expiredCandidates.length === 0) {
    return pool;
  }

  const toEvict = new Set(expiredCandidates.slice(0, maxEvictions).map((entry) => entry.app.id));
  return pool.filter((entry) => !toEvict.has(entry.app.id));
}

export interface UnifiedKeepAlivePruneInput {
  mountedWorkbenches: MountedWorkbenchesState;
  builtinAccess: BuiltinWorkbenchAccessMap;
  embeddedPool: EmbeddedAppPoolEntry[];
  protectedIds?: ReadonlySet<string>;
  now?: number;
  ttlMs?: number;
  minKeepAlive?: number;
}

export interface UnifiedKeepAlivePruneResult {
  mountedWorkbenches: MountedWorkbenchesState;
  builtinAccess: BuiltinWorkbenchAccessMap;
  embeddedPool: EmbeddedAppPoolEntry[];
  evictedIds: string[];
}

/**
 * Unified LRU + idle TTL recycling across built-in workbenches (`playground`,
 * `agentGroupChat`) and external embedded apps.
 * - Protected (currently visible/split) apps are never evicted.
 * - Total resident apps never drop below `minKeepAlive` (default 2).
 * - Oldest expired unprotected apps are evicted first (by `lastAccessedAt`, then `lastAccessedSeq`).
 * - Surviving embedded pool entries preserve DOM slot order so iframes never reload.
 */
export function pruneExpiredKeepAlivePool(
  input: UnifiedKeepAlivePruneInput
): UnifiedKeepAlivePruneResult {
  const {
    mountedWorkbenches,
    builtinAccess,
    embeddedPool,
    protectedIds,
    now = Date.now(),
    ttlMs = EMBEDDED_KEEP_ALIVE_TTL_MS,
    minKeepAlive = MIN_DISCOVER_KEEP_ALIVE,
  } = input;

  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    return { mountedWorkbenches, builtinAccess, embeddedPool, evictedIds: [] };
  }

  interface Candidate {
    id: string;
    kind: 'builtin' | 'embedded';
    lastAccessedAt: number;
    lastAccessedSeq: number;
  }

  const resident: Candidate[] = [];
  if (mountedWorkbenches.playground) {
    const access = builtinAccess.playground;
    resident.push({
      id: 'playground',
      kind: 'builtin',
      lastAccessedAt: access?.lastAccessedAt ?? 0,
      lastAccessedSeq: access?.lastAccessedSeq ?? 0,
    });
  }
  if (mountedWorkbenches.agentGroupChat) {
    const access = builtinAccess.agentGroupChat;
    resident.push({
      id: 'agentGroupChat',
      kind: 'builtin',
      lastAccessedAt: access?.lastAccessedAt ?? 0,
      lastAccessedSeq: access?.lastAccessedSeq ?? 0,
    });
  }
  for (const entry of embeddedPool) {
    resident.push({
      id: entry.app.id,
      kind: 'embedded',
      lastAccessedAt: entry.lastAccessedAt,
      lastAccessedSeq: entry.lastAccessedSeq,
    });
  }

  const floor = Number.isFinite(minKeepAlive) ? Math.max(0, Math.floor(minKeepAlive)) : 0;
  const maxEvictions = Math.max(0, resident.length - floor);
  if (maxEvictions === 0) {
    return { mountedWorkbenches, builtinAccess, embeddedPool, evictedIds: [] };
  }

  const expiredCandidates = resident
    .filter((item) => !protectedIds?.has(item.id) && now - item.lastAccessedAt >= ttlMs)
    .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt || a.lastAccessedSeq - b.lastAccessedSeq);

  if (expiredCandidates.length === 0) {
    return { mountedWorkbenches, builtinAccess, embeddedPool, evictedIds: [] };
  }

  const selected = expiredCandidates.slice(0, maxEvictions);
  const evictedBuiltinIds = new Set(selected.filter((c) => c.kind === 'builtin').map((c) => c.id));
  const evictedEmbeddedIds = new Set(
    selected.filter((c) => c.kind === 'embedded').map((c) => c.id)
  );

  let nextMounted = mountedWorkbenches;
  let nextBuiltinAccess = builtinAccess;
  if (evictedBuiltinIds.size > 0) {
    nextMounted = {
      playground: evictedBuiltinIds.has('playground') ? false : mountedWorkbenches.playground,
      agentGroupChat: evictedBuiltinIds.has('agentGroupChat')
        ? false
        : mountedWorkbenches.agentGroupChat,
    };
    nextBuiltinAccess = { ...builtinAccess };
    for (const id of evictedBuiltinIds) {
      delete nextBuiltinAccess[id as BuiltinWorkbenchId];
    }
  }

  const nextEmbeddedPool =
    evictedEmbeddedIds.size > 0
      ? embeddedPool.filter((entry) => !evictedEmbeddedIds.has(entry.app.id))
      : embeddedPool;

  return {
    mountedWorkbenches: nextMounted,
    builtinAccess: nextBuiltinAccess,
    embeddedPool: nextEmbeddedPool,
    evictedIds: selected.map((c) => c.id),
  };
}

/**
 * Refreshes `lastAccessedAt` for the specified pool entries (e.g., when visible
 * apps transition to the background so their idle TTL starts from the hide time).
 * Returns the original array reference when nothing changes.
 */
export function refreshEmbeddedPoolTimestamps(
  pool: EmbeddedAppPoolEntry[],
  appIds: ReadonlySet<string>,
  now: number = Date.now()
): EmbeddedAppPoolEntry[] {
  if (pool.length === 0 || appIds.size === 0) {
    return pool;
  }

  let changed = false;
  const nextPool = pool.map((entry) => {
    if (!appIds.has(entry.app.id)) {
      return entry;
    }
    if (entry.lastAccessedAt >= now) {
      return entry;
    }
    changed = true;
    return {
      ...entry,
      lastAccessedAt: now,
    };
  });

  return changed ? nextPool : pool;
}

/**
 * Activates an external app in the keep-alive pool while preserving DOM array order
 * of all surviving entries so browsers do not reload backgrounded <iframe> elements.
 * Uses idle TTL expiration by default (unbounded `maxSize = Infinity`) and still
 * supports an optional finite LRU cap when callers explicitly pass one.
 */
export function activateEmbeddedPoolApp(
  pool: EmbeddedAppPoolEntry[],
  app: CustomWebAppItem,
  maxSize: number = MAX_EMBEDDED_KEEP_ALIVE,
  protectedAppIds?: ReadonlySet<string>,
  now: number = Date.now(),
  ttlMs: number = EMBEDDED_KEEP_ALIVE_TTL_MS,
  minNextSeq?: number,
  minKeepAlive: number = 0
): EmbeddedAppPoolEntry[] {
  if (!app?.id || !app?.url?.trim()) {
    return pool;
  }
  if (Number.isNaN(maxSize) || maxSize < 1) {
    return [];
  }

  const limit = Number.isFinite(maxSize) ? Math.floor(maxSize) : Number.POSITIVE_INFINITY;
  const protectedWithActive = new Set<string>(protectedAppIds);
  protectedWithActive.add(app.id);

  // First sweep expired background entries (protecting active + visible split panes),
  // preserving at least `minKeepAlive` entries inside the embedded pool when specified.
  const prunedPool = pruneExpiredEmbeddedPoolApps(
    pool,
    now,
    ttlMs,
    protectedWithActive,
    minKeepAlive
  );
  const localNextSeq =
    prunedPool.reduce((max, entry) => Math.max(max, entry.lastAccessedSeq), 0) + 1;
  const nextSeq = Math.max(localNextSeq, minNextSeq ?? 0);
  const existingIndex = prunedPool.findIndex((entry) => entry.app.id === app.id);

  if (existingIndex >= 0) {
    const existing = prunedPool[existingIndex];
    const requiresReload =
      existing.app.url !== app.url || Boolean(existing.app.useGateway) !== Boolean(app.useGateway);
    const updated = prunedPool.map((entry, idx) =>
      idx === existingIndex
        ? {
            app,
            reloadKey: requiresReload ? existing.reloadKey + 1 : existing.reloadKey,
            lastAccessedSeq: nextSeq,
            lastAccessedAt: now,
          }
        : entry
    );

    while (updated.length > limit) {
      let evictIndex = findLowestSeqIndex(updated, app.id, protectedAppIds);
      if (evictIndex < 0) {
        evictIndex = findLowestSeqIndex(updated, app.id);
      }
      if (evictIndex < 0) break;
      updated.splice(evictIndex, 1);
    }

    return updated;
  }

  const surviving = [...prunedPool];
  while (surviving.length >= limit) {
    let evictIndex = findLowestSeqIndex(surviving, app.id, protectedAppIds);
    if (evictIndex < 0) {
      evictIndex = findLowestSeqIndex(surviving, app.id);
    }
    if (evictIndex < 0) break;
    surviving.splice(evictIndex, 1);
  }

  surviving.push({
    app,
    reloadKey: 0,
    lastAccessedSeq: nextSeq,
    lastAccessedAt: now,
  });

  return surviving;
}

/**
 * Increments reloadKey only for the requested embedded app so other kept-alive pages stay intact.
 */
export function reloadEmbeddedPoolApp(
  pool: EmbeddedAppPoolEntry[],
  appId: string,
  now: number = Date.now()
): EmbeddedAppPoolEntry[] {
  if (!appId || !pool.some((entry) => entry.app.id === appId)) {
    return pool;
  }

  const nextSeq = pool.reduce((max, entry) => Math.max(max, entry.lastAccessedSeq), 0) + 1;
  return pool.map((entry) =>
    entry.app.id === appId
      ? {
          ...entry,
          reloadKey: entry.reloadKey + 1,
          lastAccessedSeq: nextSeq,
          lastAccessedAt: now,
        }
      : entry
  );
}

/**
 * Synchronizes kept-alive pool entries with updated Discover Hub apps:
 * - removes deleted or disabled custom apps
 * - increments reloadKey when url or useGateway changes
 * - updates display metadata in-place without reloading the iframe
 */
export function reconcileEmbeddedPoolWithDiscoverApps(
  pool: EmbeddedAppPoolEntry[],
  discoverApps: DiscoverAppItem[]
): EmbeddedAppPoolEntry[] {
  if (pool.length === 0 || !Array.isArray(discoverApps)) {
    return pool;
  }

  const activeCustomApps = new Map<string, DiscoverAppItem>();
  for (const item of discoverApps) {
    if (item.type === 'custom' && item.enabled && item.url?.trim()) {
      activeCustomApps.set(item.id, item);
    }
  }

  let changed = false;
  const nextPool: EmbeddedAppPoolEntry[] = [];

  for (const entry of pool) {
    const matched = activeCustomApps.get(entry.app.id);
    if (!matched) {
      changed = true;
      continue;
    }

    const nextApp = toCustomWebAppItem(matched, entry.app.createdAt);
    const requiresReload =
      entry.app.url !== nextApp.url ||
      Boolean(entry.app.useGateway) !== Boolean(nextApp.useGateway);

    if (requiresReload) {
      changed = true;
      nextPool.push({
        ...entry,
        app: nextApp,
        reloadKey: entry.reloadKey + 1,
      });
    } else if (hasCustomAppChanged(entry.app, nextApp)) {
      changed = true;
      nextPool.push({
        ...entry,
        app: nextApp,
      });
    } else {
      nextPool.push(entry);
    }
  }

  return changed ? nextPool : pool;
}

export function reconcileActiveEmbeddedApp(
  activeApp: CustomWebAppItem | null,
  discoverApps: DiscoverAppItem[]
): CustomWebAppItem | null {
  if (!activeApp) {
    return null;
  }
  if (!Array.isArray(discoverApps)) {
    return activeApp;
  }

  const matched = discoverApps.find(
    (item) =>
      item.type === 'custom' &&
      item.enabled &&
      item.id === activeApp.id &&
      Boolean(item.url?.trim())
  );
  if (!matched) {
    return null;
  }

  const nextApp = toCustomWebAppItem(matched, activeApp.createdAt);
  return hasCustomAppChanged(activeApp, nextApp) ? nextApp : activeApp;
}

export interface FocusableElementLike {
  blur?: () => void;
}

export interface EmbeddedFocusDocumentLike {
  activeElement?: FocusableElementLike | null;
}

/**
 * Resolves the wrapper class for the external embedded keep-alive section.
 * Uses `hidden` (`display: none`) when inactive so background iframes are removed
 * from compositing, hit-testing, and focus/IME routing without reloading.
 */
export function resolveEmbeddedLayerClass(isVisible: boolean, isFullscreen: boolean): string {
  if (!isVisible) {
    return 'hidden';
  }
  return `absolute inset-0 z-10 flex flex-col overflow-hidden ${
    isFullscreen ? 'p-0' : 'p-0 md:p-6'
  }`;
}

/**
 * Resolves the slot class for an individual keep-alive external embedded app.
 * Uses `hidden` (`display: none`) for inactive slots to eliminate cross-iframe
 * focus retention, keyboard/IME hijacking, and overlapping WebKit compositor layers.
 */
export function resolveEmbeddedSlotClass(isSlotActive: boolean): string {
  if (!isSlotActive) {
    return 'hidden';
  }
  return 'relative z-10 w-full h-full flex flex-col min-h-0';
}

/**
 * Explicitly blurs an embedded iframe when its keep-alive slot becomes inactive.
 * Only blurs `iframe` (never an unrelated focused element in the active slot).
 */
export function releaseEmbeddedIframeFocus(
  iframe: FocusableElementLike | null | undefined,
  doc?: EmbeddedFocusDocumentLike | null
): boolean {
  if (!iframe) {
    return false;
  }
  let blurred = false;
  if (typeof iframe.blur === 'function') {
    try {
      iframe.blur();
      blurred = true;
    } catch {
      // Ignore blur errors in restricted environments
    }
  }
  if (!blurred) {
    const globalScope = globalThis as unknown as { document?: EmbeddedFocusDocumentLike };
    const targetDoc = doc !== undefined ? doc : (globalScope.document ?? null);
    const activeEl = targetDoc?.activeElement;
    if (activeEl && activeEl === iframe && typeof activeEl.blur === 'function') {
      try {
        activeEl.blur();
        blurred = true;
      } catch {
        // Ignore blur errors
      }
    }
  }
  return blurred;
}
