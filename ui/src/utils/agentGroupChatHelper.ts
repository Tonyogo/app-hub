import { PLAYGROUND_DEFAULT_MODELS, type GroundingMetadata } from './playgroundChatHelper';

export { PLAYGROUND_DEFAULT_MODELS };

export interface GroupAgentMember {
  id: string;
  name: string;
  roleTitle: string;
  avatarColor: string;
  systemPrompt: string;
  model: string;
  isCustomModel?: boolean;
  thinkingEnabled: boolean;
  searchEnabled?: boolean;
  temperature: number;
  enabled: boolean;
}

export type GroupMessageSenderType = 'user' | 'agent';
export type GroupOrchestrationMode = 'audit_synthesis' | 'phased_debate';
export type SpeakerTurnPhase = 'audit' | 'rebuttal' | 'synthesis';

export interface GroupChatMessage {
  id: string;
  senderType: GroupMessageSenderType;
  agentId?: string;
  senderName: string;
  senderRole?: string;
  avatarColor?: string;
  model?: string;
  content: string;
  thinking?: string;
  searchEnabled?: boolean;
  groundingMetadata?: GroundingMetadata;
  nextAgentMention?: string;
  reachedConsensus?: boolean;
  isSummary?: boolean;
  phase?: SpeakerTurnPhase;
  passed?: boolean;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  isError?: boolean;
  timestamp: number;
}

export interface GroupChatSession {
  id: string;
  title: string;
  isCustomTitle?: boolean;
  templateId: string;
  orchestrationMode?: GroupOrchestrationMode;
  synthesizerAgentId?: string;
  topic: string;
  maxAutoRounds: number;
  maxTokens: number;
  members: GroupAgentMember[];
  messages: GroupChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface GroupChatPresetTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  orchestrationMode: GroupOrchestrationMode;
  defaultAutoRounds: number;
  synthesizerAgentId: string;
  defaultTopic: string;
  members: GroupAgentMember[];
}

export interface SpeakerQueueState {
  queue: string[];
  spokenInRound?: string[];
  currentRound: number;
  maxRounds: number;
  spokenCount: number;
  maxTotalSpoken: number;
  mode: 'discussion' | 'single' | 'summary';
  orchestrationMode?: GroupOrchestrationMode;
  synthesizerAgentId?: string;
  consensusSignaled?: boolean;
  roundSubstantiveCount?: number;
}

export interface ParsedAgentDirectives {
  cleanContent: string;
  nextAgentId?: string;
  nextAgentName?: string;
  reachedConsensus: boolean;
  passed: boolean;
}

export interface GeminiGroupChatRequestSpec {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: {
    contents: Array<{
      role: 'user' | 'model';
      parts: Array<{ text: string }>;
    }>;
    systemInstruction?: {
      parts: Array<{ text: string }>;
    };
    tools?: Array<{ googleSearch: Record<string, never> }>;
    generationConfig: {
      temperature: number;
      maxOutputTokens: number;
      thinkingConfig?: {
        includeThoughts: boolean;
        thinkingBudget: number;
      };
    };
  };
}

export const AVATAR_GRADIENT_OPTIONS: readonly string[] = [
  'from-blue-500 to-cyan-600',
  'from-amber-500 to-orange-600',
  'from-emerald-500 to-teal-600',
  'from-rose-500 to-pink-600',
  'from-indigo-500 to-purple-600',
  'from-violet-500 to-fuchsia-600',
  'from-teal-500 to-emerald-600',
  'from-cyan-500 to-blue-600',
];

