# Agent Roundtable Anti-Repetition & Phase-Aware Orchestration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate redundant multi-round repetition and verbosity in Agent Roundtable (especially `stock_risk`) by introducing template-matched orchestration modes (`audit_synthesis` 1-round vs `phased_debate` 2-round), anti-loop/effective-convergence state transitions, exclusive-turf stage-aware prompts with word budgets and counter-evidence checks, and lightweight UI phase/pass indicators.

**Architecture:** All orchestration rules, synthesizer resolution, directive parsing (`[NEXT]`, `[CONSENSUS]`, `[PASS]`), exclusive-turf templates, and stage-aware prompt generation live as pure typed functions in `ui/src/utils/agentGroupChatHelper.ts`. `AgentGroupChatView.tsx` and `GroupChatMessageItem.tsx` consume these helpers cleanly while keeping all existing mobile WeChat shell, rAF-batched streaming, and deferred `localStorage` invariants untouched.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Vitest, Lucide Icons.

**Spec:** `docs/superpowers/specs/2026-11-21-roundtable-anti-repetition-orchestration-design.md`

## Global Constraints

- Zero extra LLM routing calls; zero new npm dependencies.
- Zero `any` in new or modified TypeScript code (`AGENTS.md` Constraint 3).
- Zero backend/Worker (`src/`) changes.
- Preserve all 6 preset template `id`s, names, icons, member counts, member `id`s, models, `thinkingEnabled`, and `searchEnabled` flags (`tech_review`, `brainstorm`, `debate`, `stock_analysis`, `stock_risk`, `legal_counsel`).
- Preserve all existing mobile UI, full-height drawer, rAF-batched streaming, deferred `localStorage`, and zero `scrollIntoView` invariants in `AgentGroupChatView.tsx` and `tests/agentGroupChat.test.ts`.
- Only 2 superseded legacy assertions in `tests/agentGroupChat.test.ts` are updated per spec: line 104 (`tech_review` default `maxAutoRounds: 1`) and line 543 (`@mention` locks `maxRounds: 1`).
- Every task must pass `npm run typecheck:ui`, `npm run format:check`, and Vitest before commit.

## Review Focus

- **Same-round `[NEXT: @alreadySpoken]` ping-pong loop**: if Agent B speaks after Agent A in the same round and outputs `[NEXT: @AgentA]`, `advanceSpeakerQueue` must NOT re-insert `AgentA` into `remQueue` (tested in Task 1).
- **Disabled designated synthesizer fallback**: if the user disables `compliance_intel` or `judge`, `resolveSessionSynthesizer` must fall back to the last remaining enabled member and `createInitialSpeakerQueue` must still close cleanly without stalling (tested in Task 1).
- **All-pass follow-up short-circuit**: during an `audit_synthesis` follow-up rebuttal round (`currentRound >= 2`), if all preceding specialists output `[PASS]` (`roundSubstantiveCount === 0`), `advanceSpeakerQueue` must skip the trailing synthesizer turn and end immediately (`queue: []`) (tested in Task 1).
- **Legacy storage backfill & omitted `turnContext` compatibility**: `loadGroupChatSessionsFromStorage` must backfill missing `orchestrationMode`/`synthesizerAgentId` while preserving user-saved `maxAutoRounds`; `buildGeminiGroupChatRequest` called without `turnContext` must still produce the legacy synthetic follow-up trigger containing `'请基于以上讨论继续发表你的观点'` (tested in Tasks 1 & 2).
- **No duplicate summary/synthesis badges**: auto-closing `'synthesis'` turns set `phase: 'synthesis'` with `isSummary: false` (manual summarize sets `isSummary: true`), and `GroupChatMessageItem` renders at most one closing badge per message (tested in Task 3).

---

## File Structure

| File | Action | Responsibility |
| --- | --- | --- |
| `ui/src/utils/agentGroupChatHelper.ts` | Modify | Add orchestration types, `resolveSessionSynthesizer`, `resolveTurnPhase`, `[PASS]` parsing, anti-loop `createInitialSpeakerQueue` / `advanceSpeakerQueue`, exclusive-turf template prompts, stage-aware `buildGeminiGroupChatRequest`, and legacy storage backfill. |
| `ui/src/components/AgentGroupChatView.tsx` | Modify | Wire `resolveSessionSynthesizer`, `resolveTurnPhase`, `turnContext`, `isFollowUpRound`, `phase`, `passed`, and Right Drawer orchestration mode + synthesizer badge. |
| `ui/src/components/chat/GroupChatMessageItem.tsx` | Modify | Render compact `⏭️ 无补充` badge/style for `msg.passed` and single non-duplicated `📝 终审收口` vs `📝 圆桌总结纪要` badge. |
| `ui/src/i18n/locales/zh.ts` & `en.ts` | Modify | Add localized labels for orchestration mode pills, synthesizer badge, synthesis verdict badge, and passed badge. |
| `tests/agentGroupChat.test.ts` | Modify | Update 2 superseded assertions per spec and add full unit coverage for state machine, prompts, synthesizer fallback, migration, and UI wiring. |

