import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const readUi = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../ui/src', relPath), 'utf-8');

function collectUiComponentFiles(dir: string): string[] {
  const fullDir = path.resolve(__dirname, '../ui/src', dir);
  const out: string[] = [];
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectUiComponentFiles(rel));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

describe('P0 — Stability, Hook Order, Shortcuts & Iframe Click-Outside', () => {
  it('P0-1: keeps all React hooks strictly before early return in ConfigModal.tsx (prevents React #310)', () => {
    const configModal = readUi('components/ConfigModal.tsx');
    const earlyReturnIdx = configModal.indexOf('if (!isOpen) return null;');
    expect(earlyReturnIdx).toBeGreaterThan(0);

    const afterEarlyReturn = configModal.slice(earlyReturnIdx);
    const hookMatch = afterEarlyReturn.match(
      /\buse(?:State|Effect|LayoutEffect|Memo|Callback|Ref|Context|Reducer)\s*\(/
    );
    expect(hookMatch).toBeNull();
  });

  it('P0-2: fixes Cmd/Ctrl+1..3 stale closure, guards unauthenticated/editable inputs, and closes desktop menu on tab switch in App.tsx', () => {
    const app = readUi('App.tsx');
    expect(app).toMatch(/const handleTabChange = useCallback\(/);
    expect(app).toMatch(
      /const handleTabChange = useCallback\([\s\S]{0,400}setIsDesktopMenuOpen\(false\)/
    );
    expect(app).toMatch(
      /Keyboard shortcut listeners[\s\S]{0,650}if \(!isAuthenticated\) return;[\s\S]{0,450}isContentEditable[\s\S]{0,450}\[isAuthenticated, handleTabChange\]/
    );
  });

  it('P0-3: renders transparent desktop click-outside backdrops over iframes in DiscoverAppSwitcher, EffortSelector, and App desktop utility menu', () => {
    const switcher = readUi('components/DiscoverAppSwitcher.tsx');
    const effort = readUi('components/EffortSelector.tsx');
    const app = readUi('App.tsx');

    expect(switcher).toContain('sm:bg-transparent');
    expect(effort).toContain('sm:bg-transparent');
    expect(effort).not.toContain(
      'fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] sm:hidden z-40'
    );
    expect(app).toMatch(
      /isDesktopMenuOpen && \(\s*<div[\s\S]{0,160}fixed inset-0[\s\S]{0,160}setIsDesktopMenuOpen\(false\)/
    );

    const headerMatch = app.match(/<header\s+className=\{`([\s\S]*?)`\}\s*>/);
    expect(headerMatch).not.toBeNull();
    expect(headerMatch?.[1]).not.toMatch(/backdrop-blur-/);
    expect(app).toMatch(
      /data-testid="header-backdrop-surface"[\s\S]{0,140}pointer-events-none absolute inset-0 -z-10 backdrop-blur-md/
    );

    const modelUsage = readUi('components/HeaderModelUsage.tsx');
    const notifications = readUi('components/HeaderNotifications.tsx');
    const quickTranslate = readUi('components/HeaderQuickTranslate.tsx');
    for (const src of [switcher, effort, modelUsage, notifications, quickTranslate]) {
      expect(src).toContain('fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header');
    }
  });
});

describe('P1 — Mobile Safe-Area Offsets, Workbench Keep-Alive & Unified ConfirmDialog', () => {
  it('P1-4: adds mobile safe-area header offset classes across CSS and all 7 overlay/toast sites, plus 100dvh login/loading shells', () => {
    const css = readUi('index.css');
    expect(css).toContain('.ui-mobile-below-header');
    expect(css).toContain('.ui-mobile-popover-top');
    expect(css).toContain('calc(3rem + env(safe-area-inset-top, 0px))');
    expect(css).toContain('calc(3.5rem + env(safe-area-inset-top, 0px))');

    const app = readUi('App.tsx');
    const configModal = readUi('components/ConfigModal.tsx');
    const effort = readUi('components/EffortSelector.tsx');
    const modelUsage = readUi('components/HeaderModelUsage.tsx');
    const notifications = readUi('components/HeaderNotifications.tsx');
    const quickTranslate = readUi('components/HeaderQuickTranslate.tsx');
    const toast = readUi('components/ToastContext.tsx');

    expect(app).toContain('ui-mobile-below-header');
    expect(app).toContain('min-h-[100dvh]');
    expect(app).not.toContain('min-h-screen');

    expect(configModal).toContain('ui-mobile-below-header-md');
    expect(effort).toContain('ui-mobile-below-header');
    expect(effort).toContain('ui-mobile-popover-top');
    expect(modelUsage).toContain('ui-mobile-below-header');
    expect(modelUsage).toContain('ui-mobile-popover-top');
    expect(notifications).toContain('ui-mobile-below-header');
    expect(notifications).toContain('ui-mobile-popover-top');
    expect(quickTranslate).toContain('ui-mobile-below-header');
    expect(quickTranslate).toContain('ui-mobile-popover-top');
    expect(toast).toContain('ui-mobile-popover-top');
  });

  it('P1-5: keeps opened built-in AI workbenches alive across tab switches, shows running dots in DiscoverHubView, and adds mobile external app quick-switcher', () => {
    const app = readUi('App.tsx');
    const stage = readUi('components/DiscoverWorkspaceStage.tsx');
    const hub = readUi('components/DiscoverHubView.tsx');
    const switcher = readUi('components/DiscoverAppSwitcher.tsx');

    expect(app).toContain('<DiscoverWorkspaceStage');
    expect(stage).toContain('data-testid="discover-workspace-stage"');
    expect(stage).toContain('data-testid="builtin-keepalive-slot-playground"');
    expect(stage).toContain('data-testid="builtin-keepalive-slot-agentGroupChat"');
    expect(app).toContain('setMountedWorkbenches({ playground: false, agentGroupChat: false })');
    expect(app).toContain('keepAliveAppIds={keepAliveAppIds}');
    expect(app).toContain('variant="mobile"');

    expect(hub).toContain('keepAliveAppIds?: string[]');
    expect(hub).toContain('data-testid={`discover-keepalive-badge-${app.id}`}');
    expect(hub).toContain('data-testid={`discover-mobile-keepalive-badge-${app.id}`}');

    expect(switcher).toContain("variant?: 'desktop' | 'mobile'");
    expect(switcher).toContain('data-testid="mobile-discover-app-switcher-trigger"');
  });

  it('P1-6: replaces all native window.confirm dialogs with portaled Obsidian Azure ConfirmDialog', () => {
    const dialog = readUi('components/ConfirmDialog.tsx');
    expect(dialog).toContain('createPortal(');
    expect(dialog).toContain('role="alertdialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain('ui-modal-shell');
    expect(dialog).toContain('bg-rose-600 hover:bg-rose-700 text-white');
    expect(dialog).toContain('ui-btn-primary');
    expect(dialog).toContain("window.addEventListener('keydown', handleKeyDown, true)");

    const nativeConfirmHits: string[] = [];
    for (const relFile of collectUiComponentFiles('components')) {
      const content = readUi(relFile);
      if (/\bwindow\.confirm\s*\(/.test(content)) {
        nativeConfirmHits.push(relFile);
      }
    }
    expect(nativeConfirmHits).toEqual([]);
  });
});
