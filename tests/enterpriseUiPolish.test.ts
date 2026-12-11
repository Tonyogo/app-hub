import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { computeNiceTicks, getStackedBarSegments } from '../ui/src/utils/chartHelpers';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');
const readUiRoot = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui', relPath), 'utf-8');

describe('Task 1 — Self-hosted fonts, Stripe/Cloudflare elevation tokens & favicon', () => {
  it('imports self-hosted Inter and JetBrains Mono variable fonts in main.tsx and maps them in tailwind.config.js without external font CDNs', () => {
    const mainSrc = readUi('main.tsx');
    const tailwindSrc = readUiRoot('tailwind.config.js');
    const htmlSrc = readUiRoot('index.html');
    const pkgJson = JSON.parse(readUiRoot('package.json')) as {
      dependencies?: Record<string, string>;
    };

    expect(pkgJson.dependencies?.['@fontsource-variable/inter']).toBeTruthy();
    expect(pkgJson.dependencies?.['@fontsource-variable/jetbrains-mono']).toBeTruthy();
    expect(mainSrc).toContain("import '@fontsource-variable/inter';");
    expect(mainSrc).toContain("import '@fontsource-variable/jetbrains-mono';");
    expect(tailwindSrc).toContain('"Inter Variable"');
    expect(tailwindSrc).toContain('"JetBrains Mono Variable"');
    expect(htmlSrc).not.toContain('fonts.googleapis.com');
    expect(htmlSrc).toContain('%232563eb');
    expect(htmlSrc).not.toContain('%236366f1');
  });

  it('defines multi-layer Obsidian Azure elevation tokens and reusable header/card primitives in index.css', () => {
    const css = readUi('index.css');
    expect(css).toContain('--bg-canvas: #f5f6f8');
    expect(css).toContain('--bg-sidebar: #fafbfc');
    expect(css).toContain('--bg-surface-sub: #f8f9fb');
    expect(css).toContain('--code-bg: #ffffff');
    expect(css).toContain('--border-subtle: #e2e5eb');
    expect(css).toContain('--border-hover: #cfd5df');
    expect(css).toContain('--border-input: #d5dbe4');
    expect(css).toContain('--chart-grid: #e7eaef');
    expect(css).toContain(
      '--shadow-card: 0 1px 2px rgba(17, 19, 24, 0.04), 0 6px 16px -4px rgba(17, 19, 24, 0.05)'
    );
    expect(css).toContain('--shadow-card-hover:');
    expect(css).toContain(
      'inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 10px 28px -12px rgba(0, 0, 0, 0.68)'
    );
    expect(css).toContain('.ui-card-interactive');
    expect(css).toContain('.ui-header-pill');
    expect(css).toContain('.ui-header-icon');
    expect(css).toContain('.ui-frosted-surface');
  });
});

