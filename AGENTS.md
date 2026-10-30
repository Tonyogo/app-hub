# AGENTS.md — AI Agent Engineering Standards & System Architecture Guidelines

> **Target Audience**: AI coding assistants (Cursor, Claude Code, GitHub Copilot, Codex, Windsurf, Devin, etc.) and human developers contributing to `app-hub`.  
> **Core Principle**: Do not invent new architectural patterns. Follow established Cloudflare Workers edge-native conventions, preserve strict dual-protocol fidelity, maintain backward compatibility, and verify all changes through automated checks.

---

## 1. Project Overview & Architectural Panorama

### 1.1 Project Mission & Gateway Topography

`app-hub` is a high-performance Cloudflare Workers edge gateway designed to provide direct proxying, protocol preprocessing, intelligent load balancing, and zero-latency audit logging for Anthropic Claude and Google Gemini models.

The edge gateway operates inside Cloudflare's globally distributed V8 isolate runtime, fronted by a typed Hono application framework. It provides:

- **Dual-Protocol Direct Routing**: Dedicated endpoints for Claude (`/v1/*`) and Gemini (`/v1beta/*` and `/v1/models/*:*`).
- **Smooth Weighted Round-Robin (SWRR) Scheduling**: Nginx-grade traffic distribution with model-aware state isolation and immediate repeat tie-breaking.
- **Three-Strike Circuit Breaker**: Fast failure isolation with 180s cooldown and HALF-OPEN probe recovery.
- **4-Tier Configuration Cascade**: Dynamic hot-reloading via Cloudflare KV (`CONFIG_KV: runtime_config`) with 5-second in-memory caching.
- **Zero-Blocking Stream Pipeline**: Immediate client Time-to-First-Byte (TTFB) via `upstreamRes.body.tee()` and non-blocking background transaction auditing via `c.executionCtx.waitUntil()`.
- **Integrated SPA Management Console**: Built with React 18, Vite 5, and Tailwind CSS, served directly via Cloudflare Assets (`ASSETS` binding).

### 1.2 Complete File Index & Directory Responsibilities

| File Path                             | Primary Architectural Responsibility                                                                                                                                                                                                                                                                             | Layer      |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `src/index.ts`                        | Edge gateway entrypoint; Hono app initialization; global CORS; route mounting (`/api/admin`, `/v1`, `/v1beta`, `/v1/models/:modelAndMethod`); Cloudflare Assets SPA static fallback (`*`).                                                                                                                       | Layer 1    |
| `src/config/configManager.ts`         | 4-tier configuration cascade (KV -> Worker Env -> `defaultConfig.json` -> code defaults); 5000ms memory cache TTL; KV hot-reload write; effort level & model mapping bidirectional synchronization; URL hash fragment upstream parsing.                                                                          | Layer 2    |
| `src/routes/claudeDirectRoutes.ts`    | Anthropic Claude direct proxy; handles `/v1/messages`, `/v1/messages/count_tokens`, `GET /v1/models`, and `GET /v1/models/:model_id`; model validation; stream splitting; response dispatch.                                                                                                                     | Layer 1    |
| `src/routes/geminiDirectRoutes.ts`    | Google Gemini direct proxy; handles `/v1beta/*` and `/v1/models/*:*`; query parameter sanitization (`?key=`); model rewriting; stream splitting; response dispatch.                                                                                                                                              | Layer 1    |
| `src/routes/adminRoutes.ts`           | Administrative API routes under `/api/admin/*`; `x-admin-key` authentication middleware; telemetry (`/status`), time-series statistics (`/stats`), allowed models (`/models`), KV hot-updates (`/config`), and transaction log inspection (`/logs`).                                                             | Layer 1    |
| `src/services/upstreamManager.ts`     | Upstream server selection and load balancing; model support matching (base model & `-high` suffix); SWRR algorithm implementation; 3-strike circuit breaker FSM; server API key pool rotation.                                                                                                                   | Layer 3    |
| `src/services/directPreprocessor.ts`  | Protocol request preprocessing; model alias resolution; system prompt fingerprint cleaning; ephemeral message pruning; historical thinking block slimming; inline system message conversion to `<system-reminder>` blocks; tool filtering.                                                                       | Layer 4    |
| `src/services/modelThinkingHelper.ts` | Model thinking suffix parsing (`-high`); Gemini `thinkingConfig` injection (`includeThoughts: true`, `thinkingBudget: 24576`).                                                                                                                                                                                   | Layer 4    |
| `src/services/payloadLogger.ts`       | Transaction audit and logging engine; SSE stream parsing (`parseSseStreamToEvents`); zero-migration D1 SQLite bootstrapping (`request_logs`); single-row 450KB truncation guard; in-memory 200-item ring buffer fallback; timezone-aware retention pruning.                                                      | Layer 5    |
| `src/types/index.ts`                  | Central TypeScript definitions; Cloudflare `Env` bindings; `RuntimeConfig` interfaces; protocol request/response structures; database records; telemetry schemas.                                                                                                                                                | Foundation |
| `src/utils/requestHelper.ts`          | Edge utility functions; client API key extraction (`extractClientKey`); URL query sanitization (`stripKeyQueryParam`); background task scheduling (`scheduleBackgroundTask`); credential masking (`maskApiKey`); recursive payload sanitization (`sanitizeData`); Claude error normalization (`normalizeError`). | Foundation |
| `ui/`                                 | React 18 + Vite 5 + Tailwind CSS SPA console; 17 modular UI components across `chat/`, `dashboard/`, `theme/`, and modal dialogues; compiled into `dist/ui` for Cloudflare Assets deployment.                                                                                                                    | UI Console |

