# Upstream Node Weight Quick-Adjust & API Keys UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move upstream server scheduling weight controls into the collapsed node header bar for rapid adjustment without expanding cards, flatten the expanded node settings, and replace the raw API keys textarea with a batch-pasteable, masked key capsule manager.

**Architecture:** Extract pure, unit-tested helper functions in `ui/src/utils/upstreamNodeHelpers.ts` for weight clamping (`1..1000`), API key masking (`first 6 + ... + last 4`), batch key parsing/deduplicating append, and single-key removal. Update `ConfigModal.tsx` to render an inline `[-][weight][+]` stepper in the collapsed node header (with click propagation stopped) and a flattened expanded form featuring a masked key capsule list with batch paste, visibility toggle, copy, and per-key delete actions.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide React icons, Vitest.

**Spec:** Approved in-chat design (Option A: inline weight stepper in collapsed header + flattened expanded body + masked API key capsule manager).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new functions or state declarations; all helper functions in `ui/src/utils/upstreamNodeHelpers.ts` must have explicit parameter and return types.
- **Backward Compatibility**: The persisted `UpstreamServerConfig` structure (`weight: number`, `apiKeys?: string[]`, `type?: 'proxy' | 'direct'`, `allowedModels?: string[]`) sent to `POST /api/admin/config` must remain 100% compatible with the backend `ConfigManager`.
- **Click Propagation Isolation**: Every interactive control inside the collapsed node header (weight stepper `-`, weight `<input>`, weight `+`, enable switch, delete button, chevron) must stop event propagation (`e.stopPropagation()`) so adjusting weight never accidentally expands or collapses the node card.
- **Pending Key Input Flush on Save**: If a user types a key into the add-key input field and clicks "Save" (`handleSave`) without clicking "Add" first, `handleSave` must automatically merge any non-empty draft input in `serverKeyInputs[idx]` into `apiKeys` so user input is never lost.

## Review Focus

1. **Invalid or Out-of-Range Weight Inputs**: Typing `0`, `-5`, `9999`, or clearing the weight input in the collapsed header must clamp safely to integer `[1, 1000]` (defaulting to `1`) via `clampServerWeight`.
2. **Batch Paste of Multiple Keys**: Pasting multi-line, comma-separated, or space-separated keys into the single-line key input must split, trim, deduplicate against existing keys, and append all valid keys in one action.
3. **Short API Key Masking**: Keys shorter than 10 characters must be masked as `'***'` instead of exposing characters via overlapping slices.
4. **Node Deletion Index Shifting**: Deleting an upstream node at index `idx` must shift `serverModelInputs`, `serverKeyInputs`, `expandedServers`, and `revealedServerKeys` indices cleanly using `reindexRecordAfterRemove`.
5. **Uncommitted Key Input on Form Save**: Typing a key in `serverKeyInputs[idx]` without pressing Enter/Add must still mark `isDirty = true` and be included in `normalizedServers[idx].apiKeys` upon saving.

---

### Task 1: Upstream Node Weight & API Key Helper Utilities

**Files:**
- Modify: `ui/src/utils/upstreamNodeHelpers.ts:100-135`
- Test: `tests/upstreamNodeHelpers.test.ts`

**Interfaces:**
- Produces:
  - `clampServerWeight(value: unknown, fallback?: number): number`
  - `maskServerApiKey(key: string): string`
  - `appendServerApiKeys(currentKeys: ReadonlyArray<string> | undefined, rawInput: string): string[]`
  - `removeServerApiKeyAtIndex(currentKeys: ReadonlyArray<string> | undefined, targetIndex: number): string[]`
  - Updated `parseServerApiKeysInput(rawInput?: string, fallbackKeys?: ReadonlyArray<string>): string[]`

- [x] **Step 1: Write the failing unit tests in `tests/upstreamNodeHelpers.test.ts`**

Add tests for `clampServerWeight`, `maskServerApiKey`, `appendServerApiKeys`, and `removeServerApiKeyAtIndex`:

```typescript
import {
  extractHost,
  getCompactHost,
  resolveServerDisplayName,
  parseServerModelsInput,
  parseServerApiKeysInput,
  clampServerWeight,
  maskServerApiKey,
  appendServerApiKeys,
  removeServerApiKeyAtIndex,
  shouldShowTrafficSplitPreview,
  reindexRecordAfterRemove,
  calculateUpstreamNodeSummary,
} from '../ui/src/utils/upstreamNodeHelpers';
```

And inside `describe('upstreamNodeHelpers', () => { ... })`:

```typescript
  it('clampServerWeight clamps numeric and string values to integer [1, 1000]', () => {
    expect(clampServerWeight(5)).toBe(5);
    expect(clampServerWeight('42')).toBe(42);
    expect(clampServerWeight(0)).toBe(1);
    expect(clampServerWeight(-10)).toBe(1);
    expect(clampServerWeight(1500)).toBe(1000);
    expect(clampServerWeight('invalid', 3)).toBe(3);
    expect(clampServerWeight('', 1)).toBe(1);
    expect(clampServerWeight(3.8)).toBe(3);
  });

  it('maskServerApiKey masks keys preserving first 6 and last 4 chars, or *** for short keys', () => {
    expect(maskServerApiKey('AIzaSyD-1234567890abcdef8f2a')).toBe('AIzaSy...8f2a');
    expect(maskServerApiKey('  sk-ant03-abcdef1234  ')).toBe('sk-ant...1234');
    expect(maskServerApiKey('shortkey')).toBe('***');
    expect(maskServerApiKey('')).toBe('***');
  });

  it('appendServerApiKeys splits by newline, comma, or whitespace and deduplicates while preserving order', () => {
    const existing = ['AIzaKey1', 'AIzaKey2'];
    const result = appendServerApiKeys(
      existing,
      'AIzaKey2, AIzaKey3\nAIzaKey4   AIzaKey5\tAIzaKey1'
    );
    expect(result).toEqual(['AIzaKey1', 'AIzaKey2', 'AIzaKey3', 'AIzaKey4', 'AIzaKey5']);
    expect(appendServerApiKeys(undefined, '  ')).toEqual([]);
  });

  it('removeServerApiKeyAtIndex removes only the key at the target index', () => {
    const existing = ['AIzaKey1', 'AIzaKey2', 'AIzaKey3'];
    expect(removeServerApiKeyAtIndex(existing, 1)).toEqual(['AIzaKey1', 'AIzaKey3']);
    expect(removeServerApiKeyAtIndex(existing, -1)).toEqual(existing);
    expect(removeServerApiKeyAtIndex(existing, 99)).toEqual(existing);
    expect(removeServerApiKeyAtIndex(undefined, 0)).toEqual([]);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: FAIL with missing exports `clampServerWeight`, `maskServerApiKey`, `appendServerApiKeys`, `removeServerApiKeyAtIndex`.

- [x] **Step 3: Implement helper functions in `ui/src/utils/upstreamNodeHelpers.ts`**

Implement in `ui/src/utils/upstreamNodeHelpers.ts`:
- `clampServerWeight(value: unknown, fallback = 1): number`: parse number from `value`; if `!Number.isFinite(num)` return `Math.max(1, Math.min(1000, Math.floor(fallback) || 1))`; if `num < 1` return `1`; if `num > 1000` return `1000`; return `Math.floor(num)`.
- `maskServerApiKey(key: string): string`: `const trimmed = (key || '').trim(); if (trimmed.length < 10) return '***'; return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;`
- `parseServerApiKeysInput(rawInput?: string, fallbackKeys?: ReadonlyArray<string>): string[]`: split by `/[\n,\s]+/`, trim, filter non-empty, deduplicate with `Set`.
- `appendServerApiKeys(currentKeys: ReadonlyArray<string> | undefined, rawInput: string): string[]`: start with `const base = Array.isArray(currentKeys) ? [...currentKeys] : []`, split `rawInput` by `/[\n,\s]+/`, trim, filter non-empty, and push any item not already in `base`.
- `removeServerApiKeyAtIndex(currentKeys: ReadonlyArray<string> | undefined, targetIndex: number): string[]`: return `(currentKeys || []).filter((_, idx) => idx !== targetIndex)`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/upstreamNodeHelpers.test.ts`
Expected: PASS (all tests in `tests/upstreamNodeHelpers.test.ts` pass).

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/upstreamNodeHelpers.ts tests/upstreamNodeHelpers.test.ts
git commit -m "feat(ui): add upstream weight clamping and API key management helpers"
```

---

### Task 2: Localization Strings & Upstream Node UI Refactor in `ConfigModal.tsx`

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:535-555,637-662`
- Modify: `ui/src/i18n/locales/en.ts:542-560,653-678`
- Modify: `ui/src/components/ConfigModal.tsx:1-40,150-165,310-348,400-430,564-645,685-705,770-790,850-900,1280-1695`

**Interfaces:**
- Consumes from Task 1 (`ui/src/utils/upstreamNodeHelpers.ts`):
  - `clampServerWeight`
  - `maskServerApiKey`
  - `appendServerApiKeys`
  - `removeServerApiKeyAtIndex`

