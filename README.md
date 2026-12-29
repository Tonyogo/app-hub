# `app-hub` — Pure-Go Single-Binary LLM Gateway

A high-performance local LLM API gateway written in **pure Go (`CGO_ENABLED=0`)** with an embedded **React + Vite Web Console** (`ui/`), compiled into a single zero-dependency executable.

Features **Direct (`direct`)** and **Proxy (`proxy`, Claude ↔ Gemini translation)** multi-node routing for **Anthropic Claude (`/v1/*`)** and **Google Gemini (`/v1beta/*`, `/v1/models/*:*`)**, paired with local JSON hot-reload configuration (`data/config.json`), embedded pure-Go SQLite (`data/app-hub.sqlite` via `modernc.org/sqlite`) + filesystem transaction logging (`data/logs/`).

📖 **Documentation**:

- [AI Agent & Architecture Standards](AGENTS.md)
- [Contributing Guidelines](CONTRIBUTING.md)

---

## Features

- **Single-Binary Distribution (`CGO_ENABLED=0`)**:
  - Embeds the compiled frontend bundle (`dist/ui` -> `internal/assets/dist`), default configuration (`config/defaultConfig.json` -> `internal/config/defaultConfig.json`), and IANA timezone data (`time/tzdata`) directly inside one executable.
  - Cross-compiles cleanly to `darwin/amd64`, `darwin/arm64`, `linux/amd64`, `linux/arm64`, and `windows/amd64` with zero runtime dependencies.
- **Direct & Proxy Dual-Protocol Routing**:
  - **Claude API (`/v1/messages`, `/v1/messages/count_tokens`, `/v1/models`)**: Model alias resolution, `-low`/`-medium`/`-high` effort handling, system prompt fingerprint stripping (`stripSystemFingerprints`), custom instructions, ephemeral message filtering, historical thinking slimming, ignored tool filtering, and zero-buffer SSE streaming.
  - **Gemini API (`/v1beta/*`, `/v1/models/*:*`)**: Dynamic model alias routing, thinking-tier expansion on `GET /v1beta/models`, thinking budget/level injection, and strict header-based auth (`x-goog-api-key`) with automatic query parameter `?key=` scrubbing.
  - **Bidirectional Claude ↔ Gemini Proxy (`type: "proxy"`)**: Translates requests, responses, tool schemas, thought signatures (`ThoughtSignatureStore`), SSE chunks, and upstream errors between Claude and Gemini formats.
- **Zero-Latency Transaction Logging & Inspector (SQLite + Filesystem Hybrid)**:
  - **Zero client TTFB latency**: Streaming SSE responses branch asynchronously via `io.Pipe` / tee readers so client streaming is never blocked; `audit.Recorder.Drain()` flushes pending writes on graceful shutdown.
  - **Hybrid Persistence**: Stores structured index and token usage metadata in `data/app-hub.sqlite` and full sanitized JSON payloads in `data/logs/{date}/{hour}/{mmss}_{txId}.json`.
  - **Retention Lifecycle**: Background scheduled cleanup (`logRetentionDays`, default `7` days) prunes expired rows and payload files across both SQLite and `data/logs/`.
- **Dynamic Local Configuration (`data/config.json`)**:
  - 4-tier cascade: `data/config.json` (`KVStore`) → environment overrides / process env → `.env` → embedded `config/defaultConfig.json`.
  - 5-second memory cache with file modification-time revision checks so external edits to `data/config.json` hot-reload automatically.
- **Multi-Node Upstream Cluster Management**:
  - Smooth Weighted Round-Robin (SWRR) scheduling.
  - Per-node `apiKeys` round-robin rotation with client-key fallback.
  - 3-strike circuit breaker (180s cooldown, HALF-OPEN probe recovery, and all-isolated fallback).
- **Interactive Web Console (`ui/`)**:
  - **Dashboard**: Real-time traffic & token usage charts, effort profile switcher (`low` / `medium` / `high`), upstream health probe cards, and admin todo list (`/api/admin/todos`).
  - **Playground & Agent Group Chat**: Interactive streaming testbench and multi-agent workspace.
  - **LogsView (Request Inspector)**: Date/hour tree filtering, side-by-side `clientRequest` vs `upstreamRequest` diffing, SSE chunk preview, token usage breakdown, and conversation view.
  - **Discover & Config Modal**: Built-in/custom web apps workspace and web configuration editor.

---

## Architecture

