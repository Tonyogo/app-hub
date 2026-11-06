export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  type: ToastType;
  message: string;
  durationMs: number;
  createdAt: number;
}

export interface EnqueueToastInput {
  id?: string;
  type: ToastType;
  message: string;
  durationMs?: number;
  createdAt?: number;
}

export const MAX_VISIBLE_TOASTS = 4;

export const DEFAULT_TOAST_DURATION_MS: Record<ToastType, number> = {
  success: 2500,
  info: 2500,
  warning: 4000,
  error: 4000,
};

/**
 * Normalizes toast messages by trimming whitespace, stripping leading checkmark prefixes,
 * and handling non-string inputs safely.
 */
export function normalizeToastMessage(rawMessage: unknown): string {
  if (typeof rawMessage !== 'string') {
    return '';
  }
  return rawMessage
    .trim()
    .replace(/^✓+\s*/, '')
    .trim();
}

/**
 * Resolves toast duration in milliseconds:
 * Uses explicit finite number clamped to [500, 15000] if provided,
 * otherwise falls back to type defaults (2500ms for success/info, 4000ms for warning/error).
 */
export function resolveToastDuration(type: ToastType, customDurationMs?: number): number {
  if (typeof customDurationMs === 'number' && Number.isFinite(customDurationMs)) {
    return Math.min(15000, Math.max(500, Math.floor(customDurationMs)));
  }
  return DEFAULT_TOAST_DURATION_MS[type];
}

/**
 * Pure queue insertion helper:
 * - Normalizes message; ignores empty strings
 * - Replaces the trailing toast if type and message match the last item
 * - Otherwise appends the new toast and caps queue length to maxItems (oldest evicted first)
 */
export function enqueueToast(
  queue: ReadonlyArray<ToastItem>,
  input: EnqueueToastInput,
  maxItems: number = MAX_VISIBLE_TOASTS
): ToastItem[] {
  const message = normalizeToastMessage(input.message);
  if (!message) {
    return [...queue];
  }

  const createdAt =
    typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
      ? input.createdAt
      : Date.now();
  const durationMs = resolveToastDuration(input.type, input.durationMs);
  const id = input.id || `toast-${createdAt}-${Math.random().toString(36).slice(2, 7)}`;
  const newItem: ToastItem = {
    id,
    type: input.type,
    message,
    durationMs,
    createdAt,
  };

  if (queue.length > 0) {
    const lastItem = queue[queue.length - 1];
    if (lastItem.type === input.type && lastItem.message === message) {
      return [...queue.slice(0, -1), newItem];
    }
  }

  const limit = Math.max(1, maxItems);
  const next = [...queue, newItem];
  return next.slice(-limit);
}

/**
 * Removes a toast from the queue by its unique id.
 */
export function removeToastById(queue: ReadonlyArray<ToastItem>, id: string): ToastItem[] {
  return queue.filter((item) => item.id !== id);
}

export interface ParsedIncomingNotification {
  id?: string;
  type: ToastType;
  message: string;
  durationMs?: number;
  timestamp?: number;
}

/**
 * Validates and normalizes incoming notification payloads from SSE or postMessage.
 * Formats optional title prefix as 【title】message without duplication.
 */
export function parseIncomingNotification(raw: unknown): ParsedIncomingNotification | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const rawMsg = record.message ?? record.text ?? record.content;
  const normalizedMsg = normalizeToastMessage(rawMsg);
  if (!normalizedMsg) {
    return null;
  }

  const type: ToastType =
    record.type === 'success' ||
    record.type === 'error' ||
    record.type === 'warning' ||
    record.type === 'info'
      ? record.type
      : 'info';

  let finalMessage = normalizedMsg;
  if (typeof record.title === 'string' && record.title.trim()) {
    const titlePrefix = `【${record.title.trim()}】`;
    if (!finalMessage.startsWith(titlePrefix)) {
      finalMessage = `${titlePrefix}${finalMessage}`;
    }
  }

  return {
    ...(typeof record.id === 'string' ? { id: record.id } : {}),
    type,
    message: finalMessage,
    ...(typeof record.durationMs === 'number' && Number.isFinite(record.durationMs)
      ? { durationMs: resolveToastDuration(type, record.durationMs) }
      : {}),
    ...(typeof record.timestamp === 'number' && Number.isFinite(record.timestamp)
      ? { timestamp: record.timestamp }
      : {}),
  };
}

