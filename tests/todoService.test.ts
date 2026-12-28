import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import adminRoutes from '../src/routes/adminRoutes';
import {
  KV_TODOS_KEY,
  MAX_STORED_TODOS,
  MAX_TODO_TEXT_LENGTH,
  TodoService,
  normalizeTodoItem,
  normalizeTodoList,
  sortTodos,
  todoService,
  validateTodoText,
} from '../src/services/todoService';
import type { Env, KVNamespace, TodoItem } from '../src/types';

function createMockKV(initial?: Record<string, string>): {
  kv: KVNamespace;
  store: Map<string, string>;
  getCount: () => number;
  putCount: () => number;
} {
  const store = new Map<string, string>(Object.entries(initial ?? {}));
  let gets = 0;
  let puts = 0;

  const kv = {
    get: async (key: string): Promise<string | null> => {
      gets++;
      return store.get(key) ?? null;
    },
    put: async (key: string, value: string): Promise<void> => {
      puts++;
      store.set(key, value);
    },
    delete: async (key: string): Promise<void> => {
      store.delete(key);
    },
  } as unknown as KVNamespace;

  return {
    kv,
    store,
    getCount: () => gets,
    putCount: () => puts,
  };
}

function createAdminTestApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.route('/api/admin', adminRoutes);
  return app;
}

describe('todoService pure helpers', () => {
  it('validateTodoText trims whitespace, accepts 500 chars, and rejects invalid/empty/oversized values', () => {
    expect(validateTodoText(null)).toEqual({
      ok: false,
      error: 'Todo text cannot be empty',
    });
    expect(validateTodoText(123)).toEqual({
      ok: false,
      error: 'Todo text cannot be empty',
    });
    expect(validateTodoText('')).toEqual({
      ok: false,
      error: 'Todo text cannot be empty',
    });
    expect(validateTodoText('   \t\n  ')).toEqual({
      ok: false,
      error: 'Todo text cannot be empty',
    });

    const maxValid = 'a'.repeat(MAX_TODO_TEXT_LENGTH);
    expect(validateTodoText(`  ${maxValid}  `)).toEqual({
      ok: true,
      text: maxValid,
    });

    const tooLong = 'b'.repeat(MAX_TODO_TEXT_LENGTH + 1);
    expect(validateTodoText(tooLong)).toEqual({
      ok: false,
      error: 'Todo text must be 500 characters or fewer',
    });
  });

  it('normalizeTodoItem drops malformed entries, slices oversized text, and strips non-finite completedAt', () => {
    expect(normalizeTodoItem(null)).toBeNull();
    expect(normalizeTodoItem([])).toBeNull();
    expect(normalizeTodoItem({ text: 'missing id', completed: false, createdAt: 1 })).toBeNull();
    expect(
      normalizeTodoItem({ id: '   ', text: 'empty id', completed: false, createdAt: 1 })
    ).toBeNull();
    expect(normalizeTodoItem({ id: '1', text: '   ', completed: false, createdAt: 1 })).toBeNull();
    expect(
      normalizeTodoItem({ id: '1', text: 'bad flag', completed: 'false', createdAt: 1 })
    ).toBeNull();
    expect(
      normalizeTodoItem({ id: '1', text: 'bad time', completed: false, createdAt: Number.NaN })
    ).toBeNull();

    const oversized = normalizeTodoItem({
      id: '  t-big  ',
      text: `  ${'x'.repeat(MAX_TODO_TEXT_LENGTH + 25)}  `,
      completed: true,
      createdAt: 1000,
      completedAt: Number.POSITIVE_INFINITY,
    });
    expect(oversized).toEqual({
      id: 't-big',
      text: 'x'.repeat(MAX_TODO_TEXT_LENGTH),
      completed: true,
      createdAt: 1000,
    });

    const withCompletedAt = normalizeTodoItem({
      id: 't-done',
      text: '  ship it  ',
      completed: true,
      createdAt: 1000,
      completedAt: 2500,
    });
    expect(withCompletedAt).toEqual({
      id: 't-done',
      text: 'ship it',
      completed: true,
      createdAt: 1000,
      completedAt: 2500,
    });
  });

  it('normalizeTodoList drops invalid entries, deduplicates by id (later entry wins), and sorts deterministically', () => {
    expect(normalizeTodoList('not-an-array')).toEqual([]);
    expect(normalizeTodoList({})).toEqual([]);

    const result = normalizeTodoList([
      null,
      { id: 'p-1', text: 'Old text', completed: false, createdAt: 100 },
      { id: 'c-1', text: 'Done first', completed: true, createdAt: 50, completedAt: 500 },
      { id: 'p-1', text: 'Updated text', completed: false, createdAt: 200 },
      { id: 'bad', text: '   ', completed: false, createdAt: 300 },
      { id: 'c-2', text: 'Done fallback', completed: true, createdAt: 600 },
    ]);

    expect(result).toEqual([
      { id: 'p-1', text: 'Updated text', completed: false, createdAt: 200 },
      { id: 'c-2', text: 'Done fallback', completed: true, createdAt: 600 },
      { id: 'c-1', text: 'Done first', completed: true, createdAt: 50, completedAt: 500 },
    ]);
  });

  it('sortTodos puts pending newest-first, completed recently-completed-first, and tie-breaks by id desc', () => {
    const items: TodoItem[] = [
      { id: 'c-a', text: 'ca', completed: true, createdAt: 10, completedAt: 300 },
      { id: 'p-a', text: 'pa', completed: false, createdAt: 100 },
      { id: 'c-b', text: 'cb', completed: true, createdAt: 50, completedAt: 300 },
      { id: 'p-b', text: 'pb', completed: false, createdAt: 100 },
      { id: 'p-c', text: 'pc', completed: false, createdAt: 200 },
      { id: 'c-c', text: 'cc', completed: true, createdAt: 400 },
    ];
    const sorted = sortTodos(items);
    expect(sorted.map((item) => item.id)).toEqual(['p-c', 'p-b', 'p-a', 'c-c', 'c-b', 'c-a']);
    // Original array is untouched
    expect(items[0].id).toBe('c-a');
  });
});

