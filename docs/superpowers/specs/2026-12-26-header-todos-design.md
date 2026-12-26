# Header Todos Replacement & Notification System Removal Design Specification

- **Date**: 2026-12-26
- **Status**: Draft (Ready for User Spec Review)
- **Target**: `app-hub` Worker API (`src/services/todoService.ts`, `src/routes/adminRoutes.ts`, `src/types/index.ts`) & Admin Console UI (`HeaderTodos`, `todoHelpers`, `App.tsx`, locales)

---

## 1. Background, Intent & Scope

### 1.1 Intended Outcome

Replace the existing header push-notification button and mobile menu entry with a lightweight, cloud-persisted todo checklist backed by `CONFIG_KV`, and completely retire the legacy server-side push-notification subsystem (`HeaderNotifications`, `notificationHub`, `/api/admin/notify*`, `/api/admin/notifications*`, SSE listener, and notification history helpers/locales).

### 1.2 Agreed Scope & Constraints

- **Persistence**: Uses `CONFIG_KV` with key `admin_todos`. Under local single-process deployment, `LocalKVNamespace` automatically persists it to `dataDir/kv/admin_todos.json`. No D1 schema changes and no coupling to `runtime_config`.
- **Full Push-Notification Retirement**:
  - Remove `src/services/notificationHub.ts`, `ui/src/components/HeaderNotifications.tsx`, and `tests/notificationHub.test.ts`.
  - Remove `POST /api/admin/notify`, `GET /api/admin/notify/stream`, `GET /api/admin/notifications`, `DELETE /api/admin/notifications`, and `DELETE /api/admin/notifications/:id` from `src/routes/adminRoutes.ts`.
  - Remove `NotificationType` and `AdminNotification` from `src/types/index.ts`.
  - Remove the `EventSource` SSE listener, notification refs/state, and `HeaderNotifications` wiring from `ui/src/App.tsx`.
  - Remove notification history and SSE URL helpers from `ui/src/utils/toastHelpers.ts`, and remove the `notifications` section from `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`.
  - **Retain `ToastContext` and core toast helpers** (`useToast`, `ToastProvider`, `enqueueToast`, `removeToastById`, `normalizeToastMessage`, `resolveToastDuration`, and `parseIncomingNotification` for `APP_HUB_TOAST` `postMessage` handling), because `PlaygroundView`, `DashboardView`, `ConfigModal`, `AgentGroupChatView`, `App.tsx`, and the new `HeaderTodos` rollback alerts depend on them.
- **Minimal Todo Data Model & Interactions**:
  - Fields: `id`, `text`, `completed`, `createdAt`, optional `completedAt`.
  - Operations: create, toggle completion, delete single item, clear completed items, manual refresh.
  - Badge: shows pending (`!completed`) item count on the desktop header icon and the mobile More-menu button (`""` when `<= 0`, `"1".."99"`, `"99+"` when `> 99`), and drives the mobile More trigger dot indicator (`mobile-more-unread-dot`).
- **Sync Strategy**: On-demand fetch (`GET /api/admin/todos` on mount, `adminKey`/`refreshTrigger` change, popover open, and manual refresh button) + optimistic local updates with rollback and Toast error feedback on failure. No SSE stream or polling timer.
- **Assumed Bounds** (explicitly documented during brainstorming):
  - Maximum stored items: `200` (`MAX_STORED_TODOS`).
  - Maximum trimmed text length: `500` characters (`MAX_TODO_TEXT_LENGTH`).
  - Ordering: pending items first sorted by `createdAt` descending (newest on top); completed items second sorted by `completedAt ?? createdAt` descending (most recently completed on top).
- **Engineering Standards**:
  - Zero new `any`; explicit return types on all exported functions and public methods.
  - Admin error responses strictly use `{ error: string }`.
  - UI strictly adheres to Obsidian Azure theme tokens (zero Slate utilities, zero `text-zinc-400`, zero unpaired pastel text), `ui-header-icon`, `ui-header-icon-active`, `ui-popover`, `ui-mobile-below-header`, and `ui-mobile-popover-top`.

### 1.3 Non-Goals

- Inline editing, priority levels, categories/tags, drag-and-drop reordering, due dates, notes, or filter tabs.
- Storing todos in `runtime_config` or creating D1/R2 tables.
- Multi-user/per-device separate todo lists (todos share a single admin list under `CONFIG_KV: admin_todos`).
- Deleting historical planning docs under `docs/superpowers/plans/`.
- Introducing an SSE stream or periodic background polling for todos.

