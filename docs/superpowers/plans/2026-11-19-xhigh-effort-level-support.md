# `xhigh` Effort Level & Model Mapping Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `xhigh` (`-xhigh`, `thinkingBudget: 32768`) as the fourth reasoning effort level across backend model thinking/config/proxy translation, default configuration, and frontend effort/mapping UI controls.

**Architecture:** Extend the shared `EffortLevel` / `ThinkingEffortLevel` union (`'low' | 'medium' | 'high' | 'xhigh'`) in `src/types/index.ts`, `src/services/modelThinkingHelper.ts`, and `src/config/configManager.ts`, so both `-xhigh` model suffix stripping and 4-tier `effortModelMappings` hot-reloading work end-to-end across Gemini direct, Claude direct, and Claude-to-Gemini proxy routes. Mirror the 4-tier support in frontend utilities (`mappingHelpers.ts`, `modelHelpers.ts`) and components (`EffortSelector.tsx`, `ConfigModal.tsx`, `App.tsx`, `zh.ts`, `en.ts`).

**Tech Stack:** TypeScript, Hono (Cloudflare Workers & Node.js), React 18, Tailwind CSS, Vitest, Prettier.

**Spec:** Approved Bounded Design (Option 1) in chat: support `xhigh` in both global `effortModelMappings` (4 tiers) and `-xhigh` model suffix / `XH` rule toggle with `thinkingBudget: 32768`.

## Global Constraints

- Follow `AGENTS.md` Constraint 3: zero `any` added to new or updated TypeScript signatures; centralize domain types (`EffortLevel`) in `src/types/index.ts`.
- Keep `parseModelEffortSuffix` and `detectTargetEffortSuffix` case-insensitive on `-xhigh` and reject bare `'-xhigh'` (empty base model).
- Preserve backward compatibility for existing `KV` / `data/config.json` configs that only contain `low | medium | high` in `effortModelMappings` by falling back cleanly to `defaultConfig.json`'s `xhigh` mapping.
- All code must pass `npm run format:check`, `npm run typecheck`, `npm test`, and `npm --prefix ui run build`.

## Review Focus

- Regex matching `^(.+)-(low|medium|xhigh|high)$/i` must parse `gemini-4-argon-xhigh` as `{ baseModel: 'gemini-4-argon', effortLevel: 'xhigh', isHigh: false }` (not `'gemini-4-argon-x'` + `'high'`), and treat bare `'-xhigh'` as having no suffix (`effortLevel: null`).
- Existing `KV` / `data/config.json` objects missing `effortModelMappings.xhigh` must hydrate `xhigh` from `config/defaultConfig.json` rather than overwriting it with `{}` or throwing at runtime.
- `geminiProxyConverter.ts` receiving `output_config: { effort: 'xhigh' }` (from Claude direct preprocessing of `-xhigh` or direct client input) must inject `thinkingConfig: { includeThoughts: true, thinkingBudget: 32768 }`.
- `ConfigModal.tsx` must persist `effortModelMappings.xhigh` on save, detect dirty state changes in `xhigh`, revert `xhigh` on reset, and toggle `-xhigh` via the `XH` rule button without leaving double suffixes (`-high-xhigh`).
- `EffortSelector.tsx` and `App.tsx` must accept `effortLevel: 'xhigh'` from `/api/admin/status` / `/api/admin/config` without falling back to `'medium'`, and render 4 signal bars cleanly.

---

### Task 1: Backend `xhigh` Types, Suffix Parsing, Thinking Budget, Config & Proxy Support

**Files:**
- Modify: `src/types/index.ts:3`
- Modify: `src/services/modelThinkingHelper.ts:1-40`
- Modify: `src/services/geminiProxyConverter.ts:964-975`
- Modify: `src/config/configManager.ts:20-35,245-280,580-595`
- Modify: `config/defaultConfig.json:21-38`
- Test: `tests/configManager.test.ts`
- Test: `tests/directPreprocessor.test.ts`
- Test: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Consumes: `RuntimeConfig`, `EffortLevel`, `EffortModelMappings` from `src/types/index.ts`.
- Produces:
  - `EffortLevel = 'low' | 'medium' | 'high' | 'xhigh'` in `src/types/index.ts`.
  - `ThinkingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh'` and `THINKING_BUDGET_BY_EFFORT = { low: 1024, medium: 8192, high: 24576, xhigh: 32768 }` in `src/services/modelThinkingHelper.ts`.
  - `VALID_EFFORT_LEVELS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh']` in `src/config/configManager.ts`.

