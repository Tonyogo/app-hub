# Header Todos Replacement & Notification System Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the header push-notification button and mobile menu entry with a cloud-persisted minimal todo checklist backed by `CONFIG_KV` (`admin_todos`), and completely remove the legacy server-side push-notification subsystem while preserving `ToastContext`.

**Architecture:** Mirror the project's existing layered layout: add `TodoItem` in `src/types/index.ts`, stateless KV-backed `TodoService` in `src/services/todoService.ts`, and `/api/admin/todos` REST routes in `src/routes/adminRoutes.ts` while deleting `notificationHub.ts` and `/notify*` / `/notifications*` routes. On the frontend, add pure sorting/normalization/optimistic helpers in `ui/src/utils/todoHelpers.ts`, controlled popover `ui/src/components/HeaderTodos.tsx` with serialized optimistic writes and rollback toasts, swap `HeaderNotifications` + SSE listener in `ui/src/App.tsx`, update locales, and migrate existing UI contract tests.

**Tech Stack:** TypeScript (strict), Hono, Cloudflare Workers KV (`CONFIG_KV`) / `LocalKVNamespace`, React 18, Tailwind CSS, `lucide-react`, Vitest, Prettier.

**Spec:** `docs/superpowers/specs/2026-12-26-header-todos-design.md`

## Global Constraints

- **Persistence**: `CONFIG_KV` key `admin_todos` (under local deployment, `LocalKVNamespace` persists to `dataDir/kv/admin_todos.json`). Zero D1/R2 schema changes; never store todos in `runtime_config`.
- **Bounds & ordering**: `MAX_STORED_TODOS = 200`; `MAX_TODO_TEXT_LENGTH = 500` (trimmed). Pending items first (`createdAt` desc), completed items second (`completedAt ?? createdAt` desc), deterministic tie-break `b.id.localeCompare(a.id)`.
- **Edge statelessness**: No cross-request in-memory cache when `env?.CONFIG_KV` is bound; isolate-local `memoryStore` is used solely when `env?.CONFIG_KV` is undefined.
- **Type safety**: Zero new `any`; explicit return types on all exported functions and public class methods.
- **Admin error format**: All `/api/admin/*` error responses strictly return `{ error: string }`.
- **Retained toast infrastructure**: Keep `ToastContext` (`useToast`, `ToastProvider`, `APP_HUB_TOAST` `postMessage` listener) and core toast helpers (`enqueueToast`, `removeToastById`, `normalizeToastMessage`, `resolveToastDuration`, `parseIncomingNotification`).
- **UI & mobile standards**: Follow Obsidian Azure tokens (zero Slate utilities, zero `text-zinc-400`, zero unpaired pastel text), `ui-header-icon h-8 w-8`, `ui-header-icon-active`, `ui-popover`, `ui-mobile-below-header`, `ui-mobile-popover-top`, `bg-rose-600 text-white` badge, and `text-[16px] sm:text-xs` on the quick-add `<input>`.
- **No SSE or polling**: On-demand fetch (`GET /api/admin/todos` on mount, `adminKey`/`refreshTrigger` change, popover open, manual refresh) + optimistic writes with rollback and Toast error feedback.
- **Verification**: All changes verified via `npm run check` (`typecheck` + `format:check` + Vitest) and `npm run build`. Do NOT delete historical plans under `docs/superpowers/plans/`.

## Review Focus