- [x] **Step 1: Add localization keys to `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Add to `config` section in `ui/src/i18n/locales/zh.ts`:
```typescript
    weightDecrease: '减小权重',
    weightIncrease: '增加权重',
    serverApiKeysAddPlaceholder: '输入或粘贴 API Key（支持多行/逗号/空格批量粘贴），回车添加...',
    serverApiKeysAddBtn: '添加',
    serverApiKeysEmpty: '未配置专属密钥，将默认透传客户端请求携带的 API Key',
    serverApiKeysClearAll: '清空',
    serverApiKeysShowPlain: '显示明文',
    serverApiKeysHidePlain: '隐藏明文',
    serverApiKeysCopy: '复制密钥',
    serverApiKeysCopied: '已复制',
    serverApiKeysRemove: '删除此密钥',
```

Add corresponding English translations to `config` section in `ui/src/i18n/locales/en.ts`:
```typescript
    weightDecrease: 'Decrease weight',
    weightIncrease: 'Increase weight',
    serverApiKeysAddPlaceholder:
      'Enter or paste API Keys (multi-line, comma, or space separated), press Enter...',
    serverApiKeysAddBtn: 'Add',
    serverApiKeysEmpty:
      'No dedicated keys configured; client request API key will be passed through by default',
    serverApiKeysClearAll: 'Clear All',
    serverApiKeysShowPlain: 'Show Keys',
    serverApiKeysHidePlain: 'Hide Keys',
    serverApiKeysCopy: 'Copy Key',
    serverApiKeysCopied: 'Copied',
    serverApiKeysRemove: 'Remove Key',
```

- [x] **Step 2: Update state management, dirty tracking, and save/revert handlers in `ui/src/components/ConfigModal.tsx`**

1. Import `Minus`, `Eye`, `EyeOff`, `Copy`, `Key` from `'lucide-react'` and `clampServerWeight`, `maskServerApiKey`, `appendServerApiKeys`, `removeServerApiKeyAtIndex` from `'../utils/upstreamNodeHelpers'`.
2. Replace `expandedAdvancedServers` with:
   - `const [revealedServerKeys, setRevealedServerKeys] = useState<Record<number, boolean>>({});`
   - `const [copiedKeyBadge, setCopiedKeyBadge] = useState<string | null>(null);`
3. In `fetchConfig()`:
   - Normalize each server's `apiKeys`: `apiKeys: Array.isArray(srv.apiKeys) && srv.apiKeys.length > 0 ? parseServerApiKeysInput(undefined, srv.apiKeys) : undefined`.
   - Set `setServerKeyInputs({})` (since `serverKeyInputs[idx]` now holds only the pending draft input text for the "Add Key" box, while `server.apiKeys` holds the committed key list).
   - Store `serverKeyInputs: {}` in `initialConfigRef.current` and reset `setRevealedServerKeys({})`.
4. Add helper handlers in `ConfigModal`:
   - `handleUpdateServerWeight(idx: number, nextWeight: unknown)`: updates `upstreamServers[idx].weight = clampServerWeight(nextWeight, upstreamServers[idx]?.weight ?? 1)`.
   - `handleAddServerKeys(idx: number, rawOverride?: string)`: reads `raw = rawOverride !== undefined ? rawOverride : (serverKeyInputs[idx] || '')`; computes `nextKeys = appendServerApiKeys(upstreamServers[idx]?.apiKeys, raw)`; updates `upstreamServers[idx].apiKeys = nextKeys.length > 0 ? nextKeys : undefined` and clears `serverKeyInputs[idx]` to `''`.
   - `handleRemoveServerKey(idx: number, keyIdx: number)`: computes `nextKeys = removeServerApiKeyAtIndex(upstreamServers[idx]?.apiKeys, keyIdx)` and updates `upstreamServers[idx].apiKeys = nextKeys.length > 0 ? nextKeys : undefined`.
   - `handleClearServerKeys(idx: number)`: sets `upstreamServers[idx].apiKeys = undefined` and `serverKeyInputs[idx] = ''`.
   - `handleCopyServerKey(serverIdx: number, keyIdx: number, keyText: string)`: writes `keyText` to `navigator.clipboard?.writeText(keyText)`, sets `copiedKeyBadge(`${serverIdx}-${keyIdx}`)`, and clears it after 1500ms.
5. In `handleSave`:
   - Compute `const mergedKeys = appendServerApiKeys(s.apiKeys, serverKeyInputs[idx] || '');` so any uncommitted text in the draft input box is automatically added on save, and reset `nextKeyInputs` to `{}`.
6. In `isDirty` calculation:
   - Check `const hasPendingKeyDraft = Object.values(serverKeyInputs).some((v) => Boolean(v && v.trim()));` along with `JSON.stringify(upstreamServers) !== JSON.stringify(snap.upstreamServers)` and `JSON.stringify(serverModelInputs) !== JSON.stringify(snap.serverModelInputs)`.
7. In `handleDeleteServer(idx)`:
   - Reindex `revealedServerKeys` via `setRevealedServerKeys((prev) => reindexRecordAfterRemove(prev, idx))`.

- [x] **Step 3: Render inline weight stepper in collapsed header and flattened API keys capsule manager in `ui/src/components/ConfigModal.tsx`**

1. **Collapsed Header Row (`ConfigModal.tsx` around lines 1317-1450)**:
   - Left badges: `#${idx + 1}`, status dot, `displayName`, `compactHost` (when `hasCustomName`), server mode badge (`server.type === 'proxy'` -> purple `t('config.modeProxyShort', '代理')`, else indigo `t('config.modeDirectShort', '直连')`), `模型 ×${currentModelCount}`, `Key ×${currentKeyCount}`.
   - Right controls (`onClick={(e) => e.stopPropagation()}`):
     - **Inline Weight Stepper + Share Pill**:
       - Compact container (`inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 space-x-0.5`):
         - `<span className="text-[10px] text-[var(--text-secondary)] px-1 hidden sm:inline">{t('config.nodeWeight', '权重')}</span>`
         - `<button type="button" data-testid={`server-weight-dec-${idx}`} disabled={server.weight <= 1} onClick={() => handleUpdateServerWeight(idx, (Number(server.weight) || 1) - 1)} title={t('config.weightDecrease', '减小权重')} ...><Minus className="w-2.5 h-2.5" /></button>`
         - `<input type="number" min={1} max={1000} data-testid={`server-weight-input-${idx}`} value={server.weight} onChange={(e) => handleUpdateServerWeight(idx, e.target.value)} className="w-10 text-center text-[11px] font-mono font-semibold bg-transparent text-[var(--text-primary)] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />`
         - `<button type="button" data-testid={`server-weight-inc-${idx}`} disabled={server.weight >= 1000} onClick={() => handleUpdateServerWeight(idx, (Number(server.weight) || 1) + 1)} title={t('config.weightIncrease', '增加权重')} ...><Plus className="w-2.5 h-2.5" /></button>`
       - Share percentage badge (`${pct}%` when enabled, or `t('config.nodeDisabled', '已禁用')`).
     - Enable toggle switch, Delete button, and Expand/Collapse Chevron button.
