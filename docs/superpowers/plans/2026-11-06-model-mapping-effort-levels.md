# Model Alias Mapping Effort Levels (`[L | M | H]`) & Suffix Normalization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single `HIGH` toggle and per-rule scheduling strategy selector in model alias mappings with a compact `[L | M | H]` (`-low` / `-medium` / `-high`) three-option effort selector, inject corresponding thinking budgets (`1024` / `8192` / `24576`) and Claude `output_config.effort` values in the gateway, and normalize `-low` / `-medium` / `-high` suffixes across all dashboard, header, upstream matching, and log aggregation paths.

**Architecture:** Extend `src/services/modelThinkingHelper.ts` with `parseModelEffortSuffix`, `THINKING_BUDGET_BY_EFFORT` (`low: 1024`, `medium: 8192`, `high: 24576`), and `applyThinkingConfig`, wiring them into `directPreprocessor.ts`, `geminiProxyConverter.ts`, `upstreamManager.ts`, and `payloadLogger.ts`. On the frontend, update `normalizeModelName` in `ui/src/utils/modelHelpers.ts` to strip all three suffixes, add `detectTargetEffortSuffix` and `toggleTargetEffortSuffix` in `ui/src/utils/mappingHelpers.ts`, and replace the strategy dropdown + `HIGH` button in `ui/src/components/ConfigModal.tsx` with a compact `[L | M | H]` segmented control.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Cloudflare Workers (Hono), Vitest.

**Spec:** Approved in-chat design (`[L | M | H]` suffix toggle + strategy removal + `1024/8192/24576` thinking budgets + full-stack base model normalization).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new or updated function signatures, interfaces, or helper modules; all exported functions must declare explicit parameter and return types.
- **Backward Compatibility**: `parseModelThinkingSuffix(model)` in `src/services/modelThinkingHelper.ts` must continue returning `{ baseModel: string, isHigh: boolean }` (while stripping `-low`, `-medium`, and `-high` for `baseModel`) so existing callers and tests (`expect(parseModelThinkingSuffix('gemini-2.5-pro-high')).toEqual({ baseModel: 'gemini-2.5-pro', isHigh: true })`) remain 100% compatible.
- **Thinking Budget Mapping**: For Gemini direct and Claude-to-Gemini proxy requests, `-low` maps to `thinkingBudget: 1024`, `-medium` maps to `thinkingBudget: 8192`, and `-high` maps to `thinkingBudget: 24576` (all with `includeThoughts: true`).
- **UI Compactness & Mobile Interaction**: The mapping row effort control must render as `[L | M | H]` single-letter buttons (`L`, `M`, `H`) with native `title` tooltips for desktop hover and direct tap-to-toggle on mobile (no custom hover popovers that trap mobile taps), and the per-rule strategy dropdown must be removed from `ConfigModal.tsx`.

## Review Focus

1. **Suffix-Only Input String (`"-high"`, `"-low"`, `"-medium"`)**: Passing a string that is only a suffix with no base model name (e.g., `"-high"` or `"  -low  "`) to `parseModelEffortSuffix` or `normalizeModelName` must NOT produce an empty `baseModel: ""` — it must keep the original trimmed string as `baseModel` with `effortLevel: null`.
2. **Case-Insensitive Suffix Handling**: Model names ending in uppercase or mixed case (`"gemini-2.5-pro-LOW"`, `"gemini-2.5-pro-Medium"`, `"gemini-2.5-pro-HIGH"`) must be recognized and stripped consistently across backend and frontend helpers.
3. **Multi-Target Comma-Separated Suffix Toggling**: Toggling `L`, `M`, or `H` on a comma-separated target string (`"gemini-3.8-flash-high, gemini-2.5-pro-high"`) must replace or strip suffixes across all targets (`"gemini-3.8-flash-low, gemini-2.5-pro-low"` when clicking `L`, or `"gemini-3.8-flash, gemini-2.5-pro"` when clicking `H` again).
4. **Explicit Client `thinking.budget_tokens` Precedence in Proxy Mode**: In `convertClaudeToGeminiRequest`, if the client request explicitly specifies `thinking: { type: 'enabled', budget_tokens: 16000 }`, that explicit `16000` budget must take precedence over the default effort budget (`1024` / `8192` / `24576`).
5. **Mixed Suffix Variants in Dashboard & Header Aggregation**: Time-series metrics containing `"gemini-3.8-flash"`, `"gemini-3.8-flash-low"`, `"gemini-3.8-flash-medium"`, and `"gemini-3.8-flash-high"` in `models`, `modelDurations`, and `modelNodes` must aggregate into a single `"gemini-3.8-flash"` entry in both `payloadLogger.ts` and `modelHelpers.ts`.

