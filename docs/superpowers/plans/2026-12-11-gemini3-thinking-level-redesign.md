# Gemini 3 Thinking Level Parameter Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate `app-hub`'s backend (direct preprocessing + Claude-to-Gemini proxy conversion) and frontend (AI Chat Playground, Agent Roundtable, Config tooltips, and Chat Exports) to the Gemini 3 `thinkingConfig.thinkingLevel` standard across the four tiers `low` / `medium` / `high` / `xhigh`.

**Architecture:** `src/services/modelThinkingHelper.ts` becomes the single source of truth for thinking effort parsing, normalization, legacy `budget_tokens` bucket mapping, and mutually-exclusive `thinkingConfig` injection (`{ includeThoughts: true, thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' }`). Direct Gemini endpoints inject `thinkingLevel` only when a model suffix is present and pass suffixless payloads through faithfully; Claude-to-Gemini proxy routes emit `thinkingLevel` with effort-first precedence. On the frontend, `ui/src/utils/modelHelpers.ts` exports shared 4-tier helpers consumed by Playground, Agent Roundtable, and Chat Export, revealing a 4-tier segmented selector beneath existing `Thinking Mode` toggles.

**Tech Stack:** TypeScript (strict, zero `any` in new/modified signatures), Cloudflare Workers / Hono, React 18, Tailwind CSS, Vitest, Prettier.

**Spec:** `docs/superpowers/specs/2026-12-11-gemini3-thinking-level-redesign-design.md`

## Global Constraints

- **Pure Gemini 3+ `thinkingLevel` output**: Gateway code never generates `thinkingBudget`; `thinkingConfig.thinkingLevel` always uses uppercase Protobuf JSON enum values: `"LOW"`, `"MEDIUM"`, `"HIGH"`, `"XHIGH"`.
- **Retain exact four tiers**: `'low' | 'medium' | 'high' | 'xhigh'` (do not collapse `xhigh` into `high`, do not add `minimal`).
- **Mutual exclusion**: Every `applyThinkingConfig` call shallow-clones `thinkingConfig` and deletes `thinkingBudget`, `thinking_budget`, and `thinking_level` before setting `{ includeThoughts: true, thinkingLevel }`.
- **Direct pass-through fidelity**: Suffixless Gemini direct requests never have their `thinkingConfig` injected or rewritten.
- **TypeScript strict typing**: Zero `any` introduced; centralize backend protocol types in `src/types/index.ts`; explicit return types on public service methods.
- **UI token & layout invariants**: In `PlaygroundRunSettings.tsx` and `PlaygroundComposer.tsx`, never use `bg-[var(--bg-surface-sub)]`, `slate-*`, or `rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3`; in `PlaygroundView.tsx`, `handleResetSettings` must never call `setSystemInstruction`.

## Review Focus

1. **Conflicting legacy keys + immutability**: A direct Gemini request with `-xhigh` suffix whose `generationConfig.thinkingConfig` already contains `{ thinkingBudget: 8192, thinking_budget: 4096, thinking_level: 'LOW', customFlag: true }` must emit `{ includeThoughts: true, thinkingLevel: 'XHIGH', customFlag: true }` with zero budget/snake_case keys and without mutating the original `thinkingConfig` object reference (pinned in Task 1 & Task 2).
2. **Non-positive / non-finite `budget_tokens` and mixed-case `'MAX'` effort**: In Claude proxy mode, `thinking: { type: 'enabled', budget_tokens: 0 }` or `-100` or `NaN` must NOT fall into the `<= 2048 -> LOW` bucket — it must ignore the invalid budget and default to `'HIGH'`; `output_config: { effort: 'MAX' }` or `'Low'` must normalize cleanly to `'XHIGH'` / `'LOW'` (pinned in Task 1 & Task 3).
3. **`thinking: { type: 'disabled' }` vs explicit `effort` precedence**: In Claude proxy mode, `thinking: { type: 'disabled' }` with no `effort`/suffix must omit `thinkingConfig`; when paired with an explicit `output_config.effort` (including from a gateway suffix), `effort` wins deterministically (pinned in Task 3).
4. **Corrupted or missing legacy `localStorage` `thinkingLevel`**: Pre-existing Playground sessions and Agent Roundtable saves with `thinkingEnabled: true` and `thinkingLevel: undefined | '' | 'ultra'` must normalize safely to `'high'` and emit `thinkingLevel: 'HIGH'` without ever sending `undefined` or invalid enums (pinned in Task 4, Task 5 & Task 6).
5. **UI workbench modular invariants**: Adding 4-tier controls to `PlaygroundRunSettings` and `PlaygroundComposer` and resetting `thinkingLevel` in `PlaygroundView` must keep every source-invariant test in `tests/playgroundStudioComponents.test.ts` green (pinned in Task 5).

---

### Task 1: Backend Types & `modelThinkingHelper` Single Source of Truth

**Files:**
- Modify: `src/types/index.ts:434-438`
- Modify: `src/services/modelThinkingHelper.ts:1-134`
- Test: `tests/configManager.test.ts:1-102`

