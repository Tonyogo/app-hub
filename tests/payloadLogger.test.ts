import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { D1Database, R2Bucket } from '../src/types';
import { LocalD1Database } from '../src/node/adapters/localD1';
import { maskApiKey, sanitizeData } from '../src/utils/requestHelper';
import {
  payloadLogger,
  parseSseStreamToEvents,
  collectSseStreamJsonPayload,
  isValidJsonStructureNoParse,
  omitRequestMediaBase64,
} from '../src/services/payloadLogger';
import { configManager } from '../src/config/configManager';

describe('sanitizeData, maskApiKey, and PayloadLogger', () => {
  beforeEach(() => {
    payloadLogger.resetMemoryStore();
    configManager.resetMemoryCache();
  });

  it('masks API keys and omits large base64 data without mutating input', () => {
    expect(maskApiKey('sk-ant-api03-1234567890abcdef')).toBe('sk-ant...cdef');
    expect(maskApiKey('short')).toBe('***');
    expect(maskApiKey('')).toBeNull();

    const rawBase64 = 'A'.repeat(300);
    const original = {
      model: 'claude-sonnet-4-5',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: rawBase64 } },
            { inlineData: { mimeType: 'image/jpeg', data: rawBase64 } },
          ],
        },
      ],
    };

    const sanitized = sanitizeData(original);
    expect(sanitized.messages[0].content[0].source.data).toBe('[base64_data_omitted]');
    expect(sanitized.messages[0].content[1].inlineData.data).toBe('[base64_data_omitted]');
    expect((original.messages[0].content[0] as any).source.data).toBe(rawBase64);
  });

  it('reassembles chunked SSE streams into parsed JSON events', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4-5"}}\n\n',
      'data: {"type":"content_block_delta",',
      '"delta":{"type":"text_delta","text":"Hello"}}\n\ndata: [DONE]\n\n',
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(encoder.encode(c));
        controller.close();
      },
    });

    const events = await parseSseStreamToEvents(stream);
    expect(events).toHaveLength(2);
    expect((events[0] as Record<string, unknown>).type).toBe('message_start');
    expect((events[1] as Record<string, any>).delta.text).toBe('Hello');
  });

  it('collects SSE stream into a JSON array string without JSON.parse and writes responseSerialized to R2 without JSON.stringify', async () => {
    const encoder = new TextEncoder();
    const parseSpy = vi.spyOn(JSON, 'parse');
    parseSpy.mockClear();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1"}}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode(
            'data: {"type":"content_block_delta","delta":{"text":"Hi"}}\n\ndata: [DONE]\n\n'
          )
        );
        controller.close();
      },
    });

    const rawArrayJson = await collectSseStreamJsonPayload(stream, 2000);
    expect(parseSpy).not.toHaveBeenCalled();
    expect(rawArrayJson).toBe(
      '[{"type":"message_start","message":{"id":"msg_1"}},{"type":"content_block_delta","delta":{"text":"Hi"}}]'
    );

    const r2Map = new Map<string, string>();
    const mockR2 = {
      put: async (k: string, v: string) => {
        r2Map.set(k, v);
      },
    } as unknown as R2Bucket;

    const reqObj = { model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Hi' }] };
    const reqSerialized = JSON.stringify(reqObj);

    parseSpy.mockClear();
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-zero-parse-r2',
        protocol: 'claude',
        originalModel: 'claude-sonnet-4-5',
        targetModel: 'claude-sonnet-4-5',
        clientRequest: reqObj,
        upstreamRequest: reqObj,
        upstreamRequestSerialized: reqSerialized,
        responseSerialized: rawArrayJson,
        status: 200,
        isStream: true,
        reqPath: '/v1/messages',
      }
    );

    // Neither JSON.parse nor JSON.stringify on reqObj/response should be invoked when writing to R2
    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();

    const stored = JSON.parse(Array.from(r2Map.values())[0]);
    expect(stored.response).toHaveLength(2);
    expect(stored.response[0].type).toBe('message_start');
    expect(stored.resSize).toBe(rawArrayJson.length);
  });

  it('saves, lists, fetches detail, and prunes expired logs in memory and mock D1', async () => {
    await payloadLogger.saveTransaction(undefined, {
      transactionId: 'tx-1001',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: { model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Hi' }] },
      upstreamRequest: { model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Hi' }] },
      response: {
        id: 'msg_1',
        model: 'claude-sonnet-4-5',
        content: [{ type: 'text', text: 'Hello!' }],
      },
      durationMs: 420,
      reqPath: '/v1/messages',
      method: 'POST',
      status: 200,
      isStream: false,
      account: 'sk-ant...1234',
      serverIndex: 0,
    });

    const listResult = await payloadLogger.listLogs(undefined, 1, 50);
    expect(listResult.total).toBe(1);
    expect(listResult.logs).toHaveLength(1);
    const item = listResult.logs[0];
    expect(item.model).toBe('claude-sonnet-4-5');
    expect(item.status).toBe(200);
    expect(item.reqSize).toBeGreaterThan(0);
    expect((item as any).client_req).toBeUndefined();

    const detail = await payloadLogger.getLogDetail(undefined, item.date, item.hour, item.filename);
    expect(detail).not.toBeNull();
    expect((detail?.clientRequest as any).messages[0].content).toBe('Hi');
    expect((detail?.response as any).content[0].text).toBe('Hello!');
    expect(detail?.durationMs).toBe(420);
    // Redundant fields must be omitted
    expect((detail as any)?.client_req).toBeUndefined();
    expect((detail as any)?.gem_req).toBeUndefined();
    expect((detail as any)?.gem_res).toBeUndefined();
    expect((detail as any)?.claude_res).toBeUndefined();
    expect((detail as any)?.is_stream).toBeUndefined();
    expect((detail as any)?.server_index).toBeUndefined();
    expect((detail as any)?.duration).toBeUndefined();
    expect((detail as any)?.r2Key).toBeUndefined();
    expect((detail as any)?.path).toBeUndefined();
    expect((detail as any)?.model).toBeUndefined();

    const missing = await payloadLogger.getLogDetail(
      undefined,
      item.date,
      item.hour,
      'nonexistent.json'
    );
    expect(missing).toBeNull();
  });

  it('initializes schema via D1 batch/prepare (without multi-line db.exec) and persists logs to D1', async () => {
    const rows: any[] = [];
    const executedSql: string[] = [];

    const mockDb = {
      exec: async (sql: string) => {
        // Cloudflare Workers D1 splits exec() by newline; multi-line CREATE TABLE throws SQLITE_ERROR
        for (const line of sql.split('\n')) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.endsWith(';')) {
            throw new Error(`D1_EXEC_ERROR: incomplete input: ${trimmed}`);
          }
        }
        executedSql.push(sql);
      },
      batch: async (stmts: any[]) => {
        for (const s of stmts) {
          await s.run();
        }
        return [];
      },
      prepare: (sql: string) => {
        executedSql.push(sql);
        let boundArgs: any[] = [];
        const stmt = {
          bind: (...args: any[]) => {
            boundArgs = args;
            return stmt;
          },
          run: async () => {
            if (sql.includes('INSERT INTO request_logs')) {
              rows.push({
                id: boundArgs[0],
                timestamp: boundArgs[1],
                date: boundArgs[2],
                hour: boundArgs[3],
                filename: boundArgs[4],
                r2_key: boundArgs[5],
                protocol: boundArgs[6],
                req_path: boundArgs[7],
                method: boundArgs[8],
                status: boundArgs[9],
                duration_ms: boundArgs[10],
                original_model: boundArgs[11],
                target_model: boundArgs[12],
                is_stream: boundArgs[13],
                client_key_masked: boundArgs[14],
                server_index: boundArgs[15],
                server_name: boundArgs[16],
                req_size: boundArgs[17],
                res_size: boundArgs[18],
              });
            }
            return { meta: { changes: 1 } };
          },
          all: async () => {
            if (sql.includes('PRAGMA table_info')) {
              return { results: [{ name: 'r2_key' }] };
            }
            if (sql.includes('GROUP BY date, hour')) {
              return {
                results: rows.map((r) => ({ date: r.date, hour: r.hour, count: 1 })),
              };
            }
            return {
              results: rows.map((r) => ({
                id: r.id,
                timestamp: r.timestamp,
                date: r.date,
                hour: r.hour,
                filename: r.filename,
                path: `${r.date}/${r.hour}/${r.filename}`,
                r2Key: r.r2_key,
                protocol: r.protocol,
                reqPath: r.req_path,
                method: r.method,
                status: r.status,
                durationMs: r.duration_ms,
                originalModel: r.original_model,
                targetModel: r.target_model,
                isStream: r.is_stream,
                account: r.client_key_masked,
                serverIndex: r.server_index,
                serverName: r.server_name,
                reqSize: r.req_size,
                resSize: r.res_size,
              })),
            };
          },
          first: async () => {
            if (sql.includes('COUNT(*)')) {
              return { total: rows.length };
            }
            return rows[0] || null;
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const env = { LOGS_DB: mockDb };
    await payloadLogger.saveTransaction(env, {
      transactionId: 'd1-tx-1',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Test D1' }],
      },
      upstreamRequest: {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Test D1' }],
      },
      response: { id: 'msg_d1', content: [{ type: 'text', text: 'OK' }] },
      durationMs: 123,
      reqPath: '/v1/messages',
      method: 'POST',
      status: 200,
      isStream: false,
      account: 'sk-ant...9999',
      serverIndex: 0,
    });

    expect(rows).toHaveLength(1);
    const list = await payloadLogger.listLogs(env, 1, 50);
    expect(list.total).toBe(1);
    expect(list.logs[0].id).toBe('d1-tx-1');

    const d1Detail = await payloadLogger.getLogDetail(
      env,
      list.logs[0].date,
      list.logs[0].hour,
      list.logs[0].filename
    );
    expect(d1Detail).not.toBeNull();
    expect(d1Detail?.id).toBe('d1-tx-1');
    expect(d1Detail?.durationMs).toBe(123);
    expect((d1Detail as any)?.client_req).toBeUndefined();
    expect((d1Detail as any)?.claude_res).toBeUndefined();
    expect((d1Detail as any)?.r2Key).toBeUndefined();
    expect((d1Detail as any)?.path).toBeUndefined();
    expect((d1Detail as any)?.model).toBeUndefined();
  });

  it('aggregates hourly stats with models, durations, and node metrics', async () => {
    await payloadLogger.saveTransaction(undefined, {
      transactionId: 'tx-stats-1',
      originalModel: 'claude-sonnet-4-5-high',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: {
        model: 'claude-sonnet-4-5-high',
        messages: [{ role: 'user', content: 'Hi' }],
      },
      upstreamRequest: { model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Hi' }] },
      response: {
        id: 'msg_1',
        model: 'claude-sonnet-4-5',
        content: [{ type: 'text', text: 'Hello!' }],
      },
      durationMs: 350,
      reqPath: '/v1/messages',
      method: 'POST',
      status: 200,
      isStream: false,
      serverIndex: 0,
    });

    const stats = await (payloadLogger as any).getStats(undefined, 6, 'Asia/Shanghai');
    expect(stats.totalLogs).toBe(1);
    expect(stats.successCount).toBe(1);
    expect(stats.errorCount).toBe(0);
    expect(stats.avgDurationMs).toBe(350);
    expect(stats.bucketMinutes).toBe(30);
    expect(stats.timeSeries.length).toBe(12);

    const currentBucket = stats.timeSeries[stats.timeSeries.length - 1];
    expect(currentBucket.total).toBe(1);
    expect(currentBucket.success).toBe(1);
    expect(currentBucket.models['claude-sonnet-4-5']).toBe(1);
    expect(currentBucket.modelDurations?.['claude-sonnet-4-5']).toBe(350);
    expect(currentBucket.modelNodes?.['claude-sonnet-4-5']?.['node_0']?.requests).toBe(1);
    expect(currentBucket.modelNodes?.['claude-sonnet-4-5']?.['node_0']?.success).toBe(1);
  });

  it('stores lightweight metadata index in D1 and full payload in R2, supporting single-copy response and debounced cleanup', async () => {
    const d1Rows: any[] = [];
    const r2Storage = new Map<string, string>();
    const d1Statements: string[] = [];
    const r2DeleteCalledWith: string[] = [];

    const mockDb = {
      prepare: (sql: string) => {
        d1Statements.push(sql);
        let boundArgs: any[] = [];
        const stmt = {
          bind: (...args: any[]) => {
            boundArgs = args;
            return stmt;
          },
          run: async () => {
            if (sql.includes('INSERT INTO request_logs')) {
              d1Rows.push(boundArgs);
            }
            if (sql.includes('DELETE FROM request_logs')) {
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 1 } };
          },
          all: async () => {
            if (sql.includes('PRAGMA table_info')) {
              return { results: [{ name: 'id' }, { name: 'r2_key' }] };
            }
            if (sql.includes('SELECT * FROM request_logs')) {
              return { results: [] };
            }
            return { results: [] };
          },
          first: async () => {
            if (sql.includes('SELECT * FROM request_logs')) {
              if (d1Rows.length > 0) {
                const r = d1Rows[0];
                return {
                  id: r[0],
                  timestamp: r[1],
                  date: r[2],
                  hour: r[3],
                  filename: r[4],
                  r2_key: r[5],
                  protocol: r[6],
                  req_path: r[7],
                  method: r[8],
                  status: r[9],
                  duration_ms: r[10],
                  original_model: r[11],
                  target_model: r[12],
                  is_stream: r[13],
                  client_key_masked: r[14],
                  server_index: r[15],
                  server_name: r[16],
                  req_size: r[17],
                  res_size: r[18],
                  input_tokens: r[19],
                  output_tokens: r[20],
                  thoughts_tokens: r[21],
                  cached_tokens: r[22],
                  total_tokens: r[23],
                };
              }
            }
            return null;
          },
        };
        return stmt;
      },
      batch: async (stmts: any[]) => {
        for (const s of stmts) await s.run();
        return [];
      },
    } as unknown as D1Database;

    const mockR2 = {
      put: async (key: string, val: string) => {
        r2Storage.set(key, val);
      },
      get: async (key: string) => {
        const val = r2Storage.get(key);
        if (!val) return null;
        return {
          text: async () => val,
          json: async () => JSON.parse(val),
        };
      },
      list: async (opts?: { prefix?: string }) => {
        const keys = Array.from(r2Storage.keys()).filter((k) =>
          opts?.prefix ? k.startsWith(opts.prefix) : true
        );
        return {
          objects: keys.map((k) => ({ key: k })),
          truncated: false,
        };
      },
      delete: async (keys: string | string[]) => {
        const arr = Array.isArray(keys) ? keys : [keys];
        r2DeleteCalledWith.push(...arr);
        for (const k of arr) r2Storage.delete(k);
      },
    } as unknown as R2Bucket;

    const env = { DB: mockDb, STORAGE_BUCKET: mockR2 } as any;

    await payloadLogger.saveTransaction(env, {
      transactionId: 'r2-tx-1',
      protocol: 'claude',
      originalModel: 'claude-3-5-sonnet',
      targetModel: 'claude-sonnet-4-5',
      serverName: 's1',
      serverIndex: 0,
      clientRequest: { messages: [{ role: 'user', content: 'Hello R2' }] },
      upstreamRequest: {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello R2' }],
      },
      response: {
        id: 'msg_r2',
        content: [{ type: 'text', text: 'From R2' }],
        usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 30 },
      },
      status: 200,
      durationMs: 95,
      reqPath: '/v1/messages',
    });

    // 1. D1 INSERT has 24 columns and does NOT contain client_req / gem_req / gem_res / claude_res
    expect(d1Rows).toHaveLength(1);
    expect(d1Rows[0]).toHaveLength(24);
    expect(d1Rows[0].slice(19, 24)).toEqual([150, 45, null, 30, 195]);
    const insertSql = d1Statements.find((s) => s.includes('INSERT INTO request_logs'));
    expect(insertSql).toBeDefined();
    expect(insertSql).toContain('r2_key');
    expect(insertSql).toContain('target_model');
    expect(insertSql).toContain('input_tokens');
    expect(insertSql).toContain('output_tokens');
    expect(insertSql).toContain('thoughts_tokens');
    expect(insertSql).toContain('cached_tokens');
    expect(insertSql).toContain('total_tokens');
    expect(insertSql).not.toContain('client_req');
    expect(insertSql).not.toContain('claude_res');

    // 2. R2 put called once with logs/YYYY-MM-DD/HH/mmss_r2-tx-1.json and single-copy response
    expect(r2Storage.size).toBe(1);
    const [storedKey, storedVal] = Array.from(r2Storage.entries())[0];
    expect(storedKey).toMatch(/^logs\/\d{4}-\d{2}-\d{2}\/\d{2}\/\d{4}_r2-tx-1\.json$/);
    const parsedStored = JSON.parse(storedVal);
    expect(parsedStored.response).toBeDefined();
    expect(parsedStored.tokenUsage).toEqual({
      inputTokens: 150,
      outputTokens: 45,
      thoughtsTokens: null,
      cachedTokens: 30,
      totalTokens: 195,
    });
    expect(parsedStored.gem_res).toBeUndefined();
    expect(parsedStored.claude_res).toBeUndefined();
    expect(parsedStored.clientRequest).toBeDefined();
    expect(parsedStored.upstreamRequest).toBeDefined();

    // 3. getLogDetail reads from R2 and returns only canonical fields (no legacy/redundant fields)
    const parts = storedKey.split('/');
    const date = parts[1];
    const hour = parts[2];
    const filename = parts[3];
    const detail = await payloadLogger.getLogDetail(env, date, hour, filename);
    expect(detail).not.toBeNull();
    expect(detail?.tokenUsage).toEqual({
      inputTokens: 150,
      outputTokens: 45,
      thoughtsTokens: null,
      cachedTokens: 30,
      totalTokens: 195,
    });
    expect(detail?.response).toEqual({
      id: 'msg_r2',
      content: [{ type: 'text', text: 'From R2' }],
      usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 30 },
    });
    expect(detail?.clientRequest).toEqual({ messages: [{ role: 'user', content: 'Hello R2' }] });
    expect(detail?.upstreamRequest).toEqual({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'Hello R2' }],
    });
    expect(detail?.originalModel).toBe('claude-3-5-sonnet');
    expect(detail?.targetModel).toBe('claude-sonnet-4-5');
    expect(detail?.serverName).toBe('s1');
    expect((detail as any)?.claude_res).toBeUndefined();
    expect((detail as any)?.gem_res).toBeUndefined();
    expect((detail as any)?.client_req).toBeUndefined();
    expect((detail as any)?.gem_req).toBeUndefined();
    expect((detail as any)?.is_stream).toBeUndefined();
    expect((detail as any)?.server_index).toBeUndefined();
    expect((detail as any)?.duration).toBeUndefined();
    expect((detail as any)?.r2Key).toBeUndefined();
    expect((detail as any)?.path).toBeUndefined();
    expect((detail as any)?.model).toBeUndefined();

    // 4. cleanupExpiredLogs deletes expired R2 objects & D1 rows
    r2Storage.set('logs/2020-01-01/10/0000_old.json', '{}');
    await payloadLogger.cleanupExpiredLogs(env, 30);
    expect(r2DeleteCalledWith).toContain('logs/2020-01-01/10/0000_old.json');
    expect(r2Storage.has('logs/2020-01-01/10/0000_old.json')).toBe(false);
  });

  it('flushes collected SSE events immediately when AbortSignal fires or chunk reading times out', async () => {
    const encoder = new TextEncoder();
    const abortController = new AbortController();

    const stalledStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('data: {"type":"message_start","message":{"id":"msg_partial"}}\n\n')
        );
        // Intentionally never closes or enqueues more chunks
      },
    });

    setTimeout(() => abortController.abort(), 30);

    const events = await parseSseStreamToEvents(stalledStream, 2000, {
      signal: abortController.signal,
      chunkTimeoutMs: 5000,
    });

    expect(events).toHaveLength(1);
    expect((events[0] as Record<string, unknown>).type).toBe('message_start');

    const timeoutStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('data: {"type":"content_block_delta","delta":{"text":"chunk1"}}\n\n')
        );
      },
    });

    const timeoutEvents = await parseSseStreamToEvents(timeoutStream, 2000, {
      chunkTimeoutMs: 40,
    });
    expect(timeoutEvents).toHaveLength(1);
  });

  it('deduplicates concurrent D1 schema initialization and isolates D1 index write from R2 failures', async () => {
    let pragmaCalls = 0;
    const d1Rows: unknown[][] = [];

    const mockDb = {
      prepare: (sql: string) => {
        let boundArgs: unknown[] = [];
        const stmt = {
          bind: (...args: unknown[]) => {
            boundArgs = args;
            return stmt;
          },
          run: async () => {
            if (sql.includes('INSERT INTO request_logs')) {
              d1Rows.push(boundArgs);
            }
            return { meta: { changes: 1 } };
          },
          all: async () => {
            if (sql.includes('PRAGMA table_info')) {
              pragmaCalls += 1;
              await new Promise((r) => setTimeout(r, 20));
              return { results: [{ name: 'id' }, { name: 'r2_key' }] };
            }
            return { results: [] };
          },
          first: async () => null,
        };
        return stmt;
      },
      batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => {
        for (const s of stmts) await s.run();
        return [];
      },
    } as unknown as D1Database;

    const failingR2 = {
      put: async () => {
        throw new Error('R2 transient network error');
      },
      get: async () => null,
    } as unknown as R2Bucket;

    const env = { DB: mockDb, STORAGE_BUCKET: failingR2 };

    await Promise.all([
      payloadLogger.saveTransaction(env, {
        transactionId: 'concurrent-1',
        originalModel: 'gemini-flash-lite-latest',
        targetModel: 'gemini-flash-lite-latest',
        clientRequest: { contents: [] },
        response: { candidates: [] },
        status: 200,
        reqPath: '/v1beta/models/gemini-flash-lite-latest:generateContent',
      }),
      payloadLogger.saveTransaction(env, {
        transactionId: 'concurrent-2',
        originalModel: 'gemini-flash-lite-latest',
        targetModel: 'gemini-flash-lite-latest',
        clientRequest: { contents: [] },
        response: { candidates: [] },
        status: 200,
        reqPath: '/v1beta/models/gemini-flash-lite-latest:generateContent',
      }),
    ]);

    expect(pragmaCalls).toBe(1);
    expect(d1Rows).toHaveLength(2);
  });

  it('clamps out-of-range page numbers when total > 0 in memory and D1 modes', async () => {
    await payloadLogger.saveTransaction(undefined, {
      transactionId: 'tx-clamp-1',
      originalModel: 'claude-sonnet-4-5',
      status: 200,
    });

    // In-memory mode with page = 10 when total = 1
    const memResult = await payloadLogger.listLogs(undefined, 10, 50);
    expect(memResult.total).toBe(1);
    expect(memResult.page).toBe(1);
    expect(memResult.logs).toHaveLength(1);

    // Mock D1 mode with page = 5 when total = 2
    const mockDb = {
      prepare: (sql: string) => {
        let boundArgs: unknown[] = [];
        const stmt = {
          bind: (...args: unknown[]) => {
            boundArgs = args;
            return stmt;
          },
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => {
            if (sql.includes('PRAGMA table_info')) {
              return { results: [{ name: 'r2_key' }] };
            }
            if (sql.includes('GROUP BY date, hour')) {
              return { results: [{ date: '2026-10-31', hour: '16', count: 2 }] };
            }
            if (sql.includes('SELECT id, timestamp')) {
              return {
                results: [
                  {
                    id: 'd1-clamp-1',
                    date: '2026-10-31',
                    hour: '16',
                    filename: '0001_1.json',
                    status: 200,
                  },
                ],
              };
            }
            return { results: [] };
          },
          first: async () => {
            if (sql.includes('COUNT(*) as total')) {
              return { total: 2 };
            }
            return null;
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const d1Result = await payloadLogger.listLogs({ DB: mockDb } as any, 5, 50);
    expect(d1Result.total).toBe(2);
    expect(d1Result.page).toBe(1);
    expect(d1Result.logs).toHaveLength(1);
  });

  it('reuses cached Intl.DateTimeFormat instances and builds hourKey without repeated constructor calls', async () => {
    const RealDateTimeFormat = Intl.DateTimeFormat;
    const intlSpy = vi
      .spyOn(Intl, 'DateTimeFormat')
      .mockImplementation((...args: Parameters<typeof Intl.DateTimeFormat>) => {
        return Reflect.construct(RealDateTimeFormat, args);
      });
    intlSpy.mockClear();

    // Call getStats twice with 10 records in memoryStore
    for (let i = 0; i < 10; i++) {
      await payloadLogger.saveTransaction(undefined, {
        transactionId: `tx-perf-${i}`,
        originalModel: 'claude-sonnet-4-5',
        targetModel: 'claude-sonnet-4-5',
        status: 200,
        durationMs: 100,
        reqPath: '/v1/messages',
        timeZone: 'Asia/Shanghai',
      });
    }

    intlSpy.mockClear();
    await (payloadLogger as any).getStats(undefined, 6, 'Asia/Shanghai');

    // Should NOT instantiate Intl.DateTimeFormat for each of the 10 records
    // Only a minimal number of formatters for trailingHours generation should be instantiated once
    expect(intlSpy.mock.calls.length).toBeLessThanOrEqual(2);
    intlSpy.mockRestore();
  });

  it('aggregates stats using D1 SQL GROUP BY query when D1 is available', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-02T12:00:00+08:00'));
    try {
      let executedSql = '';
      const mockDb = {
        prepare: (sql: string) => {
          executedSql = sql;
          const stmt = {
            bind: () => stmt,
            run: async () => ({ meta: { changes: 0 } }),
            all: async () => ({
              results:
                sql.includes('request_logs') && !sql.includes('PRAGMA')
                  ? [
                      {
                        date: '2026-11-02',
                        hour: '10',
                        is_error: 0,
                        model: 'claude-sonnet-4-5',
                        server_index: 0,
                        req_count: 5,
                        duration_count: 5,
                        total_duration: 1500,
                      },
                      {
                        date: '2026-11-02',
                        hour: '10',
                        is_error: 1,
                        model: 'gemini-2.5-pro',
                        server_index: 1,
                        req_count: 2,
                        duration_count: 0,
                        total_duration: 0,
                      },
                    ]
                  : [],
            }),
          };
          return stmt;
        },
      } as unknown as D1Database;

      const env = { DB: mockDb };
      const stats = await payloadLogger.getStats(env, 24, 'Asia/Shanghai');

      expect(executedSql).toContain('GROUP BY');
      expect(stats.totalLogs).toBe(7);
      expect(stats.successCount).toBe(5);
      expect(stats.errorCount).toBe(2);
      expect(stats.sampleSize).toBe(5);
      expect(stats.avgDurationMs).toBe(300);
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates concurrent in-flight getStats requests and caches results for 3 seconds', async () => {
    let queryCount = 0;
    const mockDb = {
      prepare: (sql: string) => {
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 0 } }),
          all: async () => {
            if (
              sql.includes('request_logs') &&
              !sql.includes('PRAGMA') &&
              !sql.includes('CREATE') &&
              !sql.includes('DELETE')
            ) {
              queryCount++;
              await new Promise((r) => setTimeout(r, 20));
              return { results: [] };
            }
            return { results: [] };
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const env = { DB: mockDb };
    payloadLogger.clearStatsCache();

    // 1. Concurrent requests share the same promise
    const [res1, res2, res3] = await Promise.all([
      payloadLogger.getStats(env, 'today', 'Asia/Shanghai'),
      payloadLogger.getStats(env, 'today', 'Asia/Shanghai'),
      payloadLogger.getStats(env, 'today', 'Asia/Shanghai'),
    ]);

    expect(queryCount).toBe(1);
    expect(res1).toEqual(res2);
    expect(res2).toEqual(res3);

    // 2. Sequential call within 3 seconds uses memory cache
    await payloadLogger.getStats(env, 'today', 'Asia/Shanghai');
    expect(queryCount).toBe(1);

    // 3. Cache invalidated on clearLogs
    await payloadLogger.clearLogs(env);
    await payloadLogger.getStats(env, 'today', 'Asia/Shanghai');
    expect(queryCount).toBe(2);
  });

  it('computes dynamic sub-hour and hourly buckets for "today" based on PST (UTC-8) elapsed time and supports 48h hourly buckets', async () => {
    const { resolveDynamicBucketMinutes } = await import('../src/services/payloadLogger');
    expect(resolveDynamicBucketMinutes(10)).toBe(1);
    expect(resolveDynamicBucketMinutes(20)).toBe(1);
    expect(resolveDynamicBucketMinutes(21)).toBe(5);
    expect(resolveDynamicBucketMinutes(90)).toBe(5);
    expect(resolveDynamicBucketMinutes(91)).toBe(10);
    expect(resolveDynamicBucketMinutes(180)).toBe(10);
    expect(resolveDynamicBucketMinutes(181)).toBe(30);
    expect(resolveDynamicBucketMinutes(360)).toBe(30);
    expect(resolveDynamicBucketMinutes(361)).toBe(60);
    expect(resolveDynamicBucketMinutes(2880)).toBe(60);

    // Scenario A0: 08:12 UTC -> 00:12 PST (16:12 Beijing time) -> 1-min buckets (13 buckets)
    vi.setSystemTime(new Date('2026-11-06T08:12:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats0012 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats0012.bucketMinutes).toBe(1);
    expect(stats0012.timeSeries).toHaveLength(13);
    expect(stats0012.timeSeries[0].time).toBe('2026-11-06 16:00');
    expect(stats0012.timeSeries[12].time).toBe('2026-11-06 16:12');

    // Scenario A: 08:30 UTC -> 00:30 PST (16:30 Beijing time) -> 5-min buckets (7 buckets)
    vi.setSystemTime(new Date('2026-11-06T08:30:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats00 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats00.bucketMinutes).toBe(5);
    expect(stats00.timeSeries).toHaveLength(7);
    expect(stats00.timeSeries.map((p) => p.time)).toEqual([
      '2026-11-06 16:00',
      '2026-11-06 16:05',
      '2026-11-06 16:10',
      '2026-11-06 16:15',
      '2026-11-06 16:20',
      '2026-11-06 16:25',
      '2026-11-06 16:30',
    ]);

    // Scenario B: 10:15 UTC -> 02:15 PST (18:15 Beijing time) -> 10-min buckets (14 buckets)
    vi.setSystemTime(new Date('2026-11-06T10:15:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats02 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats02.bucketMinutes).toBe(10);
    expect(stats02.timeSeries).toHaveLength(14);
    expect(stats02.timeSeries[0].time).toBe('2026-11-06 16:00');
    expect(stats02.timeSeries[1].time).toBe('2026-11-06 16:10');
    expect(stats02.timeSeries[13].time).toBe('2026-11-06 18:10');

    // Scenario B2: 12:30 UTC -> 04:30 PST (20:30 Beijing time, 270m elapsed) -> 30-min buckets (10 buckets)
    vi.setSystemTime(new Date('2026-11-06T12:30:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats0430 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats0430.bucketMinutes).toBe(30);
    expect(stats0430.timeSeries).toHaveLength(10);
    expect(stats0430.timeSeries[0].time).toBe('2026-11-06 16:00');
    expect(stats0430.timeSeries[9].time).toBe('2026-11-06 20:30');

    // Scenario C: 07:45 UTC -> 23:45 PST (15:45 Beijing time) -> 1-hour buckets (24 buckets across midnight)
    vi.setSystemTime(new Date('2026-11-06T07:45:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats23 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats23.bucketMinutes).toBe(60);
    expect(stats23.timeSeries).toHaveLength(24);
    expect(stats23.timeSeries[0].time).toBe('2026-11-05 16:00');
    expect(stats23.timeSeries[23].time).toBe('2026-11-06 15:00');

    // Scenario D: 48h range remains strictly 1-hour granularity (48 buckets)
    const stats48 = await payloadLogger.getStats(undefined, 48, 'Asia/Shanghai');
    expect(stats48.bucketMinutes).toBe(60);
    expect(stats48.timeSeries).toHaveLength(48);

    vi.useRealTimers();
  });

  it('aggregates sub-hour D1 minute buckets accurately into dynamic 30m and 10m series', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-06T10:15:20.000Z')); // 18:15:20 Asia/Shanghai
    try {
      let executedSql = '';
      const mockDb = {
        prepare: (sql: string) => {
          executedSql = sql;
          const stmt = {
            bind: () => stmt,
            run: async () => ({ meta: { changes: 0 } }),
            all: async () => ({
              results:
                sql.includes('request_logs') && !sql.includes('PRAGMA')
                  ? [
                      {
                        minute_bucket: '2026-11-06T08:04', // 16:04 Asia/Shanghai -> 16:00 bucket
                        is_error: 0,
                        model: 'claude-sonnet-4-5',
                        server_index: 0,
                        req_count: 3,
                        duration_count: 3,
                        total_duration: 900,
                      },
                      {
                        minute_bucket: '2026-11-06T08:17', // 16:17 Asia/Shanghai -> 16:10 bucket (10m) or 16:00 bucket (30m)
                        is_error: 1,
                        model: 'gemini-2.5-pro',
                        server_index: 1,
                        req_count: 2,
                        duration_count: 0,
                        total_duration: 0,
                      },
                    ]
                  : [],
            }),
          };
          return stmt;
        },
      } as unknown as D1Database;

      const env = { DB: mockDb };
      payloadLogger.clearStatsCache();
      const todayStats = await payloadLogger.getStats(env, 'today', 'Asia/Shanghai');
      expect(executedSql).toContain('substr(timestamp, 1, 16)');
      expect(todayStats.bucketMinutes).toBe(10);
      expect(todayStats.totalLogs).toBe(5);
      expect(todayStats.timeSeries[0].total).toBe(3);
      expect(todayStats.timeSeries[1].total).toBe(2);
      expect(todayStats.timeSeries[1].error).toBe(2);

      payloadLogger.clearStatsCache();
      const sixHourStats = await payloadLogger.getStats(env, 6, 'Asia/Shanghai');
      expect(sixHourStats.bucketMinutes).toBe(30);
      expect(sixHourStats.timeSeries).toHaveLength(12);
      expect(sixHourStats.timeSeries[0].time).toBe('2026-11-06 12:30');
      expect(sixHourStats.timeSeries[11].time).toBe('2026-11-06 18:00');
      const bucket1600 = sixHourStats.timeSeries.find((p) => p.time === '2026-11-06 16:00');
      expect(bucket1600?.total).toBe(5);
      expect(bucket1600?.success).toBe(3);
      expect(bucket1600?.error).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('memoizes shared object subtrees in sanitizeData and skips regex replacement on benign strings', async () => {
    const sharedMessage = {
      role: 'user',
      content: [
        {
          type: 'text',
          text: ' Benign code block '.repeat(500),
        },
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(300) },
        },
      ],
    };

    const clientReq = {
      model: 'claude-3-5-sonnet',
      messages: [sharedMessage],
    };
    const upstreamReq = {
      model: 'claude-sonnet-4-5',
      messages: [sharedMessage],
    };

    const memo = new WeakMap<object, unknown>();
    const sClient = sanitizeData(clientReq, 0, memo);
    const sUpstream = sanitizeData(upstreamReq, 0, memo);

    // Shared message reference must return the exact same sanitized object instance from memo
    expect(sClient.messages[0]).toBe(sUpstream.messages[0]);
    expect(sClient.messages[0].content[1].source.data).toBe('[base64_data_omitted]');
    // Original object must remain untouched
    expect((sharedMessage.content[1] as any).source.data).toBe('A'.repeat(300));
  });

  it('registers AbortSignal listener once per stream and stops JSON.parse after reaching maxEvents', async () => {
    const encoder = new TextEncoder();
    const abortController = new AbortController();
    const addListenerSpy = vi.spyOn(abortController.signal, 'addEventListener');
    const parseSpy = vi.spyOn(JSON, 'parse');

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i++) {
          controller.enqueue(encoder.encode(`data: {"idx":${i}}\n\n`));
        }
        controller.close();
      },
    });

    parseSpy.mockClear();
    const events = await parseSseStreamToEvents(stream, 3, {
      signal: abortController.signal,
    });

    expect(events).toHaveLength(3);
    expect(addListenerSpy).toHaveBeenCalledTimes(1);
    expect(parseSpy).toHaveBeenCalledTimes(3);

    addListenerSpy.mockRestore();
    parseSpy.mockRestore();
  });

  it('scopes R2 cleanup to expired date prefixes via delimiter and reuses tree counts in listLogs', async () => {
    const listedPrefixes: Array<{ prefix?: string; delimiter?: string }> = [];
    const deletedKeys: string[] = [];

    const mockR2 = {
      list: async (opts?: { prefix?: string; delimiter?: string }) => {
        listedPrefixes.push({ prefix: opts?.prefix, delimiter: opts?.delimiter });
        if (opts?.delimiter === '/') {
          return {
            objects: [],
            delimitedPrefixes: ['logs/2020-01-01/', 'logs/2099-12-31/'],
            truncated: false,
          };
        }
        if (opts?.prefix === 'logs/2020-01-01/') {
          return {
            objects: [{ key: 'logs/2020-01-01/08/0001_old.json' }],
            truncated: false,
          };
        }
        return { objects: [], truncated: false };
      },
      delete: async (keys: string | string[]) => {
        const arr = Array.isArray(keys) ? keys : [keys];
        deletedKeys.push(...arr);
      },
    } as unknown as R2Bucket;

    const executedSql: string[] = [];
    const mockDb = {
      prepare: (sql: string) => {
        executedSql.push(sql);
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => {
            if (sql.includes('PRAGMA table_info')) {
              return { results: [{ name: 'r2_key' }] };
            }
            if (sql.includes('GROUP BY date, hour')) {
              return {
                results: [
                  { date: '2026-11-03', hour: '09', count: 3 },
                  { date: '2026-11-03', hour: '10', count: 4 },
                ],
              };
            }
            return { results: [] };
          },
          first: async () => ({ total: 4 }),
        };
        return stmt;
      },
    } as unknown as D1Database;

    const env = { DB: mockDb, STORAGE_BUCKET: mockR2 };

    // 1. cleanupExpiredLogs only lists expired date prefix and skips non-expired 'logs/2099-12-31/'
    await payloadLogger.cleanupExpiredLogs(env, 7, 'Asia/Shanghai');
    expect(listedPrefixes).toEqual([
      { prefix: 'logs/', delimiter: '/' },
      { prefix: 'logs/2020-01-01/', delimiter: undefined },
    ]);
    expect(deletedKeys).toEqual(['logs/2020-01-01/08/0001_old.json']);

    // 2. listLogs derives total/hourCount from tree without executing SELECT COUNT(*) as total
    executedSql.length = 0;
    const listRes = await payloadLogger.listLogs(env, 1, 50, '2026-11-03', 'all');
    expect(listRes.total).toBe(7);
    expect(listRes.hourCount).toBe(7);
    expect(executedSql.some((s) => s.includes('SELECT COUNT(*) as total'))).toBe(false);
  });

  it('does not trigger cleanupExpiredLogs during saveTransaction', async () => {
    const cleanupSpy = vi.spyOn(payloadLogger, 'cleanupExpiredLogs');

    await payloadLogger.saveTransaction(undefined, {
      transactionId: 'tx-no-inline-cleanup',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      status: 200,
      reqPath: '/v1/messages',
      retentionDays: 7,
      timeZone: 'Asia/Shanghai',
    });

    expect(cleanupSpy).not.toHaveBeenCalled();
    cleanupSpy.mockRestore();
  });

  it('preserves unmodified subtree references in sanitizeData (Copy-on-Write) and handles circular references safely', () => {
    const benignSubtree = {
      role: 'user',
      content: [{ type: 'text', text: 'Normal message without large media' }],
    };
    const root = {
      model: 'claude-sonnet-4-5',
      messages: [benignSubtree],
    };

    const sanitized = sanitizeData(root);
    expect(sanitized).toBe(root);
    expect(sanitized.messages[0]).toBe(benignSubtree);

    const circular: Record<string, unknown> = { a: 'short' };
    circular.self = circular;
    expect(() => sanitizeData(circular)).not.toThrow();
  });

  it('serializes clientRequest, upstreamRequest, and response at most once during saveTransaction with R2 bound', async () => {
    const r2Map = new Map<string, string>();
    const mockR2 = {
      put: async (k: string, v: string) => {
        r2Map.set(k, v);
      },
    } as unknown as R2Bucket;

    const sharedReq = {
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'Single stringify check' }],
    };

    const stringifySpy = vi.spyOn(JSON, 'stringify');
    stringifySpy.mockClear();

    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-single-stringify',
        protocol: 'claude',
        originalModel: 'claude-sonnet-4-5',
        targetModel: 'claude-sonnet-4-5',
        clientRequest: sharedReq,
        upstreamRequest: sharedReq,
        response: null,
        status: 200,
        reqPath: '/v1/messages',
      }
    );

    const sharedReqStringifyCount = stringifySpy.mock.calls.filter(
      (call) => call[0] === sharedReq
    ).length;
    expect(sharedReqStringifyCount).toBe(1);
    stringifySpy.mockRestore();

    const stored = JSON.parse(Array.from(r2Map.values())[0]);
    expect(stored.clientRequest).toEqual(sharedReq);
    expect(stored.upstreamRequest).toEqual(sharedReq);
    expect(stored.response).toBeNull();
    expect(stored.reqSize).toBeGreaterThan(0);
    expect(stored.resSize).toBe(0);
  });

  it('truncates message/content base64 media in saveTransaction without traversing tools or response events', async () => {
    let toolsVisited = 0;
    let responseVisited = 0;
    const rawBase64 = 'B'.repeat(300);

    const clientReq = {
      model: 'claude-sonnet-4-5',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: rawBase64 } },
          ],
        },
      ],
      tools: [
        {
          name: 'Bash',
          get input_schema() {
            toolsVisited++;
            return { type: 'object' };
          },
        },
      ],
    };

    const sseResponse = [
      {
        type: 'content_block_delta',
        get delta() {
          responseVisited++;
          return { type: 'text_delta', text: 'stream chunk' };
        },
      },
    ];

    // Reset counters before saveTransaction; JSON.stringify will read them once during serialization,
    // whereas recursive sanitization would have read them a second time before JSON.stringify.
    toolsVisited = 0;
    responseVisited = 0;

    await payloadLogger.saveTransaction(undefined, {
      transactionId: 'tx-lightweight-media',
      protocol: 'claude',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      clientRequest: clientReq,
      upstreamRequest: null,
      response: sseResponse,
      status: 200,
      isStream: true,
      reqPath: '/v1/messages',
    });

    // Only JSON.stringify reads tools and response once; no sanitization traversal touches them
    expect(toolsVisited).toBe(1);
    expect(responseVisited).toBe(1);

    const list = await payloadLogger.listLogs(undefined, 1, 50);
    const detail = await payloadLogger.getLogDetail(
      undefined,
      list.logs[0].date,
      list.logs[0].hour,
      list.logs[0].filename
    );
    expect((detail?.clientRequest as any).messages[0].content[0].source.data).toBe(
      '[base64_data_omitted]'
    );
    expect((clientReq.messages[0].content[0] as any).source.data).toBe(rawBase64);
  });

  it('reads multi-chunk SSE streams without allocating per-chunk timers and reuses upstreamRequestSerialized when no media is truncated', async () => {
    const encoder = new TextEncoder();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    setTimeoutSpy.mockClear();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 20; i++) {
          controller.enqueue(encoder.encode(`data: {"seq":${i}}\n\n`));
        }
        controller.close();
      },
    });

    const events = await parseSseStreamToEvents(stream, 2000, { chunkTimeoutMs: 5000 });
    expect(events).toHaveLength(20);
    // Only 1 timeout timer should be scheduled for the whole stream, not 20
    expect(setTimeoutSpy.mock.calls.length).toBeLessThanOrEqual(2);
    setTimeoutSpy.mockRestore();

    const r2Map = new Map<string, string>();
    const mockR2 = {
      put: async (k: string, v: string) => {
        r2Map.set(k, v);
      },
    } as unknown as R2Bucket;

    const reqObj = {
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'Pre-serialized test' }],
    };
    const preSerialized = JSON.stringify(reqObj);
    const stringifySpy = vi.spyOn(JSON, 'stringify');
    stringifySpy.mockClear();

    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-pre-serialized',
        protocol: 'claude',
        originalModel: 'claude-sonnet-4-5',
        targetModel: 'claude-sonnet-4-5',
        clientRequest: reqObj,
        upstreamRequest: reqObj,
        upstreamRequestSerialized: preSerialized,
        response: { ok: true },
        status: 200,
        reqPath: '/v1/messages',
      }
    );

    const reqObjStringifyCount = stringifySpy.mock.calls.filter(
      (call) => call[0] === reqObj
    ).length;
    expect(reqObjStringifyCount).toBe(0);
    stringifySpy.mockRestore();

    // When upstreamRequest contains base64 media > 256B, upstreamRequestSerialized must NOT bypass truncation
    const mediaReqObj = {
      model: 'claude-sonnet-4-5',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: 'Z'.repeat(300) },
            },
          ],
        },
      ],
    };
    const rawMediaSerialized = JSON.stringify(mediaReqObj);
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-media-truncated',
        protocol: 'claude',
        originalModel: 'claude-sonnet-4-5',
        targetModel: 'claude-sonnet-4-5',
        clientRequest: mediaReqObj,
        upstreamRequest: mediaReqObj,
        upstreamRequestSerialized: rawMediaSerialized,
        response: { ok: true },
        status: 200,
        reqPath: '/v1/messages',
      }
    );

    const mediaEntry = Array.from(r2Map.entries()).find(([k]) =>
      k.includes('tx-media-truncated')
    )?.[1];
    expect(mediaEntry).toBeDefined();
    const parsedMediaEntry = JSON.parse(mediaEntry!);
    expect(parsedMediaEntry.upstreamRequest.messages[0].content[0].source.data).toBe(
      '[base64_data_omitted]'
    );
  });

  it('writes clientRequestSerialized and upstreamRequestSerialized directly to R2 without JSON.parse or JSON.stringify', async () => {
    const r2Map = new Map<string, string>();
    const mockR2 = {
      put: async (k: string, v: string) => {
        r2Map.set(k, v);
      },
    } as unknown as R2Bucket;

    const rawClientJson =
      '{"model":"claude-3-5-sonnet","messages":[{"role":"user","content":"hi"}]}';
    const rawUpstreamJson =
      '{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"hi"}]}';
    const rawResJson = '{"id":"msg_1","content":[{"type":"text","text":"hello"}]}';

    const parseSpy = vi.spyOn(JSON, 'parse');
    parseSpy.mockClear();

    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-raw-passthrough',
        protocol: 'claude',
        originalModel: 'claude-3-5-sonnet',
        targetModel: 'claude-sonnet-4-5',
        clientRequest: null,
        clientRequestSerialized: rawClientJson,
        upstreamRequest: null,
        upstreamRequestSerialized: rawUpstreamJson,
        responseSerialized: rawResJson,
        status: 200,
        isStream: false,
        reqPath: '/v1/messages',
      }
    );

    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();

    const saved = Array.from(r2Map.values())[0];
    expect(saved).toBeDefined();
    const parsedR2 = JSON.parse(saved);
    expect(parsedR2.clientRequest.model).toBe('claude-3-5-sonnet');
    expect(parsedR2.upstreamRequest.model).toBe('claude-sonnet-4-5');
    expect(parsedR2.reqSize).toBe(rawClientJson.length);
    expect(parsedR2.resSize).toBe(rawResJson.length);
  });

  it('scans top-level model and stream in O(1) without traversing large messages array when tail has max_tokens/thinking or omits stream', async () => {
    const { inspectClaudeRawJsonBody } = await import('../src/utils/requestHelper');

    const hugeText = 'x'.repeat(200_000);
    const rawWithTailObjects = `{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"${hugeText}"}],"max_tokens":32000,"thinking":{"type":"enabled","budget_tokens":16000},"stream":true}`;

    const charCodeSpy = vi.spyOn(String.prototype, 'charCodeAt');
    charCodeSpy.mockClear();

    const res1 = inspectClaudeRawJsonBody(rawWithTailObjects);
    expect(res1.validJson).toBe(true);
    expect(res1.model).toBe('claude-sonnet-4-5');
    expect(res1.isStream).toBe(true);
    // Must NOT scan the 200,000-char message body
    expect(charCodeSpy.mock.calls.length).toBeLessThan(1000);

    charCodeSpy.mockClear();
    const rawWithoutStream = `{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"${hugeText}"}],"max_tokens":8192}`;
    const res2 = inspectClaudeRawJsonBody(rawWithoutStream);
    expect(res2.validJson).toBe(true);
    expect(res2.model).toBe('claude-sonnet-4-5');
    expect(res2.isStream).toBe(false);
    expect(charCodeSpy.mock.calls.length).toBeLessThan(1000);

    charCodeSpy.mockRestore();
  });

  it('skips D1 schema PRAGMA on subsequent D1Database wrapper instances in the same isolate', async () => {
    let pragmaCount = 0;
    const createMockDbWrapper = () =>
      ({
        prepare: (sql: string) => ({
          all: async () => {
            if (sql.includes('PRAGMA')) pragmaCount++;
            return { results: [{ name: 'id' }, { name: 'r2_key' }] };
          },
          bind: () => ({ run: async () => ({}) }),
          run: async () => ({}),
        }),
        batch: async () => [],
      }) as unknown as D1Database;

    payloadLogger.resetMemoryStore();
    await payloadLogger.saveTransaction({ DB: createMockDbWrapper() }, { status: 200 });
    await payloadLogger.saveTransaction({ DB: createMockDbWrapper() }, { status: 200 });
    expect(pragmaCount).toBe(1);
  });

  it('validates JSON fragments without JSON.parse, prevents R2 JSON corruption, omits media in generateContentRequest and passthrough, and applies hint-gated credential redaction', async () => {
    const parseSpy = vi.spyOn(JSON, 'parse');
    parseSpy.mockClear();

    expect(
      isValidJsonStructureNoParse('{"a":1,"b":[true,false,null,-2.5e+1],"c":"x\\n\\u0020"}')
    ).toBe(true);
    expect(isValidJsonStructureNoParse('[{"k":"v"}]')).toBe(true);
    expect(isValidJsonStructureNoParse('{"a":1,}')).toBe(false);
    expect(isValidJsonStructureNoParse('{"a":"unclosed')).toBe(false);
    expect(isValidJsonStructureNoParse('{"a":"raw\nnewline"}')).toBe(false);
    expect(isValidJsonStructureNoParse('{"a":1} trailing')).toBe(false);
    expect(isValidJsonStructureNoParse('<html>502</html>')).toBe(false);
    expect(parseSpy).not.toHaveBeenCalled();

    const encoder = new TextEncoder();
    const malformedSseStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {broken}\n\ndata: {"ok":true}\n\n'));
        controller.close();
      },
    });
    const collected = await collectSseStreamJsonPayload(malformedSseStream, 2000);
    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();
    expect(JSON.parse(collected)).toEqual([{ raw: '{broken}' }, { ok: true }]);

    const r2Map = new Map<string, string>();
    const mockR2 = {
      put: async (k: string, v: string) => {
        r2Map.set(k, v);
      },
    } as unknown as R2Bucket;

    // 1. Non-JSON HTML response & broken small request never corrupt R2 JSON
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-corrupt-guard',
        clientRequest: null,
        clientRequestSerialized: '{"a":1,}',
        responseSerialized: '<html>502 Bad Gateway</html>',
        status: 502,
      }
    );
    const guardR2 = JSON.parse(
      Array.from(r2Map.entries()).find(([k]) => k.includes('tx-corrupt-guard'))![1]
    );
    expect(guardR2.clientRequest).toEqual({ raw: '{"a":1,}' });
    expect(guardR2.response).toEqual({ raw: '<html>502 Bad Gateway</html>' });

    // 2. generateContentRequest.contents and passthrough clientRequestSerialized omit >256B base64
    const gcrOmitted = omitRequestMediaBase64({
      generateContentRequest: {
        model: 'models/gemini-2.5-pro',
        contents: [
          {
            role: 'user',
            parts: [{ inlineData: { mimeType: 'image/png', data: 'M'.repeat(300) } }],
          },
        ],
      },
    }) as {
      generateContentRequest: {
        contents: Array<{ parts: Array<{ inlineData: { data: string } }> }>;
      };
    };
    expect(gcrOmitted.generateContentRequest.contents[0].parts[0].inlineData.data).toBe(
      '[base64_data_omitted]'
    );

    const rawPassWithMedia = JSON.stringify({
      model: 'claude-3-5-sonnet',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: 'P'.repeat(300) },
            },
          ],
        },
      ],
    });
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-pass-media',
        clientRequest: null,
        clientRequestSerialized: rawPassWithMedia,
        status: 200,
      }
    );
    const passMediaR2 = JSON.parse(
      Array.from(r2Map.entries()).find(([k]) => k.includes('tx-pass-media'))![1]
    );
    expect(passMediaR2.clientRequest.messages[0].content[0].source.data).toBe(
      '[base64_data_omitted]'
    );

    // 3. Hint-gated credential redaction works on passthrough & ignores benign {"key":"Enter"}
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-secret-hint',
        clientRequest: null,
        clientRequestSerialized:
          '{"model":"claude-3-5-sonnet","messages":[{"role":"user","content":"https://x.com?key=AIzaSecret12345 Bearer tok_12345"}],"api_key":"sk-ant-1234567890"}',
        status: 200,
      }
    );
    const secretR2 = JSON.parse(
      Array.from(r2Map.entries()).find(([k]) => k.includes('tx-secret-hint'))![1]
    );
    expect(secretR2.clientRequest.messages[0].content).toBe('https://x.com?key=*** Bearer ***');
    expect(secretR2.clientRequest.api_key).toBe('sk-ant...7890');

    const benignParseSpy = vi.spyOn(JSON, 'parse');
    benignParseSpy.mockClear();
    await payloadLogger.saveTransaction(
      { STORAGE_BUCKET: mockR2 },
      {
        transactionId: 'tx-benign-key',
        clientRequest: null,
        clientRequestSerialized:
          '{"model":"claude-3-5-sonnet","messages":[{"role":"user","content":"{\\"key\\":\\"Enter\\"}"}]}',
        status: 200,
      }
    );
    expect(benignParseSpy).not.toHaveBeenCalled();
    benignParseSpy.mockRestore();
  });

  it('non-destructively migrates legacy 19-column R2-era LocalD1Database and preserves historical rows alongside tokenUsage', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00.000Z'), toFake: ['Date'] });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-hub-d1-mig-'));
    const sqlitePath = path.join(tmpDir, 'test.sqlite');
    const localDb = new LocalD1Database(sqlitePath);

    try {
      await localDb
        .prepare(
          "CREATE TABLE request_logs (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, date TEXT NOT NULL, hour TEXT NOT NULL, filename TEXT NOT NULL, r2_key TEXT NOT NULL, protocol TEXT NOT NULL DEFAULT 'claude', req_path TEXT, method TEXT NOT NULL DEFAULT 'POST', status INTEGER NOT NULL, duration_ms INTEGER, original_model TEXT, target_model TEXT, is_stream INTEGER NOT NULL DEFAULT 0, client_key_masked TEXT, server_index INTEGER, server_name TEXT, req_size INTEGER DEFAULT 0, res_size INTEGER DEFAULT 0)"
        )
        .run();

      await localDb
        .prepare(
          'INSERT INTO request_logs (id, timestamp, date, hour, filename, r2_key, protocol, req_path, method, status, duration_ms, original_model, target_model, is_stream, client_key_masked, server_index, server_name, req_size, res_size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          'legacy-1',
          '2026-12-24T10:00:00.000Z',
          '2026-12-24',
          '10',
          '0000_legacy-1.json',
          'logs/2026-12-24/10/0000_legacy-1.json',
          'claude',
          '/v1/messages',
          'POST',
          200,
          120,
          'claude-3-5-sonnet',
          'gemini-2.5-pro',
          0,
          null,
          0,
          's1',
          50,
          100
        )
        .run();

      const d1 = localDb.asD1Database();
      const env = { DB: d1 } as any;

      await payloadLogger.saveTransaction(env, {
        transactionId: 'new-1',
        protocol: 'gemini',
        reqPath: '/v1beta/models/gemini-2.5-pro:generateContent',
        status: 200,
        tokenUsage: {
          inputTokens: 500,
          outputTokens: 120,
          thoughtsTokens: 80,
          cachedTokens: 200,
          totalTokens: 700,
        },
        timeZone: 'UTC',
      });

      const listRes = await payloadLogger.listLogs(env, 1, 10, '2026-12-24', 'all');
      expect(listRes.total).toBe(2);

      const legacyRow = listRes.logs.find((l) => l.id === 'legacy-1');
      const newRow = listRes.logs.find((l) => l.id === 'new-1');

      expect(legacyRow).toBeDefined();
      expect(legacyRow?.inputTokens).toBeNull();
      expect(legacyRow?.outputTokens).toBeNull();
      expect(legacyRow?.thoughtsTokens).toBeNull();
      expect(legacyRow?.cachedTokens).toBeNull();
      expect(legacyRow?.totalTokens).toBeNull();

      expect(newRow).toBeDefined();
      expect(newRow?.inputTokens).toBe(500);
      expect(newRow?.outputTokens).toBe(120);
      expect(newRow?.thoughtsTokens).toBe(80);
      expect(newRow?.cachedTokens).toBe(200);
      expect(newRow?.totalTokens).toBe(700);

      const newDetail = await payloadLogger.getLogDetail(
        env,
        newRow!.date,
        newRow!.hour,
        newRow!.filename
      );
      expect(newDetail?.tokenUsage).toEqual({
        inputTokens: 500,
        outputTokens: 120,
        thoughtsTokens: 80,
        cachedTokens: 200,
        totalTokens: 700,
      });

      const legacyDetail = await payloadLogger.getLogDetail(
        env,
        '2026-12-24',
        '10',
        '0000_legacy-1.json'
      );
      expect(legacyDetail?.tokenUsage).toBeNull();

      // Explicit tokenUsage: null overrides response extraction
      await payloadLogger.saveTransaction(env, {
        transactionId: 'override-null-1',
        status: 200,
        response: { usage: { input_tokens: 99, output_tokens: 1 } },
        tokenUsage: null,
        timeZone: 'UTC',
      });
      const afterOverride = await payloadLogger.listLogs(env, 1, 10, undefined, 'all');
      const overrideRow = afterOverride.logs.find((l) => l.id === 'override-null-1');
      expect(overrideRow?.inputTokens).toBeNull();
      expect(overrideRow?.totalTokens).toBeNull();

      // memoryStore fallback (no DB, no STORAGE_BUCKET)
      payloadLogger.resetMemoryStore();
      await payloadLogger.saveTransaction(undefined, {
        transactionId: 'mem-1',
        status: 200,
        tokenUsage: {
          inputTokens: 10,
          outputTokens: 20,
          thoughtsTokens: null,
          cachedTokens: 5,
          totalTokens: 35,
        },
      });
      const memList = await payloadLogger.listLogs(undefined, 1, 10);
      expect(memList.logs[0].inputTokens).toBe(10);
      expect(memList.logs[0].outputTokens).toBe(20);
      expect(memList.logs[0].cachedTokens).toBe(5);
      expect(memList.logs[0].totalTokens).toBe(35);
      const memDetail = await payloadLogger.getLogDetail(
        undefined,
        memList.logs[0].date,
        memList.logs[0].hour,
        memList.logs[0].filename
      );
      expect(memDetail?.tokenUsage).toEqual({
        inputTokens: 10,
        outputTokens: 20,
        thoughtsTokens: null,
        cachedTokens: 5,
        totalTokens: 35,
      });
    } finally {
      vi.useRealTimers();
      localDb.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('aggregates token totals and per-model breakdowns in minute-bucket D1 SQL, hour-bucket D1 SQL, and memoryStore while excluding error rows', async () => {
    vi.useFakeTimers();
    try {
      // 1. Minute-bucket D1 SQL (range = 'today' -> 10m buckets at 2026-11-06T10:15:20.000Z)
      vi.setSystemTime(new Date('2026-11-06T10:15:20.000Z'));
      let minuteSql = '';
      const minuteDb = {
        prepare: (sql: string) => {
          minuteSql = sql;
          const stmt = {
            bind: () => stmt,
            run: async () => ({ meta: { changes: 0 } }),
            all: async () => ({
              results:
                sql.includes('request_logs') && !sql.includes('PRAGMA')
                  ? [
                      {
                        minute_bucket: '2026-11-06T08:04',
                        is_error: 0,
                        model: 'claude-sonnet-4-5',
                        server_index: 0,
                        req_count: 2,
                        duration_count: 2,
                        total_duration: 600,
                        sum_input_tokens: 1000,
                        sum_output_tokens: 250,
                        sum_thoughts_tokens: 50,
                        sum_cached_tokens: 400,
                        sum_total_tokens: 1300,
                      },
                      {
                        minute_bucket: '2026-11-06T08:04',
                        is_error: 1,
                        model: 'gemini-2.5-pro',
                        server_index: 1,
                        req_count: 1,
                        duration_count: 0,
                        total_duration: 0,
                        sum_input_tokens: 999,
                        sum_output_tokens: 0,
                        sum_thoughts_tokens: 0,
                        sum_cached_tokens: 0,
                        sum_total_tokens: 999,
                      },
                    ]
                  : [],
            }),
          };
          return stmt;
        },
      } as unknown as D1Database;

      payloadLogger.clearStatsCache();
      const minuteStats = await payloadLogger.getStats({ DB: minuteDb }, 'today', 'Asia/Shanghai');
      expect(minuteSql).toContain('GROUP BY');
      expect(minuteSql).toContain('COALESCE(SUM(input_tokens), 0) as sum_input_tokens');
      expect(minuteSql).toContain('COALESCE(SUM(output_tokens), 0) as sum_output_tokens');
      expect(minuteSql).toContain('COALESCE(SUM(thoughts_tokens), 0) as sum_thoughts_tokens');
      expect(minuteSql).toContain('COALESCE(SUM(cached_tokens), 0) as sum_cached_tokens');
      expect(minuteSql).toContain('COALESCE(SUM(total_tokens), 0) as sum_total_tokens');
      expect(minuteStats.tokenUsage).toEqual({
        inputTokens: 1000,
        outputTokens: 250,
        thoughtsTokens: 50,
        cachedTokens: 400,
        totalTokens: 1300,
      });
      expect(minuteStats.timeSeries[0].totalTokens).toBe(1300);
      expect(minuteStats.timeSeries[0].tokens).toEqual({
        inputTokens: 1000,
        outputTokens: 250,
        thoughtsTokens: 50,
        cachedTokens: 400,
        totalTokens: 1300,
      });
      expect(minuteStats.timeSeries[0].modelTokens).toEqual({
        'claude-sonnet-4-5': {
          inputTokens: 1000,
          outputTokens: 250,
          thoughtsTokens: 50,
          cachedTokens: 400,
          totalTokens: 1300,
        },
      });
      expect(minuteStats.timeSeries[0].modelTokens?.['gemini-2.5-pro']).toBeUndefined();
      expect(minuteStats.timeSeries[1].totalTokens).toBe(0);
      expect(minuteStats.timeSeries[1].tokens).toBeUndefined();
      expect(minuteStats.timeSeries[1].modelTokens).toBeUndefined();

      // 2. Hour-bucket D1 SQL (range = 24) including legacy row without sum_* columns
      vi.setSystemTime(new Date('2026-11-02T12:00:00+08:00'));
      let hourSql = '';
      const hourDb = {
        prepare: (sql: string) => {
          hourSql = sql;
          const stmt = {
            bind: () => stmt,
            run: async () => ({ meta: { changes: 0 } }),
            all: async () => ({
              results:
                sql.includes('request_logs') && !sql.includes('PRAGMA')
                  ? [
                      {
                        date: '2026-11-02',
                        hour: '10',
                        is_error: 0,
                        model: 'claude-sonnet-4-5',
                        server_index: 0,
                        req_count: 3,
                        duration_count: 3,
                        total_duration: 900,
                        sum_input_tokens: 500,
                        sum_output_tokens: 150,
                        sum_thoughts_tokens: 0,
                        sum_cached_tokens: 100,
                        sum_total_tokens: 650,
                      },
                      {
                        date: '2026-11-02',
                        hour: '10',
                        is_error: 0,
                        model: 'gemini-2.5-pro-high',
                        server_index: 1,
                        req_count: 2,
                        duration_count: 2,
                        total_duration: 800,
                        sum_input_tokens: 800,
                        sum_output_tokens: 200,
                        sum_thoughts_tokens: 300,
                        sum_cached_tokens: 50,
                        sum_total_tokens: 1300,
                      },
                      {
                        date: '2026-11-02',
                        hour: '10',
                        is_error: 0,
                        model: 'legacy-model',
                        server_index: 0,
                        req_count: 1,
                        duration_count: 1,
                        total_duration: 200,
                      },
                    ]
                  : [],
            }),
          };
          return stmt;
        },
      } as unknown as D1Database;

      payloadLogger.clearStatsCache();
      const hourStats = await payloadLogger.getStats({ DB: hourDb }, 24, 'Asia/Shanghai');
      expect(hourSql).toContain('COALESCE(SUM(input_tokens), 0) as sum_input_tokens');
      expect(hourSql).toContain('COALESCE(SUM(output_tokens), 0) as sum_output_tokens');
      expect(hourSql).toContain('COALESCE(SUM(thoughts_tokens), 0) as sum_thoughts_tokens');
      expect(hourSql).toContain('COALESCE(SUM(cached_tokens), 0) as sum_cached_tokens');
      expect(hourSql).toContain('COALESCE(SUM(total_tokens), 0) as sum_total_tokens');
      expect(hourStats.tokenUsage).toEqual({
        inputTokens: 1300,
        outputTokens: 350,
        thoughtsTokens: 300,
        cachedTokens: 150,
        totalTokens: 1950,
      });
      const hourBucket = hourStats.timeSeries.find((p) => p.time === '2026-11-02 10:00');
      expect(hourBucket?.totalTokens).toBe(1950);
      expect(hourBucket?.modelTokens).toEqual({
        'claude-sonnet-4-5': {
          inputTokens: 500,
          outputTokens: 150,
          thoughtsTokens: 0,
          cachedTokens: 100,
          totalTokens: 650,
        },
        'gemini-2.5-pro-high': {
          inputTokens: 800,
          outputTokens: 200,
          thoughtsTokens: 300,
          cachedTokens: 50,
          totalTokens: 1300,
        },
      });

      // 3. memoryStore fallback (minute-bucket range=6 & hour-bucket range=24)
      payloadLogger.resetMemoryStore();
      await payloadLogger.saveTransaction(undefined, {
        transactionId: 'mem-tok-ok',
        originalModel: 'gemini-2.5-pro',
        targetModel: 'gemini-2.5-pro',
        status: 200,
        durationMs: 120,
        tokenUsage: {
          inputTokens: 200,
          outputTokens: 80,
          thoughtsTokens: 20,
          cachedTokens: 50,
          totalTokens: 300,
        },
      });
      await payloadLogger.saveTransaction(undefined, {
        transactionId: 'mem-tok-err',
        originalModel: 'claude-sonnet-4-5',
        targetModel: 'claude-sonnet-4-5',
        status: 500,
        durationMs: 50,
        tokenUsage: {
          inputTokens: 900,
          outputTokens: 0,
          thoughtsTokens: 0,
          cachedTokens: 0,
          totalTokens: 900,
        },
      });

      payloadLogger.clearStatsCache();
      const memMinStats = await payloadLogger.getStats(undefined, 6, 'Asia/Shanghai');
      expect(memMinStats.tokenUsage).toEqual({
        inputTokens: 200,
        outputTokens: 80,
        thoughtsTokens: 20,
        cachedTokens: 50,
        totalTokens: 300,
      });

      payloadLogger.clearStatsCache();
      const memHourStats = await payloadLogger.getStats(undefined, 24, 'Asia/Shanghai');
      expect(memHourStats.tokenUsage).toEqual({
        inputTokens: 200,
        outputTokens: 80,
        thoughtsTokens: 20,
        cachedTokens: 50,
        totalTokens: 300,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
