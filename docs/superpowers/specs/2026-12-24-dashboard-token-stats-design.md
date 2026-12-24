# Dashboard Token Usage Statistics Design Specification

- **Date**: 2026-12-24
- **Status**: Draft (Ready for User Spec Review)
- **Target**: `app-hub` Stats API (`GET /api/admin/stats`) & Dashboard UI (`DashboardView`, `ModelPerformanceMatrix`)

---

## 1. Background, Intent & Scope

### 1.1 Intended Outcome

Add token usage observability to the Dashboard homepage so operators can monitor aggregate token consumption, prompt/output/thinking/cache breakdowns, cache hit rate, multi-model token trends over time, and per-model token usage across the existing time ranges (`today` PST, `6h`, `12h`, `24h`, `48h`).

### 1.2 Agreed Scope & Constraints

- **Display scope**:
  1. **Tier 1b — Compact Token Summary Strip**: Placed directly below the existing 4-column `dashboard-metric-strip` (preserving the existing 2×2 / 4-column system KPI strip unchanged). Displays 5 slots: Total Tokens, Input Tokens (cache-inclusive), Output Tokens, Thinking Tokens, and Cached Tokens (with cache hit rate percentage).
  2. **Tier 2 — Interactive Chart 3rd Tab (`Tokens`)**: Extends the chart toolbar switcher to `Volume | Latency | Tokens`, rendering a multi-model stacked bar chart reusing the existing SVG pipeline (`getStackedBarSegments`, `computeNiceTicks`, `2px` segment gap, legend hover/click focus) and a token breakdown tooltip.
  3. **Tier 4 — `ModelPerformanceMatrix` Token Usage Column**: Adds a sortable `Tokens` column on desktop (compact total + `↑in ↓out` subtext, full breakdown tooltip) and a compact token row on mobile model cards.
- **Data source & semantics**:
  - Aggregates the 5 existing nullable integer columns on D1 `request_logs` (`input_tokens`, `output_tokens`, `thoughts_tokens`, `cached_tokens`, `total_tokens`).
  - Both Gemini (`promptTokenCount`) and Anthropic (fixed in commit `7aeb12b`: `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`) store cache-inclusive `input_tokens`, so cache hit rate is uniformly `cachedTokens / inputTokens` (clamped to `0–100%` for display).
  - Counts **successful requests only (`status < 400`)**, matching the existing `models` request volume and latency semantics in `payloadLogger.computeStats`.
- **Performance & compatibility**:
  - **Zero extra D1 queries**: extends the existing minute-level and hour-level `GROUP BY` SQL queries in `payloadLogger.computeStats` with 5 `COALESCE(SUM(...), 0)` expressions.
  - All new fields on `StatsResult` and `TimeSeriesPoint` are optional and backward-compatible with `HeaderModelUsage` and existing mock-DB unit tests.
  - Zero new `any`; explicit return types on all new/modified exported functions and methods.
  - Strictly preserves existing theme & layout contract tests (`tests/themeColorSystem.test.ts`, `tests/enterpriseUiPolish.test.ts`, `tests/obsidianAzureUi.test.ts`, `tests/obsidianUiPhase1.test.ts`).

### 1.3 Non-Goals

- Cost / pricing estimation.
- Modifying `UpstreamNodesOverview` cards with token metrics.
- Adding a separate `/api/admin/stats/tokens` endpoint.
- Changing the bottom 3-column insights summary strip inside `ModelPerformanceMatrix`.
- Changing `HeaderModelUsage` popover behavior.
- Retroactively migrating pre-`7aeb12b` Anthropic historical rows in D1/R2.

---

## 2. Data Contract & Backend Aggregation

### 2.1 Type Definitions (`src/types/index.ts`)

Add `TokenUsageTotals` and optional token fields to `TimeSeriesPoint` and `StatsResult`:

```ts
export interface TokenUsageTotals {
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  cachedTokens: number;
  totalTokens: number;
}
```

- `TimeSeriesPoint`:
  - `totalTokens?: number;` (bucket sum of `total_tokens` across successful requests)
  - `tokens?: TokenUsageTotals;` (included when at least one token field in the bucket is `> 0`)
  - `modelTokens?: Record<string, TokenUsageTotals>;` (keyed by raw model name like `models`, included only for models with at least one positive token field in the bucket)
