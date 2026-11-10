# Local Node.js vs. Cloudflare Worker Runtime Optimizations Design Specification

- **Date**: 2026-11-10
- **Status**: Approved Draft (Ready for User Spec Review)
- **Target**: `app-hub` (`NotificationHub`, `ConfigManager`, `PayloadLogger`, `LocalKVNamespace`, `LocalR2Bucket`)

---

## 1. Background & Problem Statement

Several core services in `app-hub` were originally designed around the constraints of Cloudflare's distributed, stateless Worker isolates and object storage:

1. **`NotificationHub` (`src/services/notificationHub.ts`)**:
   - In Cloudflare Workers, `POST /api/admin/notify` and `GET /api/admin/notify/stream` can land on different global isolates. To propagate notifications across isolates, `NotificationHub` polls `CONFIG_KV` (`admin_notifications`) every **2.5 seconds** per SSE stream and re-reads KV every **1.5 seconds** (`KV_CACHE_TTL_MS`).
   - In Local Node.js mode, the server runs as a single long-lived process where in-memory `this.subscribers` already broadcasts notifications in 0ms. Polling `data/kv/admin_notifications.json` every 2.5 seconds causes unnecessary continuous disk I/O.
2. **`ConfigManager` (`src/config/configManager.ts`)**:
   - In Cloudflare Workers, isolates cannot observe KV mutations made by other isolates except by expiring `this.memoryCache` every **5 seconds** (`CACHE_TTL_MS = 5000`), re-reading the KV string, running `JSON.parse`, and rebuilding all model mapping tables.
   - In Local Node.js mode, in-app config updates immediately refresh `this.memoryCache`. Re-reading and re-parsing `data/config.json` every 5 seconds when the file on disk has not changed wastes disk I/O and CPU.
3. **`PayloadLogger` & `LocalR2Bucket` (`src/services/payloadLogger.ts`, `src/node/adapters/localR2.ts`)**:
   - Cloudflare R2 is a flat object store without directories, so `clearLogs` and `cleanupExpiredLogs` must list objects page-by-page (`delimiter: '/'`, `limit: 500`) and delete keys in batches.
   - In Local Node.js mode, logs are stored in real filesystem directories (`data/logs/{YYYY-MM-DD}/{HH}/{file}.json`). Furthermore, `LocalR2Bucket.list()` previously walked the entire `data/` directory tree on every call. Deleting expired logs by emulating R2 pagination and unlinking files one-by-one is orders of magnitude slower than removing expired date directories directly with `fs.rm(dir, { recursive: true, force: true })`.

---

## 2. Goals & Non-Goals

### 2.1 Goals
- **Zero Idle Disk Polling in `NotificationHub` (Local Mode)**: Disable periodic KV polling in `createSseStream` when running in single-process local mode (unless `options.pollIntervalMs` is explicitly passed in tests), and keep `kvCache` authoritative in memory after the initial load from disk.
- **`mtime`-Based Smart Cache Validation in `ConfigManager` (Local Mode)**: Introduce an optional `getRevision(key)` capability on `LocalKVNamespace` (returning `stat.mtimeMs`, or `0` when the file does not exist). When the 5-second TTL elapses in local mode, `ConfigManager` checks `getRevision('runtime_config')` first and reuses `this.memoryCache` without reading or parsing `data/config.json` if the file's `mtimeMs` is unchanged.
- **O(1) Native Directory Cleanup & Scoped Listing in `LocalR2Bucket` / `PayloadLogger`**:
  - Add `deletePrefixDirectory(prefix)` and `deleteLogsBeforeDate(cutoffDate)` to `LocalR2Bucket` and invoke them from `PayloadLogger.clearLogs` and `PayloadLogger.cleanupExpiredLogs` when available.
  - Optimize `LocalR2Bucket.list()` to scan only the target prefix directory and use shallow `fs.readdir` when `delimiter === '/'`.
- **100% Backward Compatibility**: Preserve all existing Cloudflare Worker behaviors and existing test contracts.

### 2.2 Non-Goals
- Changing external HTTP API schemas or UI components.
- Introducing native OS file-watcher daemons (`fs.watch`) that could leak file descriptors across test runs.

---

## 3. Detailed Component Design

### 3.1 Optimization 1: `NotificationHub` Single-Process Strategy