describe('TodoService KV persistence & fallback', () => {
  beforeEach(() => {
    todoService.resetForTests();
  });

  it('supports full create/list/toggle/remove/clearCompleted lifecycle with CONFIG_KV', async () => {
    const mock = createMockKV();
    const env: Env = { CONFIG_KV: mock.kv };
    const service = new TodoService();

    expect(await service.list(env)).toEqual([]);

    const created1 = await service.create(env, '  First task  ', 1000);
    expect(created1.ok).toBe(true);
    if (!created1.ok) return;
    expect(created1.item.text).toBe('First task');
    expect(created1.item.completed).toBe(false);
    expect(created1.item.createdAt).toBe(1000);

    const created2 = await service.create(env, 'Second task', 2000);
    expect(created2.ok).toBe(true);
    if (!created2.ok) return;
    expect(created2.todos.map((t) => t.id)).toEqual([created2.item.id, created1.item.id]);

    // Implicit toggle to completed
    const toggledDone = await service.toggle(env, created2.item.id, undefined, 3000);
    expect(toggledDone?.item.completed).toBe(true);
    expect(toggledDone?.item.completedAt).toBe(3000);
    expect(toggledDone?.todos.map((t) => t.id)).toEqual([created1.item.id, created2.item.id]);

    // Explicit completed=true preserves existing completedAt
    const toggledAgain = await service.toggle(env, created2.item.id, true, 4000);
    expect(toggledAgain?.item.completed).toBe(true);
    expect(toggledAgain?.item.completedAt).toBe(3000);

    // Toggle back to pending clears completedAt
    const toggledBack = await service.toggle(env, created2.item.id, false, 5000);
    expect(toggledBack?.item.completed).toBe(false);
    expect(toggledBack?.item.completedAt).toBeUndefined();

    // Missing toggle returns null
    expect(await service.toggle(env, 'non-existent', true, 6000)).toBeNull();

    // clearCompleted skips kv.put when 0 completed
    const putsBeforeEmptyClear = mock.putCount();
    const emptyClear = await service.clearCompleted(env);
    expect(emptyClear.removedCount).toBe(0);
    expect(mock.putCount()).toBe(putsBeforeEmptyClear);

    // Complete one and clearCompleted removes only completed
    await service.toggle(env, created1.item.id, true, 6500);
    const cleared = await service.clearCompleted(env);
    expect(cleared.removedCount).toBe(1);
    expect(cleared.todos.map((t) => t.id)).toEqual([created2.item.id]);

    // Remove missing skips kv.put
    const putsBeforeMissingRemove = mock.putCount();
    const missingRemove = await service.remove(env, 'does-not-exist');
    expect(missingRemove.deleted).toBe(false);
    expect(mock.putCount()).toBe(putsBeforeMissingRemove);

    // Remove existing deletes it
    const removed = await service.remove(env, created2.item.id);
    expect(removed.deleted).toBe(true);
    expect(removed.todos).toEqual([]);
  });

  it('uses isolate-local memoryStore only when CONFIG_KV is unbound and resets via resetForTests', async () => {
    const created = await todoService.create(undefined, 'Memory task', 1000);
    expect(created.ok).toBe(true);
    expect(await todoService.list(undefined)).toHaveLength(1);

    todoService.resetForTests();
    expect(await todoService.list(undefined)).toEqual([]);
  });

  it('recovers gracefully from corrupted KV JSON and reads fresh KV without cross-request cache', async () => {
    const mock = createMockKV({ [KV_TODOS_KEY]: '{bad-json' });
    const env: Env = { CONFIG_KV: mock.kv };
    const service = new TodoService();

    expect(await service.list(env)).toEqual([]);

    mock.store.set(KV_TODOS_KEY, JSON.stringify({ not: 'an array' }));
    expect(await service.list(env)).toEqual([]);

    const created = await service.create(env, 'Recovered item', 1200);
    expect(created.ok).toBe(true);

    // External KV mutation is immediately visible (no in-memory cache when KV is bound)
    const externalItem: TodoItem = {
      id: 'ext-1',
      text: 'External update',
      completed: false,
      createdAt: 5000,
    };
    mock.store.set(KV_TODOS_KEY, JSON.stringify([externalItem]));
    expect(await service.list(env)).toEqual([externalItem]);
  });

  it('rejects creating the 201st todo item', async () => {
    const seed: TodoItem[] = Array.from({ length: MAX_STORED_TODOS }, (_, i) => ({
      id: `todo-${i}`,
      text: `Item ${i}`,
      completed: false,
      createdAt: i + 1,
    }));
    const mock = createMockKV({ [KV_TODOS_KEY]: JSON.stringify(seed) });
    const env: Env = { CONFIG_KV: mock.kv };
    const service = new TodoService();

    const rejected = await service.create(env, 'One too many', 99999);
    expect(rejected).toEqual({
      ok: false,
      status: 400,
      error: 'Todo limit reached (200). Clear completed items or delete old todos first.',
    });
  });
});

