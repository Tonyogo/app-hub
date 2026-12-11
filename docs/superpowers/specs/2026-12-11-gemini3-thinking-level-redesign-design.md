# Gemini 3 Thinking Level Parameter Redesign Specification

**Date:** 2026-12-11  
**Status:** Draft (Pending User Spec Review)  
**Target:** `app-hub` Edge Gateway Backend (Direct + Proxy) & Management Console UI (Playground, Agent Roundtable, Config & Export)  
**Selected Approach:** Approach A — Single Source of Truth `thinkingLevel` Refactor + Lossless Suffixless Direct Pass-Through

---

## 1. Context, Confirmed Decisions & Constraints

`app-hub` currently targets Gemini 3 / Gemini 4 and `-latest` model aliases across `config/defaultConfig.json`, direct Gemini endpoints, Claude-to-Gemini proxy conversion, and built-in chat workbenches. However, all thinking parameter generation still emits Gemini 2.5's numeric `thinkingBudget` (`1024 / 8192 / 24576 / 32768`), and the AI Chat Playground & Agent Roundtable only expose a boolean `thinkingEnabled` switch hardcoded to `thinkingBudget: 24576`.

Under the Gemini 3+ standard, `generationConfig.thinkingConfig` uses `thinkingLevel` and treats `thinkingLevel` and `thinkingBudget` as mutually exclusive (sending both triggers upstream HTTP `400 INVALID_ARGUMENT`).

### Confirmed Product & Protocol Decisions

1. **Full-Stack Scope**: Upgrade the entire pipeline in one cohesive design — backend direct preprocessing, backend Claude-to-Gemini proxy conversion, shared TypeScript contracts, AI Chat Playground, Agent Roundtable, ConfigModal tooltips/i18n, and chat exports.
2. **Pure Gemini 3+ `thinkingLevel` Standard**: The gateway no longer generates `thinkingBudget` anywhere. Whenever `thinkingLevel` is injected, any mutually exclusive `thinkingBudget`, `thinking_budget`, or snake_case `thinking_level` keys on `thinkingConfig` are explicitly removed.
3. **Retain Four-Tier Effort Model (`low` / `medium` / `high` / `xhigh`)**: Keep all four existing tiers, including `xhigh` as a first-class tier (do not collapse `xhigh` into `high`, and do not introduce `minimal`).
4. **Uppercase Protobuf JSON Enum Values**: Upstream Gemini `generationConfig.thinkingConfig.thinkingLevel` always emits uppercase enum values: `"LOW"`, `"MEDIUM"`, `"HIGH"`, `"XHIGH"`.
5. **Direct Pass-Through Fidelity (Approach A)**: On Gemini direct endpoints, requests whose resolved model name carries no effort suffix leave the client's original `generationConfig.thinkingConfig` untouched (whether the client sent `thinkingLevel` or `thinkingBudget`).
6. **Workbench & Roundtable UI Interaction**: Keep the existing `Thinking Mode` boolean toggle (`thinkingEnabled`). When enabled, reveal a 4-tier segmented selector (`Low` / `Medium` / `High` / `XHigh`, default `High`). Existing `localStorage` sessions/member presets without `thinkingLevel` seamlessly fall back to `'high'`.
7. **Claude Proxy Effort & Legacy Budget Normalization**:
   - Claude `output_config.effort` (including effort injected from model suffixes, and normalizing `'max'` → `'xhigh'`) takes precedence over `thinking.budget_tokens`.
   - Legacy Claude `thinking: { type: 'enabled', budget_tokens }` without `effort` maps deterministically into the four `thinkingLevel` buckets.

### Engineering Constraints (from `AGENTS.md`)