1. **Corrupted or hand-edited KV JSON (`admin_todos`)**: Malformed JSON, non-array payloads, entries missing `id`/`text`/`completed`/`createdAt`, or externally oversized `text` (>500 chars) must never crash `GET /api/admin/todos` or subsequent writes; corrupted entries are dropped and oversized valid `text` is sliced to `500` chars.
2. **Boundary `PATCH /api/admin/todos/:id` bodies**: Empty body (no JSON) or `{}` must toggle `completed`; non-boolean `completed` (e.g. `"true"` or `1`) or malformed non-empty JSON must return `400 { error }`; unknown `:id` must return `404 { error }`.
3. **Accidental full-list wipe on `DELETE /api/admin/todos`**: Missing `scope` defaults to `scope=completed` (never deletes pending items); any unsupported `scope` (e.g. `?scope=all` or `?scope=foo`) returns `400 { error }`.
4. **Rapid clicks & stale `GET` overwrite on `HeaderTodos`**: Mutations must run sequentially through `mutationChainRef`, use `todosRef.current` for snapshots, guard temp IDs (`temp-...`) against toggle/delete until committed, and discard `GET` responses whose `mutationSeqRef` predates an in-flight/newer mutation.
5. **Retired notification endpoint & test-contract regressions**: `/api/admin/notify`, `/api/admin/notify/stream`, and `/api/admin/notifications*` must return `404`; `tests/localKV.test.ts`, `tests/toastHelpers.test.ts`, `tests/enterpriseUiPolish.test.ts`, `tests/obsidianAzureUi.test.ts`, `tests/obsidianUiPhase1.test.ts`, `tests/p0p1Consolidation.test.ts`, and `tests/themeColorSystem.test.ts` must reflect the replacement cleanly with zero skipped assertions.

---

## File Map

- **Create**: `src/services/todoService.ts` — KV-backed todo CRUD service, bounds validation, normalization, sorting, unbound-KV memory fallback.
- **Create**: `ui/src/utils/todoHelpers.ts` — frontend `TodoItem` type, normalization, sorting, pending counter, badge formatter, optimistic helpers, timestamp formatter.
- **Create**: `ui/src/components/HeaderTodos.tsx` — controlled header popover component replacing `HeaderNotifications.tsx`.
- **Create**: `tests/todoService.test.ts` — unit tests for `todoService` helpers, KV persistence, fallback, and `adminRoutes` `/todos*` HTTP endpoints (+ `404` checks for retired notification endpoints).
- **Create**: `tests/todoHelpers.test.ts` — unit tests for `todoHelpers` and static wiring contract checks for `HeaderTodos.tsx` and `App.tsx`.
- **Delete**: `src/services/notificationHub.ts`, `ui/src/components/HeaderNotifications.tsx`, `tests/notificationHub.test.ts`.
- **Modify**: `src/types/index.ts`, `src/routes/adminRoutes.ts`, `ui/src/utils/toastHelpers.ts`, `ui/src/App.tsx`, `ui/src/i18n/locales/zh.ts`, `ui/src/i18n/locales/en.ts`, `tests/localKV.test.ts`, `tests/toastHelpers.test.ts`, `tests/enterpriseUiPolish.test.ts`, `tests/obsidianAzureUi.test.ts`, `tests/obsidianUiPhase1.test.ts`, `tests/p0p1Consolidation.test.ts`, `tests/themeColorSystem.test.ts`.

---

### Task 1: Backend `TodoItem` Type, `TodoService`, `/api/admin/todos` Routes & Notification Backend Removal

**Files:**
- Modify: `src/types/index.ts:6-15`
- Create: `src/services/todoService.ts`
- Modify: `src/routes/adminRoutes.ts:6-10,407-463`
- Delete: `src/services/notificationHub.ts`
- Delete: `tests/notificationHub.test.ts`
- Modify: `tests/localKV.test.ts`
- Create: `tests/todoService.test.ts`

**Interfaces:**
- Produces (`src/types/index.ts`):
  ```ts
  export interface TodoItem {
    id: string;
    text: string;
    completed: boolean;
    createdAt: number;
    completedAt?: number;
  }
  ```
  (Removes `NotificationType` and `AdminNotification`.)
- Produces (`src/services/todoService.ts`):
  - `export const KV_TODOS_KEY = 'admin_todos'`
  - `export const MAX_STORED_TODOS = 200`
  - `export const MAX_TODO_TEXT_LENGTH = 500`
  - `export function validateTodoText(raw: unknown): { ok: true; text: string } | { ok: false; error: string }`
  - `export function normalizeTodoItem(raw: unknown): TodoItem | null`
  - `export function normalizeTodoList(raw: unknown): TodoItem[]`
  - `export function sortTodos(items: ReadonlyArray<TodoItem>): TodoItem[]`
  - `export class TodoService` with `resetForTests(): void`, `list(env): Promise<TodoItem[]>`, `create(env, rawText, now?): Promise<{ ok: true; item: TodoItem; todos: TodoItem[] } | { ok: false; status: 400; error: string }>`, `toggle(env, id, completed?, now?): Promise<{ item: TodoItem; todos: TodoItem[] } | null>`, `remove(env, id): Promise<{ deleted: boolean; todos: TodoItem[] }>`, `clearCompleted(env): Promise<{ removedCount: number; todos: TodoItem[] }>`
  - `export const todoService = new TodoService()`
