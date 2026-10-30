import { describe, it, expect } from 'vitest';
import {
  formatBytes,
  calculatePayloadSize,
  isStreamPayload,
  formatDurationCompact,
  extractShortPathBadge,
  formatLogCardItem,
  resolveResponsePanelMeta,
  nextJsonTreeExpandCommand,
} from '../ui/src/utils/logPayloadHelpers';

describe('logPayloadHelpers - formatDurationCompact & extractShortPathBadge', () => {
  it('formats sub-second and multi-second durations with semantic tones', () => {
    expect(formatDurationCompact(340)).toEqual({ text: '340ms', tone: 'fast' });
    expect(formatDurationCompact(1850)).toEqual({ text: '1.85s', tone: 'medium' });
    expect(formatDurationCompact(6200)).toEqual({ text: '6.20s', tone: 'slow' });
    expect(formatDurationCompact(null)).toEqual({ text: null, tone: 'none' });
  });

  it('extracts concise path badges for Claude and Gemini endpoints', () => {
    expect(extractShortPathBadge('/v1/messages?beta=true')).toEqual({
      label: '/messages',
      tone: 'indigo',
    });
    expect(extractShortPathBadge('/v1/messages/count_tokens')).toEqual({
      label: '/count_tokens',
      tone: 'amber',
    });
    expect(extractShortPathBadge('/v1/models')).toEqual({
      label: '/models',
      tone: 'emerald',
    });
    expect(
      extractShortPathBadge('/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse')
    ).toEqual({
      label: ':streamGenerateContent',
      tone: 'cyan',
    });
    expect(extractShortPathBadge('/v1beta/models/gemini-2.5-pro:generateContent')).toEqual({
      label: ':generateContent',
      tone: 'cyan',
    });
  });
});

describe('logPayloadHelpers - formatLogCardItem', () => {
  it('formats a complete log item with model mapping and combined size', () => {
    const item = formatLogCardItem({
      timestamp: '2026-10-31T08:15:30.000Z',
      hour: '16',
      reqPath: '/v1/messages',
      method: 'POST',
      status: 200,
      isStream: true,
      durationMs: 1250,
      originalModel: 'claude-3-5-sonnet',
      targetModel: 'gemini-2.5-pro',
      serverName: 'HK-Primary',
      filename: 'transaction_1730362530_abc123.json',
      reqSize: 1024,
      resSize: 2048,
    });

    expect(item.statusCode).toBe(200);
    expect(item.statusTone).toBe('2xx');
    expect(item.primaryModel).toBe('gemini-2.5-pro');
    expect(item.isModelMapped).toBe(true);
    expect(item.isStream).toBe(true);
    expect(item.durationText).toBe('1.25s');
    expect(item.durationTone).toBe('medium');
    expect(item.pathLabel).toBe('/messages');
    expect(item.serverName).toBe('HK-Primary');
    expect(item.sizeText).toBe(formatBytes(3072));
    expect(item.shortId).toBe('1730362530_abc123');
  });

  it('gracefully handles missing/null fields without throwing', () => {
    const item = formatLogCardItem({
      hour: '09',
      status: null,
      duration: null,
      reqPath: null,
      model: null,
    });

    expect(item.statusCode).toBeNull();
    expect(item.statusTone).toBe('unknown');
    expect(item.primaryModel).toBe('unknown');
    expect(item.durationText).toBeNull();
    expect(item.formattedTime).toBe('09:00');
    expect(item.sizeText).toBe('0 B');
  });
});

describe('logPayloadHelpers - isStreamPayload & resolveResponsePanelMeta', () => {
  it('detects SSE stream arrays and raw SSE strings', () => {
    expect(isStreamPayload([{ type: 'message_start' }])).toBe(true);
    expect(isStreamPayload([{ candidates: [{}] }])).toBe(true);
    expect(isStreamPayload('data: {"type":"ping"}\n\n')).toBe(true);
    expect(isStreamPayload({ id: 'msg_123', type: 'message' })).toBe(false);
    expect(isStreamPayload(null)).toBe(false);
  });

  it('resolves protocol label and stream state for response panel', () => {
    expect(
      resolveResponsePanelMeta({
        protocol: 'gemini',
        reqPath: '/v1beta/models/gemini-2.5-pro:streamGenerateContent',
        response: [{ candidates: [{}] }],
      })
    ).toEqual({
      protocolLabel: 'Gemini',
      isStream: true,
    });

    expect(
      resolveResponsePanelMeta({
        protocol: 'claude',
        reqPath: '/v1/messages',
        isStream: false,
        response: { id: 'msg_1', content: [] },
      })
    ).toEqual({
      protocolLabel: 'Claude',
      isStream: false,
    });
  });

  it('calculates payload size accurately', () => {
    const info = calculatePayloadSize({
      clientRequest: { a: 1 },
      response: { b: 2 },
    });
    expect(info.totalBytes).toBeGreaterThan(0);
  });
});

describe('logPayloadHelpers - nextJsonTreeExpandCommand', () => {
  it('expands all on first click (version 0 -> 1) and alternates between collapseAll and expandAll thereafter', () => {
    const initial = { action: 'expandAll' as const, version: 0 };
    const first = nextJsonTreeExpandCommand(initial);
    expect(first).toEqual({ action: 'expandAll', version: 1 });

    const second = nextJsonTreeExpandCommand(first);
    expect(second).toEqual({ action: 'collapseAll', version: 2 });

    const third = nextJsonTreeExpandCommand(second);
    expect(third).toEqual({ action: 'expandAll', version: 3 });
  });
});
