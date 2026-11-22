# Agent Roundtable Multi-Round `audit_synthesis` Orchestration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix multi-round (`maxAutoRounds = 2..4`) execution across all `audit_synthesis` Agent Roundtable templates (`stock_risk`, `stock_analysis`, `legal_counsel`, `tech_review`) so Round 1 runs a full-roster concurrent blind audit without premature synthesis, Round 2+ executes sequential cross-member deep analysis without `[CONSENSUS]`/`[PASS]` short-circuiting, and the final turn delivers a calibrated closing `synthesis` verdict.

**Architecture:** Decouple `1`-round fast Map-Reduce (`followUpRounds === 0`) from `2..4`-round deep orchestration (`followUpRounds > 0`) in `resolveAuditExecutionPlan` and `executeParallelMapReduce`: when `followUpRounds > 0`, include the designated synthesizer in Round 1's parallel blind-audit batch (skipping Round 1 Reduce), hand off directly to sequential `executeSpeakerQueue` protected from `audit_synthesis` `[CONSENSUS]`/`[PASS]` truncation, serve phase-appropriate cross-audit vs closing-synthesis prompts, and render 4-member Round 1 batches in a balanced 2×2 desktop grid.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Vitest (`npm test`), Vite 5 (`npm run build`), Prettier (`npm run format:check`).

**Spec:** `docs/superpowers/specs/2026-11-22-audit-synthesis-multi-round-design.md`

## Global Constraints

- Zero new external npm dependencies.
- Zero `any` introduced in new or modified production code (`AGENTS.md` Constraint 3).
- Zero backend/Worker (`src/`) changes — all changes live under `ui/src/` and `tests/`.
- Backward-compatible flat `GroupChatMessage[]` storage model (`localStorage`).
- All checks must pass cleanly: `npm run check` (`typecheck:worker`, `typecheck:ui`, `format:check`, `vitest run`) and `npm run build`.

## Review Focus

- **3–4 Round Intermediate Cross-Audit (`maxAutoRounds = 3..4`)**: In Round 2 of a 3-round `audit_synthesis` session (`currentRound = 2 < maxRounds = 3`), the designated synthesizer must participate in `rebuttal` (cross-audit) rather than prematurely emitting `synthesis`, and `[PASS]`/`[CONSENSUS]` must not block advancing to Round 3.
- **Manual "再来一轮" (`isFollowUpRound: true`) Follow-Up**: In `audit_synthesis` follow-up rounds triggered from UI, `[CONSENSUS]` or all-`[PASS]` from specialists must never skip remaining specialists or the tail `synthesizer` `synthesis` turn, while `phased_debate` `[CONSENSUS]`/`[PASS]` behavior remains intact.
- **Round 1 Synthesizer Blind-Audit Guard vs 1-Round Mode**: In Round 1 `audit` phase, the designated synthesizer receives no sibling reports (`blindBatchId`) and explicit instructions forbidding premature summary/verdict; in `1`-round mode (`maxRounds = 1`), `synthesis` still performs its initial compliance check (`compliancePreStep`) intact.
- **Multi-Round `buildRegenerateSynthesisContext` (With and Without `staleVerdictId`)**: When Round 2 cross-audit turns exist after the Round 1 batch, regenerating synthesis retains all Round 1 + Round 2 messages prior to `staleVerdictId` (and inserts at `turnWindowEnd` if `staleVerdictId` is absent).
- **Disabled Synthesizer Fallback**: When the template's default synthesizer is disabled (`resolveSessionSynthesizer` picks the last enabled member) and `>= 2` non-synthesizers remain, `resolveAuditExecutionPlan` and `buildAuditFollowUpQueue` keep queue ordering and `maxTotalSpoken` consistent; when `< 2` non-synthesizers remain, it falls back to `sequential`.

---

### Task 1: Multi-Round Plan, Queue State Machine & Scoped Regeneration Context

**Files:**

- Modify: `ui/src/utils/agentGroupChatHelper.ts:923-931,1033-1241,1385-1431,1534-1572`
- Test: `tests/agentGroupChat.test.ts:1053-1240,1291-1353,1926-1982`

**Interfaces:**

