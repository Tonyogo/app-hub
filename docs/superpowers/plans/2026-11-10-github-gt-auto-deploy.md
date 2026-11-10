# GitHub Actions & Gemini Terminal (`gt`) Automated Local Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement automated local Node.js server deployment via GitHub Actions (`.github/workflows/deploy.yml`), Gemini Terminal (`gt`) remote execution, PM2 process management (`ecosystem.config.cjs`), and an incremental deployment script (`scripts/deploy.sh`).

**Architecture:** When code is pushed to `main` (or manually dispatched), GitHub Actions downloads the `gt` CLI from `$GT_SERVER/gt` (with GitHub raw fallback) and triggers `npm run deploy` (`bash scripts/deploy.sh`) on the target host via `gt exec --poll --verbose`. On the host, `scripts/deploy.sh` fetches `origin/main`, incrementally installs root and UI dependencies only when changed or missing (preserving `better-sqlite3` native build scripts), compiles the UI and checks types, reloads PM2 via `ecosystem.config.cjs`, and verifies `/health`.

**Tech Stack:** GitHub Actions, Bash, PM2 (`ecosystem.config.cjs`), Node.js 20+, TypeScript (`tsx` / `tsc`), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-10-github-gt-auto-deploy-design.md`

## Global Constraints

- Only `.github/workflows/deploy.yml` is created in `.github/workflows/` (no `ci.yml`).
- Because `package.json` specifies `"type": "module"`, the PM2 config file MUST be named `ecosystem.config.cjs` so CommonJS `require()` succeeds.
- Root `npm install` in `scripts/deploy.sh` MUST NOT use `--ignore-scripts` so `better-sqlite3` native bindings are installed/compiled properly.
- `npm run check` (`typecheck` + `format:check` + `vitest run`) must pass with zero errors and 100% Prettier compliance.

## Review Focus

- **ESM vs CommonJS PM2 loading**: `require('./ecosystem.config.cjs')` must load cleanly in a `"type": "module"` project and point to `./node_modules/.bin/tsx` with `args: 'src/node/server.ts'`.
- **Native module (`better-sqlite3`) preservation**: `scripts/deploy.sh` must check for `node_modules/better-sqlite3` and run root `npm install` without `--ignore-scripts`.
- **Quoted/commented `PORT` in `.env` during health check**: `scripts/deploy.sh` must strip quotes and whitespace when reading `PORT=` from `.env` and fall back to `8787` when `.env` or `PORT` is absent.
- **`$GT_SERVER/gt` trailing slash and fallback validation**: `.github/workflows/deploy.yml` must strip any trailing slash on `GT_SERVER` (`${GT_SERVER%/}/gt`), verify the `gt (Gemini Terminal)` signature, and fall back to `https://raw.githubusercontent.com/Tonyogo/gt-hub/main/dist/gt.js`.
- **Embedded remote shell script syntax**: Both `scripts/deploy.sh` and the remote `bash -c '...'` payload in `.github/workflows/deploy.yml` must pass `bash -n` syntax validation.

---

### Task 1: Local PM2 Config, Deployment Script & `package.json` Scripts

**Files:**
- Create: `ecosystem.config.cjs`
- Create: `scripts/deploy.sh`
- Modify: `package.json:16-25`
- Test: `tests/deployPipeline.test.ts`

**Interfaces:**
- Consumes: `src/node/server.ts` (entrypoint), `GET /health` on `PORT` (default `8787`)
- Produces:
  - `ecosystem.config.cjs` exporting `{ apps: [{ name: 'app-hub', script: './node_modules/.bin/tsx', args: 'src/node/server.ts', ... }] }`
  - `scripts/deploy.sh` (executable bash script with `[1/5]` git sync, `[2/5]` smart npm install, `[3/5]` UI build & typecheck, `[4/5]` PM2 reload, `[5/5]` `/health` check)
  - `package.json` scripts `"deploy": "bash scripts/deploy.sh"` and `"start:build": "npm run build && npm start"`

