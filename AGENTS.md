# AGENTS.md — AI Agent Engineering Standards & System Architecture Guidelines

> **Target Audience**: AI coding assistants and human developers contributing to `app-hub`.  
> **Core Principle**: Do not invent new architectural patterns. Follow the established local Node.js + Hono gateway conventions, preserve strict dual-protocol fidelity, maintain backward compatibility, and verify all changes through automated checks.

---

## 1. Project Overview & Architectural Panorama

### 1.1 Project Mission & Gateway Topography

`app-hub` is a local Node.js LLM API gateway built on **Node.js + `@hono/node-server` + Hono**, providing protocol preprocessing, intelligent multi-node load balancing, and zero-latency audit logging for **Anthropic Claude** and **Google Gemini** models.

It provides:

- **Dual-Protocol Direct & Proxy Routing**: Dedicated endpoints for Claude (`/v1/*`) and Gemini (`/v1beta/*` and `/v1/models/*:*`), supporting `direct` (native upstream) and `proxy` (Claude <-> Gemini bidirectional translation) server modes.
- **Smooth Weighted Round-Robin (SWRR) Scheduling**: Weighted traffic distribution with immediate repeat tie-breaking and per-node API key rotation.
- **Three-Strike Circuit Breaker**: Fast failure isolation with 180s cooldown and HALF-OPEN probe recovery.
- **4-Tier Configuration Cascade**: Hot-reloading via `data/config.json` (`LocalKVNamespace` exposed on `CONFIG_KV`) -> process/`.env` env vars -> `config/defaultConfig.json` -> code defaults, with a 5-second memory cache validated by file `mtimeMs` revision.
- **Zero-Blocking Stream Pipeline**: Immediate client Time-to-First-Byte (TTFB) via `upstreamRes.body.tee()` and non-blocking background transaction auditing via `LocalExecutionContext.waitUntil()`.
- **Integrated SPA Management Console**: Built with React 18, Vite 5, and Tailwind CSS (`ui/`), compiled to `dist/ui` and served via `LocalAssets` (`ASSETS` binding).

### 1.2 Complete File Index & Directory Responsibilities

