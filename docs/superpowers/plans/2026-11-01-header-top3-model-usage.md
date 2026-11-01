# Header Top 3 Model Usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Display today's Top 3 most-requested models in the application top header bar—showing inline abbreviated Top 3 counts on desktop (`>= 1024px`), a compact total count badge on mobile (`< 1024px`), and an interactive popover with full Top 3 model names, request counts, and share bars when clicked.

**Architecture:** Add strictly typed pure helpers `formatCompactModelLabel` and `extractTopModelsUsage` in `ui/src/utils/modelHelpers.ts`. Create `ui/src/components/HeaderModelUsage.tsx` that fetches `/api/admin/stats?range=today` on mount, on `refreshTrigger` increments, on popover open, and every 60 seconds, then renders the responsive header pill and `.ui-popover` ranking card. Mount `HeaderModelUsage` in `ui/src/App.tsx` beside `HeaderQuickTranslate` and add bilingual locale strings in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide React, Vitest.

**Spec:** Approved in-chat Option 1 Header Top 3 Model Usage design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **Long model identifiers overflowing desktop header:** `formatCompactModelLabel` must strip common vendor prefixes (`gemini-`, `claude-`) and suffixes (`-latest`, `-high`, `-preview`, `-exp`) so that 3 models fit comfortably inline on `lg:` screens.
- **Mobile narrow header width (`< 1024px`):** On screens `< 1024px`, only the compact icon + total today request count (`tabular-nums`) is shown in the pill; tapping opens the `.ui-popover` anchored cleanly within the viewport (`right-0 max-w-[calc(100vw-24px)]`).
- **Empty / malformed stats payload resilience:** `extractTopModelsUsage` must safely handle non-array `timeSeries` or zero-request days by returning `{ totalRequests: 0, topModels: [] }`.

---

### Task 1: Pure Top 3 Model Usage & Compact Label Helpers (`modelHelpers.ts` & `modelHelpers.test.ts`)

**Files:**
- Modify: `ui/src/utils/modelHelpers.ts`
- Modify: `tests/modelHelpers.test.ts`

**Interfaces:**
- Produces in `ui/src/utils/modelHelpers.ts`:
  - `export interface TopModelsUsageSummary { totalRequests: number; topModels: ModelStatItem[] }`
  - `export function formatCompactModelLabel(modelName: string): string`
  - `export function extractTopModelsUsage(timeSeries: unknown, topN?: number): TopModelsUsageSummary`

- [x] **Step 1: Add unit tests for `formatCompactModelLabel` and `extractTopModelsUsage` in `tests/modelHelpers.test.ts`**

Import `formatCompactModelLabel` and `extractTopModelsUsage` in `tests/modelHelpers.test.ts` and add a new `describe('modelHelpers - formatCompactModelLabel & extractTopModelsUsage', ...)` block:
```ts
describe('modelHelpers - formatCompactModelLabel & extractTopModelsUsage', () => {
  it('shortens verbose Gemini and Claude model IDs into compact header labels', () => {
    expect(formatCompactModelLabel('gemini-3.8-flash-high')).toBe('3.8-flash');
    expect(formatCompactModelLabel('gemini-flash-lite-latest')).toBe('flash-lite');
    expect(formatCompactModelLabel('claude-sonnet-4-5')).toBe('sonnet-4-5');
    expect(formatCompactModelLabel('claude-3-7-sonnet-latest')).toBe('3-7-sonnet');
    expect(formatCompactModelLabel('')).toBe('unknown');
  });

  it('extracts top 3 models sorted by requests descending and calculates totalRequests', () => {
    const timeSeries = [
      {
        models: {
          'gemini-3.7-flash': 30,
          'gemini-3.8-flash-high': 80,
          'gemini-3.5-flash-lite': 15,
          'gemini-4-argon-high': 50,
        },
      },
      {
        models: {
          'gemini-3.8-flash': 20,
          'gemini-4-argon': 10,
        },
      },
    ];

    const summary = extractTopModelsUsage(timeSeries, 3);
    expect(summary.totalRequests).toBe(205);
    expect(summary.topModels).toHaveLength(3);
    expect(summary.topModels.map((m) => ({ model: m.model, requests: m.requests }))).toEqual([
      { model: 'gemini-3.8-flash', requests: 100 },
      { model: 'gemini-4-argon', requests: 60 },
      { model: 'gemini-3.7-flash', requests: 30 },
    ]);
  });

  it('safely handles empty or non-array timeSeries input', () => {
    expect(extractTopModelsUsage(null)).toEqual({ totalRequests: 0, topModels: [] });
    expect(extractTopModelsUsage([])).toEqual({ totalRequests: 0, topModels: [] });
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/modelHelpers.test.ts`
Expected: FAIL (`formatCompactModelLabel is not a function`)