- `StatsResult`:
  - `tokenUsage?: TokenUsageTotals;` (range-wide totals across all buckets in `timeSeries`)

### 2.2 `PayloadLogger.computeStats` (`src/services/payloadLogger.ts`)

1. **Helper**:
   - `toNonNegSum(val: unknown): number` — returns `Math.max(0, Math.trunc(num))` when `Number(val)` is finite and `> 0`, else `0`.
   - `createEmptyTokenTotals(): TokenUsageTotals` — all zeros.
   - `hasPositiveTokens(t: TokenUsageTotals): boolean` — true when any of the 5 fields is `> 0`.
2. **D1 SQL queries (both `bucketMinutes < 60` and `bucketMinutes >= 60` paths)**:
   Append these 5 aggregate columns to the existing `SELECT ... GROUP BY ...` query (zero extra round trips):
   ```sql
   COALESCE(SUM(input_tokens), 0) as sum_input_tokens,
   COALESCE(SUM(output_tokens), 0) as sum_output_tokens,
   COALESCE(SUM(thoughts_tokens), 0) as sum_thoughts_tokens,
   COALESCE(SUM(cached_tokens), 0) as sum_cached_tokens,
   COALESCE(SUM(total_tokens), 0) as sum_total_tokens
   ```
3. **`memoryStore` fallback (both minute-bucket and hour-bucket paths)**:
   Pass the record's `r.tokenUsage` fields through the same `accumulateBucket` parameter so local in-memory tests and fallback runtime behave identically to D1.
4. **Accumulation rules inside `accumulateBucket`**:
   - Accept optional `tokenTotals?: Partial<TokenUsageTotals>`.
   - Accumulate token totals **only when `!isError`** (`status < 400`).
   - Add each normalized non-negative field into `bucket.tokens`.
   - When `modelName` is non-null and `hasPositiveTokens(normalized)`: add into `bucket.modelTokens[modelName]`.
5. **Output serialization**:
   - Sum `bucket.tokens` into `rangeTokenTotals` across all buckets.
   - On each `TimeSeriesPoint`:
     - Always emit `totalTokens: bucket.tokens.totalTokens`.
     - Emit `tokens: bucket.tokens` only if `hasPositiveTokens(bucket.tokens)`.
     - Emit `modelTokens: bucket.modelTokens` only if `Object.keys(bucket.modelTokens).length > 0`.
   - Always emit `tokenUsage: rangeTokenTotals` on `StatsResult` (zeroed object when no token rows exist).
   - No changes required to `src/routes/adminRoutes.ts` because it returns `{ ...stats, upstreamServers }` verbatim.

---

## 3. Frontend Helpers & UI Components

### 3.1 Model Token Aggregation (`ui/src/utils/modelHelpers.ts`)

1. Export `ModelTokenTotals`:
   ```ts
   export interface ModelTokenTotals {
     inputTokens: number;
     outputTokens: number;
     thoughtsTokens: number;
     cachedTokens: number;
     totalTokens: number;
   }
   ```
2. Extend `ModelStatItem` with optional `tokens?: ModelTokenTotals;` (always populated by `aggregateModelStats`).
3. Add `export function createEmptyModelTokenTotals(): ModelTokenTotals` and `export function computeCacheHitRate(inputTokens: number, cachedTokens: number): number | null`:
   - If `!Number.isFinite(inputTokens) || inputTokens <= 0 || !Number.isFinite(cachedTokens) || cachedTokens < 0`, return `null`.
   - Return `Math.min(100, Math.max(0, (cachedTokens / inputTokens) * 100))`.
4. Update `aggregateModelStats`:
   - Process `p.modelTokens` for each bucket in `timeSeries`: normalize `rawModel` via `normalizeModelName(rawModel).baseModel` so `-low` / `-medium` / `-high` / `-xhigh` tiers merge under one base model row, matching `requests` and `avgLatency`.
   - Initialize `tokens: createEmptyModelTokenTotals()` for every model entry so rows with no token records safely expose zeros.

