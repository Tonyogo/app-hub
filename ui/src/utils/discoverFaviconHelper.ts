const FAVICON_CACHE_MAX_ENTRIES = 200;
const FAILED_URL_MAX_ENTRIES = 1000;
const MAX_DATA_URL_LENGTH = 32 * 1024;
const CLIENT_FAVICON_FETCH_TIMEOUT_MS = 4500;

const resolvedCandidatesCache = new Map<string, string[]>();
const inflightRequests = new Map<string, Promise<string[]>>();
const failedIconUrls = new Set<string>();
const resolvedSuccessIconCache = new Map<string, string>();

export function resetDiscoverFaviconCaches(): void {
  resolvedCandidatesCache.clear();
  inflightRequests.clear();
  failedIconUrls.clear();
  resolvedSuccessIconCache.clear();
}

export function normalizeFaviconTargetUrl(rawUrl?: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^[a-zA-Z0-9+.-]+:/i.test(candidate)) {
      return null;
    }
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isSafeFaviconImageUrl(rawUrl?: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  if (/^data:/i.test(trimmed)) {
    if (trimmed.length > MAX_DATA_URL_LENGTH) return false;
    const isSafeImageData =
      /^data:image\/(?:svg\+xml|png|x-icon|vnd\.microsoft\.icon|jpeg|jpg|gif|webp|avif)(?:;[^,]*)?,/i.test(
        trimmed
      );
    if (!isSafeImageData) return false;
    return !/<script\b/i.test(trimmed);
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveSubpathDirectory(pathname: string): string | null {
  if (!pathname || pathname === '/') return null;

  if (pathname.endsWith('/')) {
    return pathname;
  }

  const lastSlash = pathname.lastIndexOf('/');
  const lastSegment = pathname.slice(lastSlash + 1);
  if (lastSegment && !lastSegment.includes('.')) {
    return `${pathname}/`;
  }

  const parentDir = pathname.slice(0, lastSlash + 1);
  return parentDir && parentDir !== '/' ? parentDir : null;
}

export function buildFallbackFaviconCandidates(rawTargetUrl: string): string[] {
  const normalized = normalizeFaviconTargetUrl(rawTargetUrl);
  if (!normalized) return [];

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return [];
  }

  const origin = parsed.origin;
  const subpathDir = resolveSubpathDirectory(parsed.pathname);
  const candidates: string[] = [];
  const seen = new Set<string>();

  const add = (item: string): void => {
    if (!seen.has(item)) {
      seen.add(item);
      candidates.push(item);
    }
  };

  if (subpathDir) {
    add(`${origin}${subpathDir}favicon.svg`);
    add(`${origin}${subpathDir}favicon.ico`);
    add(`${origin}${subpathDir}favicon.png`);
  }

  add(`${origin}/favicon.svg`);
  add(`${origin}/favicon.ico`);
  add(`${origin}/favicon.png`);
  add(`${origin}/apple-touch-icon.png`);

  return candidates;
}

function orderCandidatesForTarget(normalizedUrl: string, rawCandidates: string[]): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();

  const verifiedIcon = resolvedSuccessIconCache.get(normalizedUrl);
  if (verifiedIcon && !failedIconUrls.has(verifiedIcon) && isSafeFaviconImageUrl(verifiedIcon)) {
    seen.add(verifiedIcon);
    ordered.push(verifiedIcon);
  }

  for (const candidate of rawCandidates) {
    if (!candidate || seen.has(candidate) || failedIconUrls.has(candidate)) continue;
    if (!isSafeFaviconImageUrl(candidate)) continue;
    seen.add(candidate);
    ordered.push(candidate);
  }

  return ordered;
}

function setResolvedCache(normalizedUrl: string, candidates: string[]): void {
  if (
    resolvedCandidatesCache.size >= FAVICON_CACHE_MAX_ENTRIES &&
    !resolvedCandidatesCache.has(normalizedUrl)
  ) {
    const oldestKey = resolvedCandidatesCache.keys().next().value;
    if (oldestKey !== undefined) {
      resolvedCandidatesCache.delete(oldestKey);
    }
  }
  resolvedCandidatesCache.set(normalizedUrl, candidates);
}

export function getOrderedCachedFaviconCandidates(rawUrl?: string): string[] | null {
  const normalizedUrl = normalizeFaviconTargetUrl(rawUrl);
  if (!normalizedUrl) return null;

  const cached = resolvedCandidatesCache.get(normalizedUrl);
  if (!cached) return null;

  return orderCandidatesForTarget(normalizedUrl, cached);
}

