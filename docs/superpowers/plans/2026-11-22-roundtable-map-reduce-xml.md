# Agent Roundtable Map-Reduce Parallel Blind Audit & Multi-Part XML Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade Agent Roundtable to execute `audit_synthesis` templates via concurrent Map-Reduce blind auditing collapsed inside an adaptive `<ParallelAuditGroupCard>` (with default-expanded closing verdict below), while upgrading all templates' prompt context to Gemini-native multi-`parts[]` XML semantic isolation.

**Architecture:** Keep `session.messages` as a flat backward-compatible `GroupChatMessage[]` array with an optional `batchId` tag. Implement pure multi-`parts[]` XML serialization, `blindBatchId` filtering, `resolveAuditExecutionPlan`, `groupMessagesForDisplay`, and `extractAuditPreviewLine` in `ui/src/utils/agentGroupChatHelper.ts`; render parallel batches in a memoized `ParallelAuditGroupCard.tsx` (mobile/narrow tabs + `>= 760px` wide desktop grid via `ResizeObserver`); and orchestrate concurrent SSE streams with `Promise.allSettled` and a single shared `requestAnimationFrame` flusher in `AgentGroupChatView.tsx`.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Vitest, Lucide Icons.

**Spec:** `docs/superpowers/specs/2026-11-22-roundtable-map-reduce-xml-design.md`

## Global Constraints

- Zero new external npm dependencies (use native `ResizeObserver`, `Promise.allSettled`, `requestAnimationFrame`, and existing Tailwind/Lucide packages).
- Zero `any` in new or modified TypeScript code (`AGENTS.md` Constraint 3).
- Zero backend/Worker (`src/`) changes.
- Preserve flat `GroupChatMessage[]` storage format and full backward compatibility with saved `localStorage` sessions.
- Preserve all existing mobile WeChat UI, full-height drawers, `useChatScrollController`, `plusTrayItems` `useCallback` dependencies, zero `scrollIntoView`, and no `saveGroupChatSessionsToStorage` inside SSE read loops.
- Update only the 2 superseded single-part `\n\n` tests in `tests/agentGroupChat.test.ts` per Spec Section 5.2 (lines 233–297 and 299–366).
- Every task must pass `npm run typecheck:ui`, `npm run format:check`, and Vitest before commit.

## Review Focus

- **XML attribute escaping for custom agent names/roles**: agent names/roles containing `"`, `&`, `<`, or `>` must be escaped inside `<peer_report>` / `<final_verdict>` attributes so XML boundaries stay valid (tested in Task 1).
- **Multi-turn same-session blind isolation**: on a second user question in an `audit_synthesis` session (`batch_2`), specialists with `blindBatchId: 'batch_2'` must retain completed `batch_1` + `<final_verdict>` + new `<host_request>` while hiding `batch_2` siblings (tested in Task 1).
- **Singleton batch degradation**: if a user deletes messages until only 1 message remains with a given `batchId`, `groupMessagesForDisplay` must degrade it cleanly to `{ kind: 'single' }` (tested in Task 1).
- **All-failed parallel batch error visibility & Reduce skip**: when all specialists in a parallel batch fail (`every(m => m.isError)`), `executeParallelMapReduce` must skip calling the synthesizer and `ParallelAuditGroupCard` must auto-expand to surface errors and retry controls (tested in Tasks 2 & 3).
- **Pre-batch history slice on in-place retry**: retrying a message inside an earlier batch (`batch_1`) after later turns exist must slice context via `messages.slice(0, batchStartIdx)` with `blindBatchId: msg.batchId`, updating that message in place without duplicating entries or leaking future turns (tested in Task 3).

---

## File Structure