- [x] **Step 1: Write failing tests in `tests/configManager.test.ts`, `tests/directPreprocessor.test.ts`, and `tests/geminiProxyConverter.test.ts`**

1. Update `tests/configManager.test.ts` (around lines 27-83 and add an `effortModelMappings.xhigh` hydration & `updateConfig({ effortLevel: 'xhigh' })` check):

```ts
    expect(parseModelEffortSuffix('gemini-2.5-pro-XHIGH')).toEqual({
      baseModel: 'gemini-2.5-pro',
      effortLevel: 'xhigh',
      isHigh: false,
    });
    expect(parseModelEffortSuffix('-xhigh')).toEqual({
      baseModel: '-xhigh',
      effortLevel: null,
      isHigh: false,
    });
    expect(parseModelThinkingSuffix('gemini-2.5-pro-xhigh')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: false,
    });
    expect(THINKING_BUDGET_BY_EFFORT).toEqual({
      low: 1024,
      medium: 8192,
      high: 24576,
      xhigh: 32768,
    });
    expect(applyThinkingConfig({}, 'xhigh').thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 32768,
    });
```

And add a test verifying `configManager.getConfig` and `configManager.updateConfig` support `effortLevel: 'xhigh'` and fall back cleanly to `defaultConfigJson.effortModelMappings.xhigh` when KV only has `low/medium/high`:

```ts
  it('supports xhigh effortLevel updates and hydrates missing xhigh effortModelMappings from defaultConfigJson', async () => {
    const kv = new Map<string, string>([
      [
        'runtime_config',
        JSON.stringify({
          effortLevel: 'xhigh',
          effortModelMappings: {
            low: { a: 'b-low' },
            medium: { a: 'b-medium' },
            high: { a: 'b-high' },
          },
        }),
      ],
    ]);
    const mockEnv = {
      CONFIG_KV: {
        get: async (k: string) => kv.get(k) ?? null,
        put: async (k: string, v: string) => {
          kv.set(k, v);
        },
        delete: async (k: string) => {
          kv.delete(k);
        },
      } as unknown as KVNamespace,
    };

    const cfg = await configManager.getConfig(mockEnv);
    expect(cfg.effortLevel).toBe('xhigh');
    expect(cfg.effortModelMappings.xhigh).toEqual(defaultConfigJson.effortModelMappings.xhigh);
    expect(cfg.modelMappings).toEqual(defaultConfigJson.effortModelMappings.xhigh);

    const updated = await configManager.updateConfig(mockEnv, {
      modelMappings: { 'gemini-pro-latest': 'gemini-4-argon-xhigh' },
    });
    expect(updated.effortModelMappings.xhigh).toEqual({
      'gemini-pro-latest': 'gemini-4-argon-xhigh',
    });
  });
```

2. Add `-xhigh` assertions to `tests/directPreprocessor.test.ts` (around line 99):

```ts
    const claudeXhigh = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-sonnet-4-5-xhigh', messages: [{ role: 'user', content: 'hi' }] },
      cfg
    );
    expect(claudeXhigh.directRequest.model).toBe('claude-sonnet-4-5');
    expect(claudeXhigh.directRequest.output_config).toEqual({ effort: 'xhigh' });

    const gemXhigh = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-xhigh:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemXhigh.targetPath).toBe('v1beta/models/gemini-2.5-pro:generateContent');
    expect(gemXhigh.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 32768,
    });
```

3. Add `output_config: { effort: 'xhigh' }` assertion in `tests/geminiProxyConverter.test.ts` (around line 497):

