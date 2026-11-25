import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DASHBOARD_MODEL_PALETTE,
  getStackedBarSegments,
  resolveStackedHoverMarker,
} from '../ui/src/utils/chartHelpers';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('Obsidian Phase 1 — Header utility widgets', () => {
  it('HeaderModelUsage renders a compact single-pill trigger without wide inline top-3 text strip or glowing dots', () => {
    const code = readUi('components/HeaderModelUsage.tsx');
    expect(code).toContain('formatCompactModelLabel');
    expect(code).not.toContain('hidden lg:inline-flex items-center gap-1.5');
    expect(code).not.toContain('shadow-[0_0_5px');
    expect(code).not.toContain('animate-pulse');
  });

  it('ThemeSwitcher, EffortSelector, HeaderQuickTranslate, and HeaderNotifications use uniform h-8 Obsidian triggers', () => {
    const switcher = readUi('components/ThemeSwitcher.tsx');
    const effort = readUi('components/EffortSelector.tsx');
    const translate = readUi('components/HeaderQuickTranslate.tsx');
    const notify = readUi('components/HeaderNotifications.tsx');

    expect(switcher).toContain('h-8 w-8');
    expect(effort).toContain('h-8');
    expect(effort).not.toContain('bg-indigo-950/60');
    expect(translate).toContain('h-8');
    expect(notify).toContain('h-8 w-8');
  });
});

describe('Obsidian Phase 1 — App Shell & Login', () => {
  it('removes desktop left sidebar <aside> and renders single-row desktop top nav tabs', () => {
    const app = readUi('App.tsx');
    expect(app).not.toContain('<aside');
    expect(app).toContain('md:h-[52px]');
    expect(app).toContain('data-testid="desktop-top-nav"');
  });

  it('uses separate refs and Escape handling for desktop utility menu and mobile more menu', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('desktopMenuRef');
    expect(app).toContain('moreMenuRef');
    expect(app).toContain('data-testid="desktop-utility-menu-trigger"');
    expect(app).toContain('data-testid="mobile-more-menu-trigger"');
    expect(app).toMatch(/isDesktopMenuOpen[\s\S]*?Escape/);
  });

  it('preserves desktop embedded fullscreen controls and edge-to-edge workspace without sidebar offsets', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('data-testid="embed-fullscreen-btn"');
    expect(app).toMatch(/isEmbeddedFullscreen\s*\?\s*'p-0 flex flex-col h-full overflow-hidden'/);
    expect(app).not.toContain('md:pl-60');
  });

  it('removes ambient glow orbs, purple login button gradients, and animate-ping from App.tsx', () => {
    const app = readUi('App.tsx');
    expect(app).not.toContain('from-indigo-600 via-indigo-500 to-purple-600');
    expect(app).not.toContain('blur-3xl');
    expect(app).not.toContain('animate-ping');
  });

  it('renders a static gateway health status row from probeSummary inside desktop utility menu popover', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('data-testid="gateway-health-row"');
    expect(app).toContain('probeSummary?.summaryStatus ===');
    expect(app).toContain("t('dashboard.probeNoNodes'");
    expect(app).toContain("t('dashboard.online'");
  });

  it('includes desktop EffortSelector and Settings button in the embeddedWeb header bar branch as well as standard views', () => {
    const app = readUi('App.tsx');
    const embeddedBranchMatch = app.match(
      /discoverSubView === 'embeddedWeb' && activeEmbeddedApp \? \(([\s\S]*?)\) : \(\s*<div className="flex items-center space-x-1/
    );
    expect(embeddedBranchMatch).not.toBeNull();
    const embeddedBranch = embeddedBranchMatch?.[1] ?? '';
    expect(embeddedBranch).toContain('<EffortSelector');
    expect(embeddedBranch).toMatch(
      /hidden md:inline-flex[\s\S]*?setIsConfigModalOpen\(true\)[\s\S]*?t\('nav\.configTitle'\)/
    );
  });
});