- Produces (`src/routes/adminRoutes.ts`):
  - `GET /api/admin/todos` → `200 { todos }`
  - `POST /api/admin/todos` → `201 { item, todos }` | `400 { error }`
  - `PATCH /api/admin/todos/:id` → `200 { item, todos }` | `400 { error }` | `404 { error }`
  - `DELETE /api/admin/todos/:id` → `200 { deleted, todos }`
  - `DELETE /api/admin/todos` (optional `?scope=completed`, default `'completed'`) → `200 { removedCount, todos }` | `400 { error }`
  - Removes `POST /notify`, `GET /notify/stream`, `GET /notifications`, `DELETE /notifications`, `DELETE /notifications/:id`.

- [ ] **Step 1: Write failing tests in `tests/todoService.test.ts` and update `tests/localKV.test.ts`**

Create `tests/todoService.test.ts` covering:
- `validateTodoText`: rejects non-strings, `""`, `"   "`, and 501-char strings; trims whitespace and accepts 500-char strings verbatim.
- `normalizeTodoItem` / `normalizeTodoList`: drops malformed entries (missing `id`, empty `text`, non-boolean `completed`, `NaN` `createdAt`), slices externally oversized `text` (>500 chars) to `500`, deduplicates by `id` (later entry wins), and omits non-finite `completedAt`.
- `sortTodos`: pending items before completed items; pending sorted by `createdAt` desc; completed sorted by `(completedAt ?? createdAt)` desc; deterministic tie-break by `b.id.localeCompare(a.id)`.
- `TodoService` with a mock `CONFIG_KV`: `create` → `list` → `toggle` (implicit invert and explicit boolean preserving existing `completedAt` when already completed, clearing `completedAt` on uncomplete) → `remove` (existing `deleted: true`, missing `deleted: false` without extra `kv.put`) → `clearCompleted` (`removedCount`, no `kv.put` when 0 completed).
- `TodoService` edge cases:
  - Unbound-KV fallback (`env = undefined`) stores and returns items via `memoryStore` and clears via `resetForTests()`.
  - Corrupted JSON (`"{bad"` and `"{}"`) in `CONFIG_KV` returns `[]` on `list` and recovers cleanly on next `create`.
  - Rejects creation when 200 items already exist (`{ ok: false, status: 400, error: 'Todo limit reached (200). Clear completed items or delete old todos first.' }`).
  - No cross-request KV caching: mutating the mock KV externally between two `list(env)` calls immediately reflects the new value.
- `adminRoutes` HTTP integration (mount Hono app with `app.route('/api/admin', adminRoutes)` and `env = { ADMIN_SECRET_KEY: 'secret-123', CONFIG_KV }`):
  - `GET /api/admin/todos` without key returns `401 { error }`.
  - `POST /api/admin/todos` with `{ text: 'Ship v2' }` returns `201 { item, todos }`; invalid JSON / empty text / 501-char text / 201st item return `400 { error }`.
  - `PATCH /api/admin/todos/:id` with empty body toggles `completed`; with `{}` toggles `completed`; with `{ completed: true }` sets completed; with `{ completed: 'true' }` or malformed non-empty JSON returns `400 { error }`; unknown id returns `404 { error }`.
  - `DELETE /api/admin/todos/:id` returns `200 { deleted: true, todos }` then `{ deleted: false, todos }`.
  - `DELETE /api/admin/todos` (no query) and `?scope=completed` delete only completed items and keep pending items; `?scope=all` returns `400 { error }`.
  - Unexpected KV error (`put`/`get` throwing) returns `500 { error }`.
  - Retired endpoints (`POST /api/admin/notify`, `GET /api/admin/notify/stream`, `GET /api/admin/notifications`, `DELETE /api/admin/notifications`, `DELETE /api/admin/notifications/x`) all return `404`.

