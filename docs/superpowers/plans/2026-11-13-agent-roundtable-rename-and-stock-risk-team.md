# Agent Roundtable Rename & Stock Risk Mining Team (with Web Search Grounding) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename "多 Agent 圆桌群聊" ("Multi-Agent Roundtable") to "Agent 圆桌" ("Agent Roundtable"), add per-member real-time Google Search web grounding (`searchEnabled` + `groundingMetadata` sources display) to Agent Roundtable, and introduce the "股票风险挖掘与排雷团" (`stock_risk`) preset template with 4 risk-mining specialists.

**Architecture:** Update `config/defaultConfig.json`, locale files (`zh.ts`, `en.ts`), and UI fallback labels to "Agent 圆桌" / "Agent Roundtable". Extend `GroupAgentMember` with `searchEnabled?: boolean` and `GroupChatMessage` with `searchEnabled?: boolean` and `groundingMetadata?: GroundingMetadata` in `ui/src/utils/agentGroupChatHelper.ts`. In `buildGeminiGroupChatRequest`, inject `tools: [{ googleSearch: {} }]` and a real-time search cross-verification instruction when `currentAgent.searchEnabled` is `true`. Add the `stock_risk` preset template (`ShieldAlert` icon) to `PRESET_GROUP_TEMPLATES` with all 4 members defaulting to `searchEnabled: true`. In `AgentGroupChatView.tsx`, capture `delta.groundingMetadata` during SSE streaming, render collapsible search sources on agent messages, and add a "Google 联网搜索 (Web Search)" toggle in the member modal.

**Tech Stack:** TypeScript 5.6, React 18, Lucide React (`ShieldAlert`, `Globe`, `ExternalLink`), Tailwind CSS, Vitest.

**Spec:** Approved in-chat design (`1-A` Agent 圆桌 rename + `2-2` Stock Risk Mining preset template with real-time web search grounding).

## Global Constraints

- Never introduce `any` in any new or modified code.
- All 6 preset templates in `PRESET_GROUP_TEMPLATES` (`tech_review`, `brainstorm`, `debate`, `stock_analysis`, `stock_risk`, `legal_counsel`) must remain valid and selectable.
- When `currentAgent.searchEnabled` is `false` or `undefined`, `buildGeminiGroupChatRequest` must NOT include a `tools` property on `body`.
- When `currentAgent.searchEnabled` is `true`, `buildGeminiGroupChatRequest` must set `body.tools = [{ googleSearch: {} }]` and append a web search verification instruction to `systemInstruction`.

## Review Focus

