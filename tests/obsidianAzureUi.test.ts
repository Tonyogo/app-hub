import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DARK_CHROME_COLOR,
  LIGHT_CHROME_COLOR,
  DARK_CANVAS_COLOR,
  LIGHT_CANVAS_COLOR,
  getBrowserChromeColor,
  getBrowserCanvasColor,
} from '../ui/src/theme/themeHelpers';
import { defineGeminiProxyTheme, type MonacoEditorLike } from '../ui/src/utils/monacoTheme';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');
const readUiRoot = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui', relPath), 'utf-8');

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

function parseCssTokenBlock(css: string, selectorRegex: RegExp): Record<string, string> {
  const match = css.match(selectorRegex);
  if (!match?.[1]) return {};
  const tokens: Record<string, string> = {};
  const varRegex = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m: RegExpExecArray | null;
  while ((m = varRegex.exec(match[1])) !== null) {
    tokens[m[1]] = m[2].trim();
  }
  return tokens;
}

function parseColorValue(raw: string, backdropHex: string): readonly [number, number, number] {
  const trimmed = raw.trim();
  if (trimmed.startsWith('#')) {
    const h = trimmed.slice(1);
    const hex =
      h.length === 3
        ? h
            .split('')
            .map((c) => c + c)
            .join('')
        : h;
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgbaMatch = trimmed.match(
    /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i
  );
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const alpha = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    const [br, bg, bb] = parseColorValue(backdropHex, backdropHex);
    return [
      Math.round(r * alpha + br * (1 - alpha)),
      Math.round(g * alpha + bg * (1 - alpha)),
      Math.round(b * alpha + bb * (1 - alpha)),
    ];
  }
  throw new Error(`Unsupported color token format: ${raw}`);
}