```ts
    const xhighRes = convertClaudeToGeminiRequest({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'hi' }],
      output_config: { effort: 'xhigh' },
    });
    expect(xhighRes.generationConfig?.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 32768,
    });
```

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/configManager.test.ts tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts`
Expected: FAIL because `xhigh` / `-xhigh` is not yet recognized in `EffortLevel`, `THINKING_BUDGET_BY_EFFORT`, `parseModelEffortSuffix`, `configManager`, or `geminiProxyConverter`.

- [x] **Step 3: Implement backend `xhigh` support**

1. `src/types/index.ts:3`: update `export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh';`.
2. `src/services/modelThinkingHelper.ts`:
   - Update `ThinkingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh'`.
   - Update `THINKING_BUDGET_BY_EFFORT` to include `xhigh: 32768`.
   - Update `parseModelEffortSuffix` regex to `/^(.+)-(low|medium|xhigh|high)$/i`.
3. `src/services/geminiProxyConverter.ts:966`: include `rawEffort === 'xhigh'` when resolving `effortLevel`.
4. `src/config/configManager.ts`:
   - Update `VALID_EFFORT_LEVELS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh']`.
   - Update `normalizeEffortLevel` condition to accept `'xhigh'`.
   - Initialize `xhigh: {}` in `normalizeEffortModelMappings` and in `updateConfig` fallback object (`{ low: {}, medium: {}, high: {}, xhigh: {} }`).
5. `config/defaultConfig.json`: add `"xhigh"` entry inside `effortModelMappings`:
   ```json
    "xhigh": {
      "gemini-pro-latest": "gemini-4-argon-xhigh",
      "gemini-flash-latest": "gemini-3.8-flash-xhigh",
      "gemini-flash-lite-latest": "gemini-3.5-flash-lite"
    }
   ```

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/configManager.test.ts tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/types/index.ts src/services/modelThinkingHelper.ts src/services/geminiProxyConverter.ts src/config/configManager.ts config/defaultConfig.json tests/configManager.test.ts tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts
git commit -m "feat(effort): add xhigh effort level and -xhigh thinking budget (32768) support"
```

---

### Task 2: Frontend `xhigh` Suffix Utilities (`mappingHelpers.ts`, `modelHelpers.ts`) & i18n

**Files:**
- Modify: `ui/src/utils/mappingHelpers.ts:1-70`
- Modify: `ui/src/utils/modelHelpers.ts:1,95-121`
- Modify: `ui/src/i18n/locales/zh.ts:675-682,820-840`
- Modify: `ui/src/i18n/locales/en.ts:690-698,841-861`
- Test: `tests/mappingHelpers.test.ts`
- Test: `tests/modelHelpers.test.ts`

**Interfaces:**
- Consumes: none.
- Produces:
  - `MappingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh'` and `-xhigh` detection/toggling in `detectTargetEffortSuffix` and `toggleTargetEffortSuffix` (`ui/src/utils/mappingHelpers.ts`).
  - `ModelEffortSuffix = 'low' | 'medium' | 'high' | 'xhigh'` and `-xhigh` stripping in `normalizeModelName` (`ui/src/utils/modelHelpers.ts`).
  - i18n keys `effort.xhigh`, `effort.xhighShort`, `effort.xhighDesc`, and `config.effortXhighTooltip` in `zh.ts` and `en.ts`.

- [x] **Step 1: Write failing tests in `tests/mappingHelpers.test.ts` and `tests/modelHelpers.test.ts`**

1. In `tests/mappingHelpers.test.ts`, add assertions for `-xhigh`:

```ts
    expect(detectTargetEffortSuffix('gemini-2.5-pro-xhigh')).toBe('xhigh');
    expect(detectTargetEffortSuffix('gemini-2.5-pro-XHIGH')).toBe('xhigh');
    expect(detectTargetEffortSuffix('-xhigh')).toBeNull();
    expect(detectTargetEffortSuffix('model-a-xhigh, model-b-xhigh')).toBe('xhigh');
    expect(detectTargetEffortSuffix('model-a-high, model-b-xhigh')).toBeNull();

    expect(toggleTargetEffortSuffix('gemini-2.5-pro', 'xhigh')).toBe('gemini-2.5-pro-xhigh');
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-high', 'xhigh')).toBe('gemini-2.5-pro-xhigh');
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-xhigh', 'xhigh')).toBe('gemini-2.5-pro');
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-xhigh', 'low')).toBe('gemini-2.5-pro-low');
```

2. In `tests/modelHelpers.test.ts`, add a `normalizeModelName` test covering `-xhigh`:

```ts
  it('normalizeModelName strips -low, -medium, -high, and -xhigh suffixes accurately', () => {
    expect(normalizeModelName('gemini-4-argon-xhigh')).toEqual({
      baseModel: 'gemini-4-argon',
      isHigh: false,
      effortLevel: 'xhigh',
    });
    expect(normalizeModelName('gemini-4-argon-XHIGH')).toEqual({
      baseModel: 'gemini-4-argon',
      isHigh: false,
      effortLevel: 'xhigh',
    });
    expect(normalizeModelName('gemini-2.5-pro-high')).toEqual({
      baseModel: 'gemini-2.5-pro',
      isHigh: true,
      effortLevel: 'high',
    });
  });
```

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/mappingHelpers.test.ts tests/modelHelpers.test.ts`
Expected: FAIL because `xhigh` is not yet matched in `mappingHelpers.ts` and `modelHelpers.ts`.

- [x] **Step 3: Implement `mappingHelpers.ts`, `modelHelpers.ts`, and i18n keys**

1. `ui/src/utils/mappingHelpers.ts`:
   - Update `MappingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh'`.
   - Update regex in `detectTargetEffortSuffix` and `toggleTargetEffortSuffix` to `/^(.+)-(low|medium|xhigh|high)$/i`.
2. `ui/src/utils/modelHelpers.ts`:
   - Update `ModelEffortSuffix = 'low' | 'medium' | 'high' | 'xhigh'`.
   - Update regex in `normalizeModelName` to `/^(.+)-(low|medium|xhigh|high)$/i`.
3. `ui/src/i18n/locales/zh.ts`:
   - Under `config`: `effortXhighTooltip: '切换 XHigh 思考档位 (-xhigh, thinkingBudget: 32768)'`.
   - Under `effort`: `xhigh: 'XHigh'`, `xhighShort: 'XHigh'`, `xhighDesc: '极限推理与超长思考预算映射方案'`.
4. `ui/src/i18n/locales/en.ts`:
   - Under `config`: `effortXhighTooltip: 'Toggle XHigh thinking effort (-xhigh, thinkingBudget: 32768)'`.
   - Under `effort`: `xhigh: 'XHigh'`, `xhighShort: 'XHigh'`, `xhighDesc: 'Maximum reasoning & ultra-deep thinking routing'`.

