# Unified 4-Tier LLM Latency Classification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the legacy web-API latency thresholds (`< 1s` / `< 3s` / `>= 3s`) across both the Dashboard homepage and the Request Logs view with a unified 4-tier LLM latency standard (`< 5s` / `5s–15s` / `15s–30s` / `>= 30s`) and non-alarmist normal-tier styling.

**Architecture:** Extract a pure, zero-dependency latency classification helper (`ui/src/utils/latencyHelpers.ts`) as the single source of truth for threshold constants, tier classification, badge classes, dot colors, and text color classes. Update `DashboardView`, `ModelPerformanceMatrix`, `logPayloadHelpers`, `LogsView`, and both i18n locale dictionaries (`zh.ts` / `en.ts`) to consume this helper while preserving existing theme and UI structural test contracts.

**Tech Stack:** React 18, TypeScript (strict, zero `any`), Tailwind CSS (`ui-badge-*` semantic tokens), Vitest (Node test environment), Prettier.

**Spec:** Approved Bounded Design in conversation (`< 5s` fast / `5s–15s` normal / `15s–30s` medium / `>= 30s` slow, applied uniformly to Dashboard homepage and Logs view).

## Global Constraints

- Four-tier LLM latency thresholds (inclusive lower bound, exclusive upper bound):
  - `fast`: `0 <= ms < 5000`
  - `normal`: `5000 <= ms < 15000`
  - `medium`: `15000 <= ms < 30000`
  - `slow`: `ms >= 30000`
  - `none`: `null`, `undefined`, `NaN`, non-finite, or `< 0`
- Zero `any` in new or modified TypeScript code; explicit return types on all exported helper functions.
- Theme contract compliance (`tests/themeColorSystem.test.ts`): zero `slate-*` utilities, zero `indigo-*` utilities, zero bare `text-zinc-400`, zero unpaired light pastel `text-{hue}-(300|400)` classes.
- Existing UI structure contract compliance:
  - `DashboardView.tsx` must retain `t('dashboard.excellent'` (`tests/enterpriseUiPolish.test.ts:612`).
  - `ModelPerformanceMatrix.tsx` must retain `w-1.5 h-1.5 rounded-full shrink-0 ${latencyTier.barColor}` and `~{item.avgLatency}ms` (`tests/obsidianUiPhase1.test.ts:177-178`).
- Full check and build must pass (`npm run check && npm run build`).

## Review Focus

1. **Empty / zero-sample Dashboard state (`stats.sampleSize === 0` or `totalLogsCount === 0` with `avgDurationMs === 0`):** Must resolve to `'none'` so the homepage KPI card never falsely displays green `极佳 (EXCELLENT)` next to `0 ms` — pinned in Task 1 & Task 2.
2. **Zero-duration model row in `ModelPerformanceMatrix` (`item.avgLatency === 0` when all model requests errored or lack `duration_ms`):** Must pass `null` to `getLlmLatencyMeta` so the row shows neutral gray (`bg-zinc-400 dark:bg-zinc-500`, `ui-badge-neutral`, `暂无 / N/A`) instead of green `极速` — pinned in Task 2.
3. **Exact boundary transitions and fractional millisecond values (`0`, `4999.9`, `5000`, `14999.9`, `15000`, `29999.9`, `30000`):** Must classify `0` and `4999.9` as `'fast'`, `5000` and `14999.9` as `'normal'`, `15000` and `29999.9` as `'medium'`, and `30000` as `'slow'` — pinned in Task 1 & Task 3.
4. **Invalid / negative / non-finite durations (`null`, `undefined`, `NaN`, `-1`, `Infinity`, `-Infinity`):** Must return `'none'` and `{ text: null, tone: 'none' }`, and `LogsView` detail header must omit the latency pill instead of rendering `-1ms` — pinned in Task 1 & Task 3.
5. **Bilingual i18n parity and legacy threshold elimination (`zh.ts`, `en.ts`, `DashboardView`, `ModelPerformanceMatrix`, `LogsView`):** All new keys (`fair`, `latencyScaleElevated`, `latencyScaleNone`) must exist in both locales, and no `< 1000` / `< 3000` tier checks may remain in Dashboard or Logs components — pinned in Task 2 & Task 3.

