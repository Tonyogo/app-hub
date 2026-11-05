# Upstream Status & Key Pool Count Display Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify the sidebar/header system status with the dashboard probe status, display upstream nodes returning HTTP 404 on `/health` with a yellow (amber) indicator while treating them as reachable in overall system status, and fix the upstream node key pool count display to reflect actual configured keys (`apiKeysCount`).

**Architecture:** Update `GET /api/admin/probe` in `src/routes/adminRoutes.ts` to mark HTTP 404 responses on `/health` as `healthy: true` (retaining `status: 404`), so reachable nodes without a `/health` endpoint do not degrade overall system health. In `ui/src/utils/upstreamNodeHelpers.ts`, read `apiKeysCount` with a `0` fallback instead of `1` and add `resolveProbeNodeVisualState` to distinguish `no_health_endpoint` (404, amber) from `healthy` (2xx, emerald) and `down` (error, rose). In `ui/src/App.tsx` and `ui/src/components/DashboardView.tsx`, synchronize `UpstreamProbeSummary` so the sidebar bottom-left and header status badges match the dashboard's system status card.

**Tech Stack:** Hono (Cloudflare Workers), React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat design (Option A).

## Global Constraints

- **No `any` in New Code**: All new helper functions, props, and state must use explicit TypeScript types.
- **Backward Compatibility**: Existing `/api/admin/probe` response fields (`total`, `healthyCount`, `degraded`, `summaryStatus`, `timestamp`, `nodes`) remain intact.
- **Edge Statelessness**: Do not introduce new persistent state in Worker memory beyond the existing 5s `probeCache`.

## Review Focus

1. **All-404 Upstream Cluster**: When all enabled upstream nodes return HTTP 404 on `/health` (e.g., official Google Gemini API), `/api/admin/probe` must return `summaryStatus: 'healthy'` and `healthyCount === total`, while each 404 node retains `status: 404` so the node card renders an amber badge instead of a red error badge.
2. **Mixed 404 + 500 Upstream Cluster**: When node 0 returns 404 and node 1 returns 500, `healthyCount` must be `1`, `total` must be `2`, and `summaryStatus` must be `'degraded'`.
3. **Zero Configured API Keys (`apiKeysCount: 0`)**: When a node has no dedicated `apiKeys` configured (client key pass-through), `calculateUpstreamNodeSummary` must return `keyCount: 0` instead of falling back to `1`.
4. **Status Synchronization Across Views**: When a user toggles a node or clicks Re-probe in `DashboardView`, `App.tsx` must immediately receive the updated `UpstreamProbeSummary` so the sidebar bottom-left status and top header status badge stay in lockstep with Card 1.
5. **Isolated Node Priority Over 404 Probe**: If a node is circuit-breaker isolated (`node.isIsolated === true`), `resolveProbeNodeVisualState` must return `'isolated'` (rose) even if its `/health` probe returned 200 or 404.

---

### Task 1: Treat HTTP 404 on `/health` as Reachable in `/api/admin/probe`

**Files:**
- Modify: `src/routes/adminRoutes.ts:132-163`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `UpstreamProbeNodeResult`, `UpstreamProbeSummary` from `src/types/index.ts`
- Produces: Updated `GET /api/admin/probe` behavior where `res.status === 404` yields `{ healthy: true, status: 404, latencyMs, error: '404 Not Found' }`

- [x] **Step 1: Write the failing test in `tests/workerRoutes.test.ts`**

Add a test in `tests/workerRoutes.test.ts` right after `'probes upstream /health on GET /api/admin/probe and handles healthy, error, and timeout'`:

```typescript
  it('treats 404 on GET /api/admin/probe as reachable (healthy: true, status: 404) while degrading on 500', async () => {
    const dualEnv = {
      ...env,
      GEMINI_BASE_URL:
        'https://official.example.com#name=Official,https://proxy.example.com#name=Proxy',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response('Not Found', { status: 404 });
    });

    const probe404Res = await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      dualEnv
    );
    expect(probe404Res.status).toBe(200);
    const body404 = (await probe404Res.json()) as any;
    expect(body404.summaryStatus).toBe('healthy');
    expect(body404.healthyCount).toBe(2);
    expect(body404.total).toBe(2);
    expect(body404.nodes[0].healthy).toBe(true);
    expect(body404.nodes[0].status).toBe(404);
    expect(body404.nodes[0].error).toBe('404 Not Found');

    // Mixed: node 0 returns 404 (reachable), node 1 returns 500 (unhealthy) -> degraded
    fetchSpy.mockImplementation(async (input) => {
      if (String(input).includes('official.example.com')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response('Internal Error', { status: 500 });
    });

    const mixedRes = await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      dualEnv
    );
    const mixedBody = (await mixedRes.json()) as any;
    expect(mixedBody.summaryStatus).toBe('degraded');
    expect(mixedBody.healthyCount).toBe(1);
    expect(mixedBody.total).toBe(2);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (`expected 'down' to be 'healthy'`)

- [x] **Step 3: Update `src/routes/adminRoutes.ts` to mark `res.status === 404` as `healthy: true`**

In `src/routes/adminRoutes.ts`, inside `adminRoutes.get('/probe', ...)`:
When `res.status === 404`, return `{ serverIndex, name, url: baseUrl, probeUrl, healthy: true, status: res.status, latencyMs, error: '404 Not Found' }`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/routes/adminRoutes.ts tests/workerRoutes.test.ts
git commit -m "fix(probe): treat 404 on upstream /health as reachable node"
```

---

### Task 2: Fix Key Pool Count Calculation & Add Node Probe Visual State Helper

**Files:**
- Modify: `ui/src/utils/upstreamNodeHelpers.ts:19-31,196-297`
- Test: `tests/upstreamNodeHelpers.test.ts`

**Interfaces:**
- Consumes: `UpstreamServerInput`
- Produces:
  - `UpstreamServerInput.apiKeysCount?: number`
  - `ProbeNodeVisualState = 'isolated' | 'disabled' | 'probing' | 'healthy' | 'no_health_endpoint' | 'down'`
  - `resolveProbeNodeVisualState(node: { enabled: boolean; isIsolated: boolean }, probe?: { healthy: boolean; status?: number; error?: string }, probing?: boolean): ProbeNodeVisualState`

- [x] **Step 1: Write the failing tests in `tests/upstreamNodeHelpers.test.ts`**

Add tests to `tests/upstreamNodeHelpers.test.ts`:

```typescript
  it('calculateUpstreamNodeSummary resolves keyCount from apiKeysCount, keyCount, or apiKeys and defaults to 0', () => {
    const summary = calculateUpstreamNodeSummary([
      { url: 'https://node0.example.com', apiKeysCount: 0 },
      { url: 'https://node1.example.com', apiKeysCount: 4 },
      { url: 'https://node2.example.com', keyCount: 3 },
      { url: 'https://node3.example.com', apiKeys: ['k1', 'k2'] },
      { url: 'https://node4.example.com' },
    ]);
    expect(summary[0]?.keyCount).toBe(0);
    expect(summary[1]?.keyCount).toBe(4);
    expect(summary[2]?.keyCount).toBe(3);
    expect(summary[3]?.keyCount).toBe(2);
    expect(summary[4]?.keyCount).toBe(0);
  });

  it('resolveProbeNodeVisualState classifies 404 as no_health_endpoint and respects isolated/disabled precedence', () => {
    expect(
      resolveProbeNodeVisualState(
        { enabled: true, isIsolated: true },
        { healthy: true, status: 404 },
        false
      )
    ).toBe('isolated');
    expect(
      resolveProbeNodeVisualState(
        { enabled: false, isIsolated: false },
        { healthy: false, error: 'Disabled' },
        false
      )
    ).toBe('disabled');
    expect(
      resolveProbeNodeVisualState({ enabled: true, isIsolated: false }, undefined, true)
    ).toBe('probing');
    expect(
      resolveProbeNodeVisualState(
        { enabled: true, isIsolated: false },
        { healthy: true, status: 404, error: '404 Not Found' },
        false
      )
    ).toBe('no_health_endpoint');
    expect(
      resolveProbeNodeVisualState(
        { enabled: true, isIsolated: false },
        { healthy: true, status: 200 },
        false
      )
    ).toBe('healthy');
    expect(
      resolveProbeNodeVisualState(
        { enabled: true, isIsolated: false },
        { healthy: false, status: 500, error: 'Server Error (500)' },
        false
      )
    ).toBe('down');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: FAIL (`resolveProbeNodeVisualState is not a function` and `summary[0]?.keyCount` is `1` instead of `0`)

- [x] **Step 3: Implement `apiKeysCount` support and `resolveProbeNodeVisualState` in `ui/src/utils/upstreamNodeHelpers.ts`**

1. Add `apiKeysCount?: number;` to `UpstreamServerInput`.
2. In `calculateUpstreamNodeSummary`, compute `keyCount`:
   ```typescript
   const keyCount =
     typeof server.apiKeysCount === 'number' && server.apiKeysCount >= 0
       ? server.apiKeysCount
       : typeof server.keyCount === 'number' && server.keyCount >= 0
         ? server.keyCount
         : Array.isArray(server.apiKeys)
           ? server.apiKeys.length
           : 0;
   ```
3. Export `ProbeNodeVisualState` and `resolveProbeNodeVisualState`:
   ```typescript
   export type ProbeNodeVisualState =
     | 'isolated'
     | 'disabled'
     | 'probing'
     | 'healthy'
     | 'no_health_endpoint'
     | 'down';

   export function resolveProbeNodeVisualState(
     node: { enabled: boolean; isIsolated: boolean },
     probe?: { healthy: boolean; status?: number; error?: string },
     probing?: boolean
   ): ProbeNodeVisualState {
     if (node.isIsolated) return 'isolated';
     if (!node.enabled) return 'disabled';
     if (probing) return 'probing';
     if (probe?.status === 404) return 'no_health_endpoint';
     if (probe && !probe.healthy) return 'down';
     return 'healthy';
   }
   ```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/upstreamNodeHelpers.ts tests/upstreamNodeHelpers.test.ts
git commit -m "fix(ui): resolve apiKeysCount accurately and classify 404 probe state"
```

---

### Task 3: Render Amber 404 Node Badge & Sync Sidebar/Header Status with Dashboard

**Files:**
- Modify: `ui/src/i18n/locales/en.ts:154-260`
- Modify: `ui/src/i18n/locales/zh.ts:153-258`
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx:115-275`
- Modify: `ui/src/components/DashboardView.tsx:25-60`
- Modify: `ui/src/App.tsx:110-145,385-445,730-752,1170-1180,1329-1338`

**Interfaces:**
- Consumes: `resolveProbeNodeVisualState` from `ui/src/utils/upstreamNodeHelpers.ts`, `UpstreamProbeSummary` from `ui/src/components/dashboard/UpstreamNodesOverview.tsx`
- Produces: Synchronized system status in `App.tsx` (sidebar bottom-left & top header) and amber 404 badge + accurate key count in `UpstreamNodesOverview.tsx`

- [x] **Step 1: Add i18n keys in `ui/src/i18n/locales/en.ts` and `ui/src/i18n/locales/zh.ts`**

In `ui/src/i18n/locales/en.ts` under `dashboard`:
```typescript
    probeNoHealthEndpoint: 'No /health (404)',
    probeNoHealthTooltip:
      'Node is reachable; /health endpoint not implemented (404), normal API calls are unaffected',
```

In `ui/src/i18n/locales/zh.ts` under `dashboard`:
```typescript
    probeNoHealthEndpoint: '未实现 /health (404)',
    probeNoHealthTooltip: '节点网络可达，仅未实现 /health 探测接口，不影响正常调用',