---

### Task 1: Phase-Aware Orchestration State Machine, Synthesizer Resolution & Legacy Storage Backfill

**Files:**
- Modify: `ui/src/utils/agentGroupChatHelper.ts:20-85`, `117-480`, `516-565`, `703-920`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: Existing `GroupAgentMember`, `GroupChatSession`, `PRESET_GROUP_TEMPLATES`, `extractMentionedAgentIds`.
- Produces:
  - `export type GroupOrchestrationMode = 'audit_synthesis' | 'phased_debate';`
  - `export type SpeakerTurnPhase = 'audit' | 'rebuttal' | 'synthesis';`
  - `GroupChatPresetTemplate` fields: `orchestrationMode: GroupOrchestrationMode`, `defaultAutoRounds: number`, `synthesizerAgentId: string`
  - `GroupChatSession` optional fields: `orchestrationMode?: GroupOrchestrationMode`, `synthesizerAgentId?: string`
  - `GroupChatMessage` optional fields: `phase?: SpeakerTurnPhase`, `passed?: boolean`
  - `ParsedAgentDirectives` field: `passed: boolean`
  - `SpeakerQueueState` optional fields (always populated by helpers): `spokenInRound?: string[]`, `orchestrationMode?: GroupOrchestrationMode`, `synthesizerAgentId?: string`, `consensusSignaled?: boolean`, `roundSubstantiveCount?: number`
  - `export function resolveSessionSynthesizer(session: Pick<GroupChatSession, 'members' | 'templateId' | 'synthesizerAgentId'>): GroupAgentMember | undefined`
  - `export function resolveTurnPhase(state: SpeakerQueueState, currentAgentId: string): SpeakerTurnPhase`
  - Upgraded `parseAgentControlDirectives`, `createInitialSpeakerQueue`, `advanceSpeakerQueue`, and `loadGroupChatSessionsFromStorage`.

- [ ] **Step 1: Write failing unit tests in `tests/agentGroupChat.test.ts`**

Update the 2 spec-approved legacy assertions (line 104 `expect(session.maxAutoRounds).toBe(1)` + assert `debate` defaults to `2`; line 543 `expect(queueState.maxRounds).toBe(1)` for explicit `@mention`), and add failing tests asserting:
1. All 6 templates define `orchestrationMode`, `defaultAutoRounds` (`1` for `audit_synthesis`, `2` for `phased_debate`), and a `synthesizerAgentId` present in `members`:
   - `stock_risk` → `'audit_synthesis'`, `1`, `'compliance_intel'`
   - `stock_analysis` → `'audit_synthesis'`, `1`, `'risk'`
   - `legal_counsel` → `'audit_synthesis'`, `1`, `'judicial_advisor'`
   - `tech_review` → `'audit_synthesis'`, `1`, `'arch'`
   - `debate` → `'phased_debate'`, `2`, `'judge'`
   - `brainstorm` → `'phased_debate'`, `2`, `'business'`
