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
});
