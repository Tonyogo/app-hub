# App Hub 子系统 UI 设计与接入参考文档（Obsidian Azure）

> **适用对象**：接入 App Hub「发现中心（`EmbeddedWebView`）」的独立 Web 子系统、内部运维工具、AI 工作台及前端/AI 开发者。  
> **设计基线**：与 App Hub 主控制台 **Obsidian Azure · 极光曜石**（暗色优先 + 立体净灰浅色伴生）保持视觉、交互、主题同步与 SSO 免登完全一致。

---

## 1. 设计原则与视觉基调

子系统接入 App Hub 后会以内嵌 `iframe` 或新窗口形式与主控制台协同工作，请遵循以下 5 条核心原则，确保切换视图无割裂感：

1. **暗色优先，深浅四层景深一致**
   - **深色模式（主视觉名片）**：曜石黑画布 `#07080a` → 下沉侧栏/代码槽 `#0b0d11` → 主卡片/主舞台 `#101216`（微渐变 + 顶部 `1px` 金属高光）→ 嵌套表头/次级井 `#161920`。
   - **浅色模式（立体伴生）**：净灰画布 `#f5f6f8` → 下沉侧栏 `#fafbfc` → 纯白浮卡 `#ffffff`（柔和双层阴影）→ 次级井 `#f8f9fb`。
2. **主操作 CTA 与数据强调色分离**
   - **主按钮（`.ui-btn-primary`）**使用高对比单色（深色银白底黑字 `#f4f6f9 / #09090b`，浅色炭黑底白字 `#111318 / #ffffff`），避免满屏默认 Tailwind 蓝造成模板感。
   - **遥测强调色（Azure `#3b82f6` / Cyan `#38bdf8` / Light `#2563eb`）**专用于激活导航指示条、图表数据、开关、聚焦环和可点击链接。
3. **低饱和克制质感，禁用高饱和糖果渐变**
   - 图标容器使用低饱和 Tinted 风格（浅色 `bg-*-50 text-*-700`，深色 `dark:bg-*-500/15 dark:text-*-300`），禁用 `bg-gradient-to-br` + `text-white` 糖果色块。
   - 氛围光晕（`.ui-ambient-stage`）仅用于概览首屏或空状态顶部 `~260px`，严禁铺在密集表格、日志或代码区下方。
4. **严格的 WCAG 2.1 AA 对比度与离线可用**
   - 所有正文与徽章前后景对比度 **≥ 4.5:1**，图表序列 **≥ 3.0:1**。
   - 字体自托管或回退至系统原生字体，**严禁引入 Google Fonts 等外部 CDN**（确保内网/受限环境稳定加载）。
5. **嵌入友好（无双层外壳浪费）**
   - 当检测到在 App Hub `iframe` 内运行（`window.self !== window.top`）时，隐藏重复的大品牌顶栏/外框阴影，铺满 `100%` 视口并在内部滚动。

---

## 2. 字体、排版与圆角规范

### 2.1 字体栈（推荐自托管 `@fontsource-variable/inter` 与 `@fontsource-variable/jetbrains-mono`）

```css
/* 无衬线：中文标签、标题、导航、表格列头、状态文案必须使用 font-sans */
--font-sans:
  'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC',
  'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;

/* 等宽：仅用于模型 ID、URL、路径、时间戳、代码/JSON 及配合 tabular-nums 的对齐数值 */
--font-mono:
  'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco,
  Consolas, monospace;
```

### 2.2 字号阶梯

| 视觉层级          | 字号与字重            | Tailwind 参考类                                                         |
| ----------------- | --------------------- | ----------------------------------------------------------------------- |
| 页面主标题        | `20px` / 600          | `text-xl font-semibold tracking-tight`                                  |
| 页面副标题        | `13px` / 400          | `text-[13px] text-[var(--text-secondary)]`                              |
| 分区标题          | `14px` / 600          | `text-sm font-semibold text-[var(--text-primary)] tracking-tight`       |
| 核心 KPI 大数字   | `26px–28px` / 600     | `text-[26px] sm:text-[28px] leading-tight font-semibold tracking-tight` |
| 常规正文 / 表格行 | `12px–13px` / 400–500 | `text-xs` 或 `text-[13px]`                                              |
| 辅助元信息 / 徽章 | `11px` / 500          | `text-[11px]`（主数据区避免 `9px` 极小字）                              |