**Interfaces:**
- Consumes: none (foundation task)
- Produces:
  - `src/types/index.ts`: `export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH'`, `GeminiThinkingConfig` with `thinkingLevel?: GeminiThinkingLevel`
  - `src/services/modelThinkingHelper.ts`:
    - `export type ThinkingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh'`
    - `export type { GeminiThinkingLevel }`
    - `export const THINKING_LEVEL_BY_EFFORT: Record<ThinkingEffortLevel, GeminiThinkingLevel>`
    - `export function resolveThinkingLevel(effort: ThinkingEffortLevel): GeminiThinkingLevel`
    - `export function normalizeThinkingEffort(raw?: unknown): ThinkingEffortLevel | null`
    - `export function mapBudgetTokensToThinkingLevel(budgetTokens: number): GeminiThinkingLevel`
    - `export function applyThinkingConfig(generationConfig?: Record<string, unknown>, effortOrLevel?: ThinkingEffortLevel | GeminiThinkingLevel): Record<string, unknown>`
    - `export function applyThinkingConfigHigh(generationConfig?: Record<string, unknown>): Record<string, unknown>`
    - `export function ensureMaxOutputTokensForThinking(generationConfig: Record<string, unknown>): Record<string, unknown>`

- [ ] **Step 1: Update and expand `tests/configManager.test.ts` for Gemini 3 `thinkingLevel` helpers**

Update imports and lines 17-101 of `tests/configManager.test.ts` to test `THINKING_LEVEL_BY_EFFORT`, `resolveThinkingLevel`, `normalizeThinkingEffort`, `mapBudgetTokensToThinkingLevel`, `applyThinkingConfig`, and `applyThinkingConfigHigh`:

```ts
import {
  parseModelThinkingSuffix,
  parseModelEffortSuffix,
  applyThinkingConfig,
  applyThinkingConfigHigh,
  THINKING_LEVEL_BY_EFFORT,
  resolveThinkingLevel,
  normalizeThinkingEffort,
  mapBudgetTokensToThinkingLevel,
  ensureMaxOutputTokensForThinking,
} from '../src/services/modelThinkingHelper';

it('parses -high suffix and injects thinkingLevel HIGH', () => {
  expect(parseModelThinkingSuffix('gemini-4-argon-high')).toEqual({
    baseModel: 'gemini-4-argon',
    isHigh: true,
  });
  const genCfg: Record<string, unknown> = {};
  applyThinkingConfigHigh(genCfg);
  expect(genCfg.thinkingConfig).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' });
});

it('maps low/medium/high/xhigh to uppercase Gemini thinkingLevel and strips mutually exclusive keys immutably', () => {
  expect(THINKING_LEVEL_BY_EFFORT).toEqual({
    low: 'LOW',
    medium: 'MEDIUM',
    high: 'HIGH',
    xhigh: 'XHIGH',
  });
  expect(resolveThinkingLevel('low')).toBe('LOW');
  expect(resolveThinkingLevel('xhigh')).toBe('XHIGH');

  expect(normalizeThinkingEffort('LOW')).toBe('low');
  expect(normalizeThinkingEffort(' Medium ')).toBe('medium');
  expect(normalizeThinkingEffort('HIGH')).toBe('high');
  expect(normalizeThinkingEffort('XHIGH')).toBe('xhigh');
  expect(normalizeThinkingEffort('max')).toBe('xhigh');
  expect(normalizeThinkingEffort('MAX')).toBe('xhigh');
  expect(normalizeThinkingEffort('unknown')).toBeNull();
  expect(normalizeThinkingEffort(null)).toBeNull();

  expect(mapBudgetTokensToThinkingLevel(1024)).toBe('LOW');
  expect(mapBudgetTokensToThinkingLevel(2048)).toBe('LOW');
  expect(mapBudgetTokensToThinkingLevel(2049)).toBe('MEDIUM');
  expect(mapBudgetTokensToThinkingLevel(8192)).toBe('MEDIUM');
  expect(mapBudgetTokensToThinkingLevel(12288)).toBe('MEDIUM');
  expect(mapBudgetTokensToThinkingLevel(12289)).toBe('HIGH');
  expect(mapBudgetTokensToThinkingLevel(24576)).toBe('HIGH');
  expect(mapBudgetTokensToThinkingLevel(28672)).toBe('HIGH');
  expect(mapBudgetTokensToThinkingLevel(28673)).toBe('XHIGH');
  expect(mapBudgetTokensToThinkingLevel(32768)).toBe('XHIGH');

  const originalThinking = {
    thinkingBudget: 8192,
    thinking_budget: 4096,
    thinking_level: 'LOW',
    customFlag: true,
  };
  const genCfg: Record<string, unknown> = { thinkingConfig: originalThinking };
  applyThinkingConfig(genCfg, 'xhigh');

  expect(genCfg.thinkingConfig).toEqual({
    includeThoughts: true,
    thinkingLevel: 'XHIGH',
    customFlag: true,
  });
  // Original thinkingConfig reference must not be mutated
  expect(originalThinking.thinkingBudget).toBe(8192);
  expect(genCfg.thinkingConfig).not.toBe(originalThinking);

  // ensureMaxOutputTokensForThinking is a Copy-on-Write no-op for thinkingLevel configs
  const levelCfg = {
    maxOutputTokens: 4096,
    thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' },
  };
  expect(ensureMaxOutputTokensForThinking(levelCfg)).toBe(levelCfg);
});
```

