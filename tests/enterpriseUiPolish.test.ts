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

  it('defines multi-layer Stripe/Cloudflare elevation tokens and reusable header/card primitives in index.css', () => {
    const css = readUi('index.css');
    expect(css).toContain('--bg-canvas: #ffffff');
    expect(css).toContain('--bg-surface-sub: #fafafa');
    expect(css).toContain('--code-bg: #ffffff');
    expect(css).toContain('--border-subtle: #e6e6e6');
    expect(css).toContain('--border-hover: #cccccc');
    expect(css).toContain('--border-input: #d9d9d9');
    expect(css).toContain('--chart-grid: #efefef');
    expect(css).toContain('--shadow-card: 0 1px 2px rgba(0, 0, 0, 0.03)');
    expect(css).toContain('--shadow-card-hover:');
    expect(css).toContain('inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 3px rgba(0, 0, 0, 0.35)');
    expect(css).toContain('.ui-card-interactive');
    expect(css).toContain('.ui-header-pill');
    expect(css).toContain('.ui-header-icon');
    expect(css).toContain('.ui-frosted-surface');
  });
});

describe('Task 2 — Decluttered 2-group header, active nav underline & menu ThemeSwitcher', () => {
  it('renders desktop active nav underline and 2-group right utility bar without standalone desktop refresh/theme triggers', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('bg-[var(--accent-fill)]');
    expect(app).toContain('data-testid="header-control-divider"');
    expect(app).toContain('<ThemeSwitcher variant="menu" />');
    expect(app).toContain('data-testid="desktop-menu-refresh-btn"');
    expect(app).not.toContain('<ThemeSwitcher variant="header" />');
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

  it('supports inline 3-state segmented menu variant in ThemeSwitcher without breaking header/login variants', () => {
    const switcher = readUi('components/ThemeSwitcher.tsx');
    expect(switcher).toContain("variant?: 'sidebar' | 'header' | 'login' | 'menu'");
    expect(switcher).toContain("if (variant === 'menu')");
    expect(switcher).toContain('data-testid={testId}');
    expect(switcher).toContain('role="menuitemradio"');
    expect(switcher).toContain('data-testid="theme-switcher-trigger"');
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

  it('declares role="menu" on desktop utility popover (w-64) and keeps ThemeSwitcher menu labels compact without truncation risk', () => {
    const app = readUi('App.tsx');
    const switcher = readUi('components/ThemeSwitcher.tsx');
    expect(app).toMatch(/isDesktopMenuOpen\s*&&\s*\(\s*<div\s+role="menu"[\s\S]{0,160}w-64/);
    expect(switcher).toContain('role="group"');
    expect(switcher).toContain('replace(/ Default|跟随/g');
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