describe('adminRoutes /api/admin/todos & retired notification endpoints', () => {
  beforeEach(() => {
    todoService.resetForTests();
  });

  it('enforces admin key auth on GET /api/admin/todos', async () => {
    const app = createAdminTestApp();
    const mock = createMockKV();
    const env: Env = { ADMIN_SECRET_KEY: 'secret-123', CONFIG_KV: mock.kv };

    const res = await app.fetch(new Request('http://localhost/api/admin/todos'), env);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized: invalid admin key' });
  });

  it('handles POST, GET, PATCH, DELETE item, and DELETE clear-completed contracts', async () => {
    const app = createAdminTestApp();
    const mock = createMockKV();
    const env: Env = { ADMIN_SECRET_KEY: 'secret-123', CONFIG_KV: mock.kv };
    const authHeaders = { 'x-admin-key': 'secret-123' };

    // POST invalid JSON
    const badJson = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: '{invalid',
      }),
      env
    );
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ error: 'Invalid JSON body' });

    // POST empty text
    const emptyText = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '   ' }),
      }),
      env
    );
    expect(emptyText.status).toBe(400);
    expect(await emptyText.json()).toEqual({ error: 'Todo text cannot be empty' });

    // POST 501-char text
    const tooLong = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'z'.repeat(MAX_TODO_TEXT_LENGTH + 1) }),
      }),
      env
    );
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({
      error: 'Todo text must be 500 characters or fewer',
    });

    // POST valid items
    const createRes1 = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Ship v2' }),
      }),
      env
    );
    expect(createRes1.status).toBe(201);
    const created1 = (await createRes1.json()) as { item: TodoItem; todos: TodoItem[] };
    expect(created1.item.text).toBe('Ship v2');
    expect(created1.todos).toHaveLength(1);

    const createRes2 = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Keep pending' }),
      }),
      env
    );
    expect(createRes2.status).toBe(201);
    const created2 = (await createRes2.json()) as { item: TodoItem; todos: TodoItem[] };

    // GET list
    const listRes = await app.fetch(
      new Request('http://localhost/api/admin/todos', { headers: authHeaders }),
      env
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { todos: TodoItem[] };
    expect(listBody.todos).toHaveLength(2);

    // PATCH empty body toggles completed
    const patchEmpty = await app.fetch(
      new Request(`http://localhost/api/admin/todos/${encodeURIComponent(created1.item.id)}`, {
        method: 'PATCH',
        headers: authHeaders,
      }),
      env
    );
    expect(patchEmpty.status).toBe(200);
    const patchEmptyBody = (await patchEmpty.json()) as { item: TodoItem; todos: TodoItem[] };
    expect(patchEmptyBody.item.completed).toBe(true);

    // PATCH {} toggles back to pending
    const patchEmptyObj = await app.fetch(
      new Request(`http://localhost/api/admin/todos/${encodeURIComponent(created1.item.id)}`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env
    );
    expect(patchEmptyObj.status).toBe(200);
    const patchEmptyObjBody = (await patchEmptyObj.json()) as { item: TodoItem };
    expect(patchEmptyObjBody.item.completed).toBe(false);

    // PATCH explicit completed: true
    const patchExplicit = await app.fetch(
      new Request(`http://localhost/api/admin/todos/${encodeURIComponent(created1.item.id)}`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: true }),
      }),
      env
    );
    expect(patchExplicit.status).toBe(200);
    expect(((await patchExplicit.json()) as { item: TodoItem }).item.completed).toBe(true);

    // PATCH non-boolean completed returns 400
    const patchBadType = await app.fetch(
      new Request(`http://localhost/api/admin/todos/${encodeURIComponent(created1.item.id)}`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: 'true' }),
      }),
      env
    );
    expect(patchBadType.status).toBe(400);
    expect(await patchBadType.json()).toEqual({ error: "Field 'completed' must be a boolean" });

    // PATCH malformed non-empty JSON returns 400
    const patchMalformed = await app.fetch(
      new Request(`http://localhost/api/admin/todos/${encodeURIComponent(created1.item.id)}`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: '{bad',
      }),
      env
    );
    expect(patchMalformed.status).toBe(400);
    expect(await patchMalformed.json()).toEqual({ error: 'Invalid JSON body' });

    // PATCH unknown id returns 404
    const patchMissing = await app.fetch(
      new Request('http://localhost/api/admin/todos/unknown-id', {
        method: 'PATCH',
        headers: authHeaders,
      }),
      env
    );
    expect(patchMissing.status).toBe(404);
    expect(await patchMissing.json()).toEqual({ error: 'Todo not found' });

    // DELETE unsupported scope returns 400
    const badScope = await app.fetch(
      new Request('http://localhost/api/admin/todos?scope=all', {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(badScope.status).toBe(400);
    expect(await badScope.json()).toEqual({ error: "Unsupported scope. Expected 'completed'" });

    // DELETE default scope clears only completed items
    const clearDefault = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(clearDefault.status).toBe(200);
    const clearBody = (await clearDefault.json()) as { removedCount: number; todos: TodoItem[] };
    expect(clearBody.removedCount).toBe(1);
    expect(clearBody.todos.map((t) => t.id)).toEqual([created2.item.id]);

    // DELETE ?scope=completed returns removedCount: 0 when none completed
    const clearExplicit = await app.fetch(
      new Request('http://localhost/api/admin/todos?scope=completed', {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(clearExplicit.status).toBe(200);
    expect(((await clearExplicit.json()) as { removedCount: number }).removedCount).toBe(0);

    // DELETE single item: first true, second false
    const delOne = await app.fetch(
      new Request(`http://localhost/api/admin/todos/${encodeURIComponent(created2.item.id)}`, {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(delOne.status).toBe(200);
    expect(await delOne.json()).toEqual({ deleted: true, todos: [] });

    const delAgain = await app.fetch(
      new Request(`http://localhost/api/admin/todos/${encodeURIComponent(created2.item.id)}`, {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(delAgain.status).toBe(200);
    expect(await delAgain.json()).toEqual({ deleted: false, todos: [] });
  });

  it('returns 400 when posting the 201st todo and 500 when KV fails unexpectedly', async () => {
    const app = createAdminTestApp();
    const authHeaders = { 'x-admin-key': 'secret-123' };

    const seed: TodoItem[] = Array.from({ length: MAX_STORED_TODOS }, (_, i) => ({
      id: `todo-${i}`,
      text: `Item ${i}`,
      completed: false,
      createdAt: i + 1,
    }));
    const fullKv = createMockKV({ [KV_TODOS_KEY]: JSON.stringify(seed) });
    const fullEnv: Env = { ADMIN_SECRET_KEY: 'secret-123', CONFIG_KV: fullKv.kv };

    const overflowRes = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Overflow item' }),
      }),
      fullEnv
    );
    expect(overflowRes.status).toBe(400);
    expect(await overflowRes.json()).toEqual({
      error: 'Todo limit reached (200). Clear completed items or delete old todos first.',
    });

    const failingEnv: Env = {
      ADMIN_SECRET_KEY: 'secret-123',
      CONFIG_KV: {
        get: async () => {
          throw new Error('KV read failure');
        },
        put: async () => {
          throw new Error('KV write failure');
        },
        delete: async () => {
          throw new Error('KV delete failure');
        },
      } as unknown as KVNamespace,
    };

    const failGet = await app.fetch(
      new Request('http://localhost/api/admin/todos', { headers: authHeaders }),
      failingEnv
    );
    expect(failGet.status).toBe(500);
    expect(await failGet.json()).toEqual({ error: 'KV read failure' });

    const failPost = await app.fetch(
      new Request('http://localhost/api/admin/todos', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Trigger failure' }),
      }),
      failingEnv
    );
    expect(failPost.status).toBe(500);
    expect(await failPost.json()).toEqual({ error: 'KV read failure' });
  });

  it('returns 404 for all retired notification endpoints', async () => {
    const app = createAdminTestApp();
    const env: Env = { ADMIN_SECRET_KEY: 'secret-123' };
    const authHeaders = { 'x-admin-key': 'secret-123' };

    const retired: Array<{ method: string; url: string }> = [
      { method: 'POST', url: 'http://localhost/api/admin/notify' },
      { method: 'GET', url: 'http://localhost/api/admin/notify/stream' },
      { method: 'GET', url: 'http://localhost/api/admin/notifications' },
      { method: 'DELETE', url: 'http://localhost/api/admin/notifications' },
      { method: 'DELETE', url: 'http://localhost/api/admin/notifications/x' },
    ];

    for (const req of retired) {
      const res = await app.fetch(
        new Request(req.url, { method: req.method, headers: authHeaders }),
        env
      );
      expect(res.status, `${req.method} ${req.url} should be 404`).toBe(404);
    }
  });
});