2. `resolveSessionSynthesizer` returns `compliance_intel` for `stock_risk` and `judge` for `debate`; when `compliance_intel` is disabled (`enabled: false`), it falls back to the last remaining enabled member (`debt_risk_officer`).
3. `stock_risk` 1-round lifecycle: `createInitialSpeakerQueue` produces 4-turn queue ending with `compliance_intel`; `resolveTurnPhase` returns `'audit'` for turns 1–3 and `'synthesis'` for turn 4; advancing after turn 4 ends immediately (`queue: []`, `spokenCount: 4`) without Round 2.
4. `tech_review` synthesizer tail ordering: `createInitialSpeakerQueue` places `arch` last (`['pm', 'dev', 'qa', 'arch']`).
5. Anti-loop `[NEXT: @alreadySpoken]`: in a `phased_debate` round after `pm` spoke and `arch` outputs `[NEXT: @pm]`, `pm` is NOT re-inserted ahead of unspoken `dev`; and in `audit_synthesis` Round 1, `[NEXT]` is ignored to preserve domain order.
6. Effective `[CONSENSUS]`: in Round 2 with remaining speakers, `[CONSENSUS]` stops immediately (`queue: []`); in Round 1 mid-queue, `[CONSENSUS]` allows remaining Round 1 specialists to finish (`consensusSignaled: true`) and blocks Round 2.
7. `[PASS]` directive & all-pass short-circuit: `parseAgentControlDirectives('赞同前序观点。\n[PASS]', members, 'agent_pm')` returns `{ cleanContent: '赞同前序观点。', passed: true, reachedConsensus: false }`; in an `audit_synthesis` follow-up round (`isFollowUpRound: true`, `currentRound: 2, maxRounds: 2`), if all 3 non-synthesizer members return `passed: true`, `advanceSpeakerQueue` skips the 4th synthesizer and returns `queue: []`.
8. Legacy storage migration: `loadGroupChatSessionsFromStorage` backfills `orchestrationMode: 'audit_synthesis'` and `synthesizerAgentId: 'compliance_intel'` for saved `stock_risk` JSON lacking those fields, while preserving its saved `maxAutoRounds: 3`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL (`resolveSessionSynthesizer` / `resolveTurnPhase` not exported, new assertions fail).

- [ ] **Step 3: Implement orchestration types, template metadata, state machine & storage backfill in `ui/src/utils/agentGroupChatHelper.ts`**

- Add `GroupOrchestrationMode`, `SpeakerTurnPhase`, and optional fields on `GroupChatSession`, `GroupChatMessage`, `ParsedAgentDirectives`, and `SpeakerQueueState`.
- Add `orchestrationMode`, `defaultAutoRounds`, and `synthesizerAgentId` to all 6 `PRESET_GROUP_TEMPLATES` entries, and update `createGroupChatSessionFromTemplate` to set `maxAutoRounds: template.defaultAutoRounds`, `orchestrationMode: template.orchestrationMode`, and `synthesizerAgentId: template.synthesizerAgentId`.
- Implement `resolveSessionSynthesizer` and `resolveTurnPhase` exactly per Spec Sections 2.2 & 2.3.
- Update `parseAgentControlDirectives` to detect and strip `/\[PASS\]/gi` and return `passed: boolean`.
- Update `createInitialSpeakerQueue` and `advanceSpeakerQueue` per Spec Sections 2.4 & 2.5 (including `maxTotalSpoken = Math.min(10, ...)`, `@mention` 1-round lock, `isFollowUpRound` Round 2 rebuttal setup, synthesizer tail ordering, anti-loop `spokenInRound` guard, effective `[CONSENSUS]`, and all-pass short-circuit).
- Update `loadGroupChatSessionsFromStorage` to backfill `orchestrationMode` and `synthesizerAgentId` from matched preset template (fallback `'audit_synthesis'` and last enabled member).

- [ ] **Step 4: Run tests and UI typecheck to verify Task 1 passes**

Run: `npx vitest run tests/agentGroupChat.test.ts && npm run typecheck:ui`
Expected: PASS (0 errors).

- [ ] **Step 5: Commit Task 1**

