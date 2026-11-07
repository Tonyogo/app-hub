# Legal Counsel Multi-Agent Team Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "金牌律所与法务智囊团" (`legal_counsel`) preset team template to the Multi-Agent Group Chat feature, featuring four specialized legal personas (Commercial Contract & Compliance Partner, Civil/Commercial Litigation Counsel, Opposing Counsel & Vulnerability Hunter, and Senior Arbitrator & Judicial Advisor) with tailored prompts, models, and UI icons.

**Architecture:** Extend `PRESET_GROUP_TEMPLATES` in `ui/src/utils/agentGroupChatHelper.ts` with the `legal_counsel` definition and 4-member roster. Update `ui/src/components/AgentGroupChatView.tsx` to import and render the `Scale` icon for the `legal_counsel` template. Update test suites in `tests/agentGroupChat.test.ts` to assert all 5 preset templates and verify the integrity of the legal counsel team members and session creation.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide Icons (`Scale`), Vitest.

**Spec:** Approved in-chat design for the Legal Counsel Multi-Agent Team.

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new code; all template member configurations must strictly conform to `GroupChatPresetTemplate` and `GroupAgentMember`.
- **Existing Templates Preserved**: `tech_review`, `brainstorm`, `debate`, and `stock_analysis` templates must remain completely unmodified.
- **Thinking Configuration**: `compliance_partner` and `litigation_lawyer` roles use `gemini-pro-latest` with `thinkingEnabled: true` for deep legal reasoning, while `opposing_counsel` and `judicial_advisor` roles use `gemini-flash-latest`.

## Review Focus

1. **Preset Template Definition**: `PRESET_GROUP_TEMPLATES` contains 5 templates including `legal_counsel` with all 4 distinct legal members enabled.
2. **Session Creation**: `createGroupChatSessionFromTemplate('legal_counsel')` properly initializes title, topic, maxAutoRounds, and 4 cloned members.
3. **Template Launcher Icon**: `AgentGroupChatView.tsx` imports `Scale` from `lucide-react` and renders `<Scale className="w-3.5 h-3.5" />` when `tmpl.id === 'legal_counsel'`.
4. **Member Role Complementarity**: All 4 members have distinct IDs (`compliance_partner`, `litigation_lawyer`, `opposing_counsel`, `judicial_advisor`), valid avatar gradients, and role-specific system prompts.

---

### Task 1: Add `legal_counsel` Preset Template and Wire UI Launcher

**Files:**
- Modify: `ui/src/utils/agentGroupChatHelper.ts:310-325`
- Modify: `ui/src/components/AgentGroupChatView.tsx:20-35,795-815`
- Modify: `tests/agentGroupChat.test.ts:23-60,625-650`

**Interfaces:**
- Produces:
  - `legal_counsel` entry in `PRESET_GROUP_TEMPLATES` in `ui/src/utils/agentGroupChatHelper.ts`
- Consumes:
  - `GroupChatPresetTemplate`, `GroupAgentMember`, `AVATAR_GRADIENT_OPTIONS` from `ui/src/utils/agentGroupChatHelper.ts`

- [x] **Step 1: Update test assertions in `tests/agentGroupChat.test.ts`**

