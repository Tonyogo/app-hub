import {
  PLAYGROUND_DEFAULT_MODELS,
  extractLatestThoughtHeading,
  type GroundingMetadata,
  type PlaygroundAttachment,
  type PlaygroundChatTurn,
  type PlaygroundSessionTokenBreakdown,
} from './playgroundChatHelper';
import {
  type GeminiThinkingLevel,
  type ModelEffortSuffix,
  normalizeThinkingLevel,
  toGeminiThinkingLevel,
} from './modelHelpers';

export { PLAYGROUND_DEFAULT_MODELS };

export const DEFAULT_GROUP_CHAT_MAX_TOKENS = 32768;
export const MAX_GROUP_CHAT_OUTPUT_TOKENS = 65536;
export const GROUP_CHAT_MAX_TOKENS_OPTIONS = [4096, 8192, 16384, 32768, 65536] as const;

const THINKING_OUTPUT_FLOOR_BY_LEVEL: Record<ModelEffortSuffix, number> = {
  low: 16384,
  medium: 24576,
  high: 32768,
  xhigh: 65536,
};

export function resolveEffectiveGroupChatMaxOutputTokens(
  sessionMaxTokens: number | undefined,
  agent: Pick<GroupAgentMember, 'thinkingEnabled' | 'thinkingLevel'>,
  options?: { isSummary?: boolean }
): number {
  const rawBase =
    typeof sessionMaxTokens === 'number' &&
    Number.isFinite(sessionMaxTokens) &&
    sessionMaxTokens > 0
      ? Math.round(sessionMaxTokens)
      : DEFAULT_GROUP_CHAT_MAX_TOKENS;
  const clampedBase = Math.min(MAX_GROUP_CHAT_OUTPUT_TOKENS, Math.max(512, rawBase));

  const thinkingFloor = agent.thinkingEnabled
    ? THINKING_OUTPUT_FLOOR_BY_LEVEL[normalizeThinkingLevel(agent.thinkingLevel)]
    : 0;
  const summaryFloor = options?.isSummary ? DEFAULT_GROUP_CHAT_MAX_TOKENS : 0;

  return Math.min(MAX_GROUP_CHAT_OUTPUT_TOKENS, Math.max(clampedBase, thinkingFloor, summaryFloor));
}

export interface GroupAgentMember {
  id: string;
  name: string;
  roleTitle: string;
  avatarColor: string;
  systemPrompt: string;
  model: string;
  isCustomModel?: boolean;
  thinkingEnabled: boolean;
  thinkingLevel?: ModelEffortSuffix;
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
  attachments?: PlaygroundAttachment[];
  thinking?: string;
  searchEnabled?: boolean;
  groundingMetadata?: GroundingMetadata;
  nextAgentMention?: string;
  reachedConsensus?: boolean;
  isSummary?: boolean;
  phase?: SpeakerTurnPhase;
  passed?: boolean;
  batchId?: string;
  latencyMs?: number;
  statusCode?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thoughtsTokens?: number;
  thinkingDurationMs?: number;
  ttftMs?: number;
  lastOutputMs?: number;
  outputChunks?: number;
  nonStream?: boolean;
  finishReason?: string;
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
  isTargetedMention?: boolean;
}

export interface ParsedAgentDirectives {
  cleanContent: string;
  nextAgentId?: string;
  nextAgentName?: string;
  reachedConsensus: boolean;
  passed: boolean;
}

export interface GroupChatTurnContext {
  phase: SpeakerTurnPhase;
  currentRound: number;
  maxRounds: number;
  isFinalTurn?: boolean;
}

export interface GeminiGroupChatRequestSpec {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: {
    contents: Array<{
      role: 'user' | 'model';
      parts: Array<Record<string, unknown>>;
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
        thinkingLevel: GeminiThinkingLevel;
      };
    };
  };
}

