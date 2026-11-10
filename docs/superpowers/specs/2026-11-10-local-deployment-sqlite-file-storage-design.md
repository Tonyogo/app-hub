# Local Deployment Mode with SQLite and File-Based Storage Design Specification

- **Date**: 2026-11-10
- **Status**: Approved Draft (Ready for User Spec Review)
- **Target**: `app-hub` LLM Edge Gateway & Management Console

---

## 1. Background & Problem Statement

`app-hub` is designed as a Cloudflare Workers edge gateway for Anthropic Claude and Google Gemini models. In production, it relies on Cloudflare's serverless infrastructure:
- **Cloudflare KV (`CONFIG_KV`)**: Persisting dynamic runtime configurations (`runtime_config`) and admin notifications (`admin_notifications`).
- **Cloudflare D1 (`DB` / `LOGS_DB`)**: Storing structured transaction audit logs (`request_logs` table).
- **Cloudflare R2 (`STORAGE_BUCKET`)**: Storing full request/response transaction payload JSON files (`logs/{date}/{hour}/{filename}`).
- **Cloudflare Assets (`ASSETS`)**: Serving the compiled React 18 SPA management console (`dist/ui`).

However, users frequently want to run `app-hub` in local development, on private home servers (NAS), on bare-metal VPS, or offline without requiring a Cloudflare account, Cloudflare Workers environment, or remote network bindings.

This specification outlines the architecture and implementation for **Local Deployment Mode**, running directly on **Node.js** with zero external cloud dependencies. Cloudflare D1 is replaced by a local SQLite database (`better-sqlite3`), while KV and R2 are replaced by local file storage in a unified `./data/` directory.

---

## 2. Goals & Non-Goals

### 2.1 Goals
- **Zero Cloudflare Dependencies**: Run the complete gateway and management console locally using pure Node.js (v18+/v20+/v22+).
- **Drop-in Storage Adapters**: Implement local shims for `D1Database`, `KVNamespace`, `R2Bucket`, and `ASSETS` without altering existing routing logic (`src/routes/*`), protocol preprocessing (`src/services/directPreprocessor.ts`), load balancing (`src/services/upstreamManager.ts`), or logging business logic (`src/services/payloadLogger.ts`).
- **Data Persistence in `./data/`**:
  - `data/app-hub.sqlite`: SQLite database with WAL mode enabled.
  - `data/config.json`: Human-readable JSON file for `runtime_config` overrides, plus `data/kv/{key}.json` for auxiliary KV keys (such as `admin_notifications`).
  - `data/logs/{date}/{hour}/{filename}.json`: Transaction log archives with identical directory topography to R2.
- **Embedded SPA Console**: Serve the compiled React UI (`dist/ui`) directly on the same HTTP port with SPA client routing fallback.
- **Asynchronous Non-Blocking Logging**: Emulate `c.executionCtx.waitUntil()` in Node.js to preserve sub-millisecond client TTFB.
- **Internal Cron Timer**: Replace Cloudflare Cron Triggers with an in-process timer executing daily expired log cleanups based on `logRetentionDays`.
- **Graceful Shutdown**: Drain in-flight log persistence tasks and safely close SQLite connections on `SIGINT` / `SIGTERM`.
- **TypeScript & Git Hygiene**: Use explicit `node:*` imports in `src/node/` so `@cloudflare/workers-types` and `@types/node` coexist cleanly without global Web API collisions, and ignore `/data/` in `.gitignore`.

### 2.2 Non-Goals
- Supporting Docker containers or Docker Compose in this initial scope (pure Node.js execution).
- Replacing Cloudflare Workers in production deployments (Cloudflare Workers edge deployment remains primary and fully supported).
- Introducing multi-node distributed synchronization for local mode (local mode is single-instance).

---

## 3. System Architecture & Component Design

