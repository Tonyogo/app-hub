# 发现页多应用并列分屏（最多 3 栏）设计文档

- **日期**: 2026-12-14
- **状态**: 待审阅
- **目标范围**: Web 桌面端（`>= 768px`）发现页应用工作区

---

## 1. 背景与目标

### 1.1 背景
当前 `app-hub` 的「发现」页面（`DiscoverHubView`）包含两类应用：
1. **内置 AI 工作台**：`AI 对话工作台`（`playground`）、`Agent 圆桌`（`agentGroupChat`），已在 `App.tsx` 中实现懒挂载与跨 Tab 保活；
2. **自定义与扩展 Web 应用**：通过 `EmbeddedWebView` 内嵌 `<iframe>` 加载，已具备最多 3 个槽位的 LRU 保活池（`embeddedAppPool.ts`）以及非活跃 iframe 的 `display: none` + `inert` + 失焦隔离机制。

但目前整个发现页工作区同一时刻只能展示 1 个应用。桌面端用户常常需要**对照协作**（例如左侧查看外部运维控制台或文档应用，右侧使用 AI 对话工作台或 Agent 圆桌；或同时监控 2–3 个外部系统）。

### 1.2 核心目标
1. **全部发现页应用自由混排**：内置 AI 工作台（`playground`、`agentGroupChat`）与自定义 Web 应用可任意组合并列显示，最多同时显示 **3 个**不同应用。
2. **仅 Web 桌面端启用**：桌面端（`>= 768px`）启用多应用并列能力；移动端（`< 768px`）保持现有单应用沉浸视图与导航体验完全不变。
3. **双入口自然协作**：
   - 发现页点击卡片主体仍为单应用打开（不改变现有习惯）；
   - 发现页卡片提供桌面端快捷「并列打开」按钮；
   - 应用内顶部导航栏提供「`+` 添加分屏」按钮与 `DiscoverAppSwitcher` 下拉内「`+ 并列`」入口。
4. **应用去重与保活零重载**：
   - 同一应用在并列视图中最多出现 1 次（按 `app.id` 去重）；
   - 在单开/分屏切换、新增/关闭分屏、拖拽调序、拖拽调宽、切回其他 Tab 再返回等操作中，其余已挂载 `<iframe>` 与内置工作台**绝不卸载或重载**。
5. **顺滑的分屏操控**：
   - 默认均分列宽，支持拖拽分隔条自由调整宽度（双击分隔条恢复均分）；
   - 仅在 `>= 2` 个应用并列时显示紧凑面板标题栏（约 `36px`），支持点击聚焦高亮、拖拽标题栏调整左右顺序、按面板独立刷新、独占展开与关闭；单应用时不渲染额外标题栏，保持零垂直空间损耗；
   - 顶栏「刷新」按钮精准刷新当前聚焦面板，顶栏「全屏」按钮使整个并列工作区进入/退出全屏沉浸模式。

### 1.3 非目标（明确不做）
- 不支持移动端（`< 768px`）分屏或上下分栏。
- 不支持同一应用在并列模式中同时打开多个重复实例。
- 不支持上下网格布局（如 2x2 或主副上下分栏）；仅提供水平 1–3 列并列。
- 不做跨页面冷刷新持久化（与现有 `discoverSubView` 和 `embeddedPool` 一致，保持会话级状态，冷刷新回到默认状态）。

---

## 2. 架构设计：统一工作区保活舞台（方案 1）

### 2.1 核心约束：为什么必须采用「固定 DOM 顺序 + CSS `order`」
浏览器引擎（Chromium / WebKit / Gecko）对 `<iframe>` 有严格的 DOM 挂载规则：**只要 `<iframe>` 节点跨父容器移动，或在同父容器内改变其在 DOM 树中的子节点顺序，浏览器都会强制重新加载该 `<iframe>`**，导致页面内部状态丢失。

