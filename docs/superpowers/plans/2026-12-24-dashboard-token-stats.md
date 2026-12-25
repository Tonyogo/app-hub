# Dashboard Token Usage Statistics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add range-scoped token usage statistics to the Dashboard homepage across a compact 5-slot summary strip (Tier 1b), an interactive `Tokens` stacked-bar chart tab (Tier 2), and a sortable `Tokens` column in `ModelPerformanceMatrix` (Tier 4), powered by zero extra D1 queries.

**Architecture:** Extend `src/services/payloadLogger.ts` (`computeStats`) to aggregate `input_tokens`, `output_tokens`, `thoughts_tokens`, `cached_tokens`, and `total_tokens` inside the existing minute-level and hour-level `GROUP BY` SQL queries (plus `memoryStore` fallback), attaching optional token fields to `StatsResult` and `TimeSeriesPoint`. Extend `ui/src/utils/modelHelpers.ts` with `ModelTokenTotals` and `computeCacheHitRate`, then wire the new summary strip, chart tab, and sortable table column into `DashboardView.tsx` and `ModelPerformanceMatrix.tsx` reusing `formatTokenCount` and `formatCompactCount`.

**Tech Stack:** TypeScript (strict, zero new `any`), Cloudflare Workers / D1 SQLite, React 18, Tailwind CSS semantic tokens, SVG charts, Vitest, Prettier.

**Spec:** `docs/superpowers/specs/2026-12-24-dashboard-token-stats-design.md`

## Global Constraints

- Zero extra D1 queries: extend the existing minute-level and hour-level `GROUP BY` SQL queries in `payloadLogger.computeStats` with 5 `COALESCE(SUM(...), 0)` expressions; do not modify `src/routes/adminRoutes.ts`.
- Count **successful requests only (`status < 400`)**, matching existing `models` request volume and latency semantics.
- Both Gemini (`promptTokenCount`) and Anthropic (fixed in commit `7aeb12b`: `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`) store cache-inclusive `input_tokens`, so cache hit rate is uniformly `cachedTokens / inputTokens` clamped to `[0, 100]`.
- Keep all new fields on `StatsResult`, `TimeSeriesPoint`, and `ModelStatItem` optional for backward compatibility with `HeaderModelUsage` and existing mock-DB tests.
- Non-goals: no cost/pricing estimation, no `UpstreamNodesOverview` changes, no separate `/api/admin/stats/tokens` route, no changes to `ModelPerformanceMatrix` footer insights strip, no `HeaderModelUsage` changes, no retroactive DB migration.
- Zero new `any`; explicit return types on all new/modified exported functions and methods.
- Theme & layout contract compliance: no `slate-*`, no `indigo-*`, no bare `text-zinc-400`, all hue accents paired light/dark (`text-purple-700 dark:text-purple-300`, `text-cyan-700 dark:text-cyan-400`); do NOT add `bg-[var(--bg-surface-sub)]` to `DashboardView.tsx`; keep exact `<thead>` `<tr>` class, `w-1.5 h-1.5 rounded-full shrink-0 ${latencyTier.barColor}`, and `~{item.avgLatency}ms` in `ModelPerformanceMatrix.tsx`; do NOT add `font-bold tabular-nums text-[var(--accent-text)]` or `bg-[var(--bg-surface-sub)]/70` to `ModelPerformanceMatrix.tsx`.
- Final verification must pass `npm run check && npm run build`.

## Review Focus

