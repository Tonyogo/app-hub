import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import app from '../src/index';
import { Env } from '../src/types';
import { configManager } from '../src/config/configManager';
import { upstreamManager } from '../src/services/upstreamManager';
import { payloadLogger } from '../src/services/payloadLogger';
import { directPreprocessor } from '../src/services/directPreprocessor';
import defaultConfigJson from '../config/defaultConfig.json';

describe('Worker Routes Integration', () => {
  const env = {
    GEMINI_BASE_URL: 'https://upstream.example.com#name=Primary&type=direct',
    ADMIN_SECRET_KEY: 'secret-admin-key',
    MODEL_MAPPINGS: JSON.stringify({ 'claude-3-5-sonnet': 'claude-sonnet-4-5-high' }),
  };

  beforeEach(() => {
    configManager.resetMemoryCache();
    upstreamManager.reset();
    payloadLogger.resetMemoryStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards POST /v1/messages in direct mode (stream and non-stream) with preprocessed payload', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const sentBody = JSON.parse(String(init?.body));
      expect(sentBody.model).toBe('claude-sonnet-4-5');
      expect(sentBody.output_config).toEqual({ effort: 'high' });
      return new Response('event: message_start\ndata: {"type":"message_start"}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-key' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          stream: true,
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      },
      env
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(await res.text()).toContain('message_start');
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it('forwards /v1beta/* without leaking ?key= in upstream URL', async () => {
    let calledUrl = '';
    let calledHeaders: Record<string, string> = {};
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      calledUrl = String(input);
      calledHeaders = (init?.headers || {}) as Record<string, string>;
      return new Response(JSON.stringify({ candidates: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const res = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro-high:generateContent?key=AIzaClientKey&alt=json',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }] }),
      },
      env
    );

    expect(res.status).toBe(200);
    expect(calledUrl).toBe(
      'https://upstream.example.com/v1beta/models/gemini-2.5-pro:generateContent?alt=json'
    );
    expect(calledHeaders['x-goog-api-key']).toBe('AIzaClientKey');
  });

  it('enforces x-admin-key on /api/admin/* and supports hot-updating config', async () => {
    const unauth = await app.request('http://localhost/api/admin/status', {}, env);
    expect(unauth.status).toBe(401);

    const updateRes = await app.request(
      'http://localhost/api/admin/config',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': 'secret-admin-key' },
        body: JSON.stringify({
          effortLevel: 'high',
          customSystemInstruction: 'Always reply in Markdown',
        }),
      },
      env
    );
    expect(updateRes.status).toBe(200);
    const body = (await updateRes.json()) as any;
    expect(body.config.effortLevel).toBe('high');
    expect(body.config.customSystemInstruction).toBe('Always reply in Markdown');
  });

  it('toggles upstream node enabled status via POST /api/admin/upstream/:index/toggle', async () => {
    const multiEnv = {
      ...env,
      GEMINI_BASE_URL:
        'https://primary.example.com#name=Primary,https://secondary.example.com#name=Secondary',
    };

    // 1. Unauthenticated request rejected with 401
    const unauth = await app.request(
      'http://localhost/api/admin/upstream/0/toggle',
      { method: 'POST' },
      multiEnv
    );
    expect(unauth.status).toBe(401);

    // 2. Out-of-bounds index returns 404
    const outOfBounds = await app.request(
      'http://localhost/api/admin/upstream/99/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key', 'Content-Type': 'application/json' },
      },
      multiEnv
    );
    expect(outOfBounds.status).toBe(404);

    // 2b. Invalid non-numeric or negative index returns 400
    const invalidIndex = await app.request(
      'http://localhost/api/admin/upstream/invalid/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key' },
      },
      multiEnv
    );
    expect(invalidIndex.status).toBe(400);

    const negativeIndex = await app.request(
      'http://localhost/api/admin/upstream/-1/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key' },
      },
      multiEnv
    );
    expect(negativeIndex.status).toBe(400);

    // 2c. Invalid JSON body returns 400
    const invalidJson = await app.request(
      'http://localhost/api/admin/upstream/0/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key', 'Content-Type': 'application/json' },
        body: '{not valid json}',
      },
      multiEnv
    );
    expect(invalidJson.status).toBe(400);

    // 3. Successfully toggle node 0 from enabled (default) to disabled
    const toggleRes = await app.request(
      'http://localhost/api/admin/upstream/0/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      },
      multiEnv
    );
    expect(toggleRes.status).toBe(200);
    const toggleBody = (await toggleRes.json()) as {
      success: boolean;
      serverIndex: number;
      enabled: boolean;
      nodes: Array<{ index: number; enabled: boolean }>;
    };
    expect(toggleBody.success).toBe(true);
    expect(toggleBody.serverIndex).toBe(0);
    expect(toggleBody.enabled).toBe(false);
    expect(toggleBody.nodes[0].enabled).toBe(false);

    // 4. Guardrail: Attempting to disable the remaining enabled node (node 1) returns 400
    const blockLast = await app.request(
      'http://localhost/api/admin/upstream/1/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      },
      multiEnv
    );
    expect(blockLast.status).toBe(400);
    const errBody = (await blockLast.json()) as { error: string };
    expect(errBody.error).toBe('At least one upstream node must remain enabled');

    // 5. Toggle without body flips boolean back to enabled
    const toggleBack = await app.request(
      'http://localhost/api/admin/upstream/0/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key' },
      },
      multiEnv
    );
    expect(toggleBack.status).toBe(200);
    const toggleBackBody = (await toggleBack.json()) as {
      success: boolean;
      serverIndex: number;
      enabled: boolean;
      nodes: Array<{ index: number; enabled: boolean }>;
    };
    expect(toggleBackBody.success).toBe(true);
    expect(toggleBackBody.serverIndex).toBe(0);
    expect(toggleBackBody.enabled).toBe(true);
    expect(toggleBackBody.nodes[0].enabled).toBe(true);
  });

  it('captures streaming and non-streaming transactions and serves them via /api/admin/logs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4-5"}}\n\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi there"}}\n\ndata: [DONE]\n\n',
        {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }
      );
    });

    const waitUntilPromises: Promise<any>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<any>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as any;

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-secretkey9999' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          stream: true,
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      },
      env,
      executionCtx
    );

    expect(res.status).toBe(200);
    await res.text();
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    expect(logsRes.status).toBe(200);
    const logsData = (await logsRes.json()) as any;
    expect(logsData.logs.length).toBeGreaterThanOrEqual(1);
    const firstLog = logsData.logs[0];
    expect(firstLog.isStream).toBe(true);
    expect(firstLog.account).toBe('sk-ant...9999');

    const detailRes = await app.request(
      `http://localhost/api/admin/logs/${firstLog.date}/${firstLog.hour}/${firstLog.filename}`,
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as any;
    expect(detail.clientRequest.model).toBe('claude-3-5-sonnet');
    expect(detail.upstreamRequest.model).toBe('claude-sonnet-4-5');
    expect(detail.response).toBeNull();
    expect(detail.client_req).toBeUndefined();
    expect(detail.gem_req).toBeUndefined();
    expect(detail.gem_res).toBeUndefined();
    expect(detail.claude_res).toBeUndefined();
    expect(detail.is_stream).toBeUndefined();
    expect(detail.server_index).toBeUndefined();
    expect(detail.duration).toBeUndefined();
    expect(detail.r2Key).toBeUndefined();
    expect(detail.path).toBeUndefined();
    expect(detail.model).toBeUndefined();
  });

  it('logs request metadata and payloads without calling body.tee() or response.clone() on streaming and non-streaming responses', async () => {
    const teeSpy = vi.spyOn(ReadableStream.prototype, 'tee');
    const cloneSpy = vi.spyOn(Response.prototype, 'clone');
    teeSpy.mockClear();
    cloneSpy.mockClear();

    const encoder = new TextEncoder();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('event: message_start\ndata: {"type":"message_start"}\n\n')
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-notee1234' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          stream: true,
          messages: [{ role: 'user', content: 'No tee test' }],
        }),
      },
      env,
      executionCtx
    );

    expect(res.status).toBe(200);
    await res.text();
    await Promise.all(waitUntilPromises);

    expect(teeSpy).not.toHaveBeenCalled();
    expect(cloneSpy).not.toHaveBeenCalled();

    teeSpy.mockRestore();
    cloneSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('respects enableTransactionLogs=false and supports DELETE /api/admin/logs', async () => {
    await app.request(
      'http://localhost/api/admin/config',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': 'secret-admin-key' },
        body: JSON.stringify({ enableTransactionLogs: false }),
      },
      env
    );

    await app.request(
      'http://localhost/api/admin/logs',
      { method: 'DELETE', headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify({ id: 'msg_1', content: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const waitUntilPromises: Promise<any>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<any>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as any;

    await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      },
      env,
      executionCtx
    );
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as any;
    expect(logsData.logs).toHaveLength(0);
  });

  it('returns stats on GET /api/admin/stats and enriched status on GET /api/admin/status', async () => {
    const statsRes = await app.request(
      'http://localhost/api/admin/stats?range=24',
      {
        headers: { 'x-admin-key': 'secret-admin-key' },
      },
      env
    );
    expect(statsRes.status).toBe(200);
    const statsBody = (await statsRes.json()) as any;
    expect(statsBody.timeSeries).toBeDefined();
    expect(statsBody.timeSeries.length).toBe(24);
    expect(statsBody.upstreamServers).toBeDefined();
    expect(statsBody.totalLogs).toBeDefined();

    const statusRes = await app.request(
      'http://localhost/api/admin/status',
      {
        headers: { 'x-admin-key': 'secret-admin-key' },
      },
      env
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as any;
    expect(typeof statusBody.uptime).toBe('number');
    expect(statusBody.uptime).toBeGreaterThanOrEqual(1);
    expect(statusBody.nodes).toBeDefined();
    expect(statusBody.upstreamStatus).toBeDefined();
    expect(statusBody.upstreamStatus).toEqual(statusBody.nodes);
  });

  it('probes upstream /health on GET /api/admin/probe and handles healthy, error, and timeout', async () => {
    let calledUrl = '';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      calledUrl = String(input);
      if (calledUrl.includes('upstream.example.com/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const unauthRes = await app.request('http://localhost/api/admin/probe', {}, env);
    expect(unauthRes.status).toBe(401);

    const probeRes = await app.request(
      'http://localhost/api/admin/probe',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as any;
    expect(probeBody.summaryStatus).toBe('healthy');
    expect(probeBody.healthyCount).toBe(1);
    expect(probeBody.total).toBe(1);
    expect(probeBody.nodes).toHaveLength(1);
    expect(probeBody.nodes[0].healthy).toBe(true);
    expect(probeBody.nodes[0].probeUrl).toBe('https://upstream.example.com/health');
    expect(calledUrl).toBe('https://upstream.example.com/health');

    // Test cached response
    fetchSpy.mockClear();
    const cachedRes = await app.request(
      'http://localhost/api/admin/probe',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    expect(cachedRes.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Test force bypass cache with error response
    fetchSpy.mockImplementation(async () => {
      return new Response('Internal Server Error', { status: 500 });
    });
    const forcedRes = await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    expect(forcedRes.status).toBe(200);
    const forcedBody = (await forcedRes.json()) as any;
    expect(forcedBody.summaryStatus).toBe('down');
    expect(forcedBody.healthyCount).toBe(0);
    expect(forcedBody.nodes[0].healthy).toBe(false);
    expect(forcedBody.nodes[0].status).toBe(500);
  });

  it('treats 404 on GET /api/admin/probe as reachable (healthy: true, status: 404) while degrading on 500', async () => {
    const dualEnv = {
      ...env,
      GEMINI_BASE_URL:
        'https://official.example.com#name=Official,https://proxy.example.com#name=Proxy',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response('Not Found', { status: 404 });
    });

    const probe404Res = await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      dualEnv
    );
    expect(probe404Res.status).toBe(200);
    const body404 = (await probe404Res.json()) as any;
    expect(body404.summaryStatus).toBe('healthy');
    expect(body404.healthyCount).toBe(2);
    expect(body404.total).toBe(2);
    expect(body404.nodes[0].healthy).toBe(true);
    expect(body404.nodes[0].status).toBe(404);
    expect(body404.nodes[0].error).toBe('404 Not Found');

    // Mixed: node 0 returns 404 (reachable), node 1 returns 500 (unhealthy) -> degraded
    fetchSpy.mockImplementation(async (input) => {
      if (String(input).includes('official.example.com')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response('Internal Error', { status: 500 });
    });

    const mixedRes = await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      dualEnv
    );
    const mixedBody = (await mixedRes.json()) as any;
    expect(mixedBody.summaryStatus).toBe('degraded');
    expect(mixedBody.healthyCount).toBe(1);
    expect(mixedBody.total).toBe(2);
  });

  it('rotates upstream node apiKeys across GET /api/admin/probe requests instead of pinning apiKeys[0]', async () => {
    const multiKeyEnv = {
      ...env,
      GEMINI_BASE_URL: 'https://upstream.example.com#name=Primary&keys=key-alpha|key-beta',
    };
    const usedAuthHeaders: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      usedAuthHeaders.push(headers['x-api-key'] || '');
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      multiKeyEnv
    );
    await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      multiKeyEnv
    );

    expect(usedAuthHeaders).toEqual(['key-alpha', 'key-beta']);
  });

  it('logs full JSON error body when upstream returns non-SSE 429/400 on a streaming request', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          type: 'error',
          error: { type: 'rate_limit_error', message: 'Upstream rate limit exceeded' },
        }),
        {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-test9999' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          stream: true,
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      },
      env,
      executionCtx
    );

    expect(res.status).toBe(429);
    await res.text();
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as {
      logs: Array<{ date: string; hour: string; filename: string; status: number }>;
    };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].status).toBe(429);

    const detailRes = await app.request(
      `http://localhost/api/admin/logs/${logsData.logs[0].date}/${logsData.logs[0].hour}/${logsData.logs[0].filename}`,
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const detail = (await detailRes.json()) as any;
    expect(detail.response).toBeNull();
  });

  it('persists partial stream log immediately when client cancels response stream mid-flight', async () => {
    const encoder = new TextEncoder();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4-5"}}\n\n'
            )
          );
          // Upstream never closes stream
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const reqAbortController = new AbortController();
    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-cancel1234' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          stream: true,
          messages: [{ role: 'user', content: 'Cancel me' }],
        }),
        signal: reqAbortController.signal,
      },
      env,
      executionCtx
    );

    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    // Client cancels stream early
    reqAbortController.abort('User clicked stop');
    await reader.cancel('User clicked stop');

    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as { logs: Array<{ isStream: boolean }> };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].isStream).toBe(true);
  });

  it('logs 403 permission_error when requested model is not supported by any upstream server', async () => {
    const restrictedEnv = {
      ...env,
      GEMINI_BASE_URL:
        'https://upstream.example.com#name=OnlyGemini&models=gemini-flash-lite-latest',
    };

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-unsupported' },
        body: JSON.stringify({
          model: 'claude-opus-4-6',
          messages: [{ role: 'user', content: 'Unsupported model test' }],
        }),
      },
      restrictedEnv,
      executionCtx
    );

    expect(res.status).toBe(403);
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      restrictedEnv
    );
    const logsData = (await logsRes.json()) as {
      logs: Array<{ status: number; originalModel: string }>;
    };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].status).toBe(403);
    expect(logsData.logs[0].originalModel).toBe('claude-opus-4-6');
  });

  it('rewrites model and records countTokensModel in logs on POST /v1/messages/count_tokens', async () => {
    let forwardedBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      forwardedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ input_tokens: 18 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const countEnv = {
      ...env,
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest',
    };

    const res = await app.request(
      'http://localhost/v1/messages/count_tokens',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-tokens' },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet',
          messages: [{ role: 'user', content: 'Count token test' }],
        }),
      },
      countEnv,
      executionCtx
    );

    expect(res.status).toBe(200);
    expect(forwardedBody.model).toBe('gemini-flash-lite-latest');
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      countEnv
    );
    const logsData = (await logsRes.json()) as {
      logs: Array<{ originalModel: string; targetModel: string; reqPath: string }>;
    };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].originalModel).toBe('claude-3-5-sonnet');
    expect(logsData.logs[0].targetModel).toBe('gemini-flash-lite-latest');
    expect(logsData.logs[0].reqPath).toBe('/v1/messages/count_tokens');
  });

  it('rejects and logs 403 permission_error on POST /v1/messages/count_tokens when model is unsupported', async () => {
    const restrictedEnv = {
      ...env,
      COUNT_TOKENS_MODEL: '',
      GEMINI_BASE_URL:
        'https://upstream.example.com#name=OnlyGemini&models=gemini-flash-lite-latest',
    };

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/messages/count_tokens',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-api03-unsupported' },
        body: JSON.stringify({
          model: 'claude-opus-4-6',
          messages: [{ role: 'user', content: 'Unsupported count tokens' }],
        }),
      },
      restrictedEnv,
      executionCtx
    );

    expect(res.status).toBe(403);
    const errBody = (await res.json()) as {
      type: string;
      error: { type: string; message: string };
    };
    expect(errBody.type).toBe('error');
    expect(errBody.error.type).toBe('permission_error');
    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=50',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      restrictedEnv
    );
    const logsData = (await logsRes.json()) as {
      logs: Array<{ status: number; originalModel: string; targetModel: string; reqPath: string }>;
    };
    expect(logsData.logs).toHaveLength(1);
    expect(logsData.logs[0].status).toBe(403);
    expect(logsData.logs[0].originalModel).toBe('claude-opus-4-6');
    expect(logsData.logs[0].reqPath).toBe('/v1/messages/count_tokens');
  });

  it('streams log detail directly from R2 ReadableStream without JSON.parse in the worker', async () => {
    const rawJson = JSON.stringify({
      id: 'stream-log-1',
      date: '2026-11-03',
      hour: '10',
      filename: '0001_stream-log-1.json',
      status: 200,
      clientRequest: { messages: [{ role: 'user', content: 'large payload' }] },
      response: { id: 'res_1' },
    });

    let textCalled = false;
    const mockR2 = {
      get: async (key: string) => {
        if (key === 'logs/2026-11-03/10/0001_stream-log-1.json') {
          return {
            body: new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode(rawJson));
                controller.close();
              },
            }),
            text: async () => {
              textCalled = true;
              return rawJson;
            },
          };
        }
        return null;
      },
    } as unknown as R2Bucket;

    const res = await app.request(
      'http://localhost/api/admin/logs/2026-11-03/10/0001_stream-log-1.json',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      { ...env, STORAGE_BUCKET: mockR2 }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(textCalled).toBe(false);
    const parsed = (await res.json()) as { id: string; status: number };
    expect(parsed.id).toBe('stream-log-1');
    expect(parsed.status).toBe(200);
  });

  it('runs cleanupExpiredLogs via scheduled cron handler using configured retentionDays and timeZone', async () => {
    const cleanupSpy = vi.spyOn(payloadLogger, 'cleanupExpiredLogs').mockResolvedValue(5);
    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const controller = {
      scheduledTime: Date.now(),
      cron: '0 19 * * *',
      noRetry: () => {},
    } as unknown as ScheduledController;

    await app.scheduled(
      controller,
      { ...env, LOG_RETENTION_DAYS: '14', TIME_ZONE: 'UTC' },
      executionCtx
    );

    expect(waitUntilPromises).toHaveLength(1);
    await Promise.all(waitUntilPromises);

    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(cleanupSpy).toHaveBeenCalledWith(
      expect.objectContaining({ LOG_RETENTION_DAYS: '14', TIME_ZONE: 'UTC' }),
      14,
      'UTC'
    );
    cleanupSpy.mockRestore();
  });

  it('skips cleanupExpiredLogs in scheduled cron handler when logRetentionDays <= 0', async () => {
    const cleanupSpy = vi.spyOn(payloadLogger, 'cleanupExpiredLogs').mockResolvedValue(0);
    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const controller = {
      scheduledTime: Date.now(),
      cron: '0 19 * * *',
      noRetry: () => {},
    } as unknown as ScheduledController;

    await app.scheduled(controller, { ...env, LOG_RETENTION_DAYS: '0' }, executionCtx);

    await Promise.all(waitUntilPromises);
    expect(cleanupSpy).not.toHaveBeenCalled();
    cleanupSpy.mockRestore();
  });

  it('catches and logs errors without rejecting waitUntil promise when cleanup fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cleanupSpy = vi
      .spyOn(payloadLogger, 'cleanupExpiredLogs')
      .mockRejectedValue(new Error('D1 failure'));
    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const controller = {
      scheduledTime: Date.now(),
      cron: '0 19 * * *',
      noRetry: () => {},
    } as unknown as ScheduledController;

    await app.scheduled(controller, { ...env, LOG_RETENTION_DAYS: '7' }, executionCtx);

    expect(waitUntilPromises).toHaveLength(1);
    await expect(Promise.all(waitUntilPromises)).resolves.toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith(
      '[Scheduled] error cleaning up expired logs:',
      expect.any(Error)
    );

    cleanupSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('awaits task directly when ctx.waitUntil is not available', async () => {
    const cleanupSpy = vi.spyOn(payloadLogger, 'cleanupExpiredLogs').mockResolvedValue(3);
    const controller = {
      scheduledTime: Date.now(),
      cron: '0 19 * * *',
      noRetry: () => {},
    } as unknown as ScheduledController;

    await app.scheduled(
      controller,
      { ...env, LOG_RETENTION_DAYS: '7' },
      undefined as unknown as ExecutionContext
    );

    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    cleanupSpy.mockRestore();
  });

  it('applies unified preprocessing on Gemini /v1beta route (strips fingerprints, filters ignoredTools)', async () => {
    let sentGemBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sentGemBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const res = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaTestKey' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: 'x-anthropic-billing-header: cc=1\nReal system prompt' }],
          },
          contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
          tools: [
            {
              functionDeclarations: [
                { name: 'Artifact', parameters: { type: 'object' } },
                {
                  name: 'Read',
                  parameters: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      limit: { type: 'integer', exclusiveMinimum: 0 },
                    },
                  },
                },
              ],
            },
          ],
        }),
      },
      { ...env, IGNORED_TOOLS: 'Artifact', STRIP_SYSTEM_FINGERPRINTS: 'true' }
    );

    expect(res.status).toBe(200);
    expect(sentGemBody.systemInstruction).toEqual({
      parts: [{ text: 'Real system prompt' }],
    });
    expect(sentGemBody.tools[0].functionDeclarations).toHaveLength(1);
    expect(sentGemBody.tools[0].functionDeclarations[0].name).toBe('Read');
    expect(sentGemBody.tools[0].functionDeclarations[0].parameters).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', exclusiveMinimum: 0 },
      },
    });
  });

  it('forwards GET /v1beta/models and GET /v1beta/models/:model without attaching a body in direct mode', async () => {
    const fetchCalls: Array<{ url: string; method: string; hasBody: boolean }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const urlStr = String(input);
      fetchCalls.push({
        url: urlStr,
        method: init?.method || 'GET',
        hasBody: init?.body !== undefined && init?.body !== null,
      });
      if (init?.method === 'GET' && init?.body !== undefined && init?.body !== null) {
        throw new TypeError('Request with GET/HEAD method cannot have body.');
      }
      if (urlStr.endsWith('/v1beta/models/gemini-2.5-pro')) {
        return new Response(JSON.stringify({ name: 'models/gemini-2.5-pro' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          models: [{ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const rawForwardEnv = { ...env, GEMINI_MODELS_THINKING_TIERS_ONLY: 'false' };

    const listRes = await app.request(
      'http://localhost/v1beta/models?key=AIzaClientKey&pageSize=50',
      { method: 'GET' },
      rawForwardEnv,
      executionCtx
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { models: Array<{ name: string }> };
    expect(listBody.models[0].name).toBe('models/gemini-2.5-pro');

    const detailRes = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro-high',
      { method: 'GET', headers: { 'x-goog-api-key': 'AIzaClientKey' } },
      rawForwardEnv,
      executionCtx
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as { name: string };
    expect(detailBody.name).toBe('models/gemini-2.5-pro');

    expect(fetchCalls).toEqual([
      {
        url: 'https://upstream.example.com/v1beta/models?pageSize=50',
        method: 'GET',
        hasBody: false,
      },
      {
        url: 'https://upstream.example.com/v1beta/models/gemini-2.5-pro',
        method: 'GET',
        hasBody: false,
      },
    ]);

    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=10',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as {
      logs: Array<{ date: string; hour: string; filename: string; resSize: number }>;
    };
    expect(logsData.logs).toHaveLength(2);
    expect(logsData.logs[0].resSize).toBeGreaterThan(0);

    const logDetailRes = await app.request(
      `http://localhost/api/admin/logs/${logsData.logs[1].date}/${logsData.logs[1].hour}/${logsData.logs[1].filename}`,
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logDetail = (await logDetailRes.json()) as {
      upstreamRequest: unknown;
      response: { models: Array<{ name: string }> };
    };
    expect(logDetail.upstreamRequest).toBeNull();
    expect(logDetail.response.models[0].name).toBe('models/gemini-2.5-pro');
  });

  it('uniformly forwards x-goog-api-key on GET /v1beta/models for both custom and official Google upstreams', async () => {
    let capturedCustomHeaders: Record<string, string> = {};
    let capturedOfficialHeaders: Record<string, string> = {};

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const urlStr = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      if (urlStr.startsWith('https://generativelanguage.googleapis.com')) {
        capturedOfficialHeaders = headers;
      } else {
        capturedCustomHeaders = headers;
      }
      return new Response(JSON.stringify({ models: [{ name: 'models/gemini-2.5-pro' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // 1. Custom upstream with server apiKeys configured (client sends no key)
    const customEnv = {
      ...env,
      GEMINI_BASE_URL: 'http://localhost:2048#name=LocalProxy&type=direct&keys=sk-upstream-secret',
    };
    const customRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET' },
      customEnv
    );
    expect(customRes.status).toBe(200);
    expect(capturedCustomHeaders['x-goog-api-key']).toBe('sk-upstream-secret');
    expect(capturedCustomHeaders['authorization']).toBeUndefined();
    expect(capturedCustomHeaders['x-api-key']).toBeUndefined();

    // 2. Custom upstream extracting client Bearer token into x-goog-api-key when server has no apiKeys
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const passthroughKeyEnv = {
      ...env,
      GEMINI_BASE_URL: 'http://localhost:2048#name=LocalProxy&type=direct',
    };
    const bearerRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET', headers: { Authorization: 'Bearer sk-client-bearer' } },
      passthroughKeyEnv
    );
    expect(bearerRes.status).toBe(200);
    expect(capturedCustomHeaders['x-goog-api-key']).toBe('sk-client-bearer');
    expect(capturedCustomHeaders['authorization']).toBeUndefined();
    expect(capturedCustomHeaders['x-api-key']).toBeUndefined();

    // 3. Official Google Gemini upstream also receives only x-goog-api-key
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const officialEnv = {
      ...env,
      GEMINI_BASE_URL: 'https://generativelanguage.googleapis.com#name=Official&type=direct',
    };
    const officialRes = await app.request(
      'http://localhost/v1beta/models?key=AIzaOfficialClientKey',
      { method: 'GET' },
      officialEnv
    );
    expect(officialRes.status).toBe(200);
    expect(capturedOfficialHeaders['x-goog-api-key']).toBe('AIzaOfficialClientKey');
    expect(capturedOfficialHeaders['authorization']).toBeUndefined();
    expect(capturedOfficialHeaders['x-api-key']).toBeUndefined();

    // 4. Fallback to ADMIN_SECRET_KEY when neither node apiKeys nor client key is provided
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const noKeyEnv = {
      ...env,
      GEMINI_BASE_URL: 'http://localhost:2048#name=LocalProxy&type=direct',
    };
    const fallbackRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET' },
      noKeyEnv
    );
    expect(fallbackRes.status).toBe(200);
    expect(capturedCustomHeaders['x-goog-api-key']).toBe('secret-admin-key');

    // 5. Fallback to default "app-hub" when ADMIN_SECRET_KEY is not configured
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const defaultAdminEnv = {
      GEMINI_BASE_URL: 'http://localhost:2048#name=LocalProxy&type=direct',
    };
    const defaultFallbackRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET' },
      defaultAdminEnv
    );
    expect(defaultFallbackRes.status).toBe(200);
    expect(capturedCustomHeaders['x-goog-api-key']).toBe('app-hub');
  });

  it('expands only directly upstream-matched non-latest thinking-capable playgroundModels according to supported tiers on GET /v1beta/models, omits -latest and unmatched presets, and routes suffixed preset requests end-to-end', async () => {
    const presetEnv = {
      ...env,
      MODEL_MAPPINGS: JSON.stringify({
        'gemini-4-argon': 'gemini-3.8-flash-high',
      }),
    };
    await configManager.updateConfig(presetEnv, {
      playgroundModels: [
        'gemini-flash-lite-latest',
        'gemini-flash-latest',
        'gemini-pro-latest',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
        'gemini-4-argon',
        'gemini-4-unmatched',
      ],
    });

    let returnModelsError = false;
    const expectedPresetNames = [
      'models/gemini-3.5-flash-lite',
      'models/gemini-3.8-flash-low',
      'models/gemini-3.8-flash-medium',
      'models/gemini-3.8-flash-high',
      'models/gemini-3.8-flash-xhigh',
      'models/gemini-4-argon-low',
      'models/gemini-4-argon-high',
      'models/gemini-4-argon-xhigh',
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const urlStr = String(input);
      if (urlStr.endsWith('/v1beta/models') && (init?.method || 'GET') === 'GET') {
        if (returnModelsError) {
          return new Response(
            JSON.stringify({
              error: { code: 500, message: 'Upstream models failed', status: 'INTERNAL' },
            }),
            {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        return new Response(
          JSON.stringify({
            models: [
              {
                // Ending in -latest -> excluded when expansion is enabled
                name: 'models/gemini-flash-lite-latest',
                displayName: 'Gemini Flash Lite Latest',
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
                supportedGenerationMethods: ['generateContent'],
                thinking: false,
              },
              {
                // Ending in -latest -> excluded when expansion is enabled
                name: 'models/gemini-flash-latest',
                displayName: 'Gemini Flash Latest',
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ['generateContent'],
                thinking: true,
              },
              {
                // Ending in -latest -> excluded when expansion is enabled
                name: 'models/gemini-pro-latest',
                displayName: 'Gemini Pro Latest',
                inputTokenLimit: 2000000,
                outputTokenLimit: 32768,
                supportedGenerationMethods: ['generateContent'],
                thinking: true,
              },
              {
                // Directly matched, non-thinking -> stays single item
                name: 'models/gemini-3.5-flash-lite',
                displayName: 'Gemini 3.5 Flash Lite',
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
                supportedGenerationMethods: ['generateContent'],
                thinking: false,
              },
              {
                // Directly matched, thinking: true -> expands all 4 tiers
                name: 'models/gemini-3.8-flash',
                displayName: 'Gemini 3.8 Flash',
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ['generateContent'],
                thinking: true,
              },
              {
                // Directly matched with explicit tier subset (maps EXTRA_HIGH -> -xhigh)
                name: 'models/gemini-4-argon',
                displayName: 'Gemini 4 Argon',
                inputTokenLimit: 2000000,
                outputTokenLimit: 32768,
                supportedGenerationMethods: ['generateContent'],
                thinking: true,
                supportedThinkingLevels: ['MINIMAL', 'LOW', 'HIGH', 'EXTRA_HIGH'],
              },
              {
                // Unrelated upstream model -> hidden when toggle is on
                name: 'models/gemini-2.5-pro',
                displayName: 'Gemini 2.5 Pro',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
            nextPageToken: 'next-1',
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Length': '999',
            },
          }
        );
      }

      if (urlStr.includes('/v1beta/models/gemini-3.8-flash:generateContent')) {
        const reqBody = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    { text: `level=${reqBody?.generationConfig?.thinkingConfig?.thinkingLevel}` },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Unexpected upstream URL: ' + urlStr, { status: 404 });
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    // 1. Direct mode GET /v1beta/models omits -latest aliases and expands only upstream-matched non-latest thinking-capable presets
    const listRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET', headers: { 'x-goog-api-key': 'AIzaClientKey' } },
      presetEnv,
      executionCtx
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('content-length')).toBeNull();
    const listBody = (await listRes.json()) as {
      models: Array<{
        name: string;
        displayName?: string;
        inputTokenLimit?: number;
        outputTokenLimit?: number;
        supportedGenerationMethods?: string[];
      }>;
      nextPageToken?: string;
    };
    expect(listBody.nextPageToken).toBeUndefined();
    expect('nextPageToken' in listBody).toBe(false);
    expect(listBody.models.map((m) => m.name)).toEqual(expectedPresetNames);

    const argonHigh = listBody.models.find((m) => m.name === 'models/gemini-4-argon-high');
    expect(argonHigh).toMatchObject({
      name: 'models/gemini-4-argon-high',
      displayName: 'Gemini 4 Argon (High)',
      inputTokenLimit: 2000000,
      outputTokenLimit: 32768,
      supportedGenerationMethods: ['generateContent'],
    });

    // Unmatched preset gemini-4-unmatched and -latest presets are omitted
    expect(listBody.models.find((m) => m.name === 'models/gemini-4-unmatched')).toBeUndefined();
    expect(listBody.models.find((m) => m.name.includes('-latest'))).toBeUndefined();

    await Promise.all(waitUntilPromises);

    const logsRes = await app.request(
      'http://localhost/api/admin/logs?page=1&limit=10',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const logsData = (await logsRes.json()) as {
      logs: Array<{ date: string; hour: string; filename: string }>;
    };
    expect(logsData.logs).toHaveLength(1);
    const detailRes = await app.request(
      `http://localhost/api/admin/logs/${logsData.logs[0].date}/${logsData.logs[0].hour}/${logsData.logs[0].filename}`,
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      env
    );
    const detailData = (await detailRes.json()) as {
      response: { models: Array<{ name: string }>; nextPageToken?: string };
    };
    expect(detailData.response.nextPageToken).toBeUndefined();
    expect(detailData.response.models.map((m) => m.name)).toEqual(expectedPresetNames);

    // 2. End-to-end POST with expanded preset suffix resolves base modelMappings and injects thinkingLevel LOW
    const genRes = await app.request(
      'http://localhost/v1beta/models/gemini-4-argon-low:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaClientKey' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hello' }] }] }),
      },
      presetEnv
    );
    expect(genRes.status).toBe(200);
    const genBody = (await genRes.json()) as {
      candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
    };
    expect(genBody.candidates[0].content.parts[0].text).toBe('level=LOW');

    // 2b. When all configured aliases end with -latest, GET /v1beta/models returns empty list without nextPageToken
    await configManager.updateConfig(presetEnv, {
      playgroundModels: ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-pro-latest'],
    });
    const allLatestRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET', headers: { 'x-goog-api-key': 'AIzaClientKey' } },
      presetEnv
    );
    expect(allLatestRes.status).toBe(200);
    const allLatestBody = (await allLatestRes.json()) as {
      models: Array<{ name: string }>;
      nextPageToken?: string;
    };
    expect(allLatestBody.nextPageToken).toBeUndefined();
    expect('nextPageToken' in allLatestBody).toBe(false);
    expect(allLatestBody.models).toEqual([]);

    // 3. When geminiModelsThinkingTiersOnly is disabled, GET /v1beta/models passes through raw upstream models and nextPageToken untouched
    await configManager.updateConfig(presetEnv, {}, { resetToEnv: true });
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const rawListRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET', headers: { 'x-goog-api-key': 'AIzaClientKey' } },
      { ...presetEnv, GEMINI_MODELS_THINKING_TIERS_ONLY: 'false' }
    );
    expect(rawListRes.status).toBe(200);
    const rawListBody = (await rawListRes.json()) as {
      models: Array<{ name: string }>;
      nextPageToken?: string;
    };
    expect(rawListBody.nextPageToken).toBe('next-1');
    expect(rawListBody.models.map((m) => m.name)).toEqual([
      'models/gemini-flash-lite-latest',
      'models/gemini-flash-latest',
      'models/gemini-pro-latest',
      'models/gemini-3.5-flash-lite',
      'models/gemini-3.8-flash',
      'models/gemini-4-argon',
      'models/gemini-2.5-pro',
    ]);

    // 4. Passthrough mode keeps GET /v1beta/models verbatim without expansion
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const passthroughEnv = {
      ...env,
      GEMINI_BASE_URL: 'https://passthrough.example.com#name=Passthrough&type=passthrough',
    };
    const passRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET', headers: { 'x-goog-api-key': 'AIzaClientKey' } },
      passthroughEnv
    );
    expect(passRes.status).toBe(200);
    const passBody = (await passRes.json()) as {
      models: Array<{ name: string }>;
      nextPageToken?: string;
    };
    expect(passBody.nextPageToken).toBe('next-1');
    expect(passBody.models.map((m) => m.name)).toEqual([
      'models/gemini-flash-lite-latest',
      'models/gemini-flash-latest',
      'models/gemini-pro-latest',
      'models/gemini-3.5-flash-lite',
      'models/gemini-3.8-flash',
      'models/gemini-4-argon',
      'models/gemini-2.5-pro',
    ]);

    // 5. Upstream non-2xx error passes through untouched
    configManager.resetMemoryCache();
    upstreamManager.reset();
    returnModelsError = true;
    const errRes = await app.request(
      'http://localhost/v1beta/models',
      { method: 'GET', headers: { 'x-goog-api-key': 'AIzaClientKey' } },
      presetEnv
    );
    expect(errRes.status).toBe(500);
    const errBody = (await errRes.json()) as {
      error: { code: number; message: string; status: string };
    };
    expect(errBody).toEqual({
      error: { code: 500, message: 'Upstream models failed', status: 'INTERNAL' },
    });
  });

  describe('Upstream Proxy Mode Integration', () => {
    const proxyEnv = {
      GEMINI_BASE_URL: 'https://gemini-proxy.example.com#name=GeminiProxy&type=proxy',
      ADMIN_SECRET_KEY: 'secret-admin-key',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-3-5-sonnet': 'claude-sonnet-4-5-high' }),
    };

    it('translates non-streaming POST /v1/messages to Gemini generateContent and converts response back', async () => {
      let calledUrl = '';
      let calledHeaders: Record<string, string> = {};
      let calledBody: any = null;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        calledUrl = String(input);
        calledHeaders = (init?.headers || {}) as Record<string, string>;
        calledBody = JSON.parse(String(init?.body));

        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    { text: 'Proxy thought', thought: true },
                    { text: 'Hello from proxy node' },
                    { functionCall: { name: 'calc', args: { val: 42 } } },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: {
              promptTokenCount: 15,
              candidatesTokenCount: 20,
              thoughtsTokenCount: 10,
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      });

      const waitUntilPromises: Promise<any>[] = [];
      const executionCtx = {
        waitUntil: (p: Promise<any>) => waitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const res = await app.request(
        'http://localhost/v1/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-proxy-client-key' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            messages: [{ role: 'user', content: 'Hi proxy' }],
          }),
        },
        proxyEnv,
        executionCtx
      );

      expect(res.status).toBe(200);
      expect(calledUrl).toBe(
        'https://gemini-proxy.example.com/v1beta/models/claude-sonnet-4-5:generateContent'
      );
      expect(calledHeaders['x-goog-api-key']).toBe('sk-test-proxy-client-key');
      expect(calledBody.contents).toBeDefined();
      expect(calledBody.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'HIGH',
      });

      const data = (await res.json()) as any;
      expect(data.type).toBe('message');
      expect(data.role).toBe('assistant');
      expect(data.stop_reason).toBe('tool_use');
      expect(data.content).toHaveLength(3);
      expect(data.content[0]).toEqual({ type: 'thinking', thinking: 'Proxy thought' });
      expect(data.content[1]).toEqual({ type: 'text', text: 'Hello from proxy node' });
      expect(data.content[2]).toMatchObject({
        type: 'tool_use',
        name: 'calc',
        input: { val: 42 },
      });
      expect(data.usage).toEqual({ input_tokens: 15, output_tokens: 30 });

      await Promise.all(waitUntilPromises);

      const logsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        proxyEnv
      );
      expect(logsRes.status).toBe(200);
      const logsData = (await logsRes.json()) as any;
      const firstLog = logsData.logs[0];
      const detailRes = await app.request(
        `http://localhost/api/admin/logs/${firstLog.date}/${firstLog.hour}/${firstLog.filename}`,
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        proxyEnv
      );
      const detail = (await detailRes.json()) as any;
      expect(detail.clientRequest.model).toBe('claude-3-5-sonnet');
      expect(detail.upstreamRequest.contents).toBeDefined();
      expect(detail.response).toBeNull();
    });

    it('translates streaming POST /v1/messages to streamGenerateContent?alt=sse and returns Claude SSE', async () => {
      let calledUrl = '';
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        calledUrl = String(input);
        const sseBody = [
          'data: {"candidates":[{"content":{"parts":[{"text":"Thinking...","thought":true}]}}],"usageMetadata":{"promptTokenCount":10}}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"Done thinking."}]}}],"usageMetadata":{"candidatesTokenCount":5,"thoughtsTokenCount":3}}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      });

      const waitUntilPromises: Promise<any>[] = [];
      const executionCtx = {
        waitUntil: (p: Promise<any>) => waitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const res = await app.request(
        'http://localhost/v1/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-stream-key' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            stream: true,
            messages: [{ role: 'user', content: 'Stream test' }],
          }),
        },
        proxyEnv,
        executionCtx
      );

      expect(res.status).toBe(200);
      expect(calledUrl).toBe(
        'https://gemini-proxy.example.com/v1beta/models/claude-sonnet-4-5:streamGenerateContent?alt=sse'
      );
      expect(res.headers.get('content-type')).toContain('text/event-stream');

      const text = await res.text();
      expect(text).toContain('event: message_start');
      expect(text).toContain('event: content_block_start');
      expect(text).toContain('event: content_block_delta');
      expect(text).toContain('event: message_delta');
      expect(text).toContain('event: message_stop');

      await Promise.all(waitUntilPromises);

      const logsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        proxyEnv
      );
      const logsData = (await logsRes.json()) as any;
      const firstLog = logsData.logs[0];
      const detailRes = await app.request(
        `http://localhost/api/admin/logs/${firstLog.date}/${firstLog.hour}/${firstLog.filename}`,
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        proxyEnv
      );
      const detail = (await detailRes.json()) as any;
      expect(detail.response).toBeNull();
    });

    it('persists partial captured SSE events in proxy mode when client cancels stream early', async () => {
      const encoder = new TextEncoder();
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'data: {"candidates":[{"content":{"parts":[{"text":"Partial proxy chunk"}]}}],"usageMetadata":{"promptTokenCount":4}}\n\n'
              )
            );
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      });

      const waitUntilPromises: Promise<unknown>[] = [];
      const executionCtx = {
        waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as unknown as ExecutionContext;

      const res = await app.request(
        'http://localhost/v1/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-proxy-cancel' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            stream: true,
            messages: [{ role: 'user', content: 'Cancel proxy stream' }],
          }),
        },
        proxyEnv,
        executionCtx
      );

      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      await reader.read();
      await reader.cancel('Client stopped');
      await Promise.all(waitUntilPromises);

      const logsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        proxyEnv
      );
      const logsData = (await logsRes.json()) as {
        logs: Array<{ date: string; hour: string; filename: string }>;
      };
      expect(logsData.logs).toHaveLength(1);
      const first = logsData.logs[0];
      const detailRes = await app.request(
        `http://localhost/api/admin/logs/${first.date}/${first.hour}/${first.filename}`,
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        proxyEnv
      );
      const detail = (await detailRes.json()) as any;
      expect(detail.response).toBeNull();
    });

    it('normalizes upstream Gemini errors on /v1/messages to Claude error format', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'Invalid argument provided to Gemini',
              status: 'INVALID_ARGUMENT',
            },
          }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      });

      const res = await app.request(
        'http://localhost/v1/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-err-key' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            messages: [{ role: 'user', content: 'Trigger error' }],
          }),
        },
        proxyEnv
      );

      expect(res.status).toBe(400);
      const errData = (await res.json()) as any;
      expect(errData).toEqual({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Invalid argument provided to Gemini',
        },
      });
    });

    it('sends generateContentRequest with countTokensModel in proxy mode when count_tokens has system and tools', async () => {
      let calledUrl = '';
      let calledBody: any = null;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        calledUrl = String(input);
        calledBody = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ totalTokens: 88 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const countEnv = {
        ...proxyEnv,
        COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest',
      };

      const res = await app.request(
        'http://localhost/v1/messages/count_tokens',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-count' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            system: 'Count tokens system prompt',
            messages: [{ role: 'user', content: 'Count this' }],
            tools: [
              {
                name: 'calc',
                input_schema: { type: 'object', properties: { expr: { type: 'string' } } },
              },
            ],
            thinking: { type: 'enabled', budget_tokens: 16000 },
          }),
        },
        countEnv
      );

      expect(res.status).toBe(200);
      expect(calledUrl).toBe(
        'https://gemini-proxy.example.com/v1beta/models/gemini-flash-lite-latest:countTokens'
      );
      expect(calledBody.contents).toBeUndefined();
      expect(calledBody.generateContentRequest).toBeDefined();
      expect(calledBody.generateContentRequest.model).toBe('models/gemini-flash-lite-latest');
      expect(calledBody.generateContentRequest.systemInstruction).toBeDefined();
      expect(calledBody.generateContentRequest.tools).toBeDefined();
      expect(calledBody.generateContentRequest.generationConfig).toBeUndefined();
      expect(calledBody.generateContentRequest.toolConfig).toBeUndefined();

      const data = (await res.json()) as any;
      expect(data).toEqual({ input_tokens: 88 });
    });

    it('handles non-JSON HTML 503 upstream error in proxy mode with truncation and overloaded_error', async () => {
      const longHtml = '<html>' + 'E'.repeat(600) + '</html>';
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Response(longHtml, {
          status: 503,
          headers: { 'Content-Type': 'text/html' },
        });
      });

      const waitUntilPromises: Promise<any>[] = [];
      const executionCtx = {
        waitUntil: (p: Promise<any>) => waitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const htmlEnv = {
        ...proxyEnv,
        ENABLE_RESPONSE_LOGS: 'true',
      };

      const res = await app.request(
        'http://localhost/v1/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-html-err' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            messages: [{ role: 'user', content: 'Trigger 503 html' }],
          }),
        },
        htmlEnv,
        executionCtx
      );

      expect(res.status).toBe(503);
      const errData = (await res.json()) as any;
      expect(errData.type).toBe('error');
      expect(errData.error.type).toBe('overloaded_error');
      expect(errData.error.message.startsWith('<html>EEE')).toBe(true);
      expect(errData.error.message.endsWith('...')).toBe(true);
      expect(errData.error.message.length).toBe(503);

      await Promise.all(waitUntilPromises);

      const logsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        htmlEnv
      );
      const logsData = (await logsRes.json()) as any;
      const firstLog = logsData.logs[0];
      const detailRes = await app.request(
        `http://localhost/api/admin/logs/${firstLog.date}/${firstLog.hour}/${firstLog.filename}`,
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        htmlEnv
      );
      const detail = (await detailRes.json()) as any;
      expect(detail.clientRequest).toBeDefined();
      expect(detail.response).toEqual(errData);
    });

    it('handles empty-body 503 upstream error in proxy mode without throwing', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Response('', {
          status: 503,
          headers: { 'Content-Type': 'text/plain' },
        });
      });

      const res = await app.request(
        'http://localhost/v1/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-empty-err' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            messages: [{ role: 'user', content: 'Trigger empty 503' }],
          }),
        },
        proxyEnv
      );

      expect(res.status).toBe(503);
      const errData = (await res.json()) as any;
      expect(errData.type).toBe('error');
      expect(errData.error.type).toBe('overloaded_error');
      expect(errData.error.message).toBe('An error occurred with the Gemini upstream service.');
    });

    it('translates /v1/messages/count_tokens and /v1/models for proxy nodes', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const urlStr = String(input);
        if (urlStr.includes(':countTokens')) {
          return new Response(JSON.stringify({ totalTokens: 42 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (urlStr.includes('/v1beta/models')) {
          return new Response(
            JSON.stringify({
              models: [{ name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' }],
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const countRes = await app.request(
        'http://localhost/v1/messages/count_tokens',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-key' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            messages: [{ role: 'user', content: 'Count me' }],
          }),
        },
        proxyEnv
      );
      expect(countRes.status).toBe(200);
      const countData = (await countRes.json()) as any;
      expect(countData).toEqual({ input_tokens: 42 });

      const modelsRes = await app.request(
        'http://localhost/v1/models',
        {
          method: 'GET',
          headers: { 'x-api-key': 'sk-test-key' },
        },
        proxyEnv
      );
      expect(modelsRes.status).toBe(200);
      const modelsData = (await modelsRes.json()) as any;
      expect(modelsData.object).toBe('list');
      expect(modelsData.data[0].id).toBe('gemini-2.5-flash');
    });

    it('records circuit breaker result and handles timeout on POST /v1/messages/count_tokens', async () => {
      const recordSpy = vi.spyOn(upstreamManager, 'recordRequestResult');
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Response(JSON.stringify({ totalTokens: 10 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const res = await app.request(
        'http://localhost/v1/messages/count_tokens',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-test-key' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            messages: [{ role: 'user', content: 'Count tokens' }],
          }),
        },
        proxyEnv
      );

      expect(res.status).toBe(200);
      expect(recordSpy).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Number),
        true,
        undefined
      );
    });

    it('inspects top-level model and stream in raw JSON while ignoring nested model keys inside messages, and rewrites only top-level model', async () => {
      const { inspectClaudeRawJsonBody, rewriteClaudeModelInRawJson } =
        await import('../src/utils/requestHelper');

      // Case 1: messages comes BEFORE top-level model and contains nested "model" and "stream"
      const trickyJson =
        '{"messages":[{"role":"user","content":"{\\"model\\":\\"fake-nested-model\\",\\"stream\\":false}","model":"also-nested"}],"model":"claude-3-5-sonnet","stream":true}';
      const info = inspectClaudeRawJsonBody(trickyJson);
      expect(info.validJson).toBe(true);
      expect(info.model).toBe('claude-3-5-sonnet');
      expect(info.isStream).toBe(true);

      const rewritten = rewriteClaudeModelInRawJson(trickyJson, info, 'claude-sonnet-4-5');
      const parsed = JSON.parse(rewritten);
      expect(parsed.model).toBe('claude-sonnet-4-5');
      expect(parsed.messages[0].model).toBe('also-nested');
      expect(parsed.messages[0].content).toContain('"fake-nested-model"');

      // Case 2: Invalid JSON and missing model
      expect(inspectClaudeRawJsonBody('{not-json').validJson).toBe(false);
      const missingModel = inspectClaudeRawJsonBody('{"messages":[]}');
      expect(missingModel.validJson).toBe(true);
      expect(missingModel.model).toBeNull();
    });

    it('forwards Claude and Gemini requests in passthrough mode with modelMappings while skipping preprocessing and JSON re-serialization', async () => {
      await configManager.updateConfig(undefined, {
        stripSystemFingerprints: true,
        customSystemInstruction: 'Should NOT be injected in passthrough',
        countTokensModel: 'gemini-flash-lite-latest',
        modelMappings: {
          'claude-alias': 'claude-sonnet-4-5-high',
          'gemini-alias': 'gemini-2.5-pro-high',
        },
        upstreamServers: [
          {
            name: 'RawNode',
            url: 'https://passthrough-upstream.example.com',
            weight: 1,
            enabled: true,
            type: 'passthrough',
            apiKeys: ['sk-passthrough-key-123456'],
          },
        ],
      });

      let capturedClaudeUrl = '';
      let capturedClaudeBodyText = '';
      let capturedGeminiUrl = '';
      let capturedGeminiBodyText = '';

      const saveTxSpy = vi.spyOn(payloadLogger, 'saveTransaction');

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const urlStr = String(input);
        if (urlStr.includes('/v1/messages')) {
          capturedClaudeUrl = urlStr;
          capturedClaudeBodyText = String(init?.body || '');
          if (urlStr.includes('/count_tokens')) {
            return new Response(JSON.stringify({ input_tokens: 42 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              id: 'msg_pass',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: 'ok' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        capturedGeminiUrl = urlStr;
        capturedGeminiBodyText = String(init?.body || '');
        if (urlStr.includes(':countTokens')) {
          return new Response(JSON.stringify({ totalTokens: 12 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { role: 'model', parts: [{ text: 'gem ok' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const rawClaudePayload = JSON.stringify({
        model: 'claude-alias',
        system: 'x-anthropic-billing-header: keep-me\nReal system prompt',
        messages: [
          {
            role: 'assistant',
            content: [{ type: 'thinking', thinking: 'keep full thinking', signature: 'sig1' }],
          },
          { role: 'user', content: 'Hello passthrough' },
        ],
      });

      const claudeRes = await app.request(
        '/v1/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'client-key' },
          body: rawClaudePayload,
        },
        {} as Env
      );
      expect(claudeRes.status).toBe(200);
      expect(capturedClaudeUrl).toBe('https://passthrough-upstream.example.com/v1/messages');
      expect(capturedClaudeBodyText).toBe(rawClaudePayload);

      const sentClaudeObj = JSON.parse(capturedClaudeBodyText);
      expect(sentClaudeObj.model).toBe('claude-alias');
      expect(sentClaudeObj.output_config).toBeUndefined();
      expect(sentClaudeObj.system).toBe('x-anthropic-billing-header: keep-me\nReal system prompt');
      expect(sentClaudeObj.messages[0].content[0].thinking).toBe('keep full thinking');

      // POST /v1/messages/count_tokens
      const countTokensRes = await app.request(
        '/v1/messages/count_tokens',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'client-key' },
          body: rawClaudePayload,
        },
        {} as Env
      );
      expect(countTokensRes.status).toBe(200);
      expect(capturedClaudeUrl).toBe(
        'https://passthrough-upstream.example.com/v1/messages/count_tokens'
      );
      expect(capturedClaudeBodyText).toBe(rawClaudePayload);
      const sentCountTokensObj = JSON.parse(capturedClaudeBodyText);
      expect(sentCountTokensObj.model).toBe('claude-alias');

      const rawGeminiPayload = JSON.stringify({
        systemInstruction: { parts: [{ text: 'x-anthropic-billing-header: keep-gem' }] },
        contents: [{ role: 'user', parts: [{ text: 'Hello Gemini passthrough' }] }],
      });

      const gemRes = await app.request(
        '/v1beta/models/gemini-alias:generateContent',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'client-gem-key' },
          body: rawGeminiPayload,
        },
        {} as Env
      );
      expect(gemRes.status).toBe(200);
      expect(capturedGeminiUrl).toBe(
        'https://passthrough-upstream.example.com/v1beta/models/gemini-alias:generateContent'
      );
      // Exact byte-for-byte body preservation on Gemini passthrough
      expect(capturedGeminiBodyText).toBe(rawGeminiPayload);

      // POST /v1beta/models/gemini-alias:countTokens
      const gemCountRes = await app.request(
        '/v1beta/models/gemini-alias:countTokens',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'client-gem-key' },
          body: rawGeminiPayload,
        },
        {} as Env
      );
      expect(gemCountRes.status).toBe(200);
      expect(capturedGeminiUrl).toBe(
        'https://passthrough-upstream.example.com/v1beta/models/gemini-alias:countTokens'
      );
      expect(capturedGeminiBodyText).toBe(rawGeminiPayload);

      // Verify targetModel in audit logs records original model, not mapped or countTokensModel
      const loggedTargetModels = saveTxSpy.mock.calls.map((call) => call[1].targetModel);
      expect(loggedTargetModels).toEqual([
        'claude-alias',
        'claude-alias',
        'gemini-alias',
        'gemini-alias',
      ]);

      saveTxSpy.mockRestore();
      fetchSpy.mockRestore();
    });

    it('records response payload and resSize for GET /v1/models and GET /v1/models/:model_id in direct and proxy modes', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const urlStr = String(input);
        if (urlStr.endsWith('/v1/models')) {
          return new Response(
            JSON.stringify({
              object: 'list',
              data: [{ id: 'claude-sonnet-4-5', type: 'model' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.endsWith('/v1/models/claude-sonnet-4-5')) {
          return new Response(
            JSON.stringify({
              id: 'claude-sonnet-4-5',
              display_name: 'Claude Sonnet 4.5',
              type: 'model',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const waitUntilPromises: Promise<unknown>[] = [];
      const executionCtx = {
        waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const listRes = await app.request(
        'http://localhost/v1/models',
        { method: 'GET', headers: { 'x-api-key': 'sk-models-test' } },
        env,
        executionCtx
      );
      expect(listRes.status).toBe(200);
      expect(((await listRes.json()) as any).data[0].id).toBe('claude-sonnet-4-5');

      const detailModelRes = await app.request(
        'http://localhost/v1/models/claude-sonnet-4-5',
        { method: 'GET', headers: { 'x-api-key': 'sk-models-test' } },
        env,
        executionCtx
      );
      expect(detailModelRes.status).toBe(200);
      expect(((await detailModelRes.json()) as any).id).toBe('claude-sonnet-4-5');

      await Promise.all(waitUntilPromises);

      const logsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        env
      );
      const logsData = (await logsRes.json()) as { logs: Array<any> };
      expect(logsData.logs).toHaveLength(2);
      for (const item of logsData.logs) {
        expect(item.resSize).toBeGreaterThan(0);
        const dRes = await app.request(
          `http://localhost/api/admin/logs/${item.date}/${item.hour}/${item.filename}`,
          { headers: { 'x-admin-key': 'secret-admin-key' } },
          env
        );
        const detail = (await dRes.json()) as any;
        expect(detail.response).not.toBeNull();
      }
    });

    it('records response payload for POST /v1/messages/count_tokens in local mode', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Response(JSON.stringify({ input_tokens: 18 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const waitUntilPromises: Promise<unknown>[] = [];
      const executionCtx = {
        waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const localEnv: Env = {
        ...env,
        CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '' },
      };

      const res = await app.request(
        'http://localhost/v1/messages/count_tokens',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-count-test' },
          body: JSON.stringify({
            model: 'claude-3-5-sonnet',
            messages: [{ role: 'user', content: 'Count test' }],
          }),
        },
        localEnv,
        executionCtx
      );
      expect(res.status).toBe(200);

      await Promise.all(waitUntilPromises);

      const logsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        localEnv
      );
      const logsData = (await logsRes.json()) as { logs: Array<any> };
      expect(logsData.logs).toHaveLength(1);
      const firstLog = logsData.logs[0];
      expect(firstLog.resSize).toBeGreaterThan(0);

      const dRes = await app.request(
        `http://localhost/api/admin/logs/${firstLog.date}/${firstLog.hour}/${firstLog.filename}`,
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        localEnv
      );
      const detail = (await dRes.json()) as any;
      expect(detail.response).toEqual({ input_tokens: 18 });
    });

    it('resolves model alias and effort suffix on GET /v1/models/:model_id in proxy, direct, and passthrough modes and rejects unsupported models', async () => {
      // 1. Proxy mode with alias mapping, -xhigh suffix, and least-used strategy
      let proxyCalledUrl = '';
      let proxyCalledHeaders: Record<string, string> = {};
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const urlStr = String(input);
        if (urlStr.includes('/v1beta/models/gemini-3.8-flash')) {
          proxyCalledUrl = urlStr;
          proxyCalledHeaders = (init?.headers || {}) as Record<string, string>;
          return new Response(
            JSON.stringify({
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/v1/models/claude-sonnet-4-5')) {
          return new Response(
            JSON.stringify({
              id: 'claude-sonnet-4-5',
              display_name: 'Claude Sonnet 4.5',
              type: 'model',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/v1/models/claude-alias')) {
          return new Response(
            JSON.stringify({
              id: 'claude-alias',
              display_name: 'Claude Alias',
              type: 'model',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const proxyEnvWithMapping = {
        GEMINI_BASE_URL: 'https://gemini-proxy.example.com#name=ProxyNode&type=proxy',
        ADMIN_SECRET_KEY: 'secret-admin-key',
        MODEL_MAPPINGS: JSON.stringify({
          'claude-3-5-sonnet': { target: 'gemini-3.8-flash-xhigh', strategy: 'least-used' },
        }),
      };

      const waitUntilPromises: Promise<unknown>[] = [];
      const executionCtx = {
        waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const proxyRes = await app.request(
        'http://localhost/v1/models/claude-3-5-sonnet',
        { method: 'GET', headers: { 'x-api-key': 'sk-test-model-key' } },
        proxyEnvWithMapping,
        executionCtx
      );

      expect(proxyRes.status).toBe(200);
      expect(proxyCalledUrl).toBe(
        'https://gemini-proxy.example.com/v1beta/models/gemini-3.8-flash'
      );
      expect(proxyCalledHeaders['x-scheduling-strategy']).toBe('least-used');
      expect(proxyCalledHeaders['x-goog-api-key']).toBe('sk-test-model-key');
      const proxyData = (await proxyRes.json()) as any;
      expect(proxyData).toEqual({
        id: 'gemini-3.8-flash',
        type: 'model',
        display_name: 'Gemini 3.8 Flash',
        created_at: '2025-01-01T00:00:00Z',
      });

      await Promise.all(waitUntilPromises);

      const logsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        proxyEnvWithMapping
      );
      const logsData = (await logsRes.json()) as { logs: Array<any> };
      const proxyLog = logsData.logs[0];
      expect(proxyLog.originalModel).toBe('claude-3-5-sonnet');
      expect(proxyLog.targetModel).toBe('gemini-3.8-flash');

      // 2. Direct mode with alias mapping and -high suffix stripped
      payloadLogger.resetMemoryStore();
      upstreamManager.reset();
      configManager.resetMemoryCache();

      const directEnvWithMapping = {
        GEMINI_BASE_URL: 'https://upstream.example.com#name=DirectNode&type=direct',
        ADMIN_SECRET_KEY: 'secret-admin-key',
        MODEL_MAPPINGS: JSON.stringify({
          'claude-3-5-sonnet': 'claude-sonnet-4-5-high',
        }),
      };

      let directCalledUrl = '';
      fetchSpy.mockImplementation(async (input) => {
        directCalledUrl = String(input);
        return new Response(
          JSON.stringify({
            id: 'claude-sonnet-4-5',
            display_name: 'Claude Sonnet 4.5',
            type: 'model',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const directRes = await app.request(
        'http://localhost/v1/models/claude-3-5-sonnet',
        { method: 'GET', headers: { 'x-api-key': 'sk-direct-key' } },
        directEnvWithMapping
      );
      expect(directRes.status).toBe(200);
      expect(directCalledUrl).toBe('https://upstream.example.com/v1/models/claude-sonnet-4-5');

      // 3. Passthrough mode preserves raw model_id
      payloadLogger.resetMemoryStore();
      upstreamManager.reset();
      configManager.resetMemoryCache();

      const passEnvWithMapping = {
        GEMINI_BASE_URL: 'https://passthrough-upstream.example.com#name=PassNode&type=passthrough',
        ADMIN_SECRET_KEY: 'secret-admin-key',
        MODEL_MAPPINGS: JSON.stringify({
          'claude-alias': 'claude-sonnet-4-5-high',
        }),
      };

      let passCalledUrl = '';
      fetchSpy.mockImplementation(async (input) => {
        passCalledUrl = String(input);
        return new Response(
          JSON.stringify({
            id: 'claude-alias',
            display_name: 'Claude Alias',
            type: 'model',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const passWaitUntilPromises: Promise<unknown>[] = [];
      const passCtx = {
        waitUntil: (p: Promise<unknown>) => passWaitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const passRes = await app.request(
        'http://localhost/v1/models/claude-alias',
        { method: 'GET', headers: { 'x-api-key': 'sk-pass-key' } },
        passEnvWithMapping,
        passCtx
      );
      expect(passRes.status).toBe(200);
      expect(passCalledUrl).toBe('https://passthrough-upstream.example.com/v1/models/claude-alias');

      await Promise.all(passWaitUntilPromises);
      const passLogsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        passEnvWithMapping
      );
      const passLogsData = (await passLogsRes.json()) as { logs: Array<any> };
      expect(passLogsData.logs[0].targetModel).toBe('claude-alias');

      // 4. Unsupported model rejected with 403 and logged without calling fetch
      payloadLogger.resetMemoryStore();
      upstreamManager.reset();
      configManager.resetMemoryCache();

      const restrictedEnv = {
        GEMINI_BASE_URL:
          'https://gemini-proxy.example.com#name=ProxyNode&type=proxy&allowedModels=gemini-flash-lite-latest',
        ADMIN_SECRET_KEY: 'secret-admin-key',
      };

      fetchSpy.mockClear();

      const rejectWaitUntilPromises: Promise<unknown>[] = [];
      const rejectCtx = {
        waitUntil: (p: Promise<unknown>) => rejectWaitUntilPromises.push(p),
        passThroughOnException: () => {},
      } as any;

      const rejectRes = await app.request(
        'http://localhost/v1/models/claude-opus-4-6',
        { method: 'GET', headers: { 'x-api-key': 'sk-reject-key' } },
        restrictedEnv,
        rejectCtx
      );

      expect(rejectRes.status).toBe(403);
      expect(fetchSpy).not.toHaveBeenCalled();
      const rejectData = (await rejectRes.json()) as any;
      expect(rejectData).toEqual({
        type: 'error',
        error: {
          type: 'permission_error',
          message: "Model 'claude-opus-4-6' is not supported by any configured upstream server.",
        },
      });

      await Promise.all(rejectWaitUntilPromises);
      const rejectLogsRes = await app.request(
        'http://localhost/api/admin/logs?page=1&limit=10',
        { headers: { 'x-admin-key': 'secret-admin-key' } },
        restrictedEnv
      );
      const rejectLogsData = (await rejectLogsRes.json()) as { logs: Array<any> };
      expect(rejectLogsData.logs).toHaveLength(1);
      expect(rejectLogsData.logs[0].status).toBe(403);
      expect(rejectLogsData.logs[0].originalModel).toBe('claude-opus-4-6');
    });
  });

  it('returns Claude 400 instead of 500 on mid-body malformed JSON or conflicting duplicate model in direct/proxy mode while keeping passthrough zero-parse', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response('event: message_start\ndata: {"type":"message_start"}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    // 1. Mid-body malformed JSON in direct mode -> 400 invalid_request_error (not 500)
    const badRes = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-bad-json' },
        body: '{"model":"claude-3-5-sonnet","stream":true,"messages":[BROKEN]}',
      },
      env
    );
    expect(badRes.status).toBe(400);
    const badData = (await badRes.json()) as { type: string; error: { type: string } };
    expect(badData.type).toBe('error');
    expect(badData.error.type).toBe('invalid_request_error');
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Duplicate conflicting model key in count_tokens -> 400 invalid_request_error
    const dupRes = await app.request(
      'http://localhost/v1/messages/count_tokens',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-dup' },
        body: '{"model":"claude-3-5-sonnet","messages":[],"model":"other-model"}',
      },
      env
    );
    expect(dupRes.status).toBe(400);
    const dupData = (await dupRes.json()) as { type: string; error: { type: string } };
    expect(dupData.type).toBe('error');
    expect(dupData.error.type).toBe('invalid_request_error');

    // 3. Duplicate stream key resolves effective isStream from final parsed JSON
    const dupStreamRes = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-dup-stream' },
        body: '{"model":"claude-3-5-sonnet","stream":false,"messages":[{"role":"user","content":"hi"}],"stream":true}',
      },
      env
    );
    expect(dupStreamRes.status).toBe(200);
    expect(dupStreamRes.headers.get('x-accel-buffering')).toBe('no');

    // 4. Passthrough mode avoids JSON.parse on valid-head payloads
    const passBody =
      '{"model":"claude-3-5-sonnet","stream":true,"messages":[{"role":"user","content":"hi"}]}';
    const passEnv: Env = {
      ...env,
      GEMINI_BASE_URL: 'https://pass.example.com#type=passthrough',
      STORAGE_BUCKET: { put: vi.fn(async () => null) } as unknown as R2Bucket,
    };
    configManager.resetMemoryCache();
    upstreamManager.reset();
    await configManager.getConfig(passEnv);
    const parseSpy = vi.spyOn(JSON, 'parse');
    parseSpy.mockClear();
    const passRes = await app.request(
      'http://localhost/v1/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'sk-pass' },
        body: passBody,
      },
      passEnv
    );
    expect(passRes.status).toBe(200);
    expect(parseSpy.mock.calls.some(([arg]) => arg === passBody)).toBe(false);
    parseSpy.mockRestore();
  });

  it('handles Gemini non-JSON multipart uploads, empty body, malformed JSON 400, sanitized response headers, and SSE anti-buffering', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    let seenBody: unknown = undefined;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seenUrl = String(input);
      seenHeaders = (init?.headers || {}) as Record<string, string>;
      seenBody = init?.body;
      if (seenUrl.includes(':streamGenerateContent')) {
        return new Response('data: {"candidates":[]}\n\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'Content-Encoding': 'gzip',
            'Content-Length': '500',
            Connection: 'keep-alive',
          },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          'Content-Length': '999',
        },
      });
    });

    // 1. Non-JSON multipart upload preserves Content-Type and binary body
    const rawMultipart = '--abc\r\nContent-Type: text/plain\r\n\r\nhello\r\n--abc--';
    const uploadRes = await app.request(
      'http://localhost/v1beta/files',
      {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/related; boundary=abc', 'x-goog-api-key': 'AIza1' },
        body: rawMultipart,
      },
      env
    );
    expect(uploadRes.status).toBe(200);
    expect(seenHeaders['content-type']).toBe('multipart/related; boundary=abc');
    expect(new TextDecoder().decode(seenBody as ArrayBuffer)).toBe(rawMultipart);
    expect(uploadRes.headers.get('content-encoding')).toBeNull();
    expect(uploadRes.headers.get('content-length')).toBeNull();

    // 2. Malformed JSON in direct mode -> Gemini 400 INVALID_ARGUMENT
    const badGemRes = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIza1' },
        body: '{broken-json',
      },
      env
    );
    expect(badGemRes.status).toBe(400);
    expect(await badGemRes.json()).toEqual({
      error: {
        code: 400,
        message: 'Invalid JSON request body',
        status: 'INVALID_ARGUMENT',
      },
    });

    // 3. Empty body does not fabricate '{}'
    const emptyRes = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIza1' },
        body: '',
      },
      env
    );
    expect(emptyRes.status).toBe(200);
    expect(seenBody).toBeUndefined();

    // 4. Gemini SSE adds anti-buffering headers and strips content-encoding/content-length
    const sseRes = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIza1' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
      },
      env
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-encoding')).toBeNull();
    expect(sseRes.headers.get('content-length')).toBeNull();
    expect(sseRes.headers.get('connection')).toBeNull();
    expect(sseRes.headers.get('cache-control')).toBe('no-cache');
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');
  });

  it('strips Gemini request labels by default, preserves them when stripGeminiLabels is false, and leaves passthrough untouched', async () => {
    const capturedBodies: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      capturedBodies.push(typeof init?.body === 'string' ? init.body : '');
      return new Response(JSON.stringify({ candidates: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const rawBody = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
      labels: { source: 'sdk', env: 'prod' },
    });

    // 1. Default behavior strips labels
    const resDefault = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaTest1' },
        body: rawBody,
      },
      env
    );
    expect(resDefault.status).toBe(200);
    const parsedDefault = JSON.parse(capturedBodies[0]) as Record<string, unknown>;
    expect('labels' in parsedDefault).toBe(false);

    // 2. When STRIP_GEMINI_LABELS='false', labels are forwarded
    configManager.resetMemoryCache();
    const resKeep = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaTest2' },
        body: rawBody,
      },
      { ...env, STRIP_GEMINI_LABELS: 'false' }
    );
    expect(resKeep.status).toBe(200);
    const parsedKeep = JSON.parse(capturedBodies[1]) as Record<string, unknown>;
    expect(parsedKeep.labels).toEqual({ source: 'sdk', env: 'prod' });

    // 3. Passthrough upstream preserves raw body byte-for-byte even with default stripGeminiLabels=true
    configManager.resetMemoryCache();
    upstreamManager.reset();
    const resPassthrough = await app.request(
      'http://localhost/v1beta/models/gemini-2.5-pro:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaTest3' },
        body: rawBody,
      },
      {
        ...env,
        GEMINI_BASE_URL: 'https://passthrough-upstream.example.com#type=passthrough',
      }
    );
    expect(resPassthrough.status).toBe(200);
    expect(capturedBodies[2]).toBe(rawBody);
  });
});
