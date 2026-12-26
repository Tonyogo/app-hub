import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_TODO_TEXT_LENGTH,
  TEMP_TODO_ID_PREFIX,
  applyOptimisticToggle,
  countPendingTodos,
  createOptimisticTodo,
  formatTodoBadge,
  formatTodoTimestamp,
  isTempTodoId,
  normalizeTodoItems,
  sortTodos,
  type TodoItem,
} from '../ui/src/utils/todoHelpers';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('todoHelpers', () => {
  it('sortTodos orders pending newest-first, completed recently-completed-first, and tie-breaks by id desc', () => {
    const items: TodoItem[] = [
      { id: 'c-1', text: 'Done 1', completed: true, createdAt: 10, completedAt: 500 },
      { id: 'p-1', text: 'Pending 1', completed: false, createdAt: 100 },
      { id: 'c-2', text: 'Done 2', completed: true, createdAt: 20, completedAt: 500 },
      { id: 'p-2', text: 'Pending 2', completed: false, createdAt: 100 },
      { id: 'p-3', text: 'Pending 3', completed: false, createdAt: 200 },
      { id: 'c-3', text: 'Done 3', completed: true, createdAt: 700 },
    ];

    expect(sortTodos(items).map((item) => item.id)).toEqual([
      'p-3',
      'p-2',
      'p-1',
      'c-3',
      'c-2',
      'c-1',
    ]);
    expect(items[0].id).toBe('c-1');
  });

  it('normalizeTodoItems handles non-arrays, drops malformed entries, slices oversized text, and deduplicates by id', () => {
    expect(normalizeTodoItems(null)).toEqual([]);
    expect(normalizeTodoItems({})).toEqual([]);

    const normalized = normalizeTodoItems([
      null,
      { id: 'a', text: 'First version', completed: false, createdAt: 100 },
      { id: '', text: 'Bad id', completed: false, createdAt: 100 },
      { id: 'b', text: '   ', completed: false, createdAt: 100 },
      { id: 'c', text: 'Wrong type', completed: 1, createdAt: 100 },
      { id: 'd', text: 'Bad time', completed: false, createdAt: Number.NaN },
      {
        id: 'a',
        text: `  ${'k'.repeat(MAX_TODO_TEXT_LENGTH + 20)}  `,
        completed: true,
        createdAt: 200,
        completedAt: 300,
      },
    ]);

    expect(normalized).toEqual([
      {
        id: 'a',
        text: 'k'.repeat(MAX_TODO_TEXT_LENGTH),
        completed: true,
        createdAt: 200,
        completedAt: 300,
      },
    ]);
  });

  it('countPendingTodos counts only incomplete items and formatTodoBadge handles boundaries', () => {
    const items: TodoItem[] = [
      { id: '1', text: 'A', completed: false, createdAt: 1 },
      { id: '2', text: 'B', completed: true, createdAt: 2, completedAt: 3 },
      { id: '3', text: 'C', completed: false, createdAt: 4 },
    ];
    expect(countPendingTodos(items)).toBe(2);
    expect(countPendingTodos([])).toBe(0);

    expect(formatTodoBadge(0)).toBe('');
    expect(formatTodoBadge(-5)).toBe('');
    expect(formatTodoBadge(Number.NaN)).toBe('');
    expect(formatTodoBadge(7)).toBe('7');
    expect(formatTodoBadge(99)).toBe('99');
    expect(formatTodoBadge(120)).toBe('99+');
  });

  it('isTempTodoId and createOptimisticTodo use TEMP_TODO_ID_PREFIX cleanly', () => {
    const temp = createOptimisticTodo('  Write tests  ', 1730900000000);
    expect(temp.id.startsWith(TEMP_TODO_ID_PREFIX)).toBe(true);
    expect(isTempTodoId(temp.id)).toBe(true);
    expect(isTempTodoId('todo-1730900000000-abc123')).toBe(false);
    expect(temp.text).toBe('Write tests');
    expect(temp.completed).toBe(false);
    expect(temp.createdAt).toBe(1730900000000);
  });

  it('applyOptimisticToggle updates completion state, re-sorts, and ignores unknown ids', () => {
    const base: TodoItem[] = [
      { id: 'p-1', text: 'One', completed: false, createdAt: 100 },
      { id: 'p-2', text: 'Two', completed: false, createdAt: 200 },
    ];

    const completed = applyOptimisticToggle(base, 'p-2', true, 500);
    expect(completed.map((item) => item.id)).toEqual(['p-1', 'p-2']);
    expect(completed[1]).toEqual({
      id: 'p-2',
      text: 'Two',
      completed: true,
      createdAt: 200,
      completedAt: 500,
    });

    const reopened = applyOptimisticToggle(completed, 'p-2', false, 600);
    expect(reopened.map((item) => item.id)).toEqual(['p-2', 'p-1']);
    expect(reopened[0].completedAt).toBeUndefined();

    const unchanged = applyOptimisticToggle(base, 'missing', true, 700);
    expect(unchanged).toEqual([base[1], base[0]]);
  });

  it('formatTodoTimestamp formats same-day as HH:mm, previous-day as MM-DD HH:mm, and invalid as empty', () => {
    const now = new Date(2026, 11, 26, 16, 30, 0).getTime();
    const sameDay = new Date(2026, 11, 26, 9, 5, 42).getTime();
    const prevDay = new Date(2026, 11, 25, 21, 8, 12).getTime();

    expect(formatTodoTimestamp(sameDay, now)).toBe('09:05');
    expect(formatTodoTimestamp(prevDay, now)).toBe('12-25 21:08');
    expect(formatTodoTimestamp(Number.NaN, now)).toBe('');
  });
});