Keep all existing `parseModelEffortSuffix` and `parseModelThinkingSuffix` assertions in `tests/configManager.test.ts` intact.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/configManager.test.ts`
Expected: FAIL because `THINKING_LEVEL_BY_EFFORT`, `resolveThinkingLevel`, `normalizeThinkingEffort`, and `mapBudgetTokensToThinkingLevel` are not exported yet and `applyThinkingConfig` still outputs `thinkingBudget`.

- [ ] **Step 3: Update `src/types/index.ts` and `src/services/modelThinkingHelper.ts`**

1. In `src/types/index.ts:434-438`, add `export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';` and add `thinkingLevel?: GeminiThinkingLevel;` to `GeminiThinkingConfig` (keeping optional `thinkingBudget?: number` for pass-through typing).
2. In `src/services/modelThinkingHelper.ts`:
   - Import and re-export `GeminiThinkingLevel` from `../types`.
   - Replace `THINKING_BUDGET_BY_EFFORT` and `resolveThinkingBudget` with `THINKING_LEVEL_BY_EFFORT`, `resolveThinkingLevel`, `normalizeThinkingEffort`, and `mapBudgetTokensToThinkingLevel` using the exact bucket thresholds (`<= 2048` `'LOW'`, `<= 12288` `'MEDIUM'`, `<= 28672` `'HIGH'`, `> 28672` `'XHIGH'`).
   - Update `applyThinkingConfig(generationConfig = {}, effortOrLevel = 'high')` to shallow-clone `generationConfig.thinkingConfig`, delete `thinkingBudget`, `thinking_budget`, and `thinking_level`, and set `{ ...existing, includeThoughts: true, thinkingLevel }`.
   - Update `applyThinkingConfigHigh(generationConfig = {})` to call `applyThinkingConfig(generationConfig, 'high')`.
   - Keep `ensureMaxOutputTokensForThinking` unchanged (Copy-on-Write, activates only when numeric `thinkingBudget > 0`).

- [ ] **Step 4: Run `tests/configManager.test.ts` to verify it passes**

Run: `npx vitest run tests/configManager.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types/index.ts src/services/modelThinkingHelper.ts tests/configManager.test.ts
git commit -m "feat(thinking): migrate modelThinkingHelper and types to Gemini 3 thinkingLevel"
```

---

### Task 2: Direct Mode Preprocessing (`directPreprocessor.ts`)

**Files:**
- Modify: `src/services/directPreprocessor.ts:523-543` (verify compatibility with new `applyThinkingConfig` signature)
- Test: `tests/directPreprocessor.test.ts:59-180,413-518`

**Interfaces:**
- Consumes: `applyThinkingConfig(generationConfig, effortOrLevel)` and `ensureMaxOutputTokensForThinking(generationConfig)` from `src/services/modelThinkingHelper.ts` (Task 1)
- Produces: `DirectPreprocessor.preprocessGeminiDirectRequest(pathname, body, config, preResolvedMapping)` emitting uppercase `thinkingLevel` when a suffix is present and stripping conflicting legacy keys while preserving suffixless pass-through requests.

- [ ] **Step 1: Update existing assertions and add mutual-exclusion & pass-through tests in `tests/directPreprocessor.test.ts`**

1. Update the assertions at lines 97-122, 164-178, and 501-504 in `tests/directPreprocessor.test.ts` to assert `thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH'` (and note that at line 170-178, `maxOutputTokens: 8192` is preserved untouched when `thinkingLevel` is injected instead of expanding to `24576 + 8192`).
2. Add two focused test cases in `tests/directPreprocessor.test.ts`:

```ts
it('strips conflicting thinkingBudget/snake_case keys when model suffix injects thinkingLevel without mutating input', async () => {
  const cfg = await configManager.getConfig({
    MODEL_MAPPINGS: JSON.stringify({ 'gemini-pro': 'gemini-4-argon-xhigh' }),
  });
  const originalThinking = {
    thinkingBudget: 8192,
    thinking_budget: 4096,
    thinking_level: 'LOW',
    customFlag: 'keep',
  };
  const body = {
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    generationConfig: { temperature: 0.5, maxOutputTokens: 4096, thinkingConfig: originalThinking },
  };

  const res = directPreprocessor.preprocessGeminiDirectRequest(
    '/v1beta/models/gemini-pro:generateContent',
    body,
    cfg
  );

  expect(res.targetPath).toBe('v1beta/models/gemini-4-argon:generateContent');
  expect(res.modifiedBody.generationConfig).toEqual({
    temperature: 0.5,
    maxOutputTokens: 4096,
    thinkingConfig: {
      includeThoughts: true,
      thinkingLevel: 'XHIGH',
      customFlag: 'keep',
    },
  });
  expect(originalThinking.thinkingBudget).toBe(8192);
});

it('passes suffixless Gemini thinkingConfig through faithfully (both thinkingLevel and legacy thinkingBudget)', async () => {
  const cfg = await configManager.getConfig();

  const levelRes = directPreprocessor.preprocessGeminiDirectRequest(
    '/v1beta/models/gemini-4-latest:generateContent',
    {
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      generationConfig: {
        maxOutputTokens: 4096,
        thinkingConfig: { includeThoughts: true, thinkingLevel: 'LOW' },
      },
    },
    cfg
  );
  expect(levelRes.modifiedBody.generationConfig).toEqual({
    maxOutputTokens: 4096,
    thinkingConfig: { includeThoughts: true, thinkingLevel: 'LOW' },
  });

  const legacyBudgetRes = directPreprocessor.preprocessGeminiDirectRequest(
    '/v1beta/models/gemini-2.5-pro:generateContent',
    {
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      generationConfig: {
        maxOutputTokens: 4096,
        thinkingConfig: { includeThoughts: true, thinkingBudget: 8192 },
      },
    },
    cfg
  );
  expect(legacyBudgetRes.modifiedBody.generationConfig).toEqual({
    maxOutputTokens: 12288,
    thinkingConfig: { includeThoughts: true, thinkingBudget: 8192 },
  });
});
```

- [ ] **Step 2: Run `tests/directPreprocessor.test.ts` to verify behavior**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS (or if any subtle discrepancy exists in `src/services/directPreprocessor.ts`, fix it in Step 3; verify both `directPreprocessor.ts` imports and implementation have zero unused budget references).