---

## 2. Data Model & Backend Architecture

### 2.1 Shared Domain Type (`src/types/index.ts`)

Remove `NotificationType` and `AdminNotification`, and add:

```ts
export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
  createdAt: number;
  completedAt?: number;
}
```

### 2.2 Service Layer (`src/services/todoService.ts`)

Exports:

- Constants:
  - `KV_TODOS_KEY = 'admin_todos'`
  - `MAX_STORED_TODOS = 200`
  - `MAX_TODO_TEXT_LENGTH = 500`
- Pure helpers:
  - `validateTodoText(raw: unknown): { ok: true; text: string } | { ok: false; error: string }`
    - Rejects non-strings and whitespace-only strings (`"Todo text cannot be empty"`).
    - Trims leading/trailing whitespace and rejects strings longer than `500` characters (`"Todo text must be 500 characters or fewer"`).
  - `normalizeTodoItem(raw: unknown): TodoItem | null`
    - Validates object shape, non-empty string `id`, non-empty trimmed string `text` (sliced to `MAX_TODO_TEXT_LENGTH` if an externally edited KV record exceeds the limit; drops malformed items with empty `text`), boolean `completed`, finite numeric `createdAt`, and optional finite numeric `completedAt`.
  - `normalizeTodoList(raw: unknown): TodoItem[]`
    - Filters invalid entries, deduplicates by `id` (later entry wins), and returns `sortTodos(...)`.
  - `sortTodos(items: ReadonlyArray<TodoItem>): TodoItem[]`
    - Returns a new array: `!completed` before `completed`; within pending, `b.createdAt - a.createdAt`; within completed, `(b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt)`. Tie-breaks deterministically by `b.id.localeCompare(a.id)`.
- Service class `TodoService` & singleton `export const todoService = new TodoService()`:
  - **Edge statelessness**: No cross-request in-memory cache when `env?.CONFIG_KV` is bound. Every read fetches directly from `CONFIG_KV` so Cloudflare isolates observe fresh updates from other devices/isolates.
  - **Unbound-KV fallback**: Maintains an isolate-local `memoryStore: TodoItem[]` used solely when `env?.CONFIG_KV` is undefined (unit tests or unconfigured dev environments), plus `resetForTests(): void`.
  - `load(env: Env | undefined): Promise<TodoItem[]>` (private): reads and parses `CONFIG_KV.get(KV_TODOS_KEY)` inside a `try/catch` guard; falls back to `[]` on missing or corrupted JSON.
  - `save(env: Env | undefined, items: TodoItem[]): Promise<void>` (private): writes sorted `JSON.stringify(items)` to `CONFIG_KV.put(KV_TODOS_KEY, ...)` (or updates `memoryStore` when KV is unbound).
  - `list(env: Env | undefined): Promise<TodoItem[]>`
  - `create(env: Env | undefined, rawText: unknown, now?: number): Promise<{ ok: true; item: TodoItem; todos: TodoItem[] } | { ok: false; status: 400; error: string }>`
    - Validates text via `validateTodoText`.
    - Loads current list; if `current.length >= MAX_STORED_TODOS`, returns `{ ok: false, status: 400, error: 'Todo limit reached (200). Clear completed items or delete old todos first.' }`.
    - Builds `id: todo-${timestamp}-${Math.random().toString(36).slice(2, 8)}`, `completed: false`, `createdAt: timestamp`.
    - Saves sorted list and returns `{ ok: true, item, todos }`.
  - `toggle(env: Env | undefined, id: string, completed?: boolean, now?: number): Promise<{ item: TodoItem; todos: TodoItem[] } | null>`
    - Loads current list and locates item by `id`; returns `null` if absent.
    - Computes `nextCompleted = typeof completed === 'boolean' ? completed : !existing.completed`.
    - When `nextCompleted` is `true`, sets `completedAt: existing.completed ? (existing.completedAt ?? timestamp) : timestamp`. When `false`, omits `completedAt`.
    - Saves sorted list and returns `{ item, todos }`.
  - `remove(env: Env | undefined, id: string): Promise<{ deleted: boolean; todos: TodoItem[] }>`
    - Filters out `id`. Only writes back to KV if an item was actually removed. Returns `{ deleted, todos }`.
  - `clearCompleted(env: Env | undefined): Promise<{ removedCount: number; todos: TodoItem[] }>`
    - Keeps only `!item.completed`. Only writes back to KV if `removedCount > 0`. Returns `{ removedCount, todos }`.

