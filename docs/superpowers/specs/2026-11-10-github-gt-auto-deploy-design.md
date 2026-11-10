# GitHub Actions & Gemini Terminal (`gt`) Automated Local Deployment Design Specification

- **Date**: 2026-11-10
- **Status**: Approved Draft (Ready for User Spec Review)
- **Target**: `app-hub` Local Node.js Server Automated Deployment Pipeline

---

## 1. Background & Problem Statement

`app-hub` supports a standalone Local Node.js Deployment Mode (`src/node/server.ts`) backed by SQLite (`better-sqlite3`), local file KV/R2 storage (`./data`), and static SPA asset serving (`./dist/ui`). However, the repository currently lacks:

1. A GitHub Actions automated deployment workflow (`.github/workflows/deploy.yml`).
2. A PM2 process manager configuration compatible with the repository's ES Module (`"type": "module"`) setup.
3. An idempotent server-side deployment script (`scripts/deploy.sh`) that pulls code, incrementally installs dependencies, builds the frontend SPA, reloads PM2, and verifies server health.

Referring to the established deployment architecture in `gt-hub` and `gemini-proxy`, this specification defines an automated deployment pipeline triggered on `main` branch pushes and manual workflow dispatches via the Gemini Terminal (`gt`) remote execution CLI.

---

## 2. Goals & Non-Goals

### 2.1 Goals
- **Automated Remote Triggering via `gt` (`.github/workflows/deploy.yml`)**: Automatically trigger deployment on target host(s) when commits are pushed to `main` or triggered via `workflow_dispatch`.
- **Resilient `gt` CLI Acquisition**: Dynamically download the standalone `gt` CLI bundle from `$GT_SERVER/gt`, with automatic fallback to the official GitHub raw artifact (`https://raw.githubusercontent.com/Tonyogo/gt-hub/main/dist/gt.js`).
- **Incremental Dependency Installation (`scripts/deploy.sh`)**: Detect changes to root `package.json`/`package-lock.json` and `ui/package.json`/`ui/package-lock.json` across commits so unchanged `node_modules` are skipped during routine code deployments, while preserving native build scripts required by `better-sqlite3`.
- **Zero-Downtime / Fast Process Management (`ecosystem.config.cjs`)**: Manage the local Node.js server under PM2 using a `.cjs` configuration file compatible with `"type": "module"`.
- **Automated Post-Deploy Health Verification**: Poll `http://127.0.0.1:${PORT:-8787}/health` after PM2 reload to verify that the gateway responds with `{"status":"ok"}`.

### 2.2 Non-Goals
- Adding a separate `.github/workflows/ci.yml` workflow (explicitly excluded per user requirement; only `deploy.yml` is in scope).
- Automating Cloudflare Workers deployment (`wrangler deploy`) inside GitHub Actions (remains manual via `npm run deploy:cf`).
- Containerizing with Docker or Docker Compose (deployment runs natively on the target host via Node.js and PM2).

---

## 3. Architecture & Data Flow

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ GitHub Repository (push to main / workflow_dispatch)                     │
└────────────────────────────────────┬─────────────────────────────────────┘
                                     │
                                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ GitHub Actions Runner (.github/workflows/deploy.yml)                     │
│  1. Validate Secrets (GT_SERVER, GT_KEY, DEPLOY_PATH, TARGET_HOST)       │
│  2. Download gt CLI from $GT_SERVER/gt (fallback: GitHub raw dist/gt.js) │
│  3. Execute: node ./gt.js exec --poll --verbose "$TARGET_HOST" ...       │
└────────────────────────────────────┬─────────────────────────────────────┘
                                     │ WebSocket / HTTP Poll via gt-hub
                                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Target Deployment Host (Node.js + PM2 + gt agent)                        │
│  1. Load shell profiles (~/.nvm/nvm.sh, ~/.bashrc, ~/.profile)           │
│  2. Resolve DEPLOY_DIR (default ~/app-hub, with candidate path probing)  │
│  3. Run: npm run deploy -> bash scripts/deploy.sh                        │
│     ├── [1/5] git fetch origin main --tags -f && git reset --hard        │
│     ├── [2/5] Incremental npm install (root & ui, keeping native scripts)│
│     ├── [3/5] npm --prefix ui run build && npm run typecheck             │
│     ├── [4/5] pm2 reload ecosystem.config.cjs || pm2 start               │
│     └── [5/5] Poll http://127.0.0.1:${PORT:-8787}/health                 │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Component Specifications

