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
    expect(content).toContain('./gt.cjs');
    expect(content).toContain('node ./gt.cjs exec');
    expect(content).toContain('--poll');
    expect(content).toContain('npm run deploy');
    expect(content).not.toContain('CANDIDATE');
    expect(content).toContain('DEPLOY_PATH directory does not exist');

    const remoteBlockMatch = content.match(/bash -c '([\s\S]*?)'/);
    expect(remoteBlockMatch).not.toBeNull();
    execFileSync('bash', ['-n', '-c', remoteBlockMatch![1]]);
  });
});