### 2.3 API Endpoints (`src/routes/adminRoutes.ts`)

All routes remain protected by the existing `adminRoutes.use('*', ...)` authentication middleware (`x-admin-key` / `Authorization: Bearer` / `?admin_key=`).

| Method & Path                    | Request Body / Query                                | Success Response                              | Error Responses                            |
| -------------------------------- | --------------------------------------------------- | --------------------------------------------- | ------------------------------------------ |
| `GET /api/admin/todos`           | None                                                | `200 { todos: TodoItem[] }`                   | `401 { error }`                            |
| `POST /api/admin/todos`          | `{ text: string }`                                  | `201 { item: TodoItem, todos: TodoItem[] }`   | `400 { error }` (invalid JSON, empty/too long, limit reached), `401 { error }` |
| `PATCH /api/admin/todos/:id`     | `{ completed?: boolean }` (optional; empty toggles) | `200 { item: TodoItem, todos: TodoItem[] }`   | `400 { error }` (invalid non-boolean `completed` or invalid JSON when body is non-empty), `404 { error }`, `401 { error }` |
| `DELETE /api/admin/todos/:id`    | None                                                | `200 { deleted: boolean, todos: TodoItem[] }` | `401 { error }`                            |
| `DELETE /api/admin/todos`        | Optional `?scope=completed` (default: completed)    | `200 { removedCount: number, todos: TodoItem[] }` | `400 { error }` (unsupported `scope`), `401 { error }` |

Notes:
- Defaulting `DELETE /api/admin/todos` to `scope=completed` prevents accidental full-list wipes; rejecting unknown `scope` values explicitly with `400` keeps the contract strict.
- On `PATCH /api/admin/todos/:id`, validate that if `completed` is present on the parsed JSON body it is strictly a `boolean` (`typeof record.completed === 'boolean'`); otherwise return `400`.
- Decode `:id` safely via Hono's `c.req.param('id')`.
- Catch unexpected KV errors via standard JSON `500 { error: string }` handling so clients can roll back cleanly.

---

## 3. Frontend Architecture & UX

### 3.1 Pure Helper Module (`ui/src/utils/todoHelpers.ts`)

Defines `TodoItem` (matching `src/types/index.ts`) and exports:

- `MAX_TODO_TEXT_LENGTH = 500`
- `TEMP_TODO_ID_PREFIX = 'temp-'`
- `isTempTodoId(id: string): boolean`
- `sortTodos(items: ReadonlyArray<TodoItem>): TodoItem[]` — identical ordering to backend.
- `normalizeTodoItems(raw: unknown): TodoItem[]` — safely parses API response arrays and returns sorted list.
- `countPendingTodos(items: ReadonlyArray<TodoItem>): number` — count of `!item.completed`.
- `formatTodoBadge(count: number): string` — `""` for `<= 0`/non-finite, `"1".."99"`, `"99+"` for `> 99`.
- `createOptimisticTodo(text: string, now?: number): TodoItem` — creates item with `id: temp-${now}-${rand}`, `completed: false`, `createdAt: now`.
- `applyOptimisticToggle(items: ReadonlyArray<TodoItem>, id: string, nextCompleted: boolean, now?: number): TodoItem[]` — returns updated sorted list.
- `formatTodoTimestamp(timestamp: number, now?: number): string` — `HH:mm` on the same local calendar day, `MM-DD HH:mm` otherwise.

### 3.2 Component (`ui/src/components/HeaderTodos.tsx`)

#### Props Contract

Aligns with `HeaderQuickTranslate` / `HeaderModelUsage` (and existing responsive test expectations):

```ts
export interface HeaderTodosProps {
  adminKey?: string;
  refreshTrigger?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideMobileTrigger?: boolean;
  onPendingCountChange?: (pendingCount: number) => void;
}
```

#### Trigger Button & Controlled Popover Behavior

