# AGENTS.md — AI Agent Engineering Standards & System Architecture Guidelines

> **Target Audience**: AI coding assistants and human developers contributing to `app-hub`.  
> **Core Principle**: Do not invent new architectural patterns. Preserve pure-Go (`CGO_ENABLED=0`) portability, strict dual-protocol fidelity, backward-compatible `./data` storage schemas, and verify all changes through automated checks.

---

## 1. Project Overview & Architectural Panorama

### 1.1 Project Mission & Gateway Topography

`app-hub` is a local LLM API gateway compiled as a **pure-Go (`CGO_ENABLED=0`) single binary** (`net/http`), paired with an embedded **React 18 + Vite 5 + Tailwind CSS** management console (`ui/`). It provides protocol preprocessing, intelligent multi-node load balancing, and zero-latency audit logging for **Anthropic Claude** and **Google Gemini** models.

It provides:

- **Dual-Protocol Direct & Proxy Routing**: Dedicated endpoints for Claude (`/v1/*`) and Gemini (`/v1beta/*` and `/v1/models/*:*`), supporting `direct` (native upstream) and `proxy` (Claude ↔ Gemini bidirectional translation) server modes.
- **Smooth Weighted Round-Robin (SWRR) Scheduling**: Weighted traffic distribution with immediate repeat tie-breaking and per-node API key rotation.
- **Three-Strike Circuit Breaker**: Fast failure isolation with 180s cooldown and HALF-OPEN probe recovery.
- **4-Tier Configuration Cascade**: Hot-reloading via `data/config.json` (`storage.KVStore`) → CLI/env overrides → process environment / `.env` → embedded `config/defaultConfig.json` (`internal/config/defaultConfig.json`), with a 5-second memory cache validated by file modification time (`ModTime`).
- **Zero-Blocking Stream Pipeline**: Immediate client Time-to-First-Byte (TTFB) via `io.Pipe` / tee stream wrapping in `internal/audit` and non-blocking background persistence drained cleanly by `Recorder.Drain()` on shutdown.
- **Embedded Management Console**: Built from `ui/` into `dist/ui`, synced to `internal/assets/dist`, and embedded via `//go:embed all:dist`.

### 1.2 Complete Package Index & Directory Responsibilities

| Path | Primary Architectural Responsibility | Layer |
| --- | --- | --- |
| `cmd/app-hub/main.go` | CLI entrypoint (`--host`, `--port`, `--data-dir`, `--env-file`, `--key`, `--version`), `.env` + env merging, embedded `time/tzdata`, scheduled daily log retention cleanup, graceful `SIGINT`/`SIGTERM` shutdown and `Recorder.Drain()`. | Runtime |
| `internal/storage/kv.go` | Atomic JSON/KV persistence (`data/config.json` for `runtime_config`, `data/kv/*.json` for other keys) with modification-time revision checks. | Runtime |
| `internal/storage/sqlite.go` | Pure-Go SQLite persistence (`modernc.org/sqlite`, `data/app-hub.sqlite`, WAL journal mode) and automatic `request_logs` schema migration (including legacy 19-column to 24-column upgrade). | Runtime |
| `internal/storage/logfs.go` | Filesystem transaction payload storage (`data/logs/{date}/{hour}/{filename}`) with safe path resolution and pruning. | Runtime |
| `internal/assets/assets.go` | `//go:embed all:dist` handler serving static UI bundles with immutable asset caching and SPA `index.html` fallback. | Runtime |
| `internal/httpapi/server.go` | `net/http` `ServeMux` router, global CORS, `/health`, route mounting (`/api/admin/*`, `/v1/*`, `/v1beta/*`, `/v1/models/*`), and SPA fallback. | Layer 1 |
| `internal/httpapi/claude.go` | Claude `/v1/messages`, `/v1/messages/count_tokens`, `GET /v1/models`, `GET /v1/models/{model_id}`; body validation, `direct`/`proxy` dispatch, and `audit.Recorder` invocation. | Layer 1 |
| `internal/httpapi/gemini.go` | Gemini `/v1beta/*` and `/v1/models/*`; query parameter `?key=` scrubbing, model/thinking rewrite, `GET /v1beta/models` thinking-tier expansion, and `audit.Recorder` invocation. | Layer 1 |
| `internal/httpapi/admin.go` | Administrative endpoints under `/api/admin/*`; `ADMIN_SECRET_KEY` auth middleware; `/status`, `/stats`, `/models`, `/config`, `/probe`, `/upstream/:index/toggle`, `/favicon`, `/logs`, and `/todos`. | Layer 1 |
| `internal/config/manager.go` | 4-tier config cascade, 5s cache + KV revision checks, `UpdateConfig` preserving legacy keys in `data/config.json`, effort/model mapping sync, and `#weight=...` URL fragment parsing. | Layer 2 |
| `internal/upstream/manager.go` | Upstream node selection and resilience; SWRR scheduling; 3-strike circuit breaker FSM; per-node API key round-robin rotation. | Layer 3 |
| `internal/preprocess/` | Model alias resolution, `-low`/`-medium`/`-high` effort handling, system fingerprint stripping, inline system reminder conversion, ephemeral pruning, historical thinking slimming, tool filtering, and Gemini thinking helpers. | Layer 4 |
| `internal/proxyconv/` | Bidirectional Claude ↔ Gemini request/response/SSE/error translation, JSON Schema sanitization, and 4096-entry LRU `ThoughtSignatureStore`. | Layer 4 |
| `internal/audit/recorder.go` | Non-blocking stream wrapping (`StreamDirectSSE`, `StreamProxyGeminiToClaudeSSE`, `RecordJSONResponse`), token usage extraction, and `WaitGroup`/`Drain` lifecycle. | Layer 5 |
| `internal/audit/logger.go` | Transaction audit engine: SSE parsing, SQLite `request_logs` queries, `data/logs/` JSON storage, 450KB truncation guard, 200-item memory fallback, retention pruning, and 3s stats cache + PST `today` reset. | Layer 5 |
| `internal/todo/service.go` | KV-backed admin todo CRUD (`admin_todos` -> `data/kv/admin_todos.json`). | Service |
| `internal/favicon/service.go` | SSRF-protected favicon discovery & resolution for Discover apps. | Service |
| `internal/types/types.go` | Canonical structs, configuration schemas, audit schemas, and error payloads. | Foundation |
| `internal/requtil/` | Client key extraction, `?key=` scrubbing, `MaskApiKey`, `NormalizeClaudeError` / `NormalizeGeminiError`, and token usage normalization helpers. | Foundation |
| `ui/` | React 18 + Vite 5 + Tailwind CSS SPA console built into `dist/ui`. | UI Console |
| `config/defaultConfig.json` | Canonical default gateway configuration synced into `internal/config/defaultConfig.json` at build time. | Config |
| `scripts/build-go.sh` & `Makefile` | Embedded asset sync, UI build orchestration, `CGO_ENABLED=0` cross-compilation, and `.tar.gz`/`.zip` release packaging. | Build |

