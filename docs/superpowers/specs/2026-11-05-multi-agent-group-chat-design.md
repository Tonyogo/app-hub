# 多 Agent 实时圆桌群聊（Agent Group Chat）设计文档

> **日期**: 2026-11-05  
> **状态**: 已评审确认 (Approved in Brainstorming)  
> **定位**: `app-hub` 发现页（`DiscoverHubView`）内置 Web 应用（`type: 'builtin'`, `id: 'agentGroupChat'`）

---

## 1. 目标与背景 (Purpose & Intent)

在 `app-hub` 控制台的「发现（Discover）」页中新增一个支持**多 Agent 实时群聊（圆桌协作讨论）**的内置 Web 应用，与现有的「AI 对话工作台（`playground`）」并列。

### 1.1 核心价值与用户体验目标
1. **开箱即用的圆桌协作**：内置经典多角色圆桌模板（如「产品与技术架构评审团」、「创意头脑风暴工坊」、「红蓝方深度辩论赛」），用户一键即可拉起多角色团队围绕议题展开多视角交锋。
2. **高度自由的群成员定制**：支持在同一群聊内自由新增、编辑、启停、排序和删除 Agent 成员（独立设置名称、头衔、渐变头像颜色、专属人设 Prompt、Gemini 模型及 Thinking 思维链开关）。
3. **顺位破冰 + Agent 自主点名 + 人工控场合一**：
   - 用户发言若包含 `@角色名`，优先由被点名的 Agent 依次回应；否则群内已启用的 Agent 按顺位进行首轮发言破冰。
   - **零额外请求的内嵌路由**：通过提示词协议赋能 Agent 在回复末尾使用 `[NEXT: @角色名]` 主动向同伴发难/追问（动态提权插队或跨轮接力），或在达成一致时输出 `[CONSENSUS]` 自动收尾。
   - **确定性边界与随时控场**：受 `maxAutoRounds`（1~4 轮，默认 2 轮）与单次最大发言条数硬上限保护，绝不死循环烧 Token；底部提供「🔄 再讨论一轮」、「🎯 点名某人发言」、「📝 总结圆桌纪要」及流式过程中的「⏹ 停止生成」。
4. **纯粹统一的 Gemini 接口驱动**：底层统一调用本网关的 `/v1beta/models/{model}:streamGenerateContent?alt=sse` 流式接口，自动携带 `x-admin-key`，无需新增后端 Worker 路由，严格遵守 `AGENTS.md` 的边缘无状态与零阻塞流式架构约束。

---

## 2. 系统架构与修改边界 (Architecture & File Matrix)

采用**独立模块化视图 + 纯函数群聊编排引擎**架构，保持与现有 `PlaygroundView` 解耦，同时最大化纯函数的单元测试覆盖率。

| 文件路径 | 变更类型 | 职责说明 |
| --- | --- | --- |
| `ui/src/types/discoverApps.ts` | 修改 | 将 `DiscoverToolId` 扩展为 `'playground' \| 'agentGroupChat'`。 |
| `config/defaultConfig.json` | 修改 | 在 `discoverApps` 默认列表中新增 `id: "agentGroupChat"` 内置应用项。 |
| `ui/src/utils/discoverAppsStorage.ts` | 修改 | 将内置应用白名单从单一 `'playground'` 扩展为 `BUILTIN_DISCOVER_IDS = ['playground', 'agentGroupChat']`，确保老配置与云端 KV 自动合并新内置应用。 |
| `ui/src/utils/mobileViewportHelper.ts` | 修改 | `MobileDiscoverSubView` 与 `MobileSecondaryViewType` 支持 `'agentGroupChat'`，适配移动端顶栏返回、手势回退及左右抽屉互斥。 |
| `ui/src/components/DiscoverHubView.tsx` | 修改 | 支持渲染 `agentGroupChat` 卡片的专属 `Users` 图标、多语言标题与描述。 |
| `ui/src/App.tsx` | 修改 | `DiscoverSubView` 增加 `'agentGroupChat'`，懒加载挂载 `AgentGroupChatView`，同步更新面包屑与移动端次级标题。 |
| `ui/src/utils/agentGroupChatHelper.ts` | 新增 | **核心纯函数引擎**：预设圆桌模板定义、群聊第一人称视角转换（`buildGeminiGroupChatRequest`）、末尾控制指令解析与剥离（`parseAgentControlDirectives`）、用户 `@` 解析与接力队列状态机（`resolveInitialSpeakerQueue`, `resolveNextSpeakerStep`）、`localStorage` 会话持久化。 |
| `ui/src/components/AgentGroupChatView.tsx` | 新增 | **多 Agent 实时群聊工作台组件**：左侧群会话与模板抽屉、中间多角色流式气泡舞台与控场动作条、右侧群成员阵容管理与编辑弹窗。 |
| `ui/src/i18n/locales/zh.ts` & `en.ts` | 修改 | 新增发现页卡片及多 Agent 群聊界面的中英文国际化词条。 |
| `tests/agentGroupChat.test.ts` | 新增 | 针对发现页内置合并、Gemini 群聊视角转换、控制指令剥离、接力队列状态机及存储持久化的完整单元测试。 |