- [x] **Step 1: Write failing tests for `ecosystem.config.cjs`, `scripts/deploy.sh`, and `package.json` in `tests/deployPipeline.test.ts`**

```typescript
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const ROOT_DIR = path.resolve(__dirname, '..');
const requireCjs = createRequire(import.meta.url);

describe('Local Automated Deployment Pipeline', () => {
  it('loads ecosystem.config.cjs cleanly as CommonJS with expected PM2 app settings', () => {
    const ecosystemPath = path.join(ROOT_DIR, 'ecosystem.config.cjs');
    expect(fs.existsSync(ecosystemPath)).toBe(true);

    const config = requireCjs(ecosystemPath) as {
      apps: Array<{
        name: string;
        script: string;
        args: string;
        cwd: string;
        instances: number;
        autorestart: boolean;
        watch: boolean;
        max_memory_restart: string;
        env: Record<string, string>;
      }>;
    };

    expect(Array.isArray(config.apps)).toBe(true);
    expect(config.apps).toHaveLength(1);
    const app = config.apps[0];
    expect(app.name).toBe('app-hub');
    expect(app.script).toBe('./node_modules/.bin/tsx');
    expect(app.args).toBe('src/node/server.ts');
    expect(app.instances).toBe(1);
    expect(app.autorestart).toBe(true);
    expect(app.watch).toBe(false);
    expect(app.env.NODE_ENV).toBe('production');
  });

  it('provides an executable scripts/deploy.sh that passes bash syntax check and preserves better-sqlite3 build scripts', () => {
    const deployScriptPath = path.join(ROOT_DIR, 'scripts', 'deploy.sh');
    expect(fs.existsSync(deployScriptPath)).toBe(true);

    const stat = fs.statSync(deployScriptPath);
    expect((stat.mode & 0o111) !== 0).toBe(true);

    execFileSync('bash', ['-n', deployScriptPath]);

    const content = fs.readFileSync(deployScriptPath, 'utf-8');
    expect(content).toContain('better-sqlite3');
    expect(content).not.toContain('--ignore-scripts');
    expect(content).toContain('ecosystem.config.cjs');
    expect(content).toContain('/health');
    expect(content).toContain('npm --prefix ui run build');
    expect(content).toContain('npm run typecheck');
    expect(content).toContain('8787');
    expect(content).toContain('.env');
  });

  it('wires npm run deploy to bash scripts/deploy.sh in package.json', () => {
    const pkgPath = path.join(ROOT_DIR, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
      scripts: Record<string, string>;
    };

    expect(pkg.scripts.deploy).toBe('bash scripts/deploy.sh');
    expect(pkg.scripts['start:build']).toBe('npm run build && npm start');
  });
});
```

- [x] **Step 2: Run Vitest to verify the test fails**

Run: `npx vitest run tests/deployPipeline.test.ts`
Expected: FAIL (`ecosystem.config.cjs` does not exist)

- [x] **Step 3: Create `ecosystem.config.cjs`, `scripts/deploy.sh` (`chmod +x`), and update `package.json`**

Create `ecosystem.config.cjs` per Spec §4.2, create `scripts/deploy.sh` per Spec §4.3 (with `.env` `PORT` parsing defaulting to `8787`, `ensure_pm2`, incremental root & `ui/` dependency checks, `npm --prefix ui run build && npm run typecheck`, PM2 reload of `ecosystem.config.cjs`, and 5-attempt `/health` polling), `chmod +x scripts/deploy.sh`, and update `package.json` scripts (`"deploy": "bash scripts/deploy.sh"`, `"start:build": "npm run build && npm start"`).

- [x] **Step 4: Run Vitest to verify Task 1 tests pass**

Run: `npx vitest run tests/deployPipeline.test.ts`
Expected: PASS (3 passed)

- [x] **Step 5: Commit Task 1**

