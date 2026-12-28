# `app-hub` — Local Node.js LLM Gateway

A high-performance local LLM API gateway running on **Node.js + Hono** (`@hono/node-server`).

Features **Direct Mode (`direct`)** multi-node routing for **Anthropic Claude (`/v1/*`)** and **Google Gemini (`/v1beta/*`)**, paired with local JSON hot-reload configuration (`data/config.json`), local SQLite (`data/app-hub.sqlite`) + filesystem payload transaction logging (`data/logs/`), and an integrated **React Web Console** (`dist/ui`).

📖 **Documentation**:

- [Contributing Guidelines](CONTRIBUTING.md)

---

## Features

- **Direct Routing (`direct` / `proxy`)**:
  - **Claude API (`/v1/messages`, `/v1/messages/count_tokens`, `/v1/models`)**: In-place model alias resolution, `-high` effort configuration, system prompt fingerprint stripping (`stripSystemFingerprints`), custom instructions, ephemeral message filtering, and zero-buffer streaming SSE.
  - **Gemini API (`/v1beta/*`, `/v1/models/*:*`)**: Dynamic model alias routing, `-high` thinking budget injection, and strict header-based auth (`x-goog-api-key`) with automatic query parameter `?key=` scrubbing.
- **Zero-Latency Transaction Logging & Inspector (Local SQLite + Filesystem Hybrid)**:
  - **Zero client TTFB latency**: Background persistence via `LocalExecutionContext.waitUntil(...)`. Streaming SSE responses branch via `upstreamRes.body.tee()` so client streaming is never blocked.
  - **Hybrid Persistence & Fallback**: Stores lightweight index metadata (~200 bytes/row) in local SQLite (`data/app-hub.sqlite` via `better-sqlite3`) and full sanitized JSON payloads once in `data/logs/{date}/{hour}/{filename}`.
  - **Single-Copy Response & Protocol Neutrality**: Canonical payload fields (`clientRequest`, `upstreamRequest`, `response`, `originalModel`, `targetModel`, `serverName`, `protocol`) eliminate redundant duplicate responses in storage.
  - **Retention Lifecycle**: Daily scheduled retention pruning (`logRetentionDays`, default 7 days) performed asynchronously in the background across both SQLite rows and `data/logs/` files.
- **Dynamic Local Configuration (`data/config.json`)**:
  - Hot-reloads configuration changes without restarting the server.
  - 5-second memory caching with `mtimeMs` revision validation so external edits to `data/config.json` are picked up automatically.
- **Multi-Node Upstream Cluster Management**:
  - Smooth Weighted Round-Robin (SWRR) traffic distribution.
  - Per-node `apiKeys` pool round-robin rotation (falling back to client keys).
  - 3-strike circuit breaker (isolates failing nodes for 180 seconds, with automatic recovery and all-isolated fallback).
- **Interactive Web Console (`ui/`)**:
  - **Dashboard**: Real-time traffic split bar, effort profile switcher (`low` / `medium` / `high`), and node health status cards.
  - **Playground**: Interactive streaming API testbench for Claude and Gemini endpoints.
  - **LogsView (Request Inspector)**:
    - Master list with date/hour hierarchy selectors, status filtering (`2xx`, `4xx`, `5xx`), and instant keyword search.
    - **Payload Tab**: 2-column side-by-side comparison of client original request (`clientRequest`) and upstream preprocessed request (`upstreamRequest`), with JSON tree / raw view and cURL generators.
    - **Response Tab**: Unified inspector supporting `SseStreamPreview` with chunk timeline, token count estimation, thinking chain preview, and typewriter playback simulation.
    - **Chat Tab**: Full multi-turn conversation reconstruction with system instructions, `ThinkingBlock`, `ToolCallCard`, and Markdown formatting.
  - **Configuration Modal**: Web management for nodes, effort model mappings, prompt filters, and logging toggles.

---

## Architecture