| File | Action | Responsibility |
| --- | --- | --- |
| `ui/src/utils/agentGroupChatHelper.ts` | Modify | Add `batchId?: string` on `GroupChatMessage`; upgrade `buildGeminiGroupChatRequest` to multi-`parts[]` XML + `blindBatchId` + trailing `<turn_directive>`; add `resolveAuditExecutionPlan`, `groupMessagesForDisplay`, and `extractAuditPreviewLine`. |
| `ui/src/components/chat/ParallelAuditGroupCard.tsx` | Create | `React.memo` collapsible parallel blind-audit card with live specialist status pills, single-line preview, `ResizeObserver` adaptive grid/tabs (`>= 760px`), auto-expand on all-failed, per-specialist actions, and footer synthesis refresh button. |
| `ui/src/components/AgentGroupChatView.tsx` | Modify | Replace `speakingAgentId` with `speakingAgentIds`; extract shared `streamSingleAgentTurn`; add `executeParallelMapReduce` (`Promise.allSettled` + shared `rAF` + single persist) and `handleRetryBatchMessage` (pre-batch slice + in-place update); render `groupMessagesForDisplay` items. |
| `ui/src/i18n/locales/zh.ts` & `en.ts` | Modify | Add bilingual labels for parallel blind audit header, status pills, grid/tabs toggle, and regenerate synthesis button. |
| `tests/agentGroupChat.test.ts` | Modify | Update 2 superseded `\n\n` single-part assertions per Spec Section 5.2 and add comprehensive tests for XML parts, `blindBatchId`, `status="failed"`, Map-Reduce plan, grouping, preview extraction, and UI contracts. |

---

### Task 1: Multi-`parts[]` XML Context Builder, `blindBatchId` Isolation & Map-Reduce Pure Helpers

**Files:**
- Modify: `ui/src/utils/agentGroupChatHelper.ts:20-50`, `650-820`, `900-1210`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: Existing `GroupAgentMember`, `GroupChatMessage`, `GroupChatSession`, `GroupChatTurnContext`, `resolveSessionSynthesizer`, `extractMentionedAgentIds`, `extractLatestThoughtHeading` (from `./playgroundChatHelper`).
- Produces:
  - `GroupChatMessage` optional field: `batchId?: string`
  - `buildGeminiGroupChatRequest(session, currentAgent, options?: { adminKey?: string; customApiKey?: string; isSummary?: boolean; turnContext?: GroupChatTurnContext; blindBatchId?: string }): GeminiGroupChatRequestSpec`
  - `export type AuditExecutionPlan = { kind: 'parallel_map_reduce'; parallelAgentIds: string[]; synthesizerAgentId: string; followUpRounds: number } | { kind: 'sequential' };`
  - `export function resolveAuditExecutionPlan(session: Pick<GroupChatSession, 'members' | 'templateId' | 'orchestrationMode' | 'synthesizerAgentId' | 'maxAutoRounds'>, options?: { mode?: 'discussion' | 'single' | 'summary'; userText?: string; isFollowUpRound?: boolean }): AuditExecutionPlan`
  - `export type GroupedDisplayItem = { kind: 'single'; message: GroupChatMessage; index: number } | { kind: 'parallel_batch'; batchId: string; messages: GroupChatMessage[]; startIndex: number };`
  - `export function groupMessagesForDisplay(messages: ReadonlyArray<GroupChatMessage>): GroupedDisplayItem[]`
  - `export function extractAuditPreviewLine(content: string, thinking?: string): string`

- [ ] **Step 1: Update the 2 superseded single-part tests and write failing unit tests in `tests/agentGroupChat.test.ts`**

Update lines 233–366 (the 2 tests asserting old `\n\n` single-part `[主持人/用户]:` concatenation) to assert multi-`parts[]` XML separation (`contents[0].parts` length 3 with `<host_request>` and `<peer_report speaker="..." role="..." status="ok">`; adjacent `model` turns produce 2 `parts` in 1 `model` entry; adjacent `user` turns produce 2 XML `parts` in 1 `user` entry).