- Produces:
  - `orderQueueWithSynthesizerTail(ids: ReadonlyArray<string>, synthesizerId?: string): string[]` (exported)
  - `buildAuditFollowUpQueue(members: ReadonlyArray<GroupAgentMember>, options: { maxRounds: number; spokenCount: number; synthesizerAgentId?: string }): SpeakerQueueState` (exported)
  - `RegenerateSynthesisContext` (`{ batchEndIdx: number; insertIdx: number; staleVerdictId?: string; preSynthesisMessages: GroupChatMessage[] }`)
  - Updated `resolveAuditExecutionPlan`, `advanceSpeakerQueue`, and `buildRegenerateSynthesisContext`

- [x] **Step 1: Update superseded contract tests and write failing tests for multi-round plan, queue protection, and regeneration context**

In `tests/agentGroupChat.test.ts`:

1. Update `resolveAuditExecutionPlan` expectation around line 1302 (`risk3Rounds` with `maxAutoRounds: 3`): expect `parallelAgentIds` to equal `['forensic_accountant', 'short_seller', 'debt_risk_officer', 'compliance_intel']`, and add assertions for `stock_risk` / `tech_review` at `maxAutoRounds: 2` (all 4 enabled members in `parallelAgentIds`, `followUpRounds: 1`) while keeping `maxAutoRounds: 1` expecting 3 non-synthesizers.
2. Update the `audit_synthesis` follow-up assertion around line 1149 (`parses and strips [PASS]...`): keep `parseAgentControlDirectives` assertions intact, and assert that in `audit_synthesis` Round 2 (both `isFollowUpRound: true` and `maxRounds: 3`), `{ passed: true }` and `{ reachedConsensus: true }` advance cleanly through all remaining specialists to `compliance_intel` (`phase === 'synthesis'` on `currentRound === maxRounds`), and in 3-round `audit_synthesis`, Round 2 advances to Round 3 with all 4 members and `compliance_intel` in `rebuttal` until Round 3 tail.
3. Add a separate test asserting `phased_debate` Round 2 still terminates immediately on `{ reachedConsensus: true }` and blocks Round 3 when all Round 2 speakers emit `{ passed: true }`.
4. Add unit test for `buildAuditFollowUpQueue` covering `maxRounds = 2` (tail-ordered `[spec1, spec2, spec3, synth]`), `maxRounds = 3` (roster order `[spec1, spec2, spec3, synth]` / `[m1, m2, m3, m4]`, `spokenCount: 4`, `maxTotalSpoken: 12`), and disabled-synthesizer fallback (`synthesizerAgentId` resolved from `resolveSessionSynthesizer`).
5. Update `buildRegenerateSynthesisContext` test (around line 1926) to add a 2-round case containing Round 1 `batch_1`, Round 2 cross-audit messages (`r2_1`, `r2_2`), and `v1_stale` (and a variant with no `v1_stale`): assert `preSynthesisMessages` retains `r2_1`, `r2_2` and `insertIdx` points to `staleVerdict`'s index (or `turnWindowEnd` when `staleVerdictId` is `undefined`).

- [x] **Step 2: Run targeted Vitest suite to verify new tests fail**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL on updated `resolveAuditExecutionPlan` (`parallelAgentIds` mismatch), `audit_synthesis` `[PASS]`/`[CONSENSUS]` non-short-circuit assertions, missing `buildAuditFollowUpQueue`, and missing `insertIdx` / Round 2 retention in `buildRegenerateSynthesisContext`.

- [x] **Step 3: Implement helper updates in `ui/src/utils/agentGroupChatHelper.ts`**

1. Export `orderQueueWithSynthesizerTail(ids: ReadonlyArray<string>, synthesizerId?: string): string[]`.
2. Export `buildAuditFollowUpQueue(members: ReadonlyArray<GroupAgentMember>, options: { maxRounds: number; spokenCount: number; synthesizerAgentId?: string }): SpeakerQueueState`:
   - Filter enabled member IDs; clamp `maxRounds = Math.max(2, Math.min(4, options.maxRounds))`.
   - Validate `validSynthId` against enabled IDs.
   - Set `queue = maxRounds === 2 ? orderQueueWithSynthesizerTail(enabledIds, validSynthId) : [...enabledIds]`.
   - Return `SpeakerQueueState` with `currentRound: 2`, `maxRounds`, `spokenCount: options.spokenCount`, `maxTotalSpoken: Math.min(16, Math.max(1, enabledIds.length * maxRounds))`, `mode: 'discussion'`, `orchestrationMode: 'audit_synthesis'`, `synthesizerAgentId: validSynthId`, `consensusSignaled: false`, `roundSubstantiveCount: 0`.
