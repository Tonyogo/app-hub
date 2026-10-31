# Upstream Node Quick Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable one-click upstream node enabling/disabling directly on Dashboard node cards with optimistic UI updates, atomic backend persistence in Cloudflare KV, and guardrails against disabling the last remaining active node.

**Architecture:** Add a dedicated administrative endpoint `POST /api/admin/upstream/:index/toggle` in `src/routes/adminRoutes.ts` protected by `x-admin-key`, which toggles or sets node `enabled` state in runtime configuration, resets the isolate probe cache, and persists to KV. On the frontend, integrate a switch component on each card in `UpstreamNodesOverview.tsx`, wired through `DashboardView.tsx` with optimistic state switching, background reprobing, error rollbacks, and prevention of disabling the last active node.

**Tech Stack:** TypeScript, Hono, React 18, Tailwind CSS, Cloudflare Workers KV, Vitest.

**Spec:** Bounded design approved in conversation (2026-10-31).

## Global Constraints

- Zero-Blocking Streaming & TTFB: No changes to streaming response pipelines (`AGENTS.md` Constraint 2).
- Edge Statelessness: Server configuration changes must be persisted to Cloudflare KV (`CONFIG_KV: runtime_config`) via `configManager.updateConfig` (`AGENTS.md` Constraint 1).
- Admin Authentication: All endpoints under `/api/admin/*` require `x-admin-key` validation (`AGENTS.md` Layer 1).
- TypeScript Strict Typing: Explicit return types and no `any` added to new code (`AGENTS.md` Constraint 3).
- Dual-Protocol Error Shape: Admin errors return `{ error: string }` (`AGENTS.md` Constraint 4).

## Review Focus

- Disabling the only enabled node must return `400` with `{ error: 'At least one upstream node must remain enabled' }` to prevent cluster blackout.
- Out-of-bounds or non-numeric `:index` must return `400` or `404` with `{ error: ... }`.
- Toggle endpoint without body must toggle the existing `enabled !== false` state (flip boolean); when `{ enabled: boolean }` is provided, it must set to the explicit boolean.
- Optimistic UI updates on frontend must immediately flip the switch and update opacity; upon failure, it must rollback state and alert the user.
- Toggling a node must invalidate the isolate probe cache and trigger a fresh probe so node health reflects the updated state without a manual page refresh.

---

### Task 1: Backend Atomic Node Toggle Endpoint & Integration Tests

**Files:**
- Modify: `src/routes/adminRoutes.ts`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Produces in `src/routes/adminRoutes.ts`:
  - `POST /api/admin/upstream/:index/toggle`
  - Request body (optional): `{ enabled?: boolean }`
  - Response: `{ success: true, serverIndex: number, enabled: boolean, nodes: UpstreamServerStatus[], config: RuntimeConfig }`

- [x] **Step 1: Write failing integration tests in `tests/workerRoutes.test.ts`**

Add tests covering:
1. `401 Unauthorized` without `x-admin-key`.
2. `404 Not Found` when `index` is out of bounds.
3. Successful toggle of an enabled node to disabled in a multi-node cluster.
4. `400 Bad Request` guardrail when trying to disable the last enabled node.