1. **Error requests (`status >= 400`) carrying non-zero token columns in D1 or `memoryStore`** — `accumulateBucket` must exclude `isError` rows from `bucket.tokens`, `bucket.modelTokens`, and `stats.tokenUsage` so failed calls never inflate dashboard token totals — pinned in Task 1.
2. **Legacy / mock D1 responses omitting `sum_*_tokens` columns, or UI receiving stats without `tokenUsage`/`modelTokens`** — backend `toNonNegSum` converts `undefined`/`null`/`NaN`/negative to `0`, and UI safely renders `0` / `-` with zero throws or layout collapse — pinned in Task 1 & Task 2.
3. **Model with token usage (`modelTokens`) across multiple thinking tiers (`-low`, `-medium`, `-high`, `-xhigh`)** — `aggregateModelStats` merges all variants into a single `baseModel` row summing all 5 token fields, and `DashboardView` preserves consistent palette color across `Volume` and `Tokens` tabs via `allModels` index fallback — pinned in Task 2 & Task 3.
4. **Divide-by-zero and out-of-range ratios** — `computeCacheHitRate(0, 100)` returns `null`, `computeCacheHitRate(100, 150)` clamps to `100`, `computeCacheHitRate(100, -5)` returns `null`, and `avgTokensPerReq` guards `totalSuccessCount > 0` — pinned in Task 2 & Task 3.
5. **Stale `focusedModel` when changing time range** — `fetchStats` keeps `focusedModel` if the model appears in either `p.models` or `p.modelTokens` of the new series, and clears it otherwise — pinned in Task 3.

---

### File Map

| File | Responsibility |
| --- | --- |
| `src/types/index.ts` | Add `TokenUsageTotals`; extend `TimeSeriesPoint` and `StatsResult` with optional token fields. |
| `src/services/payloadLogger.ts` | Extend `computeStats` minute/hour D1 SQL queries, `memoryStore` fallback, and `accumulateBucket` with token totals and per-model token maps. |
| `ui/src/utils/modelHelpers.ts` | Add `ModelTokenTotals`, `createEmptyModelTokenTotals`, `computeCacheHitRate`; extend `ModelStatItem` and `aggregateModelStats` to merge `modelTokens` by `baseModel`. |
| `ui/src/i18n/locales/zh.ts` & `en.ts` | Add 11 `dashboard.*` token translation keys. |
| `ui/src/components/DashboardView.tsx` | Add Tier 1b 5-slot Token Summary Strip (`dashboard-token-strip`), chart `tokens` tab with stacked bars + breakdown tooltip + unified `paddingLeft = 56`, and `focusedModel` union check. |
| `ui/src/components/dashboard/ModelPerformanceMatrix.tsx` | Add sortable `tokens` column (desktop) and compact token row (mobile) with full breakdown tooltip. |
| `tests/payloadLogger.test.ts` | Verify minute/hour D1 SQL, `memoryStore` fallback, error-row exclusion, and missing `sum_*` tolerance. |
| `tests/modelHelpers.test.ts` | Verify `aggregateModelStats` thinking-tier token merging, missing `modelTokens` fallback, and `computeCacheHitRate` bounds. |
| `tests/dashboardTokenStats.test.ts` | Dedicated UI & i18n contract suite covering all 11 locale keys, `DashboardView`, `ModelPerformanceMatrix`, and theme constraints. |

---

### Task 1: `TokenUsageTotals` Types & `PayloadLogger.computeStats` Aggregation

**Files:**
- Modify: `src/types/index.ts:86-105`
- Modify: `src/services/payloadLogger.ts:1-40,2061-2465`
- Test: `tests/payloadLogger.test.ts`

**Interfaces:**
- Consumes: `TokenUsage` (`src/types/index.ts`), existing `request_logs` token columns (`input_tokens`, `output_tokens`, `thoughts_tokens`, `cached_tokens`, `total_tokens`).
- Produces (`src/types/index.ts`):
  - `export interface TokenUsageTotals { inputTokens: number; outputTokens: number; thoughtsTokens: number; cachedTokens: number; totalTokens: number; }`
  - `TimeSeriesPoint.totalTokens?: number`, `TimeSeriesPoint.tokens?: TokenUsageTotals`, `TimeSeriesPoint.modelTokens?: Record<string, TokenUsageTotals>`
  - `StatsResult.tokenUsage?: TokenUsageTotals`
