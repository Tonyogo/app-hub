# `app-hub` — Cloudflare Workers Edge LLM Gateway

A high-performance, stateless, edge LLM API gateway running natively on **Cloudflare Workers**.

Features **Direct Mode (`direct`)** multi-node routing for **Anthropic Claude (`/v1/*`)** and **Google Gemini (`/v1beta/*`)**, paired with **Cloudflare KV** dynamic hot-reload configuration, **Cloudflare D1** zero-latency model request transaction logging, and a focused **React Web Console** hosted via Workers Static Assets.

📖 **Documentation**:

- [Contributing Guidelines](CONTRIBUTING.md)

---

## Features

- **Edge Direct Routing (`direct`)**:
  - **Claude API (`/v1/messages`, `/v1/messages/count_tokens`, `/v1/models`)**: In-place model alias resolution, `-high` effort configuration, system prompt fingerprint stripping (`stripSystemFingerprints`), custom instructions, ephemeral message filtering, and zero-buffer streaming SSE.
  - **Gemini API (`/v1beta/*`, `/v1/models/*:*`)**: Dynamic model alias routing, `-high` thinking budget injection, and strict header-based auth (`x-goog-api-key`) with automatic query parameter `?key=` scrubbing.
- **Zero-Latency Transaction Logging & Inspector (Cloudflare D1 Index + R2 Object Storage Hybrid)**:
  - **Zero client TTFB latency**: Background persistence inside `c.executionCtx.waitUntil(...)`. Streaming SSE responses branch via `upstreamRes.body.tee()` so client streaming is never blocked.
  - **Hybrid Persistence & Fallback**: Stores lightweight index metadata (~200 bytes/row) in Cloudflare D1 (`DB` binding, with `LOGS_DB` fallback) and full sanitized JSON payloads once in Cloudflare R2 (`STORAGE_BUCKET` binding). Gracefully falls back to a 200-item in-memory ring buffer when bindings are unbound.
  - **Single-Copy Response & Protocol Neutrality**: Canonical payload fields (`clientRequest`, `upstreamRequest`, `response`, `originalModel`, `targetModel`, `serverName`, `protocol`) eliminate redundant duplicate responses in storage.
  - **Retention Lifecycle**: Daily debounced retention pruning (`logRetentionDays`, default 7 days) performed asynchronously in the background across both D1 rows and R2 objects.
- **Dynamic Configuration via Cloudflare KV (`CONFIG_KV`)**:
  - Hot-reloads configuration changes without redeploying Worker code.
  - 5-second isolate memory caching with graceful in-memory fallback for local development and testing.
- **Multi-Node Upstream Cluster Management**:
  - Smooth Weighted Round-Robin (SWRR) traffic distribution.
  - Per-node `allowedModels` filtering (with dual-direction matching and `-high` base model support).
  - Per-node `apiKeys` pool round-robin rotation (falling back to client keys).
  - 3-strike circuit breaker (isolates failing nodes for 180 seconds, with automatic recovery and all-isolated fallback).
- **Interactive Web Console (`ui/`)**:
  - **Dashboard**: Real-time traffic split bar, effort profile switcher (`low` / `medium` / `high`), and node health status cards.
  - **Playground**: Interactive streaming API testbench for Claude and Gemini endpoints.
  - **LogsView (Request Inspector)**:
    - Master list with date/hour hierarchy selectors, status filtering (`2xx`, `4xx`, `5xx`), and instant keyword search.
    - **Payload Tab**: 2-column side-by-side comparison of client original request (`client_req`) and upstream preprocessed request (`gem_req`), with JSON tree / raw view and cURL generators.
    - **Response Tab**: Unified inspector supporting `SseStreamPreview` with chunk timeline, token count estimation, thinking chain preview, and typewriter playback simulation.
    - **Chat Tab**: Full multi-turn conversation reconstruction with system instructions, `ThinkingBlock`, `ToolCallCard`, and Markdown formatting.
  - **Configuration Modal**: Web management for nodes, effort model mappings, prompt filters, and logging toggles.

---

## Architecture

```
                    ┌──────────────────────────────────────────────┐
                    │          Cloudflare Workers Edge             │
                    │                                              │
Client Request ───> │  Hono Router (src/index.ts)                  │
                    │    ├── /api/admin/*   ──> adminRoutes.ts     │
                    │    ├── /v1/*          ──> claudeDirectRoutes │
                    │    ├── /v1beta/*      ──> geminiDirectRoutes │
                    │    └── *              ──> Static Assets (UI) │
                    │                                              │
                    │  ConfigManager (Env + Cloudflare KV)         │
                    │  PayloadLogger (Cloudflare D1 + Memory Store)│
                    │  DirectPreprocessor (In-place transforms)    │
                    │  UpstreamManager (SWRR + Circuit Breaker)    │
                    └──────────────────────┬───────────────────────┘
                                           │
                     ┌─────────────────────┴─────────────────────┐
                     ▼                                           ▼
          [Direct Upstream Node A]                    [Direct Upstream Node B]
          Anthropic Claude API                        Google Gemini API
```

