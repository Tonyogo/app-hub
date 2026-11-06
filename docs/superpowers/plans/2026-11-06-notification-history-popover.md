# Notification History Bell & Popover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a notification bell button (`HeaderNotifications`) with an unread count badge and dropdown history popover in the top header bar, backed by `GET /api/admin/notifications`, `DELETE /api/admin/notifications/:id`, and `DELETE /api/admin/notifications` endpoints.

**Architecture:** Extend `NotificationHub` in `src/services/notificationHub.ts` to store up to 50 notifications in `CONFIG_KV` (`admin_notifications`) and expose `listAll`, `deleteById`, and `clearAll` methods mounted in `src/routes/adminRoutes.ts`. On the frontend, add pure history merging, unread counting, and timestamp formatting helpers in `ui/src/utils/toastHelpers.ts`, build `ui/src/components/HeaderNotifications.tsx`, and wire live SSE events from `ui/src/App.tsx` so new notifications increment the unread badge and appear in the history list immediately.

**Tech Stack:** Cloudflare Workers, Hono, TypeScript, React 18, Tailwind CSS, Lucide React icons, Vitest.

**Spec:** Approved in-chat design (Option A: Top header `Bell` button + unread badge + history popover with copy, single delete, and clear all).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new functions, interfaces, route handlers, or React components; all public functions and props must have explicit types.
- **Cross-Isolate Persistence**: `deleteById` and `clearAll` in `NotificationHub` must update both the isolate-local `memoryBuffer`/`kvCache` and `CONFIG_KV` (`admin_notifications`) so deletions persist across Worker isolates.
- **SSE Stability**: Pushing incoming SSE notifications into `HeaderNotifications` state must NOT alter the dependency array of the `EventSource` `useEffect` in `ui/src/App.tsx` (`[isAuthenticated, adminKey, showToast]`).
- **Responsive Popover Layout**: The popover must use `fixed inset-x-3 top-14 sm:absolute sm:right-0 sm:left-auto sm:top-full mt-0 sm:mt-2 w-auto sm:w-96` so it never overflows mobile screens while aligning cleanly under the bell button on desktop.

## Review Focus

1. **Deduplication Between Initial Fetch and Live SSE Stream**: If a notification arrives via SSE and is also returned by `GET /api/admin/notifications`, `mergeNotificationHistory` must deduplicate by `id` and keep the list sorted newest-first (`b.timestamp - a.timestamp`).
2. **Unread Count Reset on Popover Open**: Opening the popover must update `lastReadTimestamp` to `Math.max(Date.now(), latestItemTimestamp)` and persist it to `localStorage` (`admin_notifications_last_read_ts`), immediately clearing the unread badge; if a new SSE notification arrives while the popover is already open, `lastReadTimestamp` must advance automatically so the badge stays cleared.
3. **Unread Badge Formatting Bounds**: Unread counts `<= 0` must return `""` (no badge rendered), `1..99` return `"1".."99"`, and `> 99` return `"99+"`.
4. **Deleting Non-Existent Notification ID**: Calling `DELETE /api/admin/notifications/:id` with an unknown `id` must succeed idempotently (`200 { success: true, deleted: false, remaining }`) without throwing.
5. **Preserving Separate `title` and `message` in History Cards**: Unlike floating toast banners (which concatenate `【title】message`), `normalizeHistoryNotification` must preserve `title` as a distinct optional field so the history popover can render the title badge separately from the body text.

---

### Task 1: Backend Notification History CRUD & Admin Endpoints

**Files:**
- Modify: `src/services/notificationHub.ts:3-5,125-160`
- Modify: `src/routes/adminRoutes.ts:379-425`
- Modify: `tests/notificationHub.test.ts`

**Interfaces:**
- Produces (in `src/services/notificationHub.ts`):
  - `export const MAX_STORED_NOTIFICATIONS = 50`
  - `NotificationHub.prototype.listAll(env: Env | undefined): Promise<AdminNotification[]>` (sorted newest-first: `b.timestamp - a.timestamp`)
  - `NotificationHub.prototype.deleteById(env: Env | undefined, id: string): Promise<{ deleted: boolean; remaining: number }>`
  - `NotificationHub.prototype.clearAll(env: Env | undefined): Promise<void>`
