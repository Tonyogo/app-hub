# Agent Roundtable Map-Reduce Parallel Blind Audit & Multi-Part XML Context Design Specification

- **Date**: 2026-11-22
- **Target**: `app-hub` UI Console — Agent Roundtable (`ui/src/utils/agentGroupChatHelper.ts`, `ui/src/components/AgentGroupChatView.tsx`, `ui/src/components/chat/ParallelAuditGroupCard.tsx`, `ui/src/components/chat/GroupChatMessageItem.tsx`, `ui/src/i18n/locales/*.ts`)
- **Scope**: Combine **Map-Reduce Parallel Blind Audit** (`audit_synthesis` templates) with **Multi-`parts[]` XML Context Isolation** (all templates), paired with a collapsible `<ParallelAuditGroupCard>` UI (default collapsed with live per-agent progress + default-expanded closing synthesis card below; mobile/narrow tabs + wide desktop side-by-side grid).
- **Constraints**: Zero new external npm dependencies; zero `any` in new/modified code; zero backend/Worker (`src/`) changes; backward-compatible flat `GroupChatMessage[]` storage model; single shared `requestAnimationFrame` batching with deferred `localStorage` persistence; full compliance with `AGENTS.md` and `npm run check`.

---

## 1. Shared Understanding & Goals

### 1.1 Confirmed User Experience Goals

1. **Map-Reduce Parallel Blind Audit for `audit_synthesis` Templates** (`stock_risk`, `stock_analysis`, `legal_counsel`, `tech_review`):
   - **Map Phase (Concurrent Blind Audit)**: Launch all enabled non-synthesizer specialists concurrently (`Promise.allSettled`). Specialists within the same batch are **physically blind to one another** (`blindBatchId` filtering) — they see only the host request and prior completed history, eliminating anchoring bias, groupthink, polite filler, and cross-specialist repetition while cutting latency by 2–3×.
   - **Reduce Phase (Default-Expanded Closing Verdict)**: Once the parallel batch settles, feed structured XML `<peer_report>` blocks (including explicit `status="failed"` gap declarations for any failed specialist) into the designated synthesizer, whose closing verdict renders **expanded by default** directly beneath the collapsed audit card.
   - **Subsequent Follow-Up Questions in Same Session**: Sending a new user message in an `audit_synthesis` session repeats the same fast "Parallel Blind Audit Collapsed Card (incorporating prior XML history, still blind within the new batch) → Closing Verdict Card" rhythm. Explicit `@mention` queries and manual "🔄 再讨论一轮" (`isFollowUpRound`) remain normal ungrouped bubbles.
2. **Multi-`parts[]` XML Context Isolation for All Templates**:
   - Replace flat `\n\n` string concatenation in `buildGeminiGroupChatRequest` with Gemini-native multi-`parts[]` arrays carrying explicit XML semantic tags (`<host_request>`, `<peer_report>`, `<final_verdict>`, `<turn_directive>`), preserving strict `user` / `model` role alternation while isolating Markdown headings/code blocks and guaranteeing a high-salience trailing `<turn_directive>` on every phase-aware turn.
3. **Focused Collapsible `<ParallelAuditGroupCard>` UX**:
   - **Collapsed by default** (like `ThinkingBlock`): displays aggregate status (`并行盲审 · 3 位专家`, live `1/3` progress or completion duration, amber/rose warning badge if partial failures occurred), compact per-specialist status pills (`搜索/分析中`, `输出中`, `✓ 3.2s`, `! 失败`), and a single-line live preview extracted from the active specialist's latest `**【要点】**` heading or opening line.
   - **Expanded on click**:
     - Mobile (`< 768px`) and narrow desktop canvases (`< 760px` card width) default to horizontal specialist **Tabs** so content is never squashed into narrow columns.
     - Wide desktop canvases (`>= 760px` card width, detected via lightweight `ResizeObserver` — zero Tailwind plugin dependencies) default to a **2–3 column side-by-side grid**, with an explicit desktop toggle pill (`分栏 / 标签`) in the card header.
   - **Resilience & Single-Agent In-Place Retry**: Failed specialists do not abort peers or block synthesis; clicking a failed pill expands directly to that specialist with a 1-click **in-place retry** (keeping the same `id` and `batchId`), plus a convenient **「🔄 重新生成终审收口」** shortcut when failures occurred or were retried.

---

## 2. Data Model & Multi-`parts[]` XML Context Protocol

### 2.1 Flat Storage Model Extension (`ui/src/utils/agentGroupChatHelper.ts`)