```
                    ┌──────────────────────────────────────────────┐
                    │         Local Node.js Server (8787)          │
                    │                                              │
Client Request ───> │  Hono Router (src/index.ts)                  │
                    │    ├── /api/admin/*   ──> adminRoutes.ts     │
                    │    ├── /v1/*          ──> claudeDirectRoutes │
                    │    ├── /v1beta/*      ──> geminiDirectRoutes │
                    │    └── *              ──> LocalAssets (UI)   │
                    │                                              │
                    │  ConfigManager (Env + data/config.json)      │
                    │  PayloadLogger (SQLite + data/logs/)         │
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

### Environment Variables (`.env` or Process Environment)

| Variable                    | Description                                                           | Default                                                |
| --------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------ |
| `PORT`                      | HTTP listening port for the local server                              | `8787`                                                 |
| `HOST`                      | Listening hostname / bind address                                     | `0.0.0.0`                                              |
| `DATA_DIR`                  | Local persistence directory (`app-hub.sqlite`, `config.json`, `logs`) | `./data`                                               |
| `STATIC_DIR`                | Compiled frontend assets directory                                    | `./dist/ui`                                            |
| `GEMINI_BASE_URL`           | Upstream servers list (comma-separated with `#weight=...&name=...`)   | `https://generativelanguage.googleapis.com`            |
| `ADMIN_SECRET_KEY`          | Secret key required to access `/api/admin/*` and update config        | `app-hub`                                              |
| `EFFORT_LEVEL`              | Default effort profile: `low`, `medium`, or `high`                    | `medium`                                               |
| `MODEL_MAPPINGS`            | JSON object mapping model aliases per effort level                    | `{}`                                                   |
| `ENABLE_TRANSACTION_LOGS`   | Toggle transaction logging (`"true"` / `"false"`)                     | `"true"`                                               |
| `ENABLE_RESPONSE_LOGS`      | Toggle capturing full response payloads (`"true"` / `"false"`)        | `"true"` (local default)                               |
| `LOG_RETENTION_DAYS`        | Number of days to retain transaction logs (1–90, or 0 for infinite)   | `"7"`                                                  |
| `IGNORED_TOOLS`             | Comma-separated tool names to filter from requests                    | `Artifact,ArtifactCheck,ArtifactData,ArtifactComments` |
| `CUSTOM_SYSTEM_INSTRUCTION` | Global instructions appended to system prompts                        | `""`                                                   |
| `STRIP_SYSTEM_FINGERPRINTS` | Remove `x-anthropic-billing-header` and OS fingerprints               | `true`                                                 |
| `UPSTREAM_TIMEOUT_MS`       | Upstream request timeout in milliseconds                              | `180000` (3 minutes)                                   |

### Upstream Server URL Syntax

```text
https://node1.example.com#weight=3&name=Primary&keys=key1|key2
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
- `POST /api/admin/config`: Hot-update configuration stored in `data/config.json`.
- `GET /api/admin/logs`: Paginated transaction log list with date/hour counts (`?page=1&limit=50&date=YYYY-MM-DD&hour=HH`).
- `GET /api/admin/logs/:date/:hour/:filename`: Full transaction record with parsed request and response payloads.
- `DELETE /api/admin/logs`: Clear all stored logs (or filter by `?date=YYYY-MM-DD`).

---

## Local Deployment & Development

```bash
# Install root and UI dependencies
npm install
npm --prefix ui install

# Run unit and integration tests (Vitest)
npm test

# Run tests in watch mode
npm run test:watch

# Typecheck TypeScript (Backend & UI)
npm run typecheck

# Check code formatting (Prettier)
npm run format:check
npm run format

# Full verification (typecheck + format check + all tests)
npm run check

# Build UI and verify typecheck
npm run build

# Start local development server (with hot reload)
npm run dev:local

# Start local production server
npm run start:build

# Local automated deployment via PM2 (ecosystem.config.cjs + scripts/deploy.sh)
npm run deploy
```

For coding standards, PR requirements, and architecture specifications, please refer to:

- [Architecture Specification](docs/ARCHITECTURE.md)
- [Development Standards & Guidelines](docs/DEVELOPMENT_GUIDE.md)

---

## License

MIT
