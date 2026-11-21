# Agent Roundtable Anti-Repetition & Phase-Aware Orchestration Design Specification

- **Date**: 2026-11-21
- **Target**: `app-hub` UI Console — Agent Roundtable (`ui/src/utils/agentGroupChatHelper.ts`, `ui/src/components/AgentGroupChatView.tsx`, `ui/src/components/chat/GroupChatMessageItem.tsx`, `ui/src/i18n/locales/*.ts`)
- **Scope**: Template-matched orchestration modes (`audit_synthesis` vs `phased_debate`), phase-aware anti-loop `SpeakerQueueState`, dedicated synthesizer resolution, exclusive-turf role prompts with anti-repetition & word budgets (including counter-evidence/mitigation calibration), and lightweight UI phase/pass indicators.
- **Constraints**: Zero extra LLM routing calls (reduces token cost and latency on audit templates by ~50–70%); zero `any` in new/modified code; seamless backward compatibility for saved `localStorage` sessions; zero backend/Worker (`src/`) changes; full compliance with `AGENTS.md` and `npm run check`.

---

## 1. Shared Understanding & Root Cause Diagnosis

### 1.1 Confirmed User Pain Point & Target Experience

Users experience Agent Roundtable — especially **股票风险挖掘与排雷团 (`stock_risk`)** — as overly verbose, running too many turns, and repeating the same risk points across multiple agents and rounds.

Confirmed goals:
1. **Template-Matched Orchestration Rhythm**:
   - **Investigation / Audit / Review templates** (`stock_risk`, `stock_analysis`, `legal_counsel`, `tech_review`): default to **1 round of strict exclusive-turf specialist turns + closing verdict from a dedicated synthesizer** (4 focused, high-density messages total, then stop cleanly). Deeper cross-examination happens only when the user asks a follow-up or clicks "🔄 再讨论一轮".
   - **Debate / Brainstorm templates** (`debate`, `brainstorm`): default to **2 phased rounds** (Round 1: independent positions/divergence → Round 2: sharp rebuttal/integration only, no Round 1 repetition → closing verdict).
2. **High-Density Structured Turns**:
   - Specialist turns target **250–400 Chinese characters**, **3–5 structured bullet points** (`核心结论 + 具体数据/证据`), banning polite filler ("正如前面专家所说…") and prohibiting overlap into other specialists' domains.
   - Closing synthesis turns target **500–800 Chinese characters** with a structured risk tier/verdict, 1-line-per-dimension summary, explicit **counter-evidence & mitigation check (反证与缓释核查)** on risk/audit templates to prevent false alarms on healthy companies, and 3 actionable verification/next-step items.

### 1.2 Verified Code-Level Root Causes in `agentGroupChatHelper.ts`

1. **Blind 2-Round Auto-Loop (`maxAutoRounds: 2`, up to 12 turns)**: Every template defaults to `maxAutoRounds: 2` (`createGroupChatSessionFromTemplate:469`). For 4-member templates like `stock_risk`, `compliance_intel` already gives the final risk rating at the end of Round 1, yet `advanceSpeakerQueue:831` unconditionally starts Round 2 and forces all 4 members to speak again.
2. **No Round/Phase Context**: `buildGeminiGroupChatRequest` never passes the current round or phase (`audit` / `rebuttal` / `synthesis`), so Round 2 agents repeat their Round 1 reports instead of cross-examining or converging.
3. **Broken `[CONSENSUS]` & Ping-Pong `[NEXT]` Re-Insertion**:
   - `advanceSpeakerQueue:771` drops `[CONSENSUS]` unless `remQueue.length === 0`.
   - `advanceSpeakerQueue:794-800` re-inserts a `[NEXT: @agent]` target that already spoke in the current round back into the front of `remQueue`, causing same-round ping-pong loops.