```
┌────────────────────────────────────────────────────────────────────────┐
│ NotificationHub.createSseStream(env, options)                          │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
         ┌──────────────────────────┴──────────────────────────┐
         ▼ (Worker Mode: Distributed Isolates)                 ▼ (Local Mode: Single Process)
┌─────────────────────────────────────────┐   ┌─────────────────────────────────────────┐
│ - Subscribes to in-memory broadcast     │   │ - Subscribes to in-memory broadcast     │
│ - Starts 2500ms KV pollTimer            │   │ - NO periodic KV pollTimer (0 idle I/O) │
│ - KV cache expires every 1500ms         │   │ - Loads from disk once; write-through   │
│                                         │   │   on publish / delete / clear           │
└─────────────────────────────────────────┘   └─────────────────────────────────────────┘
```

#### Rules & Invariants:
1. Helper `isLocalSingleProcessEnv(env?: Env): boolean`:
   - Returns `true` when `env?.CF_VERSION_METADATA?.id === 'local-node' || env?.CF_VERSION_METADATA?.tag === 'local'`.
2. In `NotificationHub.loadAllMerged(env)`:
   - In Worker mode (`!isLocalSingleProcessEnv(env)`), `this.kvCache` expires after `KV_CACHE_TTL_MS` (1500ms).
   - In Local mode (`isLocalSingleProcessEnv(env)`), once `this.kvCache` is populated from `env.CONFIG_KV.get(KV_NOTIFICATIONS_KEY)` on first access, it remains valid indefinitely in memory because all writes (`publish`, `deleteById`, `clearAll`) happen in the same process and immediately update `this.kvCache`.
3. In `NotificationHub.createSseStream(env, options)`:
   - Start `pollTimer` if `!isLocalSingleProcessEnv(env)` **OR** if `options?.pollIntervalMs !== undefined` (so unit tests that explicitly test polling with a custom `pollIntervalMs` continue to work identically).

---

### 3.2 Optimization 2: `ConfigManager` Revision-Aware Caching

```
┌────────────────────────────────────────────────────────────────────────┐
│ ConfigManager.getConfig(env)                                           │
│  1. Within 5000ms TTL -> return memoryCache immediately                │
│  2. After 5000ms TTL:                                                  │
│     Does env.CONFIG_KV implement getRevision('runtime_config')?        │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
         ┌──────────────────────────┴──────────────────────────┐
         ▼ (Yes: LocalKVNamespace)                             ▼ (No: Cloudflare Worker KV)
┌─────────────────────────────────────────┐   ┌─────────────────────────────────────────┐
│ stat('data/config.json') -> mtimeMs     │   │ env.CONFIG_KV.get('runtime_config')     │
│ - If mtimeMs === lastConfigRevision:    │   │ JSON.parse + rebuild RuntimeConfig      │
│   refresh cacheTimestamp, return cached!│   │                                         │
│ - If changed: read file & rebuild       │   │                                         │
└─────────────────────────────────────────┘   └─────────────────────────────────────────┘
```

#### Interface Contract (`src/types/index.ts`):
```ts
export interface RevisionAwareKVNamespace extends KVNamespace {
  getRevision?(key: string): Promise<number | null>;
}
```

#### Implementation Details:
1. `LocalKVNamespace.getRevision(key: string): Promise<number>`:
   - Resolves `filePath = this.resolveKeyPath(key)`.
   - Calls `const stat = await fs.stat(filePath)` and returns `stat.mtimeMs`.
   - If `ENOENT`, returns `0`.
2. `ConfigManager`:
   - Adds `private lastConfigRevision: number | null = null;` and `private lastKvRef: unknown = null;`.
   - In `getConfig(env)`:
     - When `this.memoryCache` exists and `now - this.cacheTimestamp >= ConfigManager.CACHE_TTL_MS`:
       - Checks if `env?.CONFIG_KV && this.lastKvRef === env.CONFIG_KV && typeof (env.CONFIG_KV as RevisionAwareKVNamespace).getRevision === 'function'`.
       - If so, awaits `const rev = await (env.CONFIG_KV as RevisionAwareKVNamespace).getRevision!(ConfigManager.KV_KEY)`.
       - If `rev !== null && this.lastConfigRevision !== null && rev === this.lastConfigRevision`:
         - Updates `this.cacheTimestamp = Date.now()` and returns `this.memoryCache` immediately without calling `env.CONFIG_KV.get` or rebuilding config!
   - Whenever `loadConfig(env)` reads from `CONFIG_KV` (or after `updateConfig` writes to `CONFIG_KV`), if `getRevision` is supported, records `this.lastKvRef = env.CONFIG_KV` and `this.lastConfigRevision = await kv.getRevision(ConfigManager.KV_KEY)`.
   - `resetMemoryCache()` resets `this.lastConfigRevision = null` and `this.lastKvRef = null`.