Update `tests/localKV.test.ts`:
- Replace `NotificationHub` / `validateAndBuildNotification` import with `TodoService`.
- Change `admin_notifications` path-sanitization test key to `admin_todos` (verifying `dataDir/kv/admin_todos.json`).
- Replace the `NotificationHub` integration check with `TodoService.create(env, 'Local test todo')` + `list(env)` verifying length `1` and `text === 'Local test todo'`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/todoService.test.ts tests/localKV.test.ts`
Expected: FAIL (missing `src/services/todoService.ts`).

- [ ] **Step 3: Implement backend types, `TodoService`, `/api/admin/todos` routes, and delete legacy notification backend files**

- In `src/types/index.ts`: remove `NotificationType` and `AdminNotification`; add `TodoItem`.
- Create `src/services/todoService.ts`:
  - Export `KV_TODOS_KEY`, `MAX_STORED_TODOS`, `MAX_TODO_TEXT_LENGTH`, `validateTodoText`, `normalizeTodoItem`, `normalizeTodoList`, `sortTodos`, `TodoService`, and singleton `todoService`.
  - Read directly from `env.CONFIG_KV` whenever bound (no cache). Catch `JSON.parse` errors in `load` and return `[]`.
  - In `create`, validate text, check `current.length >= MAX_STORED_TODOS`, generate `id: \`todo-${timestamp}-${Math.random().toString(36).slice(2, 8)}\``, persist sorted array, return `{ ok: true, item, todos }`.
  - In `toggle`, find by `id`, compute `nextCompleted`, set `completedAt: existing.completed ? (existing.completedAt ?? timestamp) : timestamp` when completing or omit `completedAt` when uncompleting, persist sorted array.
  - In `remove` and `clearCompleted`, skip `save` when nothing changed.
  - Use explicit return types on every exported function and class method; zero `any`.
- In `src/routes/adminRoutes.ts`:
  - Replace `notificationHub` import with `todoService`.
  - Remove `/notify`, `/notify/stream`, `/notifications`, `/notifications/:id`.
  - Mount `GET /todos`, `POST /todos`, `PATCH /todos/:id`, `DELETE /todos/:id`, `DELETE /todos` matching the exact status codes and error shapes in the Interfaces block. Wrap KV calls in `try/catch` returning `c.json({ error: ... }, 500)`. For `PATCH /todos/:id`, read `const rawText = await c.req.text();` so an empty body cleanly toggles without triggering a JSON parse error, while non-empty invalid JSON returns `400`.
- Delete `src/services/notificationHub.ts` and `tests/notificationHub.test.ts`.

- [ ] **Step 4: Run backend tests and typecheck**

Run: `npx vitest run tests/todoService.test.ts tests/localKV.test.ts && npm run typecheck`
Expected: PASS (both Vitest suites green; typecheck may temporarily pass or report only `App.tsx` / UI references handled in Tasks 2–3—verify zero errors under `src/`).

- [ ] **Step 5: Commit Task 1**

```bash
git add src/types/index.ts src/services/todoService.ts src/routes/adminRoutes.ts tests/todoService.test.ts tests/localKV.test.ts
git rm src/services/notificationHub.ts tests/notificationHub.test.ts
git commit -m "feat(todos): add KV-backed TodoService and /api/admin/todos, remove notificationHub"
```

---

### Task 2: Frontend `todoHelpers`, `HeaderTodos` Component & `toastHelpers` Cleanup

**Files:**
- Create: `ui/src/utils/todoHelpers.ts`
- Create: `ui/src/components/HeaderTodos.tsx`
- Modify: `ui/src/utils/toastHelpers.ts:155-316`
- Modify: `ui/src/i18n/locales/zh.ts:1048-1057`
- Modify: `ui/src/i18n/locales/en.ts:1079-1088`
- Modify: `tests/toastHelpers.test.ts`
- Create: `tests/todoHelpers.test.ts`