此前 `App.tsx` 将内置工作台（`builtin-keepalive-layer`）与外部内嵌应用（`embedded-keepalive-layer`）拆在两个独立 `<section>` 中。为实现内置工作台与自定义应用**任意顺序自由混排**且 **iframe 零重载**，本设计采用**统一工作区 Flex 舞台（`DiscoverWorkspaceStage`）**：

```
┌─────────────────────────────────────────────────────────────────────────┐
│ DiscoverWorkspaceStage (单一 Flex 容器, relative, inset-0, flex-row)    │
│                                                                         │
│  [DOM 顺序恒定不变 — 浏览器绝不重载 iframe]                                │
│   ├── Slot: playground          (order: paneIdx*2  | hidden)            │
│   ├── Slot: agentGroupChat      (order: paneIdx*2  | hidden)            │
│   ├── Slot: embeddedPool[0]     (order: paneIdx*2  | hidden)            │
│   ├── Slot: embeddedPool[1]     (order: paneIdx*2  | hidden)            │
│   ├── Slot: embeddedPool[2]     (order: paneIdx*2  | hidden)            │
│   ├── Divider 0-1 (panes >= 2)  (order: 1)                              │
│   └── Divider 1-2 (panes === 3) (order: 3)                              │
│                                                                         │
│  [仅在拖拽调宽/调序期间挂载]                                              │
│   └── Transparent Drag Shield   (absolute inset-0 z-30, 防止 iframe 吞事件)│
└─────────────────────────────────────────────────────────────────────────┘
```

- **视觉顺序完全由 CSS `order` 控制**：处于 `workspace.panes` 第 `i` 位（`0 <= i < 3`）的面板槽位设置 `order: i * 2`，第 `i` 与 `i + 1` 面板之间的拖拽分隔条设置 `order: i * 2 + 1`。
- **后台保活槽位彻底隔离**：不在当前可见面板集合中的已挂载槽位统一应用 `hidden`（`display: none`）+ `inert = true` + `aria-hidden="true"`；对非活跃 `EmbeddedWebView` 继续执行 `tabIndex={-1}` 与 `releaseEmbeddedIframeFocus()`，完整保留既有跨 iframe 焦点与输入法隔离修复。
- **拖拽调序零重载**：拖动面板调整左右顺序时，仅更新 `workspace.panes` 数组顺序，从而改变各槽位的 CSS `order` 值；DOM 节点原地不动，iframe 零重载。

---

## 3. 状态模型与纯函数契约

新增纯函数模块 `ui/src/utils/discoverWorkspaceHelper.ts`，集中承载全部工作区状态流转、列宽几何计算与向后兼容衍生逻辑，避免在 React 组件内散落状态细节。

### 3.1 核心类型定义

```ts
import type { CustomWebAppItem } from '../types/customWebApps';
import type { DiscoverAppItem, DiscoverToolId } from '../types/discoverApps';
import type { MobileDiscoverSubView } from './mobileViewportHelper';

export const MAX_DISCOVER_SPLIT_PANES = 3;
export const MIN_PANE_WIDTH_PCT = 20;
export const MIN_PANE_WIDTH_PX = 280;
export const SPLIT_DIVIDER_WIDTH_PX = 8;

export type DiscoverPaneKind = 'playground' | 'agentGroupChat' | 'embedded';

export interface DiscoverPaneItem {
  id: string; // 'playground' | 'agentGroupChat' | customApp.id
  kind: DiscoverPaneKind;
  customApp?: CustomWebAppItem; // kind === 'embedded' 时必填
}

export interface DiscoverWorkspaceState {
  isOpen: boolean; // false = 发现页 Hub；true = 打开应用工作区
  panes: DiscoverPaneItem[]; // 0..3 个去重面板（从左到右视觉顺序）
  focusedPaneId: string | null; // 当前聚焦面板 id
  paneWidths: number[]; // 与 panes 等长的百分比权重数组，总和恒为 100
}

export type AddSplitPaneStatus = 'added' | 'focused' | 'limit_reached';

export interface AddSplitPaneResult {
  state: DiscoverWorkspaceState;
  status: AddSplitPaneStatus;
}
```

