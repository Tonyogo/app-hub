# Agent Roundtable Multi-Round `audit_synthesis` Orchestration Design Specification

- **Date**: 2026-11-22
- **Target**: `app-hub` UI Console — Agent Roundtable (`ui/src/utils/agentGroupChatHelper.ts`, `ui/src/components/AgentGroupChatView.tsx`, `ui/src/components/chat/ParallelAuditGroupCard.tsx`, `tests/agentGroupChat.test.ts`)
- **Scope**: Redesign multi-round (`maxAutoRounds >= 2`) execution for all four `audit_synthesis` preset templates (`stock_risk`, `stock_analysis`, `legal_counsel`, `tech_review`) — decoupling Round 1 independent blind audit from closing synthesis, introducing a sequential Round 2+ cross-audit relay without `[CONSENSUS]`/`[PASS]` short-circuiting, preserving 1-round fast Map-Reduce behavior intact, and keeping `phased_debate` behavior intact.
- **Constraints**: Zero new external npm dependencies; zero `any` in new/modified code; zero backend/Worker (`src/`) changes; backward-compatible flat `GroupChatMessage[]` storage model; full compliance with `AGENTS.md` and `npm run check` / `npm run build`.

---

## 1. Problem Context & Design Goals

### 1.1 Root Cause of Current Multi-Round Failure
Previously, raising `maxAutoRounds` to `2..4` on `stock_risk` (and other `audit_synthesis` templates) caused Round 2 to terminate after only a single extra model call instead of executing a full multi-member re-analysis and updated final verdict:
1. **Premature Round 1 Reduce**: When `followUpRounds > 0`, `executeParallelMapReduce` ran only the 3 non-synthesizer specialists in parallel, then ran the designated synthesizer (`compliance_intel`, etc.) as Round 1 `'audit'`. Because the synthesizer's `systemPrompt` hardcoded closing synthesis duties ("终审收口官……汇总四维证据定级") and received all 3 `<peer_report>` blocks, it already emitted a complete synthesis at the end of Round 1.
2. **Round 2 `rebuttal` Prompt Trap**: Round 2 reused the debate `rebuttal` prompt (`150~300` chars, strict no-repetition, instructing agents to emit `[PASS]` or `[CONSENSUS]` if nothing new) alongside Round 1 exclusive-turf bans (`【职责禁区】`). The first Round 2 specialist saw all 4 dimensions already summarized in Round 1 and emitted `[CONSENSUS]`.
3. **Immediate Queue Termination**: `advanceSpeakerQueue` immediately emptied the remaining queue on any Round 2+ `[CONSENSUS]`, and also short-circuited final `synthesis` if specialists emitted `[PASS]`. As a result, all remaining specialists and the closing `synthesis` turn were skipped.

### 1.2 Confirmed Goals
1. **Uniform Application Across All `audit_synthesis` Templates**: Apply the redesigned multi-round orchestration consistently to `stock_risk`, `stock_analysis`, `legal_counsel`, and `tech_review`.
2. **Preserve `1 轮` (`maxAutoRounds === 1`) Fast Path**: Keep the default 1-round experience unchanged (non-synthesizer specialists run concurrent blind audit → designated synthesizer immediately runs `phase: 'synthesis'`).
3. **True Multi-Round Flow (`2..4 轮`) — Approach 1**:
   - **Round 1 (Full-Roster Parallel Blind Audit)**: ALL enabled members (including the designated synthesizer) execute concurrently in the Round 1 parallel batch under `blindBatchId` isolation, focusing strictly on their own domain dimensions without any cross-member visibility or premature synthesis.
   - **Round 2..N (Sequential Cross-Audit Relay + Tail Final Synthesis)**: All remaining follow-up turns run sequentially via `executeSpeakerQueue` so later speakers can inspect Round 1's full reports and prior Round 2+ critiques. Cross-dimension analysis, contradiction checks, targeted verification, and score/verdict recalibration are explicitly enabled; `[CONSENSUS]` and `[PASS]` cannot cut off speakers or skip the final `synthesis` turn. In the final round (`currentRound === maxRounds`), the designated synthesizer runs last in `phase: 'synthesis'` to deliver the final verdict.
   - **2-Round Total Calls (4-member team)**: 4 concurrent Round 1 blind audits + 3 sequential Round 2 cross-audits + 1 tail `synthesis` = 8 calls, avoiding redundant back-to-back bubbles from the synthesizer.
   - **3–4-Round Total Calls**: Intermediate rounds (`Round 2..maxRounds - 1`) include all 4 enabled members speaking sequentially as cross-audit peers; only the final speaker of `Round maxRounds` enters `phase: 'synthesis'`.

