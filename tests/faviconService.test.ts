import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import app from '../src/index';
import { Env } from '../src/types';
import {
  BlockedFaviconTargetError,
  buildStandardFaviconCandidates,
  clearFaviconCache,
  extractFaviconCandidatesFromHtml,
  isBlockedFaviconHostname,
  resolveFaviconForUrl,
  validateFaviconTargetUrl,
} from '../src/services/faviconService';

describe('faviconService', () => {
  beforeEach(() => {
    clearFaviconCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('validateFaviconTargetUrl & isBlockedFaviconHostname', () => {
    it('accepts valid http/https URLs and strips embedded credentials', () => {
      const res = validateFaviconTargetUrl('https://user:secret@ubuntu.yatao.cc.cd/ui/?a=1#frag');
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.url.toString()).toBe('https://ubuntu.yatao.cc.cd/ui/?a=1#frag');
        expect(res.url.username).toBe('');
        expect(res.url.password).toBe('');
      }

      const lan = validateFaviconTargetUrl('http://192.168.1.50:3000/dashboard');
      expect(lan.ok).toBe(true);
    });

    it('rejects empty URLs and non-HTTP(S) schemes', () => {
      expect(validateFaviconTargetUrl('').ok).toBe(false);
      expect(validateFaviconTargetUrl('   ').ok).toBe(false);
      expect(validateFaviconTargetUrl('javascript:alert(1)').ok).toBe(false);
      expect(validateFaviconTargetUrl('file:///etc/passwd').ok).toBe(false);
      expect(validateFaviconTargetUrl('ftp://example.com/favicon.ico').ok).toBe(false);
    });

    it('blocks cloud metadata IPs and hostnames', () => {
      expect(isBlockedFaviconHostname('169.254.169.254')).toBe(true);
      expect(isBlockedFaviconHostname('169.254.170.2')).toBe(true);
      expect(isBlockedFaviconHostname('metadata.google.internal')).toBe(true);
      expect(isBlockedFaviconHostname('metadata.goog')).toBe(true);
      expect(isBlockedFaviconHostname('100.100.100.200')).toBe(true);
      expect(isBlockedFaviconHostname('[fd00:ec2::254]')).toBe(true);
      expect(isBlockedFaviconHostname('[::ffff:169.254.169.254]')).toBe(true);

      expect(validateFaviconTargetUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
      expect(
        validateFaviconTargetUrl('http://metadata.google.internal/computeMetadata/v1/').ok
      ).toBe(false);
      expect(isBlockedFaviconHostname('ubuntu.yatao.cc.cd')).toBe(false);
      expect(isBlockedFaviconHostname('192.168.1.10')).toBe(false);
    });
  });

  describe('buildStandardFaviconCandidates', () => {
    it('returns deduplicated root candidates for origin root URLs', () => {
      expect(buildStandardFaviconCandidates('https://example.com/')).toEqual([
        'https://example.com/favicon.svg',
        'https://example.com/favicon.ico',
        'https://example.com/favicon.png',
        'https://example.com/apple-touch-icon.png',
      ]);
    });

    it('prioritizes subpath candidates before root candidates when URL has a subpath', () => {
      expect(buildStandardFaviconCandidates('https://ubuntu.yatao.cc.cd/ui/')).toEqual([
        'https://ubuntu.yatao.cc.cd/ui/favicon.svg',
        'https://ubuntu.yatao.cc.cd/ui/favicon.ico',
        'https://ubuntu.yatao.cc.cd/ui/favicon.png',
        'https://ubuntu.yatao.cc.cd/favicon.svg',
        'https://ubuntu.yatao.cc.cd/favicon.ico',
        'https://ubuntu.yatao.cc.cd/favicon.png',
        'https://ubuntu.yatao.cc.cd/apple-touch-icon.png',
      ]);

      const noSlash = buildStandardFaviconCandidates('https://ubuntu.yatao.cc.cd/ui');
      expect(noSlash.slice(0, 3)).toEqual([
        'https://ubuntu.yatao.cc.cd/ui/favicon.svg',
        'https://ubuntu.yatao.cc.cd/ui/favicon.ico',
        'https://ubuntu.yatao.cc.cd/ui/favicon.png',
      ]);
    });
  });

  describe('extractFaviconCandidatesFromHtml', () => {
    it('extracts and orders SVG, high-res PNG/ICO, apple-touch-icon, and mask-icon', () => {
      const html = `
        <!doctype html>
        <html>
          <head>
            <link rel="stylesheet" href="/app.css" />
            <link rel="manifest" href="/manifest.webmanifest" />
            <link rel="mask-icon" href="/safari-pinned.svg" color="#000000" />
            <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
            <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png" />
            <link rel="shortcut icon" href="/favicon.ico" />
            <link rel="icon" type="image/png" sizes="64x64" href="/favicon-64.png" />
            <link rel="icon" type="image/svg+xml" href="./assets/logo.svg" />
          </head>
        </html>
      `;
      const icons = extractFaviconCandidatesFromHtml(html, 'https://app.example.com/ui/');
      expect(icons).toEqual([
        'https://app.example.com/ui/assets/logo.svg',
        'https://app.example.com/favicon-64.png',
        'https://app.example.com/favicon-16.png',
        'https://app.example.com/favicon.ico',
        'https://app.example.com/apple-touch-icon.png',
        'https://app.example.com/safari-pinned.svg',
      ]);
    });

    it('handles quoted inline SVG data URLs containing > characters and strips unsafe schemes', () => {
      const html = `
        <head>
          <!-- <link rel="icon" href="/commented-out.png" /> -->
          <script>const s = '<link rel="icon" href="/inside-script.png">';</script>
          <link rel="icon" href="javascript:alert(1)" />
          <link rel="icon" href="data:text/html,<script>alert(1)</script>" />
          <link rel="icon" href="http://169.254.169.254/evil.ico" />
          <link
            rel="icon"
            type="image/svg+xml"
            href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%232563eb'><path d='M12 2L2 7l10 5 10-5-10-5z'/></svg>"
          />
        </head>
      `;
      const icons = extractFaviconCandidatesFromHtml(html, 'https://example.com/');
      expect(icons).toEqual([
        "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%232563eb'><path d='M12 2L2 7l10 5 10-5-10-5z'/></svg>",
      ]);
    });

    it('respects <base href> when resolving relative icon paths and decodes &amp;', () => {
      const html = `
        <head>
          <base href="https://cdn.example.com/static/" />
          <link rel="icon" href="icons/app.png?v=1&amp;theme=light" />
        </head>
      `;
      const icons = extractFaviconCandidatesFromHtml(html, 'https://example.com/');
      expect(icons).toEqual(['https://cdn.example.com/static/icons/app.png?v=1&theme=light']);
    });
  });

  describe('resolveFaviconForUrl', () => {
    it('follows safe redirects, stops reading after </head>, appends standard fallbacks, and caches TTL result', async () => {
      let readChunks = 0;
      let cancelled = false;
      const headChunk = new TextEncoder().encode(
        '<!doctype html><html><head><link rel="icon" href="./custom-logo.svg"></head><body>'
      );
      const bigBodyChunk = new Uint8Array(40 * 1024).fill(65);
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            readChunks++;
            if (readChunks === 1) {
              controller.enqueue(headChunk);
            } else if (readChunks <= 4) {
              controller.enqueue(bigBodyChunk);
            } else {
              controller.close();
            }
          },
          cancel() {
            cancelled = true;
          },
        },
        new CountQueuingStrategy({ highWaterMark: 0 })
      );

      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(null, {
            status: 302,
            headers: { location: '/ui/' },
          })
        )
        .mockResolvedValueOnce(
          new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          })
        );

      const result1 = await resolveFaviconForUrl('https://ubuntu.yatao.cc.cd/ui', {
        fetchImpl,
        now: () => 1000,
      });

      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(readChunks).toBe(1);
      expect(cancelled).toBe(true);
      expect(result1.source).toBe('html');
      expect(result1.targetUrl).toBe('https://ubuntu.yatao.cc.cd/ui/');
      expect(result1.icons[0]).toBe('https://ubuntu.yatao.cc.cd/ui/custom-logo.svg');
      expect(result1.icons).toContain('https://ubuntu.yatao.cc.cd/ui/favicon.ico');
      expect(result1.icons).toContain('https://ubuntu.yatao.cc.cd/favicon.ico');

      // Second call hits TTL cache without fetching
      const result2 = await resolveFaviconForUrl('https://ubuntu.yatao.cc.cd/ui', {
        fetchImpl,
        now: () => 2000,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(result2).toEqual(result1);
    });

    it('rejects redirect targets pointing to blocked metadata addresses', async () => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        })
      );

      await expect(
        resolveFaviconForUrl('https://redirect.example.com/', { fetchImpl })
      ).rejects.toBeInstanceOf(BlockedFaviconTargetError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('returns fallback candidates cleanly when upstream times out or returns non-HTML', async () => {
      const failingFetch = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('ETIMEDOUT'));
      const res1 = await resolveFaviconForUrl('https://offline.internal/app/', {
        fetchImpl: failingFetch,
      });
      expect(res1.source).toBe('fallback');
      expect(res1.icons[0]).toBe('https://offline.internal/app/favicon.svg');

      const jsonFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      const res2 = await resolveFaviconForUrl('https://api.example.com/', {
        fetchImpl: jsonFetch,
      });
      expect(res2.source).toBe('fallback');
      expect(res2.icons).toEqual([
        'https://api.example.com/favicon.svg',
        'https://api.example.com/favicon.ico',
        'https://api.example.com/favicon.png',
        'https://api.example.com/apple-touch-icon.png',
      ]);
    });
  });

  describe('GET /api/admin/favicon route', () => {
    const env: Env = { ADMIN_SECRET_KEY: 'secret-key' };

    it('enforces admin authentication and validates query url', async () => {
      const unauth = await app.request(
        'http://localhost/api/admin/favicon?url=https://example.com',
        {},
        env
      );
      expect(unauth.status).toBe(401);

      const missingUrl = await app.request(
        'http://localhost/api/admin/favicon',
        { headers: { 'x-admin-key': 'secret-key' } },
        env
      );
      expect(missingUrl.status).toBe(400);

      const blockedUrl = await app.request(
        'http://localhost/api/admin/favicon?url=http%3A%2F%2F169.254.169.254%2Flatest',
        { headers: { 'x-admin-key': 'secret-key' } },
        env
      );
      expect(blockedUrl.status).toBe(400);
    });

    it('returns resolved icon candidates for valid target url', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('<html><head><link rel="icon" href="/brand.svg"></head></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      );

      const res = await app.request(
        'http://localhost/api/admin/favicon?url=https%3A%2F%2Fportal.example.com%2F',
        { headers: { 'x-admin-key': 'secret-key' } },
        env
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        targetUrl: string;
        icons: string[];
        source: string;
      };
      expect(data.source).toBe('html');
      expect(data.icons[0]).toBe('https://portal.example.com/brand.svg');
      expect(data.icons).toContain('https://portal.example.com/favicon.ico');
    });
  });
});
