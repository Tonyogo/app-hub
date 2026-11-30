import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFallbackFaviconCandidates,
  getOrderedCachedFaviconCandidates,
  isSafeFaviconImageUrl,
  markFaviconCandidateFailed,
  markFaviconCandidateSucceeded,
  normalizeFaviconTargetUrl,
  resetDiscoverFaviconCaches,
  resolveExternalAppFavicons,
} from '../ui/src/utils/discoverFaviconHelper';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('discoverFaviconHelper', () => {
  beforeEach(() => {
    resetDiscoverFaviconCaches();
  });

  it('normalizes target URLs, strips hashes/credentials, and rejects unsafe protocols', () => {
    expect(normalizeFaviconTargetUrl('ubuntu.yatao.cc.cd/ui/#token=abc')).toBe(
      'https://ubuntu.yatao.cc.cd/ui/'
    );
    expect(normalizeFaviconTargetUrl('http://user:pass@192.168.1.20:8080/app')).toBe(
      'http://192.168.1.20:8080/app'
    );
    expect(normalizeFaviconTargetUrl('')).toBeNull();
    expect(normalizeFaviconTargetUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeFaviconTargetUrl('file:///etc/passwd')).toBeNull();
  });

  it('validates candidate image URLs against unsafe schemes', () => {
    expect(isSafeFaviconImageUrl('https://example.com/favicon.svg')).toBe(true);
    expect(isSafeFaviconImageUrl('http://192.168.1.10/favicon.ico')).toBe(true);
    expect(isSafeFaviconImageUrl('data:image/svg+xml,<svg></svg>')).toBe(true);
    expect(isSafeFaviconImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);

    expect(isSafeFaviconImageUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeFaviconImageUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeFaviconImageUrl('vbscript:msgbox(1)')).toBe(false);
  });

  it('builds deduplicated subpath + root fallback candidates', () => {
    expect(buildFallbackFaviconCandidates('https://ubuntu.yatao.cc.cd/ui/')).toEqual([
      'https://ubuntu.yatao.cc.cd/ui/favicon.svg',
      'https://ubuntu.yatao.cc.cd/ui/favicon.ico',
      'https://ubuntu.yatao.cc.cd/ui/favicon.png',
      'https://ubuntu.yatao.cc.cd/favicon.svg',
      'https://ubuntu.yatao.cc.cd/favicon.ico',
      'https://ubuntu.yatao.cc.cd/favicon.png',
      'https://ubuntu.yatao.cc.cd/apple-touch-icon.png',
    ]);
  });

  it('queries /api/admin/favicon with x-admin-key, deduplicates concurrent calls, and caches results', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          targetUrl: 'https://portal.example.com/',
          icons: [
            'https://portal.example.com/assets/icon.svg',
            'javascript:alert(1)',
            'https://portal.example.com/favicon.ico',
          ],
          source: 'html',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const [a, b, c] = await Promise.all([
      resolveExternalAppFavicons('https://portal.example.com/', {
        adminKey: 'my-admin-key',
        fetchImpl: fetchMock,
      }),
      resolveExternalAppFavicons('https://portal.example.com/', {
        adminKey: 'my-admin-key',
        fetchImpl: fetchMock,
      }),
      resolveExternalAppFavicons('portal.example.com', {
        adminKey: 'my-admin-key',
        fetchImpl: fetchMock,
      }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).toBe('/api/admin/favicon?url=https%3A%2F%2Fportal.example.com%2F');
    expect((calledInit?.headers as Record<string, string>)['x-admin-key']).toBe('my-admin-key');

    expect(a[0]).toBe('https://portal.example.com/assets/icon.svg');
    expect(a).not.toContain('javascript:alert(1)');
    expect(a).toContain('https://portal.example.com/favicon.ico');
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it('falls back to client-side candidates when backend /api/admin/favicon fails or is unreachable', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('Network down'));
    const icons = await resolveExternalAppFavicons('https://intranet.local/ui/', {
      adminKey: 'my-admin-key',
      fetchImpl: fetchMock,
    });

    expect(icons).toEqual([
      'https://intranet.local/ui/favicon.svg',
      'https://intranet.local/ui/favicon.ico',
      'https://intranet.local/ui/favicon.png',
      'https://intranet.local/favicon.svg',
      'https://intranet.local/favicon.ico',
      'https://intranet.local/favicon.png',
      'https://intranet.local/apple-touch-icon.png',
    ]);
  });

  it('tracks failed and verified candidates so subsequent mounts prioritize working icons without retry blink', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          targetUrl: 'https://demo.example.com/',
          icons: [
            'https://demo.example.com/broken.svg',
            'https://demo.example.com/working.png',
            'https://demo.example.com/favicon.ico',
          ],
          source: 'html',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const resolved = await resolveExternalAppFavicons('https://demo.example.com/', {
      adminKey: 'k',
      fetchImpl: fetchMock,
    });
    expect(resolved[0]).toBe('https://demo.example.com/broken.svg');

    markFaviconCandidateFailed('https://demo.example.com/broken.svg');
    markFaviconCandidateSucceeded(
      'https://demo.example.com/',
      'https://demo.example.com/working.png'
    );

    const synchronousCached = getOrderedCachedFaviconCandidates('https://demo.example.com/');
    expect(synchronousCached?.[0]).toBe('https://demo.example.com/working.png');
    expect(synchronousCached).not.toContain('https://demo.example.com/broken.svg');
  });
});

describe('Discover UI components external favicon wiring', () => {
  it('ExternalAppFavicon renders Globe fallback until img loads cleanly and avoids broken img flash', () => {
    const comp = readUi('components/ExternalAppFavicon.tsx');
    expect(comp).toContain('Globe');
    expect(comp).toContain('referrerPolicy="no-referrer"');
    expect(comp).toContain('naturalWidth');
    expect(comp).toContain('resolveExternalAppFavicons');
    expect(comp).not.toContain('slate-');
    expect(comp).not.toContain('text-zinc-400');
  });

  it('DiscoverHubView, DiscoverConfigModal, and CustomWebAppModal wire ExternalAppFavicon for custom URLs', () => {
    const hub = readUi('components/DiscoverHubView.tsx');
    expect(hub).toContain('ExternalAppFavicon');
    expect(hub).toMatch(/app\.type\s*===\s*'custom'\s*&&\s*app\.url[\s\S]*?<ExternalAppFavicon/);

    const configModal = readUi('components/DiscoverConfigModal.tsx');
    expect(configModal).toContain('ExternalAppFavicon');
    expect(configModal).toMatch(
      /app\.type\s*===\s*'custom'\s*&&\s*app\.url[\s\S]*?<ExternalAppFavicon/
    );

    const customModal = readUi('components/CustomWebAppModal.tsx');
    expect(customModal).toContain('ExternalAppFavicon');
  });
});