---

## 2. Five Hard Engineering Constraints

Every AI agent modifying or extending `app-hub` must treat these five constraints as absolute, inviolable rules.

### 2.1 Constraint 1: Edge Statelessness & Storage Topology

Cloudflare Workers execute within ephemeral V8 isolates distributed across hundreds of global Anycast edge locations. Isolates are started, suspended, and recycled unpredictably.

```
┌────────────────────────────────────────────────────────────────────────┐
│ Global Client Requests (Anycast POPs Worldwide)                       │
└──────────────────┬─────────────────────────────────┬───────────────────┘
                   │                                 │
                   ▼                                 ▼
┌──────────────────────────────────────┐ ┌──────────────────────────────────────┐
│ Cloudflare Edge Isolate A            │ │ Cloudflare Edge Isolate B            │
│  - memoryCache (TTL 5000ms)          │ │  - memoryCache (TTL 5000ms)          │
│  - circuitMap (isolate-local)        │ │  - circuitMap (isolate-local)        │
│  - keyCounters (isolate-local)       │ │  - keyCounters (isolate-local)       │
└──────────────────┬───────────────────┘ └──────────────────┬───────────────────┘
                   │                                        │
                   ├──────────────────┬──────────────────┬──┴──────────────────┤
                   ▼                  ▼                  ▼                     ▼
┌───────────────────────────┐ ┌────────────────┐ ┌────────────────┐ ┌──────────────────────┐
│ Cloudflare KV Namespace   │ │ Cloudflare D1  │ │ Cloudflare R2  │ │ Cloudflare Assets    │
│ Binding: CONFIG_KV        │ │ Binding: DB    │ │ Binding:       │ │ Binding: ASSETS      │
│ Key: "runtime_config"     │ │   (Fallback:   │ │ STORAGE_BUCKET │ │ Directory:           │
│ (Global Persistent Conf)  │ │    LOGS_DB)    │ │ Bucket: app-hub│ │   dist/ui            │
│                           │ │ Table: req_logs│ │ (Full Payloads)│ │ (Compiled Static SPA)│
└───────────────────────────┘ └────────────────┘ └────────────────┘ └──────────────────────┘
```

