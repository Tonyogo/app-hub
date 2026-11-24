import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getBrowserChromeColor,
  getBrowserCanvasColor,
  resolveSystemTheme,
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

  it('defines distinct 4-tier Obsidian Precision surface colors for Light and Dark Mode', () => {
    expect(cssContent).toContain('--bg-canvas: #f8fafc');
    expect(cssContent).toContain('--bg-surface: #ffffff');
    expect(cssContent).toContain('--bg-surface-sub: #f4f4f5');
    expect(cssContent).toContain('--bg-input: #ffffff');
    expect(cssContent).toContain('--border-subtle: #e4e4e7');
    expect(cssContent).toContain('--border-input: #d4d4d8');
    expect(cssContent).toContain('--accent-primary: #4f46e5');
    expect(cssContent).toContain('--bg-canvas: #09090b');
    expect(cssContent).toContain('--bg-surface: #111114');
    expect(cssContent).toContain('--bg-surface-sub: #18181b');
    expect(cssContent).toContain('--accent-primary: #6366f1');
    expect(cssContent).toContain('.ui-btn-ghost');
    expect(cssContent).not.toContain('dark:from-indigo-600 dark:to-purple-600');
  });

  it('defines crisp elevation shadow tokens for Light Mode cards and inputs', () => {
    expect(cssContent).toContain('--shadow-card:');
    expect(cssContent).toContain('--shadow-sub:');
    expect(cssContent).toContain('--shadow-input:');
  });

  it('calibrates pastel -300/-400 semantic text utilities to high-contrast -600/-700 shades in :root:not(.dark)', () => {
    expect(cssContent).toContain(':root:not(.dark)');
    expect(cssContent).toContain('.text-indigo-400');
    expect(cssContent).toContain('.text-emerald-400');
    expect(cssContent).toContain('.text-amber-400');
    expect(cssContent).toContain('.text-rose-400');
  });

  it('uses refined slate glass backdrop on modals in Light Mode instead of heavy black/60', () => {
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

    expect(configModal).toContain('md:bg-slate-900/30 md:dark:bg-black/60');
    expect(discoverModal).toContain('bg-slate-900/30 dark:bg-black/60');
    expect(customAppModal).toContain('bg-slate-900/30 dark:bg-black/60');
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

  it('uses crisp Obsidian Precision active nav styling without purple dark gradients and uses zero-specificity :where(:root:not(.dark))', () => {
    const appContent = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appContent).toContain('bg-zinc-100 dark:bg-white/[0.08]');
    expect(appContent).not.toContain('dark:bg-gradient-to-r dark:from-indigo-500/15');
    expect(cssContent).toContain(':where(:root:not(.dark))');
  });

  it('returns exact Obsidian solid surface and canvas hex colors for mobile browser chrome synchronization', () => {
    expect(getBrowserChromeColor('dark')).toBe('#111114');
    expect(getBrowserChromeColor('light')).toBe('#ffffff');
    expect(getBrowserCanvasColor('dark')).toBe('#09090b');
    expect(getBrowserCanvasColor('light')).toBe('#f8fafc');
  });

  it('resolves system theme via matchMedia and ignores legacy 2-state localStorage lock', () => {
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

  it('declares color-scheme and theme-color meta tags in index.html and removes body transition-colors', () => {
    const htmlContent = fs.readFileSync(path.resolve(__dirname, '../ui/index.html'), 'utf-8');
    expect(htmlContent).toMatch(/<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/i);
    expect(htmlContent).toMatch(/<meta\s+name="theme-color"\s+content="#111114"\s*\/?>/i);
    expect(htmlContent).not.toContain('transition-colors');
    expect(cssContent).toContain('color-scheme: light dark;');
  });

  it('synchronizes meta[name="theme-color"] and html/body backgroundColor in ThemeContext and wires EmbeddedWebView', () => {
    const themeContextCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/theme/ThemeContext.tsx'),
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
