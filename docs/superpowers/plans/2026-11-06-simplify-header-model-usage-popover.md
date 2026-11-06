# Simplify Header Model Usage Popover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Simplify `HeaderModelUsage` popover card by removing the global "今日节点用量" summary section and the model percentage progress bar, keeping only the model request count and rendering per-model node usage with the same capsule style as `ModelPerformanceMatrix` ("上游节点对比").

**Architecture:** Update `ui/src/components/HeaderModelUsage.tsx` to remove `header-node-usage-summary`, `sharePercent`, and the progress bar, and render each model's `item.nodes` directly as `ModelPerformanceMatrix`-style `UpstreamNodeCapsule` badges (status dot + `nodeName` + `requests.toLocaleString()`, without percentages or prefix labels). Update `tests/modelHelpers.test.ts` to lock in these simplified rendering invariants.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Lucide React icons, Vitest.

**Spec:** Approved in-chat bounded design (remove global node summary section, remove model percentage/progress bar, display per-model node capsules matching `ModelPerformanceMatrix` upstream node comparison).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in `HeaderModelUsage.tsx` or tests.
- **No Global Node Summary**: `HeaderModelUsage.tsx` must NOT render `data-testid="header-node-usage-summary"` or `modelUsage.nodeSummaryTitle`.
- **No Percentages or Progress Bars**: `HeaderModelUsage.tsx` must NOT compute or render `sharePercent` or `%` in either the model row or node capsules.
- **Upstream Node Capsule Style**: Each node in `item.nodes` inside `data-testid="header-model-nodes"` must use the same capsule styling as `UpstreamNodeCapsule` in `ui/src/components/dashboard/ModelPerformanceMatrix.tsx` (`bg-emerald-500/10 text-emerald-400 border-emerald-500/25` for normal nodes, `bg-rose-500/10 text-rose-400 border-rose-500/25` for `isIsolated`, `bg-slate-500/10 text-slate-400 border-slate-500/25` for `isLegacy`) displaying status dot + `node.nodeName` + `node.requests.toLocaleString()`.

## Review Focus

1. **Removal of Global Node Summary Block**: The popover must go directly from the header bar (`今日 Top 3 模型调用`) into the Top 3 model cards without a separate `今日节点用量` box.
2. **Removal of Model Progress Bar & Share Percentage**: Each model card must only show the header row (`#1` badge + `item.model` + family badge + `{item.requests.toLocaleString()} 次`) and the node capsules row (`data-testid="header-model-nodes"`).
3. **Node Capsule Visual Consistency with `ModelPerformanceMatrix`**: Each node capsule must render the glowing status dot (`emerald` / `rose` / `slate`), `node.nodeName`, and `node.requests.toLocaleString()` without any `"节点分布:"` text label or `%` suffix.
4. **Header Trigger Inline Label Preserved**: `formatCompactModelLabel` remains used in the top bar desktop trigger button (`lg:inline-flex`), so the header button itself is unchanged.
5. **Graceful Rendering When `item.nodes` Is Empty**: If a model has no node records (`!item.nodes || item.nodes.length === 0`), only the model title and count row is rendered without an empty node row.

---

### Task 1: Simplify `HeaderModelUsage.tsx` & Update Component Invariant Tests

**Files:**
- Modify: `ui/src/components/HeaderModelUsage.tsx`
- Modify: `tests/modelHelpers.test.ts:251-275`

**Interfaces:**
- Consumes:
  - `extractTopModelsUsage`, `formatCompactModelLabel`, `detectModelFamily`, `TopModelsUsageSummary` from `ui/src/utils/modelHelpers.ts`
- Produces:
  - Simplified `HeaderModelUsage` component in `ui/src/components/HeaderModelUsage.tsx`

- [x] **Step 1: Update the component test in `tests/modelHelpers.test.ts` to assert simplified popover structure**

In `tests/modelHelpers.test.ts`, replace the test `'ui/src/components/HeaderModelUsage.tsx passes upstreamServers and renders node usage summary and per-model node counts'` with:

```typescript
  it('ui/src/components/HeaderModelUsage.tsx renders simplified model cards with upstream node capsules and without global node summary or percentages', () => {
    const headerModelUsageCode = fs.readFileSync(componentPath, 'utf-8');
    expect(headerModelUsageCode).toContain('statsData.upstreamServers');
    expect(headerModelUsageCode).toContain('data-testid="header-model-nodes"');
    expect(headerModelUsageCode).toContain('bg-emerald-500/10 text-emerald-400 border-emerald-500/25');
    expect(headerModelUsageCode).not.toContain('data-testid="header-node-usage-summary"');
    expect(headerModelUsageCode).not.toContain('sharePercent');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: FAIL (`header-node-usage-summary` and `sharePercent` are still present in `HeaderModelUsage.tsx`)

- [x] **Step 3: Update `ui/src/components/HeaderModelUsage.tsx`**

In `ui/src/components/HeaderModelUsage.tsx`:
1. Remove unused `Server` icon import from `lucide-react` and remove `nodeTotals` destructuring from `usageSummary`.
2. Remove the entire `Global Node Usage Summary` block (`data-testid="header-node-usage-summary"`).
3. In `topModels.map((item, index) => ...)`:
   - Remove `const sharePercent = ...` and remove the progress bar `<div className="space-y-0.5">...</div>`.
   - When `item.nodes && item.nodes.length > 0`, render `data-testid="header-model-nodes"` directly under the model header row with `ModelPerformanceMatrix` capsule classes:
     ```tsx
     {item.nodes && item.nodes.length > 0 && (
       <div
         data-testid="header-model-nodes"
         className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]/60"
       >
         {item.nodes.map((node) => {
           const styleClass = node.isIsolated
             ? 'bg-rose-500/10 text-rose-400 border-rose-500/25'
             : node.isLegacy
               ? 'bg-slate-500/10 text-slate-400 border-slate-500/25'
               : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25';

           const dotClass = node.isIsolated
             ? 'bg-rose-400 shadow-[0_0_5px_rgba(244,63,94,0.6)] animate-pulse'
             : node.isLegacy
               ? 'bg-slate-400'
               : 'bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.5)]';

           return (
             <div
               key={node.nodeKey}
               className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-medium flex items-center space-x-1.5 shrink-0 ${styleClass}`}
               title={`${node.nodeName}: ${node.requests.toLocaleString()}`}
             >
               <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
               <span className="truncate max-w-[110px] font-semibold text-[var(--text-primary)]">
                 {node.nodeName}
               </span>
               <span className="tabular-nums opacity-85 font-mono">
                 {node.requests.toLocaleString()}
               </span>
             </div>
           );
         })}
       </div>
     )}
     ```

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all test suites pass, zero TypeScript or Prettier errors, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/HeaderModelUsage.tsx tests/modelHelpers.test.ts
git commit -m "refactor(ui): simplify HeaderModelUsage popover with matrix-style node capsules"
```