### 3.2 状态流转规则

| 函数 | 语义与边界行为 |
| :--- | :--- |
| `createInitialDiscoverWorkspace(initialTool?)` | 若初始化为 `'playground'`（兼容旧 `localStorage` 迁移），返回打开该单栏的状态；否则返回 `{ isOpen: false, panes: [], focusedPaneId: null, paneWidths: [] }`。 |
| `createEqualPaneWidths(count)` | `count <= 0` 返回 `[]`；`1` 返回 `[100]`；`2` 返回 `[50, 50]`；`3` 返回 `[33.3333, 33.3333, 33.3334]`（总和精确为 `100`）。 |
| `normalizePaneWidths(widths)` | 过滤非法值并按比例缩放使总和为 `100`；若长度不合法或总和 `<= 0` 则退回 `createEqualPaneWidths`。 |
| `openSinglePane(state, pane)` | 设为 `{ isOpen: true, panes: [pane], focusedPaneId: pane.id, paneWidths: [100] }`。用于发现页卡片主体点击、移动端切换。 |
| `addSplitPane(state, pane, maxPanes = 3)` | 1. 若 `pane.id` 已在 `state.panes` 中：更新其 `customApp` 元数据，设置 `isOpen: true, focusedPaneId: pane.id`，返回 `status: 'focused'`；<br>2. 若 `state.panes.length >= maxPanes`：保持 `state` 原样不变，返回 `status: 'limit_reached'`（由调用方弹出 Toast 提示）；<br>3. 否则追加到 `panes` 末尾，按新数量均分 `paneWidths`，设置 `isOpen: true, focusedPaneId: pane.id`，返回 `status: 'added'`。 |
| `replaceFocusedPane(state, pane)` | 1. 若 `pane.id` 已在 `state.panes` 中：仅更新元数据并聚焦该面板（去重，不破坏原布局）；<br>2. 若 `state.panes` 为空：退化为 `openSinglePane`；<br>3. 否则原地替换 `focusedPaneId` 对应的槽位（若未找到则替换第 0 位），**保留其余面板顺序与列宽比例不变**，设置 `focusedPaneId: pane.id`。 |
| `focusPane(state, paneId)` | 若 `paneId` 存在于 `state.panes`，更新 `focusedPaneId: paneId`（若本就聚焦则返回原引用避免无效重渲染）。 |
| `closePane(state, paneId)` | 移除目标面板及其对应权重：<br>- 若剩余 `0` 栏：返回 `{ isOpen: false, panes: [], focusedPaneId: null, paneWidths: [] }`；<br>- 若剩余 `>= 1` 栏：对剩余权重调用 `normalizePaneWidths` 保持原相对比例；若被关闭的是 `focusedPaneId`，优先聚焦原位置相邻面板（右侧优先，否则左侧）。 |
| `soloPane(state, paneId)` | 找到目标面板并缩减为单栏 `{ isOpen: true, panes: [target], focusedPaneId: target.id, paneWidths: [100] }`。 |
| `reorderPanes(state, fromIndex, toIndex)` | 将 `panes[fromIndex]` 移动至 `toIndex`，**同步移动对应的 `paneWidths[fromIndex]`**（保证面板带走自己的宽度），保持 `focusedPaneId` 不变。越界或相等时返回原引用。 |
| `resizeAdjacentPanes(state, dividerIndex, deltaPx, containerWidthPx)` | 根据拖拽位移 `deltaPx` 调整 `dividerIndex` 与 `dividerIndex + 1` 两栏的百分比权重，其余栏权重不变。<br>有效宽度 `usableWidth = containerWidthPx - (panes.length - 1) * SPLIT_DIVIDER_WIDTH_PX`；最小占比 `minPct = Math.min(pairSum / 2, Math.max(MIN_PANE_WIDTH_PCT, (MIN_PANE_WIDTH_PX / usableWidth) * 100))`，保证任意视口宽度下都不会出现负值或 `NaN`。 |
| `resetPaneWidths(state)` | 将 `paneWidths` 重置为 `createEqualPaneWidths(state.panes.length)`（用于双击分隔条）。 |
| `closeWorkspaceToHub(state)` | 返回 `{ ...state, isOpen: false }`。**保留 `panes` / `focusedPaneId` / `paneWidths`**，以便用户回到发现页点击另一个应用的「并列打开」时，可直接追加到当前工作区组合中，或切回后继续使用。 |
| `reconcileWorkspaceWithDiscoverApps(state, discoverApps)` | 同步云端/本地配置变更：<br>- 已删除或禁用的自定义应用从 `panes` 移除并重新归一化宽度；<br>- 仍在启用列表中的自定义应用原地更新 `customApp` 元数据；<br>- 若移除后 `panes.length === 0`，自动置 `isOpen = false, focusedPaneId = null`。 |
| `resolveVisiblePanesForViewport(state, isDesktop)` | 若 `!state.isOpen || state.panes.length === 0` 返回空；<br>- 桌面端（`isDesktop === true`）：返回全部 `state.panes`；<br>- 移动端/窄窗（`isDesktop === false`）：仅返回 `focusedPaneId` 命中的单面板（回退到 `panes[0]`），宽度固定 `[100]`。 |
| `deriveDiscoverSubView(state)` | 用于兼容移动端导航壳层与顶栏：`!state.isOpen` 返回 `'hub'`；否则按聚焦面板类型返回 `'playground' | 'agentGroupChat' | 'embeddedWeb'`。 |
| `deriveActiveEmbeddedApp(state)` | 当聚焦面板为 `'embedded'` 时返回其 `customApp`，否则返回 `null`。 |