**Interfaces:**
- Consumes: `/api/admin/todos` endpoints from Task 1; `useToast()` from `ui/src/components/ToastContext.tsx`; `useTranslation()` from `ui/src/i18n/LanguageContext.tsx`.
- Produces (`ui/src/utils/todoHelpers.ts`):
  - `export interface TodoItem { id: string; text: string; completed: boolean; createdAt: number; completedAt?: number; }`
  - `export const MAX_TODO_TEXT_LENGTH = 500`
  - `export const TEMP_TODO_ID_PREFIX = 'temp-'`
  - `export function isTempTodoId(id: string): boolean`
  - `export function sortTodos(items: ReadonlyArray<TodoItem>): TodoItem[]`
  - `export function normalizeTodoItems(raw: unknown): TodoItem[]`
  - `export function countPendingTodos(items: ReadonlyArray<TodoItem>): number`
  - `export function formatTodoBadge(count: number): string`
  - `export function createOptimisticTodo(text: string, now?: number): TodoItem`
  - `export function applyOptimisticToggle(items: ReadonlyArray<TodoItem>, id: string, nextCompleted: boolean, now?: number): TodoItem[]`
  - `export function formatTodoTimestamp(timestamp: number, now?: number): string`
- Produces (`ui/src/components/HeaderTodos.tsx`):
  ```ts
  export interface HeaderTodosProps {
    adminKey?: string;
    refreshTrigger?: number;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    hideMobileTrigger?: boolean;
    onPendingCountChange?: (pendingCount: number) => void;
  }
  export const HeaderTodos: React.FC<HeaderTodosProps>
  ```

- [ ] **Step 1: Write failing tests in `tests/todoHelpers.test.ts` and trim retired notification tests from `tests/toastHelpers.test.ts`**

Create `tests/todoHelpers.test.ts` covering:
- `sortTodos`: pending newest-first, completed recently-completed-first, deterministic tie-break by `id` desc.
- `normalizeTodoItems`: non-array returns `[]`, drops malformed entries, trims text, slices text >500 chars, deduplicates by `id`.
- `countPendingTodos`: counts only `!item.completed`.
- `formatTodoBadge`: `0 -> ""`, `-5 -> ""`, `NaN -> ""`, `7 -> "7"`, `99 -> "99"`, `120 -> "99+"`.
- `isTempTodoId` & `createOptimisticTodo`: generates `temp-...` id, `completed: false`, `createdAt: now`.
- `applyOptimisticToggle`: sets `completedAt: now` on complete, removes `completedAt` on uncomplete, re-sorts list, ignores unknown id.
- `formatTodoTimestamp`: same local day → `HH:mm`, previous day → `MM-DD HH:mm`, non-finite → `""`.
- Source contract assertions on `ui/src/components/HeaderTodos.tsx`:
  - Controlled props (`open?: boolean;`, `onOpenChange?: (open: boolean) => void;`, `hideMobileTrigger?: boolean;`, `onPendingCountChange?: (pendingCount: number) => void;`).
  - Wrapper & trigger classes (`hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'`, `hideMobileTrigger ? 'hidden md:inline-flex' : ''`, `ui-header-icon`, `ui-header-icon-active`, `h-8 w-8`, `bg-rose-600 text-white`).
  - Safe-area backdrop & popover classes (`fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header`, `ui-mobile-popover-top`, `ui-popover`).
  - Mobile auto-zoom safe input (`text-[16px] sm:text-xs`), `maxLength={MAX_TODO_TEXT_LENGTH}`.
  - Serialized mutation coordination & temp-ID guard (`mutationChainRef`, `mutationSeqRef`, `activeMutationsRef`, `needsResyncRef`, `todosRef`, `isTempTodoId`).
  - Data testids: `header-todos-trigger`, `header-todos-badge`, `header-todos-popover`, `header-todos-clear-completed`, `header-todos-input`, `header-todos-add-btn`, `header-todo-toggle-`, `header-todo-delete-`.
  - Uses `toast.error(` on mutation failure and `showErrorToast` on manual refresh failure.
  - Zero `any`, zero Slate classes, zero `text-zinc-400`.

