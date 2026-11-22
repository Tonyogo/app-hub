import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectTargetEffortSuffix,
  toggleTargetEffortSuffix,
  parseMappingsObjectToEntries,
  serializeEntriesToMappingsObject,
} from '../ui/src/utils/mappingHelpers';

describe('mappingHelpers', () => {
  it('detectTargetEffortSuffix identifies uniform low/medium/high suffixes across single and multi-target strings', () => {
    expect(detectTargetEffortSuffix('gemini-2.5-pro-low')).toBe('low');
    expect(detectTargetEffortSuffix('gemini-2.5-pro-medium')).toBe('medium');
    expect(detectTargetEffortSuffix('gemini-2.5-pro-HIGH')).toBe('high');
    expect(detectTargetEffortSuffix('gemini-2.5-pro-xhigh')).toBe('xhigh');
    expect(detectTargetEffortSuffix('gemini-2.5-pro-XHIGH')).toBe('xhigh');
    expect(detectTargetEffortSuffix('gemini-2.5-pro')).toBeNull();
    expect(detectTargetEffortSuffix('')).toBeNull();
    expect(detectTargetEffortSuffix('-high')).toBeNull();
    expect(detectTargetEffortSuffix('-xhigh')).toBeNull();
    expect(detectTargetEffortSuffix('model-a-low, model-b-low')).toBe('low');
    expect(detectTargetEffortSuffix('model-a-xhigh, model-b-xhigh')).toBe('xhigh');
    expect(detectTargetEffortSuffix('model-a-low, model-b-high')).toBeNull();
    expect(detectTargetEffortSuffix('model-a-high, model-b-xhigh')).toBeNull();
  });

  it('toggleTargetEffortSuffix switches suffixes or strips when clicking active level on single and multi-target strings', () => {
    // Add suffix to plain model
    expect(toggleTargetEffortSuffix('gemini-2.5-pro', 'low')).toBe('gemini-2.5-pro-low');
    // Switch from -low to -medium
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-low', 'medium')).toBe('gemini-2.5-pro-medium');
    // Switch from -medium to -high
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-medium', 'high')).toBe('gemini-2.5-pro-high');
    // Toggle off when clicking active level
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-high', 'high')).toBe('gemini-2.5-pro');

    // xhigh tests
    expect(toggleTargetEffortSuffix('gemini-2.5-pro', 'xhigh')).toBe('gemini-2.5-pro-xhigh');
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-high', 'xhigh')).toBe('gemini-2.5-pro-xhigh');
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-xhigh', 'xhigh')).toBe('gemini-2.5-pro');
    expect(toggleTargetEffortSuffix('gemini-2.5-pro-xhigh', 'low')).toBe('gemini-2.5-pro-low');

    // Multi-target batch switch and toggle off
    expect(toggleTargetEffortSuffix('model-a-high, model-b', 'low')).toBe(
      'model-a-low, model-b-low'
    );
    expect(toggleTargetEffortSuffix('model-a-low, model-b-low', 'low')).toBe('model-a, model-b');
    expect(toggleTargetEffortSuffix('   ', 'high')).toBe('');
  });

  it('serializeEntriesToMappingsObject outputs clean string or string[] values without strategy', () => {
    const entries = parseMappingsObjectToEntries({
      'gemini-pro-latest': { target: 'gemini-3.8-flash-high', strategy: 'least-used' },
      'claude-sonnet': { targets: ['model-a-low', 'model-b-low'], strategy: 'weighted' },
    });
    const serialized = serializeEntriesToMappingsObject(entries);
    expect(serialized).toEqual({
      'gemini-pro-latest': 'gemini-3.8-flash-high',
      'claude-sonnet': ['model-a-low', 'model-b-low'],
    });
  });

  it('EffortSelector, ConfigModal, App, and locales support 3 global effort levels while preserving xhigh in thinking levels', () => {
    const effortSelectorCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/EffortSelector.tsx'),
      'utf-8'
    );
    expect(effortSelectorCode).not.toContain("'xhigh'");
    expect(effortSelectorCode).toContain("['low', 'medium', 'high']");

    const configModalCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx'),
      'utf-8'
    );
    expect(configModalCode).toContain("['low', 'medium', 'high']");
    expect(configModalCode).toContain("(['low', 'medium', 'high', 'xhigh'] as const)");
    expect(configModalCode).toContain('config.effortXhighTooltip');
    expect(configModalCode).toContain("'XH'");

    const appCode = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appCode).toContain("['low', 'medium', 'high']");
    expect(appCode).not.toContain("['low', 'medium', 'high', 'xhigh']");

    const zhCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts'),
      'utf-8'
    );
    const enCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/i18n/locales/en.ts'),
      'utf-8'
    );
    expect(zhCode).toContain('effortXhighTooltip:');
    expect(zhCode).not.toContain("xhigh: 'XHigh'");
    expect(enCode).toContain('effortXhighTooltip:');
    expect(enCode).not.toContain("xhigh: 'XHigh'");
  });
});
