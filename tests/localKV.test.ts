import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { LocalKVNamespace } from '../src/node/adapters/localKV';
import { LocalExecutionContext } from '../src/node/context';
import { ConfigManager } from '../src/config/configManager';
import { NotificationHub, validateAndBuildNotification } from '../src/services/notificationHub';
import { Env } from '../src/types';

describe('LocalKVNamespace & LocalExecutionContext', () => {
  let tmpDir: string;
  let kv: LocalKVNamespace;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app-hub-kv-test-'));
    kv = new LocalKVNamespace(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('maps runtime_config directly to dataDir/config.json with pretty formatting', async () => {
    const payload = JSON.stringify({ effortLevel: 'high', logRetentionDays: 14 });
    await kv.put('runtime_config', payload);

    const configPath = path.join(tmpDir, 'config.json');
    const rawOnDisk = await fs.readFile(configPath, 'utf-8');
    expect(rawOnDisk).toContain('\n  "effortLevel": "high"');

    const fetched = await kv.get('runtime_config');
    expect(JSON.parse(String(fetched))).toEqual({ effortLevel: 'high', logRetentionDays: 14 });
  });

  it('maps auxiliary keys to dataDir/kv/{safeKey}.json and sanitizes path traversal characters', async () => {
    await kv.put('admin_notifications', JSON.stringify([{ id: 'n1' }]));
    const notifPath = path.join(tmpDir, 'kv', 'admin_notifications.json');
    const stat = await fs.stat(notifPath);
    expect(stat.isFile()).toBe(true);

    await kv.put('../../escaped_key', 'safe-value');
    const filesInKv = await fs.readdir(path.join(tmpDir, 'kv'));
    expect(filesInKv.some((f) => f.includes('escaped_key'))).toBe(true);
    expect(await kv.get('../../escaped_key')).toBe('safe-value');
  });

  it('returns null for missing keys and ignores deleting non-existent keys', async () => {
    expect(await kv.get('non_existent')).toBeNull();
    await expect(kv.delete('non_existent')).resolves.toBeUndefined();

    await kv.put('runtime_config', '{"effortLevel":"low"}');
    expect(await kv.get('runtime_config')).not.toBeNull();
    await kv.delete('runtime_config');
    expect(await kv.get('runtime_config')).toBeNull();
  });

  it('integrates with ConfigManager and NotificationHub via Env.CONFIG_KV', async () => {
    const env: Env = { CONFIG_KV: kv.asKVNamespace() };
    const cm = new ConfigManager();
    const updated = await cm.updateConfig(env, { effortLevel: 'low', logRetentionDays: 3 });
    expect(updated.effortLevel).toBe('low');
    expect(updated.logRetentionDays).toBe(3);

    const hub = new NotificationHub();
    const built = validateAndBuildNotification({ message: 'Local test alert', type: 'info' });
    if (built.ok) {
      await hub.publish(env, built.notification);
    }
    const list = await hub.listAll(env);
    expect(list).toHaveLength(1);
    expect(list[0].message).toBe('Local test alert');
  });

  it('tracks waitUntil tasks in LocalExecutionContext, catches errors without crashing, and drains', async () => {
    const ctx = new LocalExecutionContext();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let finished = false;

    ctx.waitUntil(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          finished = true;
          resolve();
        }, 30);
      })
    );
    ctx.waitUntil(Promise.reject(new Error('background failure')));

    expect(ctx.pendingCount).toBe(2);
    await ctx.drain(1000);
    expect(finished).toBe(true);
    expect(ctx.pendingCount).toBe(0);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