### 3.3 LRU 保活池协同（`ui/src/utils/embeddedAppPool.ts`）
`activateEmbeddedPoolApp` 扩展可选的第 4 参数：

```ts
export function activateEmbeddedPoolApp(
  pool: EmbeddedAppPoolEntry[],
  app: CustomWebAppItem,
  maxSize: number = MAX_EMBEDDED_KEEP_ALIVE,
  protectedAppIds?: ReadonlySet<string>
): EmbeddedAppPoolEntry[]
```

- 当向 `embeddedPool` 激活新的自定义应用且触发淘汰时，`findLowestSeqIndex` 会跳过 `protectedAppIds` 中所有 ID 以及当前正在激活的 `app.id`。
- 调用侧将「当前 `workspace.panes` 中所有 `kind === 'embedded'` 的 ID」传入 `protectedAppIds`。由于分屏上限与保活池上限均为 `3`，正在并列展示的任何自定义应用都绝不会被淘汰。
- 现有三参调用方式完全向后兼容，不破坏既有单测。

### 3.4 独立刷新机制
- 在 `App.tsx` 中新增 `builtinReloadKeys: { playground: number; agentGroupChat: number }`（初始均为 `0`），不再用全局 `refreshTrigger` 绑死内置工作台（全局仪表盘/日志刷新仍使用 `refreshTrigger`）。
- 刷新指定面板 `handleReloadPane(paneId)`：
  - `playground` -> `builtinReloadKeys.playground + 1`；
  - `agentGroupChat` -> `builtinReloadKeys.agentGroupChat + 1`；
  - 自定义应用 -> 调用 `reloadEmbeddedPoolApp(prev, paneId)` 仅递增该槽位的 `reloadKey`。
- 顶栏全局「刷新」按钮（`handleRefresh`）在 `activeTab === 'discover' && workspace.isOpen` 时，仅调用 `handleReloadPane(focusedPaneId)`，精准刷新当前聚焦面板，不影响同屏其他面板。

---

## 4. 桌面端交互与 UI 设计

