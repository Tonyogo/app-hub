# Global Toast Notification System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-dependency, theme-aware global Toast notification system (`ToastProvider` + `useToast`) and replace scattered inline toast state and blocking `window.alert` dialogs across `ConfigModal` and `DashboardView`.

**Architecture:** Extract pure queue management, duration normalization, and message sanitization helpers into `ui/src/utils/toastHelpers.ts` (tested via Vitest in Node). Provide a React Context (`ui/src/components/ToastContext.tsx`) that renders a responsive `z-[100]` floating stack (top-right on desktop, below the top header on mobile) with auto-dismiss timers and manual close buttons, mounted globally in `ui/src/main.tsx`.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide React icons, Vitest.

**Spec:** Approved in-chat design (Option 2: Frontend Global Toast Notification System).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new functions, interfaces, hooks, or catch blocks; all public helper functions and context methods must declare explicit parameter and return types.
- **Z-Index & Viewport Layering**: The toast container must render at `z-[100]` (`pointer-events-none` on the outer wrapper, `pointer-events-auto` on each toast card) so notifications appear above `ConfigModal` (`z-50`) without blocking clicks on underlying UI.
- **Responsive Placement**: Position at `top-14 inset-x-3 sm:top-4 sm:right-4 sm:left-auto sm:w-88` so mobile toasts sit below the top navigation bar without covering bottom navigation pills.
- **Preserve Native Confirmations**: Only replace `window.alert(...)` and local `toast` banners; keep `window.confirm(...)` in `ConfigModal.tsx` (`handleResetToEnv`, `handleRevertChanges`, `handleCloseModal`) intact.

## Review Focus

1. **Empty or Whitespace-Only Messages**: Calling `enqueueToast` with `""` or `"   "` must return the existing queue unchanged rather than rendering an empty toast banner.
2. **Duplicate Leading Checkmark Prefix (`✓ `)**: Existing i18n strings (`config.toastSaved` and `config.toastReset`) start with `"✓ "`; `normalizeToastMessage` must strip leading `"✓"` and whitespace so the toast does not show a redundant checkmark next to its `CheckCircle2` icon.
3. **Rapid Consecutive Identical Toasts**: Enqueuing a toast whose `type` and normalized `message` match the last item in the queue must replace that trailing item (updating its `id`, `durationMs`, and `createdAt`) instead of stacking duplicate cards.
4. **Queue Overflow Cap**: Enqueuing more than `MAX_VISIBLE_TOASTS` (4) distinct toasts must evict the oldest toast first so at most 4 toasts remain visible.
5. **Invalid or Out-of-Range Custom Durations**: Passing `0`, negative numbers, `NaN`, or `999999` to `resolveToastDuration` must fall back to type defaults (`2500` for `success`/`info`, `4000` for `warning`/`error`) or clamp finite numbers to integer `[500, 15000]`.

---

### Task 1: Pure Toast Queue & Normalization Helpers

**Files:**
- Create: `ui/src/utils/toastHelpers.ts`
- Test: `tests/toastHelpers.test.ts`

**Interfaces:**
- Produces:
  - `export type ToastType = 'success' | 'error' | 'warning' | 'info'`
  - `export interface ToastItem { id: string; type: ToastType; message: string; durationMs: number; createdAt: number }`
  - `export interface EnqueueToastInput { id?: string; type: ToastType; message: string; durationMs?: number; createdAt?: number }`
  - `export const MAX_VISIBLE_TOASTS = 4`
  - `export const DEFAULT_TOAST_DURATION_MS: Record<ToastType, number>`
  - `export function normalizeToastMessage(rawMessage: unknown): string`
  - `export function resolveToastDuration(type: ToastType, customDurationMs?: number): number`
  - `export function enqueueToast(queue: ReadonlyArray<ToastItem>, input: EnqueueToastInput, maxItems?: number): ToastItem[]`
  - `export function removeToastById(queue: ReadonlyArray<ToastItem>, id: string): ToastItem[]`