- [x] **Step 3: Implement `formatCompactModelLabel` and `extractTopModelsUsage` in `ui/src/utils/modelHelpers.ts`**

Implement both functions with zero `any`:
1. `formatCompactModelLabel(modelName: string): string`:
   - Trim input; if empty, return `'unknown'`.
   - Strip `-high` via `normalizeModelName(trimmed).baseModel`.
   - Strip leading `^(gemini-|claude-)` (case-insensitive) and trailing `(-latest|-preview|-exp)$` (case-insensitive).
   - If the resulting string is empty, return the baseModel; if longer than 18 chars, slice to 18 chars.
2. `extractTopModelsUsage(timeSeries: unknown, topN: number = 3): TopModelsUsageSummary`:
   - If `!Array.isArray(timeSeries)` or `timeSeries.length === 0`, return `{ totalRequests: 0, topModels: [] }`.
   - Call `aggregateModelStats(timeSeries)` and filter items with `requests > 0`.
   - Return `{ totalRequests: aggregated.totalRequests, topModels: aggregated.list.filter((item) => item.requests > 0).slice(0, Math.max(1, topN)) }`.

- [x] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/modelHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/modelHelpers.ts tests/modelHelpers.test.ts
git commit -m "$(cat <<'EOF'
feat(models): add formatCompactModelLabel and extractTopModelsUsage helpers

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: `HeaderModelUsage` Component, i18n Locales & `App.tsx` Integration (`HeaderModelUsage.tsx`, `zh.ts`, `en.ts`, `App.tsx`, `modelHelpers.test.ts`)

**Files:**
- Create: `ui/src/components/HeaderModelUsage.tsx`
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `ui/src/App.tsx`
- Modify: `tests/modelHelpers.test.ts`

**Interfaces:**
- Consumes from `ui/src/utils/modelHelpers.ts`:
  - `extractTopModelsUsage`, `formatCompactModelLabel`, `detectModelFamily`, `ModelStatItem`
- Produces in `ui/src/components/HeaderModelUsage.tsx`:
  - `export interface HeaderModelUsageProps { adminKey?: string; refreshTrigger?: number }`
  - `export const HeaderModelUsage: React.FC<HeaderModelUsageProps>`

- [x] **Step 1: Add structural assertions in `tests/modelHelpers.test.ts` for `HeaderModelUsage.tsx`, locales, and `App.tsx`**

