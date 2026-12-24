import { describe, expect, it, vi } from 'vitest';
import {
  createSseUsageScanner,
  extractTokenUsageFromResponse,
  extractTokenUsageFromSseJsonString,
  normalizeTokenUsage,
  TokenUsageAccumulator,
  toNonNegIntOrNull,
} from '../src/utils/tokenUsageHelper';
import { extractTokenUsageFromResponse as extractUiTokenUsage } from '../ui/src/utils/logPayloadHelpers';

describe('tokenUsageHelper - primitive & normalization helpers', () => {
  it('toNonNegIntOrNull accepts non-negative numbers (truncating decimals) and rejects invalid inputs', () => {
    expect(toNonNegIntOrNull(0)).toBe(0);
    expect(toNonNegIntOrNull(42)).toBe(42);
    expect(toNonNegIntOrNull(12.9)).toBe(12);
    expect(toNonNegIntOrNull(-1)).toBeNull();
    expect(toNonNegIntOrNull(Number.NaN)).toBeNull();
    expect(toNonNegIntOrNull(Number.POSITIVE_INFINITY)).toBeNull();
    expect(toNonNegIntOrNull(Number.NEGATIVE_INFINITY)).toBeNull();
    expect(toNonNegIntOrNull('10')).toBeNull();
    expect(toNonNegIntOrNull(null)).toBeNull();
    expect(toNonNegIntOrNull(undefined)).toBeNull();
  });

  it('normalizeTokenUsage returns null when raw is empty or all fields are invalid/null', () => {
    expect(normalizeTokenUsage(null)).toBeNull();
    expect(normalizeTokenUsage(undefined)).toBeNull();
    expect(normalizeTokenUsage({})).toBeNull();
    expect(
      normalizeTokenUsage({
        inputTokens: -5,
        outputTokens: Number.NaN,
        thoughtsTokens: null,
        cachedTokens: undefined,
        totalTokens: null,
      })
    ).toBeNull();
    expect(normalizeTokenUsage({ inputTokens: 10.7, outputTokens: 0 })).toEqual({
      inputTokens: 10,
      outputTokens: 0,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: null,
    });
  });
});

