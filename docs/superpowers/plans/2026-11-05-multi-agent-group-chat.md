# Multi-Agent Group Chat (圆桌群聊) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a built-in Multi-Agent Real-Time Group Chat ("圆桌会议 / 多 Agent 群聊") Web application in the Discover Hub (`DiscoverHubView`), powered uniformly by the local Gemini streaming API (`/v1beta/models/{model}:streamGenerateContent?alt=sse`) with role-play roundtable presets, perspective-mapped context assembly, sequential + `[NEXT: @agent]` autonomous handoff scheduling, and interactive user controls.

**Architecture:** We separate the pure multi-agent orchestration logic (`ui/src/utils/agentGroupChatHelper.ts`) from the responsive 3-column workbench UI (`ui/src/components/AgentGroupChatView.tsx`), and register `'agentGroupChat'` as a built-in Discover tool alongside `'playground'` across `config/defaultConfig.json`, `discoverAppsStorage.ts`, `mobileViewportHelper.ts`, `DiscoverHubView.tsx`, and `App.tsx`.

**Tech Stack:** React 18, TypeScript (strict, zero `any`), Tailwind CSS, Lucide React icons, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-05-multi-agent-group-chat-design.md`

## Global Constraints

- Strictly no `any` in new or modified code (`npm run typecheck` must pass with 0 errors across root and `ui/`).
- All requests from the Multi-Agent Group Chat must call the gateway's Gemini endpoint `/v1beta/models/{model}:streamGenerateContent?alt=sse` (or `:generateContent` when non-streaming) with `x-admin-key` and/or `x-goog-api-key`.
- Gemini `contents` payload must strictly alternate `'user'` and `'model'` roles and end with a `'user'` turn so that multi-party history never triggers a 400 role-alternation error.
- Built-in Discover apps list (`BUILTIN_DISCOVER_IDS`) must include both `'playground'` and `'agentGroupChat'`, automatically merging `'agentGroupChat'` into cached/remote `discoverApps` configurations while still filtering out deprecated legacy built-ins (`systemLogs`, `translate`, `tasks`, `upstreamNodes`).
- Code formatting must pass `npm run format:check`.

## Review Focus

1. **Consecutive Non-Self Messages in Group History**: When User, Agent A, and Agent B speak before Agent C's turn, all three map to `role: 'user'` from Agent C's perspective; `buildGeminiGroupChatRequest` must merge adjacent `'user'` turns (and adjacent `'model'` turns) with `\n\n` so Gemini never receives consecutive identical roles.
2. **Same Agent Triggered Consecutively (Model-Last History)**: When an agent was the last speaker in `session.messages` and the user clicks "Single Speak" or "Summarize" for that same agent, the mapped history would end with `role: 'model'`; `buildGeminiGroupChatRequest` must append a synthetic `role: 'user'` prompt so the request ends with `'user'`.
3. **Self-Mention or Disabled-Agent Mention in `[NEXT: @...]`**: If an agent outputs `[NEXT: @自身名字]` or mentions a disabled/non-existent member, `parseAgentControlDirectives` must ignore invalid/self mentions and return `nextAgentId: undefined` to prevent self-looping.
4. **Hard Cap on Autonomous Relay Turns**: Even if agents continuously ping-pong `[NEXT: @...]` across rounds, `advanceSpeakerQueue` must stop immediately once `spokenCount >= maxTotalSpoken` (`Math.min(12, enabledCount * maxRounds)`) or when `reachedConsensus` is true after round 1 completes.
5. **Corrupted `localStorage` Payload Recovery**: `loadGroupChatSessionsFromStorage` must safely handle malformed JSON or missing fields by falling back to a default preset session without throwing.

---

### Task 1: Pure Multi-Agent Group Chat Engine (`ui/src/utils/agentGroupChatHelper.ts`)

**Files:**
- Create: `ui/src/utils/agentGroupChatHelper.ts`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `PLAYGROUND_DEFAULT_MODELS`, `extractSseDataDelta` from `ui/src/utils/playgroundChatHelper.ts`
- Produces:
  - `GroupAgentMember`, `GroupChatMessage`, `GroupChatSession`, `GroupChatPresetTemplate`, `SpeakerQueueState`, `ParsedAgentDirectives`, `GeminiGroupChatRequestSpec`
  - `PRESET_GROUP_TEMPLATES: readonly GroupChatPresetTemplate[]`
  - `AVATAR_GRADIENT_OPTIONS: readonly string[]`
  - `createGroupChatSessionFromTemplate(templateId?: string, partial?: Partial<GroupChatSession>): GroupChatSession`
  - `extractMentionedAgentIds(text: string, members: ReadonlyArray<GroupAgentMember>): string[]`
  - `parseAgentControlDirectives(rawText: string, members: ReadonlyArray<GroupAgentMember>, selfAgentId?: string): ParsedAgentDirectives`
  - `buildGeminiGroupChatRequest(session: GroupChatSession, currentAgent: GroupAgentMember, options?: { adminKey?: string; customApiKey?: string; isSummary?: boolean }): GeminiGroupChatRequestSpec`
  - `createInitialSpeakerQueue(members: ReadonlyArray<GroupAgentMember>, options: { mode: 'discussion' | 'single' | 'summary'; userText?: string; targetAgentId?: string; maxAutoRounds?: number }): SpeakerQueueState`
  - `advanceSpeakerQueue(state: SpeakerQueueState, members: ReadonlyArray<GroupAgentMember>, lastResult: { nextAgentId?: string; reachedConsensus?: boolean }): SpeakerQueueState`
  - `loadGroupChatSessionsFromStorage(storage?: { getItem(key: string): string | null }): GroupChatSession[]`
  - `saveGroupChatSessionsToStorage(sessions: ReadonlyArray<GroupChatSession>, storage?: { setItem(key: string, value: string): void }): void`
  - `upsertGroupChatSession(sessions: ReadonlyArray<GroupChatSession>, updated: GroupChatSession): GroupChatSession[]`

- [x] **Step 1: Write the failing unit tests in `tests/agentGroupChat.test.ts`**

Create `tests/agentGroupChat.test.ts` testing:
1. `PRESET_GROUP_TEMPLATES` & `createGroupChatSessionFromTemplate` (creates `tech_review`, `brainstorm`, `debate` templates with enabled members).
2. `buildGeminiGroupChatRequest` perspective mapping:
   - Current agent's own prior messages map to `role: 'model'`, while user and other agents' messages map to `role: 'user'` with `[主持人/用户]:` and `[Name (Role)]:` prefixes, merging consecutive `'user'` or `'model'` messages so roles strictly alternate.
   - When the last message in history belongs to `currentAgent` (or history is empty), appends a synthetic `'user'` turn so `contents` always ends with `role: 'user'`.
   - When `thinkingEnabled: true`, injects `generationConfig.thinkingConfig = { includeThoughts: true, thinkingBudget: 24576 }`.
3. `parseAgentControlDirectives`:
   - Extracts `[NEXT: @首席架构师]` and strips it from `cleanContent`.
   - Ignores self-mentions (`selfAgentId`) or disabled members (`nextAgentId: undefined`).
   - Extracts `[CONSENSUS]` and sets `reachedConsensus: true`.
4. `extractMentionedAgentIds`, `createInitialSpeakerQueue`, and `advanceSpeakerQueue`:
   - User `@` mentions prioritize only mentioned enabled agents in Round 1.
   - `[NEXT: @target]` promotes target agent to the front of the queue or starts the next round if `currentRound < maxRounds`.
   - Stops when `reachedConsensus` is true at end of round or when `spokenCount >= maxTotalSpoken`.
5. `loadGroupChatSessionsFromStorage` & `saveGroupChatSessionsToStorage` resilience against malformed JSON.

- [x] **Step 2: Run Vitest to verify `tests/agentGroupChat.test.ts` fails**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL with cannot find module `../ui/src/utils/agentGroupChatHelper`

- [x] **Step 3: Implement `ui/src/utils/agentGroupChatHelper.ts`**

Implement all exported types, constants, and pure functions in `ui/src/utils/agentGroupChatHelper.ts` with strict TypeScript types (no `any`).

- [x] **Step 4: Run Vitest to verify `tests/agentGroupChat.test.ts` passes**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: PASS

---

### Task 2: Register `agentGroupChat` in Discover Storage, Navigation Helpers & Locales

**Files:**
- Modify: `ui/src/types/discoverApps.ts`
- Modify: `config/defaultConfig.json`
- Modify: `ui/src/utils/discoverAppsStorage.ts`
- Modify: `ui/src/utils/mobileViewportHelper.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `tests/discoverAppsStorage.test.ts`
- Modify: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Produces:
  - `DiscoverToolId = 'playground' | 'agentGroupChat'` in `ui/src/types/discoverApps.ts`
  - `BUILTIN_DISCOVER_IDS: readonly string[] = ['playground', 'agentGroupChat']` in `ui/src/utils/discoverAppsStorage.ts`
  - `MobileDiscoverSubView = 'hub' | 'playground' | 'agentGroupChat' | 'embeddedWeb'` and `MobileSecondaryViewType = 'none' | 'config' | 'logDetail' | 'playground' | 'agentGroupChat' | 'embeddedWeb'` in `ui/src/utils/mobileViewportHelper.ts`
  - `discover.agentGroupChatTitle`, `discover.agentGroupChatDesc`, and `groupChat.*` i18n keys in `en.ts` and `zh.ts`

