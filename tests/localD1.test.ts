import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { LocalD1Database } from '../src/node/adapters/localD1';
import { PayloadLogger } from '../src/services/payloadLogger';
import { Env } from '../src/types';

describe('LocalD1Database (better-sqlite3 adapter)', () => {
  let tmpDir: string;
  let dbPath: string;
  let localD1: LocalD1Database;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app-hub-d1-test-'));
    dbPath = path.join(tmpDir, 'app-hub.sqlite');
    localD1 = new LocalD1Database(dbPath);
  });

  afterEach(async () => {
    localD1.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('enables WAL journal mode upon initialization', async () => {
    const db = localD1.asD1Database();
    const mode = await db.prepare('PRAGMA journal_mode').first<string>('journal_mode');
    expect(mode?.toLowerCase()).toBe('wal');
  });

  it('supports prepare, bind (including undefined and boolean normalization), run, all, and first', async () => {
    const db = localD1.asD1Database();
    await db
      .prepare(
        'CREATE TABLE items (id TEXT PRIMARY KEY, label TEXT, flag INTEGER, optional_val TEXT)'
      )
      .run();

    const insertRes = await db
      .prepare('INSERT INTO items (id, label, flag, optional_val) VALUES (?, ?, ?, ?)')
      .bind('item-1', 'Alpha', true, undefined)
      .run();
    expect(insertRes.success).toBe(true);
    expect(insertRes.meta.changes).toBe(1);

    const row = await db
      .prepare('SELECT * FROM items WHERE id = ?')
      .bind('item-1')
      .first<{ id: string; label: string; flag: number; optional_val: string | null }>();
    expect(row).toEqual({
      id: 'item-1',
      label: 'Alpha',
      flag: 1,
      optional_val: null,
    });

    const labelCol = await db
      .prepare('SELECT label FROM items WHERE id = ?')
      .bind('item-1')
      .first<string>('label');
    expect(labelCol).toBe('Alpha');

    const allRes = await db.prepare('SELECT * FROM items').all<{ id: string }>();
    expect(allRes.success).toBe(true);
    expect(allRes.results).toHaveLength(1);
  });

  it('executes batch statements atomically in a transaction', async () => {
    const db = localD1.asD1Database();
    await db.batch([
      db.prepare('CREATE TABLE counter (id INTEGER PRIMARY KEY, val INTEGER)'),
      db.prepare('INSERT INTO counter (id, val) VALUES (?, ?)').bind(1, 10),
      db.prepare('INSERT INTO counter (id, val) VALUES (?, ?)').bind(2, 20),
    ]);

    const rows = await db.prepare('SELECT * FROM counter ORDER BY id ASC').all<{ val: number }>();
    expect(rows.results.map((r) => r.val)).toEqual([10, 20]);
  });

  it('integrates end-to-end with PayloadLogger for saving, listing, stats, and cleanup', async () => {
    const env: Env = { DB: localD1.asD1Database() };
    const logger = new PayloadLogger();

    await logger.saveTransaction(env, {
      transactionId: 'tx-local-1',
      protocol: 'claude',
      originalModel: 'claude-3-5-sonnet',
      targetModel: 'gemini-2.5-pro',
      serverName: 'LocalNode',
      serverIndex: 0,
      durationMs: 120,
      status: 200,
      isStream: true,
      reqPath: '/v1/messages',
      method: 'POST',
      account: 'sk-ant...1234',
      clientRequest: { model: 'claude-3-5-sonnet', messages: [{ role: 'user', content: 'hi' }] },
      upstreamRequest: { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      response: { id: 'msg_1', content: [{ type: 'text', text: 'hello' }] },
    });

    const list = await logger.listLogs(env, 1, 20);
    expect(list.total).toBe(1);
    expect(list.logs[0].id).toBe('tx-local-1');
    expect(list.logs[0].targetModel).toBe('gemini-2.5-pro');

    const stats = await logger.getStats(env, 24);
    expect(stats.totalLogs).toBe(1);
    expect(stats.successCount).toBe(1);

    const cleared = await logger.clearLogs(env);
    expect(cleared.deleted).toBe(1);
  });
});