- Produces (`src/services/payloadLogger.ts`):
  - `PayloadLogger.getStats` / `computeStats` emitting `tokenUsage` on `StatsResult`, plus `totalTokens`, optional `tokens`, and optional `modelTokens` on each `TimeSeriesPoint`.

- [ ] **Step 1: Write failing stats token aggregation tests in `tests/payloadLogger.test.ts`**

Add tests covering:
1. Minute-bucket D1 SQL (`range = 'today'` at `2026-11-06T10:15:20.000Z`, 10m buckets):
   - Assert SQL contains `COALESCE(SUM(input_tokens), 0) as sum_input_tokens`, `sum_output_tokens`, `sum_thoughts_tokens`, `sum_cached_tokens`, `sum_total_tokens`, and still uses a single `GROUP BY` query.
   - Include a success row (`claude-sonnet-4-5`, `sum_input_tokens: 1000, sum_output_tokens: 250, sum_thoughts_tokens: 50, sum_cached_tokens: 400, sum_total_tokens: 1300`) and an error row (`is_error: 1`, `gemini-2.5-pro`, `sum_input_tokens: 999, sum_total_tokens: 999`).
   - Assert `stats.tokenUsage` equals `{ inputTokens: 1000, outputTokens: 250, thoughtsTokens: 50, cachedTokens: 400, totalTokens: 1300 }` (error row excluded!).
   - Assert the matching bucket has `totalTokens: 1300`, `tokens: { ... }`, and `modelTokens: { 'claude-sonnet-4-5': { ... } }` (no `gemini-2.5-pro` entry).
   - Assert empty buckets emit `totalTokens: 0` and omit `tokens` / `modelTokens`.
2. Hour-bucket D1 SQL (`range = 24`):
   - Assert SQL contains the 5 `COALESCE(SUM(...), 0)` expressions.
   - Verify two success rows across models sum cleanly into `stats.tokenUsage` and `bucket.modelTokens`, and verify a legacy row omitting `sum_*_tokens` fields safely defaults to `0` without `NaN` or throwing.
3. `memoryStore` fallback (both minute-bucket `range = 6` and hour-bucket `range = 24`):
   - Save 1 success transaction with `tokenUsage: { inputTokens: 200, outputTokens: 80, thoughtsTokens: 20, cachedTokens: 50, totalTokens: 300 }` and 1 error transaction (`status: 500`) with `tokenUsage: { inputTokens: 900, outputTokens: 0, thoughtsTokens: 0, cachedTokens: 0, totalTokens: 900 }`.
   - Assert both `getStats(undefined, 6, 'Asia/Shanghai')` and `getStats(undefined, 24, 'Asia/Shanghai')` report `stats.tokenUsage` equal to `{ inputTokens: 200, outputTokens: 80, thoughtsTokens: 20, cachedTokens: 50, totalTokens: 300 }` (error row excluded).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: FAIL because `stats.tokenUsage` and SQL `sum_*_tokens` expressions do not exist yet.

- [ ] **Step 3: Add `TokenUsageTotals` to `src/types/index.ts` and extend `computeStats` in `src/services/payloadLogger.ts`**