Add failing tests asserting:
1. **XML framing, escaping & `<final_verdict>` / `status="failed"`**:
   - Custom agent with special characters (`name: 'A&B "Lead"'`, `roleTitle: 'Risk <1>'`) escapes XML attributes (`A&amp;B &quot;Lead&quot;`, `Risk &lt;1&gt;`).
   - Prior synthesis message (`phase: 'synthesis'`) wraps in `<final_verdict speaker="...">`.
   - Failed message from a completed parallel batch (`isError: true, batchId: 'batch_1'`) is included for the Reduce synthesizer as `<peer_report ... status="failed">` warning of missing dimension, while non-batch errors (`!batchId`) remain excluded.
   - When `turnContext` is passed and the last `contents` entry is already `role: 'user'`, a dedicated `<turn_directive phase="..." round="...">` part is appended onto `contents[last].parts`.
2. **Physical blind isolation (`blindBatchId`) across single-turn & multi-turn follow-up**:
   - With `batch_1` completed + `final_verdict` + new `<host_request>` + in-flight `batch_2` sibling messages (both ok and error), calling `buildGeminiGroupChatRequest(..., { blindBatchId: 'batch_2', turnContext })` excludes ALL `batch_2` messages while keeping `batch_1`, `final_verdict`, and the new `<host_request>`.
   - Calling without `blindBatchId` (Reduce synthesizer) includes all `batch_2` messages (`status="ok"` and `status="failed"`).
3. **`resolveAuditExecutionPlan`**:
   - `stock_risk` (`maxAutoRounds: 1`) → `{ kind: 'parallel_map_reduce', parallelAgentIds: ['forensic_accountant', 'short_seller', 'debt_risk_officer'], synthesizerAgentId: 'compliance_intel', followUpRounds: 0 }`.
   - `stock_risk` with `maxAutoRounds: 3` → `followUpRounds: 2`.
   - `tech_review` (`synthesizerAgentId: 'arch'`) → `parallelAgentIds: ['pm', 'dev', 'qa']`, `synthesizerAgentId: 'arch'`.
   - Returns `{ kind: 'sequential' }` for `debate` (`phased_debate`), explicit `@mention` in `userText`, `isFollowUpRound: true`, `mode: 'summary'`, or when only 1 non-synthesizer specialist is enabled.
4. **`groupMessagesForDisplay`**:
   - Consecutive `agent` messages with `batchId: 'b1'` (3 items) group into `{ kind: 'parallel_batch', batchId: 'b1', messages: [...], startIndex: 1 }` while user and closing verdict stay `{ kind: 'single' }`.
   - Non-adjacent messages or a 1-item batch (after deletion) degrade to `{ kind: 'single' }`.
5. **`extractAuditPreviewLine`**:
   - Extracts latest `**【应收账款异动】**` heading (`'应收账款异动'`), falls back to stripped first non-empty line truncated to `<= 60` chars, falls back to `extractLatestThoughtHeading(thinking)` when `content` is empty, and returns `''` when both are empty.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL (`resolveAuditExecutionPlan`, `groupMessagesForDisplay`, `extractAuditPreviewLine` not exported; XML multi-part assertions fail).

- [ ] **Step 3: Implement XML multi-`parts[]` builder, `blindBatchId`, and pure Map-Reduce helpers in `ui/src/utils/agentGroupChatHelper.ts`**

- Add `batchId?: string` to `GroupChatMessage`.
- Import `extractLatestThoughtHeading` from `./playgroundChatHelper`.
- Implement `escapeXmlAttr(value: string): string` (`&`, `"`, `<`, `>`).
- Upgrade `buildGeminiGroupChatRequest`:
  - Add `blindBatchId?: string` to `options`.
  - Filter messages per Spec Section 2.2 (blind-exclude `msg.batchId === options.blindBatchId`; keep failed batch messages where `msg.isError && msg.senderType === 'agent' && msg.batchId && msg.batchId !== options.blindBatchId`).
  - Serialize turns into `<host_request>`, `<peer_report speaker="..." role="..." status="ok|failed">`, `<final_verdict speaker="..." role="...">`, and raw self `model` turns.
  - Merge adjacent same-role turns by pushing separate `{ text }` objects into `parts[]`.
  - When `options?.turnContext` is provided, always append a dedicated `<turn_directive phase="..." round="..." blind="...">...</turn_directive>` part to the trailing `user` entry (or create a trailing `user` entry if empty or ending with `model`). When `turnContext` is omitted, retain the exact legacy fallback trigger behavior.