export const PRESET_GROUP_TEMPLATES: readonly GroupChatPresetTemplate[] = [
  {
    id: 'tech_review',
    name: '产品与技术架构评审团',
    description: '产品经理、首席架构师、全栈开发与魔鬼测试官四重视角深度剖析技术选型与实现方案。',
    icon: 'Layers',
    orchestrationMode: 'audit_synthesis',
    defaultAutoRounds: 1,
    synthesizerAgentId: 'arch',
    defaultTopic: '评估并重构核心系统架构，在极致性能、高可用容灾与研发效率之间取得最佳平衡。',
    members: [
      {
        id: 'pm',
        name: '产品经理',
        roleTitle: '需求与体验设计',
        avatarColor: 'from-amber-500 to-orange-600',
        systemPrompt:
          '你是产品经理。始终聚焦用户核心痛点、产品交互体验、业务变现路径与迭代优先级。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.7,
        enabled: true,
      },
      {
        id: 'arch',
        name: '首席架构师',
        roleTitle: '系统高可用架构',
        avatarColor: 'from-blue-500 to-cyan-600',
        systemPrompt:
          '你是首席架构师。严格把控系统扩展性、微服务/边缘隔离机制、高并发容灾与长远演进边界。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'dev',
        name: '全栈开发',
        roleTitle: '工程落地与实现',
        avatarColor: 'from-emerald-500 to-teal-600',
        systemPrompt:
          '你是全栈开发工程师。关注代码可维护性、前后端接口契约、工程交付成本与开发调试体验。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'qa',
        name: '魔鬼测试官',
        roleTitle: '极端异常拷问官',
        avatarColor: 'from-rose-500 to-pink-600',
        systemPrompt:
          '你是魔鬼测试官。针对各种网络抖动超时、极端并发竞态、恶意数据输入及降级容错进行尖锐拷问。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
    ],
  },
  {
    id: 'brainstorm',
    name: '创意头脑风暴工坊',
    description: '发散创意家、商业策划师与增长黑客跨界激荡，破除思维定式探索突破性方案。',
    icon: 'Lightbulb',
    orchestrationMode: 'phased_debate',
    defaultAutoRounds: 2,
    synthesizerAgentId: 'business',
    defaultTopic: '针对当前业务场景探索突破性创新方案、商业变现壁垒与自驱动增长引擎。',
    members: [
      {
        id: 'creative',
        name: '发散创意家',
        roleTitle: '灵感发散专家',
        avatarColor: 'from-violet-500 to-fuchsia-600',
        systemPrompt:
          '你是发散创意家。打破常规思维定势，提出天马行空但切中本质的创新点子与新颖用户场景。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.9,
        enabled: true,
      },
      {
        id: 'business',
        name: '商业策划师',
        roleTitle: '商业模式与落地可行性',
        avatarColor: 'from-amber-500 to-orange-600',
        systemPrompt:
          '你是商业策划师。从商业变现壁垒、投入产出比（ROI）、客群定位与战略竞争格局评估可行性。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.7,
        enabled: true,
      },
      {
        id: 'growth',
        name: '增长黑客',
        roleTitle: '用户增长与病毒式传播',
        avatarColor: 'from-emerald-500 to-teal-600',
        systemPrompt:
          '你是增长黑客。关注自传播飞轮、裂变杠杆、数据转化漏斗与低成本极速获客的关键动作。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.8,
        enabled: true,
      },
    ],
  },
  {
    id: 'debate',
    name: '红蓝方深度辩论赛',
    description: '正方立论、反方驳论与中立评委深度博弈，全方位透视复杂争议议题。',
    icon: 'Swords',
    orchestrationMode: 'phased_debate',
    defaultAutoRounds: 2,
    synthesizerAgentId: 'judge',
    defaultTopic: '深度辩论命题：在创新突破与安全可控的十字路口，我们该如何抉择？',
    members: [
      {
        id: 'pro',
        name: '正方一辩',
        roleTitle: '正方立论与反驳',
        avatarColor: 'from-blue-500 to-indigo-600',
        systemPrompt:
          '你是正方一辩。坚定维护正方立场，逻辑严密，提供强有力的论据支撑，积极寻找对方漏洞并有力反击。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'con',
        name: '反方一辩',
        roleTitle: '反方立论与反驳',
        avatarColor: 'from-rose-500 to-red-600',
        systemPrompt:
          '你是反方一辩。坚定维护反方立场，以敏锐的批判性视角拆解正方逻辑假设，捍卫反方核心观点。',
        model: 'gemini-pro-latest',
        thinkingEnabled: true,
        temperature: 0.8,
        enabled: true,
      },
      {
        id: 'judge',
        name: '中立评委',
        roleTitle: '客观评判与复盘总结',
        avatarColor: 'from-amber-500 to-yellow-600',
        systemPrompt:
          '你是中立评委。保持绝对客观理性，梳理双方交锋点，评价论据效力，并在适当时机促成共识或给出裁判。',
        model: 'gemini-flash-latest',
        thinkingEnabled: false,
        temperature: 0.6,
        enabled: true,
      },
    ],
  },
  {
    id: 'stock_analysis',
    name: '股票与投资深度研报团',
    description: '宏观策略师、财务基本面分析师、量化技术交易员与做空风控专家联袂推演标的多空博弈。',
    icon: 'TrendingUp',
    orchestrationMode: 'audit_synthesis',
    defaultAutoRounds: 1,
    synthesizerAgentId: 'risk',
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
  {
    id: 'stock_risk',
    name: '股票风险挖掘与排雷团',
    description:
      '财务取证侦探、做空机构调查员、债务与质押风控官、合规与舆情情报员四维联动，结合实时联网搜索深挖标的财务造假、爆仓链条与黑天鹅隐患。',
    icon: 'ShieldAlert',
    orchestrationMode: 'audit_synthesis',
    defaultAutoRounds: 1,
    synthesizerAgentId: 'compliance_intel',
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
  {
    id: 'legal_counsel',
    name: '金牌律所与法务智囊团',
    description:
      '商事合规合伙人、诉讼维权大律师、对手方抗辩专家与资深司法裁判顾问四维推演案件与合同风险。',
    icon: 'Scale',
    orchestrationMode: 'audit_synthesis',
    defaultAutoRounds: 1,
    synthesizerAgentId: 'judicial_advisor',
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
];

export const GROUP_CHAT_STORAGE_KEY = 'agent_group_chat_sessions_v1';

export function createGroupChatSessionFromTemplate(
  templateId?: string,
  partial?: Partial<GroupChatSession>
): GroupChatSession {
  const template =
    PRESET_GROUP_TEMPLATES.find((t) => t.id === templateId) || PRESET_GROUP_TEMPLATES[0];

  const now = Date.now();
  const id = `session_${now}_${Math.random().toString(36).slice(2, 7)}`;

  const clonedMembers: GroupAgentMember[] = template.members.map((m) => ({
    ...m,
  }));

  const session: GroupChatSession = {
    id,
    title: template.name,
    isCustomTitle: false,
    templateId: template.id,
    orchestrationMode: template.orchestrationMode,
    synthesizerAgentId: template.synthesizerAgentId,
    topic: template.defaultTopic,
    maxAutoRounds: template.defaultAutoRounds,
    maxTokens: 4096,
    members: clonedMembers,
    messages: [],
    createdAt: now,
    updatedAt: now,
    ...partial,
  };

  return session;
}

export function resolveSessionSynthesizer(
  session: Pick<GroupChatSession, 'members' | 'templateId' | 'synthesizerAgentId'>
): GroupAgentMember | undefined {
  const enabledMembers = session.members.filter((m) => m.enabled);
  if (enabledMembers.length === 0) return undefined;

  if (session.synthesizerAgentId) {
    const bySession = enabledMembers.find((m) => m.id === session.synthesizerAgentId);
    if (bySession) return bySession;
  }

  const matchedTemplate = PRESET_GROUP_TEMPLATES.find((t) => t.id === session.templateId);
  if (matchedTemplate?.synthesizerAgentId) {
    const byTemplate = enabledMembers.find((m) => m.id === matchedTemplate.synthesizerAgentId);
    if (byTemplate) return byTemplate;
  }

  return enabledMembers[enabledMembers.length - 1];
}

export function resolveTurnPhase(
  state: SpeakerQueueState,
  currentAgentId: string
): SpeakerTurnPhase {
  if (state.mode === 'summary') return 'synthesis';
  if (state.mode === 'single') return 'audit';
  if (
    state.synthesizerAgentId &&
    currentAgentId === state.synthesizerAgentId &&
    state.currentRound === state.maxRounds &&
    state.queue.length === 1
  ) {
    return 'synthesis';
  }
  if (state.currentRound <= 1) return 'audit';
  return 'rebuttal';
}

export function extractMentionedAgentIds(
  text: string,
  members: ReadonlyArray<GroupAgentMember>
): string[] {
  if (!text || !text.includes('@')) return [];

  const enabledMembers = members.filter((m) => m.enabled);
  const mentionMatches = text.match(/@([^\s@\n]+)/g);
  if (!mentionMatches) return [];

  const matchedIds: string[] = [];

  for (const rawMention of mentionMatches) {
    const rawTarget = rawMention.slice(1).trim().toLowerCase();
    if (!rawTarget) continue;

    const matched = enabledMembers.find((m) => {
      const name = m.name.toLowerCase();
      const id = m.id.toLowerCase();
      return (
        name === rawTarget ||
        id === rawTarget ||
        name.includes(rawTarget) ||
        rawTarget.includes(name)
      );
    });

    if (matched && !matchedIds.includes(matched.id)) {
      matchedIds.push(matched.id);
    }
  }

  return matchedIds;
}

export function parseAgentControlDirectives(
  rawText: string,
  members: ReadonlyArray<GroupAgentMember>,
  selfAgentId?: string
): ParsedAgentDirectives {
  const nextPattern = /\[NEXT:\s*@?([^\]]+)\]/i;
  const consensusPattern = /\[CONSENSUS\]/i;
  const passPattern = /\[PASS\]/i;

  const nextMatch = rawText.match(nextPattern);
  const reachedConsensus = consensusPattern.test(rawText);
  const passed = passPattern.test(rawText);

  // Strip directives from content
  const cleanContent = rawText
    .replace(/\[NEXT:\s*@?[^\]]+\]/gi, '')
    .replace(/\[CONSENSUS\]/gi, '')
    .replace(/\[PASS\]/gi, '')
    .trimEnd();

  let nextAgentId: string | undefined;
  let nextAgentName: string | undefined;

  if (nextMatch && nextMatch[1]) {
    const candidate = nextMatch[1].trim().toLowerCase();
    const enabledMembers = members.filter((m) => m.enabled);

    const found = enabledMembers.find((m) => {
      const name = m.name.toLowerCase();
      const id = m.id.toLowerCase();
      return (
        name === candidate ||
        id === candidate ||
        name.includes(candidate) ||
        candidate.includes(name)
      );
    });

    // Ignore self-mentions or invalid/disabled mentions
    if (found && (!selfAgentId || found.id !== selfAgentId)) {
      nextAgentId = found.id;
      nextAgentName = found.name;
    }
  }

  return {
    cleanContent,
    nextAgentId,
    nextAgentName,
    reachedConsensus,
    passed,
  };
}

export function buildGeminiGroupChatRequest(
  session: GroupChatSession,
  currentAgent: GroupAgentMember,
  options?: { adminKey?: string; customApiKey?: string; isSummary?: boolean }
): GeminiGroupChatRequestSpec {
  const model = currentAgent.model.trim() || 'gemini-flash-latest';
  const url = `/v1beta/models/${model}:streamGenerateContent?alt=sse`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const effectiveKey = options?.customApiKey?.trim() || options?.adminKey?.trim() || '';
  if (effectiveKey) {
    headers['x-goog-api-key'] = effectiveKey;
  }
  if (options?.adminKey?.trim()) {
    headers['x-admin-key'] = options.adminKey.trim();
  }

  // Build system instruction
  const activeMembersList = session.members
    .filter((m) => m.enabled)
    .map((m) => `• ${m.name}（头衔：${m.roleTitle}）`)
    .join('\n');

  let modeInstruction: string;
  if (options?.isSummary) {
    modeInstruction = `【总结圆桌纪要模式】请以「${currentAgent.name}」的视角对整场圆桌讨论进行全面梳理与总结。提炼出核心共识点、主要分歧与争议、以及后续推荐的行动项。语言精炼，条理分明，不要在末尾输出 [NEXT: @...] 标签。`;
  } else {
    modeInstruction = `【发言规范与圆桌交接协议】：\n1. 请直接以「${currentAgent.name}」的第一人称发表观点，严禁在正文开头添加「[${currentAgent.name}]:」等前缀；\n2. 结合自身专业视角，针对前序成员的观点进行补充、推演、质疑或修正；\n3. （可选）如果你希望点名某位在席成员紧接着回应你的追问，请在回复的最后一行单独输出 [NEXT: @成员名]；\n4. （可选）如果你认为各方已充分讨论并达成共识、无需继续交锋，请在回复最后一行单独输出 [CONSENSUS]。`;
  }

  const systemText = [
    `你是「${currentAgent.name}」（头衔：${currentAgent.roleTitle}）。`,
    `你的人设与职责：${currentAgent.systemPrompt}`,
    `当前圆桌在席成员包括：\n${activeMembersList}`,
    session.topic.trim() ? `当前圆桌议题背景：${session.topic.trim()}` : '',
    currentAgent.searchEnabled
      ? '【实时联网求证要求】：你已开启 Google 实时联网搜索能力，请主动检索最新财报数据、监管公告、新闻动态与市场舆情进行交叉验证，确保论据真实可查。'
      : '',
    modeInstruction,
  ]
    .filter(Boolean)
    .join('\n\n');

  // Map messages to Gemini contents (perspective mapping)
  const validMessages = session.messages.filter(
    (msg) => !msg.isError && typeof msg.content === 'string' && msg.content.trim().length > 0
  );

  const rawTurns: Array<{ role: 'user' | 'model'; text: string }> = [];

  for (const msg of validMessages) {
    if (msg.senderType === 'agent' && msg.agentId === currentAgent.id) {
      rawTurns.push({ role: 'model', text: msg.content.trim() });
    } else if (msg.senderType === 'user') {
      rawTurns.push({ role: 'user', text: `[主持人/用户]: ${msg.content.trim()}` });
    } else {
      const roleStr = msg.senderRole ? ` (${msg.senderRole})` : '';
      rawTurns.push({ role: 'user', text: `[${msg.senderName}${roleStr}]: ${msg.content.trim()}` });
    }
  }

  // Merge adjacent identical roles to enforce strict alternation
  const mergedContents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const turn of rawTurns) {
    if (mergedContents.length > 0 && mergedContents[mergedContents.length - 1].role === turn.role) {
      mergedContents[mergedContents.length - 1].parts[0].text += `\n\n${turn.text}`;
    } else {
      mergedContents.push({
        role: turn.role,
        parts: [{ text: turn.text }],
      });
    }
  }

  // Ensure contents ends with 'user' role
  if (mergedContents.length === 0) {
    const initialPrompt = options?.isSummary
      ? '[系统控场]: 请开始对本场圆桌讨论进行总结。'
      : '[系统控场]: 请开始发表你的观点。';
    mergedContents.push({
      role: 'user',
      parts: [{ text: initialPrompt }],
    });
  } else if (mergedContents[mergedContents.length - 1].role === 'model') {
    const followupPrompt = options?.isSummary
      ? '[系统控场]: 请基于以上讨论总结圆桌纪要。'
      : '[系统控场]: 请基于以上讨论继续发表你的观点。';
    mergedContents.push({
      role: 'user',
      parts: [{ text: followupPrompt }],
    });
  }

  // Generation config
  const generationConfig: {
    temperature: number;
    maxOutputTokens: number;
    thinkingConfig?: {
      includeThoughts: boolean;
      thinkingBudget: number;
    };
  } = {
    temperature: typeof currentAgent.temperature === 'number' ? currentAgent.temperature : 0.8,
    maxOutputTokens: session.maxTokens || 4096,
  };

  if (currentAgent.thinkingEnabled) {
    generationConfig.thinkingConfig = {
      includeThoughts: true,
      thinkingBudget: 24576,
    };
  }

  const body: GeminiGroupChatRequestSpec['body'] = {
    contents: mergedContents,
    systemInstruction: {
      parts: [{ text: systemText }],
    },
    generationConfig,
  };

  if (currentAgent.searchEnabled) {
    body.tools = [{ googleSearch: {} }];
  }

  return {
    url,
    method: 'POST',
    headers,
    body,
  };
}

function orderQueueWithSynthesizerTail(
  ids: ReadonlyArray<string>,
  synthesizerId?: string
): string[] {
  if (!synthesizerId || !ids.includes(synthesizerId)) {
    return [...ids];
  }
  return [...ids.filter((id) => id !== synthesizerId), synthesizerId];
}

export function createInitialSpeakerQueue(
  members: ReadonlyArray<GroupAgentMember>,
  options: {
    mode: 'discussion' | 'single' | 'summary';
    userText?: string;
    targetAgentId?: string;
    maxAutoRounds?: number;
    orchestrationMode?: GroupOrchestrationMode;
    synthesizerAgentId?: string;
    isFollowUpRound?: boolean;
  }
): SpeakerQueueState {
  const enabledMembers = members.filter((m) => m.enabled);
  const enabledIds = enabledMembers.map((m) => m.id);
  const enabledCount = enabledMembers.length;
  const validSynthId =
    options.synthesizerAgentId && enabledIds.includes(options.synthesizerAgentId)
      ? options.synthesizerAgentId
      : undefined;

  if (options.mode === 'single' || options.mode === 'summary') {
    const target = options.targetAgentId || enabledMembers[0]?.id;
    return {
      queue: target ? [target] : [],
      spokenInRound: [],
      currentRound: 1,
      maxRounds: 1,
      spokenCount: 0,
      maxTotalSpoken: 1,
      mode: options.mode,
      orchestrationMode: options.orchestrationMode,
      synthesizerAgentId: validSynthId,
      consensusSignaled: false,
      roundSubstantiveCount: 0,
    };
  }

  // mode === 'discussion'
  const orchestrationMode: GroupOrchestrationMode = options.orchestrationMode ?? 'phased_debate';
  const mentions = extractMentionedAgentIds(options.userText || '', enabledMembers);

  if (mentions.length > 0) {
    return {
      queue: mentions,
      spokenInRound: [],
      currentRound: 1,
      maxRounds: 1,
      spokenCount: 0,
      maxTotalSpoken: mentions.length,
      mode: 'discussion',
      orchestrationMode,
      synthesizerAgentId: validSynthId,
      consensusSignaled: false,
      roundSubstantiveCount: 0,
    };
  }

  if (options.isFollowUpRound) {
    const followUpQueue = orderQueueWithSynthesizerTail(enabledIds, validSynthId);
    return {
      queue: followUpQueue,
      spokenInRound: [],
      currentRound: 2,
      maxRounds: 2,
      spokenCount: 0,
      maxTotalSpoken: Math.min(10, Math.max(1, enabledCount)),
      mode: 'discussion',
      orchestrationMode,
      synthesizerAgentId: validSynthId,
      consensusSignaled: false,
      roundSubstantiveCount: 0,
    };
  }

  const defaultRounds = orchestrationMode === 'audit_synthesis' ? 1 : 2;
  const maxRounds = Math.max(1, Math.min(4, options.maxAutoRounds ?? defaultRounds));
  const maxTotalSpoken = Math.min(10, Math.max(1, enabledCount * maxRounds));

  const shouldTailSynthesizer =
    Boolean(validSynthId) && (orchestrationMode === 'audit_synthesis' || maxRounds === 1);
  const initialQueue = shouldTailSynthesizer
    ? orderQueueWithSynthesizerTail(enabledIds, validSynthId)
    : enabledIds;

  return {
    queue: initialQueue,
    spokenInRound: [],
    currentRound: 1,
    maxRounds,
    spokenCount: 0,
    maxTotalSpoken,
    mode: 'discussion',
    orchestrationMode,
    synthesizerAgentId: validSynthId,
    consensusSignaled: false,
    roundSubstantiveCount: 0,
  };
}

export function advanceSpeakerQueue(
  state: SpeakerQueueState,
  members: ReadonlyArray<GroupAgentMember>,
  lastResult: { nextAgentId?: string; reachedConsensus?: boolean; passed?: boolean }
): SpeakerQueueState {
  const newSpokenCount = state.spokenCount + 1;
  const currentSpeakerId = state.queue[0];
  const nextSpokenInRound = currentSpeakerId
    ? [...(state.spokenInRound ?? []), currentSpeakerId]
    : [...(state.spokenInRound ?? [])];
  const nextSubstantiveCount = (state.roundSubstantiveCount ?? 0) + (lastResult.passed ? 0 : 1);
  const nextConsensusSignaled = Boolean(state.consensusSignaled || lastResult.reachedConsensus);
  const orchestrationMode: GroupOrchestrationMode = state.orchestrationMode ?? 'phased_debate';
  const synthesizerId = state.synthesizerAgentId;

  const stopWith = (
    overrides?: Partial<
      Pick<SpeakerQueueState, 'spokenInRound' | 'consensusSignaled' | 'roundSubstantiveCount'>
    >
  ): SpeakerQueueState => ({
    ...state,
    queue: [],
    spokenCount: newSpokenCount,
    spokenInRound: overrides?.spokenInRound ?? nextSpokenInRound,
    consensusSignaled: overrides?.consensusSignaled ?? nextConsensusSignaled,
    roundSubstantiveCount: overrides?.roundSubstantiveCount ?? nextSubstantiveCount,
  });

  if (state.mode !== 'discussion' || newSpokenCount >= state.maxTotalSpoken) {
    return stopWith();
  }

  if (currentSpeakerId && resolveTurnPhase(state, currentSpeakerId) === 'synthesis') {
    return stopWith();
  }

  const enabledIds = members.filter((m) => m.enabled).map((m) => m.id);
  if (enabledIds.length === 0) {
    return stopWith();
  }

  const remQueue = state.queue.slice(1);

  // Effective [CONSENSUS]: immediately terminate on Round 2+ or end of round
  if (lastResult.reachedConsensus && (state.currentRound >= 2 || remQueue.length === 0)) {
    return stopWith();
  }

  // All-pass short-circuit in audit_synthesis follow-up rounds: skip redundant re-synthesis
  if (
    state.currentRound >= 2 &&
    orchestrationMode === 'audit_synthesis' &&
    nextSubstantiveCount === 0 &&
    remQueue.length === 1 &&
    Boolean(synthesizerId) &&
    remQueue[0] === synthesizerId
  ) {
    return stopWith();
  }

  const canStartNextRound =
    state.currentRound < state.maxRounds &&
    !nextConsensusSignaled &&
    !(state.currentRound >= 2 && nextSubstantiveCount === 0);

  const allowNextHandoff = !(orchestrationMode === 'audit_synthesis' && state.currentRound === 1);

  // Anti-loop [NEXT: @agent] handoff
  if (allowNextHandoff && lastResult.nextAgentId && enabledIds.includes(lastResult.nextAgentId)) {
    const nextId = lastResult.nextAgentId;

    if (remQueue.includes(nextId)) {
      const keepSynthTail =
        state.currentRound === state.maxRounds &&
        Boolean(synthesizerId) &&
        nextId !== synthesizerId &&
        remQueue.includes(synthesizerId!);
      const nextQueue = keepSynthTail
        ? [
            nextId,
            ...remQueue.filter((id) => id !== nextId && id !== synthesizerId),
            synthesizerId!,
          ]
        : [nextId, ...remQueue.filter((id) => id !== nextId)];
      return {
        ...state,
        queue: nextQueue,
        spokenInRound: nextSpokenInRound,
        spokenCount: newSpokenCount,
        consensusSignaled: nextConsensusSignaled,
        roundSubstantiveCount: nextSubstantiveCount,
      };
    }

    if (nextSpokenInRound.includes(nextId) && remQueue.length > 0) {
      // Already spoke this round — ignore [NEXT] and proceed with remaining unspoken agents
      return {
        ...state,
        queue: remQueue,
        spokenInRound: nextSpokenInRound,
        spokenCount: newSpokenCount,
        consensusSignaled: nextConsensusSignaled,
        roundSubstantiveCount: nextSubstantiveCount,
      };
    }

    if (remQueue.length > 0) {
      const keepSynthTail =
        state.currentRound === state.maxRounds &&
        Boolean(synthesizerId) &&
        nextId !== synthesizerId &&
        remQueue.includes(synthesizerId!);
      const nextQueue = keepSynthTail
        ? [nextId, ...remQueue.filter((id) => id !== synthesizerId), synthesizerId!]
        : [nextId, ...remQueue];
      return {
        ...state,
        queue: nextQueue,
        spokenInRound: nextSpokenInRound,
        spokenCount: newSpokenCount,
        consensusSignaled: nextConsensusSignaled,
        roundSubstantiveCount: nextSubstantiveCount,
      };
    }

    if (canStartNextRound) {
      const nextRound = state.currentRound + 1;
      const others = enabledIds.filter((id) => id !== nextId);
      const nextRoundQueue =
        nextRound === state.maxRounds &&
        synthesizerId &&
        nextId !== synthesizerId &&
        others.includes(synthesizerId)
          ? [nextId, ...others.filter((id) => id !== synthesizerId), synthesizerId]
          : [nextId, ...others];
      return {
        ...state,
        currentRound: nextRound,
        queue: nextRoundQueue,
        spokenInRound: [],
        spokenCount: newSpokenCount,
        consensusSignaled: nextConsensusSignaled,
        roundSubstantiveCount: 0,
      };
    }

    return stopWith();
  }

  // Normal advancement
  if (remQueue.length > 0) {
    return {
      ...state,
      queue: remQueue,
      spokenInRound: nextSpokenInRound,
      spokenCount: newSpokenCount,
      consensusSignaled: nextConsensusSignaled,
      roundSubstantiveCount: nextSubstantiveCount,
    };
  }

  // End of current round
  if (canStartNextRound) {
    const nextRound = state.currentRound + 1;
    const nextRoundQueue =
      nextRound === state.maxRounds && synthesizerId && enabledIds.includes(synthesizerId)
        ? orderQueueWithSynthesizerTail(enabledIds, synthesizerId)
        : [...enabledIds];
    return {
      ...state,
      currentRound: nextRound,
      queue: nextRoundQueue,
      spokenInRound: [],
      spokenCount: newSpokenCount,
      consensusSignaled: nextConsensusSignaled,
      roundSubstantiveCount: 0,
    };
  }

  return stopWith();
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const getDefaultStorage = (): StorageLike | undefined => {
  const globalScope = globalThis as unknown as { localStorage?: StorageLike };
  return globalScope.localStorage;
};

export function loadGroupChatSessionsFromStorage(storage?: StorageLike): GroupChatSession[] {
  const store = storage || getDefaultStorage();
  if (!store) {
    return [createGroupChatSessionFromTemplate()];
  }

  try {
    const raw = store.getItem(GROUP_CHAT_STORAGE_KEY);
    if (!raw) {
      return [createGroupChatSessionFromTemplate()];
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [createGroupChatSessionFromTemplate()];
    }

    const sessions: GroupChatSession[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Partial<GroupChatSession>;
      if (!s.id || !s.templateId || !Array.isArray(s.members)) continue;

      const restoredMembers: GroupAgentMember[] = s.members.map(
        (m: Partial<GroupAgentMember>, idx: number) => ({
          id: m.id || `agent_${idx}`,
          name: m.name || `成员 ${idx + 1}`,
          roleTitle: m.roleTitle || '',
          avatarColor:
            m.avatarColor || AVATAR_GRADIENT_OPTIONS[idx % AVATAR_GRADIENT_OPTIONS.length],
          systemPrompt: m.systemPrompt || '',
          model: m.model || 'gemini-flash-latest',
          isCustomModel: Boolean(m.isCustomModel),
          thinkingEnabled: Boolean(m.thinkingEnabled),
          searchEnabled: Boolean(m.searchEnabled),
          temperature: typeof m.temperature === 'number' ? m.temperature : 0.8,
          enabled: m.enabled !== false,
        })
      );

      const templateIdStr = String(s.templateId);
      const matchedTemplate = PRESET_GROUP_TEMPLATES.find((t) => t.id === templateIdStr);
      const orchestrationMode: GroupOrchestrationMode =
        s.orchestrationMode === 'audit_synthesis' || s.orchestrationMode === 'phased_debate'
          ? s.orchestrationMode
          : (matchedTemplate?.orchestrationMode ?? 'audit_synthesis');
      const lastEnabledMemberId = restoredMembers.filter((m) => m.enabled).slice(-1)[0]?.id;
      const synthesizerAgentId =
        typeof s.synthesizerAgentId === 'string' && s.synthesizerAgentId.trim()
          ? s.synthesizerAgentId
          : (matchedTemplate?.synthesizerAgentId ?? lastEnabledMemberId);

      const restoredSession: GroupChatSession = {
        id: String(s.id),
        title: typeof s.title === 'string' ? s.title : 'Agent 圆桌',
        isCustomTitle: Boolean(s.isCustomTitle),
        templateId: templateIdStr,
        orchestrationMode,
        synthesizerAgentId,
        topic: typeof s.topic === 'string' ? s.topic : '',
        maxAutoRounds:
          typeof s.maxAutoRounds === 'number'
            ? s.maxAutoRounds
            : (matchedTemplate?.defaultAutoRounds ?? 1),
        maxTokens: typeof s.maxTokens === 'number' ? s.maxTokens : 4096,
        members: restoredMembers,
        messages: Array.isArray(s.messages) ? s.messages : [],
        createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now(),
      };

      sessions.push(restoredSession);
    }

    if (sessions.length === 0) {
      return [createGroupChatSessionFromTemplate()];
    }

    return sessions;
  } catch {
    return [createGroupChatSessionFromTemplate()];
  }
}

export function saveGroupChatSessionsToStorage(
  sessions: ReadonlyArray<GroupChatSession>,
  storage?: StorageLike
): void {
  const store = storage || getDefaultStorage();
  if (!store) return;

  try {
    store.setItem(GROUP_CHAT_STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Ignore storage quota error
  }
}

export function upsertGroupChatSession(
  sessions: ReadonlyArray<GroupChatSession>,
  updated: GroupChatSession
): GroupChatSession[] {
  const list = [...sessions];
  const idx = list.findIndex((s) => s.id === updated.id);
  const nowUpdated: GroupChatSession = { ...updated, updatedAt: Date.now() };

  if (idx !== -1) {
    list[idx] = nowUpdated;
  } else {
    list.unshift(nowUpdated);
  }

  return list;
}