1. In `src/types/index.ts`, export `TokenUsageTotals` and add the optional fields specified in Interfaces to `TimeSeriesPoint` and `StatsResult`.
2. In `src/services/payloadLogger.ts`:
   - Add pure module helpers: `toNonNegSum(val: unknown): number`, `createEmptyTokenTotals(): TokenUsageTotals`, `hasPositiveTokens(t: TokenUsageTotals): boolean`, `normalizeTokenTotals(raw?: Partial<TokenUsageTotals> | null): TokenUsageTotals`.
   - Extend `BucketAccumulator` with `tokens: TokenUsageTotals` and `modelTokens: Record<string, TokenUsageTotals>`.
   - Extend `accumulateBucket` with optional 8th parameter `tokenTotals?: Partial<TokenUsageTotals> | null`; only when `!isError`, add normalized fields to `bucket.tokens`, and when `modelName` is non-null and `hasPositiveTokens(normalized)`, add them into `bucket.modelTokens[modelName]`.
   - Append the 5 `COALESCE(SUM(...), 0) as sum_*_tokens` columns to BOTH the minute-bucket D1 SQL and the hour-bucket D1 SQL; pass them (and `r.tokenUsage` in both `memoryStore` branches) into `accumulateBucket`.
   - In the final `timeSeries.map(...)`, accumulate `rangeTokenTotals`, always set `totalTokens: bucket.tokens.totalTokens`, conditionally attach `tokens` (when `hasPositiveTokens(bucket.tokens)`) and `modelTokens` (when `Object.keys(bucket.modelTokens).length > 0`), and return `tokenUsage: rangeTokenTotals` on `StatsResult`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/payloadLogger.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types/index.ts src/services/payloadLogger.ts tests/payloadLogger.test.ts
git commit -m "feat(stats): aggregate token usage totals and model breakdowns in getStats"
```

---

### Task 2: Frontend `ModelTokenTotals`, `computeCacheHitRate` & `aggregateModelStats` Merging

**Files:**
- Modify: `ui/src/utils/modelHelpers.ts:85-92,282-435`
- Test: `tests/modelHelpers.test.ts`

**Interfaces:**
- Consumes: `TimeSeriesPoint.modelTokens` from `/api/admin/stats`.
- Produces (`ui/src/utils/modelHelpers.ts`):
  - `export interface ModelTokenTotals { inputTokens: number; outputTokens: number; thoughtsTokens: number; cachedTokens: number; totalTokens: number; }`
  - `ModelStatItem.tokens?: ModelTokenTotals`
  - `export function createEmptyModelTokenTotals(): ModelTokenTotals`
  - `export function computeCacheHitRate(inputTokens: number, cachedTokens: number): number | null`
  - `aggregateModelStats` populates `tokens` on every `ModelStatItem`, merging `-low` / `-medium` / `-high` / `-xhigh` suffixes into `baseModel`.

- [ ] **Step 1: Write failing unit tests in `tests/modelHelpers.test.ts`**

Add tests covering:
1. `computeCacheHitRate`:
   - `(1000, 400)` → `40`
   - `(1000, 0)` → `0`
   - `(0, 100)` → `null`
   - `(-10, 5)` → `null`
   - `(100, -5)` → `null`
   - `(100, 150)` → `100` (clamped)
   - `(Number.NaN, 10)` → `null`
2. `aggregateModelStats` merges `modelTokens` across thinking tiers (`gemini-2.5-pro-high` + `gemini-2.5-pro-low` → `gemini-2.5-pro`) summing all 5 fields (`inputTokens`, `outputTokens`, `thoughtsTokens`, `cachedTokens`, `totalTokens`).
3. `aggregateModelStats` handles legacy `timeSeries` items with no `modelTokens` (returns `createEmptyModelTokenTotals()` on each `ModelStatItem`, never `undefined` or `NaN`).
4. `aggregateModelStats` creates a model entry even if a bucket only carries `modelTokens` for a model absent from `models`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: FAIL because `computeCacheHitRate`, `createEmptyModelTokenTotals`, and `item.tokens` do not exist yet.

- [ ] **Step 3: Implement token aggregation helpers in `ui/src/utils/modelHelpers.ts`**

1. Export `ModelTokenTotals`, `createEmptyModelTokenTotals`, and `computeCacheHitRate` with explicit return types.
2. Add optional `tokens?: ModelTokenTotals;` to `ModelStatItem`.
3. In `aggregateModelStats`, initialize `tokens: createEmptyModelTokenTotals()` on each `summary[baseModel]` entry, iterate `p.modelTokens` normalizing keys with `normalizeModelName(rawModel).baseModel`, add non-negative finite integers for all 5 fields, and return `tokens: data.tokens` on each `ModelStatItem`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/modelHelpers.ts tests/modelHelpers.test.ts
git commit -m "feat(dashboard): aggregate per-model token totals and cache hit rate helper"
```