- Wrapper class: `relative text-left shrink-0 ${hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'}`.
- Trigger button:
  - `data-testid="header-todos-trigger"`
  - `className={`relative ui-header-icon h-8 w-8 text-xs cursor-pointer ${hideMobileTrigger ? 'hidden md:inline-flex' : ''} ${isOpen ? 'ui-header-icon-active' : ''}`}`
  - Icon: `ListTodo` (`w-4 h-4 shrink-0`)
  - Badge: rendered when `pendingCount > 0`, `data-testid="header-todos-badge"`, `bg-rose-600 text-white font-mono text-[9px] font-bold`.
- Backdrop (mobile below header): `fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40`.
- Popover dialog: `role="dialog"`, `aria-modal="true"`, `data-testid="header-todos-popover"`, `fixed inset-x-3 top-14 ui-mobile-popover-top sm:absolute sm:right-0 sm:left-auto sm:top-full mt-0 sm:mt-2 w-auto sm:w-96 ui-popover p-3 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans flex flex-col space-y-2.5`.
- Closes on outside click (`mousedown`) or `Escape` key.

#### Popover Layout & Interactions

1. **Header Row**: `ListTodo` icon + localized title (`todos.title`) + pending count badge/text (`todos.pendingCount`, e.g., `待办 3`) + conditional `Clear Completed` button (`data-testid="header-todos-clear-completed"`, shown only when `completedCount > 0`) + Refresh button (`RefreshCw`, spins while fetching) + Close button (`X`).
2. **Quick-Add Form**:
   - Single-row `<form>` with `<input type="text" ... maxLength={500} className="... text-[16px] sm:text-xs ..." />` (`text-[16px]` prevents iOS Safari auto-zoom; `data-testid="header-todos-input"`) and submit button (`Plus` icon, `data-testid="header-todos-add-btn"`, disabled when trimmed input is empty).
   - Auto-focuses input when opened on desktop viewports (`window.matchMedia('(min-width: 768px)').matches`), avoiding unwanted mobile keyboard jumps.
   - Submitting clears the input immediately and inserts an optimistic `temp-...` item at the top of the pending list. On API failure, removes the temporary item (restoring snapshot), restores the input text if the user hasn't typed a new draft, and calls `toast.error(...)`.
3. **Checklist Content** (`max-h-80 sm:max-h-96 overflow-y-auto space-y-1.5 pr-0.5`):
   - Empty state: `ListTodo` icon (subtle muted opacity) + `todos.empty`.
   - Pending items rendered first; when both pending and completed items exist (or when only completed items exist), displays a subtle divider label `todos.completedSection` (`已完成 ({count})`) above the completed items.
   - Each row:
     - Checkbox toggle button (`data-testid={`header-todo-toggle-${item.id}`}`, `aria-pressed={item.completed}`, `aria-label={item.completed ? t('todos.markIncomplete', '标记为未完成') : t('todos.markComplete', '标记为已完成')}`, disabled when `isTempTodoId(item.id)`). Renders crisp emerald check indicator when completed.
     - Text (`text-xs break-words leading-relaxed select-text`; completed items apply `line-through text-[var(--text-muted)]`).
     - Compact timestamp (`formatTodoTimestamp(item.completed ? (item.completedAt ?? item.createdAt) : item.createdAt)`).
     - Delete button (`data-testid={`header-todo-delete-${item.id}`}`, `Trash2`, disabled when `isTempTodoId(item.id)`, always visible on mobile and hover-revealed on desktop).

#### Request Coordination & Optimistic Rollback

- Tracks `mutationSeqRef` (incremented on every write start) and `activeMutationsRef` (count of in-flight writes).
- `fetchTodos(showErrorToast?: boolean)`: captures `seq = mutationSeqRef.current` before `fetch`. When the response arrives, applies the fetched `todos` only if `seq === mutationSeqRef.current && activeMutationsRef.current === 0`. This prevents stale `GET` responses from overwriting fresh optimistic or committed mutations. Silent background fetches (mount, `adminKey`/`refreshTrigger` change, popover open) do not emit error toasts; manual refreshes pass `showErrorToast = true` to surface `todos.errorLoad`.
- Mutations (`create`, `toggle`, `remove`, `clearCompleted`) update the UI optimistically on click/submit and execute their HTTP requests sequentially through a ref-based promise chain (`mutationChainRef`):
  1. Increment `mutationSeqRef.current` and `activeMutationsRef.current`.
  2. Capture `mySeq = mutationSeqRef.current` and `snapshot = todosRef.current` (latest ref avoids stale closure snapshots under rapid clicks).
  3. Apply the optimistic state update immediately (updating `todosRef.current` and triggering `onPendingCountChange`).
  4. Enqueue the HTTP request (with `x-admin-key` header if `adminKey` is provided) onto `mutationChainRef`.
  5. On `res.ok`, parse `normalizeTodoItems(data.todos)`. When `mySeq === mutationSeqRef.current` (the queue has reached the latest user action), replace UI state with the authoritative server list.
  6. On non-`2xx` response or network failure, emit `toast.error(...)` (and for `create`, restore the input draft if the input is currently empty). If `mySeq === mutationSeqRef.current`, immediately restore `snapshot`; otherwise mark `needsResyncRef.current = true` so the queue triggers a single authoritative `GET /api/admin/todos` once the final queued mutation finishes.
  7. In `finally`, decrement `activeMutationsRef.current`; if `activeMutationsRef.current === 0 && needsResyncRef.current`, clear the flag and call `fetchTodos(false)`.

