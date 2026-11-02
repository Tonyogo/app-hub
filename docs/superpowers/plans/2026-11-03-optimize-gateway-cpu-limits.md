# Optimize Gateway CPU Limits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate `Exceeded CPU Limit` (Error 1102) risks across `/v1/messages`, `/v1beta/*`, `/api/admin/logs/:date/:hour/:filename`, `/api/admin/logs`, `cleanupExpiredLogs`, and `ConfigManager.getConfig`.

**Architecture:** Remove synchronous main-thread request sanitization before `fetch()`, add `WeakMap` reference memoization and fast regex pre-checks to `sanitizeData` so shared subtrees between `clientRequest` and `upstreamRequest` are sanitized once in the background, lift `AbortSignal` listeners out of the per-chunk SSE loop and short-circuit `JSON.parse` once `maxEvents` is reached, stream R2 log details directly as a `ReadableStream` without `JSON.parse`/`JSON.stringify`, scope R2 expiration cleanup to expired date prefixes using `delimiter: '/'` with pagination caps, reuse `tree` counts in `listLogs`, and coalesce concurrent `ConfigManager.getConfig` calls via an in-flight Promise.

**Tech Stack:** TypeScript, Cloudflare Workers (KV, D1, R2, Web Streams), Hono, Vitest

**Spec:** In-chat bounded design approved in session (2026-11-03)

## Global Constraints

- Never perform blocking synchronous deep clones, regex tree scans, or database/KV writes before returning streaming responses (`Response(clientStream)`).
- Maintain 100% backward compatibility for all HTTP response formats, API key masking (`maskApiKey`), `?key=` stripping, and `>256B` Base64 truncation (`[base64_data_omitted]`).
- All public methods in services must declare explicit return types; introduce zero new usages of `any`.
- All 15 existing test suites must continue to pass without weakening assertions.

## Review Focus

- Shared object references between `clientRequest` and `upstreamRequest` (such as `messages` and `tools` arrays) must be sanitized once via `WeakMap` memoization without mutating the caller's original input object.
- Large plain-text strings in prompts/code blocks that do not contain `key=` or `bearer ` must bypass regex `.replace()` allocation while strings containing credentials (`?key=secret`, `&key=secret`, `Bearer token`) are still masked.
- `parseSseStreamToEvents` must stop calling `JSON.parse` once `maxEvents` is reached and must register at most one `abort` event listener on `AbortSignal` across the entire stream.
- `GET /api/admin/logs/:date/:hour/:filename` must stream `obj.body` directly when R2 returns a `ReadableStream`, while still falling back cleanly to `.text()` / D1 / `memoryStore` when R2 is unbound or mocked without `body`.
- `cleanupExpiredLogs` must use `delimiter: '/'` to inspect date prefixes (`logs/YYYY-MM-DD/`) so non-expired date folders are never listed object-by-object, while still deleting direct objects returned by flat test mocks.

---

### Task 1: Memoized `sanitizeData`, Zero-Blocking Route Dispatch & Single-Pass `saveTransaction` Sizing

**Files:**
- Modify: `src/utils/requestHelper.ts:173-227`
- Modify: `src/routes/claudeDirectRoutes.ts:51-53, 317-319`
- Modify: `src/routes/geminiDirectRoutes.ts:38-40`
- Modify: `src/services/payloadLogger.ts:291-316`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `sanitizeData(data: any, depth?: number, memo?: WeakMap<object, any>): any` in `src/utils/requestHelper.ts`
  - Shared `WeakMap` sanitization across `clientRequest`, `upstreamRequest`, and `response` in `PayloadLogger.saveTransaction`

- [x] **Step 1: Write failing test in `tests/payloadLogger.test.ts` verifying `WeakMap` subtree deduplication and fast string bypass**

Append to `tests/payloadLogger.test.ts`:

```ts
  it('memoizes shared object subtrees in sanitizeData and skips regex replacement on benign strings', async () => {
    const sharedMessage = {
      role: 'user',
      content: [
        {
          type: 'text',
          text: ' Benign code block '.repeat(500),
        },
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(300) },
        },
      ],
    };

    const clientReq = {
      model: 'claude-3-5-sonnet',
      messages: [sharedMessage],
    };
    const upstreamReq = {
      model: 'claude-sonnet-4-5',
      messages: [sharedMessage],
    };

    const memo = new WeakMap<object, unknown>();
    const sClient = sanitizeData(clientReq, 0, memo);
    const sUpstream = sanitizeData(upstreamReq, 0, memo);

    // Shared message reference must return the exact same sanitized object instance from memo
    expect(sClient.messages[0]).toBe(sUpstream.messages[0]);
    expect(sClient.messages[0].content[1].source.data).toBe('[base64_data_omitted]');
    // Original object must remain untouched
    expect(sharedMessage.content[1].source.data).toBe('A'.repeat(300));
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`sClient.messages[0]` is a different object reference than `sUpstream.messages[0]`).

- [x] **Step 3: Implement `WeakMap` memoization and fast regex pre-check in `src/utils/requestHelper.ts`, defer route sanitization, and remove `TextEncoder` allocation in `src/services/payloadLogger.ts`**

1. In `src/utils/requestHelper.ts`:
   ```ts
   const SENSITIVE_STRING_HINT_RE = /[?&]key=|bearer\s/i;

   export function sanitizeData(
     data: any,
     depth: number = 0,
     memo: WeakMap<object, any> = new WeakMap()
   ): any {
     if (!data || depth > 12) return data;

     if (typeof data === 'string') {
       if (!SENSITIVE_STRING_HINT_RE.test(data)) {
         return data;
       }
       return data
         .replace(/([?&]key=)[^&\s]+/gi, '$1***')
         .replace(/(bearer\s+)[A-Za-z0-9_\-\.]+/gi, '$1***');
     }

     if (typeof data !== 'object') {
       return data;
     }

     if (memo.has(data)) {
       return memo.get(data);
     }

     if (Array.isArray(data)) {
       const arrResult: any[] = [];
       memo.set(data, arrResult);
       for (let i = 0; i < data.length; i++) {
         arrResult.push(sanitizeData(data[i], depth + 1, memo));
       }
       return arrResult;
     }

     const sanitized: Record<string, any> = {};
     memo.set(data, sanitized);
     for (const [k, v] of Object.entries(data)) {
       const kLower = k.toLowerCase();
       if (
         ['key', 'apikey', 'api_key', 'x-goog-api-key', 'x-api-key'].includes(kLower) &&
         typeof v === 'string'
       ) {
         sanitized[k] = maskApiKey(v) || '***';
       } else if (kLower === 'authorization' && typeof v === 'string') {
         if (/^bearer\s+/i.test(v)) {
           sanitized[k] = 'Bearer ***';
         } else {
           sanitized[k] = sanitizeData(v, depth + 1, memo);
         }
       } else if (
         (k === 'source' || k === 'inlineData' || k === 'inline_data') &&
         v &&
         typeof v === 'object'
       ) {
         const cloned = sanitizeData(v, depth + 1, memo);
         if (typeof cloned.data === 'string' && cloned.data.length > 256) {
           cloned.data = '[base64_data_omitted]';
         }
         sanitized[k] = cloned;
       } else if (
         k === 'data' &&
         typeof v === 'string' &&
         v.length > 256 &&
         (data.type === 'base64' || data.mimeType || data.media_type || data.mime_type)
       ) {
         sanitized[k] = '[base64_data_omitted]';
       } else {
         sanitized[k] = sanitizeData(v, depth + 1, memo);
       }
     }

     return sanitized;
   }
   ```
2. In `src/routes/claudeDirectRoutes.ts` (lines 51-52 and 317-318) and `src/routes/geminiDirectRoutes.ts` (lines 38-39):
   - Replace synchronous `sanitizeData(claudeBody)` / `sanitizeData(body)` with passing the raw `claudeBody` / `body` reference into `clientReqSnapshot` (since `directPreprocessor` creates shallow clones and `saveTransaction` sanitizes in the background). Remove unused `sanitizeData` imports from `claudeDirectRoutes.ts` and `geminiDirectRoutes.ts`.
3. In `src/services/payloadLogger.ts` (`saveTransaction`, lines 291-316):
   - Create `const sanitizeMemo = new WeakMap<object, unknown>();` and pass it to `sanitizeData(params.clientRequest, 0, sanitizeMemo)`, `sanitizeData(params.upstreamRequest, 0, sanitizeMemo)`, and `sanitizeData(params.response, 0, sanitizeMemo)`.
   - Compute `reqSize = raw.length` and `resSize = raw.length` instead of `new TextEncoder().encode(raw).length`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts tests/workerRoutes.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/utils/requestHelper.ts src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(proxy): defer request sanitization off main thread and memoize sanitizeData"
```

---

### Task 2: Optimize `parseSseStreamToEvents` Listener Lifecycle & `maxEvents` Short-Circuit