```text
                    ┌──────────────────────────────────────────────────┐
                    │       Single Go Binary (net/http, :8787)         │
                    │                                                  │
Client Request ───> │  internal/httpapi/server.go (ServeMux)           │
                    │    ├── /api/admin/*   ──> admin.go               │
                    │    ├── /v1/*          ──> claude.go              │
                    │    ├── /v1beta/*      ──> gemini.go              │
                    │    ├── /health        ──> health JSON            │
                    │    └── *              ──> internal/assets (UI)   │
                    │                                                  │
                    │  internal/config     (data/config.json + .env)   │
                    │  internal/upstream   (SWRR + Circuit Breaker)    │
                    │  internal/preprocess (Direct transforms)         │
                    │  internal/proxyconv  (Claude <-> Gemini proxy)   │
                    │  internal/audit      (SQLite + data/logs/)       │
                    └───────────────────────┬──────────────────────────┘
                                            │
                      ┌─────────────────────┴─────────────────────┐
                      ▼                                           ▼
           [Direct Upstream Node]                      [Proxy Upstream Node]
           Anthropic / Gemini API                       Google Gemini API
```

---

## CLI Flags & Configuration

### CLI Flags

| Flag         | Description                                                                   | Default          |
| ------------ | ----------------------------------------------------------------------------- | ---------------- |
| `--host`     | Listen host address (overrides `HOST` / `.env`)                               | `127.0.0.1`      |
| `--port`     | Listen port (overrides `PORT` / `.env`)                                       | `8787`           |
| `--data-dir` | Persistence directory (`app-hub.sqlite`, `config.json`, `kv/`, `logs/`)       | `./data`         |
| `--env-file` | Optional path to `.env` file                                                  | `./.env`         |
| `--key`      | Admin secret key (`ADMIN_SECRET_KEY` override for `/api/admin/*`)             | `app-hub`        |
| `--version`  | Print version, commit, and build timestamp, then exit                         | —                |

Precedence for `ADMIN_SECRET_KEY`: non-empty `--key` > process env `ADMIN_SECRET_KEY` > `.env` > `"app-hub"`.

```bash
./release/app-hub --host 127.0.0.1 --port 8787 --data-dir ./data --key "your-strong-secret"
```

### Environment Variables (`.env` or Process Environment)

| Variable                            | Description                                                            | Default                                                |
| ----------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------ |
| `PORT`                              | HTTP listening port                                                    | `8787`                                                 |
| `HOST`                              | Listening bind address                                                 | `127.0.0.1`                                            |
| `DATA_DIR`                          | Local persistence directory                                            | `./data`                                               |
| `GEMINI_BASE_URL`                   | Upstream servers list (comma-separated with `#weight=...&name=...`)    | `https://generativelanguage.googleapis.com`            |
| `ADMIN_SECRET_KEY`                  | Secret key required to access `/api/admin/*` and update config         | `app-hub`                                              |
| `EFFORT_LEVEL`                      | Default effort profile: `low`, `medium`, or `high`                     | `medium`                                               |
| `MODEL_MAPPINGS`                    | JSON object mapping model aliases per effort level                     | `{}`                                                   |
| `ENABLE_TRANSACTION_LOGS`           | Toggle transaction logging (`"true"` / `"false"`)                      | `"true"`                                               |
| `LOG_RETENTION_DAYS`                | Number of days to retain transaction logs (`1–90`, or `0` for infinite) | `"7"`                                                  |
| `TIME_ZONE`                         | IANA timezone used for log cleanup and stats bucketing                 | `"Asia/Shanghai"`                                      |
| `IGNORED_TOOLS`                     | Comma-separated tool names to filter from requests                     | `Artifact,ArtifactCheck,ArtifactData,ArtifactComments` |
| `CUSTOM_SYSTEM_INSTRUCTION`         | Global instructions appended to system prompts                         | `""`                                                   |
| `STRIP_SYSTEM_FINGERPRINTS`         | Remove `x-anthropic-billing-header` and OS fingerprints                | `true`                                                 |
| `STRIP_GEMINI_LABELS`               | Remove Gemini safety/grounding labels where configured                 | `false`                                                |
| `UPSTREAM_TIMEOUT_MS`               | Upstream request timeout in milliseconds                               | `180000` (3 minutes)                                   |
| `COUNT_TOKENS_MODEL`                | Default fallback model for Claude `count_tokens` in proxy mode         | `claude-sonnet-4-6`                                    |
| `GEMINI_MODELS_THINKING_TIERS_ONLY` | Expose only `-low`/`-medium`/`-high` thinking variants in model list   | `false`                                                |