---

### Task 1: Shared 4-Tier LLM Latency Classification Helper

**Files:**
- Create: `ui/src/utils/latencyHelpers.ts`
- Test: `tests/latencyHelpers.test.ts`

**Interfaces:**
- Consumes: none (standalone pure utility).
- Produces (`ui/src/utils/latencyHelpers.ts`):
  - `export type LlmLatencyTier = 'fast' | 'normal' | 'medium' | 'slow' | 'none';`
  - `export const LLM_LATENCY_THRESHOLDS_MS = { fastMax: 5000, normalMax: 15000, mediumMax: 30000 } as const;`
  - `export interface LlmLatencyMeta { tier: LlmLatencyTier; badgeClass: string; barColor: string; textClass: string; }`
  - `export function classifyLlmLatencyTier(durationMs: number | null | undefined): LlmLatencyTier`
  - `export function getLlmLatencyMetaByTier(tier: LlmLatencyTier): LlmLatencyMeta`
  - `export function getLlmLatencyMeta(durationMs: number | null | undefined): LlmLatencyMeta`

- [ ] **Step 1: Write failing unit tests in `tests/latencyHelpers.test.ts`**

Create `tests/latencyHelpers.test.ts` covering boundary values, invalid values, and styling metadata mapping:

```ts
import { describe, it, expect } from 'vitest';
import {
  LLM_LATENCY_THRESHOLDS_MS,
  classifyLlmLatencyTier,
  getLlmLatencyMetaByTier,
  getLlmLatencyMeta,
} from '../ui/src/utils/latencyHelpers';

describe('latencyHelpers - 4-tier LLM latency classification', () => {
  it('exposes canonical LLM latency threshold constants (5s / 15s / 30s)', () => {
    expect(LLM_LATENCY_THRESHOLDS_MS).toEqual({
      fastMax: 5000,
      normalMax: 15000,
      mediumMax: 30000,
    });
  });

  it('classifies exact boundary and fractional durations into fast / normal / medium / slow', () => {
    expect(classifyLlmLatencyTier(0)).toBe('fast');
    expect(classifyLlmLatencyTier(4999.9)).toBe('fast');
    expect(classifyLlmLatencyTier(5000)).toBe('normal');
    expect(classifyLlmLatencyTier(14999.9)).toBe('normal');
    expect(classifyLlmLatencyTier(15000)).toBe('medium');
    expect(classifyLlmLatencyTier(29999.9)).toBe('medium');
    expect(classifyLlmLatencyTier(30000)).toBe('slow');
    expect(classifyLlmLatencyTier(120000)).toBe('slow');
  });

  it('returns none for null, undefined, negative, NaN, and non-finite inputs', () => {
    expect(classifyLlmLatencyTier(null)).toBe('none');
    expect(classifyLlmLatencyTier(undefined)).toBe('none');
    expect(classifyLlmLatencyTier(-1)).toBe('none');
    expect(classifyLlmLatencyTier(Number.NaN)).toBe('none');
    expect(classifyLlmLatencyTier(Number.POSITIVE_INFINITY)).toBe('none');
    expect(classifyLlmLatencyTier(Number.NEGATIVE_INFINITY)).toBe('none');
  });

  it('maps each tier to non-alarmist semantic badge, dot bar, and log text classes', () => {
    expect(getLlmLatencyMetaByTier('fast')).toEqual({
      tier: 'fast',
      badgeClass: 'ui-badge-success',
      barColor: 'bg-emerald-500',
      textClass: 'text-emerald-700 dark:text-emerald-400',
    });
    expect(getLlmLatencyMetaByTier('normal')).toEqual({
      tier: 'normal',
      badgeClass: 'ui-badge-accent',
      barColor: 'bg-blue-500',
      textClass: 'text-[var(--text-secondary)]',
    });
    expect(getLlmLatencyMetaByTier('medium')).toEqual({
      tier: 'medium',
      badgeClass: 'ui-badge-warning',
      barColor: 'bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
    });
    expect(getLlmLatencyMetaByTier('slow')).toEqual({
      tier: 'slow',
      badgeClass: 'ui-badge-danger',
      barColor: 'bg-rose-500',
      textClass: 'text-rose-700 dark:text-rose-400',
    });
    expect(getLlmLatencyMetaByTier('none')).toEqual({
      tier: 'none',
      badgeClass: 'ui-badge-neutral',
      barColor: 'bg-zinc-400 dark:bg-zinc-500',
      textClass: 'text-[var(--text-muted)]',
    });
  });

  it('combines classification and metadata resolution via getLlmLatencyMeta', () => {
    expect(getLlmLatencyMeta(8200).tier).toBe('normal');
    expect(getLlmLatencyMeta(8200).badgeClass).toBe('ui-badge-accent');
    expect(getLlmLatencyMeta(null).tier).toBe('none');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/latencyHelpers.test.ts`