1. **Consistent title rename across all UI entrypoints and tests**: Every occurrence of `'多 Agent 圆桌群聊'` / `'Multi-Agent Roundtable'` in `config/defaultConfig.json`, `zh.ts`, `en.ts`, `App.tsx`, `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, `AgentGroupChatView.tsx`, `tests/agentGroupChat.test.ts`, and `tests/discoverAppsStorage.test.ts` must be updated to `'Agent 圆桌'` / `'Agent Roundtable'`.
2. **Storage persistence of `searchEnabled` and `groundingMetadata`**: `loadGroupChatSessionsFromStorage` must preserve `searchEnabled: Boolean(m.searchEnabled)` when restoring members from `localStorage`.
3. **SSE streaming `groundingMetadata` capture in `AgentGroupChatView.tsx`**: During `executeSpeakerQueue`, `delta.groundingMetadata` from `extractSseDataDelta(trimmed, 'gemini')` must be tracked in `latestGroundingMetadata` and persisted onto the finalized `GroupChatMessage`.
4. **Member modal toggle & badge display**: The Member Edit/Add Modal must allow toggling `searchEnabled` (`Boolean(memberFormData.searchEnabled)`), and the member roster card in the Right Drawer must display a `<Globe>` indicator when `m.searchEnabled` is `true`.

---

## File Structure

- **Modify:**
  - `config/defaultConfig.json` — rename `agentGroupChat` builtin discover app from `"多 Agent 圆桌群聊"` to `"Agent 圆桌"`.
  - `ui/src/i18n/locales/zh.ts` — update `discover.agentGroupChatTitle` and `groupChat.title` to `'Agent 圆桌'`, and add `groupChat.searchEnabled`, `groupChat.searchEnabledDesc`, and `groupChat.webSearchBadge`.
  - `ui/src/i18n/locales/en.ts` — update `discover.agentGroupChatTitle` and `groupChat.title` to `'Agent Roundtable'`, and add `groupChat.searchEnabled`, `groupChat.searchEnabledDesc`, and `groupChat.webSearchBadge`.
  - `ui/src/App.tsx` — update fallback strings `'多 Agent 圆桌群聊'` to `'Agent 圆桌'`.
  - `ui/src/components/DiscoverHubView.tsx` — update fallback string `'多 Agent 圆桌群聊'` to `'Agent 圆桌'`.
  - `ui/src/components/DiscoverConfigModal.tsx` — update fallback string `'多 Agent 圆桌群聊'` to `'Agent 圆桌'`.
  - `ui/src/utils/agentGroupChatHelper.ts` — add `searchEnabled` and `groundingMetadata` fields, add `stock_risk` (`股票风险挖掘与排雷团`) preset template, and inject `tools: [{ googleSearch: {} }]` in `buildGeminiGroupChatRequest` when `currentAgent.searchEnabled` is `true`.
  - `ui/src/components/AgentGroupChatView.tsx` — update fallback title to `'Agent 圆桌'`, render `ShieldAlert` icon for `stock_risk`, capture and display `groundingMetadata` search sources on agent messages, show `Globe` indicator on search-enabled members, and add `searchEnabled` checkbox in the member modal.
- **Test:**
  - `tests/discoverAppsStorage.test.ts` — update expected builtin app name to `'Agent 圆桌'`.
  - `tests/agentGroupChat.test.ts` — update preset count (6 templates including `stock_risk`), test `stock_risk` template & `searchEnabled` request building (`tools: [{ googleSearch: {} }]`), and update UI source contract assertions for `'Agent 圆桌'` and `ShieldAlert`.

---

### Task 1: Rename to `Agent 圆桌` & Add `stock_risk` Template + `searchEnabled` Request Builder

**Files:**
- Modify: `config/defaultConfig.json`
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `ui/src/App.tsx`
- Modify: `ui/src/components/DiscoverHubView.tsx`
- Modify: `ui/src/components/DiscoverConfigModal.tsx`
- Modify: `ui/src/utils/agentGroupChatHelper.ts`
- Test: `tests/discoverAppsStorage.test.ts`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `GroundingMetadata` from `ui/src/utils/playgroundChatHelper.ts`
- Produces:
  - `GroupAgentMember` with `searchEnabled?: boolean`
  - `GroupChatMessage` with `searchEnabled?: boolean` and `groundingMetadata?: GroundingMetadata`
  - `GeminiGroupChatRequestSpec['body']` with `tools?: Array<{ googleSearch: Record<string, never> }>`
  - `PRESET_GROUP_TEMPLATES` containing `stock_risk` (`股票风险挖掘与排雷团`, icon `'ShieldAlert'`, 4 members with `searchEnabled: true`)

- [x] **Step 1: Update tests in `tests/discoverAppsStorage.test.ts` and `tests/agentGroupChat.test.ts`**

1. In `tests/discoverAppsStorage.test.ts`:
   - Change line 104 from `name: '多 Agent 圆桌群聊'` to `name: 'Agent 圆桌'`.
2. In `tests/agentGroupChat.test.ts`:
   - Update `'defines the 5 core preset templates and avatar gradients'` to `'defines the 6 core preset templates (including stock_risk) and avatar gradients'`:
     - Assert `expect(PRESET_GROUP_TEMPLATES).toHaveLength(6)`.
     - Assert `templateIds` equals `['tech_review', 'brainstorm', 'debate', 'stock_analysis', 'stock_risk', 'legal_counsel']`.
     - Assert `stock_risk` has `name: '股票风险挖掘与排雷团'`, `icon: 'ShieldAlert'`, 4 members (`['forensic_accountant', 'short_seller', 'debt_risk_officer', 'compliance_intel']`), and `expect(stockRisk.members.every((m) => m.searchEnabled === true)).toBe(true)`.
   - Add a test in `describe('buildGeminiGroupChatRequest ...')`:
     - Verify that when `currentAgent.searchEnabled` is `true`, `reqSpec.body.tools` equals `[{ googleSearch: {} }]` and `reqSpec.body.systemInstruction?.parts[0].text` contains `'实时联网搜索'`; when `currentAgent.searchEnabled` is `false` or `undefined`, `reqSpec.body.tools` is `undefined`.
   - Update `'DiscoverHubView renders Users icon and localized agentGroupChat title/description'` and `'DiscoverConfigModal renders Users icon and localized agentGroupChat labels'` to expect `"t('discover.agentGroupChatTitle', 'Agent 圆桌')"`.

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discoverAppsStorage.test.ts tests/agentGroupChat.test.ts`
Expected: FAIL on template length and title assertions.