### 2.3 三级圆角纪律

- **主卡片 / 面板 / 模态框**：`12px`（`rounded-xl`，大弹窗桌面端可用 `rounded-2xl`）
- **按钮 / 输入框 / 下拉框 / 顶栏控件**：`8px`（`rounded-lg`）
- **标签徽章 / 能力芯片**：`6px`（`rounded-md`）；`rounded-full` 仅用于状态圆点与开关滑块

---

## 3. 可直接复用的完整 CSS Token 与组件原语

将以下样式直接放入子系统的全局样式表（兼容 Tailwind CSS v3/v4 或纯 CSS 项目）：

```css
:root {
  /* 1. Surfaces (Layered Light Mode) */
  --bg-canvas: #f5f6f8;
  --bg-sidebar: #fafbfc;
  --bg-surface: #ffffff;
  --bg-surface-sub: #f8f9fb;
  --bg-input: #ffffff;
  --bg-surface-hover: rgba(17, 19, 24, 0.04);

  /* 2. Borders */
  --border-subtle: #e2e5eb;
  --border-hover: #cfd5df;
  --border-input: #d5dbe4;

  /* 3. Typography (All WCAG AA >= 4.95:1) */
  --text-primary: #111318;
  --text-secondary: #4b5262;
  --text-muted: #646b7a;

  /* 4. Monochrome High-Contrast Primary CTA */
  --cta-bg: #111318;
  --cta-hover: #262b36;
  --cta-text: #ffffff;

  /* 5. Telemetry & Navigation Accent */
  --accent-primary: #2563eb;
  --accent-fill: #2563eb;
  --accent-hover: #1d4ed8;
  --accent-text: #1d4ed8;
  --accent-soft-bg: #eff6ff;
  --accent-soft-border: #bfdbfe;

  /* 6. Semantic Status */
  --status-success-text: #047857;
  --status-success-bg: #ecfdf5;
  --status-success-border: #a7f3d0;
  --status-warning-text: #92400e;
  --status-warning-bg: #fffbeb;
  --status-warning-border: #fde68a;
  --status-danger-text: #be123c;
  --status-danger-bg: #fff1f2;
  --status-danger-border: #fecdd3;
  --status-info-text: #0369a1;
  --status-info-bg: #f0f9ff;
  --status-info-border: #bae6fd;

  /* 7. Code & Chart */
  --code-bg: #ffffff;
  --code-text: #111318;
  --chart-grid: #e7eaef;
  --chart-axis: #646b7a;

  /* 8. Elevation & Scrollbar */
  --shadow-card: 0 1px 2px rgba(17, 19, 24, 0.04), 0 6px 16px -4px rgba(17, 19, 24, 0.05);
  --shadow-card-hover: 0 2px 6px rgba(17, 19, 24, 0.05), 0 12px 24px -6px rgba(17, 19, 24, 0.08);
  --shadow-input: 0 1px 2px rgba(17, 19, 24, 0.02);
  --shadow-popover: 0 14px 34px -6px rgba(17, 19, 24, 0.12), 0 4px 12px -2px rgba(17, 19, 24, 0.06);
  --scrollbar-thumb: rgba(0, 0, 0, 0.15);
  --scrollbar-thumb-hover: rgba(0, 0, 0, 0.28);

  color-scheme: light;
}

:root.dark,
:root[data-theme='dark'] {
  /* 1. Surfaces (Obsidian Dark Mode) */
  --bg-canvas: #07080a;
  --bg-sidebar: #0b0d11;
  --bg-surface: #101216;
  --bg-surface-sub: #161920;
  --bg-input: #0b0d11;
  --bg-surface-hover: rgba(255, 255, 255, 0.045);

  /* 2. Borders */
  --border-subtle: rgba(255, 255, 255, 0.085);
  --border-hover: rgba(255, 255, 255, 0.16);
  --border-input: rgba(255, 255, 255, 0.12);

  /* 3. Typography (All WCAG AA >= 5.28:1) */
  --text-primary: #f4f6f9;
  --text-secondary: #a1a8b8;
  --text-muted: #858d9e;

  /* 4. Monochrome High-Contrast Primary CTA */
  --cta-bg: #f4f6f9;
  --cta-hover: #e2e7f0;
  --cta-text: #09090b;

  /* 5. Telemetry & Navigation Accent */
  --accent-primary: #3b82f6;
  --accent-fill: #3b82f6;
  --accent-hover: #60a5fa;
  --accent-text: #60a5fa;
  --accent-soft-bg: rgba(59, 130, 246, 0.14);
  --accent-soft-border: rgba(96, 165, 250, 0.28);

  /* 6. Semantic Status */
  --status-success-text: #34d399;
  --status-success-bg: rgba(16, 185, 129, 0.14);
  --status-success-border: rgba(52, 211, 153, 0.28);
  --status-warning-text: #fbbf24;
  --status-warning-bg: rgba(245, 158, 11, 0.14);
  --status-warning-border: rgba(251, 191, 36, 0.28);
  --status-danger-text: #fb7185;
  --status-danger-bg: rgba(244, 63, 94, 0.14);
  --status-danger-border: rgba(251, 113, 133, 0.28);
  --status-info-text: #38bdf8;
  --status-info-bg: rgba(56, 189, 248, 0.14);
  --status-info-border: rgba(56, 189, 248, 0.28);

  /* 7. Code & Chart */
  --code-bg: #0b0d11;
  --code-text: #e5e9f0;
  --chart-grid: rgba(255, 255, 255, 0.07);
  --chart-axis: #858d9e;

  /* 8. Specular Elevation & Scrollbar */
  --shadow-card: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 10px 28px -12px rgba(0, 0, 0, 0.68);
  --shadow-card-hover:
    inset 0 1px 0 rgba(255, 255, 255, 0.13), 0 14px 32px -10px rgba(0, 0, 0, 0.8);
  --shadow-input: none;
  --shadow-popover: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 22px 52px -12px rgba(0, 0, 0, 0.85);
  --scrollbar-thumb: rgba(255, 255, 255, 0.12);
  --scrollbar-thumb-hover: rgba(255, 255, 255, 0.24);

  color-scheme: dark;
}

/* Core Component Primitives */
.ui-card {
  background-color: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  color: var(--text-primary);
  box-shadow: var(--shadow-card);
}
:root.dark .ui-card,
:root[data-theme='dark'] .ui-card {
  background-image: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.025) 0%,
    rgba(255, 255, 255, 0) 100%
  );
}
.ui-card-interactive {
  transition:
    box-shadow 150ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 150ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ui-card-interactive:hover {
  border-color: var(--border-hover);
  box-shadow: var(--shadow-card-hover);
}

.ui-btn-primary {
  background-color: var(--cta-bg);
  color: var(--cta-text);
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  box-shadow: 0 1px 2px rgba(17, 19, 24, 0.08);
  transition:
    background-color 150ms ease,
    transform 120ms ease;
}
.ui-btn-primary:hover {
  background-color: var(--cta-hover);
}

.ui-btn-secondary {
  background-color: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}
.ui-btn-secondary:hover {
  background-color: var(--bg-surface-hover);
  border-color: var(--border-hover);
  color: var(--text-primary);
}

.ui-ambient-stage {
  background-image: radial-gradient(
    ellipse 75% 260px at 50% 0%,
    rgba(37, 99, 235, 0.045),
    transparent 75%
  );
  background-repeat: no-repeat;
}
:root.dark .ui-ambient-stage,
:root[data-theme='dark'] .ui-ambient-stage {
  background-image:
    radial-gradient(ellipse 55% 240px at 32% 0%, rgba(56, 189, 248, 0.13), transparent 72%),
    radial-gradient(ellipse 55% 240px at 68% 0%, rgba(59, 130, 246, 0.09), transparent 75%);
}

.ui-row-indicator {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 2.5px;
  background-color: var(--accent-fill);
}
:root.dark .ui-row-indicator,
:root[data-theme='dark'] .ui-row-indicator {
  background-image: linear-gradient(180deg, #38bdf8, #3b82f6);
  box-shadow: 0 0 8px rgba(56, 189, 248, 0.65);
}

.ui-modal-shell {
  box-shadow: var(--shadow-popover);
}
.ui-composer-shell {
  background-color: var(--bg-input);
  border: 1px solid var(--border-input);
  border-radius: 12px;
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
}
.ui-composer-shell:focus-within {
  border-color: var(--accent-fill);
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.14);
}

/* Mobile Input Zoom Guard (iOS WebKit) */
@media screen and (max-width: 767px) {
  input,
  textarea,
  select {
    font-size: 16px !important;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ui-card-interactive,
  .ui-composer-shell {
    animation: none !important;
    transition: none !important;
  }
}
```

