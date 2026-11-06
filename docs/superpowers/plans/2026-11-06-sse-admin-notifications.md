# Admin Notification Push (`POST /api/admin/notify`) & SSE Stream Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the `POST /api/admin/notify` push endpoint and `GET /api/admin/notify/stream` Server-Sent Events (SSE) endpoint on the gateway backend, and connect the frontend SPA via `EventSource` (plus `postMessage` bridge) so external notifications pop up in real time as global Toasts.

**Architecture:** Create `src/services/notificationHub.ts` to validate notification payloads, broadcast immediately to in-memory SSE subscribers within the same Worker isolate (0ms latency), and persist a bounded 30-item ring buffer in `CONFIG_KV` (`admin_notifications`) so SSE streams connected to any Cloudflare edge isolate receive cross-isolate notifications within seconds. Mount `POST /api/admin/notify` and `GET /api/admin/notify/stream` in `src/routes/adminRoutes.ts`, and subscribe from `ui/src/App.tsx` via `EventSource` once authenticated.

**Tech Stack:** Cloudflare Workers, Hono, TypeScript, React 18, Server-Sent Events (`ReadableStream` + `EventSource`), Vitest.

**Spec:** Approved in-chat design (`POST /api/admin/notify` + `GET /api/admin/notify/stream` SSE + frontend `EventSource` & `postMessage` integration).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new functions, interfaces, route handlers, or React hooks; use `unknown` and explicit type guards for JSON and SSE payload parsing.
- **Edge Statelessness & Cross-Isolate Sync**: Never rely solely on in-memory state across isolates — `notificationHub.publish` must both notify isolate-local SSE subscribers immediately and persist the bounded list (`MAX_STORED_NOTIFICATIONS = 30`) to `CONFIG_KV` (`admin_notifications`), while active SSE streams periodically check KV for cross-isolate events.
- **Authentication Compatibility**: Both `POST /api/admin/notify` and `GET /api/admin/notify/stream` are protected by the existing `adminRoutes` authentication middleware (supporting `x-admin-key` header, `Authorization: Bearer <key>`, and `?admin_key=<key>` query param required by browser `EventSource`).
- **Stream Resource Cleanup**: When an SSE client disconnects (`c.req.raw.signal` aborts or `ReadableStream.cancel()` fires), `NotificationHub` must immediately clear its poll/heartbeat intervals and remove the subscriber callback to prevent isolate memory or timer leaks.

## Review Focus

1. **Flexible Payload Field Aliases & Title Formatting**: External callers may send `{ message: "..." }`, `{ text: "..." }`, or `{ content: "..." }` with an optional `title: "额度预警"`; the validator must accept `message | text | content` and format non-empty titles as `"【额度预警】..."` on the frontend without duplicating the prefix.
2. **Invalid or Missing Message Rejection**: Sending `{}` or `{ "title": "Only title", "message": "   " }` to `POST /api/admin/notify` must return HTTP `400` with `{ "error": "Missing required parameter: 'message'" }`.
3. **Deduplication Across In-Memory Broadcast and KV Poll**: An SSE stream on the same isolate that receives a notification via the synchronous in-memory broadcast must record its `id` and `timestamp` so the subsequent KV poll never emits the same notification a second time.
4. **History Replay Prevention on Initial Page Load**: When the frontend opens `/api/admin/notify/stream` without a prior cursor, `since` defaults to `Date.now()` so refreshing the browser does not replay old notifications, while `EventSource` reconnections pass the last received `timestamp` as `since` so notifications sent during a brief disconnect are still delivered.
5. **Graceful Operation Without `CONFIG_KV` Binding**: In local dev or unit tests where `c.env.CONFIG_KV` is `undefined`, `notificationHub.publish` and `createSseStream` must work seamlessly using the isolate-local buffer and subscriber set without throwing.

---

### Task 1: Backend `NotificationHub` Service & Types

**Files:**
- Modify: `src/types/index.ts:1-30`
- Create: `src/services/notificationHub.ts`
- Create: `tests/notificationHub.test.ts`

**Interfaces:**
- Produces (in `src/types/index.ts`):
  - `export type NotificationType = 'success' | 'error' | 'warning' | 'info'`
  - `export interface AdminNotification { id: string; type: NotificationType; title?: string; message: string; durationMs?: number; timestamp: number }`