**Files:**
- Modify: `src/services/payloadLogger.ts:20-124`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `parseSseStreamToEvents(stream: ReadableStream<Uint8Array>, maxEvents?: number, options?: ParseSseStreamOptions): Promise<unknown[]>` with single `AbortSignal` listener registration and early exit when `events.length >= maxEvents`.

- [x] **Step 1: Write failing test in `tests/payloadLogger.test.ts` verifying single `AbortSignal` listener and `maxEvents` short-circuit**

Append to `tests/payloadLogger.test.ts`:

```ts
  it('registers AbortSignal listener once per stream and stops JSON.parse after reaching maxEvents', async () => {
    const encoder = new TextEncoder();
    const abortController = new AbortController();
    const addListenerSpy = vi.spyOn(abortController.signal, 'addEventListener');
    const parseSpy = vi.spyOn(JSON, 'parse');

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i++) {
          controller.enqueue(encoder.encode(`data: {"idx":${i}}\n\n`));
        }
        controller.close();
      },
    });

    parseSpy.mockClear();
    const events = await parseSseStreamToEvents(stream, 3, {
      signal: abortController.signal,
    });

    expect(events).toHaveLength(3);
    expect(addListenerSpy).toHaveBeenCalledTimes(1);
    expect(parseSpy).toHaveBeenCalledTimes(3);

    addListenerSpy.mockRestore();
    parseSpy.mockRestore();
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`addListenerSpy` called 10 times and `parseSpy` called 10 times).

- [x] **Step 3: Lift `abortPromise` out of the `while` loop and short-circuit on `maxEvents` in `src/services/payloadLogger.ts`**

Update `parseSseStreamToEvents` in `src/services/payloadLogger.ts`:
- In `processLines`, check `if (events.length >= maxEvents) return;` at the start of each iteration.
- Register `abortHandler` and `abortPromise` once before the `while (true)` loop and remove the listener in the `finally` block.
- Inside `while (true)`, after `processLines(lines)`, if `events.length >= maxEvents`, call `await reader.cancel().catch(() => {}); break;`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(sse): hoist AbortSignal listener and short-circuit JSON.parse at maxEvents"
```

---

### Task 3: Zero-Copy R2 Streaming for `GET /api/admin/logs/:date/:hour/:filename`

**Files:**
- Modify: `src/services/payloadLogger.ts:657-705`
- Modify: `src/routes/adminRoutes.ts:341-351`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Produces:
  - `payloadLogger.getLogDetailStream(env: Env | undefined, date: string, hour: string, filename: string): Promise<ReadableStream<Uint8Array> | null>` in `src/services/payloadLogger.ts`

- [x] **Step 1: Write failing test in `tests/workerRoutes.test.ts` verifying zero `JSON.parse` when R2 provides a `ReadableStream` body**

Append to `tests/workerRoutes.test.ts`:

```ts
  it('streams log detail directly from R2 ReadableStream without JSON.parse in the worker', async () => {
    const rawJson = JSON.stringify({
      id: 'stream-log-1',
      date: '2026-11-03',
      hour: '10',
      filename: '0001_stream-log-1.json',
      status: 200,
      clientRequest: { messages: [{ role: 'user', content: 'large payload' }] },
      response: { id: 'res_1' },
    });

    let textCalled = false;
    const mockR2 = {
      get: async (key: string) => {
        if (key === 'logs/2026-11-03/10/0001_stream-log-1.json') {
          return {
            body: new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode(rawJson));
                controller.close();
              },
            }),
            text: async () => {
              textCalled = true;
              return rawJson;
            },
          };
        }
        return null;
      },
    } as unknown as R2Bucket;

    const res = await app.request(
      'http://localhost/api/admin/logs/2026-11-03/10/0001_stream-log-1.json',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      { ...env, STORAGE_BUCKET: mockR2 }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(textCalled).toBe(false);
    const parsed = (await res.json()) as { id: string; status: number };
    expect(parsed.id).toBe('stream-log-1');
    expect(parsed.status).toBe(200);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (`textCalled` is `true`).

- [x] **Step 3: Implement `getLogDetailStream` in `src/services/payloadLogger.ts` and wire into `src/routes/adminRoutes.ts`**

1. In `src/services/payloadLogger.ts`:
   ```ts
   public async getLogDetailStream(
     env: Env | undefined,
     date: string,
     hour: string,
     filename: string
   ): Promise<ReadableStream<Uint8Array> | null> {
     const bucket = env?.STORAGE_BUCKET;
     if (!bucket) return null;
     const r2Key = `logs/${date}/${hour}/${filename}`;
     try {
       const obj = await bucket.get(r2Key);
       if (obj && obj.body) {
         return obj.body;
       }
     } catch (err) {
       console.error('[PayloadLogger] error streaming detail from R2:', err);
     }
     return null;
   }
   ```
2. In `src/routes/adminRoutes.ts`:
   ```ts
   adminRoutes.get('/logs/:date/:hour/:filename', async (c) => {
     const date = c.req.param('date');
     const hour = c.req.param('hour');
     const filename = c.req.param('filename');

     const stream = await payloadLogger.getLogDetailStream(c.env, date, hour, filename);
     if (stream) {
       return new Response(stream, {
         status: 200,
         headers: { 'Content-Type': 'application/json; charset=utf-8' },
       });
     }

     const detail = await payloadLogger.getLogDetail(c.env, date, hour, filename);
     if (!detail) {
       return c.json({ error: 'Log not found' }, 404);
     }
     return c.json(detail);
   });
   ```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/workerRoutes.test.ts tests/payloadLogger.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts src/routes/adminRoutes.ts tests/workerRoutes.test.ts
git commit -m "perf(logs): stream R2 log detail directly without JSON re-serialization"
```