4. **Zero Anti-Repetition & Length Budget**: `modeInstruction:596` sets no length limit or no-repeat constraint while `maxOutputTokens: 4096` + `thinkingEnabled: true` encourages 1,000–1,500-word essays per turn.
5. **Overlapping Prompts & Echo Chamber in `stock_risk`**: All 4 members have `searchEnabled: true` and purely bearish roles with no exclusive-turf boundaries, so all 4 retrieve identical headlines and paraphrase the same risks.
6. **Hardcoded Summarizer Bug**: `AgentGroupChatView.tsx:686` always picks `enabledMembers[0]` for "📝 总结圆桌纪要" (so `pro` summarizes a debate and `forensic_accountant` summarizes `stock_risk` instead of `judge` / `compliance_intel`).

---

## 2. Phase-Aware Orchestration State Machine & Data Model

### 2.1 Types & Backward-Compatible Schema (`ui/src/utils/agentGroupChatHelper.ts`)

```ts
export type GroupOrchestrationMode = 'audit_synthesis' | 'phased_debate';
export type SpeakerTurnPhase = 'audit' | 'rebuttal' | 'synthesis';
```

- **`GroupChatPresetTemplate`** adds:
  - `orchestrationMode: GroupOrchestrationMode`
  - `defaultAutoRounds: number` (`1` for `audit_synthesis`, `2` for `phased_debate`)
  - `synthesizerAgentId: string`
- **`GroupChatSession`** adds optional fields:
  - `orchestrationMode?: GroupOrchestrationMode`
  - `synthesizerAgentId?: string`
- **`GroupChatMessage`** adds optional metadata:
  - `phase?: SpeakerTurnPhase`
  - `passed?: boolean`
- **`ParsedAgentDirectives`** adds:
  - `passed: boolean` (parses and strips `[PASS]` case-insensitively)
- **`SpeakerQueueState`** adds optional fields (always populated by `createInitialSpeakerQueue` and `advanceSpeakerQueue`, defaulted safely when omitted by legacy fixtures):
  - `spokenInRound?: string[]`
  - `orchestrationMode?: GroupOrchestrationMode`
  - `synthesizerAgentId?: string`
  - `consensusSignaled?: boolean`
  - `roundSubstantiveCount?: number`

### 2.2 Dedicated Synthesizer Resolution (`resolveSessionSynthesizer`)

```ts
export function resolveSessionSynthesizer(
  session: Pick<GroupChatSession, 'members' | 'templateId' | 'synthesizerAgentId'>
): GroupAgentMember | undefined;
```

Resolution order among `enabledMembers`:
1. Enabled member matching `session.synthesizerAgentId`.
2. Enabled member matching the preset template's `synthesizerAgentId` (looked up by `session.templateId`).
3. Fallback to the last enabled member (`enabledMembers[enabledMembers.length - 1]`).

### 2.3 Phase Resolution (`resolveTurnPhase`)

```ts
export function resolveTurnPhase(
  state: SpeakerQueueState,
  currentAgentId: string
): SpeakerTurnPhase;
```

Deterministic rules:
1. `state.mode === 'summary'` → `'synthesis'`.
2. `state.mode === 'single'` → `'audit'`.
3. `currentAgentId === state.synthesizerAgentId && state.currentRound === state.maxRounds && state.queue.length === 1` → `'synthesis'`.
4. `state.currentRound === 1` → `'audit'`.
5. `state.currentRound >= 2` → `'rebuttal'`.

### 2.4 Queue Initialization (`createInitialSpeakerQueue`)

Extended `options` (all new fields optional):
```ts
options: {
  mode: 'discussion' | 'single' | 'summary';
  userText?: string;
  targetAgentId?: string;
  maxAutoRounds?: number;
  orchestrationMode?: GroupOrchestrationMode;
  synthesizerAgentId?: string;
  isFollowUpRound?: boolean;
}
```