- [x] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/mappingHelpers.test.ts tests/modelHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/mappingHelpers.ts ui/src/utils/modelHelpers.ts ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/mappingHelpers.test.ts tests/modelHelpers.test.ts
git commit -m "feat(ui): add -xhigh suffix helpers and xhigh i18n labels"
```

---

### Task 3: UI Integration (`EffortSelector.tsx`, `ConfigModal.tsx`, `App.tsx`)

**Files:**
- Modify: `ui/src/components/EffortSelector.tsx:5-170`
- Modify: `ui/src/components/ConfigModal.tsx:180-210,360-420,524-545,670-692,775-790,1975-2185`
- Modify: `ui/src/App.tsx:445-455`
- Test: `tests/mappingHelpers.test.ts`

**Interfaces:**
- Consumes: `MappingEffortLevel`, `detectTargetEffortSuffix`, `toggleTargetEffortSuffix` from `ui/src/utils/mappingHelpers.ts`.
- Produces:
  - `EffortLevel = 'low' | 'medium' | 'high' | 'xhigh'` exported from `ui/src/components/EffortSelector.tsx`.
  - 4-bar `SignalBars`, 4-option popover menu in `EffortSelector.tsx`, 4-tab effort switcher + `L | M | H | XH` rule suffix buttons in `ConfigModal.tsx`, and `xhigh` validation in `App.tsx`.

- [x] **Step 1: Write failing UI integration contract test in `tests/mappingHelpers.test.ts`**

Import `fs` (`node:fs`) and `path` (`node:path`) at the top of `tests/mappingHelpers.test.ts`, then add a test verifying that `EffortSelector.tsx`, `ConfigModal.tsx`, `App.tsx`, `zh.ts`, and `en.ts` all support all 4 effort levels (`low`, `medium`, `high`, `xhigh`):

```ts
  it('EffortSelector, ConfigModal, App, and locales support all 4 effort levels including xhigh', () => {
    const effortSelectorCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/EffortSelector.tsx'),
      'utf-8'
    );
    expect(effortSelectorCode).toContain("'xhigh'");
    expect(effortSelectorCode).toContain("['low', 'medium', 'high', 'xhigh']");

    const configModalCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx'),
      'utf-8'
    );
    expect(configModalCode).toContain("['low', 'medium', 'high', 'xhigh']");
    expect(configModalCode).toContain('config.effortXhighTooltip');
    expect(configModalCode).toContain("'XH'");

    const appCode = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appCode).toContain("['low', 'medium', 'high', 'xhigh']");

    const zhCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts'),
      'utf-8'
    );
    const enCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/i18n/locales/en.ts'),
      'utf-8'
    );
    expect(zhCode).toContain('effortXhighTooltip:');
    expect(zhCode).toContain("xhigh: 'XHigh'");
    expect(enCode).toContain('effortXhighTooltip:');
    expect(enCode).toContain("xhigh: 'XHigh'");
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/mappingHelpers.test.ts`
Expected: FAIL because `EffortSelector.tsx`, `ConfigModal.tsx`, and `App.tsx` still hardcode 3 levels (`low`, `medium`, `high`).

- [x] **Step 3: Update `EffortSelector.tsx`, `ConfigModal.tsx`, and `App.tsx`**

1. `ui/src/components/EffortSelector.tsx`:
   - Export `EffortLevel = 'low' | 'medium' | 'high' | 'xhigh'` and `const EFFORT_LEVELS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh']`.
   - Update `SignalBars` to 4 vertical bars (`litCount`: `low` -> 1, `medium` -> 2, `high` -> 3, `xhigh` -> 4; `barColor`: `xhigh` -> `'bg-purple-500'`).
   - Add `xhigh` styling entry to `pillColorStyles` (`bg-purple-500/10 hover:bg-purple-500/20 text-purple-600 dark:text-purple-400 border-purple-500/30`, `focus:ring-purple-500/30`).
   - Update `safeEffortLevel` check and menu `.map` to `['low', 'medium', 'high', 'xhigh']`.
2. `ui/src/App.tsx`:
   - Update `syncEffortStateFromConfig` check to `['low', 'medium', 'high', 'xhigh'].includes(cfg.effortLevel)`.
3. `ui/src/components/ConfigModal.tsx`:
   - Initialize `effortMappingEntries` and `effortMappingsRaw` state with `{ low: ..., medium: ..., high: ..., xhigh: ... }`.
   - Update `fetchConfig`, `handleSave`, `handleReset`, and `isDirty` to iterate over `['low', 'medium', 'high', 'xhigh'] as EffortLevel[]` (and validate `data.config.effortLevel` against `['low', 'medium', 'high', 'xhigh']`).
   - Update Effort Level Switcher Bar grid from `grid-cols-3` to `grid-cols-2 sm:grid-cols-4`, loop over `['low', 'medium', 'high', 'xhigh'] as EffortLevel[]`, and render 4 signal bars matching `EffortSelector.tsx` (`xhigh` -> 4 bars, `bg-purple-500`).
   - Update quick-copy buttons to iterate over `['low', 'medium', 'high', 'xhigh'] as EffortLevel[]`.
   - Update per-mapping-rule effort suffix toggle buttons from `['low', 'medium', 'high']` to `['low', 'medium', 'high', 'xhigh']`, mapping `'xhigh'` -> `'XH'`, `config.effortXhighTooltip`, and purple active badge (`bg-purple-500/20 text-purple-600 dark:text-purple-300 border-purple-500/40 shadow-2xs`).

- [x] **Step 4: Run full verification pipeline**

Run: `npm run format && npm run check && npm --prefix ui run build`
Expected:
- `typecheck:worker` and `typecheck:ui` pass with 0 errors.
- `format:check` reports all matched files use Prettier code style.
- All Vitest suites pass with 0 failures.
- `vite build` succeeds cleanly.

- [x] **Step 5: Commit**

```bash
git add ui/src/components/EffortSelector.tsx ui/src/components/ConfigModal.tsx ui/src/App.tsx tests/mappingHelpers.test.ts
git commit -m "feat(ui): support xhigh effort tier in EffortSelector, ConfigModal, and App"
```
