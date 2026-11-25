import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
    expect(css).toContain('--bg-canvas: #f7f8fa');
    expect(css).toContain('--border-subtle: #e6e8ec');
    expect(css).toContain('--border-hover: #d4d7dd');
    expect(css).toContain('--border-input: #d4d7dd');
    expect(css).toContain('--chart-grid: #e6e8ec');
    expect(css).toContain(
      '--shadow-card: 0 1px 2px rgba(9, 9, 11, 0.04), 0 4px 12px -2px rgba(9, 9, 11, 0.04)'
    );
    expect(css).toContain('--shadow-card-hover:');
    expect(css).toContain('inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 3px rgba(0, 0, 0, 0.35)');
    expect(css).toContain('.ui-card-interactive');
    expect(css).toContain('.ui-header-pill');
    expect(css).toContain('.ui-header-icon');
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