- Implement `resolveAuditExecutionPlan`, `groupMessagesForDisplay`, and `extractAuditPreviewLine` per Spec Section 3.

- [ ] **Step 4: Run tests and UI typecheck to verify Task 1 passes**

Run: `npx vitest run tests/agentGroupChat.test.ts && npm run typecheck:ui`
Expected: PASS (0 errors).

- [ ] **Step 5: Commit Task 1**

```bash
git add ui/src/utils/agentGroupChatHelper.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): upgrade context builder to multi-part XML with blindBatchId isolation and Map-Reduce helpers

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Collapsible `<ParallelAuditGroupCard>` Component & i18n Keys

**Files:**
- Create: `ui/src/components/chat/ParallelAuditGroupCard.tsx`
- Modify: `ui/src/i18n/locales/zh.ts`, `ui/src/i18n/locales/en.ts`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `GroupChatMessage`, `extractAuditPreviewLine` (`ui/src/utils/agentGroupChatHelper.ts`); `ThinkingBlock`, `MarkdownContent`, `GroundingSourcesBlock`.
- Produces:
  - `export interface ParallelAuditGroupCardProps { batchId: string; messages: GroupChatMessage[]; speakingAgentIds: string[]; isStreaming: boolean; copiedMessageId: string | null; hasSubsequentVerdict: boolean; onCopy: (msgId: string, content: string) => void; onRetryMessage: (msgId: string) => void; onDelete: (msgId: string) => void; onRegenerateSynthesis: () => void; }`
  - `export const ParallelAuditGroupCard: React.FC<ParallelAuditGroupCardProps>` (`React.memo`)

- [ ] **Step 1: Add bilingual i18n keys to `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Add under `groupChat`:
- `parallelAuditTitle`: `'并行盲审 · {count} 位专家'` / `'Parallel Blind Audit · {count} Experts'`
- `parallelSpeakingStatus`: `'🎙️ {count} 位专家并行盲审中...'` / `'🎙️ {count} experts auditing in parallel...'`
- `parallelInProgress`: `'进行中 {done}/{total}'` / `'Running {done}/{total}'`
- `parallelCompleted`: `'已完成 · {seconds}s'` / `'Done · {seconds}s'`
- `parallelPartialFail`: `'{ok}/{total} 完成 · {failed} 失败'` / `'{ok}/{total} done · {failed} failed'`
- `parallelExpandHint`: `'点击展开查看 {count} 位专家独立分析与来源'` / `'Expand to view {count} independent reports & sources'`
- `parallelStatusSearching`: `'搜索/分析中'` / `'Analyzing'`
- `parallelStatusStreaming`: `'输出中'` / `'Streaming'`
- `parallelStatusFailed`: `'失败'` / `'Failed'`
- `parallelLayoutGrid`: `'分栏'` / `'Grid'`
- `parallelLayoutTabs`: `'标签'` / `'Tabs'`
- `regenerateSynthesis`: `'🔄 重新生成终审收口'` / `'🔄 Regenerate Final Verdict'`

- [ ] **Step 2: Write failing contract tests for `ParallelAuditGroupCard` in `tests/agentGroupChat.test.ts`**

Add test asserting `ui/src/components/chat/ParallelAuditGroupCard.tsx` exists and implements:
- Default collapsed state (`useState(false)`), auto-expand when all messages fail (`every((m) => m.isError)`), `ResizeObserver` adaptive width threshold (`760`), desktop grid/tabs toggle (`parallelLayoutGrid` / `parallelLayoutTabs`), live preview via `extractAuditPreviewLine`, `ThinkingBlock` + `MarkdownContent` + `GroundingSourcesBlock`, per-message retry (`onRetryMessage`), and footer `onRegenerateSynthesis` button.

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL (`ENOENT` for `ParallelAuditGroupCard.tsx`).

- [ ] **Step 4: Implement `ui/src/components/chat/ParallelAuditGroupCard.tsx`**

