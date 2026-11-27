import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeTintedToneKey,
  resolveTintedTone,
  type TintedToneKey,
} from '../ui/src/theme/toneHelpers';
import {
  DASHBOARD_MODEL_PALETTE,
  DASHBOARD_MODEL_PALETTES,
  getDashboardModelPalette,
  getStackedBarSegments,
  resolveStackedHoverMarker,
} from '../ui/src/utils/chartHelpers';
import { defineGeminiProxyTheme, type MonacoEditorLike } from '../ui/src/utils/monacoTheme';
import { detectModelFamily } from '../ui/src/utils/modelHelpers';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

describe('Task 2 — Tinted iconography tone resolver (toneHelpers)', () => {
  it('maps all 12 legacy KV/localStorage gradient presets onto low-saturation Tinted tone keys', () => {
    const legacyCases: Array<[string, TintedToneKey]> = [
      ['from-orange-500 to-amber-600', 'amber'],
      ['from-amber-500 to-orange-600', 'amber'],
      ['from-amber-500 to-yellow-600', 'amber'],
      ['from-emerald-500 to-teal-600', 'emerald'],
      ['from-teal-500 to-emerald-600', 'teal'],
      ['from-indigo-500 to-purple-600', 'indigo'],
      ['from-blue-500 to-cyan-600', 'blue'],
      ['from-blue-500 to-indigo-600', 'blue'],
      ['from-cyan-500 to-blue-600', 'cyan'],
      ['from-violet-500 to-fuchsia-600', 'violet'],
      ['from-violet-500 to-purple-600', 'violet'],
      ['from-rose-500 to-pink-600', 'rose'],
      ['from-rose-500 to-red-600', 'rose'],
    ];

    for (const [raw, expectedKey] of legacyCases) {
      expect(normalizeTintedToneKey(raw)).toBe(expectedKey);
      const tone = resolveTintedTone(raw);
      expect(tone.key).toBe(expectedKey);
      expect(tone.container).toMatch(/bg-[a-z]+-50\b/);
      expect(tone.container).not.toMatch(/(?<!dark:)bg-[a-z]+-500\/10/);
      expect(tone.container).toMatch(/text-[a-z]+-700/);
      expect(tone.container).toMatch(/dark:text-[a-z]+-300/);
      expect(tone.container).not.toContain('text-white');
      expect(tone.swatch.length).toBeGreaterThan(0);
      expect(tone.dot.length).toBeGreaterThan(0);
    }
  });

  it('handles undefined, empty, whitespace, and unknown strings with safe blue fallback', () => {
    for (const input of [undefined, '', '   ', 'from-unknown-500 to-gray-700']) {
      expect(normalizeTintedToneKey(input)).toBe('blue');
      const tone = resolveTintedTone(input);
      expect(tone.key).toBe('blue');
      expect(tone.container).toContain('text-blue-700');
      expect(tone.container).toContain('dark:text-blue-300');
    }
  });
});

describe('Task 2 — Dual-theme chart palettes & marker resolution (chartHelpers)', () => {
  it('provides distinct WCAG-compliant Light and Dark categorical palettes', () => {
    expect(DASHBOARD_MODEL_PALETTES.light).toEqual([
      '#2563EB',
      '#0891B2',
      '#059669',
      '#D97706',
      '#7C3AED',
      '#0D9488',
      '#E11D48',
    ]);
    expect(DASHBOARD_MODEL_PALETTES.dark).toEqual([
      '#60A5FA',
      '#22D3EE',
      '#34D399',
      '#FBBF24',
      '#A78BFA',
      '#2DD4BF',
      '#FB7185',
    ]);
    expect(getDashboardModelPalette('light')).toEqual(DASHBOARD_MODEL_PALETTES.light);
    expect(getDashboardModelPalette('dark')).toEqual(DASHBOARD_MODEL_PALETTES.dark);
    expect(DASHBOARD_MODEL_PALETTE.length).toBe(7);
  });

  it('supports optional defaultMarkerColor in resolveStackedHoverMarker while preserving 6-arg default', () => {
    const models = ['claude-sonnet-4-5', 'gemini-2.5-pro'];
    const bucket = { counts: { 'claude-sonnet-4-5': 30, 'gemini-2.5-pro': 20 } };
    const segs = getStackedBarSegments(
      bucket,
      models,
      (p, m) => p.counts[m as keyof typeof p.counts] || 0,
      100,
      105
    );
    const getColor = (_m: string, i: number) => getDashboardModelPalette('light')[i];
    const getY = (v: number) => 140 - (v / 100) * 105;

    expect(resolveStackedHoverMarker(segs, 50, null, getY, getColor, models)).toEqual({
      y: segs[segs.length - 1].y,
      color: '#6366F1',
    });
    expect(resolveStackedHoverMarker(segs, 50, null, getY, getColor, models, '#2563EB')).toEqual({
      y: segs[segs.length - 1].y,
      color: '#2563EB',
    });
    expect(resolveStackedHoverMarker([], 40, null, getY, getColor, models, '#60A5FA')).toEqual({
      y: getY(40),
      color: '#60A5FA',
    });
  });
});

