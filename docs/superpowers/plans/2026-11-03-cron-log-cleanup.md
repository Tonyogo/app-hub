# Cron Scheduled Log Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate expired transaction log cleanup from lazy per-request execution in `saveTransaction` to a Cloudflare Workers Cron Trigger (`[triggers] crons = ["0 19 * * *"]`) via the Worker `scheduled` handler.

**Architecture:** Configure a daily Cron Trigger at `0 19 * * *` (03:00 Asia/Shanghai) in `wrangler.toml`. Remove the isolate-local `lastCleanupDate` check and `cleanupExpiredLogs` invocation from `PayloadLogger.saveTransaction()` so client requests never trigger R2/D1 retention scans on isolate cold starts. Add and export a `scheduled(controller, env, ctx)` handler in `src/index.ts` that reads `logRetentionDays` and `timeZone` from `configManager.getConfig(env)` and runs `payloadLogger.cleanupExpiredLogs` inside `ctx.waitUntil()`.

**Tech Stack:** Cloudflare Workers (`ScheduledController`, `ExecutionContext`, Cron Triggers), Hono, TypeScript, Vitest.

**Spec:** Approved in-chat bounded design (`[triggers] crons = ["0 19 * * *"]`, `scheduled` handler in `src/index.ts`, removal of lazy cleanup from `saveTransaction`).

## Global Constraints

- Zero `any` in new function signatures (`scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void>`).
- `wrangler.toml` must configure `[triggers]` with `crons = ["0 19 * * *"]` (daily at UTC 19:00 / 03:00 Asia/Shanghai).
- `PayloadLogger.saveTransaction` must not invoke `cleanupExpiredLogs`.
- `export default` in `src/index.ts` must preserve `app.request` compatibility for existing integration tests while exposing `scheduled` for the Cloudflare Workers runtime.

## Review Focus

- When `config.logRetentionDays <= 0`, `scheduled` must skip calling `payloadLogger.cleanupExpiredLogs`.
- When `cleanupExpiredLogs` or `getConfig` throws an unexpected error inside `scheduled`, the error must be caught and logged without rejecting the `waitUntil` promise unhandled.
- When `ctx?.waitUntil` is provided, `scheduled` must register the cleanup promise with `ctx.waitUntil`.

---

### Task 1: Remove Lazy Cleanup from `PayloadLogger.saveTransaction` & Add Unit Test

**Files:**
- Modify: `src/services/payloadLogger.ts:150-167,425-432`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Modifies: `PayloadLogger.saveTransaction(env: Env | undefined, params: SaveTransactionParams): Promise<void>` (removes automatic `cleanupExpiredLogs` trigger)

- [x] **Step 1: Write the failing test in `tests/payloadLogger.test.ts`**

Add a test in `tests/payloadLogger.test.ts` verifying that `saveTransaction` does not invoke `cleanupExpiredLogs` even when `retentionDays` is passed:

```typescript
  it('does not trigger cleanupExpiredLogs during saveTransaction', async () => {
    const cleanupSpy = vi.spyOn(payloadLogger, 'cleanupExpiredLogs');

    await payloadLogger.saveTransaction(undefined, {
      transactionId: 'tx-no-inline-cleanup',
      originalModel: 'claude-sonnet-4-5',
      targetModel: 'claude-sonnet-4-5',
      status: 200,
      reqPath: '/v1/messages',
      retentionDays: 7,
      timeZone: 'Asia/Shanghai',
    });

    expect(cleanupSpy).not.toHaveBeenCalled();
    cleanupSpy.mockRestore();
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL with `expected "cleanupExpiredLogs" to not be called at all, but actually been called 1 times`

- [x] **Step 3: Remove `lastCleanupDate` and inline `cleanupExpiredLogs` call in `src/services/payloadLogger.ts`**

In `src/services/payloadLogger.ts`:
1. Remove `private lastCleanupDate: string | null = null;` and `this.lastCleanupDate = null;` in `resetMemoryStore()`.
2. Remove lines 426-431 in `saveTransaction`:
```typescript
      if (params.retentionDays && params.retentionDays > 0) {
        if (this.lastCleanupDate !== dateStr) {
          this.lastCleanupDate = dateStr;
          this.cleanupExpiredLogs(env, params.retentionDays, timeZone).catch(() => {});
        }
      }
