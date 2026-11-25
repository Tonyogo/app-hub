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
      expect(tone.container).toMatch(/text-[a-z]+-700/);
      expect(tone.container).toMatch(/dark:text-[a-z]+-300/);
      expect(tone.container).not.toContain('text-white');
      expect(tone.swatch.length).toBeGreaterThan(0);
      expect(tone.dot.length).toBeGreaterThan(0);
    }
  });

  it('handles undefined, empty, whitespace, and unknown strings with safe indigo fallback', () => {
    for (const input of [undefined, '', '   ', 'from-unknown-500 to-gray-700']) {
      expect(normalizeTintedToneKey(input)).toBe('indigo');
      const tone = resolveTintedTone(input);
      expect(tone.key).toBe('indigo');
      expect(tone.container).toContain('text-indigo-700');
      expect(tone.container).toContain('dark:text-indigo-300');
    }
  });
});

describe('Task 2 — Dual-theme chart palettes & marker resolution (chartHelpers)', () => {
  it('provides distinct WCAG-compliant Light and Dark categorical palettes', () => {
    expect(DASHBOARD_MODEL_PALETTES.light).toEqual([
      '#4F46E5',
      '#0284C7',
      '#059669',
      '#D97706',
      '#7C3AED',
      '#0D9488',
      '#E11D48',
    ]);
    expect(DASHBOARD_MODEL_PALETTES.dark).toEqual([
      '#818CF8',
      '#38BDF8',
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
    expect(resolveStackedHoverMarker(segs, 50, null, getY, getColor, models, '#4F46E5')).toEqual({
      y: segs[segs.length - 1].y,
      color: '#4F46E5',
    });
    expect(resolveStackedHoverMarker([], 40, null, getY, getColor, models, '#818CF8')).toEqual({
      y: getY(40),
      color: '#818CF8',
    });
  });
});

describe('Task 2 — Obsidian Monaco theme, JsonTreeView alignment, and model family badges', () => {
  it('defines Obsidian dark (#0d0d10) and aligned light (#f8f8fa) themes in monacoTheme.ts', () => {
    const defineTheme = vi.fn();
    const mockMonaco: MonacoEditorLike = {
      editor: { defineTheme },
    };
    defineGeminiProxyTheme(mockMonaco);

    expect(defineTheme).toHaveBeenCalledTimes(2);
    const darkCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-dark');
    const lightCall = defineTheme.mock.calls.find((c) => c[0] === 'gemini-proxy-light');

    expect(darkCall?.[1]?.colors?.['editor.background']).toBe('#0d0d10');
    expect(darkCall?.[1]?.colors?.['editor.lineHighlightBackground']).toBe('#18181d');
    expect(lightCall?.[1]?.colors?.['editor.background']).toBe('#f8f8fa');
    expect(lightCall?.[1]?.colors?.['editor.lineHighlightBackground']).toBe('#f0f0f4');

    const monacoSrc = readUi('utils/monacoTheme.ts');
    expect(monacoSrc).not.toContain('#020617');
    expect(monacoSrc).not.toContain('#0f172a');
    expect(monacoSrc).not.toContain(': any');
  });

  it('aligns JsonTreeView syntax colors and eliminates Slate classes', () => {
    const jsonTree = readUi('components/JsonTreeView.tsx');
    expect(jsonTree).toContain('hover:bg-[var(--bg-surface-hover)]');
    expect(jsonTree).toContain('text-indigo-700 dark:text-indigo-300');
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
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    if (/\bslate-/.test(line)) {
      violations.push(`${relPath}:${lineNo} slate utility -> ${line.trim()}`);
    }
    if (/(?<![:\w-])text-zinc-400\b/.test(line.replace(/dark:(?:[a-z-]+:)*text-zinc-\d+/g, ''))) {
      violations.push(`${relPath}:${lineNo} bare/legacy text-zinc-400 -> ${line.trim()}`);
    }
    if (
      /(?<![:\w-])(?:!)?text-(?:indigo|emerald|amber|rose|blue|purple|cyan|fuchsia)-(?:300|400)\b/.test(
        line.replace(/dark:!?text-[a-z]+-\d+/g, '')
      ) &&
      !/dark:!?text-/.test(line)
    ) {
      violations.push(`${relPath}:${lineNo} unpaired light pastel text -> ${line.trim()}`);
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
