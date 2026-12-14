import type { CustomWebAppItem } from '../types/customWebApps';
import type { DiscoverAppItem } from '../types/discoverApps';

export const MAX_EMBEDDED_KEEP_ALIVE = 3;

export interface EmbeddedAppPoolEntry {
  app: CustomWebAppItem;
  reloadKey: number;
  lastAccessedSeq: number;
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

function findLowestSeqIndex(
  entries: EmbeddedAppPoolEntry[],
  protectedAppId?: string,
  protectedAppIds?: ReadonlySet<string>
): number {
  let targetIndex = -1;
  let lowestSeq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (protectedAppId && entry.app.id === protectedAppId) {
      continue;
    }
    if (protectedAppIds?.has(entry.app.id)) {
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
 * Activates an external app in the keep-alive pool while preserving DOM array order
 * of all surviving entries so browsers do not reload backgrounded <iframe> elements.
 */
export function activateEmbeddedPoolApp(
  pool: EmbeddedAppPoolEntry[],
  app: CustomWebAppItem,
  maxSize: number = MAX_EMBEDDED_KEEP_ALIVE,
  protectedAppIds?: ReadonlySet<string>
): EmbeddedAppPoolEntry[] {
  if (!app?.id || !app?.url?.trim()) {
    return pool;
  }
  if (!Number.isFinite(maxSize) || maxSize < 1) {
    return [];
  }

  const limit = Math.floor(maxSize);
  const nextSeq = pool.reduce((max, entry) => Math.max(max, entry.lastAccessedSeq), 0) + 1;
  const existingIndex = pool.findIndex((entry) => entry.app.id === app.id);

  if (existingIndex >= 0) {
    const existing = pool[existingIndex];
    const requiresReload =
      existing.app.url !== app.url || Boolean(existing.app.useGateway) !== Boolean(app.useGateway);
    const updated = pool.map((entry, idx) =>
      idx === existingIndex
        ? {
            app,
            reloadKey: requiresReload ? existing.reloadKey + 1 : existing.reloadKey,
            lastAccessedSeq: nextSeq,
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

  const surviving = [...pool];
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
  });

  return surviving;
}

/**
 * Increments reloadKey only for the requested embedded app so other kept-alive pages stay intact.
 */
export function reloadEmbeddedPoolApp(
  pool: EmbeddedAppPoolEntry[],
  appId: string
): EmbeddedAppPoolEntry[] {
  if (!appId || !pool.some((entry) => entry.app.id === appId)) {
    return pool;
  }

  return pool.map((entry) =>
    entry.app.id === appId ? { ...entry, reloadKey: entry.reloadKey + 1 } : entry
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