- [x] **Step 1: Add/update unit tests in `tests/discoverAppsStorage.test.ts` and `tests/mobileViewportHelper.test.ts`**

Update `tests/discoverAppsStorage.test.ts` to assert `DEFAULT_BUILTIN_APPS` contains `['playground', 'agentGroupChat']`, preserves both during `sanitizeDiscoverAppsList` and `mergeBuiltinDiscoverApps`, and rejects deleting built-in apps. Add a test in `tests/mobileViewportHelper.test.ts` verifying `resolveMobileShellState` and `resolveNextStateAfterMobileBack` treat `discoverSubView: 'agentGroupChat'` as a secondary view with `showEffortSelectorOnMobile: true` that navigates back to `'hub'`.

- [x] **Step 2: Run Vitest on the updated test files to verify they fail**

Run: `npx vitest run tests/discoverAppsStorage.test.ts tests/mobileViewportHelper.test.ts`
Expected: FAIL

- [x] **Step 3: Update `discoverApps.ts`, `defaultConfig.json`, `discoverAppsStorage.ts`, `mobileViewportHelper.ts`, `en.ts`, and `zh.ts`**

1. In `ui/src/types/discoverApps.ts`, set `export type DiscoverToolId = 'playground' | 'agentGroupChat';`.
2. In `config/defaultConfig.json`, append the built-in `agentGroupChat` entry (`name: "多 Agent 圆桌群聊"`, `description: "多角色 Agent 实时接力讨论、自主点名交锋与圆桌总结"`, `icon: "Users"`, `color: "from-indigo-500 to-purple-600"`, `enabled: true`, `order: 1`) to `discoverApps`.
3. In `ui/src/utils/discoverAppsStorage.ts`, define `export const BUILTIN_DISCOVER_IDS = ['playground', 'agentGroupChat'] as const;` and update `DEFAULT_BUILTIN_APPS` and `sanitizeDiscoverAppsList` to allow all IDs in `BUILTIN_DISCOVER_IDS`.
4. In `ui/src/utils/mobileViewportHelper.ts`, add `'agentGroupChat'` to `MobileDiscoverSubView`, `MobileSecondaryViewType`, and `resolveMobileShellState`.
5. In `ui/src/i18n/locales/en.ts` and `ui/src/i18n/locales/zh.ts`, add `discover.agentGroupChatTitle`, `discover.agentGroupChatDesc`, and the `groupChat` dictionary section.