### 3.2 Shared Formatting Reuse

- Reuse `formatTokenCount(value: number): string` from `ui/src/utils/logPayloadHelpers.ts` for KPI strip values, table values, mobile cards, and legend counts (`842`, `1.2k`, `45k`, `1.5M`).
- Reuse `formatCompactCount(value: number): string` from `ui/src/utils/chartHelpers.ts` for SVG Y-axis ticks in the `Tokens` chart tab.
- Set `paddingLeft = 56` uniformly in `DashboardView.tsx` so switching between `Volume`, `Latency`, and `Tokens` tabs never shifts the SVG plotting frame horizontally.

### 3.3 Tier 1b: Compact Token Summary Strip (`ui/src/components/DashboardView.tsx`)

Placed immediately below `data-testid="dashboard-metric-strip"`, marked with `data-testid="dashboard-token-strip"`:

- Container: `ui-card overflow-hidden grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 transition-opacity duration-150` with `statsRefreshing ? 'opacity-70' : 'opacity-100'`.
- Do **not** use `bg-[var(--bg-surface-sub)]` in `DashboardView.tsx` (enforced by `tests/obsidianAzureUi.test.ts:291`).
- Use hairline borders (`border-[var(--border-subtle)]`) matching the top metric strip, with `hover:bg-[var(--bg-surface-hover)] transition-colors` on each slot.
- **5 slots** (exact `toLocaleString()` in `title` attribute on each value, compact `formatTokenCount` displayed as primary value in `text-lg sm:text-xl font-semibold tracking-tight tabular-nums`):
  1. **Total Tokens** (`col-span-2 sm:col-span-1`, `Zap` icon in `text-[var(--text-muted)]`):
     - Subtext: when `totalSuccessCount > 0 && tokenTotals.totalTokens > 0`, `{avgLabel}: {formatTokenCount(Math.round(tokenTotals.totalTokens / totalSuccessCount))}/{reqShort}`; else `-`.
  2. **Input Tokens**:
     - Subtext: when `totalTokens > 0`, `{inputShare}%` (appending `· {cacheInclusiveNote}` when `cachedTokens > 0`); else `-`.
  3. **Output Tokens**:
     - Subtext: share of `totalTokens` (e.g., `24.5%`, or `-` when `totalTokens === 0`).
  4. **Thinking Tokens** (value accent `text-purple-700 dark:text-purple-300` when `> 0`, neutral when `0`):
     - Subtext: share of `totalTokens` (or `-` when `thoughtsTokens === 0`).
  5. **Cached Tokens** (value accent `text-cyan-700 dark:text-cyan-400` when `> 0`, neutral when `0`):
     - Subtext: when `cacheHitRate !== null`, `{hitRateLabel}: {cacheHitRate.toFixed(1)}%`; else `-`.
- When all token totals are `0`, the strip remains visible displaying `0` (no layout jump, no hiding).

### 3.4 Tier 2: Chart `Tokens` Tab (`ui/src/components/DashboardView.tsx`)

- Extend state type: `useState<'volume' | 'latency' | 'tokens'>('volume')`.
- Add 3rd tab pill after `Latency` (`Zap` icon + `t('dashboard.chartTokensTab', 'Token 用量')`); reset `focusedModel` to `null` when switching from `latency` to `tokens` or `volume`.
- Toolbar metric preview under `tokens`: `t('dashboard.totalTokensLabel', '区间总 Token'):` + `formatTokenCount(tokenTotals.totalTokens)` (`title={tokenTotals.totalTokens.toLocaleString()}`) + existing bucket granularity badge.
- Model series & legend under `tokens`:
  - Compute `modelTokenTotalsMap: Record<string, number>` summing `p.modelTokens[rawModel].totalTokens` grouped by `normalizeModelName(rawModel).baseModel`.
  - Compute `tokenModels = Object.keys(modelTokenTotalsMap).filter((m) => modelTokenTotalsMap[m] > 0).sort((a, b) => (modelTokenTotalsMap[b] || 0) - (modelTokenTotalsMap[a] || 0) || a.localeCompare(b))`.
  - For `volume` / `latency`, render legend from `allModels` with `modelTotalsMap`. For `tokens`, render legend from `tokenModels` with `formatTokenCount(modelTokenTotalsMap[model])`.
  - Compute each model's palette index from `allModels.indexOf(model)` (falling back to its index in `tokenModels` when absent from `allModels`) so a model keeps the same color across `Volume`, `Latency`, and `Tokens` tabs.