#### Rules for AI Agents:

1. **Never persist durable business state in in-memory variables**: Module-level maps and variables (`memoryCache`, `circuitMap`, `keyCounters`, `memoryStore`) are ephemeral local caches. When an isolate is recycled, all in-memory data is lost.
2. **Configuration must be read from and written to Cloudflare KV**:
   - Binding: `c.env.CONFIG_KV` (configured via `CONFIG_KV` namespace in `wrangler.toml`).
   - Storage Key: `runtime_config`.
   - In-memory cache TTL: 5000ms (`CACHE_TTL_MS`). Any write must call `env.CONFIG_KV.put('runtime_config', ...)` and invalidate the local cache (`this.memoryCache = null`).
3. **Transaction metadata and payloads must be stored in Cloudflare D1 and R2**:
   - D1 Index Binding: `c.env.DB` (configured via `d1_databases` in `wrangler.toml`, with `c.env.LOGS_DB` fallback). SQLite Table: `request_logs`. Stores lightweight 19-column structured metadata (~200 bytes/row, zero JSON blobs) for fast pagination and aggregation.
   - R2 Storage Binding: `c.env.STORAGE_BUCKET` (configured via `r2_buckets` in `wrangler.toml`, bucket: `app-hub`). Stores full sanitized transaction payload JSON objects under `logs/{date}/{hour}/{filename}` with single-copy response deduplication.
   - Fallback: If `c.env.DB` and `c.env.STORAGE_BUCKET` are undefined (e.g. lightweight unit testing or unconfigured development), `PayloadLogger` safely buffers records in an isolate-local 200-item ring buffer (`this.memoryStore`). Do NOT rely on this memory buffer for production persistence.

---

### 2.2 Constraint 2: Zero-Blocking Streaming & Immediate TTFB

Gateway Time-to-First-Byte (TTFB) is the single most critical performance indicator. The edge gateway must NEVER buffer streaming responses before forwarding chunks to the client.

```
Upstream LLM Server
       │
       ▼ (HTTP 200 Streaming Chunked SSE)
upstreamRes.body.tee()
       ├──► [clientStream] ──► Immediate: return new Response(clientStream, headers)
       │                                   └──► Client receives TTFB in < 2ms!
       │
       └──► [logStream]    ──► Deferred: scheduleBackgroundTask(c, logTask)
                                           └──► c.executionCtx.waitUntil(logTask)
                                                 ├── parseSseStreamToEvents()
                                                 ├── sanitizeData()
                                                 └── D1.prepare("INSERT...").run()
```

#### Rules for AI Agents:

1. **Mandatory Stream Splitting via `.tee()`**:
   When an upstream response is a stream (`text/event-stream` or `:streamGenerateContent`), immediately invoke:
   ```ts
   const [clientStream, logStream] = upstreamRes.body.tee();
   ```
2. **Immediate Client Return**:
   Return `new Response(clientStream, { status: upstreamRes.status, headers: resHeaders })` immediately. Never perform `await` operations on database writes, token calculations, or log aggregations before returning `Response(clientStream)`.
3. **Audit Execution via `scheduleBackgroundTask` / `waitUntil`**:
   Offload audit logging and SSE parsing to the background using `scheduleBackgroundTask(c, logTask)`. Under the hood, this delegates directly to `c.executionCtx.waitUntil(task)`:
   ```ts
   // src/utils/requestHelper.ts
   export function scheduleBackgroundTask(
     c: Context<{ Bindings: Env }>,
     task: Promise<void>
   ): void {
     try {
       if (c?.executionCtx && typeof c.executionCtx.waitUntil === 'function') {
         c.executionCtx.waitUntil(task);
       } else {
         task.catch(() => {});
       }
     } catch {
       task.catch(() => {});
     }
   }
   ```
   This ensures the Cloudflare Workers runtime keeps the background promise alive until completion without delaying the client's HTTP response.

