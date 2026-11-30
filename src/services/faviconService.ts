export interface FaviconResolutionResult {
  targetUrl: string;
  icons: string[];
  source: 'html' | 'fallback';
}

export interface ResolveFaviconOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
  bypassCache?: boolean;
}

export class InvalidFaviconTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFaviconTargetError';
  }
}

export class BlockedFaviconTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedFaviconTargetError';
  }
}

const DEFAULT_TIMEOUT_MS = 3000;
const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 64 * 1024;
const MAX_DATA_URL_LENGTH = 32 * 1024;
const MAX_CANDIDATES = 10;
const FAVICON_CACHE_MAX_ENTRIES = 200;
const FAVICON_CACHE_TTL_MS = 10 * 60 * 1000;
const FAVICON_FALLBACK_TTL_MS = 60 * 1000;

interface FaviconCacheEntry {
  expiresAt: number;
  result: FaviconResolutionResult;
}

const faviconCache = new Map<string, FaviconCacheEntry>();

export function clearFaviconCache(): void {
  faviconCache.clear();
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '100.100.100.200',
  'fd00:ec2::254',
  'metadata',
  'instance-data',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  'metadata.aliyun.com',
  'metadata.tencentyun.com',
]);

export function isBlockedFaviconHostname(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');

  if (!normalized) return true;
  if (BLOCKED_METADATA_HOSTS.has(normalized)) return true;
  if (normalized.endsWith('.metadata.google.internal')) return true;

  // RFC 3927 link-local IPv4 (covers cloud IMDS ranges such as 169.254.169.254 / 169.254.170.2)
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(normalized)) return true;

  // IPv4-mapped IPv6 variants of 169.254.0.0/16 (both dotted and normalized hex form)
  if (/^::ffff:169\.254\./.test(normalized) || /^::ffff:a9fe:[0-9a-f:]+$/.test(normalized)) {
    return true;
  }

  return false;
}

export type FaviconUrlValidationResult =
  { ok: true; url: URL } | { ok: false; error: string; blocked?: boolean };

export function validateFaviconTargetUrl(
  rawUrl: string,
  baseUrl?: string
): FaviconUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Missing target url parameter' };
  }

  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid target url parameter' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only HTTP and HTTPS target URLs are supported' };
  }

  parsed.username = '';
  parsed.password = '';

  if (isBlockedFaviconHostname(parsed.hostname)) {
    return { ok: false, error: 'Target host is blocked', blocked: true };
  }

  return { ok: true, url: parsed };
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

export function buildStandardFaviconCandidates(rawTargetUrl: string): string[] {
  const validation = validateFaviconTargetUrl(rawTargetUrl);
  if (!validation.ok) return [];

  const { url } = validation;
  const origin = url.origin;
  const subpathDir = resolveSubpathDirectory(url.pathname);

  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string): void => {
    if (!seen.has(candidate)) {
      seen.add(candidate);
      candidates.push(candidate);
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

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function parseTagAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrText)) !== null) {
    const key = match[1].toLowerCase();
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(rawValue.trim());
  }
  return attrs;
}

function sanitizeExtractedIconHref(rawHref: string, baseUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed === '#') return null;

  if (/^data:/i.test(trimmed)) {
    if (trimmed.length > MAX_DATA_URL_LENGTH) return null;
    const isSafeImageData =
      /^data:image\/(?:svg\+xml|png|x-icon|vnd\.microsoft\.icon|jpeg|jpg|gif|webp|avif)(?:;[^,]*)?,/i.test(
        trimmed
      );
    if (!isSafeImageData) return null;
    if (/<script\b/i.test(trimmed)) return null;
    return trimmed;
  }

  const resolved = validateFaviconTargetUrl(trimmed, baseUrl);
  if (!resolved.ok) return null;
  return resolved.url.toString();
}

function parseMaxIconSize(sizesValue?: string): number {
  if (!sizesValue) return -1;
  const trimmed = sizesValue.trim().toLowerCase();
  if (!trimmed) return -1;
  if (trimmed === 'any') return 512;

  let maxDim = -1;
  for (const token of trimmed.split(/\s+/)) {
    const match = token.match(/^(\d+)x(\d+)$/);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      const dim = Math.max(width, height);
      if (Number.isFinite(dim) && dim > maxDim) {
        maxDim = dim;
      }
    }
  }
  return maxDim;
}