export function markFaviconCandidateFailed(candidateUrl: string): void {
  if (!candidateUrl) return;
  if (failedIconUrls.size >= FAILED_URL_MAX_ENTRIES && !failedIconUrls.has(candidateUrl)) {
    const oldestKey = failedIconUrls.values().next().value;
    if (oldestKey !== undefined) {
      failedIconUrls.delete(oldestKey);
    }
  }
  failedIconUrls.add(candidateUrl);

  for (const [targetKey, successUrl] of resolvedSuccessIconCache.entries()) {
    if (successUrl === candidateUrl) {
      resolvedSuccessIconCache.delete(targetKey);
    }
  }
}

export function markFaviconCandidateSucceeded(targetUrl: string, candidateUrl: string): void {
  const normalizedUrl = normalizeFaviconTargetUrl(targetUrl);
  if (!normalizedUrl || !isSafeFaviconImageUrl(candidateUrl)) return;

  failedIconUrls.delete(candidateUrl);
  if (
    resolvedSuccessIconCache.size >= FAVICON_CACHE_MAX_ENTRIES &&
    !resolvedSuccessIconCache.has(normalizedUrl)
  ) {
    const oldestKey = resolvedSuccessIconCache.keys().next().value;
    if (oldestKey !== undefined) {
      resolvedSuccessIconCache.delete(oldestKey);
    }
  }
  resolvedSuccessIconCache.set(normalizedUrl, candidateUrl);
}

interface StorageLike {
  getItem?: (key: string) => string | null;
}

function readStoredAdminKey(): string {
  try {
    const storage = (globalThis as { localStorage?: StorageLike }).localStorage;
    return storage?.getItem?.('adminKey')?.trim() || '';
  } catch {
    // ignore storage access issues
  }
  return '';
}

export interface ResolveExternalAppFaviconsOptions {
  adminKey?: string;
  fetchImpl?: typeof fetch;
}

export async function resolveExternalAppFavicons(
  rawUrl: string,
  options?: ResolveExternalAppFaviconsOptions
): Promise<string[]> {
  const normalizedUrl = normalizeFaviconTargetUrl(rawUrl);
  if (!normalizedUrl) return [];

  const cached = getOrderedCachedFaviconCandidates(normalizedUrl);
  if (cached !== null) {
    return cached;
  }

  const existingInflight = inflightRequests.get(normalizedUrl);
  if (existingInflight) {
    return existingInflight.then(() => getOrderedCachedFaviconCandidates(normalizedUrl) ?? []);
  }

  const task = (async (): Promise<string[]> => {
    const fallbackCandidates = buildFallbackFaviconCandidates(normalizedUrl);
    const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);

    if (!fetchFn) {
      setResolvedCache(normalizedUrl, fallbackCandidates);
      return orderCandidatesForTarget(normalizedUrl, fallbackCandidates);
    }

    const effectiveAdminKey = options?.adminKey?.trim() || readStoredAdminKey();
    const headers: Record<string, string> = {};
    if (effectiveAdminKey) {
      headers['x-admin-key'] = effectiveAdminKey;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller
      ? setTimeout(() => {
          controller.abort();
        }, CLIENT_FAVICON_FETCH_TIMEOUT_MS)
      : null;

    try {
      const res = await fetchFn(`/api/admin/favicon?url=${encodeURIComponent(normalizedUrl)}`, {
        method: 'GET',
        headers,
        ...(controller ? { signal: controller.signal } : {}),
      });

      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { icons?: unknown } | null;
        if (data && Array.isArray(data.icons)) {
          const validBackendIcons = data.icons.filter(
            (item): item is string => typeof item === 'string' && isSafeFaviconImageUrl(item)
          );
          const merged: string[] = [];
          const seen = new Set<string>();
          for (const candidate of [...validBackendIcons, ...fallbackCandidates]) {
            if (!seen.has(candidate)) {
              seen.add(candidate);
              merged.push(candidate);
            }
          }
          setResolvedCache(normalizedUrl, merged);
          return orderCandidatesForTarget(normalizedUrl, merged);
        }
      }
    } catch {
      // fall through to client-side direct candidates
    } finally {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    }

    setResolvedCache(normalizedUrl, fallbackCandidates);
    return orderCandidatesForTarget(normalizedUrl, fallbackCandidates);
  })();

  inflightRequests.set(normalizedUrl, task);
  try {
    return await task;
  } finally {
    inflightRequests.delete(normalizedUrl);
  }
}