- [x] **Step 1: Write the failing unit tests in `tests/toastHelpers.test.ts`**

```typescript
import { describe, it, expect } from 'vitest';
import {
  MAX_VISIBLE_TOASTS,
  DEFAULT_TOAST_DURATION_MS,
  normalizeToastMessage,
  resolveToastDuration,
  enqueueToast,
  removeToastById,
  type ToastItem,
} from '../ui/src/utils/toastHelpers';

describe('toastHelpers', () => {
  it('normalizeToastMessage trims whitespace, strips leading checkmark prefixes, and handles non-strings', () => {
    expect(normalizeToastMessage('✓ 配置已实时更新生效！')).toBe('配置已实时更新生效！');
    expect(normalizeToastMessage('  ✓   Restored to default!  ')).toBe('Restored to default!');
    expect(normalizeToastMessage('Normal error message')).toBe('Normal error message');
    expect(normalizeToastMessage('   ')).toBe('');
    expect(normalizeToastMessage(null)).toBe('');
    expect(normalizeToastMessage(undefined)).toBe('');
  });

  it('resolveToastDuration returns type defaults or clamps custom finite durations to [500, 15000]', () => {
    expect(resolveToastDuration('success')).toBe(2500);
    expect(resolveToastDuration('info')).toBe(2500);
    expect(resolveToastDuration('warning')).toBe(4000);
    expect(resolveToastDuration('error')).toBe(4000);
    expect(DEFAULT_TOAST_DURATION_MS.success).toBe(2500);
    expect(DEFAULT_TOAST_DURATION_MS.error).toBe(4000);

    expect(resolveToastDuration('success', 100)).toBe(500);
    expect(resolveToastDuration('error', 60000)).toBe(15000);
    expect(resolveToastDuration('info', 3200.7)).toBe(3200);
    expect(resolveToastDuration('warning', Number.NaN)).toBe(4000);
  });

  it('enqueueToast ignores empty messages and deduplicates consecutive identical toasts', () => {
    const initial = enqueueToast([], {
      id: 't1',
      type: 'success',
      message: '✓ Saved!',
      createdAt: 1000,
    });
    expect(initial).toHaveLength(1);
    expect(initial[0]).toEqual({
      id: 't1',
      type: 'success',
      message: 'Saved!',
      durationMs: 2500,
      createdAt: 1000,
    });

    const afterEmpty = enqueueToast(initial, {
      id: 't-empty',
      type: 'error',
      message: '   ✓   ',
    });
    expect(afterEmpty).toEqual(initial);

    const afterDuplicate = enqueueToast(initial, {
      id: 't2',
      type: 'success',
      message: 'Saved!',
      createdAt: 2000,
    });
    expect(afterDuplicate).toHaveLength(1);
    expect(afterDuplicate[0].id).toBe('t2');
    expect(afterDuplicate[0].createdAt).toBe(2000);
  });

  it('enqueueToast enforces MAX_VISIBLE_TOASTS by evicting oldest items and removeToastById filters by id', () => {
    let queue: ToastItem[] = [];
    for (let i = 1; i <= 6; i++) {
      queue = enqueueToast(queue, {
        id: `id-${i}`,
        type: 'info',
        message: `Message ${i}`,
        createdAt: i * 100,
      });
    }
    expect(queue).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(queue.map((item) => item.id)).toEqual(['id-3', 'id-4', 'id-5', 'id-6']);

    const afterRemove = removeToastById(queue, 'id-4');
    expect(afterRemove.map((item) => item.id)).toEqual(['id-3', 'id-5', 'id-6']);
  });
});
```

- [x] **Step 2: Run Vitest to verify the test fails**

Run: `npx vitest run tests/toastHelpers.test.ts`
Expected: FAIL with `Cannot find module '../ui/src/utils/toastHelpers'`

- [x] **Step 3: Implement `ui/src/utils/toastHelpers.ts`**