function isSvgCandidate(candidateUrl: string, typeAttr?: string): boolean {
  if (typeAttr && typeAttr.toLowerCase().includes('image/svg+xml')) {
    return true;
  }
  if (/^data:image\/svg\+xml/i.test(candidateUrl)) {
    return true;
  }
  try {
    const parsed = new URL(candidateUrl);
    return parsed.pathname.toLowerCase().endsWith('.svg');
  } catch {
    return false;
  }
}

interface RankedIconCandidate {
  url: string;
  priority: number;
  size: number;
  order: number;
}

export function extractFaviconCandidatesFromHtml(html: string, baseUrl: string): string[] {
  if (!html) return [];

  const sanitizedHtml = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  let effectiveBaseUrl = baseUrl;
  const baseMatch = sanitizedHtml.match(/<base\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i);
  if (baseMatch && baseMatch[1]) {
    const baseAttrs = parseTagAttributes(baseMatch[1]);
    if (baseAttrs.href) {
      const baseValidation = validateFaviconTargetUrl(baseAttrs.href, baseUrl);
      if (baseValidation.ok) {
        effectiveBaseUrl = baseValidation.url.toString();
      }
    }
  }

  const ranked: RankedIconCandidate[] = [];
  const linkRegex = /<link\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  let linkMatch: RegExpExecArray | null;
  let order = 0;

  while ((linkMatch = linkRegex.exec(sanitizedHtml)) !== null) {
    const attrs = parseTagAttributes(linkMatch[1] || '');
    const relRaw = attrs.rel || '';
    const hrefRaw = attrs.href || '';
    if (!relRaw || !hrefRaw) continue;

    const relTokens = relRaw.toLowerCase().split(/\s+/).filter(Boolean);
    let categoryPriority: number | null = null;

    if (relTokens.includes('icon')) {
      categoryPriority = 1;
    } else if (relTokens.includes('fluid-icon')) {
      categoryPriority = 2;
    } else if (
      relTokens.includes('apple-touch-icon') ||
      relTokens.includes('apple-touch-icon-precomposed')
    ) {
      categoryPriority = 3;
    } else if (relTokens.includes('mask-icon')) {
      categoryPriority = 4;
    }

    if (categoryPriority === null) continue;

    const safeUrl = sanitizeExtractedIconHref(hrefRaw, effectiveBaseUrl);
    if (!safeUrl) continue;

    const priority =
      categoryPriority === 1 && isSvgCandidate(safeUrl, attrs.type) ? 0 : categoryPriority;
    const size = parseMaxIconSize(attrs.sizes);

    ranked.push({
      url: safeUrl,
      priority,
      size,
      order: order++,
    });
  }

  ranked.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.size !== b.size) return b.size - a.size;
    return a.order - b.order;
  });

  const deduplicated: string[] = [];
  const seen = new Set<string>();
  for (const item of ranked) {
    if (!seen.has(item.url)) {
      seen.add(item.url);
      deduplicated.push(item.url);
    }
  }

  return deduplicated;
}

async function readHeadHtmlBounded(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type') || '';
  if (contentType && !/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType)) {
    await response.body?.cancel().catch(() => {});
    return '';
  }

  if (!response.body) {
    const text = await response.text().catch(() => '');
    return text.slice(0, MAX_HTML_BYTES);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });
  let html = '';
  let totalBytes = 0;

  try {
    while (totalBytes < MAX_HTML_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value) break;

      const remaining = MAX_HTML_BYTES - totalBytes;
      const chunkSlice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      totalBytes += chunkSlice.byteLength;
      html += decoder.decode(chunkSlice, { stream: true });

      if (totalBytes >= MAX_HTML_BYTES || /<\/head\s*>/i.test(html) || /<body[\s>]/i.test(html)) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    html += decoder.decode();
  }

  return html.slice(0, MAX_HTML_BYTES);
}

function mergeFaviconCandidates(primary: string[], fallback: string[]): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const item of [...primary, ...fallback]) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    merged.push(item);
    if (merged.length >= MAX_CANDIDATES) break;
  }
  return merged;
}

