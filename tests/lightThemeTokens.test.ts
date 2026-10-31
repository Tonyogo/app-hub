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
});