Add a single optional field to `GroupChatMessage`:
```ts
batchId?: string;
```

- `session.messages` remains a flat `GroupChatMessage[]` array (100% backward compatible with saved `localStorage` sessions; copy/delete/retry and `ThinkingBlock`/`GroundingSourcesBlock` work seamlessly).
- `loadGroupChatSessionsFromStorage` preserves `batchId` automatically since `messages` are restored intact.

### 2.2 Multi-`parts[]` XML Formatting in `buildGeminiGroupChatRequest`

Extend `options` with optional `blindBatchId?: string`:
```ts
options?: {
  adminKey?: string;
  customApiKey?: string;
  isSummary?: boolean;
  turnContext?: GroupChatTurnContext;
  blindBatchId?: string;
}
```

#### Message Filtering Rules
1. Exclude messages where `msg.isError` is `true` **UNLESS** `msg.senderType === 'agent' && msg.batchId && msg.batchId !== options?.blindBatchId` — i.e., failed specialists from a completed parallel batch (visible to the Reduce synthesizer, NOT to same-batch blind peers) are preserved as structured `status="failed"` XML gaps so the synthesizer never hallucinates "no risk found" for a missing dimension.
2. When `options?.blindBatchId` is provided: exclude ALL messages where `msg.batchId === options.blindBatchId` (strict physical blind-audit isolation within the batch).
3. Exclude empty non-error messages (`!msg.content.trim()`).

#### XML Tag Serialization & Attribute Escaping
Escape XML attribute quotes/angle brackets (`&`, `"`, `<`, `>`) on `speaker` and `role`:
- **User message (`senderType === 'user'`)** → `role: 'user'` part:
  ```xml
  <host_request>
  {trimmed content}
  </host_request>
  ```
- **Self agent message (`senderType === 'agent' && agentId === currentAgent.id && !isError`)** → `role: 'model'` part:
  `{trimmed content}` (raw first-person content, no XML wrapper).
- **Other agent error in completed batch (`senderType === 'agent' && isError && batchId`)** → `role: 'user'` part:
  ```xml
  <peer_report speaker="{name}" role="{roleTitle}" status="failed">
  该专家本次检索/生成失败（{short error summary}），此维度数据缺失，请在终审结论中明确提示该维度未完成核验，严禁假设无风险。
  </peer_report>
  ```
- **Other agent synthesis / summary message (`msg.phase === 'synthesis' || msg.isSummary`)** → `role: 'user'` part:
  ```xml
  <final_verdict speaker="{name}" role="{roleTitle}">
  {trimmed content}
  </final_verdict>
  ```
- **Other normal / blind-audit agent message** → `role: 'user'` part:
  ```xml
  <peer_report speaker="{name}" role="{roleTitle}" status="ok">
  {trimmed content}
  </peer_report>
  ```

#### Multi-`parts[]` Alternation Merging
Adjacent turns with the same `role` (`'user'` or `'model'`) append a **separate `{ text }` element** to `parts[]` instead of string-concatenating with `\n\n`:
```ts
if (mergedContents.length > 0 && mergedContents[mergedContents.length - 1].role === turn.role) {
  mergedContents[mergedContents.length - 1].parts.push({ text: turn.text });
} else {
  mergedContents.push({ role: turn.role, parts: [{ text: turn.text }] });
}
```

#### Guaranteed Trailing `<turn_directive>` Part
- **When `options?.turnContext` is supplied**:
  - Build a concise phase-specific `<turn_directive phase="{phase}" round="{currentRound}/{maxRounds}" blind="{true|false}">...</turn_directive>` part.
  - If `mergedContents.length === 0` or the last entry has `role === 'model'`, push a new `{ role: 'user', parts: [{ text: directiveText }] }`.
  - If the last entry ALREADY has `role === 'user'`, push `{ text: directiveText }` onto `mergedContents[last].parts` — ensuring every Round 1, parallel blind audit, rebuttal, and Reduce synthesis turn ends with a dedicated high-salience directive part!
- **When `options?.turnContext` is omitted (legacy callers)**:
  - Keep the exact existing fallback behavior: only append `[系统控场]: 请开始发表你的观点。` / `[系统控场]: 请基于以上讨论继续发表你的观点。` (or summary trigger) when `mergedContents` is empty or ends with `'model'`.

---

## 3. Map-Reduce Execution Plan, Grouping & Preview Helpers

All pure orchestration helpers reside in `ui/src/utils/agentGroupChatHelper.ts`:

### 3.1 `resolveAuditExecutionPlan`