---

### Task 3: Dashboard UI (Token Summary Strip, `Tokens` Chart Tab, `ModelPerformanceMatrix` Column) & Bilingual i18n

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `ui/src/components/DashboardView.tsx`
- Modify: `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`
- Create: `tests/dashboardTokenStats.test.ts`

**Interfaces:**
- Consumes: `StatsResult.tokenUsage`, `TimeSeriesPoint.{totalTokens,tokens,modelTokens}` (Task 1); `ModelTokenTotals`, `ModelStatItem.tokens`, `computeCacheHitRate`, `createEmptyModelTokenTotals` (Task 2); `formatTokenCount` (`ui/src/utils/logPayloadHelpers.ts`); `formatCompactCount`, `getStackedBarSegments`, `computeNiceTicks`, `resolveStackedHoverMarker` (`ui/src/utils/chartHelpers.ts`).
- Produces: Complete Dashboard Token Usage UI + 11 `dashboard.*` keys in `zh.ts` and `en.ts`.

- [ ] **Step 1: Write failing UI & i18n contract tests in `tests/dashboardTokenStats.test.ts`**

Assert:
1. Both `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts` define all 11 keys under `dashboard`: `chartTokensTab`, `totalTokensLabel`, `inputTokensLabel`, `outputTokensLabel`, `thoughtsTokensLabel`, `cachedTokensLabel`, `cacheHitRateLabel`, `cacheInclusiveNote`, `avgTokensPerReqLabel`, `tokenUsageColumn`, `noTokensInPeriod`.
2. `ui/src/components/DashboardView.tsx`:
   - Contains `data-testid="dashboard-token-strip"` positioned after `data-testid="dashboard-metric-strip"` and before the Tier 2 chart (`chartViewTab`).
   - Supports `'tokens'` in `chartViewTab` state and renders `t('dashboard.chartTokensTab'`.
   - Uses `formatTokenCount`, `computeCacheHitRate`, `formatCompactCount`, `paddingLeft = 56`, `modelTokenTotalsMap`, `p.modelTokens` inside the `focusedModel` stale check, and `dashboard.noTokensInPeriod`.
   - Keeps `allModels` index fallback for consistent cross-tab model colors.
   - Contains NO `bg-[var(--bg-surface-sub)]`, NO `slate-`, NO `indigo-`, NO bare `text-zinc-400`.