Rules for `mode === 'discussion'`:
1. Resolve `orchestrationMode = options.orchestrationMode ?? 'phased_debate'`.
2. Check `mentions = extractMentionedAgentIds(options.userText || '', enabledMembers)`:
   - **Targeted `@mention` lock**: When `mentions.length > 0`, lock `maxRounds = 1`, `queue = mentions`, and `maxTotalSpoken = mentions.length` so explicitly asking one specialist never cascades into a multi-round all-hands storm.
3. **Follow-up rebuttal round (`options.isFollowUpRound === true`)**:
   - Initializes `currentRound = 2`, `maxRounds = 2`, `maxTotalSpoken = Math.min(10, Math.max(1, enabledCount))`, placing enabled non-synthesizers first and `synthesizerAgentId` last (if enabled) so every turn enters `'rebuttal'` (or closing `'synthesis'`).
4. **Standard discussion**:
   - `defaultRounds = orchestrationMode === 'audit_synthesis' ? 1 : 2`.
   - `maxRounds = Math.max(1, Math.min(4, options.maxAutoRounds ?? defaultRounds))`.
   - `maxTotalSpoken = Math.min(10, Math.max(1, enabledCount * maxRounds))`.
   - **Synthesizer tail ordering**: When `options.synthesizerAgentId` is provided and enabled AND (`orchestrationMode === 'audit_synthesis'` OR `maxRounds === 1`), order the queue as `[...enabledIds.filter(id => id !== synthId), synthId]` so the designated synthesizer always closes the round (e.g., `tech_review` executes `pm -> dev -> qa -> arch`). When `options.synthesizerAgentId` is omitted, preserve raw `enabledIds` order.
5. Initialize `spokenInRound: []`, `consensusSignaled: false`, `roundSubstantiveCount: 0`.

### 2.5 Anti-Loop Advancement & Convergence (`advanceSpeakerQueue`)

Extended `lastResult`: `{ nextAgentId?: string; reachedConsensus?: boolean; passed?: boolean }`.

Transition rules:
1. Compute `newSpokenCount = state.spokenCount + 1`, `currentSpeakerId = state.queue[0]`, `nextSpokenInRound = currentSpeakerId ? [...(state.spokenInRound ?? []), currentSpeakerId] : [...(state.spokenInRound ?? [])]`, `nextSubstantiveCount = (state.roundSubstantiveCount ?? 0) + (lastResult.passed ? 0 : 1)`, and `nextConsensusSignaled = Boolean(state.consensusSignaled || lastResult.reachedConsensus)`.
2. **Hard stops**:
   - If `state.mode !== 'discussion'` OR `newSpokenCount >= state.maxTotalSpoken` → `queue: []`.
   - If `currentSpeakerId` just completed a `'synthesis'` turn (`resolveTurnPhase(state, currentSpeakerId) === 'synthesis'`) → `queue: []`.
3. `remQueue = state.queue.slice(1)`.
4. **Effective `[CONSENSUS]`**:
   - If `lastResult.reachedConsensus` AND (`state.currentRound >= 2` OR `remQueue.length === 0`) → `queue: []`.
   - If `lastResult.reachedConsensus` mid-Round 1 (`remQueue.length > 0`): finish remaining unspoken Round 1 specialists while `consensusSignaled: true` prevents starting Round 2.
5. **All-Pass Short-Circuit on `audit_synthesis` Follow-Up**:
   - If `state.currentRound >= 2` AND `state.orchestrationMode === 'audit_synthesis'` AND `nextSubstantiveCount === 0` AND `remQueue.length === 1` AND `remQueue[0] === state.synthesizerAgentId` → `queue: []` (all specialists passed with nothing new; skip redundant re-synthesis).