Expected: FAIL because `../ui/src/utils/latencyHelpers` does not exist yet.

- [ ] **Step 3: Implement `ui/src/utils/latencyHelpers.ts`**

Create `ui/src/utils/latencyHelpers.ts` exporting `LlmLatencyTier`, `LLM_LATENCY_THRESHOLDS_MS`, `LlmLatencyMeta`, `classifyLlmLatencyTier`, `getLlmLatencyMetaByTier`, and `getLlmLatencyMeta` matching the exact signatures and class mappings tested in Step 1 (explicit return types, zero `any`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/latencyHelpers.test.ts`
Expected: PASS (5 passed).

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/latencyHelpers.ts tests/latencyHelpers.test.ts
git commit -m "feat(ui): add 4-tier LLM latency classification helper"
```

---

### Task 2: i18n Keys & Homepage Latency Labels (`DashboardView` + `ModelPerformanceMatrix`)

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:218-240`
- Modify: `ui/src/i18n/locales/en.ts:223-245`
- Modify: `ui/src/components/DashboardView.tsx:26-28,570-585,703-709`
- Modify: `ui/src/components/dashboard/ModelPerformanceMatrix.tsx:15-17,352-372,490-498`
- Test: `tests/latencyHelpers.test.ts`, `tests/enterpriseUiPolish.test.ts`, `tests/obsidianUiPhase1.test.ts`, `tests/themeColorSystem.test.ts`

**Interfaces:**
- Consumes: `getLlmLatencyMeta` (`ui/src/utils/latencyHelpers.ts`).
- Produces:
  - `zh.ts` & `en.ts` dashboard locale keys:
    - `dashboard.fair`: `'偏慢'` (`zh`) / `'MODERATE'` (`en`)
    - `dashboard.latencyScaleElevated`: `'偏慢'` (`zh`) / `'Moderate'` (`en`)
    - `dashboard.latencyScaleNone`: `'暂无'` (`zh`) / `'N/A'` (`en`)
  - `DashboardView.tsx`: computes `hasLatencySample` (`typeof stats?.sampleSize === 'number' ? stats.sampleSize > 0 : totalLogsCount > 0 && avgLatency > 0`), calls `getLlmLatencyMeta(hasLatencySample ? avgLatency : null)`, renders the badge only when `latencyQuality !== null`.
  - `ModelPerformanceMatrix.tsx`: calls `getLlmLatencyMeta(item.avgLatency > 0 ? item.avgLatency : null)` for both desktop (`latencyTier: { color, barColor, label }`) and mobile (`latencyTier = ...badgeClass`).

- [ ] **Step 1: Add failing integration tests to `tests/latencyHelpers.test.ts`**

Add `fs` and `path` imports at the top of `tests/latencyHelpers.test.ts`, then append a `Dashboard & i18n 4-tier LLM latency integration` suite:

```ts
const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('Dashboard & i18n 4-tier LLM latency integration', () => {
  it('defines all new 4-tier latency i18n keys in both zh.ts and en.ts', () => {
    const zh = readUi('i18n/locales/zh.ts');
    const en = readUi('i18n/locales/en.ts');

    for (const entry of ["fair: '偏慢'", "latencyScaleElevated: '偏慢'", "latencyScaleNone: '暂无'"]) {
      expect(zh).toContain(entry);
    }
    for (const entry of [
      "fair: 'MODERATE'",
      "latencyScaleElevated: 'Moderate'",
      "latencyScaleNone: 'N/A'",
    ]) {
      expect(en).toContain(entry);
    }
  });

  it('wires DashboardView and ModelPerformanceMatrix to getLlmLatencyMeta without legacy 1s/3s thresholds', () => {
    const dash = readUi('components/DashboardView.tsx');
    expect(dash).toContain('getLlmLatencyMeta');
    expect(dash).toContain('sampleSize');
    expect(dash).toContain("t('dashboard.excellent'");
    expect(dash).toContain("t('dashboard.good'");
    expect(dash).toContain("t('dashboard.fair'");
    expect(dash).toContain("t('dashboard.slow'");
    expect(dash).not.toContain('avgLatency < 1000');
    expect(dash).not.toContain('avgLatency < 3000');

    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');
    expect(matrix).toContain('getLlmLatencyMeta');
    expect(matrix).toContain('item.avgLatency > 0 ? item.avgLatency : null');
    expect(matrix).toContain('latencyTier.barColor');
    expect(matrix).toContain("t('dashboard.latencyScaleFast'");
    expect(matrix).toContain("t('dashboard.latencyScaleModerate'");
    expect(matrix).toContain("t('dashboard.latencyScaleElevated'");
    expect(matrix).toContain("t('dashboard.latencyScaleSlow'");
    expect(matrix).toContain("t('dashboard.latencyScaleNone'");
    expect(matrix).not.toContain('item.avgLatency < 1000');
    expect(matrix).not.toContain('item.avgLatency < 3000');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/latencyHelpers.test.ts`
Expected: FAIL on missing locale keys and legacy `< 1000` / `< 3000` thresholds in `DashboardView.tsx` and `ModelPerformanceMatrix.tsx`.

- [ ] **Step 3: Update `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Add `fair`, `latencyScaleElevated`, and `latencyScaleNone` under `dashboard`:
- In `ui/src/i18n/locales/zh.ts`:
  - After `good: '良好',`: add `fair: '偏慢',`
  - After `latencyScaleModerate: '正常',`: add `latencyScaleElevated: '偏慢',`
  - After `latencyScaleSlow: '较慢',`: add `latencyScaleNone: '暂无',`
- In `ui/src/i18n/locales/en.ts`:
  - After `good: 'GOOD',`: add `fair: 'MODERATE',`
  - After `latencyScaleModerate: 'Normal',`: add `latencyScaleElevated: 'Moderate',`
  - After `latencyScaleSlow: 'Slow',`: add `latencyScaleNone: 'N/A',`

- [ ] **Step 4: Update `ui/src/components/DashboardView.tsx`**

Import `getLlmLatencyMeta` from `'../utils/latencyHelpers'`. Replace lines 571–583 with:
- `const avgLatency = stats ? stats.avgDurationMs : 0;`
- `const hasLatencySample = Boolean(stats && (typeof stats.sampleSize === 'number' ? stats.sampleSize > 0 : totalLogsCount > 0 && avgLatency > 0));`
- `const latencyMeta = getLlmLatencyMeta(hasLatencySample ? avgLatency : null);`
- Map `latencyMeta.tier` to `latencyQuality`:
  - `'fast'` -> `t('dashboard.excellent', '极佳')`
  - `'normal'` -> `t('dashboard.good', '良好')`
  - `'medium'` -> `t('dashboard.fair', '偏慢')`
  - `'slow'` -> `t('dashboard.slow', '缓慢')`
  - `'none'` -> `null`
- `const latencyQualityColor = latencyMeta.badgeClass;`
- Render `{latencyQuality && (<span ...>{latencyQuality}</span>)}` in the Average Latency KPI card.

- [ ] **Step 5: Update `ui/src/components/dashboard/ModelPerformanceMatrix.tsx`**

Import `getLlmLatencyMeta` from `'../../utils/latencyHelpers'`.
- In desktop table row (`displayList.map`), resolve `const latencyMeta = getLlmLatencyMeta(item.avgLatency > 0 ? item.avgLatency : null);` and construct `latencyTier = { color: latencyMeta.badgeClass, barColor: latencyMeta.barColor, label }` mapping `'fast'` -> `t('dashboard.latencyScaleFast', '极速')`, `'normal'` -> `t('dashboard.latencyScaleModerate', '正常')`, `'medium'` -> `t('dashboard.latencyScaleElevated', '偏慢')`, `'slow'` -> `t('dashboard.latencyScaleSlow', '较慢')`, `'none'` -> `t('dashboard.latencyScaleNone', '暂无')`.
- In mobile card (`displayList.map`), replace the ternary with `const latencyTier = getLlmLatencyMeta(item.avgLatency > 0 ? item.avgLatency : null).badgeClass;`.

- [ ] **Step 6: Run targeted tests to verify they pass**

Run: `npx vitest run tests/latencyHelpers.test.ts tests/enterpriseUiPolish.test.ts tests/obsidianUiPhase1.test.ts tests/themeColorSystem.test.ts`
Expected: PASS (all 4 suites pass).

- [ ] **Step 7: Commit**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/components/DashboardView.tsx ui/src/components/dashboard/ModelPerformanceMatrix.tsx tests/latencyHelpers.test.ts
git commit -m "feat(dashboard): adopt 4-tier LLM latency badges on homepage"
```

---

### Task 3: Unify Request Log List & Detail Latency Badges (`logPayloadHelpers` + `LogsView`)

**Files:**
- Modify: `ui/src/utils/logPayloadHelpers.ts:1-4,126-138`
- Modify: `ui/src/components/LogsView.tsx:25-40,796-804,1110-1126`
- Modify: `tests/logPayloadHelpers.test.ts:22-28,65-85`
- Test: `tests/logPayloadHelpers.test.ts`, `tests/themeColorSystem.test.ts`, `tests/enterpriseUiPolish.test.ts`

**Interfaces:**
- Consumes: `LlmLatencyTier`, `classifyLlmLatencyTier`, `getLlmLatencyMetaByTier` (`ui/src/utils/latencyHelpers.ts`).
- Produces (`ui/src/utils/logPayloadHelpers.ts`):
  - `export type LogDurationTone = LlmLatencyTier;`
  - `export function formatDurationCompact(durationMs: number | null | undefined): { text: string | null; tone: LogDurationTone }` (delegates tone to `classifyLlmLatencyTier(durationMs)`, formats `< 1000` as `${Math.round(durationMs)}ms` and `>= 1000` as `${(durationMs / 1000).toFixed(2)}s`).
- Consumes in `ui/src/components/LogsView.tsx`:
  - `getLlmLatencyMetaByTier` (from `'../utils/latencyHelpers'`) and `formatDurationCompact` (from `'../utils/logPayloadHelpers'`).

- [ ] **Step 1: Update & expand tests in `tests/logPayloadHelpers.test.ts`**

Update the 4-tier expectations in `tests/logPayloadHelpers.test.ts` and add a `LogsView` contract check:

```ts
it('formats sub-second and multi-second durations with semantic tones', () => {
  expect(formatDurationCompact(340)).toEqual({ text: '340ms', tone: 'fast' });
  expect(formatDurationCompact(1850)).toEqual({ text: '1.85s', tone: 'fast' });
  expect(formatDurationCompact(4500)).toEqual({ text: '4.50s', tone: 'fast' });
  expect(formatDurationCompact(6200)).toEqual({ text: '6.20s', tone: 'normal' });
  expect(formatDurationCompact(18500)).toEqual({ text: '18.50s', tone: 'medium' });
  expect(formatDurationCompact(32500)).toEqual({ text: '32.50s', tone: 'slow' });
  expect(formatDurationCompact(-10)).toEqual({ text: null, tone: 'none' });
  expect(formatDurationCompact(Number.NaN)).toEqual({ text: null, tone: 'none' });
  expect(formatDurationCompact(null)).toEqual({ text: null, tone: 'none' });
});
```

In `'formats a complete log item with model mapping and combined size'`, update `expect(item.durationTone).toBe('fast')` for `durationMs: 1250`, and assert `formatLogCardItem({ durationMs: 8500 }).durationTone === 'normal'`, `formatLogCardItem({ durationMs: 22000 }).durationTone === 'medium'`, and `formatLogCardItem({ durationMs: 35000 }).durationTone === 'slow'`.

In the UI integration contract test (`'ensures LogsView, ConversationView, zh.ts, and en.ts implement bodyless GET requirements'` or a dedicated test in `tests/logPayloadHelpers.test.ts`), assert:

```ts
expect(logsViewSrc).toContain('getLlmLatencyMetaByTier');
expect(logsViewSrc).toContain('formatDurationCompact(selectedLog.durationMs)');
expect(logsViewSrc).not.toContain('selectedLog.durationMs < 1000');
expect(logsViewSrc).not.toContain('selectedLog.durationMs < 3000');
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/logPayloadHelpers.test.ts`
Expected: FAIL because `logPayloadHelpers.ts` still uses `< 1000` / `< 3000` and `LogsView.tsx` still hardcodes `< 1000` / `< 3000`.

- [ ] **Step 3: Update `ui/src/utils/logPayloadHelpers.ts`**

Import `classifyLlmLatencyTier` and `type LlmLatencyTier` from `'./latencyHelpers'`.
- Set `export type LogDurationTone = LlmLatencyTier;`.
- Update `formatDurationCompact(durationMs)` to compute `const tone = classifyLlmLatencyTier(durationMs);`, return `{ text: null, tone: 'none' }` when `tone === 'none' || durationMs === null || durationMs === undefined`, and format `text` as `< 1000 ? `${Math.round(durationMs)}ms` : `${(durationMs / 1000).toFixed(2)}s``.

- [ ] **Step 4: Update `ui/src/components/LogsView.tsx`**

Import `getLlmLatencyMetaByTier` from `'../utils/latencyHelpers'` and `formatDurationCompact` from `'../utils/logPayloadHelpers'` (extending the existing import from `'../utils/logPayloadHelpers'`).
- In the list item row (`filteredLogs.map`), replace `durationTextClass` ternary with `const durationTextClass = getLlmLatencyMetaByTier(card.durationTone).textClass;`.
- In the detail header (`selectedLog.durationMs` block, lines 1110–1125), compute `const detailDuration = formatDurationCompact(selectedLog.durationMs);` and, when `detailDuration.text` is non-null, render the `<span>` with `getLlmLatencyMetaByTier(detailDuration.tone).badgeClass` and `{detailDuration.text}`.

- [ ] **Step 5: Run targeted tests to verify they pass**

Run: `npx vitest run tests/logPayloadHelpers.test.ts tests/themeColorSystem.test.ts tests/enterpriseUiPolish.test.ts`
Expected: PASS (all 3 suites pass).

- [ ] **Step 6: Commit**

```bash
git add ui/src/utils/logPayloadHelpers.ts ui/src/components/LogsView.tsx tests/logPayloadHelpers.test.ts
git commit -m "feat(logs): unify request log latency badges with 4-tier LLM scale"
```

---

### Task 4: Full Verification Pipeline & Production Build

**Files:**
- Verify only (run Prettier format if needed before final check).

- [ ] **Step 1: Run formatting check (and auto-format if any modified file needs it)**

Run: `npm run format:check`
Expected: `All matched files use Prettier code style!` (if any file fails formatting, run `npm run format`, commit formatting fix, and re-run `npm run format:check`).

- [ ] **Step 2: Run full project check (TypeScript + format check + full Vitest suite)**

Run: `npm run check`
Expected: Zero TypeScript errors across worker and UI, Prettier clean, and all Vitest test suites pass cleanly.

- [ ] **Step 3: Run production build**

Run: `npm run build`
Expected: Vite UI build + TypeScript compilation succeed with exit code `0`.
