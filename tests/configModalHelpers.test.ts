import { describe, it, expect } from 'vitest';
import {
  CONFIG_TAB_ORDER,
  DEFAULT_PLAYGROUND_MODELS,
  COMMON_TIMEZONE_OPTIONS,
  resolveConfigTab,
  parseTagItemsInput,
  removeTagItemCaseInsensitive,
} from '../ui/src/utils/configModalHelpers';

describe('configModalHelpers', () => {
  it('exposes the 4 ordered config tabs starting with upstream', () => {
    expect(CONFIG_TAB_ORDER).toEqual(['upstream', 'mappings', 'instructions', 'general']);
  });

  it('normalizes valid tabs, maps legacy security tab to general, and defaults unknown to upstream', () => {
    expect(resolveConfigTab('upstream')).toBe('upstream');
    expect(resolveConfigTab('mappings')).toBe('mappings');
    expect(resolveConfigTab('instructions')).toBe('instructions');
    expect(resolveConfigTab('general')).toBe('general');
    expect(resolveConfigTab('security')).toBe('general');
    expect(resolveConfigTab('')).toBe('upstream');
    expect(resolveConfigTab(null)).toBe('upstream');
    expect(resolveConfigTab('unknown_tab')).toBe('upstream');
  });

  it('parses comma/newline separated tag inputs, trims whitespace, and deduplicates', () => {
    const initial = ['gemini-flash-lite-latest'];
    const updated = parseTagItemsInput(
      initial,
      ' gemini-flash-latest, gemini-pro-latest \n gemini-flash-lite-latest '
    );
    expect(updated).toEqual([
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
      'gemini-pro-latest',
    ]);
    expect(parseTagItemsInput(initial, '   ')).toEqual(initial);
  });

  it('removes tag items case-insensitively and exposes default playground models & timezones', () => {
    expect(removeTagItemCaseInsensitive(['Artifact', 'WebSearch'], 'artifact')).toEqual([
      'WebSearch',
    ]);
    expect(DEFAULT_PLAYGROUND_MODELS.length).toBeGreaterThanOrEqual(3);
    expect(COMMON_TIMEZONE_OPTIONS.some((tz) => tz.value === 'Asia/Shanghai')).toBe(true);
    expect(COMMON_TIMEZONE_OPTIONS.some((tz) => tz.value === 'UTC')).toBe(true);
  });
});
