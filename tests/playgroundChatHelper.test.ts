import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  PLAYGROUND_DEFAULT_MODEL,
  PLAYGROUND_DEFAULT_MODELS,
  PLAYGROUND_CUSTOM_MODEL_VALUE,
  PlaygroundChatTurn,
  PlaygroundRunSettings,
  PlaygroundChatSession,
  buildPlaygroundRequest,
  extractSseDataDelta,
  extractNonStreamResult,
  parseStreamingFallbackPayload,
  buildPlaygroundCurlCommand,
  createPlaygroundSession,
  deriveSessionTitleFromTurns,
  isPlaygroundProtocolLocked,
  formatSystemInstructionPreview,
  buildPlaygroundModelSelectOptions,
  upsertPlaygroundSession,
  loadPlaygroundSessionsFromStorage,
  savePlaygroundSessionsToStorage,
  extractLatestThoughtHeading,
  resolvePlaygroundSamplingPreset,
  calculateSessionTotalTokens,
  buildTurnScrollbarItems,
  generatePlaygroundCodeSnippet,
  resolveEffectivePresetModels,
  PLAYGROUND_CONTEXT_WINDOW_REFERENCE,
  calculateTokenUsageRatio,
} from '../ui/src/utils/playgroundChatHelper';
import { en } from '../ui/src/i18n/locales/en';
import { zh } from '../ui/src/i18n/locales/zh';