| File Path                              | Primary Architectural Responsibility                                                                                                                                                                                                | Layer      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `src/node/server.ts`                   | Local Node.js HTTP server entrypoint (`@hono/node-server`), scheduled daily log retention cleanup, graceful `SIGINT`/`SIGTERM` shutdown and `LocalExecutionContext.drain()`.                                                        | Runtime    |
| `src/node/env.ts`                      | `.env` + `process.env` loading and local adapter wiring (`DB`, `CONFIG_KV`, `STORAGE_BUCKET`, `ASSETS`).                                                                                                                            | Runtime    |
| `src/node/context.ts`                  | `LocalExecutionContext` implementing `waitUntil()` tracking and graceful drain on shutdown.                                                                                                                                         | Runtime    |
| `src/node/adapters/*`                  | Local persistence adapters: `localD1.ts` (`data/app-hub.sqlite` via `better-sqlite3`), `localKV.ts` (`data/config.json`), `localR2.ts` (`data/logs/`), `localAssets.ts` (`dist/ui`).                                                | Runtime    |
| `src/index.ts`                         | Hono gateway entrypoint; global CORS; `/health`; route mounting (`/api/admin`, `/v1`, `/v1beta`, `/v1/models/:modelAndMethod`); SPA static fallback (`*`); `scheduled()` cleanup hook.                                              | Layer 1    |
| `src/config/configManager.ts`          | Configuration cascade, 5000ms cache + KV revision checks, `CONFIG_KV` hot-reload write, effort level & model mapping bidirectional sync, URL hash fragment upstream parsing (`direct` / `proxy`).                                   | Layer 2    |
| `src/routes/claudeDirectRoutes.ts`     | Claude `/v1/messages`, `/v1/messages/count_tokens`, `GET /v1/models`, `GET /v1/models/:model_id`; body validation (`parseClaudeDirectBody`), `direct`/`proxy` dispatch, `LocalTransactionRecorder` invocation.                      | Layer 1    |
| `src/routes/geminiDirectRoutes.ts`     | Gemini `/v1beta/*` and `/v1/models/*:*`; query parameter sanitization (`?key=`); model/thinking rewrite; `GET /v1beta/models` thinking-tier expansion; `LocalTransactionRecorder` invocation.                                       | Layer 1    |
| `src/routes/adminRoutes.ts`            | Administrative API routes under `/api/admin/*`; `x-admin-key` auth middleware; `/status`, `/stats`, `/models`, `/config`, `/probe`, `/favicon`, `/logs`, and `/todos`.                                                              | Layer 1    |
| `src/services/upstreamManager.ts`      | Upstream node selection and resilience; SWRR scheduling; 3-strike circuit breaker FSM; per-node API key round-robin rotation.                                                                                                       | Layer 3    |
| `src/services/directPreprocessor.ts`   | Request preprocessing: model alias resolution, `-low`/`-medium`/`-high`/`-xhigh` effort handling, system fingerprint stripping, inline system reminder conversion, ephemeral pruning, historical thinking slimming, tool filtering. | Layer 4    |
| `src/services/geminiProxyConverter.ts` | Bidirectional Claude <-> Gemini request, response, SSE chunk, and error translation for `proxy` mode upstreams.                                                                                                                     | Layer 4    |
| `src/services/modelThinkingHelper.ts`  | Effort suffix parsing and Gemini `thinkingConfig` / `v1beta/models` thinking-tier expansion helpers.                                                                                                                                | Layer 4    |
| `src/services/transactionRecorder.ts`  | `LocalTransactionRecorder`: non-blocking SSE stream teeing / proxy event capture, JSON body cloning, token usage extraction, background `PayloadLogger` recording.                                                                  | Layer 5    |
| `src/services/payloadLogger.ts`        | Transaction audit engine: SSE parsing (`collectSseStreamJsonPayload`), SQLite schema bootstrapping (`request_logs`), `data/logs/` JSON storage, 450KB truncation guard, 200-item memory fallback, retention pruning.                | Layer 5    |
| `src/types/bindings.ts` & `index.ts`   | Local runtime binding interfaces (`D1Database`, `KVNamespace`, `R2Bucket`, `ExecutionContext`, `ScheduledController`), `Env`, `RuntimeConfig`, protocol and audit schemas.                                                          | Foundation |
| `src/utils/requestHelper.ts`           | Key extraction (`extractClientKey`), `?key=` scrubbing, `scheduleBackgroundTask`, `maskApiKey`, `sanitizeData`, `normalizeError`, `parseClaudeDirectBody`.                                                                          | Foundation |
| `ui/`                                  | React 18 + Vite 5 + Tailwind CSS SPA console compiled into `dist/ui`.                                                                                                                                                               | UI Console |

---

## 2. Five Hard Engineering Constraints

Every AI agent modifying or extending `app-hub` must treat these five constraints as absolute, inviolable rules.

### 2.1 Constraint 1: Storage Topology & Config/Log Persistence

Durable configuration and audit logs must go through the bound adapters (`CONFIG_KV`, `DB`, `STORAGE_BUCKET`), backed locally in `./data` (`data/config.json`, `data/app-hub.sqlite`, `data/logs/`):

1. **Do not rely on module-level memory for durable state**: Module-level caches (`memoryCache`, `circuitMap`, `keyCounters`, `memoryStore`) are runtime state lost on restart.
2. **Configuration must be read from and written to `CONFIG_KV`**:
   - Storage Key: `runtime_config` (persisted by `LocalKVNamespace` in `data/config.json`).
   - Cache TTL: 5000ms (`CACHE_TTL_MS`), plus `getRevision()` (`mtimeMs`) checks so manual edits to `data/config.json` invalidate the cache automatically.
   - Any write via `configManager.updateConfig()` writes to `CONFIG_KV` and invalidates `this.memoryCache`.
