import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  getBrowserChromeColor,
  getBrowserCanvasColor,
  resolveSystemTheme,
  getInitialThemeMode,
  resolveEffectiveTheme,
  cycleThemeMode,
  getInitialTheme,
  buildEmbeddedThemeUrl,
  createEmbeddedThemeMessage,
  resolveEmbeddedTargetOrigin,
  createEmbeddedAuthMessage,
  isEmbeddedAuthRequest,
} from '../ui/src/theme/themeHelpers';

describe('Light Mode Linear/Stripe Theme Tokens & CSS Architecture', () => {
  const cssPath = path.resolve(__dirname, '../ui/src/index.css');
  const cssContent = fs.readFileSync(cssPath, 'utf-8');

  it('defines distinct 4-tier Obsidian Azure semantic tokens and badge utilities for Light and Dark Mode', () => {
    // Light mode tokens (Obsidian Azure crisp layered hierarchy)
    expect(cssContent).toContain('--bg-canvas: #f5f6f8');
    expect(cssContent).toContain('--bg-sidebar: #fafbfc');
    expect(cssContent).toContain('--bg-surface: #ffffff');
    expect(cssContent).toContain('--bg-surface-sub: #f8f9fb');
    expect(cssContent).toContain('--bg-input: #ffffff');
    expect(cssContent).toContain('--border-subtle: #e2e5eb');
    expect(cssContent).toContain('--border-input: #d5dbe4');
    expect(cssContent).toContain('--text-primary: #111318');
    expect(cssContent).toContain('--text-secondary: #4b5262');
    expect(cssContent).toContain('--text-muted: #646b7a');
    expect(cssContent).toContain('--cta-bg: #111318');
    expect(cssContent).toContain('--cta-hover: #262b36');
    expect(cssContent).toContain('--cta-text: #ffffff');
    expect(cssContent).toContain('--accent-primary: #2563eb');
    expect(cssContent).toContain('--accent-fill: #2563eb');
    expect(cssContent).toContain('--accent-hover: #1d4ed8');
    expect(cssContent).toContain('--accent-text: #1d4ed8');
    expect(cssContent).toContain('--accent-soft-bg: #eff6ff');
    expect(cssContent).toContain('--accent-soft-border: #bfdbfe');
    expect(cssContent).toContain('--status-success-text: #047857');
    expect(cssContent).toContain('--status-success-bg: #ecfdf5');
    expect(cssContent).toContain('--status-warning-text: #92400e');
    expect(cssContent).toContain('--status-warning-bg: #fffbeb');
    expect(cssContent).toContain('--status-danger-text: #be123c');
    expect(cssContent).toContain('--status-danger-bg: #fff1f2');
    expect(cssContent).toContain('--status-info-text: #0369a1');
    expect(cssContent).toContain('--status-info-bg: #f0f9ff');
    expect(cssContent).toContain('--code-bg: #ffffff');
    expect(cssContent).toContain('--chart-grid: #e7eaef');
    expect(cssContent).toContain('--chart-axis: #646b7a');

    // Dark mode tokens
    expect(cssContent).toContain('--bg-canvas: #07080a');
    expect(cssContent).toContain('--bg-sidebar: #0b0d11');
    expect(cssContent).toContain('--bg-surface: #101216');
    expect(cssContent).toContain('--bg-surface-sub: #161920');
    expect(cssContent).toContain('--bg-input: #0b0d11');
    expect(cssContent).toContain('--text-primary: #f4f6f9');
    expect(cssContent).toContain('--text-secondary: #a1a8b8');
    expect(cssContent).toContain('--text-muted: #858d9e');
    expect(cssContent).toContain('--cta-bg: #f4f6f9');
    expect(cssContent).toContain('--cta-hover: #e2e7f0');
    expect(cssContent).toContain('--cta-text: #09090b');
    expect(cssContent).toContain('--accent-primary: #3b82f6');
    expect(cssContent).toContain('--accent-fill: #3b82f6');
    expect(cssContent).toContain('--accent-hover: #60a5fa');
    expect(cssContent).toContain('--accent-text: #60a5fa');
    expect(cssContent).not.toContain('focus:border-indigo-500');
    expect(cssContent).not.toContain('focus:ring-indigo-500');
    expect(cssContent).toContain('--status-success-text: #34d399');
    expect(cssContent).toContain('--status-warning-text: #fbbf24');
    expect(cssContent).toContain('--status-danger-text: #fb7185');
    expect(cssContent).toContain('--status-info-text: #38bdf8');
    expect(cssContent).toContain('--code-bg: #0b0d11');
    expect(cssContent).toContain('--chart-grid: rgba(255, 255, 255, 0.07)');
    expect(cssContent).toContain('--chart-axis: #858d9e');

    // Semantic badge primitives & clean cursor token
    expect(cssContent).toContain('.ui-btn-ghost');
    expect(cssContent).toContain('.ui-badge-success');
    expect(cssContent).toContain('.ui-badge-warning');
    expect(cssContent).toContain('.ui-badge-danger');
    expect(cssContent).toContain('.ui-badge-info');
    expect(cssContent).toContain('.ui-badge-accent');
    expect(cssContent).toContain('.ui-badge-neutral');
    expect(cssContent).not.toContain('--color-primary-500');
    expect(cssContent).not.toContain('dark:from-indigo-600 dark:to-purple-600');
  });

  it('uses pure neutral Zinc shadows instead of cool-blue Slate shadows in tailwind.config.js', () => {
    const tailwindConfig = fs.readFileSync(
      path.resolve(__dirname, '../ui/tailwind.config.js'),
      'utf-8'
    );
    expect(tailwindConfig).toContain('rgba(9, 9, 11,');
    expect(tailwindConfig).not.toContain('rgba(15, 23, 42,');
  });

  it('defines crisp elevation shadow tokens for Light Mode cards and inputs', () => {
    expect(cssContent).toContain('--shadow-card:');
    expect(cssContent).toContain('--shadow-sub:');
    expect(cssContent).toContain('--shadow-input:');
  });

  it('completely retires the :where(:root:not(.dark)) light-mode CSS override patch', () => {
    expect(cssContent).not.toContain(':where(:root:not(.dark))');
    expect(cssContent).not.toContain(':root:not(.dark)');
  });

  it('uses refined neutral Zinc glass backdrop on modals in Light Mode instead of heavy black/60', () => {
    const configModal = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx'),
      'utf-8'
    );
    const discoverModal = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/DiscoverConfigModal.tsx'),
      'utf-8'
    );
    const customAppModal = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/CustomWebAppModal.tsx'),
      'utf-8'
    );

    expect(configModal).toContain('md:bg-zinc-950/35 md:dark:bg-black/60');
    expect(discoverModal).toContain('bg-zinc-950/35 dark:bg-black/60');
    expect(customAppModal).toContain('bg-zinc-950/35 dark:bg-black/60');
  });

  it('eliminates hardcoded dark slate badges in ModelPerformanceMatrix and SseStreamPreview', () => {
    const matrix = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/dashboard/ModelPerformanceMatrix.tsx'),
      'utf-8'
    );
    const ssePreview = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/SseStreamPreview.tsx'),
      'utf-8'
    );

    expect(matrix).not.toContain('bg-slate-700 text-slate-300');
    expect(ssePreview).not.toContain('bg-slate-700/30 text-slate-400');
  });

  it('uses crisp Obsidian Precision active nav styling without purple dark gradients or :where patch', () => {
    const appContent = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appContent).toContain('bg-[var(--accent-fill)]');
    expect(appContent).not.toContain('dark:bg-gradient-to-r dark:from-indigo-500/15');
    expect(cssContent).not.toContain(':where(:root:not(.dark))');
  });

  it('returns exact Obsidian solid surface and canvas hex colors for mobile browser chrome synchronization', () => {
    expect(getBrowserChromeColor('dark')).toBe('#101216');
    expect(getBrowserChromeColor('light')).toBe('#ffffff');
    expect(getBrowserCanvasColor('dark')).toBe('#07080a');
    expect(getBrowserCanvasColor('light')).toBe('#f5f6f8');
  });

  it('supports 2-state ThemeMode (light/dark) migrating legacy system values safely on invalid or throwing storage', () => {
    expect(getInitialThemeMode({ getItem: () => 'light' })).toBe('light');
    expect(getInitialThemeMode({ getItem: () => 'dark' })).toBe('dark');
    // Unset, invalid, legacy 'system', or throwing storage falls back to OS preference (dark default)
    expect(
      getInitialThemeMode(
        { getItem: () => null },
        { matchMedia: (q: string) => ({ matches: q.includes('dark') ? false : true }) }
      )
    ).toBe('light');
    expect(
      getInitialThemeMode(
        { getItem: () => 'system' },
        { matchMedia: (q: string) => ({ matches: q.includes('dark') ? false : true }) }
      )
    ).toBe('light');
    expect(
      getInitialThemeMode(
        { getItem: () => 'invalid' },
        { matchMedia: (q: string) => ({ matches: q.includes('dark') ? true : false }) }
      )
    ).toBe('dark');
    expect(
      getInitialThemeMode({
        getItem: () => {
          throw new Error('Storage blocked');
        },
      })
    ).toBe('dark');

    // Throwing globalThis.localStorage property getter must not crash startup
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: localStorage disabled');
      },
    });
    try {
      const mode = getInitialThemeMode();
      expect(mode === 'dark' || mode === 'light').toBe(true);
    } finally {
      if (origDesc) {
        Object.defineProperty(globalThis, 'localStorage', origDesc);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    }

    expect(resolveEffectiveTheme('light', 'dark')).toBe('light');
    expect(resolveEffectiveTheme('dark', 'light')).toBe('dark');

    expect(cycleThemeMode('light')).toBe('dark');
    expect(cycleThemeMode('dark')).toBe('light');

    expect(
      resolveSystemTheme({
        matchMedia: (q: string) => ({ matches: q.includes('dark') ? false : true }),
      })
    ).toBe('light');
    expect(
      resolveSystemTheme({
        matchMedia: (q: string) => ({ matches: q.includes('dark') ? true : false }),
      })
    ).toBe('dark');

    const legacyStorage = {
      getItem: (k: string) => (k === 'gemini_proxy_theme' ? 'dark' : null),
    };
    const lightMobileWin = {
      matchMedia: (q: string) => ({ matches: q.includes('dark') ? false : true }),
    };
    expect(getInitialTheme(lightMobileWin, legacyStorage)).toBe('light');
  });

  it('builds theme-aware embedded URLs and postMessage payloads', () => {
    expect(buildEmbeddedThemeUrl('https://gt.example.com', 'dark')).toBe(
      'https://gt.example.com/?theme=dark&colorScheme=dark'
    );
    expect(buildEmbeddedThemeUrl('https://gt.example.com/#/setup?host=1', 'light')).toBe(
      'https://gt.example.com/?theme=light&colorScheme=light#/setup?host=1'
    );
    expect(createEmbeddedThemeMessage('dark')).toEqual({
      type: 'theme-change',
      theme: 'dark',
      colorScheme: 'dark',
      colorMode: 'dark',
      isDark: true,
    });
  });

  it('injects #admin_key in buildEmbeddedThemeUrl only when useGateway is enabled and validates postMessage SSO helpers', () => {
    // 1. Default (useGateway omitted or false) does not inject admin_key
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com', 'dark', undefined, {
        adminKey: 'app-hub',
        useGateway: false,
      })
    ).toBe('https://gt.example.com/?theme=dark&colorScheme=dark');

    // 2. Plain URL with useGateway=true injects #admin_key
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com', 'dark', undefined, {
        adminKey: 'my secret+key',
        useGateway: true,
      })
    ).toBe('https://gt.example.com/?theme=dark&colorScheme=dark#admin_key=my+secret%2Bkey');

    // 3. SPA hash route without query params (#/dashboard)
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com/#/dashboard', 'light', undefined, {
        adminKey: 'app-hub',
        useGateway: true,
      })
    ).toBe('https://gt.example.com/?theme=light&colorScheme=light#/dashboard?admin_key=app-hub');

    // 4. SPA hash route with existing query params (#/setup?host=1)
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com/#/setup?host=1', 'light', undefined, {
        adminKey: 'app-hub',
        useGateway: true,
      })
    ).toBe('https://gt.example.com/?theme=light&colorScheme=light#/setup?host=1&admin_key=app-hub');

    // 5. Target origin resolution
    expect(resolveEmbeddedTargetOrigin('https://gt.example.com/ui/index.html')).toBe(
      'https://gt.example.com'
    );
    expect(resolveEmbeddedTargetOrigin('/local-sub-app', 'https://hub.example.com')).toBe(
      'https://hub.example.com'
    );
    expect(resolveEmbeddedTargetOrigin('')).toBeNull();

    // 6. Auth message creation & request type guard
    expect(createEmbeddedAuthMessage('dark', 'app-hub')).toEqual({
      type: 'app-hub:auth-init',
      adminKey: 'app-hub',
      theme: 'dark',
      colorScheme: 'dark',
      colorMode: 'dark',
      isDark: true,
    });
    expect(isEmbeddedAuthRequest({ type: 'app-hub:auth-request' })).toBe(true);
    expect(isEmbeddedAuthRequest({ type: 'theme-change' })).toBe(false);
    expect(isEmbeddedAuthRequest(null)).toBe(false);
  });

  it('declares color-scheme, theme-color meta tags, and anti-FOUC inline bootstrap script in index.html', () => {
    const htmlContent = fs.readFileSync(path.resolve(__dirname, '../ui/index.html'), 'utf-8');
    expect(htmlContent).toMatch(/<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/i);
    expect(htmlContent).toMatch(/<meta\s+name="theme-color"\s+content="#101216"\s*\/?>/i);
    expect(htmlContent).toContain('app_hub_theme_mode');
    expect(htmlContent).toContain('prefers-color-scheme: dark');
    expect(htmlContent).toContain('meta[name="theme-color"]');
    expect(htmlContent).toContain('#101216');
    expect(htmlContent).toContain('#ffffff');
    expect(htmlContent).not.toContain('transition-colors');
    expect(cssContent).toContain('color-scheme: light dark;');

    // Execute inline anti-FOUC bootstrap script under throwing localStorage in both Light & Dark OS modes
    const scriptMatch = htmlContent.match(/<script>\s*([\s\S]*?)\s*<\/script>/i);
    expect(scriptMatch?.[1]).toBeTruthy();
    const runAntiFouc = (osDark: boolean) => {
      const attrs: Record<string, string> = {};
      const classes = new Set<string>();
      const metaAttrs: Record<string, string> = { content: '#101216' };
      const rootEl = {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            if (force) classes.add(cls);
            else classes.delete(cls);
          },
        },
        setAttribute: (k: string, v: string) => {
          attrs[k] = v;
        },
        style: { colorScheme: '', backgroundColor: '' },
      };
      const ctx = {
        window: {
          matchMedia: (q: string) => ({ matches: q.includes('dark') ? osDark : !osDark }),
        },
        document: {
          documentElement: rootEl,
          querySelector: () => ({
            setAttribute: (k: string, v: string) => {
              metaAttrs[k] = v;
            },
          }),
        },
      };
      Object.defineProperty(ctx, 'localStorage', {
        get() {
          throw new Error('SecurityError: blocked');
        },
      });
      vm.runInNewContext(scriptMatch![1], ctx);
      return { attrs, classes, style: rootEl.style, metaContent: metaAttrs.content };
    };

    const lightResult = runAntiFouc(false);
    expect(lightResult.classes.has('dark')).toBe(false);
    expect(lightResult.attrs['data-theme']).toBe('light');
    expect(lightResult.style.colorScheme).toBe('light');
    expect(lightResult.style.backgroundColor).toBe('#ffffff');
    expect(lightResult.metaContent).toBe('#ffffff');

    const darkResult = runAntiFouc(true);
    expect(darkResult.classes.has('dark')).toBe(true);
    expect(darkResult.attrs['data-theme']).toBe('dark');
    expect(darkResult.style.colorScheme).toBe('dark');
    expect(darkResult.style.backgroundColor).toBe('#101216');
    expect(darkResult.metaContent).toBe('#101216');
  });

  it('synchronizes DOM via useLayoutEffect, supports View Transitions reveal in ThemeContext, and provides 2-state ThemeSwitcher', () => {
    const themeContextCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/theme/ThemeContext.tsx'),
      'utf-8'
    );
    const themeSwitcherCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/ThemeSwitcher.tsx'),
      'utf-8'
    );
    const embeddedViewCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/EmbeddedWebView.tsx'),
      'utf-8'
    );
    const customAppModalCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/CustomWebAppModal.tsx'),
      'utf-8'
    );
    expect(themeContextCode).toContain('meta[name="theme-color"]');
    expect(themeContextCode).toContain('getBrowserChromeColor');
    expect(themeContextCode).toContain('root.style.backgroundColor');
    expect(themeContextCode).toContain('useLayoutEffect');
    expect(themeContextCode).toContain('startViewTransition');
    expect(themeContextCode).not.toMatch(
      /if \(typeof document !== 'undefined'\)\s*\{\s*applyThemeToRootDocument/
    );
    expect(themeSwitcherCode).toContain('data-testid="theme-switcher-trigger"');
    expect(themeSwitcherCode).not.toContain('theme-option-system');
    expect(themeSwitcherCode).not.toContain('Monitor');
    expect(embeddedViewCode).toContain('useTheme');
    expect(embeddedViewCode).toContain('buildEmbeddedThemeUrl');
    expect(embeddedViewCode).toContain('postMessage');
    expect(embeddedViewCode).not.toContain('bg-white');
    expect(embeddedViewCode).toContain('createEmbeddedAuthMessage');
    expect(embeddedViewCode).toContain('isEmbeddedAuthRequest');
    expect(embeddedViewCode).toContain('resolveEmbeddedTargetOrigin');
    expect(customAppModalCode).toContain('useGateway');
    expect(customAppModalCode).toContain('app-sso-toggle');
  });
});
