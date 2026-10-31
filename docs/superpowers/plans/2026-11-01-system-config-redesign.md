# System Configuration Page Redesign & Copy Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `ConfigModal.tsx` into 4 high-cohesion modules (`upstream`, `mappings`, `instructions`, `general`), eliminate nested card borders in favor of Linear-style divided settings groups, add missing `timeZone` and `playgroundModels` controls, make descriptions visible on mobile viewports, and upgrade all Chinese/English copy to concise cloud-native terminology.

**Architecture:** Extract pure tab-normalization, timezone options, and playground-model list helpers into `ui/src/utils/configModalHelpers.ts` with unit tests in `tests/configModalHelpers.test.ts`. Update `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts` with refined copy. Refactor `ui/src/components/ConfigModal.tsx` to use the 4-tab layout (`upstream` -> `mappings` -> `instructions` -> `general`) while preserving backward compatibility for `initialTab="security"` (normalizing to `'general'`).

**Tech Stack:** React 18, TypeScript (strict mode, zero `any`), Tailwind CSS, Lucide React, Vitest.

**Spec:** In-chat approved design (Option A: 4 core modules + flattened Linear-style setting sections + mobile-friendly descriptions + cloud-native copy overhaul).

## Global Constraints

- **No `any` in New Code**: All helper functions, state hooks, and props in new/modified code must be strictly typed (`AGENTS.md` Constraint 3).
- **Backward-Compatible `initialTab`**: `resolveConfigTab(tab)` must accept `'upstream' | 'mappings' | 'instructions' | 'general' | 'security' | undefined`, mapping `'security'` to `'general'` and defaulting invalid/empty values to `'upstream'`.
- **Full `RuntimeConfig` Fidelity**: Saving in `ConfigModal.tsx` must persist `timeZone` and `playgroundModels` alongside all existing fields to `POST /api/admin/config`, and dirty-state tracking (`isDirty`, `dirtyCount`, `tabDirtyMap`) must include `timeZone` and `playgroundModels`.
- **Mobile Copy Visibility**: Remove `hidden sm:block` from setting item descriptions so mobile users can read concise 1-line explanations for every setting.

## Review Focus

1. **Legacy `'security'` Tab Normalization**: If a user's `localStorage.getItem('admin_config_tab')` or a parent prop passes `'security'`, `resolveConfigTab('security')` must return `'general'` (where the Admin Auth info & Factory Reset Danger Zone now reside) instead of falling back to an unrelated tab or crashing.
2. **Playground Models List Sanitization**: Adding comma- or newline-separated models in the `playgroundModels` tag editor must deduplicate case-sensitively, trim whitespace, and never allow an empty list to break `PlaygroundView` or `HeaderQuickTranslate` (falling back to `DEFAULT_PLAYGROUND_MODELS` when reset).
3. **Dirty Tracking Completeness**: Modifying `timeZone` or `playgroundModels` must mark the `general` tab dirty (`tabDirtyMap.general === true`), increment `dirtyCount`, and revert cleanly when clicking "Revert Changes" (`handleRevertChanges`).
4. **Upstream Network Settings Visibility**: Moving `upstreamTimeoutMs` and `countTokensModel` into a visible 2-column section inside the `upstream` tab (instead of hiding them behind a collapsed accordion) must keep their values and dirty tracking bound to `tabDirtyMap.upstream`.
5. **Cloud-Native Copy Accuracy**: Replace all legacy `.env` / "disk file" phrasing in `zh.ts` and `en.ts` with accurate Cloudflare KV / D1 / R2 and baseline configuration terminology.

---

### Task 1: Pure Config Modal Helpers & Unit Tests

**Files:**
- Create: `ui/src/utils/configModalHelpers.ts`
- Test: `tests/configModalHelpers.test.ts`

**Interfaces:**
- Consumes: `config/defaultConfig.json`
- Produces:
  ```ts
  export type ConfigTabId = 'upstream' | 'mappings' | 'instructions' | 'general';
  export type LegacyConfigTabId = ConfigTabId | 'security';

  export const CONFIG_TAB_ORDER: readonly ConfigTabId[] = [
    'upstream',
    'mappings',
    'instructions',
    'general',
  ];

  export const DEFAULT_PLAYGROUND_MODELS: readonly string[];
  export const COMMON_TIMEZONE_OPTIONS: ReadonlyArray<{
    value: string;
    label: string;
    badge?: string;
  }>;

  export function resolveConfigTab(rawTab?: string | null): ConfigTabId;
  export function parseTagItemsInput(
    currentItems: ReadonlyArray<string>,
    rawInput: string
  ): string[];
  export function removeTagItemCaseInsensitive(
    currentItems: ReadonlyArray<string>,
    itemToRemove: string
  ): string[];
  ```