Add a `describe('HeaderModelUsage component & App header integration invariants', ...)` block in `tests/modelHelpers.test.ts` verifying:
1. `ui/src/components/HeaderModelUsage.tsx` exists, fetches `/api/admin/stats?range=today`, uses `extractTopModelsUsage` and `formatCompactModelLabel`, and renders `data-testid="header-model-usage-trigger"` and `data-testid="header-model-usage-popover"`.
2. `ui/src/App.tsx` imports and mounts `<HeaderModelUsage` in the header bar.
3. `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts` define `modelUsage` locale keys (`todayTop3Title`, `todayShort`, `totalCalls`, `noUsageToday`).

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/modelHelpers.test.ts`
Expected: FAIL (`HeaderModelUsage.tsx` not found)

- [x] **Step 3: Add `modelUsage` locale keys in `zh.ts` and `en.ts`, create `ui/src/components/HeaderModelUsage.tsx`, and mount in `ui/src/App.tsx`**

1. In `ui/src/i18n/locales/zh.ts`, add `modelUsage` section:
   ```ts
   modelUsage: {
     todayTop3Title: '今日 Top 3 模型调用',
     todayShort: '今日',
     totalCalls: '今日总计 {count} 次',
     callsUnit: '次',
     noUsageToday: '今日暂无模型调用记录',
     refresh: '刷新统计',
   },
   ```
2. In `ui/src/i18n/locales/en.ts`, add `modelUsage` section:
   ```ts
   modelUsage: {
     todayTop3Title: "Today's Top 3 Models",
     todayShort: 'Today',
     totalCalls: '{count} total today',
     callsUnit: 'reqs',
     noUsageToday: 'No model requests recorded today',
     refresh: 'Refresh stats',
   },
   ```
3. Create `ui/src/components/HeaderModelUsage.tsx` (zero `any`):
   - Fetch `/api/admin/stats?range=today` with `x-admin-key` header (if `adminKey` is provided) on mount, when `refreshTrigger` changes, when the popover opens, and every 60 seconds via `setInterval`.
   - Parse JSON response as `unknown`, extract `timeSeries` array via type guard, and compute `{ totalRequests, topModels } = extractTopModelsUsage(timeSeries, 3)`.
   - Render trigger button (`data-testid="header-model-usage-trigger"`):
     - Icon: `BarChart3` (`w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0`).
     - Mobile/tablet (`lg:hidden`): compact total requests count badge `<span className="font-mono text-[11px] font-semibold tabular-nums">{totalRequests.toLocaleString()}</span>`.
     - Desktop (`hidden lg:inline-flex items-center gap-1.5`):
       - If `topModels.length > 0`, render each of the Top 3 items separated by `·`:
         `<span className="font-mono text-[11px] text-[var(--text-secondary)]"><strong className="text-[var(--text-primary)] font-semibold">{formatCompactModelLabel(item.model)}</strong> <span className="text-indigo-600 dark:text-indigo-400 tabular-nums">({item.requests.toLocaleString()})</span></span>`
       - If `topModels.length === 0`, render `<span>{t('modelUsage.todayShort', '今日')}: 0</span>`.
   - When `isOpen` is true, render `.ui-popover` (`data-testid="header-model-usage-popover"`, `absolute right-0 top-full mt-2 w-76 sm:w-80 max-w-[calc(100vw-24px)] ui-popover p-3 z-50`):
     - Header with `t('modelUsage.todayTop3Title', '今日 Top 3 模型调用')`, total badge, and refresh button (`RefreshCw`).
     - List of up to 3 models with rank badge (`#1`, `#2`, `#3`), full `item.model` in `font-mono`, `detectModelFamily(item.model)` badge, `item.requests.toLocaleString()` count, `item.percentage.toFixed(1)%`, and a slim progress bar.
     - Empty state when `topModels.length === 0`.
4. In `ui/src/App.tsx`:
   - Import `HeaderModelUsage` from `./components/HeaderModelUsage`.
   - Render `<HeaderModelUsage adminKey={adminKey} refreshTrigger={refreshTrigger} />` right before `<HeaderQuickTranslate adminKey={adminKey} />` in both header action branches (embeddedWeb branch and standard branch).

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/modelHelpers.ts ui/src/components/HeaderModelUsage.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/App.tsx tests/modelHelpers.test.ts docs/superpowers/plans/2026-11-01-header-top3-model-usage.md
git commit -m "$(cat <<'EOF'
feat(ui): add today Top 3 model usage indicator and popover to top header

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
