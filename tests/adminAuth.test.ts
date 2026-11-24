import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import app from '../src/index';
import { Env } from '../src/types';
import { DEFAULT_ADMIN_SECRET_KEY, getAdminSecretKey } from '../src/utils/requestHelper';
import { configManager } from '../src/config/configManager';
import { upstreamManager } from '../src/services/upstreamManager';
import { createLocalEnv } from '../src/node/env';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

describe('Admin Authentication & Default Admin Secret Key', () => {
  let tmpDir: string;
  let dataDir: string;
  let staticDir: string;
  let originalAdminSecretKey: string | undefined;

  beforeEach(async () => {
    originalAdminSecretKey = process.env.ADMIN_SECRET_KEY;
    delete process.env.ADMIN_SECRET_KEY;
    configManager.resetMemoryCache();
    upstreamManager.reset();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'admin-auth-test-'));
    dataDir = path.join(tmpDir, 'data');
    staticDir = path.join(tmpDir, 'dist-ui');
  });

  afterEach(async () => {
    if (originalAdminSecretKey !== undefined) {
      process.env.ADMIN_SECRET_KEY = originalAdminSecretKey;
    } else {
      delete process.env.ADMIN_SECRET_KEY;
    }
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('exports DEFAULT_ADMIN_SECRET_KEY with value "app-hub"', () => {
    expect(DEFAULT_ADMIN_SECRET_KEY).toBe('app-hub');
  });

  it('getAdminSecretKey resolves default "app-hub" when ADMIN_SECRET_KEY is omitted or whitespace', () => {
    expect(getAdminSecretKey(undefined)).toBe('app-hub');
    expect(getAdminSecretKey({} as Env)).toBe('app-hub');
    expect(getAdminSecretKey({ ADMIN_SECRET_KEY: '' } as Env)).toBe('app-hub');
    expect(getAdminSecretKey({ ADMIN_SECRET_KEY: '   ' } as Env)).toBe('app-hub');
    expect(getAdminSecretKey({ ADMIN_SECRET_KEY: 'custom-key' } as Env)).toBe('custom-key');
    expect(getAdminSecretKey({ ADMIN_SECRET_KEY: '  trimmed-key  ' } as Env)).toBe('trimmed-key');
  });

  it('enforces default "app-hub" admin key on /api/admin/* when ADMIN_SECRET_KEY is not configured', async () => {
    const unconfiguredEnv: Env = {
      GEMINI_BASE_URL: 'https://upstream.example.com',
    };

    // 1. Missing key returns 401
    const noKeyRes = await app.request('http://localhost/api/admin/status', {}, unconfiguredEnv);
    expect(noKeyRes.status).toBe(401);
    const noKeyBody = (await noKeyRes.json()) as { error: string };
    expect(noKeyBody.error).toBe('Unauthorized: invalid admin key');

    // 2. Wrong key returns 401
    const wrongKeyRes = await app.request(
      'http://localhost/api/admin/status',
      { headers: { 'x-admin-key': 'wrong-password' } },
      unconfiguredEnv
    );
    expect(wrongKeyRes.status).toBe(401);

    // 3. x-admin-key: app-hub succeeds (200)
    const headerRes = await app.request(
      'http://localhost/api/admin/status',
      { headers: { 'x-admin-key': 'app-hub' } },
      unconfiguredEnv
    );
    expect(headerRes.status).toBe(200);

    // 4. Authorization: Bearer app-hub succeeds (200)
    const bearerRes = await app.request(
      'http://localhost/api/admin/status',
      { headers: { authorization: 'Bearer app-hub' } },
      unconfiguredEnv
    );
    expect(bearerRes.status).toBe(200);

    // 5. Query param ?admin_key=app-hub succeeds (200)
    const queryRes = await app.request(
      'http://localhost/api/admin/status?admin_key=app-hub',
      {},
      unconfiguredEnv
    );
    expect(queryRes.status).toBe(200);
  });

  it('respects explicitly configured ADMIN_SECRET_KEY instead of default "app-hub"', async () => {
    const customEnv: Env = {
      GEMINI_BASE_URL: 'https://upstream.example.com',
      ADMIN_SECRET_KEY: 'my-custom-secret',
    };

    // 1. Default "app-hub" rejected
    const defaultKeyRes = await app.request(
      'http://localhost/api/admin/status',
      { headers: { 'x-admin-key': 'app-hub' } },
      customEnv
    );
    expect(defaultKeyRes.status).toBe(401);

    // 2. Configured custom key accepted
    const customKeyRes = await app.request(
      'http://localhost/api/admin/status',
      { headers: { 'x-admin-key': 'my-custom-secret' } },
      customEnv
    );
    expect(customKeyRes.status).toBe(200);
  });

  it('createLocalEnv defaults env.ADMIN_SECRET_KEY to "app-hub" when not specified', () => {
    const emptyEnvPath = path.join(tmpDir, '.empty.env');
    const handleWithoutKey = createLocalEnv({
      dataDir,
      staticDir,
      envFilePath: emptyEnvPath,
    });
    expect(handleWithoutKey.env.ADMIN_SECRET_KEY).toBe('app-hub');
    handleWithoutKey.close();

    const handleWithCustomKey = createLocalEnv({
      dataDir,
      staticDir,
      envFilePath: emptyEnvPath,
      envVars: { ADMIN_SECRET_KEY: 'custom-local-secret' },
    });
    expect(handleWithCustomKey.env.ADMIN_SECRET_KEY).toBe('custom-local-secret');
    handleWithCustomKey.close();
  });
});