```bash
git add ecosystem.config.cjs scripts/deploy.sh package.json tests/deployPipeline.test.ts
git commit -m "feat(deploy): add PM2 ecosystem config and local deploy.sh script"
```

---

### Task 2: GitHub Actions Remote Deployment Workflow (`.github/workflows/deploy.yml`)

**Files:**
- Create: `.github/workflows/deploy.yml`
- Modify: `tests/deployPipeline.test.ts`

**Interfaces:**
- Consumes: `npm run deploy` (`scripts/deploy.sh`) on remote host
- Produces: `.github/workflows/deploy.yml` triggered on `main` push and `workflow_dispatch`

- [x] **Step 1: Add failing workflow tests to `tests/deployPipeline.test.ts`**

```typescript
  it('defines .github/workflows/deploy.yml with gt CLI download fallback and valid remote shell syntax', () => {
    const workflowDir = path.join(ROOT_DIR, '.github', 'workflows');
    const deployYmlPath = path.join(workflowDir, 'deploy.yml');
    expect(fs.existsSync(deployYmlPath)).toBe(true);
    expect(fs.existsSync(path.join(workflowDir, 'ci.yml'))).toBe(false);

    const content = fs.readFileSync(deployYmlPath, 'utf-8');
    expect(content).toContain('branches:\n      - main');
    expect(content).toContain('workflow_dispatch:');
    expect(content).toContain('group: deploy');
    expect(content).toContain('cancel-in-progress: false');
    expect(content).toContain("DEPLOY_PATH: ${{ secrets.DEPLOY_PATH || '~/app-hub' }}");
    expect(content).toContain("TARGET_HOST: ${{ secrets.GT_HOST || 'app-hub' }}");
    expect(content).toContain('https://raw.githubusercontent.com/Tonyogo/gt-hub/main/dist/gt.js');
    expect(content).toContain('gt (Gemini Terminal)');
    expect(content).toContain('--poll');
    expect(content).toContain('npm run deploy');

    const remoteBlockMatch = content.match(/bash -c '([\s\S]*?)'/);
    expect(remoteBlockMatch).not.toBeNull();
    execFileSync('bash', ['-n', '-c', remoteBlockMatch![1]]);
  });
```

- [x] **Step 2: Run Vitest to verify the workflow test fails**

Run: `npx vitest run tests/deployPipeline.test.ts`
Expected: FAIL (`.github/workflows/deploy.yml` does not exist)

- [x] **Step 3: Create `.github/workflows/deploy.yml`**

Create `.github/workflows/deploy.yml` per Spec §4.1:
- Trigger on `push.branches: [main]` and `workflow_dispatch`.
- Set `concurrency: { group: deploy, cancel-in-progress: false }`.
- Validate `GT_SERVER`, `GT_KEY`, and `DEPLOY_PATH`.
- Download `gt.js` from `${GT_SERVER%/}/gt` with `gt (Gemini Terminal)` signature check, falling back to `https://raw.githubusercontent.com/Tonyogo/gt-hub/main/dist/gt.js`.
- Run `node ./gt.js exec --poll --verbose -e DEPLOY_PATH="$DEPLOY_PATH" "$TARGET_HOST" bash -c '...'` with shell profile loading, tilde expansion, candidate directory probing (`$HOME/app-hub`, `/root/app-hub`, `/home/ubuntu/app-hub`, `/home/yogo/app-hub`, `$(pwd)/app-hub`, `$(pwd)`), and `npm run deploy`.

- [x] **Step 4: Run full check suite (`npm run check`)**

Run: `npm run format && npm run check`
Expected: PASS (typecheck + prettier format:check + all Vitest test suites pass)

- [x] **Step 5: Commit Task 2**

```bash
git add .github/workflows/deploy.yml tests/deployPipeline.test.ts
git commit -m "ci(deploy): add GitHub Actions workflow for gt remote deployment"
```