Implement the exported constants and pure functions matching the signatures in `Interfaces` above:
- `normalizeToastMessage(rawMessage: unknown): string`: return `''` if `typeof rawMessage !== 'string'`, otherwise `rawMessage.trim().replace(/^✓+\s*/, '').trim()`.
- `resolveToastDuration(type: ToastType, customDurationMs?: number): number`: if `typeof customDurationMs === 'number' && Number.isFinite(customDurationMs)`, clamp `Math.floor(customDurationMs)` to `[500, 15000]`; else return `DEFAULT_TOAST_DURATION_MS[type]`.
- `enqueueToast`: normalize message; if empty return `[...queue]`; build `ToastItem` (generating fallback `id` via `toast-${createdAt}-${Math.random().toString(36).slice(2, 7)}`); if `queue.length > 0` and last item has same `type` and `message`, replace the last item; otherwise append and slice to `-Math.max(1, maxItems)`.
- `removeToastById`: filter `queue` where `item.id !== id`.

- [x] **Step 4: Run Vitest to verify tests pass**

Run: `npx vitest run tests/toastHelpers.test.ts`
Expected: PASS (4 passed)

- [x] **Step 5: Commit Task 1**

```bash
git add ui/src/utils/toastHelpers.ts tests/toastHelpers.test.ts
git commit -m "feat(ui): add pure toast queue and message normalization helpers"
```

---

### Task 2: Global `ToastProvider` Component & `useToast` Hook

**Files:**
- Create: `ui/src/components/ToastContext.tsx`
- Modify: `ui/src/main.tsx:1-16`

**Interfaces:**
- Consumes (from `ui/src/utils/toastHelpers.ts`):
  - `ToastType`, `ToastItem`, `enqueueToast`, `removeToastById`
- Produces (from `ui/src/components/ToastContext.tsx`):
  - `export interface ToastContextValue { toasts: ToastItem[]; showToast: (type: ToastType, message: string, durationMs?: number) => void; dismissToast: (id: string) => void; success: (message: string, durationMs?: number) => void; error: (message: string, durationMs?: number) => void; warning: (message: string, durationMs?: number) => void; info: (message: string, durationMs?: number) => void }`
  - `export const ToastProvider: React.FC<{ children: React.ReactNode }>`
  - `export function useToast(): ToastContextValue`

- [x] **Step 1: Implement `ui/src/components/ToastContext.tsx`**

Create `ui/src/components/ToastContext.tsx` with:
- `ToastContext` and `useToast()` hook (throws a descriptive Error if used outside `ToastProvider`).
- Per-item auto-dismiss timers managed via `useEffect` over `toasts` so each `ToastItem` schedules `setTimeout(() => dismissToast(item.id), item.durationMs)` and cleans up on unmount or replacement.
- Floating viewport portal/container at `fixed top-14 inset-x-3 sm:top-4 sm:right-4 sm:left-auto sm:w-88 z-[100] flex flex-col gap-2 pointer-events-none`.
- Semantic styling and Lucide icons per `ToastType`:
  - `success`: `CheckCircle2` icon (`text-emerald-500 dark:text-emerald-400`), border `border-emerald-500/30`, subtle tint `bg-emerald-500/10`
  - `error`: `AlertCircle` icon (`text-rose-500 dark:text-rose-400`), border `border-rose-500/30`, subtle tint `bg-rose-500/10`
  - `warning`: `AlertTriangle` icon (`text-amber-500 dark:text-amber-400`), border `border-amber-500/30`, subtle tint `bg-amber-500/10`
  - `info`: `Info` icon (`text-indigo-500 dark:text-indigo-400`), border `border-indigo-500/30`, subtle tint `bg-indigo-500/10`
- Each toast card uses `pointer-events-auto bg-[var(--bg-surface)]/95 backdrop-blur-md shadow-lg rounded-xl px-3.5 py-2.5 border flex items-start gap-2.5 text-xs text-[var(--text-primary)] animate-in fade-in duration-150` with a close `<button>` (`X` icon) calling `dismissToast(item.id)`.

