import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Light Mode Linear/Stripe Theme Tokens & CSS Architecture', () => {
  const cssPath = path.resolve(__dirname, '../ui/src/index.css');
  const cssContent = fs.readFileSync(cssPath, 'utf-8');

  it('defines distinct 4-tier surface colors for Light Mode in :root', () => {
    expect(cssContent).toContain('--bg-canvas: #f3f5f9');
    expect(cssContent).toContain('--bg-surface: #ffffff');
    expect(cssContent).toContain('--bg-surface-sub: #f8fafc');
    expect(cssContent).toContain('--bg-input: #ffffff');
    expect(cssContent).toContain('--border-input: #cbd5e1');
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

  it('resets background-color with dark:bg-transparent on dark gradient active nav items and uses zero-specificity :where(:root:not(.dark))', () => {
    const appContent = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appContent).toContain('bg-indigo-50/90 dark:bg-transparent dark:bg-gradient-to-r');
    expect(cssContent).toContain(':where(:root:not(.dark))');
  });
});