describe('Task 2 — Decluttered 2-group header, active nav underline, direct header Refresh & collapsed menu Theme toggle', () => {
  it('renders desktop active nav underline and 2-group right utility bar with direct header Refresh and collapsed menu Theme toggle', () => {
    const app = readUi('App.tsx');
    const zh = readUi('i18n/locales/zh.ts');
    const en = readUi('i18n/locales/en.ts');

    expect(app).toContain('bg-[var(--accent-fill)]');
    expect(app).toContain('data-testid="header-control-divider"');
    expect(app).toMatch(
      /data-testid="header-refresh-btn"[\s\S]{0,220}onClick=\{handleRefresh\}[\s\S]{0,220}hidden md:inline-flex ui-header-icon[\s\S]{0,220}<RefreshCw[\s\S]{0,120}isRefreshing \? 'animate-spin text-\[var\(--accent-text\)\]' : ''/
    );
    const themeBtnIdx = app.indexOf('data-testid="desktop-menu-theme-btn"');
    expect(themeBtnIdx).toBeGreaterThan(-1);
    const desktopThemeBtnBlock = app.slice(themeBtnIdx, app.indexOf('</button>', themeBtnIdx));
    expect(desktopThemeBtnBlock).toContain(
      'toggleTheme(extractOriginFromElement(e.currentTarget))'
    );
    expect(desktopThemeBtnBlock).toContain('ui-theme-icon-swap');
    expect(app).toContain('<ThemeSwitcher variant="login" />');
    expect(app).not.toContain('<ThemeSwitcher variant="header" />');
    expect(app).not.toContain('data-testid="desktop-menu-refresh-btn"');
    expect(app).not.toContain('<ThemeSwitcher variant="menu" />');
    expect(zh).toContain("refreshView: '刷新当前视图'");
    expect(en).toContain("refreshView: 'Refresh Current View'");
  });

  it('unifies status pills on .ui-header-pill and icon triggers on .ui-header-icon', () => {
    const effort = readUi('components/EffortSelector.tsx');
    const usage = readUi('components/HeaderModelUsage.tsx');
    const translate = readUi('components/HeaderQuickTranslate.tsx');
    const notify = readUi('components/HeaderNotifications.tsx');

    expect(effort).toContain('ui-header-pill');
    expect(effort).not.toContain('bg-emerald-500/10 hover:bg-emerald-500/15');
    expect(usage).toContain('ui-header-pill');
    expect(translate).toContain('ui-header-icon');
    expect(notify).toContain('ui-header-icon');
  });

  it('provides clean 1-click 2-state light/dark toggle in ThemeSwitcher without system mode dropdown', () => {
    const switcher = readUi('components/ThemeSwitcher.tsx');
    expect(switcher).toContain("variant?: 'sidebar' | 'header' | 'login'");
    expect(switcher).toContain('data-testid="theme-switcher-trigger"');
    expect(switcher).toContain('ui-header-icon');
    expect(switcher).toContain('ui-theme-icon-swap');
    expect(switcher).not.toContain('theme-option-system');
  });
});