3. Update `resolveAuditExecutionPlan` (`lines 1419-1430`):
   - Compute `nonSynthParallelIds = enabledMembers.filter(m => m.id !== synthesizer.id).map(m => m.id)`; if `nonSynthParallelIds.length < 2`, return `{ kind: 'sequential' }`.
   - Compute `maxRounds` and `followUpRounds = Math.max(0, maxRounds - 1)`.
   - Set `parallelAgentIds = followUpRounds > 0 ? enabledMembers.map(m => m.id) : nonSynthParallelIds`.
4. Update `advanceSpeakerQueue` (`lines 1076-1097`):
   - Gate `[CONSENSUS]` early-stop (`if (orchestrationMode !== 'audit_synthesis' && lastResult.reachedConsensus && (state.currentRound >= 2 || remQueue.length === 0))`) so `audit_synthesis` never cuts off remaining members or final `synthesis`.
   - Remove the `audit_synthesis` all-pass short-circuit block (`lines 1081-1091`).
   - Update `canStartNextRound` to `state.currentRound < state.maxRounds && (orchestrationMode === 'audit_synthesis' || (!nextConsensusSignaled && !(state.currentRound >= 2 && nextSubstantiveCount === 0)))`.
5. Update `RegenerateSynthesisContext` and `buildRegenerateSynthesisContext` (`lines 1534-1572`):
   - Compute `const relativeStaleIdx = messages.slice(batchEndIdx, turnWindowEnd).findIndex((m) => m.phase === 'synthesis' || Boolean(m.isSummary));`.
   - Compute `const insertIdx = relativeStaleIdx !== -1 ? batchEndIdx + relativeStaleIdx : turnWindowEnd;`.
   - Set `staleVerdictId = relativeStaleIdx !== -1 ? messages[insertIdx].id : undefined`.
   - Set `preSynthesisMessages = messages.slice(0, insertIdx)`.

- [x] **Step 4: Run targeted Vitest suite and worker/UI typechecks**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: PASS (note: if any Stage-2 prompt tests are untouched yet, all Task 1 tests and existing tests pass).

- [x] **Step 5: Commit Task 1**

```bash
git add ui/src/utils/agentGroupChatHelper.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): support full-roster Round 1 and non-short-circuit multi-round audit_synthesis queues"
```

---

### Task 2: Synthesizer Role Decoupling & Phase-Aware Multi-Round Prompts

**Files:**

- Modify: `ui/src/utils/agentGroupChatHelper.ts:169-179,350-360,415-426,478-488,696-768,833-864`
- Test: `tests/agentGroupChat.test.ts:512-665`

**Interfaces:**

- Consumes: `resolveSessionSynthesizer`, `SpeakerTurnPhase`, `GroupOrchestrationMode` in `ui/src/utils/agentGroupChatHelper.ts`
- Produces: Multi-round phase-aware prompts in `buildGeminiGroupChatRequest` and decoupled synthesizer `systemPrompt` definitions in `PRESET_GROUP_TEMPLATES`

- [x] **Step 1: Update prompt contract test and write failing tests for Round 1 synthesizer guard, Round 2 cross-audit, and multi-round synthesis**

In `tests/agentGroupChat.test.ts`:

1. Update the Round 2 `rebuttal` sub-assertion in `injects stage-aware budgets, anti-repetition rules, and generalized search verification by turnContext phase` (around line 638):
   - Keep `150~300`, `[PASS]`, `[CONSENSUS]` assertions on a `phased_debate` session (`debate`).
   - Assert that on `stock_risk` / `tech_review` (`audit_synthesis`) with `{ phase: 'rebuttal', currentRound: 2, maxRounds: 2 }`:
     - `systemInstruction` contains `250~500`, `解除第 1 轮职责禁区` (cross-dimension permission), and does **not** contain `[PASS]` or `[CONSENSUS]`.
     - For `stock_risk`, `systemInstruction` and trailing `<turn_directive>` ask to re-confirm or recalibrate `XX/100` risk score and 9-tier grade (`最新风险分` / `最新评级`).
