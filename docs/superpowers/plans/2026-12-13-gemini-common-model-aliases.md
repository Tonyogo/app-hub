# Common Model Aliases & Preset-Driven Gemini Models List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the `playgroundModels` UI section to "常用模型别名 / Common Model Aliases" and make `GET /v1beta/models` (when `geminiModelsThinkingTiersOnly` is enabled) build its 4-tier thinking model list strictly from `config.playgroundModels` in configured order, inheriting upstream metadata directly or via `modelMappings` and synthesizing standard Gemini metadata otherwise.

**Architecture:** Keep the Layer 4 pure transformation in `src/services/modelThinkingHelper.ts` (`expandGeminiModelsWithThinkingTiers`) driven directly by `presetModels` rather than filtering upstream results, accepting an optional read-only `resolveMappedTarget` callback so `src/routes/geminiDirectRoutes.ts` can resolve `config.modelMappings` without I/O or advancing round-robin counters. Keep the `playgroundModels` JSON key intact for KV backward compatibility while updating Settings copy in `ConfigModal.tsx` and both locale dictionaries.

**Tech Stack:** TypeScript (strict, zero `any`), Cloudflare Workers / Hono, React 18, Vitest, Prettier, Vite.

**Spec:** Approved in-chat Bounded design from this session (renaming `playgroundModels` UI to "常用模型别名 / Common Model Aliases" and generating `GET /v1beta/models` strictly from configured aliases in order with 3-tier metadata fallback and `nextPageToken` removal).

## Global Constraints

- Do not introduce `any` in any new or modified code; declare explicit return types on public functions (`AGENTS.md` Constraint 3).
- Keep the persisted JSON config key `playgroundModels` unchanged for Cloudflare KV (`runtime_config`) backward compatibility.
- Keep `src/services/modelThinkingHelper.ts` strictly Layer 4 pure (zero I/O, no `fetch`, no KV/D1 access, no input mutation).
- Never advance `DirectPreprocessor` round-robin counters when resolving metadata for `GET /v1beta/models` (`advanceCounter = false`).
- Preserve zero-blocking streaming TTFB on generation endpoints and keep `passthrough` upstream mode + non-2xx responses untouched.
- Verify with `npm run format && npm run check && npm run build` (Worker + UI `tsc --noEmit`, Prettier, all Vitest suites, Vite build).

## Review Focus

