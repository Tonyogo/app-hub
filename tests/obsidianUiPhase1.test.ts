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