```ts
export type AuditExecutionPlan =
  | {
      kind: 'parallel_map_reduce';
      parallelAgentIds: string[];
      synthesizerAgentId: string;
      followUpRounds: number; // Math.max(0, maxRounds - 1)
    }
  | { kind: 'sequential' };

export function resolveAuditExecutionPlan(
  session: Pick<GroupChatSession, 'members' | 'templateId' | 'orchestrationMode' | 'synthesizerAgentId' | 'maxAutoRounds'>,
  options?: {
    mode?: 'discussion' | 'single' | 'summary';
    userText?: string;
    isFollowUpRound?: boolean;
  }
): AuditExecutionPlan;
```

Trigger conditions for `'parallel_map_reduce'` (ALL must hold):
1. `(options?.mode ?? 'discussion') === 'discussion'`
2. `!options?.isFollowUpRound`
3. Resolved `orchestrationMode === 'audit_synthesis'` (from `session.orchestrationMode` or matched template)
4. `extractMentionedAgentIds(options?.userText || '', enabledMembers).length === 0` (no explicit `@mention`)
5. `synthesizer = resolveSessionSynthesizer(session)` exists
6. `parallelAgentIds = enabledMembers.filter(m => m.id !== synthesizer.id).map(m => m.id)` has `length >= 2`