function writeCacheEntry(cacheKey: string, result: FaviconResolutionResult, nowMs: number): void {
  if (faviconCache.size >= FAVICON_CACHE_MAX_ENTRIES && !faviconCache.has(cacheKey)) {
    const oldestKey = faviconCache.keys().next().value;
    if (oldestKey !== undefined) {
      faviconCache.delete(oldestKey);
    }
  }
  const ttlMs = result.source === 'html' ? FAVICON_CACHE_TTL_MS : FAVICON_FALLBACK_TTL_MS;
  faviconCache.set(cacheKey, {
    expiresAt: nowMs + ttlMs,
    result,
  });
}

export async function resolveFaviconForUrl(
  rawUrl: string,
  options?: ResolveFaviconOptions
): Promise<FaviconResolutionResult> {
  const initialValidation = validateFaviconTargetUrl(rawUrl);
  if (!initialValidation.ok) {
    if (initialValidation.blocked) {
      throw new BlockedFaviconTargetError(initialValidation.error);
    }
    throw new InvalidFaviconTargetError(initialValidation.error);
  }

  const nowFn = options?.now ?? Date.now;
  const nowMs = nowFn();
  const initialUrl = initialValidation.url.toString();

  if (!options?.bypassCache) {
    const cached = faviconCache.get(initialUrl);
    if (cached && nowMs < cached.expiresAt) {
      return cached.result;
    }
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (typeof fetchFn !== 'function') {
    const result: FaviconResolutionResult = {
      targetUrl: initialUrl,
      icons: buildStandardFaviconCandidates(initialUrl),
      source: 'fallback',
    };
    if (!options?.bypassCache) {
      writeCacheEntry(initialUrl, result, nowMs);
    }
    return result;
  }

  const controller = new AbortController();
  const timerId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  let currentUrl = initialUrl;

  try {
    let response: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'User-Agent': 'Mozilla/5.0 (compatible; app-hub-favicon/1.0)',
        },
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || hop === MAX_REDIRECTS) {
          response = null;
          break;
        }
        const nextCheck = validateFaviconTargetUrl(location, currentUrl);
        if (!nextCheck.ok) {
          if (nextCheck.blocked) {
            throw new BlockedFaviconTargetError(nextCheck.error);
          }
          throw new InvalidFaviconTargetError(nextCheck.error);
        }
        currentUrl = nextCheck.url.toString();
        continue;
      }

      response = res;
      break;
    }

    if (response && response.url) {
      const responseUrlCheck = validateFaviconTargetUrl(response.url);
      if (!responseUrlCheck.ok) {
        await response.body?.cancel().catch(() => {});
        if (responseUrlCheck.blocked) {
          throw new BlockedFaviconTargetError(responseUrlCheck.error);
        }
        throw new InvalidFaviconTargetError(responseUrlCheck.error);
      }
      currentUrl = responseUrlCheck.url.toString();
    }

    if (response && response.ok) {
      const html = await readHeadHtmlBounded(response);
      const extracted = html ? extractFaviconCandidatesFromHtml(html, currentUrl) : [];
      const fallback = buildStandardFaviconCandidates(currentUrl);
      const icons = mergeFaviconCandidates(extracted, fallback);
      const result: FaviconResolutionResult = {
        targetUrl: currentUrl,
        icons,
        source: extracted.length > 0 ? 'html' : 'fallback',
      };
      if (!options?.bypassCache) {
        writeCacheEntry(initialUrl, result, nowFn());
      }
      return result;
    }

    if (response) {
      await response.body?.cancel().catch(() => {});
    }

    const fallbackResult: FaviconResolutionResult = {
      targetUrl: currentUrl,
      icons: buildStandardFaviconCandidates(currentUrl),
      source: 'fallback',
    };
    if (!options?.bypassCache) {
      writeCacheEntry(initialUrl, fallbackResult, nowFn());
    }
    return fallbackResult;
  } catch (err: unknown) {
    if (err instanceof BlockedFaviconTargetError || err instanceof InvalidFaviconTargetError) {
      throw err;
    }
    const fallbackResult: FaviconResolutionResult = {
      targetUrl: currentUrl,
      icons: buildStandardFaviconCandidates(currentUrl),
      source: 'fallback',
    };
    if (!options?.bypassCache) {
      writeCacheEntry(initialUrl, fallbackResult, nowFn());
    }
    return fallbackResult;
  } finally {
    clearTimeout(timerId);
  }
}
