import type { Env, TodoItem } from '../types';

export const KV_TODOS_KEY = 'admin_todos';
export const MAX_STORED_TODOS = 200;
export const MAX_TODO_TEXT_LENGTH = 500;

export type TodoValidationResult = { ok: true; text: string } | { ok: false; error: string };

export type TodoCreateResult =
  | { ok: true; item: TodoItem; todos: TodoItem[] }
  | { ok: false; status: 400; error: string };

export interface TodoToggleResult {
  item: TodoItem;
  todos: TodoItem[];
}

export interface TodoRemoveResult {
  deleted: boolean;
  todos: TodoItem[];
}

export interface TodoClearCompletedResult {
  removedCount: number;
  todos: TodoItem[];
}

export function validateTodoText(raw: unknown): TodoValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Todo text cannot be empty' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Todo text cannot be empty' };
  }
  if (trimmed.length > MAX_TODO_TEXT_LENGTH) {
    return {
      ok: false,
      error: `Todo text must be ${MAX_TODO_TEXT_LENGTH} characters or fewer`,
    };
  }
  return { ok: true, text: trimmed };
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

export function normalizeTodoItem(raw: unknown): TodoItem | null {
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

export function normalizeTodoList(raw: unknown): TodoItem[] {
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

export class TodoService {
  private memoryStore: TodoItem[] = [];

  resetForTests(): void {
    this.memoryStore = [];
  }

  private async load(env: Env | undefined): Promise<TodoItem[]> {
    if (!env?.CONFIG_KV) {
      return sortTodos(this.memoryStore);
    }

    const raw = await env.CONFIG_KV.get(KV_TODOS_KEY);
    if (!raw) {
      return [];
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      return normalizeTodoList(parsed);
    } catch {
      return [];
    }
  }

  private async save(env: Env | undefined, items: ReadonlyArray<TodoItem>): Promise<TodoItem[]> {
    const sorted = sortTodos(items);
    if (!env?.CONFIG_KV) {
      this.memoryStore = sorted;
      return sorted;
    }

    await env.CONFIG_KV.put(KV_TODOS_KEY, JSON.stringify(sorted));
    return sorted;
  }

  async list(env: Env | undefined): Promise<TodoItem[]> {
    return this.load(env);
  }

  async create(
    env: Env | undefined,
    rawText: unknown,
    now: number = Date.now()
  ): Promise<TodoCreateResult> {
    const validation = validateTodoText(rawText);
    if (!validation.ok) {
      return { ok: false, status: 400, error: validation.error };
    }

    const current = await this.load(env);
    if (current.length >= MAX_STORED_TODOS) {
      return {
        ok: false,
        status: 400,
        error: `Todo limit reached (${MAX_STORED_TODOS}). Clear completed items or delete old todos first.`,
      };
    }

    const item: TodoItem = {
      id: `todo-${now}-${Math.random().toString(36).slice(2, 8)}`,
      text: validation.text,
      completed: false,
      createdAt: now,
    };

    const todos = await this.save(env, [item, ...current]);
    return { ok: true, item, todos };
  }

  async toggle(
    env: Env | undefined,
    id: string,
    completed?: boolean,
    now: number = Date.now()
  ): Promise<TodoToggleResult | null> {
    const current = await this.load(env);
    const index = current.findIndex((item) => item.id === id);
    if (index === -1) {
      return null;
    }

    const existing = current[index];
    const nextCompleted = typeof completed === 'boolean' ? completed : !existing.completed;
    const updatedItem: TodoItem = nextCompleted
      ? {
          id: existing.id,
          text: existing.text,
          completed: true,
          createdAt: existing.createdAt,
          completedAt: existing.completed ? (existing.completedAt ?? now) : now,
        }
      : {
          id: existing.id,
          text: existing.text,
          completed: false,
          createdAt: existing.createdAt,
        };

    const nextItems = [...current];
    nextItems[index] = updatedItem;
    const todos = await this.save(env, nextItems);
    return { item: updatedItem, todos };
  }

  async remove(env: Env | undefined, id: string): Promise<TodoRemoveResult> {
    const current = await this.load(env);
    const nextItems = current.filter((item) => item.id !== id);
    if (nextItems.length === current.length) {
      return { deleted: false, todos: current };
    }

    const todos = await this.save(env, nextItems);
    return { deleted: true, todos };
  }

  async clearCompleted(env: Env | undefined): Promise<TodoClearCompletedResult> {
    const current = await this.load(env);
    const remaining = current.filter((item) => !item.completed);
    const removedCount = current.length - remaining.length;
    if (removedCount === 0) {
      return { removedCount: 0, todos: current };
    }

    const todos = await this.save(env, remaining);
    return { removedCount, todos };
  }
}

export const todoService = new TodoService();