### Upstream Server URL Syntax

```text
https://node1.example.com#weight=3&name=Primary&type=direct&keys=key1|key2
```

---

## API Routes

### Gateway Endpoints

- `POST /v1/messages`: Claude completions and SSE streaming (`direct` or `proxy`).
- `POST /v1/messages/count_tokens`: Claude token counting.
- `GET /v1/models`, `GET /v1/models/:model_id`: List or inspect Claude models.
- `ALL /v1beta/*`: Gemini API proxying with `?key=` scrubbing.
- `ALL /v1/models/*:*`: Gemini-style endpoints under `/v1`.
- `GET /health`: Healthcheck endpoint.

### Admin & Inspector Endpoints (Protected by `ADMIN_SECRET_KEY`)

Send via `x-admin-key` header, `Authorization: Bearer <key>`, or `?admin_key=<key>`:

- `GET /api/admin/status`: Cluster status, uptime, and active runtime configuration.
- `GET /api/admin/stats?range=today|6|12|24|48`: Aggregated request and token usage metrics.
- `GET /api/admin/probe?force=1`: Probe upstream node `/health` endpoints.
- `POST /api/admin/upstream/:index/toggle`: Enable or disable an upstream node.
- `GET /api/admin/models`: Configured model mapping keys.
- `POST /api/admin/config`, `PUT /api/admin/config`: Hot-update configuration in `data/config.json`.
- `GET /api/admin/logs`: Paginated transaction logs (`?page=1&limit=50&date=YYYY-MM-DD&hour=HH`).
- `GET /api/admin/logs/:date/:hour/:filename`: Full transaction payload detail.
- `DELETE /api/admin/logs`: Clear logs (all or `?date=YYYY-MM-DD`).
- `GET/POST/PATCH/DELETE /api/admin/todos`: Manage dashboard todo items (`data/kv/admin_todos.json`).
- `GET /api/admin/favicon?url=...`: SSRF-safe favicon resolver for Discover apps.

---

## Project Layout & Storage

```text
.
├── cmd/app-hub/         # CLI entrypoint, flags, signal handling, scheduled cleanup
├── internal/
│   ├── assets/          # Embedded dist/ui static + SPA fallback server
│   ├── audit/           # Non-blocking SSE recorder, SQLite/LogFS logger, stats cache
│   ├── config/          # 4-tier config cascade, KV hot-reload, embedded defaultConfig
│   ├── favicon/         # SSRF-safe favicon resolution
│   ├── httpapi/         # net/http routes (/v1, /v1beta, /api/admin, /health)
│   ├── preprocess/      # Request preprocessing & thinking-tier helpers
│   ├── proxyconv/       # Claude <-> Gemini request/response/SSE/schema translation
│   ├── requtil/         # Key extraction/masking, base64 sanitization, token parsing
│   ├── storage/         # Local KVStore, pure-Go SQLite, LogFS adapters
│   ├── todo/            # KV-backed admin todo service
│   ├── types/           # Shared structs & protocol error models
│   └── upstream/        # SWRR scheduler, 3-strike circuit breaker, key rotation
├── config/              # Canonical defaultConfig.json
├── ui/                  # React 18 + Vite 5 + Tailwind CSS management console
├── scripts/build-go.sh  # Sync embeds, build UI, cross-compile & package archives
├── Makefile             # Common go-sync, go-test, go-build, go-build-all, go-run targets
└── data/                # Runtime persistence (gitignored): config.json, kv/, app-hub.sqlite, logs/
```

---

## Build, Test & Development

```bash
# Sync embedded assets (dist/ui + config/defaultConfig.json) and run all Go tests
make go-test

# Typecheck and build the React UI bundle
npm --prefix ui install
npm --prefix ui run build

# Build current-platform single binary -> ./release/app-hub
make go-build

# Cross-compile & package release archives (.tar.gz / .zip + SHA256SUMS.txt)
make go-build-all

# Run directly with go run (after syncing embeds)
make go-run

# Start Vite UI dev server (proxies /api, /v1, /v1beta, /health to :8787)
npm --prefix ui run dev
```

Automated GitHub Releases are triggered on `v*` tags via [release-go.yml](.github/workflows/release-go.yml), publishing compressed archives (`app-hub-<os>-<arch>.tar.gz` / `.zip`) and `SHA256SUMS.txt`.

---

## License

MIT