- Upstream `/v1beta/models` returns models with zero overlap against `config.playgroundModels` (or an empty `models: []`) -> must still output all configured `playgroundModels` expanded to 4 tiers in configured order with standard default Gemini metadata (`version`, `inputTokenLimit`, `outputTokenLimit`, `supportedGenerationMethods`) rather than leaking raw upstream models.
- Upstream `/v1beta/models` includes `nextPageToken` -> must omit `nextPageToken` from the rewritten response so AGY CLI / Gemini SDKs do not paginate page 2 and merge raw upstream models back into the picker.
- A configured alias maps through `config.modelMappings` to a suffixed upstream model (e.g. `gemini-pro-latest` -> `gemini-3.8-flash-high`) while upstream lists `models/gemini-3.8-flash` -> must inherit metadata from `models/gemini-3.8-flash`, keep `displayName` anchored to the alias (`gemini-pro-latest (Low)` etc.), and leave multi-target round-robin counters unchanged.
- `config.playgroundModels` contains an explicitly suffixed model (e.g. `gemini-4-latest-xhigh`) or case/`models/`-prefix duplicates -> suffixed entries must emit once as `models/gemini-4-latest-xhigh` without double-suffixing (`-xhigh-low`), and duplicates must be skipped cleanly.
- `geminiModelsThinkingTiersOnly` is `false`, upstream node type is `passthrough`, `config.playgroundModels` is empty, or upstream returns a non-2xx error / non-JSON body -> response must pass through verbatim without alteration or throwing.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/services/modelThinkingHelper.ts` | Pure preset-driven expansion (`expandGeminiModelsWithThinkingTiers`), `ExpandGeminiModelsOptions`, and `DEFAULT_SYNTHETIC_GEMINI_MODEL_METADATA`. |
| `src/routes/geminiDirectRoutes.ts` | Passes read-only `resolveMappedTarget` callback (backed by `directPreprocessor.getModelMappingInfo(..., config, false)`) into `expandGeminiModelsWithThinkingTiers` on `GET /v1beta/models`. |
| `ui/src/i18n/locales/zh.ts`, `ui/src/i18n/locales/en.ts`, `ui/src/components/ConfigModal.tsx` | Renames `playgroundModels` section to "常用模型别名 / Common Model Aliases" and updates toggle copy to match strict alias-order expansion. |
| `tests/configManager.test.ts` | Unit tests for preset-driven expansion, 3-tier metadata inheritance, explicit-suffix handling, deduplication, and `nextPageToken` stripping. |
| `tests/workerRoutes.test.ts` | Route integration tests for strict alias-order `GET /v1beta/models`, mapped metadata inheritance, counter invariance, toggle-off raw forwarding, `passthrough`, and non-2xx passthrough. |
| `tests/configModalHelpers.test.ts` | Lightweight regression check verifying renamed i18n keys and `ConfigModal` wiring. |

---

### Task 1: Refactor `expandGeminiModelsWithThinkingTiers` to Preset-Driven Alias Expansion

**Files:**
- Modify: `src/services/modelThinkingHelper.ts:187-285`
- Test: `tests/configManager.test.ts:365-465`

**Interfaces:**
- Consumes: `parseModelEffortSuffix(model?: string): ModelEffortInfo`, `THINKING_TIER_DESCRIPTORS` (already in `src/services/modelThinkingHelper.ts`).
- Produces:
  ```ts
  export interface ExpandGeminiModelsOptions {
    resolveMappedTarget?: (alias: string) => string | undefined;
  }

  export const DEFAULT_SYNTHETIC_GEMINI_MODEL_METADATA: Readonly<Record<string, unknown>> = {
    version: '001',
    inputTokenLimit: 1048576,
    outputTokenLimit: 65536,
    supportedGenerationMethods: ['generateContent', 'countTokens'],
  };

  export function expandGeminiModelsWithThinkingTiers(
    rawBody: unknown,
    presetModels?: readonly string[],
    options?: ExpandGeminiModelsOptions
  ): { data: unknown; changed: boolean };
  ```

- [ ] **Step 1: Write the failing unit tests in `tests/configManager.test.ts`**

Replace the existing `expandGeminiModelsWithThinkingTiers` test block in `tests/configManager.test.ts` so it asserts:
1. Output strictly follows `presetModels` order even when upstream returns completely different models or empty `models: []`:
   - Given `upstreamPayload = { models: [{ name: 'models/gemini-3.8-flash', version: '002', displayName: 'Gemini 3.8 Flash', inputTokenLimit: 2000000, outputTokenLimit: 32768, supportedGenerationMethods: ['generateContent'], thinking: true }, { name: 'models/gemini-flash-latest', version: '001', displayName: 'Gemini Flash Latest', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent', 'countTokens'] }], nextPageToken: 'page-token-2' }`
   - And `presetModels = ['models/gemini-pro-latest', 'gemini-flash-latest', 'GEMINI-FLASH-LATEST', 'gemini-4-latest', 'gemini-custom-xhigh']`
   - And `options = { resolveMappedTarget: (alias) => (alias === 'gemini-pro-latest' ? 'gemini-3.8-flash' : undefined) }`
   - Assert `expanded.changed === true`, `data.nextPageToken === undefined`, and `data.models.map((m) => m.name)` equals:
     - `'models/gemini-pro-latest-low'`, `'models/gemini-pro-latest-medium'`, `'models/gemini-pro-latest-high'`, `'models/gemini-pro-latest-xhigh'`
     - `'models/gemini-flash-latest-low'`, `'models/gemini-flash-latest-medium'`, `'models/gemini-flash-latest-high'`, `'models/gemini-flash-latest-xhigh'`
     - `'models/gemini-4-latest-low'`, `'models/gemini-4-latest-medium'`, `'models/gemini-4-latest-high'`, `'models/gemini-4-latest-xhigh'`
     - `'models/gemini-custom-xhigh'` (explicitly suffixed entry emitted once without double-suffixing)
2. Metadata inheritance checks:
   - `gemini-pro-latest-low` inherits `inputTokenLimit: 2000000`, `outputTokenLimit: 32768`, `version: '002'`, `thinking: true` from mapped upstream `models/gemini-3.8-flash`, while `displayName` is `'gemini-pro-latest (Low)'` (anchored to alias, NOT `'Gemini 3.8 Flash (Low)'`).
   - `gemini-flash-latest-high` directly matched upstream `models/gemini-flash-latest`, so `displayName` is `'Gemini Flash Latest (High)'`.
   - `gemini-4-latest-xhigh` had no direct or mapped upstream match, so it receives `DEFAULT_SYNTHETIC_GEMINI_MODEL_METADATA` plus `name: 'models/gemini-4-latest-xhigh'` and `displayName: 'gemini-4-latest (XHigh)'`.
   - `gemini-custom-xhigh` receives default metadata with `name: 'models/gemini-custom-xhigh'` and `displayName: 'gemini-custom-xhigh'`.
3. Zero-overlap upstream (`{ models: [{ name: 'models/gemini-2.5-pro' }], nextPageToken: 'p2' }`) and empty upstream (`{ models: [] }`) with `['gemini-pro-latest']` both return `changed: true`, `nextPageToken: undefined`, and the 4 `models/gemini-pro-latest-*` entries with synthetic defaults.
4. Guard cases return `{ data: rawBody, changed: false }`: empty `presetModels: []`, non-object/array `rawBody`, or payload missing `models` array (`{ error: 'bad' }`).

- [ ] **Step 2: Run the unit test to verify it fails**

Run: `npx vitest run tests/configManager.test.ts`
Expected: FAIL because `expandGeminiModelsWithThinkingTiers` currently filters upstream models, preserves `nextPageToken`, and does not accept `options.resolveMappedTarget` or synthesize missing presets.

- [ ] **Step 3: Implement preset-driven `expandGeminiModelsWithThinkingTiers` in `src/services/modelThinkingHelper.ts`**

Export `ExpandGeminiModelsOptions` and `DEFAULT_SYNTHETIC_GEMINI_MODEL_METADATA`, and update `expandGeminiModelsWithThinkingTiers(rawBody, presetModels, options)` as follows:
1. Validate `rawBody` is a non-null plain object with `Array.isArray(bodyObj.models)` and `presetModels` is a non-empty array; otherwise return `{ data: rawBody, changed: false }`.
2. Index upstream `bodyObj.models` into `upstreamById: Map<string, Record<string, unknown>>` keyed by `normalizeGeminiModelIdLower(entry.name)` (keeping first occurrence).
3. Iterate `presetModels` in order:
   - Trim and strip leading `models/` (`bareAlias`); skip empty strings.
   - Deduplicate aliases via `seenAliases` (`bareAlias.toLowerCase()`).
   - Resolve metadata source:
     - `directMatch = upstreamById.get(bareLower)`
     - If `!directMatch && options?.resolveMappedTarget`: call `mapped = options.resolveMappedTarget(bareAlias)`; if non-empty, look up `mappedMatch = upstreamById.get(normalizeGeminiModelIdLower(parseModelEffortSuffix(mapped).baseModel || mapped))`.
     - Base record `template = directMatch ?? mappedMatch ?? DEFAULT_SYNTHETIC_GEMINI_MODEL_METADATA`.
     - For `directMatch`, `baseDisplayName = typeof directMatch.displayName === 'string' && directMatch.displayName.trim() ? directMatch.displayName.trim() : bareAlias`. For `mappedMatch` or synthetic fallback, `baseDisplayName = bareAlias`.
   - If `parseModelEffortSuffix(bareAlias).effortLevel !== null`:
     - Emit single item `{ ...template, name: `models/${bareAlias}`, displayName: directMatch && typeof directMatch.displayName === 'string' && directMatch.displayName.trim() ? directMatch.displayName.trim() : bareAlias }` (guarding with `emittedNames`).
   - Otherwise, for each `tier` in `THINKING_TIER_DESCRIPTORS`:
     - `suffixedBare = `${bareAlias}-${tier.suffix}``; skip if `emittedNames` already has `suffixedBare.toLowerCase()`.
     - Push `{ ...template, name: `models/${suffixedBare}`, displayName: `${baseDisplayName} (${tier.displayLabel})` }`.
4. If `expandedModels.length === 0`, return `{ data: rawBody, changed: false }`.
5. Build response copy without `nextPageToken`: destructure `const { nextPageToken: _omitted, ...restBody } = bodyObj;` and return `{ data: { ...restBody, models: expandedModels }, changed: true }`.

- [ ] **Step 4: Run the unit test to verify it passes**

Run: `npx vitest run tests/configManager.test.ts`
Expected: PASS (all tests in `tests/configManager.test.ts` pass).

- [ ] **Step 5: Commit Task 1**

```bash
git add src/services/modelThinkingHelper.ts tests/configManager.test.ts
git commit -m "feat(gemini): drive thinking-tier model list strictly from preset aliases"
```

---

### Task 2: Wire Read-Only Mapped Metadata Lookup in `geminiDirectRoutes.ts` & Update Route Tests

**Files:**
- Modify: `src/routes/geminiDirectRoutes.ts:295-315`
- Test: `tests/workerRoutes.test.ts:1032-1122`, `tests/workerRoutes.test.ts:1220-1385`

**Interfaces:**
- Consumes: `expandGeminiModelsWithThinkingTiers(rawBody, presetModels, options)` from Task 1, `directPreprocessor.getModelMappingInfo(rawModel, config, false)` from `src/services/directPreprocessor.ts`, `parseModelEffortSuffix` from `src/services/modelThinkingHelper.ts`.
- Produces: `GET /v1beta/models` response rewritten according to `config.playgroundModels` order and `config.modelMappings` metadata fallback whenever `config.geminiModelsThinkingTiersOnly !== false` and `!isPassthroughMode`.

- [ ] **Step 1: Write/update failing integration tests in `tests/workerRoutes.test.ts`**

1. In the existing raw-forwarding test at `tests/workerRoutes.test.ts:1032` (`forwards GET /v1beta/models and GET /v1beta/models/:model without attaching a body in direct mode`), pass `{ ...env, GEMINI_MODELS_THINKING_TIERS_ONLY: 'false' }` so the test explicitly verifies raw upstream list forwarding without request-body attachment.
2. Expand the test at `tests/workerRoutes.test.ts:1220` to cover all Review Focus integration scenarios:
   - Configure `presetEnv` with `MODEL_MAPPINGS: JSON.stringify({ 'gemini-pro-latest': { targets: ['gemini-3.8-flash-high', 'gemini-4-argon'], strategy: 'round-robin' } })` and mock upstream `GET /v1beta/models` returning ONLY `models/gemini-3.8-flash` (with `inputTokenLimit: 2000000`, `outputTokenLimit: 32768`, `displayName: 'Gemini 3.8 Flash'`) and `models/gemini-2.5-pro` plus `nextPageToken: 'next-1'` (note: none of `defaultConfig.json`'s 4 aliases exist verbatim in upstream).
   - Call `GET /v1beta/models` with default `presetEnv`:
     - Assert `listBody.nextPageToken === undefined`.
     - Assert `listBody.models.map((m) => m.name)` equals all 16 models in exact `defaultConfig.json.playgroundModels` order (`gemini-flash-lite-latest-*`, `gemini-flash-latest-*`, `gemini-pro-latest-*`, `gemini-4-latest-*`).
     - Assert `gemini-pro-latest-xhigh` inherited `inputTokenLimit: 2000000` and `outputTokenLimit: 32768` from mapped upstream `models/gemini-3.8-flash` while keeping `displayName: 'gemini-pro-latest (XHigh)'`.
     - Assert `gemini-4-latest-low` received synthetic default metadata (`inputTokenLimit: 1048576`, `outputTokenLimit: 65536`, `supportedGenerationMethods: ['generateContent', 'countTokens']`).
     - Assert transaction log detail stored the exact 16-item rewritten list.
   - Verify `GET /v1beta/models` did NOT advance round-robin counter: call `directPreprocessor.resetCounters({ randomizeColdStart: false })` before `GET /v1beta/models`, and assert calling `POST /v1beta/models/gemini-pro-latest-low:generateContent` next still hits `gemini-3.8-flash` (first round-robin target, not second) with `thinkingLevel: 'LOW'`.
   - Verify `GEMINI_MODELS_THINKING_TIERS_ONLY: 'false'` returns the raw upstream list (`['models/gemini-3.8-flash', 'models/gemini-2.5-pro']`) with `nextPageToken: 'next-1'`.
   - Verify `passthrough` mode returns the raw upstream list untouched.
   - Verify upstream 500 error on `GET /v1beta/models` passes through untouched (status 500, original error payload).

- [ ] **Step 2: Run the route tests to verify they fail**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL because `geminiDirectRoutes.ts` does not pass `resolveMappedTarget` yet, so `gemini-pro-latest-xhigh` lacks mapped `inputTokenLimit: 2000000`.

- [ ] **Step 3: Pass read-only `resolveMappedTarget` in `src/routes/geminiDirectRoutes.ts`**

In `src/routes/geminiDirectRoutes.ts` inside `if (shouldInspectModelsList)`, pass the third argument to `expandGeminiModelsWithThinkingTiers`:
```ts
const expanded = expandGeminiModelsWithThinkingTiers(
  parsedModelsBody,
  config.playgroundModels,
  {
    resolveMappedTarget: (alias: string): string | undefined => {
      const resolved = directPreprocessor.getModelMappingInfo(alias, config, false).targetModel;
      if (!resolved) return undefined;
      const base = parseModelEffortSuffix(resolved.replace(/^models\//i, '')).baseModel;
      return base || undefined;
    },
  }
);
```

- [ ] **Step 4: Run the route tests to verify they pass**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: PASS (all tests in `tests/workerRoutes.test.ts` pass).

- [ ] **Step 5: Commit Task 2**

```bash
git add src/routes/geminiDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "feat(gemini): inherit mapped upstream metadata on preset-driven GET /v1beta/models"
```

---

### Task 3: Rename Settings UI Section to "Common Model Aliases" & Run Full Verification

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:633-644`
- Modify: `ui/src/i18n/locales/en.ts:646-658`
- Modify: `ui/src/components/ConfigModal.tsx:2562-2572`
- Test: `tests/configModalHelpers.test.ts`

**Interfaces:**
- Consumes: existing `playgroundModels` and `geminiModelsThinkingTiersOnly` state/API fields in `ConfigModal.tsx` (unchanged keys).
- Produces: updated Chinese & English Settings labels/descriptions for the alias list and Gemini 4-tier toggle.

- [ ] **Step 1: Add failing UI copy/wiring regression test in `tests/configModalHelpers.test.ts`**

Add a test in `tests/configModalHelpers.test.ts` that imports `zh` from `../ui/src/i18n/locales/zh` and `en` from `../ui/src/i18n/locales/en` (and reads `ui/src/components/ConfigModal.tsx`) to assert:
- `zh.config.playgroundModelsTitle === '常用模型别名'`
- `zh.config.playgroundModelsDesc` mentions `AI 对话工作台`, `快捷翻译`, and `AGY`
- `en.config.playgroundModelsTitle === 'Common Model Aliases'`
- `en.config.playgroundModelsDesc` mentions `AI Chat Workbench`, `Quick Translate`, and `AGY`
- `zh.config.geminiModelsThinkingTiersOnlyTitle === 'Gemini 模型列表按别名展开 4 档思考等级'`
- `en.config.geminiModelsThinkingTiersOnlyTitle === 'Expand Aliases into 4 Thinking Tiers for Gemini'`
- `ConfigModal.tsx` renders `data-testid="gemini-models-thinking-tiers-only-toggle"` and fallback label `'常用模型别名'` without the old `'工作台与快捷翻译预设模型'` label.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/configModalHelpers.test.ts`
Expected: FAIL because `zh.ts`, `en.ts`, and `ConfigModal.tsx` still use the old title `'工作台与快捷翻译预设模型'` / `'Playground & Quick Translate Models'`.

- [ ] **Step 3: Update copy in `ui/src/i18n/locales/zh.ts`, `ui/src/i18n/locales/en.ts`, and `ui/src/components/ConfigModal.tsx`**

1. In `ui/src/i18n/locales/zh.ts`:
   - `playgroundModelsTitle: '常用模型别名'`
   - `playgroundModelsDesc: '配置 AI 对话工作台、Agent 圆桌、快捷翻译以及 AGY 等 Gemini 客户端快捷使用的常用模型别名列表（支持自定义映射别名并按当前顺序展示）。'`
   - `playgroundModelsPlaceholder: '输入模型别名（如 gemini-pro-latest），回车或点击添加...'`
   - `playgroundModelsEmpty: '未配置常用模型别名，将自动回退使用系统默认列表。'`
   - `geminiModelsThinkingTiersOnlyTitle: 'Gemini 模型列表按别名展开 4 档思考等级'`
   - `geminiModelsThinkingTiersOnlyDesc: '开启后，GET /v1beta/models 严格按上方常用模型别名列表与顺序返回 -low / -medium / -high / -xhigh 四档模型（隐藏其他上游模型）；关闭时原样透传上游完整列表。'`
2. In `ui/src/i18n/locales/en.ts`:
   - `playgroundModelsTitle: 'Common Model Aliases'`
   - `playgroundModelsDesc: 'Quick-pick model aliases shared by AI Chat Workbench, Agent Roundtable, Quick Translate, and Gemini clients such as AGY CLI (shown in configured order).'`
   - `playgroundModelsPlaceholder: 'Enter model alias (e.g. gemini-pro-latest), press Enter or Add...'`
   - `playgroundModelsEmpty: 'No common model aliases configured; falling back to system defaults.'`
   - `geminiModelsThinkingTiersOnlyTitle: 'Expand Aliases into 4 Thinking Tiers for Gemini'`
   - `geminiModelsThinkingTiersOnlyDesc: 'When enabled, GET /v1beta/models returns the -low / -medium / -high / -xhigh variants strictly in the order of the common model aliases above (hiding other upstream models). When disabled, passes through the raw upstream list.'`
3. In `ui/src/components/ConfigModal.tsx`:
   - Update section comment and fallback text on `t('config.playgroundModelsTitle', '常用模型别名')`.

- [ ] **Step 4: Run full format, typecheck, test, and build verification**

Run: `npm run format && npm run check && npm run build`
Expected:
- Prettier reports `All matched files use Prettier code style!`
- Worker and UI `tsc --noEmit` exit with 0 errors
- All Vitest test files and cases pass
- Vite production UI build succeeds cleanly

- [ ] **Step 5: Commit Task 3**

```bash
git add ui/src/components/ConfigModal.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/configModalHelpers.test.ts
git commit -m "feat(ui): rename preset models setting to Common Model Aliases"
```
