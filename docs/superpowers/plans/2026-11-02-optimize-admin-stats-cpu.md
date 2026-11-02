# Optimize `/api/admin/stats` CPU Limit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate Cloudflare Workers `Exceeded CPU Limit` on `/api/admin/stats` by caching `Intl.DateTimeFormat` instances, constructing `hourKey` directly from precomputed `date`/`hour` columns, pushing D1 aggregation into SQLite `GROUP BY`, and adding 3-second in-flight deduplicated caching.

**Architecture:** Replace $O(N)$ repeated `Intl.DateTimeFormat` ICU instantiations with a static formatter cache and zero-CPU string concatenation `${rec.date} ${rec.hour}:00`. Push aggregation into D1 SQL (`GROUP BY date, hour, is_error, model, server_index`) so the Worker deserializes tens of grouped rows rather than thousands of raw records. Introduce a 3-second in-memory cache with concurrent request coalescing (in-flight Promise deduplication) in `PayloadLogger.getStats`.

**Tech Stack:** TypeScript, Cloudflare Workers D1, Hono, Vitest

**Spec:** In-chat bounded design approved in session (2026-11-02)

## Global Constraints

- Never perform blocking synchronous I/O or KV writes on request routing paths.
- All public methods in `PayloadLogger` must declare explicit return types; no new instances of `any`.
- Output structure of `/api/admin/stats` (`StatsResult` with `totalLogs`, `successCount`, `errorCount`, `avgDurationMs`, `timeSeries`) must remain 100% backward-compatible.
- All 15 existing test suites and 153+ tests must continue to pass without weakening assertions.

## Review Focus

- Correctness of SQL `GROUP BY` aggregation matching the existing in-memory aggregation outputs (totals, success/error counts, average durations, model breakdowns, and node metrics).
- Zero `new Intl.DateTimeFormat()` calls executed inside the record processing loop.
- In-memory fallback (`this.memoryStore`) remains fully functional and produces identical results when D1 bindings are absent.
- In-flight deduplication: multiple concurrent `getStats` calls share a single running Promise without duplicate D1 queries.
- Cache invalidation: `clearLogs` and explicit cache resets properly invalidate cached statistics.

---

### Task 1: DateTimeFormatter Caching & Zero-CPU `hourKey` Construction

**Files:**
- Modify: `src/services/payloadLogger.ts:180-210, 875-950`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `getSharedDateTimeFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat`
  - Optimized `getHourKey(dateObj?: Date, timeZone?: string): string`
  - Fast inline hourKey resolver: `rec.date && rec.hour ? `${rec.date} ${String(rec.hour).padStart(2, '0')}:00` : this.getHourKey(...)`

- [x] **Step 1: Write failing test in `tests/payloadLogger.test.ts` verifying formatter reuse and fast hourKey generation**

Append to `tests/payloadLogger.test.ts`:

```ts
  it('reuses cached Intl.DateTimeFormat instances and builds hourKey without repeated constructor calls', async () => {
    const intlSpy = vi.spyOn(Intl, 'DateTimeFormat');
    intlSpy.mockClear();

    // Call getStats twice with 10 records in memoryStore
    for (let i = 0; i < 10; i++) {
      await payloadLogger.saveTransaction(undefined, {
        transactionId: `tx-perf-${i}`,
        originalModel: 'claude-sonnet-4-5',
        targetModel: 'claude-sonnet-4-5',
        status: 200,
        durationMs: 100,
        reqPath: '/v1/messages',
        timeZone: 'Asia/Shanghai',
      });
    }

    intlSpy.mockClear();
    await (payloadLogger as any).getStats(undefined, 6, 'Asia/Shanghai');

    // Should NOT instantiate Intl.DateTimeFormat for each of the 10 records
    // Only a minimal number of formatters for trailingHours generation should be instantiated once
    expect(intlSpy.mock.calls.length).toBeLessThanOrEqual(2);
    intlSpy.mockRestore();
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (calls `Intl.DateTimeFormat` dozens of times during the loop).

- [x] **Step 3: Implement formatter caching and fast hourKey resolution in `src/services/payloadLogger.ts`**

1. Define module-level formatter cache:
   ```ts
   const formatterCache = new Map<string, Intl.DateTimeFormat>();

   function getSharedDateTimeFormatter(
     locale: string,
     options: Intl.DateTimeFormatOptions
   ): Intl.DateTimeFormat {
     const cacheKey = `${locale}:${JSON.stringify(options)}`;
     let formatter = formatterCache.get(cacheKey);
     if (!formatter) {
       formatter = new Intl.DateTimeFormat(locale, options);
       formatterCache.set(cacheKey, formatter);
     }
     return formatter;
   }
   ```
2. In `saveTransaction`, `cleanupExpiredLogs`, `getHourKey`, and `getStats`, replace direct `new Intl.DateTimeFormat(...)` calls with `getSharedDateTimeFormatter(...)`.
3. In `getStats`, when iterating over records, bypass `getHourKey` if `rec.date` and `rec.hour` are present:
   ```ts
   const hourKey =
     rec.date && rec.hour !== undefined && rec.hour !== null
       ? `${rec.date} ${String(rec.hour).padStart(2, '0')}:00`
       : this.getHourKey(rec.timestamp ? new Date(rec.timestamp) : new Date(), timeZone);
   ```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(stats): cache Intl.DateTimeFormat instances and use precomputed date-hour keys"
```

---

### Task 2: D1 SQL Aggregation Pushdown in `getStats`

**Files:**
- Modify: `src/services/payloadLogger.ts:980-1120`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Consumes: D1 bindings `env?.DB ?? env?.LOGS_DB`
- Produces:
  - Aggregated SQL query grouping by `date, hour, is_error, model, server_index`
  - Normalized accumulator iteration accepting either pre-aggregated rows (`req_count`, `duration_count`, `total_duration`) or legacy raw rows

- [x] **Step 1: Write unit tests in `tests/payloadLogger.test.ts` covering D1 SQL GROUP BY aggregation**

Add a test in `tests/payloadLogger.test.ts`:

```ts
  it('aggregates stats using D1 SQL GROUP BY query when D1 is available', async () => {
    let executedSql = '';
    const mockDb = {
      prepare: (sql: string) => {
        executedSql = sql;
        return {
          bind: () => ({
            all: async () => ({
              results: [
                {
                  date: '2026-11-02',
                  hour: '10',
                  is_error: 0,
                  model: 'claude-sonnet-4-5',
                  server_index: 0,
                  req_count: 5,
                  duration_count: 5,
                  total_duration: 1500,
                },
                {
                  date: '2026-11-02',
                  hour: '10',
                  is_error: 1,
                  model: 'gemini-2.5-pro',
                  server_index: 1,
                  req_count: 2,
                  duration_count: 0,
                  total_duration: 0,
                },
              ],
            }),
          }),
        };
      },
    } as unknown as D1Database;

    const env = { DB: mockDb };
    const stats = await payloadLogger.getStats(env, 24, 'Asia/Shanghai');

    expect(executedSql).toContain('GROUP BY');
    expect(stats.totalLogs).toBe(7);
    expect(stats.successCount).toBe(5);
    expect(stats.errorCount).toBe(2);
    expect(stats.sampleSize).toBe(5);
    expect(stats.avgDurationMs).toBe(300);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`executedSql` does not contain `GROUP BY`).

- [x] **Step 3: Implement SQL GROUP BY pushdown in `src/services/payloadLogger.ts`**

Update the D1 query block in `getStats`:
```ts
if (db) {
  await this.ensureD1Schema(db);
  const stmt = db
    .prepare(
      `SELECT date, hour,
        CASE WHEN status >= 400 THEN 1 ELSE 0 END as is_error,
        COALESCE(NULLIF(target_model, ''), NULLIF(original_model, ''), 'unknown') as model,
        server_index,
        COUNT(*) as req_count,
        COUNT(duration_ms) as duration_count,
        COALESCE(SUM(duration_ms), 0) as total_duration
      FROM request_logs
      WHERE date >= ?
      GROUP BY date, hour, is_error, model, server_index`
    )
    .bind(earliestDate);
  const res = await stmt.all<any>();
  // Process aggregated rows
```
Update accumulator ingestion so that:
- If `rec.req_count !== undefined`, increment counts and durations by `rec.req_count`, `rec.duration_count`, and `rec.total_duration`.
- If `rec.req_count === undefined` (in-memory fallback), increment by `1` as before.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(stats): pushdown D1 stats aggregation to SQLite GROUP BY"
```

---

### Task 3: In-Flight Promise Deduplication & 3-Second Stats Cache

**Files:**
- Modify: `src/services/payloadLogger.ts:126-135, 900-930`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Produces:
  - `payloadLogger.clearStatsCache(): void`
  - 3000ms TTL in-memory cache in `payloadLogger.getStats(env, range, timeZone)`
  - Concurrent in-flight request deduplication via `inFlightStats: Map<string, Promise<StatsResult>>`

- [x] **Step 1: Write unit tests in `tests/payloadLogger.test.ts` for in-flight coalescing and 3s caching**

Add test in `tests/payloadLogger.test.ts`:

```ts
  it('deduplicates concurrent in-flight getStats requests and caches results for 3 seconds', async () => {
    let queryCount = 0;
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          all: async () => {
            queryCount++;
            await new Promise((r) => setTimeout(r, 20));
            return { results: [] };
          },
        }),
      }),
    } as unknown as D1Database;

    const env = { DB: mockDb };
    payloadLogger.clearStatsCache();

    // 1. Concurrent requests share the same promise
    const [res1, res2, res3] = await Promise.all([
      payloadLogger.getStats(env, 'today', 'Asia/Shanghai'),
      payloadLogger.getStats(env, 'today', 'Asia/Shanghai'),
      payloadLogger.getStats(env, 'today', 'Asia/Shanghai'),
    ]);

    expect(queryCount).toBe(1);
    expect(res1).toEqual(res2);
    expect(res2).toEqual(res3);

    // 2. Sequential call within 3 seconds uses memory cache
    await payloadLogger.getStats(env, 'today', 'Asia/Shanghai');
    expect(queryCount).toBe(1);

    // 3. Cache invalidated on clearLogs
    await payloadLogger.clearLogs(env);
    await payloadLogger.getStats(env, 'today', 'Asia/Shanghai');
    expect(queryCount).toBe(2);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (`clearStatsCache` is not defined and `queryCount` is 3).

- [x] **Step 3: Implement `statsCache`, `inFlightStats`, and `clearStatsCache` in `src/services/payloadLogger.ts`**

1. Add properties to `PayloadLogger`:
   ```ts
   private statsCache = new Map<string, { timestamp: number; data: StatsResult }>();
   private inFlightStats = new Map<string, Promise<StatsResult>>();
   private static readonly STATS_CACHE_TTL_MS = 3000;

   public clearStatsCache(): void {
     this.statsCache.clear();
     this.inFlightStats.clear();
   }
   ```
2. Clear cache in `resetMemoryStore()` and `clearLogs()`.
3. In `getStats`:
   - Check cache: if `now - cached.timestamp < STATS_CACHE_TTL_MS`, return `cached.data`.
   - Check `inFlightStats`: if present, return existing `Promise<StatsResult>`.
   - Otherwise, wrap calculation in a promise, register it in `inFlightStats`, populate `statsCache`, and delete from `inFlightStats` in a `finally` block.

- [x] **Step 4: Run full verification pipeline**

Run: `npm run check`
Expected: `npm run typecheck`, `npm run format:check`, and `vitest run` all pass cleanly with 0 errors.

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "perf(stats): add in-flight deduplication and 3-second cache for getStats"
```