- [x] **Step 1: Write the failing unit tests in `tests/configModalHelpers.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import {
  CONFIG_TAB_ORDER,
  DEFAULT_PLAYGROUND_MODELS,
  COMMON_TIMEZONE_OPTIONS,
  resolveConfigTab,
  parseTagItemsInput,
  removeTagItemCaseInsensitive,
} from '../ui/src/utils/configModalHelpers';

describe('configModalHelpers', () => {
  it('exposes the 4 ordered config tabs starting with upstream', () => {
    expect(CONFIG_TAB_ORDER).toEqual(['upstream', 'mappings', 'instructions', 'general']);
  });

  it('normalizes valid tabs, maps legacy security tab to general, and defaults unknown to upstream', () => {
    expect(resolveConfigTab('upstream')).toBe('upstream');
    expect(resolveConfigTab('mappings')).toBe('mappings');
    expect(resolveConfigTab('instructions')).toBe('instructions');
    expect(resolveConfigTab('general')).toBe('general');
    expect(resolveConfigTab('security')).toBe('general');
    expect(resolveConfigTab('')).toBe('upstream');
    expect(resolveConfigTab(null)).toBe('upstream');
    expect(resolveConfigTab('unknown_tab')).toBe('upstream');
  });

  it('parses comma/newline separated tag inputs, trims whitespace, and deduplicates', () => {
    const initial = ['gemini-flash-lite-latest'];
    const updated = parseTagItemsInput(
      initial,
      ' gemini-flash-latest, gemini-pro-latest \n gemini-flash-lite-latest '
    );
    expect(updated).toEqual([
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
      'gemini-pro-latest',
    ]);
    expect(parseTagItemsInput(initial, '   ')).toEqual(initial);
  });

  it('removes tag items case-insensitively and exposes default playground models & timezones', () => {
    expect(
      removeTagItemCaseInsensitive(['Artifact', 'WebSearch'], 'artifact')
    ).toEqual(['WebSearch']);
    expect(DEFAULT_PLAYGROUND_MODELS.length).toBeGreaterThanOrEqual(3);
    expect(COMMON_TIMEZONE_OPTIONS.some((tz) => tz.value === 'Asia/Shanghai')).toBe(true);
    expect(COMMON_TIMEZONE_OPTIONS.some((tz) => tz.value === 'UTC')).toBe(true);
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/configModalHelpers.test.ts`
Expected: FAIL with module not found `../ui/src/utils/configModalHelpers`

- [x] **Step 3: Implement `ui/src/utils/configModalHelpers.ts`**

Create `ui/src/utils/configModalHelpers.ts` implementing `resolveConfigTab`, `parseTagItemsInput`, `removeTagItemCaseInsensitive`, `DEFAULT_PLAYGROUND_MODELS`, and `COMMON_TIMEZONE_OPTIONS` (`Asia/Shanghai`, `UTC`, `Asia/Tokyo`, `Asia/Singapore`, `America/Los_Angeles`, `America/New_York`, `Europe/London`, `Europe/Berlin`).

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/configModalHelpers.test.ts`
Expected: PASS (4 passed)

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/configModalHelpers.ts tests/configModalHelpers.test.ts
git commit -m "feat(config): add configModalHelpers for 4-tab routing and tag list management"
```

---

