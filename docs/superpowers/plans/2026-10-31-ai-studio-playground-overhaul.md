# AI Studio Chat Workbench Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade `PlaygroundView` into a full Google AI Studio 3-column workbench with browser `localStorage` multi-session chat history, `<CustomSelect />` dropdown model pickers, and automatic protocol locking once a conversation begins.

**Architecture:** Extend `ui/src/utils/playgroundChatHelper.ts` with pure, typed session management and `localStorage` persistence helpers (`PlaygroundChatSession`, auto-titling, 50-session pruning, model option builders, and protocol lock predicates) backed by unit tests in `tests/playgroundChatHelper.test.ts`. Update `zh.ts` and `en.ts` with session history and protocol lock localization strings, then refactor `ui/src/components/PlaygroundView.tsx` into a 3-column layout (collapsible Left History Sidebar + Center Chat Canvas + collapsible Right Run Settings Panel).

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide React, Vitest.

**Spec:** Approved in-chat AI Studio Chat Workbench design (2026-10-31).

## Global Constraints

- Zero `any` in all newly added or modified TypeScript functions and interfaces (`AGENTS.md` Constraint 3).
- Do not weaken or remove any existing test assertions in `tests/playgroundChatHelper.test.ts` (`AGENTS.md` Anti-Pattern 7).
- Never persist user custom `apiKey` or `adminKey` into `localStorage` when saving `PlaygroundChatSession` objects (`AGENTS.md` Constraint 5).
- Use `<CustomSelect />` for all model selection controls (both in the top header bar and in the Right Run Settings sidebar).

## Review Focus

- `isPlaygroundProtocolLocked(turns, isStreaming)` must return `true` whenever `turns.length > 0` or `isStreaming === true`, preventing protocol switching mid-conversation, and immediately unlock (`false`) when the user clicks "New Chat", "Clear Chat", or deletes all turns in the session.
- Switching between saved sessions while `isStreaming` is active must abort the active `AbortController` first so streaming chunks from the previous session never leak into the newly selected session.
- Session titles must default to `'New Chat'` / `'新对话'` when empty, automatically derive a concise title (up to 28 characters) from the first user turn's content if the session has not been manually renamed, and preserve custom titles when the user renames a session.
- `savePlaygroundSessionsToStorage` must cap persisted sessions at `MAX_PLAYGROUND_SESSIONS` (50) sorted by `updatedAt` descending and never include `apiKey` or `adminKey`.
- Selecting `'__custom__'` in the `<CustomSelect />` model dropdown must switch `isCustomModel` to `true` and reveal the custom model ID input; selecting any preset model must switch `isCustomModel` to `false` and set `model` to that preset.

---

### Task 1: Session Persistence, Model Options & Protocol Lock Helpers

**Files:**
- Modify: `ui/src/utils/playgroundChatHelper.ts`
- Test: `tests/playgroundChatHelper.test.ts`

**Interfaces:**
- Produces in `ui/src/utils/playgroundChatHelper.ts`:
  - `PLAYGROUND_SESSIONS_STORAGE_KEY = 'app_hub_playground_sessions_v1'`
  - `PLAYGROUND_CUSTOM_MODEL_VALUE = '__custom__'`
  - `MAX_PLAYGROUND_SESSIONS = 50`
  - `interface PlaygroundChatSession`
  - `createPlaygroundSession(partial?: Partial<PlaygroundChatSession>): PlaygroundChatSession`
  - `deriveSessionTitleFromTurns(turns: ReadonlyArray<PlaygroundChatTurn>, fallbackTitle?: string): string`
  - `isPlaygroundProtocolLocked(turns: ReadonlyArray<PlaygroundChatTurn>, isStreaming: boolean): boolean`
  - `buildPlaygroundModelSelectOptions(models: ReadonlyArray<string>, customLabel: string): SelectOptionItem[]`
  - `upsertPlaygroundSession(sessions: ReadonlyArray<PlaygroundChatSession>, updated: PlaygroundChatSession, maxSessions?: number): PlaygroundChatSession[]`
  - `loadPlaygroundSessionsFromStorage(storage?: Pick<Storage, 'getItem'>): PlaygroundChatSession[]`
  - `savePlaygroundSessionsToStorage(sessions: ReadonlyArray<PlaygroundChatSession>, storage?: Pick<Storage, 'setItem'>): void`