---

### Task 1: Backend Model Effort Suffix & Thinking Budget Helpers

**Files:**
- Modify: `src/services/modelThinkingHelper.ts:1-45`
- Modify: `src/services/payloadLogger.ts:1398`
- Test: `tests/configManager.test.ts`
- Test: `tests/upstreamManager.test.ts`

**Interfaces:**
- Produces (from `src/services/modelThinkingHelper.ts`):
  - `export type ThinkingEffortLevel = 'low' | 'medium' | 'high'`
  - `export interface ModelThinkingInfo { baseModel: string; isHigh: boolean }`
  - `export interface ModelEffortInfo { baseModel: string; effortLevel: ThinkingEffortLevel | null; isHigh: boolean }`
  - `export const THINKING_BUDGET_BY_EFFORT: Record<ThinkingEffortLevel, number> = { low: 1024, medium: 8192, high: 24576 }`
  - `export function parseModelEffortSuffix(model?: string): ModelEffortInfo`
  - `export function parseModelThinkingSuffix(model?: string): ModelThinkingInfo`
  - `export function resolveThinkingBudget(effort: ThinkingEffortLevel): number`
  - `export function applyThinkingConfig(generationConfig?: Record<string, unknown>, effortOrBudget?: ThinkingEffortLevel | number): Record<string, unknown>`
  - `export function applyThinkingConfigHigh(generationConfig?: Record<string, unknown>, budgetTokens?: number): Record<string, unknown>`

- [x] **Step 1: Write the failing unit tests in `tests/configManager.test.ts` and `tests/upstreamManager.test.ts`**

In `tests/configManager.test.ts`, update imports from `../src/services/modelThinkingHelper` to include `parseModelEffortSuffix`, `applyThinkingConfig`, and `THINKING_BUDGET_BY_EFFORT`, and add test cases:

```typescript
  it('parses -low, -medium, and -high suffixes and injects tier-specific thinkingBudget (1024/8192/24576)', () => {
    expect(parseModelEffortSuffix('gemini-2.5-pro-low')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'low',
      isHigh: false,
    });
    expect(parseModelEffortSuffix('gemini-2.5-pro-medium')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'medium',
      isHigh: false,
    });
    expect(parseModelEffortSuffix('gemini-2.5-pro-HIGH')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'high',
      isHigh: true,
    });
    expect(parseModelEffortSuffix('gemini-2.5-pro')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: null,
      isHigh: false,
    });
    expect(parseModelEffortSuffix('-high')).toEqual({
      baseModel: '-high',
      effortLevel: null,
      isHigh: false,
    });

    // Backward-compatible parseModelThinkingSuffix strips all 3 suffixes for baseModel
    expect(parseModelThinkingSuffix('gemini-2.5-pro-low')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: false,
    });
    expect(parseModelThinkingSuffix('gemini-2.5-pro-medium')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: false,
    });

    expect(THINKING_BUDGET_BY_EFFORT).toEqual({
      low: 1024,
      medium: 8192,
      high: 24576,
    });

    expect(applyThinkingConfig({}, 'low').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 1024,
    });
    expect(applyThinkingConfig({}, 'medium').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 8192,
    });
    expect(applyThinkingConfig({}, 'high').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 24576,
    });
  });
```