describe('Task 2 — Obsidian Monaco theme, JsonTreeView alignment, and model family badges', () => {
  it('defines Obsidian Azure dark (#0b0d11) and aligned light (#ffffff) themes with Clean Blue JSON keys in monacoTheme.ts', () => {
    const defineTheme = vi.fn();
    const mockMonaco: MonacoEditorLike = {
      editor: { defineTheme },
    };
    defineGeminiProxyTheme(mockMonaco);

    expect(defineTheme).toHaveBeenCalledTimes(2);
    const darkCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-dark');
    const lightCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-light');

    expect(darkCall?.[1]?.colors?.['editor.background']).toBe('#0b0d11');
    expect(darkCall?.[1]?.colors?.['editor.lineHighlightBackground']).toBe('#161920');
    expect(darkCall?.[1]?.rules).toContainEqual({
      token: 'string.key.json',
      foreground: '93c5fd',
      fontStyle: 'bold',
    });
    expect(lightCall?.[1]?.colors?.['editor.background']).toBe('#ffffff');
    expect(lightCall?.[1]?.colors?.['editor.lineHighlightBackground']).toBe('#f5f6f8');
    expect(lightCall?.[1]?.rules).toContainEqual({
      token: 'string.key.json',
      foreground: '1d4ed8',
      fontStyle: 'bold',
    });

    const monacoSrc = readUi('utils/monacoTheme.ts');
    expect(monacoSrc).not.toContain('#020617');
    expect(monacoSrc).not.toContain('#0f172a');
    expect(monacoSrc).not.toContain(': any');
  });

  it('aligns JsonTreeView syntax colors to Clean Blue and eliminates Slate classes', () => {
    const jsonTree = readUi('components/JsonTreeView.tsx');
    expect(jsonTree).toContain('hover:bg-[var(--bg-surface-hover)]');
    expect(jsonTree).toContain('text-blue-700 dark:text-blue-300');
    expect(jsonTree).not.toContain('indigo-');
    expect(jsonTree).toContain('text-sky-700 dark:text-sky-400');
    expect(jsonTree).toContain('text-[var(--text-muted)]');
    expect(jsonTree).not.toContain('slate-');
  });

  it('uses WCAG AA -700 light text shades and neutral zinc fallback in detectModelFamily', () => {
    expect(detectModelFamily('gemini-2.5-pro').badgeClass).toContain('text-blue-700');
    expect(detectModelFamily('claude-sonnet-4-5').badgeClass).toContain('text-amber-700');
    expect(detectModelFamily('gpt-5').badgeClass).toContain('text-emerald-700');
    expect(detectModelFamily('deepseek-r1').badgeClass).toContain('text-cyan-700');
    expect(detectModelFamily('qwen-max').badgeClass).toContain('text-violet-700');
    expect(detectModelFamily('llama-4').badgeClass).toContain('text-indigo-700');
    const fallback = detectModelFamily('custom-model').badgeClass;
    expect(fallback).toContain('text-zinc-600');
    expect(fallback).not.toContain('slate-');
  });
});