- Produces (HTTP Endpoints under `/api/admin` in `src/routes/adminRoutes.ts`):
  - `GET /api/admin/notifications` -> `200 { notifications: AdminNotification[] }`
  - `DELETE /api/admin/notifications/:id` -> `200 { success: true, deleted: boolean, remaining: number }`
  - `DELETE /api/admin/notifications` -> `200 { success: true }`

- [x] **Step 1: Write the failing tests in `tests/notificationHub.test.ts`**

Add a test in `tests/notificationHub.test.ts` exercising `GET /api/admin/notifications`, `DELETE /api/admin/notifications/:id`, and `DELETE /api/admin/notifications`:

```typescript
  it('supports listing history newest-first, deleting a single notification by id, and clearing all notifications', async () => {
    const { default: app } = await import('../src/index');
    const kvStore = new Map<string, string>();
    const env: Env = {
      ADMIN_SECRET_KEY: 'secret-123',
      CONFIG_KV: {
        get: async (k: string) => kvStore.get(k) ?? null,
        put: async (k: string, v: string) => {
          kvStore.set(k, v);
        },
        delete: async (k: string) => {
          kvStore.delete(k);
        },
      } as unknown as KVNamespace,
    };

    const n1 = validateAndBuildNotification({ title: 'T1', message: 'First' }, 1000);
    const n2 = validateAndBuildNotification({ title: 'T2', message: 'Second' }, 2000);
    const n3 = validateAndBuildNotification({ title: 'T3', message: 'Third' }, 3000);
    if (!n1.ok || !n2.ok || !n3.ok) throw new Error('Failed to build test notifications');

    await notificationHub.publish(env, n1.notification);
    await notificationHub.publish(env, n2.notification);
    await notificationHub.publish(env, n3.notification);

    // 1. GET /api/admin/notifications returns newest-first
    const listRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications', {
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { notifications: Array<{ id: string; message: string }> };
    expect(listBody.notifications.map((n) => n.message)).toEqual(['Third', 'Second', 'First']);

    // 2. DELETE /api/admin/notifications/:id removes the specified item
    const delRes = await app.fetch(
      new Request(`http://localhost/api/admin/notifications/${encodeURIComponent(n2.notification.id)}`, {
        method: 'DELETE',
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({
      success: true,
      deleted: true,
      remaining: 2,
    });

    // Deleting non-existent ID returns deleted: false
    const delMissingRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications/non-existent-id', {
        method: 'DELETE',
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    expect(await delMissingRes.json()).toEqual({
      success: true,
      deleted: false,
      remaining: 2,
    });

    // 3. DELETE /api/admin/notifications clears all
    const clearRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications', {
        method: 'DELETE',
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ success: true });

    const afterClearRes = await app.fetch(
      new Request('http://localhost/api/admin/notifications', {
        headers: { 'x-admin-key': 'secret-123' },
      }),
      env
    );
    const afterClearBody = (await afterClearRes.json()) as { notifications: unknown[] };
    expect(afterClearBody.notifications).toEqual([]);
  });