```

- [x] **Step 2: Update `ui/src/components/dashboard/UpstreamNodesOverview.tsx` for amber 404 badge and `0` key fallback**

1. Import `resolveProbeNodeVisualState` from `../../utils/upstreamNodeHelpers`.
2. Compute `const visualState = resolveProbeNodeVisualState(node, probe, probing);`.
3. Update card border class:
   ```tsx
   node.isIsolated || visualState === 'down'
     ? 'border-rose-500/30'
     : visualState === 'no_health_endpoint'
       ? 'border-amber-500/30'
       : ''
   ```
4. When `visualState === 'no_health_endpoint'`, render an amber button pill:
   ```tsx
   ) : visualState === 'no_health_endpoint' && probe ? (
     <button
       type="button"
       onClick={onReprobe}
       disabled={probing}
       className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 shrink-0 hover:bg-amber-500/20 active:scale-95 transition-all cursor-pointer group"
       title={`探测目标: ${probe.probeUrl}\n状态: 404\n说明: ${t('dashboard.probeNoHealthTooltip', '节点网络可达，仅未实现 /health 探测接口，不影响正常调用')}\nRTT: ${probe.latencyMs ?? 0}ms\n${t('dashboard.clickToReprobe', '点击重新检测')}`}
     >
       <ShieldAlert className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
       <span>{t('dashboard.probeNoHealthEndpoint', '未实现 /health (404)')}</span>
       {probe.latencyMs !== undefined && (
         <span className="text-[10px] font-mono opacity-80">
           ({probe.latencyMs}ms)
         </span>
       )}
     </button>
   ```
5. Update key count fallback in bottom row from `String(node.keyCount ?? 1)` to `String(node.keyCount ?? 0)`.

- [x] **Step 3: Sync probe summary between `DashboardView.tsx` and `App.tsx`**

1. In `ui/src/components/DashboardView.tsx`, add optional prop `onProbeDataChange?: (data: UpstreamProbeSummary) => void` and call `onProbeDataChange?.(data)` whenever `/api/admin/probe` resolves.
2. In `ui/src/App.tsx`:
   - Add state `const [probeSummary, setProbeSummary] = useState<UpstreamProbeSummary | null>(null);`.
   - Fetch `/api/admin/probe` in `verifyAuth` (after auth succeeds) and in `handleRefresh` (with `?force=1`), updating `setProbeSummary`.
   - Pass `onProbeDataChange={setProbeSummary}` to `<DashboardView />`.
   - Compute unified `systemStatusUI` in `App.tsx` from `probeSummary?.summaryStatus`:
     - `'degraded'`: dot/ping `bg-amber-400`, text `text-amber-500 dark:text-amber-400`, badge `bg-amber-500/10 border-amber-500/20 text-amber-500 dark:text-amber-400`, label `t('dashboard.degraded', '部分降级')`
     - `'down'`: dot/ping `bg-rose-400`, text `text-rose-500 dark:text-rose-400`, badge `bg-rose-500/10 border-rose-500/20 text-rose-500 dark:text-rose-400`, label `t('dashboard.unhealthy', '服务异常')`
     - `'no_nodes'`: dot/ping `bg-slate-400`, text `text-slate-500 dark:text-slate-400`, badge `bg-slate-500/10 border-slate-500/20 text-slate-500 dark:text-slate-400`, label `t('dashboard.probeNoNodes', '无活跃节点')`
     - `'healthy'` or default: dot/ping `bg-emerald-400`, text `text-emerald-500 dark:text-emerald-400`, badge `bg-emerald-500/10 border-emerald-500/20 text-emerald-500 dark:text-emerald-400`, label `t('dashboard.online', '在线')`
   - Render `systemStatusUI` in both the sidebar bottom-left status indicator and the top header status badge.

- [x] **Step 4: Run full check and build (`npm run check && npm run build`)**

Run: `npm run check && npm run build`
Expected: PASS (Typecheck, Prettier, Vitest, and Vite UI build all succeed)

- [x] **Step 5: Commit**

```bash
git add ui/src/i18n/locales/en.ts ui/src/i18n/locales/zh.ts ui/src/components/dashboard/UpstreamNodesOverview.tsx ui/src/components/DashboardView.tsx ui/src/App.tsx docs/superpowers/plans/2026-11-05-upstream-status-and-keys-display.md
git commit -m "feat(ui): sync sidebar status with probe state and show amber badge for 404 nodes"
```