```ts
  it('toggles upstream node enabled status via POST /api/admin/upstream/:index/toggle', async () => {
    const multiEnv = {
      ...env,
      GEMINI_BASE_URL:
        'https://primary.example.com#name=Primary|https://secondary.example.com#name=Secondary',
    };

    // 1. Unauthenticated request rejected with 401
    const unauth = await app.request(
      'http://localhost/api/admin/upstream/0/toggle',
      { method: 'POST' },
      multiEnv
    );
    expect(unauth.status).toBe(401);

    // 2. Out-of-bounds index returns 404
    const outOfBounds = await app.request(
      'http://localhost/api/admin/upstream/99/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key', 'Content-Type': 'application/json' },
      },
      multiEnv
    );
    expect(outOfBounds.status).toBe(404);

    // 3. Successfully toggle node 0 from enabled (default) to disabled
    const toggleRes = await app.request(
      'http://localhost/api/admin/upstream/0/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      },
      multiEnv
    );
    expect(toggleRes.status).toBe(200);
    const toggleBody = (await toggleRes.json()) as {
      success: boolean;
      serverIndex: number;
      enabled: boolean;
      nodes: Array<{ index: number; enabled: boolean }>;
    };
    expect(toggleBody.success).toBe(true);
    expect(toggleBody.serverIndex).toBe(0);
    expect(toggleBody.enabled).toBe(false);
    expect(toggleBody.nodes[0].enabled).toBe(false);

    // 4. Guardrail: Attempting to disable the remaining enabled node (node 1) returns 400
    const blockLast = await app.request(
      'http://localhost/api/admin/upstream/1/toggle',
      {
        method: 'POST',
        headers: { 'x-admin-key': 'secret-admin-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      },
      multiEnv
    );
    expect(blockLast.status).toBe(400);
    const errBody = (await blockLast.json()) as { error: string };
    expect(errBody.error).toBe('At least one upstream node must remain enabled');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL (404 route not found for `/api/admin/upstream/0/toggle`).

- [x] **Step 3: Implement `POST /api/admin/upstream/:index/toggle` in `src/routes/adminRoutes.ts`**

In `src/routes/adminRoutes.ts`:
1. Parse `const serverIndex = parseInt(c.req.param('index'), 10);`
2. Validate `isNaN(serverIndex) || serverIndex < 0` -> `return c.json({ error: 'Invalid upstream server index' }, 400)`.
3. Retrieve current config `const config = await configManager.getConfig(c.env);`
4. Copy `const servers = config.upstreamServers ? [...config.upstreamServers] : [];`
5. If `serverIndex >= servers.length`, return `c.json({ error: 'Upstream server index out of range' }, 404)`.
6. Parse optional body: if JSON provides `enabled`, use `Boolean(body.enabled)`; otherwise invert `servers[serverIndex].enabled !== false`.
7. Enforce active node guardrail:
   ```ts
   const currentEnabled = servers[serverIndex].enabled !== false;
   const nextEnabled = body?.enabled !== undefined ? Boolean(body.enabled) : !currentEnabled;
   const activeCount = servers.filter((s) => s.enabled !== false).length;
   if (!nextEnabled && currentEnabled && activeCount <= 1) {
     return c.json({ error: 'At least one upstream node must remain enabled' }, 400);
   }
   ```
8. Update `servers[serverIndex] = { ...servers[serverIndex], enabled: nextEnabled };`
9. Call `const updatedConfig = await configManager.updateConfig(c.env, { upstreamServers: servers });`
10. Reset isolate probe cache: `probeCache = null;`
11. Compute `const nodes = upstreamManager.getUpstreamServerStatusList(updatedConfig.upstreamServers);`
12. Return `c.json({ success: true, serverIndex, enabled: nextEnabled, nodes, config: updatedConfig })`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: PASS.

- [x] **Step 5: Commit Task 1**

```bash
git add src/routes/adminRoutes.ts tests/workerRoutes.test.ts
git commit -m "feat(admin): add upstream node quick toggle endpoint with safety guardrails"
```

---

### Task 2: Frontend Quick Toggle in Dashboard Cards & Verification

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx`
- Modify: `ui/src/components/DashboardView.tsx`

**Interfaces:**
- `UpstreamNodesOverviewProps`:
  - Add `onToggleNode?: (serverIndex: number, enabled: boolean) => void`
  - Add `togglingIndexes?: Record<number, boolean>`

- [x] **Step 1: Add i18n translation keys in `zh.ts` and `en.ts`**

In `ui/src/i18n/locales/zh.ts`:
Under `dashboard`:
```ts
nodeEnabled: '已启用',
cannotDisableLastNode: '至少需要保留一个启用的上游节点',
nodeToggleFailed: '切换节点状态失败，请重试',
```