- **TypeScript Strict Typing**: Zero `any` introduced in new or modified signatures; explicit return types on all public service methods.
- **Zero-Blocking TTFB & Edge Statelessness**: Pure synchronous transformations in Layer 4 and proxy converter; no I/O or global mutable business state.
- **Dual-Protocol Fidelity**: Direct Claude routes continue emitting Claude `output_config.effort`; Gemini direct and Claude→Gemini proxy routes emit Gemini `thinkingConfig.thinkingLevel`.
- **Immutability / Copy-on-Write**: Preprocessing helpers never mutate incoming request objects in place without shallow cloning the modified sub-objects (`generationConfig`, `thinkingConfig`).

---

## 2. Architecture & Component Matrix

| File Path | Layer | Responsibility in This Design |
| --- | --- | --- |
| `src/types/index.ts` | Foundation | Add `GeminiThinkingLevel = 'LOW' \| 'MEDIUM' \| 'HIGH' \| 'XHIGH'`; update `GeminiThinkingConfig` to include `thinkingLevel?: GeminiThinkingLevel` alongside optional pass-through `thinkingBudget?: number`. |
| `src/services/modelThinkingHelper.ts` | Layer 4 | Single source of truth for thinking effort parsing, `THINKING_LEVEL_BY_EFFORT`, `resolveThinkingLevel`, `normalizeThinkingEffort`, `mapBudgetTokensToThinkingLevel`, `applyThinkingConfig` (with mutual-exclusion cleanup), `applyThinkingConfigHigh`, and Copy-on-Write `ensureMaxOutputTokensForThinking`. |
| `src/services/directPreprocessor.ts` | Layer 4 | Gemini direct `:generateContent` / `:streamGenerateContent` injects uppercase `thinkingLevel` via `applyThinkingConfig` when a suffix is present and strips conflicting `thinkingBudget`; leaves suffixless requests untouched. |
| `src/services/geminiProxyConverter.ts` | Layer 4 | Claude→Gemini `convertClaudeToGeminiRequest` emits `thinkingLevel` using effort-first precedence (`output_config.effort` incl. `'max'` > `options.isHighEffort` > `thinking.budget_tokens` bucket mapping > `thinking.type: 'enabled' \| 'adaptive'` default `'HIGH'`). |
| `src/routes/claudeDirectRoutes.ts` | Layer 1 | Pass resolved Claude request cleanly into `convertClaudeToGeminiRequest` (retaining `isHighEffort` compatibility option while relying on `directRequest.output_config?.effort`). |
| `ui/src/utils/modelHelpers.ts` | UI Utils | Export `DEFAULT_THINKING_LEVEL`, `THINKING_LEVEL_OPTIONS`, `GeminiThinkingLevel`, `normalizeThinkingLevel`, and `toGeminiThinkingLevel`. |
| `ui/src/utils/playgroundChatHelper.ts` | UI Utils | Add `thinkingLevel?: ModelEffortSuffix` to `PlaygroundRunSettings` and `PlaygroundChatSession`; load/migrate legacy sessions to `'high'`; emit `thinkingConfig: { includeThoughts: true, thinkingLevel }` in `buildPlaygroundRequest`. |
| `ui/src/components/PlaygroundView.tsx` | UI Console | Manage `thinkingLevel` state per session (load, persist, switch, copy, reset) and wire props to `PlaygroundRunSettings` and `PlaygroundComposer`. |
| `ui/src/components/chat/PlaygroundRunSettings.tsx` | UI Console | Reveal 4-tier `Low \| Medium \| High \| XHigh` segmented buttons beneath the `Thinking Mode` toggle when `thinkingEnabled` is true. |
| `ui/src/components/chat/PlaygroundComposer.tsx` | UI Console | Reveal 4-tier selector inside the `Tools` popover when `thinkingEnabled` is true; render active chip as `Thinking · <Level>` (e.g., `Thinking · High`). |
| `ui/src/utils/agentGroupChatHelper.ts` | UI Utils | Add `thinkingLevel?: ModelEffortSuffix` to `GroupAgentMember`; emit `thinkingConfig: { includeThoughts: true, thinkingLevel }` in `buildGeminiGroupChatRequest`; preserve/migrate `thinkingLevel` in storage serialization. |
| `ui/src/components/AgentGroupChatView.tsx` | UI Console | Reveal 4-tier selector beneath the Thinking checkbox in member edit modal; update thinking description text and member card badge to display selected level. |
| `ui/src/utils/chatExportHelper.ts` | UI Utils | Include selected thinking level in Playground and Agent Roundtable Markdown exports (e.g., `Enabled (High)` / `已开启 (High)`). |
| `ui/src/i18n/locales/zh.ts` & `en.ts` | UI i18n | Update `config.effort*Tooltip` strings from `thinkingBudget: ...` to `thinkingLevel: LOW/MEDIUM/HIGH/XHIGH`; add Playground & Roundtable thinking level labels. |