- Stacked bar rendering:
  - Reuse `getStackedBarSegments` with `getModelBucketTokens(p, baseModel)` and `tokensLimit = computeNiceTicks(maxTokens, 4, 1000).max`.
  - Fallback single bar when `tokenModels.length === 0 && (p.totalTokens ?? 0) > 0` using `url(#volumeBarGrad)` / `url(#volumeBarHoverGrad)`.
  - Crosshair stroke in `tokens` mode: `resolvedTheme === 'dark' ? 'rgba(34, 211, 238, 0.65)' : 'rgba(8, 145, 178, 0.55)'` (distinct cyan tint, theme-compliant).
  - Hover marker dot reuses `resolveStackedHoverMarker`.
- Tooltip in `tokens` mode:
  - Header: bucket interval label + `{formatTokenCount(bucketTotalTokens)} tok`.
  - If `bucketTotalTokens === 0`: shows `t('dashboard.noTokensInPeriod', '该时段无 Token 记录')`.
  - Else: exact `toLocaleString()` rows for `Total`, `Input`, `Output`, plus `Thinking` (only when `> 0`, paired `purple`) and `Cached` (only when `> 0`, paired `cyan`), followed by per-model token breakdown (compact count + `%` of bucket total tokens).

### 3.5 Tier 4: `ModelPerformanceMatrix` (`ui/src/components/dashboard/ModelPerformanceMatrix.tsx`)

- Extend `SortField` with `'tokens'`.
- In desktop table header (keep exact existing `<tr>` class required by `tests/obsidianUiPhase1.test.ts:174-176`), insert a sortable **Token Usage** column between `Traffic Share` and `Average Latency`:
  - Right-aligned header + cell (`text-right`).
  - Sort comparator: `(a.tokens?.totalTokens || 0) - (b.tokens?.totalTokens || 0)`.
  - Cell content when `(item.tokens?.totalTokens || 0) > 0`:
    - Primary: `font-mono text-xs font-medium text-[var(--text-primary)] tabular-nums` showing `formatTokenCount(item.tokens.totalTokens)`.
    - Secondary line: `text-[10px] font-mono text-[var(--text-muted)] tabular-nums` showing `↑{formatTokenCount(input)} ↓{formatTokenCount(output)}`.
    - `title`: exact breakdown (`Input / Output / Thinking / Cached / Total`).
  - Cell content when `0`: muted `-`.
- Note: Do NOT add `font-bold tabular-nums text-[var(--accent-text)]` or `bg-[var(--bg-surface-sub)]/70` (enforced by `tests/enterpriseUiPolish.test.ts:182-184`), and keep `w-1.5 h-1.5 rounded-full shrink-0 ${latencyTier.barColor}` and `~{item.avgLatency}ms` unchanged.
- In mobile model card: insert a compact row right after `Requests Summary` showing `t('dashboard.tokenUsageColumn', 'Token 用量')` and `{formatTokenCount(total)} (↑{formatTokenCount(in)} ↓{formatTokenCount(out)})` (or `-` when `0`).

### 3.6 Bilingual i18n Keys (`ui/src/i18n/locales/zh.ts` & `en.ts`)

Add under `dashboard`:

| Key | `zh.ts` | `en.ts` |
| --- | --- | --- |
| `chartTokensTab` | `'Token 用量'` | `'Tokens'` |
| `totalTokensLabel` | `'区间总 Token'` | `'Total Tokens'` |
| `inputTokensLabel` | `'输入 Token'` | `'Input Tokens'` |
| `outputTokensLabel` | `'输出 Token'` | `'Output Tokens'` |
| `thoughtsTokensLabel` | `'思考 Token'` | `'Thinking Tokens'` |
| `cachedTokensLabel` | `'缓存命中'` | `'Cached Tokens'` |
| `cacheHitRateLabel` | `'命中率'` | `'Hit Rate'` |
| `cacheInclusiveNote` | `'含缓存'` | `'incl. cache'` |
| `avgTokensPerReqLabel` | `'均/请求'` | `'avg/req'` |
| `tokenUsageColumn` | `'Token 用量'` | `'Tokens'` |
| `noTokensInPeriod` | `'该时段无 Token 记录'` | `'No token records in this period'` |