Otherwise returns `{ kind: 'sequential' }`.
- `maxRounds = Math.max(1, Math.min(4, session.maxAutoRounds ?? 1))`; `followUpRounds = Math.max(0, maxRounds - 1)`.
- When `followUpRounds === 0` (default `1` round): Map executes `parallelAgentIds` concurrently → Reduce executes `synthesizerAgentId` with `phase: 'synthesis'`, then stops.
- When `followUpRounds > 0` (user manually raised `maxAutoRounds` to `2..4`): Map executes `parallelAgentIds` concurrently → `synthesizerAgentId` runs Round 1 `'audit'` (seeing the parallel batch's XML reports) → Rounds `2..maxRounds` hand off cleanly into `executeSpeakerQueue` with `currentRound: 2, maxRounds` (`'rebuttal'` → final `'synthesis'`).

### 3.2 `groupMessagesForDisplay`

```ts
export type GroupedDisplayItem =
  | { kind: 'single'; message: GroupChatMessage; index: number }
  | { kind: 'parallel_batch'; batchId: string; messages: GroupChatMessage[]; startIndex: number };

export function groupMessagesForDisplay(
  messages: ReadonlyArray<GroupChatMessage>
): GroupedDisplayItem[];
```

- Walks `messages` sequentially. Consecutive `senderType === 'agent'` messages sharing the same non-empty `batchId` are grouped.
- Groups with `>= 2` messages emit `{ kind: 'parallel_batch', batchId, messages, startIndex }`.
- Singletons (including a batch whose other items were deleted) emit `{ kind: 'single', message, index }`.

### 3.3 `extractAuditPreviewLine`

```ts
export function extractAuditPreviewLine(content: string, thinking?: string): string;
```

- Prefers the latest bold heading or `【...】` bullet title in `content` (e.g., `**【应收账款异动】** ...` → `应收账款异动`), falling back to the first non-empty stripped plain-text line of `content` (truncated at 60 chars), falling back to `extractLatestThoughtHeading(thinking)` if `content` is still empty while thinking is streaming, or `''` if neither has content yet.

---

## 4. Concurrent SSE Streaming Engine & UI Architecture

### 4.1 Unified `streamSingleAgentTurn` & `executeParallelMapReduce` (`AgentGroupChatView.tsx`)

- Replace single `speakingAgentId: string | null` with `speakingAgentIds: string[]` (supporting 1 active speaker in sequential mode or N active speakers during Map phase).
- Extract `streamSingleAgentTurn(...)`: reads SSE stream for one `(agent, turnId, reqSpec)`, calls `onPatch(turnId, patch)` during streaming, parses directives on completion, and returns the finalized `GroupChatMessage` patch (or `{ isError: true, content: '[Error]: ...' }` on network/HTTP error — never throwing unhandled rejections).
- **Map Phase Execution (`executeParallelMapReduce`)**:
  1. Generate `batchId = 'batch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)`.
  2. Pre-create `parallelAgentIds.length` placeholder `GroupChatMessage`s with `batchId`, `phase: 'audit'`, `content: ''`, append them to `currentSession.messages`, and flush once via `setSessionInMemory`.
  3. Maintain an in-memory `pendingPatches = new Map<string, Partial<GroupChatMessage>>()` and a **single shared `requestAnimationFrame` scheduler** (`scheduleSharedFlush`) that merges all accumulated patches across all concurrent streams into `currentSession` and invokes `setSessionInMemory` at most once per animation frame (60fps, zero race conditions, zero `localStorage` writes during streaming).
  4. Launch `Promise.allSettled(parallelTasks)` sharing a single `AbortController` (`abortControllerRef.current`).
  5. When all settle: cancel pending `rAF`, flush final patches, remove completed agents from `speakingAgentIds`, and call `updateSession(currentSession)` **once** to persist the full parallel batch to `localStorage`.
  6. **Abort / All-Failed Guard**:
     - If `abortController.signal.aborted`: stop immediately (do not launch synthesizer).
     - If **all** parallel specialists failed (`every(m => m.isError)`): stop immediately without launching synthesizer so the user sees the error state and retry controls directly (card auto-expands on all-failed).
  7. **Reduce Phase**:
     - Launch `synthesizerAgent` with `blindBatchId: undefined` (so it receives every `<peer_report status="ok|failed">` from the batch):
       - If `plan.followUpRounds === 0`: `phase = 'synthesis'`, `isFinalTurn = true`, `currentRound = 1, maxRounds = 1` → streams directly into the default-expanded closing verdict bubble below the group card, persists once on completion.
       - If `plan.followUpRounds > 0`: runs synthesizer as Round 1 `'audit'`, then hands off to `executeSpeakerQueue` starting at Round 2 (`rebuttal` → final Round `maxRounds` `synthesis`).
- **In-Place Single-Agent Retry (`handleRetryBatchMessage(msgId: string)`)**:
  - Locates target message `msg` by `msgId` inside `activeSession.messages` and finds the index `batchStartIdx` of the first message in that contiguous `msg.batchId` batch.
  - Builds the request against `{ ...activeSession, messages: activeSession.messages.slice(0, batchStartIdx) }` with `blindBatchId: msg.batchId` so the retried specialist sees the exact pre-batch context (zero sibling or future-turn leakage).
  - Resets that message in place (preserving its exact `id`, `batchId`, array index, and `phase`), sets `speakingAgentIds = [agent.id]`, streams updates via rAF into the same message slot, and persists once via `updateSession`.
  - When a user retries a failed specialist inside a batch, displays the card footer shortcut 「🔄 重新生成终审收口」 to refresh the verdict with the newly recovered data.

### 4.2 `<ParallelAuditGroupCard>` Component (`ui/src/components/chat/ParallelAuditGroupCard.tsx`)

Props (strictly typed, zero `any`):
```ts
export interface ParallelAuditGroupCardProps {
  batchId: string;
  messages: GroupChatMessage[];
  speakingAgentIds: string[];
  isStreaming: boolean;
  copiedMessageId: string | null;
  hasSubsequentVerdict: boolean;
  onCopy: (msgId: string, content: string) => void;
  onRetryMessage: (msgId: string) => void;
  onDelete: (msgId: string) => void;
  onRegenerateSynthesis: () => void;
}
```

Behavior:
- **Default state**: `expanded = false`, `activeTabId = messages[0]?.id`, `layoutPreference: 'auto' | 'grid' | 'tabs' = 'auto'`.
- **Auto-expand on total failure**: if `!isStreaming && messages.every(m => m.isError)`, automatically expand once so errors are immediately actionable.
- **Adaptive Desktop Grid vs Tabs**: attaches a lightweight `ResizeObserver` to the card's root `div` measuring `cardWidth >= 760` (`isWideCanvas`). Effective layout: `isWideCanvas && layoutPreference !== 'tabs' ? 'grid' : 'tabs'` (forced `'tabs'` when `!isWideCanvas` or `< 768px`). On wide desktop when expanded, shows a compact `[分栏 | 标签]` toggle pill in the header.
- **Collapsed Header**:
  - Title (`并行盲审 · N 位专家`), aggregate badge (`进行中 done/total`, `已完成 · maxLatency`, or amber/rose `ok/total 完成 · err 失败`), and chevron toggle.
  - Horizontal scrollable row of compact specialist status pills (avatar dot + name + `搜索/分析中` / `输出中` / `✓ 3.2s` / `! 失败`); clicking a pill expands the card and selects that specialist's tab.
  - Bottom live preview bar showing `extractAuditPreviewLine` from the currently active/latest specialist while running, or expand hint when finished.
- **Expanded Content**:
  - **Tabs mode**: horizontal tab bar + active specialist's full panel (`ThinkingBlock`, `MarkdownContent` with `isStreaming`, `GroundingSourcesBlock`, token/latency info, and Copy / In-Place Retry / Delete buttons).
  - **Grid mode**: responsive `grid-cols-2` (for 2 specialists) or `grid-cols-3` (for 3+ specialists) side-by-side scrollable cards (`max-h-[420px] overflow-y-auto`) with identical per-card controls.
  - **Footer refresh shortcut**: when `!isStreaming && hasSubsequentVerdict && (hasAnyError || hasRetried)` shows a compact button 「🔄 重新生成终审收口」 calling `onRegenerateSynthesis`.

### 4.3 Top Bar Status Update (`AgentGroupChatView.tsx`)

- When `isStreaming && speakingAgentIds.length > 1`: display `🎙️ {count} 位专家并行盲审中...` (`groupChat.parallelSpeakingStatus`).
- When `isStreaming && speakingAgentIds.length === 1`: preserve existing single-speaker status (`🎙️ {name} 正在发言...`).

---

## 5. Backward Compatibility & Test Contract Updates

### 5.1 Preserved Invariants
- All existing mobile WeChat UI, full-height drawers, `useChatScrollController`, `ChatPlusTray`, `useCallback` `plusTrayItems` deps, zero `scrollIntoView`, rAF streaming, and no `saveGroupChatSessionsToStorage` inside the SSE chunk loop invariants remain 100% intact.
- All 6 preset templates, orchestration modes, exclusive-turf prompts, anti-loop state machine, and legacy `localStorage` backfill remain intact.

### 5.2 Intentional Contract Updates in `tests/agentGroupChat.test.ts`
Two existing tests in `tests/agentGroupChat.test.ts` explicitly assert the superseded flat `\n\n` single-part `[主持人/用户]:` text concatenation format:
1. `maps perspective correctly: self as model, others as user with name prefixes` (lines 233–297): update to verify multi-`parts[]` separation (`parts` length 3) with `<host_request>` and `<peer_report speaker="..." role="..." status="ok">` XML blocks.
2. `merges adjacent user turns and adjacent model turns to enforce strict alternation` (lines 299–366): update to verify adjacent `model` turns merge into 1 `model` entry with 2 `parts` and adjacent `user` turns merge into 1 `user` entry with 2 XML `parts` (`<host_request>` + `<peer_report>`).

---

## 6. Verification & Testing Plan

Extend `tests/agentGroupChat.test.ts` with unit tests covering:
1. **Multi-`parts[]` XML Context Construction**:
   - `<host_request>`, `<peer_report status="ok">`, `<peer_report status="failed">`, `<final_verdict>`, XML attribute escaping (`"`, `<`, `&`), and adjacent role merging as separate `parts[]` elements.
   - Guaranteed trailing `<turn_directive>` part appended even when the last `contents` entry is already `role: 'user'` (when `turnContext` is provided), while preserving legacy fallback trigger when `turnContext` is omitted.
2. **Physical Blind Audit (`blindBatchId`)**:
   - Excludes all same-batch sibling messages (both in-flight/completed and failed), preserving prior completed history + current `<host_request>`.
   - Synthesizer without `blindBatchId` receives all batch `<peer_report status="ok">` and `<peer_report status="failed">` blocks.
3. **Map-Reduce Plan, Display Grouping & Preview Helpers**:
   - `resolveAuditExecutionPlan`: returns `parallel_map_reduce` for `stock_risk` / `tech_review` with `>= 2` specialists; returns `sequential` for `debate`, `@mention`, `isFollowUpRound`, or `<= 1` non-synthesizer specialist; computes `followUpRounds` when `maxAutoRounds > 1`.
   - `groupMessagesForDisplay`: groups consecutive same-`batchId` agent messages (`>= 2`), splits non-adjacent batches, and degrades 1-item batch to `single`.
   - `extractAuditPreviewLine`: extracts `**【要点】**` heading, falls back to first line / thinking heading / empty string cleanly.
4. **UI Integration & Source Contracts**:
   - Verify `AgentGroupChatView.tsx` wires `resolveAuditExecutionPlan`, `groupMessagesForDisplay`, `Promise.allSettled`, `blindBatchId`, `ParallelAuditGroupCard`, in-place retry, and maintains zero `saveGroupChatSessionsToStorage` inside SSE read loop.
5. **Full Gate**: `npm run check` (`typecheck:worker`, `typecheck:ui`, `format:check`, Vitest) and `npm run build`.