---

## 4. 标准布局模式与交互规范

### 4.1 三类标准页面骨架

1. **概览 / 监控仪表盘**
   - 顶部包裹 `.ui-ambient-stage`，页头左侧为标题 + 实时状态点（深色带 `box-shadow: 0 0 8px ...` 微光环），右侧为分段筛选器 + 刷新按钮；
   - 首屏核心指标优先采用**单容器 4 列无缝指标条**（`ui-card` + `divide` 分隔线），避免 4 个零散重边框方块；
   - 切换筛选/时间范围时采用 **Stale-While-Revalidate** 局部刷新（顶部 2px 细进度条 + `opacity-70`），严禁整页白屏卸载重建。
2. **双栏列表 / 检视器工作台**
   - 铺满容器 Edge-to-Edge，严禁在卡片里再套多层 `ui-card`；
   - **左侧主列表**下沉至 `--bg-sidebar`，选中行左侧加 `.ui-row-indicator`；
   - **右侧详情舞台**抬升至 `--bg-surface`，子视图使用第一层下划线 Tab（激活条 `2px`，深色青蓝微光）。
3. **对话 / 创作 / 配置工作台**
   - 左右辅助抽屉使用 `--bg-sidebar`，中央阅读区使用 `--bg-surface`；
   - 空状态使用微光边框徽章底座（`--accent-soft-bg` + `--accent-soft-border` + 深色外光晕）居中引导；
   - 底部输入区使用 `.ui-composer-shell`。