3. **Transaction metadata and payloads must be stored via `DB` and `STORAGE_BUCKET`**:
   - `c.env.DB`: SQLite table `request_logs` (`data/app-hub.sqlite` via `LocalD1Database`), storing structured index columns and token counts for fast pagination and stats aggregation.
   - `c.env.STORAGE_BUCKET`: Full sanitized transaction payload JSON files under `logs/{date}/{hour}/{filename}` (`data/logs/` via `LocalR2Bucket`).
   - Fallback: When `DB` and `STORAGE_BUCKET` are unbound (e.g. unit tests), `PayloadLogger` buffers up to 200 records in `this.memoryStore`.

---

### 2.2 Constraint 2: Zero-Blocking Streaming & Immediate TTFB

Gateway Time-to-First-Byte (TTFB) must never be delayed by logging, SSE parsing, or SQLite/file writes.

1. **Mandatory Stream Splitting**:
   Streaming responses use `LocalTransactionRecorder.recordStreamResponse()` which branches `upstreamRes.body.tee()` (in `direct` mode) or taps the transformed stream (in `claude-proxy` mode) before returning the `ReadableStream` to Hono immediately.
2. **Immediate Client Return**:
   Never `await` database writes, R2 payload writes, or full stream consumption before returning `new Response(clientStream, ...)`.
3. **Background Audit via `scheduleBackgroundTask` / `waitUntil`**:
   Offload persistence work using `scheduleBackgroundTask(c, logTask)` so `LocalExecutionContext.waitUntil()` tracks completion and drains cleanly on shutdown.

---

### 2.3 Constraint 3: TypeScript Strict Typing & Type Safety

`app-hub` enforces strict type checking across both the backend (`src/`) and UI (`ui/src/`).

1. **Avoid `any` in New Code**:
   Never introduce `any` into new functions, interfaces, or type signatures. Use concrete types or `unknown` with explicit type guards.
2. **Use `unknown` with Type Guards for External Payloads**:
   Validate untrusted JSON bodies (`parseClaudeDirectBody`, etc.) before accessing nested properties.
3. **Explicit Return Types**:
   All public methods in services (`ConfigManager`, `UpstreamManager`, `DirectPreprocessor`, `PayloadLogger`) must declare explicit return types.
4. **Centralize Type Definitions in `src/types/index.ts` and `src/types/bindings.ts`**:
   All domain entities, runtime bindings, gateway request options, and configuration schemas belong in `src/types/`.

---

### 2.4 Constraint 4: Dual-Protocol Error Responses & Protocol Fidelity

The gateway proxies Anthropic Claude (`/v1/*`) and Google Gemini (`/v1beta/*`, `/v1/models/*:*`). Returning the wrong error format causes client SDK deserialization crashes.

1. **Anthropic Claude Error Format** (Applies strictly to `/v1/*` routes):

   ```json
   {
     "type": "error",
     "error": {
       "type": "invalid_request_error",
       "message": "Missing required parameter: 'model'"
     }
   }
   ```

   Standard error types: `invalid_request_error` (HTTP 400), `permission_error` (HTTP 403), `api_error` (HTTP 502/500).
   In `proxy` mode, use `geminiProxyConverter.convertGeminiErrorToClaudeError(rawErr, status)` for upstream 4xx/5xx responses.

2. **Google Gemini Error Format** (Applies strictly to `/v1beta/*` and `/v1/models/*:*` routes):

   ```json
   {
     "error": {
       "code": 400,
       "message": "Invalid JSON request body",
       "status": "INVALID_ARGUMENT"
     }
   }
   ```

   Standard error status codes: `INVALID_ARGUMENT` (HTTP 400), `PERMISSION_DENIED` (HTTP 403), `UNAVAILABLE` (HTTP 502/503).
   Never call `directPreprocessor.normalizeError(err)` on Gemini routes because it returns an Anthropic-formatted error object.

3. **Admin Management Error Format** (Applies strictly to `/api/admin/*` routes):
   ```json
   {
     "error": "Unauthorized: invalid admin key"
   }
   ```

---

### 2.5 Constraint 5: Data Sanitization & Storage Quotas