---

## 2. Five Hard Engineering Constraints

Every AI agent modifying or extending `app-hub` must treat these five constraints as absolute, inviolable rules.

### 2.1 Constraint 1: Storage Topology, Parity & `CGO_ENABLED=0` Portability

Durable configuration and audit logs must remain 100% compatible with `./data` (`data/config.json`, `data/kv/admin_todos.json`, `data/app-hub.sqlite`, `data/logs/`) and compile cleanly with `CGO_ENABLED=0`:

1. **No CGO dependencies**: Database access uses pure-Go `modernc.org/sqlite`. Do not introduce CGO-only drivers or native shared libraries.
2. **Do not rely on in-memory state for durability**: Runtime caches (`ConfigManager` 5s cache, `UpstreamManager` circuit/key counters, `PayloadLogger` stats cache & 200-item memory fallback) are ephemeral.
3. **Configuration persistence via `storage.KVStore`**:
   - Storage key `runtime_config` maps to `data/config.json`; other keys map to `data/kv/<safeKey>.json`.
   - `ConfigManager.UpdateConfig()` must preserve existing/legacy top-level keys in `data/config.json` and invalidate its memory cache immediately.
4. **Transaction metadata & payloads via `storage.SQLiteDB` + `storage.LogFS`**:
   - `request_logs` stores indexed metadata and token counts; full sanitized JSON payloads go under `logs/{date}/{hour}/{mmss}_{txId}.json`.
   - Keep `EnsureSchema()` backward-compatible with older SQLite databases on disk.

---

### 2.2 Constraint 2: Zero-Blocking Streaming & Immediate TTFB

Gateway Time-to-First-Byte (TTFB) must never be delayed by logging, SSE parsing, or SQLite/file writes.

1. **Mandatory Stream Splitting**: Streaming responses use `audit.Recorder` (`StreamDirectSSE` or `StreamProxyGeminiToClaudeSSE`) so bytes flow to the `http.ResponseWriter` (with `http.Flusher` flushing) immediately while a background goroutine parses SSE events and persists the audit record.
2. **Never block client responses on DB/disk I/O**: Never wait for SQLite inserts or log JSON file writes before streaming or returning HTTP headers/body to the caller.
3. **Graceful Shutdown Drain**: Track async audit tasks inside `audit.Recorder` and drain via `Recorder.Drain(ctx)` before closing `SQLiteDB` on `SIGINT`/`SIGTERM`.

---

### 2.3 Constraint 3: Go Concurrency Safety, Strict Typing & Embedded Asset Sync