- [x] **Step 3: Implement rename and `stock_risk` + `searchEnabled` in `agentGroupChatHelper.ts` and config/locale files**

1. In `config/defaultConfig.json`: change `"name": "多 Agent 圆桌群聊"` to `"name": "Agent 圆桌"`.
2. In `ui/src/i18n/locales/zh.ts`:
   - Change `agentGroupChatTitle: '多 Agent 圆桌群聊'` to `agentGroupChatTitle: 'Agent 圆桌'`.
   - Change `groupChat.title: '多 Agent 圆桌群聊'` to `title: 'Agent 圆桌'`.
   - Add to `groupChat`:
     ```ts
     searchEnabled: 'Google 联网搜索 (Web Search)',
     searchEnabledDesc: '开启后发言时自动调用 Google 搜索检索最新财报、公告与实时新闻舆情',
     webSearchBadge: '联网搜索',
     ```
3. In `ui/src/i18n/locales/en.ts`:
   - Change `agentGroupChatTitle: 'Multi-Agent Roundtable'` to `agentGroupChatTitle: 'Agent Roundtable'`.
   - Change `groupChat.title: 'Multi-Agent Roundtable'` to `title: 'Agent Roundtable'`.
   - Add to `groupChat`:
     ```ts
     searchEnabled: 'Google Web Search Grounding',
     searchEnabledDesc: 'Automatically invoke Google Search during turns for live filings, news, and market intelligence',
     webSearchBadge: 'Web Search',
     ```
4. In `ui/src/App.tsx`, `ui/src/components/DiscoverHubView.tsx`, and `ui/src/components/DiscoverConfigModal.tsx`:
   - Replace `'多 Agent 圆桌群聊'` with `'Agent 圆桌'`.
