import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from 'hono';
import {
  getTransactionRecorder,
  localTransactionRecorder,
  LocalTransactionRecorder,
  TransactionBaseContext,
  workerTransactionRecorder,
  WorkerTransactionRecorder,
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

describe('TransactionRecorder Strategies (Worker vs Local)', () => {
  beforeEach(() => {
    payloadLogger.resetMemoryStore();
  });

  it('resolves WorkerTransactionRecorder vs LocalTransactionRecorder based on Env and overrides', () => {
    expect(getTransactionRecorder({})).toBe(workerTransactionRecorder);
    expect(
      getTransactionRecorder({
        CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '' },
      })
    ).toBe(localTransactionRecorder);

    // Explicit env override wins over CF_VERSION_METADATA and pre-bound TRANSACTION_RECORDER
    expect(
      getTransactionRecorder({
        CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '' },
        TRANSACTION_RECORDER: localTransactionRecorder,
        ENABLE_RESPONSE_LOGS: 'false',
      })
    ).toBe(workerTransactionRecorder);

    expect(
      getTransactionRecorder({
        TRANSACTION_RECORDER: workerTransactionRecorder,
        ENABLE_RESPONSE_LOGS: 'true',
      })
    ).toBe(localTransactionRecorder);
  });

  it('WorkerTransactionRecorder never calls tee() or clone() and records response: null', async () => {
    const recorder = new WorkerTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"ping"}\n\n'));
        controller.close();
      },
    });
    const teeSpy = vi.spyOn(stream, 'tee');

    const outStream = recorder.recordStreamResponse(
      c,
      createBaseTxContext({ transactionId: 'w-stream' }),
      {
        upstreamBody: stream,
        mode: 'direct',
      }
    );
    expect(teeSpy).not.toHaveBeenCalled();
    const text = await new Response(outStream).text();
    expect(text).toContain('ping');

    const upstreamRes = new Response('{"id":"msg_w"}', { status: 200 });
    const cloneSpy = vi.spyOn(upstreamRes, 'clone');
    recorder.recordJsonResponse(c, createBaseTxContext({ transactionId: 'w-json' }), {
      upstreamRes,
    });
    expect(cloneSpy).not.toHaveBeenCalled();

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(2);
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      expect(detail?.response).toBeNull();
    }
  });

  it('WorkerTransactionRecorder captures GET /v1/models and GET /v1beta/models responses while keeping POST /v1/messages response null', async () => {
    const recorder = new WorkerTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();

    // 1. GET /v1/models direct response (clones tiny metadata response)
    const modelsRes = new Response(
      JSON.stringify({ object: 'list', data: [{ id: 'claude-sonnet-4-5', type: 'model' }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-models-direct',
        reqPath: '/v1/models',
        method: 'GET',
        originalModel: null,
        targetModel: null,
        clientRequest: null,
        clientRequestSerialized: null,
        upstreamRequest: null,
        upstreamRequestSerialized: null,
      }),
      { upstreamRes: modelsRes, isStreamFlag: false }
    );
    expect(await modelsRes.text()).toContain('claude-sonnet-4-5');

    // 2. GET /v1/models proxy response via parsedResponse (no clone needed)
    const rawProxyRes = new Response('{"models":[]}', { status: 200 });
    const proxyCloneSpy = vi.spyOn(rawProxyRes, 'clone');
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-models-proxy',
        reqPath: '/v1/models',
        method: 'GET',
        originalModel: null,
        targetModel: null,
        clientRequest: null,
        clientRequestSerialized: null,
        upstreamRequest: null,
        upstreamRequestSerialized: null,
      }),
      {
        upstreamRes: rawProxyRes,
        parsedResponse: { object: 'list', data: [{ id: 'gemini-2.5-flash', type: 'model' }] },
        isStreamFlag: false,
      }
    );
    expect(proxyCloneSpy).not.toHaveBeenCalled();

    // 3. POST /v1/messages proxy response with parsedResponse still records response: null
    const postMessagesRes = new Response('{}', { status: 200 });
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-post-proxy',
        reqPath: '/v1/messages',
        method: 'POST',
      }),
      {
        upstreamRes: postMessagesRes,
        parsedResponse: { id: 'msg_1', type: 'message' },
        isStreamFlag: false,
      }
    );

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    expect(logs.total).toBe(3);

    const byId = new Map<string, any>();
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      byId.set(detail!.id, detail);
    }

    expect(byId.get('w-models-direct')?.response).toEqual({
      object: 'list',
      data: [{ id: 'claude-sonnet-4-5', type: 'model' }],
    });
    expect(byId.get('w-models-direct')?.resSize).toBeGreaterThan(0);
    expect(byId.get('w-models-proxy')?.response).toEqual({
      object: 'list',
      data: [{ id: 'gemini-2.5-flash', type: 'model' }],
    });
    expect(byId.get('w-post-proxy')?.response).toBeNull();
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
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      expect(detail?.response).not.toBeNull();
    }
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
