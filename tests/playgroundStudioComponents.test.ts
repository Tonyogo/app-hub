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

  it('PlaygroundComposer renders rounded-[24px] floating capsule without overflow-hidden and preserves mobile keyboard invariants', () => {
    const composer = readChatComponent('PlaygroundComposer.tsx');
    expect(composer).toContain('composer-safe-bottom shrink-0 relative z-20');
    expect(composer).toContain('rounded-[24px]');
    expect(composer).toContain('ui-composer-shell');
    expect(composer).not.toContain('ui-composer-shell shadow-sm overflow-hidden');
    expect(composer).not.toContain('ui-composer-shell overflow-hidden');
    expect(composer).toContain('data-testid="playground-tools-trigger"');
    expect(composer).toContain('data-testid="playground-tools-popover"');
    expect(composer).toContain('thinkingLevel');
    expect(composer).toContain('onChangeThinkingLevel');
    expect(composer).toContain('THINKING_LEVEL_OPTIONS');
    expect(composer).toContain('playground-composer-thinking-level-');
    expect(composer).toContain('formatThinkingLevelLabel');
    expect(composer).toContain('w-60 ui-popover p-3 z-40');
    expect(composer).toMatch(
      /onFocus=\{onPromptFocus\}[\s\S]*?onBlur=\{onPromptBlur\}[\s\S]*?playground\.mobilePromptPlaceholder[\s\S]*?playground\.promptPlaceholder[\s\S]*?text-base md:text-xs[\s\S]*?leading-6 md:leading-relaxed/
    );
    expect(composer).toContain('textareaRef.current?.focus()');
    expect(composer).toContain('onPointerDown');
    expect(composer).toContain('preventDefault');
    expect(composer).toContain('ScrollToBottomPill');
    expect(composer).toContain('ChatPlusTray');
    expect(composer).not.toContain('bg-[var(--bg-surface-sub)]');
  });

  it('PlaygroundRunSettings uses flat hairline sections, token meter, and clean tokens', () => {
    const settings = readChatComponent('PlaygroundRunSettings.tsx');
    expect(settings).toContain('bg-[var(--bg-sidebar)]');
    expect(settings).toContain('top-0 bottom-0');
    expect(settings).toContain('calculateTokenUsageRatio');
    expect(settings).toContain('PLAYGROUND_CONTEXT_WINDOW_REFERENCE');
    expect(settings).toContain('thinkingLevel');
    expect(settings).toContain('onChangeThinkingLevel');
    expect(settings).toContain('THINKING_LEVEL_OPTIONS');
    expect(settings).toContain('playground-thinking-level-');
    expect(settings).not.toContain(
      'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3'
    );
    expect(settings).toMatch(
      /placeholder=\{t\(\s*'playground\.systemInstructionsPlaceholder'[\s\S]*?className="[^"]*text-base md:text-xs/
    );
    expect(settings).not.toContain('bg-[var(--bg-surface-sub)]');
    expect(settings).not.toMatch(/\bslate-\d+/);
  });

  it('PlaygroundCodeModal portals Get Code and Image Lightbox to document.body with accessible dialog roles', () => {
    const modal = readChatComponent('PlaygroundCodeModal.tsx');
    expect(modal).toContain("from 'react-dom'");
    expect(modal).toContain('createPortal');
    expect(modal).toContain('document.body)');
    expect(modal).toContain('ui-modal-shell');
    expect(modal).toContain('role="dialog"');
    expect(modal).toContain('aria-modal="true"');
    expect(modal).toContain('max-h-[88dvh]');
    expect(modal).toContain('max-h-[85dvh]');
    expect(modal).not.toContain('bg-[var(--bg-surface-sub)]');
  });

  it('PlaygroundView orchestrates single-DOM composer, bidirectional system instructions, and layered Escape', () => {
    const playground = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx'),
      'utf-8'
    );

    expect(playground.match(/<PlaygroundComposer\b/g)?.length).toBe(1);
    expect(playground).toContain('<PlaygroundSystemBar');
    expect(playground).toContain('<PlaygroundRunSettings');
    expect(playground).toContain('value={systemInstruction}');
    expect(playground).toContain('systemInstruction={systemInstruction}');

    const resetMatch = playground.match(/const handleResetSettings = \(\) => \{[\s\S]*?\};/);
    expect(resetMatch).toBeTruthy();
    expect(resetMatch?.[0]).toContain('setThinkingLevel(DEFAULT_THINKING_LEVEL)');
    expect(resetMatch?.[0]).not.toContain('setSystemInstruction');
    expect(playground).toContain('thinkingLevel={thinkingLevel}');
    expect(playground).toContain('onChangeThinkingLevel={setThinkingLevel}');

    expect(playground).toMatch(
      /if \(previewImageUrl\)[\s\S]*?if \(isCodeModalOpen\)[\s\S]*?if \(isMoreMenuOpen \|\| isToolsPopoverOpen\)[\s\S]*?if \(editingTurnId\)[\s\S]*?if \(isSystemBarOpen\)/
    );
  });
});