### 4.1 入口 A：发现页卡片（`DiscoverHubView.tsx`）
仅在桌面端区域（`hidden md:block`）增强，移动端列表（`md:hidden`）不做任何改动：

1. **内置 AI 工作台卡片（Tier 1）**：
   - 卡片主体点击：调用 `onSelectTool(tool)`（单开）。
   - 卡片右上角：若该应用已在 `splitAppIds` 中，显示轻量徽标「已并列」（Accent 柔色胶囊）。
   - 卡片底部操作行：左侧保持原有主 CTA 文案（如「立即进入工作台」），右侧新增轻量次级按钮「并列打开」（`Columns2` 图标 + 文案，`e.stopPropagation()`，键盘聚焦回车同样阻止冒泡），触发 `onSplitSelectTool(tool)`。
2. **自定义与扩展应用卡片（Tier 2）**：
   - 卡片主体点击：调用 `onSelectCustomApp(app)`（单开）。
   - 卡片右上角：若在 `splitAppIds` 中，与绿色「运行中」保活徽标并排显示「已并列」徽标。
   - 卡片底部操作行：左侧保持「内嵌打开」，右侧按钮组包含轻量图标+文案或图标按钮「并列打开」（`Columns2`）与原有「在新窗口打开」（`ExternalLink`），均 `stopPropagation()`。
3. **上限提示反馈**：
   - 当 `addSplitPane` 返回 `status === 'limit_reached'` 时，通过 `useToast().warning(...)` 提示：「最多同时并列显示 3 个应用，请先关闭其中一个应用」。

### 4.2 入口 B：顶部导航栏（`DiscoverAppSwitcher.tsx`）
仅在 `variant === 'desktop'` 时启用分屏增强，`variant === 'mobile'` 保持原样：

1. **胶囊触发器**：
   - 单应用时：维持现有 `ui-header-pill h-8` 外观（图标 + 应用名 + 下拉箭头）。
   - 并列 `2–3` 栏时：在当前聚焦应用名右侧展示紧凑计数徽标（如 `2/3` 或 `3/3`，`font-mono tabular-nums`），清晰传达当前处于多应用并列状态且显示的是聚焦应用。
2. **顶栏快捷「+ 添加分屏」按钮**：
   - 当桌面端处于发现页工作区且 `paneCount < 3` 且仍有未在当前分屏中的启用应用时，在 `DiscoverAppSwitcher` 胶囊紧右侧显示一个 `h-8` 紧凑图标按钮（`Plus` 图标，`title="添加并列应用"`）。
   - 点击弹出精简选择器，仅列出**尚未在当前并列中**且启用的发现页应用（分组显示内置工作台 / 自定义应用）；点击即调用 `onAddSplitApp` 追加到右侧并聚焦。
   - 当 `paneCount >= 3` 或已无其他未打开的启用应用时，该快捷 `+` 按钮自动隐藏，不占用顶栏空间。
3. **`DiscoverAppSwitcher` 下拉菜单增强**：
   - **顶部操作区**：保留「返回发现」；当 `paneCount >= 2` 时，增加「仅保留当前应用」（`Maximize2` 图标，调用 `onSoloFocusedPane`）。
   - **应用列表行**：
     - 已在当前分屏中的应用：若为当前聚焦项显示 Accent 选中高亮 + `Check` 图标；若在分屏中但非当前聚焦，显示细微「并列中」角标（点击该行即聚焦到该面板）；
     - 未在当前分屏中的应用：点击整行表示**切换当前聚焦面板**为该应用（单开时等价于切应用，分屏时仅替换聚焦栏）；若 `paneCount < 3`，行右侧额外提供小号 `+` 按钮（`e.stopPropagation()`），可直接追加为新分屏而不替换当前栏。