6. **Anti-Loop `[NEXT: @agent]`**:
   - Ignored during `audit_synthesis` Round 1 (`state.orchestrationMode === 'audit_synthesis' && state.currentRound === 1`).
   - Otherwise, when `lastResult.nextAgentId` is enabled:
     - If `remQueue.includes(nextId)` (unspoken in current round): move `nextId` to the front of `remQueue`, keeping `synthesizerAgentId` at the tail if `state.currentRound === state.maxRounds` and `nextId !== state.synthesizerAgentId`.
     - If `nextSpokenInRound.includes(nextId)` and `remQueue.length > 0`: **do NOT re-insert into current round**; proceed normally with `remQueue`.
     - If `remQueue.length === 0` and `state.currentRound < state.maxRounds` and `!nextConsensusSignaled` and `!(state.currentRound >= 2 && nextSubstantiveCount === 0)`: start `currentRound + 1` with `nextId` first (and `synthesizerAgentId` last if `nextRound === state.maxRounds` and `nextId !== state.synthesizerAgentId`), resetting `spokenInRound: []` and `roundSubstantiveCount: 0`.
7. **Normal advancement**:
   - If `remQueue.length > 0`: advance to `remQueue`.
   - If `remQueue.length === 0` and `state.currentRound < state.maxRounds && !nextConsensusSignaled && !(state.currentRound >= 2 && nextSubstantiveCount === 0)`: start `currentRound + 1` (placing `synthesizerAgentId` at tail if `nextRound === state.maxRounds` and enabled), resetting `spokenInRound: []` and `roundSubstantiveCount: 0`.
   - Otherwise return `queue: []`.

---

## 3. Template Exclusive-Turf Matrix & Stage-Aware Prompt Protocol

### 3.1 Preset Template Matrix

All 6 preset templates keep their existing `id`, `name`, `icon`, member count, member `id`s, `model`s, `thinkingEnabled`, and `searchEnabled` flags, upgraded with orchestration metadata and exclusive-turf `systemPrompt`s:

| Template ID | `orchestrationMode` | `defaultAutoRounds` | `synthesizerAgentId` | Exclusive Turf & Boundaries |
| --- | --- | --- | --- | --- |
| `stock_risk` | `audit_synthesis` | `1` | `compliance_intel` | 1. `forensic_accountant`: 三表/审计/存贷/应收/存货/现金流/商誉（禁谈质押、诉讼与行业故事）<br>2. `short_seller`: 商业证伪/大客户依赖/产能内卷/伪护城河/估值错配（禁复述财报科目与质押）<br>3. `debt_risk_officer`: 有息负债/受限资金/质押平仓/高管减持/债券兑付（禁复述利润粉饰与竞争格局）<br>4. `compliance_intel`: 监管问询/立案/诉讼/审计与高管变动 + **反证与缓释核查** + 综合风险等级（高危/中危/低危）与 3 条避雷清单 |
| `stock_analysis` | `audit_synthesis` | `1` | `risk` | 1. `macro`: 宏观流动性/政策与产业周期（禁谈个股财务与 K 线）<br>2. `fundamental`: 财报质量/ROE/现金流/估值（禁谈宏观与技术形态）<br>3. `technical`: 量价结构/支撑阻力/交易赔率（禁复述基本面）<br>4. `risk`: 空头压力测试与黑天鹅 + 反证校验 + 综合多空胜率与关键止损线 |
| `legal_counsel` | `audit_synthesis` | `1` | `judicial_advisor` | 1. `compliance_partner`: 交易结构与合同条款漏洞（禁越界设计诉讼策略）<br>2. `litigation_lawyer`: 请求权基础/证据链/财产保全（禁复述条款审查）<br>3. `opposing_counsel`: 对手视角挑刺证据瑕疵/时效/免责抗辩<br>4. `judicial_advisor`: 司法中立裁量 + 反证风险敞口 + 胜诉率区间与调解底线 |
| `tech_review` | `audit_synthesis` | `1` | `arch` | 1. `pm`: 用户痛点/业务价值/MVP 优先级（禁深入底层实现）<br>2. `dev`: 工程交付成本/接口契约/可维护性<br>3. `qa`: 极端并发/超时/异常输入与降级拷问<br>4. `arch`（自动压轴）: 权衡三方约束，拍板目标架构、容灾边界与演进路线 |
| `debate` | `phased_debate` | `2` | `judge` | `pro` ↔ `con`（第 1 轮独立立论；第 2 轮仅针对对方弱点反驳，禁复述首轮）→ `judge`（第 1 轮提炼焦点；第 2 轮末位裁决） |
| `brainstorm` | `phased_debate` | `2` | `business` | `creative`（破界方案）↔ `growth`（裂变漏斗与冷启动）→ `business`（第 1 轮商业可行性校准；第 2 轮末位拍板 ROI 与 MVP 路线） |