---

## Configuration

### Environment Variables & Cloudflare Bindings (`wrangler.toml`)

| Variable / Binding          | Type       | Description                                                          | Default                                                |
| --------------------------- | ---------- | -------------------------------------------------------------------- | ------------------------------------------------------ |
| `GEMINI_BASE_URL`           | Env Var    | Upstream servers list (comma-separated with `#weight=...&name=...`)  | `https://generativelanguage.googleapis.com`            |
| `ADMIN_SECRET_KEY`          | Env Var    | Secret key required to access `/api/admin/*` and update KV           | `""` (unauthenticated)                                 |
| `EFFORT_LEVEL`              | Env Var    | Default effort profile: `low`, `medium`, or `high`                   | `medium`                                               |
| `MODEL_MAPPINGS`            | Env Var    | JSON object mapping model aliases per effort level                   | `{}`                                                   |
| `ENABLE_TRANSACTION_LOGS`   | Env Var    | Toggle transaction logging (`"true"` / `"false"`)                    | `"true"`                                               |
| `LOG_RETENTION_DAYS`        | Env Var    | Number of days to retain transaction logs (1–90)                     | `"7"`                                                  |
| `IGNORED_TOOLS`             | Env Var    | Comma-separated tool names to filter from requests                   | `Artifact,ArtifactCheck,ArtifactData,ArtifactComments` |
| `CUSTOM_SYSTEM_INSTRUCTION` | Env Var    | Global instructions appended to system prompts                       | `""`                                                   |
| `STRIP_SYSTEM_FINGERPRINTS` | Env Var    | Remove `x-anthropic-billing-header` and OS fingerprints              | `true`                                                 |
| `UPSTREAM_TIMEOUT_MS`       | Env Var    | Upstream request timeout in milliseconds                             | `180000` (3 minutes)                                   |
| `CONFIG_KV`                 | KV Binding | Cloudflare KV namespace for dynamic runtime configuration            | Required in prod                                       |
| `DB`                        | D1 Binding | Primary Cloudflare D1 database (`app-hub`) for transaction index     | Optional (fallback to `LOGS_DB` / memory)              |
| `STORAGE_BUCKET`            | R2 Binding | Primary Cloudflare R2 bucket (`app-hub`) for full payload JSON blobs | Optional (memory fallback)                             |
| `LOGS_DB`                   | D1 Binding | Legacy Cloudflare D1 database binding for backward compatibility     | Optional (fallback to memory)                          |

### Upstream Server URL Syntax

```text
https://node1.example.com#weight=3&name=Primary&models=claude-sonnet-4-5,gemini-2.5-pro&keys=key1|key2
```

---

## API Routes

### Gateway Endpoints

- `POST /v1/messages`: Claude direct completions and streaming.
- `POST /v1/messages/count_tokens`: Claude token counting.
- `GET /v1/models`: List available Claude models.
- `ALL /v1beta/*`: Gemini API proxying with key scrubbing.
- `ALL /v1/models/*:*`: Gemini-style endpoints under `/v1`.
- `GET /health`: Healthcheck endpoint.

### Admin & Inspector Endpoints (Protected by `ADMIN_SECRET_KEY`)

- `GET /api/admin/status`: Cluster and runtime configuration status.
- `GET /api/admin/models`: Aggregate list of allowed and mapped models.
- `POST /api/admin/config`: Hot-update configuration stored in KV.
- `GET /api/admin/logs`: Paginated transaction log list with date/hour counts (`?page=1&limit=50&date=YYYY-MM-DD&hour=HH`).
- `GET /api/admin/logs/:date/:hour/:filename`: Full transaction record with parsed request and response payloads.
- `DELETE /api/admin/logs`: Clear all stored logs (or filter by `?date=YYYY-MM-DD`).

---

## Development & Testing

```bash
# Install root and UI dependencies
npm install
npm --prefix ui install

# Run unit and integration tests (Vitest)
npm test

# Run tests in watch mode
npm run test:watch

# Typecheck TypeScript (Worker & UI)
npm run typecheck

# Check code formatting (Prettier)
npm run format:check
npm run format

# Full verification (typecheck + format check + all tests)
npm run check

# Build UI and verify typecheck
npm run build

# Start local Wrangler dev server
npm run dev

# Local standalone deployment (build UI & start local server)
npm run deploy

# Deploy to Cloudflare Workers
npm run deploy:cf
```

For coding standards, PR requirements, and architecture specifications, please refer to:

- [Architecture Specification](docs/ARCHITECTURE.md)
- [Development Standards & Guidelines](docs/DEVELOPMENT_GUIDE.md)

---

## License

MIT