---

### 2.3 Constraint 3: TypeScript Strict Typing & Type Safety

`app-hub` enforces strict type checking across both the edge worker (`src/`) and UI (`ui/src/`).

#### Rules for AI Agents:

1. **Absolute Prohibition of `any` in New Code**:
   Never introduce `any` into new functions, interfaces, or type signatures. Existing legacy usages of `any` in `src/types/index.ts` and route catch blocks are slated for deprecation and must NOT be propagated.
2. **Use Discriminated Unions for Protocols**:
   Represent protocol messages and SSE events as discriminated unions with distinct `type` or `role` fields (e.g. `ClaudeContentBlock = TextBlock | ThinkingBlock | RedactedThinkingBlock | ToolUseBlock`).
3. **Use `unknown` with Type Guards for External Payloads**:
   When parsing client JSON bodies (`await c.req.json()`) or KV JSON strings, type the initial result as `unknown` and validate fields using custom type guard functions or structural assertions before use.
4. **Explicit Return Types**:
   All public methods in services (`ConfigManager`, `UpstreamManager`, `DirectPreprocessor`, `PayloadLogger`) must declare explicit return types.
5. **Centralize Type Definitions in `src/types/index.ts`**:
   All domain entities, Cloudflare bindings, gateway request options, and configuration schemas must reside in or be re-exported from `src/types/index.ts`. Do not define ad-hoc interfaces across multiple utility files.

---

### 2.4 Constraint 4: Dual-Protocol Error Responses & Protocol Fidelity

The gateway proxies two distinct protocol standards. Client SDKs (such as `@anthropic-ai/sdk` and `@google/genai`) strictly validate error response shapes. Returning the wrong error format causes client SDK deserialization crashes.

#### Protocol Error Shape Specifications:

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

2. **Google Gemini Error Format** (Applies strictly to `/v1beta/*` and `/v1/models/*:*` routes):

   ```json
   {
     "error": {
       "code": 403,
       "message": "Model 'claude-3-opus' is not supported by any configured upstream server.",
       "status": "PERMISSION_DENIED"
     }
   }
   ```

   Standard error status codes: `INVALID_ARGUMENT` (HTTP 400), `PERMISSION_DENIED` (HTTP 403), `UNAVAILABLE` (HTTP 502/503).

3. **Admin Management Error Format** (Applies strictly to `/api/admin/*` routes):
   ```json
   {
     "error": "Unauthorized: invalid admin key"
   }
   ```

> ⚠️ **Critical Protocol Fidelity Alert**:  
> In `src/routes/geminiDirectRoutes.ts:235`, catch blocks must NEVER call `directPreprocessor.normalizeError(err)`, because `normalizeError` returns the Anthropic `{ type: 'error', error: ... }` object! Always construct or use a Gemini-compliant error structure (`{ error: { code, message, status } }`) on Gemini endpoints.

---

### 2.5 Constraint 5: Data Sanitization & Storage Quotas

To prevent credential leakage in logs and avoid SQLite row limit exceptions in Cloudflare D1, all audit data must be sanitized before persistence.

#### Rules for AI Agents:

1. **API Key Masking (`maskApiKey`)**:
   Keys must be masked retaining the first 6 characters and last 4 characters, with middle characters replaced by `...` (e.g. `sk-ant03-ab...12ef`). Keys shorter than 10 characters must be completely masked as `***`.
2. **URL Query Parameter Stripping (`stripKeyQueryParam`)**:
   For Gemini requests containing credentials in URL parameters (`?key=AIzaSy...`), the query parameter must be removed from the request URL before logging or forwarding, and forwarded strictly via the `x-goog-api-key` header.
3. **Multimedia Base64 Truncation**:
   In `sanitizeData`, multimedia base64 strings exceeding 256 bytes (e.g. in `inlineData.data` or `source.data`) must be replaced with the string `"[base64_data_omitted]"`.
