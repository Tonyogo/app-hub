import fs from 'node:fs/promises';
import path from 'node:path';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export class LocalAssets {
  private readonly staticDir: string;

  constructor(staticDir: string) {
    this.staticDir = path.resolve(staticDir);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = decodeURIComponent(url.pathname);
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');

    const candidate = path.resolve(this.staticDir, relPath);
    if (candidate !== this.staticDir && !candidate.startsWith(this.staticDir + path.sep)) {
      return new Response('Not Found', { status: 404 });
    }

    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const body = await fs.readFile(candidate);
        const headers: Record<string, string> = { 'Content-Type': contentType };
        if (ext === '.html') {
          headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
          headers['Pragma'] = 'no-cache';
          headers['Expires'] = '0';
        } else if (relPath.startsWith('assets/')) {
          headers['Cache-Control'] = 'public, max-age=31536000, immutable';
        } else {
          headers['Cache-Control'] = 'no-cache';
        }
        return new Response(body, {
          status: 200,
          headers,
        });
      }
    } catch {
      // candidate does not exist on disk
    }

    const hasExtension = Boolean(path.extname(relPath));
    const isGetOrHead = request.method === 'GET' || request.method === 'HEAD';

    if (!hasExtension && isGetOrHead) {
      const indexPath = path.join(this.staticDir, 'index.html');
      try {
        const indexStat = await fs.stat(indexPath);
        if (indexStat.isFile()) {
          const body = await fs.readFile(indexPath);
          return new Response(body, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
              Pragma: 'no-cache',
              Expires: '0',
            },
          });
        }
      } catch {
        // UI dist not built yet
      }

      return new Response(
        'app-hub local gateway is running (UI assets not built; run "npm run build:ui" to enable web console)',
        {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }
      );
    }

    return new Response('Not Found', { status: 404 });
  }

  asAssetsBinding(): { fetch: typeof fetch } {
    return {
      fetch: (req: Request | string | URL) => {
        const requestObj = typeof req === 'string' || req instanceof URL ? new Request(req) : req;
        return this.fetch(requestObj);
      },
    } as unknown as { fetch: typeof fetch };
  }
}
