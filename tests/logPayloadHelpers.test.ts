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
  buildLogDateOptions,
  buildCompactLogDateOptions,
  buildLogHourOptions,
  buildLogStatusOptions,
  resolveConversationMessageRole,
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

describe('logPayloadHelpers - buildLogDateOptions & buildLogHourOptions', () => {
  const sampleTree = {
    '2026-10-30': { '09': 5, '14': 12 },
    '2026-10-31': { '08': 10, '16': 25, '11': 4 },
  };

  it('builds sorted date options with summed daily log count badges', () => {
    const dateOptions = buildLogDateOptions(sampleTree);
    expect(dateOptions).toEqual([
      { value: '2026-10-31', label: '2026-10-31', badge: 39 },
      { value: '2026-10-30', label: '2026-10-30', badge: 17 },
    ]);
    expect(buildLogDateOptions({})).toEqual([]);
    expect(buildLogDateOptions(null)).toEqual([]);
  });

  it('builds sorted hour options prefixed with an All Hours option and per-hour count badges', () => {
    const hourOptions = buildLogHourOptions(sampleTree, '2026-10-31', '全部小时');
    expect(hourOptions).toEqual([
      { value: 'all', label: '全部小时', badge: 39 },
      { value: '16', label: '16:00', badge: 25 },
      { value: '11', label: '11:00', badge: 4 },
      { value: '08', label: '08:00', badge: 10 },
    ]);
    expect(buildLogHourOptions(sampleTree, '2026-01-01', 'All Hours')).toEqual([]);
  });

  it('builds compact mobile date options (MM-DD label with full YYYY-MM-DD description) and status options', () => {
    const compactDates = buildCompactLogDateOptions(sampleTree);
    expect(compactDates).toEqual([
      { value: '2026-10-31', label: '10-31', description: '2026-10-31', badge: 39 },
      { value: '2026-10-30', label: '10-30', description: '2026-10-30', badge: 17 },
    ]);

    const statusOptions = buildLogStatusOptions([
      { status: 200 },
      { status: 201 },
      { status: 400 },
      { status: 502 },
    ]);
    expect(statusOptions).toEqual([
      { value: 'all', label: 'All', badge: 4 },
      { value: '2xx', label: '2xx', badge: 2 },
      { value: '4xx', label: '4xx', badge: 1 },
      { value: '5xx', label: '5xx', badge: 1 },
    ]);
  });
});

describe('logPayloadHelpers - resolveConversationMessageRole', () => {
  it('maps system, assistant/model, and user roles accurately', () => {
    expect(resolveConversationMessageRole('system')).toBe('system');
    expect(resolveConversationMessageRole('System')).toBe('system');
    expect(resolveConversationMessageRole('  SYSTEM  ')).toBe('system');
    expect(resolveConversationMessageRole('assistant')).toBe('assistant');
    expect(resolveConversationMessageRole('model')).toBe('assistant');
    expect(resolveConversationMessageRole('  MODEL  ')).toBe('assistant');
    expect(resolveConversationMessageRole('user')).toBe('user');
    expect(resolveConversationMessageRole('User')).toBe('user');
    expect(resolveConversationMessageRole('unknown_role')).toBe('user');
    expect(resolveConversationMessageRole(undefined)).toBe('user');
    expect(resolveConversationMessageRole(null)).toBe('user');
    expect(resolveConversationMessageRole(123)).toBe('user');
  });
});