```
┌────────────────────────────────────────────────────────────────────────┐
│ Client Requests (Claude Code, Cursor, Browser SPA Console)             │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ HTTP :8787
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Node.js Server Entrypoint: src/node/server.ts (@hono/node-server)      │
│  - Reads process.env / .env                                            │
│  - Initializes ./data directory layout                                 │
│  - Instantiates Local Adapters                                         │
│  - Attaches LocalExecutionContext (waitUntil tracker)                  │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ app.fetch(req, localEnv, executionCtx)
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Core Hono App (src/index.ts) - 100% Unmodified Shared Gateway Engine   │
│  ├── /health                                                           │
│  ├── /api/admin/* (adminRoutes)                                        │
│  ├── /v1/* (claudeDirectRoutes)                                        │
│  ├── /v1beta/* (geminiDirectRoutes)                                    │
│  └── * (SPA Fallback via c.env.ASSETS.fetch)                           │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
         ┌──────────────────────────┼──────────────────────────┐
         ▼                          ▼                          ▼
┌─────────────────┐        ┌─────────────────┐        ┌─────────────────┐
│  LocalKV        │        │  LocalD1        │        │  LocalR2        │
│  (localKV.ts)   │        │  (localD1.ts)   │        │  (localR2.ts)   │
└────────┬────────┘        └────────┬────────┘        └────────┬────────┘
         │                          │                          │
         ▼                          ▼                          ▼
┌─────────────────┐        ┌─────────────────┐        ┌─────────────────┐
│ data/config.json│        │ data/           │        │ data/logs/      │
│ data/kv/*.json  │        │ app-hub.sqlite  │        │ {date}/{hour}/  │
│ (Atomic Rename) │        │ (better-sqlite3)│        │ {file}.json     │
└─────────────────┘        └─────────────────┘        └─────────────────┘
```

### 3.1 Directory Layout & Source Code Organization

All local mode code is isolated in `src/node/`:

```text
src/
├── node/
│   ├── server.ts                 # Node.js server launcher (Hono Node Server)
│   ├── env.ts                    # Local environment builder & bindings assembly
│   ├── context.ts                # LocalExecutionContext with background drain
│   └── adapters/
│       ├── localD1.ts            # D1Database adapter backed by better-sqlite3
│       ├── localKV.ts            # KVNamespace adapter backed by local files
│       ├── localR2.ts            # R2Bucket adapter backed by local directory tree
│       └── localAssets.ts        # Cloudflare Assets adapter for static SPA serving
├── index.ts                      # Edge Gateway entry (unmodified)
├── routes/                       # Route handlers (unmodified)
├── services/                     # Business logic (unmodified)
└── config/                       # Configuration center (unmodified)

data/                             # Local persistence root (git-ignored via /data/)
├── app-hub.sqlite                # SQLite database for request_logs table
├── app-hub.sqlite-wal            # SQLite Write-Ahead Log
├── app-hub.sqlite-shm            # SQLite shared memory
├── config.json                   # KV runtime_config persistence file
├── kv/                           # Auxiliary KV keys (e.g., admin_notifications.json)
└── logs/                         # Full transaction payload archive
    └── {YYYY-MM-DD}/
        └── {HH}/
            └── {mm}{ss}_{uuid}.json
```

---

## 4. Storage Adapter Implementations

### 4.1 Local D1 Database (`LocalD1Database`)

`better-sqlite3` provides high-performance, synchronous SQLite bindings. `LocalD1Database` wraps it with an asynchronous interface matching Cloudflare's `D1Database` and `D1PreparedStatement` contracts.

#### Key Invariants:
1. **WAL Mode**: Executed immediately on initialization: `PRAGMA journal_mode = WAL;`.
2. **Prepared Statement Compatibility**:
   - `prepare(sql)` returns a `LocalD1PreparedStatement` object.
   - `bind(...params)` binds positional arguments (normalizing `undefined` to `null` for SQLite compatibility) and returns a bound statement instance.
   - `run()` returns `{ success: true, meta: { changes, last_row_id } }`.
   - `all<T>()` returns `{ success: true, results: T[] }`.
   - `first<T>(column?: string)` returns `T | null` (or `row[column] ?? null` when `column` is specified).
3. **Transaction Batching (`batch`)**:
   Uses `better-sqlite3`'s native `.transaction()` wrapper to execute multiple statements atomically:
   ```ts
   async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
     const runTransaction = this.db.transaction(() => {
       return statements.map((stmt) => (stmt as unknown as LocalD1PreparedStatement).executeSync<T>());
     });
     return runTransaction();
   }
   ```
4. **Lifecycle**: Exposes `.close()` for clean process shutdown.

---

### 4.2 Local KV Namespace (`LocalKVNamespace`)

Replaces `c.env.CONFIG_KV` with file storage under `data/`:

#### Key Invariants:
1. **Target Mapping & Path Traversal Guard**:
   - Key `'runtime_config'` maps directly to `${dataDir}/config.json`.
   - Any other key (such as `'admin_notifications'`) is sanitized (`key.replace(/[^a-zA-Z0-9._-]/g, '_')`) and maps to `${dataDir}/kv/${safeKey}.json`.