---

## 3. Detailed Design

### 3.1 Backend Types (`src/types/index.ts`)

Define `GeminiThinkingLevel` and extend `GeminiThinkingConfig`:

```ts
export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export interface GeminiThinkingConfig {
  includeThoughts?: boolean;
  thinkingLevel?: GeminiThinkingLevel;
  thinkingBudget?: number;
}
```

`thinkingBudget` remains optional on the TypeScript interface solely to type-check direct pass-through requests sent by external clients; gateway code never generates it.

---

### 3.2 Backend Core Helper (`src/services/modelThinkingHelper.ts`)

`modelThinkingHelper.ts` becomes the single source of truth for thinking level mapping and `thinkingConfig` injection:

#### Constants & Types

```ts
import type { GeminiThinkingLevel } from '../types';
export type { GeminiThinkingLevel };

export type ThinkingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh';

export const THINKING_LEVEL_BY_EFFORT: Record<ThinkingEffortLevel, GeminiThinkingLevel> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  xhigh: 'XHIGH',
};
```

Remove `THINKING_BUDGET_BY_EFFORT` and `resolveThinkingBudget` so no backend consumer can accidentally emit `thinkingBudget`.

#### Normalization & Resolution Functions

1. **`parseModelEffortSuffix(model?: string): ModelEffortInfo`** (unchanged regex `/^(.+)-(low|medium|xhigh|high)$/i`):
   - Extracts `baseModel`, lowercase `effortLevel`, and `isHigh: effortLevel === 'high'`.
2. **`resolveThinkingLevel(effort: ThinkingEffortLevel): GeminiThinkingLevel`**:
   - Returns `THINKING_LEVEL_BY_EFFORT[effort]`.
