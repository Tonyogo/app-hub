import { describe, it, expect } from 'vitest';
import {
  MAX_VISIBLE_TOASTS,
  DEFAULT_TOAST_DURATION_MS,
  normalizeToastMessage,
  resolveToastDuration,
  enqueueToast,
  removeToastById,
  type ToastItem,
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
});