5. In `ui/src/utils/agentGroupChatHelper.ts`:
   - Import `type { GroundingMetadata } from './playgroundChatHelper';`.
   - Add `searchEnabled?: boolean;` to `GroupAgentMember`.
   - Add `searchEnabled?: boolean;` and `groundingMetadata?: GroundingMetadata;` to `GroupChatMessage`.
   - Add `tools?: Array<{ googleSearch: Record<string, never> }>;` to `GeminiGroupChatRequestSpec['body']`.
   - Add the `stock_risk` template to `PRESET_GROUP_TEMPLATES` right after `stock_analysis`:
     ```ts
     {
       id: 'stock_risk',
       name: '股票风险挖掘与排雷团',
       description:
         '财务取证侦探、做空机构调查员、债务与质押风控官、合规与舆情情报员四维联动，结合实时联网搜索深挖标的财务造假、爆仓链条与黑天鹅隐患。',
       icon: 'ShieldAlert',
       defaultTopic:
         '深度挖掘并排查目标股票（请直接发送股票代码或公司名称）的潜在暴雷风险：结合实时联网检索最新财报公告、监管问询函、大股东质押减持与负面舆情，全方位拆解财务粉饰、现金流断裂、治理缺陷与做空逻辑。',
       members: [
         {
           id: 'forensic_accountant',
           name: '财务取证侦探',
           roleTitle: '财报排雷与造假识别',
           avatarColor: 'from-rose-500 to-red-600',
           systemPrompt:
             '你是财务取证侦探。专门利用实时联网搜索最新财报数据与审计意见，深挖存贷双高、应收账款与存货异常飙升、毛利率背离同行、经营现金流长期低于净利润、研发费用资本化粉饰、关联方非公允交易及商誉减值黑洞，用具体财务指标揭露造假与粉饰迹象。',
           model: 'gemini-pro-latest',
           thinkingEnabled: true,
           searchEnabled: true,
           temperature: 0.6,
           enabled: true,
         },
         {
           id: 'short_seller',
           name: '做空机构调查员',
           roleTitle: '商业证伪与空头狙击',
           avatarColor: 'from-amber-500 to-orange-600',
           systemPrompt:
             '你是做空机构调查员（浑水/香橼风格）。站在坚定的空头视角，通过实时联网检索行业竞争实况、上下游供需与竞品动态，无情拆解公司增长故事泡沫、大客户集中度依赖、伪技术护城河、产能过剩内卷与估值回归下行空间。',
           model: 'gemini-pro-latest',
           thinkingEnabled: true,
           searchEnabled: true,
           temperature: 0.7,
           enabled: true,
         },
         {
           id: 'debt_risk_officer',
           name: '债务与质押风控官',
           roleTitle: '流动性危机与爆仓链条',
           avatarColor: 'from-violet-500 to-purple-600',
           systemPrompt:
             '你是债务与质押风控官。重点通过联网搜索排查公司短债长投、有息负债率、受限货币资金占比、对外违规担保、控股股东高比例股权质押平仓风险、实控人及高管密集减持套现、可转债或债券违约兑付隐患，推演资金链断裂传导路径。',
           model: 'gemini-flash-latest',
           thinkingEnabled: false,
           searchEnabled: true,
           temperature: 0.6,
           enabled: true,
         },
         {
           id: 'compliance_intel',
           name: '合规与舆情情报员',
           roleTitle: '监管问询与黑天鹅雷达',
           avatarColor: 'from-cyan-500 to-blue-600',
           systemPrompt:
             '你是合规与舆情情报员。负责实时联网检索交易所问询函/监管工作函、证监会立案调查、重大未决诉讼仲裁、审计机构或核心高管异常辞职、环保安全处罚、地缘制裁及最新负面舆情，最后汇总各方发现给出综合风险等级（高危/中危/低危）与核心避雷清单。',
           model: 'gemini-flash-latest',
           thinkingEnabled: false,
           searchEnabled: true,
           temperature: 0.7,
           enabled: true,
         },
       ],
     },
     ```
   - In `buildGeminiGroupChatRequest`:
     - Include `currentAgent.searchEnabled ? '【实时联网求证要求】：你已开启 Google 实时联网搜索能力，请主动检索最新财报数据、监管公告、新闻动态与市场舆情进行交叉验证，确保论据真实可查。' : ''` in `systemText`.
     - When `currentAgent.searchEnabled` is `true`, add `tools: [{ googleSearch: {} }]` to `body`.
   - In `loadGroupChatSessionsFromStorage`:
     - Change default title fallback `'圆桌群聊'` to `'Agent 圆桌'`.
     - Add `searchEnabled: Boolean(m.searchEnabled),` to each restored member.

- [x] **Step 4: Commit Task 1 after Task 2 updates `AgentGroupChatView.tsx`**

---

### Task 2: Wire `ShieldAlert` Icon, Web Search Toggle, and Grounding Sources in `AgentGroupChatView.tsx`

**Files:**
- Modify: `ui/src/components/AgentGroupChatView.tsx`
- Test: `tests/agentGroupChat.test.ts`

**Interfaces:**
- Consumes: `GroupAgentMember`, `GroupChatMessage`, `PRESET_GROUP_TEMPLATES` from `ui/src/utils/agentGroupChatHelper.ts`; `extractSseDataDelta`, `GroundingMetadata` from `ui/src/utils/playgroundChatHelper.ts`
- Produces: Updated `AgentGroupChatView.tsx` supporting `stock_risk` (`ShieldAlert` icon), per-member `searchEnabled` toggle, `Globe` badge, and collapsible `GroundingSourcesBlock` on agent messages.

- [x] **Step 1: Add UI contract test in `tests/agentGroupChat.test.ts`**

