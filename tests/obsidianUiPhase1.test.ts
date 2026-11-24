import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
});