In `tests/upstreamManager.test.ts`, inside `it('filters by allowedModels ...')`, add assertions verifying `-low` and `-medium` match base models in `allowedModels`:

```typescript
    expect(upstreamManager.hasUpstreamForModel(servers, 'gemini-2.5-pro-low')).toBe(true);
    expect(upstreamManager.hasUpstreamForModel(servers, 'gemini-2.5-pro-medium')).toBe(true);
```

- [x] **Step 2: Run Vitest to verify the tests fail**

Run: `npx vitest run tests/configManager.test.ts tests/upstreamManager.test.ts`
Expected: FAIL (`parseModelEffortSuffix is not a function`)

- [x] **Step 3: Implement `src/services/modelThinkingHelper.ts` and update `src/services/payloadLogger.ts`**

In `src/services/modelThinkingHelper.ts`:
- Implement `parseModelEffortSuffix(model?: string): ModelEffortInfo`: match `/^(.+)-(low|medium|high)$/i` against `String(model || '').trim()`. If matched and `match[1].trim().length > 0`, return `{ baseModel: match[1].trim(), effortLevel, isHigh: effortLevel === 'high' }`; otherwise return `{ baseModel: trimmed, effortLevel: null, isHigh: false }`.
- Implement `parseModelThinkingSuffix(model?: string): ModelThinkingInfo`: call `parseModelEffortSuffix(model)` and return `{ baseModel: info.baseModel, isHigh: info.isHigh }`.
- Implement `resolveThinkingBudget(effort: ThinkingEffortLevel): number` returning `THINKING_BUDGET_BY_EFFORT[effort]`.
- Implement `applyThinkingConfig(generationConfig: Record<string, unknown> = {}, effortOrBudget: ThinkingEffortLevel | number = 'high'): Record<string, unknown>` where `budgetTokens = typeof effortOrBudget === 'number' ? effortOrBudget : resolveThinkingBudget(effortOrBudget)`.
- Delegate `applyThinkingConfigHigh` to `applyThinkingConfig(generationConfig, budgetTokens)`.

In `src/services/payloadLogger.ts:1398`:
- Replace `const baseModel = modelName.replace(/-high$/, '');` with `const baseModel = modelName.replace(/-(?:low|medium|high)$/i, '');`.

- [x] **Step 4: Run Vitest to verify Task 1 tests pass**

Run: `npx vitest run tests/configManager.test.ts tests/upstreamManager.test.ts tests/payloadLogger.test.ts`
Expected: PASS

- [x] **Step 5: Commit Task 1**

```bash
git add src/services/modelThinkingHelper.ts src/services/payloadLogger.ts tests/configManager.test.ts tests/upstreamManager.test.ts
git commit -m "feat(thinking): support -low, -medium, and -high suffixes and thinking budgets"
```

---

### Task 2: Protocol Preprocessor, Proxy Converter & Default Config Effort Support

**Files:**
- Modify: `src/services/directPreprocessor.ts:9,478-501,724-746`
- Modify: `src/services/geminiProxyConverter.ts:19,973-990`
- Modify: `config/defaultConfig.json:21-64`
- Test: `tests/directPreprocessor.test.ts`
- Test: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Consumes (from `src/services/modelThinkingHelper.ts`):
  - `parseModelEffortSuffix`, `applyThinkingConfig`, `resolveThinkingBudget`, `ThinkingEffortLevel`

- [x] **Step 1: Write the failing unit tests in `tests/directPreprocessor.test.ts` and `tests/geminiProxyConverter.test.ts`**

In `tests/directPreprocessor.test.ts`, add tests for `-low` and `-medium` on both Claude and Gemini direct requests:

```typescript
  it('converts -low and -medium target model suffixes into Claude output_config.effort and Gemini thinkingBudget (1024 / 8192)', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({
        'claude-haiku': 'claude-haiku-4-5-low',
        'claude-sonnet': 'claude-sonnet-4-5-medium',
        'gemini-flash-low': 'gemini-2.5-flash-low',
        'gemini-pro-med': 'gemini-2.5-pro-medium',
      }),
    });

    const claudeLow = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-haiku', messages: [{ role: 'user', content: 'hi' }] },
      cfg
    );
    expect(claudeLow.directRequest.model).toBe('claude-haiku-4-5');
    expect(claudeLow.directRequest.output_config).toEqual({ effort: 'low' });

    const claudeMed = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-sonnet', messages: [{ role: 'user', content: 'hi' }] },
      cfg
    );
    expect(claudeMed.directRequest.model).toBe('claude-sonnet-4-5');
    expect(claudeMed.directRequest.output_config).toEqual({ effort: 'medium' });

    const gemLow = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-flash-low:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemLow.targetPath).toBe('v1beta/models/gemini-2.5-flash:generateContent');
    expect(gemLow.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 1024,
    });

    const gemMed = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-med:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemMed.targetPath).toBe('v1beta/models/gemini-2.5-pro:generateContent');
    expect(gemMed.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 8192,
    });
  });
```

In `tests/geminiProxyConverter.test.ts`, add assertions for `output_config.effort: 'low'` (`1024`) and `'medium'` (`8192`) while preserving explicit `thinking.budget_tokens` precedence:

```typescript
    it('maps output_config.effort low/medium/high to thinkingBudget 1024/8192/24576 while respecting explicit budget_tokens', () => {
      const lowRes = convertClaudeToGeminiRequest({
        model: 'gemini-2.5-flash',
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(lowRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 1024,
      });

      const medRes = convertClaudeToGeminiRequest({
        model: 'gemini-2.5-flash',
        output_config: { effort: 'medium' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(medRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 8192,
      });

      const explicitOverrideRes = convertClaudeToGeminiRequest({
        model: 'gemini-2.5-flash',
        output_config: { effort: 'low' },
        thinking: { type: 'enabled', budget_tokens: 16000 },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(explicitOverrideRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 16000,
      });
    });
```

- [x] **Step 2: Run Vitest to verify the new tests fail**

Run: `npx vitest run tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts`
Expected: FAIL (`claudeLow.directRequest.model` is `'claude-haiku-4-5-low'`)

- [x] **Step 3: Update `src/services/directPreprocessor.ts`, `src/services/geminiProxyConverter.ts`, and `config/defaultConfig.json`**

In `src/services/directPreprocessor.ts`:
- Import `applyThinkingConfig, parseModelEffortSuffix` from `./modelThinkingHelper`.
- In `preprocessClaudeDirectRequest`:
  ```typescript
  const thinkingInfo = parseModelEffortSuffix(cleanModelName);
  ...
  if (thinkingInfo.effortLevel) {
    directRequest.model = thinkingInfo.baseModel;
    directRequest.output_config = {
      ...(directRequest.output_config || {}),
      effort: thinkingInfo.effortLevel,
    };
  } else {
    directRequest.model = cleanModelName;
  }
  ```
- In `preprocessGeminiDirectRequest`:
  ```typescript
  const thinkingInfo = parseModelEffortSuffix(targetModel);
  const finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : targetModel;
  ...
  if (thinkingInfo.effortLevel) {
    const genConfig =
      modifiedBody.generationConfig &&
      typeof modifiedBody.generationConfig === 'object' &&
      !Array.isArray(modifiedBody.generationConfig)
        ? { ...(modifiedBody.generationConfig as Record<string, unknown>) }
        : {};
    modifiedBody.generationConfig = applyThinkingConfig(genConfig, thinkingInfo.effortLevel);
  }
  ```

In `src/services/geminiProxyConverter.ts`:
- Import `applyThinkingConfig, resolveThinkingBudget, ThinkingEffortLevel` from `./modelThinkingHelper`.
- Resolve effort from `claudeReq.output_config?.effort` (`'low' | 'medium' | 'high'`) or `options?.isHighEffort` (`'high'`).
- If an effort level is present or `claudeReq.thinking?.type === 'enabled'`, compute `budgetTokens`: use explicit `claudeReq.thinking.budget_tokens` if it is a number, otherwise `effortLevel ? resolveThinkingBudget(effortLevel) : 24576`, and call `applyThinkingConfig(generationConfig as Record<string, unknown>, budgetTokens)`.