describe('tokenUsageHelper - extractTokenUsageFromResponse & TokenUsageAccumulator', () => {
  it('extracts Gemini usageMetadata without double-counting cachedContentTokenCount', () => {
    const res = {
      candidates: [{ content: { parts: [{ text: 'Hello' }] } }],
      usageMetadata: {
        promptTokenCount: 1000,
        cachedContentTokenCount: 600,
        candidatesTokenCount: 250,
        thoughtsTokenCount: 120,
        totalTokenCount: 1370,
      },
    };
    expect(extractTokenUsageFromResponse(res)).toEqual({
      inputTokens: 1000,
      outputTokens: 250,
      thoughtsTokens: 120,
      cachedTokens: 600,
      totalTokens: 1370,
    });
  });

  it('computes Gemini totalTokens from input + output + thoughts (excluding cached) when totalTokenCount is missing', () => {
    const res = {
      candidates: [{ content: { parts: [{ text: 'Hi' }] } }],
      usageMetadata: {
        promptTokenCount: 800,
        cachedContentTokenCount: 500,
        candidatesTokenCount: 150,
        thoughtsTokenCount: 50,
      },
    };
    expect(extractTokenUsageFromResponse(res)).toEqual({
      inputTokens: 800,
      outputTokens: 150,
      thoughtsTokens: 50,
      cachedTokens: 500,
      totalTokens: 1000,
    });
  });

  it('extracts Claude non-streaming usage summing input_tokens + cache_read + cache_creation into inputTokens', () => {
    const res = {
      id: 'msg_123',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Done' }],
      usage: {
        input_tokens: 400,
        output_tokens: 150,
        cache_read_input_tokens: 300,
        cache_creation_input_tokens: 100,
      },
    };
    expect(extractTokenUsageFromResponse(res)).toEqual({
      inputTokens: 800,
      outputTokens: 150,
      thoughtsTokens: null,
      cachedTokens: 300,
      totalTokens: 950,
    });
  });

  it('extracts Claude usage when uncached input_tokens is 0 and cache_read/cache_creation are present', () => {
    const res = {
      id: 'msg_cache_only',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Cached' }],
      usage: {
        input_tokens: 0,
        output_tokens: 80,
        cache_read_input_tokens: 50_000,
        cache_creation_input_tokens: 2_000,
      },
    };
    expect(extractTokenUsageFromResponse(res)).toEqual({
      inputTokens: 52_000,
      outputTokens: 80,
      thoughtsTokens: null,
      cachedTokens: 50_000,
      totalTokens: 52_080,
    });
  });

  it('merges Claude SSE message_start and message_delta events without clobbering inputTokens', () => {
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_sse',
          type: 'message',
          role: 'assistant',
          usage: {
            input_tokens: 120,
            output_tokens: 0,
            cache_read_input_tokens: 50,
          },
        },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'Hello' },
      },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn' },
        usage: {
          output_tokens: 45,
        },
      },
    ];
    expect(extractTokenUsageFromResponse(events)).toEqual({
      inputTokens: 170,
      outputTokens: 45,
      thoughtsTokens: null,
      cachedTokens: 50,
      totalTokens: 215,
    });
  });

  it('preserves partial Claude SSE message_start usage on early cancel', () => {
    const acc = new TokenUsageAccumulator();
    acc.pushEvent({
      type: 'message_start',
      message: {
        id: 'msg_early',
        usage: {
          input_tokens: 120,
          output_tokens: 0,
        },
      },
    });
    expect(acc.result()).toEqual({
      inputTokens: 120,
      outputTokens: 0,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 120,
    });
  });

  it('merges Gemini SSE chunks without erasing earlier promptTokenCount when later chunk omits it', () => {
    const events = [
      {
        candidates: [{ content: { parts: [{ text: 'First' }] } }],
        usageMetadata: {
          promptTokenCount: 80,
          candidatesTokenCount: 5,
        },
      },
      {
        candidates: [{ content: { parts: [{ text: 'Second' }] } }],
        usageMetadata: {
          promptTokenCount: undefined,
          candidatesTokenCount: 30,
          thoughtsTokenCount: 10,
          totalTokenCount: 120,
        },
      },
    ];
    expect(extractTokenUsageFromResponse(events)).toEqual({
      inputTokens: 80,
      outputTokens: 30,
      thoughtsTokens: 10,
      cachedTokens: null,
      totalTokens: 120,
    });
  });

  it('extracts bare count_tokens and :countTokens responses including explicit 0', () => {
    expect(extractTokenUsageFromResponse({ input_tokens: 512 })).toEqual({
      inputTokens: 512,
      outputTokens: null,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 512,
    });
    expect(extractTokenUsageFromResponse({ input_tokens: 0 })).toEqual({
      inputTokens: 0,
      outputTokens: null,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 0,
    });
    expect(extractTokenUsageFromResponse({ totalTokens: 640 })).toEqual({
      inputTokens: 640,
      outputTokens: null,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 640,
    });
  });

  it('rejects false positives, errors, GET /models, null, and malformed payloads', () => {
    expect(extractTokenUsageFromResponse({ type: 'message', input_tokens: 10 })).toBeNull();
    expect(extractTokenUsageFromResponse({ candidates: [], totalTokens: 10 })).toBeNull();
    expect(
      extractTokenUsageFromResponse({
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Bad', input_tokens: 5 },
      })
    ).toBeNull();
    expect(
      extractTokenUsageFromResponse({ object: 'list', data: [{ id: 'claude-3-5-sonnet' }] })
    ).toBeNull();
    expect(extractTokenUsageFromResponse(null)).toBeNull();
    expect(extractTokenUsageFromResponse('not valid json or sse')).toBeNull();
  });

  it('extracts from raw SSE text strings including [DONE], comments, and missing trailing newline', () => {
    const rawSse = [
      ': keep-alive comment',
      'event: message_start',
      'data: {"type":"message_start","message":{"usage":{"input_tokens":75,"output_tokens":0}}}',
      '',
      'data: {"type":"content_block_delta","delta":{"text":"Hi"}}',
      'data: [DONE]',
      'data: {"type":"message_delta","usage":{"output_tokens":25}}',
    ].join('\n');

    expect(extractTokenUsageFromResponse(rawSse)).toEqual({
      inputTokens: 75,
      outputTokens: 25,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 100,
    });
  });

  it('extractTokenUsageFromSseJsonString skips JSON.parse when usage hints are absent', () => {
    const parseSpy = vi.spyOn(JSON, 'parse');
    expect(extractTokenUsageFromSseJsonString('[{"type":"ping"},{"text":"hello"}]')).toBeNull();
    expect(parseSpy).not.toHaveBeenCalled();

    const withUsage = JSON.stringify([
      { type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 0 } } },
      { type: 'message_delta', usage: { output_tokens: 8 } },
    ]);
    expect(extractTokenUsageFromSseJsonString(withUsage)).toEqual({
      inputTokens: 12,
      outputTokens: 8,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 20,
    });
    expect(parseSpy).toHaveBeenCalledTimes(1);
    parseSpy.mockRestore();
  });
});

