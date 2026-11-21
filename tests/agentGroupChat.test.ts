import fs from 'fs';
import path from 'path';
import { describe, it, expect, vi } from 'vitest';
import {
  PRESET_GROUP_TEMPLATES,
  AVATAR_GRADIENT_OPTIONS,
  createGroupChatSessionFromTemplate,
  extractMentionedAgentIds,
  parseAgentControlDirectives,
  buildGeminiGroupChatRequest,
  createInitialSpeakerQueue,
  advanceSpeakerQueue,
  loadGroupChatSessionsFromStorage,
  saveGroupChatSessionsToStorage,
  upsertGroupChatSession,
  resolveSessionSynthesizer,
  resolveTurnPhase,
  type GroupAgentMember,
  type GroupChatMessage,
  type GroupChatSession,
  type SpeakerQueueState,
} from '../ui/src/utils/agentGroupChatHelper';

describe('agentGroupChatHelper', () => {
  describe('Preset Templates & Session Factory', () => {
    it('defines the 6 core preset templates (including stock_risk) and avatar gradients', () => {
      expect(PRESET_GROUP_TEMPLATES).toHaveLength(6);
      const templateIds = PRESET_GROUP_TEMPLATES.map((t) => t.id);
      expect(templateIds).toEqual([
        'tech_review',
        'brainstorm',
        'debate',
        'stock_analysis',
        'stock_risk',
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

      const stockRisk = PRESET_GROUP_TEMPLATES.find((t) => t.id === 'stock_risk')!;
      expect(stockRisk.name).toBe('股票风险挖掘与排雷团');
      expect(stockRisk.icon).toBe('ShieldAlert');
      expect(stockRisk.members).toHaveLength(4);
      expect(stockRisk.members.map((m) => m.id)).toEqual([
        'forensic_accountant',
        'short_seller',
        'debt_risk_officer',
        'compliance_intel',
      ]);
      expect(stockRisk.members.every((m) => m.searchEnabled === true)).toBe(true);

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

    it('creates a fresh session with stock_risk template', () => {
      const session = createGroupChatSessionFromTemplate('stock_risk');
      expect(session.templateId).toBe('stock_risk');
      expect(session.title).toBe('股票风险挖掘与排雷团');
      expect(session.topic).toContain('深度挖掘并排查目标股票');
      expect(session.members).toHaveLength(4);
      expect(session.members.every((m) => m.searchEnabled === true)).toBe(true);
    });

    it('creates a fresh session with legal_counsel template', () => {
      const session = createGroupChatSessionFromTemplate('legal_counsel');
      expect(session.templateId).toBe('legal_counsel');
      expect(session.title).toBe('金牌律所与法务智囊团');
      expect(session.topic).toContain('剖析合同条款或法律纠纷案件');
      expect(session.members).toHaveLength(4);
    });

    it('creates a fresh session with stock_analysis template', () => {
      const session = createGroupChatSessionFromTemplate('stock_analysis');
      expect(session.templateId).toBe('stock_analysis');
      expect(session.title).toBe('股票与投资深度研报团');
      expect(session.topic).toContain('剖析标的资产');
      expect(session.members).toHaveLength(4);
    });

    it('creates a fresh session with default preset and handles custom overrides', () => {
      const session = createGroupChatSessionFromTemplate();
      expect(session.id).toBeDefined();
      expect(session.templateId).toBe('tech_review');
      expect(session.messages).toEqual([]);
      expect(session.maxAutoRounds).toBe(1);
      expect(session.orchestrationMode).toBe('audit_synthesis');
      expect(session.synthesizerAgentId).toBe('arch');
      expect(session.members.length).toBeGreaterThanOrEqual(3);

      const customSession = createGroupChatSessionFromTemplate('debate', {
        title: '辩论专属场',
        topic: 'AI 能否产生真正的自我意识？',
      });
      expect(customSession.templateId).toBe('debate');
      expect(customSession.maxAutoRounds).toBe(2);
      expect(customSession.orchestrationMode).toBe('phased_debate');
      expect(customSession.synthesizerAgentId).toBe('judge');
      expect(customSession.title).toBe('辩论专属场');
      expect(customSession.topic).toBe('AI 能否产生真正的自我意识？');
    });

    it('defines orchestrationMode, defaultAutoRounds, and valid synthesizerAgentId on all 6 preset templates', () => {
      const expectedByTemplate: Record<
        string,
        {
          orchestrationMode: 'audit_synthesis' | 'phased_debate';
          defaultAutoRounds: number;
          synthesizerAgentId: string;
        }
      > = {
        stock_risk: {
          orchestrationMode: 'audit_synthesis',
          defaultAutoRounds: 1,
          synthesizerAgentId: 'compliance_intel',
        },
        stock_analysis: {
          orchestrationMode: 'audit_synthesis',
          defaultAutoRounds: 1,
          synthesizerAgentId: 'risk',
        },
        legal_counsel: {
          orchestrationMode: 'audit_synthesis',
          defaultAutoRounds: 1,
          synthesizerAgentId: 'judicial_advisor',
        },
        tech_review: {
          orchestrationMode: 'audit_synthesis',
          defaultAutoRounds: 1,
          synthesizerAgentId: 'arch',
        },
        debate: {
          orchestrationMode: 'phased_debate',
          defaultAutoRounds: 2,
          synthesizerAgentId: 'judge',
        },
        brainstorm: {
          orchestrationMode: 'phased_debate',
          defaultAutoRounds: 2,
          synthesizerAgentId: 'business',
        },
      };

      for (const tmpl of PRESET_GROUP_TEMPLATES) {
        const expected = expectedByTemplate[tmpl.id];
        expect(expected).toBeDefined();
        expect(tmpl.orchestrationMode).toBe(expected.orchestrationMode);
        expect(tmpl.defaultAutoRounds).toBe(expected.defaultAutoRounds);
        expect(tmpl.synthesizerAgentId).toBe(expected.synthesizerAgentId);
        expect(tmpl.members.some((m) => m.id === tmpl.synthesizerAgentId && m.enabled)).toBe(true);
      }
    });

    it('resolves dedicated synthesizer and falls back to last enabled member when disabled', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      expect(resolveSessionSynthesizer(riskSession)?.id).toBe('compliance_intel');

      const debateSession = createGroupChatSessionFromTemplate('debate');
      expect(resolveSessionSynthesizer(debateSession)?.id).toBe('judge');

      const disabledSynthSession: GroupChatSession = {
        ...riskSession,
        members: riskSession.members.map((m) =>
          m.id === 'compliance_intel' ? { ...m, enabled: false } : m
        ),
      };
      expect(resolveSessionSynthesizer(disabledSynthSession)?.id).toBe('debt_risk_officer');
    });

    it('falls back safely to default template when unknown templateId is passed', () => {
      const fallback = createGroupChatSessionFromTemplate('non_existent_id');
      expect(fallback.templateId).toBe('tech_review');
    });
  });

  describe('buildGeminiGroupChatRequest (Perspective Mapping & Validation)', () => {
    const mockMembers: GroupAgentMember[] = [
      {
        id: 'agent_pm',
        name: '产品经理',
        roleTitle: '需求与体验设计',
        avatarColor: 'from-amber-500 to-orange-600',
        systemPrompt: '关注产品价值与交互体验。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.7,
        enabled: true,
      },
      {
        id: 'agent_arch',
        name: '首席架构师',
        roleTitle: '系统高可用架构',
        avatarColor: 'from-blue-500 to-cyan-600',
        systemPrompt: '把控高并发与扩展性。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'agent_dev',
        name: '全栈开发',
        roleTitle: '工程落地与实现',
        avatarColor: 'from-emerald-500 to-teal-600',
        systemPrompt: '关注代码可维护性与交付成本。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
    ];

    it('maps perspective correctly: self as model, others as user with name prefixes', () => {
      const session: GroupChatSession = {
        id: 'session_1',
        title: '测试评审',
        templateId: 'tech_review',
        topic: '重构网关架构设计',
        maxAutoRounds: 2,
        maxTokens: 4096,
        members: mockMembers,
        messages: [
          {
            id: 'm1',
            senderType: 'user',
            senderName: '主持人',
            content: '大家讨论一下新版边缘网关的技术选型。',
            timestamp: 1000,
          },
          {
            id: 'm2',
            senderType: 'agent',
            agentId: 'agent_pm',
            senderName: '产品经理',
            senderRole: '需求与体验设计',
            content: '我认为第一优先级是响应速度和用户无感加载。',
            timestamp: 2000,
          },
          {
            id: 'm3',
            senderType: 'agent',
            agentId: 'agent_arch',
            senderName: '首席架构师',
            senderRole: '系统高可用架构',
            content: '我们应该考虑 Cloudflare Workers 的 V8 isolate 资源隔离。',
            timestamp: 3000,
          },
        ],
        createdAt: 1000,
        updatedAt: 3000,
      };

      // Perspective for agent_dev (Fullstack)
      const devReq = buildGeminiGroupChatRequest(session, mockMembers[2], {
        adminKey: 'test-admin-key',
      });
      expect(devReq.url).toContain(
        '/v1beta/models/gemini-flash-latest:streamGenerateContent?alt=sse'
      );
      expect(devReq.headers['x-admin-key']).toBe('test-admin-key');
      expect(devReq.headers['x-goog-api-key']).toBe('test-admin-key');
      expect(devReq.body.systemInstruction?.parts[0].text).toContain('你是「全栈开发」');
      expect(devReq.body.systemInstruction?.parts[0].text).toContain('重构网关架构设计');

      // For agent_dev: m1 (user), m2 (pm), m3 (arch) are all non-self, so they must be merged into 1 user turn!
      expect(devReq.body.contents).toHaveLength(1);
      expect(devReq.body.contents[0].role).toBe('user');
      expect(devReq.body.contents[0].parts[0].text).toContain(
        '[主持人/用户]: 大家讨论一下新版边缘网关的技术选型。'
      );
      expect(devReq.body.contents[0].parts[0].text).toContain(
        '[产品经理 (需求与体验设计)]: 我认为第一优先级是响应速度和用户无感加载。'
      );
      expect(devReq.body.contents[0].parts[0].text).toContain(
        '[首席架构师 (系统高可用架构)]: 我们应该考虑 Cloudflare Workers 的 V8 isolate 资源隔离。'
      );
    });

    it('merges adjacent user turns and adjacent model turns to enforce strict alternation', () => {
      const session: GroupChatSession = {
        id: 'session_2',
        title: '测试交替',
        templateId: 'tech_review',
        topic: '议题',
        maxAutoRounds: 2,
        maxTokens: 4096,
        members: mockMembers,
        messages: [
          {
            id: 'm1',
            senderType: 'user',
            senderName: '主持人',
            content: '第一个问题。',
            timestamp: 1000,
          },
          {
            id: 'm2',
            senderType: 'agent',
            agentId: 'agent_arch',
            senderName: '首席架构师',
            content: '我的观点A。',
            timestamp: 2000,
          },
          {
            id: 'm3',
            senderType: 'agent',
            agentId: 'agent_arch',
            senderName: '首席架构师',
            content: '我的观点B（紧接着补充）。',
            timestamp: 3000,
          },
          {
            id: 'm4',
            senderType: 'user',
            senderName: '主持人',
            content: '第二个问题。',
            timestamp: 4000,
          },
          {
            id: 'm5',
            senderType: 'agent',
            agentId: 'agent_pm',
            senderName: '产品经理',
            content: '产品视角。',
            timestamp: 5000,
          },
        ],
        createdAt: 1000,
        updatedAt: 5000,
      };

      // Perspective for agent_arch:
      // m1 (user) -> role: user
      // m2 (arch) + m3 (arch) -> adjacent self -> merged into 1 role: model
      // m4 (user) + m5 (pm) -> adjacent non-self -> merged into 1 role: user
      const archReq = buildGeminiGroupChatRequest(session, mockMembers[1]);
      expect(archReq.body.contents).toHaveLength(3);
      expect(archReq.body.contents[0].role).toBe('user');
      expect(archReq.body.contents[1].role).toBe('model');
      expect(archReq.body.contents[1].parts[0].text).toBe(
        '我的观点A。\n\n我的观点B（紧接着补充）。'
      );
      expect(archReq.body.contents[2].role).toBe('user');
      expect(archReq.body.contents[2].parts[0].text).toContain('[主持人/用户]: 第二个问题。');
      expect(archReq.body.contents[2].parts[0].text).toContain('[产品经理]: 产品视角。');
    });

    it('appends a synthetic user prompt when history ends with model or is empty', () => {
      // Case 1: Agent was the last speaker, and user clicks "Single Speak" on same agent
      const sessionWithModelLast: GroupChatSession = {
        id: 'session_last',
        title: '测试末尾角色',
        templateId: 'tech_review',
        topic: '末尾检查',
        maxAutoRounds: 2,
        maxTokens: 4096,
        members: mockMembers,
        messages: [
          {
            id: 'm1',
            senderType: 'user',
            senderName: '主持人',
            content: '开始讨论。',
            timestamp: 1000,
          },
          {
            id: 'm2',
            senderType: 'agent',
            agentId: 'agent_arch',
            senderName: '首席架构师',
            content: '架构师刚刚说完。',
            timestamp: 2000,
          },
        ],
        createdAt: 1000,
        updatedAt: 2000,
      };

      const req = buildGeminiGroupChatRequest(sessionWithModelLast, mockMembers[1]);
      expect(req.body.contents.length).toBe(3);
      expect(req.body.contents[0].role).toBe('user');
      expect(req.body.contents[1].role).toBe('model');
      expect(req.body.contents[2].role).toBe('user'); // Synthetic prompt appended!
      expect(req.body.contents[2].parts[0].text).toContain('请基于以上讨论继续发表你的观点');

      // Case 2: History is completely empty
      const emptySession: GroupChatSession = {
        id: 'session_empty',
        title: '空历史',
        templateId: 'tech_review',
        topic: '从零开始',
        maxAutoRounds: 2,
        maxTokens: 4096,
        members: mockMembers,
        messages: [],
        createdAt: 1000,
        updatedAt: 1000,
      };
      const reqEmpty = buildGeminiGroupChatRequest(emptySession, mockMembers[0]);
      expect(reqEmpty.body.contents.length).toBe(1);
      expect(reqEmpty.body.contents[0].role).toBe('user');
    });

    it('injects thinkingConfig when thinkingEnabled is true', () => {
      const session = createGroupChatSessionFromTemplate('tech_review');
      const arch = session.members.find((m) => m.thinkingEnabled)!;
      const req = buildGeminiGroupChatRequest(session, arch);
      expect(req.body.generationConfig.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 24576,
      });
    });

    it('handles summary mode with dedicated summary prompt', () => {
      const session = createGroupChatSessionFromTemplate('tech_review');
      session.messages.push({
        id: 'm1',
        senderType: 'user',
        senderName: '主持人',
        content: '讨论开始',
        timestamp: 1000,
      });
      const req = buildGeminiGroupChatRequest(session, session.members[0], {
        isSummary: true,
      });
      expect(req.body.systemInstruction?.parts[0].text).toContain('总结圆桌纪要');
    });

    it('injects tools with googleSearch and search instruction when currentAgent.searchEnabled is true', () => {
      const session: GroupChatSession = {
        id: 'session_search',
        title: '排雷测试',
        templateId: 'stock_risk',
        topic: '排查某股暴雷风险',
        maxAutoRounds: 2,
        maxTokens: 4096,
        members: [
          {
            ...mockMembers[0],
            searchEnabled: true,
          },
        ],
        messages: [
          {
            id: 'm1',
            senderType: 'user',
            senderName: '主持人',
            content: '请开始排雷分析。',
            timestamp: 1000,
          },
        ],
        createdAt: 1000,
        updatedAt: 1000,
      };

      const searchReq = buildGeminiGroupChatRequest(session, {
        ...mockMembers[0],
        searchEnabled: true,
      });

      expect(searchReq.body.tools).toEqual([{ googleSearch: {} }]);
      expect(searchReq.body.systemInstruction?.parts[0].text).toContain('实时联网搜索');

      const nonSearchReq = buildGeminiGroupChatRequest(session, {
        ...mockMembers[0],
        searchEnabled: false,
      });
      expect(nonSearchReq.body.tools).toBeUndefined();
      expect(nonSearchReq.body.systemInstruction?.parts[0].text).not.toContain('实时联网求证要求');
    });

    it('enforces exclusive-turf boundaries and counter-evidence calibration across stock_risk members', () => {
      const stockRisk = PRESET_GROUP_TEMPLATES.find((t) => t.id === 'stock_risk')!;
      const forensic = stockRisk.members.find((m) => m.id === 'forensic_accountant')!;
      const shortSeller = stockRisk.members.find((m) => m.id === 'short_seller')!;
      const debtOfficer = stockRisk.members.find((m) => m.id === 'debt_risk_officer')!;
      const compliance = stockRisk.members.find((m) => m.id === 'compliance_intel')!;

      expect(forensic.systemPrompt).toContain('禁谈');
      expect(forensic.systemPrompt).toContain('质押');
      expect(shortSeller.systemPrompt).toContain('禁复述');
      expect(shortSeller.systemPrompt).toContain('财报');
      expect(debtOfficer.systemPrompt).toContain('禁复述');
      expect(debtOfficer.systemPrompt).toContain('利润粉饰');
      expect(compliance.systemPrompt).toContain('反证');
      expect(compliance.systemPrompt).toContain('缓释');
      expect(compliance.systemPrompt).toContain('高危/中危/低危');
    });

    it('injects stage-aware budgets, anti-repetition rules, and generalized search verification by turnContext phase', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      const forensic = riskSession.members[0];
      const compliance = riskSession.members[3];

      // 1. audit phase on audit_synthesis Round 1: 250~400 budget, no [NEXT: solicitation
      const auditReq = buildGeminiGroupChatRequest(riskSession, forensic, {
        turnContext: { phase: 'audit', currentRound: 1, maxRounds: 1, isFinalTurn: false },
      });
      const auditSys = auditReq.body.systemInstruction?.parts[0].text || '';
      expect(auditSys).toContain('250~400');
      expect(auditSys).toContain('严禁复述');
      expect(auditSys).toContain('严禁寒暄');
      expect(auditSys).not.toContain('[NEXT:');

      // 2. audit phase on phased_debate Round 1: allows [NEXT: @
      const debateSession = createGroupChatSessionFromTemplate('debate');
      const debateAuditReq = buildGeminiGroupChatRequest(debateSession, debateSession.members[0], {
        turnContext: { phase: 'audit', currentRound: 1, maxRounds: 2, isFinalTurn: false },
      });
      const debateAuditSys = debateAuditReq.body.systemInstruction?.parts[0].text || '';
      expect(debateAuditSys).toContain('250~400');
      expect(debateAuditSys).toContain('[NEXT: @');

      // 3. rebuttal phase (Round 2): 150~300 budget, forbids Round 1 repetition, documents [PASS] & [CONSENSUS]
      const rebuttalReq = buildGeminiGroupChatRequest(riskSession, forensic, {
        turnContext: { phase: 'rebuttal', currentRound: 2, maxRounds: 2, isFinalTurn: false },
      });
      const rebuttalSys = rebuttalReq.body.systemInstruction?.parts[0].text || '';
      expect(rebuttalSys).toContain('150~300');
      expect(rebuttalSys).toContain('[PASS]');
      expect(rebuttalSys).toContain('[CONSENSUS]');

      // 4. synthesis phase on stock_risk: 500~800 budget, counter-evidence check, forbids [NEXT
      const synthReq = buildGeminiGroupChatRequest(riskSession, compliance, {
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });
      const synthSys = synthReq.body.systemInstruction?.parts[0].text || '';
      expect(synthSys).toContain('500~800');
      expect(synthSys).toContain('反证与缓释');
      expect(synthSys).toMatch(/严禁在末尾输出\s*\[NEXT|不要在末尾输出\s*\[NEXT|严禁输出\s*\[NEXT/);

      // 5. generalized search verification for non-stock templates
      const techSession = createGroupChatSessionFromTemplate('tech_review');
      const techSearchReq = buildGeminiGroupChatRequest(techSession, {
        ...techSession.members[0],
        searchEnabled: true,
      });
      const techSys = techSearchReq.body.systemInstruction?.parts[0].text || '';
      expect(techSys).toContain('实时联网搜索');
      expect(techSys).toContain('未检索到公开异常');
      expect(techSys).not.toContain('最新财报数据');
    });
  });

  describe('parseAgentControlDirectives', () => {
    const mockMembers: GroupAgentMember[] = [
      {
        id: 'agent_pm',
        name: '产品经理',
        roleTitle: '需求设计',
        avatarColor: '',
        systemPrompt: '',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.7,
        enabled: true,
      },
      {
        id: 'agent_arch',
        name: '首席架构师',
        roleTitle: '架构把控',
        avatarColor: '',
        systemPrompt: '',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'agent_disabled',
        name: '请假的顾问',
        roleTitle: '外部顾问',
        avatarColor: '',
        systemPrompt: '',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: false,
      },
    ];

    it('extracts [NEXT: @name] and strips it from cleanContent', () => {
      const raw = '我认为方案可行。\n\n[NEXT: @首席架构师]';
      const parsed = parseAgentControlDirectives(raw, mockMembers, 'agent_pm');
      expect(parsed.cleanContent).toBe('我认为方案可行。');
      expect(parsed.nextAgentId).toBe('agent_arch');
      expect(parsed.nextAgentName).toBe('首席架构师');
      expect(parsed.reachedConsensus).toBe(false);
    });

    it('ignores self-mentions to prevent infinite self-loops', () => {
      const raw = '我需要继续自言自语。\n[NEXT: @首席架构师]';
      const parsed = parseAgentControlDirectives(raw, mockMembers, 'agent_arch');
      expect(parsed.cleanContent).toBe('我需要继续自言自语。');
      expect(parsed.nextAgentId).toBeUndefined();
    });

    it('ignores disabled or non-existent members', () => {
      const rawDisabled = '请问顾问怎么看？\n[NEXT: @请假的顾问]';
      const parsedDisabled = parseAgentControlDirectives(rawDisabled, mockMembers, 'agent_pm');
      expect(parsedDisabled.cleanContent).toBe('请问顾问怎么看？');
      expect(parsedDisabled.nextAgentId).toBeUndefined();

      const rawUnknown = '问问路人甲。\n[NEXT: @路人甲]';
      const parsedUnknown = parseAgentControlDirectives(rawUnknown, mockMembers, 'agent_pm');
      expect(parsedUnknown.nextAgentId).toBeUndefined();
    });

    it('extracts [CONSENSUS] and sets reachedConsensus: true', () => {
      const raw = '大家都认可这个方案，已经达成一致。\n\n[CONSENSUS]';
      const parsed = parseAgentControlDirectives(raw, mockMembers, 'agent_pm');
      expect(parsed.cleanContent).toBe('大家都认可这个方案，已经达成一致。');
      expect(parsed.reachedConsensus).toBe(true);
      expect(parsed.nextAgentId).toBeUndefined();
    });
  });

  describe('extractMentionedAgentIds & SpeakerQueueState Machine', () => {
    const mockMembers: GroupAgentMember[] = [
      {
        id: 'agent_pm',
        name: '产品经理',
        roleTitle: '需求',
        avatarColor: '',
        systemPrompt: '',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.7,
        enabled: true,
      },
      {
        id: 'agent_arch',
        name: '首席架构师',
        roleTitle: '架构',
        avatarColor: '',
        systemPrompt: '',
        model: 'gemini-pro-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'agent_dev',
        name: '全栈开发',
        roleTitle: '开发',
        avatarColor: '',
        systemPrompt: '',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
    ];

    it('extracts mentioned agent IDs in appearance order', () => {
      const text = '请 @全栈开发 和 @首席架构师 评估一下技术风险。';
      const ids = extractMentionedAgentIds(text, mockMembers);
      expect(ids).toEqual(['agent_dev', 'agent_arch']);
    });

    it('creates initial queue locking single round when user explicitly @mentions agents', () => {
      const queueState = createInitialSpeakerQueue(mockMembers, {
        mode: 'discussion',
        userText: '有请 @首席架构师 先说两句',
        maxAutoRounds: 2,
      });
      expect(queueState.queue).toEqual(['agent_arch']);
      expect(queueState.currentRound).toBe(1);
      expect(queueState.maxRounds).toBe(1);
      expect(queueState.maxTotalSpoken).toBe(1);
      expect(queueState.spokenCount).toBe(0);
    });

    it('creates sequential queue of all enabled agents when no @ mention', () => {
      const queueState = createInitialSpeakerQueue(mockMembers, {
        mode: 'discussion',
        userText: '大家自由发言',
        maxAutoRounds: 2,
      });
      expect(queueState.queue).toEqual(['agent_pm', 'agent_arch', 'agent_dev']);
    });

    it('handles single and summary modes with single target queue', () => {
      const singleState = createInitialSpeakerQueue(mockMembers, {
        mode: 'single',
        targetAgentId: 'agent_dev',
      });
      expect(singleState.queue).toEqual(['agent_dev']);
      expect(singleState.maxTotalSpoken).toBe(1);

      const summaryState = createInitialSpeakerQueue(mockMembers, {
        mode: 'summary',
        targetAgentId: 'agent_arch',
      });
      expect(summaryState.queue).toEqual(['agent_arch']);
    });

    it('advances queue with [NEXT: @target] priority', () => {
      // Initial queue: pm, arch, dev
      let state = createInitialSpeakerQueue(mockMembers, {
        mode: 'discussion',
        maxAutoRounds: 2,
      });
      expect(state.queue).toEqual(['agent_pm', 'agent_arch', 'agent_dev']);

      // pm speaks and points to dev! dev jumps ahead of arch
      state = advanceSpeakerQueue(state, mockMembers, {
        nextAgentId: 'agent_dev',
      });
      expect(state.spokenCount).toBe(1);
      expect(state.queue).toEqual(['agent_dev', 'agent_arch']);

      // dev speaks without next mention; arch speaks next
      state = advanceSpeakerQueue(state, mockMembers, {});
      expect(state.spokenCount).toBe(2);
      expect(state.queue).toEqual(['agent_arch']);

      // arch speaks without next mention; end of round 1 -> starts round 2!
      state = advanceSpeakerQueue(state, mockMembers, {});
      expect(state.spokenCount).toBe(3);
      expect(state.currentRound).toBe(2);
      expect(state.queue).toEqual(['agent_pm', 'agent_arch', 'agent_dev']);
    });

    it('stops autonomous relay immediately when reachedConsensus is true after round 1', () => {
      let state: SpeakerQueueState = {
        queue: ['agent_arch'],
        currentRound: 1,
        maxRounds: 3,
        spokenCount: 2,
        maxTotalSpoken: 9,
        mode: 'discussion',
      };

      // Last member in round 1 reaches consensus -> queue stops!
      state = advanceSpeakerQueue(state, mockMembers, { reachedConsensus: true });
      expect(state.queue).toEqual([]);
    });

    it('stops autonomous relay when spokenCount reaches maxTotalSpoken safety ceiling', () => {
      let state: SpeakerQueueState = {
        queue: ['agent_arch'],
        currentRound: 2,
        maxRounds: 2,
        spokenCount: 5,
        maxTotalSpoken: 6,
        mode: 'discussion',
      };

      state = advanceSpeakerQueue(state, mockMembers, { nextAgentId: 'agent_pm' });
      expect(state.spokenCount).toBe(6);
      expect(state.queue).toEqual([]); // Hit safety ceiling!
    });

    it('runs stock_risk in a 1-round audit -> synthesis lifecycle and stops without Round 2', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      let state = createInitialSpeakerQueue(riskSession.members, {
        mode: 'discussion',
        userText: '排查贵州茅台风险',
        maxAutoRounds: riskSession.maxAutoRounds,
        orchestrationMode: riskSession.orchestrationMode,
        synthesizerAgentId: riskSession.synthesizerAgentId,
      });

      expect(state.queue).toEqual([
        'forensic_accountant',
        'short_seller',
        'debt_risk_officer',
        'compliance_intel',
      ]);
      expect(resolveTurnPhase(state, state.queue[0])).toBe('audit');
      state = advanceSpeakerQueue(state, riskSession.members, {});
      expect(resolveTurnPhase(state, state.queue[0])).toBe('audit');
      state = advanceSpeakerQueue(state, riskSession.members, {});
      expect(resolveTurnPhase(state, state.queue[0])).toBe('audit');
      state = advanceSpeakerQueue(state, riskSession.members, {});
      expect(state.queue).toEqual(['compliance_intel']);
      expect(resolveTurnPhase(state, state.queue[0])).toBe('synthesis');

      state = advanceSpeakerQueue(state, riskSession.members, {});
      expect(state.queue).toEqual([]);
      expect(state.spokenCount).toBe(4);
    });

    it('orders designated synthesizer last in tech_review Round 1', () => {
      const techSession = createGroupChatSessionFromTemplate('tech_review');
      const state = createInitialSpeakerQueue(techSession.members, {
        mode: 'discussion',
        maxAutoRounds: techSession.maxAutoRounds,
        orchestrationMode: techSession.orchestrationMode,
        synthesizerAgentId: techSession.synthesizerAgentId,
      });
      expect(state.queue).toEqual(['pm', 'dev', 'qa', 'arch']);
    });

    it('prevents same-round ping-pong loops on [NEXT: @alreadySpoken] and ignores [NEXT] in audit_synthesis Round 1', () => {
      // Phased debate: pm speaks -> arch speaks and tries to pass back to already-spoken pm
      let debateState = createInitialSpeakerQueue(mockMembers, {
        mode: 'discussion',
        maxAutoRounds: 2,
        orchestrationMode: 'phased_debate',
      });
      debateState = advanceSpeakerQueue(debateState, mockMembers, {}); // pm spoke
      expect(debateState.queue).toEqual(['agent_arch', 'agent_dev']);
      debateState = advanceSpeakerQueue(debateState, mockMembers, { nextAgentId: 'agent_pm' }); // arch -> [NEXT: @pm]
      expect(debateState.queue).toEqual(['agent_dev']); // pm NOT re-inserted into Round 1!

      // Audit synthesis Round 1: ignores [NEXT] to preserve domain order
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      let auditState = createInitialSpeakerQueue(riskSession.members, {
        mode: 'discussion',
        maxAutoRounds: 1,
        orchestrationMode: 'audit_synthesis',
        synthesizerAgentId: 'compliance_intel',
      });
      auditState = advanceSpeakerQueue(auditState, riskSession.members, {
        nextAgentId: 'debt_risk_officer',
      });
      expect(auditState.queue).toEqual(['short_seller', 'debt_risk_officer', 'compliance_intel']);
    });

    it('enforces [CONSENSUS] immediately in Round 2 and blocks Round 2 when signaled mid-Round 1', () => {
      let round2State: SpeakerQueueState = {
        queue: ['agent_pm', 'agent_arch', 'agent_dev'],
        spokenInRound: [],
        currentRound: 2,
        maxRounds: 2,
        spokenCount: 3,
        maxTotalSpoken: 6,
        mode: 'discussion',
        orchestrationMode: 'phased_debate',
        consensusSignaled: false,
        roundSubstantiveCount: 0,
      };
      round2State = advanceSpeakerQueue(round2State, mockMembers, { reachedConsensus: true });
      expect(round2State.queue).toEqual([]);

      let round1State = createInitialSpeakerQueue(mockMembers, {
        mode: 'discussion',
        maxAutoRounds: 2,
        orchestrationMode: 'phased_debate',
      });
      round1State = advanceSpeakerQueue(round1State, mockMembers, { reachedConsensus: true });
      expect(round1State.queue).toEqual(['agent_arch', 'agent_dev']);
      expect(round1State.consensusSignaled).toBe(true);
      round1State = advanceSpeakerQueue(round1State, mockMembers, {});
      round1State = advanceSpeakerQueue(round1State, mockMembers, {});
      expect(round1State.queue).toEqual([]); // Round 2 blocked!
    });

    it('parses and strips [PASS] and short-circuits redundant re-synthesis when all follow-up specialists pass', () => {
      const parsed = parseAgentControlDirectives('赞同前序观点。\n[PASS]', mockMembers, 'agent_pm');
      expect(parsed).toEqual({
        cleanContent: '赞同前序观点。',
        nextAgentId: undefined,
        nextAgentName: undefined,
        reachedConsensus: false,
        passed: true,
      });

      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      let followUpState = createInitialSpeakerQueue(riskSession.members, {
        mode: 'discussion',
        orchestrationMode: 'audit_synthesis',
        synthesizerAgentId: 'compliance_intel',
        isFollowUpRound: true,
      });
      expect(followUpState.currentRound).toBe(2);
      expect(followUpState.maxRounds).toBe(2);
      expect(resolveTurnPhase(followUpState, followUpState.queue[0])).toBe('rebuttal');

      followUpState = advanceSpeakerQueue(followUpState, riskSession.members, { passed: true });
      followUpState = advanceSpeakerQueue(followUpState, riskSession.members, { passed: true });
      followUpState = advanceSpeakerQueue(followUpState, riskSession.members, { passed: true });
      expect(followUpState.queue).toEqual([]);
    });

    it('still finishes cleanly when designated synthesizer is disabled', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      const customMembers = riskSession.members.map((m) =>
        m.id === 'compliance_intel' ? { ...m, enabled: false } : m
      );
      const fallbackSynth = resolveSessionSynthesizer({
        members: customMembers,
        templateId: 'stock_risk',
        synthesizerAgentId: 'compliance_intel',
      });
      expect(fallbackSynth?.id).toBe('debt_risk_officer');

      let state = createInitialSpeakerQueue(customMembers, {
        mode: 'discussion',
        maxAutoRounds: 1,
        orchestrationMode: 'audit_synthesis',
        synthesizerAgentId: fallbackSynth?.id,
      });
      expect(state.queue).toEqual(['forensic_accountant', 'short_seller', 'debt_risk_officer']);
      state = advanceSpeakerQueue(state, customMembers, {});
      state = advanceSpeakerQueue(state, customMembers, {});
      expect(resolveTurnPhase(state, state.queue[0])).toBe('synthesis');
      state = advanceSpeakerQueue(state, customMembers, {});
      expect(state.queue).toEqual([]);
    });

    it('keeps synthesizer at the tail slot when [NEXT: @synthesizer] occurs in or entering the final round', () => {
      const debateSession = createGroupChatSessionFromTemplate('debate');
      // Round 2 (final round): pro speaks and outputs [NEXT: @judge]
      let round2State: SpeakerQueueState = {
        queue: ['pro', 'con', 'judge'],
        spokenInRound: [],
        currentRound: 2,
        maxRounds: 2,
        spokenCount: 3,
        maxTotalSpoken: 6,
        mode: 'discussion',
        orchestrationMode: 'phased_debate',
        synthesizerAgentId: 'judge',
        consensusSignaled: false,
        roundSubstantiveCount: 0,
      };
      round2State = advanceSpeakerQueue(round2State, debateSession.members, {
        nextAgentId: 'judge',
      });
      // judge must stay at the tail behind unspoken con so con finishes before synthesis
      expect(round2State.queue).toEqual(['con', 'judge']);
      round2State = advanceSpeakerQueue(round2State, debateSession.members, {});
      expect(round2State.queue).toEqual(['judge']);
      expect(resolveTurnPhase(round2State, 'judge')).toBe('synthesis');

      // End of Round 1 (con speaks last) outputs [NEXT: @judge] entering Round 2 (final round)
      let round1EndState: SpeakerQueueState = {
        queue: ['con'],
        spokenInRound: ['pro', 'judge'],
        currentRound: 1,
        maxRounds: 2,
        spokenCount: 2,
        maxTotalSpoken: 6,
        mode: 'discussion',
        orchestrationMode: 'phased_debate',
        synthesizerAgentId: 'judge',
        consensusSignaled: false,
        roundSubstantiveCount: 2,
      };
      round1EndState = advanceSpeakerQueue(round1EndState, debateSession.members, {
        nextAgentId: 'judge',
      });
      expect(round1EndState.currentRound).toBe(2);
      expect(round1EndState.queue[round1EndState.queue.length - 1]).toBe('judge');
    });

    it('does not allow [NEXT: @other] to evict remaining targeted @mention speakers', () => {
      const debateSession = createGroupChatSessionFromTemplate('debate');
      let state = createInitialSpeakerQueue(debateSession.members, {
        mode: 'discussion',
        userText: '请 @正方一辩 和 @反方一辩 各自陈述核心论点',
        orchestrationMode: 'phased_debate',
        synthesizerAgentId: 'judge',
      });
      expect(state.queue).toEqual(['pro', 'con']);
      expect(state.maxTotalSpoken).toBe(2);

      // pro calls [NEXT: @judge] — judge was NOT mentioned by user and must NOT evict con
      state = advanceSpeakerQueue(state, debateSession.members, { nextAgentId: 'judge' });
      expect(state.queue).toEqual(['con']);
      state = advanceSpeakerQueue(state, debateSession.members, {});
      expect(state.queue).toEqual([]);
    });

    it('allows 4-member templates configured to 4 rounds to reach Round 4 final synthesis without truncation', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk', {
        maxAutoRounds: 4,
      });
      let state = createInitialSpeakerQueue(riskSession.members, {
        mode: 'discussion',
        maxAutoRounds: 4,
        orchestrationMode: 'audit_synthesis',
        synthesizerAgentId: 'compliance_intel',
      });
      expect(state.maxTotalSpoken).toBe(16);

      for (let i = 0; i < 15; i++) {
        state = advanceSpeakerQueue(state, riskSession.members, {});
      }
      expect(state.currentRound).toBe(4);
      expect(state.queue).toEqual(['compliance_intel']);
      expect(resolveTurnPhase(state, 'compliance_intel')).toBe('synthesis');
      state = advanceSpeakerQueue(state, riskSession.members, {});
      expect(state.queue).toEqual([]);
      expect(state.spokenCount).toBe(16);
    });
  });

  describe('Storage Persistence & Resilience', () => {
    it('loads default preset session when storage is empty or malformed', () => {
      const mockStorage = {
        getItem: vi.fn().mockReturnValue(null),
        setItem: vi.fn(),
      };
      const sessions = loadGroupChatSessionsFromStorage(mockStorage);
      expect(sessions.length).toBe(1);
      expect(sessions[0].templateId).toBe('tech_review');

      // Malformed JSON recovery
      const badStorage = {
        getItem: vi.fn().mockReturnValue('{{invalid-json'),
        setItem: vi.fn(),
      };
      const recovered = loadGroupChatSessionsFromStorage(badStorage);
      expect(recovered.length).toBe(1);
      expect(recovered[0].templateId).toBe('tech_review');
    });

    it('saves and reloads sessions correctly', () => {
      let storedValue: string | null = null;
      const memoryStorage = {
        getItem: () => storedValue,
        setItem: (_key: string, val: string) => {
          storedValue = val;
        },
      };

      const session = createGroupChatSessionFromTemplate('brainstorm', {
        title: '脑暴会',
      });
      saveGroupChatSessionsToStorage([session], memoryStorage);

      const loaded = loadGroupChatSessionsFromStorage(memoryStorage);
      expect(loaded).toHaveLength(1);
      expect(loaded[0].id).toBe(session.id);
      expect(loaded[0].title).toBe('脑暴会');
    });

    it('upserts session cleanly', () => {
      const s1 = createGroupChatSessionFromTemplate('tech_review', {
        id: 's1',
        title: 'Session 1',
      });
      const s2 = createGroupChatSessionFromTemplate('debate', { id: 's2', title: 'Session 2' });

      let list = [s1];
      list = upsertGroupChatSession(list, s2);
      expect(list).toHaveLength(2);

      const updatedS1 = { ...s1, title: 'Updated Session 1' };
      list = upsertGroupChatSession(list, updatedS1);
      expect(list).toHaveLength(2);
      expect(list.find((s) => s.id === 's1')?.title).toBe('Updated Session 1');
    });

    it('backfills orchestrationMode and synthesizerAgentId for legacy localStorage sessions while preserving saved maxAutoRounds', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      const legacyPayload = JSON.stringify([
        {
          id: 'legacy_risk_1',
          title: '老版本排雷',
          templateId: 'stock_risk',
          topic: '排查老会话',
          maxAutoRounds: 3,
          maxTokens: 4096,
          members: riskSession.members,
          messages: [],
        },
      ]);
      const legacyStorage = {
        getItem: () => legacyPayload,
        setItem: vi.fn(),
      };

      const loaded = loadGroupChatSessionsFromStorage(legacyStorage);
      expect(loaded).toHaveLength(1);
      expect(loaded[0].orchestrationMode).toBe('audit_synthesis');
      expect(loaded[0].synthesizerAgentId).toBe('compliance_intel');
      expect(loaded[0].maxAutoRounds).toBe(3);
    });
  });

  describe('UI Component Integration & Source Contracts', () => {
    it('DiscoverHubView renders Users icon and localized agentGroupChat title/description', () => {
      const hubRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/DiscoverHubView.tsx'),
        'utf-8'
      );
      expect(hubRaw).toContain("app.id === 'agentGroupChat' || app.icon === 'Users'");
      expect(hubRaw).toContain("t('discover.agentGroupChatTitle', 'Agent 圆桌')");
      expect(hubRaw).toContain('discover.agentGroupChatDesc');
    });

    it('DiscoverConfigModal renders Users icon and localized agentGroupChat labels', () => {
      const modalRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/DiscoverConfigModal.tsx'),
        'utf-8'
      );
      expect(modalRaw).toContain("app.id === 'agentGroupChat' || app.icon === 'Users'");
      expect(modalRaw).toContain("t('discover.agentGroupChatTitle', 'Agent 圆桌')");
    });

    it('App.tsx wires AgentGroupChatView lazy loading and subview navigation', () => {
      const appRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
      expect(appRaw).toContain(
        "const AgentGroupChatView = lazy(() => import('./components/AgentGroupChatView'));"
      );
      expect(appRaw).toContain("discoverSubView === 'agentGroupChat'");
      expect(appRaw).toMatch(
        /<AgentGroupChatView[\s\S]*?key=\{refreshTrigger\}[\s\S]*?adminKey=\{adminKey\}[\s\S]*?onMobileBack=\{handleMobileBack\}/
      );
      expect(appRaw).toContain("case 'agentGroupChat':");
    });

    it('AgentGroupChatView implements mobile overlay drawers, touch-visible actions, 16px mobile inputs, and container scroll lock', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );

      expect(viewRaw).toMatch(
        /import\s*\{[^}]*getInitialGroupChatDrawers[^}]*resolveGroupChatDrawerToggle[^}]*syncChatContainerScrollToBottom[^}]*\}\s*from\s*['"]\.\.\/utils\/mobileViewportHelper['"]/
      );
      expect(viewRaw).toContain('getInitialGroupChatDrawers()');
      expect(viewRaw).toContain('resolveGroupChatDrawerToggle(');
      expect(viewRaw).toContain('fixed left-0 top-0 bottom-0 z-30');
      expect(viewRaw).toContain('fixed right-0 top-0 bottom-0 z-30');
      expect(viewRaw).toContain('composer-safe-bottom');
      expect(viewRaw).toContain('text-base md:text-xs');
      expect(viewRaw).toContain('grid-cols-1 sm:grid-cols-2');
      expect(viewRaw).toContain('onFocus={handlePromptFocus}');
      expect(viewRaw).toContain('onBlur={handlePromptBlur}');
      expect(viewRaw).not.toContain('scrollIntoView');
    });

    it('AgentGroupChatView implements WeChat-style mobile chat, smart scroll controller, and defers localStorage writes during streaming', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('useChatScrollController');
      expect(viewRaw).toContain('useAutoResizeTextarea');
      expect(viewRaw).toContain('ScrollToBottomPill');
      expect(viewRaw).toContain('ChatPlusTray');
      expect(viewRaw).toContain('GroupChatMessageItem');
      expect(viewRaw).toContain('onMobileBack');
      expect(viewRaw).toMatch(/onPointerDown=\{[^}]*preventDefault/);
      expect(viewRaw).toContain('setSessionInMemory');
      // Verify no saveGroupChatSessionsToStorage inside the while (true) SSE streaming loop
      const whileChunkLoop = viewRaw.match(
        /while\s*\(\s*true\s*\)\s*\{[\s\S]*?reader\.read\(\)[\s\S]*?if\s*\([^)]*done[^)]*\)\s*break;[\s\S]*?\n\s*\}/
      );
      expect(whileChunkLoop).not.toBeNull();
      expect(whileChunkLoop?.[0]).not.toContain('saveGroupChatSessionsToStorage');
    });

    it('AgentGroupChatView imports and renders TrendingUp for stock_analysis template', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('TrendingUp');
      expect(viewRaw).toContain("tmpl.id === 'stock_analysis' && <TrendingUp");
    });

    it('AgentGroupChatView imports and renders Scale for legal_counsel template', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('Scale');
      expect(viewRaw).toContain("tmpl.id === 'legal_counsel' && <Scale");
    });

    it('AgentGroupChatView imports and renders ShieldAlert for stock_risk template', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('ShieldAlert');
      expect(viewRaw).toContain("tmpl.id === 'stock_risk' && <ShieldAlert");
    });

    it('AgentGroupChatView captures groundingMetadata during SSE streaming and provides search toggle in member modal', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('latestGroundingMetadata');
      expect(viewRaw).toContain('delta.groundingMetadata');
      expect(viewRaw).toContain('groundingMetadata: latestGroundingMetadata');
      expect(viewRaw).toContain('memberFormData.searchEnabled');
      expect(viewRaw).toContain('groupChat.searchEnabled');
    });

    it('AgentGroupChatView wires resolveSessionSynthesizer, resolveTurnPhase, turnContext, follow-up rebuttal mode, and non-duplicated phase/pass states', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('resolveSessionSynthesizer');
      expect(viewRaw).toContain('resolveTurnPhase');
      expect(viewRaw).toContain('turnContext:');
      expect(viewRaw).toContain('isFollowUpRound:');
      expect(viewRaw).toContain('orchestrationMode: activeSession.orchestrationMode');
      expect(viewRaw).toContain('synthesizerAgentId:');
      expect(viewRaw).toContain('passed: parsed.passed');
      expect(viewRaw).toContain("isSummary: isSummaryMode || currentQueueState.mode === 'summary'");
      expect(viewRaw).toContain('groupChat.modeAuditSynthesis');
      expect(viewRaw).toContain('groupChat.synthesizerRoleBadge');
      expect(viewRaw).toMatch(/const handleDiscussAgain = useCallback\(/);
      expect(viewRaw).toMatch(/const handleSummarizeRoundtable = useCallback\(/);
      expect(viewRaw).toMatch(
        /plusTrayItems[\s\S]*?\[t,\s*isStreaming,\s*handleDiscussAgain,\s*handleSummarizeRoundtable,\s*handleToggleDrawer\]/
      );
    });

    it('GroupChatMessageItem renders passedBadge and prevents duplicate summary/synthesis closing badges', () => {
      const itemRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/chat/GroupChatMessageItem.tsx'),
        'utf-8'
      );
      expect(itemRaw).toContain('msg.passed');
      expect(itemRaw).toContain('groupChat.passedBadge');
      expect(itemRaw).toContain('groupChat.synthesisBadge');
      expect(itemRaw).toMatch(
        /msg\.isSummary\s*\?[\s\S]*summaryBadge[\s\S]*:\s*msg\.phase\s*===\s*['"]synthesis['"]/
      );
    });
  });
});