Update `tests/toastHelpers.test.ts`:
- Remove imports & tests for `buildNotifyStreamUrl`, `normalizeHistoryNotification`, `mergeNotificationHistory`, `countUnreadNotifications`, `formatUnreadBadge`, `formatNotificationTimestamp`, the `App.tsx` SSE `useEffect` test, and the `HeaderNotifications` mount test.
- Retain all tests for `normalizeToastMessage`, `resolveToastDuration`, `enqueueToast`, `removeToastById`, and `parseIncomingNotification`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/todoHelpers.test.ts tests/toastHelpers.test.ts`
Expected: FAIL (missing `ui/src/utils/todoHelpers.ts` and `ui/src/components/HeaderTodos.tsx`).

- [ ] **Step 3: Implement `todoHelpers.ts`, `HeaderTodos.tsx`, clean `toastHelpers.ts`, and replace i18n `notifications` with `todos`**

- Create `ui/src/utils/todoHelpers.ts` implementing the exact Interfaces block with explicit return types and zero `any`.
- Clean `ui/src/utils/toastHelpers.ts`: delete lines 156–316 (`MAX_HISTORY_NOTIFICATIONS`, `NotificationHistoryItem`, `normalizeHistoryNotification`, `mergeNotificationHistory`, `countUnreadNotifications`, `formatUnreadBadge`, `formatNotificationTimestamp`, `buildNotifyStreamUrl`). Preserve everything up through `parseIncomingNotification`.
- Replace `notifications: { ... }` with `todos: { ... }` in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts` using the exact keys and copy from Spec §3.4 (`title`, `pendingCount`, `placeholder`, `add`, `clearCompleted`, `completedSection`, `empty`, `delete`, `refresh`, `markComplete`, `markIncomplete`, `errorLoad`, `errorAdd`, `errorToggle`, `errorDelete`, `errorClear`).
- Create `ui/src/components/HeaderTodos.tsx`:
  - Follow `HeaderNotifications.tsx` structural shell (`containerRef`, controlled `isOpen` state, `mousedown` outside click, `Escape` key close, mobile backdrop with `ui-mobile-below-header`, popover with `ui-mobile-popover-top` and `ui-popover`).
  - Keep `todosRef.current` synchronized with `todos` state; call `onPendingCountChange?.(countPendingTodos(todos))` via `useEffect`.
  - Implement `fetchTodos(showErrorToast = false)`: capture `seq = mutationSeqRef.current`, fetch `GET /api/admin/todos` with `x-admin-key`, apply `normalizeTodoItems(data.todos)` only when `seq === mutationSeqRef.current && activeMutationsRef.current === 0`. Emit `toast.error(t('todos.errorLoad', '加载待办失败'))` only when `showErrorToast` is `true` and the fetch fails / returns non-`2xx`.
  - Run `fetchTodos(false)` on mount, `adminKey`/`refreshTrigger` change, and whenever `isOpen` transitions to `true`.
  - Auto-focus `inputRef.current` when opening if `window.matchMedia?.('(min-width: 768px)').matches`.
  - Implement `enqueueMutation(...)` using `mutationChainRef`, `mutationSeqRef`, `activeMutationsRef`, `needsResyncRef`, and `todosRef` exactly as specified in Spec §3.2:
    - Apply optimistic state update synchronously.
    - Execute HTTP call sequentially on `mutationChainRef`.
    - Extract error message from `{ error }` response body when present; fall back to localized `todos.errorAdd` / `errorToggle` / `errorDelete` / `errorClear`.
    - On `res.ok`, update state with `normalizeTodoItems(data.todos)` when `mySeq === mutationSeqRef.current`.
    - On failure, emit `toast.error(errMsg)`; for `create`, restore draft input if `inputValueRef.current === ''`; if `mySeq === mutationSeqRef.current` restore `snapshot`, otherwise set `needsResyncRef.current = true`.
    - In `finally`, decrement `activeMutationsRef.current`; if `activeMutationsRef.current === 0 && needsResyncRef.current`, clear the flag and call `void fetchTodos(false)`.
  - Render Header Row, `<form>` Quick-Add Input (`text-[16px] sm:text-xs`, `maxLength={MAX_TODO_TEXT_LENGTH}`), empty state, pending list, divider label `todos.completedSection` (when `completedTodos.length > 0`), and completed list with emerald `Check` icon, `line-through text-[var(--text-muted)]`, `formatTodoTimestamp`, and `Trash2` delete button. Disable toggle and delete buttons when `isTempTodoId(item.id)`.
  - Strict Obsidian Azure tokens (no Slate, no `text-zinc-400`, no `shadow-2xl`, no `hover:bg-black/`, no `shadow-inner`).

