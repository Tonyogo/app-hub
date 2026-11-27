import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import app from '../src/index';
import { createLocalEnv, parseDotEnvContent } from '../src/node/env';
import { LocalExecutionContext } from '../src/node/context';
import { startLocalServer, startScheduledLogCleanup } from '../src/node/server';
import { configManager } from '../src/config/configManager';
import { payloadLogger } from '../src/services/payloadLogger';
import { shouldCaptureResponsePayload } from '../src/utils/requestHelper';
import {
  getTransactionRecorder,
  localTransactionRecorder,
} from '../src/services/transactionRecorder';

describe('Local Node Server Integration (Env, Assets, Hono Gateway)', () => {
  let tmpDir: string;
  let dataDir: string;
  let staticDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app-hub-server-test-'));
    dataDir = path.join(tmpDir, 'data');
    staticDir = path.join(tmpDir, 'dist-ui');
    configManager.resetMemoryCache();
    payloadLogger.resetMemoryStore();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses .env file content with comments, quotes, and empty lines', () => {
    const parsed = parseDotEnvContent(`
      # Comment line
      PORT=9090
      ADMIN_SECRET_KEY="my-secret-key"
      EFFORT_LEVEL='high'
    `);
    expect(parsed).toEqual({
      PORT: '9090',
      ADMIN_SECRET_KEY: 'my-secret-key',
      EFFORT_LEVEL: 'high',
    });
  });

  it('serves static assets, falls back to index.html for SPA routes, and blocks path traversal', async () => {
    await fs.mkdir(path.join(staticDir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>AppHub</title>');
    await fs.writeFile(path.join(staticDir, 'assets', 'app.js'), 'console.log("loaded");');

    const handle = createLocalEnv({ dataDir, staticDir });
    const ctx = new LocalExecutionContext();

    // 1. Direct asset request
    const jsRes = await app.fetch(new Request('http://localhost/assets/app.js'), handle.env, ctx);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('javascript');
    expect(jsRes.headers.get('cache-control')).toContain('immutable');
    expect(await jsRes.text()).toContain('console.log("loaded")');

    // 2. SPA route fallback (no extension) -> must disable HTML caching so new deployments are picked up immediately
    const spaRes = await app.fetch(new Request('http://localhost/dashboard/logs'), handle.env, ctx);
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get('content-type')).toContain('text/html');
    expect(spaRes.headers.get('cache-control')).toContain('no-cache');
    expect(spaRes.headers.get('cache-control')).toContain('no-store');
    expect(await spaRes.text()).toContain('<title>AppHub</title>');

    // 3. Direct /index.html request -> must also disable caching
    const indexRes = await app.fetch(new Request('http://localhost/'), handle.env, ctx);
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get('cache-control')).toContain('no-cache');

    // 3. Missing static asset with extension returns 404
    const missingRes = await app.fetch(
      new Request('http://localhost/assets/missing.js'),
      handle.env,
      ctx
    );
    expect(missingRes.status).toBe(404);

    handle.close();
  });

  it('persists config updates to data/config.json and logs transactions to SQLite and data/logs/', async () => {
    const handle = createLocalEnv({
      dataDir,
      staticDir,
      envVars: { ADMIN_SECRET_KEY: 'local-admin' },
    });
    const ctx = new LocalExecutionContext();

    // Health check
    const healthRes = await app.fetch(new Request('http://localhost/health'), handle.env, ctx);
    expect(healthRes.status).toBe(200);

    // Update config via /api/admin/config
    const cfgRes = await app.fetch(
      new Request('http://localhost/api/admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': 'local-admin',
        },
        body: JSON.stringify({ effortLevel: 'high', logRetentionDays: 5 }),
      }),
      handle.env,
      ctx
    );
    expect(cfgRes.status).toBe(200);

    const diskConfig = JSON.parse(await fs.readFile(path.join(dataDir, 'config.json'), 'utf-8'));
    expect(diskConfig.effortLevel).toBe('high');
    expect(diskConfig.logRetentionDays).toBe(5);

    // Save a transaction and inspect via /api/admin/logs
    await payloadLogger.saveTransaction(handle.env, {
      transactionId: 'tx-int-1',
      protocol: 'claude',
      originalModel: 'claude-3-5-sonnet',
      targetModel: 'gemini-2.5-pro',
      status: 200,
      reqPath: '/v1/messages',
      clientRequest: { model: 'claude-3-5-sonnet', messages: [{ role: 'user', content: 'ping' }] },
      response: { id: 'msg_1', content: [{ type: 'text', text: 'pong' }] },
    });

    const logsRes = await app.fetch(
      new Request('http://localhost/api/admin/logs', {
        headers: { 'x-admin-key': 'local-admin' },
      }),
      handle.env,
      ctx
    );
    expect(logsRes.status).toBe(200);
    const logsBody = (await logsRes.json()) as {
      total: number;
      logs: Array<{ date: string; hour: string; filename: string }>;
    };
    expect(logsBody.total).toBe(1);

    const logItem = logsBody.logs[0];
    const detailRes = await app.fetch(
      new Request(
        `http://localhost/api/admin/logs/${logItem.date}/${logItem.hour}/${logItem.filename}`,
        { headers: { 'x-admin-key': 'local-admin' } }
      ),
      handle.env,
      ctx
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as { id: string };
    expect(detailBody.id).toBe('tx-int-1');

    // Verify scheduled cleanup timer starts and stops cleanly
    const stopCleanup = startScheduledLogCleanup(handle.env, ctx, {
      initialDelayMs: 20,
      intervalMs: 60_000,
    });
    await new Promise((r) => setTimeout(r, 40));
    await ctx.drain(1000);
    stopCleanup();

    handle.close();
  });

  it('determines response capture policy via shouldCaptureResponsePayload', () => {
    // 1. Local environment defaults to true
    const localHandle = createLocalEnv({ dataDir, staticDir });
    expect(shouldCaptureResponsePayload(localHandle.env)).toBe(true);
    expect(localHandle.env.TRANSACTION_RECORDER).toBeDefined();
    expect(getTransactionRecorder(localHandle.env)).toBe(localTransactionRecorder);

    // 2. Local environment with ENABLE_RESPONSE_LOGS="false" overrides to false
    expect(
      shouldCaptureResponsePayload({
        ...localHandle.env,
        ENABLE_RESPONSE_LOGS: 'false',
      })
    ).toBe(false);

    // 3. Cloudflare Worker environment defaults to false
    const workerEnv = { ...localHandle.env, CF_VERSION_METADATA: undefined };
    expect(shouldCaptureResponsePayload(workerEnv)).toBe(false);

    // 4. Cloudflare Worker environment with ENABLE_RESPONSE_LOGS="true" overrides to true
    expect(
      shouldCaptureResponsePayload({
        ...workerEnv,
        ENABLE_RESPONSE_LOGS: 'true',
      })
    ).toBe(true);

    localHandle.close();
  });

  it('captures full response payload in local mode for streaming and non-streaming requests', async () => {
    const handle = createLocalEnv({
      dataDir,
      staticDir,
      envVars: {
        ADMIN_SECRET_KEY: 'local-admin',
        GEMINI_BASE_URL: 'https://local-upstream.example.com#type=proxy',
      },
    });
    const ctx = new LocalExecutionContext();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const urlStr = String(input);
      if (urlStr.includes(':streamGenerateContent')) {
        const sseBody = [
          'data: {"candidates":[{"content":{"parts":[{"text":"Local stream answer"}]}}],"usageMetadata":{"candidatesTokenCount":4}}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: 'Local non-stream answer' }],
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }
      );
    });

    try {
      // 1. Streaming Claude request in local mode -> response must be captured
      const streamRes = await app.fetch(
        new Request('http://localhost/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            stream: true,
            messages: [{ role: 'user', content: 'hello' }],
          }),
        }),
        handle.env,
        ctx
      );
      expect(streamRes.status).toBe(200);
      const streamText = await streamRes.text();
      expect(streamText).toContain('Local stream answer');

      // 2. Non-streaming Claude request in local mode -> response must be captured
      const nonStreamRes = await app.fetch(
        new Request('http://localhost/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            stream: false,
            messages: [{ role: 'user', content: 'hello again' }],
          }),
        }),
        handle.env,
        ctx
      );
      expect(nonStreamRes.status).toBe(200);

      // 3. Streaming Gemini route in local mode -> response must be captured
      const geminiStreamRes = await app.fetch(
        new Request('http://localhost/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'ai-key' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'gemini stream test' }] }],
          }),
        }),
        handle.env,
        ctx
      );
      expect(geminiStreamRes.status).toBe(200);

      // Drain all background log tasks
      await ctx.drain(2000);

      // Inspect logs in SQLite / R2
      const logsRes = await app.fetch(
        new Request('http://localhost/api/admin/logs?page=1&limit=10', {
          headers: { 'x-admin-key': 'local-admin' },
        }),
        handle.env,
        ctx
      );
      expect(logsRes.status).toBe(200);
      const logsBody = (await logsRes.json()) as {
        total: number;
        logs: Array<{ date: string; hour: string; filename: string; isStream: boolean }>;
      };
      expect(logsBody.total).toBe(3);

      for (const logItem of logsBody.logs) {
        const detailRes = await app.fetch(
          new Request(
            `http://localhost/api/admin/logs/${logItem.date}/${logItem.hour}/${logItem.filename}`,
            { headers: { 'x-admin-key': 'local-admin' } }
          ),
          handle.env,
          ctx
        );
        expect(detailRes.status).toBe(200);
        const detail = (await detailRes.json()) as { response: unknown };
        expect(detail.response).not.toBeNull();
      }
    } finally {
      fetchSpy.mockRestore();
      handle.close();
    }
  });

  it('resolves PORT and HOST from .env file in createLocalEnv and startLocalServer', async () => {
    const getFreePort = async (): Promise<number> =>
      new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
          const addr = srv.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          srv.close((err) => (err ? reject(err) : resolve(port)));
        });
      });

    const envFilePath = path.join(tmpDir, '.env');
    const freePort = await getFreePort();
    await fs.writeFile(envFilePath, `PORT=${freePort}\nHOST=127.0.0.1\n`);

    const origPort = process.env.PORT;
    const origHost = process.env.HOST;
    delete process.env.PORT;
    delete process.env.HOST;

    try {
      const handle = createLocalEnv({ dataDir, staticDir, envFilePath });
      expect(handle.port).toBe(freePort);
      expect(handle.hostname).toBe('127.0.0.1');
      handle.close();

      // Invalid PORT falls back to 8787
      const invalidEnvPath = path.join(tmpDir, '.env.invalid');
      await fs.writeFile(invalidEnvPath, 'PORT=not-a-number\n');
      const invalidHandle = createLocalEnv({ dataDir, staticDir, envFilePath: invalidEnvPath });
      expect(invalidHandle.port).toBe(8787);
      expect(invalidHandle.hostname).toBe('0.0.0.0');
      invalidHandle.close();

      // End-to-end startLocalServer binds to the .env port
      const serverHandle = startLocalServer({ dataDir, staticDir, envFilePath });
      try {
        expect(serverHandle.port).toBe(freePort);
        const res = await fetch(`http://127.0.0.1:${freePort}/health`);
        expect(res.status).toBe(200);
      } finally {
        await serverHandle.close();
      }
    } finally {
      if (origPort !== undefined) process.env.PORT = origPort;
      if (origHost !== undefined) process.env.HOST = origHost;
    }
  });
});