3. **`normalizeThinkingEffort(raw?: unknown): ThinkingEffortLevel | null`**:
   - Trims and lowercases string input.
   - `'low' | 'medium' | 'high' | 'xhigh'` → returns the matched `ThinkingEffortLevel`.
   - `'max'` → normalizes to `'xhigh'` (supporting Claude's `output_config.effort: 'max'`).
   - All other values → returns `null`.
4. **`mapBudgetTokensToThinkingLevel(budgetTokens: number): GeminiThinkingLevel`**:
   - Deterministic bucket mapping for legacy Claude `thinking.budget_tokens` inputs:
     - `budgetTokens <= 2048` → `'LOW'`
     - `budgetTokens <= 12288` → `'MEDIUM'`
     - `budgetTokens <= 28672` → `'HIGH'`
     - `budgetTokens > 28672` → `'XHIGH'`

#### Injection & Mutual-Exclusion Cleanup

```ts
export function applyThinkingConfig(
  generationConfig: Record<string, unknown> = {},
  effortOrLevel: ThinkingEffortLevel | GeminiThinkingLevel = 'high'
): Record<string, unknown> {
  const normalizedEffort = normalizeThinkingEffort(effortOrLevel);
  const thinkingLevel: GeminiThinkingLevel = normalizedEffort
    ? resolveThinkingLevel(normalizedEffort)
    : 'HIGH';

  const existing =
    generationConfig.thinkingConfig &&
    typeof generationConfig.thinkingConfig === 'object' &&
    !Array.isArray(generationConfig.thinkingConfig)
      ? { ...(generationConfig.thinkingConfig as Record<string, unknown>) }
      : {};

  // Enforce Gemini 3 mutual exclusion and prevent snake_case duplicates
  delete existing.thinkingBudget;
  delete existing.thinking_budget;
  delete existing.thinking_level;

  generationConfig.thinkingConfig = {
    ...existing,
    includeThoughts: true,
    thinkingLevel,
  };
  return generationConfig;
}

export function applyThinkingConfigHigh(
  generationConfig: Record<string, unknown> = {}
): Record<string, unknown> {
  return applyThinkingConfig(generationConfig, 'high');
}
```

#### `ensureMaxOutputTokensForThinking(generationConfig)`

Keep the Copy-on-Write helper for direct-mode pass-through protection:
- Activates **only** when `typeof thinkingCfg?.thinkingBudget === 'number' && thinkingCfg.thinkingBudget > 0` and `maxOutputTokens > 0 && maxOutputTokens <= thinkingBudget`.
- When `thinkingConfig` uses `thinkingLevel` (no `thinkingBudget`), returns the exact same `generationConfig` reference unchanged without modifying `maxOutputTokens`.

---

### 3.3 Direct Mode Preprocessing (`src/services/directPreprocessor.ts`)

1. **Claude Direct (`preprocessClaudeDirectRequest`)**:
   - Unchanged: strips `-low` / `-medium` / `-high` / `-xhigh` from the resolved model name and writes `directRequest.output_config.effort = thinkingInfo.effortLevel` when `!options?.isCountTokens`.
2. **Gemini Direct (`preprocessGeminiDirectRequest`)**:
   - Only applies to `action === 'generate'` (`:generateContent` and `:streamGenerateContent`). `:countTokens`, `:embedContent`, and other endpoints never inject `thinkingConfig`.
   - When `thinkingInfo.effortLevel` is non-null:
     - Shallow-clones `modifiedBody.generationConfig` (if object) and calls `applyThinkingConfig(genConfig, thinkingInfo.effortLevel)`.
     - Produces `{ includeThoughts: true, thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' }` and deletes any client-provided `thinkingBudget` / `thinking_budget` / `thinking_level`.
   - When `thinkingInfo.effortLevel` is `null` (no suffix on resolved model):
     - Does not inject or rewrite `thinkingConfig`; client payload passes through faithfully.
     - `ensureMaxOutputTokensForThinking` runs safely (no-op unless client explicitly supplied a numeric `thinkingBudget`).

---

### 3.4 Claude-to-Gemini Proxy Conversion (`src/services/geminiProxyConverter.ts`)

In `convertClaudeToGeminiRequest(claudeReq, options)`:

1. **Resolve Effort / Thinking Signal (Effort-First Precedence)**:
   ```ts
   const effortFromConfig = normalizeThinkingEffort(claudeReq.output_config?.effort);
   const effectiveEffort: ThinkingEffortLevel | null =
     effortFromConfig ?? (options?.isHighEffort ? 'high' : null);

   const thinkingObj =
     typeof claudeReq.thinking === 'object' && claudeReq.thinking !== null
       ? (claudeReq.thinking as { type?: string; budget_tokens?: unknown })
       : null;
   const thinkingType =
     typeof thinkingObj?.type === 'string' ? thinkingObj.type.trim().toLowerCase() : '';
   const explicitBudget =
     typeof thinkingObj?.budget_tokens === 'number' &&
     Number.isFinite(thinkingObj.budget_tokens) &&
     thinkingObj.budget_tokens > 0
       ? thinkingObj.budget_tokens
       : null;
   ```
2. **Determine Output `GeminiThinkingLevel`**:
   - If `effectiveEffort !== null`:
     - `level = resolveThinkingLevel(effectiveEffort)`
     - Applies even when `claudeReq.thinking` also specifies `budget_tokens` (model suffix or explicit `output_config.effort` takes precedence).
   - Else if `thinkingType === 'disabled'`:
     - Do not inject `thinkingConfig`.
   - Else if `thinkingType === 'enabled'`:
     - `level = explicitBudget !== null ? mapBudgetTokensToThinkingLevel(explicitBudget) : 'HIGH'`
   - Else if `thinkingType === 'adaptive'`:
     - `level = 'HIGH'`
   - Else:
     - Do not inject `thinkingConfig`.
3. **Inject via `applyThinkingConfig`**:
   - When `level` is resolved, call `applyThinkingConfig(generationConfig as Record<string, unknown>, level)`.
   - Proxy requests never emit `thinkingBudget`, and `max_tokens` maps cleanly to `generationConfig.maxOutputTokens` without budget-based inflation.
4. **Thought Content & Signatures (Unchanged)**:
   - History `thinking` / `redacted_thinking` blocks, `thoughtSignature` store & restore, response `part.thought` mapping, SSE `thinking_delta` / `signature_delta`, and `usage.output_tokens` aggregation (`candidatesTokenCount + thoughtsTokenCount`) remain unchanged.

---

### 3.5 Frontend Shared Thinking Helpers (`ui/src/utils/modelHelpers.ts`)

Extend `ui/src/utils/modelHelpers.ts` alongside the existing `ModelEffortSuffix = 'low' | 'medium' | 'high' | 'xhigh'`:

```ts
export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export const DEFAULT_THINKING_LEVEL: ModelEffortSuffix = 'high';

export interface ThinkingLevelOption {
  value: ModelEffortSuffix;
  label: string;
  apiValue: GeminiThinkingLevel;
}

export const THINKING_LEVEL_OPTIONS: readonly ThinkingLevelOption[] = [
  { value: 'low', label: 'Low', apiValue: 'LOW' },
  { value: 'medium', label: 'Medium', apiValue: 'MEDIUM' },
  { value: 'high', label: 'High', apiValue: 'HIGH' },
  { value: 'xhigh', label: 'XHigh', apiValue: 'XHIGH' },
] as const;

export function normalizeThinkingLevel(
  raw?: unknown,
  fallback: ModelEffortSuffix = DEFAULT_THINKING_LEVEL
): ModelEffortSuffix {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (
    normalized === 'low' ||
    normalized === 'medium' ||
    normalized === 'high' ||
    normalized === 'xhigh'
  ) {
    return normalized;
  }
  return fallback;
}

export function toGeminiThinkingLevel(raw?: unknown): GeminiThinkingLevel {
  const level = normalizeThinkingLevel(raw, DEFAULT_THINKING_LEVEL);
  switch (level) {
    case 'low':
      return 'LOW';
    case 'medium':
      return 'MEDIUM';
    case 'xhigh':
      return 'XHIGH';
    default:
      return 'HIGH';
  }
}

export function formatThinkingLevelLabel(raw?: unknown): string {
  const level = normalizeThinkingLevel(raw, DEFAULT_THINKING_LEVEL);
  const found = THINKING_LEVEL_OPTIONS.find((opt) => opt.value === level);
  return found ? found.label : 'High';
}
```

---

### 3.6 AI Chat Playground (`PlaygroundView`, `PlaygroundRunSettings`, `PlaygroundComposer`, `playgroundChatHelper`)

#### Data Model & Request Building (`ui/src/utils/playgroundChatHelper.ts`)
- Add `thinkingLevel?: ModelEffortSuffix` to `PlaygroundRunSettings` and `PlaygroundChatSession`.
- `createPlaygroundSession(partial)` initializes `thinkingLevel: normalizeThinkingLevel(partial.thinkingLevel)` (defaults to `'high'`).
- `loadPlaygroundSessionsFromStorage()` and `savePlaygroundSessionsToStorage()` normalize and persist `thinkingLevel` so pre-existing stored sessions with `thinkingEnabled: true` automatically receive `thinkingLevel: 'high'`.
- `buildPlaygroundRequest(turns, settings)`:
  ```ts
  if (settings.thinkingEnabled) {
    generationConfig.thinkingConfig = {
      includeThoughts: true,
      thinkingLevel: toGeminiThinkingLevel(settings.thinkingLevel),
    };
  }
  ```
- `buildPlaygroundCurlCommand` and `generatePlaygroundCodeSnippet` (curl / JS / Python) delegate to `buildPlaygroundRequest`, automatically emitting `thinkingLevel`.

#### UI Components
- **`PlaygroundView.tsx`**:
  - Add `const [thinkingLevel, setThinkingLevel] = useState<ModelEffortSuffix>(() => normalizeThinkingLevel(firstSession.thinkingLevel));`.
  - Sync `thinkingLevel` across session creation, switching, persistence diff check, deletion fallback, `handleMakeCopy`, `buildActiveExportSession`, `buildPlaygroundRequest`, and `handleResetSettings` (resets `thinkingEnabled: false`, `thinkingLevel: DEFAULT_THINKING_LEVEL`).
- **`PlaygroundRunSettings.tsx`**:
  - Accept `thinkingLevel: ModelEffortSuffix` and `onChangeThinkingLevel: (level: ModelEffortSuffix) => void`.
  - Keep the `Thinking Mode` toggle row intact. When `thinkingEnabled` is `true`, render a compact 4-column segmented button group (`grid-cols-4 gap-1`) below it for `Low | Medium | High | XHigh` (`data-testid="playground-thinking-level-<value>"`), matching the existing `Sampling preset` styling with active accent highlight.
- **`PlaygroundComposer.tsx`**:
  - Accept `thinkingLevel: ModelEffortSuffix` and `onChangeThinkingLevel: (level: ModelEffortSuffix) => void`.
  - Inside the `Tools` popover, when `thinkingEnabled` is `true`, render the same compact 4-column segmented selector beneath the `Thinking Mode` toggle.
  - On the active removable tool chip, display `Thinking · <Label>` (e.g., `Thinking · High` / `Thinking · XHigh`) while keeping the `×` button to disable thinking mode.

---

### 3.7 Agent Roundtable (`AgentGroupChatView`, `agentGroupChatHelper`)

- **`ui/src/utils/agentGroupChatHelper.ts`**:
  - Add `thinkingLevel?: ModelEffortSuffix` to `GroupAgentMember`.
  - Update `GeminiGroupChatRequestSpec` and `buildGeminiGroupChatRequest` so `thinkingConfig` uses:
    ```ts
    if (currentAgent.thinkingEnabled) {
      generationConfig.thinkingConfig = {
        includeThoughts: true,
        thinkingLevel: toGeminiThinkingLevel(currentAgent.thinkingLevel),
      };
    }
    ```
  - Preserve/normalize `thinkingLevel` when loading/saving group chat sessions in `localStorage` (legacy members without `thinkingLevel` default to `'high'`).
- **`ui/src/components/AgentGroupChatView.tsx`**:
  - Include `thinkingLevel` in `memberFormData` initialization, edit population, and save payload.
  - Inside the member edit modal's Thinking card, when `memberFormData.thinkingEnabled` is checked, show the 4-column `Low | Medium | High | XHigh` segmented selector and update the helper copy to describe `thinkingLevel` instead of "高思维预算".
  - Update the member list Thinking badge to show the selected tier (e.g., `Thinking · High`).

---

### 3.8 Config Tooltips, i18n & Chat Exports

- **`ui/src/i18n/locales/zh.ts` & `ui/src/i18n/locales/en.ts`**:
  - Update `config.effortLowTooltip` / `effortMediumTooltip` / `effortHighTooltip` / `effortXhighTooltip`:
    - `zh`: `'切换 Low 思考档位 (-low, thinkingLevel: LOW)'` (and `MEDIUM`, `HIGH`, `XHIGH`).
    - `en`: `'Toggle Low thinking effort (-low, thinkingLevel: LOW)'` (and `MEDIUM`, `HIGH`, `XHIGH`).
  - Add `playground.thinkingLevel` (`'思考等级'` / `'Thinking Level'`) and `groupChat.thinkingEnabledDesc` (`'开启后按所选思考等级输出推理过程'` / `'Include chain-of-thought reasoning at the selected thinking level'`).
- **`ui/src/utils/chatExportHelper.ts`**:
  - Playground Markdown export: when `session.thinkingEnabled` is `true`, format as `${labels.enabledLabel} (${formatThinkingLevelLabel(session.thinkingLevel)})` (e.g., `已开启 (High)` / `Enabled (High)`).
  - Agent Roundtable Markdown export: when `member.thinkingEnabled` is `true`, format member flag as `${labels.thinkingLabel} (${formatThinkingLevelLabel(member.thinkingLevel)})`.
  - JSON exports automatically include `thinkingLevel` on the serialized session/member objects.

---

## 4. Edge Cases & Conflict Resolution Matrix

| Scenario | Input | Resulting Upstream Payload |
| --- | --- | --- |
| Gemini Direct with suffix | `/v1beta/models/gemini-4-argon-xhigh:generateContent` + `{ generationConfig: { thinkingConfig: { thinkingBudget: 8192 } } }` | URL rewritten to `gemini-4-argon`; `thinkingConfig: { includeThoughts: true, thinkingLevel: 'XHIGH' }` (`thinkingBudget` deleted) |
| Gemini Direct with suffix + snake_case | `/v1beta/models/gemini-3.8-flash-low:generateContent` + `{ generationConfig: { thinkingConfig: { thinking_budget: 4096, thinking_level: 'HIGH' } } }` | `thinkingConfig: { includeThoughts: true, thinkingLevel: 'LOW' }` (`thinking_budget` & `thinking_level` deleted) |
| Gemini Direct without suffix | `/v1beta/models/gemini-2.5-pro:generateContent` + `{ generationConfig: { maxOutputTokens: 4096, thinkingConfig: { includeThoughts: true, thinkingBudget: 8192 } } }` | Original `thinkingBudget: 8192` passed through; `ensureMaxOutputTokensForThinking` expands `maxOutputTokens` to `12288` |
| Gemini Direct Playground + Gateway Suffix | Playground sends `thinkingLevel: 'LOW'` to `gemini-pro-latest`; gateway maps `gemini-pro-latest` → `gemini-4-argon-high` | Suffix overrides to `thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' }` with no duplicate keys |
| Claude Proxy with `output_config.effort` + `budget_tokens` | `output_config: { effort: 'low' }` + `thinking: { type: 'enabled', budget_tokens: 32000 }` | Effort wins → `thinkingConfig: { includeThoughts: true, thinkingLevel: 'LOW' }` |
| Claude Proxy with `output_config.effort: 'max'` | `output_config: { effort: 'max' }` | Normalized to `'xhigh'` → `thinkingConfig: { includeThoughts: true, thinkingLevel: 'XHIGH' }` |
| Claude Proxy with `budget_tokens` only | `thinking: { type: 'enabled', budget_tokens: 16000 }` | Bucket mapped (`12289..28672`) → `thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' }` |
| Claude Proxy with `budget_tokens: 0` | `thinking: { type: 'enabled', budget_tokens: 0 }` | Invalid non-positive budget ignored → default `thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' }` |
| Claude Proxy with `thinking.type: 'adaptive'` | `thinking: { type: 'adaptive' }` | Mapped → `thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' }` |
| Claude Proxy with `thinking.type: 'disabled'` | `thinking: { type: 'disabled' }` (no effort/suffix) | No `thinkingConfig` injected |
| CountTokens / EmbedContent | `/v1beta/models/gemini-4-argon-high:countTokens` or `/v1/messages/count_tokens` | Suffix stripped from model name; no `thinkingConfig` or `output_config.effort` injected |
| Legacy UI `localStorage` session | `{ thinkingEnabled: true }` (no `thinkingLevel` key) | Loaded with `thinkingLevel: 'high'`, emits `thinkingLevel: 'HIGH'` |

---

## 5. Testing & Verification Plan

All implementation steps follow TDD and must pass the full verification pipeline (`npm run check` and `npm run build`).

### Backend Test Suites
1. **`tests/configManager.test.ts`**:
   - Verify `THINKING_LEVEL_BY_EFFORT`, `resolveThinkingLevel`, `normalizeThinkingEffort` (including `'max'` → `'xhigh'` and case-insensitivity), and `mapBudgetTokensToThinkingLevel` boundary values (`1024`, `2048`, `2049`, `8192`, `12288`, `12289`, `24576`, `28672`, `28673`, `32768`).
   - Verify `applyThinkingConfig` & `applyThinkingConfigHigh` emit `{ includeThoughts: true, thinkingLevel }`, remove `thinkingBudget` / `thinking_budget` / `thinking_level`, preserve unrelated custom keys, and do not mutate the original `thinkingConfig` object reference.
2. **`tests/directPreprocessor.test.ts`**:
   - Verify `-low`, `-medium`, `-high`, `-xhigh` suffixes inject `thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH'` on Gemini `:generateContent` / `:streamGenerateContent`.
   - Verify mutual-exclusion cleanup when incoming Gemini request already has `thinkingBudget` / `thinking_budget` / `thinking_level`.
   - Verify suffixless Gemini requests pass `thinkingConfig` through unchanged (both `thinkingLevel` and legacy `thinkingBudget` with `ensureMaxOutputTokensForThinking` protection).
   - Verify Claude direct still injects `output_config.effort` and omits it on `isCountTokens`.
3. **`tests/geminiProxyConverter.test.ts`**:
   - Verify `output_config.effort` (`low`, `medium`, `high`, `xhigh`, `max`) emits uppercase `thinkingLevel` and overrides `thinking.budget_tokens`.
   - Verify `thinking: { type: 'enabled', budget_tokens }` maps across all four buckets and emits no `thinkingBudget`.
   - Verify `thinking: { type: 'adaptive' }`, `thinking: { type: 'enabled' }` (no budget / zero budget), `thinking: { type: 'disabled' }`, and `options.isHighEffort` fallback.
   - Verify `ensureMaxOutputTokensForThinking` leaves `maxOutputTokens` untouched when `thinkingLevel` is used without `thinkingBudget`.
4. **`tests/workerRoutes.test.ts`**:
   - Verify end-to-end Worker route tests assert `thinkingLevel` for direct and proxy flows.

### Frontend Test Suites
5. **`tests/modelHelpers.test.ts`**:
   - Verify `THINKING_LEVEL_OPTIONS`, `normalizeThinkingLevel`, `toGeminiThinkingLevel`, and `formatThinkingLevelLabel`.
6. **`tests/playgroundChatHelper.test.ts`**:
   - Verify `buildPlaygroundRequest` emits `thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH'` when `thinkingEnabled` is true and omits `thinkingConfig` when false.
   - Verify `createPlaygroundSession` and `loadPlaygroundSessionsFromStorage` migrate legacy sessions to `thinkingLevel: 'high'`.
   - Verify `buildPlaygroundCurlCommand` / `generatePlaygroundCodeSnippet` output `thinkingLevel`.
7. **`tests/playgroundStudioComponents.test.ts`**:
   - Verify `PlaygroundRunSettings` and `PlaygroundComposer` source-invariant/contract assertions for the 4-tier thinking level controls and `Thinking · <Level>` chip.
8. **`tests/agentGroupChat.test.ts`**:
   - Verify `buildGeminiGroupChatRequest` emits `thinkingLevel` per member tier (defaulting legacy members to `'HIGH'`) and omits `thinkingBudget`.
9. **`tests/chatExportHelper.test.ts`**:
   - Verify Markdown and JSON exports include thinking level metadata for both Playground and Agent Roundtable.