- [x] **Step 2: Mount `ToastProvider` in `ui/src/main.tsx`**

Wrap `<App />` inside `<ToastProvider>` within `LanguageProvider` in `ui/src/main.tsx`.

- [x] **Step 3: Run TypeScript typecheck**

Run: `npm run typecheck`
Expected: PASS with zero errors in both root and `ui`

- [x] **Step 4: Commit Task 2**

```bash
git add ui/src/components/ToastContext.tsx ui/src/main.tsx
git commit -m "feat(ui): add ToastProvider context and floating notification stack"
```

---

### Task 3: Migrate `ConfigModal` & `DashboardView` to Global `useToast`

**Files:**
- Modify: `ui/src/components/ConfigModal.tsx:210,528-694,1213-1218`
- Modify: `ui/src/components/DashboardView.tsx:167-270`

**Interfaces:**
- Consumes (from `ui/src/components/ToastContext.tsx`):
  - `useToast()` (`toast.success`, `toast.error`, `toast.warning`)

- [x] **Step 1: Replace local `toast` state and `alert()` calls in `ui/src/components/ConfigModal.tsx`**

In `ui/src/components/ConfigModal.tsx`:
- Import `useToast` from `./ToastContext` and initialize `const toast = useToast();`.
- Remove `const [toast, setToast] = useState<string>('');` (line 210) and the inline `{toast && (...)}` banner (lines 1213–1218).
- In `handleCopyFromEffort` (line 542): replace `catch (err: any)` + `alert(...)` with `catch (err: unknown)` using `err instanceof Error ? err.message : String(err)` and call `toast.error(\`${t('effort.invalidJsonInLevel', { level: sourceLevel.toUpperCase() })}${errMsg}\`)`.
- In `handleSave` (lines 558–661):
  - Replace JSON parse `alert(...)` with `toast.error(...)` and `err: unknown`.
  - Replace `setToast(t('config.toastSaved'))` and its `setTimeout` cleanup with `toast.success(t('config.toastSaved'))`.
  - Replace `alert(t('config.alertSaveFail'))` and `alert(\`${t('config.alertSaveError')}${err.message}\`)` with `toast.error(...)`.
- In `handleResetToEnv` (lines 664–694):
  - Replace `setToast(t('config.toastReset'))` and its `setTimeout` cleanup with `toast.success(t('config.toastReset'))`.
  - Replace `alert(t('config.alertResetFail'))` and `alert(\`${t('config.alertResetError')}${err.message}\`)` with `toast.error(...)`.

- [x] **Step 2: Replace `alert()` calls in `ui/src/components/DashboardView.tsx`**

In `ui/src/components/DashboardView.tsx`:
- Import `useToast` from `./ToastContext` and initialize `const toast = useToast();`.
- In `handleToggleNode` (line 173): replace `alert(t('dashboard.cannotDisableLastNode', '至少需要保留一个启用的上游节点'))` with `toast.warning(t('dashboard.cannotDisableLastNode', '至少需要保留一个启用的上游节点'))`.
- In `handleToggleNode` catch block (lines 257–260): narrow `err: unknown` to extract message and call `toast.error(errMsg || t('dashboard.nodeToggleFailed', '切换节点状态失败，请重试'))`, adding `toast` to the `useCallback` dependency array.

- [x] **Step 3: Run full verification pipeline (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck` passes with 0 errors
- `npm run format:check` reports `All matched files use Prettier code style!`
- `npm test` passes all test suites (including `tests/toastHelpers.test.ts`)
- `npm run build` succeeds

- [x] **Step 4: Commit Task 3**

```bash
git add ui/src/components/ConfigModal.tsx ui/src/components/DashboardView.tsx
git commit -m "feat(ui): replace native alerts and inline config banner with global toast"
```