- [ ] **Step 3: Audit `src/services/directPreprocessor.ts` for clean typing & zero dead code**

Inspect `src/services/directPreprocessor.ts:523-543` to confirm:
- `applyThinkingConfig(genConfig, thinkingInfo.effortLevel)` is called only when `action === 'generate'` and `thinkingInfo.effortLevel` is non-null.
- `ensureMaxOutputTokensForThinking` remains active for suffixless legacy `thinkingBudget` pass-through and is a Copy-on-Write no-op for `thinkingLevel`.
- No `any` introduced and no references to removed budget helpers remain.

- [ ] **Step 4: Re-run `tests/directPreprocessor.test.ts`**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts tests/directPreprocessor.test.ts
git commit -m "feat(direct): align Gemini direct preprocessing with thinkingLevel and mutual-exclusion guards"
```

---

### Task 3: Claude-to-Gemini Proxy Conversion (`geminiProxyConverter.ts` & Worker Route Integration)

**Files:**
- Modify: `src/services/geminiProxyConverter.ts:19-25,1169-1208`
- Modify: `src/routes/claudeDirectRoutes.ts:202-207` (verify clean handoff)
- Test: `tests/geminiProxyConverter.test.ts:586-757`
- Test: `tests/workerRoutes.test.ts:1271-1295`

**Interfaces:**
- Consumes: `applyThinkingConfig`, `mapBudgetTokensToThinkingLevel`, `normalizeThinkingEffort`, `resolveThinkingLevel`, `ThinkingEffortLevel`, `GeminiThinkingLevel` from `src/services/modelThinkingHelper.ts` (Task 1)
- Produces: `convertClaudeToGeminiRequest(claudeReq, options)` outputting `generationConfig.thinkingConfig = { includeThoughts: true, thinkingLevel }` with effort-first precedence and zero `thinkingBudget` output.

- [ ] **Step 1: Update `tests/geminiProxyConverter.test.ts` and `tests/workerRoutes.test.ts` for Gemini 3 `thinkingLevel` proxy conversion**

1. In `tests/geminiProxyConverter.test.ts:586-757`:
   - Update existing test expectations from `thinkingBudget` to `thinkingLevel` (e.g., `budget_tokens: 16000` → `thinkingLevel: 'HIGH'` and `maxOutputTokens: 4096` preserved without budget inflation).
   - Keep the direct `ensureMaxOutputTokensForThinking(untouchedCfg)` reference test (or also assert `ensureMaxOutputTokensForThinking` returns exact reference for `thinkingLevel` configs).
   - Add explicit tests covering all Review Focus #2 & #3 cases:

```ts
it('prioritizes output_config.effort (including max -> XHIGH) over thinking.budget_tokens and handles adaptive/disabled/invalid budgets', () => {
  // effort wins over budget_tokens
  const effortOverBudget = convertClaudeToGeminiRequest({
    model: 'gemini-4-latest',
    output_config: { effort: 'low' },
    thinking: { type: 'enabled', budget_tokens: 32000 },
    messages: [{ role: 'user', content: 'Hi' }],
  });
  expect(effortOverBudget.generationConfig?.thinkingConfig).toEqual({
    includeThoughts: true,
    thinkingLevel: 'LOW',
  });

  // Claude 'max' / mixed-case 'MAX' normalizes to XHIGH
  const maxEffort = convertClaudeToGeminiRequest({
    model: 'gemini-4-latest',
    output_config: { effort: 'MAX' as unknown as string },
    messages: [{ role: 'user', content: 'Hi' }],
  });
  expect(maxEffort.generationConfig?.thinkingConfig).toEqual({
    includeThoughts: true,
    thinkingLevel: 'XHIGH',
  });

  // budget_tokens bucket mapping across all 4 tiers
  expect(
    convertClaudeToGeminiRequest({
      model: 'gemini-4-latest',
      thinking: { type: 'enabled', budget_tokens: 1024 },
      messages: [{ role: 'user', content: 'Hi' }],
    }).generationConfig?.thinkingConfig
  ).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' });

  expect(
    convertClaudeToGeminiRequest({
      model: 'gemini-4-latest',
      thinking: { type: 'enabled', budget_tokens: 8192 },
      messages: [{ role: 'user', content: 'Hi' }],
    }).generationConfig?.thinkingConfig
  ).toEqual({ includeThoughts: true, thinkingLevel: 'MEDIUM' });

  expect(
    convertClaudeToGeminiRequest({
      model: 'gemini-4-latest',
      thinking: { type: 'enabled', budget_tokens: 24576 },
      messages: [{ role: 'user', content: 'Hi' }],
    }).generationConfig?.thinkingConfig
  ).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' });

  expect(
    convertClaudeToGeminiRequest({
      model: 'gemini-4-latest',
      thinking: { type: 'enabled', budget_tokens: 32768 },
      messages: [{ role: 'user', content: 'Hi' }],
    }).generationConfig?.thinkingConfig
  ).toEqual({ includeThoughts: true, thinkingLevel: 'XHIGH' });

  // Non-positive or NaN budget_tokens must NOT map to LOW; defaults to HIGH
  for (const badBudget of [0, -100, Number.NaN]) {
    const res = convertClaudeToGeminiRequest({
      model: 'gemini-4-latest',
      thinking: { type: 'enabled', budget_tokens: badBudget },
      messages: [{ role: 'user', content: 'Hi' }],
    });
    expect(res.generationConfig?.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'HIGH',
    });
  }

  // adaptive -> HIGH
  const adaptiveRes = convertClaudeToGeminiRequest({
    model: 'gemini-4-latest',
    thinking: { type: 'adaptive' },
    messages: [{ role: 'user', content: 'Hi' }],
  });
  expect(adaptiveRes.generationConfig?.thinkingConfig).toEqual({
    includeThoughts: true,
    thinkingLevel: 'HIGH',
  });

  // disabled without effort -> no thinkingConfig
  const disabledRes = convertClaudeToGeminiRequest({
    model: 'gemini-4-latest',
    thinking: { type: 'disabled' },
    messages: [{ role: 'user', content: 'Hi' }],
  });
  expect(disabledRes.generationConfig?.thinkingConfig).toBeUndefined();

  // disabled paired with explicit effort (e.g. from gateway suffix) -> effort wins
  const disabledWithEffortRes = convertClaudeToGeminiRequest({
    model: 'gemini-4-latest',
    output_config: { effort: 'high' },
    thinking: { type: 'disabled' },
    messages: [{ role: 'user', content: 'Hi' }],
  });
  expect(disabledWithEffortRes.generationConfig?.thinkingConfig).toEqual({
    includeThoughts: true,
    thinkingLevel: 'HIGH',
  });
});
```

2. In `tests/workerRoutes.test.ts:1291-1294`, update the proxy mode end-to-end assertion to expect `{ includeThoughts: true, thinkingLevel: 'HIGH' }`.

- [ ] **Step 2: Run proxy and route tests to verify they fail**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts`
Expected: FAIL because `src/services/geminiProxyConverter.ts` still imports `resolveThinkingBudget` and writes `thinkingBudget`.