describe('tokenUsageHelper - bounded createSseUsageScanner', () => {
  it('handles mid-line chunk splits and split multi-byte UTF-8 characters before usageMetadata', () => {
    const acc = new TokenUsageAccumulator();
    const scanner = createSseUsageScanner((ev) => acc.pushEvent(ev));
    const encoder = new TextEncoder();

    const fullLine =
      'data: {"candidates":[{"content":{"parts":[{"text":"你好世界"}]}}],"usageMetadata":{"promptTokenCount":15,"candidatesTokenCount":7,"totalTokenCount":22}}\n\n';
    const bytes = encoder.encode(fullLine);

    // Find byte index inside the UTF-8 sequence for "好"
    const nihaoIndex = fullLine.indexOf('你好');
    const prefixBytes = encoder.encode(fullLine.slice(0, nihaoIndex));
    const splitPoint = prefixBytes.length + 4; // splits inside the 2nd CJK char

    scanner.pushChunk(bytes.slice(0, splitPoint));
    scanner.pushChunk(bytes.slice(splitPoint));
    scanner.finish();

    expect(acc.result()).toEqual({
      inputTokens: 15,
      outputTokens: 7,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 22,
    });
  });

  it('skips JSON.parse on non-usage content_block_delta lines', () => {
    const parseSpy = vi.spyOn(JSON, 'parse');
    const acc = new TokenUsageAccumulator();
    const scanner = createSseUsageScanner((ev) => acc.pushEvent(ev));
    const encoder = new TextEncoder();

    scanner.pushChunk(
      encoder.encode(
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"abc"}}\n'
      )
    );
    scanner.pushChunk(
      encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"xyz"}]}}]}\n')
    );
    scanner.pushChunk(encoder.encode('data: [DONE]\n'));
    scanner.finish();

    expect(parseSpy).not.toHaveBeenCalled();
    expect(acc.result()).toBeNull();
    parseSpy.mockRestore();
  });

  it('rescues Gemini usageMetadata from oversized (>64KB) single SSE line via tail-preservation', () => {
    const acc = new TokenUsageAccumulator();
    const scanner = createSseUsageScanner((ev) => acc.pushEvent(ev));
    const encoder = new TextEncoder();

    const oversizedLine =
      'data: {"candidates":[{"content":{"parts":[{"text":"' +
      'A'.repeat(75_000) +
      '"}]}}],"usageMetadata":{"promptTokenCount":90,"candidatesTokenCount":30,"thoughtsTokenCount":10,"totalTokenCount":130}}\n';

    const bytes = encoder.encode(oversizedLine);
    // Feed in 16KB chunks to exercise oversized streaming transitions
    for (let i = 0; i < bytes.length; i += 16_384) {
      scanner.pushChunk(bytes.slice(i, i + 16_384));
    }
    scanner.finish();

    expect(acc.result()).toEqual({
      inputTokens: 90,
      outputTokens: 30,
      thoughtsTokens: 10,
      cachedTokens: null,
      totalTokens: 130,
    });
  });

  it('rescues Claude usage from oversized (>64KB) single SSE line via tail-preservation', () => {
    const acc = new TokenUsageAccumulator();
    const scanner = createSseUsageScanner((ev) => acc.pushEvent(ev));
    const encoder = new TextEncoder();

    const oversizedLine =
      'data: {"type":"message_delta","delta":{"text":"' +
      'B'.repeat(75_000) +
      '"},"usage":{"output_tokens":77}}\n';

    scanner.pushChunk(encoder.encode(oversizedLine));
    scanner.finish();

    expect(acc.result()).toEqual({
      inputTokens: null,
      outputTokens: 77,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 77,
    });
  });

  it('processes final line without trailing newline on finish()', () => {
    const acc = new TokenUsageAccumulator();
    const scanner = createSseUsageScanner((ev) => acc.pushEvent(ev));
    const encoder = new TextEncoder();

    scanner.pushChunk(
      encoder.encode('data: {"usageMetadata":{"promptTokenCount":11,"candidatesTokenCount":9}}')
    );
    scanner.finish();

    expect(acc.result()).toEqual({
      inputTokens: 11,
      outputTokens: 9,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 20,
    });
  });
});