- [x] **Step 1: Write the failing unit tests in `tests/playgroundChatHelper.test.ts`**

Append the new test cases to `tests/playgroundChatHelper.test.ts`:
```ts
import {
  PLAYGROUND_DEFAULT_MODELS,
  PLAYGROUND_CUSTOM_MODEL_VALUE,
  PlaygroundChatTurn,
  PlaygroundRunSettings,
  PlaygroundChatSession,
  buildPlaygroundRequest,
  extractSseDataDelta,
  extractNonStreamResult,
  buildPlaygroundCurlCommand,
  createPlaygroundSession,
  deriveSessionTitleFromTurns,
  isPlaygroundProtocolLocked,
  buildPlaygroundModelSelectOptions,
  upsertPlaygroundSession,
  loadPlaygroundSessionsFromStorage,
  savePlaygroundSessionsToStorage,
} from '../ui/src/utils/playgroundChatHelper';
```
And add these `it(...)` blocks inside `describe('playgroundChatHelper', ...)`:
```ts
  it('locks protocol switching when turns exist or streaming is active, and unlocks when empty', () => {
    expect(isPlaygroundProtocolLocked([], false)).toBe(false);
    expect(isPlaygroundProtocolLocked([], true)).toBe(true);
    expect(isPlaygroundProtocolLocked(sampleTurns, false)).toBe(true);
  });

  it('derives concise session title from first user turn and falls back when empty', () => {
    expect(deriveSessionTitleFromTurns([], '新对话')).toBe('新对话');
    expect(
      deriveSessionTitleFromTurns([
        {
          id: 'u1',
          role: 'user',
          content: '   用 TypeScript 实现一个支持重试与指数退避的 fetchWithRetry 包装器函数   ',
          timestamp: 100,
        },
      ])
    ).toBe('用 TypeScript 实现一个支持重试与指数退避的…');
  });

  it('builds CustomSelect options for preset models plus custom model option', () => {
    const opts = buildPlaygroundModelSelectOptions(PLAYGROUND_DEFAULT_MODELS, '自定义模型...');
    expect(opts).toHaveLength(4);
    expect(opts[0]).toEqual({ value: 'gemini-pro-latest', label: 'gemini-pro-latest' });
    expect(opts[3]).toEqual({
      value: PLAYGROUND_CUSTOM_MODEL_VALUE,
      label: '自定义模型...',
    });
  });

  it('upserts, sorts by updatedAt desc, caps at maxSessions, and round-trips through storage without credentials', () => {
    const store: Record<string, string> = {};
    const mockStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    };

    const s1 = createPlaygroundSession({
      id: 'sess-1',
      title: 'First Chat',
      protocol: 'gemini',
      updatedAt: 1000,
      turns: [{ id: 't1', role: 'user', content: 'Hi', timestamp: 1000 }],
    });
    const s2 = createPlaygroundSession({
      id: 'sess-2',
      title: 'Second Chat',
      protocol: 'claude',
      updatedAt: 2000,
      turns: [{ id: 't2', role: 'user', content: 'Hello Claude', timestamp: 2000 }],
    });

    const list = upsertPlaygroundSession([s1], s2, 50);
    expect(list.map((s) => s.id)).toEqual(['sess-2', 'sess-1']);

    savePlaygroundSessionsToStorage(list, mockStorage);
    const rawSaved = Object.values(store)[0] || '';
    expect(rawSaved).not.toContain('apiKey');
    expect(rawSaved).not.toContain('adminKey');

    const loaded = loadPlaygroundSessionsFromStorage(mockStorage);
    expect(loaded).toHaveLength(2);
    expect(loaded[0]?.id).toBe('sess-2');
    expect(loaded[0]?.protocol).toBe('claude');
  });
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: FAIL with missing exports (`createPlaygroundSession`, `isPlaygroundProtocolLocked`, etc.).

- [x] **Step 3: Implement the session, model option, and protocol lock helpers in `ui/src/utils/playgroundChatHelper.ts`**

Add the following types and functions to `ui/src/utils/playgroundChatHelper.ts` (importing `SelectOptionItem` from `./logPayloadHelpers`):

```ts
import type { SelectOptionItem } from './logPayloadHelpers';