4. **450KB Single-Row Storage Guard (`safeStringify`)**:
   Cloudflare D1 rows have strict size limits. Any JSON string serialized for SQLite storage (`client_req`, `gem_req`, `gem_res`, `claude_res`) must pass through `safeStringify()`. If the serialized string exceeds 450,000 characters, it must be safely sliced and wrapped:
   ```ts
   // src/services/payloadLogger.ts
   if (str.length > 450_000) {
     return JSON.stringify({ _truncated: true, preview: str.slice(0, 450_000) });
   }
   ```

---

## 3. Architecture Layers & Modification Boundaries

To maintain clean separation of concerns, the system is organized into five distinct architectural layers. AI agents must respect the caller/callee contracts and prohibited modifications for each layer.

```
┌────────────────────────────────────────────────────────────────────────┐
│ Layer 1: Entrance & Routing (src/index.ts, src/routes/*)               │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Layer 2: Configuration Center (src/config/configManager.ts)            │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Layer 3: Upstream Management & Resilience (src/services/upstreamManager)│
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Layer 4: Protocol Preprocessing (src/services/directPreprocessor.ts &   │
│                                  src/services/modelThinkingHelper.ts)  │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Layer 5: Transaction Audit & Logging (src/services/payloadLogger.ts)   │
└────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Layer Matrix & Boundaries

| Layer                                    | Source Files                                                                                                        | Primary Responsibilities                                                                                                                                           | Allowed Callees                                                                        | Prohibited Modifications                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 1: Entrance & Routing**          | `src/index.ts`, `src/routes/claudeDirectRoutes.ts`, `src/routes/geminiDirectRoutes.ts`, `src/routes/adminRoutes.ts` | Route dispatch, HTTP header extraction, auth verification, stream teeing, response dispatch.                                                                       | Layers 2, 3, 4, 5, `src/utils/requestHelper.ts`                                        | ❌ NEVER implement SWRR load balancing calculations directly in route handlers.<br>❌ NEVER execute synchronous `await` database writes.<br>❌ NEVER mutate global variables.                     |
| **Layer 2: Configuration Center**        | `src/config/configManager.ts`                                                                                       | 4-tier config resolution, KV read/write, memory caching (5s TTL), effort level auto-sync, upstream URL fragment parsing.                                           | Cloudflare `CONFIG_KV`, `defaultConfig.json`                                           | ❌ NEVER write transaction logs or metrics into KV.<br>❌ NEVER bypass JSON parse try-catch guards on KV retrieval.<br>❌ NEVER perform network fetch calls to upstream LLM APIs.                 |
| **Layer 3: Upstream Management**         | `src/services/upstreamManager.ts`                                                                                   | Upstream candidate filtering, SWRR algorithm, circuit breaker FSM (Closed/Open/Half-Open), API key rotation.                                                       | Pure calculation, receives `UpstreamServerConfig[]`                                    | ❌ NEVER assume in-memory circuit breaker state is synchronized across isolates.<br>❌ NEVER perform direct HTTP fetches or database queries inside UpstreamManager.                              |
| **Layer 4: Protocol Preprocessing**      | `src/services/directPreprocessor.ts`, `src/services/modelThinkingHelper.ts`                                         | Model alias mapping, `-high` thinking budget injection, system fingerprint stripping, ephemeral message pruning, thinking block slimming, inline system reminders. | Pure transformations                                                                   | ❌ NEVER perform I/O operations (no `fetch`, no KV, no D1).<br>❌ NEVER mutate original incoming request objects without deep cloning (`structuredClone`).                                        |
| **Layer 5: Transaction Audit & Logging** | `src/services/payloadLogger.ts`                                                                                     | SSE parsing, D1 SQLite batch bootstrapping, transaction insertion, single-copy R2 payload storage, retention cleanup, stats aggregation.                           | Cloudflare `DB` / `LOGS_DB`, Cloudflare `STORAGE_BUCKET`, `src/utils/requestHelper.ts` | ❌ NEVER use multi-line SQL with `db.exec()` (D1 newline bug).<br>❌ NEVER persist unsanitized payloads containing raw API keys or Base64 images >256B.<br>❌ NEVER block route response returns. |

---

## 4. Critical Anti-Patterns & Pitfalls for AI Agents

When implementing features or bug fixes, AI agents must avoid these seven critical anti-patterns:

### Anti-Pattern 1: Synchronous `await saveTransaction()` Blocking TTFB

- **Bad Code**:
  ```ts
  // ❌ BAD: Delays client TTFB by 50-300ms waiting for D1 SQLite insertion
  const upstreamRes = await fetch(targetUrl, fetchOptions);
  await payloadLogger.saveTransaction(c.env, logData);
  return upstreamRes;
  ```
- **Good Code**:
  ```ts
  // ✅ GOOD: Returns response instantly, offloads audit to executionCtx.waitUntil
  const upstreamRes = await fetch(targetUrl, fetchOptions);
  const [clientStream, logStream] = upstreamRes.body.tee();
  const logTask = (async () => {
    const events = await parseSseStreamToEvents(logStream);
    await payloadLogger.saveTransaction(c.env, { ...logData, claudeRes: events });
  })();
  scheduleBackgroundTask(c, logTask);
  return new Response(clientStream, { status: upstreamRes.status, headers: resHeaders });
  ```

---

### Anti-Pattern 2: Direct Stream Reading Without `.tee()`

- **Bad Code**:
  ```ts
  // ❌ BAD: Consumes the stream before returning to client; client gets empty stream!
  const upstreamRes = await fetch(targetUrl, fetchOptions);
  const text = await upstreamRes.text();
  await payloadLogger.saveTransaction(c.env, { res: text });
  return new Response(text, { status: upstreamRes.status });
  ```
- **Good Code**:
  ```ts
  // ✅ GOOD: Splits the stream into two independent branches
  const [clientStream, logStream] = upstreamRes.body.tee();
  scheduleBackgroundTask(c, consumeAndLog(logStream));
  return new Response(clientStream, { status: upstreamRes.status, headers: resHeaders });
  ```

---

### Anti-Pattern 3: Multi-Line SQL with `db.exec()` Triggering D1 Syntax Errors

- **Bad Code**:
  ```ts
  // ❌ BAD: Cloudflare D1 splits db.exec() statements by newline (\n),
  // causing "SQLITE_ERROR: incomplete input" syntax errors!
  await db.exec(`
    CREATE TABLE IF NOT EXISTS request_logs (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_logs ON request_logs(timestamp);
  `);
  ```
- **Good Code**:
  ```ts
  // ✅ GOOD: Execute individual prepared statements or use db.batch() with single-line SQL
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS request_logs (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL)'
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON request_logs(timestamp)'),
  ]);
  ```

---

### Anti-Pattern 4: Cross-Protocol Error Format Leakage

- **Bad Code**:
  ```ts
  // ❌ BAD: In Gemini route catch block, calling normalizeError() returns Anthropic format!
  // Google Gemini SDK will crash attempting to parse this!
  } catch (err: any) {
    return c.json(directPreprocessor.normalizeError(err), 502);
  }
  ```
- **Good Code**:
  ```ts
  // ✅ GOOD: Return Google Gemini standard error shape on Gemini endpoints
  } catch (err: any) {
    return c.json({
      error: {
        code: 502,
        message: err?.message || 'Upstream service error',
        status: 'UNAVAILABLE'
      }
    }, 502);
  }
  ```

---

### Anti-Pattern 5: Storing Durable State in In-Memory Variables

- **Bad Code**:
  ```ts
  // ❌ BAD: Mutating an in-memory variable for configuration
  let globalAdminKey = 'default-key';
  app.post('/api/admin/key', async (c) => {
    globalAdminKey = (await c.req.json()).key; // Lost on next request to another isolate!
    return c.json({ success: true });
  });
  ```
- **Good Code**:
  ```ts
  // ✅ GOOD: Persist in Cloudflare KV so all global isolates observe the update
  app.post('/api/admin/key', async (c) => {
    const { key } = await c.req.json();
    await configManager.updateConfig(c.env, { adminSecretKey: key });
    return c.json({ success: true });
  });
  ```

---

### Anti-Pattern 6: Bypassing `sanitizeData` Causing Key Leakage or D1 Row Overflow

- **Bad Code**:
  ```ts
  // ❌ BAD: Saving raw client request with unmasked API keys and 5MB image base64 data
  await db
    .prepare('INSERT INTO request_logs (client_req) VALUES (?)')
    .bind(JSON.stringify(rawClientReq))
    .run();
  ```
- **Good Code**:
  ```ts
  // ✅ GOOD: Sanitize keys, truncate base64 multimedia >256B, and enforce 450KB row limit
  const sanitized = sanitizeData(rawClientReq);
  const payloadString = safeStringify(sanitized);
  await db.prepare('INSERT INTO request_logs (client_req) VALUES (?)').bind(payloadString).run();
  ```

---

### Anti-Pattern 7: Modifying Existing Test Assertions to Bypass Failures

- **Bad Code**:
  ```ts
  // ❌ BAD: Weakening or deleting existing assertions in tests/ to hide regressions
  // expect(res.status).toBe(200); -> // expect(res.status).toBe(200);
  ```
- **Good Code**:
  ```ts
  // ✅ GOOD: Fix the underlying implementation in src/ to satisfy existing test contracts.
  // Existing tests represent verified system invariants.
  ```

---

## 5. Developer Workflows & Verification Checklist

AI agents must execute verification commands and validate their changes against this checklist before concluding any task.

### 5.1 Command Matrix

All commands must be executed from the project root (`/Users/yogo/github/app-hub`):

```bash
# 1. Run all unit and integration test suites (Vitest in Node environment)
npm test

