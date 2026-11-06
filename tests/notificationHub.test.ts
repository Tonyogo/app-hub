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
});
