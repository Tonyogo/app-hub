# Local Deployment Mode (SQLite + File Storage) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable `app-hub` to run as a standalone local Node.js gateway and management console using `better-sqlite3` for `D1Database` and local `./data/` files for `KVNamespace`, `R2Bucket`, and `ASSETS`, without modifying existing Cloudflare Worker route or service files.

**Architecture:** Introduce an isolated `src/node/` runtime layer containing four drop-in storage adapters (`LocalD1Database`, `LocalKVNamespace`, `LocalR2Bucket`, `LocalAssets`), a background task tracker (`LocalExecutionContext`), an environment builder (`createLocalEnv`), and an `@hono/node-server` launcher (`src/node/server.ts`) that delegates requests directly to the unmodified Hono app in `src/index.ts`.

**Tech Stack:** TypeScript 5.6, Node.js (`node:fs`, `node:fs/promises`, `node:path`, `node:stream`, `node:process`), Hono 4.6, `@hono/node-server`, `better-sqlite3`, `tsx`, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-10-local-deployment-sqlite-file-storage-design.md`

## Global Constraints

- Do not modify existing files in `src/index.ts`, `src/routes/*`, `src/services/*`, or `src/config/*`.
- All files under `src/node/` must import Node built-in modules with explicit `node:` prefixes (`node:fs`, `node:fs/promises`, `node:path`, `node:stream`, `node:process`, `node:url`) so `npm run typecheck` (`tsc --noEmit`) passes alongside `@cloudflare/workers-types`.
- Never introduce `any` in any new file under `src/node/` or `tests/`.
- Persist local state under `./data/` (`app-hub.sqlite`, `config.json`, `kv/{safeKey}.json`, `logs/{YYYY-MM-DD}/{HH}/{filename}.json`) and ignore `/data/` in `.gitignore`.
- Maintain zero-blocking TTFB by tracking background `waitUntil` promises in `LocalExecutionContext` and draining them on shutdown.

## Review Focus

1. **`better-sqlite3` parameter binding with `undefined` or `boolean`**: Cloudflare D1 accepts `undefined` (treating it as `NULL`) and `boolean` values in `.bind()`, whereas `better-sqlite3` throws `TypeError: SQLite3 can only bind numbers, strings, bigints, buffers, and null`. `LocalD1PreparedStatement.bind()` must normalize `undefined -> null` and `boolean -> 1 | 0`.
2. **R2 `list()` with `delimiter: '/'` for log retention cleanup**: `payloadLogger.cleanupExpiredLogs()` (`src/services/payloadLogger.ts:1396`) calls `bucket.list({ prefix: 'logs/', delimiter: '/', limit: 500 })` and iterates `rootList.delimitedPrefixes`. `LocalR2Bucket.list()` must populate `delimitedPrefixes` (e.g. `['logs/2026-11-01/']`) when `delimiter: '/'` is supplied.
3. **Path traversal via crafted R2 keys or static asset URLs**: Requests such as `GET /../../package.json` on `LocalAssets` or `bucket.get('../config.json')` on `LocalR2Bucket` must be confined to `staticDir` / `dataDir` and return `404` / `null` if the resolved path escapes the root directory.
4. **Empty directory accumulation after R2 log deletions**: Deleting expired log files in `data/logs/{date}/{hour}/` must prune empty `{hour}` and `{date}` directories up to `data/logs/` without deleting `data/logs` itself or failing when sibling files still exist.
5. **Unhandled promise rejections in `waitUntil` background tasks**: Background logging tasks passed to `LocalExecutionContext.waitUntil()` that reject must have their errors caught and logged via `console.error` without crashing the Node process, while still being awaited by `drain()`.

---

## File Structure

- **Modify:**
  - `package.json` — add `@hono/node-server`, `better-sqlite3`, `@types/better-sqlite3`, `tsx`, and scripts `start:local` / `dev:local`.
  - `.gitignore` — add `/data/` so local SQLite, config, and log files are never committed.
- **Create:**
  - `src/node/context.ts` — `LocalExecutionContext` implementing Cloudflare's `ExecutionContext` (`waitUntil`, `passThroughOnException`, `drain`, `pendingCount`).
  - `src/node/adapters/localKV.ts` — `LocalKVNamespace` implementing `KVNamespace`-compatible `get`, `put`, `delete`, `list`, `getWithMetadata`.
  - `src/node/adapters/localD1.ts` — `LocalD1Database` and `LocalD1PreparedStatement` wrapping `better-sqlite3`.
  - `src/node/adapters/localR2.ts` — `LocalR2Bucket` implementing `R2Bucket`-compatible `put`, `get`, `head`, `delete`, `list` (with `delimiter` & `delimitedPrefixes`).
  - `src/node/adapters/localAssets.ts` — `LocalAssets` serving `./dist/ui` static files with SPA `index.html` fallback.
  - `src/node/env.ts` — `loadDotEnv` and `createLocalEnv` assembling `Env` with local adapters.
  - `src/node/server.ts` — `startLocalServer`, `startScheduledLogCleanup`, and CLI entrypoint with graceful `SIGINT`/`SIGTERM` shutdown.
- **Test:**
  - `tests/localKV.test.ts` — unit tests for `LocalKVNamespace` and `LocalExecutionContext`.
  - `tests/localD1.test.ts` — unit & `PayloadLogger` integration tests for `LocalD1Database`.
  - `tests/localR2.test.ts` — unit & `PayloadLogger` retention cleanup tests for `LocalR2Bucket`.
  - `tests/localServerIntegration.test.ts` — integration tests for `LocalAssets`, `createLocalEnv`, `loadDotEnv`, scheduled cleanup, and end-to-end Hono gateway requests.

---

### Task 1: Dependencies, Git Ignore, `LocalExecutionContext` & `LocalKVNamespace`

**Files:**
- Modify: `package.json`
- Modify: `.gitignore`
- Create: `src/node/context.ts`
- Create: `src/node/adapters/localKV.ts`
- Test: `tests/localKV.test.ts`

**Interfaces:**
- Consumes: `KVNamespace` and `ExecutionContext` from `@cloudflare/workers-types`
- Produces:
  - `src/node/context.ts`:
    - `export class LocalExecutionContext implements ExecutionContext`
    - `waitUntil(promise: Promise<unknown>): void`
    - `passThroughOnException(): void`
    - `drain(timeoutMs?: number): Promise<void>`
    - `get pendingCount(): number`
  - `src/node/adapters/localKV.ts`:
    - `export class LocalKVNamespace`
    - `constructor(dataDir: string)`
    - `get(key: string, options?: string | { type?: string }): Promise<string | Record<string, unknown> | ArrayBuffer | ReadableStream | null>`
    - `put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream): Promise<void>`
    - `delete(key: string): Promise<void>`
    - `asKVNamespace(): KVNamespace`

- [ ] **Step 1: Install dependencies and update `package.json` and `.gitignore`**

Update `package.json` to add `"start:local": "tsx src/node/server.ts"` and `"dev:local": "tsx watch src/node/server.ts"` under `"scripts"`, add `"@hono/node-server": "^1.13.0"` and `"better-sqlite3": "^11.5.0"` under `"dependencies"`, and add `"@types/better-sqlite3": "^7.6.11"` and `"tsx": "^4.19.0"` under `"devDependencies"`. Append `/data/` to `.gitignore`. Then run `npm install`.

- [ ] **Step 2: Write the failing test in `tests/localKV.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { LocalKVNamespace } from '../src/node/adapters/localKV';
import { LocalExecutionContext } from '../src/node/context';
import { ConfigManager } from '../src/config/configManager';
import { NotificationHub, validateAndBuildNotification } from '../src/services/notificationHub';
import { Env } from '../src/types';

describe('LocalKVNamespace & LocalExecutionContext', () => {
  let tmpDir: string;
  let kv: LocalKVNamespace;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app-hub-kv-test-'));
    kv = new LocalKVNamespace(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('maps runtime_config directly to dataDir/config.json with pretty formatting', async () => {
    const payload = JSON.stringify({ effortLevel: 'high', logRetentionDays: 14 });
    await kv.put('runtime_config', payload);

    const configPath = path.join(tmpDir, 'config.json');
    const rawOnDisk = await fs.readFile(configPath, 'utf-8');
    expect(rawOnDisk).toContain('\n  "effortLevel": "high"');

    const fetched = await kv.get('runtime_config');
    expect(JSON.parse(String(fetched))).toEqual({ effortLevel: 'high', logRetentionDays: 14 });
  });

  it('maps auxiliary keys to dataDir/kv/{safeKey}.json and sanitizes path traversal characters', async () => {
    await kv.put('admin_notifications', JSON.stringify([{ id: 'n1' }]));
    const notifPath = path.join(tmpDir, 'kv', 'admin_notifications.json');
    const stat = await fs.stat(notifPath);
    expect(stat.isFile()).toBe(true);

    await kv.put('../../escaped_key', 'safe-value');
    const filesInKv = await fs.readdir(path.join(tmpDir, 'kv'));
    expect(filesInKv.some((f) => f.includes('escaped_key'))).toBe(true);
    expect(await kv.get('../../escaped_key')).toBe('safe-value');
  });

  it('returns null for missing keys and ignores deleting non-existent keys', async () => {
    expect(await kv.get('non_existent')).toBeNull();
    await expect(kv.delete('non_existent')).resolves.toBeUndefined();

    await kv.put('runtime_config', '{"effortLevel":"low"}');
    expect(await kv.get('runtime_config')).not.toBeNull();
    await kv.delete('runtime_config');
    expect(await kv.get('runtime_config')).toBeNull();
  });

  it('integrates with ConfigManager and NotificationHub via Env.CONFIG_KV', async () => {
    const env: Env = { CONFIG_KV: kv.asKVNamespace() };
    const cm = new ConfigManager();
    const updated = await cm.updateConfig(env, { effortLevel: 'low', logRetentionDays: 3 });
    expect(updated.effortLevel).toBe('low');
    expect(updated.logRetentionDays).toBe(3);

    const hub = new NotificationHub();
    const built = validateAndBuildNotification({ message: 'Local test alert', type: 'info' });
    if (built.ok) {
      await hub.publish(env, built.notification);
    }
    const list = await hub.listAll(env);
    expect(list).toHaveLength(1);
    expect(list[0].message).toBe('Local test alert');
  });

  it('tracks waitUntil tasks in LocalExecutionContext, catches errors without crashing, and drains', async () => {
    const ctx = new LocalExecutionContext();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let finished = false;

    ctx.waitUntil(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          finished = true;
          resolve();
        }, 30);
      })
    );
    ctx.waitUntil(Promise.reject(new Error('background failure')));

    expect(ctx.pendingCount).toBe(2);
    await ctx.drain(1000);
    expect(finished).toBe(true);
    expect(ctx.pendingCount).toBe(0);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/localKV.test.ts`
Expected: FAIL with module resolution error for `../src/node/adapters/localKV`.

- [ ] **Step 4: Implement `src/node/context.ts` and `src/node/adapters/localKV.ts`**

In `src/node/context.ts`, implement `LocalExecutionContext`:
- Store tracked promises in `private readonly pending = new Set<Promise<unknown>>()`.
- In `waitUntil(promise: Promise<unknown>): void`, wrap with `Promise.resolve(promise).catch((err) => { console.error('[LocalExecutionContext] background task error:', err); }).finally(() => { this.pending.delete(tracked); })`.
- In `drain(timeoutMs: number = 5000): Promise<void>`, await `Promise.race([Promise.allSettled(Array.from(this.pending)), new Promise((resolve) => setTimeout(resolve, timeoutMs))])`.

In `src/node/adapters/localKV.ts`, implement `LocalKVNamespace`:
- Resolve `'runtime_config'` to `path.join(this.dataDir, 'config.json')`.
- Resolve all other keys to `path.join(this.dataDir, 'kv', `${key.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`)`.
- In `put(key, value)`, convert `value` to UTF-8 string; if `key === 'runtime_config'`, pretty-format valid JSON with 2-space indentation; write to `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp` and `await fs.rename(tmpPath, filePath)`.
- In `get(key, options)`, read UTF-8 string (returning `null` on `ENOENT`); if `options === 'json'` or `(typeof options === 'object' && options?.type === 'json')`, return `JSON.parse(raw)`.
- Expose `asKVNamespace(): KVNamespace` returning `this as unknown as KVNamespace`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/localKV.test.ts`
Expected: PASS (5 passed).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json .gitignore src/node/context.ts src/node/adapters/localKV.ts tests/localKV.test.ts
git commit -m "feat(node): add LocalKVNamespace and LocalExecutionContext adapters"
```

---

### Task 2: Local D1 SQLite Adapter (`LocalD1Database`)

**Files:**
- Create: `src/node/adapters/localD1.ts`
- Test: `tests/localD1.test.ts`

**Interfaces:**
- Consumes: `better-sqlite3`, `D1Database`, `D1PreparedStatement`, `D1Result`, `D1ExecResult` from `@cloudflare/workers-types`
- Produces:
  - `src/node/adapters/localD1.ts`:
    - `export type SqliteBindParam = string | number | bigint | Buffer | Uint8Array | null`
    - `export class LocalD1PreparedStatement`
    - `export class LocalD1Database`
    - `constructor(sqlitePath: string)`
    - `prepare(query: string): D1PreparedStatement`
    - `batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>`
    - `exec(query: string): Promise<D1ExecResult>`
    - `close(): void`
    - `asD1Database(): D1Database`

- [ ] **Step 1: Write the failing test in `tests/localD1.test.ts`**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/localD1.test.ts`
Expected: FAIL with module resolution error for `../src/node/adapters/localD1`.

- [ ] **Step 3: Implement `src/node/adapters/localD1.ts`**

Implement `LocalD1PreparedStatement` and `LocalD1Database` backed by `Database` from `better-sqlite3`:
- Ensure parent directory of `sqlitePath` exists synchronously (`fs.mkdirSync(path.dirname(sqlitePath), { recursive: true })`) before opening `new Database(sqlitePath)`.
- Execute `this.db.pragma('journal_mode = WAL')` and `this.db.pragma('synchronous = NORMAL')`.
- Normalize bound parameters in `normalizeBindParam(val: unknown): SqliteBindParam`:
  - `val === undefined || val === null` -> `null`
  - `typeof val === 'boolean'` -> `val ? 1 : 0`
  - `typeof val === 'number' || typeof val === 'string' || typeof val === 'bigint'` -> `val`
  - `Buffer.isBuffer(val) || val instanceof Uint8Array` -> `val`
  - Any other object -> `JSON.stringify(val)`
- In `LocalD1PreparedStatement.executeSync<T>()`:
  - Prepare statement via `this.db.prepare(this.sql)`.
  - If `stmt.reader` is `true` (e.g. `SELECT` or `PRAGMA`), call `stmt.all(...this.params) as T[]` and return `{ success: true, results, meta: { duration: 0, changes: 0, last_row_id: 0, served_by: 'local-sqlite' } }`.
  - Otherwise call `const info = stmt.run(...this.params)` and return `{ success: true, results: [] as T[], meta: { duration: 0, changes: info.changes, last_row_id: Number(info.lastInsertRowid), served_by: 'local-sqlite' } }`.
- In `first<T>(colName?: string)`: call `stmt.get(...this.params) as Record<string, unknown> | undefined`; if `!row` return `null`; if `colName` is provided return `(row[colName] as T) ?? null`; else return `row as unknown as T`.
- In `batch<T>(statements: D1PreparedStatement[])`: run all statements inside `this.db.transaction(...)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/localD1.test.ts`
Expected: PASS (4 passed).

- [ ] **Step 5: Commit**

```bash
git add src/node/adapters/localD1.ts tests/localD1.test.ts
git commit -m "feat(node): add LocalD1Database adapter backed by better-sqlite3"
```

---

### Task 3: Local R2 File Storage Adapter (`LocalR2Bucket`)

**Files:**
- Create: `src/node/adapters/localR2.ts`
- Test: `tests/localR2.test.ts`

**Interfaces:**
- Consumes: `R2Bucket`, `R2Object`, `R2ObjectBody`, `R2Objects`, `R2ListOptions` from `@cloudflare/workers-types`
- Produces:
  - `src/node/adapters/localR2.ts`:
    - `export class LocalR2Bucket`
    - `constructor(dataDir: string)`
    - `put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream | null): Promise<R2Object | null>`
    - `get(key: string): Promise<R2ObjectBody | null>`
    - `head(key: string): Promise<R2Object | null>`
    - `delete(keys: string | string[]): Promise<void>`
    - `list(options?: R2ListOptions): Promise<R2Objects>`
    - `asR2Bucket(): R2Bucket`

- [ ] **Step 1: Write the failing test in `tests/localR2.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
    expect(delimited.delimitedPrefixes.sort()).toEqual([
      'logs/2026-11-01/',
      'logs/2026-11-09/',
    ]);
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

    await env.DB!.prepare(
      `INSERT INTO request_logs (id, timestamp, date, hour, filename, r2_key, protocol, method, status, is_stream)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind('old-id', '2020-01-01T12:00:00Z', oldDate, '12', '0000_old.json', oldKey, 'claude', 'POST', 200, 0)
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
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/localR2.test.ts`
Expected: FAIL with module resolution error for `../src/node/adapters/localR2`.

- [ ] **Step 3: Implement `src/node/adapters/localR2.ts`**

Implement `LocalR2Bucket`:
- `private resolveSafePath(key: string): string | null`: normalize `key.replace(/^\/+/, '')`, resolve `path.resolve(this.rootDir, normalized)`, and verify `resolved.startsWith(this.rootDir + path.sep)` (return `null` if it escapes `this.rootDir`).
- `put(key, value)`: resolve path (return `null` if unsafe), `await fs.mkdir(path.dirname(filePath), { recursive: true })`, write content, and return `{ key, size, etag: 'local', uploaded: new Date() } as unknown as R2Object`.
- `get(key)`: resolve path, `stat` file (return `null` on `ENOENT`), construct `Readable.toWeb(createReadStream(filePath)) as unknown as ReadableStream`, and return an `R2ObjectBody`-compatible object with `key`, `size`, `body`, `text()`, `json()`, `arrayBuffer()`.
- `list(options?: R2ListOptions)`:
  - Normalize `prefix = (options?.prefix ?? '').replace(/^\/+/, '')` and `delimiter = options?.delimiter`.
  - Recurse under `this.rootDir` (or directly inspect the prefix directory when `delimiter === '/'`) to collect all matching POSIX keys (`relPath.split(path.sep).join('/')`).
  - When `delimiter` is set: for each key starting with `prefix`, inspect `rest = key.slice(prefix.length)`; if `rest.includes(delimiter)`, add `prefix + rest.slice(0, rest.indexOf(delimiter) + delimiter.length)` to a `Set<string>` for `delimitedPrefixes`; otherwise add to `objects`.
  - Apply `cursor` (numeric offset string) and `limit` (default `1000`) to `objects`, returning `{ objects, truncated, cursor: truncated ? String(nextOffset) : undefined, delimitedPrefixes: Array.from(delimitedSet) } as unknown as R2Objects`.
- `delete(keys: string | string[])`: normalize to `string[]`, `await fs.unlink(filePath)` (ignoring `ENOENT`), then call `pruneEmptyParents(path.dirname(filePath))` which removes empty directories upward while stopping before `this.rootDir` and `path.join(this.rootDir, 'logs')`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/localR2.test.ts`
Expected: PASS (5 passed).

- [ ] **Step 5: Commit**

```bash
git add src/node/adapters/localR2.ts tests/localR2.test.ts
git commit -m "feat(node): add LocalR2Bucket file storage adapter with delimiter and pruning support"
```

---

### Task 4: Local Static Assets, Environment Builder & Node Server Entrypoint

**Files:**
- Create: `src/node/adapters/localAssets.ts`
- Create: `src/node/env.ts`
- Create: `src/node/server.ts`
- Test: `tests/localServerIntegration.test.ts`

**Interfaces:**
- Consumes: `LocalKVNamespace`, `LocalD1Database`, `LocalR2Bucket`, `LocalExecutionContext`, `app` and `scheduled` from `src/index.ts`, `serve` from `@hono/node-server`
- Produces:
  - `src/node/adapters/localAssets.ts`:
    - `export class LocalAssets`
    - `constructor(staticDir: string)`
    - `fetch(request: Request): Promise<Response>`
    - `asAssetsBinding(): { fetch: typeof fetch }`
  - `src/node/env.ts`:
    - `export interface LocalEnvOptions { dataDir?: string; staticDir?: string; envVars?: Record<string, string | undefined>; envFilePath?: string }`
    - `export interface LocalEnvHandle { env: Env; dataDir: string; staticDir: string; close: () => void }`
    - `export function parseDotEnvContent(content: string): Record<string, string>`
    - `export function loadDotEnv(envFilePath?: string): Record<string, string>`
    - `export function createLocalEnv(options?: LocalEnvOptions): LocalEnvHandle`
  - `src/node/server.ts`:
    - `export function startScheduledLogCleanup(env: Env, executionCtx: LocalExecutionContext, options?: { initialDelayMs?: number; intervalMs?: number }): () => void`
    - `export function startLocalServer(options?: LocalEnvOptions & { port?: number; hostname?: string }): { port: number; close: () => Promise<void> }`

- [ ] **Step 1: Write the failing test in `tests/localServerIntegration.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import app from '../src/index';
import { createLocalEnv, parseDotEnvContent } from '../src/node/env';
import { LocalExecutionContext } from '../src/node/context';
import { startScheduledLogCleanup } from '../src/node/server';
import { configManager } from '../src/config/configManager';
import { payloadLogger } from '../src/services/payloadLogger';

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
    expect(await jsRes.text()).toContain('console.log("loaded")');

    // 2. SPA route fallback (no extension)
    const spaRes = await app.fetch(new Request('http://localhost/dashboard/logs'), handle.env, ctx);
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get('content-type')).toContain('text/html');
    expect(await spaRes.text()).toContain('<title>AppHub</title>');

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
    const logsBody = (await logsRes.json()) as { total: number; logs: Array<{ date: string; hour: string; filename: string }> };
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
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/localServerIntegration.test.ts`
Expected: FAIL with module resolution error for `../src/node/env`.

- [ ] **Step 3: Implement `src/node/adapters/localAssets.ts`, `src/node/env.ts`, and `src/node/server.ts`**

1. In `src/node/adapters/localAssets.ts`:
   - Resolve `this.staticDir = path.resolve(staticDir)`.
   - In `fetch(request: Request)`:
     - Parse `pathname = decodeURIComponent(new URL(request.url).pathname)`.
     - Normalize relative path (`pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')`).
     - Resolve `candidate = path.resolve(this.staticDir, relPath)` and verify `candidate === this.staticDir || candidate.startsWith(this.staticDir + path.sep)`; if not, return `new Response('Not Found', { status: 404 })`.
     - If `candidate` is an existing file, return its contents with the matched `Content-Type` header.
     - If `candidate` does not exist and `!path.extname(relPath)` and `(request.method === 'GET' || request.method === 'HEAD')`, try serving `path.join(this.staticDir, 'index.html')` with `'text/html; charset=utf-8'`.
     - If `index.html` is also missing (UI not built yet), return `new Response('app-hub edge gateway is running (UI assets not built; run "npm run build:ui" to enable web console)', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })`.
     - Otherwise return `new Response('Not Found', { status: 404 })`.

2. In `src/node/env.ts`:
   - Implement `parseDotEnvContent(content: string): Record<string, string>` and `loadDotEnv(envFilePath?: string)` reading `.env` if present.
   - Implement `createLocalEnv(options?: LocalEnvOptions): LocalEnvHandle`:
     - Resolve `dataDir = path.resolve(options?.dataDir || mergedEnv.DATA_DIR || './data')` and `staticDir = path.resolve(options?.staticDir || mergedEnv.STATIC_DIR || './dist/ui')`.
     - Instantiate `LocalD1Database(path.join(dataDir, 'app-hub.sqlite'))`, `LocalKVNamespace(dataDir)`, `LocalR2Bucket(dataDir)`, and `LocalAssets(staticDir)`.
     - Assemble `Env` with `DB`, `LOGS_DB`, `CONFIG_KV`, `STORAGE_BUCKET`, `ASSETS`, `CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: new Date().toISOString() }`, and all string env vars (`GEMINI_BASE_URL`, `ADMIN_SECRET_KEY`, `EFFORT_LEVEL`, `MODEL_MAPPINGS`, `IGNORED_TOOLS`, `CUSTOM_SYSTEM_INSTRUCTION`, `STRIP_SYSTEM_FINGERPRINTS`, `ENABLE_GOOGLE_SEARCH_GROUNDING`, `UPSTREAM_TIMEOUT_MS`, `COUNT_TOKENS_MODEL`, `TIME_ZONE`, `ENABLE_TRANSACTION_LOGS`, `LOG_RETENTION_DAYS`).

3. In `src/node/server.ts`:
   - Implement `startScheduledLogCleanup(env, executionCtx, options?)` calling `scheduled({} as ScheduledController, env, executionCtx)` after `initialDelayMs` (default `10_000`) and every `intervalMs` (default `24 * 3600 * 1000`), calling `.unref()` on both timers and returning a `stop()` disposer.
   - Implement `startLocalServer(options?)` using `serve` from `@hono/node-server` (`fetch: (req) => app.fetch(req, envHandle.env, executionCtx)`), registering `SIGINT`/`SIGTERM` handlers that close the HTTP server, stop the cleanup timer, `await executionCtx.drain(5000)`, and call `envHandle.close()`.
   - When `server.ts` is executed directly as the entrypoint (`import.meta.url === pathToFileURL(process.argv[1]).href`), call `startLocalServer()`.

- [ ] **Step 4: Run test and full verification suite**

Run: `npm run format && npm run check`
Expected: `typecheck` passes with 0 errors, `format:check` reports all files formatted, and `vitest run` passes all 27 test files (existing 23 + 4 new local mode test suites).

- [ ] **Step 5: Commit**

```bash
git add src/node/adapters/localAssets.ts src/node/env.ts src/node/server.ts tests/localServerIntegration.test.ts
git commit -m "feat(node): add LocalAssets, createLocalEnv, and standalone Node server entrypoint"
```