---

### 3.3 Optimization 3: Native Directory Operations in `LocalR2Bucket` & `PayloadLogger`

#### Interface Contract (`src/types/index.ts`):
```ts
export interface DirectoryAwareR2Bucket extends R2Bucket {
  deletePrefixDirectory?(prefix: string): Promise<number>;
  deleteLogsBeforeDate?(cutoffDate: string): Promise<number>;
}
```

#### Implementation Details:
1. **Scoped `LocalR2Bucket.list(options)`**:
   - When `delimiter === '/'` and `prefix` ends with `'/'` (e.g. `prefix = 'logs/'`):
     - Resolves `targetDir = this.resolveSafePath(prefix)` (or `this.rootDir` when `prefix === ''`).
     - Reads immediate entries via `fs.readdir(targetDir, { withFileTypes: true })` (non-recursive!).
     - Directories become `delimitedPrefixes` (`${prefix}${entry.name}/`), and direct files become `objects`.
     - Avoids walking thousands of nested hour/transaction files when only top-level date folders are queried.
   - When `delimiter` is not set and `prefix` is non-empty:
     - Starts recursive walk from the deepest existing directory prefix rather than always walking from `this.rootDir`.
2. **`LocalR2Bucket.deletePrefixDirectory(prefix: string): Promise<number>`**:
   - Resolves `targetDir = this.resolveSafePath(prefix)`.
   - If `!targetDir`, returns `0`.
   - Calls `await fs.rm(targetDir, { recursive: true, force: true })`.
   - Calls `await this.pruneEmptyParents(path.dirname(targetDir))`.
   - Returns `1`.
3. **`LocalR2Bucket.deleteLogsBeforeDate(cutoffDate: string): Promise<number>`**:
   - Resolves `logsDir = path.join(this.rootDir, 'logs')`.
   - Reads immediate entries via `await fs.readdir(logsDir, { withFileTypes: true })` (returning `0` on `ENOENT`).
   - For each directory entry where `/^\d{4}-\d{2}-\d{2}$/.test(entry.name) && entry.name < cutoffDate`:
     - Calls `await fs.rm(path.join(logsDir, entry.name), { recursive: true, force: true })`.
     - Increments `removedDirs`.
   - Returns `removedDirs`.
4. **`PayloadLogger.clearLogs` & `PayloadLogger.cleanupExpiredLogs`**:
   - In `clearLogs(env, date)`:
     - Checks if `typeof (bucket as DirectoryAwareR2Bucket | undefined)?.deletePrefixDirectory === 'function'`.
     - If available, awaits `(bucket as DirectoryAwareR2Bucket).deletePrefixDirectory!(date ? `logs/${date}/` : 'logs/')`.
     - Otherwise falls back to `this.deleteR2Objects(bucket, prefix)`.
   - In `cleanupExpiredLogs(env, retentionDays, timeZone)`:
     - Checks if `typeof (bucket as DirectoryAwareR2Bucket | undefined)?.deleteLogsBeforeDate === 'function'`.
     - If available, awaits `(bucket as DirectoryAwareR2Bucket).deleteLogsBeforeDate!(cutoffStr)`.
     - Otherwise falls back to the R2 `list({ prefix: 'logs/', delimiter: '/' })` + `deleteR2Objects` loop.

---

## 4. Verification & Testing Strategy

1. **`tests/notificationHub.test.ts`**:
   - Verifies that in Local mode (`CF_VERSION_METADATA.id === 'local-node'`), `createSseStream` does not poll `CONFIG_KV.get` on a timer, and repeated `listAll()` calls do not re-read `CONFIG_KV.get` after initial load.
   - Verifies that in Worker mode, periodic KV polling and TTL cache refresh remain active.
2. **`tests/localKV.test.ts`**:
   - Verifies `LocalKVNamespace.getRevision('runtime_config')` returns `0` when missing and returns updated `mtimeMs` after writes.
   - Verifies `ConfigManager.getConfig(env)` skips `CONFIG_KV.get()` after the 5s TTL expires when `config.json` on disk has not been modified, and reloads immediately when `config.json` is modified externally on disk.
3. **`tests/localR2.test.ts`**:
   - Verifies `deletePrefixDirectory` and `deleteLogsBeforeDate` remove entire date directories in one operation and integrate with `PayloadLogger.clearLogs` and `PayloadLogger.cleanupExpiredLogs`.
   - Verifies shallow `list({ prefix: 'logs/', delimiter: '/' })` returns accurate `delimitedPrefixes`.