# 2. Run TypeScript compilation check across Worker and Frontend
npm run typecheck

# 3. Check Prettier code formatting compliance
npm run format:check

# 4. Automatically reformat code with Prettier
npm run format

# 5. Full integrated verification pipeline (Typecheck + Format + Vitest)
npm run check

# 6. Build UI SPA and run typecheck
npm run build
```

### 5.2 Pre-Flight Checklist for AI Agents

Before declaring any coding task complete or handing off work, verify each item:

- [ ] **Type Safety Verified**: `npm run typecheck` passes with zero errors in both Worker (`src/`) and UI (`ui/src/`).
- [ ] **No `any` Added**: No new instances of `any` have been introduced; all parameters, return types, and payloads are explicitly typed.
- [ ] **Code Formatted**: `npm run format:check` reports `All matched files use Prettier code style!`.
- [ ] **All Test Suites Passing**: `npm test` runs all 7 test files and all 31+ test cases pass cleanly without skipped or commented-out assertions.
- [ ] **Zero-Blocking TTFB Maintained**: No synchronous `await` on database, KV, or log parsing operations blocks `Response(clientStream)`.
- [ ] **Dual-Protocol Fidelity Enforced**: Claude routes return `{ type: 'error', error: ... }`; Gemini routes return `{ error: { code, message, status } }`.
- [ ] **Data Sanitization Applied**: Sensitive keys are masked (`maskApiKey`), `?key=` parameters are stripped from URLs, base64 payloads >256B are omitted, and single-row SQLite payloads are constrained via `safeStringify`.
- [ ] **Edge Statelessness Respected**: No business state relies on in-memory persistence across isolates; configuration uses `CONFIG_KV` and transactions use `DB` (D1) + `STORAGE_BUCKET` (R2).