---

## 2. Execution Plan & Queue State Machine (`ui/src/utils/agentGroupChatHelper.ts` & `ui/src/components/AgentGroupChatView.tsx`)

### 2.1 `resolveAuditExecutionPlan` Contract
Update `resolveAuditExecutionPlan` in `ui/src/utils/agentGroupChatHelper.ts`:
- Trigger conditions for `'parallel_map_reduce'` remain unchanged:
  1. `(options?.mode ?? 'discussion') === 'discussion'`
  2. `!options?.isFollowUpRound`
  3. Resolved `orchestrationMode === 'audit_synthesis'`
  4. `extractMentionedAgentIds(options?.userText || '', enabledMembers).length === 0`
  5. `synthesizer = resolveSessionSynthesizer(session)` exists
  6. Non-synthesizer enabled specialists count (`enabledMembers.filter(m => m.id !== synthesizer.id).length`) `>= 2`
- **`parallelAgentIds` selection**:
  - Compute `maxRounds = Math.max(1, Math.min(4, session.maxAutoRounds ?? 1))` and `followUpRounds = Math.max(0, maxRounds - 1)`.
  - If `followUpRounds === 0` (`1` round): `parallelAgentIds = enabledMembers.filter(m => m.id !== synthesizer.id).map(m => m.id)`.
  - If `followUpRounds > 0` (`2..4` rounds): `parallelAgentIds = enabledMembers.map(m => m.id)` (includes `synthesizer.id` in roster order).

### 2.2 `executeParallelMapReduce` Branching (`ui/src/components/AgentGroupChatView.tsx`)
In `executeParallelMapReduce`:
1. **Round 1 Map Phase**: Run `plan.parallelAgentIds` concurrently with `blindBatchId: batchId`, `turnContext: { phase: 'audit', currentRound: 1, maxRounds: totalRounds, isFinalTurn: false }`.
2. **Abort / All-Failed Guard**: If `abortController.signal.aborted` or `batchResults.every(m => m.isError)`, return immediately without proceeding to Reduce or Round 2.
3. **Post-Map Branching**:
   - **When `plan.followUpRounds === 0` (`1` round)**: Run the existing Reduce `synthesizerAgent` call with `phase: 'synthesis'`, `currentRound: 1`, `maxRounds: 1`, `isFinalTurn: true`.
   - **When `plan.followUpRounds > 0` (`2..4` rounds)**: **Skip** the Round 1 Reduce call entirely (`synthesizerAgent` already executed inside the Round 1 Map batch). Build `handoffToFollowUpQueue` immediately and invoke `executeSpeakerQueue`:
     ```ts
     const enabledIds = currentSession.members.filter((m) => m.enabled).map((m) => m.id);
     const round2Queue =
       totalRounds === 2
         ? orderQueueWithSynthesizerTail(enabledIds, synthesizerAgent.id)
         : enabledIds;
     handoffToFollowUpQueue = {
       queue: round2Queue,
       spokenInRound: [],
       currentRound: 2,
       maxRounds: totalRounds,
       spokenCount: parallelAgents.length,
       maxTotalSpoken: Math.min(16, Math.max(1, enabledIds.length * totalRounds)),
       mode: 'discussion',
       orchestrationMode: 'audit_synthesis',
       synthesizerAgentId: synthesizerAgent.id,
       consensusSignaled: false,
       roundSubstantiveCount: 0,
     };
     ```
   - Export `orderQueueWithSynthesizerTail` from `ui/src/utils/agentGroupChatHelper.ts` (or use a helper `buildAuditFollowUpQueue`) so `AgentGroupChatView.tsx` and unit tests share the exact queue construction rule.

### 2.3 `advanceSpeakerQueue` Multi-Round Protection
Update `advanceSpeakerQueue` in `ui/src/utils/agentGroupChatHelper.ts`:
- **`[CONSENSUS]` handling**:
  - For `orchestrationMode !== 'audit_synthesis'` (`phased_debate`): preserve existing behavior — `lastResult.reachedConsensus` immediately stops on `currentRound >= 2 || remQueue.length === 0`, and blocks `canStartNextRound`.
  - For `orchestrationMode === 'audit_synthesis'`: `[CONSENSUS]` does **not** trigger early `stopWith()` mid-round or block remaining rounds / final `synthesis`. Every queued member in the cross-audit round and the tail `synthesizer` in `phase: 'synthesis'` must execute.