---

## 3. 核心数据模型 (`ui/src/utils/agentGroupChatHelper.ts`)

```ts
export interface GroupAgentMember {
  id: string;
  name: string;             // 角色名称，如 "首席架构师"
  roleTitle: string;        // 角色头衔，如 "系统架构与高可用专家"
  avatarColor: string;      // Tailwind 渐变类，如 "from-blue-500 to-cyan-600"
  systemPrompt: string;     // 角色专属人设与评审维度
  model: string;            // Gemini 模型，如 "gemini-pro-latest" | "gemini-flash-latest"
  isCustomModel?: boolean;  // 是否使用自定义模型名
  thinkingEnabled: boolean; // 是否启用 Gemini thinkingConfig (thinkingBudget: 24576)
  temperature: number;      // 采样温度，默认 0.8
  enabled: boolean;         // 是否在席参与发言
}

export type GroupMessageSenderType = 'user' | 'agent';

export interface GroupChatMessage {
  id: string;
  senderType: GroupMessageSenderType;
  agentId?: string;          // senderType === 'agent' 时关联的成员 ID
  senderName: string;        // 发言者显示名
  senderRole?: string;       // 发言者头衔
  avatarColor?: string;      // 发言者头像渐变色
  model?: string;            // 实际调用的 Gemini 模型名
  content: string;           // 剥离末尾控制标签后的干净正文
  thinking?: string;         // 思维链内容
  nextAgentMention?: string; // 解析出的 [NEXT: @xxx] 成员名
  reachedConsensus?: boolean;// 是否包含 [CONSENSUS]
  isSummary?: boolean;       // 是否为圆桌总结陈词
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
  topic: string;             // 群背景 / 共享议题说明
  maxAutoRounds: number;     // 单次触发最大自动讨论轮数 (1 ~ 4，默认 2)
  maxTokens: number;         // 单次发言最大输出 token (默认 4096)
  members: GroupAgentMember[];
  messages: GroupChatMessage[];
  createdAt: number;
  updatedAt: number;
}
```

---

## 4. Gemini 群聊视角组装与接力状态机

### 4.1 群聊第一人称视角转换 (`buildGeminiGroupChatRequest`)
由于 Gemini `/v1beta/models/{model}:streamGenerateContent?alt=sse` 接口要求 `contents` 由 `'user'` 与 `'model'` 角色构成且严格避免非法连续角色，当轮到成员 $A_i$ 发言时：