- [ ] **Step 3: Implement `thinkingLevel` conversion in `src/services/geminiProxyConverter.ts`**

Update imports (`applyThinkingConfig`, `mapBudgetTokensToThinkingLevel`, `normalizeThinkingEffort`, `resolveThinkingLevel`, `ThinkingEffortLevel`, `GeminiThinkingLevel`) and lines 1169-1208 in `src/services/geminiProxyConverter.ts`:
- Resolve `effectiveEffort = normalizeThinkingEffort(claudeReq.output_config?.effort) ?? (options?.isHighEffort ? 'high' : null)`.
- Inspect `claudeReq.thinking` for `thinkingType` (`'enabled' | 'adaptive' | 'disabled'`) and valid finite `explicitBudget > 0`.
- Resolve `targetLevel: GeminiThinkingLevel | null`:
  1. `effectiveEffort !== null` → `resolveThinkingLevel(effectiveEffort)`
  2. `thinkingType === 'disabled'` → `null`
  3. `thinkingType === 'enabled'` → `explicitBudget !== null ? mapBudgetTokensToThinkingLevel(explicitBudget) : 'HIGH'`
  4. `thinkingType === 'adaptive'` → `'HIGH'`
  5. Otherwise → `null`
- When `targetLevel !== null`, call `applyThinkingConfig(generationConfig as Record<string, unknown>, targetLevel)`.
- Remove the `ensureMaxOutputTokensForThinking` call from `convertClaudeToGeminiRequest` (since proxy mode only outputs `thinkingLevel`, never `thinkingBudget`).

- [ ] **Step 4: Run proxy and route tests to verify they pass**

Run: `npx vitest run tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts tests/geminiProxyConverter.test.ts tests/workerRoutes.test.ts
git commit -m "feat(proxy): convert Claude thinking and effort parameters to Gemini 3 thinkingLevel"
```

---

### Task 4: Frontend Shared Thinking Helpers & i18n Copy (`modelHelpers.ts`, `zh.ts`, `en.ts`)

**Files:**
- Modify: `ui/src/utils/modelHelpers.ts:1-15`
- Modify: `ui/src/i18n/locales/en.ts` (around `effort*Tooltip`, `playground.*`, `groupChat.*`)
- Modify: `ui/src/i18n/locales/zh.ts` (around `effort*Tooltip`, `playground.*`, `groupChat.*`)
- Test: `tests/modelHelpers.test.ts`

**Interfaces:**
- Consumes: `ModelEffortSuffix` already defined in `ui/src/utils/modelHelpers.ts:1`
- Produces:
  - `ui/src/utils/modelHelpers.ts`:
    - `export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH'`
    - `export const DEFAULT_THINKING_LEVEL: ModelEffortSuffix = 'high'`
    - `export interface ThinkingLevelOption { value: ModelEffortSuffix; label: string; apiValue: GeminiThinkingLevel }`
    - `export const THINKING_LEVEL_OPTIONS: readonly ThinkingLevelOption[]`
    - `export function normalizeThinkingLevel(raw?: unknown, fallback?: ModelEffortSuffix): ModelEffortSuffix`
    - `export function toGeminiThinkingLevel(raw?: unknown): GeminiThinkingLevel`
    - `export function formatThinkingLevelLabel(raw?: unknown): string`
  - `ui/src/i18n/locales/{zh,en}.ts`: updated `config.effort{Low,Medium,High,Xhigh}Tooltip`, new `playground.thinkingLevel`, `groupChat.thinkingLevel`, `groupChat.thinkingEnabledDesc`.

- [ ] **Step 1: Add unit tests for shared thinking level helpers in `tests/modelHelpers.test.ts`**

Add a `describe('thinking level helpers', ...)` block in `tests/modelHelpers.test.ts`:

```ts
describe('thinking level helpers', () => {
  it('exposes the 4 Gemini 3 thinking level options in order', () => {
    expect(DEFAULT_THINKING_LEVEL).toBe('high');
    expect(THINKING_LEVEL_OPTIONS).toEqual([
      { value: 'low', label: 'Low', apiValue: 'LOW' },
      { value: 'medium', label: 'Medium', apiValue: 'MEDIUM' },
      { value: 'high', label: 'High', apiValue: 'HIGH' },
      { value: 'xhigh', label: 'XHigh', apiValue: 'XHIGH' },
    ]);
  });

  it('normalizes valid/case-insensitive values and falls back safely on missing or invalid values', () => {
    expect(normalizeThinkingLevel('LOW')).toBe('low');
    expect(normalizeThinkingLevel(' medium ')).toBe('medium');
    expect(normalizeThinkingLevel('High')).toBe('high');
    expect(normalizeThinkingLevel('XHIGH')).toBe('xhigh');
    expect(normalizeThinkingLevel(undefined)).toBe('high');
    expect(normalizeThinkingLevel('')).toBe('high');
    expect(normalizeThinkingLevel('ultra')).toBe('high');
    expect(normalizeThinkingLevel(null, 'medium')).toBe('medium');
  });

  it('converts to uppercase Gemini API enum and display labels', () => {
    expect(toGeminiThinkingLevel('low')).toBe('LOW');
    expect(toGeminiThinkingLevel('medium')).toBe('MEDIUM');
    expect(toGeminiThinkingLevel('high')).toBe('HIGH');
    expect(toGeminiThinkingLevel('xhigh')).toBe('XHIGH');
    expect(toGeminiThinkingLevel(undefined)).toBe('HIGH');
    expect(toGeminiThinkingLevel('invalid')).toBe('HIGH');

    expect(formatThinkingLevelLabel('low')).toBe('Low');
    expect(formatThinkingLevelLabel('xhigh')).toBe('XHigh');
    expect(formatThinkingLevelLabel(undefined)).toBe('High');
  });
});
```

- [ ] **Step 2: Run `tests/modelHelpers.test.ts` to verify it fails**

Run: `npx vitest run tests/modelHelpers.test.ts`
Expected: FAIL with missing export errors.

- [ ] **Step 3: Implement helpers in `ui/src/utils/modelHelpers.ts` and update `ui/src/i18n/locales/{en,zh}.ts`**

1. Export `GeminiThinkingLevel`, `DEFAULT_THINKING_LEVEL`, `ThinkingLevelOption`, `THINKING_LEVEL_OPTIONS`, `normalizeThinkingLevel`, `toGeminiThinkingLevel`, and `formatThinkingLevelLabel` in `ui/src/utils/modelHelpers.ts`.
2. In `ui/src/i18n/locales/en.ts` and `ui/src/i18n/locales/zh.ts`:
   - Update `config.effortLowTooltip`, `effortMediumTooltip`, `effortHighTooltip`, `effortXhighTooltip` to reference `thinkingLevel: LOW / MEDIUM / HIGH / XHIGH` instead of `thinkingBudget: 1024 / 8192 / 24576 / 32768`.
   - Add `playground.thinkingLevel` (`'Thinking Level'` / `'思考等级'`), `groupChat.thinkingLevel` (`'Thinking Level'` / `'思考等级'`), and `groupChat.thinkingEnabledDesc` (`'Include chain-of-thought reasoning at the selected thinking level'` / `'开启后按所选思考等级输出推理过程'`).

- [ ] **Step 4: Run `tests/modelHelpers.test.ts` and typecheck**