### 4.1 GitHub Actions Workflow (`.github/workflows/deploy.yml`)

- **Triggers**:
  - `push` on branch `main`.
  - `workflow_dispatch` for manual one-click deployment.
- **Concurrency**:
  - `group: deploy`
  - `cancel-in-progress: false` (prevents mid-flight interruption of active remote deployments).
- **Environment & Secrets**:
  - `GT_SERVER`: `${{ secrets.GT_SERVER }}` (Required — URL of the `gt-hub` server).
  - `GT_KEY`: `${{ secrets.GT_KEY }}` (Required — Authentication key for `gt-hub`).
  - `DEPLOY_PATH`: `${{ secrets.DEPLOY_PATH || '~/app-hub' }}` (Optional — Remote path to repository).
  - `TARGET_HOST`: `${{ secrets.GT_HOST || 'app-hub' }}` (Optional — Target host/node name registered in `gt-hub`).
- **Execution Steps**:
  1. Checkout repository (`actions/checkout@v4`) and set up Node.js 20 (`actions/setup-node@v4`).
  2. Validate `GT_SERVER`, `GT_KEY`, and `DEPLOY_PATH` are non-empty; fail fast with `::error::` annotation if missing.
  3. Download `gt` CLI to `./gt.js` from `${GT_SERVER%/}/gt` using `curl -fsSL`, verifying the file contains `gt (Gemini Terminal)`. If download or verification fails, fallback to `https://raw.githubusercontent.com/Tonyogo/gt-hub/main/dist/gt.js`.
  4. Invoke `node ./gt.js exec --poll --verbose -e DEPLOY_PATH="$DEPLOY_PATH" "$TARGET_HOST" bash -c '...'`:
     - Source user environment profiles (`$HOME/.nvm/nvm.sh`, `$HOME/.bashrc`, `$HOME/.profile`).
     - Expand leading `~` in `DEPLOY_PATH`.
     - If `$DEPLOY_DIR/scripts/deploy.sh` is not found at `DEPLOY_PATH`, probe candidate directories in order:
       - `$HOME/app-hub`
       - `/root/app-hub`
       - `/home/ubuntu/app-hub`
       - `/home/yogo/app-hub`
       - `$(pwd)/app-hub`
       - `$(pwd)`
     - Verify `npm` is available in `PATH`, `cd "$DEPLOY_DIR"`, and execute `npm run deploy`.

---

### 4.2 PM2 Process Configuration (`ecosystem.config.cjs`)

Because `package.json` sets `"type": "module"`, PM2 requires a `.cjs` extension to load the CommonJS configuration file without `ERR_REQUIRE_ESM`:

```javascript
module.exports = {
  apps: [
    {
      name: 'app-hub',
      script: './node_modules/.bin/tsx',
      args: 'src/node/server.ts',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
```

---

### 4.3 Server Deployment Script (`scripts/deploy.sh`)

`scripts/deploy.sh` is an executable Bash script (`chmod +x`) with `set -e`:

1. **Environment & PM2 Bootstrap (`ensure_pm2`)**:
   - Sources `$HOME/.nvm/nvm.sh`, `$HOME/.bashrc`, and `$HOME/.profile`.
   - Checks if `pm2` is in `PATH`. If missing, attempts global install (`npm install -g pm2`, with `sudo -n` fallback if non-root, or local `npm install pm2 --save-dev` fallback) and appends global/local bin to `PATH`.
   - Prints environment banner (Working directory, Node version, NPM version, PM2 version).

2. **Step `[1/5]` Git Synchronization**:
   - Captures `PREV_COMMIT=$(git rev-parse HEAD 2>/dev/null || echo "")`.
   - Runs `git fetch origin main --tags -f` and `git reset --hard origin/main`.
   - Captures `NEW_COMMIT`, short commit hash, and commit title for logging.