```

- [x] **Step 2: Run Vitest to verify the test fails**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: FAIL (`expected 404 to be 200`)

- [x] **Step 3: Implement `listAll`, `deleteById`, `clearAll` in `src/services/notificationHub.ts` and mount routes in `src/routes/adminRoutes.ts`**

In `src/services/notificationHub.ts`:
- Update `export const MAX_STORED_NOTIFICATIONS = 50;`.
- Add private helper `loadAllMerged(env: Env | undefined): Promise<AdminNotification[]>` that reads `CONFIG_KV` (using `this.kvCache` if valid) and merges with `this.memoryBuffer` by `id`.
- Implement `async listAll(env: Env | undefined): Promise<AdminNotification[]>`: calls `loadAllMerged(env)` and sorts descending (`b.timestamp - a.timestamp`), slicing to `MAX_STORED_NOTIFICATIONS`.
- Implement `async deleteById(env: Env | undefined, id: string): Promise<{ deleted: boolean; remaining: number }>`: loads merged items, filters out `item.id === id`, updates `this.memoryBuffer`, writes updated array to `env.CONFIG_KV` (if bound), updates `this.kvCache`, and returns `{ deleted, remaining }`.
- Implement `async clearAll(env: Env | undefined): Promise<void>`: resets `this.memoryBuffer = []`, sets `this.kvCache = { timestamp: Date.now(), notifications: [] }`, and if `env?.CONFIG_KV` is bound, writes `'[]'` to `KV_NOTIFICATIONS_KEY`.

In `src/routes/adminRoutes.ts`:
- Mount `GET /notifications`, `DELETE /notifications/:id`, and `DELETE /notifications`.

- [x] **Step 4: Run Vitest to verify Task 1 tests pass**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: PASS (5 passed)

- [x] **Step 5: Commit Task 1**

```bash
git add src/services/notificationHub.ts src/routes/adminRoutes.ts tests/notificationHub.test.ts
git commit -m "feat(notify): add notification history list, single delete, and clear endpoints"
```

---

### Task 2: Frontend History Normalization, Unread Badge & Timestamp Helpers

**Files:**
- Modify: `ui/src/utils/toastHelpers.ts:103-166`
- Modify: `tests/toastHelpers.test.ts`

**Interfaces:**
- Produces (in `ui/src/utils/toastHelpers.ts`):
  - `export const MAX_HISTORY_NOTIFICATIONS = 50`
  - `export interface NotificationHistoryItem { id: string; type: ToastType; title?: string; message: string; timestamp: number }`
  - `export function normalizeHistoryNotification(raw: unknown): NotificationHistoryItem | null`
  - `export function mergeNotificationHistory(existing: ReadonlyArray<NotificationHistoryItem>, incoming: ReadonlyArray<unknown>, maxItems?: number): NotificationHistoryItem[]`
  - `export function countUnreadNotifications(items: ReadonlyArray<NotificationHistoryItem>, lastReadTimestamp: number): number`
  - `export function formatUnreadBadge(count: number): string`
  - `export function formatNotificationTimestamp(timestamp: number, now?: number): string`

- [x] **Step 1: Write the failing unit tests in `tests/toastHelpers.test.ts`**

In `tests/toastHelpers.test.ts`, import the new functions from `../ui/src/utils/toastHelpers` and add tests:

```typescript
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
```

- [x] **Step 2: Run Vitest to verify the new tests fail**

Run: `npx vitest run tests/toastHelpers.test.ts`
Expected: FAIL (`normalizeHistoryNotification is not a function`)

- [x] **Step 3: Implement the history helpers in `ui/src/utils/toastHelpers.ts`**

In `ui/src/utils/toastHelpers.ts`:
- Implement `normalizeHistoryNotification(raw: unknown): NotificationHistoryItem | null`.
- Implement `mergeNotificationHistory(existing, incoming, maxItems = MAX_HISTORY_NOTIFICATIONS)`.
- Implement `countUnreadNotifications(items, lastReadTimestamp)`.
- Implement `formatUnreadBadge(count)`.
- Implement `formatNotificationTimestamp(timestamp, now = Date.now())`.

- [x] **Step 4: Run Vitest to verify Task 2 tests pass**

Run: `npx vitest run tests/toastHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit Task 2**

```bash
git add ui/src/utils/toastHelpers.ts tests/toastHelpers.test.ts
git commit -m "feat(ui): add notification history merging, unread count, and timestamp helpers"
```

---