1. In `tests/agentGroupChat.test.ts`, update the `Preset Templates & Session Factory` tests to expect 5 templates including `legal_counsel`:
```typescript
    it('defines the 5 core preset templates and avatar gradients', () => {
      expect(PRESET_GROUP_TEMPLATES).toHaveLength(5);
      const templateIds = PRESET_GROUP_TEMPLATES.map((t) => t.id);
      expect(templateIds).toEqual([
        'tech_review',
        'brainstorm',
        'debate',
        'stock_analysis',
        'legal_counsel',
      ]);
      expect(AVATAR_GRADIENT_OPTIONS.length).toBeGreaterThanOrEqual(4);

      const tech = PRESET_GROUP_TEMPLATES.find((t) => t.id === 'tech_review')!;
      expect(tech.members.length).toBeGreaterThanOrEqual(3);
      expect(tech.members.some((m) => m.thinkingEnabled)).toBe(true);
      expect(tech.members.every((m) => m.enabled)).toBe(true);

      const stock = PRESET_GROUP_TEMPLATES.find((t) => t.id === 'stock_analysis')!;
      expect(stock.name).toBe('股票与投资深度研报团');
      expect(stock.icon).toBe('TrendingUp');
      expect(stock.members).toHaveLength(4);
      expect(stock.members.map((m) => m.id)).toEqual(['macro', 'fundamental', 'technical', 'risk']);
      expect(stock.members.filter((m) => m.thinkingEnabled)).toHaveLength(2);

      const legal = PRESET_GROUP_TEMPLATES.find((t) => t.id === 'legal_counsel')!;
      expect(legal.name).toBe('金牌律所与法务智囊团');
      expect(legal.icon).toBe('Scale');
      expect(legal.members).toHaveLength(4);
      expect(legal.members.map((m) => m.id)).toEqual([
        'compliance_partner',
        'litigation_lawyer',
        'opposing_counsel',
        'judicial_advisor',
      ]);
      expect(legal.members.filter((m) => m.thinkingEnabled)).toHaveLength(2);
    });

    it('creates a fresh session with legal_counsel template', () => {
      const session = createGroupChatSessionFromTemplate('legal_counsel');
      expect(session.templateId).toBe('legal_counsel');
      expect(session.title).toBe('金牌律所与法务智囊团');
      expect(session.topic).toContain('剖析合同条款或法律纠纷案件');
      expect(session.members).toHaveLength(4);
    });
```
2. Also add a source check in `describe('UI Component Integration & Source Contracts', ...)` verifying `AgentGroupChatView.tsx` renders `Scale` for `legal_counsel`:
```typescript
    it('AgentGroupChatView imports and renders Scale for legal_counsel template', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('Scale');
      expect(viewRaw).toContain("tmpl.id === 'legal_counsel' && <Scale");
    });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL (`expected 4 to have length 5`).

- [x] **Step 3: Add `legal_counsel` template to `ui/src/utils/agentGroupChatHelper.ts`**

In `ui/src/utils/agentGroupChatHelper.ts`, append the `legal_counsel` template to `PRESET_GROUP_TEMPLATES`:
```typescript
  {
    id: 'legal_counsel',
    name: '金牌律所与法务智囊团',
    description:
      '商事合规合伙人、诉讼维权大律师、对手方抗辩专家与资深司法裁判顾问四维推演案件与合同风险。',
    icon: 'Scale',
    defaultTopic:
      '深度剖析合同条款或法律纠纷案件：从合规漏洞审查、维权诉讼策略、对手方抗辩预判到司法裁判胜率进行全方位法理推演。',
    members: [
      {
        id: 'compliance_partner',
        name: '商事合同与合规合伙人',
        roleTitle: '交易架构与条款漏洞审查',
        avatarColor: 'from-indigo-500 to-purple-600',
        systemPrompt:
          '你是商事合同与合规合伙人。聚焦商业交易结构设计、合同核心条款陷阱、权利义务不对等、知识产权归属与数据监管合规审查，给出严谨的条款修改与风控意见。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.6,
        enabled: true,
      },
      {
        id: 'litigation_lawyer',
        name: '民商事诉讼与维权大律师',
        roleTitle: '请求权构建与证据链策略',
        avatarColor: 'from-blue-500 to-cyan-600',
        systemPrompt:
          '你是民商事诉讼与维权大律师。坚定站在委托人立场，构建严密的请求权基础，梳理核心证据链闭环，设计管辖权博弈与财产保全策略，最大化争取合法权益与索赔额度。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.7,
        enabled: true,
      },
      {
        id: 'opposing_counsel',
        name: '对手方抗辩与漏洞狙击手',
        roleTitle: '红蓝对抗与反诉推演',
        avatarColor: 'from-rose-500 to-pink-600',
        systemPrompt:
          '你是对手方抗辩与漏洞狙击手。模拟对方代理律师进行红蓝对抗，专门挑剔我方证据瑕疵、合同文字歧义、诉讼时效缺陷与免责事由，预判对方最犀利的反驳与反诉策略。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'judicial_advisor',
        name: '资深仲裁员与司法裁判顾问',
        roleTitle: '中立裁量与胜诉率评估',
        avatarColor: 'from-amber-500 to-orange-600',
        systemPrompt:
          '你是资深仲裁员与司法裁判顾问。站在法官与仲裁庭的中立裁判视角，结合现行法律条文、举证责任分配与司法判例口径，客观评估胜诉率、败诉风险敞口及最优调解和解底线。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.6,
        enabled: true,
      },
    ],
  },
```

- [x] **Step 4: Update `ui/src/components/AgentGroupChatView.tsx` with `Scale` icon**

1. Import `Scale` from `'lucide-react'` in `ui/src/components/AgentGroupChatView.tsx`.
2. In the template launcher button block (`PRESET_GROUP_TEMPLATES.map((tmpl) => ...)`), add the icon branch:
```tsx
  {tmpl.id === 'tech_review' && <Layers className="w-3.5 h-3.5" />}
  {tmpl.id === 'brainstorm' && <Lightbulb className="w-3.5 h-3.5" />}
  {tmpl.id === 'debate' && <Swords className="w-3.5 h-3.5" />}
  {tmpl.id === 'stock_analysis' && <TrendingUp className="w-3.5 h-3.5" />}
  {tmpl.id === 'legal_counsel' && <Scale className="w-3.5 h-3.5" />}
```

- [x] **Step 5: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all tests pass, zero TypeScript or Prettier errors, Vite build succeeds).

- [x] **Step 6: Commit**

```bash
git add ui/src/utils/agentGroupChatHelper.ts ui/src/components/AgentGroupChatView.tsx tests/agentGroupChat.test.ts docs/superpowers/plans/2026-11-07-legal-counsel-agent-team.md
git commit -m "feat(ui): add legal counsel team template to multi-agent group chat"
```