describe('Obsidian Phase 1 — Dashboard chart helper & view structure', () => {
  const models = ['claude-sonnet-4-5', 'gemini-2.5-pro'];
  const getColor = (_m: string, i: number) =>
    DASHBOARD_MODEL_PALETTE[i % DASHBOARD_MODEL_PALETTE.length];
  const getY = (v: number) => 140 - (v / 100) * 105;

  it('resolveStackedHoverMarker returns top-of-stack y by default, focused segment y when focused, and null for empty/missing buckets', () => {
    const bucket = { counts: { 'claude-sonnet-4-5': 30, 'gemini-2.5-pro': 20 } };
    const segs = getStackedBarSegments(
      bucket,
      models,
      (p, m) => p.counts[m as keyof typeof p.counts] || 0,
      100,
      105
    );

    // Unfocused: anchors to true stacked top (last segment y)
    const topMarker = resolveStackedHoverMarker(segs, 50, null, getY, getColor, models);
    expect(topMarker).toEqual({ y: segs[segs.length - 1].y, color: '#6366F1' });

    // Focused present model: anchors to focused segment top with model color
    const focusedMarker = resolveStackedHoverMarker(
      segs,
      50,
      'claude-sonnet-4-5',
      getY,
      getColor,
      models
    );
    expect(focusedMarker).toEqual({ y: segs[0].y, color: '#6366F1' });

    // Focused absent model: returns null instead of floating at baseline/0
    const missingFocus = resolveStackedHoverMarker(segs, 50, 'gpt-5', getY, getColor, models);
    expect(missingFocus).toBeNull();

    // Empty bucket: returns null
    expect(resolveStackedHoverMarker([], 0, null, getY, getColor, models)).toBeNull();

    // Unsegmented fallback (total > 0, no per-model breakdown): uses getYVolume(total)
    expect(resolveStackedHoverMarker([], 40, null, getY, getColor, models)).toEqual({
      y: getY(40),
      color: '#6366F1',
    });
  });

  it('DashboardView promotes interactive chart above UpstreamNodesOverview and ModelPerformanceMatrix and removes ping/pulse noise', () => {
    const code = readUi('components/DashboardView.tsx');
    expect(code).toContain('resolveStackedHoverMarker');
    expect(code).toContain('DASHBOARD_MODEL_PALETTE');
    expect(code).not.toContain('animate-ping');
    expect(code).not.toContain('hover-vol-');
    expect(code).not.toContain('v1.0.0');

    const chartIdx = code.indexOf('chartViewTab');
    const svgIdx = code.indexOf('<svg');
    const nodesIdx = code.indexOf('<UpstreamNodesOverview');
    const matrixIdx = code.indexOf('<ModelPerformanceMatrix');
    expect(chartIdx).toBeGreaterThan(-1);
    expect(svgIdx).toBeGreaterThan(-1);
    expect(svgIdx).toBeLessThan(nodesIdx);
    expect(nodesIdx).toBeLessThan(matrixIdx);
  });
});

describe('Obsidian Phase 1 — UpstreamNodesOverview & ModelPerformanceMatrix', () => {
  it('UpstreamNodesOverview replaces bordered pills with solid status dot and plain-text metadata, and removes animate-pulse', () => {
    const code = readUi('components/dashboard/UpstreamNodesOverview.tsx');
    expect(code).not.toContain('⚡');
    expect(code).not.toContain('bg-blue-600');
    expect(code).toContain('bg-indigo-600');
    expect(code).not.toContain('animate-pulse');
    expect(code).not.toContain('border-indigo-500/20');
    expect(code).not.toContain('border-cyan-500/20');
    expect(code).toMatch(/<span className=\{`w-2 h-2 rounded-full shrink-0 \$\{dotColor\}`\} \/>/);
    expect(code).toContain("t('config.modeProxyShort'");
    expect(code).toContain("t('dashboard.nodeHealthyOnlineShort'");
  });

  it('ModelPerformanceMatrix removes header icon box, bordered count pill, thead background, and second benchmark bar', () => {
    const code = readUi('components/dashboard/ModelPerformanceMatrix.tsx');
    expect(code).not.toContain('shadow-[0_0_5px');
    expect(code).not.toContain('shadow-[0_0_6px');
    expect(code).not.toContain('boxShadow:');
    expect(code).not.toContain('animate-pulse');
    expect(code).not.toContain('w-full max-w-[90px]');
    expect(code).not.toContain('latencyWidth');
    expect(code).not.toContain('<Layers');
    expect(code).not.toContain('border-indigo-500/30 bg-indigo-500/10 text-indigo-300');
    expect(code).toMatch(
      /<tr className="border-b border-\[var\(--border-subtle\)\] text-\[var\(--text-secondary\)\]/
    );
    expect(code).toMatch(/w-1\.5 h-1\.5 rounded-full shrink-0 \$\{latencyTier\.barColor\}/);
    expect(code).toContain('~{item.avgLatency}ms');
    expect(code).toContain('sm:divide-x');
  });
});