function findColorViolations(relPath: string): string[] {
  const lines = readUi(relPath).split('\n');
  const violations: string[] = [];
  const hueGroup =
    '(?:indigo|emerald|amber|rose|blue|purple|cyan|fuchsia|sky|violet|teal|orange|pink|red|green|yellow)';
  const darkPrefixedTextRegex = new RegExp(`dark:(?:[a-z-]+:)*!?text-${hueGroup}-\\d+`, 'g');
  const barePastelTextRegex = new RegExp(`(?<![:\\w-])(?:!)?text-${hueGroup}-(?:300|400)\\b`);
  const hoverPastelTextRegex = new RegExp(`(?<!dark:)hover:text-${hueGroup}-(?:300|400)\\b`);
  const focusPastelTextRegex = new RegExp(`(?<!dark:)focus:text-${hueGroup}-(?:300|400)\\b`);

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    if (/\bslate-/.test(line)) {
      violations.push(`${relPath}:${lineNo} slate utility -> ${line.trim()}`);
    }
    if (/(?<![:\w-])text-zinc-400\b/.test(line.replace(/dark:(?:[a-z-]+:)*text-zinc-\d+/g, ''))) {
      violations.push(`${relPath}:${lineNo} bare/legacy text-zinc-400 -> ${line.trim()}`);
    }
    const lineWithoutDarkText = line.replace(darkPrefixedTextRegex, '');
    if (barePastelTextRegex.test(lineWithoutDarkText)) {
      violations.push(`${relPath}:${lineNo} unpaired light pastel text -> ${line.trim()}`);
    }
    if (hoverPastelTextRegex.test(lineWithoutDarkText)) {
      violations.push(`${relPath}:${lineNo} unpaired hover pastel text -> ${line.trim()}`);
    }
    if (focusPastelTextRegex.test(lineWithoutDarkText)) {
      violations.push(`${relPath}:${lineNo} unpaired focus pastel text -> ${line.trim()}`);
    }
  });
  return violations;
}

describe('Task 3 — Shell, Header & Dashboard semantic color unification', () => {
  it('App.tsx eliminates bare text-zinc-400, Slate utilities, supports 3-state mobile theme cycle, and guards fullscreen Escape against open menus', () => {
    const app = readUi('App.tsx');
    expect(findColorViolations('App.tsx')).toEqual([]);
    expect(app).not.toContain('border-white/[');
    expect(app).toContain('Monitor');
    expect(app).toContain("t('nav.themeSystem'");
    expect(app).toMatch(/onClick=\{\(\)\s*=>\s*\{\s*toggleTheme\(\);\s*\}\}/);
    expect(app).toMatch(/\[role="dialog"\],\s*\[role="menu"\]/);
  });

  it('DashboardView uses dual-theme chart palettes, semantic CSS grid/axis tokens, and clean hover markers', () => {
    const dash = readUi('components/DashboardView.tsx');
    expect(findColorViolations('components/DashboardView.tsx')).toEqual([]);
    expect(dash).toContain('useTheme');
    expect(dash).toContain('getDashboardModelPalette(resolvedTheme)');
    expect(dash).toContain('stroke="var(--chart-grid)"');
    expect(dash).toContain('fill="var(--chart-axis)"');
    expect(dash).toMatch(/resolveStackedHoverMarker\([\s\S]*?chartPrimaryColor/);
    expect(dash).not.toContain('fill-slate-');
  });

  it('Header utilities and Dashboard subcomponents contain zero Slate classes, zero text-zinc-400, and zero unpaired pastel text', () => {
    const targets = [
      'components/EffortSelector.tsx',
      'components/HeaderModelUsage.tsx',
      'components/HeaderNotifications.tsx',
      'components/HeaderQuickTranslate.tsx',
      'components/CustomSelect.tsx',
      'components/ToastContext.tsx',
      'components/dashboard/UpstreamNodesOverview.tsx',
      'components/dashboard/ModelPerformanceMatrix.tsx',
    ];
    expect(targets.flatMap((file) => findColorViolations(file))).toEqual([]);
  });
});

describe('Task 4 — Logs, SSE, Conversation & ConfigModal unification', () => {
  it('LogsView, SseStreamPreview, ConfigModal, and ConversationView eliminate Slate utilities, text-zinc-400, and unpaired pastel text', () => {
    const targets = [
      'components/LogsView.tsx',
      'components/SseStreamPreview.tsx',
      'components/ConfigModal.tsx',
      'components/ConversationView.tsx',
    ];
    expect(targets.flatMap((file) => findColorViolations(file))).toEqual([]);
  });

  it('ConfigModal removes header gradient box and uses neutral Zinc modal backdrop', () => {
    const configModal = readUi('components/ConfigModal.tsx');
    expect(configModal).not.toContain('from-indigo-600/30 to-purple-600/30');
    expect(configModal).toContain('md:bg-zinc-950/35 md:dark:bg-black/60');
  });
});

describe('Task 5 — Discover, Playground, AgentGroupChat & ThinkingBlock unification', () => {
  it('ThinkingBlock replaces full-amber alert styling with restrained neutral/indigo surface and unified code-bg', () => {
    const thinkingBlock = readUi('components/chat/ThinkingBlock.tsx');
    expect(thinkingBlock).not.toContain('bg-amber-');
    expect(thinkingBlock).not.toContain('border-amber-');
    expect(thinkingBlock).not.toContain('dark:bg-slate-950');
    expect(thinkingBlock).toContain('bg-[var(--bg-surface-sub)]');
    expect(thinkingBlock).toContain('border-[var(--accent-soft-border)]');
    expect(thinkingBlock).toContain('text-[var(--accent-text)]');
    expect(thinkingBlock).toContain('bg-[var(--code-bg)]');
  });

  it('Discover & AgentGroupChat components adopt resolveTintedTone, fill-current Play icon, and neutral modal backdrops', () => {
    const tintedUsers = [
      'components/DiscoverHubView.tsx',
      'components/DiscoverConfigModal.tsx',
      'components/CustomWebAppModal.tsx',
      'components/AgentGroupChatView.tsx',
      'components/chat/GroupChatMessageItem.tsx',
      'components/chat/ParallelAuditGroupCard.tsx',
    ];
    for (const file of tintedUsers) {
      const code = readUi(file);
      expect(code).toContain('resolveTintedTone');
      expect(code).not.toContain('bg-gradient-to-br');
    }

    const discoverHub = readUi('components/DiscoverHubView.tsx');
    expect(discoverHub).toContain('fill-current');
    expect(discoverHub).not.toContain('fill-white');

    const discoverModal = readUi('components/DiscoverConfigModal.tsx');
    const customAppModal = readUi('components/CustomWebAppModal.tsx');
    expect(discoverModal).toContain('bg-zinc-950/35 dark:bg-black/60');
    expect(customAppModal).toContain('bg-zinc-950/35 dark:bg-black/60');
  });

  it('Discover, Modals, Playground, AgentGroupChat & chat/* eliminate Slate utilities, text-zinc-400, and unpaired pastel text', () => {
    const targets = [
      'components/DiscoverHubView.tsx',
      'components/DiscoverConfigModal.tsx',
      'components/CustomWebAppModal.tsx',
      'components/PlaygroundView.tsx',
      'components/AgentGroupChatView.tsx',
      'components/chat/ThinkingBlock.tsx',
      'components/chat/MessageBubble.tsx',
      'components/chat/MarkdownContent.tsx',
      'components/chat/ToolCallCard.tsx',
      'components/chat/PlaygroundTurnItem.tsx',
      'components/chat/GroupChatMessageItem.tsx',
      'components/chat/ParallelAuditGroupCard.tsx',
      'components/chat/GroundingSourcesBlock.tsx',
      'components/chat/ChatPlusTray.tsx',
    ];
    expect(targets.flatMap((file) => findColorViolations(file))).toEqual([]);
  });
});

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

function collectAllTsxFiles(dir: string): string[] {
  const uiRoot = path.resolve(__dirname, '../ui/src');
  const absDir = path.join(uiRoot, dir);
  const out: string[] = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectAllTsxFiles(rel));
    } else if (entry.name.endsWith('.tsx')) {
      out.push(rel);
    }
  }
  return out.sort();
}