export const PLAYGROUND_SESSIONS_STORAGE_KEY = 'app_hub_playground_sessions_v1';
export const PLAYGROUND_CUSTOM_MODEL_VALUE = '__custom__';
export const MAX_PLAYGROUND_SESSIONS = 50;

export interface PlaygroundChatSession {
  id: string;
  title: string;
  isCustomTitle?: boolean;
  createdAt: number;
  updatedAt: number;
  protocol: PlaygroundProtocol;
  model: string;
  isCustomModel: boolean;
  customModelName: string;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  thinkingEnabled: boolean;
  systemInstruction: string;
  turns: PlaygroundChatTurn[];
}

export function createPlaygroundSession(
  partial: Partial<PlaygroundChatSession> = {}
): PlaygroundChatSession {
  const now = Date.now();
  return {
    id: partial.id || `chat-${now}-${Math.random().toString(36).slice(2, 7)}`,
    title: partial.title ?? '',
    isCustomTitle: Boolean(partial.isCustomTitle),
    createdAt: typeof partial.createdAt === 'number' ? partial.createdAt : now,
    updatedAt: typeof partial.updatedAt === 'number' ? partial.updatedAt : now,
    protocol: partial.protocol === 'claude' ? 'claude' : 'gemini',
    model: partial.model || PLAYGROUND_DEFAULT_MODELS[0] || 'gemini-pro-latest',
    isCustomModel: Boolean(partial.isCustomModel),
    customModelName: partial.customModelName || '',
    temperature: typeof partial.temperature === 'number' ? partial.temperature : 1.0,
    maxTokens: typeof partial.maxTokens === 'number' ? partial.maxTokens : 8192,
    stream: partial.stream !== false,
    thinkingEnabled: Boolean(partial.thinkingEnabled),
    systemInstruction: partial.systemInstruction || '',
    turns: Array.isArray(partial.turns) ? [...partial.turns] : [],
  };
}

export function deriveSessionTitleFromTurns(
  turns: ReadonlyArray<PlaygroundChatTurn>,
  fallbackTitle = 'New Chat'
): string {
  const firstUser = turns.find((t) => t.role === 'user' && t.content.trim().length > 0);
  if (!firstUser) return fallbackTitle;
  const singleLine = firstUser.content.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= 28) return singleLine;
  return `${singleLine.slice(0, 27)}…`;
}

export function isPlaygroundProtocolLocked(
  turns: ReadonlyArray<PlaygroundChatTurn>,
  isStreaming: boolean
): boolean {
  return isStreaming || turns.length > 0;
}

export function buildPlaygroundModelSelectOptions(
  models: ReadonlyArray<string>,
  customLabel: string
): SelectOptionItem[] {
  const items: SelectOptionItem[] = models.map((m) => ({
    value: m,
    label: m,
  }));
  items.push({
    value: PLAYGROUND_CUSTOM_MODEL_VALUE,
    label: customLabel,
  });
  return items;
}

export function upsertPlaygroundSession(
  sessions: ReadonlyArray<PlaygroundChatSession>,
  updated: PlaygroundChatSession,
  maxSessions = MAX_PLAYGROUND_SESSIONS
): PlaygroundChatSession[] {
  const filtered = sessions.filter((s) => s.id !== updated.id);
  const merged = [updated, ...filtered];
  merged.sort((a, b) => b.updatedAt - a.updatedAt);
  return merged.slice(0, maxSessions);
}