---

### Task 4: Scoped R2 Prefix Deletion in `cleanupExpiredLogs` & Tree Count Reuse in `listLogs`

**Files:**
- Modify: `src/services/payloadLogger.ts:494-516, 786-815, 851-898`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - Date-prefix scoped `cleanupExpiredLogs` using `delimiter: '/'` and `maxPages` cap in `deleteR2Objects`
  - Zero-extra-query `total` / `hourCount` calculation in `listLogs` derived from `tree`

- [x] **Step 1: Write failing tests in `tests/payloadLogger.test.ts` verifying scoped R2 prefix cleanup and zero redundant `COUNT(*)` query in `listLogs`**

Append to `tests/payloadLogger.test.ts`:

```ts
  it('scopes R2 cleanup to expired date prefixes via delimiter and reuses tree counts in listLogs', async () => {
    const listedPrefixes: Array<{ prefix?: string; delimiter?: string }> = [];
    const deletedKeys: string[] = [];

    const mockR2 = {
      list: async (opts?: { prefix?: string; delimiter?: string }) => {
        listedPrefixes.push({ prefix: opts?.prefix, delimiter: opts?.delimiter });
        if (opts?.delimiter === '/') {
          return {
            objects: [],
            delimitedPrefixes: ['logs/2020-01-01/', 'logs/2099-12-31/'],
            truncated: false,
          };
        }
        if (opts?.prefix === 'logs/2020-01-01/') {
          return {
            objects: [{ key: 'logs/2020-01-01/08/0001_old.json' }],
            truncated: false,
          };
        }
        return { objects: [], truncated: false };
      },
      delete: async (keys: string | string[]) => {
        const arr = Array.isArray(keys) ? keys : [keys];
        deletedKeys.push(...arr);
      },
    } as unknown as R2Bucket;

    const executedSql: string[] = [];
    const mockDb = {
      prepare: (sql: string) => {
        executedSql.push(sql);
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => {
            if (sql.includes('PRAGMA table_info')) {
              return { results: [{ name: 'r2_key' }] };
            }
            if (sql.includes('GROUP BY date, hour')) {
              return {
                results: [
                  { date: '2026-11-03', hour: '09', count: 3 },
                  { date: '2026-11-03', hour: '10', count: 4 },
                ],
              };
            }
            return { results: [] };
          },
          first: async () => ({ total: 4 }),
        };
        return stmt;
      },
    } as unknown as D1Database;

    const env = { DB: mockDb, STORAGE_BUCKET: mockR2 };

    // 1. cleanupExpiredLogs only lists expired date prefix and skips non-expired 'logs/2099-12-31/'
    await payloadLogger.cleanupExpiredLogs(env, 7, 'Asia/Shanghai');
    expect(listedPrefixes).toEqual([
      { prefix: 'logs/', delimiter: '/' },
      { prefix: 'logs/2020-01-01/', delimiter: undefined },
    ]);
    expect(deletedKeys).toEqual(['logs/2020-01-01/08/0001_old.json']);

    // 2. listLogs derives total/hourCount from tree without executing SELECT COUNT(*) as total
    executedSql.length = 0;
    const listRes = await payloadLogger.listLogs(env, 1, 50, '2026-11-03', 'all');
    expect(listRes.total).toBe(7);
    expect(listRes.hourCount).toBe(7);
    expect(executedSql.some((s) => s.includes('SELECT COUNT(*) as total'))).toBe(false);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`listedPrefixes` does not include `delimiter: '/'` and `executedSql` contains `SELECT COUNT(*) as total`).

- [x] **Step 3: Update `listLogs`, `deleteR2Objects`, and `cleanupExpiredLogs` in `src/services/payloadLogger.ts`**

1. In `listLogs` (`src/services/payloadLogger.ts:460-514`):
   - Accumulate counts in `tree`: `tree[row.date][row.hour] = (tree[row.date][row.hour] || 0) + row.count;`
   - Compute `total` and `hourCount` directly from `tree[targetDate]`:
     ```ts
     const dateHours = tree[targetDate] || {};
     const total = isAllHours
       ? Object.values(dateHours).reduce((sum, c) => sum + c, 0)
       : dateHours[targetHour!] || 0;
     const hourCount = total;
     ```
2. In `deleteR2Objects` (`src/services/payloadLogger.ts:786-815`):
   - Add `maxPages: number = 10` parameter and guard loop with `let pages = 0; while (truncated && pages < maxPages) { pages++; ... }`.
3. In `cleanupExpiredLogs` (`src/services/payloadLogger.ts:887-896`):
   - List root date prefixes via `const rootList = await bucket.list({ prefix: 'logs/', delimiter: '/', limit: 500 });`.
   - If `Array.isArray(rootList.delimitedPrefixes) && rootList.delimitedPrefixes.length > 0`, iterate over each prefix `p`, extract `const dateSeg = p.split('/')[1]`, and if `dateSeg && dateSeg < cutoffStr`, call `await this.deleteR2Objects(bucket, p, undefined, 5)`.
   - If `rootList.objects && rootList.objects.length > 0`, filter objects where `segments.length >= 3 && segments[1] < cutoffStr` and delete them via `bucket.delete(...)`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(logs): scope R2 expiration cleanup by date prefix and reuse tree counts"
```