2. **Atomic Writes**:
   Writes are performed using a temporary file followed by `fs.rename` to prevent corrupted JSON if the process is terminated mid-write:
   ```ts
   const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
   await fs.writeFile(tmpPath, value, 'utf-8');
   await fs.rename(tmpPath, filePath);
   ```
   If the value is valid JSON, `runtime_config` is pretty-printed (`JSON.stringify(JSON.parse(value), null, 2)`) so humans can easily inspect or edit `data/config.json`.
3. **Missing Keys**: `get(key, type?)` supports both text (default) and `'json'` modes, returning `null` on `ENOENT` error.
4. **Deletions**: Ignores `ENOENT` when deleting non-existent keys.

---

### 4.3 Local R2 Storage Bucket (`LocalR2Bucket`)

Replaces `c.env.STORAGE_BUCKET` for logging transactions:

#### Key Invariants:
1. **Key Path Resolution & Safety**:
   - Normalizes relative keys and verifies the resolved path stays inside `${dataDir}` to prevent path traversal.
   - Key `logs/2026-11-10/14/file.json` resolves to `${dataDir}/logs/2026-11-10/14/file.json`.
2. **Put (`put`)**:
   - Ensures parent directory existence via `fs.mkdir(path.dirname(filePath), { recursive: true })` before writing.
   - Accepts `string`, `ArrayBuffer`, `Uint8Array`, or `ReadableStream`.
3. **Get (`get`)**:
   - Returns an object implementing:
     - `key`: string
     - `size`: number
     - `text()`: Reads UTF-8 file content.
     - `json<T>()`: Parses file content as JSON.
     - `arrayBuffer()`: Reads raw bytes as `ArrayBuffer`.
     - `body`: Web `ReadableStream<Uint8Array>` converted via `Readable.toWeb(createReadStream(filePath))`.
   - Returns `null` if the file does not exist (`ENOENT`).
4. **List (`list`) with `delimiter` and `delimitedPrefixes` Support**:
   - Supports `{ prefix?: string; delimiter?: string; limit?: number; cursor?: string }`.
   - When `delimiter: '/'` is passed (used by `payloadLogger.cleanupExpiredLogs` with `{ prefix: 'logs/', delimiter: '/' }`), inspects immediate subdirectories/entries after `prefix` and populates `delimitedPrefixes: string[]` (e.g., `['logs/2026-11-01/', 'logs/2026-11-02/']`) alongside direct child `objects`.
   - When `delimiter` is omitted, recursively traverses `${dataDir}/${prefix}` and returns `{ objects: R2Object[], truncated: boolean, cursor?: string, delimitedPrefixes: [] }` with cursor-based pagination support.
5. **Delete (`delete`) & Empty Directory Pruning**:
   - Accepts either a single `string` key or `string[]` of keys.
   - Deletes specified files from the filesystem (silently ignoring `ENOENT`).
   - After deleting files under `logs/{date}/{hour}/`, attempts best-effort removal of empty `{hour}` and `{date}` directories (`fs.rmdir`) so expired log cleanups do not leave behind empty directory trees.

---

### 4.4 Local Static Assets (`LocalAssets`)

