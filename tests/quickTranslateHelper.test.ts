import { describe, it, expect } from 'vitest';
import {
  detectTranslationDirection,
  resolveEffectiveDirection,
  flipTranslationDirection,
  shouldAutoTranslateClipboard,
  buildQuickTranslateRequest,
  loadQuickTranslatePreferences,
  saveQuickTranslatePreferences,
} from '../ui/src/utils/quickTranslateHelper';

describe('quickTranslateHelper', () => {
  it('detects zh-to-en when Chinese characters are present and to-zh for English/other text', () => {
    expect(detectTranslationDirection('你好，世界')).toBe('zh-to-en');
    expect(
      detectTranslationDirection('在 Cloudflare Workers 中使用 CF_VERSION_METADATA 绑定')
    ).toBe('zh-to-en');
    expect(detectTranslationDirection('Cloudflare Workers execute within V8 isolates.')).toBe(
      'to-zh'
    );
    expect(detectTranslationDirection('Bonjour tout le monde')).toBe('to-zh');
    expect(detectTranslationDirection('   ')).toBe('to-zh');
  });

  it('resolves effective direction based on auto vs explicit mode and flips direction', () => {
    expect(resolveEffectiveDirection('Hello world', 'auto')).toBe('to-zh');
    expect(resolveEffectiveDirection('Hello world', 'zh-to-en')).toBe('zh-to-en');
    expect(resolveEffectiveDirection('你好', 'to-zh')).toBe('to-zh');
    expect(flipTranslationDirection('to-zh')).toBe('zh-to-en');
    expect(flipTranslationDirection('zh-to-en')).toBe('to-zh');
  });

  it('prevents infinite clipboard re-translation loops and duplicate runs', () => {
    // Empty clipboard -> do not auto translate
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: '   ',
        currentSource: '',
        currentTranslation: '',
        lastTranslatedOutput: '',
      })
    ).toBe(false);

    // Fresh clipboard text -> auto translate
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: 'Hello edge gateway',
        currentSource: '',
        currentTranslation: '',
        lastTranslatedOutput: '',
      })
    ).toBe(true);

    // Clipboard equals the just-generated translation (e.g. after auto-copy) -> skip!
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: '你好边缘网关',
        currentSource: 'Hello edge gateway',
        currentTranslation: '你好边缘网关',
        lastTranslatedOutput: '你好边缘网关',
      })
    ).toBe(false);

    // Clipboard equals currentSource and translation already exists -> skip duplicate run
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: 'Hello edge gateway',
        currentSource: 'Hello edge gateway',
        currentTranslation: '你好边缘网关',
        lastTranslatedOutput: '你好边缘网关',
      })
    ).toBe(false);

    // Clipboard equals currentSource but translation is empty (e.g. previous run cleared) -> allow
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: 'Hello edge gateway',
        currentSource: 'Hello edge gateway',
        currentTranslation: '',
        lastTranslatedOutput: '',
      })
    ).toBe(true);
  });

  it('builds low-latency Gemini /v1beta streaming translation request with auth headers', () => {
    const spec = buildQuickTranslateRequest({
      text: 'Deploy globally in milliseconds.',
      model: 'gemini-flash-lite-latest',
      directionMode: 'auto',
      adminKey: 'secret-admin-key',
    });

    expect(spec.effectiveDirection).toBe('to-zh');
    expect(spec.url).toBe('/v1beta/models/gemini-flash-lite-latest:streamGenerateContent?alt=sse');
    expect(spec.method).toBe('POST');
    expect(spec.headers['x-admin-key']).toBe('secret-admin-key');
    expect(spec.headers['x-goog-api-key']).toBe('secret-admin-key');
    expect(spec.body).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'Deploy globally in milliseconds.' }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 4096,
      },
    });
    expect(JSON.stringify(spec.body.systemInstruction)).toContain('Simplified Chinese');
  });

  it('loads and saves user preferences in storage with safe defaults', () => {
    const store: Record<string, string> = {};
    const mockStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    };

    const defaults = loadQuickTranslatePreferences(mockStorage);
    expect(defaults).toEqual({
      model: 'gemini-flash-lite-latest',
      autoCopy: true,
      directionMode: 'auto',
    });

    saveQuickTranslatePreferences(
      {
        model: 'gemini-flash-latest',
        autoCopy: false,
        directionMode: 'zh-to-en',
      },
      mockStorage
    );

    const loaded = loadQuickTranslatePreferences(mockStorage);
    expect(loaded).toEqual({
      model: 'gemini-flash-latest',
      autoCopy: false,
      directionMode: 'zh-to-en',
    });
  });
});
