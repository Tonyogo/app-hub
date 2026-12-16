import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { zh } from '../ui/src/i18n/locales/zh';
import { en } from '../ui/src/i18n/locales/en';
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

  it('uses Common Model Aliases copy in locales and ConfigModal while preserving playgroundModels wiring', () => {
    expect(zh.config.playgroundModelsTitle).toBe('常用模型别名');
    expect(zh.config.playgroundModelsDesc).toContain('AI 对话工作台');
    expect(zh.config.playgroundModelsDesc).toContain('快捷翻译');
    expect(zh.config.playgroundModelsDesc).toContain('AGY');

    expect(en.config.playgroundModelsTitle).toBe('Common Model Aliases');
    expect(en.config.playgroundModelsDesc).toContain('AI Chat Workbench');
    expect(en.config.playgroundModelsDesc).toContain('Quick Translate');
    expect(en.config.playgroundModelsDesc).toContain('AGY');

    expect(zh.config.geminiModelsThinkingTiersOnlyTitle).toBe(
      'Gemini 模型列表按别名展开 4 档思考等级'
    );
    expect(en.config.geminiModelsThinkingTiersOnlyTitle).toBe(
      'Expand Aliases into 4 Thinking Tiers for Gemini'
    );

    const modalSource = readFileSync(
      resolve(__dirname, '../ui/src/components/ConfigModal.tsx'),
      'utf8'
    );
    expect(modalSource).toContain('data-testid="gemini-models-thinking-tiers-only-toggle"');
    expect(modalSource).toContain("t('config.playgroundModelsTitle', '常用模型别名')");
    expect(modalSource).not.toContain('工作台与快捷翻译预设模型');
  });

  it('exposes stripGeminiLabels toggle copy in zh/en locales and wires it in ConfigModal', () => {
    expect(zh.config.stripGeminiLabelsTitle).toBeTruthy();
    expect(zh.config.stripGeminiLabelsDesc).toContain('labels');
    expect(en.config.stripGeminiLabelsTitle).toBeTruthy();
    expect(en.config.stripGeminiLabelsDesc).toContain('labels');

    const modalSource = readFileSync(
      resolve(__dirname, '../ui/src/components/ConfigModal.tsx'),
      'utf8'
    );
    expect(modalSource).toContain('data-testid="strip-gemini-labels-toggle"');
    expect(modalSource).toContain('stripGeminiLabels');
  });
});