- **`[PASS]` short-circuit removal for `audit_synthesis`**:
  - Remove the `audit_synthesis` all-pass short-circuit that previously skipped `synthesizer` when `nextSubstantiveCount === 0`.
  - Update `canStartNextRound` so `!nextConsensusSignaled && !(state.currentRound >= 2 && nextSubstantiveCount === 0)` applies only when `orchestrationMode !== 'audit_synthesis'`; for `audit_synthesis`, `canStartNextRound` checks `state.currentRound < state.maxRounds` so a 3- or 4-round audit never skips the final round's `synthesis`.
- **3–4-Round Intermediate Turns**:
  - In `maxRounds >= 3`, during intermediate rounds (`currentRound < maxRounds`), `resolveTurnPhase` returns `'rebuttal'` for every enabled member including `synthesizer`, so `synthesizer` participates as a cross-audit peer before entering `'synthesis'` at the tail of `currentRound === maxRounds`.
- **`[NEXT: @agent]` in Round 2+**:
  - Preserved for un-spoken peers within the round while `keepSynthTail` continues pinning `synthesizerId` to the tail slot whenever entering or inside `currentRound === maxRounds`.
- **「再来一轮」(`isFollowUpRound: true`) Compatibility**:
  - `createInitialSpeakerQueue` with `isFollowUpRound: true` already constructs `orderQueueWithSynthesizerTail(enabledIds, validSynthId)` at `currentRound: 2, maxRounds: 2`. With `audit_synthesis` protections in `advanceSpeakerQueue` and updated Round 2 prompts below, clicking「🔄 再来一轮」runs all enabled specialists through cross-audit and concludes with `synthesizer` in `phase: 'synthesis'`.

---

## 3. Prompt Protocol & Synthesizer Role Decoupling (`ui/src/utils/agentGroupChatHelper.ts`)

### 3.1 Separating Independent Domain Duties vs Closing Synthesis in `PRESET_GROUP_TEMPLATES`
Refactor the `systemPrompt` of the 4 `audit_synthesis` synthesizers (`tech_review.arch`, `stock_analysis.risk`, `stock_risk.compliance_intel`, `legal_counsel.judicial_advisor`) so each explicitly separates:
1. **【独立维度职责】**: Their own domain expertise (usable standalone in Round 1 blind audit without any peer context).
2. **【终审收口职责（仅终审阶段执行）】**: Their closing synthesis and verdict duties, active only when entering `【终审收口模式】` (`phase === 'synthesis'`).

Preserve all existing domain keywords and rubric assertions in `tests/agentGroupChat.test.ts` (including `反证`, `缓释`, `高危/中危/低危`, `高危-高`, and absence of `防全员看空误杀` on `compliance_intel`).

### 3.2 Phase-Aware Prompt Rules in `buildGeminiGroupChatRequest`

1. **Round 1 `audit` Phase (`resolvedPhase === 'audit'`)**:
   - Resolve `const designatedSynthesizerId = resolveSessionSynthesizer(session)?.id;` and `const isDesignatedSynthesizer = currentAgent.id === designatedSynthesizerId;`.
   - For non-synthesizers: unchanged (`stock_risk` uses `150~600` chars, `0~5` points, `0~100` score + 9-tier grade; other `audit_synthesis` templates use `250~400` chars, `3~5` points).
   - For the designated synthesizer when `orchestrationMode === 'audit_synthesis'` and `resolvedPhase === 'audit'`:
     - Keep the same single-dimension length & scoring format as peers (`150~600` for `stock_risk`, `250~400` for others).
     - Append an explicit Round 1 guard in both `modeInstruction` and `<turn_directive>`:
       「当前处于第 1 轮独立盲审阶段（非终审收口阶段）。请**仅围绕你自身专属专业维度**完成独立核查与评级/判断，严禁在此阶段提前汇总其他维度或给出最终全局定级；综合终审将在后续轮次完成后统一执行。」