In `ui/src/i18n/locales/en.ts`:
Under `dashboard`:
```ts
nodeEnabled: 'Enabled',
cannotDisableLastNode: 'At least one upstream node must remain enabled',
nodeToggleFailed: 'Failed to toggle node state, please try again',
```

- [x] **Step 2: Add switch toggle and disabled styling to `UpstreamNodesOverview.tsx`**

1. Update `UpstreamNodesOverviewProps` to accept `onToggleNode` and `togglingIndexes`.
2. In the node card container (`ui/src/components/dashboard/UpstreamNodesOverview.tsx`), apply opacity/styling when `!node.enabled`:
   ```tsx
   className={`ui-card p-4 sm:p-5 rounded-2xl transition-all ${
     node.isIsolated ? 'border-rose-500/30' : isProbeDown ? 'border-amber-500/30' : ''
   } ${!node.enabled ? 'opacity-65 bg-[var(--bg-surface-sub)]/50' : ''}`}
   ```
3. In Row 1 right side, group the probe badge and the toggle switch:
   ```tsx
   <div className="flex items-center space-x-2 shrink-0">
     {/* Status Badge (Probe / Isolated / Disabled / Probing) */}
     {...existing badges...}

     {/* Quick Toggle Switch */}
     {onToggleNode && (
       <button
         type="button"
         role="switch"
         aria-checked={node.enabled}
         aria-label={
           node.enabled ? t('dashboard.nodeEnabled', '已启用') : t('dashboard.nodeDisabled', '已禁用')
         }
         disabled={togglingIndexes?.[node.serverIndex]}
         onClick={(e) => {
           e.stopPropagation();
           onToggleNode(node.serverIndex, !node.enabled);
         }}
         className="flex items-center cursor-pointer group focus:outline-none p-1 -m-1 sm:p-0 sm:m-0 disabled:opacity-50"
         title={
           node.enabled ? t('dashboard.nodeEnabled', '已启用') : t('dashboard.nodeDisabled', '已禁用')
         }
       >
         <div
           className={`w-7 h-4 rounded-full transition-colors relative ${
             node.enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
           }`}
         >
           <div
             className={`w-3 h-3 rounded-full bg-white absolute top-0.5 transition-transform ${
               node.enabled ? 'translate-x-3.5' : 'translate-x-0.5'
             }`}
           />
         </div>
       </button>
     )}
   </div>
   ```

- [x] **Step 3: Implement `handleToggleNode` in `ui/src/components/DashboardView.tsx`**

1. Define state `const [togglingIndexes, setTogglingIndexes] = useState<Record<number, boolean>>({});`
2. Implement `handleToggleNode(serverIndex: number, nextEnabled: boolean)`:
   - Check if disabling the last active node:
     ```ts
     const activeCount = upstreamServers.filter((s: any) => s.enabled !== false).length;
     const isCurrentActive = upstreamServers[serverIndex]?.enabled !== false;
     if (!nextEnabled && isCurrentActive && activeCount <= 1) {
       alert(t('dashboard.cannotDisableLastNode', '至少需要保留一个启用的上游节点'));
       return;
     }
     ```
   - Optimistic update: update `status` and `stats` local state immediately.
   - Send `fetch('/api/admin/upstream/' + serverIndex + '/toggle', { method: 'POST', headers, body: JSON.stringify({ enabled: nextEnabled }) })`.
   - On response success: update `status.config` with returned config and call `fetchProbe(true)` to refresh probe indicators.
   - On error: rollback to previous `status` and `stats`, and alert error message.
3. Pass `onToggleNode={handleToggleNode}` and `togglingIndexes={togglingIndexes}` to `<UpstreamNodesOverview />`.

- [x] **Step 4: Run full project verification & build pipeline**

Run: `npm run check && npm run build`
Expected: PASS (all TypeScript checks in worker and UI, prettier checks, Vitest 92+ tests, and Vite build succeed with zero errors).

- [x] **Step 5: Commit Task 2**

```bash
git add ui/src/components/dashboard/UpstreamNodesOverview.tsx ui/src/components/DashboardView.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "feat(ui): add quick upstream node toggle switch to dashboard cards"
```