This eliminates both full-list KV overwrite races on rapid clicks and stale-`GET` regressions with minimal code.

### 3.3 `ui/src/App.tsx` Integration

- Replace `HeaderNotifications` import with `HeaderTodos`.
- Remove notification imports (`buildNotifyStreamUrl`, `parseIncomingNotification`, `normalizeHistoryNotification`, `formatUnreadBadge`, `NotificationHistoryItem`) and import `formatTodoBadge` from `./utils/todoHelpers`.
- Replace `Bell` lucide icon import with `ListTodo`.
- Remove `lastNotifyTimestampRef`, `seenNotificationIdsRef`, `latestNotification`, the `EventSource` SSE `useEffect`, `isMobileNotificationsOpen`, and `mobileUnreadCount`.
- Add `isMobileTodosOpen` and `mobilePendingTodoCount`.
- Update mutual-exclusion close calls in `HeaderModelUsage`, `HeaderQuickTranslate`, `handleRefresh`, and Escape/outside handlers to close `isMobileTodosOpen` instead of `isMobileNotificationsOpen`.
- Mount `<HeaderTodos adminKey={adminKey} refreshTrigger={refreshTrigger} open={isMobileTodosOpen} onOpenChange={...} hideMobileTrigger onPendingCountChange={setMobilePendingTodoCount} />`.
- Mobile More button dot (`data-testid="mobile-more-unread-dot"`) renders when `mobilePendingTodoCount > 0`.
- Mobile More quick-actions button:
  - `data-testid="mobile-menu-todos-btn"`
  - Icon `ListTodo`, label `t('todos.title', '待办事项')`
  - Badge `data-testid="mobile-menu-todos-badge"` showing `formatTodoBadge(mobilePendingTodoCount)` when `mobilePendingTodoCount > 0`.

### 3.4 Localization (`ui/src/i18n/locales/zh.ts` & `en.ts`)

Remove `notifications` block and add `todos`:

```ts
// zh.ts
todos: {
  title: '待办事项',
  pendingCount: '待办 {count}',
  placeholder: '添加待办事项...',
  add: '添加',
  clearCompleted: '清空已完成',
  completedSection: '已完成 ({count})',
  empty: '暂无待办事项',
  delete: '删除待办',
  refresh: '刷新待办',
  markComplete: '标记为已完成',
  markIncomplete: '标记为未完成',
  errorLoad: '加载待办失败',
  errorAdd: '添加待办失败，已撤回',
  errorToggle: '更新待办状态失败，已恢复',
  errorDelete: '删除待办失败，已恢复',
  errorClear: '清空已完成待办失败，已恢复',
},
```

```ts
// en.ts
todos: {
  title: 'Todos',
  pendingCount: '{count} pending',
  placeholder: 'Add a todo...',
  add: 'Add',
  clearCompleted: 'Clear Completed',
  completedSection: 'Completed ({count})',
  empty: 'No todos yet',
  delete: 'Delete todo',
  refresh: 'Refresh todos',
  markComplete: 'Mark as completed',
  markIncomplete: 'Mark as incomplete',
  errorLoad: 'Failed to load todos',
  errorAdd: 'Failed to add todo, reverted',
  errorToggle: 'Failed to update todo, reverted',
  errorDelete: 'Failed to delete todo, reverted',
  errorClear: 'Failed to clear completed todos, reverted',
},
```

---

## 4. Cleanup Inventory & Testing Strategy