### 3.2 Stage-Aware `buildGeminiGroupChatRequest` Prompt Protocol

Extend `options` with optional:
```ts
turnContext?: {
  phase: SpeakerTurnPhase;
  currentRound: number;
  maxRounds: number;
  isFinalTurn?: boolean;
};
```

1. **Global Anti-Filler & Anti-Repetition Iron Rules**:
   - First-person voice with zero `[Name]:` prefix.
   - Explicitly forbid polite filler openings (`"感谢主持"`, `"正如前面专家所说"`, `"非常同意某某"`). First sentence must state a concrete finding or stance.
   - **Incremental-only**: prohibit repeating facts, ratios, announcements, or arguments already stated by prior speakers (use brief parenthetical references only).
   - **Generalized Evidence Verification (`currentAgent.searchEnabled`)**: retain `"实时联网搜索"` terminology while generalizing beyond stock-only phrasing so it fits legal/tech/macro/stock templates alike; require citing period/source and writing `"未检索到公开异常"` instead of padding when no issue is found.

2. **Phase-Specific Budgets & Directives**:
   - **`audit`**: **250–400 字**, **3–5 structured bullets** (`**【要点】** 核心结论 + 具体数据/证据`) + 1-sentence domain verdict. When `session.orchestrationMode === 'audit_synthesis'` and `currentRound === 1`, omit `[NEXT: @...]` solicitation.
   - **`rebuttal`**: **150–300 字**, strictly restricted to: (a) exposing a specific flaw/contradiction; (b) adding an omitted high-signal factor or counter-evidence; or (c) emitting a 1-sentence agreement + `[PASS]` on the final line. Explicitly forbids restating Round 1 points; allows `[NEXT: @未发言成员]` and `[CONSENSUS]`.
   - **`synthesis`** (closing synthesizer turn or manual `options.isSummary`): **500–800 字** structured verdict card — (1) overall conclusion / risk rating (`高危 / 中危 / 低危` where applicable); (2) 1-line-per-dimension summary (zero long paraphrase); (3) **反证与缓释核查** (for `stock_risk` / `stock_analysis` / `legal_counsel`) or key unresolved trade-offs (for other templates); (4) 3 actionable verification/next-step items. Forbids `[NEXT: @...]`. Retains `"总结圆桌纪要"` phrasing when `options.isSummary` is `true`.

3. **Phase-Matched Synthetic Trigger**:
   - When `turnContext` is provided and `mergedContents` is empty or ends with `'model'`, append a phase-matched system trigger (`audit` / `rebuttal` / `synthesis`). When `turnContext` is omitted (legacy callers), retain `'[系统控场]: 请基于以上讨论继续发表你的观点。'` (or summary trigger when `isSummary: true`) for backward compatibility.

---

## 4. UI Integration, Migration & Contract Updates

### 4.1 `AgentGroupChatView.tsx`, `GroupChatMessageItem.tsx` & i18n