---

### Task 5: In-Flight Request Coalescing in `ConfigManager.getConfig`

**Files:**
- Modify: `src/config/configManager.ts:300-335, 550-555`
- Test: `tests/configManager.test.ts`

**Interfaces:**
- Produces:
  - Concurrent in-flight KV read deduplication in `configManager.getConfig(env?: Env): Promise<RuntimeConfig>`

- [x] **Step 1: Write failing test in `tests/configManager.test.ts` verifying concurrent `getConfig` calls coalesce into a single KV read**

Append to `tests/configManager.test.ts`:

```ts
  it('coalesces concurrent getConfig calls onto a single in-flight KV read on cold start', async () => {
    let kvGetCount = 0;
    const mockKv = {
      get: async () => {
        kvGetCount += 1;
        await new Promise((r) => setTimeout(r, 20));
        return JSON.stringify({ effortLevel: 'high' });
      },
      put: async () => {},
      delete: async () => {},
    } as unknown as KVNamespace;

    const env = { CONFIG_KV: mockKv };
    configManager.resetMemoryCache();

    const [c1, c2, c3] = await Promise.all([
      configManager.getConfig(env),
      configManager.getConfig(env),
      configManager.getConfig(env),
    ]);

    expect(kvGetCount).toBe(1);
    expect(c1.effortLevel).toBe('high');
    expect(c2.effortLevel).toBe('high');
    expect(c3.effortLevel).toBe('high');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/configManager.test.ts`
Expected: FAIL (`kvGetCount` is 3).

- [x] **Step 3: Implement `inFlightConfig` Promise deduplication in `src/config/configManager.ts`**

1. Add `private inFlightConfig: Promise<RuntimeConfig> | null = null;` to `ConfigManager`.
2. Reset `this.inFlightConfig = null;` in `resetMemoryCache()` and before reloading in `updateConfig()`.
3. In `getConfig(env?: Env)`:
   - Return `this.memoryCache` if within `CACHE_TTL_MS`.
   - Return `this.inFlightConfig` if non-null.
   - Otherwise assign `this.inFlightConfig = this.loadConfig(env)`, `await` it, and clear `this.inFlightConfig` in a `finally` block.

- [x] **Step 4: Run full verification pipeline**

Run: `npm run check && npm run build`
Expected: `npm run typecheck`, `npm run format:check`, `vitest run` (all 15 test suites), and `npm run build` pass with 0 errors.

- [x] **Step 5: Commit**

```bash
git add src/config/configManager.ts tests/configManager.test.ts
git commit -m "perf(config): coalesce concurrent getConfig calls with in-flight promise"
```