2. **Expanded Node Body (flattened, no nested `expandedAdvancedServers`)**:
   - **Row 1 (12-column grid)**:
     - `col-span-12 sm:col-span-4`: Node Name (`server.name`)
     - `col-span-12 sm:col-span-5`: Endpoint URL (`server.url`)
     - `col-span-12 sm:col-span-3`: Server Type (`CustomSelect` with `direct` / `proxy`)
   - **Row 2**:
     - Allowed Models input (`serverModelInputs[idx]`)
   - **Row 3 (API Keys Capsule Manager)**:
     - Header row with `Key` icon + `t('config.serverApiKeys', 'Gemini API Keys (直连密钥池)')` + count badge; right side action buttons when `currentKeyCount > 0`:
       - Visibility toggle button (`Eye` / `EyeOff`, `data-testid={`server-keys-toggle-visibility-${idx}`}`)
       - Clear all keys button (`Trash2`, `data-testid={`server-keys-clear-${idx}`}`)
     - Input bar with `<input type="text" data-testid={`server-key-input-${idx}`} ... />` (handling `Enter` to add, and `onPaste` when clipboard text matches `/[\n,\s]/` to immediately call `handleAddServerKeys(idx, pastedText)`) + `<button type="button" data-testid={`server-key-add-btn-${idx}`} onClick={() => handleAddServerKeys(idx)}>` (`Plus` + `t('config.serverApiKeysAddBtn', '添加')`).
     - Capsule list container:
       - If `currentKeys.length > 0`: render flex-wrap capsules, each displaying `#${kIdx + 1}`, `isRevealed ? keyStr : maskServerApiKey(keyStr)`, copy button (`Copy` / `Check`), and delete button (`X`, `data-testid={`server-key-remove-${idx}-${kIdx}`}`).
       - If `currentKeys.length === 0`: render empty state hint `t('config.serverApiKeysEmpty')`.

- [x] **Step 4: Run verification suite (`npm run check && npm run build`)**

Run: `npm run check && npm run build`
Expected: TypeScript typecheck (Worker + UI), Prettier format check (or `npm run format`), all Vitest suites, and Vite production UI build pass with 0 errors.

- [x] **Step 5: Commit**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/components/ConfigModal.tsx
git commit -m "feat(ui): add inline weight stepper in collapsed node bar and capsule API key manager"
```