function relativeLuminance([r, g, b]: readonly [number, number, number]): number {
  const channel = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(fgRaw: string, bgRaw: string, compositingBackdropHex: string): number {
  const bgRgb = parseColorValue(bgRaw, compositingBackdropHex);
  const bgHex = `#${bgRgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  const fgRgb = parseColorValue(fgRaw, bgHex);
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(bgRgb);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Task 1 — Obsidian Azure tokens, primitives, WCAG AA contrast & chrome sync', () => {
  it('enforces WCAG 2.1 AA (>= 4.5:1) across all Obsidian Azure Light & Dark token pairs', () => {
    const css = readUi('index.css');
    const light = parseCssTokenBlock(css, /:root\s*\{([\s\S]*?)\}/);
    const dark = parseCssTokenBlock(
      css,
      /:root\.dark,\s*:root\[data-theme='dark'\]\s*\{([\s\S]*?)\}/
    );

    for (const [modeName, tokens] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const surface = tokens['--bg-surface'];
      const sub = tokens['--bg-surface-sub'];
      const canvas = tokens['--bg-canvas'];
      const sidebar = tokens['--bg-sidebar'];

      expect(surface, `${modeName} --bg-surface`).toBeTruthy();
      expect(sub, `${modeName} --bg-surface-sub`).toBeTruthy();
      expect(canvas, `${modeName} --bg-canvas`).toBeTruthy();
      expect(sidebar, `${modeName} --bg-sidebar`).toBeTruthy();

      for (const textKey of [
        '--text-primary',
        '--text-secondary',
        '--text-muted',
        '--accent-text',
      ]) {
        expect(
          contrastRatio(tokens[textKey], surface, surface),
          `${modeName} ${textKey} on surface`
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(tokens[textKey], sub, sub),
          `${modeName} ${textKey} on sub`
        ).toBeGreaterThanOrEqual(4.5);
      }

      expect(
        contrastRatio(tokens['--text-muted'], canvas, canvas),
        `${modeName} --text-muted on canvas`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(tokens['--text-muted'], sidebar, sidebar),
        `${modeName} --text-muted on sidebar`
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(tokens['--cta-text'], tokens['--cta-bg'], surface),
        `${modeName} --cta-text on --cta-bg`
      ).toBeGreaterThanOrEqual(4.5);

      for (const status of ['success', 'warning', 'danger', 'info'] as const) {
        const fg = tokens[`--status-${status}-text`];
        const bg = tokens[`--status-${status}-bg`];
        expect(
          contrastRatio(fg, bg, surface),
          `${modeName} status ${status} badge on surface`
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fg, surface, surface),
          `${modeName} status ${status} text directly on surface`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('defines all Obsidian Azure CSS variables, atmospheric primitives, reduced-motion guards, and avoids ui-btn-primary + text-white conflicts', () => {
    const css = readUi('index.css');
    const light = parseCssTokenBlock(css, /:root\s*\{([\s\S]*?)\}/);
    const dark = parseCssTokenBlock(
      css,
      /:root\.dark,\s*:root\[data-theme='dark'\]\s*\{([\s\S]*?)\}/
    );

    expect(light['--bg-canvas']).toBe('#f5f6f8');
    expect(light['--bg-sidebar']).toBe('#fafbfc');
    expect(light['--bg-surface']).toBe('#ffffff');
    expect(light['--bg-surface-sub']).toBe('#f8f9fb');
    expect(light['--cta-bg']).toBe('#111318');
    expect(light['--cta-text']).toBe('#ffffff');

    expect(dark['--bg-canvas']).toBe('#07080a');
    expect(dark['--bg-sidebar']).toBe('#0b0d11');
    expect(dark['--bg-surface']).toBe('#101216');
    expect(dark['--bg-surface-sub']).toBe('#161920');
    expect(dark['--cta-bg']).toBe('#f4f6f9');
    expect(dark['--cta-text']).toBe('#09090b');

    for (const cls of [
      '.ui-ambient-stage',
      '.ui-nav-indicator',
      '.ui-spotlight-card',
      '.ui-spotlight-azure',
      '.ui-spotlight-violet',
      '.ui-capability-chip',
      '.ui-modal-shell',
      '.ui-composer-shell',
      '.ui-brand-medallion',
      '.ui-row-indicator',
      '.ui-dot-glow-emerald',
      '.ui-dot-glow-amber',
      '.ui-dot-glow-rose',
      '.ui-node-topline-healthy',
      '.ui-node-topline-warning',
      '.ui-node-topline-danger',
    ]) {
      expect(css, `missing CSS primitive ${cls}`).toContain(cls);
    }

    expect(css).toMatch(/\.ui-btn-primary\s*\{[\s\S]*?var\(--cta-bg\)/);
    expect(css).toMatch(/\.ui-btn-primary\s*\{[\s\S]*?var\(--cta-text\)/);
    expect(css).toContain('prefers-reduced-motion: reduce');

    // Check ui-btn-primary + text-white conflicts across all ui/src files
    const conflictHits: string[] = [];
    const brokenVarOpacityRegex = /(?:bg|border|text|ring|divide)-\[var\(--[a-z0-9-]+\)\]\//;
    const varOpacityHits: string[] = [];
    for (const relFile of collectAllUiSourceFiles('.')) {
      const content = readUi(relFile);
      content.split('\n').forEach((line, idx) => {
        if (line.includes('ui-btn-primary') && /\btext-white\b/.test(line)) {
          conflictHits.push(`${relFile}:${idx + 1} -> ${line.trim()}`);
        }
        if (brokenVarOpacityRegex.test(line)) {
          varOpacityHits.push(`${relFile}:${idx + 1} -> ${line.trim()}`);
        }
      });
    }
    expect(conflictHits).toEqual([]);
    expect(varOpacityHits).toEqual([]);
  });

  it('synchronizes themeHelpers, index.html anti-FOUC chrome, and Monaco editor themes', () => {
    expect(DARK_CHROME_COLOR).toBe('#101216');
    expect(LIGHT_CHROME_COLOR).toBe('#ffffff');
    expect(DARK_CANVAS_COLOR).toBe('#07080a');
    expect(LIGHT_CANVAS_COLOR).toBe('#f5f6f8');
    expect(getBrowserChromeColor('dark')).toBe('#101216');
    expect(getBrowserCanvasColor('dark')).toBe('#07080a');
    expect(getBrowserCanvasColor('light')).toBe('#f5f6f8');

    const html = readUiRoot('index.html');
    expect(html).toContain('content="#101216"');
    expect(html).toContain("var chrome = isDark ? '#101216' : '#ffffff';");

    const defineTheme = vi.fn();
    const mockMonaco: MonacoEditorLike = { editor: { defineTheme } };
    defineGeminiProxyTheme(mockMonaco);

    const darkCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-dark');
    const lightCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-light');

    expect(darkCall?.[1]?.colors?.['editor.background']).toBe('#0b0d11');
    expect(darkCall?.[1]?.colors?.['editorGutter.background']).toBe('#0b0d11');
    expect(darkCall?.[1]?.colors?.['editor.lineHighlightBackground']).toBe('#161920');
    expect(lightCall?.[1]?.colors?.['editor.background']).toBe('#ffffff');
    expect(lightCall?.[1]?.colors?.['editor.lineHighlightBackground']).toBe('#f5f6f8');
  });
});

describe('Task 2 — App shell ambient stage, nav glow & focal Login spotlight', () => {
  it('scopes ui-ambient-stage strictly to overview pages (dashboard & discover hub) without leaking into logs or workbenches', () => {
    const app = readUi('App.tsx');
    expect(app).toContain(
      "const isAmbientOverviewPage =\n    activeTab === 'dashboard' || (activeTab === 'discover' && discoverSubView === 'hub');"
    );
    expect(app).toMatch(
      /<main[\s\S]{0,300}isAmbientOverviewPage && !isAppFullscreen \? 'ui-ambient-stage' : ''/
    );
  });

  it('adds ui-nav-indicator on desktop active nav underline and uses ui-brand-medallion, ui-modal-shell, and border-current spinner on Login', () => {
    const app = readUi('App.tsx');
    expect(app).toContain('bg-[var(--accent-fill)] ui-nav-indicator');
    expect(app).toContain('ui-card ui-modal-shell p-7 space-y-6');
    expect(app).toContain('ui-brand-medallion');
    expect(app).toContain('border-current border-t-transparent opacity-80');
    expect(app).not.toContain('border-white/30 border-t-white');
    expect(app).not.toContain('border-white/[');
  });
});

describe('Task 3 — Dashboard luminance & UpstreamNodesOverview top-rim glow', () => {
  it('adds status dot glow, KPI hover luminance, and dark availability bar luminance in DashboardView without bg-[var(--bg-surface-sub)]', () => {
    const dash = readUi('components/DashboardView.tsx');
    expect(dash).toContain('ui-dot-glow-emerald');
    expect(dash).toContain('ui-dot-glow-amber');
    expect(dash).toContain('ui-dot-glow-rose');
    expect(dash).toContain('hover:bg-[var(--bg-surface-hover)] transition-colors');
    expect(dash).toContain('dark:shadow-[0_0_8px_rgba(52,211,153,0.45)]');
    expect(dash).toContain('dashboard-metric-strip');
    expect(dash).not.toContain('bg-[var(--bg-surface-sub)]');
  });

  it('adds top-rim status glow and glowing status dots in UpstreamNodesOverview while preserving ui-card p-4 sm:p-5 and disabled card dashes', () => {
    const nodes = readUi('components/dashboard/UpstreamNodesOverview.tsx');
    expect(nodes).toContain('ui-card p-4 sm:p-5 ui-card-interactive relative overflow-hidden');
    expect(nodes).toContain('ui-node-topline-healthy');
    expect(nodes).toContain('ui-node-topline-warning');
    expect(nodes).toContain('ui-node-topline-danger');
    expect(nodes).toContain('ui-dot-glow-emerald');
    expect(nodes).toContain('ui-dot-glow-amber');
    expect(nodes).toContain('ui-dot-glow-rose');
    expect(nodes).toContain('opacity-70 border-dashed');
  });
});

describe('Task 4 — Discover Hub two-tier Spotlight + Custom Directory layout', () => {
  it('partitions visibleApps into builtinApps and customApps with Spotlight cards, custom directory, and sleek empty bar', () => {
    const discover = readUi('components/DiscoverHubView.tsx');
    expect(discover).toContain("visibleApps.filter((app) => app.type === 'builtin')");
    expect(discover).toContain("visibleApps.filter((app) => app.type !== 'builtin')");
    expect(discover).toContain('data-testid="discover-builtin-section"');
    expect(discover).toContain('data-testid="discover-custom-section"');
    expect(discover).toContain('data-testid="discover-custom-empty-bar"');
    expect(discover).toContain('lg:grid-cols-2');
    expect(discover).toContain('ui-spotlight-card');
    expect(discover).toContain('ui-spotlight-azure');
    expect(discover).toContain('ui-spotlight-violet');
    expect(discover).toContain('ui-capability-chip');
    expect(discover).toContain('w-10 h-10 rounded-lg');
    expect(discover).toContain('discover-app-card-${app.id}');
    expect(discover).toContain('discover-open-external-${app.id}');
    expect(discover).toContain('md:hidden');
    expect(discover).not.toContain('border-dashed border-2');
    expect(discover).not.toContain('<Sparkles');
  });

  it('defines all bilingual discover.* keys in zh.ts and en.ts', () => {
    const zh = readUi('i18n/locales/zh.ts');
    const en = readUi('i18n/locales/en.ts');
    const keys = [
      'builtinSectionTitle',
      'customSectionTitle',
      'builtinBadgePlayground',
      'builtinBadgeRoundtable',
      'playgroundCapProtocol',
      'playgroundCapThinking',
      'playgroundCapStream',
      'roundtableCapRelay',
      'roundtableCapAudit',
      'roundtableCapSynthesis',
      'enterWorkbench',
      'startRoundtable',
      'openEmbedded',
      'emptyCustomPrompt',
    ];
    for (const key of keys) {
      expect(zh, `zh.ts missing ${key}`).toContain(`${key}:`);
      expect(en, `en.ts missing ${key}`).toContain(`${key}:`);
    }
  });
});

describe('Task 5 — Recessed sidebar depth & unified workbench craft', () => {
  it('upgrades LogsView with recessed --bg-sidebar, ui-row-indicator, and ui-brand-medallion empty state', () => {
    const logs = readUi('components/LogsView.tsx');
    expect(logs).toContain('bg-[var(--bg-sidebar)]');
    expect(logs).toContain('ui-row-indicator');
    expect(logs).toContain('ui-brand-medallion');
    expect(logs).not.toContain('bg-[var(--bg-surface-sub)]');
  });

  it('upgrades ConfigModal with ui-modal-shell, recessed --bg-sidebar, ui-row-indicator, and neutral dirty highlight', () => {
    const config = readUi('components/ConfigModal.tsx');
    expect(config).toContain('md:bg-zinc-950/35 md:dark:bg-black/60');
    expect(config).toContain('ui-modal-shell');
    expect(config).toContain('bg-[var(--bg-sidebar)]');
    expect(config).toContain('ui-row-indicator');
    expect(config).toContain('ui-badge-accent');
    expect(config).not.toContain('ring-blue-400/50 shadow-md shadow-blue-500/20');
  });

  it('upgrades PlaygroundView with recessed --bg-sidebar drawers, ui-btn-primary New Chat, ui-ambient-stage + ui-brand-medallion zero state, and ui-composer-shell', () => {
    const playground = readUi('components/PlaygroundView.tsx');
    const historySidebar = readUi('components/chat/PlaygroundHistorySidebar.tsx');
    const runSettings = readUi('components/chat/PlaygroundRunSettings.tsx');
    const composer = readUi('components/chat/PlaygroundComposer.tsx');
    expect(historySidebar).toContain('bg-[var(--bg-sidebar)]');
    expect(runSettings).toContain('bg-[var(--bg-sidebar)]');
    expect(historySidebar).toContain('ui-btn-primary');
    expect(playground).toContain('ui-ambient-stage');
    expect(playground).toContain('ui-brand-medallion');
    expect(composer).toContain('ui-composer-shell');
    expect(playground).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(historySidebar).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(runSettings).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(composer).not.toContain('bg-[var(--bg-surface-sub)]');
  });

  it('upgrades AgentGroupChatView with recessed --bg-sidebar drawers, ui-ambient-stage + ui-brand-medallion empty state, ui-composer-shell, and ui-btn-primary Send CTA', () => {
    const groupChat = readUi('components/AgentGroupChatView.tsx');
    expect(groupChat).toContain('bg-[var(--bg-sidebar)]');
    expect(groupChat).toContain('ui-ambient-stage');
    expect(groupChat).toContain('ui-brand-medallion');
    expect(groupChat).toContain('ui-composer-shell');
    expect(groupChat).toContain('ui-btn-primary');
  });
});

describe('Bounded Fix — Viewport-pinned Discover modals & zero persistent transform on animate-fadeIn', () => {
  it('ensures .animate-fadeIn uses a transform-free opacity keyframe and .animate-in clears transform after completion', () => {
    const css = readUi('index.css');
    expect(css).toContain('@keyframes ui-fade-in');
    expect(css).toMatch(/\.animate-fadeIn\s*\{[^}]*?animation:\s*ui-fade-in\b/);
    expect(css).not.toMatch(/\.animate-fadeIn\s*\{[^}]*?ui-enter\b/);
    expect(css).toMatch(/\.animate-in\s*\{[^}]*?animation-fill-mode:\s*backwards/);
    expect(css).toMatch(/@keyframes ui-enter\s*\{[\s\S]*?to\s*\{[^}]*?transform:\s*none;/);
  });

  it('mounts DiscoverConfigModal and CustomWebAppModal via document.body Portal with bounded viewport height and pinned footer', () => {
    const discoverCfg = readUi('components/DiscoverConfigModal.tsx');
    const customApp = readUi('components/CustomWebAppModal.tsx');

    for (const [name, src] of [
      ['DiscoverConfigModal.tsx', discoverCfg],
      ['CustomWebAppModal.tsx', customApp],
    ] as const) {
      expect(src, `${name} should import createPortal`).toContain(
        "import { createPortal } from 'react-dom'"
      );
      expect(src, `${name} should portal to document.body`).toContain(
        'createPortal(modalContent, document.body)'
      );
      expect(src, `${name} should use ui-modal-shell`).toContain('ui-modal-shell');
      expect(src, `${name} should bound height with max-h-[88dvh]`).toContain('max-h-[88dvh]');
      expect(src, `${name} scrollable region needs min-h-0`).toContain('min-h-0');
      expect(src, `${name} should close on backdrop click and Escape`).toContain(
        'onClick={onClose}'
      );
      expect(src, `${name} should handle Escape key`).toContain("e.key === 'Escape'");
    }

    // CustomWebAppModal keeps submit/cancel footer pinned outside the scrollable form fields container
    expect(customApp).toMatch(
      /<form\s+onSubmit=\{handleSubmit\}\s+className="flex flex-col flex-1 min-h-0 overflow-hidden"[\s\S]*?overflow-y-auto overscroll-contain flex-1 min-h-0[\s\S]*?<div className="flex items-center justify-between px-5 py-3\.5 border-t border-\[var\(--border-subtle\)\] bg-\[var\(--bg-surface\)\] shrink-0">/
    );
  });
});

describe('Header Theme Switcher & Animated Circular Reveal', () => {
  it('computes accurate circular reveal origin and max diagonal radius covering the viewport', async () => {
    const helpers = await import('../ui/src/theme/themeHelpers');
    expect(typeof helpers.computeThemeRevealGeometry).toBe('function');
    expect(typeof helpers.extractOriginFromElement).toBe('function');

    const topRight = helpers.computeThemeRevealGeometry(
      { x: 1200, y: 26 },
      { width: 1280, height: 720 }
    );
    expect(topRight.x).toBe(1200);
    expect(topRight.y).toBe(26);
    expect(topRight.endRadius).toBeCloseTo(Math.hypot(1200, 694), 4);

    // Clamps out-of-bounds origins and defaults undefined origin to viewport center
    const fallback = helpers.computeThemeRevealGeometry(undefined, { width: 1000, height: 600 });
    expect(fallback.x).toBe(500);
    expect(fallback.y).toBe(300);
    expect(fallback.endRadius).toBeCloseTo(Math.hypot(500, 300), 4);

    const clamped = helpers.computeThemeRevealGeometry(
      { x: -50, y: 9999 },
      { width: 800, height: 600 }
    );
    expect(clamped.x).toBe(0);
    expect(clamped.y).toBe(600);
    expect(clamped.endRadius).toBeCloseTo(Math.hypot(800, 600), 4);

    expect(
      helpers.extractOriginFromElement({
        getBoundingClientRect: () => ({ left: 100, top: 20, width: 32, height: 32 }),
      })
    ).toEqual({ x: 116, y: 36 });
    expect(helpers.extractOriginFromElement(null)).toBeUndefined();
  });

  it('defines View Transition circular reveal CSS, fallback color transition, icon swap keyframe, and reduced-motion bypass', () => {
    const css = readUi('index.css');
    expect(css).toContain('.ui-theme-vt-active::view-transition-new(root)');
    expect(css).toContain('.ui-theme-vt-active::view-transition-old(root)');
    expect(css).toContain('.ui-theme-transition');
    expect(css).toContain('@keyframes ui-theme-icon-swap');
    expect(css).toContain('.ui-theme-icon-swap');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.ui-theme-icon-swap/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.ui-theme-transition/);
  });

  it('uses startViewTransition with flushSync & fallback in ThemeContext and collapses theme toggle into utility menus without system mode', () => {
    const ctx = readUi('theme/ThemeContext.tsx');
    const switcher = readUi('components/ThemeSwitcher.tsx');
    const app = readUi('App.tsx');

    expect(ctx).toContain("from 'react-dom'");
    expect(ctx).toContain('flushSync');
    expect(ctx).toContain('startViewTransition');
    expect(ctx).toContain('computeThemeRevealGeometry');
    expect(ctx).toContain('ui-theme-vt-active');
    expect(ctx).toContain('ui-theme-transition');
    expect(ctx).toContain('prefers-reduced-motion: reduce');

    expect(switcher).toContain('extractOriginFromElement');
    expect(switcher).toContain('ui-theme-icon-swap');
    expect(switcher).not.toContain('themeSystem');
    expect(switcher).not.toContain('Monitor');

    expect(app).toContain('data-testid="header-refresh-btn"');
    expect(app).toContain('data-testid="desktop-menu-theme-btn"');
    expect(app).not.toContain('<ThemeSwitcher variant="header" />');
    expect(app).not.toContain('<ThemeSwitcher variant="menu" />');
    expect(app).not.toContain('themeSystem');
    expect(app).not.toContain('Monitor');
  });

  it('synchronizes embedded sub-app iframes with View Transitions and broadcasts theme-change without redirect origin drops', async () => {
    const helpers = await import('../ui/src/theme/themeHelpers');
    expect(typeof helpers.isEmbeddedThemeApplied).toBe('function');
    expect(typeof helpers.isEmbeddedThemeRequest).toBe('function');

    expect(
      helpers.isEmbeddedThemeApplied({ type: 'app-hub:theme-applied', theme: 'dark' }, 'dark')
    ).toBe(true);
    expect(
      helpers.isEmbeddedThemeApplied({ type: 'app-hub:theme-applied', theme: 'light' }, 'dark')
    ).toBe(false);
    expect(helpers.isEmbeddedThemeApplied({ type: 'app-hub:theme-applied' }, 'dark')).toBe(true);
    expect(helpers.isEmbeddedThemeApplied({ type: 'theme-change', theme: 'dark' }, 'dark')).toBe(
      false
    );
    expect(helpers.isEmbeddedThemeRequest({ type: 'app-hub:theme-request' })).toBe(true);
    expect(helpers.isEmbeddedThemeRequest({ type: 'app-hub:auth-request' })).toBe(false);

    const ctx = readUi('theme/ThemeContext.tsx');
    const embed = readUi('components/EmbeddedWebView.tsx');

    expect(ctx).toContain('registerThemeSyncHook');
    expect(ctx).toContain('startViewTransition(async () =>');
    expect(embed).toContain('registerThemeSyncHook');
    expect(embed).toContain("win.postMessage(themeMessage, '*')");
    expect(embed).toContain('win.postMessage(authMessage, targetOrigin)');
    expect(embed).toContain('isEmbeddedThemeApplied');
    expect(embed).toContain('isEmbeddedThemeRequest');
  });

  it('uses an unhurried theme transition duration (680ms circular reveal, 450ms fallback, 480ms icon swap)', async () => {
    const helpers = await import('../ui/src/theme/themeHelpers');
    expect(helpers.THEME_TRANSITION_DURATION_MS).toBe(680);
    expect(helpers.THEME_TRANSITION_FALLBACK_MS).toBe(450);

    const ctx = readUi('theme/ThemeContext.tsx');
    const css = readUi('index.css');

    expect(ctx).toContain('THEME_TRANSITION_DURATION_MS');
    expect(ctx).toContain("easing: 'cubic-bezier(0.4, 0, 0.2, 1)'");
    expect(css).toContain('450ms cubic-bezier(0.4, 0, 0.2, 1)');
    expect(css).toContain('ui-theme-icon-swap 480ms');
  });
});

describe('Obsidian Azure Consolidation Pass — Contrast, Transitions, Modals & A11y', () => {
  it('forbids text-white inside ui-btn-primary buttons (including children), eliminates bg-[var(--accent-fill)] + text-white, enforces AA rose-600 badges, and removes invalid sm:w-88', () => {
    const buttonBlockRegex = /<button\b[\s\S]*?<\/button>/g;
    const primaryWhiteHits: string[] = [];
    const accentWhiteHits: string[] = [];
    const invalidWidthHits: string[] = [];

    for (const relFile of collectAllUiSourceFiles('.')) {
      const content = readUi(relFile);

      let match: RegExpExecArray | null;
      while ((match = buttonBlockRegex.exec(content)) !== null) {
        const block = match[0];
        if (block.includes('ui-btn-primary') && /\btext-white(?:\/\d+)?\b/.test(block)) {
          const lineNo = content.slice(0, match.index).split('\n').length;
          primaryWhiteHits.push(`${relFile}:${lineNo}`);
        }
      }

      content.split('\n').forEach((line, idx) => {
        if (line.includes('bg-[var(--accent-fill)]') && /\btext-white\b/.test(line)) {
          accentWhiteHits.push(`${relFile}:${idx + 1} -> ${line.trim()}`);
        }
        if (/\b(?:sm:|md:|lg:)?(?:w-88|w-76|py-0\.2)\b/.test(line)) {
          invalidWidthHits.push(`${relFile}:${idx + 1} -> ${line.trim()}`);
        }
      });
    }

    expect(primaryWhiteHits).toEqual([]);
    expect(accentWhiteHits).toEqual([]);
    expect(invalidWidthHits).toEqual([]);

    const toast = readUi('components/ToastContext.tsx');
    expect(toast).toContain('sm:w-[22rem]');

    const turnItem = readUi('components/chat/PlaygroundTurnItem.tsx');
    expect(turnItem).toContain(
      'bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--text-primary)]'
    );

    const groupItem = readUi('components/chat/GroupChatMessageItem.tsx');
    expect(groupItem).toContain(
      'bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--text-primary)]'
    );

    const groupChat = readUi('components/AgentGroupChatView.tsx');
    expect(groupChat).not.toContain('bg-rose-500 hover:bg-rose-600 text-white');
    expect(groupChat).toContain('bg-rose-600 hover:bg-rose-700 text-white');

    const notifications = readUi('components/HeaderNotifications.tsx');
    expect(notifications).not.toContain('bg-rose-500 text-white');
    expect(notifications).toContain('bg-rose-600 text-white');
  });

  it('guards View Transitions against rapid-toggle race conditions and synchronizes theme across tabs via storage events', async () => {
    const helpers = await import('../ui/src/theme/themeHelpers');
    expect(typeof helpers.resolveStorageThemeChange).toBe('function');

    expect(helpers.resolveStorageThemeChange(helpers.THEME_STORAGE_KEY, 'light')).toBe('light');
    expect(helpers.resolveStorageThemeChange(helpers.THEME_STORAGE_KEY, 'dark')).toBe('dark');
    expect(helpers.resolveStorageThemeChange(helpers.THEME_STORAGE_KEY, 'invalid')).toBeNull();
    expect(helpers.resolveStorageThemeChange('unrelated_key', 'light')).toBeNull();
    expect(
      helpers.resolveStorageThemeChange(null, null, {
        matchMedia: (q: string) => ({ matches: q.includes('dark') ? false : true }),
      })
    ).toBe('light');
    expect(
      helpers.resolveStorageThemeChange(null, null, {
        matchMedia: (q: string) => ({ matches: q.includes('dark') ? true : false }),
      })
    ).toBe('dark');

    const ctx = readUi('theme/ThemeContext.tsx');
    expect(ctx).toContain('transitionSeqRef');
    expect(ctx).toMatch(/transitionSeqRef\.current\s*!==\s*seq/);
    expect(ctx).toMatch(/transitionSeqRef\.current\s*===\s*seq/);
    expect(ctx).toContain("window.addEventListener('storage'");
    expect(ctx).toContain('resolveStorageThemeChange');
  });

  it('unifies ConfigModal, PlaygroundView modals, and AgentGroupChatView member modal with document.body Portals, ui-modal-shell, dvh bounds, Escape handling, and .ui-popover', () => {
    const config = readUi('components/ConfigModal.tsx');
    const playgroundCodeModal = readUi('components/chat/PlaygroundCodeModal.tsx');
    const playgroundHeader = readUi('components/chat/PlaygroundHeader.tsx');
    const playgroundComposer = readUi('components/chat/PlaygroundComposer.tsx');
    const groupChat = readUi('components/AgentGroupChatView.tsx');
    const turnItem = readUi('components/chat/PlaygroundTurnItem.tsx');
    const css = readUi('index.css');

    for (const [name, src] of [
      ['ConfigModal.tsx', config],
      ['PlaygroundCodeModal.tsx', playgroundCodeModal],
      ['AgentGroupChatView.tsx', groupChat],
    ] as const) {
      expect(src, `${name} should import createPortal`).toContain(
        "import { createPortal } from 'react-dom'"
      );
      expect(src, `${name} should portal to document.body`).toContain('document.body)');
      expect(src, `${name} should use ui-modal-shell`).toContain('ui-modal-shell');
      expect(src, `${name} should declare role="dialog"`).toContain('role="dialog"');
      expect(src, `${name} should declare aria-modal="true"`).toContain('aria-modal="true"');
      expect(src, `${name} should not use legacy vh modal height`).not.toMatch(
        /\b(?:md:)?(?:max-)?h-\[(?:85|86|90)vh\]/
      );
    }

    expect(config).toContain('md:h-[86dvh]');
    expect(playgroundCodeModal).toContain('max-h-[88dvh]');
    expect(playgroundCodeModal).toContain('max-h-[85dvh]');
    expect(groupChat).toContain('max-h-[88dvh]');
    expect(groupChat).toContain('handleCloseMemberModal');
    expect(groupChat).toMatch(/useEffect[\s\S]{0,400}e\.key === 'Escape'/);

    expect(playgroundHeader).toContain('w-48 ui-popover py-1 z-40');
    expect(playgroundComposer).toContain('w-60 ui-popover p-3 z-40');
    expect(turnItem).toContain('ui-popover text-[10px]');

    expect(css).toMatch(/^\s*\.ui-node-topline-healthy::before,/m);
    expect(css).toMatch(/^\s*\.ui-node-topline-warning::before,/m);
    expect(css).toMatch(/^\s*\.ui-node-topline-danger::before\s*\{/m);
    expect(css).toContain('.ui-btn-primary:not(:disabled):hover');
  });

  it('adds keyboard accessibility to DiscoverHubView desktop cards, meets >=4.5:1 WCAG AA on Monaco line numbers, and aligns Dashboard chart blues', () => {
    const discover = readUi('components/DiscoverHubView.tsx');
    const desktopSection = discover.slice(discover.indexOf('Desktop Two-Tier Discover Hub'));
    const cardMatches = desktopSection.match(/data-testid=\{`discover-app-card-\$\{app\.id\}/g);
    expect(cardMatches?.length).toBe(2);
    expect(desktopSection.match(/role="button"/g)?.length).toBe(2);
    expect(desktopSection.match(/tabIndex=\{0\}/g)?.length).toBe(2);
    expect(desktopSection.match(/if \(e\.target !== e\.currentTarget\) return;/g)?.length).toBe(2);
    expect(desktopSection).toContain('onKeyDown={(e) => e.stopPropagation()}');

    const defineTheme = vi.fn();
    defineGeminiProxyTheme({ editor: { defineTheme } });
    const darkCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-dark');
    const lightCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-light');

    const darkBg = darkCall?.[1]?.colors?.['editor.background'] || '';
    const darkLn = darkCall?.[1]?.colors?.['editorLineNumber.foreground'] || '';
    const lightBg = lightCall?.[1]?.colors?.['editor.background'] || '';
    const lightLn = lightCall?.[1]?.colors?.['editorLineNumber.foreground'] || '';

    expect(contrastRatio(darkLn, darkBg, darkBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightLn, lightBg, lightBg)).toBeGreaterThanOrEqual(4.5);

    const dash = readUi('components/DashboardView.tsx');
    expect(dash).not.toContain('#2F6FEB');
  });
});

