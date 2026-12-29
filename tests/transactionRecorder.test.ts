import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from 'hono';
import {
  getTransactionRecorder,
  localTransactionRecorder,
  LocalTransactionRecorder,
  TransactionBaseContext,
} from '../src/services/transactionRecorder';
import { payloadLogger } from '../src/services/payloadLogger';
import type { Env } from '../src/types';

function createMockContext(env: Env = {}): {
  c: Context<{ Bindings: Env }>;
  waitUntilPromises: Promise<unknown>[];
} {
  const waitUntilPromises: Promise<unknown>[] = [];
  const c = {
    env,
    req: {
      raw: new Request('http://localhost/v1/messages', { method: 'POST' }),
    },
    executionCtx: {
      waitUntil: (p: Promise<unknown>) => {
        waitUntilPromises.push(p);
      },
      passThroughOnException: () => {},
    },
  } as unknown as Context<{ Bindings: Env }>;
  return { c, waitUntilPromises };
}

function createBaseTxContext(
  overrides: Partial<TransactionBaseContext> = {}
): TransactionBaseContext {
  return {
    transactionId: 'tx-unit-1',
    startTime: Date.now() - 25,
    enableTransactionLogs: true,
    protocol: 'claude',
    originalModel: 'claude-3-5-sonnet',
    targetModel: 'gemini-2.5-pro',
    serverName: 'Node-1',
    serverIndex: 0,
    account: 'sk-ant...1234',
    reqPath: '/v1/messages',
    method: 'POST',
    status: 200,
    clientRequest: { model: 'claude-3-5-sonnet' },
    clientRequestSerialized: '{"model":"claude-3-5-sonnet"}',
    upstreamRequest: { contents: [] },
    upstreamRequestSerialized: '{"contents":[]}',
    timeZone: 'Asia/Shanghai',
    retentionDays: 7,
    ...overrides,
  };
}