- [x] **Step 4: Run Vitest to verify tests pass**

Run: `npx vitest run tests/discoverAppsStorage.test.ts tests/mobileViewportHelper.test.ts`
Expected: PASS

---

### Task 3: Build `AgentGroupChatView.tsx` & Wire into `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, and `App.tsx`

**Files:**
- Create: `ui/src/components/AgentGroupChatView.tsx`
- Modify: `ui/src/components/DiscoverHubView.tsx`
- Modify: `ui/src/components/DiscoverConfigModal.tsx`
- Modify: `ui/src/App.tsx`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `ui/src/utils/agentGroupChatHelper.ts`, `MarkdownContent`, `ThinkingBlock`, `CustomSelect`
- Produces:
  - `AgentGroupChatView: React.FC<{ adminKey: string }>` in `ui/src/components/AgentGroupChatView.tsx`
  - Built-in card icon (`Users`), localized title, and description in `DiscoverHubView.tsx` and `DiscoverConfigModal.tsx`
  - Lazy-loaded `<AgentGroupChatView key={refreshTrigger} adminKey={adminKey} />` when `activeTab === 'discover' && discoverSubView === 'agentGroupChat'` in `ui/src/App.tsx`

- [x] **Step 1: Add component integration & source-contract tests in `tests/agentGroupChat.test.ts`**

Add tests in `tests/agentGroupChat.test.ts` verifying that `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, and `App.tsx` wire `'agentGroupChat'` (rendering `Users` icon, `discover.agentGroupChatTitle`, and `<AgentGroupChatView`).

- [x] **Step 2: Run Vitest to see the new integration tests fail**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL

- [x] **Step 3: Implement `ui/src/components/AgentGroupChatView.tsx` and update `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, and `App.tsx`**

Implement `ui/src/components/AgentGroupChatView.tsx` with:
- Left collapsible drawer: session list, search, rename/delete session, and one-click "New Roundtable from Preset Template" selector (`tech_review`, `brainstorm`, `debate`).
- Center stage:
  - Header bar showing session title, active member avatar stack, live relay indicator (`🎙️ {agent} 正在发言 · 队列剩余 {n} 人`), and drawer toggles.
  - Scrollable message canvas rendering user messages (right-aligned) and agent messages (left-aligned with gradient avatar, name, role badge, model tag, collapsible `ThinkingBlock`, `MarkdownContent`, `[🎯 邀请 @xxx 发言]` / `[✅ 达成共识]` badges, token/latency metadata, and retry/delete actions).
  - Bottom control bar: quick actions (`🔄 再讨论一轮`, `📝 总结圆桌纪要`, click-to-speak member pills), `@` quick-mention pills, and message input with `Enter` to send / `⏹ 停止讨论` button connected to `AbortController`.
- Right collapsible drawer:
  - Shared roundtable topic/context (`session.topic`) textarea and `maxAutoRounds` (1–4) selector.
  - Member roster list with enable/disable toggle, move up/down ordering, edit member modal/form (name, roleTitle, avatarColor gradient picker, Gemini model selector + custom model input, Thinking toggle, temperature slider, systemPrompt textarea), and "Add Agent" button.
- Update `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, and `App.tsx` to support `'agentGroupChat'`.

- [x] **Step 4: Run full verification pipeline (`npm run check` and `npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected: All tests pass, zero TypeScript errors, Prettier check clean, UI bundle builds cleanly.