export function loadPlaygroundSessionsFromStorage(
  storage?: Pick<Storage, 'getItem'>
): PlaygroundChatSession[] {
  const targetStorage =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!targetStorage) return [];
  try {
    const raw = targetStorage.getItem(PLAYGROUND_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) =>
        createPlaygroundSession({
          id: typeof item.id === 'string' ? item.id : undefined,
          title: typeof item.title === 'string' ? item.title : '',
          isCustomTitle: Boolean(item.isCustomTitle),
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
          updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
          protocol: item.protocol === 'claude' ? 'claude' : 'gemini',
          model: typeof item.model === 'string' ? item.model : 'gemini-pro-latest',
          isCustomModel: Boolean(item.isCustomModel),
          customModelName: typeof item.customModelName === 'string' ? item.customModelName : '',
          temperature: typeof item.temperature === 'number' ? item.temperature : 1.0,
          maxTokens: typeof item.maxTokens === 'number' ? item.maxTokens : 8192,
          stream: item.stream !== false,
          thinkingEnabled: Boolean(item.thinkingEnabled),
          systemInstruction:
            typeof item.systemInstruction === 'string' ? item.systemInstruction : '',
          turns: Array.isArray(item.turns) ? (item.turns as PlaygroundChatTurn[]) : [],
        })
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_PLAYGROUND_SESSIONS);
  } catch {
    return [];
  }
}