### Task 2: Upgrade Chinese & English Configuration Copy (`zh.ts` & `en.ts`)

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:496-641`
- Modify: `ui/src/i18n/locales/en.ts:504-654`

**Interfaces:**
- Produces: Updated `config` dictionary in both `zh.ts` and `en.ts` with refined cloud-native terminology and new keys for `timeZoneTitle`, `timeZoneDesc`, `playgroundModelsTitle`, `playgroundModelsDesc`, `playgroundModelsPlaceholder`, `playgroundModelsEmpty`, `networkAndTokensSection`, `contextCleanroomSection`, `ephemeralMessagesSection`, `auditAndRuntimeSection`, and `dangerZoneSection`.

- [x] **Step 1: Update `config` section in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Update the copy in `zh.ts` and `en.ts`:
- `modalTitle`: `'系统配置'` / `'System Settings'`
- `modalSub`: `'集中管理上游网关节点、模型路由映射、协议净室与日志审计策略'` / `'Manage upstream gateway nodes, model routing, protocol cleanroom, and audit logging'`
- 4 Tabs:
  - `tabUpstream`: `'节点与连接'` / `'Nodes & Network'`, `tabUpstreamShort`: `'节点'` / `'Nodes'`, `tabUpstreamDesc`: `'上游网关池、流量权重与超时策略'` / `'Gateway pool, traffic weights & timeouts'`
  - `tabMappings`: `'模型路由'` / `'Model Routing'`, `tabMappingsShort`: `'路由'` / `'Routing'`, `tabMappingsDesc`: `'思考档位切换与模型重定向规则'` / `'Effort tiers & model redirection rules'`
  - `tabInstructions`: `'协议与上下文'` / `'Protocol & Context'`, `tabInstructionsShort`: `'协议'` / `'Protocol'`, `tabInstructionsDesc`: `'指纹脱敏、工具拦截与系统指令注入'` / `'Fingerprint stripping, tool filtering & prompts'`
  - `tabGeneral`: `'日志与系统'` / `'Logs & System'`, `tabGeneralShort`: `'系统'` / `'System'`, `tabGeneralDesc`: `'审计日志、时区、预设模型与重置'` / `'Audit logs, timezone, preset models & reset'`
- Upgraded setting descriptions:
  - `stripFingerprintsTitle`: `'移除客户端身份指纹'` / `'Strip Client Identity Fingerprints'`
  - `stripFingerprintsDesc`: `'转发前自动剥离 Claude 客户端计费头、CLI 身份声明与 Git 署名特征，保持纯净请求上下文。'` / `'Automatically remove Claude billing headers, CLI identity strings, and Git attributions before forwarding.'`
  - `ignoredToolsTitle`: `'拦截客户端工具声明'` / `'Filter Client Tool Declarations'`
  - `ignoredToolsDesc`: `'转发前自动剔除指定工具（如 Artifact），避免上游模型误触发客户端专属工具并节省 Token。'` / `'Omit specified tool declarations (e.g. Artifact) before forwarding to prevent unsupported tool calls and save tokens.'`
  - `customInstructionTitle`: `'全局附加系统提示词 (System Prompt)'` / `'Global Supplementary System Prompt'`
  - `customInstructionDesc`: `'自动追加至所有上游请求的补充系统指令（留空则不注入）。'` / `'Supplementary system instructions appended to all upstream requests (leave blank to disable).'`
  - `ephemeralMessagesSection`: `'历史会话临时提示词脱水'` / `'Historical Ephemeral Prompt Pruning'`
  - `ephemeralUserMessagesTitle`: `'User 临时提示词特征'` / `'User Ephemeral Prompt Patterns'`
  - `ephemeralUserMessagesDesc`: `'仅在当前轮次生效的 User 提示词（每行一条，支持子串匹配），进入后续历史轮次时自动剔除。'` / `'User prompt patterns active only for the current turn (one per line, substring match); stripped from historical turns.'`
  - `ephemeralSystemMessagesTitle`: `'System 临时提示词特征'` / `'System Ephemeral Prompt Patterns'`
  - `ephemeralSystemMessagesDesc`: `'仅在当前轮次生效的 System 提示词（每行一条，支持子串匹配），进入后续历史轮次时自动剔除。'` / `'System prompt patterns active only for the current turn (one per line, substring match); stripped from historical turns.'`
  - `enableTransactionLogs`: `'记录请求审计日志'` / `'Record Request Audit Logs'`
  - `enableTransactionLogsDesc`: `'将每次 API 调用的完整请求、响应载荷及耗时指标异步归档至 Cloudflare D1 与 R2 存储。'` / `'Asynchronously archive request/response payloads and latency metrics to Cloudflare D1 and R2.'`
  - `logRetentionDaysTitle`: `'日志保留周期（天）'` / `'Log Retention Period (Days)'`
  - `logRetentionDesc`: `'超过保留天数的历史审计日志将自动清理（设为 0 则永久保留）。'` / `'Historical audit logs older than this period are automatically pruned (set to 0 to keep indefinitely).'`
  - `timeZoneTitle`: `'统计与日志时区'` / `'Analytics & Log Timezone'`
  - `timeZoneDesc`: `'用于首页今日流量聚合及审计日志归档目录（YYYY-MM-DD/HH）的基准时区。'` / `'Baseline timezone used for daily traffic aggregation and log archive partitioning.'`
  - `playgroundModelsTitle`: `'工作台与快捷翻译预设模型'` / `'Playground & Quick Translate Models'`
  - `playgroundModelsDesc`: `'配置在 AI Studio 对话工作台与顶栏快捷翻译下拉框中展示的常用模型列表。'` / `'Preset model list displayed in the AI Studio Playground and header Quick Translate selector.'`
  - `playgroundModelsPlaceholder`: `'输入模型 ID（如 gemini-2.5-pro），回车或点击添加...'` / `'Enter model ID (e.g. gemini-2.5-pro), press Enter or Add...'`
  - `playgroundModelsEmpty`: `'未配置预设模型，将自动回退使用系统默认模型列表。'` / `'No preset models configured; falling back to system defaults.'`
  - `factoryResetTitle`: `'恢复初始默认配置'` / `'Restore Default Configuration'`
  - `factoryResetDesc`: `'清除 Cloudflare KV 中的动态热更新覆盖项，回滚至系统预设基准配置（defaultConfig.json 与环境变量）。'` / `'Clear dynamic runtime overrides in Cloudflare KV and revert to baseline defaults (defaultConfig.json & Worker env).'`
  - `resetDefault`: `'恢复初始默认配置'` / `'Restore Baseline Defaults'`
  - `confirmReset`: `'确定要清除所有动态修改并恢复为初始默认配置吗？'` / `'Are you sure you want to clear all runtime overrides and restore baseline defaults?'`
  - `toastReset`: `'✓ 已恢复为初始默认配置！'` / `'✓ Restored to baseline default configuration!'`

- [x] **Step 2: Run typecheck to ensure `zh` and `en` schemas match**

Run: `npm run typecheck`
Expected: PASS with 0 errors

- [x] **Step 3: Commit**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "feat(i18n): refine system configuration copy and add timezone/playground model keys"
```

