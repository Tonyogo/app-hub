# Local vs. Worker Runtime Optimizations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate redundant disk polling and I/O in local Node.js mode across `NotificationHub`, `ConfigManager`, and `PayloadLogger` / `LocalR2Bucket` while preserving distributed cross-isolate synchronization in Cloudflare Worker mode.

**Architecture:** Introduce environment-aware strategies and capability interfaces (`isLocalSingleProcessEnv`, `RevisionAwareKVNamespace`, `DirectoryAwareR2Bucket`). In local mode, `NotificationHub` disables periodic KV polling and uses write-through in-memory caching; `ConfigManager` validates cache freshness via `LocalKVNamespace.getRevision()` (`stat.mtimeMs`) before reading/parsing `config.json`; `PayloadLogger` delegates bulk log deletion to `LocalR2Bucket`'s native `fs.rm` directory methods (`deletePrefixDirectory` and `deleteLogsBeforeDate`).

**Tech Stack:** TypeScript 5.6, Node.js (`node:fs/promises`, `node:path`), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-10-local-vs-worker-runtime-optimizations-design.md`

## Global Constraints

- Never introduce `any` in any new or modified code.
- Maintain 100% compatibility with all existing Cloudflare Worker tests (`tests/notificationHub.test.ts`, `tests/configManager.test.ts`, `tests/payloadLogger.test.ts`, `tests/workerRoutes.test.ts`).
- Centralize shared capability interfaces (`RevisionAwareKVNamespace`, `DirectoryAwareR2Bucket`) in `src/types/index.ts`.
- Track `lastKvRef` alongside cached state in `NotificationHub` and `ConfigManager` so tests that pass different `CONFIG_KV` instances without calling reset never read stale cache across test cases.

## Review Focus

1. **Cross-test `CONFIG_KV` instance isolation**: If two tests pass different `env.CONFIG_KV` objects to `notificationHub` or `configManager`, an unbounded local cache must not return data from the previous `CONFIG_KV` instance. Track `lastKvRef === env.CONFIG_KV` before trusting cached state.
2. **External edits to `data/config.json` in `ConfigManager`**: When a user edits `data/config.json` externally (or runs `npm run config:pull`), `stat.mtimeMs` changes. After the 5-second TTL, `ConfigManager.getConfig(env)` must detect `rev !== this.lastConfigRevision` and reload the file from disk.
3. **Missing `data/config.json` revision (`ENOENT`)**: When `data/config.json` does not exist yet on disk, `LocalKVNamespace.getRevision('runtime_config')` must return `0` (not throw `ENOENT`), and if `data/config.json` is later created on disk (`mtimeMs > 0`), `ConfigManager` must detect the `0 -> mtimeMs` transition and load it.
4. **Path safety in `deletePrefixDirectory` and `deleteLogsBeforeDate`**: `deletePrefixDirectory('logs/')` must remove all date directories under `data/logs/` without failing if `data/logs/` does not exist yet, and must reject any prefix that escapes `dataDir`.
5. **Explicit `pollIntervalMs` in `NotificationHub.createSseStream`**: Existing tests that pass `{ pollIntervalMs: 50 }` on a Worker `env` must continue to poll KV, whereas a local `env` (`CF_VERSION_METADATA.id === 'local-node'`) without explicit `pollIntervalMs` must not start `pollTimer`.

---

## File Structure

- **Modify:**
  - `src/types/index.ts` — add `RevisionAwareKVNamespace` and `DirectoryAwareR2Bucket` interfaces.
  - `src/utils/requestHelper.ts` — export `isLocalSingleProcessEnv(env?: Env): boolean`.
  - `src/services/notificationHub.ts` — skip periodic KV polling in local single-process mode and keep write-through `kvCache` in memory when `lastKvRef === env.CONFIG_KV`.
  - `src/node/adapters/localKV.ts` — implement `getRevision(key: string): Promise<number>` using `fs.stat(filePath).mtimeMs` (`0` on `ENOENT`).
  - `src/config/configManager.ts` — check `getRevision('runtime_config')` when the 5s TTL expires; skip `CONFIG_KV.get` and JSON parsing when `rev === this.lastConfigRevision`.
  - `src/node/adapters/localR2.ts` — optimize `list()` for shallow `delimiter === '/'` and scoped prefix traversal; implement `deletePrefixDirectory(prefix)` and `deleteLogsBeforeDate(cutoffDate)`.
  - `src/services/payloadLogger.ts` — use `deletePrefixDirectory` in `clearLogs` and `deleteLogsBeforeDate` in `cleanupExpiredLogs` when supported by `STORAGE_BUCKET`.
- **Test:**
  - `tests/notificationHub.test.ts` — add test verifying zero periodic KV polling and write-through memory cache in local mode.
  - `tests/localKV.test.ts` — add tests for `getRevision` and `ConfigManager` skipping `kv.get` when `mtimeMs` is unchanged after TTL expiry, while reloading when modified on disk.
  - `tests/localR2.test.ts` — add tests for `deletePrefixDirectory`, `deleteLogsBeforeDate`, shallow `list({ prefix: 'logs/', delimiter: '/' })`, and `PayloadLogger` integration.

---

### Task 1: `NotificationHub` Single-Process Local Strategy

**Files:**
- Modify: `src/utils/requestHelper.ts`
- Modify: `src/services/notificationHub.ts`
- Test: `tests/notificationHub.test.ts`

**Interfaces:**
- Consumes: `Env` from `src/types/index.ts`
- Produces:
  - `src/utils/requestHelper.ts`:
    - `export function isLocalSingleProcessEnv(env?: Env): boolean`
  - `src/services/notificationHub.ts`:
    - Single-process write-through `kvCache` (no 1500ms expiry and no 2500ms `pollTimer` when `isLocalSingleProcessEnv(env)` is `true` and `options?.pollIntervalMs === undefined`).

- [ ] **Step 1: Write the failing test in `tests/notificationHub.test.ts`**

Append a new test to `tests/notificationHub.test.ts`:

```ts
  it('disables periodic KV polling and uses write-through memory cache in local single-process mode', async () => {
    const kvStore = new Map<string, string>();
    let kvGetCount = 0;
    const localEnv: Env = {
      CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '2026-11-10T00:00:00Z' },
      CONFIG_KV: {
        get: async (k: string) => {
          kvGetCount++;
          return kvStore.get(k) ?? null;
        },
        put: async (k: string, v: string) => {
          kvStore.set(k, v);
        },
        delete: async (k: string) => {
          kvStore.delete(k);
        },
      } as unknown as KVNamespace,
    };

    // Initial load reads from KV once
    const initial = await notificationHub.listAll(localEnv);
    expect(initial).toEqual([]);
    expect(kvGetCount).toBe(1);

    // Publish updates memory cache and writes through to KV without re-reading KV
    const built = validateAndBuildNotification({ message: 'Local instant push' }, 3000);
    expect(built.ok).toBe(true);
    if (built.ok) {
      await notificationHub.publish(localEnv, built.notification);
    }
    expect(kvGetCount).toBe(1);

    // Subsequent listAll hits memory cache even without waiting for TTL
    const listed = await notificationHub.listAll(localEnv);
    expect(listed).toHaveLength(1);
    expect(kvGetCount).toBe(1);

    // SSE stream in local mode does not start a background KV polling loop
    const abortController = new AbortController();
    const stream = notificationHub.createSseStream(localEnv, {
      since: 2000,
      signal: abortController.signal,
    });
    const reader = stream.getReader();
    await reader.read(); // ': connected'
    await reader.read(); // initial notification > 2000
    expect(kvGetCount).toBe(1);

    abortController.abort();
    await reader.cancel();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: FAIL (`expect(kvGetCount).toBe(1)` fails because `publish` invalidates `kvCache` and calls `CONFIG_KV.get` again).

- [ ] **Step 3: Implement `isLocalSingleProcessEnv` in `src/utils/requestHelper.ts` and update `src/services/notificationHub.ts`**

1. In `src/utils/requestHelper.ts`:
   ```ts
   export function isLocalSingleProcessEnv(env?: Env): boolean {
     return (
       env?.CF_VERSION_METADATA?.id === 'local-node' || env?.CF_VERSION_METADATA?.tag === 'local'
     );
   }
   ```
   Also update `shouldCaptureResponsePayload(env)` to call `isLocalSingleProcessEnv(env)`.
2. In `src/services/notificationHub.ts`:
   - Add `private lastKvRef: unknown = null;` (reset to `null` in `resetForTests()`).
   - In `loadAllMerged(env)`:
     - Check `const isLocal = isLocalSingleProcessEnv(env);`
     - When `env?.CONFIG_KV` is bound:
       - If `this.kvCache && this.lastKvRef === env.CONFIG_KV && (isLocal || now - this.kvCache.timestamp < this.KV_CACHE_TTL_MS)`, use `this.kvCache.notifications` directly without calling `env.CONFIG_KV.get`.
       - Otherwise read `env.CONFIG_KV.get(KV_NOTIFICATIONS_KEY)`, set `this.lastKvRef = env.CONFIG_KV`, and populate `this.kvCache`.
   - In `publish(env, notification)`:
     - If `env?.CONFIG_KV` is bound:
       - When `isLocalSingleProcessEnv(env)` and `this.kvCache && this.lastKvRef === env.CONFIG_KV`, use `this.kvCache.notifications` as `existing` instead of calling `await env.CONFIG_KV.get(KV_NOTIFICATIONS_KEY)`.
       - After computing `merged`, update `this.lastKvRef = env.CONFIG_KV` and `this.kvCache = { timestamp: Date.now(), notifications: merged }`, then `await env.CONFIG_KV.put(KV_NOTIFICATIONS_KEY, JSON.stringify(merged))`.
   - In `createSseStream(env, options)`:
     - Only start `pollTimer` when `!isLocalSingleProcessEnv(env) || options?.pollIntervalMs !== undefined`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: PASS (6 passed).

- [ ] **Step 5: Commit**

```bash
git add src/utils/requestHelper.ts src/services/notificationHub.ts tests/notificationHub.test.ts
git commit -m "perf(notifications): skip KV polling and use write-through cache in local mode"
```

---

### Task 2: `ConfigManager` & `LocalKVNamespace` Revision-Aware Caching

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/node/adapters/localKV.ts`
- Modify: `src/config/configManager.ts`
- Test: `tests/localKV.test.ts`

**Interfaces:**
- Consumes: `KVNamespace` from `@cloudflare/workers-types`
- Produces:
  - `src/types/index.ts`:
    - `export interface RevisionAwareKVNamespace extends KVNamespace { getRevision?(key: string): Promise<number | null>; }`
  - `src/node/adapters/localKV.ts`:
    - `getRevision(key: string): Promise<number>`
  - `src/config/configManager.ts`:
    - `mtimeMs`-based cache validation in `ConfigManager.getConfig(env)` when `env.CONFIG_KV` implements `getRevision`.

- [ ] **Step 1: Write the failing test in `tests/localKV.test.ts`**

Append a new test to `tests/localKV.test.ts`:

```ts
  it('validates config cache via getRevision (mtimeMs) without re-reading file when unchanged, and reloads when edited on disk', async () => {
    const env: Env = { CONFIG_KV: kv.asKVNamespace() };
    const cm = new ConfigManager();

    await cm.updateConfig(env, { effortLevel: 'low' });
    const getSpy = vi.spyOn(kv, 'get');

    // Force 5s TTL expiration by advancing Date.now
    const baseNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + 10_000);

    try {
      // File on disk has not changed -> getConfig should verify getRevision() and skip kv.get()
      const cachedCfg = await cm.getConfig(env);
      expect(cachedCfg.effortLevel).toBe('low');
      expect(getSpy).not.toHaveBeenCalled();

      // Now simulate external edit to data/config.json on disk (e.g. user edited file or ran config:pull)
      const configPath = path.join(tmpDir, 'config.json');
      await new Promise((r) => setTimeout(r, 15));
      await fs.writeFile(configPath, JSON.stringify({ effortLevel: 'high' }, null, 2), 'utf-8');

      nowSpy.mockReturnValue(baseNow + 20_000);
      const reloadedCfg = await cm.getConfig(env);
      expect(reloadedCfg.effortLevel).toBe('high');
      expect(getSpy).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
      getSpy.mockRestore();
    }
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/localKV.test.ts`
Expected: FAIL (`expect(getSpy).not.toHaveBeenCalled()` fails because `ConfigManager` unconditionally calls `kv.get` after 5s).

- [ ] **Step 3: Implement `getRevision` in `src/node/adapters/localKV.ts` and revision check in `src/config/configManager.ts`**

1. In `src/types/index.ts`:
   ```ts
   export interface RevisionAwareKVNamespace extends KVNamespace {
     getRevision?(key: string): Promise<number | null>;
   }
   ```
2. In `src/node/adapters/localKV.ts`:
   ```ts
   async getRevision(key: string): Promise<number> {
     const filePath = this.resolveKeyPath(key);
     try {
       const stat = await fs.stat(filePath);
       return stat.mtimeMs;
     } catch (err: unknown) {
       if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
         return 0;
       }
       throw err;
     }
   }
   ```
3. In `src/config/configManager.ts`:
   - Add `private lastConfigRevision: number | null = null;` and `private lastKvRef: unknown = null;` (reset both to `null` in `resetMemoryCache()`).
   - In `getConfig(env)`:
     - When `this.memoryCache && now - this.cacheTimestamp < ConfigManager.CACHE_TTL_MS`, return `this.memoryCache`.
     - When `this.memoryCache && env?.CONFIG_KV && this.lastKvRef === env.CONFIG_KV`:
       - Check `const revKv = env.CONFIG_KV as RevisionAwareKVNamespace;`.
       - If `typeof revKv.getRevision === 'function'` and `this.lastConfigRevision !== null`:
         - `const currentRev = await revKv.getRevision(ConfigManager.KV_KEY);`
         - If `currentRev !== null && currentRev === this.lastConfigRevision`:
           - `this.cacheTimestamp = now;`
           - `return this.memoryCache;`
   - In `loadConfig(env)`:
     - When `env?.CONFIG_KV` is present, set `this.lastKvRef = env.CONFIG_KV`. If `typeof (env.CONFIG_KV as RevisionAwareKVNamespace).getRevision === 'function'`, record `this.lastConfigRevision = await (env.CONFIG_KV as RevisionAwareKVNamespace).getRevision!(ConfigManager.KV_KEY)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/localKV.test.ts tests/configManager.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/types/index.ts src/node/adapters/localKV.ts src/config/configManager.ts tests/localKV.test.ts
git commit -m "perf(config): add mtime revision check to avoid redundant KV file reads in local mode"
```

---

### Task 3: `LocalR2Bucket` & `PayloadLogger` Native Directory Cleanup & Scoped Listing

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/node/adapters/localR2.ts`
- Modify: `src/services/payloadLogger.ts`
- Test: `tests/localR2.test.ts`

**Interfaces:**
- Consumes: `R2Bucket` from `@cloudflare/workers-types`
- Produces:
  - `src/types/index.ts`:
    - `export interface DirectoryAwareR2Bucket extends R2Bucket { deletePrefixDirectory?(prefix: string): Promise<number>; deleteLogsBeforeDate?(cutoffDate: string): Promise<number>; }`
  - `src/node/adapters/localR2.ts`:
    - `deletePrefixDirectory(prefix: string): Promise<number>`
    - `deleteLogsBeforeDate(cutoffDate: string): Promise<number>`
    - Scoped shallow `list()` when `delimiter === '/'`.
  - `src/services/payloadLogger.ts`:
    - `clearLogs` and `cleanupExpiredLogs` delegate to `deletePrefixDirectory` and `deleteLogsBeforeDate` when available on `env.STORAGE_BUCKET`.

- [ ] **Step 1: Write the failing test in `tests/localR2.test.ts`**

Append a new test to `tests/localR2.test.ts`:

```ts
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
```
(Also add `vi` to the `vitest` import at the top of `tests/localR2.test.ts`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/localR2.test.ts`
Expected: FAIL (`deleteLogsBeforeDate` does not exist on `LocalR2Bucket`).

- [ ] **Step 3: Implement `DirectoryAwareR2Bucket` methods in `src/node/adapters/localR2.ts` and wire into `src/services/payloadLogger.ts`**

1. In `src/types/index.ts`:
   ```ts
   export interface DirectoryAwareR2Bucket extends R2Bucket {
     deletePrefixDirectory?(prefix: string): Promise<number>;
     deleteLogsBeforeDate?(cutoffDate: string): Promise<number>;
   }
   ```
2. In `src/node/adapters/localR2.ts`:
   - In `list(options?: R2ListOptions)`:
     - When `delimiter === '/'` and `(prefix === '' || prefix.endsWith('/'))`:
       - Resolve `dirPath = prefix === '' ? this.rootDir : this.resolveSafePath(prefix)`.
       - Read immediate entries with `await fs.readdir(dirPath, { withFileTypes: true })` (returning empty result on `ENOENT`), populating `delimitedPrefixes` (`${prefix}${entry.name}/`) for directories and `objects` for direct files without recursing into subdirectories.
     - For recursive listing with non-empty `prefix`, resolve the starting directory `baseDir` from the directory portion of `prefix` instead of walking all of `this.rootDir`.
   - Implement `async deletePrefixDirectory(prefix: string): Promise<number>`:
     - Normalize `cleanPrefix = prefix.replace(/^\/+|\/+$/g, '')`.
     - If `!cleanPrefix`, return `0`.
     - Resolve `targetDir = this.resolveSafePath(cleanPrefix)`; if `!targetDir`, return `0`.
     - Call `await fs.rm(targetDir, { recursive: true, force: true })` and `await this.pruneEmptyParents(path.dirname(targetDir))`.
     - Return `1`.
   - Implement `async deleteLogsBeforeDate(cutoffDate: string): Promise<number>`:
     - Read `logsDir = path.join(this.rootDir, 'logs')` via `await fs.readdir(logsDir, { withFileTypes: true })` (return `0` on `ENOENT`).
     - For each entry where `entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name) && entry.name < cutoffDate`, call `await fs.rm(path.join(logsDir, entry.name), { recursive: true, force: true })` and increment `removedCount`.
     - Return `removedCount`.
3. In `src/services/payloadLogger.ts`:
   - In `clearLogs(env, date)`:
     - When `bucket` is present, check `const dirBucket = bucket as DirectoryAwareR2Bucket;`.
     - If `typeof dirBucket.deletePrefixDirectory === 'function'`, await `dirBucket.deletePrefixDirectory(prefix)` instead of `this.deleteR2Objects(bucket, prefix)`.
   - In `cleanupExpiredLogs(env, retentionDays, timeZone)`:
     - When `bucket` is present, check `const dirBucket = bucket as DirectoryAwareR2Bucket;`.
     - If `typeof dirBucket.deleteLogsBeforeDate === 'function'`, await `dirBucket.deleteLogsBeforeDate(cutoffStr)` inside the `try { ... } catch` block instead of the `bucket.list` + `deleteR2Objects` loop.

- [ ] **Step 4: Run test and full verification pipeline**

Run: `npm run format && npm run check`
Expected: `typecheck` passes with 0 errors, `format:check` passes, and all 26 test suites pass.

- [ ] **Step 5: Commit**

```bash
git add src/types/index.ts src/node/adapters/localR2.ts src/services/payloadLogger.ts tests/localR2.test.ts
git commit -m "perf(storage): add native directory deletion and shallow prefix listing for local R2"
```
