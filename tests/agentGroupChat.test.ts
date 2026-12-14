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
  orderQueueWithSynthesizerTail,
  buildAuditFollowUpQueue,
  loadGroupChatSessionsFromStorage,
  saveGroupChatSessionsToStorage,
  upsertGroupChatSession,
  resolveSessionSynthesizer,
  resolveTurnPhase,
  resolveAuditExecutionPlan,
  groupMessagesForDisplay,
  extractAuditPreviewLine,
  buildRegenerateSynthesisContext,
  patchSessionMessagesIfPresent,
  resolveSessionForTemplateSelection,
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

    it('verifies all preset templates have migrated deep reasoning roles to gemini-4-latest and never use gemini-pro-latest', () => {
      for (const tmpl of PRESET_GROUP_TEMPLATES) {
        for (const member of tmpl.members) {
          expect(member.model).not.toBe('gemini-pro-latest');
          expect(member.model).not.toContain('gemini-pro-latest');
        }
      }

      const expectedDeepRoles: Array<{ templateId: string; roleId: string }> = [
        { templateId: 'tech_review', roleId: 'arch' },
        { templateId: 'brainstorm', roleId: 'business' },
        { templateId: 'debate', roleId: 'pro' },
        { templateId: 'debate', roleId: 'con' },
        { templateId: 'stock_analysis', roleId: 'macro' },
        { templateId: 'stock_analysis', roleId: 'fundamental' },
        { templateId: 'stock_risk', roleId: 'forensic_accountant' },
        { templateId: 'stock_risk', roleId: 'short_seller' },
        { templateId: 'stock_risk', roleId: 'compliance_intel' },
        { templateId: 'legal_counsel', roleId: 'compliance_partner' },
        { templateId: 'legal_counsel', roleId: 'litigation_lawyer' },
      ];

      for (const { templateId, roleId } of expectedDeepRoles) {
        const tmpl = PRESET_GROUP_TEMPLATES.find((t) => t.id === templateId)!;
        expect(tmpl).toBeDefined();
        const role = tmpl.members.find((m) => m.id === roleId)!;
        expect(role).toBeDefined();
        expect(role.model).toBe('gemini-4-latest');
      }

      const allMembers = PRESET_GROUP_TEMPLATES.flatMap((t) => t.members);
      const gemini4Members = allMembers.filter((m) => m.model === 'gemini-4-latest');
      const flashMembers = allMembers.filter((m) => m.model === 'gemini-flash-latest');
      expect(gemini4Members).toHaveLength(11);
      expect(flashMembers).toHaveLength(11);
      expect(allMembers).toHaveLength(22);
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
        model: 'gemini-4-latest',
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

      // For agent_dev: m1 (user), m2 (pm), m3 (arch) are all non-self, merged into 1 user turn with 3 separate XML parts
      expect(devReq.body.contents).toHaveLength(1);
      expect(devReq.body.contents[0].role).toBe('user');
      expect(devReq.body.contents[0].parts).toHaveLength(3);
      expect(devReq.body.contents[0].parts[0].text).toContain('<host_request>');
      expect(devReq.body.contents[0].parts[0].text).toContain(
        '大家讨论一下新版边缘网关的技术选型。'
      );
      expect(devReq.body.contents[0].parts[1].text).toContain(
        '<peer_report speaker="产品经理" role="需求与体验设计" status="ok">'
      );
      expect(devReq.body.contents[0].parts[1].text).toContain(
        '我认为第一优先级是响应速度和用户无感加载。'
      );
      expect(devReq.body.contents[0].parts[2].text).toContain(
        '<peer_report speaker="首席架构师" role="系统高可用架构" status="ok">'
      );
      expect(devReq.body.contents[0].parts[2].text).toContain(
        '我们应该考虑 Cloudflare Workers 的 V8 isolate 资源隔离。'
      );
    });

    it('merges adjacent user turns and adjacent model turns using separate parts[] to enforce strict alternation', () => {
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
      // m1 (user) -> role: user (1 part)
      // m2 (arch) + m3 (arch) -> adjacent self -> merged into 1 role: model (2 parts)
      // m4 (user) + m5 (pm) -> adjacent non-self -> merged into 1 role: user (2 parts)
      const archReq = buildGeminiGroupChatRequest(session, mockMembers[1]);
      expect(archReq.body.contents).toHaveLength(3);
      expect(archReq.body.contents[0].role).toBe('user');
      expect(archReq.body.contents[0].parts[0].text).toContain('<host_request>');
      expect(archReq.body.contents[1].role).toBe('model');
      expect(archReq.body.contents[1].parts).toHaveLength(2);
      expect(archReq.body.contents[1].parts[0].text).toBe('我的观点A。');
      expect(archReq.body.contents[1].parts[1].text).toBe('我的观点B（紧接着补充）。');
      expect(archReq.body.contents[2].role).toBe('user');
      expect(archReq.body.contents[2].parts).toHaveLength(2);
      expect(archReq.body.contents[2].parts[0].text).toContain('<host_request>');
      expect(archReq.body.contents[2].parts[0].text).toContain('第二个问题。');
      expect(archReq.body.contents[2].parts[1].text).toContain(
        '<peer_report speaker="产品经理" status="ok">'
      );
      expect(archReq.body.contents[2].parts[1].text).toContain('产品视角。');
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

    it('injects thinkingConfig with Gemini 3 thinkingLevel across all 4 tiers and migrates legacy members', () => {
      const session = createGroupChatSessionFromTemplate('tech_review');
      const arch = session.members.find((m) => m.thinkingEnabled)!;
      const req = buildGeminiGroupChatRequest(session, arch);
      expect(req.body.generationConfig.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'HIGH',
      });

      expect(
        buildGeminiGroupChatRequest(session, { ...arch, thinkingLevel: 'low' }).body
          .generationConfig.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' });

      expect(
        buildGeminiGroupChatRequest(session, { ...arch, thinkingLevel: 'medium' }).body
          .generationConfig.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'MEDIUM' });

      expect(
        buildGeminiGroupChatRequest(session, { ...arch, thinkingLevel: 'xhigh' }).body
          .generationConfig.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'XHIGH' });

      expect(
        buildGeminiGroupChatRequest(session, {
          ...arch,
          thinkingLevel: 'invalid' as GroupAgentMember['thinkingLevel'],
        }).body.generationConfig.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' });

      // Storage migration preserves valid thinkingLevel and defaults missing/corrupt to 'high'
      const stored = JSON.stringify([
        {
          id: 's-thinking-mig',
          templateId: 'tech_review',
          members: [
            { id: 'm-legacy', name: 'Legacy', thinkingEnabled: true },
            { id: 'm-xhigh', name: 'XHigh', thinkingEnabled: true, thinkingLevel: 'xhigh' },
            { id: 'm-corrupt', name: 'Corrupt', thinkingEnabled: true, thinkingLevel: 'bad' },
          ],
          messages: [],
        },
      ]);
      const loaded = loadGroupChatSessionsFromStorage({
        getItem: () => stored,
        setItem: vi.fn(),
      });
      expect(loaded[0].members.map((m) => ({ id: m.id, thinkingLevel: m.thinkingLevel }))).toEqual([
        { id: 'm-legacy', thinkingLevel: 'high' },
        { id: 'm-xhigh', thinkingLevel: 'xhigh' },
        { id: 'm-corrupt', thinkingLevel: 'high' },
      ]);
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
      expect(compliance.systemPrompt).toContain('高危-高');
      expect(compliance.systemPrompt).not.toContain('防全员看空误杀');
      expect(compliance.model).toBe('gemini-4-latest');
      expect(compliance.thinkingEnabled).toBe(true);
    });

    it('uses elastic non-padded 0~100 quantitative risk scoring mapped to 9 tiers and finance-specific search anchors on stock_risk', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      const forensic = riskSession.members[0];
      const compliance = riskSession.members[3];

      const auditReq = buildGeminiGroupChatRequest(riskSession, forensic, {
        blindBatchId: 'batch_9tier',
        turnContext: { phase: 'audit', currentRound: 1, maxRounds: 1, isFinalTurn: false },
      });
      const auditSys = auditReq.body.systemInstruction?.parts[0].text || '';
      expect(auditSys).toContain('150~600');
      expect(auditSys).toContain('0~5 条');
      expect(auditSys).toContain('严禁把常规波动硬凑成风险要点');
      expect(auditSys).toContain('0~100');
      expect(auditSys).toContain('最新财报');
      expect(auditSys).toContain('问询函');
      expect(auditSys).toContain('质押与减持');
      expect(auditSys).toContain('本维度风险分');
      expect(auditSys).not.toContain('严禁习惯性折中');

      const synthReq = buildGeminiGroupChatRequest(riskSession, compliance, {
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });
      const synthSys = synthReq.body.systemInstruction?.parts[0].text || '';
      const synthTail = synthReq.body.contents
        .flatMap((c) => c.parts.map((p) => p.text))
        .join('\n');

      expect(synthSys).toContain('600~900');
      expect(synthSys).toContain('财务 30% + 债务流动性 30% + 合规监管 25% + 商业做空 15%');
      expect(synthSys).toContain('0~10 低危-低');
      expect(synthSys).toContain('31~42 中危-低');
      expect(synthSys).toContain('66~77 高危-低');
      expect(synthSys).toContain('90~100 高危-高');
      expect(synthSys).toContain('保底 ≥75');
      expect(synthSys).toContain('0~30');
      expect(synthSys).toContain('先独立完成合规、监管问询、立案诉讼与舆情联网核查');
      expect(synthSys).not.toContain('严禁机械折中为「中危」');
      expect(synthTail).toContain('0~100');
      expect(synthTail).toContain('9 档');
    });

    it('enforces off-balance-sheet tunneling detection, broad negative scans, and abnormal transaction penetration on stock_risk', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      const forensic = riskSession.members.find((m) => m.id === 'forensic_accountant')!;
      const shortSeller = riskSession.members.find((m) => m.id === 'short_seller')!;
      const compliance = riskSession.members.find((m) => m.id === 'compliance_intel')!;

      // 1. Role prompts cover off-balance-sheet tunneling & related-party desensitization
      expect(forensic.systemPrompt).toContain('关联交易非关联化');
      expect(shortSeller.systemPrompt).toContain('表外截留商业机会');
      expect(shortSeller.systemPrompt).toContain('股权转让交易对手与定价公允性');
      expect(compliance.systemPrompt).toContain('利益输送');
      expect(compliance.systemPrompt).toContain('近亲属/前配偶/离岸壳');

      // 2. Round 1 search instruction mandates dual-track broad negative/governance scan (stock_risk only)
      const auditReq = buildGeminiGroupChatRequest(riskSession, shortSeller, {
        blindBatchId: 'batch_tunneling',
        turnContext: { phase: 'audit', currentRound: 1, maxRounds: 2, isFinalTurn: false },
      });
      const auditSys = auditReq.body.systemInstruction?.parts[0].text || '';
      expect(auditSys).toContain('双轨检索');
      expect(auditSys).toContain('强制广谱负面与治理穿透扫描');
      expect(auditSys).toContain('不限定单一年份');
      expect(auditSys).toContain('利益输送');

      // 3. Round 2+ rebuttal mandates abnormal transaction penetration & blind-spot scan
      const rebuttalReq = buildGeminiGroupChatRequest(riskSession, shortSeller, {
        turnContext: { phase: 'rebuttal', currentRound: 2, maxRounds: 3, isFinalTurn: false },
      });
      const rebuttalSys = rebuttalReq.body.systemInstruction?.parts[0].text || '';
      const rebuttalTail = rebuttalReq.body.contents
        .flatMap((c) => c.parts.map((p) => p.text))
        .join('\n');
      expect(rebuttalSys).toContain('异常交易穿透与盲区补扫');
      expect(rebuttalSys).toContain('严禁把前序一笔带过的股权转让');
      expect(rebuttalSys).toContain('交易对手实控人及对价公允性');
      expect(rebuttalTail).toContain('未穿透的股权转让/表外投资/大客户交易对手');

      // 4. Synthesis elevates tunneling / related-party desensitization to non-offsettable integrity red line
      const synthReq = buildGeminiGroupChatRequest(riskSession, compliance, {
        turnContext: { phase: 'synthesis', currentRound: 3, maxRounds: 3, isFinalTurn: true },
      });
      const synthSys = synthReq.body.systemInstruction?.parts[0].text || '';
      expect(synthSys).toContain('关联交易非关联化实锤');
      expect(synthSys).toContain('任何表内现金流或缓释均不可冲抵');
    });

    it('injects stage-aware budgets, anti-repetition rules, and generalized search verification by turnContext phase', () => {
      const techSession = createGroupChatSessionFromTemplate('tech_review');
      const pm = techSession.members[0];
      const arch = techSession.members[1];

      // 1. audit phase on audit_synthesis Round 1 (standard non-stock_risk): 250~400 budget, no [NEXT: solicitation
      const auditReq = buildGeminiGroupChatRequest(techSession, pm, {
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

      // 3. rebuttal phase (Round 2):
      // phased_debate keeps 150~300 budget, documents [PASS] & [CONSENSUS]
      const debateRebuttalReq = buildGeminiGroupChatRequest(
        debateSession,
        debateSession.members[0],
        {
          turnContext: { phase: 'rebuttal', currentRound: 2, maxRounds: 2, isFinalTurn: false },
        }
      );
      const debateRebuttalSys = debateRebuttalReq.body.systemInstruction?.parts[0].text || '';
      expect(debateRebuttalSys).toContain('150~300');
      expect(debateRebuttalSys).toContain('[PASS]');
      expect(debateRebuttalSys).toContain('[CONSENSUS]');

      // audit_synthesis (stock_risk & tech_review) allocates 250~500 budget, lifts Round 1 turf bans, and omits [PASS]/[CONSENSUS]
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      const riskRebuttalReq = buildGeminiGroupChatRequest(riskSession, riskSession.members[0], {
        turnContext: { phase: 'rebuttal', currentRound: 2, maxRounds: 2, isFinalTurn: false },
      });
      const riskRebuttalSys = riskRebuttalReq.body.systemInstruction?.parts[0].text || '';
      const riskRebuttalTail = riskRebuttalReq.body.contents
        .flatMap((c) => c.parts.map((p) => p.text))
        .join('\n');
      expect(riskRebuttalSys).toContain('250~500');
      expect(riskRebuttalSys).toContain('解除第 1 轮职责禁区');
      expect(riskRebuttalSys).not.toContain('[PASS]');
      expect(riskRebuttalSys).not.toContain('[CONSENSUS]');
      expect(riskRebuttalSys).toContain('最新风险分');
      expect(riskRebuttalSys).toContain('最新评级');
      expect(riskRebuttalTail).toContain('最新风险分');
      expect(riskRebuttalTail).toContain('最新评级');

      const techRebuttalReq = buildGeminiGroupChatRequest(techSession, pm, {
        turnContext: { phase: 'rebuttal', currentRound: 2, maxRounds: 2, isFinalTurn: false },
      });
      const techRebuttalSys = techRebuttalReq.body.systemInstruction?.parts[0].text || '';
      expect(techRebuttalSys).toContain('250~500');
      expect(techRebuttalSys).toContain('解除第 1 轮职责禁区');
      expect(techRebuttalSys).not.toContain('[PASS]');
      expect(techRebuttalSys).not.toContain('[CONSENSUS]');

      // 4. synthesis phase on standard audit_synthesis: 500~800 budget, forbids [NEXT
      const synthReq = buildGeminiGroupChatRequest(techSession, arch, {
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });
      const synthSys = synthReq.body.systemInstruction?.parts[0].text || '';
      expect(synthSys).toContain('500~800');
      expect(synthSys).toMatch(/严禁在末尾输出\s*\[NEXT|不要在末尾输出\s*\[NEXT|严禁输出\s*\[NEXT/);

      // 5. generalized search verification for non-stock templates
      const techSearchReq = buildGeminiGroupChatRequest(techSession, {
        ...techSession.members[0],
        searchEnabled: true,
      });
      const techSys = techSearchReq.body.systemInstruction?.parts[0].text || '';
      expect(techSys).toContain('实时联网搜索');
      expect(techSys).toContain('未检索到公开异常');
      expect(techSys).not.toContain('最新财报数据');
    });

    it('guards synthesizer in Round 1 audit against premature synthesis and enforces physical blindBatchId isolation', () => {
      // 4 audit_synthesis templates: stock_risk, tech_review, stock_analysis, legal_counsel
      const templateIds = ['stock_risk', 'tech_review', 'stock_analysis', 'legal_counsel'] as const;

      for (const tId of templateIds) {
        const session = createGroupChatSessionFromTemplate(tId, {
          maxAutoRounds: 2,
          messages: [
            {
              id: 'u1',
              senderType: 'user',
              senderName: '主持人',
              content: '议题排查',
              timestamp: 1000,
            },
            {
              id: 'm1_batch',
              senderType: 'agent',
              agentId: 'other_agent',
              senderName: '同批次成员',
              batchId: 'batch_r1',
              content: '同批次秘密报告',
              timestamp: 1100,
            },
          ],
        });
        const synth = resolveSessionSynthesizer(session)!;
        expect(synth).toBeDefined();

        const req = buildGeminiGroupChatRequest(session, synth, {
          blindBatchId: 'batch_r1',
          turnContext: { phase: 'audit', currentRound: 1, maxRounds: 2, isFinalTurn: false },
        });

        // Physical blindBatchId isolation: sibling batch reports are excluded
        const contentsText = req.body.contents
          .flatMap((c) => c.parts.map((p) => p.text))
          .join('\n');
        expect(contentsText).not.toContain('同批次秘密报告');

        // Instructions forbid premature summary/verdict
        const sysText = req.body.systemInstruction?.parts[0].text || '';
        expect(sysText).toMatch(/严禁/);
        expect(sysText).toMatch(/暂不汇总/);
        expect(sysText).toMatch(/非终审收口/);
        expect(contentsText).toMatch(/严禁/);
        expect(contentsText).toMatch(/非终审收口/);

        if (tId === 'stock_risk') {
          expect(synth.systemPrompt).toContain('反证');
          expect(synth.systemPrompt).toContain('缓释');
          expect(synth.systemPrompt).toContain('高危/中危/低危');
          expect(synth.systemPrompt).toContain('高危-高');
          expect(synth.systemPrompt).not.toContain('防全员看空误杀');
        }
      }
    });

    it('differentiates synthesis prompt between 1-round fast path and multi-round cross-audit calibration', () => {
      const riskSession1 = createGroupChatSessionFromTemplate('stock_risk', { maxAutoRounds: 1 });
      const synth1 = resolveSessionSynthesizer(riskSession1)!;
      const req1 = buildGeminiGroupChatRequest(riskSession1, synth1, {
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });
      const sys1 = req1.body.systemInstruction?.parts[0].text || '';
      expect(sys1).toContain('先独立完成合规、监管问询、立案诉讼与舆情联网核查');

      const riskSession2 = createGroupChatSessionFromTemplate('stock_risk', { maxAutoRounds: 2 });
      const synth2 = resolveSessionSynthesizer(riskSession2)!;
      const req2 = buildGeminiGroupChatRequest(riskSession2, synth2, {
        turnContext: { phase: 'synthesis', currentRound: 2, maxRounds: 2, isFinalTurn: true },
      });
      const sys2 = req2.body.systemInstruction?.parts[0].text || '';
      const tail2 = req2.body.contents.flatMap((c) => c.parts.map((p) => p.text)).join('\n');
      expect(sys2).toContain('合规维度交叉校准');
      expect(sys2).not.toContain('先独立完成合规、监管问询、立案诉讼与舆情联网核查');
      expect(tail2).toContain('第 1 轮');
      expect(tail2).toContain('第 2 轮');
    });

    it('requires stock_risk closing synthesis and summary to open Line 1 with final grade and composite score before dimension details', () => {
      const riskSession1 = createGroupChatSessionFromTemplate('stock_risk', { maxAutoRounds: 1 });
      const synth1 = resolveSessionSynthesizer(riskSession1)!;
      const req1 = buildGeminiGroupChatRequest(riskSession1, synth1, {
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });
      const sys1 = req1.body.systemInstruction?.parts[0].text || '';
      const tail1 = req1.body.contents.flatMap((c) => c.parts.map((p) => p.text)).join('\n');

      expect(sys1).not.toContain('0. **合规维度');
      expect(sys1).toContain('【终审定级：');
      expect(sys1).toContain('综合风险分：');
      expect(sys1.indexOf('【终审定级：')).toBeLessThan(sys1.indexOf('各维度核心发现速览'));
      expect(tail1).toContain('【终审定级：');
      expect(tail1).toContain('综合风险分：');

      const riskSession2 = createGroupChatSessionFromTemplate('stock_risk', { maxAutoRounds: 2 });
      const synth2 = resolveSessionSynthesizer(riskSession2)!;
      const req2 = buildGeminiGroupChatRequest(riskSession2, synth2, {
        turnContext: { phase: 'synthesis', currentRound: 2, maxRounds: 2, isFinalTurn: true },
      });
      const sys2 = req2.body.systemInstruction?.parts[0].text || '';
      const tail2 = req2.body.contents.flatMap((c) => c.parts.map((p) => p.text)).join('\n');

      expect(sys2).not.toContain('0. **合规维度');
      expect(sys2).toContain('【终审定级：');
      expect(sys2).toContain('综合风险分：');
      expect(sys2.indexOf('【终审定级：')).toBeLessThan(sys2.indexOf('各维度核心发现速览'));
      expect(tail2).toContain('【终审定级：');
      expect(tail2).toContain('综合风险分：');

      const summaryReq = buildGeminiGroupChatRequest(riskSession1, synth1, {
        isSummary: true,
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });
      const summarySys = summaryReq.body.systemInstruction?.parts[0].text || '';
      const summaryTail = summaryReq.body.contents
        .flatMap((c) => c.parts.map((p) => p.text))
        .join('\n');
      expect(summarySys).not.toContain('0. **合规维度');
      expect(summarySys).toContain('【终审定级：');
      expect(summarySys).toContain('综合风险分：');
      expect(summaryTail).toContain('【终审定级：');
      expect(summaryTail).toContain('综合风险分：');

      // Non-stock_risk summary remains untouched
      const techSession = createGroupChatSessionFromTemplate('tech_review');
      const techSummaryReq = buildGeminiGroupChatRequest(
        techSession,
        resolveSessionSynthesizer(techSession)!,
        {
          isSummary: true,
          turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
        }
      );
      const techSummaryTail = techSummaryReq.body.contents
        .flatMap((c) => c.parts.map((p) => p.text))
        .join('\n');
      expect(techSummaryTail).not.toContain('综合风险分');
    });

    it('escapes XML attributes, wraps <final_verdict> and failed batch reports, and always appends <turn_directive> when turnContext is provided', () => {
      const session: GroupChatSession = {
        id: 'session_xml_escape',
        title: 'XML 转义与失败传递',
        templateId: 'stock_risk',
        orchestrationMode: 'audit_synthesis',
        synthesizerAgentId: 'agent_arch',
        topic: '风险排查',
        maxAutoRounds: 1,
        maxTokens: 4096,
        members: mockMembers,
        messages: [
          {
            id: 'u1',
            senderType: 'user',
            senderName: '主持人',
            content: '排查 A 公司',
            timestamp: 1000,
          },
          {
            id: 'a1',
            senderType: 'agent',
            agentId: 'custom_1',
            senderName: 'A&B "Lead"',
            senderRole: 'Risk <1>',
            batchId: 'batch_1',
            content: '发现关联交易异常。',
            timestamp: 2000,
          },
          {
            id: 'a2',
            senderType: 'agent',
            agentId: 'custom_2',
            senderName: '债务风控',
            senderRole: '流动性',
            batchId: 'batch_1',
            isError: true,
            content: '[Error]: HTTP 429 Too Many Requests',
            timestamp: 2100,
          },
          {
            id: 'a3',
            senderType: 'agent',
            agentId: 'non_batch_err',
            senderName: '普通错误',
            isError: true,
            content: '[Error]: ignored non-batch error',
            timestamp: 2200,
          },
          {
            id: 'v1',
            senderType: 'agent',
            agentId: 'agent_pm',
            senderName: '总评官',
            senderRole: '综合裁判',
            phase: 'synthesis',
            content: '第一轮综合结论：中危。',
            timestamp: 2500,
          },
        ],
        createdAt: 1000,
        updatedAt: 2500,
      };

      const req = buildGeminiGroupChatRequest(session, mockMembers[1], {
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });

      expect(req.body.contents).toHaveLength(1);
      expect(req.body.contents[0].role).toBe('user');
      const parts = req.body.contents[0].parts.map((p) => p.text);
      expect(parts).toHaveLength(5); // host_request + escaped peer_report(ok) + peer_report(failed) + final_verdict + turn_directive
      expect(parts[1]).toContain('speaker="A&amp;B &quot;Lead&quot;"');
      expect(parts[1]).toContain('role="Risk &lt;1&gt;"');
      expect(parts[1]).toContain('status="ok"');
      expect(parts[2]).toContain('speaker="债务风控"');
      expect(parts[2]).toContain('status="failed"');
      expect(parts[2]).toContain('HTTP 429');
      expect(parts.join('\n')).not.toContain('ignored non-batch error');
      expect(parts[3]).toContain('<final_verdict speaker="总评官" role="综合裁判">');
      expect(parts[4]).toMatch(/^<turn_directive phase="synthesis" round="1\/1"/);
    });

    it('enforces physical blind isolation via blindBatchId across multi-turn follow-up while exposing batch reports to Reduce synthesizer', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      const [forensic, shortSeller, debtOfficer, compliance] = riskSession.members;

      const multiTurnSession: GroupChatSession = {
        ...riskSession,
        messages: [
          {
            id: 'u1',
            senderType: 'user',
            senderName: '主持人',
            content: '排查标的 A',
            timestamp: 1000,
          },
          {
            id: 'b1_f',
            senderType: 'agent',
            agentId: forensic.id,
            senderName: forensic.name,
            senderRole: forensic.roleTitle,
            batchId: 'batch_1',
            content: '第一批财务报告',
            timestamp: 1100,
          },
          {
            id: 'b1_v',
            senderType: 'agent',
            agentId: compliance.id,
            senderName: compliance.name,
            senderRole: compliance.roleTitle,
            phase: 'synthesis',
            content: '第一批终审收口',
            timestamp: 1200,
          },
          {
            id: 'u2',
            senderType: 'user',
            senderName: '主持人',
            content: '再对比竞品 B 的风险',
            timestamp: 2000,
          },
          {
            id: 'b2_f',
            senderType: 'agent',
            agentId: forensic.id,
            senderName: forensic.name,
            senderRole: forensic.roleTitle,
            batchId: 'batch_2',
            content: '第二批财务盲审：应收账款激增。',
            timestamp: 2100,
          },
          {
            id: 'b2_d',
            senderType: 'agent',
            agentId: debtOfficer.id,
            senderName: debtOfficer.name,
            senderRole: debtOfficer.roleTitle,
            batchId: 'batch_2',
            isError: true,
            content: '[Error]: HTTP 503 Timeout',
            timestamp: 2150,
          },
        ],
      };

      // Map specialist (shortSeller) with blindBatchId='batch_2': must NOT see batch_2 siblings, MUST keep batch_1 + final_verdict + u2
      const mapReq = buildGeminiGroupChatRequest(multiTurnSession, shortSeller, {
        blindBatchId: 'batch_2',
        turnContext: { phase: 'audit', currentRound: 1, maxRounds: 1, isFinalTurn: false },
      });
      const mapCombined = mapReq.body.contents
        .flatMap((c) => c.parts.map((p) => p.text))
        .join('\n');
      expect(mapCombined).toContain('第一批财务报告');
      expect(mapCombined).toContain('<final_verdict');
      expect(mapCombined).toContain('再对比竞品 B 的风险');
      expect(mapCombined).not.toContain('第二批财务盲审：应收账款激增。');
      expect(mapCombined).not.toContain('HTTP 503 Timeout');
      expect(mapCombined).toContain('blind="true"');

      // Reduce synthesizer (compliance) without blindBatchId: receives batch_2 ok + failed reports
      const reduceReq = buildGeminiGroupChatRequest(multiTurnSession, compliance, {
        turnContext: { phase: 'synthesis', currentRound: 1, maxRounds: 1, isFinalTurn: true },
      });
      const reduceCombined = reduceReq.body.contents
        .flatMap((c) => c.parts.map((p) => p.text))
        .join('\n');
      expect(reduceCombined).toContain('第二批财务盲审：应收账款激增。');
      expect(reduceCombined).toContain('status="failed"');
      expect(reduceCombined).toContain('HTTP 503 Timeout');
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
        model: 'gemini-4-latest',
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
        model: 'gemini-4-latest',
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

    it('parses and strips [PASS] and preserves full-roster execution without short-circuiting in audit_synthesis follow-up rounds', () => {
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

      // In audit_synthesis Round 2 (follow-up), all-pass does NOT short-circuit:
      // each specialist speaks, advancing to the designated synthesizer in 'synthesis' phase
      followUpState = advanceSpeakerQueue(followUpState, riskSession.members, { passed: true });
      expect(followUpState.queue[0]).toBe('short_seller');
      followUpState = advanceSpeakerQueue(followUpState, riskSession.members, {
        passed: true,
        reachedConsensus: true,
      });
      expect(followUpState.queue[0]).toBe('debt_risk_officer');
      followUpState = advanceSpeakerQueue(followUpState, riskSession.members, { passed: true });
      expect(followUpState.queue).toEqual(['compliance_intel']);
      expect(resolveTurnPhase(followUpState, followUpState.queue[0])).toBe('synthesis');

      // Synthesizer finishes closing verdict, ending the queue
      followUpState = advanceSpeakerQueue(followUpState, riskSession.members, {});
      expect(followUpState.queue).toEqual([]);

      // 3-round audit_synthesis: Round 2 does not stop on [CONSENSUS]/all-pass and advances to Round 3 with synthesizer in rebuttal
      let threeRoundState = buildAuditFollowUpQueue(riskSession.members, {
        maxRounds: 3,
        spokenCount: 4,
        synthesizerAgentId: 'compliance_intel',
      });
      expect(threeRoundState.currentRound).toBe(2);
      expect(threeRoundState.maxRounds).toBe(3);
      expect(threeRoundState.queue).toEqual([
        'forensic_accountant',
        'short_seller',
        'debt_risk_officer',
        'compliance_intel',
      ]);

      // All 4 members speak in Round 2 with passed/reachedConsensus
      threeRoundState = advanceSpeakerQueue(threeRoundState, riskSession.members, { passed: true });
      threeRoundState = advanceSpeakerQueue(threeRoundState, riskSession.members, {
        reachedConsensus: true,
      });
      threeRoundState = advanceSpeakerQueue(threeRoundState, riskSession.members, { passed: true });
      // In Round 2 of 3, compliance_intel is in 'rebuttal', not premature 'synthesis'
      expect(threeRoundState.queue).toEqual(['compliance_intel']);
      expect(resolveTurnPhase(threeRoundState, 'compliance_intel')).toBe('rebuttal');

      // Speaking advances into Round 3
      threeRoundState = advanceSpeakerQueue(threeRoundState, riskSession.members, {
        reachedConsensus: true,
      });
      expect(threeRoundState.currentRound).toBe(3);
      expect(threeRoundState.queue).toEqual([
        'forensic_accountant',
        'short_seller',
        'debt_risk_officer',
        'compliance_intel',
      ]);

      // Advance through Round 3 to compliance_intel tail synthesis
      threeRoundState = advanceSpeakerQueue(threeRoundState, riskSession.members, {});
      threeRoundState = advanceSpeakerQueue(threeRoundState, riskSession.members, {});
      threeRoundState = advanceSpeakerQueue(threeRoundState, riskSession.members, {});
      expect(threeRoundState.queue).toEqual(['compliance_intel']);
      expect(resolveTurnPhase(threeRoundState, 'compliance_intel')).toBe('synthesis');
    });

    it('preserves phased_debate [CONSENSUS] early termination and all-pass next-round blocking', () => {
      // phased_debate Round 2 immediately stops on reachedConsensus
      let debateRound2: SpeakerQueueState = {
        queue: ['agent_pm', 'agent_arch', 'agent_dev'],
        spokenInRound: [],
        currentRound: 2,
        maxRounds: 3,
        spokenCount: 3,
        maxTotalSpoken: 9,
        mode: 'discussion',
        orchestrationMode: 'phased_debate',
        consensusSignaled: false,
        roundSubstantiveCount: 0,
      };
      debateRound2 = advanceSpeakerQueue(debateRound2, mockMembers, { reachedConsensus: true });
      expect(debateRound2.queue).toEqual([]);

      // phased_debate blocks Round 3 when all Round 2 speakers pass (roundSubstantiveCount === 0)
      let debateRound2Pass: SpeakerQueueState = {
        queue: ['agent_pm', 'agent_arch'],
        spokenInRound: [],
        currentRound: 2,
        maxRounds: 3,
        spokenCount: 2,
        maxTotalSpoken: 6,
        mode: 'discussion',
        orchestrationMode: 'phased_debate',
        consensusSignaled: false,
        roundSubstantiveCount: 0,
      };
      debateRound2Pass = advanceSpeakerQueue(debateRound2Pass, mockMembers, { passed: true });
      debateRound2Pass = advanceSpeakerQueue(debateRound2Pass, mockMembers, { passed: true });
      expect(debateRound2Pass.queue).toEqual([]); // Round 3 blocked!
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

  describe('Map-Reduce Execution Plan, Batch Display Grouping & Preview Helpers', () => {
    it('resolves parallel_map_reduce for audit_synthesis templates and sequential for debate/@mention/follow-up/singleton', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');
      expect(
        resolveAuditExecutionPlan(riskSession, { mode: 'discussion', userText: '排查贵州茅台' })
      ).toEqual({
        kind: 'parallel_map_reduce',
        parallelAgentIds: ['forensic_accountant', 'short_seller', 'debt_risk_officer'],
        synthesizerAgentId: 'compliance_intel',
        followUpRounds: 0,
      });

      const risk3Rounds = createGroupChatSessionFromTemplate('stock_risk', { maxAutoRounds: 3 });
      expect(
        resolveAuditExecutionPlan(risk3Rounds, { mode: 'discussion', userText: '深挖风险' })
      ).toEqual({
        kind: 'parallel_map_reduce',
        parallelAgentIds: [
          'forensic_accountant',
          'short_seller',
          'debt_risk_officer',
          'compliance_intel',
        ],
        synthesizerAgentId: 'compliance_intel',
        followUpRounds: 2,
      });

      const risk2Rounds = createGroupChatSessionFromTemplate('stock_risk', { maxAutoRounds: 2 });
      expect(
        resolveAuditExecutionPlan(risk2Rounds, { mode: 'discussion', userText: '2轮风险复核' })
      ).toEqual({
        kind: 'parallel_map_reduce',
        parallelAgentIds: [
          'forensic_accountant',
          'short_seller',
          'debt_risk_officer',
          'compliance_intel',
        ],
        synthesizerAgentId: 'compliance_intel',
        followUpRounds: 1,
      });

      const tech2Rounds = createGroupChatSessionFromTemplate('tech_review', { maxAutoRounds: 2 });
      expect(
        resolveAuditExecutionPlan(tech2Rounds, { mode: 'discussion', userText: '2轮架构评审' })
      ).toEqual({
        kind: 'parallel_map_reduce',
        parallelAgentIds: ['pm', 'arch', 'dev', 'qa'],
        synthesizerAgentId: 'arch',
        followUpRounds: 1,
      });

      const techSession = createGroupChatSessionFromTemplate('tech_review');
      expect(
        resolveAuditExecutionPlan(techSession, { mode: 'discussion', userText: '评审网关架构' })
      ).toEqual({
        kind: 'parallel_map_reduce',
        parallelAgentIds: ['pm', 'dev', 'qa'],
        synthesizerAgentId: 'arch',
        followUpRounds: 0,
      });

      // Sequential fallbacks
      const debateSession = createGroupChatSessionFromTemplate('debate');
      expect(
        resolveAuditExecutionPlan(debateSession, { mode: 'discussion', userText: '开始辩论' })
      ).toEqual({ kind: 'sequential' });

      expect(
        resolveAuditExecutionPlan(riskSession, {
          mode: 'discussion',
          userText: '请 @财务取证侦探 重点看一下存货',
        })
      ).toEqual({ kind: 'sequential' });

      expect(
        resolveAuditExecutionPlan(riskSession, { mode: 'discussion', isFollowUpRound: true })
      ).toEqual({ kind: 'sequential' });

      expect(resolveAuditExecutionPlan(riskSession, { mode: 'summary' })).toEqual({
        kind: 'sequential',
      });

      // Only 1 non-synthesizer enabled -> sequential
      const minimalRisk: GroupChatSession = {
        ...riskSession,
        members: riskSession.members.map((m) =>
          m.id === 'short_seller' || m.id === 'debt_risk_officer' ? { ...m, enabled: false } : m
        ),
      };
      expect(
        resolveAuditExecutionPlan(minimalRisk, { mode: 'discussion', userText: '排查标的' })
      ).toEqual({ kind: 'sequential' });
    });

    it('builds follow-up queue with synthesizer tail for 2 rounds and roster order for 3+ rounds, respecting disabled members', () => {
      const riskSession = createGroupChatSessionFromTemplate('stock_risk');

      // maxRounds = 2: tail-ordered [forensic, short, debt, compliance]
      const q2 = buildAuditFollowUpQueue(riskSession.members, {
        maxRounds: 2,
        spokenCount: 4,
        synthesizerAgentId: 'compliance_intel',
      });
      expect(q2).toEqual({
        queue: ['forensic_accountant', 'short_seller', 'debt_risk_officer', 'compliance_intel'],
        spokenInRound: [],
        currentRound: 2,
        maxRounds: 2,
        spokenCount: 4,
        maxTotalSpoken: 8,
        mode: 'discussion',
        orchestrationMode: 'audit_synthesis',
        synthesizerAgentId: 'compliance_intel',
        consensusSignaled: false,
        roundSubstantiveCount: 0,
      });

      // maxRounds = 3: roster order with maxTotalSpoken = 12
      const q3 = buildAuditFollowUpQueue(riskSession.members, {
        maxRounds: 3,
        spokenCount: 4,
        synthesizerAgentId: 'compliance_intel',
      });
      expect(q3).toEqual({
        queue: ['forensic_accountant', 'short_seller', 'debt_risk_officer', 'compliance_intel'],
        spokenInRound: [],
        currentRound: 2,
        maxRounds: 3,
        spokenCount: 4,
        maxTotalSpoken: 12,
        mode: 'discussion',
        orchestrationMode: 'audit_synthesis',
        synthesizerAgentId: 'compliance_intel',
        consensusSignaled: false,
        roundSubstantiveCount: 0,
      });

      // Disabled synthesizer fallback: when compliance_intel is disabled, resolveSessionSynthesizer selects debt_risk_officer
      const customMembers = riskSession.members.map((m) =>
        m.id === 'compliance_intel' ? { ...m, enabled: false } : m
      );
      const fallbackSynth = resolveSessionSynthesizer({
        members: customMembers,
        templateId: 'stock_risk',
        synthesizerAgentId: 'compliance_intel',
      });
      expect(fallbackSynth?.id).toBe('debt_risk_officer');

      const qDisabled = buildAuditFollowUpQueue(customMembers, {
        maxRounds: 2,
        spokenCount: 3,
        synthesizerAgentId: fallbackSynth?.id,
      });
      expect(qDisabled.queue).toEqual(['forensic_accountant', 'short_seller', 'debt_risk_officer']);
      expect(qDisabled.synthesizerAgentId).toBe('debt_risk_officer');
      expect(qDisabled.maxTotalSpoken).toBe(6);
    });

    it('groups consecutive parallel_batch messages and degrades 1-item batch to single', () => {
      const makeMsg = (overrides: Partial<GroupChatMessage>): GroupChatMessage => ({
        id: 'm',
        senderType: 'agent',
        senderName: '专家',
        content: '内容',
        timestamp: 1,
        ...overrides,
      });

      const messages: GroupChatMessage[] = [
        makeMsg({ id: 'u1', senderType: 'user', senderName: '主持人' }),
        makeMsg({ id: 'a1', agentId: 'f', batchId: 'b1' }),
        makeMsg({ id: 'a2', agentId: 's', batchId: 'b1' }),
        makeMsg({ id: 'a3', agentId: 'd', batchId: 'b1' }),
        makeMsg({ id: 'v1', agentId: 'c', phase: 'synthesis' }),
        makeMsg({ id: 'u2', senderType: 'user', senderName: '主持人' }),
        makeMsg({ id: 's1', agentId: 'f', batchId: 'b2_singleton' }),
      ];

      const grouped = groupMessagesForDisplay(messages);
      expect(grouped).toHaveLength(5);
      expect(grouped[0]).toMatchObject({ kind: 'single', index: 0 });
      expect(grouped[1]).toMatchObject({
        kind: 'parallel_batch',
        batchId: 'b1',
        startIndex: 1,
      });
      if (grouped[1].kind === 'parallel_batch') {
        expect(grouped[1].messages.map((m) => m.id)).toEqual(['a1', 'a2', 'a3']);
      }
      expect(grouped[2]).toMatchObject({ kind: 'single', index: 4 });
      expect(grouped[3]).toMatchObject({ kind: 'single', index: 5 });
      expect(grouped[4]).toMatchObject({ kind: 'single', index: 6 }); // singleton batch degrades to single
    });

    it('extracts concise audit preview line from bold headings, bullet markers, plain text, or thinking fallback', () => {
      expect(
        extractAuditPreviewLine(
          '**【应收账款异动】** 2025年三季报应收占营收升至 42%。\n**【存货减值】** 库龄超 1 年占比上升。'
        )
      ).toBe('存货减值');

      expect(extractAuditPreviewLine('**毛利率背离同行**\n同行均值 28%，该公司 45%。')).toBe(
        '毛利率背离同行'
      );

      const longLine =
        '这是一个超过六十个字符的纯文本风险分析段落开篇内容用来测试截断边界是否准确无误';
      const plainPreview = extractAuditPreviewLine(longLine);
      expect(plainPreview.length).toBeLessThanOrEqual(63);
      expect(plainPreview).toContain('这是一个超过六十个字符');

      expect(extractAuditPreviewLine('', '**检索三季报应收科目**\n正在分析...')).toBe(
        '检索三季报应收科目'
      );
      expect(extractAuditPreviewLine('', '')).toBe('');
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

    it('migrates stored session members from gemini-pro-latest (including surrounding whitespace) to gemini-4-latest while keeping messages[].model and other models intact', () => {
      const storedPayload = JSON.stringify([
        {
          id: 'legacy_session_models',
          title: '历史会话模型迁移测试',
          templateId: 'tech_review',
          orchestrationMode: 'audit_synthesis',
          synthesizerAgentId: 'arch',
          topic: '架构迁移',
          maxAutoRounds: 1,
          maxTokens: 4096,
          members: [
            {
              id: 'arch_exact',
              name: '标准架构师',
              roleTitle: '架构师',
              avatarColor: '',
              systemPrompt: '',
              model: 'gemini-pro-latest',
              thinkingEnabled: true,
              enabled: true,
            },
            {
              id: 'arch_spaced',
              name: '带前后空格架构师',
              roleTitle: '架构师',
              avatarColor: '',
              systemPrompt: '',
              model: '  gemini-pro-latest  ',
              thinkingEnabled: true,
              enabled: true,
            },
            {
              id: 'pm_flash',
              name: '产品经理',
              roleTitle: '产品',
              avatarColor: '',
              systemPrompt: '',
              model: 'gemini-flash-latest',
              thinkingEnabled: false,
              enabled: true,
            },
            {
              id: 'custom_agent',
              name: '自定义模型成员',
              roleTitle: '外援专家',
              avatarColor: '',
              systemPrompt: '',
              model: 'claude-3-5-sonnet-20241022',
              isCustomModel: true,
              thinkingEnabled: false,
              enabled: true,
            },
            {
              id: 'fallback_agent',
              name: '无模型成员',
              roleTitle: '未指定',
              avatarColor: '',
              systemPrompt: '',
              model: '',
              thinkingEnabled: false,
              enabled: true,
            },
          ],
          messages: [
            {
              id: 'msg_historical_1',
              senderType: 'agent',
              agentId: 'arch_exact',
              senderName: '标准架构师',
              model: 'gemini-pro-latest',
              content: '历史生成的架构审查意见。',
              timestamp: 1000,
            },
            {
              id: 'msg_historical_2',
              senderType: 'agent',
              agentId: 'pm_flash',
              senderName: '产品经理',
              model: 'gemini-flash-latest',
              content: '历史生成的产品需求。',
              timestamp: 2000,
            },
          ],
          createdAt: 1000,
          updatedAt: 2000,
        },
      ]);

      const mockStorage = {
        getItem: vi.fn().mockReturnValue(storedPayload),
        setItem: vi.fn(),
      };

      const loaded = loadGroupChatSessionsFromStorage(mockStorage);
      expect(loaded).toHaveLength(1);
      const session = loaded[0];

      // Verify member migrations
      const exactMember = session.members.find((m) => m.id === 'arch_exact')!;
      expect(exactMember).toBeDefined();
      expect(exactMember.model).toBe('gemini-4-latest');

      const spacedMember = session.members.find((m) => m.id === 'arch_spaced')!;
      expect(spacedMember).toBeDefined();
      expect(spacedMember.model).toBe('gemini-4-latest');

      // Verify other models remain untouched
      const flashMember = session.members.find((m) => m.id === 'pm_flash')!;
      expect(flashMember).toBeDefined();
      expect(flashMember.model).toBe('gemini-flash-latest');

      const customMember = session.members.find((m) => m.id === 'custom_agent')!;
      expect(customMember).toBeDefined();
      expect(customMember.model).toBe('claude-3-5-sonnet-20241022');

      const fallbackMember = session.members.find((m) => m.id === 'fallback_agent')!;
      expect(fallbackMember).toBeDefined();
      expect(fallbackMember.model).toBe('gemini-flash-latest');

      // Verify historical messages[].model are NOT mutated
      expect(session.messages).toHaveLength(2);
      expect(session.messages[0].model).toBe('gemini-pro-latest');
      expect(session.messages[1].model).toBe('gemini-flash-latest');
    });

    it('reuses or replaces empty sessions when clicking preset templates instead of unconditionally creating duplicate empty sessions', () => {
      const emptyTech = createGroupChatSessionFromTemplate('tech_review', {
        id: 'sess_tech_empty',
      });

      // 1. Clicking same template on an already-empty session reuses it (no duplicate)
      const sameClick = resolveSessionForTemplateSelection(
        [emptyTech],
        emptyTech.id,
        'tech_review'
      );
      expect(sameClick.sessions).toHaveLength(1);
      expect(sameClick.activeSessionId).toBe('sess_tech_empty');

      // 2. Clicking a different template while active session is empty & untitled replaces it in-place
      const switchTemplate = resolveSessionForTemplateSelection(
        [emptyTech],
        emptyTech.id,
        'stock_risk'
      );
      expect(switchTemplate.sessions).toHaveLength(1);
      expect(switchTemplate.sessions[0].templateId).toBe('stock_risk');
      expect(switchTemplate.activeSessionId).toBe(switchTemplate.sessions[0].id);

      // 3. Active session has messages -> clicking a template creates a new empty session at top
      const chattedDebate = createGroupChatSessionFromTemplate('debate', {
        id: 'sess_debate_chatted',
        messages: [
          {
            id: 'm1',
            senderType: 'user',
            senderName: '主持人',
            content: '开始辩论',
            timestamp: 1000,
          },
        ],
      });
      const afterChatClick = resolveSessionForTemplateSelection(
        [chattedDebate],
        chattedDebate.id,
        'stock_risk'
      );
      expect(afterChatClick.sessions).toHaveLength(2);
      expect(afterChatClick.sessions[0].templateId).toBe('stock_risk');
      expect(afterChatClick.sessions[1].id).toBe('sess_debate_chatted');

      // 4. Switching back to chatted session and clicking stock_risk again reuses existing empty stock_risk (no duplicate)
      const emptyRiskId = afterChatClick.sessions[0].id;
      const reuseExisting = resolveSessionForTemplateSelection(
        afterChatClick.sessions,
        chattedDebate.id,
        'stock_risk'
      );
      expect(reuseExisting.sessions).toHaveLength(2);
      expect(reuseExisting.activeSessionId).toBe(emptyRiskId);

      // 5. Clicking another template while active empty session has custom title preserves custom-titled session
      const customTitledEmpty = createGroupChatSessionFromTemplate('legal_counsel', {
        id: 'sess_custom_empty',
        title: '合同专项预备场',
        isCustomTitle: true,
      });
      const preserveCustom = resolveSessionForTemplateSelection(
        [customTitledEmpty],
        customTitledEmpty.id,
        'stock_risk'
      );
      expect(preserveCustom.sessions).toHaveLength(2);
      expect(preserveCustom.sessions.some((s) => s.id === 'sess_custom_empty')).toBe(true);
      expect(preserveCustom.sessions[0].templateId).toBe('stock_risk');

      // 6. Active untouched empty session of template A + existing empty session of template B -> switches to B and prunes abandoned A
      const abandonedEmptyA = createGroupChatSessionFromTemplate('tech_review', {
        id: 'sess_abandoned_a',
      });
      const existingEmptyB = createGroupChatSessionFromTemplate('stock_risk', {
        id: 'sess_existing_b',
      });
      const pruneAbandoned = resolveSessionForTemplateSelection(
        [abandonedEmptyA, existingEmptyB, chattedDebate],
        abandonedEmptyA.id,
        'stock_risk'
      );
      expect(pruneAbandoned.activeSessionId).toBe('sess_existing_b');
      expect(pruneAbandoned.sessions.map((s) => s.id)).toEqual([
        'sess_existing_b',
        'sess_debate_chatted',
      ]);

      // Verify AgentGroupChatView wires resolveSessionForTemplateSelection
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('resolveSessionForTemplateSelection');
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

    it('App.tsx and DiscoverWorkspaceStage.tsx wire AgentGroupChatView lazy loading and subview navigation', () => {
      const appRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
      const stageRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/DiscoverWorkspaceStage.tsx'),
        'utf-8'
      );
      expect(stageRaw).toContain(
        "const AgentGroupChatView = lazy(() => import('./AgentGroupChatView'));"
      );
      expect(appRaw).toContain('<DiscoverWorkspaceStage');
      expect(appRaw).toContain('onMobileBack={handleMobileBack}');
      expect(stageRaw).toMatch(
        /<AgentGroupChatView[\s\S]*?key=\{builtinReloadKeys\.agentGroupChat\}[\s\S]*?adminKey=\{adminKey\}[\s\S]*?onMobileBack=\{onMobileBack\}/
      );
      expect(appRaw).toContain(
        "createInitialDiscoverWorkspace(rawSaved === 'playground' ? 'playground' : undefined)"
      );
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
      expect(viewRaw).toContain('groupChat.mobileInputPlaceholder');
      expect(viewRaw).toContain('groupChat.inputPlaceholder');
      expect(viewRaw).toContain('leading-6 md:leading-relaxed');
      expect(viewRaw).toContain('inputRef.current?.focus()');
      expect(viewRaw).toContain('min-h-full py-6');
      expect(viewRaw).not.toContain('min-h-[300px]');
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

    it('ParallelAuditGroupCard collapses by default, auto-expands on all-failed, adapts grid/tabs via ResizeObserver, and supports in-place retry & synthesis refresh', () => {
      const cardRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/chat/ParallelAuditGroupCard.tsx'),
        'utf-8'
      );
      expect(cardRaw).toContain('useState(false)');
      expect(cardRaw).toContain('every((m) => m.isError)');
      expect(cardRaw).toContain('ResizeObserver');
      expect(cardRaw).toContain('760');
      expect(cardRaw).toContain('parallelLayoutGrid');
      expect(cardRaw).toContain('parallelLayoutTabs');
      expect(cardRaw).toContain(
        "messages.length === 2 || messages.length === 4 ? 'grid-cols-2' : 'grid-cols-3'"
      );
      expect(cardRaw).toContain('extractAuditPreviewLine');
      expect(cardRaw).toContain('ThinkingBlock');
      expect(cardRaw).toContain('MarkdownContent');
      expect(cardRaw).toContain('GroundingSourcesBlock');
      expect(cardRaw).toContain('onRetryMessage');
      expect(cardRaw).toContain('onRegenerateSynthesis');
    });

    it('AgentGroupChatView orchestrates Map-Reduce parallel blind audits via Promise.allSettled, shared rAF, blindBatchId, and pre-batch-sliced in-place retry', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('resolveAuditExecutionPlan');
      expect(viewRaw).toContain('buildAuditFollowUpQueue');
      expect(viewRaw).toMatch(/plan\.followUpRounds\s*===\s*0/);
      expect(viewRaw).toContain('groupMessagesForDisplay');
      expect(viewRaw).toContain('ParallelAuditGroupCard');
      expect(viewRaw).toContain('speakingAgentIds');
      expect(viewRaw).toContain('groupChat.parallelSpeakingStatus');
      expect(viewRaw).toContain('Promise.allSettled');
      expect(viewRaw).toContain('blindBatchId:');
      expect(viewRaw).toContain('every((m) => m.isError)');
      expect(viewRaw).toContain('handleRetryBatchMessage');
      expect(viewRaw).toMatch(/messages\.slice\(0,\s*batchStartIdx\)/);
      expect(viewRaw).toContain('activeSession.maxAutoRounds');
      expect(viewRaw).toContain('ctx.insertIdx');
      // Verify no saveGroupChatSessionsToStorage inside while (true) SSE read loop
      const whileChunkLoop = viewRaw.match(
        /while\s*\(\s*true\s*\)\s*\{[\s\S]*?reader\.read\(\)[\s\S]*?if\s*\([^)]*done[^)]*\)\s*break;[\s\S]*?\n\s*\}/
      );
      expect(whileChunkLoop).not.toBeNull();
      expect(whileChunkLoop?.[0]).not.toContain('saveGroupChatSessionsToStorage');
    });

    it('isolates batch streaming by message ID via streamingMessageIds across multi-turn sessions', () => {
      const cardRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/chat/ParallelAuditGroupCard.tsx'),
        'utf-8'
      );
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('streamingMessageIds');
      expect(cardRaw).toContain('streamingMessageIds');
      expect(cardRaw).toContain('streamingMessageIds.includes(msg.id)');
    });

    it('builds scoped pre-synthesis context excluding stale verdict and later turns on regenerate, and patches sessions without resurrecting deleted ones', () => {
      const makeMsg = (overrides: Partial<GroupChatMessage>): GroupChatMessage => ({
        id: 'm',
        senderType: 'agent',
        senderName: '专家',
        content: '内容',
        timestamp: 1,
        ...overrides,
      });

      // Multi-turn session with batch_1 + stale verdict + batch_2 + later verdict
      const messages: GroupChatMessage[] = [
        makeMsg({ id: 'u1', senderType: 'user', senderName: '主持人', content: '查 A' }),
        makeMsg({ id: 'b1_1', agentId: 'f', batchId: 'batch_1', content: '财务报告 A' }),
        makeMsg({ id: 'b1_2', agentId: 's', batchId: 'batch_1', content: '重试后的做空报告 A' }),
        makeMsg({
          id: 'v1_stale',
          agentId: 'c',
          phase: 'synthesis',
          content: '旧版存在缺口的收口结论',
        }),
        makeMsg({ id: 'u2', senderType: 'user', senderName: '主持人', content: '再查 B' }),
        makeMsg({ id: 'b2_1', agentId: 'f', batchId: 'batch_2', content: '财务报告 B' }),
        makeMsg({ id: 'v2', agentId: 'c', phase: 'synthesis', content: 'B 收口结论' }),
      ];

      const ctx = buildRegenerateSynthesisContext(messages, 'batch_1');
      expect(ctx).not.toBeNull();
      expect(ctx?.batchEndIdx).toBe(3);
      expect(ctx?.insertIdx).toBe(3);
      expect(ctx?.staleVerdictId).toBe('v1_stale');
      expect(ctx?.preSynthesisMessages.map((m) => m.id)).toEqual(['u1', 'b1_1', 'b1_2']);

      // 2-round case with Round 1 batch_1, Round 2 cross-audit turns, and stale verdict
      const multiRoundMessages: GroupChatMessage[] = [
        makeMsg({ id: 'u1', senderType: 'user', senderName: '主持人', content: '查 A' }),
        makeMsg({ id: 'b1_1', agentId: 'f', batchId: 'batch_1', content: '财务报告 A' }),
        makeMsg({ id: 'b1_2', agentId: 's', batchId: 'batch_1', content: '做空报告 A' }),
        makeMsg({ id: 'r2_1', agentId: 'f', phase: 'rebuttal', content: '财务交叉深挖' }),
        makeMsg({ id: 'r2_2', agentId: 's', phase: 'rebuttal', content: '做空交叉深挖' }),
        makeMsg({
          id: 'v1_stale',
          agentId: 'c',
          phase: 'synthesis',
          content: '旧版终审收口',
        }),
        makeMsg({ id: 'u2', senderType: 'user', senderName: '主持人', content: '再查 B' }),
        makeMsg({ id: 'b2_1', agentId: 'f', batchId: 'batch_2', content: '财务报告 B' }),
        makeMsg({ id: 'v2', agentId: 'c', phase: 'synthesis', content: 'B 收口结论' }),
      ];

      const multiCtx = buildRegenerateSynthesisContext(multiRoundMessages, 'batch_1');
      expect(multiCtx).not.toBeNull();
      expect(multiCtx?.batchEndIdx).toBe(3);
      expect(multiCtx?.insertIdx).toBe(5);
      expect(multiCtx?.staleVerdictId).toBe('v1_stale');
      expect(multiCtx?.preSynthesisMessages.map((m) => m.id)).toEqual([
        'u1',
        'b1_1',
        'b1_2',
        'r2_1',
        'r2_2',
      ]);

      // Variant with NO stale verdict in turn window: insertIdx points to turnWindowEnd and preSynthesisMessages retains Round 2
      const noVerdictMessages: GroupChatMessage[] = [
        makeMsg({ id: 'u1', senderType: 'user', senderName: '主持人', content: '查 A' }),
        makeMsg({ id: 'b1_1', agentId: 'f', batchId: 'batch_1', content: '财务报告 A' }),
        makeMsg({ id: 'b1_2', agentId: 's', batchId: 'batch_1', content: '做空报告 A' }),
        makeMsg({ id: 'r2_1', agentId: 'f', phase: 'rebuttal', content: '财务交叉深挖' }),
        makeMsg({ id: 'r2_2', agentId: 's', phase: 'rebuttal', content: '做空交叉深挖' }),
        makeMsg({ id: 'u2', senderType: 'user', senderName: '主持人', content: '再查 B' }),
        makeMsg({ id: 'b2_1', agentId: 'f', batchId: 'batch_2', content: '财务报告 B' }),
      ];
      const noVerdictCtx = buildRegenerateSynthesisContext(noVerdictMessages, 'batch_1');
      expect(noVerdictCtx).not.toBeNull();
      expect(noVerdictCtx?.batchEndIdx).toBe(3);
      expect(noVerdictCtx?.insertIdx).toBe(5);
      expect(noVerdictCtx?.staleVerdictId).toBeUndefined();
      expect(noVerdictCtx?.preSynthesisMessages.map((m) => m.id)).toEqual([
        'u1',
        'b1_1',
        'b1_2',
        'r2_1',
        'r2_2',
      ]);

      // patchSessionMessagesIfPresent preserves concurrent topic edits and never resurrects deleted sessions
      const s1 = createGroupChatSessionFromTemplate('stock_risk', {
        id: 'sess_1',
        topic: '用户编辑后的新议题',
        messages: [makeMsg({ id: 'b1_1', content: '' })],
      });
      const patchMap = new Map<string, Partial<GroupChatMessage>>([
        ['b1_1', { content: '更新后的报告', latencyMs: 1200 }],
      ]);

      const patched = patchSessionMessagesIfPresent([s1], 'sess_1', patchMap);
      expect(patched[0].topic).toBe('用户编辑后的新议题');
      expect(patched[0].messages[0].content).toBe('更新后的报告');

      // Deleted session must not be resurrected
      const afterDelete = patchSessionMessagesIfPresent([], 'sess_1', patchMap);
      expect(afterDelete).toEqual([]);

      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('handleRegenerateBatchSynthesis');
      expect(viewRaw).toContain('buildRegenerateSynthesisContext');
    });

    it('guards concurrent runs with runIdRef, aborts streams on delete/unmount, and handles in-stream SSE errorMessage', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('runIdRef');
      expect(viewRaw).toContain('activeStreamingSessionIdRef');
      expect(viewRaw).toContain('delta.errorMessage');
      expect(viewRaw).toContain('decoder.decode()');
      // Verify unmount cleanup aborts active controller
      expect(viewRaw).toMatch(
        /useEffect\(\s*\(\)\s*=>\s*\{\s*return\s*\(\)\s*=>\s*\{[\s\S]*?abortControllerRef\.current\?\.abort\(\)/
      );
      // Verify handleDeleteSession aborts when deleting streaming session
      expect(viewRaw).toMatch(
        /handleDeleteSession[\s\S]*?activeStreamingSessionIdRef\.current === sessionId[\s\S]*?abortControllerRef\.current\?\.abort\(\)/
      );
    });

    it('defaults group chat sessions to 32768 maxTokens, enforces thinking/summary output floors, exposes maxTokens selector, and tracks MAX_TOKENS finishReason', async () => {
      const helper = await import('../ui/src/utils/agentGroupChatHelper');
      expect(helper.DEFAULT_GROUP_CHAT_MAX_TOKENS).toBe(32768);

      const newSession = helper.createGroupChatSessionFromTemplate('tech_review');
      expect(newSession.maxTokens).toBe(32768);

      // Legacy localStorage session without maxTokens migrates to 32768
      const restored = helper.loadGroupChatSessionsFromStorage({
        getItem: () =>
          JSON.stringify([
            {
              id: 's-no-max',
              templateId: 'tech_review',
              members: newSession.members,
              messages: [],
            },
          ]),
        setItem: vi.fn(),
      });
      expect(restored[0].maxTokens).toBe(32768);

      // Even if a legacy session saved 4096, thinking-enabled agents receive sufficient output token floor
      const legacyLowSession: GroupChatSession = {
        ...newSession,
        maxTokens: 4096,
      };
      const nonThinkingAgent: GroupAgentMember = {
        ...newSession.members[0],
        thinkingEnabled: false,
      };
      expect(
        helper.buildGeminiGroupChatRequest(legacyLowSession, nonThinkingAgent).body.generationConfig
          .maxOutputTokens
      ).toBe(4096);
      expect(
        helper.buildGeminiGroupChatRequest(legacyLowSession, nonThinkingAgent, { isSummary: true })
          .body.generationConfig.maxOutputTokens
      ).toBe(32768);
      expect(
        helper.buildGeminiGroupChatRequest(legacyLowSession, {
          ...nonThinkingAgent,
          thinkingEnabled: true,
          thinkingLevel: 'low',
        }).body.generationConfig.maxOutputTokens
      ).toBe(16384);
      expect(
        helper.buildGeminiGroupChatRequest(legacyLowSession, {
          ...nonThinkingAgent,
          thinkingEnabled: true,
          thinkingLevel: 'medium',
        }).body.generationConfig.maxOutputTokens
      ).toBe(24576);
      expect(
        helper.buildGeminiGroupChatRequest(legacyLowSession, {
          ...nonThinkingAgent,
          thinkingEnabled: true,
          thinkingLevel: 'high',
        }).body.generationConfig.maxOutputTokens
      ).toBe(32768);
      expect(
        helper.buildGeminiGroupChatRequest(legacyLowSession, {
          ...nonThinkingAgent,
          thinkingEnabled: true,
          thinkingLevel: 'xhigh',
        }).body.generationConfig.maxOutputTokens
      ).toBe(65536);

      // UI wiring: maxTokens selector in AgentGroupChatView + finishReason capture & truncation badges
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      expect(viewRaw).toContain('groupchat-max-tokens-select');
      expect(viewRaw).toContain('delta.finishReason');
      expect(viewRaw).toContain('finishReason: latestFinishReason');

      const msgItemRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/chat/GroupChatMessageItem.tsx'),
        'utf-8'
      );
      expect(msgItemRaw).toContain('groupchat-truncated-badge');
      expect(msgItemRaw).toContain("msg.finishReason === 'MAX_TOKENS'");

      const parallelCardRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/chat/ParallelAuditGroupCard.tsx'),
        'utf-8'
      );
      expect(parallelCardRaw).toContain("msg.finishReason === 'MAX_TOKENS'");
    });
  });
});