### 4.3 紧凑分屏标题栏（`DiscoverPaneFrame.tsx`）
- **单应用模式（`isSplitMode === false`）**：不渲染标题栏与外框包装，直接透传子视图，视觉与高度与改动前 100% 一致。
- **并列模式（`isSplitMode === true`，即桌面端且可见面板 `>= 2`）**：
  - 外框：圆角卡片容器（全屏时 `rounded-none`、非全屏时 `rounded-2xl`），边框随聚焦状态切换：
    - **聚焦面板**：顶部 `2px` Accent 指示线 + `border-[var(--accent-soft-border)]` + 标题栏微弱高亮底色；
    - **非聚焦面板**：常规 `border-[var(--border-subtle)]`，视觉退居次位，悬停轻微提亮。
  - **紧凑标题栏（`h-9` / `36px`，`shrink-0`）**：
    - 左侧（可拖拽调序区，`cursor-grab active:cursor-grabbing`）：`GripVertical` 把手图标 + 应用图标（`Play` / `Users` / `ExternalAppFavicon`）+ 截断的应用标题；
    - 右侧紧凑图标按钮组（`h-6 w-6`，`e.stopPropagation()` 防止误触拖拽）：
      1. **刷新（`RefreshCw`）**：仅刷新本面板；
      2. **独占展开（`Maximize2`）**：退出并列，仅保留本面板单开；
      3. **关闭（`X`）**：关闭本面板，剩余面板自动补齐宽度。
  - **点击聚焦机制**：
    - 面板容器绑定 `onPointerDownCapture` 与 `onFocusCapture`，任何鼠标点击或键盘 Tab 进入立即触发 `onFocusPane(pane.id)`；
    - 针对**跨域 `<iframe>` 内部点击**（浏览器不会把 iframe 内部点击事件冒泡到父页面）：`DiscoverWorkspaceStage` 在分屏模式下监听 `window` 的 `blur` 事件，通过 `requestAnimationFrame`（或同步检查）读取 `document.activeElement`，若其为某个挂载槽位内的 `<iframe data-discover-pane-id="...">`，立即触发 `onFocusPane(paneId)`。

### 4.4 拖拽调宽与拖拽调序（防 iframe 吞事件）
1. **列宽拖拽分隔条（`DiscoverSplitDivider`）**：
   - 位于相邻两栏之间，宽度 `8px`（`w-2 shrink-0 cursor-col-resize`），内部居中渲染 `1px` 分割线（悬停或拖拽时变宽为 `2px` 并高亮为 `var(--accent-fill)`）。
   - `onPointerDown` 记录起点 `clientX`、当前工作区容器宽度与初始 `paneWidths`，开启工作区级透明遮罩（`data-testid="discover-drag-shield"`，`absolute inset-0 z-30 cursor-col-resize`），彻底阻断跨域 iframe 吞噬 `pointermove` / `pointerup`。
   - `window` 级监听 `pointermove` 实时调用 `resizeAdjacentPanes` 更新 `paneWidths`；`pointerup` / `pointercancel` 释放监听并卸载遮罩。
   - `onDoubleClick` 调用 `resetPaneWidths` 一键恢复均分。
2. **标题栏拖拽调序**：
   - 在标题栏左侧区域按下指针后，位移超过 `6px` 阈值进入拖拽调序态（低于 `6px` 视为普通点击聚焦，不干扰正常点击）。
   - 进入拖拽态后同样挂载透明遮罩（`cursor-grabbing`），根据 `clientX` 与各可见面板 DOM `getBoundingClientRect()` 的中点计算目标插入索引 `targetIndex`，并在对应面板左/右边缘渲染 `2px` Accent 插入指示线。
   - 松手时若 `targetIndex !== fromIndex`，调用 `reorderPanes(state, fromIndex, targetIndex)`，CSS `order` 瞬间完成视觉重排，DOM 零移动、iframe 零重载。

### 4.5 全屏沉浸模式与视口自适应
- **全屏模式（`isAppFullscreen`）**：
  - 顶栏全屏按钮保持现有逻辑控制整个工作区舞台的 `isFullscreen` 属性；
  - 处于并列模式并进入全屏时，去除舞台外边距（`p-0`）与面板外圆角，所有 2–3 个并列面板共同铺满整个视口，分隔条、紧凑标题栏与全屏退出（`Esc` 或按钮）完全可用。