### 4.1 Files Removed

- `src/services/notificationHub.ts`
- `ui/src/components/HeaderNotifications.tsx`
- `tests/notificationHub.test.ts`

### 4.2 Files Modified

- `src/types/index.ts` — drop `NotificationType`, `AdminNotification`; add `TodoItem`.
- `src/routes/adminRoutes.ts` — drop `/notify`, `/notify/stream`, `/notifications*`; add `/todos*`.
- `ui/src/utils/toastHelpers.ts` — remove `MAX_HISTORY_NOTIFICATIONS`, `NotificationHistoryItem`, `normalizeHistoryNotification`, `mergeNotificationHistory`, `countUnreadNotifications`, `formatUnreadBadge`, `formatNotificationTimestamp`, `buildNotifyStreamUrl`; keep Toast queue + `parseIncomingNotification`.
- `ui/src/App.tsx` — swap `HeaderNotifications` + SSE stream for `HeaderTodos`.
- `ui/src/i18n/locales/zh.ts` & `en.ts` — swap `notifications` for `todos`.
- Existing test files updated to match the replacement:
  - `tests/localKV.test.ts` — test `TodoService` integration with `LocalKVNamespace` instead of `NotificationHub` (keep the generic `kv/{safeKey}.json` path-sanitization test using `admin_todos`).
  - `tests/toastHelpers.test.ts` — remove retired notification-history, SSE URL, and `HeaderNotifications` assertions; preserve Toast queue and `parseIncomingNotification` assertions.
  - `tests/enterpriseUiPolish.test.ts` — swap `HeaderNotifications.tsx` checks for `HeaderTodos.tsx`.
  - `tests/obsidianAzureUi.test.ts` — swap `HeaderNotifications` / `mobile-menu-notifications-*` / `onUnreadCountChange` checks for `HeaderTodos` / `mobile-menu-todos-*` / `onPendingCountChange`.
  - `tests/obsidianUiPhase1.test.ts` — swap `HeaderNotifications.tsx` check for `HeaderTodos.tsx`.
  - `tests/p0p1Consolidation.test.ts` — swap `HeaderNotifications.tsx` check for `HeaderTodos.tsx`.
  - `tests/themeColorSystem.test.ts` — swap `HeaderNotifications.tsx` target for `HeaderTodos.tsx`.

### 4.3 Files Added

- `src/services/todoService.ts`
- `ui/src/utils/todoHelpers.ts`
- `ui/src/components/HeaderTodos.tsx`
- `tests/todoService.test.ts`
  - Pure helper tests: `validateTodoText` (empty, whitespace, trim, 500-char boundary), `normalizeTodoItem` / `normalizeTodoList` (corrupt entry filtering, dedup), `sortTodos` (pending newest-first, completed recently-completed-first, deterministic tie-break).
  - `TodoService` tests: create/list/toggle/remove/clearCompleted with mock `CONFIG_KV`, unbound-KV memory fallback, `200`-item cap rejection, corrupted JSON KV recovery.
  - `adminRoutes` HTTP tests: `401` unauthorized, `GET /todos`, `POST /todos` (`201` + `400` invalid JSON/empty/too long/cap), `PATCH /todos/:id` (`200` explicit & implicit toggle + `400` bad type + `404` missing), `DELETE /todos/:id` (`200` deleted true/false), `DELETE /todos` (`scope=completed` default + `400` unknown scope), and verification that retired `/notify` / `/notifications` endpoints return `404`.
- `tests/todoHelpers.test.ts`
  - Pure helper tests: `sortTodos`, `normalizeTodoItems`, `countPendingTodos`, `formatTodoBadge` (0, negative, 7, 99, 120), `isTempTodoId`, `createOptimisticTodo`, `applyOptimisticToggle`, `formatTodoTimestamp` (same day vs previous day).
  - Source-wiring contract checks: `HeaderTodos.tsx` exists with controlled props, mobile zoom-safe input (`text-[16px] sm:text-xs`), rollback error toast handling, mutation serialization, temp-ID action guard, and `App.tsx` mounts `<HeaderTodos` without `EventSource` or `HeaderNotifications`.

### 4.4 Verification Gates

Run from `/Users/yogo/github/app-hub`:

1. `npm run check` (`typecheck` + `format:check` + full Vitest suite)
2. `npm run build` (UI bundle build + Worker typecheck)