describe('playgroundChatHelper', () => {
  const sampleTurns: PlaygroundChatTurn[] = [
    { id: '1', role: 'user', content: 'Hello', timestamp: 1 },
    { id: '2', role: 'assistant', content: 'Hi! How can I help?', timestamp: 2 },
    { id: '3', role: 'user', content: 'Explain edge computing.', timestamp: 3 },
  ];

  it('exposes the default Gemini preset models and sets gemini-4-latest as Playground default model', () => {
    expect(PLAYGROUND_DEFAULT_MODEL).toBe('gemini-4-latest');
    expect(PLAYGROUND_DEFAULT_MODELS).toEqual([
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
      'gemini-pro-latest',
      'gemini-4-latest',
    ]);
    expect(createPlaygroundSession().model).toBe('gemini-4-latest');
  });

  it('builds multi-turn Gemini /v1beta request with systemInstruction and thinkingConfig', () => {
    const settings: PlaygroundRunSettings = {
      model: 'gemini-pro-latest',
      temperature: 0.7,
      maxTokens: 4096,
      stream: true,
      thinkingEnabled: true,
      searchEnabled: false,
      systemInstruction: 'Be concise.',
      apiKey: '',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(sampleTurns, settings);
    expect(req.url).toBe('/v1beta/models/gemini-pro-latest:streamGenerateContent?alt=sse');
    expect(req.headers['x-goog-api-key']).toBe('admin-secret');
    expect(req.body.systemInstruction).toEqual({ parts: [{ text: 'Be concise.' }] });
    expect(req.body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Hello' }] },
      { role: 'model', parts: [{ text: 'Hi! How can I help?' }] },
      { role: 'user', parts: [{ text: 'Explain edge computing.' }] },
    ]);
    expect(req.body.generationConfig).toMatchObject({
      temperature: 0.7,
      maxOutputTokens: 4096,
      thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' },
    });
  });

  it('emits 4-tier Gemini 3 thinkingLevel values, migrates legacy sessions, and omits thinkingConfig when disabled', () => {
    const baseSettings: PlaygroundRunSettings = {
      model: 'gemini-4-latest',
      temperature: 1.0,
      maxTokens: 8192,
      stream: true,
      thinkingEnabled: true,
      thinkingLevel: 'low',
      searchEnabled: false,
      systemInstruction: '',
      apiKey: '',
    };

    expect(
      buildPlaygroundRequest(sampleTurns, { ...baseSettings, thinkingLevel: 'low' }).body
        .generationConfig.thinkingConfig
    ).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' });

    expect(
      buildPlaygroundRequest(sampleTurns, { ...baseSettings, thinkingLevel: 'medium' }).body
        .generationConfig.thinkingConfig
    ).toEqual({ includeThoughts: true, thinkingLevel: 'MEDIUM' });

    expect(
      buildPlaygroundRequest(sampleTurns, { ...baseSettings, thinkingLevel: 'high' }).body
        .generationConfig.thinkingConfig
    ).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' });

    expect(
      buildPlaygroundRequest(sampleTurns, { ...baseSettings, thinkingLevel: 'xhigh' }).body
        .generationConfig.thinkingConfig
    ).toEqual({ includeThoughts: true, thinkingLevel: 'XHIGH' });

    expect(
      buildPlaygroundRequest(sampleTurns, {
        ...baseSettings,
        thinkingLevel: 'ultra' as PlaygroundRunSettings['thinkingLevel'],
      }).body.generationConfig.thinkingConfig
    ).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' });

    expect(
      buildPlaygroundRequest(sampleTurns, { ...baseSettings, thinkingEnabled: false }).body
        .generationConfig.thinkingConfig
    ).toBeUndefined();

    const xhighCurl = buildPlaygroundCurlCommand('https://app-hub.example.com', sampleTurns, {
      ...baseSettings,
      thinkingLevel: 'xhigh',
    });
    expect(xhighCurl).toContain('"thinkingLevel": "XHIGH"');
    expect(xhighCurl).not.toContain('thinkingBudget');

    expect(createPlaygroundSession().thinkingLevel).toBe('high');

    const storageMap = new Map<string, string>([
      [
        'app_hub_playground_sessions_v1',
        JSON.stringify([
          { id: 'legacy-no-level', thinkingEnabled: true, updatedAt: 300, turns: [] },
          {
            id: 'corrupt-level',
            thinkingEnabled: true,
            thinkingLevel: 'ultra',
            updatedAt: 200,
            turns: [],
          },
          {
            id: 'valid-xhigh',
            thinkingEnabled: true,
            thinkingLevel: 'xhigh',
            updatedAt: 100,
            turns: [],
          },
        ]),
      ],
    ]);
    const loaded = loadPlaygroundSessionsFromStorage({
      getItem: (k) => storageMap.get(k) ?? null,
    });
    expect(loaded.map((s) => ({ id: s.id, thinkingLevel: s.thinkingLevel }))).toEqual([
      { id: 'legacy-no-level', thinkingLevel: 'high' },
      { id: 'corrupt-level', thinkingLevel: 'high' },
      { id: 'valid-xhigh', thinkingLevel: 'xhigh' },
    ]);
  });

  it('injects tools: [{ googleSearch: {} }] when searchEnabled is true and generates cURL command', () => {
    const settings: PlaygroundRunSettings = {
      model: 'gemini-2.5-pro',
      temperature: 0.7,
      maxTokens: 4096,
      stream: true,
      thinkingEnabled: false,
      searchEnabled: true,
      systemInstruction: '',
      apiKey: 'sk-custom',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(sampleTurns, settings);
    expect(req.url).toBe('/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse');
    expect(req.headers['x-goog-api-key']).toBe('sk-custom');
    expect(req.body.tools).toEqual([{ googleSearch: {} }]);

    const curl = buildPlaygroundCurlCommand('https://app-hub.example.com', sampleTurns, settings);
    expect(curl).toContain(
      'curl -X POST "https://app-hub.example.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse"'
    );
    expect(curl).toContain('googleSearch');
  });

  it('omits tools when searchEnabled is false', () => {
    const settings: PlaygroundRunSettings = {
      model: 'gemini-pro-latest',
      temperature: 0.7,
      maxTokens: 4096,
      stream: false,
      thinkingEnabled: false,
      searchEnabled: false,
      systemInstruction: '',
      apiKey: '',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(sampleTurns, settings);
    expect(req.url).toBe('/v1beta/models/gemini-pro-latest:generateContent');
    expect(req.body.tools).toBeUndefined();
  });

  it('builds multimodal Gemini /v1beta request with inlineData and text attachments', () => {
    const turnsWithMedia: PlaygroundChatTurn[] = [
      {
        id: '1',
        role: 'user',
        content: 'What is this diagram?',
        attachments: [
          {
            id: 'att-1',
            name: 'chart.png',
            size: 1024,
            type: 'image/png',
            category: 'image',
            base64Data:
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          },
          {
            id: 'att-2',
            name: 'main.py',
            size: 32,
            type: 'text/x-python',
            category: 'text',
            textContent: 'print("hello world")',
          },
        ],
        timestamp: 1,
      },
    ];

    const settings: PlaygroundRunSettings = {
      model: 'gemini-pro-latest',
      temperature: 0.7,
      maxTokens: 4096,
      stream: false,
      thinkingEnabled: false,
      searchEnabled: false,
      systemInstruction: '',
      apiKey: '',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(turnsWithMedia, settings);
    expect(req.body.contents[0].parts).toHaveLength(3);
    expect(req.body.contents[0].parts[0]).toEqual({
      inlineData: {
        mimeType: 'image/png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      },
    });
    expect(req.body.contents[0].parts[1].text).toContain('[File: main.py]');
    expect(req.body.contents[0].parts[2]).toEqual({ text: 'What is this diagram?' });
  });

  it('derives title from attachment name when first user turn has only attachments', () => {
    expect(
      deriveSessionTitleFromTurns([
        {
          id: 'u-img',
          role: 'user',
          content: '',
          attachments: [
            {
              id: 'att-1',
              name: 'architecture-diagram.png',
              size: 500,
              type: 'image/png',
              category: 'image',
            },
          ],
          timestamp: 1,
        },
      ])
    ).toBe('[图片] architecture-diagram.p…');

    expect(
      deriveSessionTitleFromTurns([
        {
          id: 'u-doc',
          role: 'user',
          content: '',
          attachments: [
            {
              id: 'att-2',
              name: 'spec.pdf',
              size: 500,
              type: 'application/pdf',
              category: 'document',
            },
          ],
          timestamp: 1,
        },
      ])
    ).toBe('[文档] spec.pdf');
  });

  it('extracts groundingMetadata from Gemini streaming SSE and non-streaming responses', () => {
    const sseChunk = JSON.stringify({
      candidates: [
        {
          content: { parts: [{ text: 'Here is the latest news.' }] },
          groundingMetadata: {
            webSearchQueries: ['latest tech news 2026'],
            groundingChunks: [
              { web: { title: 'TechCrunch News', uri: 'https://techcrunch.com/article' } },
            ],
          },
        },
      ],
    });

    const sseResult = extractSseDataDelta(sseChunk);
    expect(sseResult.textDelta).toBe('Here is the latest news.');
    expect(sseResult.groundingMetadata?.webSearchQueries).toEqual(['latest tech news 2026']);
    expect(sseResult.groundingMetadata?.groundingChunks?.[0]?.web?.title).toBe('TechCrunch News');

    const sseThinkingChunk = JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ text: 'Analyzing the problem...', thought: true }, { text: 'Direct answer' }],
          },
        },
      ],
    });
    const sseThinkingResult = extractSseDataDelta(sseThinkingChunk);
    expect(sseThinkingResult.thinkingDelta).toBe('Analyzing the problem...');
    expect(sseThinkingResult.textDelta).toBe('Direct answer');

    const nonStreamResult = extractNonStreamResult({
      candidates: [
        {
          content: { parts: [{ text: 'Full article text' }] },
          groundingMetadata: {
            webSearchQueries: ['gemini updates'],
          },
        },
      ],
    });
    expect(nonStreamResult.text).toBe('Full article text');
    expect(nonStreamResult.groundingMetadata?.webSearchQueries).toEqual(['gemini updates']);

    const nonStreamThinkingResult = extractNonStreamResult({
      candidates: [
        {
          content: {
            parts: [
              { text: 'Step by step reasoning.', thought: true },
              { text: 'Final response.' },
            ],
          },
        },
      ],
    });
    expect(nonStreamThinkingResult.thinking).toBe('Step by step reasoning.');
    expect(nonStreamThinkingResult.text).toBe('Final response.');

    const nonStreamStringThoughtResult = extractNonStreamResult({
      candidates: [
        {
          content: {
            parts: [{ thought: 'String thought format.' }, { text: 'Output text.' }],
          },
        },
      ],
    });
    expect(nonStreamStringThoughtResult.thinking).toBe('String thought format.');
    expect(nonStreamStringThoughtResult.text).toBe('Output text.');
  });

  it('isPlaygroundProtocolLocked always returns false as protocol is unified', () => {
    expect(isPlaygroundProtocolLocked([], false)).toBe(false);
    expect(isPlaygroundProtocolLocked([], true)).toBe(false);
    expect(isPlaygroundProtocolLocked(sampleTurns, false)).toBe(false);
    expect(isPlaygroundProtocolLocked(sampleTurns, true)).toBe(false);
  });

  it('formats single-line preview for System Instructions bar and truncates long instructions', () => {
    expect(formatSystemInstructionPreview('   \n  ')).toBe('');
    expect(formatSystemInstructionPreview('You are a helpful\n  coding assistant.')).toBe(
      'You are a helpful coding assistant.'
    );
    const longText =
      'You are a senior distributed systems architect specializing in Cloudflare Workers edge gateways.';
    const preview = formatSystemInstructionPreview(longText, 32);
    expect(preview).toBe('You are a senior distributed sy…');
    expect(preview.length).toBe(32);
  });

  it('derives concise session title from first user turn and falls back when empty', () => {
    expect(deriveSessionTitleFromTurns([], '新对话')).toBe('新对话');
    expect(
      deriveSessionTitleFromTurns([
        {
          id: 'u1',
          role: 'user',
          content: '   用 TypeScript 实现一个支持重试与指数退避的 fetchWithRetry 包装器函数   ',
          timestamp: 100,
        },
      ])
    ).toBe('用 TypeScript 实现一个支持重试与指数退避的…');
  });

  it('builds CustomSelect options for preset models plus custom model option', () => {
    const opts = buildPlaygroundModelSelectOptions(PLAYGROUND_DEFAULT_MODELS, '自定义模型...');
    expect(opts).toHaveLength(5);
    expect(opts[0]).toEqual({
      value: 'gemini-flash-lite-latest',
      label: 'gemini-flash-lite-latest',
    });
    expect(opts[3]).toEqual({
      value: 'gemini-4-latest',
      label: 'gemini-4-latest',
    });
    expect(opts[4]).toEqual({
      value: PLAYGROUND_CUSTOM_MODEL_VALUE,
      label: '自定义模型...',
    });
  });

  it('upserts, sorts by updatedAt desc, caps at maxSessions, and round-trips through storage without credentials', () => {
    const store: Record<string, string> = {};
    const mockStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    };

    const s1 = createPlaygroundSession({
      id: 'sess-1',
      title: 'First Chat',
      updatedAt: 1000,
      searchEnabled: true,
      turns: [{ id: 't1', role: 'user', content: 'Hi', timestamp: 1000 }],
    });
    const s2 = createPlaygroundSession({
      id: 'sess-2',
      title: 'Second Chat',
      updatedAt: 2000,
      searchEnabled: false,
      turns: [{ id: 't2', role: 'user', content: 'Hello', timestamp: 2000 }],
    });

    const list = upsertPlaygroundSession([s1], s2, 50);
    expect(list.map((s) => s.id)).toEqual(['sess-2', 'sess-1']);

    savePlaygroundSessionsToStorage(list, mockStorage);
    const rawSaved = Object.values(store)[0] || '';
    expect(rawSaved).not.toContain('apiKey');
    expect(rawSaved).not.toContain('adminKey');

    const loaded = loadPlaygroundSessionsFromStorage(mockStorage);
    expect(loaded).toHaveLength(2);
    expect(loaded[0]?.id).toBe('sess-2');
    expect(loaded[0]?.protocol).toBe('gemini');
    expect(loaded[0]?.searchEnabled).toBe(false);
    expect(loaded[1]?.searchEnabled).toBe(true);

    // Legacy session protocol normalization to gemini
    const legacyStorage = {
      getItem: () =>
        JSON.stringify([
          {
            id: 'legacy-claude',
            title: 'Legacy',
            protocol: 'claude',
            searchEnabled: false,
            turns: [],
          },
        ]),
      setItem: () => {},
    };
    const legacyLoaded = loadPlaygroundSessionsFromStorage(legacyStorage);
    expect(legacyLoaded[0]?.protocol).toBe('gemini');
    expect(legacyLoaded[0]?.model).toBe('gemini-4-latest');
  });

  it('strips redundant base64Data on QuotaExceededError during savePlaygroundSessionsToStorage', () => {
    let callCount = 0;
    let savedValue = '';
    const mockStorage = {
      getItem: () => null,
      setItem: (_k: string, v: string) => {
        callCount++;
        if (callCount === 1) {
          throw new Error('QuotaExceededError');
        }
        savedValue = v;
      },
    };

    const sessionWithMedia = createPlaygroundSession({
      id: 'sess-media',
      turns: [
        {
          id: 't-1',
          role: 'user',
          content: 'Here is an image',
          timestamp: 1,
          attachments: [
            {
              id: 'a1',
              name: 'huge.png',
              size: 2048,
              type: 'image/png',
              category: 'image',
              dataUrl: 'data:image/png;base64,xxxxxx',
              base64Data: 'xxxxxx',
            },
          ],
        },
      ],
    });

    savePlaygroundSessionsToStorage([sessionWithMedia], mockStorage);
    expect(callCount).toBeGreaterThan(1);
    expect(savedValue).not.toContain('data:image/png;base64,xxxxxx');
  });

  it('extracts the latest bold heading from thinking markdown for ThoughtChunk collapsed footer', () => {
    expect(extractLatestThoughtHeading('')).toBe('');
    expect(extractLatestThoughtHeading('Plain thought without bold lines')).toBe('');
    const multiStageThought = [
      '**Analyzing Request**',
      'The user wants an edge gateway.',
      '  **Designing Architecture**  ',
      'We will use Cloudflare Workers and Hono.',
    ].join('\n');
    expect(extractLatestThoughtHeading(multiStageThought)).toBe('Designing Architecture');
  });

  it('resolves sampling presets and calculates session total tokens and turn scrollbar items', () => {
    expect(resolvePlaygroundSamplingPreset(0.1)).toBe('code');
    expect(resolvePlaygroundSamplingPreset(1.0)).toBe('balanced');
    expect(resolvePlaygroundSamplingPreset(1.1)).toBe('creative');
    expect(resolvePlaygroundSamplingPreset(0.7)).toBe('custom');

    expect(calculateSessionTotalTokens([])).toBeNull();
    expect(
      calculateSessionTotalTokens([
        { id: 'u1', role: 'user', content: 'Hi', timestamp: 1 },
        {
          id: 'a1',
          role: 'assistant',
          content: 'Hello',
          inputTokens: 120,
          outputTokens: 80,
          timestamp: 2,
        },
      ])
    ).toBe(200);

    const items = buildTurnScrollbarItems(
      [
        {
          id: 'u1',
          role: 'user',
          content:
            'This is a very long first user prompt that exceeds thirty-nine characters easily',
          timestamp: 1,
        },
        { id: 'u2', role: 'user', content: 'Consecutive user turn grouped', timestamp: 2 },
        { id: 'a1', role: 'assistant', content: 'Model reply', timestamp: 3 },
        { id: 'u3', role: 'user', content: 'Short second prompt', timestamp: 4 },
      ],
      'User turn'
    );
    expect(items).toEqual([
      {
        id: 'u1',
        turnIndex: 0,
        label: 'This is a very long first user prompt t...',
      },
      {
        id: 'u3',
        turnIndex: 3,
        label: 'Short second prompt',
      },
    ]);
  });

  it('generates cURL, JavaScript fetch, and Python code snippets with draft fallback', () => {
    const settings: PlaygroundRunSettings = {
      model: 'gemini-2.5-pro',
      temperature: 1.0,
      maxTokens: 8192,
      stream: false,
      thinkingEnabled: true,
      searchEnabled: true,
      systemInstruction: 'Be helpful.',
      apiKey: 'AIzaTest',
    };

    const curlRes = generatePlaygroundCodeSnippet(
      'curl',
      'https://gw.example.com',
      [],
      settings,
      ''
    );
    expect(curlRes.filename).toBe('request.sh');
    expect(curlRes.code).toContain('INSERT_INPUT_HERE');
    expect(curlRes.code).toContain('curl -X POST');

    const jsRes = generatePlaygroundCodeSnippet(
      'javascript',
      'https://gw.example.com',
      [],
      settings,
      'Hello from draft'
    );
    expect(jsRes.filename).toBe('request.js');
    expect(jsRes.code).toContain('fetch(');
    expect(jsRes.code).toContain('Hello from draft');

    const pyRes = generatePlaygroundCodeSnippet(
      'python',
      'https://gw.example.com',
      [],
      settings,
      'Hello from draft'
    );
    expect(pyRes.filename).toBe('request.py');
    expect(pyRes.code).toContain('import urllib.request');
    expect(pyRes.code).toContain('Hello from draft');
  });

  it('extracts multi-format SSE deltas, inline errors, finishReasons, and multi-line JSON array fallback', () => {
    // 1. Array-wrapped SSE chunk
    const arrayChunk = JSON.stringify([
      {
        candidates: [
          {
            content: {
              parts: [{ text: 'Thought 1', thought: true }, { text: 'Answer 1' }],
            },
          },
        ],
      },
    ]);
    expect(extractSseDataDelta(arrayChunk)).toMatchObject({
      thinkingDelta: 'Thought 1',
      textDelta: 'Answer 1',
    });

    // 2. Claude SSE content_block_delta & OpenAI delta fallback
    expect(
      extractSseDataDelta(
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude chunk"}}'
      )
    ).toMatchObject({ textDelta: 'Claude chunk' });

    expect(
      extractSseDataDelta(
        'data: {"choices":[{"delta":{"reasoning_content":"OpenAI thought","content":"OpenAI text"}}]}'
      )
    ).toMatchObject({
      thinkingDelta: 'OpenAI thought',
      textDelta: 'OpenAI text',
    });

    // 3. Inline error event in SSE stream
    const errDelta = extractSseDataDelta(
      'data: {"error":{"code":429,"message":"Resource has been exhausted","status":"RESOURCE_EXHAUSTED"}}'
    );
    expect(errDelta.errorMessage).toContain('Resource has been exhausted');

    // 4. Finish reason / blockReason extraction
    const blockedDelta = extractSseDataDelta(
      'data: {"promptFeedback":{"blockReason":"SAFETY"},"candidates":[{"finishReason":"SAFETY"}]}'
    );
    expect(blockedDelta.finishReason).toBe('SAFETY');

    // 5. Multi-line JSON array / object fallback when upstream ignores ?alt=sse
    const multiLineJsonArray = JSON.stringify(
      [
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'Reasoning part...', thought: true }],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 15 },
        },
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'Hello ' }, { text: 'world!' }],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 8, thoughtsTokenCount: 12 },
        },
      ],
      null,
      2
    );

    const fallback = parseStreamingFallbackPayload(multiLineJsonArray);
    expect(fallback).not.toBeNull();
    expect(fallback?.thinking).toBe('Reasoning part...');
    expect(fallback?.text).toBe('Hello world!');
    expect(fallback?.inputTokens).toBe(15);
    expect(fallback?.outputTokens).toBe(20);
  });

  it('prevents MarkdownContent DOM remount flickering and PlaygroundView double-render during streaming', () => {
    const markdownCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/chat/MarkdownContent.tsx'),
      'utf-8'
    );
    expect(markdownCode).toContain('const REMARK_PLUGINS');
    expect(markdownCode).toContain('const MARKDOWN_COMPONENTS');
    expect(markdownCode).toContain('React.memo');

    const playgroundCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx'),
      'utf-8'
    );
    expect(playgroundCode).toContain('if (isStreaming) return;');
    expect(playgroundCode).toContain('parseStreamingFallbackPayload');
  });

  it('resolves runtime preset models with trimming/deduplication and fallback to PLAYGROUND_DEFAULT_MODELS', () => {
    expect(resolveEffectivePresetModels(undefined)).toEqual([...PLAYGROUND_DEFAULT_MODELS]);
    expect(resolveEffectivePresetModels([])).toEqual([...PLAYGROUND_DEFAULT_MODELS]);
    expect(resolveEffectivePresetModels(['  ', ''])).toEqual([...PLAYGROUND_DEFAULT_MODELS]);
    expect(
      resolveEffectivePresetModels([' gemini-2.5-pro ', 'gemini-flash-latest', 'gemini-2.5-pro'])
    ).toEqual(['gemini-2.5-pro', 'gemini-flash-latest']);
  });

  it('wires runtime playgroundModels from App.tsx to PlaygroundView, HeaderQuickTranslate, and AgentGroupChatView', () => {
    const appCode = fs.readFileSync(path.resolve(__dirname, '../ui/src/App.tsx'), 'utf-8');
    expect(appCode).toContain('playgroundModels');
    expect(appCode).toContain('cfg.playgroundModels');
    expect(appCode).toMatch(/<HeaderQuickTranslate[^>]*presetModels=\{playgroundModels\}/);
    expect(appCode).toMatch(/<DiscoverWorkspaceStage[\s\S]*?presetModels=\{playgroundModels\}/);

    const stageCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/DiscoverWorkspaceStage.tsx'),
      'utf-8'
    );
    expect(stageCode).toMatch(/<PlaygroundView[\s\S]*?presetModels=\{presetModels\}/);
    expect(stageCode).toMatch(/<AgentGroupChatView[\s\S]*?presetModels=\{presetModels\}/);

    const playgroundCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx'),
      'utf-8'
    );
    expect(playgroundCode).toContain('presetModels');
    expect(playgroundCode).toContain('resolveEffectivePresetModels(presetModels)');
    expect(playgroundCode).not.toMatch(
      /buildPlaygroundModelSelectOptions\(\s*PLAYGROUND_DEFAULT_MODELS/
    );

    const translateCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/HeaderQuickTranslate.tsx'),
      'utf-8'
    );
    expect(translateCode).toContain('presetModels');
    expect(translateCode).toContain('resolveEffectivePresetModels(presetModels)');
    expect(translateCode).not.toMatch(
      /buildQuickTranslateModelOptions\(\s*PLAYGROUND_DEFAULT_MODELS/
    );

    const groupChatCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
      'utf-8'
    );
    expect(groupChatCode).toContain('presetModels');
    expect(groupChatCode).toContain('resolveEffectivePresetModels(presetModels)');
  });

  it('calculates clamped token usage ratios for the Run Settings context meter', () => {
    expect(PLAYGROUND_CONTEXT_WINDOW_REFERENCE).toBe(1_048_576);
    expect(calculateTokenUsageRatio(null)).toBe(0);
    expect(calculateTokenUsageRatio(undefined)).toBe(0);
    expect(calculateTokenUsageRatio(0)).toBe(0);
    expect(calculateTokenUsageRatio(-50)).toBe(0);
    expect(calculateTokenUsageRatio(Number.NaN)).toBe(0);
    expect(calculateTokenUsageRatio(Number.POSITIVE_INFINITY)).toBe(0);
    expect(calculateTokenUsageRatio(1000, 0)).toBe(0);
    expect(calculateTokenUsageRatio(524_288)).toBe(50);
    expect(calculateTokenUsageRatio(2_500_000)).toBe(100);
    expect(calculateTokenUsageRatio(250, 1000)).toBe(25);
  });

  it('defines matching AI Studio redesign i18n keys in en and zh playground locales', () => {
    for (const key of ['systemChip', 'tokenCount', 'thoughtsLabel'] as const) {
      expect(typeof en.playground[key]).toBe('string');
      expect(en.playground[key].length).toBeGreaterThan(0);
      expect(typeof zh.playground[key]).toBe('string');
      expect(zh.playground[key].length).toBeGreaterThan(0);
    }
  });
});
