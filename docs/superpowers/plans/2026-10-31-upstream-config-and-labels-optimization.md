# Upstream Configuration & System Labels Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Compact the Upstream Nodes configuration view into a single-line-by-default layout with on-demand advanced sections, remove dead local proxy controls unsupported on Cloudflare Workers, and replace raw uppercase environment variable names and fallback node IDs (`s1`) with human-friendly labels across the UI.

**Architecture:** Extract pure node display, input parsing, and index-shifting helpers into `ui/src/utils/upstreamNodeHelpers.ts` with full unit test coverage in `tests/upstreamNodeHelpers.test.ts`. Update `zh.ts` and `en.ts` locale dictionaries with clear terminology, then refactor `ConfigModal.tsx` and `UpstreamNodesOverview.tsx` to use the new helpers, collapsible sections, and theme-adaptive tokens.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide React, Vitest.

**Spec:** Approved in-chat bounded design (2026-10-31).

## Global Constraints

- Zero `any` in all newly added or modified TypeScript functions and interfaces (`AGENTS.md` Constraint 3).
- Do not modify or weaken any existing test assertions in `tests/modelHelpers.test.ts` or other test suites (`AGENTS.md` Anti-Pattern 7).
- Preserve all backend API payload contracts for `/api/admin/config` (`upstreamServers`, `upstreamTimeoutMs`, `countTokensModel`, etc.).
- Use theme-adaptive CSS variables (`text-[var(--text-primary)]`, `text-[var(--text-secondary)]`, `bg-[var(--bg-surface-sub)]`, `border-[var(--border-subtle)]`) so both Light Mode and Dark Mode render with high contrast.

## Review Focus

- Deleting an upstream node at index `i` must shift `serverModelInputs`, `serverKeyInputs`, `expandedServers`, and `expandedAdvancedServers` for indices `> i` down by 1 so remaining nodes keep their respective unsaved inputs.
- Saving configuration (`handleSave`) must persist edits made in `serverModelInputs[idx]` and `serverKeyInputs[idx]` even if the user presses `⌘+S` before blurring the input field.
- Nodes without a custom `name` must display their hostname (e.g., `generativelanguage.googleapis.com`) instead of `s1`, and when collapsed, the secondary hostname pill must not duplicate the title if the title is already displaying the hostname.
- `expandedServers` must default to `{}` with `Boolean(expandedServers[idx]) === false` so nodes start collapsed and "Collapse All" actually collapses every node.
- Modifying `upstreamTimeoutMs` or `countTokensModel` must mark the `upstream` tab dirty (`dirtyTabs.upstream = true`) rather than `general`.

---

### Task 1: Upstream Node Helpers & Unit Tests

**Files:**
- Modify: `ui/src/utils/upstreamNodeHelpers.ts`
- Test: `tests/upstreamNodeHelpers.test.ts`

**Interfaces:**
- Produces in `ui/src/utils/upstreamNodeHelpers.ts`:
  - `getCompactHost(rawUrl?: string): string`
  - `resolveServerDisplayName(server: { name?: string; url?: string }, index: number, fallbackPrefix?: string): string`
  - `parseServerModelsInput(rawInput?: string, fallbackModels?: ReadonlyArray<string>): string[]`
  - `parseServerApiKeysInput(rawInput?: string, fallbackKeys?: ReadonlyArray<string>): string[]`
  - `shouldShowTrafficSplitPreview(servers: ReadonlyArray<{ enabled?: boolean }>): boolean`
  - `reindexRecordAfterRemove<T>(record: Record<number, T>, removedIndex: number): Record<number, T>`