- **桌面端窗口缩放降级**：
  - `DiscoverWorkspaceStage` 订阅 `window.matchMedia('(min-width: 768px)')`（SSR/单测无 `matchMedia` 时默认按桌面端或 `window.innerWidth >= 768` 判断）。
  - 窗口缩窄至 `< 768px` 时，不破坏 `workspace.panes` 数据，仅通过 `resolveVisiblePanesForViewport(workspace, false)` 将渲染投影为单聚焦面板；窗口重新拉宽至 `>= 768px` 时无损恢复并列视图。

### 4.6 内置工作台窄栏紧凑适配
`PlaygroundView` 和 `AgentGroupChatView` 各自新增可选属性 `isCompactPane?: boolean`（默认 `false`）：
- 仅在 `isCompactPane` 从 `false` 变为 `true`（首次进入 2–3 栏并列）时自动收起侧边抽屉一次：
  - `PlaygroundView` 自动收起 `isSettingsOpen` 与 `isHistoryOpen`，把横向空间让给核心对话流与输入框；
  - `AgentGroupChatView` 自动收起 `isLeftDrawerOpen`（会话列表）与 `isRightDrawerOpen`（成员列表），把横向空间让给圆桌对话区；
- 用户之后在分屏内手动展开/收起抽屉，或退出分屏回到单应用时，均保留用户当前抽屉状态，不做强制覆写。
- 两个工作台根节点确保 `min-w-0` 与 `isFullscreen || isCompactPane` 下无多余外框，防止在 1/3 宽列内出现横向溢出。

---

## 5. 文件变更清单与组件边界

### 5.1 新增文件
1. `ui/src/utils/discoverWorkspaceHelper.ts` — 发现页多应用分屏纯函数状态机、宽度计算、排序、reconcile 与兼容衍生工具。
2. `ui/src/components/DiscoverPaneFrame.tsx` — 面板外壳与紧凑分屏标题栏（聚焦态、拖拽调序触发、单栏刷新/独占/关闭）。
3. `ui/src/components/DiscoverWorkspaceStage.tsx` — 统一保活 Flex 舞台、CSS `order` 排布、`DiscoverSplitDivider` 拖拽分隔条、拖拽遮罩与跨域 iframe 聚焦探测。
4. `tests/discoverWorkspace.test.ts` — 纯函数状态机全覆盖单测 + UI/集成结构契约测试。

### 5.2 修改文件
1. `ui/src/utils/embeddedAppPool.ts` — `activateEmbeddedPoolApp` 增加可选 `protectedAppIds?: ReadonlySet<string>`；保留原有所有导出函数与默认行为。
2. `ui/src/App.tsx` — 接入 `DiscoverWorkspaceState` 与 `builtinReloadKeys`；渲染 `DiscoverWorkspaceStage` 替代原双独立 `<section>`；将顶栏切换器、刷新、全屏、登出清理与云端配置 reconcile 接到统一工作区状态。
3. `ui/src/components/DiscoverHubView.tsx` — 桌面端内置与自定义卡片新增「并列打开」快捷按钮与「已并列」状态标记。
4. `ui/src/components/DiscoverAppSwitcher.tsx` & `ui/src/utils/discoverSwitcherHelper.ts` — 桌面端支持并列计数徽标、快捷 `+` 添加分屏弹窗、下拉菜单行级 `+ 并列` 与「仅保留当前应用」。
5. `ui/src/components/EmbeddedWebView.tsx` — 新增可选 `isSplitPane?: boolean` 与 `paneId?: string`（给 `<iframe>` 挂载 `data-discover-pane-id` 以支持 `window.blur` 聚焦检测；分屏框架内去掉重复外圆角/边框）。
6. `ui/src/components/PlaygroundView.tsx` & `ui/src/components/AgentGroupChatView.tsx` — 新增可选 `isCompactPane?: boolean` 并在进入分屏时自动折叠默认侧边抽屉。
7. `ui/src/i18n/locales/zh.ts` & `ui/src/i18n/locales/en.ts` — 新增分屏相关中英文文案。
8. `tests/embeddedAppPool.test.ts` & `tests/p0p1Consolidation.test.ts` — 保留全部保活隔离行为断言（`hidden`、`inert`、`blur`、`tabIndex=-1`、LRU max 3、zero reload），将涉及旧双 `<section>` 模板静态字符串的检查同步对齐到 `DiscoverWorkspaceStage` 统一舞台结构。