```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "refactor(logger): remove inline log cleanup from saveTransaction

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Configure `[triggers] crons` in `wrangler.toml` and Export `scheduled` Handler in `src/index.ts`

**Files:**
- Modify: `wrangler.toml:31-33`
- Modify: `src/index.ts:1-63`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes:
  - `configManager.getConfig(env?: Env): Promise<RuntimeConfig>` from `src/config/configManager.ts`
  - `payloadLogger.cleanupExpiredLogs(env: Env | undefined, retentionDays: number, timeZone?: string): Promise<number>` from `src/services/payloadLogger.ts`
- Produces:
  - `export async function scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void>` in `src/index.ts`
  - `export default Object.assign(app, { scheduled })` in `src/index.ts`

- [x] **Step 1: Write the failing tests in `tests/workerRoutes.test.ts`**

Add tests at the end of `tests/workerRoutes.test.ts`:

```typescript
  it('runs cleanupExpiredLogs via scheduled cron handler using configured retentionDays and timeZone', async () => {
    const cleanupSpy = vi.spyOn(payloadLogger, 'cleanupExpiredLogs').mockResolvedValue(5);
    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const controller = {
      scheduledTime: Date.now(),
      cron: '0 19 * * *',
      noRetry: () => {},
    } as unknown as ScheduledController;

    await app.scheduled(
      controller,
      { ...env, LOG_RETENTION_DAYS: '14', TIME_ZONE: 'UTC' },
      executionCtx
    );

    expect(waitUntilPromises).toHaveLength(1);
    await Promise.all(waitUntilPromises);

    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(cleanupSpy).toHaveBeenCalledWith(
      expect.objectContaining({ LOG_RETENTION_DAYS: '14', TIME_ZONE: 'UTC' }),
      14,
      'UTC'
    );
    cleanupSpy.mockRestore();
  });

  it('skips cleanupExpiredLogs in scheduled cron handler when logRetentionDays <= 0', async () => {
    const cleanupSpy = vi.spyOn(payloadLogger, 'cleanupExpiredLogs').mockResolvedValue(0);
    const waitUntilPromises: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const controller = {
      scheduledTime: Date.now(),
      cron: '0 19 * * *',
      noRetry: () => {},
    } as unknown as ScheduledController;

    await app.scheduled(
      controller,
      { ...env, LOG_RETENTION_DAYS: '0' },
      executionCtx
    );

    await Promise.all(waitUntilPromises);
    expect(cleanupSpy).not.toHaveBeenCalled();
    cleanupSpy.mockRestore();
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL with `app.scheduled is not a function`

- [x] **Step 3: Add `[triggers]` in `wrangler.toml` and `scheduled` handler in `src/index.ts`**

1. In `wrangler.toml`, append:
```toml
[triggers]
crons = ["0 19 * * *"]
```

2. In `src/index.ts`, import `configManager` from `./config/configManager` and `payloadLogger` from `./services/payloadLogger`, implement `scheduled`, and export `Object.assign(app, { scheduled })`:
```typescript
export async function scheduled(
  _controller: ScheduledController,
  env: Env,
  ctx: ExecutionContext
): Promise<void> {
  const task = (async () => {
    try {
      const config = await configManager.getConfig(env);
      if (config.logRetentionDays > 0) {
        await payloadLogger.cleanupExpiredLogs(env, config.logRetentionDays, config.timeZone);
      }
    } catch (err) {
      console.error('[Scheduled] error cleaning up expired logs:', err);
    }
  })();

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(task);
  } else {
    await task;
  }
}

export default Object.assign(app, { scheduled });
```

- [x] **Step 4: Run verification suite**

Run: `npm run check`
Expected: `typecheck`, `format:check`, and `vitest run` all PASS with zero errors.

- [x] **Step 5: Commit**

```bash
git add wrangler.toml src/index.ts tests/workerRoutes.test.ts
git commit -m "feat(cron): schedule daily expired log cleanup via wrangler cron trigger

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