Implement `React.memo`-wrapped `ParallelAuditGroupCard` per Spec Section 4.2 with zero `any`:
- Collapsed by default (`expanded = false`); auto-expands once when `!isStreaming && messages.length > 0 && messages.every((m) => m.isError)`.
- `ResizeObserver` on root card container sets `isWideCanvas = width >= 760`; effective layout is `isWideCanvas && layoutPreference !== 'tabs' ? 'grid' : 'tabs'`.
- Collapsed header displays pulse/check/alert icon, title, aggregate status badge, optional desktop `[分栏 | 标签]` switcher (when expanded & `isWideCanvas`), chevron toggle, horizontal specialist status pills (clicking any pill expands card and activates that specialist's tab), and bottom single-line preview bar (`extractAuditPreviewLine` while active or expand hint when idle).
- Expanded body renders either horizontal Tabs (mobile & narrow canvases) or 2/3-column Grid (`grid-cols-2` for 2 items, `grid-cols-3` for 3+ items, each scrollable `max-h-[420px]`), displaying `ThinkingBlock`, `MarkdownContent` (`isStreaming`), `GroundingSourcesBlock`, error callout + Retry CTA on failed items, token/latency metadata, and Copy / In-Place Retry / Delete buttons.
- Footer shows `regenerateSynthesis` button when `!isStreaming && hasSubsequentVerdict && (failedCount > 0 || hasRetried)`.

- [ ] **Step 5: Verify tests and UI typecheck pass**

Run: `npx vitest run tests/agentGroupChat.test.ts && npm run typecheck:ui`
Expected: PASS (0 errors).

- [ ] **Step 6: Commit Task 2**

```bash
git add ui/src/components/chat/ParallelAuditGroupCard.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): add collapsible ParallelAuditGroupCard with live progress pills and adaptive grid/tab layout

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Wire Concurrent SSE Map-Reduce Engine, Shared `rAF` Batching & In-Place Batch Retry in `AgentGroupChatView`

**Files:**
- Modify: `ui/src/components/AgentGroupChatView.tsx`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `resolveAuditExecutionPlan`, `groupMessagesForDisplay`, `AuditExecutionPlan`, `GroupedDisplayItem`, `blindBatchId` in `buildGeminiGroupChatRequest`, and `ParallelAuditGroupCard`.
- Produces: End-to-end Map-Reduce parallel blind audit streaming, default-expanded Reduce synthesis, multi-speaker header status, and pre-batch-sliced in-place retry in `AgentGroupChatView.tsx`.

- [ ] **Step 1: Write failing integration/contract tests in `tests/agentGroupChat.test.ts`**

Add assertions verifying `AgentGroupChatView.tsx`:
1. Imports and uses `resolveAuditExecutionPlan`, `groupMessagesForDisplay`, and `ParallelAuditGroupCard`.
2. Tracks `speakingAgentIds` (array) and renders `groupChat.parallelSpeakingStatus` when multiple agents stream concurrently.
3. Executes parallel blind audits with `Promise.allSettled`, passes `blindBatchId` for Map specialists and omits `blindBatchId` for the Reduce synthesizer, skips Reduce when all parallel specialists failed (`every((m) => m.isError)`), and keeps zero `saveGroupChatSessionsToStorage` inside SSE read loops.
4. Implements `handleRetryBatchMessage` slicing `messages.slice(0, batchStartIdx)` with `blindBatchId: targetMsg.batchId` for pre-batch blind isolation and in-place message replacement.

- [ ] **Step 2: Run test to verify new assertions fail**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL on the new `AgentGroupChatView` Map-Reduce assertions.

- [ ] **Step 3: Implement concurrent Map-Reduce streaming & in-place retry in `ui/src/components/AgentGroupChatView.tsx`**

1. Replace `speakingAgentId: string | null` with `speakingAgentIds: string[]`; update mobile & desktop top bars to show `parallelSpeakingStatus` when `speakingAgentIds.length > 1` and single-speaker status when `speakingAgentIds.length === 1`.
2. Extract `streamSingleAgentTurn(...)` (clean reusable helper inside component/module) accepting `(agent, turnId, reqSpec, abortController, onStreamPatch)` that reads SSE chunks, accumulates text/thinking/grounding/tokens, parses directives on completion, and returns a finalized `Partial<GroupChatMessage>` patch (catching non-abort errors into `{ content: '[Error]: ...', isError: true, latencyMs }` so `Promise.allSettled` isolates failures cleanly). Keep zero `saveGroupChatSessionsToStorage` calls inside `while (true)` `reader.read()`.
3. Implement `executeParallelMapReduce = useCallback(async (plan, sessionState) => { ... }, [adminKey, executeSpeakerQueue, setSessionInMemory, t, updateSession])`:
   - Creates `batchId`, appends `parallelAgentIds` placeholder messages (`batchId`, `phase: 'audit'`), sets `speakingAgentIds = plan.parallelAgentIds`, flushes via `setSessionInMemory`.
   - Uses a single `pendingPatches = new Map<string, Partial<GroupChatMessage>>()` + one shared `requestAnimationFrame` flusher (`scheduleSharedFlush`) across all concurrent `Promise.allSettled` streams.
   - On all settled: cancels pending `rAF`, applies final patches, clears parallel IDs from `speakingAgentIds`, persists once via `updateSession(currentSession)`.
   - If `abortController.signal.aborted` OR all parallel messages have `isError === true`: finish cleanly without launching Reduce synthesizer.
   - Otherwise run Reduce synthesizer (`blindBatchId: undefined`):
     - If `plan.followUpRounds === 0`: run synthesizer with `phase: 'synthesis'`, `currentRound: 1, maxRounds: 1, isFinalTurn: true`, persist once via `updateSession`, and stop.
     - If `plan.followUpRounds > 0`: run synthesizer as Round 1 `'audit'` (`currentRound: 1, maxRounds: plan.followUpRounds + 1`), persist once, then hand off into `executeSpeakerQueue` with Round 2 queue (`currentRound: 2, maxRounds: plan.followUpRounds + 1`).
4. Update `handleSendMessage`: evaluate `const plan = resolveAuditExecutionPlan(nextSession, { mode: 'discussion', userText: userTurn.content })`; dispatch `executeParallelMapReduce(plan, nextSession)` when `plan.kind === 'parallel_map_reduce'`, else dispatch existing `executeSpeakerQueue`.
5. Implement `handleRetryBatchMessage = useCallback(async (msgId: string) => { ... }, [activeSession, adminKey, isStreaming, setSessionInMemory, t, updateSession])`:
   - Finds target message & `batchStartIdx` (first contiguous message with same `batchId`), slices `preBatchSession = { ...activeSession, messages: activeSession.messages.slice(0, batchStartIdx) }`, builds request with `blindBatchId: targetMsg.batchId`, resets target message in place (preserving `id`, `batchId`, `phase`), streams via rAF into that exact slot, and persists once via `updateSession`.
6. Update canvas rendering to map over `useMemo(() => groupMessagesForDisplay(activeSession.messages), [activeSession.messages])`, rendering `<ParallelAuditGroupCard>` for `kind === 'parallel_batch'` (passing `hasSubsequentVerdict` computed from whether a later message has `phase === 'synthesis' || isSummary`) and `<GroupChatMessageItem>` for `kind === 'single'`.
7. Keep `useCallback` dependencies complete on `plusTrayItems`, preserve `scrollToBottom` `contentVersion` reactivity on both `messages.length` and active streaming updates without thrashing.

- [ ] **Step 4: Run full verification gate (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `typecheck:worker`: 0 errors
- `typecheck:ui`: 0 errors
- `format:check`: `All matched files use Prettier code style!`
- `npm test`: ALL 31+ test files pass (0 failures, 0 skipped)
- `npm run build`: Vite production build succeeds cleanly

- [ ] **Step 5: Commit Task 3**

```bash
git add ui/src/components/AgentGroupChatView.tsx tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): wire Map-Reduce parallel blind audit streaming, shared rAF batching, and in-place retry

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