describe('tokenUsageHelper - backend vs UI extractTokenUsageFromResponse parity', () => {
  it('produces identical results across shared Gemini, Claude, countTokens, error, and SSE fixtures', () => {
    const fixtures: unknown[] = [
      {
        candidates: [{ content: { parts: [{ text: 'Hello' }] } }],
        usageMetadata: {
          promptTokenCount: 1000,
          cachedContentTokenCount: 600,
          candidatesTokenCount: 250,
          thoughtsTokenCount: 120,
          totalTokenCount: 1370,
        },
      },
      {
        candidates: [{ content: { parts: [{ text: 'NoTotal' }] } }],
        usageMetadata: {
          promptTokenCount: 800,
          cachedContentTokenCount: 500,
          candidatesTokenCount: 150,
          thoughtsTokenCount: 50,
        },
      },
      {
        id: 'msg_1',
        type: 'message',
        usage: {
          input_tokens: 400,
          output_tokens: 150,
          cache_read_input_tokens: 300,
          cache_creation_input_tokens: 100,
        },
      },
      {
        id: 'msg_cache_only',
        type: 'message',
        usage: {
          input_tokens: 0,
          output_tokens: 80,
          cache_read_input_tokens: 50_000,
          cache_creation_input_tokens: 2_000,
        },
      },
      [
        {
          type: 'message_start',
          message: {
            usage: { input_tokens: 120, output_tokens: 0, cache_read_input_tokens: 50 },
          },
        },
        {
          type: 'message_delta',
          usage: { output_tokens: 45 },
        },
      ],
      [
        { usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 5 } },
        {
          usageMetadata: {
            candidatesTokenCount: 30,
            thoughtsTokenCount: 10,
            totalTokenCount: 120,
          },
        },
      ],
      { input_tokens: 512 },
      { input_tokens: 0 },
      { totalTokens: 640 },
      { type: 'message', input_tokens: 10 },
      { type: 'error', error: { message: 'fail', input_tokens: 5 } },
      null,
      [
        'event: message_start',
        'data: {"type":"message_start","message":{"usage":{"input_tokens":75,"output_tokens":0}}}',
        'data: [DONE]',
        'data: {"type":"message_delta","usage":{"output_tokens":25}}',
      ].join('\n'),
    ];

    for (const fixture of fixtures) {
      expect(extractUiTokenUsage(fixture)).toEqual(extractTokenUsageFromResponse(fixture));
    }
  });
});