In `config/defaultConfig.json`:
- Simplify `effortModelMappings` entries to direct string values (removing `"strategy": "least-used"`).

- [x] **Step 4: Run Vitest to verify Task 2 tests pass**

Run: `npx vitest run tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts tests/configManager.test.ts`
Expected: PASS

- [x] **Step 5: Commit Task 2**

```bash
git add src/services/directPreprocessor.ts src/services/geminiProxyConverter.ts config/defaultConfig.json tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts
git commit -m "feat(preprocessor): apply low/medium/high effort budgets across Claude and Gemini protocols"
```

---

### Task 3: Frontend Model Name Normalization & Mapping Effort Helpers

**Files:**
- Modify: `ui/src/utils/modelHelpers.ts:1-4,93-108`
- Modify: `ui/src/utils/mappingHelpers.ts:1-93`
- Test: `tests/modelHelpers.test.ts`
- Create: `tests/mappingHelpers.test.ts`

**Interfaces:**
- Produces (from `ui/src/utils/modelHelpers.ts`):
  - `export type ModelEffortSuffix = 'low' | 'medium' | 'high'`
  - `export interface NormalizedModelInfo { baseModel: string; isHigh: boolean; effortLevel: ModelEffortSuffix | null }`
  - `export function normalizeModelName(rawModel: string): NormalizedModelInfo`
- Produces (from `ui/src/utils/mappingHelpers.ts`):
  - `export type MappingEffortLevel = 'low' | 'medium' | 'high'`
  - `export function detectTargetEffortSuffix(target: string): MappingEffortLevel | null`
  - `export function toggleTargetEffortSuffix(target: string, level: MappingEffortLevel): string`
  - `export function parseMappingsObjectToEntries(mappings: Record<string, unknown>): MappingEntry[]`
  - `export function serializeEntriesToMappingsObject(entries: MappingEntry[]): Record<string, string | string[]>`

- [x] **Step 1: Write the failing unit tests in `tests/modelHelpers.test.ts` and `tests/mappingHelpers.test.ts`**

In `tests/modelHelpers.test.ts`, update tests to verify `-low`, `-medium`, and `-high` are all stripped by `normalizeModelName`, `formatCompactModelLabel`, `aggregateModelStats`, and `extractTopModelsUsage`:

```typescript
    expect(formatCompactModelLabel('gemini-3.8-flash-low')).toBe('3.8-flash');
    expect(formatCompactModelLabel('gemini-3.8-flash-medium')).toBe('3.8-flash');
    expect(formatCompactModelLabel('gemini-3.8-flash-high')).toBe('3.8-flash');
```

And in `extractTopModelsUsage` test in `tests/modelHelpers.test.ts`, include `'gemini-3.7-flash-low': 10` and `'gemini-3.8-flash-medium': 15` to verify they aggregate into `'gemini-3.7-flash'` and `'gemini-3.8-flash'`.

