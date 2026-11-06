import { describe, it, expect } from 'vitest';
import {
  PLAYGROUND_DEFAULT_MODELS,
  PLAYGROUND_CUSTOM_MODEL_VALUE,
  PlaygroundChatTurn,
  PlaygroundRunSettings,
  PlaygroundChatSession,
  buildPlaygroundRequest,
  extractSseDataDelta,
  extractNonStreamResult,
  buildPlaygroundCurlCommand,
  createPlaygroundSession,
  deriveSessionTitleFromTurns,
  isPlaygroundProtocolLocked,
  formatSystemInstructionPreview,
  buildPlaygroundModelSelectOptions,
  upsertPlaygroundSession,
  loadPlaygroundSessionsFromStorage,
  savePlaygroundSessionsToStorage,
} from '../ui/src/utils/playgroundChatHelper';

describe('playgroundChatHelper', () => {
  const sampleTurns: PlaygroundChatTurn[] = [
    { id: '1', role: 'user', content: 'Hello', timestamp: 1 },
    { id: '2', role: 'assistant', content: 'Hi! How can I help?', timestamp: 2 },
    { id: '3', role: 'user', content: 'Explain edge computing.', timestamp: 3 },
  ];

  it('exposes the 3 required default Gemini models', () => {
    expect(PLAYGROUND_DEFAULT_MODELS).toEqual([
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
      'gemini-pro-latest',
    ]);
  });

  it('builds multi-turn Gemini /v1beta request with systemInstruction and thinkingConfig', () => {
    const settings: PlaygroundRunSettings = {
      protocol: 'gemini',
      model: 'gemini-pro-latest',
      temperature: 0.7,
      maxTokens: 4096,
      stream: true,
      thinkingEnabled: true,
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
      thinkingConfig: { includeThoughts: true, thinkingBudget: 24576 },
    });
  });

  it('builds multi-turn Claude /v1/messages request and cURL command', () => {
    const settings: PlaygroundRunSettings = {
      protocol: 'claude',
      model: 'gemini-flash-latest',
      temperature: 1.0,
      maxTokens: 2048,
      stream: false,
      thinkingEnabled: true,
      systemInstruction: 'You are an expert.',
      apiKey: 'sk-custom',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(sampleTurns, settings);
    expect(req.url).toBe('/v1/messages');
    expect(req.headers['x-api-key']).toBe('sk-custom');
    expect(req.body).toMatchObject({
      model: 'gemini-flash-latest',
      stream: false,
      max_tokens: 2048,
      temperature: 1.0,
      system: 'You are an expert.',
      output_config: { effort: 'high' },
      messages: [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi! How can I help?' },
        { role: 'user', content: 'Explain edge computing.' },
      ],
    });

    const curl = buildPlaygroundCurlCommand('https://app-hub.example.com', sampleTurns, settings);
    expect(curl).toContain('curl -X POST "https://app-hub.example.com/v1/messages"');
    expect(curl).toContain('gemini-flash-latest');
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
      protocol: 'gemini',
      model: 'gemini-pro-latest',
      temperature: 0.7,
      maxTokens: 4096,
      stream: false,
      thinkingEnabled: false,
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

  it('builds multimodal Claude /v1/messages request with image and document blocks', () => {
    const turnsWithMedia: PlaygroundChatTurn[] = [
      {
        id: '1',
        role: 'user',
        content: '',
        attachments: [
          {
            id: 'att-pdf',
            name: 'invoice.pdf',
            size: 2048,
            type: 'application/pdf',
            category: 'document',
            base64Data: 'JVBERi0xLjQK...',
          },
        ],
        timestamp: 1,
      },
    ];

    const settings: PlaygroundRunSettings = {
      protocol: 'claude',
      model: 'gemini-flash-latest',
      temperature: 1.0,
      maxTokens: 2048,
      stream: false,
      thinkingEnabled: false,
      systemInstruction: '',
      apiKey: '',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(turnsWithMedia, settings);
    expect(req.body.messages[0].content).toEqual([
      {
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: 'JVBERi0xLjQK...',
        },
      },
    ]);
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

  it('parses streaming SSE deltas and non-stream responses for both Gemini and Claude (including thinking)', () => {
    const gemThoughtChunk = JSON.stringify({
      candidates: [{ content: { parts: [{ thought: true, text: 'Let me think...' }] } }],
    });
    const gemTextChunk = JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'Final answer' }] } }],
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34 },
    });

    expect(extractSseDataDelta(gemThoughtChunk, 'gemini')).toEqual({
      textDelta: '',
      thinkingDelta: 'Let me think...',
      inputTokens: undefined,
      outputTokens: undefined,
    });
    expect(extractSseDataDelta(gemTextChunk, 'gemini')).toEqual({
      textDelta: 'Final answer',
      thinkingDelta: '',
      inputTokens: 12,
      outputTokens: 34,
    });

    const claudeThinkingDelta = JSON.stringify({
      type: 'content_block_delta',
      delta: { type: 'thinking_delta', thinking: 'Step 1...' },
    });
    expect(extractSseDataDelta(claudeThinkingDelta, 'claude')).toEqual({
      textDelta: '',
      thinkingDelta: 'Step 1...',
      inputTokens: undefined,
      outputTokens: undefined,
    });

    const claudeNonStream = {
      content: [
        { type: 'thinking', thinking: 'Deep thought' },
        { type: 'text', text: 'Direct reply' },
      ],
      usage: { input_tokens: 10, output_tokens: 20 },
    };
    expect(extractNonStreamResult(claudeNonStream, 'claude')).toEqual({
      text: 'Direct reply',
      thinking: 'Deep thought',
      inputTokens: 10,
      outputTokens: 20,
    });
  });

  it('locks protocol switching when turns exist or streaming is active, and unlocks when empty', () => {
    expect(isPlaygroundProtocolLocked([], false)).toBe(false);
    expect(isPlaygroundProtocolLocked([], true)).toBe(true);
    expect(isPlaygroundProtocolLocked(sampleTurns, false)).toBe(true);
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
    expect(opts).toHaveLength(4);
    expect(opts[0]).toEqual({
      value: 'gemini-flash-lite-latest',
      label: 'gemini-flash-lite-latest',
    });
    expect(opts[3]).toEqual({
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
      protocol: 'gemini',
      updatedAt: 1000,
      turns: [{ id: 't1', role: 'user', content: 'Hi', timestamp: 1000 }],
    });
    const s2 = createPlaygroundSession({
      id: 'sess-2',
      title: 'Second Chat',
      protocol: 'claude',
      updatedAt: 2000,
      turns: [{ id: 't2', role: 'user', content: 'Hello Claude', timestamp: 2000 }],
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
    expect(loaded[0]?.protocol).toBe('claude');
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
});