All persisted transaction data must be sanitized to avoid credential leaks and oversized SQLite/log rows:

1. **API Key Masking (`maskApiKey`)**:
   Retain first 6 and last 4 characters (`sk-ant...12ef`); keys shorter than 10 characters become `***`.
2. **URL Query Parameter Stripping (`stripKeyQueryParam`)**:
   Remove `?key=...` from Gemini URLs before forwarding/logging and pass credentials via `x-goog-api-key`.
3. **Multimedia Base64 Omission**:
   Base64 strings exceeding 256 bytes in `inlineData.data`, `inline_data.data`, or `source.data` must be replaced with `"[base64_data_omitted]"`.
4. **450KB Single-Row Storage Guard (`safeStringify`)**:
   Serialized fallback JSON fields stored in SQLite must stay within 450,000 characters via `safeStringify()`.

---

## 3. Architecture Layers & Modification Boundaries

| Layer                                    | Source Files                                                                                                        | Allowed Callees                                                             | Prohibited Modifications                                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 1: Entrance & Routing**          | `src/index.ts`, `src/routes/claudeDirectRoutes.ts`, `src/routes/geminiDirectRoutes.ts`, `src/routes/adminRoutes.ts` | Layers 2, 3, 4, 5, `src/utils/requestHelper.ts`                             | ❌ NEVER implement SWRR math directly in routes.<br>❌ NEVER block responses awaiting DB/file writes.                                                                                                      |
| **Layer 2: Configuration Center**        | `src/config/configManager.ts`                                                                                       | `CONFIG_KV`, `defaultConfig.json`                                           | ❌ NEVER write logs/metrics into `CONFIG_KV`.<br>❌ NEVER bypass JSON parse try-catch guards.                                                                                                              |
| **Layer 3: Upstream Management**         | `src/services/upstreamManager.ts`                                                                                   | Pure calculation on `UpstreamServerConfig[]`                                | ❌ NEVER perform HTTP fetches or DB queries inside `UpstreamManager`.                                                                                                                                      |
| **Layer 4: Protocol Preprocessing**      | `src/services/directPreprocessor.ts`, `src/services/geminiProxyConverter.ts`, `src/services/modelThinkingHelper.ts` | Pure transformations                                                        | ❌ NEVER perform I/O operations (`fetch`, KV, DB).<br>❌ NEVER mutate caller request objects in-place without cloning when shared.                                                                         |
| **Layer 5: Transaction Audit & Logging** | `src/services/transactionRecorder.ts`, `src/services/payloadLogger.ts`                                              | `DB`, `STORAGE_BUCKET`, `src/utils/requestHelper.ts`, `tokenUsageHelper.ts` | ❌ NEVER use multi-line SQL inside `db.exec()` (`LocalD1Database` executes statement-by-statement cleanly with single prepared/batch SQL).<br>❌ NEVER persist unsanitized API keys or >256B base64 media. |

---

## 4. Developer Workflows & Verification Checklist

All commands must be executed from the project root (`/Users/yogo/github/app-hub`):

```bash
# Run all unit and integration tests (Vitest)
npm test

# Run TypeScript compilation check across Server and UI
npm run typecheck

# Check Prettier formatting
npm run format:check

# Auto-format with Prettier
npm run format

# Full verification (typecheck + format check + Vitest)
npm run check

# Build UI bundle and run typecheck
npm run build

# Start local dev server (hot reload) / production build server
npm run dev:local
npm run start:build
```

> **Note**: Never run `npm run deploy` during development unless intentionally resetting the repo to `origin/main` for PM2 production deployment (`scripts/deploy.sh` runs `git reset --hard origin/main`).

### Pre-Flight Checklist

- [ ] `npm run typecheck` (`typecheck:server` + `typecheck:ui`) passes with zero errors.
- [ ] `npm run format:check` passes cleanly.
- [ ] `npm test` passes with zero skipped or weakened test assertions.
- [ ] `npm run build` compiles `dist/ui` cleanly when UI files are touched.
- [ ] Dual-protocol error formats, key masking, base64 omission, and non-blocking streaming are preserved.