1. **系统指令 (`systemInstruction`) 组装**：
   - **身份宣告**：`你是「{currentAgent.name}」（头衔：{currentAgent.roleTitle}）。你的人设与职责：{currentAgent.systemPrompt}`
   - **圆桌上下文**：列出当前群聊所有在席成员名单（`name` + `roleTitle`）及群共同背景 `session.topic`（若有）。
   - **发言规范与内嵌路由协议**：
     - 请直接以「{currentAgent.name}」的第一人称发表你的核心观点，**严禁**在回复开头添加 `[自己的名字]:` 前缀；
     - 鼓励结合自身专业视角对前序成员的观点进行补充、质疑或修正；
     - **交接棒指令（可选）**：若你希望点名某位在席成员紧接着回应你的追问，请在回复的**最后一行**单独输出 `[NEXT: @成员名称]`；若你认为当前议题各方已充分讨论并达成共识、无需继续自动交锋，请在回复的**最后一行**单独输出 `[CONSENSUS]`（若为「总结圆桌纪要」模式，则追加总结陈词专用提示词且不输出 `[NEXT]`）。

2. **消息历史 (`contents`) 视角映射与相邻合并**：
   - 过滤掉 `isError === true` 或 `content.trim() === ''` 的无效消息。
   - 遍历有效历史消息：
     - 若 `msg.senderType === 'agent' && msg.agentId === currentAgent.id` → 映射为 `role: 'model'`，文本为 `msg.content`。
     - 若 `msg.senderType === 'user'` → 映射为 `role: 'user'`，文本为 `[主持人/用户]: ${msg.content}`。
     - 若为其他 Agent 的发言 → 映射为 `role: 'user'`，文本为 `[${msg.senderName}${msg.senderRole ? ` (${msg.senderRole})` : ''}]: ${msg.content}`。
   - **相邻同角色合并**：若连续多条消息映射后同为 `'user'`（或同为 `'model'`），使用 `\n\n` 将它们的文本合并进同一个 `parts: [{ text }]` 节点，确保 `contents` 严格满足 `user` ⇄ `model` 交替。
   - **末尾角色兜底**：若 `contents` 为空或最后一条为 `role: 'model'`（例如用户手动点击让刚刚发言完的同一个 Agent 再次补充，或直接让某人做总结纪要），自动在末尾追加一条 `role: 'user'` 的引导提示（如 `[系统控场]: 请基于以上讨论继续发表你的观点。` 或总结指令），保证请求 100% 合法。

### 4.2 控制指令实时剥离 (`parseAgentControlDirectives`)
对 Agent 输出的文本执行解析：
- 匹配末尾形如 `\[NEXT:\s*@?([^\]]+)\]`（忽略大小写）与 `\[CONSENSUS\]` 的标记；
- 从展示正文中剔除上述原始标签；
- 将提取出的候选名称与当前群内 `enabled` 的成员列表匹配（支持精确匹配或子串包含匹配，且排除自己），返回 `{ cleanContent, nextAgentId, nextAgentName, reachedConsensus }`。

### 4.3 接力发言队列状态机 (`SpeakerQueueState`)
定义纯函数驱动的队列状态：
```ts
export interface SpeakerQueueState {
  queue: string[];          // 当前轮待发言的 agentId 队列
  currentRound: number;     // 当前处于第几轮 (1-based)
  maxRounds: number;        // 本次触发允许的最大轮数
  spokenCount: number;      // 本次触发累计已发言次数
  maxTotalSpoken: number;   // 安全熔断上限 = Math.min(12, enabledCount * maxRounds)
  mode: 'discussion' | 'single' | 'summary';
}
```
1. **初始队列生成 (`createInitialSpeakerQueue`)**：
   - 若 `mode === 'single'` 或 `'summary'`：`queue = [targetAgentId]`，`maxRounds = 1`。
   - 若 `mode === 'discussion'`：
     - 解析用户最新输入中的 `@成员名`（`extractMentionedAgentIds`）。
     - 若存在匹配的 `@` 成员：第 1 轮 `queue` 为被 `@` 的已启用成员列表；
     - 若未 `@` 特定成员：第 1 轮 `queue` 为全部已启用成员的顺位列表。