```bash
git add ui/src/utils/agentGroupChatHelper.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): add phase-aware orchestration state machine, synthesizer resolution, and anti-loop convergence

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Exclusive-Turf Template Prompts & Stage-Aware Prompt Protocol

**Files:**
- Modify: `ui/src/utils/agentGroupChatHelper.ts:117-445`, `566-702`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `GroupOrchestrationMode`, `SpeakerTurnPhase` from Task 1.
- Produces:
  - `export interface GroupChatTurnContext { phase: SpeakerTurnPhase; currentRound: number; maxRounds: number; isFinalTurn?: boolean; }`
  - `buildGeminiGroupChatRequest(session: GroupChatSession, currentAgent: GroupAgentMember, options?: { adminKey?: string; customApiKey?: string; isSummary?: boolean; turnContext?: GroupChatTurnContext }): GeminiGroupChatRequestSpec`
  - Exclusive-turf + out-of-bounds `systemPrompt` definitions across all 6 `PRESET_GROUP_TEMPLATES` (including counter-evidence/mitigation calibration in `stock_risk`).

- [ ] **Step 1: Write failing unit tests in `tests/agentGroupChat.test.ts`**

Add tests asserting:
1. Exclusive-turf boundaries in `stock_risk`:
   - `forensic_accountant` prompt restricts scope to financial statements/audit and explicitly forbids overlapping pledge/litigation/industry stories.
   - `short_seller` prompt restricts scope to business falsification/competition and forbids repeating financial statement ratios/pledge.
   - `debt_risk_officer` prompt restricts scope to debt/pledge/liquidity/insider selling and forbids repeating accounting cosmetics/competition.
   - `compliance_intel` prompt includes regulatory/litigation audit + explicit `反证` / `缓释` calibration + risk level (`高危/中危/低危`).
2. `buildGeminiGroupChatRequest` stage-aware instructions:
   - `audit` phase on `audit_synthesis` Round 1 includes anti-filler rule, no-repetition rule, `'250~400'`, and omits `[NEXT:` entirely (`not.toContain('[NEXT:')`).
   - `audit` phase on `phased_debate` Round 1 includes `'250~400'` and allows `[NEXT: @`.
   - `rebuttal` phase (`currentRound: 2`) includes `'150~300'`, prohibits repeating Round 1, and documents `[PASS]` and `[CONSENSUS]`.
   - `synthesis` phase (`isFinalTurn: true`) on `stock_risk` includes `'500~800'`, `'反证与缓释'`, 3 actionable items, and explicitly prohibits outputting `[NEXT: @` (matching `'不要在末尾输出 [NEXT'` or `'严禁输出 [NEXT'`).
   - Generalized `searchEnabled` instruction contains `'实时联网搜索'` and `'未检索到公开异常'` without hardcoding stock-only wording for non-stock agents.
   - Legacy calls without `turnContext` still pass all existing perspective-mapping, synthetic prompt (`'请基于以上讨论继续发表你的观点'`), and `isSummary: true` (`'总结圆桌纪要'`) assertions.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL on new prompt/exclusive-turf assertions.

- [ ] **Step 3: Upgrade 6 template prompts and `buildGeminiGroupChatRequest` in `ui/src/utils/agentGroupChatHelper.ts`**

- Refine all 6 `PRESET_GROUP_TEMPLATES` member `systemPrompt` strings per Spec Section 3.1 (each specifying Exclusive Turf + Out-of-Bounds prohibition; `stock_risk.compliance_intel` adding counter-evidence/mitigation calibration). Preserve all existing `id`, `name`, `icon`, `defaultTopic` key phrases, `model`, `thinkingEnabled`, and `searchEnabled` values.
- Export `GroupChatTurnContext` and update `buildGeminiGroupChatRequest` per Spec Section 3.2:
  - Inject global anti-filler + incremental-only no-repeat rules.
  - Generalize the `currentAgent.searchEnabled` verification instruction (keeping `'实时联网搜索'` and adding `'未检索到公开异常'`).
  - Switch `modeInstruction` cleanly by `resolvedPhase` (`options?.isSummary ? 'synthesis' : options?.turnContext?.phase ?? 'audit'`) and `session.orchestrationMode`.
  - Use phase-matched synthetic tail triggers when `options?.turnContext` is supplied, while preserving the legacy fallback trigger (`'请基于以上讨论继续发表你的观点'`) when `turnContext` is omitted.

- [ ] **Step 4: Run tests and UI typecheck to verify Task 2 passes**

Run: `npx vitest run tests/agentGroupChat.test.ts && npm run typecheck:ui`
Expected: PASS (0 errors).

- [ ] **Step 5: Commit Task 2**

```bash
git add ui/src/utils/agentGroupChatHelper.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): add exclusive-turf role prompts and stage-aware anti-repetition prompt protocol

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Wire UI Phase/Pass Indicators, Follow-Up Rebuttal & Dedicated Synthesizer Selection

**Files:**
- Modify: `ui/src/components/AgentGroupChatView.tsx:45-65`, `210-235`, `400-585`, `645-665`, `1425-1505`
- Modify: `ui/src/components/chat/GroupChatMessageItem.tsx:100-185`
- Modify: `ui/src/i18n/locales/zh.ts`, `ui/src/i18n/locales/en.ts`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `resolveSessionSynthesizer`, `resolveTurnPhase`, `GroupChatTurnContext`, `SpeakerTurnPhase`, `GroupOrchestrationMode` from `ui/src/utils/agentGroupChatHelper.ts`.
- Produces: Complete end-to-end orchestration wiring in `AgentGroupChatView.tsx` and phase/pass badges in `GroupChatMessageItem.tsx`.

- [ ] **Step 1: Add concise i18n keys to `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Add under `groupChat`:
- `synthesisBadge`: `'📝 终审收口'` / `'📝 Final Verdict'`
- `passedBadge`: `'⏭️ 无补充'` / `'⏭️ Passed'`
- `synthesizerRoleBadge`: `'收口'` / `'Lead'`
- `modeAuditSynthesis`: `'分工收口'` / `'Audit & Verdict'`
- `modePhasedDebate`: `'阶段交锋'` / `'Phased Debate'`

- [ ] **Step 2: Write failing UI wiring contract tests in `tests/agentGroupChat.test.ts`**

Add assertions verifying:
1. `AgentGroupChatView.tsx` imports and invokes `resolveSessionSynthesizer` and `resolveTurnPhase`, passes `turnContext` to `buildGeminiGroupChatRequest`, passes `isFollowUpRound` in `handleDiscussAgain`, passes `orchestrationMode` & `synthesizerAgentId` in `handleSendMessage`, and stores `phase` and `passed: parsed.passed` on finalized turns while keeping `isSummary: isSummaryMode || currentQueueState.mode === 'summary'`.
2. `GroupChatMessageItem.tsx` renders `msg.passed` (`passedBadge`) and renders `synthesisBadge` only when `!msg.isSummary && msg.phase === 'synthesis'` (preventing duplicate closing badges).

- [ ] **Step 3: Run test to verify new UI assertions fail**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL on the new UI wiring assertions.

- [ ] **Step 4: Update `ui/src/components/AgentGroupChatView.tsx` and `ui/src/components/chat/GroupChatMessageItem.tsx`**

- In `ui/src/components/AgentGroupChatView.tsx`:
  - Import `resolveSessionSynthesizer` and `resolveTurnPhase`.
  - Compute `const activeSynthesizer = useMemo(() => resolveSessionSynthesizer(activeSession), [activeSession]);`.
  - Update `handleSendMessage` to pass `orchestrationMode: activeSession.orchestrationMode` and `synthesizerAgentId: activeSynthesizer?.id` to `createInitialSpeakerQueue`.
  - Update `handleDiscussAgain` to pass `isFollowUpRound: activeSession.messages.length > 0`, `orchestrationMode: activeSession.orchestrationMode`, and `synthesizerAgentId: activeSynthesizer?.id`.
  - Update `handleSummarizeRoundtable` to pick `const target = resolveSessionSynthesizer(activeSession)` (instead of `enabledMembers[0]`).
  - Inside `executeSpeakerQueue`: compute `const turnPhase = resolveTurnPhase(currentQueueState, currentAgent.id)` and `const isFinalTurn = currentQueueState.queue.length === 1 && currentQueueState.currentRound === currentQueueState.maxRounds`; attach `phase: turnPhase` to `initialTurn` (keeping `isSummary: isSummaryMode || currentQueueState.mode === 'summary'`); pass `turnContext: { phase: turnPhase, currentRound: currentQueueState.currentRound, maxRounds: currentQueueState.maxRounds, isFinalTurn }` into `buildGeminiGroupChatRequest`; store `passed: parsed.passed` on finalize and pass `parsed` to `advanceSpeakerQueue`.
  - In the Right Drawer: display a compact orchestration mode pill (`modeAuditSynthesis` vs `modePhasedDebate`) beside the auto-rounds label, and render a compact `synthesizerRoleBadge` pill on the roster card where `m.id === activeSynthesizer?.id`.
- In `ui/src/components/chat/GroupChatMessageItem.tsx`:
  - Render `msg.isSummary ? summaryBadge : msg.phase === 'synthesis' ? synthesisBadge : null` so at most one closing badge appears.
  - When `msg.passed` is `true`, render `passedBadge` (`⏭️ 无补充`) in the header line and soften the card body opacity/padding subtly (`opacity-80 py-2.5 px-3.5`).

- [ ] **Step 5: Run full verification gate (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `typecheck:worker`: 0 errors
- `typecheck:ui`: 0 errors
- `format:check`: `All matched files use Prettier code style!`
- `npm test`: ALL test files & test cases pass (0 failures, 0 skipped)
- `npm run build`: Vite production build succeeds cleanly

- [ ] **Step 6: Commit Task 3**

```bash
git add ui/src/components/AgentGroupChatView.tsx ui/src/components/chat/GroupChatMessageItem.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): wire phase/pass badges, follow-up rebuttal mode, and dedicated synthesizer selection

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