3. **Step `[2/5]` Smart Dependency Installation**:
   - Uses fast NPM flags: `NPM_FLAGS="--no-audit --no-fund --prefer-offline --include=dev"`.
   - **Root dependencies check**:
     - Installs if `node_modules` is missing, `node_modules/.bin/tsx` is missing, `node_modules/.bin/tsc` is missing, `node_modules/better-sqlite3` is missing, or `git diff --name-only "$PREV_COMMIT" "$NEW_COMMIT"` touches `package.json` or `package-lock.json`.
     - Executes `NODE_ENV=development npm install $NPM_FLAGS` (intentionally omitting `--ignore-scripts` so `better-sqlite3` native bindings are properly installed/compiled).
   - **UI dependencies check**:
     - Installs if `ui/node_modules` is missing, `ui/node_modules/.bin/vite` is missing, or `git diff --name-only "$PREV_COMMIT" "$NEW_COMMIT"` touches `ui/package.json` or `ui/package-lock.json`.
     - Executes `(cd ui && NODE_ENV=development npm install $NPM_FLAGS)`.

4. **Step `[3/5]` UI Build & TypeScript Verification**:
   - Runs `npm --prefix ui run build` to compile the React 18 SPA into `dist/ui`.
   - Runs `npm run typecheck` (`tsc --noEmit` across both Worker/Node and UI) to verify build integrity.

5. **Step `[4/5]` PM2 Process Reload**:
   - Resolves `PM2_BIN` (`pm2` or `npx pm2`).
   - Runs `$PM2_BIN reload ecosystem.config.cjs --update-env || $PM2_BIN start ecosystem.config.cjs`.
   - Displays process table via `$PM2_BIN status app-hub || true`.

6. **Step `[5/5]` Local Health Check**:
   - Reads `PORT` from `.env` if defined (defaulting to `8787`).
   - Waits 2 seconds, then polls `http://127.0.0.1:${PORT}/health` up to 5 times (1s interval).
   - Checks that the response contains `"status":"ok"`. Prints success message on match, or a non-fatal warning advising `pm2 logs app-hub` if the health check times out.

---

### 4.4 `package.json` Script Updates

Update `package.json` scripts to align with `gt-hub` and `gemini-proxy`:
- `"deploy": "bash scripts/deploy.sh"` (invoked by remote `gt exec` and local deployment).
- `"start:build": "npm run build && npm start"` (preserves the previous build-and-run foreground convenience script).

---

## 5. Error Handling & Edge Cases

1. **Missing GitHub Secrets**: Workflow fails immediately in step 1 with explicit `::error::Missing required GitHub Secrets: ...` message before attempting any network calls.
2. **`$GT_SERVER/gt` Unreachable**: Automatically falls back to `https://raw.githubusercontent.com/Tonyogo/gt-hub/main/dist/gt.js` and validates the downloaded script contains the `gt (Gemini Terminal)` signature before executing `node ./gt.js`.
3. **Non-Interactive Shell PATH Issues on Target Host**: Both `deploy.yml` and `scripts/deploy.sh` explicitly source NVM (`~/.nvm/nvm.sh`), `~/.bashrc`, and `~/.profile` so `node`, `npm`, and `pm2` are reliably found in non-login remote execution shells.
4. **Native Addon (`better-sqlite3`) Integrity**: Root `npm install` never uses `--ignore-scripts`, ensuring `prebuild-install` or `node-gyp` runs when `better-sqlite3` is installed or updated.
5. **Custom Port in `.env`**: `scripts/deploy.sh` parses `PORT` from `.env` (stripping optional quotes and whitespace) so the post-deploy health check probes the actual listening port rather than hardcoding `8787`.

---

## 6. Verification Strategy

1. **Static & Syntax Validation**:
   - Validate ` scripts/deploy.sh` syntax using `bash -n scripts/deploy.sh`.
   - Validate `ecosystem.config.cjs` loads cleanly in Node.js via `node -e "console.log(require('./ecosystem.config.cjs'))"`.
   - Validate `.github/workflows/deploy.yml` YAML structure and shell script syntax.
2. **Automated Test Suite**:
   - Add unit/integration verification in `tests/` (or verify existing suite + deployment config tests) and run `npm run check` (`typecheck` + `format:check` + `vitest run`) to ensure 100% pass rate and Prettier compliance.