2. Add a test verifying that when the designated synthesizer (`compliance_intel` on `stock_risk`, `arch` on `tech_review`, `risk` on `stock_analysis`, `judicial_advisor` on `legal_counsel`) is called in Round 1 with `{ phase: 'audit', currentRound: 1, maxRounds: 2, blindBatchId: 'batch_r1' }`:
   - `blindBatchId` physically excludes sibling Round 1 reports.
   - `systemInstruction` and `<turn_directive>` forbid premature summary/verdict (`严禁` / `暂不汇总` / `非终审收口`).
   - `compliance_intel` still passes all `stock_risk` rubric assertions (`反证`, `缓释`, `高危/中危/低危`, `高危-高`, not `防全员看空误杀`).
3. Add a test verifying `synthesis` differentiation between 1-round (`maxRounds: 1`, keeps `先独立完成合规、监管问询、立案诉讼与舆情联网核查` unchanged) and multi-round (`maxRounds: 2`, references Round 1 compliance audit + Round 2 cross-audit calibration instead of starting compliance verification from scratch).

- [x] **Step 2: Run targeted Vitest suite to verify new prompt tests fail**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL on `audit_synthesis` Round 2 cross-audit prompt assertions, Round 1 synthesizer guard, and multi-round `synthesis` Step 0 differentiation.

- [x] **Step 3: Refactor synthesizer `systemPrompt`s and `buildGeminiGroupChatRequest` in `ui/src/utils/agentGroupChatHelper.ts`**

1. In `PRESET_GROUP_TEMPLATES`, refine `systemPrompt` on `tech_review.arch`, `stock_analysis.risk`, `stock_risk.compliance_intel`, and `legal_counsel.judicial_advisor` to separate `【独立维度职责】` (their standalone domain audit responsibility) from `【终审收口职责（仅终审阶段执行）】` (closing synthesis duties), keeping all required rubric/keyword phrases intact.
2. In `buildGeminiGroupChatRequest`:
   - Resolve `const designatedSynthesizerId = resolveSessionSynthesizer(session)?.id;` and `const isDesignatedSynthesizer = currentAgent.id === designatedSynthesizerId;`.
   - **`resolvedPhase === 'audit'`**:
     - When `orchestrationMode === 'audit_synthesis' && isDesignatedSynthesizer`, include an explicit Round 1 guard in both `modeInstruction` and `<turn_directive>` prohibiting cross-member aggregation or early global verdict during Round 1 blind audit (`当前处于第 1 轮独立盲审阶段（非终审收口阶段）……严禁提前汇总其他维度或给出最终全局定级`).
   - **`resolvedPhase === 'rebuttal'`**:
     - If `orchestrationMode === 'audit_synthesis'`: emit `【第 ${currentRound} 轮全局交叉深挖与复核规范】（篇幅严格控制在 250~500 字）`, explicitly lifting Round 1 turf bans (`本轮解除第 1 轮职责禁区`), requiring cross-dimension contradiction/compound-risk analysis, targeted verification/counter-evidence checks, and (`isRiskGradingTemplate`) recalibrated `【本维度最新风险分：XX/100｜本维度最新评级：...】+ 校准依据` (or calibrated dimension conclusion for non-`stock_risk`), with zero `[PASS]` or `[CONSENSUS]` instructions. Update `<turn_directive>` for `rebuttal` + `audit_synthesis` to match.
     - Else (`phased_debate`): keep existing `150~300` char `[PASS]`/`[CONSENSUS]` rebuttal prompt and `<turn_directive>` unchanged.
   - **`resolvedPhase === 'synthesis'`**:
     - Compute `const isMultiRoundSynthesis = !options?.isSummary && maxRounds >= 2;`.
     - For `isRiskGradingTemplate`, when `isMultiRoundSynthesis` is `false` (`1`-round mode), keep `0. **合规维度独立核查**：先独立完成合规、监管问询、立案诉讼与舆情联网核查...` unchanged. When `isMultiRoundSynthesis` is `true` (`2+` rounds), emit `0. **合规维度交叉校准**：结合你在第 1 轮的合规核查报告及第 2 轮以来各专家的交叉质证与最新线索，确认或修正合规维度 0~100 风险分（若有新疑点可补查）；\n` and update synthesis `<turn_directive>` to reference Round 1 blind audits + Round 2+ cross-audit revisions.

- [x] **Step 4: Run targeted Vitest suite to verify all helper & prompt tests pass**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: PASS

- [x] **Step 5: Commit Task 2**

