# Fix "Today" Stats Calculation to US Pacific Standard Time (PST, UTC-8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the `rangeParam === 'today'` analytics aggregation in `PayloadLogger` and frontend throughput calculation to calculate the daily cycle according to US Pacific Standard Time (PST, UTC-8), eliminating the legacy hardcoded Beijing Time 15:00 assumption.

**Architecture:** In `src/services/payloadLogger.ts`, calculate the hours elapsed since 00:00 PST (UTC-8) directly using UTC timestamp math (`const pstDate = new Date(now.getTime() - 8 * 3600 * 1000); const hoursCount = pstDate.getUTCHours() + 1;`), generating trailing hour buckets mapped to the database's configured `timeZone`. In `ui/src/utils/chartHelpers.ts` and `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`, align the `range === 'today'` elapsed hours calculation to PST (UTC-8) instead of the browser's local timezone.

**Tech Stack:** Cloudflare Workers, TypeScript, React 18, Vitest.

**Spec:** Approved in-chat design (use US Pacific Standard Time PST, UTC-8 for today's hourly bucket count and throughput time window).

## Global Constraints

- **PST (UTC-8) Definition**: The daily quota cycle reset is defined strictly by US Pacific Standard Time (UTC-8, offset `-8 * 3600 * 1000` ms from UTC).
- **Hours Range**: `hoursCount` for `today` must always be between 1 and 24 (`pstDate.getUTCHours() + 1`).
  - At 00:00 PST (08:00 UTC, 16:00 Beijing time), `hoursCount` is 1 (hour 00:00 of today).
  - At 02:30 PST (10:30 UTC, 18:30 Beijing time), `hoursCount` is 3 (hours 00:00, 01:00, 02:00 of today).
  - At 23:59 PST (07:59 UTC, 15:59 Beijing time), `hoursCount` is 24 (hours 00:00 through 23:00).
- **Storage Timezone Preservation**: Hourly bucket keys in `timeSeries` must continue to be formatted in the configured `timeZone` (e.g. `'Asia/Shanghai'`) via `this.getHourKey(d, timeZone)` so they match `rec.date` and `rec.hour` stored in D1/R2.
- **TypeScript Strictness**: Zero `any` in new functions, types, or tests.

## Review Focus

1. **Exact 00:00 PST Boundary**: When current time is 08:00:00 UTC (00:00 PST, 16:00 Beijing Time), `computeStats` must generate exactly 1 hour bucket representing 16:00 in Beijing Time.
2. **Exact 23:00 PST Boundary**: When current time is 07:00:00 UTC (23:00 PST, 15:00 Beijing Time), `computeStats` must generate 24 hour buckets starting from yesterday 16:00 Beijing Time (00:00 PST) up to today 15:00 Beijing Time (23:00 PST).
3. **Database Date Query Floor (`earliestDate`)**: When `hoursCount` spans across midnight in `timeZone` (e.g. at 14:00 Beijing time, the PST day started yesterday at 16:00 Beijing time), `earliestDate` must be yesterday's date so D1 query `WHERE date >= ?` retrieves all records from yesterday's 16:00 onward.
4. **Custom Configured `timeZone` Compatibility**: If a user configures `timeZone = 'UTC'` or `timeZone = 'America/New_York'`, `computeStats` still determines the count of hours elapsed today by PST (UTC-8), but keys the buckets using the configured `timeZone`.
5. **Frontend Throughput Time Window**: When `range === 'today'`, `formatThroughput` and `ModelPerformanceMatrix` calculate `hours` from PST elapsed hours (`Math.max(1, pstDate.getUTCHours() + pstDate.getUTCMinutes() / 60)`), never exceeding 24 hours.

---

### Task 1: Refactor `computeStats` in `src/services/payloadLogger.ts` to Use PST (UTC-8)

**Files:**
- Modify: `src/services/payloadLogger.ts:1208-1245`
- Modify: `tests/payloadLogger.test.ts`

**Interfaces:**
- Consumes:
  - `rangeParam: number | 'today'`
  - `timeZone: string`
- Produces:
  - `computeStats(env, 'today', timeZone)` where `hoursCount = new Date(now.getTime() - 8 * 3600 * 1000).getUTCHours() + 1`

- [x] **Step 1: Write the failing tests in `tests/payloadLogger.test.ts`**

Add a dedicated test suite in `tests/payloadLogger.test.ts` testing `rangeParam === 'today'` under specific mocked UTC timestamps:

```typescript
  it('computes "today" hourly buckets based on US Pacific Standard Time (PST, UTC-8)', async () => {
    const { vi } = await import('vitest');

    // Scenario A: 08:30 UTC -> 00:30 PST (16:30 Beijing time) -> 1 hour bucket
    vi.setSystemTime(new Date('2026-11-06T08:30:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats00 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats00.timeSeries).toHaveLength(1);
    expect(stats00.timeSeries[0].time).toBe('2026-11-06 16:00');

    // Scenario B: 10:15 UTC -> 02:15 PST (18:15 Beijing time) -> 3 hour buckets
    vi.setSystemTime(new Date('2026-11-06T10:15:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats02 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats02.timeSeries).toHaveLength(3);
    expect(stats02.timeSeries.map((p) => p.time)).toEqual([
      '2026-11-06 16:00',
      '2026-11-06 17:00',
      '2026-11-06 18:00',
    ]);

    // Scenario C: 07:45 UTC -> 23:45 PST (15:45 Beijing time) -> 24 hour buckets spanning across midnight
    vi.setSystemTime(new Date('2026-11-06T07:45:00.000Z'));
    payloadLogger.clearStatsCache();
    const stats23 = await payloadLogger.getStats(undefined, 'today', 'Asia/Shanghai');
    expect(stats23.timeSeries).toHaveLength(24);
    expect(stats23.timeSeries[0].time).toBe('2026-11-05 16:00');
    expect(stats23.timeSeries[23].time).toBe('2026-11-06 15:00');

    vi.useRealTimers();
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL (Scenario A or C fails due to legacy `15` logic)

- [x] **Step 3: Implement PST (UTC-8) calculation in `src/services/payloadLogger.ts`**

In `src/services/payloadLogger.ts`, replace lines 1209-1243 with:

```typescript
    if (rangeParam === 'today') {
      // US Pacific Standard Time (PST, fixed UTC-8). Gemini quota resets at 00:00 PST.
      const pstDate = new Date(now.getTime() - 8 * 3600 * 1000);
      const hoursCount = pstDate.getUTCHours() + 1; // 1 to 24 hours elapsed today in PST

      for (let i = hoursCount - 1; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 3600 * 1000);
        trailingHours.push(this.getHourKey(d, timeZone));
      }
    } else {
```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "fix(stats): calculate today hourly buckets based on US Pacific Standard Time (PST, UTC-8)"
```

---

### Task 2: Align Frontend Today Throughput Calculation with PST (UTC-8)

**Files:**
- Modify: `ui/src/utils/chartHelpers.ts:27-38`
- Modify: `ui/src/components/dashboard/ModelPerformanceMatrix.tsx:147-156`
- Modify: `tests/modelHelpers.test.ts`

**Interfaces:**
- Consumes:
  - `totalRequests: number`, `range: number | 'today'`
- Produces:
  - `formatThroughput(totalRequests, 'today')` using PST (UTC-8) elapsed hours

- [x] **Step 1: Write the failing tests in `tests/modelHelpers.test.ts`**

Import `formatThroughput` from `../ui/src/utils/chartHelpers` in `tests/modelHelpers.test.ts` and add unit test verifying PST alignment:

```typescript
describe('chartHelpers - formatThroughput', () => {
  it('calculates throughput for "today" based on PST (UTC-8) elapsed hours', async () => {
    const { formatThroughput } = await import('../ui/src/utils/chartHelpers');
    const { vi } = await import('vitest');

    // 08:30 UTC -> 00:30 PST (0.5 hours elapsed in PST, clamped to min 1 hour)
    vi.setSystemTime(new Date('2026-11-06T08:30:00.000Z'));
    expect(formatThroughput(3600, 'today')).toBe('1.00 req/s');

    // 10:00 UTC -> 02:00 PST (2 hours elapsed in PST)
    vi.setSystemTime(new Date('2026-11-06T10:00:00.000Z'));
    expect(formatThroughput(7200, 'today')).toBe('1.00 req/s');

    vi.useRealTimers();
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: FAIL (uses local `now.getHours()` instead of PST UTC-8)

- [x] **Step 3: Update `ui/src/utils/chartHelpers.ts` and `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`**

In `ui/src/utils/chartHelpers.ts`:
```typescript
export function formatThroughput(totalRequests: number, range: number | 'today'): string {
  if (!totalRequests || totalRequests <= 0) return '0.00 req/s';
  let hours = typeof range === 'number' ? range : 24;
  if (range === 'today') {
    const now = new Date();
    const pstDate = new Date(now.getTime() - 8 * 3600 * 1000);
    hours = Math.max(1, pstDate.getUTCHours() + pstDate.getUTCMinutes() / 60);
  }
  const totalSeconds = hours * 3600;
  const qps = totalRequests / totalSeconds;
  return `${qps.toFixed(2)} req/s`;
}
```

In `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`:
```typescript
  const getThroughput = (requests: number) => {
    if (!requests || requests <= 0) return '0.00 req/s';
    let hours = typeof range === 'number' ? range : 24;
    if (range === 'today') {
      const now = new Date();
      const pstDate = new Date(now.getTime() - 8 * 3600 * 1000);
      hours = Math.max(1, pstDate.getUTCHours() + pstDate.getUTCMinutes() / 60);
    }
    const qps = requests / (hours * 3600);
    return `${qps.toFixed(2)} req/s`;
  };
```

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all tests pass, typecheck passes, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/chartHelpers.ts ui/src/components/dashboard/ModelPerformanceMatrix.tsx tests/modelHelpers.test.ts
git commit -m "fix(ui): align today throughput elapsed hours calculation with PST (UTC-8)"
```