Create `tests/mappingHelpers.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import {
  detectTargetEffortSuffix,
  toggleTargetEffortSuffix,
  parseMappingsObjectToEntries,
  serializeEntriesToMappingsObject,
} from '../ui/src/utils/mappingHelpers';

describe('mappingHelpers', () => {
  it('detectTargetEffortSuffix identifies uniform low/medium/high suffixes across single and multi-target strings', () => {
    expect(detectTargetEffortSuffix('gemini-2.5-pro-low')).toBe('low');
    expect(detectTargetEffortSuffix('gemini-2.5-pro-medium')).toBe('medium');
    expect(detectTargetEffortSuffix('gemini-2.5-pro-HIGH')).toBe('high');
    expect(detectTargetEffortSuffix('gemini-2.5-pro')).toBeNull();
    expect(detectTargetEffortSuffix('')).toBeNull();
    expect(detectTargetEffortSuffix('-high')).toBeNull();
    expect(detectTargetEffortSuffix('model-a-low, model-b-low')).toBe('low');
    expect(detectTargetEffortSuffix('model-a-low, model-b-high')).toBeNull();
  });

  it('toggleTargetEffortSuffix switches suffixes or strips when clicking active level on single and multi-target strings', () => {
    // Add suffix to plain model
    expect(toggleTargetEffortSuffix('gemini-2.5-pro', 'low')).toBe('gemini-2.5-pro-low');
    // Switch from -low to -medium
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-low', 'medium')).toBe('gemini-2.5-pro-medium');
    // Switch from -medium to -high
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-medium', 'high')).toBe('gemini-2.5-pro-high');
    // Toggle off when clicking active level
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-high', 'high')).toBe('gemini-2.5-pro');

    // Multi-target batch switch and toggle off
    expect(toggleTargetEffortSuffix('model-a-high, model-b', 'low')).toBe(
      'model-a-low, model-b-low'
    );
    expect(toggleTargetEffortSuffix('model-a-low, model-b-low', 'low')).toBe('model-a, model-b');
    expect(toggleTargetEffortSuffix('   ', 'high')).toBe('');
  });

  it('serializeEntriesToMappingsObject outputs clean string or string[] values without strategy', () => {
    const entries = parseMappingsObjectToEntries({
      'gemini-pro-latest': { target: 'gemini-3.8-flash-high', strategy: 'least-used' },
      'claude-sonnet': { targets: ['model-a-low', 'model-b-low'], strategy: 'weighted' },
    });
    const serialized = serializeEntriesToMappingsObject(entries);
    expect(serialized).toEqual({
      'gemini-pro-latest': 'gemini-3.8-flash-high',
      'claude-sonnet': ['model-a-low', 'model-b-low'],
    });
  });
});
```

- [x] **Step 2: Run Vitest to verify the tests fail**

Run: `npx vitest run tests/modelHelpers.test.ts tests/mappingHelpers.test.ts`
Expected: FAIL (`detectTargetEffortSuffix is not a function`)

- [x] **Step 3: Implement updates in `ui/src/utils/modelHelpers.ts` and `ui/src/utils/mappingHelpers.ts`**

In `ui/src/utils/modelHelpers.ts`:
- Update `normalizeModelName(rawModel: string): NormalizedModelInfo` to match `/^(.+)-(low|medium|high)$/i` on `rawModel.trim()`. If matched and `match[1].trim().length > 0`, return `{ baseModel: match[1].trim(), effortLevel, isHigh: effortLevel === 'high' }`; if `!rawModel || !rawModel.trim()` return `{ baseModel: 'unknown', isHigh: false, effortLevel: null }`; otherwise return `{ baseModel: rawModel.trim(), isHigh: false, effortLevel: null }`.

In `ui/src/utils/mappingHelpers.ts`:
- Implement `detectTargetEffortSuffix(target: string): MappingEffortLevel | null` and `toggleTargetEffortSuffix(target: string, level: MappingEffortLevel): string`.
- Update `serializeEntriesToMappingsObject(entries: MappingEntry[]): Record<string, string | string[]>` so single targets serialize as `obj[source] = parts[0]` (or `targetTrimmed`) and multi-targets serialize as `obj[source] = parts`, omitting `strategy`.

- [x] **Step 4: Run Vitest to verify Task 3 tests pass**

Run: `npx vitest run tests/modelHelpers.test.ts tests/mappingHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit Task 3**

```bash
git add ui/src/utils/modelHelpers.ts ui/src/utils/mappingHelpers.ts tests/modelHelpers.test.ts tests/mappingHelpers.test.ts
git commit -m "feat(ui): normalize low/medium/high model suffixes and add effort toggle helpers"
```

---

### Task 4: `ConfigModal` `[L | M | H]` Segmented Control & Strategy Removal

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:638-646`
- Modify: `ui/src/i18n/locales/en.ts:655-663`
- Modify: `ui/src/components/ConfigModal.tsx:56-64,295-304,478-509,2175-2211`

