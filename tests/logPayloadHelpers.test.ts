import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  formatBytes,
  calculatePayloadSize,
  isStreamPayload,
  formatDurationCompact,
  extractShortPathBadge,
  formatLogCardItem,
  isBodylessLogEntry,
  resolveLogInspectorTabOnSelect,
  resolveResponsePanelMeta,
  nextJsonTreeExpandCommand,
  buildLogDateOptions,
  buildCompactLogDateOptions,
  buildLogHourOptions,
  buildLogStatusOptions,
  resolveConversationMessageRole,
  extractTokenUsageFromResponse,
  resolveLogTokenUsage,
  formatTokenCount,
  isCountTokensOnlyUsage,
} from '../ui/src/utils/logPayloadHelpers';

describe('logPayloadHelpers - formatDurationCompact & extractShortPathBadge', () => {
  it('formats sub-second and multi-second durations with semantic tones', () => {
    expect(formatDurationCompact(340)).toEqual({ text: '340ms', tone: 'fast' });
    expect(formatDurationCompact(1850)).toEqual({ text: '1.85s', tone: 'fast' });
    expect(formatDurationCompact(4500)).toEqual({ text: '4.50s', tone: 'fast' });
    expect(formatDurationCompact(6200)).toEqual({ text: '6.20s', tone: 'normal' });
    expect(formatDurationCompact(18500)).toEqual({ text: '18.50s', tone: 'medium' });
    expect(formatDurationCompact(32500)).toEqual({ text: '32.50s', tone: 'slow' });
    expect(formatDurationCompact(-10)).toEqual({ text: null, tone: 'none' });
    expect(formatDurationCompact(Number.NaN)).toEqual({ text: null, tone: 'none' });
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
    expect(item.durationTone).toBe('fast');
    expect(formatLogCardItem({ durationMs: 8500 }).durationTone).toBe('normal');
    expect(formatLogCardItem({ durationMs: 22000 }).durationTone).toBe('medium');
    expect(formatLogCardItem({ durationMs: 35000 }).durationTone).toBe('slow');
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

  it('formats GET /v1/models and GET /v1beta/models without model as method + path instead of unknown', () => {
    const claudeModels = formatLogCardItem({
      reqPath: '/v1/models?limit=20',
      method: 'GET',
      status: 200,
      originalModel: null,
      targetModel: null,
      model: null,
      resSize: 2150,
    });
    expect(claudeModels.primaryModel).toBe('GET /v1/models');
    expect(claudeModels.hasModel).toBe(false);
    expect(claudeModels.pathLabel).toBe('/models');
    expect(claudeModels.sizeText).toBe('2.1 KB');

    const geminiModels = formatLogCardItem({
      reqPath: '/v1beta/models',
      method: 'get',
      status: 200,
      model: null,
    });
    expect(geminiModels.primaryModel).toBe('GET /v1beta/models');
    expect(geminiModels.hasModel).toBe(false);
  });

  it('detects bodyless GET logs and resolves inspector tab transitions cleanly', () => {
    const getModelsLog = { method: 'GET', clientRequest: null, upstreamRequest: null };
    const postChatLog = {
      method: 'POST',
      clientRequest: { model: 'claude-sonnet-4-5', messages: [] },
      upstreamRequest: { model: 'claude-sonnet-4-5', messages: [] },
    };

    expect(isBodylessLogEntry(getModelsLog)).toBe(true);
    expect(isBodylessLogEntry(postChatLog)).toBe(false);
    expect(isBodylessLogEntry({ method: 'POST', clientRequest: null, upstreamRequest: null })).toBe(
      false
    );
    expect(isBodylessLogEntry(null)).toBe(false);

    // 1. Selecting bodyless GET while on payload auto-switches to response
    const step1 = resolveLogInspectorTabOnSelect({
      currentTab: 'payload',
      autoSwitchedFromPayload: false,
      log: getModelsLog,
    });
    expect(step1).toEqual({ nextTab: 'response', autoSwitchedFromPayload: true });

    // 2. Selecting POST log afterward restores payload
    const step2 = resolveLogInspectorTabOnSelect({
      currentTab: step1.nextTab,
      autoSwitchedFromPayload: step1.autoSwitchedFromPayload,
      log: postChatLog,
    });
    expect(step2).toEqual({ nextTab: 'payload', autoSwitchedFromPayload: false });

    // 3. Manual response tab selection on POST log is preserved across subsequent POST logs
    const step3 = resolveLogInspectorTabOnSelect({
      currentTab: 'response',
      autoSwitchedFromPayload: false,
      log: postChatLog,
    });
    expect(step3).toEqual({ nextTab: 'response', autoSwitchedFromPayload: false });

    // 4. Chat tab stays on chat even when clicking GET log
    const step4 = resolveLogInspectorTabOnSelect({
      currentTab: 'chat',
      autoSwitchedFromPayload: false,
      log: getModelsLog,
    });
    expect(step4).toEqual({ nextTab: 'chat', autoSwitchedFromPayload: false });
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

describe('logPayloadHelpers - UI integration contract for bodyless GET and i18n keys', () => {
  it('ensures LogsView, ConversationView, zh.ts, and en.ts implement bodyless GET requirements', () => {
    const zhSrc = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts'), 'utf-8');
    const enSrc = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/en.ts'), 'utf-8');
    const logsViewSrc = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/LogsView.tsx'),
      'utf-8'
    );
    const conversationViewSrc = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/ConversationView.tsx'),
      'utf-8'
    );

    // i18n locales must define all 4 keys
    for (const key of ['noMessagesDesc', 'getNoBodyTitle', 'getNoBodyDesc', 'goToResponse']) {
      expect(zhSrc).toContain(`${key}:`);
      expect(enSrc).toContain(`${key}:`);
    }

    // ConversationView must use t('logs.noMessagesDesc', ...)
    expect(conversationViewSrc).toContain('logs.noMessagesDesc');

    // LogsView must import and use isBodylessLogEntry & resolveLogInspectorTabOnSelect
    expect(logsViewSrc).toContain('isBodylessLogEntry');
    expect(logsViewSrc).toContain('resolveLogInspectorTabOnSelect');
    expect(logsViewSrc).toContain('logs.getNoBodyTitle');
    expect(logsViewSrc).toContain('logs.goToResponse');

    // LogsView 4-tier LLM latency integration
    expect(logsViewSrc).toContain('getLlmLatencyMetaByTier');
    expect(logsViewSrc).toContain('formatDurationCompact(selectedLog.durationMs)');
    expect(logsViewSrc).not.toContain('selectedLog.durationMs < 1000');
    expect(logsViewSrc).not.toContain('selectedLog.durationMs < 3000');
  });
});

describe('logPayloadHelpers - token usage formatting, resolution & UI contract', () => {
  it('formatTokenCount formats exact, k, and M boundaries cleanly', () => {
    expect(formatTokenCount(0)).toBe('0');
    expect(formatTokenCount(842)).toBe('842');
    expect(formatTokenCount(999)).toBe('999');
    expect(formatTokenCount(1000)).toBe('1k');
    expect(formatTokenCount(1240)).toBe('1.2k');
    expect(formatTokenCount(45000)).toBe('45k');
    expect(formatTokenCount(1500000)).toBe('1.5M');
    expect(formatTokenCount(2000000)).toBe('2M');
  });

  it('isCountTokensOnlyUsage distinguishes count_tokens-only records from generation records', () => {
    expect(
      isCountTokensOnlyUsage({
        inputTokens: 512,
        outputTokens: null,
        thoughtsTokens: null,
        cachedTokens: null,
        totalTokens: 512,
      })
    ).toBe(true);

    expect(
      isCountTokensOnlyUsage({
        inputTokens: 120,
        outputTokens: 45,
        thoughtsTokens: null,
        cachedTokens: null,
        totalTokens: 165,
      })
    ).toBe(false);

    expect(
      isCountTokensOnlyUsage({
        inputTokens: 120,
        outputTokens: null,
        thoughtsTokens: null,
        cachedTokens: 30,
        totalTokens: 150,
      })
    ).toBe(false);
  });

  it('resolveLogTokenUsage prioritizes flat D1 fields > nested tokenUsage > response fallback and hides all-zero/null', () => {
    expect(
      resolveLogTokenUsage({
        inputTokens: 200,
        outputTokens: 50,
        thoughtsTokens: 10,
        cachedTokens: 40,
        totalTokens: 260,
        tokenUsage: {
          inputTokens: 1,
          outputTokens: 1,
          thoughtsTokens: null,
          cachedTokens: null,
          totalTokens: 2,
        },
        response: { usage: { input_tokens: 9, output_tokens: 9 } },
      })
    ).toEqual({
      inputTokens: 200,
      outputTokens: 50,
      thoughtsTokens: 10,
      cachedTokens: 40,
      totalTokens: 260,
    });

    expect(
      resolveLogTokenUsage({
        tokenUsage: {
          inputTokens: 300,
          outputTokens: 75,
          thoughtsTokens: null,
          cachedTokens: 25,
          totalTokens: 400,
        },
        response: { usage: { input_tokens: 9, output_tokens: 9 } },
      })
    ).toEqual({
      inputTokens: 300,
      outputTokens: 75,
      thoughtsTokens: null,
      cachedTokens: 25,
      totalTokens: 400,
    });

    expect(
      resolveLogTokenUsage({
        inputTokens: null,
        outputTokens: null,
        tokenUsage: null,
        response: {
          usageMetadata: {
            promptTokenCount: 150,
            candidatesTokenCount: 50,
            totalTokenCount: 200,
          },
        },
      })
    ).toEqual({
      inputTokens: 150,
      outputTokens: 50,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 200,
    });

    expect(
      resolveLogTokenUsage({
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      })
    ).toBeNull();
    expect(resolveLogTokenUsage({ response: { input_tokens: 0 } })).toBeNull();
    expect(extractTokenUsageFromResponse({ input_tokens: 0 })).toEqual({
      inputTokens: 0,
      outputTokens: null,
      thoughtsTokens: null,
      cachedTokens: null,
      totalTokens: 0,
    });
    expect(resolveLogTokenUsage(null)).toBeNull();
    expect(resolveLogTokenUsage({})).toBeNull();
  });

  it('formatLogCardItem exposes resolved tokenUsage and sets null when absent or all-zero', () => {
    const withTokens = formatLogCardItem({
      reqPath: '/v1/messages',
      method: 'POST',
      status: 200,
      inputTokens: 1200,
      outputTokens: 350,
      thoughtsTokens: 80,
      cachedTokens: 500,
      totalTokens: 2050,
    });
    expect(withTokens.tokenUsage).toEqual({
      inputTokens: 1200,
      outputTokens: 350,
      thoughtsTokens: 80,
      cachedTokens: 500,
      totalTokens: 2050,
    });

    const withoutTokens = formatLogCardItem({
      reqPath: '/v1/models',
      method: 'GET',
      status: 200,
    });
    expect(withoutTokens.tokenUsage).toBeNull();

    const zeroTokens = formatLogCardItem({
      reqPath: '/v1/messages',
      method: 'POST',
      status: 500,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });
    expect(zeroTokens.tokenUsage).toBeNull();
  });

  it('ensures zh.ts, en.ts, and LogsView.tsx wire all token usage i18n keys and helpers', () => {
    const zhSrc = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts'), 'utf-8');
    const enSrc = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/en.ts'), 'utf-8');
    const logsViewSrc = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/LogsView.tsx'),
      'utf-8'
    );

    for (const key of [
      'tokenUnit',
      'tokenThoughtsShort',
      'tokenCachedShort',
      'tokenTooltipInput',
      'tokenTooltipOutput',
      'tokenTooltipThoughts',
      'tokenTooltipCached',
      'tokenTooltipTotal',
    ]) {
      expect(zhSrc).toContain(`${key}:`);
      expect(enSrc).toContain(`${key}:`);
    }

    expect(logsViewSrc).toContain('resolveLogTokenUsage');
    expect(logsViewSrc).toContain('formatTokenCount');
    expect(logsViewSrc).toContain('isCountTokensOnlyUsage');
  });
});
