import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const readChatComponent = (name: string) =>
  fs.readFileSync(path.resolve(__dirname, `../ui/src/components/chat/${name}`), 'utf-8');

describe('Google AI Studio Chat Workbench Modular Components', () => {
  it('PlaygroundHeader preserves unified mobile header, desktop System/Get Code controls, and clean tokens', () => {
    const header = readChatComponent('PlaygroundHeader.tsx');

    // Mobile header
    expect(header).toContain('Mobile Single Header (< md)');
    expect(header.match(/ui-header-icon/g)?.length).toBeGreaterThanOrEqual(4);
    expect(header).toContain('ui-header-icon-active');
    expect(header).toContain('min-w-0 flex-1');
    expect(header).toContain('text-sm font-semibold');
    expect(header).not.toContain('max-w-[55%]');
    expect(header).toContain('playground-export-mobile-btn');

    // Desktop toolbar
    expect(header).toContain('playground-export-desktop-btn');
    expect(header).toContain('data-testid="playground-system-trigger"');
    expect(header).toContain('data-testid="playground-get-code-btn"');
    expect(header).toContain('w-48 ui-popover py-1 z-40');

    // Forbidden color utilities
    expect(header).not.toMatch(/\bslate-\d+/);
    expect(header).not.toContain('text-zinc-400');
    expect(header).not.toContain('bg-[var(--bg-surface-sub)]');
  });

  it('PlaygroundSystemBar renders mobile-safe system instruction textarea with clean theme tokens', () => {
    const systemBar = readChatComponent('PlaygroundSystemBar.tsx');
    expect(systemBar).toContain('<textarea');
    expect(systemBar).toMatch(
      /placeholder=\{t\(\s*'playground\.systemInstructionsPlaceholder'[\s\S]*?className="[^"]*text-base md:text-xs/
    );
    expect(systemBar).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(systemBar).not.toMatch(/\bslate-\d+/);
  });

  it('PlaygroundHistorySidebar uses --bg-sidebar, full-height mobile drawer, and ui-btn-primary New Chat', () => {
    const sidebar = readChatComponent('PlaygroundHistorySidebar.tsx');
    expect(sidebar).toContain('bg-[var(--bg-sidebar)]');
    expect(sidebar).toContain('top-0 bottom-0');
    expect(sidebar).toContain('ui-btn-primary');
    expect(sidebar).not.toContain('bg-[var(--bg-surface-sub)]');
  });
});