- [ ] **Step 1: Write the failing unit tests in `tests/upstreamNodeHelpers.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import {
  extractHost,
  getCompactHost,
  resolveServerDisplayName,
  parseServerModelsInput,
  parseServerApiKeysInput,
  shouldShowTrafficSplitPreview,
  reindexRecordAfterRemove,
  calculateUpstreamNodeSummary,
} from '../ui/src/utils/upstreamNodeHelpers';

describe('upstreamNodeHelpers', () => {
  it('getCompactHost strips protocol and trailing slashes while keeping non-root path', () => {
    expect(getCompactHost('https://generativelanguage.googleapis.com/')).toBe(
      'generativelanguage.googleapis.com'
    );
    expect(getCompactHost('https://api.example.com/v1/proxy/')).toBe('api.example.com/v1/proxy');
    expect(getCompactHost('')).toBe('');
  });

  it('resolveServerDisplayName prefers custom name, then hostname, then indexed fallback', () => {
    expect(
      resolveServerDisplayName(
        { name: 'HK-Gateway', url: 'https://hk.example.com' },
        0,
        '节点'
      )
    ).toBe('HK-Gateway');
    expect(
      resolveServerDisplayName(
        { name: '   ', url: 'https://generativelanguage.googleapis.com' },
        0,
        '节点'
      )
    ).toBe('generativelanguage.googleapis.com');
    expect(resolveServerDisplayName({ name: '', url: '' }, 1, '节点')).toBe('节点 #2');
    expect(resolveServerDisplayName({ name: '', url: '' }, 2)).toBe('Node #3');
  });

  it('calculateUpstreamNodeSummary uses hostname fallback instead of s1 when name is blank', () => {
    const summary = calculateUpstreamNodeSummary([
      { url: 'https://generativelanguage.googleapis.com', weight: 1, enabled: true },
      { name: 'Custom Node', url: 'https://custom.example.com', weight: 2, enabled: true },
    ]);
    expect(summary[0]?.name).toBe('generativelanguage.googleapis.com');
    expect(summary[1]?.name).toBe('Custom Node');
  });

  it('parseServerModelsInput splits comma-separated models, trims, and deduplicates', () => {
    expect(parseServerModelsInput(' gemini-2.5-pro , gemini-2.5-flash, gemini-2.5-pro , ')).toEqual(
      ['gemini-2.5-pro', 'gemini-2.5-flash']
    );
    expect(parseServerModelsInput(undefined, ['gemini-pro-latest'])).toEqual(['gemini-pro-latest']);
    expect(parseServerModelsInput('   ')).toEqual([]);
  });

  it('parseServerApiKeysInput splits by newline or comma and deduplicates', () => {
    expect(parseServerApiKeysInput('AIzaKey1\nAIzaKey2, AIzaKey1\n  ')).toEqual([
      'AIzaKey1',
      'AIzaKey2',
    ]);
    expect(parseServerApiKeysInput(undefined, ['AIzaDefault'])).toEqual(['AIzaDefault']);
    expect(parseServerApiKeysInput('')).toEqual([]);
  });

  it('shouldShowTrafficSplitPreview returns true only when at least 2 nodes are enabled', () => {
    expect(shouldShowTrafficSplitPreview([])).toBe(false);
    expect(shouldShowTrafficSplitPreview([{ enabled: true }])).toBe(false);
    expect(shouldShowTrafficSplitPreview([{ enabled: true }, { enabled: false }])).toBe(false);
    expect(shouldShowTrafficSplitPreview([{ enabled: true }, { enabled: true }])).toBe(true);
  });

  it('reindexRecordAfterRemove removes target index and shifts higher indices down by 1', () => {
    const input: Record<number, string> = {
      0: 'first',
      1: 'second',
      2: 'third',
    };
    expect(reindexRecordAfterRemove(input, 1)).toEqual({
      0: 'first',
      1: 'third',
    });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: FAIL with missing exports from `../ui/src/utils/upstreamNodeHelpers`.

- [ ] **Step 3: Implement the helper functions in `ui/src/utils/upstreamNodeHelpers.ts`**

Add `getCompactHost`, `resolveServerDisplayName`, `parseServerModelsInput`, `parseServerApiKeysInput`, `shouldShowTrafficSplitPreview`, and `reindexRecordAfterRemove` to `ui/src/utils/upstreamNodeHelpers.ts`, and update `calculateUpstreamNodeSummary` so `const name = resolveServerDisplayName(server, serverIndex);`:

```ts
export function getCompactHost(rawUrl?: string): string {
  const target = (rawUrl || '').trim();
  if (!target) return '';
  try {
    const withProto = /^https?:\/\//i.test(target) ? target : `https://${target}`;
    const u = new URL(withProto);
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return u.host + (cleanPath && cleanPath !== '/' ? cleanPath : '');
  } catch {
    return target.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  }
}

export function resolveServerDisplayName(
  server: { name?: string; url?: string },
  index: number,
  fallbackPrefix = 'Node'
): string {
  const customName = server.name?.trim();
  if (customName) return customName;
  const host = extractHost(server.url);
  if (host) return host;
  return `${fallbackPrefix} #${index + 1}`;
}