---

## 4. Error Handling & Edge Cases

- **Legacy / mock stats responses omitting `tokenUsage` / `tokens` / `modelTokens`**: UI treats missing fields as `0`, never throws, and renders cleanly.
- **Historical rows with `NULL` token columns**: SQL `COALESCE(SUM(...), 0)` safely aggregates only non-null rows; successful requests without token data still count in `totalLogs` / `models` while contributing `0` to token sums.
- **Error requests (`status >= 400`)**: Excluded from token totals and per-model token series, matching existing `models` volume and latency semantics.
- **Divide-by-zero protection**: `avgTokensPerReq` guards `totalSuccessCount > 0`; `cacheHitRate` guards `inputTokens > 0` and clamps result to `[0, 100]`; share percentages guard `totalTokens > 0`.
- **Anthropic + Gemini mixed traffic in one model bucket**: Both protocols now store cache-inclusive `input_tokens`, so summing across providers yields consistent `inputTokens`, `cachedTokens`, and `cacheHitRate`.
- **Color consistency across chart tabs**: Colors derive from the union/request-volume `allModels` order so switching between `Volume`, `Latency`, and `Tokens` never reassigns hues for the same model.
- **`focusedModel` stale check**: On `fetchStats`, keep `focusedModel` if it appears in either `p.models` or `p.modelTokens` of the new series.
- **Theme compliance**: No `slate-*`, no `indigo-*`, no bare `text-zinc-400`, all hue accents use light/dark pairs (`text-purple-700 dark:text-purple-300`, `text-cyan-700 dark:text-cyan-400`).

---

## 5. Testing & Verification Plan

1. **Backend stats aggregation (`tests/payloadLogger.test.ts`)**:
   - Minute-bucket D1 SQL (`range = 6` or `today` early in day) contains the 5 `COALESCE(SUM(...), 0)` expressions and populates `stats.tokenUsage`, `bucket.totalTokens`, `bucket.tokens`, and `bucket.modelTokens` while excluding error rows (`is_error = 1`).
   - Hour-bucket D1 SQL (`range = 24`) aggregates token totals and per-model tokens correctly, and handles legacy rows missing the new `sum_*` columns safely (defaults to `0`).
   - `memoryStore` fallback aggregates `r.tokenUsage` into both minute-bucket (`range = 6`) and hour-bucket (`range = 24`) paths and excludes `status >= 400`.
2. **Frontend model aggregation helpers (`tests/modelHelpers.test.ts`)**:
   - `aggregateModelStats` merges `-low` / `-medium` / `-high` / `-xhigh` variants into a single `baseModel` with summed `tokens`.
   - Safely returns zeroed `tokens` when `modelTokens` is omitted.
   - `computeCacheHitRate` handles normal ratios, `0` input, negative input, and clamping `> 100%`.
3. **Dashboard UI & i18n contract tests (`tests/dashboardTokenStats.test.ts`)**:
   - `zh.ts` and `en.ts` define all 11 new `dashboard.*` i18n keys.
   - `DashboardView.tsx` includes `data-testid="dashboard-token-strip"`, `chartViewTab` `'tokens'` branch, `formatTokenCount`, `computeCacheHitRate`, and does not introduce `bg-[var(--bg-surface-sub)]`.
   - `ModelPerformanceMatrix.tsx` includes `'tokens'` sort field, `dashboard.tokenUsageColumn`, and `formatTokenCount`.
   - Existing `tests/themeColorSystem.test.ts`, `tests/enterpriseUiPolish.test.ts`, `tests/obsidianAzureUi.test.ts`, and `tests/obsidianUiPhase1.test.ts` continue to pass unchanged.
4. **Full verification**:
   - `npm run check && npm run build`.