### Task 3: `HeaderNotifications` Bell Popover Component & `App.tsx` Integration

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:840-850`
- Modify: `ui/src/i18n/locales/en.ts:860-870`
- Create: `ui/src/components/HeaderNotifications.tsx`
- Modify: `ui/src/App.tsx:50-56,90-98,270-300,1030-1040,1238-1248`
- Modify: `tests/toastHelpers.test.ts`

**Interfaces:**
- Consumes (from `ui/src/utils/toastHelpers.ts`):
  - `NotificationHistoryItem`, `normalizeHistoryNotification`, `mergeNotificationHistory`, `countUnreadNotifications`, `formatUnreadBadge`, `formatNotificationTimestamp`
- Produces (in `ui/src/components/HeaderNotifications.tsx`):
  - `export interface HeaderNotificationsProps { adminKey?: string; liveNotification?: NotificationHistoryItem | null; refreshTrigger?: number }`
  - `export const HeaderNotifications: React.FC<HeaderNotificationsProps>`

- [x] **Step 1: Add i18n keys in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

In `ui/src/i18n/locales/zh.ts`:
```typescript
  notifications: {
    title: '消息通知',
    totalCount: '共 {count} 条',
    clearAll: '清空全部',
    empty: '暂无历史通知记录',
    copy: '复制内容',
    copied: '已复制',
    delete: '删除此通知',
    refresh: '刷新通知',
  },
```

In `ui/src/i18n/locales/en.ts`:
```typescript
  notifications: {
    title: 'Notifications',
    totalCount: '{count} total',
    clearAll: 'Clear All',
    empty: 'No notifications yet',
    copy: 'Copy message',
    copied: 'Copied!',
    delete: 'Delete notification',
    refresh: 'Refresh notifications',
  },
```

- [x] **Step 2: Create `ui/src/components/HeaderNotifications.tsx`**

Implement `HeaderNotifications` with:
- Trigger button (`data-testid="header-notifications-trigger"`) displaying `Bell` icon and unread count badge (`data-testid="header-notifications-badge"`) when `unreadCount > 0`.
- Popover panel (`data-testid="header-notifications-popover"`) using responsive positioning `fixed inset-x-3 top-14 sm:absolute sm:right-0 sm:left-auto sm:top-full mt-0 sm:mt-2 w-auto sm:w-96 ui-popover p-3 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans`.
- Header bar with title, item count, refresh button, and "Clear All" button (`data-testid="header-notifications-clear-all"`).
- Scrollable list (`max-h-80 sm:max-h-96 overflow-y-auto space-y-2`) rendering each `NotificationHistoryItem` with its type icon (`CheckCircle2` / `AlertCircle` / `AlertTriangle` / `Info`), optional `title` badge, `message` text, formatted timestamp (`formatNotificationTimestamp`), copy button, and delete button (`data-testid={`header-notification-delete-${item.id}`}`).
- Automatic `lastReadTimestamp` update in `localStorage` (`admin_notifications_last_read_ts`) when popover opens or when new notifications arrive while open.

- [x] **Step 3: Mount `HeaderNotifications` and wire live SSE notifications in `ui/src/App.tsx`**

In `ui/src/App.tsx`:
- Import `HeaderNotifications` from `./components/HeaderNotifications` and `normalizeHistoryNotification, type NotificationHistoryItem` from `./utils/toastHelpers`.
- Add `const [latestNotification, setLatestNotification] = useState<NotificationHistoryItem | null>(null);`.
- Inside the SSE `es.addEventListener('notification', ...)` handler, after deduplicating by `seenNotificationIdsRef`, call:
  ```typescript
  const historyItem = normalizeHistoryNotification(rawJson);
  if (historyItem) {
    setLatestNotification(historyItem);
  }
  ```
- Render `<HeaderNotifications adminKey={adminKey} liveNotification={latestNotification} refreshTrigger={refreshTrigger} />` right after `<HeaderQuickTranslate adminKey={adminKey} />` in both the embedded web header branch and the standard header branch.
- Add an invariant test in `tests/toastHelpers.test.ts` verifying `HeaderNotifications.tsx` exists and is mounted in `App.tsx`.

- [x] **Step 4: Run full verification pipeline (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck` passes with 0 errors
- `npm run format:check` reports `All matched files use Prettier code style!`
- `npm test` passes all test suites
- `npm run build` succeeds

- [x] **Step 5: Commit Task 3**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/components/HeaderNotifications.tsx ui/src/App.tsx tests/toastHelpers.test.ts
git commit -m "feat(ui): add HeaderNotifications bell popover with unread badge and history management"
```
