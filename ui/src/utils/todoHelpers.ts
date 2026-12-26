export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
  createdAt: number;
  completedAt?: number;
}

export const MAX_TODO_TEXT_LENGTH = 500;
export const TEMP_TODO_ID_PREFIX = 'temp-';

export function isTempTodoId(id: string): boolean {
  return id.startsWith(TEMP_TODO_ID_PREFIX);
}

export function sortTodos(items: ReadonlyArray<TodoItem>): TodoItem[] {
  return [...items].sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }
    if (!a.completed) {
      if (b.createdAt !== a.createdAt) {
        return b.createdAt - a.createdAt;
      }
    } else {
      const aTime = a.completedAt ?? a.createdAt;
      const bTime = b.completedAt ?? b.createdAt;
      if (bTime !== aTime) {
        return bTime - aTime;
      }
    }
    return b.id.localeCompare(a.id);
  });
}

function normalizeTodoItem(raw: unknown): TodoItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string') {
    return null;
  }
  const id = record.id.trim();
  if (!id) {
    return null;
  }

  if (typeof record.text !== 'string') {
    return null;
  }
  const trimmedText = record.text.trim();
  if (!trimmedText) {
    return null;
  }
  const text =
    trimmedText.length > MAX_TODO_TEXT_LENGTH
      ? trimmedText.slice(0, MAX_TODO_TEXT_LENGTH)
      : trimmedText;

  if (typeof record.completed !== 'boolean') {
    return null;
  }

  if (typeof record.createdAt !== 'number' || !Number.isFinite(record.createdAt)) {
    return null;
  }

  const completedAt =
    typeof record.completedAt === 'number' && Number.isFinite(record.completedAt)
      ? record.completedAt
      : undefined;

  return {
    id,
    text,
    completed: record.completed,
    createdAt: record.createdAt,
    ...(completedAt !== undefined ? { completedAt } : {}),
  };
}

export function normalizeTodoItems(raw: unknown): TodoItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const map = new Map<string, TodoItem>();
  for (const entry of raw) {
    const normalized = normalizeTodoItem(entry);
    if (normalized) {
      map.set(normalized.id, normalized);
    }
  }

  return sortTodos(Array.from(map.values()));
}

export function countPendingTodos(items: ReadonlyArray<TodoItem>): number {
  let count = 0;
  for (const item of items) {
    if (!item.completed) {
      count += 1;
    }
  }
  return count;
}

export function formatTodoBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) {
    return '';
  }
  if (count > 99) {
    return '99+';
  }
  return String(Math.floor(count));
}

export function createOptimisticTodo(text: string, now: number = Date.now()): TodoItem {
  return {
    id: `${TEMP_TODO_ID_PREFIX}${now}-${Math.random().toString(36).slice(2, 8)}`,
    text: text.trim().slice(0, MAX_TODO_TEXT_LENGTH),
    completed: false,
    createdAt: now,
  };
}

export function applyOptimisticToggle(
  items: ReadonlyArray<TodoItem>,
  id: string,
  nextCompleted: boolean,
  now: number = Date.now()
): TodoItem[] {
  const next = items.map((item) => {
    if (item.id !== id) {
      return item;
    }
    if (nextCompleted) {
      return {
        id: item.id,
        text: item.text,
        completed: true,
        createdAt: item.createdAt,
        completedAt: item.completed ? (item.completedAt ?? now) : now,
      };
    }
    return {
      id: item.id,
      text: item.text,
      completed: false,
      createdAt: item.createdAt,
    };
  });

  return sortTodos(next);
}

export function formatTodoTimestamp(timestamp: number, now: number = Date.now()): string {
  if (!Number.isFinite(timestamp)) {
    return '';
  }
  const date = new Date(timestamp);
  const nowDate = new Date(now);
  const pad = (n: number): string => n.toString().padStart(2, '0');
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const timeStr = `${hh}:${mm}`;

  const isSameDay =
    date.getFullYear() === nowDate.getFullYear() &&
    date.getMonth() === nowDate.getMonth() &&
    date.getDate() === nowDate.getDate();

  if (isSameDay) {
    return timeStr;
  }

  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${timeStr}`;
}