describe('Task 3 — Chart nice-ticks helper, dynamic baseY & Dashboard Metric Strip + responsive chart', () => {
  it('computes clean human-readable axis ticks across zero, invalid, sub-unit, medium, and large inputs', () => {
    expect(computeNiceTicks(0, 4, 4)).toEqual({ max: 4, ticks: [0, 1, 2, 3, 4] });
    expect(computeNiceTicks(-10, 4, 100)).toEqual({ max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(computeNiceTicks(Number.NaN, 4, 100)).toEqual({
      max: 100,
      ticks: [0, 25, 50, 75, 100],
    });
    expect(computeNiceTicks(Number.POSITIVE_INFINITY, 4, 100)).toEqual({
      max: 100,
      ticks: [0, 25, 50, 75, 100],
    });
    expect(computeNiceTicks(73, 4, 4)).toEqual({ max: 80, ticks: [0, 20, 40, 60, 80] });
    expect(computeNiceTicks(1350, 4, 4)).toEqual({ max: 1500, ticks: [0, 500, 1000, 1500] });

    const decimalTicks = computeNiceTicks(0.3, 4, 0.4);
    expect(decimalTicks.max).toBeGreaterThanOrEqual(0.4);
    expect(decimalTicks.ticks[0]).toBe(0);
    expect(decimalTicks.ticks[decimalTicks.ticks.length - 1]).toBe(decimalTicks.max);
    expect(decimalTicks.ticks.every((tick) => Number.isFinite(tick))).toBe(true);

    const largeTicks = computeNiceTicks(1_250_000, 4, 4);
    expect(largeTicks.max).toBeGreaterThanOrEqual(1_250_000);
    expect(largeTicks.ticks.length).toBeLessThanOrEqual(6);
    expect(largeTicks.ticks.every((tick) => Number.isFinite(tick) && Number.isInteger(tick))).toBe(
      true
    );
  });

  it('supports optional 6th baseY argument in getStackedBarSegments while preserving 5-arg default', () => {
    const bucket = { counts: { claude: 25, gemini: 25 } };
    const defaultSegs = getStackedBarSegments(
      bucket,
      ['claude', 'gemini'],
      (p, m) => p.counts[m as keyof typeof p.counts] || 0,
      100,
      100
    );
    expect(defaultSegs[0].y + defaultSegs[0].height).toBe(140);

    const customSegs = getStackedBarSegments(
      bucket,
      ['claude', 'gemini'],
      (p, m) => p.counts[m as keyof typeof p.counts] || 0,
      100,
      160,
      212
    );
    expect(customSegs[0].y + customSegs[0].height).toBe(212);
    expect(customSegs[1].y + customSegs[1].height).toBe(customSegs[0].y);
  });

  it('DashboardView renders seamless Metric Strip, distinct KPI icons, Page Header refresh, and ResizeObserver chart with Nice Ticks', () => {
    const dash = readUi('components/DashboardView.tsx');
    expect(dash).toContain('data-testid="dashboard-refresh-btn"');
    expect(dash).toContain('data-testid="dashboard-metric-strip"');
    expect(dash).toContain('ShieldCheck');
    expect(dash).toContain('Activity');
    expect(dash).toContain('ResizeObserver');
    expect(dash).toContain('computeNiceTicks');
    expect(dash).toMatch(/width:\s*920,\s*height:\s*240/);
    expect(dash).toContain('nextWidth > 0 && nextHeight > 0');
    expect(dash).not.toContain('const svgWidth = 1000;');
    expect(dash).not.toContain('const svgHeight = 170;');
  });
});

describe('Task 4 — UpstreamNodesOverview & ModelPerformanceMatrix typography and radius polish', () => {
  it('unifies UpstreamNodesOverview card radius to rounded-xl without rounded-2xl', () => {
    const nodes = readUi('components/dashboard/UpstreamNodesOverview.tsx');
    expect(nodes).not.toContain('rounded-2xl');
    expect(nodes).toContain('ui-card p-4 sm:p-5');
  });

  it('removes table-wide font-mono, adds subtle thead surface tint, and stops coloring total requests in accent blue in ModelPerformanceMatrix', () => {
    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');
    expect(matrix).not.toContain('<table className="w-full text-left text-xs font-mono');
    expect(matrix).toContain('bg-[var(--bg-surface-sub)]');
    expect(matrix).not.toContain('bg-[var(--bg-surface-sub)]/70');
    expect(matrix).not.toContain('font-bold tabular-nums text-[var(--accent-text)]');
    expect(matrix).not.toContain('font-bold text-[11px] tabular-nums text-[var(--accent-text)]');
  });
});

describe('Task 5 — LogsView Edge-to-Edge split pane & flat scannable list', () => {
  it('passes isEdgeToEdge for logs tab in App.tsx and renders flush split panes with flat divide-y list rows in LogsView', () => {
    const app = readUi('App.tsx');
    const logs = readUi('components/LogsView.tsx');

    expect(app).toContain("isEdgeToEdge: activeTab === 'logs'");
    expect(logs).toContain('md:border-r md:border-[var(--border-subtle)]');
    expect(logs).toContain('divide-y divide-[var(--border-subtle)]');
    expect(logs).not.toContain('bg-[var(--bg-surface-sub)]/40');
    expect(logs).not.toContain('ui-card-sub hover:bg-[var(--bg-surface-hover)]');
    expect(logs).not.toContain('md:ui-card p-2.5 sm:p-4');
  });
});

describe('Task 6 — DiscoverHubView enterprise directory alignment', () => {
  it('aligns DiscoverHubView desktop header and cards without Sparkles chip or giant dashed add card', () => {
    const discover = readUi('components/DiscoverHubView.tsx');
    expect(discover).not.toContain('<Sparkles');
    expect(discover).not.toContain('border-dashed border-2');
    expect(discover).toContain('ui-card ui-card-interactive');
    expect(discover).toContain('data-testid="discover-add-app-btn"');
    expect(discover).toContain('data-testid="discover-manage-btn"');
    expect(discover).toContain('w-10 h-10 rounded-lg');
  });
});

describe('Final Review Fix Pass — Mobile Metric Strip borders & Desktop menu ThemeSwitcher ARIA/label width', () => {
  it('avoids asymmetric divide-y in 2-column Metric Strip and uses explicit responsive slot borders', () => {
    const dash = readUi('components/DashboardView.tsx');
    expect(dash).not.toContain('grid-cols-2 lg:grid-cols-4 divide-y');
    expect(dash).toContain('border-b border-r border-[var(--border-subtle)] lg:border-b-0');
    expect(dash).toContain('border-b border-[var(--border-subtle)] lg:border-b-0 lg:border-r');
  });

  it('declares role="menu" on desktop utility popover (w-64)', () => {
    const app = readUi('App.tsx');
    expect(app).toMatch(/isDesktopMenuOpen\s*&&\s*\(\s*<div\s+role="menu"[\s\S]{0,160}w-64/);
  });
});

function collectAllUiSourceFiles(dir: string): string[] {
  const uiRoot = path.resolve(__dirname, '../ui/src');
  const absDir = path.join(uiRoot, dir);
  const out: string[] = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectAllUiSourceFiles(rel));
    } else if (/\.(?:ts|tsx|css)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out.sort();
}

describe('Light Mode Polish — Clean Neutral Hierarchy, Brand Contrast & Zero Broken var()/opacity Classes', () => {
  it('forbids Tailwind v3 unsupported var(--...)/opacity arbitrary classes across the entire ui/src tree', () => {
    const brokenVarOpacityRegex = /(?:bg|border|text|ring|divide)-\[var\(--[a-z0-9-]+\)\]\//;
    const hits: string[] = [];
    for (const relFile of collectAllUiSourceFiles('.')) {
      readUi(relFile)
        .split('\n')
        .forEach((line, idx) => {
          if (brokenVarOpacityRegex.test(line)) {
            hits.push(`${relFile}:${idx + 1} -> ${line.trim()}`);
          }
        });
    }
    expect(hits).toEqual([]);
  });

  it('gives ToastContext a solid opaque surface background instead of translucent dropped var()/95', () => {
    const toast = readUi('components/ToastContext.tsx');
    expect(toast).toContain('bg-[var(--bg-surface)]');
    expect(toast).not.toContain('bg-[var(--bg-surface)]/95');
    expect(toast).not.toContain("bgTintClass: 'bg-emerald-500/10'");
  });

  it('renders unboxed brand favicon without dark box wrapper and keeps header/inspector surfaces bright white instead of gray blocks', () => {
    const app = readUi('App.tsx');
    const css = readUi('index.css');
    const logs = readUi('components/LogsView.tsx');
    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');

    expect(app).not.toContain('bg-zinc-900 dark:bg-transparent');
    expect(css).toMatch(/\.ui-header-pill\s*\{[\s\S]*?background-color:\s*var\(--bg-surface\)/);
    expect(logs).not.toContain(
      'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]'
    );
    expect(matrix).toContain('bg-[var(--bg-input)] border border-[var(--border-input)]');
  });

  it('eliminates gray surfaces across LogsView, SseStreamPreview, ConfigModal, PlaygroundView, Dashboard, and light-mode cards/badges', () => {
    const css = readUi('index.css');
    const logs = readUi('components/LogsView.tsx');
    const sse = readUi('components/SseStreamPreview.tsx');
    const config = readUi('components/ConfigModal.tsx');
    const playground = readUi('components/PlaygroundView.tsx');
    const groupChat = readUi('components/AgentGroupChatView.tsx');
    const dash = readUi('components/DashboardView.tsx');
    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');

    expect(css).toContain('bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)]');
    expect(css).toMatch(/\.ui-badge-neutral\s*\{[\s\S]*?background-color:\s*var\(--bg-surface\)/);

    expect(logs).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(logs).not.toContain('bg-black/[0.04]');
    expect(sse).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(dash).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(matrix).not.toContain('p-3 rounded-xl bg-[var(--bg-surface-sub)]');

    for (const [name, src] of [
      ['ConfigModal.tsx', config],
      ['PlaygroundView.tsx', playground],
      ['AgentGroupChatView.tsx', groupChat],
    ] as const) {
      expect(src, `${name} resting bg-black/[0.0x]`).not.toMatch(
        /(?<![:\w-])bg-black\/\[0\.0\d+\]/
      );
    }

    expect(playground).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(config).not.toContain(
      'bg-[var(--bg-surface-sub)] border-[var(--border-subtle)] hover:border'
    );
  });

  it('implements Stripe/Cloudflare two-tier tabs without gray grooves across CSS, LogsView, DashboardView, ConfigModal, and ParallelAuditGroupCard', () => {
    const css = readUi('index.css');
    const logs = readUi('components/LogsView.tsx');
    const dash = readUi('components/DashboardView.tsx');
    const config = readUi('components/ConfigModal.tsx');
    const audit = readUi('components/chat/ParallelAuditGroupCard.tsx');

    // 1. Two-tier CSS primitives in index.css: underline tabs + pure-white ice-blue segmented pills
    expect(css).toContain('.ui-tab-underline-bar');
    expect(css).toContain('.ui-tab-underline');
    expect(css).toContain('.ui-tab-underline-active::after');
    expect(css).toMatch(
      /\.ui-tab-container\s*\{[\s\S]*?bg-\[var\(--bg-surface\)\]\s+dark:bg-\[var\(--bg-surface-sub\)\]/
    );
    expect(css).not.toContain('bg-zinc-100');
    expect(css).toMatch(/\.ui-tab-pill-active[\s\S]*?background-color:\s*var\(--accent-soft-bg\)/);
    expect(css).toMatch(/\.ui-tab-pill-active[\s\S]*?color:\s*var\(--accent-text\)/);
    expect(css).toMatch(/\.ui-tab-pill-active[\s\S]*?border-color:\s*var\(--accent-soft-border\)/);
    expect(css).toContain('.ui-tab-pill.ui-badge-success:hover');
    expect(css).toContain('.ui-tab-pill.ui-badge-warning:hover');
    expect(css).toContain('.ui-tab-pill.ui-badge-danger:hover');

    // 2. No gray bg-zinc-100 tab/segmented shells anywhere in ConfigModal or ParallelAuditGroupCard
    expect(config).not.toContain('bg-zinc-100');
    expect(audit).not.toContain('bg-zinc-100');

    // 3. LogsView: underline primary tabs + full-width white status filter without gray pill shadows
    expect(logs).toContain('ui-tab-underline');
    expect(logs).toContain('ui-tab-underline-active');
    expect(logs).toContain('ui-tab-container flex w-full');
    expect(logs).not.toContain('ui-badge-success font-semibold shadow-sm');

    // 4. DashboardView: unified ui-tab-pill chart tabs
    expect(dash).toContain("chartViewTab === 'volume' ? 'ui-tab-pill-active'");

    // 5. ConfigModal: mobile underline tab bar + pure-white effort switcher & solid light L/M/H/XH pills
    expect(config).toContain('ui-tab-underline-bar');
    expect(config).toContain('ui-tab-underline-active');
    expect(config).toContain(
      "isEditing\n                                      ? 'bg-[var(--accent-soft-bg)]"
    );
    expect(config).toContain(
      'bg-[var(--bg-surface)] dark:bg-white/[0.05] border border-[var(--border-subtle)]'
    );
    expect(config).toContain('bg-emerald-50 text-emerald-700 border-emerald-200');
    expect(config).toContain('bg-blue-50 text-blue-700 border-blue-200');

    // 6. ParallelAuditGroupCard: unified ui-tab-container layout toggle & underline specialist tabs
    expect(audit).toContain('ui-tab-container');
    expect(audit).toContain('ui-tab-pill-active');
    expect(audit).toContain('ui-tab-underline-bar');
    expect(audit).toContain('ui-tab-underline-active');
  });
});

describe('Batch 1 Audit Fixes — Dead CSS Classes, Markdown Typography, Animations & WCAG Badge Contrast', () => {
  it('forbids dead py-0.2 and w-76 spacing classes across the entire ui/src tree', () => {
    const deadUtilityRegex = /\b(?:py-0\.2|w-76)\b/;
    const hits: string[] = [];
    for (const relFile of collectAllUiSourceFiles('.')) {
      readUi(relFile)
        .split('\n')
        .forEach((line, idx) => {
          if (deadUtilityRegex.test(line)) {
            hits.push(`${relFile}:${idx + 1} -> ${line.trim()}`);
          }
        });
    }
    expect(hits).toEqual([]);
  });

  it('replaces uncompiled prose classes in MarkdownContent with explicit h1-h4, hr, and strong renderers', () => {
    const md = readUi('components/chat/MarkdownContent.tsx');
    expect(md).not.toContain('prose dark:prose-invert');
    expect(md).toContain('h1:');
    expect(md).toContain('h2:');
    expect(md).toContain('h3:');
    expect(md).toContain('h4:');
    expect(md).toContain('hr:');
    expect(md).toContain('strong:');
    expect(md).not.toContain('text-emerald-600 dark:text-emerald-400');
  });

  it('defines lightweight CSS entrance animations (.animate-in, .fade-in, .zoom-in-95, .animate-fadeIn) with reduced-motion guard', () => {
    const css = readUi('index.css');
    expect(css).toContain('@keyframes ui-enter');
    expect(css).toContain('.animate-in');
    expect(css).toContain('.fade-in');
    expect(css).toContain('.zoom-in-95');
    expect(css).toContain('.animate-fadeIn');
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.animate-in[\s\S]*?\.animate-fadeIn/
    );
  });

  it('upgrades all resting translucent Light-mode badges and low-contrast semantic text to crisp WCAG-compliant solid tints', () => {
    const dash = readUi('components/DashboardView.tsx');
    const modelHelpers = readUi('utils/modelHelpers.ts');
    const sse = readUi('components/SseStreamPreview.tsx');
    const usage = readUi('components/HeaderModelUsage.tsx');
    const config = readUi('components/ConfigModal.tsx');
    const logs = readUi('components/LogsView.tsx');
    const msgBubble = readUi('components/chat/MessageBubble.tsx');
    const grounding = readUi('components/chat/GroundingSourcesBlock.tsx');
    const playground = readUi('components/PlaygroundView.tsx');
    const turnItem = readUi('components/chat/PlaygroundTurnItem.tsx');
    const groupChat = readUi('components/AgentGroupChatView.tsx');
    const groupItem = readUi('components/chat/GroupChatMessageItem.tsx');
    const toolCard = readUi('components/chat/ToolCallCard.tsx');

    // DashboardView health summary uses unified .ui-badge-* instead of low-contrast text-*-600 + 500/10
    expect(dash).not.toContain('bg-emerald-500/10 text-emerald-600');
    expect(dash).not.toContain('bg-amber-500/10 text-amber-600');
    expect(dash).not.toContain('bg-rose-500/10 text-rose-600');
    expect(dash).not.toContain('bg-purple-500/10 px-1');

    // modelHelpers & SseStreamPreview use solid light tints instead of bg-*-500/10
    expect(modelHelpers).not.toMatch(/(?<![:\w-])bg-[a-z]+-500\/10/);
    expect(modelHelpers).toContain('bg-blue-50 dark:bg-blue-500/15');
    expect(sse).not.toMatch(/(?<![:\w-])bg-[a-z]+-500\/10/);
    expect(sse).toContain('bg-emerald-50 dark:bg-emerald-500/15');

    // HeaderModelUsage distinguishes #1/#2/#3 cleanly without zinc-500/10 or duplicate amber
    expect(usage).not.toContain('bg-zinc-500/10');
    expect(usage).not.toMatch(/(?<![:\w-])bg-amber-500\/15/);
    expect(usage).toContain('bg-amber-50');
    expect(usage).toContain('ui-badge-neutral');
    expect(usage).toContain('bg-orange-50');

    // ConfigModal & LogsView badges + high-contrast hover icons
    expect(config).not.toMatch(/(?<![:\w-])bg-purple-500\/15/);
    expect(config).not.toMatch(/(?<![:\w-])bg-cyan-500\/15/);
    expect(config).not.toContain('bg-blue-500/15 text-blue-600');
    expect(config).not.toContain('bg-emerald-500/15 text-emerald-600');
    expect(config).not.toContain('bg-blue-500/20 text-blue-600');
    expect(config).not.toContain('hover:text-red-500');
    expect(config).not.toContain('hover:text-blue-500');

    expect(logs).not.toContain('!bg-emerald-500/10');
    expect(logs).not.toContain('!bg-amber-500/10');
    expect(logs).not.toContain('!bg-rose-500/10');
    expect(logs).not.toContain('bg-purple-500/10 text-purple-700');

    // Chat components
    expect(msgBubble).not.toContain('bg-purple-500/15 border-purple-500/30 text-purple-600');
    expect(grounding).not.toContain('bg-blue-500/10 text-blue-600');
    expect(playground).not.toContain('bg-amber-500/15 text-amber-800');
    expect(playground).not.toContain('bg-blue-500/15 text-blue-800');
    expect(turnItem).not.toContain('text-rose-500 shrink-0');
    expect(turnItem).not.toContain('hover:text-rose-500');
    expect(turnItem).not.toContain('bg-rose-500/10 border border-rose-500/20');
    expect(groupChat).not.toContain('bg-purple-500/10 text-purple-700');
    expect(groupItem).not.toContain('bg-purple-500/10 text-purple-700');
    expect(toolCard).not.toContain('text-rose-600 dark:text-rose-400');
    expect(toolCard).not.toContain('text-emerald-600 dark:text-emerald-400');
  });
});

describe('Batch 2 Audit Fixes — Interaction Consistency, Surfaces, Popovers, Native Controls & Theme Contract', () => {
  it('defines header active primitives, keyboard focus-visible outline, and theme-adaptive login backdrop in index.css and tailwind.config.js', () => {
    const css = readUi('index.css');
    const tailwindSrc = readUiRoot('tailwind.config.js');

    expect(css).toContain('.ui-header-pill-active');
    expect(css).toContain('.ui-header-icon-active');
    expect(css).toContain('.ui-login-backdrop');
    expect(css).toContain(':focus-visible');
    expect(tailwindSrc).toContain('[data-theme="dark"]');
  });

  it('uses unmistakable ice-blue active states on dropdowns and header triggers instead of invisible bg-surface-sub', () => {
    const effort = readUi('components/EffortSelector.tsx');
    const switcher = readUi('components/ThemeSwitcher.tsx');
    const usage = readUi('components/HeaderModelUsage.tsx');
    const notify = readUi('components/HeaderNotifications.tsx');
    const translate = readUi('components/HeaderQuickTranslate.tsx');
    const app = readUi('App.tsx');

    expect(effort).toContain('ui-header-pill-active');
    expect(effort).toContain(
      'bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)]'
    );
    expect(effort).not.toContain('bg-[var(--bg-surface-sub)] border border-[var(--border-hover)]');

    expect(switcher).toContain('ui-header-icon');
    expect(switcher).not.toContain("? 'bg-[var(--bg-surface-sub)] text-[var(--text-primary)]'");

    expect(usage).toContain('ui-header-pill-active');
    expect(notify).toContain('ui-header-icon-active');
    expect(translate).toContain('ui-header-icon-active');
    expect(app).toContain('ui-header-icon-active');
    expect(app).not.toContain("isAppFullscreen ? 'bg-[var(--bg-surface-sub)]");
    expect(app).not.toContain("isDesktopMenuOpen ? 'bg-[var(--bg-surface-sub)]");
  });

  it('unifies AgentGroupChat sidebars, hover tokens, popover shadows, native accent controls, and removes opaque blur & dead code', () => {
    const groupChat = readUi('components/AgentGroupChatView.tsx');
    const notify = readUi('components/HeaderNotifications.tsx');
    const usage = readUi('components/HeaderModelUsage.tsx');
    const translate = readUi('components/HeaderQuickTranslate.tsx');
    const dash = readUi('components/DashboardView.tsx');
    const app = readUi('App.tsx');
    const config = readUi('components/ConfigModal.tsx');
    const playground = readUi('components/PlaygroundView.tsx');
    const playgroundRunSettings = readUi('components/chat/PlaygroundRunSettings.tsx');

    // Sidebars unified on pure white bg-[var(--bg-surface)]
    expect(groupChat).not.toContain(
      'border-r border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]'
    );
    expect(groupChat).not.toContain(
      'border-l border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]'
    );

    // No hardcoded black hover/active or shadow-inner anywhere in ui/src
    const hoverBlackHits: string[] = [];
    const shadowInnerHits: string[] = [];
    for (const relFile of collectAllUiSourceFiles('.')) {
      const content = readUi(relFile);
      if (/(?:hover|active):bg-black\//.test(content)) hoverBlackHits.push(relFile);
      if (/\bshadow-inner\b/.test(content)) shadowInnerHits.push(relFile);
    }
    expect(hoverBlackHits).toEqual([]);
    expect(shadowInnerHits).toEqual([]);

    // Popovers rely on ui-popover shadow without stacked shadow-2xl; dead fields cleaned
    expect(notify).not.toContain(
      'ui-popover p-3 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans shadow-2xl'
    );
    expect(notify).not.toContain('bgTintClass');
    expect(notify).not.toContain('borderClass');
    expect(usage).not.toContain('ui-popover p-3 sm:p-3.5 z-50 shadow-2xl');
    expect(translate).not.toContain('ui-popover p-3.5 shadow-2xl');

    // Native form controls & focus rings + chart grid & opaque blur cleanup
    expect(translate).toContain('accent-[var(--accent-fill)]');
    expect(translate).not.toContain('text-blue-600 focus:ring-blue-500/30');
    expect(groupChat).toContain('accent-[var(--accent-fill)]');
    expect(groupChat).not.toContain('text-blue-600 focus:ring-blue-500');
    expect(playgroundRunSettings).toContain('accent-[var(--accent-fill)]');
    expect(playgroundRunSettings).not.toContain('accent-blue-600');
    expect(playground).not.toContain('accent-blue-600');

    expect(dash).toContain('stroke="var(--chart-grid)"');
    expect(dash).not.toContain('text-black/[0.08] dark:text-white/[0.08]');

    expect(app).toContain('ui-login-backdrop');
    expect(app).not.toContain('rgba(128,128,128,0.14)');
    expect(app).not.toContain('md:hidden bg-[var(--bg-surface)] backdrop-blur-xl');
    expect(config).not.toContain('sticky bottom-0 backdrop-blur-xl');
  });
});

describe('Dashboard partial range refresh & dynamic adaptive bar chart', () => {
  it('separates initialLoading from statsRefreshing, uses AbortController for range switching, and avoids unmounting the whole DashboardView', () => {
    const dash = readUi('components/DashboardView.tsx');

    expect(dash).toContain('initialLoading');
    expect(dash).toContain('statsRefreshing');
    expect(dash).toContain('AbortController');
    expect(dash).toContain('statsRequestIdRef');
    expect(dash).toContain('if (initialLoading)');
    expect(dash).not.toContain('if (loading)');
    expect(dash).toContain('data-testid="dashboard-stats-loading-bar"');
    expect(dash).toContain('data-testid="dashboard-bucket-badge"');

    // Range switching should not re-fetch /api/admin/status inside the range effect
    expect(dash).toMatch(/fetchStatus/);
    expect(dash).toMatch(/fetchStats/);
  });

  it('uses slot-centered coordinates, adaptive bar sizing, collision-free X ticks, and range-formatted bucket tooltips', () => {
    const dash = readUi('components/DashboardView.tsx');

    expect(dash).toContain('getSlotCenterX');
    expect(dash).toContain('resolveHoveredSlotIndex');
    expect(dash).toContain('computeAdaptiveBarWidth');
    expect(dash).toContain('computeXAxisLabelIndices');
    expect(dash).toContain('formatBucketRangeLabel');
    expect(dash).not.toContain('Math.min(22, Math.max(6,');
    expect(dash).not.toContain('width={barWidth * 2.2}');
  });
});

describe('Dashboard full-section craft & data-viz refinement', () => {
  it('polishes DashboardView KPI cards, independent plot height, hairline solid gridlines, segmented latency lines, and 2px stacked gaps', () => {
    const dash = readUi('components/DashboardView.tsx');

    expect(dash).not.toContain('h-[300px] sm:h-[380px]');
    expect(dash).toContain('h-[210px] sm:h-[260px]');
    expect(dash).not.toMatch(/renderGridLines[\s\S]{0,400}strokeDasharray="4 4"/);
    expect(dash).toContain('formatCompactCount');
    expect(dash).toContain('formatLatencyTick');
    expect(dash).toContain('getSegmentedBezierPaths');
    expect(dash).toContain('getSegmentedBezierAreaPaths');
    expect(dash).toContain('formatXAxisTimeLabel');
    expect(dash).toContain('bg-emerald-500/15');
    expect(dash).toContain("t('dashboard.excellent'");
    expect(dash).not.toContain("const latencyQuality = avgLatency < 1000 ? 'EXCELLENT'");
  });

  it('refines UpstreamNodesOverview 3-row card hierarchy and keeps disabled cards on pure surface without gray fill', () => {
    const nodes = readUi('components/dashboard/UpstreamNodesOverview.tsx');

    expect(nodes).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(nodes).toContain('border-dashed');
    expect(nodes).toContain('node.requests');
  });

  it('unifies ModelPerformanceMatrix throughput helper, localized headers, hover tokens, and search focus ring', () => {
    const matrix = readUi('components/dashboard/ModelPerformanceMatrix.tsx');

    expect(matrix).toContain('formatThroughput');
    expect(matrix).not.toContain('const getThroughput =');
    expect(matrix).not.toContain('Throughput / 平均吞吐');
    expect(matrix).not.toContain('hover:bg-[var(--bg-surface-sub)]');
    expect(matrix).toContain('hover:bg-[var(--bg-surface-hover)]');
    expect(matrix).toContain('focus:ring-2 focus:ring-blue-500/20');
  });
});