describe('HeaderTodos component contract', () => {
  it('implements controlled popover props, Obsidian Azure styling, mobile-safe input, serialized optimistic mutations, and temp-ID guards', () => {
    const src = readUi('components/HeaderTodos.tsx');

    // Controlled props contract
    expect(src).toContain('open?: boolean;');
    expect(src).toContain('onOpenChange?: (open: boolean) => void;');
    expect(src).toContain('hideMobileTrigger?: boolean;');
    expect(src).toContain('onPendingCountChange?: (pendingCount: number) => void;');

    // Wrapper, trigger, badge, and safe-area popover classes
    expect(src).toContain(
      "hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'"
    );
    expect(src).toContain("hideMobileTrigger ? 'hidden md:inline-flex' : ''");
    expect(src).toContain('ui-header-icon');
    expect(src).toContain('ui-header-icon-active');
    expect(src).toContain('h-8 w-8');
    expect(src).toContain('bg-rose-600 text-white');
    expect(src).toContain('fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header');
    expect(src).toContain('ui-mobile-popover-top');
    expect(src).toContain('ui-popover');

    // Mobile auto-zoom safe input
    expect(src).toContain('text-[16px] sm:text-xs');
    expect(src).toContain('maxLength={MAX_TODO_TEXT_LENGTH}');

    // Serialized mutation coordination & temp-ID guard
    expect(src).toContain('mutationChainRef');
    expect(src).toContain('mutationSeqRef');
    expect(src).toContain('activeMutationsRef');
    expect(src).toContain('needsResyncRef');
    expect(src).toContain('todosRef');
    expect(src).toContain('isTempTodoId');

    // Test IDs
    for (const testId of [
      'header-todos-trigger',
      'header-todos-badge',
      'header-todos-popover',
      'header-todos-clear-completed',
      'header-todos-input',
      'header-todos-add-btn',
      'header-todo-toggle-',
      'header-todo-delete-',
    ]) {
      expect(src).toContain(testId);
    }

    // Toast error feedback (destructuring stable error callback to avoid re-fetch loops)
    expect(src).toContain('showError(');
    expect(src).toContain('showErrorToast');

    // Quality & Obsidian Azure guardrails
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/\b(?:bg|text|border|ring|fill|stroke|divide)-slate-/);
    expect(src).not.toContain('text-zinc-400');
  });
});

describe('App.tsx HeaderTodos wiring', () => {
  it('mounts HeaderTodos without legacy HeaderNotifications or EventSource SSE code', () => {
    const app = readUi('App.tsx');

    expect(app).toContain("import { HeaderTodos } from './components/HeaderTodos'");
    expect(app).toContain("import { formatTodoBadge } from './utils/todoHelpers'");
    expect(app).toContain('<HeaderTodos');
    expect(app).toContain('hideMobileTrigger');
    expect(app).toContain('onPendingCountChange={setMobilePendingTodoCount}');
    expect(app).toContain('data-testid="mobile-menu-todos-btn"');
    expect(app).toContain('data-testid="mobile-menu-todos-badge"');

    expect(app).not.toContain('HeaderNotifications');
    expect(app).not.toContain('EventSource');
    expect(app).not.toContain('buildNotifyStreamUrl');
    expect(app).not.toContain('seenNotificationIdsRef');
    expect(app).not.toContain('latestNotification');
    expect(app).not.toContain('isMobileNotificationsOpen');
    expect(app).not.toContain('mobileUnreadCount');
  });
});