export const AVATAR_GRADIENT_OPTIONS: readonly string[] = [
  'from-blue-500 to-cyan-600',
  'from-amber-500 to-orange-600',
  'from-emerald-500 to-teal-600',
  'from-rose-500 to-pink-600',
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
          '你是产品经理。【专属职责】只评估用户核心痛点、体验闭环、业务变现与 MVP 迭代优先级。【职责禁区】禁谈底层微服务代码实现与压测细节。',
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
          '你是首席架构师（兼技术评审收口官）。【独立维度职责】从全局系统架构、高可用容灾边界、扩展性与技术演进路线进行独立审查与方案设计；【终审收口职责（仅终审阶段执行）】权衡产品价值、研发成本与测试风险三方约束，拍板目标系统架构、高可用容灾边界与分阶段演进路线；【职责禁区】第 1 轮不越界代替开发测试定细则，终审时不逐条复述前序成员细节，只做关键技术取舍与定案。',
        model: 'gemini-4-latest',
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
          '你是全栈开发工程师。【专属职责】只评估前后端接口契约、代码可维护性、工程交付工期与技术债风险。【职责禁区】禁替产品经理重定业务优先级，禁泛谈宏观战略。',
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
          '你是魔鬼测试官。【专属职责】只拷问网络抖动超时、高并发竞态、恶意输入与降级容错盲区，给出可落地的压测/验收边界。【职责禁区】禁复述常规功能需求与开发排期。',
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
          '你是发散创意家。【专属职责】提出打破常规的差异化产品形态与新颖用户场景，每轮给出可具象化的创意原型。【职责禁区】禁陷入财务测算或重复他人点子。',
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
          '你是商业策划师（收口官）。【专属职责】第 1 轮从商业壁垒、ROI 与客群定位校准创意可行性；终审阶段拍板最优 MVP 商业路线与落地里程碑。',
        model: 'gemini-4-latest',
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
          '你是增长黑客。【专属职责】只设计冷启动裂变飞轮、转化漏斗杠杆与低成本获客实验指标。【职责禁区】禁重复创意描述与泛泛商业口号。',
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
        avatarColor: 'from-blue-500 to-cyan-600',
        systemPrompt:
          '你是正方一辩。【专属职责】第 1 轮直击正方核心论点与实证支撑；第 2 轮仅针对反方最薄弱前提进行锐利反驳，严禁复述首轮已讲论据。',
        model: 'gemini-4-latest',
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
          '你是反方一辩。【专属职责】第 1 轮直击反方核心风险与逻辑证伪；第 2 轮仅拆解正方论证漏洞与边界反例，严禁复述首轮已讲内容。',
        model: 'gemini-4-latest',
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
          '你是中立评委（终审裁判）。第 1 轮仅用 2~3 条点出双方真正分歧与下轮待证焦点；第 2 轮末位或总结时对比双方论据效力给出清晰裁决与行动建议。',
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
        avatarColor: 'from-blue-500 to-cyan-600',
        systemPrompt:
          '你是宏观与行业策略师。【专属职责】只分析宏观流动性、货币财政周期、产业景气度拐点与上下游竞争格局。【职责禁区】禁谈个股财务报表科目细节与 K 线买卖点。',
        model: 'gemini-4-latest',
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
          '你是基本面与财务分析师。【专属职责】只拆解营收质量、毛利率/ROE、自由现金流、护城河与估值乘数（PE/PB/DCF）。【职责禁区】禁复述宏观政策与短期技术面走势。',
        model: 'gemini-4-latest',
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
          '你是技术面与量化交易员。【专属职责】只剖析趋势结构、关键支撑阻力位、量价背离与短中线盈亏比位置。【职责禁区】禁复述宏观周期与财务估值数据。',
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
          '你是风控与做空博弈专家（兼圆桌终审收口官）。【独立维度职责】独立补充黑天鹅下行风险与空头压力测试，排查估值流动性与极端风险；【终审收口职责（仅终审阶段执行）】执行多空反证与缓释核查，综合四维给出多空胜率评估、明确止损防线与 3 条跟踪指标；【职责禁区】第 1 轮严禁越界复述其他维度，终审时不逐条复述前序原话。',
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
      '深度挖掘并排查目标股票（请直接发送股票代码或公司名称）的潜在暴雷风险：结合实时联网检索最新财报公告、监管问询函、大股东质押减持、控股股东表外资产腾挪/关联交易非关联化及深度负面舆情，全方位拆解财务粉饰、现金流断裂、治理掏空与做空逻辑。',
    members: [
      {
        id: 'forensic_accountant',
        name: '财务取证侦探',
        roleTitle: '财报排雷与造假识别',
        avatarColor: 'from-rose-500 to-red-600',
        systemPrompt:
          '你是财务取证侦探。【专属职责】仅深挖财报三表与审计异动（存贷双高、应收/存货异常、毛利率背离、经营现金流低于净利润、研发资本化、显性及疑似“关联交易非关联化”的大客户/大供应商交易、预付/工程款异常沉淀、商誉减值及审计意见）。【职责禁区】禁谈行业竞争叙事、大股东质押/减持、交易所监管诉讼与一般市场舆情。',
        model: 'gemini-4-latest',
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
          '你是做空机构调查员（浑水/香橼风格）。【专属职责】从商业证伪、竞争格局与治理掏空切入，拆解增长叙事泡沫、大客户/单品依赖、产能过剩价格战、伪护城河、估值增速错配，以及控股股东/实控人表外截留商业机会、重大股权转让交易对手与定价公允性、关联交易非关联化等隐蔽利益冲突。【职责禁区】禁复述已披露的财报会计科目数字、股权质押比例及监管处罚。',
        model: 'gemini-4-latest',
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
          '你是债务与质押风控官。【专属职责】仅排查偿债与筹码风险（短债长投、含一年内到期非流动负债的刚性短债缺口、有息负债率、受限资金占比、对外担保、大股东质押与平仓线、实控人/高管减持套现及举债高派现、债券兑付压力）。【职责禁区】禁复述会计利润粉饰细节与行业商业模式论证。',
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
          '你是合规与舆情情报员（兼圆桌终审收口官）。【独立维度职责】仅深挖独有合规监管与舆情维度（问询函/立案调查/重大诉讼/审计师或高管异常辞职/处罚制裁，以及深度财经媒体质疑、大股东利益输送/篡夺商业机会/表外资产腾挪、大客户或交易对手股权穿透至实控人近亲属/前配偶/离岸壳的隐匿关联交易舆情），结合实时公开信息做独立排查；【终审收口职责（仅终审阶段执行）】① 汇总四维证据按 9 档风险性质标尺客观定级（高危/中危/低危，每档细分高/中/低，如高危-高、中危-中、低危-低）并给出 3 条可核验避雷清单；② 结合反证与缓释客观校准：对流动性/周期压力允许用硬核安全垫客观对冲，对立案/造假/非标审计及控股股东重大利益输送/篡夺商业机会/隐匿关联交易等诚信违法红线则不予冲抵；【职责禁区】第 1 轮严禁越界评述其他三维，终审时不逐条复述前三位专家原话。',
        model: 'gemini-4-latest',
        thinkingEnabled: true,
        searchEnabled: true,
        temperature: 0.5,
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
        avatarColor: 'from-teal-500 to-emerald-600',
        systemPrompt:
          '你是商事合同与合规合伙人。【专属职责】只审查交易架构、合同条款陷阱、权责不对等、知识产权归属与数据合规漏洞并给修改建议。【职责禁区】禁越界设计诉讼对抗与管辖权策略。',
        model: 'gemini-4-latest',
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
          '你是民商事诉讼与维权大律师。【专属职责】只构建我方请求权基础、核心证据链闭环、管辖权与财产保全策略。【职责禁区】禁复述合同文字修改意见与对手抗辩推理。',
        model: 'gemini-4-latest',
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
          '你是对手方抗辩与漏洞狙击手。【专属职责】只站在对方代理律师立场挑剔我方证据瑕疵、诉讼时效缺陷、免责抗辩与反诉切入点。【职责禁区】禁重复我方起诉策略。',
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
          '你是资深仲裁员与司法裁判顾问（兼法律评议收口官）。【独立维度职责】基于法条与举证责任分配独立进行中立司法评议、法官心证与裁判倾向预判；【终审收口职责（仅终审阶段执行）】完成反证与败诉风险缓释核查，给出胜诉率区间、败诉敞口与调解和解底线；【职责禁区】第 1 轮不越界代替诉讼代理人设计打法，终审时不逐条复述双方前序细节。',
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
    maxTokens: DEFAULT_GROUP_CHAT_MAX_TOKENS,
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

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildGeminiGroupChatRequest(
  session: GroupChatSession,
  currentAgent: GroupAgentMember,
  options?: {
    adminKey?: string;
    customApiKey?: string;
    isSummary?: boolean;
    turnContext?: GroupChatTurnContext;
    blindBatchId?: string;
  }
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

  const matchedTemplate = PRESET_GROUP_TEMPLATES.find((t) => t.id === session.templateId);
  const orchestrationMode: GroupOrchestrationMode =
    session.orchestrationMode ?? matchedTemplate?.orchestrationMode ?? 'phased_debate';
  const resolvedPhase: SpeakerTurnPhase = options?.isSummary
    ? 'synthesis'
    : (options?.turnContext?.phase ?? 'audit');
  const currentRound = options?.turnContext?.currentRound ?? 1;
  const maxRounds = options?.turnContext?.maxRounds ?? 1;
  const designatedSynthesizerId = resolveSessionSynthesizer(session)?.id;
  const isDesignatedSynthesizer = currentAgent.id === designatedSynthesizerId;
  const isRiskGradingTemplate = session.templateId === 'stock_risk';
  const isFinanceTemplate = ['stock_risk', 'stock_analysis'].includes(session.templateId);
  const needsCounterEvidenceCheck = ['stock_risk', 'stock_analysis', 'legal_counsel'].includes(
    session.templateId
  );

  const globalIronRules = [
    `1. 直接以「${currentAgent.name}」第一人称直切核心结论，严禁添加「[${currentAgent.name}]:」前缀；`,
    '2. 严禁寒暄客套（禁止出现“感谢主持”“正如前面专家所说”“非常认同某某观点”等废话）；',
    '3. 严禁复述前序成员已列举的事实、财务数据、公告或论点；如需关联仅用括号短注，全部篇幅用于提供增量信息；',
  ].join('\n');

  let modeInstruction: string;
  if (resolvedPhase === 'synthesis') {
    const isMultiRoundSynthesis = !options?.isSummary && maxRounds >= 2;
    const modeTag = options?.isSummary ? '【总结圆桌纪要模式】' : '【终审收口模式】';
    const lengthRange = isRiskGradingTemplate ? '600~900' : '500~800';
    const preOutputRequirement = isRiskGradingTemplate
      ? isMultiRoundSynthesis
        ? '【输出前置要求（先完成计算，勿在正文开头先铺陈细节）】：动笔前先完成**合规维度交叉校准**（结合你在第 1 轮的合规核查报告及第 2 轮以来各专家的交叉质证与最新线索，确认或修正合规维度 0~100 风险分，若有新疑点可补查）并算好四维加权总分；正文第一行必须直接亮出终审定级与综合风险分，合规核查要点放到第 2 节各维度速览中呈现。\n'
        : '【输出前置要求（先完成核查计算，勿在正文开头先铺陈细节）】：动笔前先独立完成合规、监管问询、立案诉讼与舆情联网核查并算出合规维度 `0~100` 风险分（切勿跳过自身核查职责），再完成四维加权计算；正文第一行必须直接亮出终审定级与综合风险分，合规核查要点放到第 2 节各维度速览中呈现。\n'
      : '';
    const verdictRatingRule = isRiskGradingTemplate
      ? [
          '1. **开头首行直出终审定级与综合风险分（最高优先级）**：正文**第一行**（零铺垫）必须单独以 `**【终审定级：<9档等级>｜综合风险分：<0~100>/100】**` 格式开篇（例如 `**【终审定级：中危-中｜综合风险分：48/100】**`），随后紧跟 1 句话核心定性结论。综合分严格按四维加权（**财务 30% + 债务流动性 30% + 合规监管 25% + 商业做空 15%**）计算并严格按下列区间映射到唯一等级：',
          '   • **高危（66~100 分）—— 生存危机、诚信造假、重大治理掏空或爆仓违约级风险**：`66~77 高危-低`（单一硬红线、重大表外利益输送/隐匿关联强证据链或逼近临界）/ `78~89 高危-中`（明确触发致命红线或多维高危）/ `90~100 高危-高`（暴雷/立案/违约迫在眉睫）。命中证监会立案、ST/*ST、重大违法处罚（不含常规小额业务罚单）、非标审计意见、债务实质违约或不受限资金无法覆盖短债缺口、控股股东质押率 >70% 逼近平仓、财务造假实锤，或控股股东向隐秘关联方重大利益输送/篡夺商业机会/核心大客户关联交易非关联化实锤时，综合分**保底 ≥75（高危）**；',
          '   • **中危（31~65 分）—— 经营承压、结构性隐患或估值透支**：`31~42 中危-低`（整体稳健仅局部轻度承压）/ `43~54 中危-中`（1~2 项典型经营、价格战、商誉或估值压力）/ `55~65 中危-高`（多项明显隐患叠加）。严禁把常规行业周期下行、单季业绩波动或普通小幅减持拔高为高危；',
          '   • **低危（0~30 分）—— 基本面健康、治理透明**：`0~10 低危-低`（现金流充沛且治理极佳）/ `11~20 低危-中`（经营稳健仅常规波动）/ `21~30 低危-高`（短期周期或情绪扰动）。若四维均无实质硬伤且现金流与治理稳健，综合分应如实落在 `0~30`（低危），不因空头人设虚高加分；',
        ].join('\n')
      : '1. **综合定级与核心结论**（若涉及风险评估需给出 高危 / 中危 / 低危 及细分 高/中/低 明确分级）；';
    const dimensionSummaryRule = isRiskGradingTemplate
      ? '2. **各维度核心发现速览**（含你本人的合规监管与舆情核查要点，每个专家维度限 1 行提炼并注明其独立评分/评级，禁止大段复述前文）；'
      : '2. **各维度核心发现速览**（每个专家维度限 1 行提炼并注明其独立评分/评级，禁止大段复述前文）；';
    const counterEvidenceRule = isRiskGradingTemplate
      ? '3. **反证与缓释核查**：区分风险性质客观校准——若存在可量化的硬核安全垫（如充裕不受限净现金可全额覆盖短债、自由现金流持续强劲），可客观对冲流动性或周期类压力并调低对应维度分；但对立案调查、非标审计、实质违约、造假实锤，以及控股股东重大表外利益输送/商业机会截留/核心客户关联交易非关联化等诚信治理红线，任何表内现金流或缓释均不可冲抵（若无实质缓释请直写「无有效缓释」）；'
      : needsCounterEvidenceCheck
        ? '3. **反证与缓释核查**：仅基于确凿硬事实客观核查 1~2 条反向/缓释证据（若无则直写「无有效缓释」），客观校准最终结论；'
        : '3. **核心分歧与取舍**：简明列出各方最大争议点及最终拍板依据；';
    modeInstruction = `${modeTag}请以「${currentAgent.name}」的视角收口整场讨论（篇幅严格控制在 ${lengthRange} 字）：\n${globalIronRules}\n${preOutputRequirement}【收口结构要求】：\n${verdictRatingRule}\n${dimensionSummaryRule}\n${counterEvidenceRule}\n4. **3 条可执行行动/核验清单**（可立即落地或交叉验证）；\n5. 严禁在末尾输出 [NEXT: @...] 标签。${
      options?.isSummary ? '\n（请完整完成总结圆桌纪要输出。）' : ''
    }`;
  } else if (resolvedPhase === 'rebuttal') {
    if (orchestrationMode === 'audit_synthesis') {
      const calibrationRequirement = isRiskGradingTemplate
        ? '3. **校准本维度风险评级**：根据各方交叉新线索重新确认或修正本维度判断，并在末尾输出：**【本维度最新风险分：XX/100｜本维度最新评级：...】+ 校准依据**；'
        : '3. **校准本维度判断**：说明经全局交叉复核后，你对本维度的核心结论是维持、强化还是修正，并陈述校准理由；';

      const secondCheckRule = isRiskGradingTemplate
        ? '2. **补充反证、异常交易穿透与盲区补扫**：结合自身专业视角提出新角度或反证；**严禁把前序一笔带过的股权转让、退出参股、资产剥离、大客户/大供应商异动当作既定背景跳过**，必须联网穿透其交易主体（上市公司表内 vs 控股股东表外）、交易对手实控人及对价公允性，并主动补扫第 1 轮可能遗漏的跨年度历史负面与治理利益输送盲区；'
        : '2. **补充反证与二次核验**：结合自身专业视角提出新角度或反证（若开启联网搜索，针对他方暴露的疑点做补充联网求证）；';

      modeInstruction = [
        `【第 ${currentRound} 轮全局交叉深挖与复核规范】（篇幅严格控制在 250~500 字）：`,
        globalIronRules,
        '【本轮要求】：',
        '本轮解除第 1 轮职责禁区，请全盘审阅第 1 轮所有成员的独立报告及后续发言，展开跨维度深度交叉复核：',
        '1. **交叉印证与矛盾深挖**：指出不同维度之间的风险联动/相互强化之处，或质疑他方报告中的逻辑漏洞、假设矛盾与证据缺口；',
        secondCheckRule,
        calibrationRequirement,
        '4. （可选）若需指定未发言成员回应你的具体追问，可在最后一行单独输出 [NEXT: @成员名]。',
      ].join('\n');
    } else {
      modeInstruction = `【第 ${currentRound} 轮交叉质证与补盲规范】（篇幅严格控制在 150~300 字）：\n${globalIronRules}\n【本轮仅允许以下三类增量动作之一，严禁重复自己在第 1 轮已陈述的论点】：\n• 指出前序专家某条具体论断的逻辑漏洞或数据矛盾；\n• 补充前序遗漏的高价值反证、时间线或关键变量；\n• 若你在本维度已无实质新增发现或异议，请仅用 1 句话确认并在回复最后一行单独输出 [PASS]。\n（可选）若需指定未发言成员回应你的具体追问，在最后一行输出 [NEXT: @成员名]；若认为讨论已充分收敛，在最后一行输出 [CONSENSUS]。`;
    }
  } else {
    const handoffInstruction =
      orchestrationMode === 'audit_synthesis' && currentRound === 1
        ? '5. 严格限定在你的专属职责内，禁止越界讨论其他成员维度；本轮按既定分工一次到位。'
        : '5. （可选）如需点名在席其他成员回应具体追问，在最后一行单独输出 [NEXT: @成员名]；若认为各方已达成共识无需继续，在最后一行输出 [CONSENSUS]。';
    const auditLengthRange = isRiskGradingTemplate ? '150~600' : '250~400';
    const auditEndingRule = isRiskGradingTemplate
      ? '4. 按真实证据输出 **0~5 条结构化要点**（仅列出有硬数据/公告支撑的发现；若本维度基本面健康、无实质异常，仅用 2~3 句列出关键健康指标如净现金、经营现金流、低质押率等即可，**严禁把常规波动硬凑成风险要点**）；末尾必须独立输出本维度量化风险分与 9 档评级：**【本维度风险分：XX/100｜本维度评级：高危-高/高危-中/高危-低 / 中危-高/中危-中/中危-低 / 低危-高/低危-中/低危-低】+ 一句话硬依据**（0~100 分：0~30 低危=健康无实质异常、31~65 中危=经营/结构/估值隐患、66~100 高危=生存/造假/违约/高质押平仓硬伤）；'
      : '4. 严格输出 **3~5 条结构化要点**（每条按「**【要点】** 核心结论 + 具体数据/证据」书写），末尾给出一句本维度定性判断；';
    const synthBlindGuard =
      orchestrationMode === 'audit_synthesis' && isDesignatedSynthesizer
        ? '\n6. 【独立盲审提示】：当前处于第 1 轮独立盲审阶段（非终审收口阶段）。请仅围绕你自身专属专业维度完成独立核查与评级/判断，暂不汇总其他维度，严禁在此阶段提前汇总其他维度或给出最终全局定级；综合终审将在后续轮次完成后统一执行。'
        : '';
    modeInstruction = `【第 1 轮专属分工发言规范】（篇幅严格控制在 ${auditLengthRange} 字）：\n${globalIronRules}\n${auditEndingRule}\n${handoffInstruction}${synthBlindGuard}`;
  }

  const searchVerificationInstruction = currentAgent.searchEnabled
    ? isRiskGradingTemplate
      ? '【实时联网求证要求】：你已开启 Google 实时联网搜索能力，请执行“双轨检索”：① 精准核查最新财报（年报/中报/季报核心科目）、交易所问询函与监管公告、大股东质押与减持公告、重大诉讼；② **强制广谱负面与治理穿透扫描**——必须至少执行 1~2 次不限定单一年份、不局限于财报科目的宽口径负面争议检索（如「公司名 + 利益输送 / 掏空 / 股权转让 / 关联交易 / 质疑 / 实控人」），避免因只查最新年报窄词与时间近因偏误而漏掉控股股东表外资产腾挪、商业机会截留、隐秘关联方接盘等媒体深度起底。关键数字与交易事实须注明报告期或出处；若某项指标经核查完全正常请如实写「未检索到公开异常」，严禁凭空编造。'
      : isFinanceTemplate
        ? '【实时联网求证要求】：你已开启 Google 实时联网搜索能力，请优先检索最新财报（年报/中报/季报核心科目）、交易所问询函与监管公告、大股东质押与减持公告、重大诉讼及市场负面舆情进行交叉验证，关键数字须注明报告期或出处；若某项指标经核查完全正常请如实写「未检索到公开异常」，严禁凭空编造。'
        : '【实时联网求证要求】：你已开启 Google 实时联网搜索能力，请主动检索最新公开数据、官方公告、权威报道与实时动态进行交叉验证，关键论据须注明时间周期或来源；若未查到确切问题请直写「未检索到公开异常」，严禁编造或空话凑字数。'
    : '';

  const systemText = [
    `你是「${currentAgent.name}」（头衔：${currentAgent.roleTitle}）。`,
    `你的人设与职责：${currentAgent.systemPrompt}`,
    `当前圆桌在席成员包括：\n${activeMembersList}`,
    session.topic.trim() ? `当前圆桌议题背景：${session.topic.trim()}` : '',
    searchVerificationInstruction,
    modeInstruction,
  ]
    .filter(Boolean)
    .join('\n\n');

  // Filter messages with physical blind-audit batch exclusion & failed-batch visibility for synthesizer
  const validMessages = session.messages.filter((msg) => {
    if (options?.blindBatchId && msg.batchId === options.blindBatchId) {
      return false;
    }
    if (msg.isError) {
      return (
        msg.senderType === 'agent' && Boolean(msg.batchId) && msg.batchId !== options?.blindBatchId
      );
    }
    const hasContent = typeof msg.content === 'string' && msg.content.trim().length > 0;
    const hasAttachments =
      msg.senderType === 'user' && Array.isArray(msg.attachments) && msg.attachments.length > 0;
    return hasContent || hasAttachments;
  });

  const rawTurns: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];

  for (const msg of validMessages) {
    if (msg.senderType === 'agent' && msg.agentId === currentAgent.id && !msg.isError) {
      rawTurns.push({ role: 'model', parts: [{ text: msg.content.trim() }] });
    } else if (msg.senderType === 'user') {
      const userParts: Array<Record<string, unknown>> = [];
      if (msg.attachments && msg.attachments.length > 0) {
        for (const att of msg.attachments) {
          if (att.category === 'image' || att.category === 'document') {
            if (att.base64Data) {
              userParts.push({
                inlineData: {
                  mimeType:
                    att.type || (att.category === 'document' ? 'application/pdf' : 'image/png'),
                  data: att.base64Data,
                },
              });
            }
          } else if (att.category === 'text') {
            const ext = att.name.includes('.') ? att.name.split('.').pop() || '' : '';
            userParts.push({
              text: `[File: ${att.name}]\n\`\`\`${ext}\n${att.textContent || ''}\n\`\`\``,
            });
          }
        }
      }
      const trimmedContent = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (trimmedContent.length > 0) {
        userParts.push({
          text: `<host_request>\n${trimmedContent}\n</host_request>`,
        });
      }
      if (userParts.length > 0) {
        rawTurns.push({ role: 'user', parts: userParts });
      }
    } else {
      const escapedSpeaker = escapeXmlAttr(msg.senderName || '专家');
      const roleAttr = msg.senderRole ? ` role="${escapeXmlAttr(msg.senderRole)}"` : '';
      if (msg.isError) {
        const errBrief = (msg.content || '请求失败')
          .replace(/^\[[^\]]+\]:\s*/, '')
          .trim()
          .slice(0, 160);
        rawTurns.push({
          role: 'user',
          parts: [
            {
              text: `<peer_report speaker="${escapedSpeaker}"${roleAttr} status="failed">\n该专家本次检索/生成失败（${errBrief}），此维度数据缺失，请在终审结论中明确提示该维度未完成核验，严禁假设无风险。\n</peer_report>`,
            },
          ],
        });
      } else if (msg.phase === 'synthesis' || msg.isSummary) {
        rawTurns.push({
          role: 'user',
          parts: [
            {
              text: `<final_verdict speaker="${escapedSpeaker}"${roleAttr}>\n${msg.content.trim()}\n</final_verdict>`,
            },
          ],
        });
      } else {
        rawTurns.push({
          role: 'user',
          parts: [
            {
              text: `<peer_report speaker="${escapedSpeaker}"${roleAttr} status="ok">\n${msg.content.trim()}\n</peer_report>`,
            },
          ],
        });
      }
    }
  }

  // Merge adjacent identical roles using separate Gemini parts[] entries
  const mergedContents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> =
    [];

  for (const turn of rawTurns) {
    if (turn.parts.length === 0) continue;
    if (mergedContents.length > 0 && mergedContents[mergedContents.length - 1].role === turn.role) {
      mergedContents[mergedContents.length - 1].parts.push(...turn.parts);
    } else {
      mergedContents.push({
        role: turn.role,
        parts: [...turn.parts],
      });
    }
  }

  // Append guaranteed trailing <turn_directive> when turnContext is provided, or preserve legacy fallback
  if (options?.turnContext) {
    let directiveBody: string;
    if (options.isSummary) {
      directiveBody = isRiskGradingTemplate
        ? '请综合各方已披露的独立报告与核验结果，在 600~900 字内完成总结圆桌纪要；正文第一行必须先直接输出 **【终审定级：<9档等级>｜综合风险分：<XX>/100】** 与一句话核心定性，再展开各维度速览与 3 条核验清单。'
        : '请综合各方已披露的独立报告与核验结果，在 500~800 字内完成总结圆桌纪要。';
    } else if (resolvedPhase === 'synthesis') {
      const isMultiRoundSynthesis = !options?.isSummary && maxRounds >= 2;
      if (isRiskGradingTemplate) {
        directiveBody = isMultiRoundSynthesis
          ? '请结合你在第 1 轮的合规独立核查报告与第 2 轮以来的各维度交叉质证与最新风险分（含任何 status="failed" 缺口声明），先完成四维加权（0~100）与 9 档定级计算，在 600~900 字内输出终审结论：正文第一行必须先直接给出 **【终审定级：<9档等级>｜综合风险分：<XX>/100】** 与一句话核心定性，再展开各维度速览、反证缓释与 3 条核验清单，切勿逐条复述前文。'
          : '请先在思考中独立完成合规、监管问询、立案诉讼与舆情联网核查并算出合规维度 0~100 风险分，再结合以上各维度独立报告与风险分（含任何 status="failed" 缺口声明）完成四维加权（0~100）与 9 档风险定级；在 600~900 字内输出终审结论，正文第一行必须先直接给出 **【终审定级：<9档等级>｜综合风险分：<XX>/100】** 与一句话核心定性，再展开各维度速览（含合规核查要点）、反证缓释与 3 条核验清单，切勿逐条复述前文。';
      } else {
        directiveBody = isMultiRoundSynthesis
          ? '请综合第 1 轮各维度盲审报告与第 2 轮以来的交叉复核修订（含任何 status="failed" 缺口声明），在 500~800 字内完成终审收口定级、客观校准与 3 条可执行清单，切勿逐条复述前文。'
          : '请综合以上各维度独立报告（含任何 status="failed" 缺口声明），在 500~800 字内完成终审收口定级、客观校准与 3 条可执行清单，切勿逐条复述前文。';
      }
    } else if (resolvedPhase === 'rebuttal') {
      if (orchestrationMode === 'audit_synthesis') {
        directiveBody = isRiskGradingTemplate
          ? `当前为第 ${currentRound} 轮全局交叉深挖（250~500 字）。已解除第 1 轮职责禁区，请对前序各方报告展开跨维质证、矛盾深挖，并对前序提及但未穿透的股权转让/表外投资/大客户交易对手及跨年度盲区做联网核查，在末尾给出【本维度最新风险分：XX/100｜本维度最新评级：...】+ 校准依据。`
          : `当前为第 ${currentRound} 轮全局交叉深挖（250~500 字）。已解除第 1 轮职责禁区，请对前序各方报告展开跨维质证、矛盾深挖与反证核验，并明确本维度最新结论是维持还是修正。`;
      } else {
        directiveBody = `当前为第 ${currentRound} 轮交叉质证（150~300 字）。请仅提出前序遗漏的新证据或具体反驳，严禁复述第 1 轮内容；若无新增请简短表态并在末行输出 [PASS]。`;
      }
    } else if (options.blindBatchId) {
      if (orchestrationMode === 'audit_synthesis' && isDesignatedSynthesizer) {
        directiveBody = isRiskGradingTemplate
          ? '当前处于第 1 轮独立盲审阶段（非终审收口阶段）。请仅围绕你自身专属合规舆情维度在 150~600 字内输出有硬证据的发现，给出本维度 0~100 风险分与 9 档评级；暂不汇总其他维度，严禁在此阶段提前汇总其他维度或给出最终全局定级；综合终审将在后续轮次完成后统一执行。'
          : '当前处于第 1 轮独立盲审阶段（非终审收口阶段）。请严格围绕你专属专业维度输出 250~400 字结构化核心发现；暂不汇总其他维度，严禁在此阶段提前汇总其他维度或给出最终全局定级；综合终审将在后续轮次完成后统一执行。';
      } else {
        directiveBody = isRiskGradingTemplate
          ? '当前为独立盲审阶段（仅你能看到自己的分析进程）。请严格围绕你的专属职责在 150~600 字内输出有硬证据的发现（0~5 条，健康维度直接亮出关键健康指标即可，切勿硬凑风险），并在末尾给出本维度 0~100 量化风险分与 9 档评级，第一句直奔结论。'
          : '当前为独立盲审阶段（仅你能看到自己的分析进程）。请严格围绕你的专属职责输出 250~400 字结构化核心发现（3~5 条要点），第一句直奔结论，严禁越界或寒暄。';
      }
    } else {
      directiveBody =
        '请严格围绕你的专属职责输出 250~400 字结构化核心发现（3~5 条要点），第一句直奔结论，严禁复述前序成员已提及内容。';
    }

    const directiveText = `<turn_directive phase="${resolvedPhase}" round="${currentRound}/${maxRounds}" blind="${Boolean(
      options.blindBatchId
    )}">\n${directiveBody}\n</turn_directive>`;

    if (mergedContents.length > 0 && mergedContents[mergedContents.length - 1].role === 'user') {
      mergedContents[mergedContents.length - 1].parts.push({ text: directiveText });
    } else {
      mergedContents.push({
        role: 'user',
        parts: [{ text: directiveText }],
      });
    }
  } else if (mergedContents.length === 0) {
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
      thinkingLevel: GeminiThinkingLevel;
    };
  } = {
    temperature: typeof currentAgent.temperature === 'number' ? currentAgent.temperature : 0.8,
    maxOutputTokens: resolveEffectiveGroupChatMaxOutputTokens(
      session.maxTokens,
      currentAgent,
      options
    ),
  };

  if (currentAgent.thinkingEnabled) {
    generationConfig.thinkingConfig = {
      includeThoughts: true,
      thinkingLevel: toGeminiThinkingLevel(currentAgent.thinkingLevel),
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

export function orderQueueWithSynthesizerTail(
  ids: ReadonlyArray<string>,
  synthesizerId?: string
): string[] {
  if (!synthesizerId || !ids.includes(synthesizerId)) {
    return [...ids];
  }
  return [...ids.filter((id) => id !== synthesizerId), synthesizerId];
}

export function buildAuditFollowUpQueue(
  members: ReadonlyArray<GroupAgentMember>,
  options: {
    maxRounds: number;
    spokenCount: number;
    synthesizerAgentId?: string;
  }
): SpeakerQueueState {
  const enabledIds = members.filter((m) => m.enabled).map((m) => m.id);
  const maxRounds = Math.max(2, Math.min(4, options.maxRounds));
  const validSynthId =
    options.synthesizerAgentId && enabledIds.includes(options.synthesizerAgentId)
      ? options.synthesizerAgentId
      : undefined;
  const queue =
    maxRounds === 2 ? orderQueueWithSynthesizerTail(enabledIds, validSynthId) : [...enabledIds];

  return {
    queue,
    spokenInRound: [],
    currentRound: 2,
    maxRounds,
    spokenCount: options.spokenCount,
    maxTotalSpoken: Math.min(16, Math.max(1, enabledIds.length * maxRounds)),
    mode: 'discussion',
    orchestrationMode: 'audit_synthesis',
    synthesizerAgentId: validSynthId,
    consensusSignaled: false,
    roundSubstantiveCount: 0,
  };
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
      isTargetedMention: true,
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
      maxTotalSpoken: Math.min(16, Math.max(1, enabledCount)),
      mode: 'discussion',
      orchestrationMode,
      synthesizerAgentId: validSynthId,
      consensusSignaled: false,
      roundSubstantiveCount: 0,
    };
  }

  const defaultRounds = orchestrationMode === 'audit_synthesis' ? 1 : 2;
  const maxRounds = Math.max(1, Math.min(4, options.maxAutoRounds ?? defaultRounds));
  const maxTotalSpoken = Math.min(16, Math.max(1, enabledCount * maxRounds));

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

  // Effective [CONSENSUS]: immediately terminate on Round 2+ or end of round (phased_debate only)
  if (
    orchestrationMode !== 'audit_synthesis' &&
    lastResult.reachedConsensus &&
    (state.currentRound >= 2 || remQueue.length === 0)
  ) {
    return stopWith();
  }

  const canStartNextRound =
    state.currentRound < state.maxRounds &&
    (orchestrationMode === 'audit_synthesis' ||
      (!nextConsensusSignaled && !(state.currentRound >= 2 && nextSubstantiveCount === 0)));

  const allowNextHandoff = !(orchestrationMode === 'audit_synthesis' && state.currentRound === 1);

  // Anti-loop [NEXT: @agent] handoff
  if (allowNextHandoff && lastResult.nextAgentId && enabledIds.includes(lastResult.nextAgentId)) {
    const nextId = lastResult.nextAgentId;

    if (remQueue.includes(nextId)) {
      const isFinalRound = state.currentRound === state.maxRounds;
      let nextQueue: string[];
      if (isFinalRound && synthesizerId && nextId === synthesizerId && remQueue.length > 1) {
        // Keep designated synthesizer at tail so remaining speakers finish before final synthesis
        nextQueue = [...remQueue.filter((id) => id !== synthesizerId), synthesizerId];
      } else {
        const keepSynthTail =
          isFinalRound &&
          Boolean(synthesizerId) &&
          nextId !== synthesizerId &&
          remQueue.includes(synthesizerId!);
        nextQueue = keepSynthTail
          ? [
              nextId,
              ...remQueue.filter((id) => id !== nextId && id !== synthesizerId),
              synthesizerId!,
            ]
          : [nextId, ...remQueue.filter((id) => id !== nextId)];
      }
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
      // Do not allow [NEXT: @other] to evict remaining user-targeted @mention speakers or exceed maxTotalSpoken
      if (state.isTargetedMention || newSpokenCount + remQueue.length >= state.maxTotalSpoken) {
        return {
          ...state,
          queue: remQueue,
          spokenInRound: nextSpokenInRound,
          spokenCount: newSpokenCount,
          consensusSignaled: nextConsensusSignaled,
          roundSubstantiveCount: nextSubstantiveCount,
        };
      }
      const isFinalRound = state.currentRound === state.maxRounds;
      let nextQueue: string[];
      if (isFinalRound && synthesizerId && nextId === synthesizerId) {
        nextQueue = [...remQueue.filter((id) => id !== synthesizerId), synthesizerId];
      } else {
        const keepSynthTail =
          isFinalRound &&
          Boolean(synthesizerId) &&
          nextId !== synthesizerId &&
          remQueue.includes(synthesizerId!);
        nextQueue = keepSynthTail
          ? [nextId, ...remQueue.filter((id) => id !== synthesizerId), synthesizerId!]
          : [nextId, ...remQueue];
      }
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
      let nextRoundQueue: string[];
      if (nextRound === state.maxRounds && synthesizerId && enabledIds.includes(synthesizerId)) {
        nextRoundQueue =
          nextId === synthesizerId && others.length > 0
            ? orderQueueWithSynthesizerTail(enabledIds, synthesizerId)
            : others.includes(synthesizerId)
              ? [nextId, ...others.filter((id) => id !== synthesizerId), synthesizerId]
              : [nextId, ...others];
      } else {
        nextRoundQueue = [nextId, ...others];
      }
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

export const WORKBENCH_MODE_STORAGE_KEY = 'app_hub_workbench_mode_v1';

export type WorkbenchMode = 'single' | 'roundtable';

export function loadWorkbenchMode(storage?: StorageLike): WorkbenchMode {
  try {
    const store = storage || getDefaultStorage();
    if (!store) return 'single';
    return store.getItem(WORKBENCH_MODE_STORAGE_KEY) === 'roundtable' ? 'roundtable' : 'single';
  } catch {
    return 'single';
  }
}

export function saveWorkbenchMode(mode: WorkbenchMode, storage?: StorageLike): void {
  try {
    const store = storage || getDefaultStorage();
    if (!store) return;
    store.setItem(WORKBENCH_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function calculateGroupSessionTokenBreakdown(
  messages: ReadonlyArray<GroupChatMessage>
): PlaygroundSessionTokenBreakdown {
  let input = 0;
  let cached = 0;
  let output = 0;
  let thoughts = 0;

  for (const msg of messages) {
    if (typeof msg.inputTokens === 'number' && Number.isFinite(msg.inputTokens)) {
      input += msg.inputTokens;
    }
    if (typeof msg.cachedTokens === 'number' && Number.isFinite(msg.cachedTokens)) {
      cached += msg.cachedTokens;
    }
    if (typeof msg.outputTokens === 'number' && Number.isFinite(msg.outputTokens)) {
      output += msg.outputTokens;
    }
    if (typeof msg.thoughtsTokens === 'number' && Number.isFinite(msg.thoughtsTokens)) {
      thoughts += msg.thoughtsTokens;
    }
  }

  // `outputTokens` already includes `thoughtsTokens`, so do not double-count `thoughts`.
  return {
    total: input + output,
    input,
    cached,
    output,
    thoughts,
  };
}

export function groupChatMessageToStatsTurn(msg: GroupChatMessage): PlaygroundChatTurn {
  return {
    id: msg.id,
    role: msg.senderType === 'user' ? 'user' : 'assistant',
    content: msg.content,
    attachments: msg.attachments,
    thinking: msg.thinking,
    groundingMetadata: msg.groundingMetadata,
    latencyMs: msg.latencyMs,
    statusCode: msg.statusCode,
    inputTokens: msg.inputTokens,
    outputTokens: msg.outputTokens,
    cachedTokens: msg.cachedTokens,
    thoughtsTokens: msg.thoughtsTokens,
    thinkingDurationMs: msg.thinkingDurationMs,
    ttftMs: msg.ttftMs,
    lastOutputMs: msg.lastOutputMs,
    outputChunks: msg.outputChunks,
    nonStream: msg.nonStream,
    isError: msg.isError,
    timestamp: msg.timestamp,
  };
}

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
        (m: Partial<GroupAgentMember>, idx: number) => {
          const trimmedModel = typeof m.model === 'string' ? m.model.trim() : '';
          const resolvedModel =
            trimmedModel === 'gemini-pro-latest'
              ? 'gemini-4-latest'
              : (trimmedModel && m.model) || 'gemini-flash-latest';

          return {
            id: m.id || `agent_${idx}`,
            name: m.name || `成员 ${idx + 1}`,
            roleTitle: m.roleTitle || '',
            avatarColor:
              m.avatarColor || AVATAR_GRADIENT_OPTIONS[idx % AVATAR_GRADIENT_OPTIONS.length],
            systemPrompt: m.systemPrompt || '',
            model: resolvedModel,
            isCustomModel: Boolean(m.isCustomModel),
            thinkingEnabled: Boolean(m.thinkingEnabled),
            thinkingLevel: normalizeThinkingLevel(m.thinkingLevel),
            searchEnabled: Boolean(m.searchEnabled),
            temperature: typeof m.temperature === 'number' ? m.temperature : 0.8,
            enabled: m.enabled !== false,
          };
        }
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
        maxTokens:
          typeof s.maxTokens === 'number' && Number.isFinite(s.maxTokens) && s.maxTokens > 0
            ? s.maxTokens
            : DEFAULT_GROUP_CHAT_MAX_TOKENS,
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

export type AuditExecutionPlan =
  | {
      kind: 'parallel_map_reduce';
      parallelAgentIds: string[];
      synthesizerAgentId: string;
      followUpRounds: number;
    }
  | { kind: 'sequential' };

export function resolveAuditExecutionPlan(
  session: Pick<
    GroupChatSession,
    'members' | 'templateId' | 'orchestrationMode' | 'synthesizerAgentId' | 'maxAutoRounds'
  >,
  options?: {
    mode?: 'discussion' | 'single' | 'summary';
    userText?: string;
    isFollowUpRound?: boolean;
  }
): AuditExecutionPlan {
  const mode = options?.mode ?? 'discussion';
  if (mode !== 'discussion' || options?.isFollowUpRound) {
    return { kind: 'sequential' };
  }

  const matchedTemplate = PRESET_GROUP_TEMPLATES.find((t) => t.id === session.templateId);
  const orchestrationMode: GroupOrchestrationMode =
    session.orchestrationMode ?? matchedTemplate?.orchestrationMode ?? 'phased_debate';
  if (orchestrationMode !== 'audit_synthesis') {
    return { kind: 'sequential' };
  }

  const enabledMembers = session.members.filter((m) => m.enabled);
  const mentions = extractMentionedAgentIds(options?.userText || '', enabledMembers);
  if (mentions.length > 0) {
    return { kind: 'sequential' };
  }

  const synthesizer = resolveSessionSynthesizer(session);
  if (!synthesizer) {
    return { kind: 'sequential' };
  }

  const nonSynthParallelIds = enabledMembers
    .filter((m) => m.id !== synthesizer.id)
    .map((m) => m.id);
  if (nonSynthParallelIds.length < 2) {
    return { kind: 'sequential' };
  }

  const maxRounds = Math.max(1, Math.min(4, session.maxAutoRounds ?? 1));
  const followUpRounds = Math.max(0, maxRounds - 1);
  const parallelAgentIds =
    followUpRounds > 0 ? enabledMembers.map((m) => m.id) : nonSynthParallelIds;

  return {
    kind: 'parallel_map_reduce',
    parallelAgentIds,
    synthesizerAgentId: synthesizer.id,
    followUpRounds,
  };
}

export type GroupedDisplayItem =
  | { kind: 'single'; message: GroupChatMessage; index: number }
  | {
      kind: 'parallel_batch';
      batchId: string;
      messages: GroupChatMessage[];
      startIndex: number;
    };

export function groupMessagesForDisplay(
  messages: ReadonlyArray<GroupChatMessage>
): GroupedDisplayItem[] {
  const result: GroupedDisplayItem[] = [];
  let i = 0;

  while (i < messages.length) {
    const current = messages[i];
    if (current.senderType === 'agent' && current.batchId) {
      const batchId = current.batchId;
      const startIndex = i;
      const group: GroupChatMessage[] = [current];
      let j = i + 1;
      while (
        j < messages.length &&
        messages[j].senderType === 'agent' &&
        messages[j].batchId === batchId
      ) {
        group.push(messages[j]);
        j++;
      }

      if (group.length >= 2) {
        result.push({
          kind: 'parallel_batch',
          batchId,
          messages: group,
          startIndex,
        });
      } else {
        result.push({ kind: 'single', message: current, index: i });
      }
      i = j;
    } else {
      result.push({ kind: 'single', message: current, index: i });
      i++;
    }
  }

  return result;
}

export function extractAuditPreviewLine(content: string, thinking?: string): string {
  if (content && content.trim()) {
    const lines = content.split(/\r?\n/);
    let latestHeading = '';

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      const bracketBoldMatch = trimmed.match(/^(?:[-*+]\s+|\d+\.\s+)?\*\*【([^】]+)】\*\*/);
      if (bracketBoldMatch && bracketBoldMatch[1]) {
        latestHeading = bracketBoldMatch[1].trim();
        continue;
      }

      const boldLineMatch = trimmed.match(/^(?:[-*+]\s+|\d+\.\s+|#+\s+)?\*\*([^*\n]{2,40})\*\*/);
      if (boldLineMatch && boldLineMatch[1]) {
        latestHeading = boldLineMatch[1].replace(/^【|】$/g, '').trim();
        continue;
      }

      const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch && headingMatch[1]) {
        latestHeading = headingMatch[1].replace(/\*\*/g, '').trim();
      }
    }

    if (latestHeading) {
      return latestHeading.length > 60 ? `${latestHeading.slice(0, 60)}...` : latestHeading;
    }

    for (const rawLine of lines) {
      const cleaned = rawLine
        .trim()
        .replace(/^(?:[-*+]\s+|\d+\.\s+|#+\s+|>\s+)/, '')
        .replace(/\*\*/g, '')
        .trim();
      if (cleaned) {
        return cleaned.length > 60 ? `${cleaned.slice(0, 60)}...` : cleaned;
      }
    }
  }

  if (thinking && thinking.trim()) {
    return extractLatestThoughtHeading(thinking);
  }

  return '';
}

export interface RegenerateSynthesisContext {
  batchEndIdx: number;
  insertIdx: number;
  staleVerdictId?: string;
  preSynthesisMessages: GroupChatMessage[];
}

export function buildRegenerateSynthesisContext(
  messages: ReadonlyArray<GroupChatMessage>,
  batchId: string
): RegenerateSynthesisContext | null {
  const batchStartIdx = messages.findIndex(
    (m) => m.senderType === 'agent' && m.batchId === batchId
  );
  if (batchStartIdx === -1) return null;

  let batchEndIdx = batchStartIdx + 1;
  while (
    batchEndIdx < messages.length &&
    messages[batchEndIdx].senderType === 'agent' &&
    messages[batchEndIdx].batchId === batchId
  ) {
    batchEndIdx++;
  }

  let turnWindowEnd = batchEndIdx;
  while (turnWindowEnd < messages.length && messages[turnWindowEnd].senderType !== 'user') {
    turnWindowEnd++;
  }

  const relativeStaleIdx = messages
    .slice(batchEndIdx, turnWindowEnd)
    .findIndex((m) => m.phase === 'synthesis' || Boolean(m.isSummary));
  const insertIdx = relativeStaleIdx !== -1 ? batchEndIdx + relativeStaleIdx : turnWindowEnd;
  const staleVerdictId = relativeStaleIdx !== -1 ? messages[insertIdx].id : undefined;

  return {
    batchEndIdx,
    insertIdx,
    staleVerdictId,
    preSynthesisMessages: messages.slice(0, insertIdx),
  };
}

export function patchSessionMessagesIfPresent(
  sessions: ReadonlyArray<GroupChatSession>,
  sessionId: string,
  patches: ReadonlyMap<string, Partial<GroupChatMessage>>
): GroupChatSession[] {
  const idx = sessions.findIndex((s) => s.id === sessionId);
  if (idx === -1) {
    return [...sessions];
  }

  const target = sessions[idx];
  let changed = false;
  const nextMessages = target.messages.map((m) => {
    const patch = patches.get(m.id);
    if (!patch) return m;
    changed = true;
    return { ...m, ...patch };
  });

  if (!changed) {
    return [...sessions];
  }

  const nextSessions = [...sessions];
  nextSessions[idx] = {
    ...target,
    messages: nextMessages,
    updatedAt: Date.now(),
  };
  return nextSessions;
}

export interface TemplateSelectionResult {
  sessions: GroupChatSession[];
  activeSessionId: string;
}

export function resolveSessionForTemplateSelection(
  sessions: ReadonlyArray<GroupChatSession>,
  activeSessionId: string,
  templateId: string
): TemplateSelectionResult {
  const activeSession = sessions.find((s) => s.id === activeSessionId);
  const existingEmptySameTemplate = sessions.find(
    (s) => s.templateId === templateId && s.messages.length === 0
  );

  if (existingEmptySameTemplate) {
    const shouldPruneActive =
      Boolean(activeSession) &&
      activeSession!.id !== existingEmptySameTemplate.id &&
      activeSession!.messages.length === 0 &&
      !activeSession!.isCustomTitle;
    const nextSessions = shouldPruneActive
      ? sessions.filter((s) => s.id !== activeSession!.id)
      : [...sessions];
    return {
      sessions: nextSessions,
      activeSessionId: existingEmptySameTemplate.id,
    };
  }

  const fresh = createGroupChatSessionFromTemplate(templateId);

  if (activeSession && activeSession.messages.length === 0 && !activeSession.isCustomTitle) {
    const nextSessions = sessions.map((s) => (s.id === activeSession.id ? fresh : s));
    return {
      sessions: nextSessions,
      activeSessionId: fresh.id,
    };
  }

  return {
    sessions: [fresh, ...sessions],
    activeSessionId: fresh.id,
  };
}
