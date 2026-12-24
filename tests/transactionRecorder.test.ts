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

  it('WorkerTransactionRecorder extracts usage from direct SSE (including >64KB line) without tee() and keeps response: null', async () => {
    const recorder = new WorkerTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();

    const largeLine =
      'data: {"candidates":[{"content":{"parts":[{"text":"' +
      'X'.repeat(70_000) +
      '"}]}}],"usageMetadata":{"promptTokenCount":100,"candidatesTokenCount":40,"thoughtsTokenCount":15,"cachedContentTokenCount":20,"totalTokenCount":155}}\n\n';

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(largeLine));
        controller.close();
      },
    });
    const teeSpy = vi.spyOn(stream, 'tee');

    const outStream = recorder.recordStreamResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-direct-sse-usage',
        protocol: 'gemini',
        reqPath: '/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
      }),
      { upstreamBody: stream, mode: 'direct' }
    );
    expect(teeSpy).not.toHaveBeenCalled();

    const delivered = await new Response(outStream).text();
    expect(delivered).toBe(largeLine);

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    const detail = await payloadLogger.getLogDetail(
      c.env,
      logs.logs[0].date,
      logs.logs[0].hour,
      logs.logs[0].filename
    );
    expect(detail?.response).toBeNull();
    expect(detail?.tokenUsage).toEqual({
      inputTokens: 100,
      outputTokens: 40,
      thoughtsTokens: 15,
      cachedTokens: 20,
      totalTokens: 155,
    });
  });

  it('WorkerTransactionRecorder extracts usage from claude-proxy SSE without double-counting thoughts', async () => {
    const recorder = new WorkerTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();
    const encoder = new TextEncoder();

    const proxyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}],"usageMetadata":{"promptTokenCount":80,"candidatesTokenCount":20,"thoughtsTokenCount":10}}\n\n'
          )
        );
        controller.close();
      },
    });

    const out = recorder.recordStreamResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-proxy-sse-usage',
        protocol: 'claude',
        reqPath: '/v1/messages',
      }),
      { upstreamBody: proxyStream, mode: 'claude-proxy', proxyModelName: 'claude-sonnet-4-5' }
    );
    const claudeSse = await new Response(out).text();
    expect(claudeSse).toContain('message_delta');

    await Promise.all(waitUntilPromises);
    const logs = await payloadLogger.listLogs(c.env, 1, 10);
    const detail = await payloadLogger.getLogDetail(
      c.env,
      logs.logs[0].date,
      logs.logs[0].hour,
      logs.logs[0].filename
    );
    expect(detail?.response).toBeNull();
    expect(detail?.tokenUsage).toEqual({
      inputTokens: 80,
      outputTokens: 30,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 110,
    });
  });

  it('WorkerTransactionRecorder persists partial Claude SSE usage exactly once on early client cancel or AbortSignal abort', async () => {
    const saveSpy = vi.spyOn(payloadLogger, 'saveTransaction');
    const recorder = new WorkerTransactionRecorder();
    const encoder = new TextEncoder();

    // 1. Early client cancel after message_start
    const { c: c1, waitUntilPromises: w1 } = createMockContext();
    const endlessStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":120,"output_tokens":0}}}\n\n'
          )
        );
      },
    });
    const out1 = recorder.recordStreamResponse(
      c1,
      createBaseTxContext({ transactionId: 'w-early-cancel', protocol: 'claude' }),
      { upstreamBody: endlessStream, mode: 'direct' }
    );
    const reader1 = out1.getReader();
    await reader1.read();
    await reader1.cancel('client closed');
    await Promise.all(w1);

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy.mock.calls[0][1].response).toBeNull();
    expect(saveSpy.mock.calls[0][1].tokenUsage).toEqual({
      inputTokens: 120,
      outputTokens: 0,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 120,
    });

    // 2. AbortSignal abort
    saveSpy.mockClear();
    const abortController = new AbortController();
    const wait2: Promise<unknown>[] = [];
    const c2 = {
      env: {},
      req: {
        raw: new Request('http://localhost/v1/messages', {
          method: 'POST',
          signal: abortController.signal,
        }),
      },
      executionCtx: {
        waitUntil: (p: Promise<unknown>) => {
          wait2.push(p);
        },
        passThroughOnException: () => {},
      },
    } as unknown as Context<{ Bindings: Env }>;

    const stalledStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"type":"message_start","message":{"id":"msg_2","usage":{"input_tokens":60,"output_tokens":0}}}\n\n'
          )
        );
      },
    });
    const out2 = recorder.recordStreamResponse(
      c2,
      createBaseTxContext({ transactionId: 'w-abort-signal', protocol: 'claude' }),
      { upstreamBody: stalledStream, mode: 'direct' }
    );
    const reader2 = out2.getReader();
    await reader2.read();
    abortController.abort();
    await Promise.all(wait2);
    await reader2.cancel('cleanup');

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy.mock.calls[0][1].tokenUsage?.inputTokens).toBe(60);
    saveSpy.mockRestore();
  });

  it('WorkerTransactionRecorder handles non-streaming JSON usage cleanly (parsedResponse, bounded clone, and skip rules)', async () => {
    const recorder = new WorkerTransactionRecorder();
    const { c, waitUntilPromises } = createMockContext();

    // 1. With parsedResponse: no clone(), response: null, tokenUsage extracted
    const parsedRawRes = new Response('{}', { status: 200 });
    const parsedCloneSpy = vi.spyOn(parsedRawRes, 'clone');
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-json-parsed',
        reqPath: '/v1/messages',
        method: 'POST',
        status: 200,
      }),
      {
        upstreamRes: parsedRawRes,
        parsedResponse: {
          id: 'msg_1',
          type: 'message',
          usage: { input_tokens: 55, output_tokens: 25 },
        },
      }
    );
    expect(parsedCloneSpy).not.toHaveBeenCalled();

    // 2. Eligible 2xx POST /v1/messages JSON without parsedResponse: bounded clone(), original body untouched
    const eligibleRes = new Response(
      JSON.stringify({
        id: 'msg_2',
        type: 'message',
        usage: { input_tokens: 90, output_tokens: 35, cache_read_input_tokens: 15 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-json-cloned',
        reqPath: '/v1/messages',
        method: 'POST',
        status: 200,
      }),
      { upstreamRes: eligibleRes }
    );
    expect(await eligibleRes.text()).toContain('msg_2');

    // 3. 4xx/5xx error: no clone()
    const errRes = new Response('{"error":{"message":"bad"}}', {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const errCloneSpy = vi.spyOn(errRes, 'clone');
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-json-400',
        reqPath: '/v1/messages',
        method: 'POST',
        status: 400,
      }),
      { upstreamRes: errRes }
    );
    expect(errCloneSpy).not.toHaveBeenCalled();

    // 4. text/html: no clone()
    const htmlRes = new Response('<html>ok</html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    });
    const htmlCloneSpy = vi.spyOn(htmlRes, 'clone');
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-json-html',
        reqPath: '/v1/messages',
        method: 'POST',
        status: 200,
      }),
      { upstreamRes: htmlRes }
    );
    expect(htmlCloneSpy).not.toHaveBeenCalled();

    // 5. GET non-models path: no clone()
    const getOtherRes = new Response('{"ok":true}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    const getOtherCloneSpy = vi.spyOn(getOtherRes, 'clone');
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-json-get-other',
        reqPath: '/v1/other',
        method: 'GET',
        status: 200,
      }),
      { upstreamRes: getOtherRes }
    );
    expect(getOtherCloneSpy).not.toHaveBeenCalled();

    // 6. content-length > 2_097_152: no clone()
    const hugeHeaderRes = new Response('{"usage":{"input_tokens":1}}', {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'content-length': String(2_097_153),
      },
    });
    const hugeHeaderCloneSpy = vi.spyOn(hugeHeaderRes, 'clone');
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-json-huge-header',
        reqPath: '/v1/messages',
        method: 'POST',
        status: 200,
      }),
      { upstreamRes: hugeHeaderRes }
    );
    expect(hugeHeaderCloneSpy).not.toHaveBeenCalled();

    // 7. Unknown content-length with body > 512_000 bytes: bounded read aborts and yields tokenUsage: null
    const oversizedBody = JSON.stringify({
      padding: 'P'.repeat(520_000),
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(oversizedBody);
        for (let i = 0; i < bytes.length; i += 65_536) {
          controller.enqueue(bytes.slice(i, i + 65_536));
        }
        controller.close();
      },
    });
    const oversizedRes = new Response(oversizedStream, {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    recorder.recordJsonResponse(
      c,
      createBaseTxContext({
        transactionId: 'w-json-oversized-body',
        reqPath: '/v1/messages',
        method: 'POST',
        status: 200,
      }),
      { upstreamRes: oversizedRes }
    );
    await oversizedRes.text();

    await Promise.all(waitUntilPromises);

    const logs = await payloadLogger.listLogs(c.env, 1, 20);
    const byId = new Map<string, any>();
    for (const item of logs.logs) {
      const detail = await payloadLogger.getLogDetail(c.env, item.date, item.hour, item.filename);
      byId.set(detail!.id, detail);
    }

    expect(byId.get('w-json-parsed')?.response).toBeNull();
    expect(byId.get('w-json-parsed')?.tokenUsage).toEqual({
      inputTokens: 55,
      outputTokens: 25,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 80,
    });

    expect(byId.get('w-json-cloned')?.response).toBeNull();
    expect(byId.get('w-json-cloned')?.tokenUsage).toEqual({
      inputTokens: 105,
      outputTokens: 35,
      thoughtsTokens: null,
      cachedTokens: 15,
      totalTokens: 140,
    });

    for (const skippedId of [
      'w-json-400',
      'w-json-html',
      'w-json-get-other',
      'w-json-huge-header',
      'w-json-oversized-body',
    ]) {
      expect(byId.get(skippedId)?.response).toBeNull();
      expect(byId.get(skippedId)?.tokenUsage).toBeNull();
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
