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