**Interfaces:**
- Consumes (from `ui/src/utils/mappingHelpers.ts`):
  - `detectTargetEffortSuffix`, `toggleTargetEffortSuffix`, `MappingEffortLevel`

- [x] **Step 1: Add i18n tooltip keys in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

In `ui/src/i18n/locales/zh.ts` (under `config:`):
```typescript
    effortLowTooltip: '切换 Low 思考档位 (-low, thinkingBudget: 1024)',
    effortMediumTooltip: '切换 Medium 思考档位 (-medium, thinkingBudget: 8192)',
    effortHighTooltip: '切换 High 思考档位 (-high, thinkingBudget: 24576)',
```

In `ui/src/i18n/locales/en.ts` (under `config:`):
```typescript
    effortLowTooltip: 'Toggle Low thinking effort (-low, thinkingBudget: 1024)',
    effortMediumTooltip: 'Toggle Medium thinking effort (-medium, thinkingBudget: 8192)',
    effortHighTooltip: 'Toggle High thinking effort (-high, thinkingBudget: 24576)',
```

- [x] **Step 2: Update `ui/src/components/ConfigModal.tsx` to remove strategy selector and render `[L | M | H]` capsule**

In `ui/src/components/ConfigModal.tsx`:
- Import `detectTargetEffortSuffix`, `toggleTargetEffortSuffix`, and `type MappingEffortLevel` from `../utils/mappingHelpers`.
- Remove unused `strategyOptions` `useMemo`.
- Replace `handleToggleHigh` with:
  ```typescript
  const handleToggleEffort = (id: string, target: string, level: MappingEffortLevel) => {
    const newTarget = toggleTargetEffortSuffix(target, level);
    handleEntryChange(id, 'target', newTarget);
  };
  ```
- In the mapping row action bar (`activeTab === 'mappings'`), remove the strategy `<CustomSelect>` and the old `HIGH` button, and render the compact 3-button segmented control `[L | M | H]` next to the delete button:
  ```tsx
  <div
    className="inline-flex items-center rounded-lg p-0.5 bg-black/[0.04] dark:bg-white/[0.05] border border-[var(--border-subtle)] shrink-0"
    role="group"
    aria-label="Thinking effort level"
  >
    {(['low', 'medium', 'high'] as const).map((lvl) => {
      const activeEffort = detectTargetEffortSuffix(entry.target);
      const isSelected = activeEffort === lvl;
      const shortText = lvl === 'low' ? 'L' : lvl === 'medium' ? 'M' : 'H';
      const tooltipKey =
        lvl === 'low'
          ? 'config.effortLowTooltip'
          : lvl === 'medium'
            ? 'config.effortMediumTooltip'
            : 'config.effortHighTooltip';
      const activeClass =
        lvl === 'low'
          ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/40 shadow-2xs'
          : lvl === 'medium'
            ? 'bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 border-indigo-500/40 shadow-2xs'
            : 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border-amber-500/40 shadow-2xs';

      return (
        <button
          key={lvl}
          type="button"
          data-testid={`mapping-effort-${lvl}-${index}`}
          onClick={() => handleToggleEffort(entry.id, entry.target, lvl)}
          disabled={!entry.target.trim()}
          title={t(tooltipKey)}
          className={`h-6 sm:h-7 w-6 sm:w-7 text-[10px] sm:text-[11px] font-mono font-bold rounded-md transition-all border flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            isSelected
              ? activeClass
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5'
          }`}
        >
          {shortText}
        </button>
      );
    })}
  </div>
  ```

- [x] **Step 3: Run full verification pipeline (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck` passes with 0 errors
- `npm run format:check` reports `All matched files use Prettier code style!`
- `npm test` passes all test suites
- `npm run build` succeeds

- [x] **Step 4: Commit Task 4**

```bash
git add ui/src/components/ConfigModal.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "feat(ui): replace mapping strategy and HIGH button with [L|M|H] effort selector"
```
