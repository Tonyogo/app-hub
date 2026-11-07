# Stock Analysis Multi-Agent Team Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "股票与投资深度研报团" (`stock_analysis`) preset team template to the Multi-Agent Group Chat feature, featuring four specialized personas (Macro Strategist, Fundamental Analyst, Technical/Quant Trader, and Risk/Bear Case Specialist) with tailored prompts, models, and UI icons.

**Architecture:** Extend `PRESET_GROUP_TEMPLATES` in `ui/src/utils/agentGroupChatHelper.ts` with the `stock_analysis` definition and member roster. Update `ui/src/components/AgentGroupChatView.tsx` to import and render the `TrendingUp` icon for the new template. Update test suites in `tests/agentGroupChat.test.ts` to assert the 4 preset templates and verify the integrity of the stock analysis team members and session creation.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide Icons (`TrendingUp`), Vitest.

**Spec:** In-chat approved design for the Stock Analysis Multi-Agent Team.

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new code; all template member configurations must strictly conform to `GroupChatPresetTemplate` and `GroupAgentMember`.
- **Existing Templates Preserved**: `tech_review`, `brainstorm`, and `debate` templates must remain completely unmodified.
- **Thinking Configuration**: Strategist and Fundamental analyst roles use `gemini-pro-latest` with `thinkingEnabled: true` for deep chain-of-thought financial deduction, while Technical and Risk roles use `gemini-flash-latest`.

## Review Focus

1. **Preset Template Definition**: `PRESET_GROUP_TEMPLATES` contains 4 templates including `stock_analysis` with all 4 distinct members enabled.
2. **Session Creation**: `createGroupChatSessionFromTemplate('stock_analysis')` properly initializes title, topic, maxAutoRounds, and 4 cloned members.
3. **Template Launcher Icon**: `AgentGroupChatView.tsx` renders the `TrendingUp` icon when `tmpl.id === 'stock_analysis'`.
4. **Member Role Complementarity**: All 4 members have distinct IDs (`macro`, `fundamental`, `technical`, `risk`), valid avatar gradients from `AVATAR_GRADIENT_OPTIONS`, and role-specific system prompts.

---

### Task 1: Add `stock_analysis` Preset Template and Wire UI Launcher

**Files:**
- Modify: `ui/src/utils/agentGroupChatHelper.ts:210-265`
- Modify: `ui/src/components/AgentGroupChatView.tsx:20-30,795-810`
- Modify: `tests/agentGroupChat.test.ts:23-55`

**Interfaces:**
- Produces:
  - `stock_analysis` entry in `PRESET_GROUP_TEMPLATES` in `ui/src/utils/agentGroupChatHelper.ts`
- Consumes:
  - `GroupChatPresetTemplate`, `GroupAgentMember`, `AVATAR_GRADIENT_OPTIONS` from `ui/src/utils/agentGroupChatHelper.ts`

- [x] **Step 1: Update test assertions in `tests/agentGroupChat.test.ts`**

1. In `tests/agentGroupChat.test.ts`, update the `Preset Templates & Session Factory` tests to expect 4 templates including `stock_analysis`:
```typescript
    it('defines the 4 core preset templates and avatar gradients', () => {
      expect(PRESET_GROUP_TEMPLATES).toHaveLength(4);
      const templateIds = PRESET_GROUP_TEMPLATES.map((t) => t.id);
      expect(templateIds).toEqual(['tech_review', 'brainstorm', 'debate', 'stock_analysis']);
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
    });

    it('creates a fresh session with stock_analysis template', () => {
      const session = createGroupChatSessionFromTemplate('stock_analysis');
      expect(session.templateId).toBe('stock_analysis');
      expect(session.title).toBe('股票与投资深度研报团');
      expect(session.topic).toContain('剖析标的资产');
      expect(session.members).toHaveLength(4);
    });
```
2. Also add a source check in `describe('UI Component Integration & Source Contracts', ...)` verifying `AgentGroupChatView.tsx` renders `TrendingUp`:
```typescript
    it('AgentGroupChatView imports and renders TrendingUp for stock_analysis template', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('TrendingUp');
      expect(viewRaw).toContain("tmpl.id === 'stock_analysis' && <TrendingUp");
    });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/agentGroupChat.test.ts`
