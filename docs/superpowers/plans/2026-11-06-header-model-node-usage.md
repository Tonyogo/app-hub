# Header Model & Node Usage Popover Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enhance the top header model usage popover card (`HeaderModelUsage`) to display both an overall per-node request count summary and a per-model upstream node request count breakdown (showing request counts only, without percentages for node items).

**Architecture:** Extend `extractTopModelsUsage` in `ui/src/utils/modelHelpers.ts` to accept `upstreamServers` from `GET /api/admin/stats?range=today`, resolve configured node names and statuses via `aggregateModelStats`, and compute a sorted `nodeTotals` array across all models alongside each top model's `nodes` breakdown. Update `ui/src/components/HeaderModelUsage.tsx` and locale dictionaries (`zh.ts` / `en.ts`) to render a global "Today's Node Usage" capsule section and per-model node request pills inside the popover card.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Lucide React icons, Vitest.

**Spec:** Approved in-chat design (Option A: Global node usage summary section + per-model node breakdown inside each model card, displaying request counts only without node percentages).

## Global Constraints

- **TypeScript Strictness**: Do not introduce `any` in new functions, interfaces, or component props; use `unknown` or explicit interfaces.
- **Node Display Format**: Both the global node summary capsules and the per-model node pills must display the node status dot, resolved `nodeName`, and request count (`requests.toLocaleString()`), and must NOT display percentage values (`%`) on node capsules.
- **Upstream Node Name Resolution**: `HeaderModelUsage` must pass `statsData.upstreamServers` into `extractTopModelsUsage(statsData.timeSeries, 3, statsData.upstreamServers)` so `node_0`, `node_1`, etc. resolve to configured upstream server names (e.g. `香港主节点`) or host-based fallbacks (`Node 1 (host)`).
- **Responsive Popover Layout**: Preserve the existing mobile/desktop positioning classes (`fixed inset-x-3 top-14` and `sm:absolute sm:right-0 sm:left-auto sm:top-full`) and existing `data-testid` attributes (`header-model-usage-trigger`, `header-model-usage-popover`).

## Review Focus

1. **Upstream Server Name Resolution**: When `/api/admin/stats?range=today` returns `upstreamServers: [{ index: 0, name: '香港主节点', url: '...' }]` and `timeSeries` contains `modelNodes.gemini-2.5-pro.node_0`, both `topModels[0].nodes[0].nodeName` and `nodeTotals[0].nodeName` must resolve to `'香港主节点'` rather than `'Node 1'`.
2. **Cross-Model Node Aggregation (`nodeTotals`)**: When multiple models send traffic to the same `node_0` and `node_1` across multiple hourly buckets, `nodeTotals` must sum `requests` per `nodeKey` across all models, exclude nodes with `requests <= 0`, and sort descending by `b.requests - a.requests`.
3. **Effort Suffix Normalization in `modelNodes`**: If `timeSeries` contains `modelNodes` keys with `-low`, `-medium`, or `-high` suffixes, `aggregateModelStats` merges them into the normalized `baseModel`'s `nodes` array without losing node request counts.
4. **Counts-Only Node Rendering (No Node Percentages)**: Neither the global node summary section (`data-testid="header-node-usage-summary"`) nor the per-model node list (`data-testid="header-model-nodes"`) should render `node.percentage` or `%` next to node counts.
5. **Empty / Missing `modelNodes` Graceful Fallback**: When `timeSeries` has model counts in `p.models` but no `p.modelNodes` entries (or `timeSeries` is empty), `nodeTotals` is `[]`, `item.nodes` is `[]`, and the popover renders cleanly without empty node sections or runtime errors.

---

### Task 1: Extend `extractTopModelsUsage` with `upstreamServers` and `nodeTotals` Aggregation

**Files:**
- Modify: `ui/src/utils/modelHelpers.ts:378-420`
- Modify: `tests/modelHelpers.test.ts:118-163`

**Interfaces:**
- Produces (in `ui/src/utils/modelHelpers.ts`):
  - `export interface TopModelsUsageSummary { totalRequests: number; topModels: ModelStatItem[]; nodeTotals: ModelNodeStatItem[]; }`
  - `export function extractTopModelsUsage(timeSeries: unknown, topN?: number, upstreamServers?: unknown[]): TopModelsUsageSummary`

- [x] **Step 1: Write the failing unit tests in `tests/modelHelpers.test.ts`**

Update the `modelHelpers - formatCompactModelLabel & extractTopModelsUsage` suite in `tests/modelHelpers.test.ts` to test `nodeTotals` aggregation across models and `upstreamServers` name resolution:

```typescript
  it('extracts top 3 models, resolves upstream node names, and aggregates nodeTotals sorted by requests descending', () => {
    const upstreamServers = [
      { index: 0, name: '香港主节点', url: 'https://hk.example.com', isIsolated: false },
      { index: 1, name: '美国备用节点', url: 'https://us.example.com', isIsolated: true },
    ];

    const timeSeries = [
      {
        models: {
          'gemini-3.8-flash-high': 80,
          'gemini-4-argon': 50,
        },
        modelNodes: {
          'gemini-3.8-flash-high': {
            node_0: { requests: 60, success: 60, error: 0, totalDuration: 6000, durationCount: 60 },
            node_1: { requests: 20, success: 19, error: 1, totalDuration: 4000, durationCount: 19 },
          },
          'gemini-4-argon': {
            node_0: { requests: 15, success: 15, error: 0, totalDuration: 3000, durationCount: 15 },
            node_1: { requests: 35, success: 35, error: 0, totalDuration: 7000, durationCount: 35 },
          },
        },
      },
    ];

    const summary = extractTopModelsUsage(timeSeries, 3, upstreamServers);
    expect(summary.totalRequests).toBe(130);
    expect(summary.topModels).toHaveLength(2);
    expect(summary.topModels[0]?.nodes?.map((n) => ({
      nodeKey: n.nodeKey,
      nodeName: n.nodeName,
      requests: n.requests,
    }))).toEqual([
      { nodeKey: 'node_0', nodeName: '香港主节点', requests: 60 },
      { nodeKey: 'node_1', nodeName: '美国备用节点', requests: 20 },
    ]);

    expect(summary.nodeTotals.map((n) => ({
      nodeKey: n.nodeKey,
      nodeName: n.nodeName,
      requests: n.requests,
      isIsolated: n.isIsolated,
    }))).toEqual([
      { nodeKey: 'node_0', nodeName: '香港主节点', requests: 75, isIsolated: false },
      { nodeKey: 'node_1', nodeName: '美国备用节点', requests: 55, isIsolated: true },
    ]);
  });

  it('safely handles empty or non-array timeSeries input', () => {
    expect(extractTopModelsUsage(null)).toEqual({
      totalRequests: 0,
      topModels: [],
      nodeTotals: [],
    });
    expect(extractTopModelsUsage([])).toEqual({
      totalRequests: 0,
      topModels: [],
      nodeTotals: [],
    });
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: FAIL (`summary.nodeTotals` is undefined)

- [x] **Step 3: Implement `nodeTotals` and `upstreamServers` support in `ui/src/utils/modelHelpers.ts`**

In `ui/src/utils/modelHelpers.ts`:
1. Add `nodeTotals: ModelNodeStatItem[]` to `TopModelsUsageSummary`.
2. Update `extractTopModelsUsage(timeSeries: unknown, topN: number = 3, upstreamServers?: unknown[]): TopModelsUsageSummary`:
   - Return `{ totalRequests: 0, topModels: [], nodeTotals: [] }` when `!Array.isArray(timeSeries) || timeSeries.length === 0`.
   - Call `const aggregated = aggregateModelStats(timeSeries as Parameters<typeof aggregateModelStats>[0], Array.isArray(upstreamServers) ? upstreamServers : undefined);`.
   - Filter each model's `nodes` to `(item.nodes || []).filter((n) => n.requests > 0)`.
   - Aggregate `nodeTotals` across all `aggregated.list` items by `node.nodeKey` (summing `requests`, `success`, `error`, computing `successRate` and `percentage` relative to total node requests), filter `n.requests > 0`, and sort descending by `b.requests - a.requests`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/modelHelpers.ts tests/modelHelpers.test.ts
git commit -m "feat(ui): aggregate per-node totals and resolve upstream names in extractTopModelsUsage"
```

---