export const MAX_HISTORY_NOTIFICATIONS = 50;

export interface NotificationHistoryItem {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
  timestamp: number;
}

/**
 * Normalizes an unknown object into a valid NotificationHistoryItem or returns null if invalid.
 * Preserves title as a distinct optional field without modifying the message body.
 */
export function normalizeHistoryNotification(raw: unknown): NotificationHistoryItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const rawMsg = record.message ?? record.text ?? record.content;
  const normalizedMsg = normalizeToastMessage(rawMsg);
  if (!normalizedMsg) {
    return null;
  }

  const type: ToastType =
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

  let finalMessage = normalizedMsg;
  if (title) {
    const titlePrefix = `【${title}】`;
    if (finalMessage.startsWith(titlePrefix)) {
      finalMessage = finalMessage.slice(titlePrefix.length).trim();
    }
  }

  const timestamp =
    typeof record.timestamp === 'number' && Number.isFinite(record.timestamp)
      ? record.timestamp
      : Date.now();

  const id =
    typeof record.id === 'string' && record.id.trim()
      ? record.id.trim()
      : `notif-${timestamp}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    type,
    ...(title ? { title } : {}),
    message: finalMessage,
    timestamp,
  };
}

/**
 * Merges existing history with incoming notification items, deduplicating by id
 * and sorting descending (newest-first: b.timestamp - a.timestamp), capped at maxItems.
 */
export function mergeNotificationHistory(
  existing: ReadonlyArray<NotificationHistoryItem>,
  incoming: ReadonlyArray<unknown>,
  maxItems: number = MAX_HISTORY_NOTIFICATIONS
): NotificationHistoryItem[] {
  const map = new Map<string, NotificationHistoryItem>();

  for (const item of existing) {
    const normalized = normalizeHistoryNotification(item);
    if (normalized) {
      map.set(normalized.id, normalized);
    }
  }

  for (const raw of incoming) {
    const normalized = normalizeHistoryNotification(raw);
    if (normalized) {
      map.set(normalized.id, normalized);
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, Math.max(1, maxItems));
}

/**
 * Counts the number of notifications strictly newer than the lastReadTimestamp cursor.
 */
export function countUnreadNotifications(
  items: ReadonlyArray<NotificationHistoryItem>,
  lastReadTimestamp: number
): number {
  const threshold = Number.isFinite(lastReadTimestamp) ? lastReadTimestamp : 0;
  return items.filter((item) => item.timestamp > threshold).length;
}

/**
 * Formats unread count badge: returns "" if <= 0, "1".."99", or "99+" if > 99.
 */
export function formatUnreadBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) {
    return '';
  }
  if (count > 99) {
    return '99+';
  }
  return String(Math.floor(count));
}

/**
 * Formats notification timestamp:
 * Returns "HH:mm:ss" if the timestamp is on the same day as now,
 * otherwise returns "MM-DD HH:mm:ss".
 */
export function formatNotificationTimestamp(
  timestamp: number,
  now: number = Date.now()
): string {
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  const nowDate = new Date(now);

  const pad = (n: number) => n.toString().padStart(2, '0');
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  const timeStr = `${hh}:${mm}:${ss}`;

  const isSameDay =
    date.getFullYear() === nowDate.getFullYear() &&
    date.getMonth() === nowDate.getMonth() &&
    date.getDate() === nowDate.getDate();

  if (isSameDay) {
    return timeStr;
  }

  const MM = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  return `${MM}-${dd} ${timeStr}`;
}

/**
 * Constructs the SSE notification stream URL with cursor timestamp and optional admin_key query param.
 */
export function buildNotifyStreamUrl(adminKey?: string, since: number = Date.now()): string {
  const base = `/api/admin/notify/stream?since=${Math.floor(since)}`;
  if (adminKey && adminKey.trim()) {
    return `${base}&admin_key=${encodeURIComponent(adminKey.trim())}`;
  }
  return base;
}
