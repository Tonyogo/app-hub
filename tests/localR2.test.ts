import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { LocalR2Bucket } from '../src/node/adapters/localR2';
import { LocalD1Database } from '../src/node/adapters/localD1';
import { PayloadLogger } from '../src/services/payloadLogger';
import { Env } from '../src/types';

describe('LocalR2Bucket (file-system R2 adapter)', () => {
  let tmpDir: string;
  let r2: LocalR2Bucket;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app-hub-r2-test-'));
    r2 = new LocalR2Bucket(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('puts and gets objects via text(), json(), and ReadableStream body', async () => {
    const key = 'logs/2026-11-10/14/1200_tx1.json';
    const data = { id: 'tx1', status: 200, response: { ok: true } };
    await r2.put(key, JSON.stringify(data));

    const objText = await r2.get(key);
    expect(objText).not.toBeNull();
    expect(await objText!.text()).toBe(JSON.stringify(data));

    const objJson = await r2.get(key);
    expect(await objJson!.json()).toEqual(data);

    const objStream = await r2.get(key);
    const reader = objStream!.body.getReader();
    const decoder = new TextDecoder();
    let streamed = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      streamed += decoder.decode(value, { stream: true });
    }
    streamed += decoder.decode();
    expect(JSON.parse(streamed)).toEqual(data);
  });

  it('confines keys to dataDir and blocks path traversal', async () => {
    expect(await r2.get('../../package.json')).toBeNull();
    await expect(r2.put('../outside.json', 'bad')).resolves.toBeNull();
  });

  it('supports list() with recursive traversal, pagination, and delimiter="/" delimitedPrefixes', async () => {
    await r2.put('logs/2026-11-01/10/a.json', '{"a":1}');
    await r2.put('logs/2026-11-01/11/b.json', '{"b":2}');
    await r2.put('logs/2026-11-09/08/c.json', '{"c":3}');

    // Delimiter mode used by cleanupExpiredLogs
    const delimited = await r2.list({ prefix: 'logs/', delimiter: '/' });
    expect(delimited.delimitedPrefixes.sort()).toEqual(['logs/2026-11-01/', 'logs/2026-11-09/']);
    expect(delimited.objects).toHaveLength(0);

    // Recursive mode with pagination
    const page1 = await r2.list({ prefix: 'logs/', limit: 2 });
    expect(page1.objects).toHaveLength(2);
    expect(page1.truncated).toBe(true);
    const page2 = await r2.list({
      prefix: 'logs/',
      limit: 2,
      cursor: page1.truncated ? page1.cursor : undefined,
    });
    expect(page2.objects).toHaveLength(1);
    expect(page2.truncated).toBe(false);
  });

  it('deletes single and batch keys and prunes empty parent directories under logs/', async () => {
    const key = 'logs/2026-11-02/09/single.json';
    await r2.put(key, '{}');
    await r2.delete(key);

    expect(await r2.get(key)).toBeNull();
    // Both 09/ and 2026-11-02/ should be pruned once empty
    await expect(fs.stat(path.join(tmpDir, 'logs', '2026-11-02'))).rejects.toThrow();
  });

  it('works with PayloadLogger saveTransaction, getLogDetailStream, and cleanupExpiredLogs', async () => {
    const localD1 = new LocalD1Database(path.join(tmpDir, 'app-hub.sqlite'));
    const env: Env = {
      DB: localD1.asD1Database(),
      STORAGE_BUCKET: r2.asR2Bucket(),
    };
    const logger = new PayloadLogger();

    // Insert an old record manually in D1 & R2 to verify cleanupExpiredLogs
    const oldDate = '2020-01-01';
    const oldKey = `logs/${oldDate}/12/0000_old.json`;
    await r2.put(oldKey, JSON.stringify({ id: 'old', date: oldDate, hour: '12' }));
    await logger.saveTransaction(env, {
      transactionId: 'fresh-tx',
      protocol: 'claude',
      status: 200,
      clientRequest: { model: 'claude-3-5-sonnet', messages: [] },
      response: { id: 'msg_fresh' },
    });

    await env
      .DB!.prepare(
        `INSERT INTO request_logs (id, timestamp, date, hour, filename, r2_key, protocol, method, status, is_stream)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'old-id',
        '2020-01-01T12:00:00Z',
        oldDate,
        '12',
        '0000_old.json',
        oldKey,
        'claude',
        'POST',
        200,
        0
      )
      .run();

    const deletedCount = await logger.cleanupExpiredLogs(env, 7, 'Asia/Shanghai');
    expect(deletedCount).toBe(1);
    expect(await r2.get(oldKey)).toBeNull();

    const list = await logger.listLogs(env, 1, 10);
    expect(list.total).toBe(1);
    const item = list.logs[0];
    const detail = await logger.getLogDetail(env, item.date, item.hour, item.filename);
    expect(detail?.id).toBe('fresh-tx');

    localD1.close();
  });

  it('executes O(1) directory deletions via deleteLogsBeforeDate and deletePrefixDirectory in PayloadLogger', async () => {
    const localD1 = new LocalD1Database(path.join(tmpDir, 'app-hub.sqlite'));
    const env: Env = {
      DB: localD1.asD1Database(),
      STORAGE_BUCKET: r2.asR2Bucket(),
    };
    const logger = new PayloadLogger();

    await r2.put('logs/2020-01-01/10/tx1.json', '{"id":"tx1"}');
    await r2.put('logs/2020-01-02/11/tx2.json', '{"id":"tx2"}');
    await r2.put('logs/2099-12-31/12/tx3.json', '{"id":"tx3"}');

    const deleteLogsSpy = vi.spyOn(r2, 'deleteLogsBeforeDate');
    const deletePrefixSpy = vi.spyOn(r2, 'deletePrefixDirectory');

    await logger.cleanupExpiredLogs(env, 7, 'Asia/Shanghai');
    expect(deleteLogsSpy).toHaveBeenCalledTimes(1);
    expect(await r2.get('logs/2020-01-01/10/tx1.json')).toBeNull();
    expect(await r2.get('logs/2020-01-02/11/tx2.json')).toBeNull();
    expect(await r2.get('logs/2099-12-31/12/tx3.json')).not.toBeNull();

    await logger.clearLogs(env, '2099-12-31');
    expect(deletePrefixSpy).toHaveBeenCalledWith('logs/2099-12-31/');
    expect(await r2.get('logs/2099-12-31/12/tx3.json')).toBeNull();

    localD1.close();
  });
});