- [ ] **Step 4: Run helper & toast tests**

Run: `npx vitest run tests/todoHelpers.test.ts tests/toastHelpers.test.ts`
Expected: PASS

- [ ] **Step 5: Commit Task 2**

```bash
git add ui/src/utils/todoHelpers.ts ui/src/components/HeaderTodos.tsx ui/src/utils/toastHelpers.ts ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/todoHelpers.test.ts tests/toastHelpers.test.ts
git commit -m "feat(todos): add HeaderTodos component, todoHelpers, and clean toastHelpers"
```

---

### Task 3: Wire `HeaderTodos` into `App.tsx`, Remove `HeaderNotifications`, Update UI Contract Tests & Verify

**Files:**
- Modify: `ui/src/App.tsx` (imports, state, SSE removal, header slot, mobile More menu)
- Delete: `ui/src/components/HeaderNotifications.tsx`
- Modify: `tests/todoHelpers.test.ts` (append `App.tsx` wiring assertion)
- Modify: `tests/enterpriseUiPolish.test.ts:85,91,489,503,512,541-545`
- Modify: `tests/obsidianAzureUi.test.ts:608-610,781-805,812,847-855`
- Modify: `tests/obsidianUiPhase1.test.ts:22-32`
- Modify: `tests/p0p1Consolidation.test.ts:68-72,88,101-102`
- Modify: `tests/themeColorSystem.test.ts:232`

**Interfaces:**
- Consumes: `HeaderTodos` from `ui/src/components/HeaderTodos.tsx`, `formatTodoBadge` from `ui/src/utils/todoHelpers.ts`.
- Produces: Complete app-wide replacement with zero remaining imports/routes/tests referencing `HeaderNotifications`, `notificationHub`, or `/api/admin/notify*` / `/api/admin/notifications*`.

- [ ] **Step 1: Add `App.tsx` wiring test to `tests/todoHelpers.test.ts` and update the 5 UI contract test files**

- In `tests/todoHelpers.test.ts`, add test verifying `ui/src/App.tsx`:
  - Imports `HeaderTodos` from `./components/HeaderTodos` and `formatTodoBadge` from `./utils/todoHelpers`.
  - Mounts `<HeaderTodos` with `hideMobileTrigger` and `onPendingCountChange={setMobilePendingTodoCount}`.
  - Contains `data-testid="mobile-menu-todos-btn"` and `data-testid="mobile-menu-todos-badge"`.
  - Does NOT contain `HeaderNotifications`, `EventSource`, `buildNotifyStreamUrl`, `seenNotificationIdsRef`, `latestNotification`, `isMobileNotificationsOpen`, or `mobileUnreadCount`.
- Update the 5 existing UI contract test files:
  - `tests/enterpriseUiPolish.test.ts`: swap `HeaderNotifications.tsx` → `HeaderTodos.tsx` (lines 85, 489, 512) and remove dead-field assertions (`bgTintClass`/`borderClass` only applied to the deleted component, keep the `shadow-2xl` absence check against `HeaderTodos.tsx`).
  - `tests/obsidianAzureUi.test.ts`: swap `HeaderNotifications` → `HeaderTodos`, `onUnreadCountChange={setMobileUnreadCount}` → `onPendingCountChange={setMobilePendingTodoCount}`, `mobile-menu-notifications-btn` → `mobile-menu-todos-btn`, `mobile-menu-notifications-badge` → `mobile-menu-todos-badge`.
  - `tests/obsidianUiPhase1.test.ts`: swap `HeaderNotifications.tsx` → `HeaderTodos.tsx`.
  - `tests/p0p1Consolidation.test.ts`: swap `HeaderNotifications.tsx` → `HeaderTodos.tsx`.
  - `tests/themeColorSystem.test.ts`: swap `'components/HeaderNotifications.tsx'` → `'components/HeaderTodos.tsx'`.