### 4.2 模态框与层级规范（重要）

- **必须 Portal 挂载**：全屏模态框必须通过 `createPortal(modal, document.body)` 渲染至 `document.body`，避免被可滚动页面或带 `transform` 的祖先容器劫持 `position: fixed`。
- **视口约束与固定脚部**：
  - 遮罩层：`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-xl`（二级叠层弹窗使用 `z-[60]`）；
  - 弹窗壳：`ui-card ui-modal-shell overflow-hidden flex flex-col max-h-[88dvh]`；
  - 头部与底部操作栏固定 `shrink-0`，中间内容/表单区严格使用 `flex-1 min-h-0 overflow-y-auto overscroll-contain`；
  - 必须支持点击遮罩关闭与 `Escape` 快捷键关闭，并声明 `role="dialog" aria-modal="true"`。

### 4.3 数据可视化与图表规范

- **双主题定性色板**（按实体固定顺序分配，不因筛选重新着色）：
  - **Light**：`['#2563EB', '#0891B2', '#059669', '#D97706', '#7C3AED', '#0D9488', '#E11D48']`
  - **Dark**：`['#60A5FA', '#22D3EE', '#34D399', '#FBBF24', '#A78BFA', '#2DD4BF', '#FB7185']`
- **几何与标注规范**：
  - 1px 实线网格（`var(--chart-grid)`），数值刻度简洁化（`1.2K`、`1.5s`）；
  - 柱状图槽位居中 `(i + 0.5) / N`，顶部 `4px` 圆角，堆叠柱段间保留 `2px` 表面缝隙；
  - 折线图 `2px` 线宽、跨空数据点断开、数据点带 `2px` 表面色描边环；
  - **Tooltip 数值永远使用文本 Token（`--text-primary` / `--text-secondary`），不使用系列色作为文字颜色**，仅用旁侧色点标识系列。

---

## 5. App Hub 宿主 ↔ 子系统集成协议