### Task 2: Render Node Usage Summary & Per-Model Node Counts in `HeaderModelUsage.tsx`

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:838-845`
- Modify: `ui/src/i18n/locales/en.ts:861-868`
- Modify: `ui/src/components/HeaderModelUsage.tsx`
- Modify: `tests/modelHelpers.test.ts:165-200`

**Interfaces:**
- Consumes:
  - `extractTopModelsUsage(timeSeries, topN, upstreamServers)` and `TopModelsUsageSummary` from `ui/src/utils/modelHelpers.ts`
- Produces:
  - Updated `HeaderModelUsage` component in `ui/src/components/HeaderModelUsage.tsx` with:
    - `data-testid="header-node-usage-summary"` (global node usage summary section)
    - `data-testid="header-model-nodes"` (per-model node breakdown section inside each model card)

- [x] **Step 1: Write the failing component & locale tests in `tests/modelHelpers.test.ts`**

Extend the `HeaderModelUsage component & App header integration invariants` describe block in `tests/modelHelpers.test.ts`:

```typescript
  it('ui/src/components/HeaderModelUsage.tsx passes upstreamServers and renders node usage summary and per-model node counts', () => {
    const headerModelUsageCode = fs.readFileSync(componentPath, 'utf-8');
    expect(headerModelUsageCode).toContain('statsData.upstreamServers');
    expect(headerModelUsageCode).toContain('data-testid="header-node-usage-summary"');
    expect(headerModelUsageCode).toContain('data-testid="header-model-nodes"');
    expect(headerModelUsageCode).toContain('nodeTotals');
  });

  it('ui/src/i18n/locales/zh.ts and ui/src/i18n/locales/en.ts define modelUsage locale keys including node usage labels', () => {
    const zhContent = fs.readFileSync(zhPath, 'utf-8');
    const enContent = fs.readFileSync(enPath, 'utf-8');
    for (const key of [
      'todayTop3Title',
      'todayShort',
      'totalCalls',
      'noUsageToday',
      'nodeSummaryTitle',
      'modelNodesLabel',
    ]) {
      expect(zhContent).toContain(key);
      expect(enContent).toContain(key);
    }
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: FAIL (`statsData.upstreamServers` and `header-node-usage-summary` not found)

- [x] **Step 3: Add `modelUsage` locale keys in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

In `ui/src/i18n/locales/zh.ts` under `modelUsage`:
```typescript
    nodeSummaryTitle: '今日节点用量',
    modelNodesLabel: '节点分布',
```
In `ui/src/i18n/locales/en.ts` under `modelUsage`:
```typescript
    nodeSummaryTitle: "Today's Node Usage",
    modelNodesLabel: 'Nodes',
```

- [x] **Step 4: Update `ui/src/components/HeaderModelUsage.tsx` to display global node totals and per-model node counts**

In `ui/src/components/HeaderModelUsage.tsx`:
1. Update `StatsApiResponse` interface:
   ```typescript
   interface StatsApiResponse {
     timeSeries?: unknown;
     upstreamServers?: unknown[];
   }
   ```
2. Initialize `usageSummary` state with `{ totalRequests: 0, topModels: [], nodeTotals: [] }` and update `fetchTodayStats` to call:
   ```typescript
   const summary = extractTopModelsUsage(
     statsData.timeSeries,
     3,
     Array.isArray(statsData.upstreamServers) ? statsData.upstreamServers : undefined
   );
   ```
3. Widen desktop popover width from `sm:w-80` to `sm:w-96` while keeping `fixed inset-x-3 top-14 sm:absolute sm:right-0 sm:left-auto sm:top-full`.
4. Render the **Global Node Usage Summary** (`data-testid="header-node-usage-summary"`) when `nodeTotals.length > 0`:
   - Section header with `Server` icon (from `lucide-react`) and `t('modelUsage.nodeSummaryTitle', '今日节点用量')`.
   - Flex-wrap list of node badges showing status dot (`bg-rose-400` if `node.isIsolated`, `bg-slate-400` if `node.isLegacy`, else `bg-emerald-400`), `node.nodeName`, and request count (`{node.requests.toLocaleString()} {t('modelUsage.callsUnit', '次')}`) — **no percentage**.
5. Inside each model card in `topModels.map(...)`, when `item.nodes && item.nodes.length > 0`, render a **Per-Model Node Breakdown** (`data-testid="header-model-nodes"`) below the progress bar:
   - Separated by a subtle top border (`pt-1.5 border-t border-[var(--border-subtle)]/60`).
   - Flex-wrap row of compact node pills showing status dot, `node.nodeName`, and `{node.requests.toLocaleString()}` (or `{node.requests.toLocaleString()} {t('modelUsage.callsUnit', '次')}`) — **no percentage**.

- [x] **Step 5: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all test suites pass, zero TypeScript or Prettier errors, Vite build succeeds)

- [x] **Step 6: Commit**

```bash
git add ui/src/components/HeaderModelUsage.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/modelHelpers.test.ts
git commit -m "feat(ui): display global and per-model node request counts in HeaderModelUsage popover"
```