---

## 6. 错误处理与边界保障

1. **单面板错误隔离**：`DiscoverWorkspaceStage` 内每个保活槽位各自包裹独立 `AppErrorBoundary`，且 `resetKey` 绑定各自独立的 `reloadKey`，单栏异常不会导致其他并列面板白屏。
2. **后台 iframe 隔离零退化**：
   - 当前可见的 1–3 个面板中的自定义应用 `isActive = true`，保持主题同步、SSO 凭证同步与正常输入交互；
   - 不在当前可见面板中的后台保活自定义应用（例如处于 Hub、Dashboard、Logs 或在分屏中被替换到后台）严格维持 `hidden` + `inert = true` + `aria-hidden="true"` + `tabIndex={-1}` + `releaseEmbeddedIframeFocus()`，确保无焦点/IME 泄漏。
3. **快速重复操作与非法数据防护**：
   - `addSplitPane` / `replaceFocusedPane` 拒绝空 `id` 或无有效 `url` 的自定义应用；
   - 拖拽中途组件卸载或窗口失焦时，清理 `window` 级 pointer 监听器并移除拖拽遮罩，避免页面卡死在不可点击状态；
   - `App.tsx` 中所有新增 React Hooks 严格位于早期 `loading` / `!isAuthenticated` return 之前（满足既有 React #310 防护测试）。
4. **TypeScript 严格类型**：所有新增文件与修改处零 `any`，函数参数与返回值均显式声明类型。

---

## 7. 测试与验证计划

1. **单元测试（`tests/discoverWorkspace.test.ts`）**：
   - 单开、追加并列（1 -> 2 -> 3）、第 4 个拦截返回 `limit_reached`、重复追加已存在应用返回 `focused` 且不重复；
   - `replaceFocusedPane` 替换当前聚焦槽位并保留其余面板及列宽，替换目标已在分屏中时仅聚焦；
   - `closePane` 关闭聚焦栏后的焦点转移（优先右邻，其次左邻）、剩余宽度归一化、关至 0 栏回到 Hub；
   - `soloPane` 独占展开与 `closeWorkspaceToHub` 保留分屏上下文；
   - `reorderPanes` 调整顺序并同步迁移对应列宽；
   - `resizeAdjacentPanes` 正常缩放、最小 20% / 280px 边界夹紧、窄容器降级不产生 `NaN`、以及 `resetPaneWidths` 恢复均分；
   - `reconcileWorkspaceWithDiscoverApps` 删除/禁用清理、元数据原地更新、全部移除回退 Hub；
   - `resolveVisiblePanesForViewport` 桌面端多栏 vs 移动端单聚焦栏投影；
   - `activateEmbeddedPoolApp` 传入 `protectedAppIds` 时不误杀当前并列中的其他自定义应用；
   - 静态契约检查：`DiscoverWorkspaceStage` 固定 DOM 顺序 + CSS `order`、拖拽遮罩、`data-discover-pane-id`、`window.blur` 聚焦检测、`DiscoverHubView` 仅桌面端显示并列入口、`DiscoverAppSwitcher` 仅桌面端启用分屏控件。
2. **全量自动化验证**：
   - `npm run check`（TypeScript 双端检查 + Prettier 格式检查 + 全部 Vitest 套件）；
   - `npm run build`（UI SPA 构建 + 类型检查）。