2. **Round 2+ Cross-Audit Phase (`resolvedPhase === 'rebuttal'` + `orchestrationMode === 'audit_synthesis'`)**:
   - Preserve `SpeakerTurnPhase = 'audit' | 'rebuttal' | 'synthesis'` for full storage/type compatibility, and branch `modeInstruction` + `directiveBody` when `orchestrationMode === 'audit_synthesis'`:
   - **`phased_debate`**: Keep existing `150~300` char rebuttal prompt with `[PASS]` and `[CONSENSUS]` unchanged.
   - **`audit_synthesis` (`【第 {currentRound} 轮全局交叉深挖与复核规范】`, `250~500` chars)**:
     - **Explicitly lift Round 1 turf limits**: State that Round 1 independent blind audit is complete and the Round 1 exclusive-turf ban is lifted for this round — the member must inspect ALL Round 1 `<peer_report>`s and any prior Round 2+ critiques.
     - **Required substantive outputs**:
       1. **交叉印证与矛盾深挖**：指出不同维度之间的风险联动/相互强化之处，或质疑他方报告中的逻辑漏洞、假设矛盾与证据缺口；
       2. **补充反证与二次核验**：结合自身专业视角提出新角度或反证（若开启联网搜索，针对他方暴露的疑点做补充联网求证）；
       3. **校准本维度最终判断/评分**：对 `stock_risk` 明确要求基于跨维新线索重新确认或修正本维度风险分与评级：**【本维度最新风险分：XX/100｜本维度最新评级：...】+ 校准依据**；对其他 3 套模板要求明确说明经交叉复核后本维度结论是维持、强化还是修正。
     - **Zero short-circuit directives**: Do **not** mention `[PASS]` or `[CONSENSUS]` in `audit_synthesis` cross-audit instructions or `<turn_directive>` (only keep no-greeting / no-verbatim-copy rules and optional `[NEXT: @成员名]` for un-spoken peers).

3. **Final `synthesis` Phase (`resolvedPhase === 'synthesis'`)**:
   - **1-Round Mode (`maxRounds === 1` and not `isSummary`)**: Keep existing `compliancePreStep` (`0. 合规维度独立核查...`) and synthesis rules 100% unchanged so single-round behavior has zero regression.
   - **Multi-Round Mode (`maxRounds >= 2` or `isFollowUpRound`, not `isSummary`)**:
     - For `stock_risk`, replace Step 0 `"先独立完成合规、监管问询..."` with **「0. 合规维度交叉校准」**：明确说明你在第 1 轮已完成合规维度独立核查，请结合第 2 轮以来各专家的交叉质证与最新线索确认或修正合规维度 `0~100` 风险分（若有新疑点可补查）。
     - Update synthesis instruction & `<turn_directive>` to explicitly require absorbing **both Round 1 blind audits and Round 2+ cross-audit revisions** (calling out key cross-validated risks, overturned/calibrated points, final four-dimension weighted score & 9-tier verdict, and 3 actionable verification items).

---

## 4. UI Layout, Synthesis Regeneration & Error Handling

### 4.1 `<ParallelAuditGroupCard>` 4-Member Grid Symmetry (`ui/src/components/chat/ParallelAuditGroupCard.tsx`)
- In wide desktop grid mode (`effectiveLayout === 'grid'`), update the column class condition from:
  `messages.length === 2 ? 'grid-cols-2' : 'grid-cols-3'`
  to:
  `messages.length === 2 || messages.length === 4 ? 'grid-cols-2' : 'grid-cols-3'`
  so 4-member Round 1 parallel blind audits render as a balanced **2×2 grid** rather than a 3+1 orphan row.

### 4.2 Multi-Round `buildRegenerateSynthesisContext` & `handleRegenerateBatchSynthesis`
- **`buildRegenerateSynthesisContext` (`ui/src/utils/agentGroupChatHelper.ts`)**:
  - Previously returned `preSynthesisMessages: messages.slice(0, batchEndIdx)`, which discarded Round 2+ cross-audit turns sitting between `batchEndIdx` and `staleVerdict`.
  - Update logic: find `staleVerdictIdx` inside `[batchEndIdx, turnWindowEnd)` (`m.phase === 'synthesis' || Boolean(m.isSummary)`).
    - If found: `staleVerdictId = messages[staleVerdictIdx].id`, `preSynthesisMessages = messages.slice(0, staleVerdictIdx)` (retaining Round 1 parallel batch AND Round 2+ cross-audit messages while excluding the stale verdict itself).
    - If not found: `preSynthesisMessages = messages.slice(0, turnWindowEnd)` (and in `handleRegenerateBatchSynthesis`, insert `freshPlaceholder` at `ctx.preSynthesisMessages.length`, i.e., `turnWindowEnd`, rather than `ctx.batchEndIdx`, so any existing Round 2 messages remain ordered before the regenerated verdict).