- `handleSendMessage`: passes `orchestrationMode: activeSession.orchestrationMode` and `synthesizerAgentId: activeSession.synthesizerAgentId` into `createInitialSpeakerQueue`.
- `handleDiscussAgain`: passes `isFollowUpRound: activeSession.messages.length > 0`, `orchestrationMode`, and `synthesizerAgentId` so follow-up clicks enter `'rebuttal'` phase directly.
- `handleSummarizeRoundtable`: selects `resolveSessionSynthesizer(activeSession)` instead of `enabledMembers[0]`.
- `executeSpeakerQueue`: computes `phase = resolveTurnPhase(currentQueueState, currentAgent.id)` and `isFinalTurn = currentQueueState.queue.length === 1 && currentQueueState.currentRound === currentQueueState.maxRounds`, passes `turnContext` to `buildGeminiGroupChatRequest`, stores `phase` and `passed: parsed.passed` on finalized turns, keeps `isSummary: isSummaryMode || currentQueueState.mode === 'summary'` strictly for manual summary mode (preventing duplicate badges alongside `phase === 'synthesis'`), and forwards `passed` to `advanceSpeakerQueue`.
- `GroupChatMessageItem.tsx`:
  - Renders a compact muted badge (`⏭️ 无补充` / `⏭️ Passed`) when `msg.passed === true`.
  - Renders a single closing badge: `summaryBadge` (`📝 圆桌总结纪要`) when `msg.isSummary` is `true`, otherwise `synthesisBadge` (`📝 终审收口` / `📝 Final Verdict`) when `msg.phase === 'synthesis'`.
- Right Drawer (`AgentGroupChatView.tsx`):
  - Shows current orchestration mode badge (`分工收口` / `阶段交锋`) beside the auto-rounds selector.
  - Marks the resolved synthesizer member with a compact `收口` / `Synthesizer` pill.

### 4.2 Legacy `localStorage` Migration

`loadGroupChatSessionsFromStorage` backfills missing `orchestrationMode` and `synthesizerAgentId` by matching `s.templateId` against `PRESET_GROUP_TEMPLATES` (falling back to `'audit_synthesis'` and last enabled member for unknown template IDs), while preserving user-saved `maxAutoRounds`, custom members, and `messages`.

### 4.3 Intentional Existing Test Contract Updates (`tests/agentGroupChat.test.ts`)

All template counts, member IDs, grounding metadata, and mobile WeChat/rAF-streaming invariants remain untouched. Exactly 2 superseded assertions in `tests/agentGroupChat.test.ts` are updated to reflect the approved design:
1. Line 104: default `tech_review` session now defaults to `maxAutoRounds: 1` (while `debate` defaults to `2`).
2. Line 543: explicit `@mention` in user text locks `maxRounds` to `1` so mentioning one specialist does not trigger an unwanted Round 2.

---

## 5. Verification & Testing Plan

Extend `tests/agentGroupChat.test.ts` with unit tests covering:
1. All 6 templates' `orchestrationMode`, `defaultAutoRounds`, `synthesizerAgentId`, and `stock_risk` exclusive-turf + counter-evidence/mitigation prompt rules.
2. `stock_risk` 1-round lifecycle: exactly 4 turns (`audit` × 3 → `synthesis` × 1), stopping immediately without Round 2; `tech_review` tail-ordering `arch` as Turn 4 synthesizer.
3. Anti-loop & convergence: `[NEXT]` reorders unspoken members, never re-inserts `spokenInRound`, ignored in `audit_synthesis` Round 1; `[CONSENSUS]` stops Round 2+ immediately and blocks Round 2 from mid-Round 1; `[PASS]` stripped cleanly and all-pass `audit_synthesis` follow-up skips redundant re-synthesis.
4. Explicit `@mention` single-round lock, `isFollowUpRound: true` entering `'rebuttal'`, `resolveSessionSynthesizer` + disabled-synthesizer fallback, phase-specific word budgets (`250~400` / `150~300` / `500~800`), and legacy `localStorage` backfill.
5. Full gate: `npm run check` (`typecheck:worker`, `typecheck:ui`, `format:check`, Vitest) and `npm run build`.