describe('Task 6 — Programmatic WCAG AA contrast & whole-UI static guardrails', () => {
  it('enforces WCAG 2.1 AA (>= 4.5:1) across all Light & Dark CSS tokens and (>= 3.0:1) for chart palettes', () => {
    const css = readUi('index.css');
    const light = parseCssTokenBlock(css, /:root\s*\{([\s\S]*?)\}/);
    const dark = parseCssTokenBlock(
      css,
      /:root\.dark,\s*:root\[data-theme='dark'\]\s*\{([\s\S]*?)\}/
    );

    for (const [modeName, tokens, palette] of [
      ['light', light, DASHBOARD_MODEL_PALETTES.light],
      ['dark', dark, DASHBOARD_MODEL_PALETTES.dark],
    ] as const) {
      const surface = tokens['--bg-surface'];
      const sub = tokens['--bg-surface-sub'];
      const canvas = tokens['--bg-canvas'];

      expect(surface, `${modeName} --bg-surface`).toBeTruthy();
      expect(sub, `${modeName} --bg-surface-sub`).toBeTruthy();
      expect(canvas, `${modeName} --bg-canvas`).toBeTruthy();

      for (const textKey of [
        '--text-primary',
        '--text-secondary',
        '--text-muted',
        '--accent-text',
      ]) {
        expect(contrastRatio(tokens[textKey], surface, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(tokens[textKey], sub, sub)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(tokens['--text-muted'], canvas, canvas)).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(tokens['--cta-text'], tokens['--cta-bg'], surface)
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(tokens['--accent-fill'], surface, surface)
      ).toBeGreaterThanOrEqual(3.0);

      for (const status of ['success', 'warning', 'danger', 'info'] as const) {
        const fg = tokens[`--status-${status}-text`];
        const bg = tokens[`--status-${status}-bg`];
        expect(
          contrastRatio(fg, bg, surface),
          `${modeName} status ${status} on surface`
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fg, bg, sub),
          `${modeName} status ${status} on sub-surface`
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrastRatio(tokens['--accent-text'], tokens['--accent-soft-bg'], surface),
        `${modeName} accent badge on surface`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(tokens['--accent-text'], tokens['--accent-soft-bg'], sub),
        `${modeName} accent badge on sub-surface`
      ).toBeGreaterThanOrEqual(4.5);

      for (const seriesHex of palette) {
        expect(
          contrastRatio(seriesHex, surface, surface),
          `${modeName} chart series ${seriesHex}`
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it('prevents invisible active mobile ConfigModal tab icon and fixes all residual Light-mode contrast stragglers', () => {
    const configModal = readUi('components/ConfigModal.tsx');
    expect(configModal).not.toMatch(/ui-tab-pill-active[\s\S]{0,160}text-white/);
    expect(configModal).not.toContain('text-red-500/80');
    expect(configModal).not.toContain('bg-emerald-500/10 px-2 py-0.5 rounded-full');

    const groupChat = readUi('components/AgentGroupChatView.tsx');
    expect(groupChat).not.toContain('text-rose-500 hover:text-rose-400');

    const auditCard = readUi('components/chat/ParallelAuditGroupCard.tsx');
    expect(auditCard).not.toContain('bg-rose-500/10 border border-rose-500/20 text-rose-500');

    const customApp = readUi('components/CustomWebAppModal.tsx');
    expect(customApp).not.toContain('text-rose-500 bg-rose-500/10');
    expect(customApp).not.toContain('text-rose-500 hover:bg-rose-500/10');

    const logsView = readUi('components/LogsView.tsx');
    expect(logsView).not.toContain('bg-blue-500/10 text-blue-600 dark:text-blue-300');

    const playground = readUi('components/PlaygroundView.tsx');
    expect(playground).not.toContain('bg-rose-500/10 text-rose-500');
    expect(playground).not.toContain('bg-indigo-500/10 text-indigo-500');

    const errorBoundary = readUi('components/AppErrorBoundary.tsx');
    expect(errorBoundary).not.toContain(
      'bg-amber-500/10 border border-amber-500/20 text-amber-500'
    );
  });

  it('guarantees patch retirement in index.css, Obsidian monacoTheme, and zero regression utilities across every ui/src/**/*.tsx file', () => {
    const css = readUi('index.css');
    expect(css).not.toContain(':where(:root:not(.dark))');
    expect(css).not.toContain('--color-primary-500');

    const monaco = readUi('utils/monacoTheme.ts');
    expect(monaco).not.toContain('#020617');
    expect(monaco).not.toContain('#0f172a');

    const allTsx = collectAllTsxFiles('.');
    expect(allTsx.length).toBeGreaterThanOrEqual(30);
    const violations = allTsx.flatMap((relFile) => findColorViolations(relFile));
    expect(violations).toEqual([]);
  });

  it('enforces Clean Blue accent unification by forbidding Indigo hexes and indigo-* utilities across UI views and default config', () => {
    const css = readUi('index.css');
    for (const legacyIndigo of [
      '#4f46e5',
      '#4338ca',
      '#5b5ef0',
      '#6366f1',
      '#818cf8',
      'rgba(79, 70, 229',
      'rgba(99, 102, 241',
      'rgba(129, 140, 248',
      'indigo-500',
    ]) {
      expect(css.toLowerCase()).not.toContain(legacyIndigo);
    }

    const dash = readUi('components/DashboardView.tsx');
    expect(dash).not.toContain('#4F46E5');
    expect(dash).not.toContain('#818CF8');
    expect(dash).not.toContain('rgba(99, 102, 241');

    const defaultCfg = fs.readFileSync(
      path.resolve(__dirname, '../config/defaultConfig.json'),
      'utf-8'
    );
    expect(defaultCfg).not.toContain('from-indigo-');

    const allTsx = collectAllTsxFiles('.');
    const indigoUtilityRegex =
      /(?:text|bg|border|border-[trblxy]|ring|shadow|accent|from|to|via|selection:bg)-indigo-\d+/;
    const indigoHits: string[] = [];
    for (const relFile of allTsx) {
      readUi(relFile)
        .split('\n')
        .forEach((line, idx) => {
          if (indigoUtilityRegex.test(line)) {
            indigoHits.push(`${relFile}:${idx + 1} -> ${line.trim()}`);
          }
        });
    }
    expect(indigoHits).toEqual([]);
  });
});