---

### Task 3: Redesign `ConfigModal.tsx` with 4-Module Architecture & Flattened Sections

**Files:**
- Modify: `ui/src/components/ConfigModal.tsx`

**Interfaces:**
- Consumes:
  - `configModalHelpers.ts` from Task 1
  - Updated `config.*` translations from Task 2
- Produces:
  - Flattened, Linear-style 4-tab `ConfigModal` component with `timeZone` and `playgroundModels` support, visible descriptions on mobile and desktop, and un-nested section cards.

- [x] **Step 1: Refactor `ConfigModal.tsx` state, dirty tracking, and 4-tab structure**

In `ui/src/components/ConfigModal.tsx`:
1. Replace the 5-tab list with the 4 ordered tabs (`upstream`, `mappings`, `instructions`, `general`) using `resolveConfigTab` for `initialTab` and `localStorage.getItem('admin_config_tab')`.
2. Add `timeZone` (`string`, default `'Asia/Shanghai'`) and `playgroundModels` (`string[]`, default `DEFAULT_PLAYGROUND_MODELS`) plus `playgroundModelInput` (`string`) to state, `ConfigSnapshot`, `fetchConfig`, `handleSave`, `handleRevertChanges`, and `isDirty` / `tabDirtyMap.general`.
3. Flatten the 4 tab views (removing the outer `ui-card-sub` wrapper around each tab):
   - **Tab 1 (`upstream` — 节点与连接)**:
     - Section 1: Upstream Service Nodes header (with Expand All / Collapse All / Official Default quick actions), live Traffic Split Preview bar, node cards, and dashed `+ Add Upstream Node` button.
     - Section 2: **Network & Token Counting Policy** (`networkAndTokensSection`) displayed directly as a clean 2-column card (`upstreamTimeoutMs` with `ms` badge + `countTokensModel` input with clear explanation) — no longer hidden inside a double-nested collapsible accordion.
   - **Tab 2 (`mappings` — 模型路由)**:
     - Effort tier selector bar (`Low` / `Medium` / `High` with signal bars, active status pill, and `Copy from...` buttons) + Visual Rule List / Raw JSON toggle + search filter + compact rule cards.
   - **Tab 3 (`instructions` — 协议与上下文)**:
     - Section 1: Cleanroom toggle (`stripSystemFingerprints`) + Ignored Tools tag editor (`ignoredTools`) in a unified divided card.
     - Section 2: Global Supplementary System Prompt (`customSystemInstruction`).
     - Section 3: Historical Ephemeral Prompt Pruning (`ephemeralUserMessagesText` and `ephemeralSystemMessagesText` side-by-side on desktop `grid-cols-1 md:grid-cols-2`, stacked on mobile) with clear descriptions visible on all screen sizes.
   - **Tab 4 (`general` — 日志与系统)**:
     - Section 1: Audit Logging & Runtime Policy (`enableTransactionLogs` switch row + 3-column grid for `logLevel`, `logRetentionDays`, and `timeZone` via `CustomSelect`).
     - Section 2: Playground & Quick Translate Preset Models (`playgroundModels` tag badge editor with Add, Load Defaults, and Clear).
     - Section 3: Security & Baseline Recovery (Admin Key status notice + rose-tinted `Restore Default Configuration` card).

- [x] **Step 2: Run full verification and production build (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck` passes with 0 errors
- `npm run format:check` passes
- `npm test` passes all 15 test suites (including `tests/configModalHelpers.test.ts`)
- `npm run build` succeeds

- [x] **Step 3: Commit**

```bash
git add ui/src/components/ConfigModal.tsx
git commit -m "feat(config): redesign ConfigModal into 4 modules with flattened layout and refined copy"
```