2. **单步推进与动态交接 (`advanceSpeakerQueue`)**：
   - 当前发言者完成后，`spokenCount + 1`。若 `mode !== 'discussion'` 或 `spokenCount >= maxTotalSpoken`，立即终止（返回空队列）。
   - 若当前发言者输出了 `reachedConsensus === true` 且第 1 轮顺位已走完（`queue.length === 0`），立即终止自动接力。
   - 若当前发言者通过 `[NEXT: @xxx]` 指向了有效的已启用成员 `nextAgentId`（且非自身）：
     - 若 `nextAgentId` 已在当前 `queue` 中：将其移至 `queue[0]` 优先紧接发言；
     - 若 `nextAgentId` 不在当前 `queue` 中：
       - 若当前 `queue` 非空，将其插入 `queue[0]` 优先回应；
       - 若当前 `queue` 已空且 `currentRound < maxRounds`：进入 `currentRound + 1`，新队列以 `nextAgentId` 打头，并附上其余已启用成员顺位。
   - 若无 `[NEXT]` 且当前 `queue` 已空：
     - 若 `currentRound < maxRounds` 且未触发 `reachedConsensus`：自动进入 `currentRound + 1`，按启用成员顺位开启新一轮讨论；否则结束本轮等待用户。

---

## 5. 预设圆桌模板与 UI 交互设计

### 5.1 内置 3 套圆桌预设模板 (`PRESET_GROUP_TEMPLATES`)
1. **`tech_review`（🛠️ 产品与技术架构评审团，默认）**：
   - **产品经理** (`gemini-flash-latest`, `from-amber-500 to-orange-600`)
   - **首席架构师** (`gemini-pro-latest`, Thinking 开启, `from-blue-500 to-cyan-600`)
   - **全栈工程师** (`gemini-flash-latest`, `from-emerald-500 to-teal-600`)
   - **魔鬼测试官** (`gemini-flash-latest`, `from-rose-500 to-pink-600`)
2. **`brainstorm`（💡 创意头脑风暴工坊）**：
   - **发散创意家** + **商业策划师** + **增长黑客**
3. **`debate`（⚔️ 红蓝方深度辩论赛）**：
   - **正方一辩** + **反方一辩** + **中立评委**

### 5.2 界面结构 (`ui/src/components/AgentGroupChatView.tsx`)
1. **左侧会话与模板栏**：支持切换历史群聊会话、一键按预设模板新建圆桌、重命名或删除群聊。
2. **中间群聊主舞台**：
   - **顶部状态栏**：显示当前群聊名称、在席成员彩色圆形头像徽章组、当前接力状态提示（如 `🎙️ 首席架构师 正在发言 · 下一位: 全栈工程师`）以及左右抽屉开关。
   - **消息流画布**：
     - 用户消息：右对齐靛蓝气泡；
     - Agent 消息：左对齐卡片气泡，顶部带渐变色头像、姓名、头衔标签与模型徽章；内置可折叠 `ThinkingBlock` 与 `MarkdownContent`；底部展示 `[🎯 点名了 @xxx]` / `[✅ 建议达成共识]` 状态标签、耗时与 Token 统计，以及单条重试按钮。
   - **底部控场动作条与输入框**：
     - 控场快捷按钮：**「🔄 再讨论一轮」**、**「📝 总结圆桌纪要」**、以及点击任意在席成员头像触发 **「🎯 让 TA 单独发言」**；
     - `@` 快捷标签栏：点击成员胶囊一键向输入框插入 `@成员名 `；
     - 输入框：支持 `Enter` 发送（`Shift+Enter` 换行），流式接力进行中切换为醒目的红色 **「⏹ 停止讨论」** 按钮。
3. **右侧群成员与规则配置栏**：
   - 群议题/背景说明（`topic`）输入框、自动接力轮数选择器（1~4 轮）；
   - 成员卡片列表：支持一键开关某成员在席/旁听（`enabled`）、上下调整发言顺位、点击编辑成员详情（姓名、头衔、渐变色、Gemini 模型、Thinking 开关、Temperature、人设 Prompt）以及新增自定义成员。

---

## 6. 验证与测试标准 (Verification Criteria)

1. `npm test` 全部通过（包含新增的 `tests/agentGroupChat.test.ts` 及全部既有测试套件）。
2. `npm run typecheck` 前后端零类型错误，新增代码严禁使用 `any`。
3. `npm run format:check` 格式检查完全通过。
4. `npm run build` 前端静态资源打包成功。