In `tests/agentGroupChat.test.ts`, add a test verifying that `AgentGroupChatView.tsx`:
- Imports and renders `ShieldAlert` for `tmpl.id === 'stock_risk'`.
- Captures `delta.groundingMetadata` during SSE streaming and renders grounding sources and the `memberFormData.searchEnabled` toggle in the member modal.

- [x] **Step 2: Update `ui/src/components/AgentGroupChatView.tsx`**

1. Import `ShieldAlert`, `Globe`, `ExternalLink` from `'lucide-react'` and `type { GroundingMetadata }` from `'../utils/playgroundChatHelper'`.
2. Update `'多 Agent 圆桌群聊'` fallback strings in `AgentGroupChatView.tsx` to `'Agent 圆桌'`.
3. Add a collapsible `GroupChatGroundingSources` helper component in `AgentGroupChatView.tsx` (matching `PlaygroundView`'s `GroundingSourcesBlock`) that displays `metadata.webSearchQueries` chips and `metadata.groundingChunks` external links when present.
4. In `executeSpeakerQueue`:
   - Set `searchEnabled: Boolean(currentAgent.searchEnabled)` on `initialTurn`.
   - Track `let latestGroundingMetadata: GroundingMetadata | undefined;`.
   - Inside the SSE line loop and remaining buffer flush, if `delta.groundingMetadata` is present, set `latestGroundingMetadata = delta.groundingMetadata;` and `updated = true;`.
   - Include `groundingMetadata: latestGroundingMetadata` when updating the message turn during streaming and upon finalization.
5. In the Left Drawer template list:
   - Add `{tmpl.id === 'stock_risk' && <ShieldAlert className="w-3.5 h-3.5" />}`.
6. In the Center Stage Agent message card:
   - Show a badge when `msg.searchEnabled || msg.groundingMetadata`:
     ```tsx
     {(msg.searchEnabled || msg.groundingMetadata) && (
       <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.2 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20 font-medium">
         <Globe className="w-2.5 h-2.5" />
         <span>{t('groupChat.webSearchBadge', '联网搜索')}</span>
       </span>
     )}
     ```
   - Below `<MarkdownContent content={msg.content} />`, render `{msg.groundingMetadata && <GroupChatGroundingSources metadata={msg.groundingMetadata} />}`.
7. In the Right Drawer member roster card:
   - Next to `{m.thinkingEnabled && <Sparkles ... />}`, render `{m.searchEnabled && <Globe className="w-3 h-3 text-blue-400 shrink-0" />}`.
8. In `handleOpenAddMember` and `handleSaveMember`:
   - Default `searchEnabled: false` in `handleOpenAddMember` and persist `searchEnabled: Boolean(memberFormData.searchEnabled)` in `handleSaveMember`.
9. In the Member Edit/Add Modal (right below the `thinkingEnabled` checkbox row):
   - Add the `searchEnabled` checkbox row:
     ```tsx
     <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)]">
       <div>
         <div className="font-medium text-[var(--text-primary)]">
           {t('groupChat.searchEnabled', 'Google 联网搜索 (Web Search)')}
         </div>
         <div className="text-[10px] text-[var(--text-muted)]">
           {t(
             'groupChat.searchEnabledDesc',
             '开启后发言时自动调用 Google 搜索检索最新财报、公告与实时新闻舆情'
           )}
         </div>
       </div>
       <input
         type="checkbox"
         checked={Boolean(memberFormData.searchEnabled)}
         onChange={(e) =>
           setMemberFormData({
             ...memberFormData,
             searchEnabled: e.target.checked,
           })
         }
         className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
       />
     </div>
     ```

- [x] **Step 3: Format and run full verification pipeline**

Run: `npm run format && npm run check`
Expected: `typecheck` (both worker and UI) passes with 0 errors, `format:check` passes, and all 27 test suites pass.

- [x] **Step 4: Commit**

```bash
git add config/defaultConfig.json ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts ui/src/App.tsx ui/src/components/DiscoverHubView.tsx ui/src/components/DiscoverConfigModal.tsx ui/src/utils/agentGroupChatHelper.ts ui/src/components/AgentGroupChatView.tsx tests/discoverAppsStorage.test.ts tests/agentGroupChat.test.ts
git commit -m "feat(group-chat): rename to Agent Roundtable, add stock_risk template and member web search grounding"
```
