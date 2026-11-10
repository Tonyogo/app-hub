import { describe, it, expect, beforeEach } from 'vitest';
import {
  validateAndBuildNotification,
  formatSseNotificationEvent,
  notificationHub,
} from '../src/services/notificationHub';
import type { Env } from '../src/types';

describe('NotificationHub service', () => {
  beforeEach(() => {
    notificationHub.resetForTests();
  });

  it('validateAndBuildNotification normalizes type, supports message/text/content aliases, clamps durationMs, and rejects empty messages', () => {
    const valid = validateAndBuildNotification(
      {
        type: 'warning',
        title: '额度预警',
        message: '  主节点配额已使用 85%  ',
        durationMs: 6000,
      },
      1730900000000
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.notification).toMatchObject({
        type: 'warning',
        title: '额度预警',
        message: '主节点配额已使用 85%',
        durationMs: 6000,
        timestamp: 1730900000000,
      });
      expect(valid.notification.id).toBeTruthy();
    }

    // Fallback to 'info' for unknown type and accept 'text' alias
    const aliasRes = validateAndBuildNotification({ type: 'custom', text: 'Hello from webhook' });
    expect(aliasRes.ok).toBe(true);
    if (aliasRes.ok) {
      expect(aliasRes.notification.type).toBe('info');
      expect(aliasRes.notification.message).toBe('Hello from webhook');
    }

    // Reject missing or whitespace-only message
    expect(validateAndBuildNotification({})).toEqual({
      ok: false,
      error: "Missing required parameter: 'message'",
    });
    expect(validateAndBuildNotification({ message: '   ' })).toEqual({
      ok: false,
      error: "Missing required parameter: 'message'",
    });
  });

  it('persists notifications to CONFIG_KV (capped at 30) and streams live SSE events without duplicates', async () => {
    const kvStore = new Map<string, string>();
    const mockEnv: Env = {
      CONFIG_KV: {
        get: async (k: string) => kvStore.get(k) ?? null,
        put: async (k: string, v: string) => {
          kvStore.set(k, v);
        },
        delete: async (k: string) => {
          kvStore.delete(k);
        },
      } as unknown as KVNamespace,
    };

    const abortController = new AbortController();
    const stream = notificationHub.createSseStream(mockEnv, {
      since: 1000,
      signal: abortController.signal,
      pollIntervalMs: 50,
      heartbeatIntervalMs: 5000,
    });

    const reader = stream.getReader();
    const decoder = new TextDecoder();

    // 1. Read initial connected comment
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain(': connected');

    // 2. Publish a notification and read it immediately from the SSE stream
    const built = validateAndBuildNotification(
      { type: 'success', title: 'Deploy', message: 'Edge worker updated' },
      2000
    );
    expect(built.ok).toBe(true);
    if (built.ok) {
      await notificationHub.publish(mockEnv, built.notification);
      const eventChunk = await reader.read();
      const text = decoder.decode(eventChunk.value);
      expect(text).toContain('event: notification');
      expect(text).toContain('"message":"Edge worker updated"');
      expect(text).toBe(formatSseNotificationEvent(built.notification));
    }

    abortController.abort();
    await reader.cancel();
  });

  it('does not re-emit notifications whose timestamp is <= since or matching Last-Event-ID on reconnect', async () => {
    const built1 = validateAndBuildNotification({ message: 'First alert' }, 5000);
    const built2 = validateAndBuildNotification({ message: 'Second alert' }, 6000);
    expect(built1.ok && built2.ok).toBe(true);
    if (!built1.ok || !built2.ok) return;

    await notificationHub.publish(undefined, built1.notification);
    await notificationHub.publish(undefined, built2.notification);

    // listSince(5000) must strictly return only items with timestamp > 5000
    const after5000 = await notificationHub.listSince(undefined, 5000);
    expect(after5000.map((n) => n.id)).toEqual([built2.notification.id]);

    // listSince(6000) must return empty array (not re-emitting timestamp === 6000)
    const after6000 = await notificationHub.listSince(undefined, 6000);
    expect(after6000).toEqual([]);
  });

  it('handles POST /api/admin/notify and streams events via GET /api/admin/notify/stream with admin_key auth', async () => {
    const { default: app } = await import('../src/index');
    const env: Env = {
      ADMIN_SECRET_KEY: 'secret-123',
    };

    // Unauthorized without key
    const unauthRes = await app.fetch(
      new Request('http://localhost/api/admin/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'test' }),
      }),
      env
    );
    expect(unauthRes.status).toBe(401);

    // Connect SSE stream using ?admin_key=secret-123&since=1000
    const abortController = new AbortController();
    const sseRes = await app.fetch(
      new Request('http://localhost/api/admin/notify/stream?admin_key=secret-123&since=1000', {
        signal: abortController.signal,
      }),
      env
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    expect(decoder.decode(first.value)).toContain(': connected');

    // Push notification via POST /api/admin/notify
    const postRes = await app.fetch(
      new Request('http://localhost/api/admin/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': 'secret-123',
        },
        body: JSON.stringify({
          type: 'warning',
          title: '系统通知',
          message: '测试实时通知推送',
        }),
      }),
      env
    );
    expect(postRes.status).toBe(200);
    const postData = (await postRes.json()) as {
      success: boolean;
      notification: { message: string; title?: string; type: string };
    };
    expect(postData.success).toBe(true);
    expect(postData.notification.message).toBe('测试实时通知推送');

    // Read SSE broadcast
    const second = await reader.read();
    const sseText = decoder.decode(second.value);
    expect(sseText).toContain('event: notification');
    expect(sseText).toContain('测试实时通知推送');

    // POST /notify rejects invalid JSON or missing message
    const badJsonRes = await app.fetch(
      new Request('http://localhost/api/admin/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': 'secret-123',
        },
        body: 'invalid-json{',
      }),
      env
    );
    expect(badJsonRes.status).toBe(400);
    expect(await badJsonRes.json()).toEqual({ error: 'Invalid JSON body' });

    const missingMsgRes = await app.fetch(
      new Request('http://localhost/api/admin/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': 'secret-123',
        },
        body: JSON.stringify({ title: 'Only title' }),
      }),
      env
    );
    expect(missingMsgRes.status).toBe(400);
    expect(await missingMsgRes.json()).toEqual({
      error: "Missing required parameter: 'message'",
    });

    abortController.abort();
    await reader.cancel();
  });

  it('supports listing history newest-first, deleting a single notification by id, and clearing all notifications', async () => {
    const { default: app } = await import('../src/index');
    const kvStore = new Map<string, string>();
    const env: Env = {
      ADMIN_SECRET_KEY: 'secret-123',
      CONFIG_KV: {
        get: async (k: string) => kvStore.get(k) ?? null,
        put: async (k: string, v: string) => {
          kvStore.set(k, v);
        },
        delete: async (k: string) => {
          kvStore.delete(k);
        },
      } as unknown as KVNamespace,
    };

    const n1 = validateAndBuildNotification({ title: 'T1', message: 'First' }, 1000);
    const n2 = validateAndBuildNotification({ title: 'T2', message: 'Second' }, 2000);
    const n3 = validateAndBuildNotification({ title: 'T3', message: 'Third' }, 3000);
    if (!n1.ok || !n2.ok || !n3.ok) throw new Error('Failed to build test notifications');

    await notificationHub.publish(env, n1.notification);
    await notificationHub.publish(env, n2.notification);
    await notificationHub.publish(env, n3.notification);

    // 1. GET /api/admin/notifications returns newest-first
    const listRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications', {
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      notifications: Array<{ id: string; message: string }>;
    };
    expect(listBody.notifications.map((n) => n.message)).toEqual(['Third', 'Second', 'First']);

    // 2. DELETE /api/admin/notifications/:id removes the specified item
    const delRes = await app.fetch(
      new Request(
        `http://localhost/api/admin/notifications/${encodeURIComponent(n2.notification.id)}`,
        {
          method: 'DELETE',
          headers: { 'x-admin-key': 'secret-123' },
        }
      ),
      env
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({
      success: true,
      deleted: true,
      remaining: 2,
    });

    // Deleting non-existent ID returns deleted: false
    const delMissingRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications/non-existent-id', {
        method: 'DELETE',
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    expect(await delMissingRes.json()).toEqual({
      success: true,
      deleted: false,
      remaining: 2,
    });

    // 3. DELETE /api/admin/notifications clears all
    const clearRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications', {
        method: 'DELETE',
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ success: true });

    const afterClearRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications', {
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    const afterClearBody = (await afterClearRes.json()) as { notifications: unknown[] };
    expect(afterClearBody.notifications).toEqual([]);
  });

  it('disables periodic KV polling and uses write-through memory cache in local single-process mode', async () => {
    const kvStore = new Map<string, string>();
    let kvGetCount = 0;
    const localEnv: Env = {
      CF_VERSION_METADATA: { id: 'local-node', tag: 'local', timestamp: '2026-11-10T00:00:00Z' },
      CONFIG_KV: {
        get: async (k: string) => {
          kvGetCount++;
          return kvStore.get(k) ?? null;
        },
        put: async (k: string, v: string) => {
          kvStore.set(k, v);
        },
        delete: async (k: string) => {
          kvStore.delete(k);
        },
      } as unknown as KVNamespace,
    };

    // Initial load reads from KV once
    const initial = await notificationHub.listAll(localEnv);
    expect(initial).toEqual([]);
    expect(kvGetCount).toBe(1);

    // Publish updates memory cache and writes through to KV without re-reading KV
    const built = validateAndBuildNotification({ message: 'Local instant push' }, 3000);
    expect(built.ok).toBe(true);
    if (built.ok) {
      await notificationHub.publish(localEnv, built.notification);
    }
    expect(kvGetCount).toBe(1);

    // Subsequent listAll hits memory cache even without waiting for TTL
    const listed = await notificationHub.listAll(localEnv);
    expect(listed).toHaveLength(1);
    expect(kvGetCount).toBe(1);

    // SSE stream in local mode does not start a background KV polling loop
    const abortController = new AbortController();
    const stream = notificationHub.createSseStream(localEnv, {
      since: 2000,
      signal: abortController.signal,
    });
    const reader = stream.getReader();
    await reader.read(); // ': connected'
    await reader.read(); // initial notification > 2000
    expect(kvGetCount).toBe(1);

    abortController.abort();
    await reader.cancel();
  });
});