export function parseServerModelsInput(
  rawInput?: string,
  fallbackModels?: ReadonlyArray<string>
): string[] {
  const source =
    rawInput !== undefined ? rawInput : Array.isArray(fallbackModels) ? fallbackModels.join(', ') : '';
  const parts = source
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

export function parseServerApiKeysInput(
  rawInput?: string,
  fallbackKeys?: ReadonlyArray<string>
): string[] {
  const source =
    rawInput !== undefined ? rawInput : Array.isArray(fallbackKeys) ? fallbackKeys.join('\n') : '';
  const parts = source
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

export function shouldShowTrafficSplitPreview(
  servers: ReadonlyArray<{ enabled?: boolean }>
): boolean {
  if (!Array.isArray(servers)) return false;
  const enabledCount = servers.filter((s) => s && s.enabled !== false).length;
  return enabledCount >= 2;
}

export function reindexRecordAfterRemove<T>(
  record: Record<number, T>,
  removedIndex: number
): Record<number, T> {
  const next: Record<number, T> = {};
  for (const [k, val] of Object.entries(record)) {
    const numKey = Number(k);
    if (Number.isNaN(numKey) || numKey === removedIndex) continue;
    const targetKey = numKey > removedIndex ? numKey - 1 : numKey;
    next[targetKey] = val;
  }
  return next;
}
```

- [ ] **Step 4: Run the unit tests to verify they pass**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: PASS (7 passed)

- [ ] **Step 5: Commit Task 1**

```bash
git add ui/src/utils/upstreamNodeHelpers.ts tests/upstreamNodeHelpers.test.ts
git commit -m "feat(ui): add upstream node display, parsing, and reindexing helpers"
```

---

### Task 2: Localization & Friendly Label Overhaul

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`

**Interfaces:**
- Produces updated `config` dictionary keys in `zh.ts` and `en.ts`:
  - `modalTitle`, `modalSub`
  - `tabGeneral`, `tabUpstream`, `tabInstructions`, `tabMappings`, `tabSecurity` and their `*Desc` keys
  - `logLevelTitle`, `logRetentionDaysTitle`, `enableTransactionLogs`
  - `upstreamServersTitle`, `nodeFallbackPrefix`, `nodeName`, `nodeUrl`, `nodeWeight`
  - `nodeAdvancedOptions`, `advancedNetworkOptions`, `upstreamTimeoutTitle`, `countTokensModelTitle`
  - `stripFingerprintsTitle`, `ignoredToolsTitle`, `customInstructionTitle`, `ephemeralUserMessagesTitle`, `ephemeralSystemMessagesTitle`

- [ ] **Step 1: Update `config` translations in `ui/src/i18n/locales/zh.ts`**

Update the `config` section in `ui/src/i18n/locales/zh.ts` so raw environment variable names and verbose titles are replaced with natural Chinese labels:
- `modalTitle: '系统配置'`
- `modalSub: '管理上游服务节点、请求预处理规则与模型路由映射'`
- `tabGeneral: '通用与日志'`, `tabGeneralDesc: '日志输出级别与保留周期'`
- `tabUpstream: '上游节点'`, `tabUpstreamDesc: '服务节点管理与流量权重分配'`
- `tabInstructions: '请求预处理'`, `tabInstructionsDesc: '系统提示词、指纹清理与工具过滤'`
- `tabMappings: '模型映射'`, `tabMappingsDesc: '按思考档位配置模型路由规则'`
- `tabSecurity: '安全与重置'`, `tabSecurityDesc: '访问凭证说明与恢复默认配置'`
- `upstreamServersTitle: '上游服务节点'`
- `nodeFallbackPrefix: '节点'`
- `nodeName: '节点名称'`
- `nodeUrl: '接口地址 (URL)'`
- `nodeWeight: '权重'`
- `nodeAdvancedOptions: '高级选项（模型过滤 / 专属密钥池）'`
- `advancedNetworkOptions: '高级网络与超时参数'`
- `logLevelTitle: '日志输出级别'`
- `logRetentionDaysTitle: '日志保留天数'`
- `enableTransactionLogs: '记录请求日志'`
- `upstreamTimeoutTitle: '请求超时时间'`
- `countTokensModelTitle: 'Token 计数模型'`
- `stripFingerprintsTitle: '清理客户端系统指纹'`
- `ignoredToolsTitle: '过滤工具列表'`
- `customInstructionTitle: '全局附加系统指令'`
- `ephemeralUserMessagesTitle: '临时用户消息清理规则'`
- `ephemeralSystemMessagesTitle: '临时系统消息清理规则'`

- [ ] **Step 2: Update `config` translations in `ui/src/i18n/locales/en.ts`**

Update the corresponding keys in `ui/src/i18n/locales/en.ts`:
- `modalTitle: 'System Configuration'`
- `modalSub: 'Manage upstream nodes, request preprocessing, and model routing'`
- `tabGeneral: 'General & Logs'`, `tabGeneralDesc: 'Log verbosity & retention policy'`
- `tabUpstream: 'Upstream Nodes'`, `tabUpstreamDesc: 'Node endpoints & traffic weights'`
- `tabInstructions: 'Preprocessing'`, `tabInstructionsDesc: 'System prompts, fingerprints & tool filters'`
- `tabMappings: 'Model Mapping'`, `tabMappingsDesc: 'Model routing rules per effort level'`
- `tabSecurity: 'Security & Reset'`, `tabSecurityDesc: 'Admin credentials & factory reset'`
- `upstreamServersTitle: 'Upstream Service Nodes'`
- `nodeFallbackPrefix: 'Node'`
- `nodeName: 'Node Name'`
- `nodeUrl: 'Endpoint URL'`
- `nodeWeight: 'Weight'`
- `nodeAdvancedOptions: 'Advanced Options (Model Filter / API Key Pool)'`
- `advancedNetworkOptions: 'Advanced Network & Timeout'`
- `logLevelTitle: 'Log Verbosity Level'`
- `logRetentionDaysTitle: 'Log Retention (Days)'`
- `enableTransactionLogs: 'Record Transaction Logs'`
- `upstreamTimeoutTitle: 'Upstream Request Timeout'`
- `countTokensModelTitle: 'Token Counting Model'`
- `stripFingerprintsTitle: 'Strip Client System Fingerprints'`
- `ignoredToolsTitle: 'Filtered Tools'`
- `customInstructionTitle: 'Global Custom System Instruction'`
- `ephemeralUserMessagesTitle: 'Ephemeral User Message Rules'`
- `ephemeralSystemMessagesTitle: 'Ephemeral System Message Rules'`

- [ ] **Step 3: Run typecheck to verify locale dictionary consistency**

Run: `npm run typecheck`
Expected: PASS with 0 errors.

- [ ] **Step 4: Commit Task 2**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "feat(i18n): replace raw env var config labels with human-friendly bilingual text"
```

---

### Task 3: Refactor `ConfigModal.tsx` & `UpstreamNodesOverview.tsx`

**Files:**
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx`
- Modify: `ui/src/components/ConfigModal.tsx`

**Interfaces:**
- Consumes from `ui/src/utils/upstreamNodeHelpers.ts`:
  - `getCompactHost`
  - `resolveServerDisplayName`
  - `parseServerModelsInput`
  - `parseServerApiKeysInput`
  - `shouldShowTrafficSplitPreview`
  - `reindexRecordAfterRemove`

- [ ] **Step 1: Remove redundant `DIRECT / PROXY` badge in `ui/src/components/dashboard/UpstreamNodesOverview.tsx`**

In `ui/src/components/dashboard/UpstreamNodesOverview.tsx`:
- Remove `const isDirect = node.type === 'direct';` and the `<span ...>{isDirect ? 'DIRECT' : 'PROXY'}</span>` badge from Row 1 of each node card so the card header cleanly displays `node.name`, weight badge, and health status pill.

- [ ] **Step 2: Refactor `ui/src/components/ConfigModal.tsx` state, save payload, and dirty tracking**

In `ui/src/components/ConfigModal.tsx`:
1. Import `getCompactHost`, `resolveServerDisplayName`, `parseServerModelsInput`, `parseServerApiKeysInput`, `shouldShowTrafficSplitPreview`, and `reindexRecordAfterRemove` from `../utils/upstreamNodeHelpers` (remove local `getCompactHost`).
2. Remove `proxyUrl` state and remove `proxyUrl` / `useProxy` from `UpstreamServerConfig` and `ConfigSnapshot`.
3. Add `const [expandedAdvancedServers, setExpandedAdvancedServers] = useState<Record<number, boolean>>({});` and `const [showAdvancedNetwork, setShowAdvancedNetwork] = useState<boolean>(false);`.
4. Fix node expansion check: `const isExpanded = Boolean(expandedServers[idx]);` so nodes are collapsed into a single-line row by default, and clicking `全部折叠` (`setExpandedServers({})`) collapses all nodes.
5. In `handleSave`:
   - Serialize each server in `upstreamServers.map((s, idx) => ...)` using `parseServerModelsInput(serverModelInputs[idx], s.allowedModels)` and `parseServerApiKeysInput(serverKeyInputs[idx], s.apiKeys)` so both `allowedModels` and `apiKeys` are accurately saved even if the user saves via `⌘+S` before blurring.
   - Update `upstreamServers` state and `initialConfigRef.current` with the normalized servers and synchronized `serverModelInputs` / `serverKeyInputs`.
6. When deleting a node at index `idx`:
   - Update `upstreamServers` by filtering out `idx`.
   - Re-index `serverModelInputs`, `serverKeyInputs`, `expandedServers`, and `expandedAdvancedServers` using `reindexRecordAfterRemove(..., idx)`.
7. In `dirtyTabs` calculation (`useMemo`):
   - Move `countTokensModel !== snap.countTokensModel` and `upstreamTimeoutMs !== snap.upstreamTimeoutMs` from `generalDirty` to `upstreamDirty`.

- [ ] **Step 3: Refactor `ConfigModal.tsx` Tab 2 (`upstream`) and friendly labels across Tabs 1, 3, 4, 5**

In `ui/src/components/ConfigModal.tsx`:
1. **Remove redundant secondary uppercase group headers** inside Tab 1 (`generalGroup`), Tab 2 (`upstreamGroup`), Tab 3 (`translationGroup`), and Tab 5 (`securityGroup`) since the desktop Tab Header Banner and mobile Tab Pills already display the active section title and description.
2. **Tab 2 (`upstream`) layout**:
   - **Traffic Split Preview Bar**: Render conditionally only when `shouldShowTrafficSplitPreview(upstreamServers)` is `true`. Use `resolveServerDisplayName(server, idx, t('config.nodeFallbackPrefix', '节点'))` for legend labels.
   - **Single-Line Collapsed Node Card**:
     - Left side: `#${idx + 1}` badge + status dot + `displayName` (`font-semibold text-[var(--text-primary)] truncate`) + (if `server.name?.trim()` is set and `compactHost` is non-empty, show `compactHost` in `font-mono text-[11px] text-[var(--text-secondary)] truncate hidden sm:inline`) + (if `currentModelCount > 0`, show `模型 ×${currentModelCount}` pill) + (if `currentKeyCount > 0`, show `Key ×${currentKeyCount}` pill) + traffic share `%` badge.
     - Right side: Enable switch + Delete button + Expand chevron.
   - **Streamlined Expanded Node Body**:
     - Primary 12-col row: `节点名称` (`col-span-12 sm:col-span-4`), `接口地址 (URL)` (`col-span-8 sm:col-span-6`), `权重` (`col-span-4 sm:col-span-2`).
     - Collapsible per-node advanced toggle (`expandedAdvancedServers[idx]`): button showing `t('config.nodeAdvancedOptions')` with active count pills for models/keys when configured.
     - When `expandedAdvancedServers[idx]` is open: 2-column grid (or stacked on mobile) with `允许模型` (`serverAllowedModelsTitle`) comma-separated input and `Gemini API Keys (直连密钥池)` (`serverApiKeys`) textarea (2 rows, `font-mono`).
   - **Collapsible Bottom "Advanced Network & Timeout" Panel**:
     - Button header with `Sliders` icon, `t('config.advancedNetworkOptions')`, right-aligned summary badge (`${upstreamTimeoutMs} ms${countTokensModel ? ` · ${countTokensModel}` : ''}`), and `ChevronDown`.
     - When `showAdvancedNetwork` is `true`, render the 2-column grid with `t('config.upstreamTimeoutTitle')` (`upstreamTimeoutMs`) and `t('config.countTokensModelTitle')` (`countTokensModel`).
3. **Human-friendly labels & theme-adaptive text colors across Tabs 1, 3, 5**:
   - Tab 1 (`general`): Replace `LOG_LEVEL` with `t('config.logLevelTitle')`, `LOG_RETENTION_DAYS` with `t('config.logRetentionDaysTitle')`, and `ENABLE_TRANSACTION_LOGS` with `t('config.enableTransactionLogs')`. Use `text-[var(--text-primary)]` for labels and `text-[var(--text-secondary)]` for descriptions.
   - Tab 3 (`instructions`): Replace `STRIP_SYSTEM_FINGERPRINTS` with `t('config.stripFingerprintsTitle')`, `IGNORED_TOOLS` with `t('config.ignoredToolsTitle')`, `CUSTOM_SYSTEM_INSTRUCTION` with `t('config.customInstructionTitle')`, `EPHEMERAL_USER_MESSAGES` with `t('config.ephemeralUserMessagesTitle')`, and `EPHEMERAL_SYSTEM_MESSAGES` with `t('config.ephemeralSystemMessagesTitle')`.

- [ ] **Step 4: Format, typecheck, test, and build**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck`: 0 errors
- `npm run format:check`: All matched files use Prettier code style!
- `npm test`: All 11 test suites pass
- `npm run build`: Vite production bundle succeeds

- [ ] **Step 5: Commit Task 3**

```bash
git add ui/src/components/ConfigModal.tsx ui/src/components/dashboard/UpstreamNodesOverview.tsx
git commit -m "feat(ui): compact upstream node config, remove dead proxy fields, and refine labels"
```