Run: `npx vitest run tests/modelHelpers.test.ts && npm run typecheck`
Expected: PASS with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/modelHelpers.ts ui/src/i18n/locales/en.ts ui/src/i18n/locales/zh.ts tests/modelHelpers.test.ts
git commit -m "feat(ui): add shared Gemini 3 thinkingLevel helpers and update i18n copy"
```

---

### Task 5: AI Chat Playground Thinking Level State, Request Builder & Workbench UI

**Files:**
- Modify: `ui/src/utils/playgroundChatHelper.ts:67-173,458-500,600-670`
- Modify: `ui/src/components/PlaygroundView.tsx`
- Modify: `ui/src/components/chat/PlaygroundRunSettings.tsx`
- Modify: `ui/src/components/chat/PlaygroundComposer.tsx`
- Test: `tests/playgroundChatHelper.test.ts`
- Test: `tests/playgroundStudioComponents.test.ts`

**Interfaces:**
- Consumes: `ModelEffortSuffix`, `DEFAULT_THINKING_LEVEL`, `THINKING_LEVEL_OPTIONS`, `normalizeThinkingLevel`, `toGeminiThinkingLevel`, `formatThinkingLevelLabel` from `ui/src/utils/modelHelpers.ts` (Task 4)
- Produces:
  - `PlaygroundRunSettings.thinkingLevel?: ModelEffortSuffix`
  - `PlaygroundChatSession.thinkingLevel?: ModelEffortSuffix`
  - `PlaygroundRunSettingsProps`: `thinkingLevel: ModelEffortSuffix`, `onChangeThinkingLevel: (level: ModelEffortSuffix) => void`
  - `PlaygroundComposerProps`: `thinkingLevel: ModelEffortSuffix`, `onChangeThinkingLevel: (level: ModelEffortSuffix) => void`

- [ ] **Step 1: Update and add failing tests in `tests/playgroundChatHelper.test.ts` and `tests/playgroundStudioComponents.test.ts`**

1. In `tests/playgroundChatHelper.test.ts`:
   - Update line 79 from `thinkingBudget: 24576` to `thinkingLevel: 'HIGH'`.
   - Add tests verifying:
     - `buildPlaygroundRequest` emits `'LOW'`, `'MEDIUM'`, `'HIGH'`, `'XHIGH'` according to `settings.thinkingLevel`, defaults missing/corrupted `thinkingLevel` to `'HIGH'`, and omits `thinkingConfig` when `thinkingEnabled: false`.
     - `buildPlaygroundCurlCommand` / `generatePlaygroundCodeSnippet` contains `"thinkingLevel": "XHIGH"` when `thinkingLevel: 'xhigh'`.
     - `createPlaygroundSession()` defaults `thinkingLevel` to `'high'`.
     - `loadPlaygroundSessionsFromStorage()` migrates legacy session `{ thinkingEnabled: true }` (no `thinkingLevel` key) and corrupted `{ thinkingEnabled: true, thinkingLevel: 'ultra' }` to `thinkingLevel: 'high'`, while preserving valid `'low' | 'medium' | 'high' | 'xhigh'`.
2. In `tests/playgroundStudioComponents.test.ts`:
   - Add assertions on `PlaygroundRunSettings.tsx` checking `thinkingLevel`, `onChangeThinkingLevel`, `THINKING_LEVEL_OPTIONS`, and `playground-thinking-level-` while preserving all existing clean-token assertions (`!bg-[var(--bg-surface-sub)]`, `!slate-*`, no boxed card).
   - Add assertions on `PlaygroundComposer.tsx` checking `thinkingLevel`, `onChangeThinkingLevel`, `THINKING_LEVEL_OPTIONS`, `playground-composer-thinking-level-`, and `formatThinkingLevelLabel` for the active `Thinking · <Label>` chip while preserving all existing assertions.
   - Add assertions on `PlaygroundView.tsx` checking `thinkingLevel` state wiring to `<PlaygroundRunSettings` and `<PlaygroundComposer` and verifying `handleResetSettings` resets `setThinkingLevel(DEFAULT_THINKING_LEVEL)` without touching `setSystemInstruction`.

- [ ] **Step 2: Run Playground tests to verify they fail**

Run: `npx vitest run tests/playgroundChatHelper.test.ts tests/playgroundStudioComponents.test.ts`
Expected: FAIL because `thinkingLevel` is not yet wired into `playgroundChatHelper.ts` or Playground components.

- [ ] **Step 3: Implement `thinkingLevel` in `playgroundChatHelper.ts`, `PlaygroundRunSettings.tsx`, `PlaygroundComposer.tsx`, and `PlaygroundView.tsx`**

1. **`ui/src/utils/playgroundChatHelper.ts`**:
   - Add `thinkingLevel?: ModelEffortSuffix` to `PlaygroundRunSettings` and `PlaygroundChatSession`.
   - In `buildPlaygroundRequest`: when `settings.thinkingEnabled` is true, set `generationConfig.thinkingConfig = { includeThoughts: true, thinkingLevel: toGeminiThinkingLevel(settings.thinkingLevel) }`.
   - In `createPlaygroundSession`, `loadPlaygroundSessionsFromStorage`, and `savePlaygroundSessionsToStorage`: normalize and persist `thinkingLevel: normalizeThinkingLevel(partial.thinkingLevel)`.
2. **`ui/src/components/chat/PlaygroundRunSettings.tsx`**:
   - Add `thinkingLevel: ModelEffortSuffix` and `onChangeThinkingLevel: (level: ModelEffortSuffix) => void` props.
   - Directly below the `Thinking Mode` toggle row, when `thinkingEnabled` is true, render a compact 4-column segmented selector (`grid grid-cols-4 gap-1`) mapping over `THINKING_LEVEL_OPTIONS` with `data-testid={`playground-thinking-level-${opt.value}`}`, using active `bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]` and inactive `bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]` (never `bg-[var(--bg-surface-sub)]` or `slate-*`).
3. **`ui/src/components/chat/PlaygroundComposer.tsx`**:
   - Add `thinkingLevel: ModelEffortSuffix` and `onChangeThinkingLevel: (level: ModelEffortSuffix) => void` props.
   - Inside the `Tools` popover directly below the `Thinking Mode` toggle, when `thinkingEnabled` is true, render the same compact 4-column segmented selector with `data-testid={`playground-composer-thinking-level-${opt.value}`}`.
   - Update the active Thinking chip text to `${t('playground.thinkingToolChip', 'Thinking')} · ${formatThinkingLevelLabel(thinkingLevel)}`.
4. **`ui/src/components/PlaygroundView.tsx`**:
   - Add `const [thinkingLevel, setThinkingLevel] = useState<ModelEffortSuffix>(() => normalizeThinkingLevel(firstSession.thinkingLevel));`.
   - Wire `thinkingLevel` into `buildPlaygroundRequest`, `generatePlaygroundCodeSnippet` settings, session persistence diff & upsert, session switching, session deletion fallback, `handleMakeCopy`, `buildActiveExportSession`, `handleResetSettings` (`setThinkingLevel(DEFAULT_THINKING_LEVEL)`), `<PlaygroundComposer>`, and `<PlaygroundRunSettings>`.

- [ ] **Step 4: Run Playground tests and typecheck**

Run: `npx vitest run tests/playgroundChatHelper.test.ts tests/playgroundStudioComponents.test.ts && npm run typecheck`
Expected: PASS with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/playgroundChatHelper.ts ui/src/components/PlaygroundView.tsx ui/src/components/chat/PlaygroundRunSettings.tsx ui/src/components/chat/PlaygroundComposer.tsx tests/playgroundChatHelper.test.ts tests/playgroundStudioComponents.test.ts
git commit -m "feat(playground): add Gemini 3 thinkingLevel 4-tier controls and request support"
```

---