describe('Mobile Header Option A — Fused Status Capsule, Brand Medallion & More Quick Actions', () => {
  it('aligns mobile header left brand medallion, 15px titles, fused status capsule, and More-menu quick actions for Translate & Notifications', () => {
    const app = readUi('App.tsx');
    const css = readUi('index.css');

    // Safe-area top support without shrinking the 48px mobile control row
    expect(app).toContain(
      'pt-[env(safe-area-inset-top,0px)] h-[calc(3rem+env(safe-area-inset-top,0px))] md:pt-0 md:h-[52px]'
    );

    // CSS primitive keeps desktop .ui-header-pill intact while making inner capsule segments borderless on <768px
    expect(css).toContain('@media (max-width: 767px)');
    expect(css).toContain('.ui-header-pill.ui-mobile-capsule-seg');

    // Single EffortSelector mount + hideMobileExtraControls preserves primary, external app & logDetail controls
    expect(app.match(/<EffortSelector\b/g)?.length).toBe(1);
    expect(app).toContain(
      "const hideMobileExtraControls =\n    isMobileDetailActive &&\n    mobileShellState.secondaryViewType !== 'embeddedWeb' &&\n    mobileShellState.secondaryViewType !== 'logDetail';"
    );
    expect(app).toContain('data-testid="header-effort-slot"');
    expect(app).toMatch(
      /data-testid="header-effort-slot"[\s\S]{0,140}hideMobileExtraControls \? 'hidden md:inline-flex' : 'inline-flex'/
    );

    // Mobile Header Left: 28x28 brand badge around 18x18 favicon, 24x24 rounded chip around 16x16 embed favicon & logDetail icon, 15px titles
    const mobileLeftSection = app.slice(
      app.indexOf('Mobile Header Left'),
      app.indexOf('Right Action Controls')
    );
    expect(app).toContain("import ExternalAppFavicon from './components/ExternalAppFavicon'");
    expect(mobileLeftSection).toContain('data-testid="mobile-brand-badge"');
    expect(mobileLeftSection).toContain('w-7 h-7 rounded-lg');
    expect(mobileLeftSection).toContain('w-[18px] h-[18px] select-none');
    expect(mobileLeftSection).toContain('data-testid="embed-header-favicon"');
    expect(mobileLeftSection).toContain('data-testid="log-detail-header-icon"');
    expect(mobileLeftSection).toContain(
      '<FileText className="w-3.5 h-3.5 text-[var(--accent-text)]" />'
    );
    expect(mobileLeftSection).toContain(
      'w-6 h-6 rounded-md bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)]'
    );
    expect(mobileLeftSection).toContain('<ExternalAppFavicon');
    expect(mobileLeftSection).toContain('sizeClass="w-4 h-4"');
    expect(mobileLeftSection).toContain('ui-header-icon h-8 w-8 -ml-1.5');
    expect(mobileLeftSection.match(/pr-1 sm:pr-2 md:hidden/g)?.length).toBe(2);
    expect(
      mobileLeftSection.match(/text-\[15px\] tracking-tight|font-semibold text-\[15px\]/g)?.length
    ).toBe(2);

    // Right controls: fused mobile status capsule (EffortSelector + divider + HeaderModelUsage), hidden QuickTranslate & Notifications mobile triggers, desktop refresh kept
    expect(app).not.toContain('Mobile Primary View Actions');
    const capsuleStart = app.indexOf('data-testid="mobile-status-capsule"');
    const capsuleEnd = app.indexOf('data-testid="header-control-divider"');
    expect(capsuleStart).toBeGreaterThan(-1);
    expect(capsuleEnd).toBeGreaterThan(capsuleStart);
    const mobileStatusCapsuleSection = app.slice(capsuleStart, capsuleEnd);
    expect(mobileStatusCapsuleSection).toContain(
      "hideMobileExtraControls ? 'hidden md:inline-flex' : 'inline-flex'"
    );
    expect(mobileStatusCapsuleSection).toContain('data-testid="header-effort-slot"');
    expect(mobileStatusCapsuleSection).toContain('<EffortSelector');
    expect(mobileStatusCapsuleSection).toContain('md:hidden h-3.5 w-px bg-[var(--border-subtle)]');
    expect(mobileStatusCapsuleSection).toContain('<HeaderModelUsage');
    expect(app).toMatch(
      /data-testid="header-refresh-btn"[\s\S]{0,220}hidden md:inline-flex ui-header-icon/
    );
    expect(app).toContain('data-testid="desktop-menu-theme-btn"');
    expect(app).not.toContain('<ThemeSwitcher variant="header"');
    const quickTranslateSection = app.slice(
      app.indexOf('<HeaderQuickTranslate'),
      app.indexOf('<HeaderNotifications')
    );
    expect(quickTranslateSection).toContain('hideMobileTrigger');
    const notificationsSection = app.slice(
      app.indexOf('<HeaderNotifications'),
      app.indexOf('data-testid="header-refresh-btn"')
    );
    expect(notificationsSection).toContain('hideMobileTrigger');
    expect(notificationsSection).toContain('onUnreadCountChange={setMobileUnreadCount}');
    expect(mobileStatusCapsuleSection).toContain('hideMobileTrigger={hideMobileExtraControls}');
    expect(mobileStatusCapsuleSection).toMatch(
      /if \(nextOpen\)\s*\{[\s\S]{0,180}setIsMoreOpen\(false\)/
    );

    // Unified More button (rounded-full ui-header-icon h-8 w-8 with unread dot) & More popover quick actions (no duplicate Model Usage row)
    expect(app).toMatch(
      /data-testid="mobile-more-menu-trigger"[\s\S]{0,260}ui-header-icon h-8 w-8 rounded-full/
    );
    expect(app).toContain('data-testid="mobile-more-unread-dot"');
    expect(app).toContain('data-testid="mobile-more-menu-popover"');
    expect(app).toContain('data-testid="mobile-menu-quick-actions"');
    expect(app).toContain('data-testid="mobile-menu-translate-btn"');
    expect(app).toContain('data-testid="mobile-menu-notifications-btn"');
    expect(app).toContain('data-testid="mobile-menu-notifications-badge"');
    expect(app).not.toContain('data-testid="mobile-menu-model-usage-btn"');
    expect(app).toContain('data-testid="mobile-menu-refresh-btn"');
    expect(app).toContain('data-testid="mobile-menu-config-btn"');
    expect(app).toContain('data-testid="mobile-menu-theme-btn"');
    expect(app).not.toMatch(/mobile-more-menu-popover[\s\S]{0,600}isMobileDetailActive\s*&&/);
  });

  it('equips EffortSelector, HeaderModelUsage, HeaderQuickTranslate, and HeaderNotifications for fused mobile capsule & controlled More-menu launching', () => {
    const effort = readUi('components/EffortSelector.tsx');
    expect(effort).toContain('ui-header-pill ui-mobile-capsule-seg');
    expect(effort).toContain('pl-2.5 pr-2 sm:px-2.5');
    expect(effort).toContain('w-[3px] h-[5px]');
    expect(effort).toContain('fixed inset-x-3 top-14');
    expect(effort).toContain('sm:right-0 md:left-0 md:right-auto');

    const usage = readUi('components/HeaderModelUsage.tsx');
    expect(usage).toContain('open?: boolean;');
    expect(usage).toContain('onOpenChange?: (open: boolean) => void;');
    expect(usage).toContain('hideMobileTrigger?: boolean;');
    expect(usage).toContain('onTotalRequestsChange?: (totalRequests: number) => void;');
    expect(usage).toContain(
      "hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'"
    );
    expect(usage).toContain("hideMobileTrigger ? 'hidden md:inline-flex' : 'inline-flex'");
    expect(usage).toContain(
      'ui-header-pill ui-mobile-capsule-seg h-8 pl-2 pr-2.5 sm:px-2.5 text-xs'
    );
    expect(usage).toContain('items-center gap-1 sm:gap-1.5 shrink-0 cursor-pointer');
    expect(usage).toContain('aria-label={triggerTitle}');
    expect(usage).toContain('aria-haspopup="dialog"');
    expect(usage).toContain('aria-expanded={isOpen}');

    const translate = readUi('components/HeaderQuickTranslate.tsx');
    expect(translate).toContain('open?: boolean;');
    expect(translate).toContain('onOpenChange?: (open: boolean) => void;');
    expect(translate).toContain('hideMobileTrigger?: boolean;');
    expect(translate).toContain('HeaderQuickTranslateHandle');
    expect(translate).toContain(
      "hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'"
    );
    expect(translate).toContain("hideMobileTrigger ? 'hidden md:inline-flex' : ''");

    const notifications = readUi('components/HeaderNotifications.tsx');
    expect(notifications).toContain('open?: boolean;');
    expect(notifications).toContain('onOpenChange?: (open: boolean) => void;');
    expect(notifications).toContain('hideMobileTrigger?: boolean;');
    expect(notifications).toContain('onUnreadCountChange?: (unreadCount: number) => void;');
    expect(notifications).toContain(
      "hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'"
    );
    expect(notifications).toContain("hideMobileTrigger ? 'hidden md:inline-flex' : ''");
  });

  it('unifies PlaygroundView and AgentGroupChatView mobile headers onto ui-header-icon h-8 w-8 and 14px titles without 55% clamp', () => {
    const playgroundHeader = readUi('components/chat/PlaygroundHeader.tsx');
    const pgMobileHeader = playgroundHeader.slice(
      playgroundHeader.indexOf('Mobile Single Header (< md)'),
      playgroundHeader.indexOf('Top Header Bar (AI Studio v3')
    );
    expect(pgMobileHeader).not.toContain('max-w-[55%]');
    expect(pgMobileHeader).toContain('min-w-0 flex-1');
    expect(pgMobileHeader).toContain('text-sm font-semibold');
    expect(pgMobileHeader.match(/ui-header-icon/g)?.length).toBeGreaterThanOrEqual(4);
    expect(pgMobileHeader).toContain('ui-header-icon-active');

    const groupChat = readUi('components/AgentGroupChatView.tsx');
    const gcMobileHeader = groupChat.slice(
      groupChat.indexOf('Mobile Single Header (< md)'),
      groupChat.indexOf('Desktop Header Bar (>= md)')
    );
    expect(gcMobileHeader).not.toContain('max-w-[55%]');
    expect(gcMobileHeader).toContain('min-w-0 flex-1');
    expect(gcMobileHeader).toContain('text-sm font-semibold');
    expect(gcMobileHeader.match(/ui-header-icon/g)?.length).toBeGreaterThanOrEqual(3);
    expect(gcMobileHeader).toContain('ui-header-icon-active');
  });

  it('prevents PlaygroundView composer shell overflow-hidden from clipping the upward Tools popover', () => {
    const composer = readUi('components/chat/PlaygroundComposer.tsx');
    expect(composer).toContain('composer-safe-bottom shrink-0 relative z-20');
    expect(composer).not.toContain('ui-composer-shell shadow-sm overflow-hidden');
    expect(composer).not.toContain('ui-composer-shell overflow-hidden');
    expect(composer).toContain('rounded-[24px] ui-composer-shell shadow-sm flex flex-col');
    expect(composer).toContain('data-testid="playground-tools-trigger"');
    expect(composer).toContain('data-testid="playground-tools-popover"');
    expect(composer).toContain('toolsPopoverRef');
  });

  it('centers PlaygroundView message stream to max-w-[840px] and uses right-user / left-model bubble layout on desktop and mobile', () => {
    const playground = readUi('components/PlaygroundView.tsx');
    expect(playground).toContain(
      'min-h-full flex flex-col justify-end max-w-[840px] w-full mx-auto'
    );

    const turnItem = readUi('components/chat/PlaygroundTurnItem.tsx');
    expect(turnItem).not.toContain('hidden md:block rounded-lg');
    expect(turnItem).toContain('flex flex-col items-end w-full');
    expect(turnItem).toContain('flex flex-col items-start w-full');
    expect(turnItem).toContain('ml-auto max-w-[82%] md:max-w-[75%]');
    expect(turnItem).toContain('rounded-[20px] rounded-br-md');
    expect(turnItem).toContain('variant="studio"');
    expect(turnItem).toContain('whitespace-pre-wrap');
    expect(turnItem).toContain('ui-popover text-[10px]');
    expect(turnItem).not.toContain(
      'mr-auto max-w-[92%] md:max-w-[88%] rounded-2xl rounded-tl-sm bg-[var(--bg-surface)] border'
    );
    expect(turnItem).not.toContain('bg-[var(--bg-surface-sub)]');
  });
});