- [ ] **Step 2: Run updated test suites to verify failure before editing `App.tsx`**

Run: `npx vitest run tests/todoHelpers.test.ts tests/enterpriseUiPolish.test.ts tests/obsidianAzureUi.test.ts tests/obsidianUiPhase1.test.ts tests/p0p1Consolidation.test.ts tests/themeColorSystem.test.ts`
Expected: FAIL (`App.tsx` still mounts `HeaderNotifications` and `EventSource`).

- [ ] **Step 3: Update `ui/src/App.tsx` and delete `ui/src/components/HeaderNotifications.tsx`**

- In `ui/src/App.tsx`:
  - Replace `Bell` icon import with `ListTodo`.
  - Replace `HeaderNotifications` import with `HeaderTodos` from `./components/HeaderTodos`.
  - Remove `buildNotifyStreamUrl`, `parseIncomingNotification`, `normalizeHistoryNotification`, `formatUnreadBadge`, `NotificationHistoryItem` imports from `./utils/toastHelpers`.
  - Import `formatTodoBadge` from `./utils/todoHelpers`.
  - Keep `useToast` / `showToast` (used by Discover workspace split-pane actions).
  - Remove `lastNotifyTimestampRef`, `seenNotificationIdsRef`, `latestNotification`, and the `EventSource` SSE `useEffect` (lines 324–369).
  - Rename `isMobileNotificationsOpen`/`setIsMobileNotificationsOpen` → `isMobileTodosOpen`/`setIsMobileTodosOpen` and `mobileUnreadCount`/`setMobileUnreadCount` → `mobilePendingTodoCount`/`setMobilePendingTodoCount` across all mutual-exclusion handlers (`handleMobileBack`, `handleTabChange`, `HeaderModelUsage`, `HeaderQuickTranslate`, `mobile-menu-translate-btn`, `mobile-menu-todos-btn`).
  - Mount `<HeaderTodos adminKey={adminKey} refreshTrigger={refreshTrigger} open={isMobileTodosOpen} onOpenChange={...} hideMobileTrigger onPendingCountChange={setMobilePendingTodoCount} />`.
  - Update `mobile-more-unread-dot` condition to `mobilePendingTodoCount > 0`.
  - Replace `mobile-menu-notifications-btn` / `mobile-menu-notifications-badge` with `mobile-menu-todos-btn` / `mobile-menu-todos-badge`, icon `ListTodo`, label `t('todos.title', '待办事项')`, badge `formatTodoBadge(mobilePendingTodoCount)`.
- Delete `ui/src/components/HeaderNotifications.tsx`.

- [ ] **Step 4: Run formatting, full check suite, build, and stray-reference grep**

Run:
```bash
npm run format
npm run check
npm run build
grep -rn "HeaderNotifications\|notificationHub\|admin_notifications\|/api/admin/notify\|/api/admin/notifications" src/ ui/src/ tests/ || true
```
Expected:
- `npm run check` passes (zero TypeScript errors, Prettier clean, all Vitest suites passing with 0 failures/skips).
- `npm run build` succeeds cleanly.
- `grep` returns zero matches across `src/`, `ui/src/`, and `tests/`.

- [ ] **Step 5: Commit Task 3**

```bash
git add ui/src/App.tsx tests/todoHelpers.test.ts tests/enterpriseUiPolish.test.ts tests/obsidianAzureUi.test.ts tests/obsidianUiPhase1.test.ts tests/p0p1Consolidation.test.ts tests/themeColorSystem.test.ts
git rm ui/src/components/HeaderNotifications.tsx
git commit -m "feat(todos): replace HeaderNotifications with HeaderTodos in App shell"
```
