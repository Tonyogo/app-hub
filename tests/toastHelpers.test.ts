import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_VISIBLE_TOASTS,
  DEFAULT_TOAST_DURATION_MS,
  normalizeToastMessage,
  resolveToastDuration,
  enqueueToast,
  removeToastById,
  parseIncomingNotification,
  buildNotifyStreamUrl,
  type ToastItem,
  normalizeHistoryNotification,
  mergeNotificationHistory,
  countUnreadNotifications,
  formatUnreadBadge,
  formatNotificationTimestamp,
} from '../ui/src/utils/toastHelpers';

describe('toastHelpers', () => {
  it('normalizeToastMessage trims whitespace, strips leading checkmark prefixes, and handles non-strings', () => {
    expect(normalizeToastMessage('✓ 配置已实时更新生效！')).toBe('配置已实时更新生效！');
    expect(normalizeToastMessage('  ✓   Restored to default!  ')).toBe('Restored to default!');
    expect(normalizeToastMessage('Normal error message')).toBe('Normal error message');
    expect(normalizeToastMessage('   ')).toBe('');
    expect(normalizeToastMessage(null)).toBe('');
    expect(normalizeToastMessage(undefined)).toBe('');
  });

  it('resolveToastDuration returns type defaults or clamps custom finite durations to [500, 15000]', () => {
    expect(resolveToastDuration('success')).toBe(2500);
    expect(resolveToastDuration('info')).toBe(2500);
    expect(resolveToastDuration('warning')).toBe(4000);
    expect(resolveToastDuration('error')).toBe(4000);
    expect(DEFAULT_TOAST_DURATION_MS.success).toBe(2500);
    expect(DEFAULT_TOAST_DURATION_MS.error).toBe(4000);

    expect(resolveToastDuration('success', 100)).toBe(500);
    expect(resolveToastDuration('error', 60000)).toBe(15000);
    expect(resolveToastDuration('info', 3200.7)).toBe(3200);
    expect(resolveToastDuration('warning', Number.NaN)).toBe(4000);
  });

  it('enqueueToast ignores empty messages and deduplicates consecutive identical toasts', () => {
    const initial = enqueueToast([], {
      id: 't1',
      type: 'success',
      message: '✓ Saved!',
      createdAt: 1000,
    });
    expect(initial).toHaveLength(1);
    expect(initial[0]).toEqual({
      id: 't1',
      type: 'success',
      message: 'Saved!',
      durationMs: 2500,
      createdAt: 1000,
    });

    const afterEmpty = enqueueToast(initial, {
      id: 't-empty',
      type: 'error',
      message: '   ✓   ',
    });
    expect(afterEmpty).toEqual(initial);

    const afterDuplicate = enqueueToast(initial, {
      id: 't2',
      type: 'success',
      message: 'Saved!',
      createdAt: 2000,
    });
    expect(afterDuplicate).toHaveLength(1);
    expect(afterDuplicate[0].id).toBe('t2');
    expect(afterDuplicate[0].createdAt).toBe(2000);
  });

  it('enqueueToast enforces MAX_VISIBLE_TOASTS by evicting oldest items and removeToastById filters by id', () => {
    let queue: ToastItem[] = [];
    for (let i = 1; i <= 6; i++) {
      queue = enqueueToast(queue, {
        id: `id-${i}`,
        type: 'info',
        message: `Message ${i}`,
        createdAt: i * 100,
      });
    }
    expect(queue).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(queue.map((item) => item.id)).toEqual(['id-3', 'id-4', 'id-5', 'id-6']);

    const afterRemove = removeToastById(queue, 'id-4');
    expect(afterRemove.map((item) => item.id)).toEqual(['id-3', 'id-5', 'id-6']);
  });

  it('parseIncomingNotification formats optional title prefix, normalizes type, and rejects empty payloads', () => {
    expect(
      parseIncomingNotification({
        id: 'n-1',
        type: 'warning',
        title: '额度预警',
        message: '主节点 Gemini API 每日调用配额已使用 85%',
        durationMs: 5000,
        timestamp: 1730900000000,
      })
    ).toEqual({
      id: 'n-1',
      type: 'warning',
      message: '【额度预警】主节点 Gemini API 每日调用配额已使用 85%',
      durationMs: 5000,
      timestamp: 1730900000000,
    });

    // Does not double-prefix if message already starts with 【title】
    expect(
      parseIncomingNotification({
        type: 'info',
        title: '系统',
        message: '【系统】已完成同步',
      })
    ).toEqual({
      type: 'info',
      message: '【系统】已完成同步',
    });

    expect(parseIncomingNotification({ message: '   ' })).toBeNull();
    expect(parseIncomingNotification(null)).toBeNull();
  });

  it('buildNotifyStreamUrl encodes admin_key and since query parameters', () => {
    expect(buildNotifyStreamUrl('my secret+key', 1730900000000)).toBe(
      '/api/admin/notify/stream?since=1730900000000&admin_key=my%20secret%2Bkey'
    );
    expect(buildNotifyStreamUrl('', 1730900000000)).toBe(
      '/api/admin/notify/stream?since=1730900000000'
    );
  });

  it('App.tsx SSE useEffect depends on stable showToast (not mutable toast context object) and deduplicates seen notification IDs', () => {
    const appPath = path.resolve(__dirname, '../ui/src/App.tsx');
    const appCode = fs.readFileSync(appPath, 'utf-8');

    // Must not depend on `toast` object in the EventSource useEffect (which causes reconnect loop on showToast/dismissToast)
    expect(appCode).not.toContain('[isAuthenticated, adminKey, toast]');
    expect(appCode).toContain('[isAuthenticated, adminKey, showToast]');
    expect(appCode).toContain('seenNotificationIdsRef');
  });

  it('normalizeHistoryNotification and mergeNotificationHistory deduplicate by id and sort newest-first', () => {
    const item1 = normalizeHistoryNotification({
      id: 'n-1',
      type: 'info',
      title: 'Deploy',
      message: 'v1.0 deployed',
      timestamp: 1000,
    });
    expect(item1).toEqual({
      id: 'n-1',
      type: 'info',
      title: 'Deploy',
      message: 'v1.0 deployed',
      timestamp: 1000,
    });

    const merged = mergeNotificationHistory(
      [item1!],
      [
        { id: 'n-1', type: 'info', title: 'Deploy', message: 'v1.0 deployed', timestamp: 1000 },
        { id: 'n-2', type: 'warning', title: 'Quota', message: '85% used', timestamp: 3000 },
        { id: 'n-3', type: 'error', message: 'Node 2 down', timestamp: 2000 },
      ]
    );
    expect(merged.map((m) => m.id)).toEqual(['n-2', 'n-3', 'n-1']);
    expect(merged[0].title).toBe('Quota');
    expect(merged[0].message).toBe('85% used');
  });

  it('countUnreadNotifications, formatUnreadBadge, and formatNotificationTimestamp handle boundaries cleanly', () => {
    const list = [
      { id: 'n-3', type: 'error' as const, message: 'M3', timestamp: 3000 },
      { id: 'n-2', type: 'warning' as const, message: 'M2', timestamp: 2000 },
      { id: 'n-1', type: 'info' as const, message: 'M1', timestamp: 1000 },
    ];
    expect(countUnreadNotifications(list, 1500)).toBe(2);
    expect(countUnreadNotifications(list, 3000)).toBe(0);

    expect(formatUnreadBadge(0)).toBe('');
    expect(formatUnreadBadge(-5)).toBe('');
    expect(formatUnreadBadge(7)).toBe('7');
    expect(formatUnreadBadge(99)).toBe('99');
    expect(formatUnreadBadge(120)).toBe('99+');

    const sameDayNow = new Date(2026, 10, 6, 18, 30, 0).getTime();
    const sameDayTs = new Date(2026, 10, 6, 9, 5, 4).getTime();
    const prevDayTs = new Date(2026, 10, 5, 21, 15, 8).getTime();
    expect(formatNotificationTimestamp(sameDayTs, sameDayNow)).toBe('09:05:04');
    expect(formatNotificationTimestamp(prevDayTs, sameDayNow)).toBe('11-05 21:15:08');
  });

  it('HeaderNotifications component exists and is mounted in App.tsx with live notification wiring', () => {
    const compPath = path.resolve(__dirname, '../ui/src/components/HeaderNotifications.tsx');
    expect(fs.existsSync(compPath)).toBe(true);

    const appPath = path.resolve(__dirname, '../ui/src/App.tsx');
    const appCode = fs.readFileSync(appPath, 'utf-8');

    expect(appCode).toContain(
      "import { HeaderNotifications } from './components/HeaderNotifications'"
    );
    expect(appCode).toContain('<HeaderNotifications');
    expect(appCode).toContain('setLatestNotification(historyItem)');
  });
});