3. `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`:
   - Supports `'tokens'` in `SortField` and sorts by `item.tokens?.totalTokens`.
   - Renders `t('dashboard.tokenUsageColumn'` and `formatTokenCount`.
   - Keeps exact `<thead>` `<tr>` class, `w-1.5 h-1.5 rounded-full shrink-0 ${latencyTier.barColor}`, `~{item.avgLatency}ms`, and avoids `font-bold tabular-nums text-[var(--accent-text)]` and `bg-[var(--bg-surface-sub)]/70`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/dashboardTokenStats.test.ts`
Expected: FAIL because the new i18n keys, strip, chart tab, and matrix column do not exist yet.

- [ ] **Step 3: Add bilingual i18n keys and implement UI updates**

1. Add the 11 `dashboard.*` keys verbatim from Spec Section 3.6 to `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`.
2. In `ui/src/components/DashboardView.tsx`:
   - Import `Zap` from `lucide-react`, `formatTokenCount` from `../utils/logPayloadHelpers`, and `computeCacheHitRate`, `createEmptyModelTokenTotals`, `type ModelTokenTotals` from `../utils/modelHelpers`.
   - Update local `TimeSeriesPoint` interface with optional `totalTokens`, `tokens`, `modelTokens`.
   - Update `chartViewTab` state type to `'volume' | 'latency' | 'tokens'`.
   - In `fetchStats`, update `nextModels` check to collect `normalizeModelName(m).baseModel` from both `p.models` and `p.modelTokens`.
   - Compute `tokenTotals: ModelTokenTotals` from `stats?.tokenUsage` (falling back to summing `timeSeries` or `createEmptyModelTokenTotals()`), `cacheHitRate = computeCacheHitRate(tokenTotals.inputTokens, tokenTotals.cachedTokens)`, `avgTokensPerReq = totalSuccessCount > 0 && tokenTotals.totalTokens > 0 ? Math.round(tokenTotals.totalTokens / totalSuccessCount) : null`, and share percentages guarding `tokenTotals.totalTokens > 0`.
   - Render Tier 1b `data-testid="dashboard-token-strip"` right below `dashboard-metric-strip` following Spec Section 3.3 exactly (`ui-card overflow-hidden grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5`, Slot 1 `col-span-2 sm:col-span-1`, `Zap` icon, paired `text-purple-700 dark:text-purple-300` for thinking when `> 0`, paired `text-cyan-700 dark:text-cyan-400` for cached when `> 0`, exact `toLocaleString()` `title` tooltips, always showing `0` when zero).
   - Set `paddingLeft = 56` uniformly.
   - Add `modelTokenTotalsMap`, `tokenModels`, `getModelBucketTokens(p, baseModel)`, `getStableModelColor(model, fallbackIdx)` (using `allModels.indexOf(model)` fallback to `fallbackIdx`), `tokensTickSet = computeNiceTicks(maxTokens, 4, 1000)`, `tokensLimit = tokensTickSet.max`, `getYTokens`.
   - Add 3rd tab pill `Tokens` (`Zap` icon, resets `focusedModel` to `null`), toolbar total preview (`formatTokenCount(tokenTotals.totalTokens)` with `toLocaleString()` title), legend switching between `allModels` and `tokenModels` (preserving stable color), stacked bar branch for `chartViewTab === 'tokens'`, cyan crosshair stroke (`dark: rgba(34, 211, 238, 0.65)`, `light: rgba(8, 145, 178, 0.55)`), hover marker dot via `resolveStackedHoverMarker`, and rich `tokens` hover tooltip (Total, Input, Output, optional Thinking/Cached, and per-model token breakdown with `%`).
3. In `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`:
   - Import `formatTokenCount` from `../../utils/logPayloadHelpers`.
   - Add `'tokens'` to `SortField` and sort by `(a.tokens?.totalTokens || 0) - (b.tokens?.totalTokens || 0)`.
   - Insert right-aligned sortable `Token Usage` column between `Traffic Share` and `Average Latency` (desktop table: compact total + `↑{in} ↓{out}` subline, full `toLocaleString()` tooltip, `-` when `0`; update `min-w-[820px]` if helpful for horizontal comfort).
   - Insert compact `Token Usage` row right after `Requests Summary` inside each mobile card.

- [ ] **Step 4: Run targeted tests, then full check and build**

Run: `npx vitest run tests/dashboardTokenStats.test.ts tests/themeColorSystem.test.ts tests/enterpriseUiPolish.test.ts tests/obsidianAzureUi.test.ts tests/obsidianUiPhase1.test.ts`
Expected: PASS

Run: `npm run check && npm run build`
Expected: `typecheck` passes with 0 errors, `format:check` passes (run `npm run format` first if needed, then re-run `npm run check`), all Vitest suites pass, and `npm run build` succeeds.

- [ ] **Step 5: Commit**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/components/DashboardView.tsx ui/src/components/dashboard/ModelPerformanceMatrix.tsx tests/dashboardTokenStats.test.ts
git commit -m "feat(dashboard): add token usage summary strip, chart tab, and model table column"
```