1. **Race-free concurrency**: Guard all shared mutable state (caches, circuit breakers, `ThoughtSignatureStore`, `UpstreamManager` counters, `ProbeCache`) with appropriate `sync.Mutex`/`sync.RWMutex` or atomic operations. `go test -race -count=1 ./...` must always pass.
2. **Avoid unnecessary `any`**: Use concrete structs in `internal/types` for config, logs, stats, todos, probes, and error responses; reserve `map[string]any` / `any` strictly for dynamic LLM JSON payloads.
3. **Embedded files are generated at build/test time**: `internal/assets/dist/` and `internal/config/defaultConfig.json` are gitignored copies synced by `scripts/build-go.sh --sync-only` (invoked automatically by `Makefile` targets `go-test`, `go-build`, `go-build-all`, and `go-run`). Edit canonical sources in `ui/` and `config/defaultConfig.json`, never only the synced copies.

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

   Use `requtil.NormalizeClaudeError(...)` (`invalid_request_error`, `permission_error`, `timeout_error`, `api_error`) and `proxyconv.ConvertGeminiErrorToClaudeError(...)` in `proxy` mode.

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

   Use `requtil.NormalizeGeminiError(...)`. Never emit Anthropic error shapes on Gemini routes.

3. **Admin Management Error Format** (Applies strictly to `/api/admin/*` routes):

   ```json
   {
     "error": "Unauthorized: invalid admin key"
   }
   ```

---

### 2.5 Constraint 5: Data Sanitization & Storage Quotas

All persisted transaction data must be sanitized to avoid credential leaks and oversized SQLite/log rows:

1. **API Key Masking (`requtil.MaskApiKey`)**: Retain first 6 and last 4 characters (`sk-ant...12ef`); keys shorter than 10 characters become `***`. Never log raw `ADMIN_SECRET_KEY` or upstream API keys to stdout/stderr or logs.
2. **URL Query Parameter Stripping (`requtil.StripKeyQueryParam`)**: Remove `?key=...` from Gemini URLs before forwarding/logging and pass credentials via `x-goog-api-key`.
3. **Multimedia Base64 Omission**: Base64 strings exceeding 256 bytes in `inlineData.data`, `inline_data.data`, or `source.data` must be replaced with `"[base64_data_omitted]"`.
4. **450KB Single-Row Storage Guard**: Serialized fallback JSON fields stored in SQLite must stay within `450,000` characters.

---

## 3. Architecture Layers & Modification Boundaries

| Layer | Packages | Allowed Callees | Prohibited Modifications |
| --- | --- | --- | --- |
| **Layer 1: Entrance & Routing** | `internal/httpapi/*` | Layers 2, 3, 4, 5, `internal/requtil`, `internal/todo`, `internal/favicon`, `internal/assets` | ❌ Never implement SWRR math directly in HTTP handlers.<br>❌ Never block HTTP responses awaiting DB/file writes. |
| **Layer 2: Configuration Center** | `internal/config` | `internal/storage` (`KVStore`), `internal/types`, `internal/preprocess` | ❌ Never write logs/metrics into `config.json`.<br>❌ Never drop unknown/legacy keys when updating `config.json`. |
| **Layer 3: Upstream Management** | `internal/upstream` | Pure state & calculation on `types.UpstreamServerConfig` | ❌ Never perform HTTP fetches or DB/filesystem queries inside `upstream.Manager`. |
| **Layer 4: Protocol Preprocessing** | `internal/preprocess`, `internal/proxyconv` | Pure transformations + in-memory `ThoughtSignatureStore` | ❌ Never perform network/DB/file I/O inside preprocessors or converters.<br>❌ Never mutate caller maps without deep/copy-on-write cloning. |
| **Layer 5: Transaction Audit & Logging** | `internal/audit` | `internal/storage`, `internal/requtil`, `internal/types` | ❌ Never persist unsanitized API keys or >256B base64 media. |

---

## 4. Developer Workflows & Verification Checklist

All commands must be executed from the repository root (`/Users/yogo/github/app-hub`):

```bash
# Sync embedded assets (dist/ui + config/defaultConfig.json) and run Go vet + race tests
make go-test

# Check Go formatting
gofmt -l cmd internal

# Typecheck and build Management UI
npm --prefix ui run typecheck
npm --prefix ui run build

# Build current-platform single binary -> release/app-hub
make go-build

# Cross-compile & package all release archives (.tar.gz / .zip + SHA256SUMS.txt)
make go-build-all

# Run local Go gateway from source
make go-run
```

> **Note**: Never modify or inspect/print secret values inside local `./data/`. When verifying against local data, use an isolated copy in a temporary directory.

### Pre-Flight Checklist

- [ ] `gofmt -l cmd internal` prints nothing.
- [ ] `make go-test` (`go vet ./... && go test -race -count=1 ./...`) passes across all packages.
- [ ] `npm --prefix ui run typecheck` and `npm --prefix ui run build` succeed when `ui/` files are touched.
- [ ] `bash scripts/build-go.sh --current` builds `./release/app-hub` cleanly (`CGO_ENABLED=0`).
- [ ] Dual-protocol error formats, key masking, `?key=` scrubbing, base64 omission, and non-blocking streaming are preserved.