describe('LocalTransactionRecorder', () => {
  beforeEach(() => {
    payloadLogger.resetMemoryStore();
  });

  it('always resolves localTransactionRecorder regardless of Env', () => {
    expect(getTransactionRecorder()).toBe(localTransactionRecorder);
    expect(getTransactionRecorder({})).toBe(localTransactionRecorder);
  });

  it('LocalTransactionRecorder captures direct SSE stream, claude-proxy SSE stream, and JSON responses', async () => {
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();

    // 1. Direct SSE stream
    const directStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"DirectChunk"}]}}]}\n\n'
          )
        );
        controller.close();
      },
    });
    const clientDirect = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'l-direct', protocol: 'gemini' }),
      { upstreamBody: directStream, mode: 'direct' }
    );
    await new Response(clientDirect).text();

    // 2. Claude-proxy SSE stream
    const proxyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"ProxyChunk"}]}}],"usageMetadata":{"candidatesTokenCount":3}}\n\n'
          )
        );
        controller.close();
      },
    });
    const clientProxy = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'l-proxy', protocol: 'claude' }),
      { upstreamBody: proxyStream, mode: 'claude-proxy', proxyModelName: 'claude-3-5-sonnet' }
    );
    const proxyOut = await new Response(clientProxy).text();
    expect(proxyOut).toContain('ProxyChunk');

    // 3. Raw cloned JSON response
    const rawJsonRes = new Response('{"candidates":[{"content":{"parts":[{"text":"RawJson"}]}}]}', {
      status: 200,
    });
    recorder.recordJsonResponse(c, createBaseTxContext({ transactionId: 'l-json' }), {
      upstreamRes: rawJsonRes,
    });
    // Caller can still consume rawJsonRes.body without lock conflict
    expect(await rawJsonRes.text()).toContain('RawJson');

    await Promise.all(waitUntilPromises);

    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(3);
    const byId = new Map<string, any>();
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      expect(detail?.response).not.toBeNull();
      byId.set(detail!.id, detail);
    }
    expect(byId.get('l-proxy')?.tokenUsage).toEqual({
      inputTokens: 0,
      outputTokens: 3,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 3,
    });
  });

  it('LocalTransactionRecorder captures Gemini usageMetadata on direct SSE and raw JSON responses', async () => {
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();

    const directStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}],"usageMetadata":{"promptTokenCount":40,"candidatesTokenCount":12,"thoughtsTokenCount":5,"cachedContentTokenCount":10,"totalTokenCount":57}}\n\n'
          )
        );
        controller.close();
      },
    });
    const outDirect = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'l-direct-usage', protocol: 'gemini' }),
      { upstreamBody: directStream, mode: 'direct' }
    );
    await new Response(outDirect).text();

    const rawJsonRes = new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Ok' }] } }],
        usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 15, totalTokenCount: 40 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'l-json-usage',
        protocol: 'gemini',
        reqPath: '/v1beta/models/gemini-2.5-pro:generateContent',
      }),
      { upstreamRes: rawJsonRes }
    );
    expect(await rawJsonRes.text()).toContain('Ok');

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    const byId = new Map<string, any>();
    for (const item of logs.logs) {
      const d = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      byId.set(d!.id, d);
    }

    expect(byId.get('l-direct-usage')?.tokenUsage).toEqual({
      inputTokens: 40,
      outputTokens: 12,
      thoughtsTokens: 5,
      cachedTokens: 10,
      totalTokens: 57,
    });
    expect(byId.get('l-json-usage')?.tokenUsage).toEqual({
      inputTokens: 25,
      outputTokens: 15,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 40,
    });
  });

  it('LocalTransactionRecorder resolves and saves partial events when client cancels proxy stream early', async () => {
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();

    const infiniteStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(
          encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"Part1"}]}}]}\n\n')
        );
      },
    });

    const clientStream = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'l-cancel' }),
      { upstreamBody: infiniteStream, mode: 'claude-proxy', proxyModelName: 'claude-3-5-sonnet' }
    );
    const reader = clientStream.getReader();
    await reader.read();
    await reader.cancel('User cancelled');

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(1);
    const item = logs.logs[0];
    const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
    expect(Array.isArray(detail?.response)).toBe(true);
  });

  it('skips logging completely when enableTransactionLogs is false', async () => {
    const saveSpy = vi.spyOn(payloadLogger, 'saveTransaction');
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();

    const res = new Response('{"ok":true}');
    recorder.recordJsonResponse(c, createBaseTxContext({ enableTransactionLogs: false }), {
      upstreamRes: res,
    });
    expect(waitUntilPromises).toHaveLength(0);
    expect(saveSpy).not.toHaveBeenCalled();
    saveSpy.mockRestore();
  });

  it('LocalTransactionRecorder wraps non-JSON HTML/broken JSON responses into { raw } and omits large response base64 media', async () => {
    const recorder = new LocalTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();

    recorder.recordJsonResponse(
      c,
      createBaseTxContext({ transactionId: 'l-html-err', status: 503 }),
      {
        upstreamRes: new Response('<html>503 Down</html>', {
          status: 503,
          headers: { 'Content-Type': 'text/html' },
        }),
      }
    );

    recorder.recordJsonResponse(
      c,
      createBaseTxContext({ transactionId: 'l-broken-json', status: 502 }),
      {
        upstreamRes: new Response('{"id":"partial', {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        }),
      }
    );

    recorder.recordJsonResponse(
      c,
      createBaseTxContext({ transactionId: 'l-img-res', protocol: 'gemini' }),
      {
        upstreamRes: new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ inlineData: { mimeType: 'image/png', data: 'I'.repeat(300) } }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
      }
    );

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    const byId = new Map<string, any>();
    for (const item of logs.logs) {
      const d = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      byId.set(d!.id, d);
    }
    expect(byId.get('l-html-err')?.response).toEqual({ raw: '<html>503 Down</html>' });
    expect(byId.get('l-broken-json')?.response).toEqual({ raw: '{"id":"partial' });
    expect(byId.get('l-img-res')?.response.candidates[0].content.parts[0].inlineData.data).toBe(
      '[base64_data_omitted]'
    );
  });
});
