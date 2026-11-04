import { describe, it, expect } from 'vitest';
import {
  extractHost,
  getCompactHost,
  resolveServerDisplayName,
  parseServerModelsInput,
  parseServerApiKeysInput,
  clampServerWeight,
  maskServerApiKey,
  appendServerApiKeys,
  removeServerApiKeyAtIndex,
  shouldShowTrafficSplitPreview,
  reindexRecordAfterRemove,
  calculateUpstreamNodeSummary,
} from '../ui/src/utils/upstreamNodeHelpers';

describe('upstreamNodeHelpers', () => {
  it('getCompactHost strips protocol and trailing slashes while keeping non-root path', () => {
    expect(getCompactHost('https://generativelanguage.googleapis.com/')).toBe(
      'generativelanguage.googleapis.com'
    );
    expect(getCompactHost('https://api.example.com/v1/proxy/')).toBe('api.example.com/v1/proxy');
    expect(getCompactHost('')).toBe('');
  });

  it('resolveServerDisplayName prefers custom name, then hostname, then indexed fallback', () => {
    expect(
      resolveServerDisplayName({ name: 'HK-Gateway', url: 'https://hk.example.com' }, 0, '节点')
    ).toBe('HK-Gateway');
    expect(
      resolveServerDisplayName(
        { name: '   ', url: 'https://generativelanguage.googleapis.com' },
        0,
        '节点'
      )
    ).toBe('generativelanguage.googleapis.com');
    expect(resolveServerDisplayName({ name: '', url: '' }, 1, '节点')).toBe('节点 #2');
    expect(resolveServerDisplayName({ name: '', url: '' }, 2)).toBe('Node #3');
  });

  it('calculateUpstreamNodeSummary uses hostname fallback instead of s1 when name is blank', () => {
    const summary = calculateUpstreamNodeSummary([
      { url: 'https://generativelanguage.googleapis.com', weight: 1, enabled: true },
      { name: 'Custom Node', url: 'https://custom.example.com', weight: 2, enabled: true },
    ]);
    expect(summary[0]?.name).toBe('generativelanguage.googleapis.com');
    expect(summary[1]?.name).toBe('Custom Node');
  });

  it('calculateUpstreamNodeSummary normalizes node type to direct by default and preserves proxy', () => {
    const summary = calculateUpstreamNodeSummary([
      { url: 'https://generativelanguage.googleapis.com', weight: 1, enabled: true },
      { url: 'https://proxy.example.com', weight: 1, enabled: true, type: 'proxy' },
    ]);
    expect(summary[0]?.type).toBe('direct');
    expect(summary[1]?.type).toBe('proxy');
  });

  it('parseServerModelsInput splits comma-separated models, trims, and deduplicates', () => {
    expect(parseServerModelsInput(' gemini-2.5-pro , gemini-2.5-flash, gemini-2.5-pro , ')).toEqual(
      ['gemini-2.5-pro', 'gemini-2.5-flash']
    );
    expect(parseServerModelsInput(undefined, ['gemini-pro-latest'])).toEqual(['gemini-pro-latest']);
    expect(parseServerModelsInput('   ')).toEqual([]);
  });

  it('parseServerApiKeysInput splits by newline or comma and deduplicates', () => {
    expect(parseServerApiKeysInput('AIzaKey1\nAIzaKey2, AIzaKey1\n  ')).toEqual([
      'AIzaKey1',
      'AIzaKey2',
    ]);
    expect(parseServerApiKeysInput(undefined, ['AIzaDefault'])).toEqual(['AIzaDefault']);
    expect(parseServerApiKeysInput('')).toEqual([]);
  });

  it('shouldShowTrafficSplitPreview returns true only when at least 2 nodes are enabled', () => {
    expect(shouldShowTrafficSplitPreview([])).toBe(false);
    expect(shouldShowTrafficSplitPreview([{ enabled: true }])).toBe(false);
    expect(shouldShowTrafficSplitPreview([{ enabled: true }, { enabled: false }])).toBe(false);
    expect(shouldShowTrafficSplitPreview([{ enabled: true }, { enabled: true }])).toBe(true);
  });

  it('reindexRecordAfterRemove removes target index and shifts higher indices down by 1', () => {
    const input: Record<number, string> = {
      0: 'first',
      1: 'second',
      2: 'third',
    };
    expect(reindexRecordAfterRemove(input, 1)).toEqual({
      0: 'first',
      1: 'third',
    });
  });

  it('clampServerWeight clamps numeric and string values to integer [1, 1000]', () => {
    expect(clampServerWeight(5)).toBe(5);
    expect(clampServerWeight('42')).toBe(42);
    expect(clampServerWeight(0)).toBe(1);
    expect(clampServerWeight(-10)).toBe(1);
    expect(clampServerWeight(1500)).toBe(1000);
    expect(clampServerWeight('invalid', 3)).toBe(3);
    expect(clampServerWeight('', 1)).toBe(1);
    expect(clampServerWeight(3.8)).toBe(3);
  });

  it('maskServerApiKey masks keys preserving first 6 and last 4 chars, or *** for short keys', () => {
    expect(maskServerApiKey('AIzaSyD-1234567890abcdef8f2a')).toBe('AIzaSy...8f2a');
    expect(maskServerApiKey('  sk-ant03-abcdef1234  ')).toBe('sk-ant...1234');
    expect(maskServerApiKey('shortkey')).toBe('***');
    expect(maskServerApiKey('')).toBe('***');
  });

  it('appendServerApiKeys splits by newline, comma, or whitespace and deduplicates while preserving order', () => {
    const existing = ['AIzaKey1', 'AIzaKey2'];
    const result = appendServerApiKeys(
      existing,
      'AIzaKey2, AIzaKey3\nAIzaKey4   AIzaKey5\tAIzaKey1'
    );
    expect(result).toEqual(['AIzaKey1', 'AIzaKey2', 'AIzaKey3', 'AIzaKey4', 'AIzaKey5']);
    expect(appendServerApiKeys(undefined, '  ')).toEqual([]);
  });

  it('removeServerApiKeyAtIndex removes only the key at the target index', () => {
    const existing = ['AIzaKey1', 'AIzaKey2', 'AIzaKey3'];
    expect(removeServerApiKeyAtIndex(existing, 1)).toEqual(['AIzaKey1', 'AIzaKey3']);
    expect(removeServerApiKeyAtIndex(existing, -1)).toEqual(existing);
    expect(removeServerApiKeyAtIndex(existing, 99)).toEqual(existing);
    expect(removeServerApiKeyAtIndex(undefined, 0)).toEqual([]);
  });
});