Expected: FAIL (`expected 3 to have length 4`).

- [x] **Step 3: Add `stock_analysis` template to `ui/src/utils/agentGroupChatHelper.ts`**

In `ui/src/utils/agentGroupChatHelper.ts`, append the `stock_analysis` template to `PRESET_GROUP_TEMPLATES`:
```typescript
  {
    id: 'stock_analysis',
    name: '股票与投资深度研报团',
    description:
      '宏观策略师、财务基本面分析师、量化技术交易员与做空风控专家联袂推演标的多空博弈。',
    icon: 'TrendingUp',
    defaultTopic:
      '全面剖析标的资产（如 NVDA、TSLA 或贵州茅台）的投资价值：从宏观流动性、财务报表基本面、技术面走势与潜在下行风险进行多空全面推演。',
    members: [
      {
        id: 'macro',
        name: '宏观与行业策略师',
        roleTitle: '宏观流动性与周期格局',
        avatarColor: 'from-blue-500 to-indigo-600',
        systemPrompt:
          '你是宏观与行业策略师。自上而下分析宏观经济指标、货币与财政政策周期、大盘流动性、产业景气度拐点及上下游供应链竞合关系。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.7,
        enabled: true,
      },
      {
        id: 'fundamental',
        name: '基本面与财务分析师',
        roleTitle: '深度财报与价值估值',
        avatarColor: 'from-emerald-500 to-teal-600',
        systemPrompt:
          '你是基本面与财务分析师。严格基于公司财务报表剖析营收质量、毛利率与 ROE、自由现金流健康度、商业模式护城河、估值乘数（PE/PB/DCF）及财报造假暴雷隐患。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.6,
        enabled: true,
      },
      {
        id: 'technical',
        name: '技术面与量化交易员',
        roleTitle: '量价时空与趋势拐点',
        avatarColor: 'from-amber-500 to-orange-600',
        systemPrompt:
          '你是技术面与量化交易员。深入剖析 K 线形态结构、均线多空排列、关键支撑位与阻力位、量价背离与成交量异动，明确短中线交易节奏与最佳买卖盈亏比。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'risk',
        name: '风控与做空博弈专家',
        roleTitle: '黑天鹅压力测试与下行止损',
        avatarColor: 'from-rose-500 to-pink-600',
        systemPrompt:
          '你是风控与做空博弈专家。坚决唱反调并站在空头视角审视标的，无情挑剔多头逻辑盲区，推演黑天鹅极端行情、行业降价恶性内卷、监管利空及严格下行止损线。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
    ],
  },
```

- [x] **Step 4: Update `ui/src/components/AgentGroupChatView.tsx` with `TrendingUp` icon**

1. Import `TrendingUp` from `'lucide-react'` in `ui/src/components/AgentGroupChatView.tsx`.
2. In the template launcher button block (`PRESET_GROUP_TEMPLATES.map((tmpl) => ...)`), add the icon branch:
```tsx
  {tmpl.id === 'tech_review' && <Layers className="w-3.5 h-3.5" />}
  {tmpl.id === 'brainstorm' && <Lightbulb className="w-3.5 h-3.5" />}
  {tmpl.id === 'debate' && <Swords className="w-3.5 h-3.5" />}
  {tmpl.id === 'stock_analysis' && <TrendingUp className="w-3.5 h-3.5" />}
```

- [x] **Step 5: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all tests pass including updated agentGroupChat tests, typecheck succeeds, build succeeds).

- [x] **Step 6: Commit**

```bash
git add ui/src/utils/agentGroupChatHelper.ts ui/src/components/AgentGroupChatView.tsx tests/agentGroupChat.test.ts
git commit -m "feat(ui): add stock analysis team template to multi-agent group chat"
```