export function savePlaygroundSessionsToStorage(
  sessions: ReadonlyArray<PlaygroundChatSession>,
  storage?: Pick<Storage, 'setItem'>
): void {
  const targetStorage =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!targetStorage) return;
  try {
    const sanitized = sessions.slice(0, MAX_PLAYGROUND_SESSIONS).map((s) => ({
      id: s.id,
      title: s.title,
      isCustomTitle: Boolean(s.isCustomTitle),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      protocol: s.protocol,
      model: s.model,
      isCustomModel: s.isCustomModel,
      customModelName: s.customModelName,
      temperature: s.temperature,
      maxTokens: s.maxTokens,
      stream: s.stream,
      thinkingEnabled: s.thinkingEnabled,
      systemInstruction: s.systemInstruction,
      turns: s.turns,
    }));
    targetStorage.setItem(PLAYGROUND_SESSIONS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}
```

- [x] **Step 4: Run the unit tests to verify they pass**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: PASS (8 passed)

- [x] **Step 5: Commit Task 1**

```bash
git add ui/src/utils/playgroundChatHelper.ts tests/playgroundChatHelper.test.ts
git commit -m "feat(playground): add local session persistence, model options, and protocol lock helpers"
```

---

### Task 2: Localization Strings for History Sidebar & Protocol Lock

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`

**Interfaces:**
- Produces new `playground.*` localization keys in `zh.ts` and `en.ts`:
  - `newChat`, `historyTitle`, `searchHistoryPlaceholder`, `noHistory`, `deleteSession`, `clearAllHistory`, `confirmClearAllHistory`, `untitledChat`, `turnsCount`, `protocolLockedHint`, `protocolLockedBadge`, `renameSession`, `toggleHistory`

- [x] **Step 1: Add new `playground` translation keys to `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

In `ui/src/i18n/locales/zh.ts` under `playground`:
```ts
    newChat: '新建对话',
    historyTitle: '历史对话',
    searchHistoryPlaceholder: '搜索历史对话...',
    noHistory: '暂无本地历史对话记录',
    deleteSession: '删除会话',
    clearAllHistory: '清空全部历史',
    confirmClearAllHistory: '确定要清空浏览器中保存的所有历史对话吗？',
    untitledChat: '新对话',
    turnsCount: '{count} 条对话',
    protocolLockedHint: '对话已开启，请求协议已锁定（新建或清空对话后可切换）',
    protocolLockedBadge: '协议已锁定',
    renameSession: '重命名标题',
    toggleHistory: '切换历史对话栏',
```

In `ui/src/i18n/locales/en.ts` under `playground`:
```ts
    newChat: 'New Chat',
    historyTitle: 'Chat History',
    searchHistoryPlaceholder: 'Search conversations...',
    noHistory: 'No saved conversations yet',
    deleteSession: 'Delete conversation',
    clearAllHistory: 'Clear All History',
    confirmClearAllHistory: 'Are you sure you want to delete all saved conversations from this browser?',
    untitledChat: 'New Chat',
    turnsCount: '{count} turns',
    protocolLockedHint: 'Protocol is locked once chat begins (start a new chat or clear turns to switch)',
    protocolLockedBadge: 'Protocol locked',
    renameSession: 'Rename chat',
    toggleHistory: 'Toggle history sidebar',
```

- [x] **Step 2: Run typecheck to verify locale files compile cleanly**

Run: `npm run typecheck`
Expected: PASS with 0 errors.

- [x] **Step 3: Commit Task 2**

```bash
git add ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "feat(i18n): add AI Studio chat history and protocol lock translations"
```

---

### Task 3: Refactor `PlaygroundView.tsx` into 3-Column AI Studio Workbench

**Files:**
- Modify: `ui/src/components/PlaygroundView.tsx`

**Interfaces:**
- Consumes from `ui/src/utils/playgroundChatHelper.ts`:
  - `PLAYGROUND_CUSTOM_MODEL_VALUE`
  - `PlaygroundChatSession`
  - `createPlaygroundSession`
  - `deriveSessionTitleFromTurns`
  - `isPlaygroundProtocolLocked`
  - `buildPlaygroundModelSelectOptions`
  - `upsertPlaygroundSession`
  - `loadPlaygroundSessionsFromStorage`
  - `savePlaygroundSessionsToStorage`
- Consumes `CustomSelect` from `ui/src/components/CustomSelect.tsx`.

- [x] **Step 1: Wire up multi-session state, `localStorage` synchronization, model dropdown handler, and protocol lock in `ui/src/components/PlaygroundView.tsx`**

In `ui/src/components/PlaygroundView.tsx`:
1. Import `CustomSelect` from `./CustomSelect` and additional Lucide icons (`Plus`, `MessageSquare`, `PanelLeft`, `Lock`, `Search`, `Edit3`).
2. Load initial sessions via `loadPlaygroundSessionsFromStorage()`:
   - Maintain `sessions: PlaygroundChatSession[]` and `activeSessionId: string`.
   - Maintain `isHistoryOpen: boolean` (default `() => getInitialPlaygroundSettingsOpen()` so desktop opens by default and `< 768px` mobile starts closed as an overlay drawer) and `historySearch: string`.
   - Maintain `isEditingTitle: boolean` and `editingTitleText: string` for inline session title renaming in the top bar.
3. Synchronize active session modifications (`turns`, `protocol`, `model`, `isCustomModel`, `customModelName`, `thinkingEnabled`, `stream`, `temperature`, `maxTokens`, `systemInstruction`) into `sessions` and persist non-empty sessions (or sessions with custom title / system instruction / turns) to `localStorage` via `savePlaygroundSessionsToStorage`.
4. Implement session lifecycle actions:
   - `handleNewChat()`: If streaming, call `handleStop()`. Create a fresh `PlaygroundChatSession` inheriting the current `model` and `protocol`, set it as active, and reset `turns` to `[]` (which immediately unlocks protocol switching).
   - `handleSelectSession(session: PlaygroundChatSession)`: If streaming, call `handleStop()`. Load all properties (`protocol`, `model`, `isCustomModel`, `customModelName`, `thinkingEnabled`, `stream`, `temperature`, `maxTokens`, `systemInstruction`, `turns`) from `session`.
   - `handleDeleteSession(sessionId: string, e: React.MouseEvent)`: Stop propagation, remove `sessionId` from `sessions` and storage; if `sessionId === activeSessionId`, switch to the next available session or create a fresh session.
   - `handleClearAllHistory()`: Confirm with `window.confirm(t('playground.confirmClearAllHistory'))`, clear `sessions` and `localStorage`, and reset to a fresh session.
5. Implement `<CustomSelect />` model selection:
   - Build options via `useMemo(() => buildPlaygroundModelSelectOptions(PLAYGROUND_DEFAULT_MODELS, t('playground.customModel', '自定义模型')), [t])`.
   - Selected dropdown value: `const selectModelValue = isCustomModel ? PLAYGROUND_CUSTOM_MODEL_VALUE : model;`.
   - On change (`handleModelDropdownChange(val: string)`): if `val === PLAYGROUND_CUSTOM_MODEL_VALUE`, call `handleSelectCustomModel()`; otherwise call `handleSelectModel(val)`.
6. Compute protocol lock state:
   - `const protocolLocked = isPlaygroundProtocolLocked(turns, isStreaming);`
   - Guard protocol change buttons: `onClick={() => { if (!protocolLocked) setProtocol('gemini'); }}` and `disabled={protocolLocked}`.

- [x] **Step 2: Render the 3-Column Google AI Studio Layout in `ui/src/components/PlaygroundView.tsx`**

1. **Left Column: Collapsible Chat History Sidebar (`isHistoryOpen`)**:
   - Mobile backdrop overlay (`md:hidden`) + `w-64 border-r border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/60 flex flex-col shrink-0 h-full select-none`.
   - Header with `+ 新建对话` primary button (`handleNewChat`) and search input (`historySearch`).
   - Scrollable session list showing each saved session's title (`session.title || deriveSessionTitleFromTurns(session.turns, t('playground.untitledChat'))`), protocol badge (`Gemini` / `Claude`), turn count badge, and hover delete button (`Trash2`).
   - Footer with `清空全部历史` button when `sessions.length > 0`.
2. **Center Column: Main Chat Workbench**:
   - **Top Header Bar**:
     - Left: History sidebar toggle button (`PanelLeft`), editable session title (click to rename inline), compact `<CustomSelect size="xs" />` model selector ( plus inline custom model badge if custom), and protocol status pill (`Gemini /v1beta` or `Claude /v1`, showing a `Lock` icon when `protocolLocked` is `true`).
     - Right: `系统提示词` toggle button, `获取代码` (cURL) button, `新建对话` quick icon/button, `清空对话` button (when `turns.length > 0`), and `运行参数` right-sidebar toggle button (`Sliders`).
   - **Empty State Canvas**:
     - Clean AI Studio welcome header, compact `<CustomSelect size="sm" />` model selector + protocol selector pill (unlocked before first message), and the 3 clickable starter prompt cards.
3. **Right Column: Run Settings Sidebar (`isSettingsOpen`)**:
   - **Model Selection**: Replace the stacked button list with `<CustomSelect size="md" value={selectModelValue} onChange={handleModelDropdownChange} options={modelSelectOptions} icon={<Sparkles className="w-3.5 h-3.5 text-indigo-500" />} />`. When `isCustomModel` is `true`, render the `.ui-input` text field for `customModelName` immediately below.
   - **Request Protocol (Locked after chat starts)**:
     - Label row with `Lock` badge when `protocolLocked` is `true`.
     - 2-column segmented switcher (`Gemini /v1beta` | `Claude /v1`) where both buttons have `disabled={protocolLocked}` and `opacity-60 cursor-not-allowed` when locked.
     - Helper caption below when `protocolLocked` is `true`: `t('playground.protocolLockedHint')`.

- [x] **Step 3: Format, typecheck, test, and build**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck`: 0 errors
- `npm run format:check`: All matched files use Prettier code style!
- `npm test`: All 12 test suites pass
- `npm run build`: Vite production bundle compiles cleanly

- [x] **Step 4: Commit Task 3**

```bash
git add ui/src/components/PlaygroundView.tsx
git commit -m "feat(playground): implement AI Studio 3-column workbench with local history, model dropdown, and protocol lock"
```