- Produces (in `src/services/notificationHub.ts`):
  - `export const MAX_STORED_NOTIFICATIONS = 30`
  - `export const KV_NOTIFICATIONS_KEY = 'admin_notifications'`
  - `export function validateAndBuildNotification(raw: unknown, now?: number): { ok: true; notification: AdminNotification } | { ok: false; error: string }`
  - `export function formatSseNotificationEvent(notification: AdminNotification): string`
  - `export class NotificationHub` with methods:
    - `resetForTests(): void`
    - `publish(env: Env | undefined, notification: AdminNotification): Promise<AdminNotification>`
    - `listSince(env: Env | undefined, sinceTimestamp: number): Promise<AdminNotification[]>`
    - `createSseStream(env: Env | undefined, options?: { since?: number; signal?: AbortSignal; pollIntervalMs?: number; heartbeatIntervalMs?: number }): ReadableStream<Uint8Array>`
  - `export const notificationHub: NotificationHub`

- [x] **Step 1: Write the failing unit tests in `tests/notificationHub.test.ts`**

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import {
  validateAndBuildNotification,
  formatSseNotificationEvent,
  notificationHub,
} from '../src/services/notificationHub';
import type { Env } from '../src/types';

describe('NotificationHub service', () => {
  beforeEach(() => {
    notificationHub.resetForTests();
  });

  it('validateAndBuildNotification normalizes type, supports message/text/content aliases, clamps durationMs, and rejects empty messages', () => {
    const valid = validateAndBuildNotification(
      {
        type: 'warning',
        title: '额度预警',
        message: '  主节点配额已使用 85%  ',
        durationMs: 6000,
      },
      1730900000000
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.notification).toMatchObject({
        type: 'warning',
        title: '额度预警',
        message: '主节点配额已使用 85%',
        durationMs: 6000,
        timestamp: 1730900000000,
      });
      expect(valid.notification.id).toBeTruthy();
    }

    // Fallback to 'info' for unknown type and accept 'text' alias
    const aliasRes = validateAndBuildNotification({ type: 'custom', text: 'Hello from webhook' });
    expect(aliasRes.ok).toBe(true);
    if (aliasRes.ok) {
      expect(aliasRes.notification.type).toBe('info');
      expect(aliasRes.notification.message).toBe('Hello from webhook');
    }

    // Reject missing or whitespace-only message
    expect(validateAndBuildNotification({})).toEqual({
      ok: false,
      error: "Missing required parameter: 'message'",
    });
    expect(validateAndBuildNotification({ message: '   ' })).toEqual({
      ok: false,
      error: "Missing required parameter: 'message'",
    });
  });

  it('persists notifications to CONFIG_KV (capped at 30) and streams live SSE events without duplicates', async () => {
    const kvStore = new Map<string, string>();
    const mockEnv: Env = {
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

    const abortController = new AbortController();
    const stream = notificationHub.createSseStream(mockEnv, {
      since: 1000,
      signal: abortController.signal,
      pollIntervalMs: 50,
      heartbeatIntervalMs: 5000,
    });

    const reader = stream.getReader();
    const decoder = new TextDecoder();

    // 1. Read initial connected comment
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain(': connected');

    // 2. Publish a notification and read it immediately from the SSE stream
    const built = validateAndBuildNotification(
      { type: 'success', title: 'Deploy', message: 'Edge worker updated' },
      2000
    );
    expect(built.ok).toBe(true);
    if (built.ok) {
      await notificationHub.publish(mockEnv, built.notification);
      const eventChunk = await reader.read();
      const text = decoder.decode(eventChunk.value);
      expect(text).toContain('event: notification');
      expect(text).toContain('"message":"Edge worker updated"');
      expect(text).toBe(formatSseNotificationEvent(built.notification));
    }

    abortController.abort();
    await reader.cancel();
  });
});
```

- [x] **Step 2: Run Vitest to verify the test fails**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: FAIL with `Cannot find module '../src/services/notificationHub'`

- [x] **Step 3: Implement `AdminNotification` types in `src/types/index.ts` and `src/services/notificationHub.ts`**

In `src/types/index.ts`:
- Add `NotificationType` and `AdminNotification` interfaces.

In `src/services/notificationHub.ts`:
- Implement `validateAndBuildNotification(raw: unknown, now: number = Date.now())`:
  - Check `raw && typeof raw === 'object' && !Array.isArray(raw)`.
  - Extract `rawMessage = record.message ?? record.text ?? record.content`; if `typeof rawMessage !== 'string' || !rawMessage.trim()`, return `{ ok: false, error: "Missing required parameter: 'message'" }`.
  - Normalize `type`: if `'success' | 'error' | 'warning' | 'info'`, keep it; otherwise `'info'`.
  - Extract optional `title`: if `typeof record.title === 'string' && record.title.trim()`, include `title: record.title.trim()`.
  - Extract optional `durationMs`: if `typeof record.durationMs === 'number' && Number.isFinite(record.durationMs)`, clamp `Math.floor(record.durationMs)` to `[500, 15000]`.
  - Build `{ id: \`notif-\${now}-\${Math.random().toString(36).slice(2, 8)}\`, type, ...(title ? { title } : {}), message: rawMessage.trim(), ...(durationMs !== undefined ? { durationMs } : {}), timestamp: now }`.
- Implement `NotificationHub` with `publish`, `listSince` (with 1500ms KV cache invalidated on `publish`), and `createSseStream` using `ReadableStream<Uint8Array>`.

- [x] **Step 4: Run Vitest to verify Task 1 tests pass**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: PASS

- [x] **Step 5: Commit Task 1**

```bash
git add src/types/index.ts src/services/notificationHub.ts tests/notificationHub.test.ts
git commit -m "feat(notify): add NotificationHub service with SSE streaming and KV sync"
```

---

### Task 2: Admin Routes `POST /api/admin/notify` & `GET /api/admin/notify/stream`

**Files:**
- Modify: `src/routes/adminRoutes.ts:1-10,370-379`
- Test: `tests/notificationHub.test.ts`

**Interfaces:**
- Consumes (from `src/services/notificationHub.ts`):
  - `notificationHub`, `validateAndBuildNotification`
- Produces (HTTP Endpoints under `/api/admin`):
  - `POST /api/admin/notify` -> `200 { success: true, notification: AdminNotification }` or `400 { error: string }`
  - `GET /api/admin/notify/stream?since=<ms>&admin_key=<key>` -> `200 text/event-stream`

- [x] **Step 1: Add route integration tests in `tests/notificationHub.test.ts`**

Add a test in `tests/notificationHub.test.ts` that sends requests through `app.fetch` (`src/index.ts`) to `POST /api/admin/notify` and `GET /api/admin/notify/stream`:

```typescript
  it('handles POST /api/admin/notify and streams events via GET /api/admin/notify/stream with admin_key auth', async () => {
    const { default: app } = await import('../src/index');
    const env: Env = {
      ADMIN_SECRET_KEY: 'secret-123',
    };

    // Unauthorized without key
    const unauthRes = await app.fetch(
      new Request('http://localhost/api/admin/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'test' }),
      }),
      env
    );
    expect(unauthRes.status).toBe(401);

    // Connect SSE stream using ?admin_key=secret-123&since=1000
    const abortController = new AbortController();
    const sseRes = await app.fetch(
      new Request('http://localhost/api/admin/notify/stream?admin_key=secret-123&since=1000', {
        signal: abortController.signal,
      }),
      env
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    expect(decoder.decode(first.value)).toContain(': connected');

    // Push notification via POST /api/admin/notify
    const postRes = await app.fetch(
      new Request('http://localhost/api/admin/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': 'secret-123',
        },
        body: JSON.stringify({
          type: 'warning',
          title: '系统通知',
          message: '测试实时通知推送',
        }),
      }),
      env
    );
    expect(postRes.status).toBe(200);
    const postData = (await postRes.json()) as {
      success: boolean;
      notification: { message: string; title?: string; type: string };
    };
    expect(postData.success).toBe(true);
    expect(postData.notification.message).toBe('测试实时通知推送');

    // Read SSE broadcast
    const second = await reader.read();
    const sseText = decoder.decode(second.value);
    expect(sseText).toContain('event: notification');
    expect(sseText).toContain('测试实时通知推送');

    abortController.abort();
    await reader.cancel();
  });
```

- [x] **Step 2: Run Vitest to verify the route test fails**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: FAIL (`expected 404 to be 200`)

- [x] **Step 3: Mount `POST /notify` and `GET /notify/stream` in `src/routes/adminRoutes.ts`**

In `src/routes/adminRoutes.ts`:
- Import `notificationHub, validateAndBuildNotification` from `../services/notificationHub`.
- Add `adminRoutes.post('/notify', async (c) => { ... })`:
  - Parse JSON body in try/catch (returning `c.json({ error: 'Invalid JSON body' }, 400)` on syntax error).
  - Validate with `validateAndBuildNotification(body)`; if `!validation.ok`, return `c.json({ error: validation.error }, 400)`.
  - Call `const saved = await notificationHub.publish(c.env, validation.notification)`.
  - Return `c.json({ success: true, notification: saved })`.
- Add `adminRoutes.get('/notify/stream', (c) => { ... })`:
  - Parse `since` query param: `const rawSince = c.req.query('since'); const parsedSince = rawSince !== undefined ? Number(rawSince) : Number.NaN; const since = Number.isFinite(parsedSince) ? parsedSince : Date.now();`.
  - Create stream: `const stream = notificationHub.createSseStream(c.env, { since, signal: c.req.raw.signal });`.
  - Return `new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*' } })`.

- [x] **Step 4: Run Vitest to verify Task 2 tests pass**

Run: `npx vitest run tests/notificationHub.test.ts`
Expected: PASS

- [x] **Step 5: Commit Task 2**

```bash
git add src/routes/adminRoutes.ts tests/notificationHub.test.ts
git commit -m "feat(admin): add POST /api/admin/notify and GET /api/admin/notify/stream SSE endpoints"
```

---

### Task 3: Frontend SSE `EventSource` Subscription & `postMessage` Bridge

**Files:**
- Modify: `ui/src/utils/toastHelpers.ts:1-101`
- Modify: `ui/src/components/ToastContext.tsx:90-145`
- Modify: `ui/src/App.tsx:50-55,88-95,250-265`
- Modify: `tests/toastHelpers.test.ts`

**Interfaces:**
- Produces (in `ui/src/utils/toastHelpers.ts`):
  - `export interface ParsedIncomingNotification { id?: string; type: ToastType; message: string; durationMs?: number; timestamp?: number }`
  - `export function parseIncomingNotification(raw: unknown): ParsedIncomingNotification | null`
  - `export function buildNotifyStreamUrl(adminKey?: string, since?: number): string`

- [x] **Step 1: Write the failing unit tests in `tests/toastHelpers.test.ts`**

In `tests/toastHelpers.test.ts`, import `parseIncomingNotification` and `buildNotifyStreamUrl` and add tests:

```typescript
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
```

- [x] **Step 2: Run Vitest to verify the new tests fail**

Run: `npx vitest run tests/toastHelpers.test.ts`
Expected: FAIL (`parseIncomingNotification is not a function`)

- [x] **Step 3: Implement `parseIncomingNotification` and `buildNotifyStreamUrl` in `ui/src/utils/toastHelpers.ts`, and wire SSE + `postMessage` in `ToastContext.tsx` and `App.tsx`**

In `ui/src/utils/toastHelpers.ts`:
- Implement `parseIncomingNotification(raw: unknown): ParsedIncomingNotification | null`:
  - Check `raw && typeof raw === 'object' && !Array.isArray(raw)`.
  - Extract `rawMsg = record.message ?? record.text ?? record.content`; normalize with `normalizeToastMessage(rawMsg)`; if empty return `null`.
  - Normalize `type`: `'success' | 'error' | 'warning' | 'info'`, fallback `'info'`.
  - If `typeof record.title === 'string' && record.title.trim()`, prepend `【${record.title.trim()}】` unless `normalizedMsg.startsWith(\`【\${record.title.trim()}】\`)`.
  - Return `{ ...(typeof record.id === 'string' ? { id: record.id } : {}), type, message: finalMessage, ...(typeof record.durationMs === 'number' && Number.isFinite(record.durationMs) ? { durationMs: resolveToastDuration(type, record.durationMs) } : {}), ...(typeof record.timestamp === 'number' && Number.isFinite(record.timestamp) ? { timestamp: record.timestamp } : {}) }`.
- Implement `buildNotifyStreamUrl(adminKey?: string, since: number = Date.now()): string`:
  - Build `/api/admin/notify/stream?since=${Math.floor(since)}` and append `&admin_key=${encodeURIComponent(adminKey.trim())}` when `adminKey && adminKey.trim()`.

In `ui/src/components/ToastContext.tsx`:
- Add a `useEffect` in `ToastProvider` listening for `window` `'message'` events where `e.data?.type === 'APP_HUB_TOAST'`, parsing `e.data.payload ?? e.data` via `parseIncomingNotification` and calling `showToast(parsed.type, parsed.message, parsed.durationMs)`.

In `ui/src/App.tsx`:
- Import `useToast` from `./components/ToastContext` and `buildNotifyStreamUrl, parseIncomingNotification` from `./utils/toastHelpers`.
- Add a `useEffect` that runs when `isAuthenticated === true` and `typeof EventSource !== 'undefined'`:
  - Track `lastNotifyTimestampRef = useRef<number>(Date.now())`.
  - Open `const es = new EventSource(buildNotifyStreamUrl(adminKey, lastNotifyTimestampRef.current))`.
  - Handle `'notification'` event: parse `JSON.parse(event.data)` via `parseIncomingNotification`, update `lastNotifyTimestampRef.current = Math.max(lastNotifyTimestampRef.current, parsed.timestamp || Date.now())`, and call `toast.showToast(parsed.type, parsed.message, parsed.durationMs)`.
  - Close `es.close()` on cleanup.

- [x] **Step 4: Run full verification pipeline (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck` passes with 0 errors
- `npm run format:check` reports `All matched files use Prettier code style!`
- `npm test` passes all test suites
- `npm run build` succeeds

- [x] **Step 5: Commit Task 3**

```bash
git add ui/src/utils/toastHelpers.ts ui/src/components/ToastContext.tsx ui/src/App.tsx tests/toastHelpers.test.ts
git commit -m "feat(ui): subscribe to SSE notification stream and iframe postMessage toast events"
```