### Task 6: Agent Roundtable Thinking Level, Chat Exports & Final Verification

**Files:**
- Modify: `ui/src/utils/agentGroupChatHelper.ts:9-21,120-135,938-958,1360-1385`
- Modify: `ui/src/components/AgentGroupChatView.tsx:1615-1670,2450-2470,2637-2658`
- Modify: `ui/src/utils/chatExportHelper.ts:300-315,375-390`
- Test: `tests/agentGroupChat.test.ts:484-495`
- Test: `tests/chatExportHelper.test.ts`

**Interfaces:**
- Consumes: `ModelEffortSuffix`, `DEFAULT_THINKING_LEVEL`, `THINKING_LEVEL_OPTIONS`, `normalizeThinkingLevel`, `toGeminiThinkingLevel`, `formatThinkingLevelLabel` from `ui/src/utils/modelHelpers.ts` (Task 4)
- Produces:
  - `GroupAgentMember.thinkingLevel?: ModelEffortSuffix`
  - `GeminiGroupChatRequestSpec.body.generationConfig.thinkingConfig?: { includeThoughts: boolean; thinkingLevel: GeminiThinkingLevel }`
  - Updated Markdown/JSON exports with thinking level annotation

- [ ] **Step 1: Update and add failing tests in `tests/agentGroupChat.test.ts` and `tests/chatExportHelper.test.ts`**

1. In `tests/agentGroupChat.test.ts`:
   - Update line 488-491 from `thinkingBudget: 24576` to `thinkingLevel: 'HIGH'`.
   - Add tests verifying:
     - `buildGeminiGroupChatRequest` emits `'LOW'`, `'MEDIUM'`, `'HIGH'`, `'XHIGH'` according to `member.thinkingLevel` and defaults missing/corrupted `thinkingLevel` on legacy members to `'HIGH'` without emitting `thinkingBudget`.
     - Storage round-trip preserves valid `thinkingLevel` and migrates legacy members without `thinkingLevel` cleanly.
2. In `tests/chatExportHelper.test.ts`:
   - Add assertions verifying Playground Markdown export includes `Enabled (High)` (or `Enabled (XHigh)` when `thinkingLevel: 'xhigh'`) and JSON export preserves `thinkingLevel`.
   - Add assertions verifying Agent Roundtable Markdown export includes `Thinking (High)` / `Thinking (Low)` for thinking-enabled members.

- [ ] **Step 2: Run Roundtable and Export tests to verify they fail**

Run: `npx vitest run tests/agentGroupChat.test.ts tests/chatExportHelper.test.ts`
Expected: FAIL because `agentGroupChatHelper.ts` still emits `thinkingBudget: 24576` and `chatExportHelper.ts` does not append thinking level labels.

- [ ] **Step 3: Implement `thinkingLevel` in `agentGroupChatHelper.ts`, `AgentGroupChatView.tsx`, and `chatExportHelper.ts`**

1. **`ui/src/utils/agentGroupChatHelper.ts`**:
   - Add `thinkingLevel?: ModelEffortSuffix` to `GroupAgentMember`.
   - Update `GeminiGroupChatRequestSpec` and `buildGeminiGroupChatRequest` so `generationConfig.thinkingConfig` uses `{ includeThoughts: true, thinkingLevel: toGeminiThinkingLevel(currentAgent.thinkingLevel) }` when `currentAgent.thinkingEnabled` is true.
   - Normalize `thinkingLevel: normalizeThinkingLevel(m.thinkingLevel)` when loading saved members from `localStorage`.
2. **`ui/src/components/AgentGroupChatView.tsx`**:
   - Include `thinkingLevel: DEFAULT_THINKING_LEVEL` in member creation defaults and normalize when opening member edit modal / saving member form.
   - Inside the member edit modal Thinking card (lines 2637-2657), update the description to `t('groupChat.thinkingEnabledDesc', '开启后按所选思考等级输出推理过程')`, and when `memberFormData.thinkingEnabled` is true, render the 4-column `Low | Medium | High | XHigh` segmented selector (`THINKING_LEVEL_OPTIONS`).
   - On the member list badge (around line 2456), render the thinking level alongside Thinking (e.g. `Thinking · ${formatThinkingLevelLabel(m.thinkingLevel)}`).
3. **`ui/src/utils/chatExportHelper.ts`**:
   - In `formatPlaygroundSessionAsMarkdown`: format thinking status as `session.thinkingEnabled ? \`\${labels.enabledLabel} (\${formatThinkingLevelLabel(session.thinkingLevel)})\` : labels.disabledLabel`.
   - In `formatGroupMemberLine`: push `\`\${labels.thinkingLabel} (\${formatThinkingLevelLabel(member.thinkingLevel)})\`` when `member.thinkingEnabled` is true.

- [ ] **Step 4: Run targeted tests, then full project verification pipeline**

Run: `npx vitest run tests/agentGroupChat.test.ts tests/chatExportHelper.test.ts`
Expected: PASS

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck`: 0 errors (Worker + UI)
- `npm run format:check`: `All matched files use Prettier code style!`
- `npm test`: ALL test suites and test cases PASS with 0 failures
- `npm run build`: UI bundle builds cleanly into `dist/ui`

- [ ] **Step 5: Commit**

```bash
git add ui/src/utils/agentGroupChatHelper.ts ui/src/components/AgentGroupChatView.tsx ui/src/utils/chatExportHelper.ts tests/agentGroupChat.test.ts tests/chatExportHelper.test.ts
git commit -m "feat(roundtable,export): migrate Agent Roundtable and chat exports to Gemini 3 thinkingLevel"
```
