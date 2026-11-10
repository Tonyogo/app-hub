import { AdminNotification, Env, NotificationType } from '../types';
import { isLocalSingleProcessEnv } from '../utils/requestHelper';

export const MAX_STORED_NOTIFICATIONS = 50;
export const KV_NOTIFICATIONS_KEY = 'admin_notifications';

export function validateAndBuildNotification(
  raw: unknown,
  now: number = Date.now()
): { ok: true; notification: AdminNotification } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: "Missing required parameter: 'message'" };
  }

  const record = raw as Record<string, unknown>;
  const rawMessage = record.message ?? record.text ?? record.content;

  if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
    return { ok: false, error: "Missing required parameter: 'message'" };
  }

  const type: NotificationType =
    record.type === 'success' ||
    record.type === 'error' ||
    record.type === 'warning' ||
    record.type === 'info'
      ? record.type
      : 'info';

  let title: string | undefined;
  if (typeof record.title === 'string' && record.title.trim()) {
    title = record.title.trim();
  }

  let durationMs: number | undefined;
  if (typeof record.durationMs === 'number' && Number.isFinite(record.durationMs)) {
    durationMs = Math.min(15000, Math.max(500, Math.floor(record.durationMs)));
  }

  const notification: AdminNotification = {
    id: `notif-${now}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    ...(title ? { title } : {}),
    message: rawMessage.trim(),
    ...(durationMs !== undefined ? { durationMs } : {}),
    timestamp: now,
  };

  return { ok: true, notification };
}

export function formatSseNotificationEvent(notification: AdminNotification): string {
  return `id: ${notification.id}\nevent: notification\ndata: ${JSON.stringify(notification)}\n\n`;
}

export function extractTimestampFromNotificationId(eventId?: string | null): number | null {
  if (!eventId || typeof eventId !== 'string') return null;
  const match = eventId.trim().match(/^notif-(\d+)-/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export class NotificationHub {
  private subscribers = new Set<(notification: AdminNotification) => void>();
  private memoryBuffer: AdminNotification[] = [];
  private kvCache: { timestamp: number; notifications: AdminNotification[] } | null = null;
  private lastKvRef: unknown = null;
  private readonly KV_CACHE_TTL_MS = 1500;

  resetForTests(): void {
    this.subscribers.clear();
    this.memoryBuffer = [];
    this.kvCache = null;
    this.lastKvRef = null;
  }

  async publish(env: Env | undefined, notification: AdminNotification): Promise<AdminNotification> {
    // 1. In-memory buffer update
    this.memoryBuffer.push(notification);
    if (this.memoryBuffer.length > MAX_STORED_NOTIFICATIONS) {
      this.memoryBuffer = this.memoryBuffer.slice(-MAX_STORED_NOTIFICATIONS);
    }

    // 2. Synchronous isolate-local broadcast
    for (const sub of Array.from(this.subscribers)) {
      try {
        sub(notification);
      } catch {
        // Safe isolate broadcast guard
      }
    }

    // 3. Persist to CONFIG_KV if bound
    if (env?.CONFIG_KV) {
      try {
        const isLocal = isLocalSingleProcessEnv(env);
        let existing: AdminNotification[] = [];
        if (isLocal && this.kvCache && this.lastKvRef === env.CONFIG_KV) {
          existing = this.kvCache.notifications;
        } else {
          const raw = await env.CONFIG_KV.get(KV_NOTIFICATIONS_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              existing = parsed;
            }
          }
        }

        const map = new Map<string, AdminNotification>();
        for (const item of existing) {
          if (item && item.id) {
            map.set(item.id, item);
          }
        }
        for (const item of this.memoryBuffer) {
          if (item && item.id) {
            map.set(item.id, item);
          }
        }
        map.set(notification.id, notification);

        const merged = Array.from(map.values())
          .sort((a, b) => a.timestamp - b.timestamp)
          .slice(-MAX_STORED_NOTIFICATIONS);

        await env.CONFIG_KV.put(KV_NOTIFICATIONS_KEY, JSON.stringify(merged));
        this.lastKvRef = env.CONFIG_KV;
        this.kvCache = { timestamp: Date.now(), notifications: merged };
      } catch (err) {
        console.warn('Failed to persist admin notification to CONFIG_KV:', err);
      }
    } else {
      this.kvCache = null;
      this.lastKvRef = null;
    }

    return notification;
  }

  private async loadAllMerged(env: Env | undefined): Promise<AdminNotification[]> {
    let kvItems: AdminNotification[] = [];
    if (env?.CONFIG_KV) {
      const now = Date.now();
      const isLocal = isLocalSingleProcessEnv(env);
      if (
        this.kvCache &&
        this.lastKvRef === env.CONFIG_KV &&
        (isLocal || now - this.kvCache.timestamp < this.KV_CACHE_TTL_MS)
      ) {
        kvItems = this.kvCache.notifications;
      } else {
        try {
          const raw = await env.CONFIG_KV.get(KV_NOTIFICATIONS_KEY);
          this.lastKvRef = env.CONFIG_KV;
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              kvItems = parsed;
              this.kvCache = { timestamp: now, notifications: kvItems };
            }
          } else {
            this.kvCache = { timestamp: now, notifications: [...this.memoryBuffer] };
            kvItems = this.memoryBuffer;
          }
        } catch {
          kvItems = this.memoryBuffer;
        }
      }
    } else {
      kvItems = this.memoryBuffer;
    }

    const map = new Map<string, AdminNotification>();
    for (const item of kvItems) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
    for (const item of this.memoryBuffer) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }

    return Array.from(map.values());
  }

  async listAll(env: Env | undefined): Promise<AdminNotification[]> {
    const all = await this.loadAllMerged(env);
    return all.sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_STORED_NOTIFICATIONS);
  }

  async deleteById(
    env: Env | undefined,
    id: string
  ): Promise<{ deleted: boolean; remaining: number }> {
    const all = await this.loadAllMerged(env);
    const initialCount = all.length;
    const remainingItems = all.filter((n) => n.id !== id);
    const deleted = remainingItems.length < initialCount;

    this.memoryBuffer = this.memoryBuffer.filter((n) => n.id !== id);
    const sortedRemaining = remainingItems.sort((a, b) => a.timestamp - b.timestamp);
    this.lastKvRef = env?.CONFIG_KV ?? null;
    this.kvCache = { timestamp: Date.now(), notifications: sortedRemaining };

    if (env?.CONFIG_KV) {
      try {
        await env.CONFIG_KV.put(KV_NOTIFICATIONS_KEY, JSON.stringify(sortedRemaining));
      } catch (err) {
        console.warn('Failed to update admin notifications in CONFIG_KV:', err);
      }
    }

    return {
      deleted,
      remaining: sortedRemaining.length,
    };
  }

  async clearAll(env: Env | undefined): Promise<void> {
    this.memoryBuffer = [];
    this.lastKvRef = env?.CONFIG_KV ?? null;
    this.kvCache = { timestamp: Date.now(), notifications: [] };
    if (env?.CONFIG_KV) {
      try {
        await env.CONFIG_KV.put(KV_NOTIFICATIONS_KEY, JSON.stringify([]));
      } catch (err) {
        console.warn('Failed to clear admin notifications in CONFIG_KV:', err);
      }
    }
  }

  async listSince(env: Env | undefined, sinceTimestamp: number): Promise<AdminNotification[]> {
    const notifications = await this.loadAllMerged(env);
    return notifications
      .filter((n) => n.timestamp > sinceTimestamp)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  createSseStream(
    env: Env | undefined,
    options?: {
      since?: number;
      signal?: AbortSignal;
      pollIntervalMs?: number;
      heartbeatIntervalMs?: number;
    }
  ): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    const seenIds = new Set<string>();
    let lastSeenTimestamp = options?.since ?? Date.now();
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let isClosed = false;

    let cleanup = () => {};

    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        // Enqueue initial connected SSE comment
        controller.enqueue(encoder.encode(': connected\n\n'));

        cleanup = () => {
          if (isClosed) return;
          isClosed = true;
          this.subscribers.delete(subscriber);
          if (pollTimer !== null) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          if (heartbeatTimer !== null) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
          try {
            controller.close();
          } catch {
            // Stream may already be closed
          }
        };

        const subscriber = (notif: AdminNotification) => {
          if (isClosed) return;
          if (seenIds.has(notif.id)) return;
          seenIds.add(notif.id);
          if (seenIds.size > 200) {
            const first = seenIds.values().next().value;
            if (first !== undefined) seenIds.delete(first);
          }
          if (notif.timestamp > lastSeenTimestamp) {
            lastSeenTimestamp = notif.timestamp;
          }
          try {
            controller.enqueue(encoder.encode(formatSseNotificationEvent(notif)));
          } catch {
            cleanup();
          }
        };

        this.subscribers.add(subscriber);

        if (options?.signal) {
          if (options.signal.aborted) {
            cleanup();
            return;
          }
          options.signal.addEventListener('abort', cleanup, { once: true });
        }

        // Deliver initial notifications since the cursor timestamp
        void this.listSince(env, lastSeenTimestamp).then((items) => {
          if (isClosed) return;
          for (const item of items) {
            if (!seenIds.has(item.id)) {
              seenIds.add(item.id);
              if (seenIds.size > 200) {
                const first = seenIds.values().next().value;
                if (first !== undefined) seenIds.delete(first);
              }
              if (item.timestamp > lastSeenTimestamp) {
                lastSeenTimestamp = item.timestamp;
              }
              try {
                controller.enqueue(encoder.encode(formatSseNotificationEvent(item)));
              } catch {
                cleanup();
                return;
              }
            }
          }
        });

        // Periodic KV poll for cross-isolate notification propagation
        if (!isLocalSingleProcessEnv(env) || options?.pollIntervalMs !== undefined) {
          const pollInterval = Math.max(20, options?.pollIntervalMs ?? 2500);
          pollTimer = setInterval(async () => {
            if (isClosed) return;
            try {
              const recent = await this.listSince(env, lastSeenTimestamp);
              if (isClosed) return;
              for (const item of recent) {
                if (!seenIds.has(item.id)) {
                  seenIds.add(item.id);
                  if (seenIds.size > 200) {
                    const first = seenIds.values().next().value;
                    if (first !== undefined) seenIds.delete(first);
                  }
                  if (item.timestamp > lastSeenTimestamp) {
                    lastSeenTimestamp = item.timestamp;
                  }
                  controller.enqueue(encoder.encode(formatSseNotificationEvent(item)));
                }
              }
            } catch {
              // Ignore transient KV read failure in poll loop
            }
          }, pollInterval);
        }

        // Keep-alive heartbeat
        const heartbeatInterval = Math.max(500, options?.heartbeatIntervalMs ?? 15000);
        heartbeatTimer = setInterval(() => {
          if (isClosed) return;
          try {
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
          } catch {
            cleanup();
          }
        }, heartbeatInterval);
      },
      cancel: () => {
        cleanup();
      },
    });
  }
}

export const notificationHub = new NotificationHub();