- **`handleRegenerateBatchSynthesis` (`ui/src/components/AgentGroupChatView.tsx`)**:
  - Pass `maxRounds = Math.max(1, activeSession.maxAutoRounds ?? 1)` and `currentRound: maxRounds` into `turnContext` so regenerating synthesis in a 2–4 round session uses the multi-round synthesis prompt.

### 4.3 Failure, Retry & Abort Resilience
- **Round 1 all-failed (`batchResults.every(m => m.isError)`)**: Stops immediately before Round 2; `<ParallelAuditGroupCard>` auto-expands for 1-click per-specialist in-place retry.
- **Round 1 partial failure**: Round 2 specialists and the final synthesizer continue to receive `<peer_report status="failed">` gap markers for failed peers so they explicitly flag incomplete dimensions instead of assuming low risk.
- **In-place retry (`handleRetryBatchMessage`)**: Continues using pre-batch messages (`messages.slice(0, batchStartIdx)`) + `blindBatchId: msg.batchId`, keeping the retried Round 1 report blind to both siblings and subsequent Round 2 messages.
- **User abort**: `AbortController` halts streaming cleanly at the active turn without firing queued Round 2 peers or final synthesis.

---

## 5. Superseded Test Contracts & Verification Plan (`tests/agentGroupChat.test.ts`)

### 5.1 Intentional Contract Updates in `tests/agentGroupChat.test.ts`
Two existing assertions reflect the superseded single-batch Round 1 Reduce / Round 2 pass-short-circuit behavior and will be updated intentionally:
1. `resolveAuditExecutionPlan` (around line 1302, `risk3Rounds` with `maxAutoRounds: 3`): update expected `parallelAgentIds` to include all 4 enabled members (`['forensic_accountant', 'short_seller', 'debt_risk_officer', 'compliance_intel']`) when `followUpRounds > 0`, while keeping `maxAutoRounds: 1` asserting the 3 non-synthesizers.
2. `parses and strips [PASS] and short-circuits redundant re-synthesis...` (around line 1149): keep `[PASS]` parsing and `phased_debate` `[PASS]`/`[CONSENSUS]` behavior intact, and update the `audit_synthesis` follow-up assertion to verify that `audit_synthesis` Round 2+ does **not** skip remaining specialists or final `synthesis` on `[PASS]` / `[CONSENSUS]`.

### 5.2 New & Expanded Test Coverage
1. **Multi-Round Plan & Queue State Machine**:
   - `resolveAuditExecutionPlan`: `maxAutoRounds = 1` vs `2` vs `3` across `stock_risk` / `tech_review` / `stock_analysis` / `legal_counsel`.
   - `advanceSpeakerQueue`: `audit_synthesis` Round 2 ignores `[CONSENSUS]` / `[PASS]` short-circuits and always advances through all remaining specialists to tail `synthesis`; `Round 2` of a 3-round session keeps all 4 members in cross-audit before Round 3 reaches `synthesis`.
   - `phased_debate`: `[CONSENSUS]` and `[PASS]` stop/short-circuit contracts remain 100% preserved.
2. **Multi-Round Prompt Protocol**:
   - Round 1 `audit` prompt for designated synthesizer (`compliance_intel`, `arch`, `risk`, `judicial_advisor`) explicitly forbids premature summary/verdict and preserves `blindBatchId` isolation.
   - Round 2 `rebuttal` prompt on `audit_synthesis` lifts Round 1 turf restrictions, allocates `250~500` char budget, omits `[PASS]`/`[CONSENSUS]` instructions, and asks `stock_risk` members to recalibrate `XX/100` score & grade.
   - Multi-round `synthesis` prompt (`maxRounds >= 2`) references prior Round 1 & Round 2 calibration rather than repeating Step 0 from scratch; 1-round `synthesis` (`maxRounds = 1`) preserves existing Step 0 assertion unchanged.
3. **Regeneration & UI Contracts**:
   - `buildRegenerateSynthesisContext` preserves Round 2 cross-audit messages before `staleVerdictId` when `followUpRounds > 0`.
   - `ParallelAuditGroupCard.tsx` uses 2-column grid for `messages.length === 4`; `AgentGroupChatView.tsx` skips Round 1 premature Reduce when `plan.followUpRounds > 0` and uses `maxAutoRounds` in `handleRegenerateBatchSynthesis`.
4. **Full Verification Gate**:
   - `npm run check` (`typecheck:worker`, `typecheck:ui`, `format:check`, `vitest run`) and `npm run build` must pass with zero warnings/errors.