```bash
git add ui/src/utils/agentGroupChatHelper.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): decouple synthesizer Round 1 audit from multi-round cross-audit and synthesis prompts"
```

---

### Task 3: Wire Multi-Round Map-Reduce Handoff, Regeneration & 2×2 Grid UI

**Files:**

- Modify: `ui/src/components/AgentGroupChatView.tsx:49-66,847-958,1091-1163`
- Modify: `ui/src/components/chat/ParallelAuditGroupCard.tsx:483-487`
- Test: `tests/agentGroupChat.test.ts:1870-1983`

**Interfaces:**

- Consumes: `buildAuditFollowUpQueue` and `RegenerateSynthesisContext.insertIdx` from `ui/src/utils/agentGroupChatHelper.ts` (Task 1)

- [x] **Step 1: Add UI integration contract tests in `tests/agentGroupChat.test.ts`**

In `tests/agentGroupChat.test.ts` under `UI Component Integration & Source Contracts`:

1. Extend the `ParallelAuditGroupCard` contract test (around line 1870) to verify 4-member Round 1 batches use a 2-column grid (`messages.length === 2 || messages.length === 4 ? 'grid-cols-2' : 'grid-cols-3'`).
2. Add/extend contract assertions on `AgentGroupChatView.tsx` verifying:
   - Imports and calls `buildAuditFollowUpQueue` when `plan.followUpRounds > 0` without running a premature Round 1 Reduce `streamSingleAgentTurn` before `executeSpeakerQueue`.
   - `handleRegenerateBatchSynthesis` derives `maxRounds` from `activeSession.maxAutoRounds` (instead of hardcoded `currentRound: 1, maxRounds: 1`) and uses `ctx.insertIdx` when `ctx.staleVerdictId` is absent.

- [x] **Step 2: Run targeted Vitest suite to verify UI contract tests fail**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL on missing `grid-cols-2` 4-member condition in `ParallelAuditGroupCard.tsx`, missing `buildAuditFollowUpQueue`, and missing `ctx.insertIdx` / `activeSession.maxAutoRounds` in `AgentGroupChatView.tsx`.

- [x] **Step 3: Implement UI updates in `AgentGroupChatView.tsx` and `ParallelAuditGroupCard.tsx`**

1. In `ui/src/components/AgentGroupChatView.tsx`:
   - Import `buildAuditFollowUpQueue` from `../utils/agentGroupChatHelper`.
   - In `executeParallelMapReduce` (`lines 847-943`):
     - When `plan.followUpRounds === 0`: keep existing single Reduce `synthesizerAgent` call (`phase: 'synthesis'`, `currentRound: 1`, `maxRounds: 1`, `isFinalTurn: true`).
     - When `plan.followUpRounds > 0`: skip the Round 1 Reduce call completely, and build `handoffToFollowUpQueue = buildAuditFollowUpQueue(currentSession.members, { maxRounds: totalRounds, spokenCount: parallelAgents.length, synthesizerAgentId: synthesizerAgent.id })`.
   - In `handleRegenerateBatchSynthesis` (`lines 1117-1162`):
     - Compute `const effectiveMaxRounds = Math.max(1, activeSession.maxAutoRounds ?? 1);` and pass `currentRound: effectiveMaxRounds, maxRounds: effectiveMaxRounds, isFinalTurn: true` into `buildGeminiGroupChatRequest`.
     - When `ctx.staleVerdictId` is absent (or `staleIdx === -1`), splice `freshPlaceholder` at `ctx.insertIdx` instead of `ctx.batchEndIdx`.
2. In `ui/src/components/chat/ParallelAuditGroupCard.tsx` (`line 485`):
   - Update grid column class expression to `messages.length === 2 || messages.length === 4 ? 'grid-cols-2' : 'grid-cols-3'`.

- [x] **Step 4: Run formatting and full repository verification gate**

Run:
1. `npm run format`
2. `npm run check`
3. `npm run build`
Expected: All 32+ test files and all tests pass, `tsc --noEmit` passes for both worker and UI, `prettier --check .` reports all matched files formatted, and `vite build` succeeds cleanly.

- [x] **Step 5: Commit Task 3**

```bash
git add ui/src/components/AgentGroupChatView.tsx ui/src/components/chat/ParallelAuditGroupCard.tsx tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): wire multi-round audit_synthesis Map-Reduce handoff and 2x2 parallel audit grid"
```