Emulates Cloudflare's `c.env.ASSETS`:
- Implements `fetch(request: Request): Promise<Response>`.
- Resolves requested paths inside `./dist/ui` (with path traversal protection).
- Content-type mapping for `.html`, `.js`, `.mjs`, `.css`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.json`, `.ico`, `.woff`, `.woff2`, `.ttf`, `.map`.
- For `GET` / `HEAD` requests to routes without file extensions (SPA client routes like `/`, `/chat`, `/dashboard`, `/settings`), falls back to serving `./dist/ui/index.html`.
- If `./dist/ui/index.html` does not exist, returns a `200 OK` text fallback (`app-hub edge gateway is running (UI assets not built; run "npm run build:ui" to enable web console)`).

---

## 5. Lifecycle, Background Tasks & Execution Context

### 5.1 Local Execution Context (`LocalExecutionContext`)
In Node.js, `c.executionCtx.waitUntil(task)` tracks pending promises in a process-wide tracker:
- Exceptions inside background tasks are caught and logged to `console.error` so they never trigger `unhandledRejection` crashes.
- Provides `passThroughOnException()` as a no-op to satisfy Cloudflare's `ExecutionContext` interface.
- When `SIGINT` or `SIGTERM` is received, `drain(timeoutMs = 5000)` waits up to 5 seconds for all in-flight tasks to settle.

### 5.2 Scheduled Log Cleanup Cron
Replaces Cloudflare Workers' `scheduled` handler:
- `startScheduledLogCleanup(localEnv)` starts on server boot.
- Runs an initial cleanup check after 10 seconds (`unref()`ed timer so it never blocks process exit).
- Schedules subsequent cleanup executions every 24 hours via `setInterval` (`unref()`ed).
- Invokes `scheduled({} as ScheduledController, localEnv, executionCtx)` from `src/index.ts`, which reads `config.logRetentionDays` and calls `payloadLogger.cleanupExpiredLogs(localEnv, config.logRetentionDays, config.timeZone)`.

### 5.3 Graceful Shutdown Sequence
On `SIGINT` / `SIGTERM`:
1. Stop accepting incoming HTTP connections (`server.close()`).
2. Clear the scheduled cleanup timers.
3. Await `executionCtx.drain(5000)`.
4. Close `better-sqlite3` database instance (`localD1.close()`).
5. Terminate process with exit code 0.

---

## 6. Configuration & Environment Variables

Local mode loads `.env` automatically (if present in the working directory) before constructing `Env`:

| Variable | Description | Default Value |
|---|---|---|
| `PORT` | Local server HTTP port | `8787` |
| `HOST` | Server bind host address | `0.0.0.0` |
| `DATA_DIR` | Base directory for SQLite, config, and logs | `./data` |
| `STATIC_DIR` | Static assets directory for SPA | `./dist/ui` |
| `ADMIN_SECRET_KEY` | Admin API authentication key | (empty / none) |
| `GEMINI_BASE_URL` | Default upstream URL | (from `defaultConfig.json`) |
| `EFFORT_LEVEL` | Default reasoning effort level (`low`/`medium`/`high`) | `medium` |

---

## 7. Package Dependencies, TypeScript & NPM Scripts

### 7.1 Dependencies
```json
{
  "dependencies": {
    "@hono/node-server": "^1.13.0",
    "better-sqlite3": "^11.5.0",
    "hono": "^4.6.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.11",
    "tsx": "^4.19.0"
  }
}
```

### 7.2 TypeScript Compatibility (`tsconfig.json`)
- All files in `src/node/` import Node built-ins using explicit `node:` specifiers (`node:fs`, `node:fs/promises`, `node:path`, `node:stream`, `node:process`, `node:http`).
- This allows `tsc --noEmit` to typecheck both Cloudflare Worker files (`src/routes/*`, `src/services/*`) and Node runtime files (`src/node/*`) in a single pass without ambient global collisions between `@cloudflare/workers-types` and `@types/node`.

### 7.3 NPM Scripts
- `npm start`: Runs `tsx src/node/server.ts` to launch local server.
- `npm run dev:local`: Runs `tsx watch src/node/server.ts` with hot-reload.

---

## 8. Verification & Testing Strategy

1. **Unit Tests for Local Adapters**:
   - `tests/localD1.test.ts`: Verifies WAL mode, `prepare`, `bind`, `run`, `all`, `first`, and atomic `batch` against a temporary SQLite database, plus end-to-end compatibility with `PayloadLogger`.
   - `tests/localKV.test.ts`: Verifies `runtime_config` -> `config.json` mapping, auxiliary key -> `kv/{key}.json` mapping, atomic `put`, `get`, and `delete`.
   - `tests/localR2.test.ts`: Verifies `put`, `get` (stream + text + json), `list` (recursive and `delimiter: '/'` with `delimitedPrefixes`), `delete` (single and batch), and empty directory pruning.
2. **Integration Test for Local Server & Assets**:
   - `tests/localServerIntegration.test.ts`: Boots the Hono app with `createLocalEnv` (backed by a temporary `dataDir` and `staticDir`), verifying `/health`, `/api/admin/config` persistence to `config.json`, transaction logging to `app-hub.sqlite` + `logs/{date}/{hour}/*.json`, log retention cleanup, and `LocalAssets` SPA fallback.
3. **Existing Test Suite Invariance**:
   - `npm run check` (`typecheck` + `format:check` + `npm test`) passes 100% with zero regressions to the Cloudflare Worker build.