当子系统在 App Hub「发现中心」以自定义应用接入时，宿主（`ui/src/components/EmbeddedWebView.tsx` 与 `ui/src/theme/themeHelpers.ts`）会自动下发**主题状态**与（勾选「透传系统认证凭证」时的）**管理员密钥**。

### 5.1 协议通道总览

| 阶段               | 机制                                                                        | 数据格式                                                                         |
| ------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **首次加载 URL**   | Query 参数（主题）                                                          | `?theme=dark\|light&colorScheme=dark\|light`                                     |
| **首次加载 URL**   | Hash 参数（开启 SSO 时）                                                    | `#admin_key=<key>`（若原 Hash 为路由 `#/home`，则拼为 `#/home?admin_key=<key>`） |
| **运行期主题切换** | `window.postMessage`（宿主 → 子系统）                                       | `{ type: 'theme-change', theme, colorScheme, colorMode, isDark }`                |
| **子系统请求主题** | `window.postMessage`（子系统 → 宿主，可选）                                 | `{ type: 'app-hub:theme-request' }`                                              |
| **子系统重绘回执** | `window.postMessage`（子系统 → 宿主，可选，用于零延迟联动宿主圆形扩散动效） | `{ type: 'app-hub:theme-applied', theme }`                                       |
| **子系统主动握手** | `window.postMessage`（子系统 → 宿主）                                       | `{ type: 'app-hub:auth-request' }`                                               |
| **SSO 凭据下发**   | `window.postMessage`（宿主 → 子系统，严格校验 `targetOrigin`）              | `{ type: 'app-hub:auth-init', adminKey, theme, colorScheme, colorMode, isDark }` |

### 5.2 首屏 Anti-FOUC 主题引导脚本（放入子系统 `index.html` `<head>`）

```html
<script>
  (function () {
    var params = new URLSearchParams(window.location.search);
    var urlTheme = params.get('theme') || params.get('colorScheme');
    var saved = null;
    try {
      saved = localStorage.getItem('app_hub_theme_mode');
    } catch (e) {}
    var sysDark = true;
    try {
      sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (e) {}
    var resolved =
      urlTheme === 'light' || urlTheme === 'dark'
        ? urlTheme
        : saved === 'light' || saved === 'dark'
          ? saved
          : sysDark
            ? 'dark'
            : 'light';
    var isDark = resolved === 'dark';
    var root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved;
    root.style.backgroundColor = isDark ? '#07080a' : '#f5f6f8';
  })();
</script>
```

### 5.3 TypeScript 运行时桥接参考（`appHubBridge.ts`）

```ts
export type ResolvedTheme = 'dark' | 'light';

export interface AppHubBridgeHandlers {
  onThemeChange: (theme: ResolvedTheme) => void;
  onAuthInit?: (adminKey: string, theme: ResolvedTheme) => void;
  allowedHostOrigins?: readonly string[];
}

export function applyAppHubTheme(theme: ResolvedTheme): void {
  const isDark = theme === 'dark';
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  root.style.backgroundColor = isDark ? '#07080a' : '#f5f6f8';
}

export function extractInitialAdminKeyFromHash(): string | null {
  const rawHash = window.location.hash.replace(/^#/, '');
  if (!rawHash) return null;
  const queryPart = rawHash.includes('?') ? rawHash.slice(rawHash.indexOf('?') + 1) : rawHash;
  const key = new URLSearchParams(queryPart).get('admin_key')?.trim();
  if (!key) return null;

  // 读取后立即从地址栏 Hash 清理，避免凭据残留在历史记录或截图中
  try {
    const cleanParams = new URLSearchParams(queryPart);
    cleanParams.delete('admin_key');
    const routePart = rawHash.includes('?') ? rawHash.slice(0, rawHash.indexOf('?')) : '';
    const nextHash = routePart
      ? cleanParams.toString()
        ? `#${routePart}?${cleanParams.toString()}`
        : `#${routePart}`
      : cleanParams.toString()
        ? `#${cleanParams.toString()}`
        : '';
    window.history.replaceState(
      null,
      '',
      window.location.pathname + window.location.search + nextHash
    );
  } catch {
    // 忽略沙箱环境 history API 限制
  }
  return key;
}

export function initAppHubBridge(handlers: AppHubBridgeHandlers): () => void {
  const params = new URLSearchParams(window.location.search);
  const initialTheme = params.get('theme') || params.get('colorScheme');
  if (initialTheme === 'dark' || initialTheme === 'light') {
    applyAppHubTheme(initialTheme);
    handlers.onThemeChange(initialTheme);
  }

  const hashKey = extractInitialAdminKeyFromHash();
  if (hashKey && handlers.onAuthInit) {
    const currentTheme: ResolvedTheme = document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light';
    handlers.onAuthInit(hashKey, currentTheme);
  }

  const handleMessage = (event: MessageEvent): void => {
    if (
      handlers.allowedHostOrigins &&
      handlers.allowedHostOrigins.length > 0 &&
      !handlers.allowedHostOrigins.includes(event.origin)
    ) {
      return;
    }
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'theme-change' && (data.theme === 'dark' || data.theme === 'light')) {
      applyAppHubTheme(data.theme);
      handlers.onThemeChange(data.theme);
      if (window.self !== window.top) {
        try {
          window.parent.postMessage({ type: 'app-hub:theme-applied', theme: data.theme }, '*');
        } catch {
          // 忽略跨域限制
        }
      }
      return;
    }

    if (
      data.type === 'app-hub:auth-init' &&
      typeof data.adminKey === 'string' &&
      data.adminKey.trim()
    ) {
      const nextTheme: ResolvedTheme = data.theme === 'light' ? 'light' : 'dark';
      applyAppHubTheme(nextTheme);
      handlers.onThemeChange(nextTheme);
      handlers.onAuthInit?.(data.adminKey.trim(), nextTheme);
    }
  };

  window.addEventListener('message', handleMessage);

  // 如果处于 iframe 中，主动向宿主发起握手（主题 + 可选 SSO 凭据），解决加载时序竞态
  if (window.self !== window.top) {
    try {
      window.parent.postMessage({ type: 'app-hub:theme-request' }, '*');
      window.parent.postMessage({ type: 'app-hub:auth-request' }, '*');
    } catch {
      // 忽略跨域限制
    }
  }

  return () => {
    window.removeEventListener('message', handleMessage);
  };
}
```

---

## 6. 常见反模式与上线前自检清单

### 严禁踩坑（Anti-Patterns）

- ❌ **Tailwind v3 中写 `bg-[var(--bg-surface)]/80`**：Tailwind v3 无法为 CSS 变量生成透明度后缀，会直接丢失背景变透明；请改用 CSS `color-mix(in srgb, var(--bg-surface) 80%, transparent)`。
- ❌ **`.ui-btn-primary` 上额外叠加 `text-white` 或白色 spinner**：深色模式下主按钮背景为 `#f4f6f9`，叠 `text-white` 会导致文字/图标白底白字完全不可见；加载图标应使用 `border-current border-t-transparent`。
- ❌ **给包含弹窗的父容器加残留 `transform` 的入场动画（`animation-fill-mode: both` + `transform: scale(1)`）**：会劫持后代 `position: fixed` 弹窗使其按页面内容高度定位并被裁切。淡入动画应仅使用 `opacity`，弹窗必须 Portal 到 `document.body`。
- ❌ **混用 `slate-*`、`indigo-*` 或裸 `text-zinc-400`**：破坏中性色温统一并在浅色模式下低于 WCAG AA 4.5:1。

### 子系统验收自检清单

- [ ] 深色模式（`#07080a` / `#101216`）与浅色模式（`#f5f6f8` / `#ffffff`）切换流畅无白屏闪烁。
- [ ] 在 App Hub 宿主中切换深浅主题时，子系统 `iframe` 实时响应 `theme-change` 消息。
- [ ] 开启 SSO 透传时，子系统能通过 Hash 或 `app-hub:auth-request` → `app-hub:auth-init` 免登并清理 URL Hash 中的密钥。
- [ ] 主按钮在深色为银白底黑字、浅色为炭黑底白字，状态语义色清晰可辨。
- [ ] 任意弹窗在小屏或长页面滚动状态下均严格视口居中、底部操作栏固定可见。
- [ ] 桌面嵌入模式与移动端（`375px` 宽度，输入框 `16px` 防缩放）均无横向溢出与遮挡。
