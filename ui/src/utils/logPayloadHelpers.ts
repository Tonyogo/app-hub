import { classifyLlmLatencyTier, type LlmLatencyTier } from './latencyHelpers';

export type LogStatusTone = '2xx' | '4xx' | '5xx' | 'unknown';
export type LogDurationTone = LlmLatencyTier;
export type LogPathBadgeTone = 'indigo' | 'amber' | 'emerald' | 'cyan' | 'slate';

export interface LogTokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
  cachedTokens: number | null;
  totalTokens: number | null;
}

export interface LogListItemInput {
  path?: string | null;
  reqPath?: string | null;
  method?: string | null;
  timestamp?: string | null;
  hour?: string | null;
  status?: number | null;
  isStream?: boolean | null;
  duration?: number | null;
  durationMs?: number | null;
  model?: string | null;
  originalModel?: string | null;
  targetModel?: string | null;
  serverName?: string | null;
  account?: string | null;
  filename?: string | null;
  reqSize?: number | null;
  resSize?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  thoughtsTokens?: number | null;
  cachedTokens?: number | null;
  totalTokens?: number | null;
  tokenUsage?: LogTokenUsage | null;
}

export interface FormattedLogCardItem {
  statusCode: number | null;
  statusTone: LogStatusTone;
  primaryModel: string;
  hasModel: boolean;
  originalModel: string | null;
  targetModel: string | null;
  isModelMapped: boolean;
  isStream: boolean;
  durationText: string | null;
  durationTone: LogDurationTone;
  formattedTime: string;
  pathLabel: string;
  pathBadgeTone: LogPathBadgeTone;
  serverName: string | null;
  sizeText: string;
  shortId: string;
  tokenUsage: LogTokenUsage | null;
}

export interface ResponsePanelMeta {
  protocolLabel: 'Claude' | 'Gemini';
  isStream: boolean;
}

export interface PayloadSizeInfo {
  reqBytes: number;
  resBytes: number;
  totalBytes: number;
  formattedReq: string;
  formattedRes: string;
  formattedTotal: string;
}

export function formatBytes(bytes: number): string {
  if (!bytes || isNaN(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function getObjectByteLength(obj: unknown): number {
  if (!obj) return 0;
  try {
    const jsonStr = typeof obj === 'string' ? obj : JSON.stringify(obj);
    if (!jsonStr) return 0;
    return new TextEncoder().encode(jsonStr).length;
  } catch {
    return 0;
  }
}

export function calculatePayloadSize(log: unknown): PayloadSizeInfo {
  if (!log || typeof log !== 'object') {
    return {
      reqBytes: 0,
      resBytes: 0,
      totalBytes: 0,
      formattedReq: '0 B',
      formattedRes: '0 B',
      formattedTotal: '0 B',
    };
  }

  const record = log as Record<string, unknown>;
  const rawReqObj = record.clientRequest ?? record.upstreamRequest;
  const rawResObj = record.response;

  let reqBytes = getObjectByteLength(rawReqObj);
  if (reqBytes === 0 && typeof record.reqSize === 'number' && record.reqSize > 0) {
    reqBytes = record.reqSize;
  }

  let resBytes = getObjectByteLength(rawResObj);
  if (resBytes === 0 && typeof record.resSize === 'number' && record.resSize > 0) {
    resBytes = record.resSize;
  }

  const totalBytes = reqBytes + resBytes;

  return {
    reqBytes,
    resBytes,
    totalBytes,
    formattedReq: formatBytes(reqBytes),
    formattedRes: formatBytes(resBytes),
    formattedTotal: formatBytes(totalBytes),
  };
}

export function isStreamPayload(payload: unknown): boolean {
  if (!payload) return false;
  if (typeof payload === 'string') {
    return payload.includes('data: ') || payload.includes('event: ');
  }
  if (Array.isArray(payload)) {
    return payload.length > 0;
  }
  return false;
}

export function formatDurationCompact(durationMs: number | null | undefined): {
  text: string | null;
  tone: LogDurationTone;
} {
  const tone = classifyLlmLatencyTier(durationMs);
  if (tone === 'none' || durationMs === null || durationMs === undefined) {
    return { text: null, tone: 'none' };
  }
  const text =
    durationMs < 1000 ? `${Math.round(durationMs)}ms` : `${(durationMs / 1000).toFixed(2)}s`;
  return { text, tone };
}

export function extractShortPathBadge(reqPath: string | null | undefined): {
  label: string;
  tone: LogPathBadgeTone;
} {
  if (!reqPath) {
    return { label: '-', tone: 'slate' };
  }
  const cleanPath = reqPath.split('?')[0].trim();
  if (cleanPath.includes(':streamGenerateContent')) {
    return { label: ':streamGenerateContent', tone: 'cyan' };
  }
  if (cleanPath.includes(':generateContent')) {
    return { label: ':generateContent', tone: 'cyan' };
  }
  if (cleanPath.includes('/count_tokens')) {
    return { label: '/count_tokens', tone: 'amber' };
  }
  if (cleanPath.includes('/messages')) {
    return { label: '/messages', tone: 'indigo' };
  }
  if (cleanPath.includes('/models')) {
    return { label: '/models', tone: 'emerald' };
  }
  return { label: cleanPath || '-', tone: 'slate' };
}

export function formatLogCardItem(log: LogListItemInput): FormattedLogCardItem {
  const status = typeof log.status === 'number' && !isNaN(log.status) ? log.status : null;
  let statusTone: LogStatusTone = 'unknown';
  if (status !== null) {
    if (status >= 200 && status < 300) statusTone = '2xx';
    else if (status >= 400 && status < 500) statusTone = '4xx';
    else if (status >= 500) statusTone = '5xx';
  }

  const cleanReqPath = (log.reqPath || log.path || '').split('?')[0].trim();
  const methodLabel = log.method?.trim().toUpperCase() || '';

  const originalModel = log.originalModel?.trim() || null;
  const targetModel = log.targetModel?.trim() || null;
  const fallbackModel = log.model?.trim() || null;
  const resolvedModel = targetModel || originalModel || fallbackModel;
  const hasModel = Boolean(resolvedModel);
  const primaryModel =
    resolvedModel ||
    (cleanReqPath ? (methodLabel ? `${methodLabel} ${cleanReqPath}` : cleanReqPath) : 'unknown');
  const isModelMapped = Boolean(originalModel && targetModel && originalModel !== targetModel);
  const isStream = Boolean(log.isStream);

  const durVal = log.durationMs ?? log.duration;
  const { text: durationText, tone: durationTone } = formatDurationCompact(durVal);

  let formattedTime = log.hour ? `${log.hour.padStart(2, '0')}:00` : '--:--';
  if (log.timestamp) {
    try {
      const d = new Date(log.timestamp);
      if (!isNaN(d.getTime())) {
        formattedTime = d.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });
      }
    } catch {
      // ignore invalid date
    }
  }

  const { label: pathLabel, tone: pathBadgeTone } = extractShortPathBadge(log.reqPath || log.path);
  const serverName = log.serverName?.trim() || null;

  const totalSize =
    (typeof log.reqSize === 'number' && log.reqSize > 0 ? log.reqSize : 0) +
    (typeof log.resSize === 'number' && log.resSize > 0 ? log.resSize : 0);
  const sizeText = formatBytes(totalSize);

  let shortId = '';
  if (log.filename) {
    shortId = log.filename.replace(/^transaction_/, '').replace(/\.json$/, '');
  }

  return {
    statusCode: status,
    statusTone,
    primaryModel,
    hasModel,
    originalModel,
    targetModel,
    isModelMapped,
    isStream,
    durationText,
    durationTone,
    formattedTime,
    pathLabel,
    pathBadgeTone,
    serverName,
    sizeText,
    shortId,
    tokenUsage: resolveLogTokenUsage(log),
  };
}

const TOKEN_USAGE_HINT_RE = /"usageMetadata"|"usage"/;

function toNonNegIntOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.trunc(value);
}

function normalizeLogTokenUsage(
  raw: Partial<LogTokenUsage> | null | undefined
): LogTokenUsage | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const inputTokens = toNonNegIntOrNull(raw.inputTokens);
  const outputTokens = toNonNegIntOrNull(raw.outputTokens);
  const thoughtsTokens = toNonNegIntOrNull(raw.thoughtsTokens);
  const cachedTokens = toNonNegIntOrNull(raw.cachedTokens);
  const totalTokens = toNonNegIntOrNull(raw.totalTokens);

  if (
    inputTokens === null &&
    outputTokens === null &&
    thoughtsTokens === null &&
    cachedTokens === null &&
    totalTokens === null
  ) {
    return null;
  }

  return {
    inputTokens,
    outputTokens,
    thoughtsTokens,
    cachedTokens,
    totalTokens,
  };
}

function sumDefinedTokens(...values: Array<number | null>): number | null {
  let hasAny = false;
  let total = 0;
  for (const val of values) {
    if (val !== null) {
      hasAny = true;
      total += val;
    }
  }
  return hasAny ? total : null;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

class UiTokenUsageAccumulator {
  private hasAny = false;
  private inputTokens: number | null = null;
  private outputTokens: number | null = null;
  private thoughtsTokens: number | null = null;
  private cachedTokens: number | null = null;
  private cacheCreationTokens: number | null = null;
  private explicitTotalTokens: number | null = null;
  private protocol: 'gemini' | 'claude' | 'count' | null = null;

  private applyClaudeUsage(usage: Record<string, unknown>): void {
    const input = toNonNegIntOrNull(usage.input_tokens);
    const output = toNonNegIntOrNull(usage.output_tokens);
    const cached = toNonNegIntOrNull(usage.cache_read_input_tokens);
    const cacheCreation = toNonNegIntOrNull(usage.cache_creation_input_tokens);

    if (input === null && output === null && cached === null && cacheCreation === null) {
      return;
    }

    this.hasAny = true;
    this.protocol = 'claude';
    if (input !== null) this.inputTokens = input;
    if (output !== null) this.outputTokens = output;
    if (cached !== null) this.cachedTokens = cached;
    if (cacheCreation !== null) this.cacheCreationTokens = cacheCreation;
  }

  private applyGeminiUsage(meta: Record<string, unknown>): void {
    const input = toNonNegIntOrNull(meta.promptTokenCount);
    const output = toNonNegIntOrNull(meta.candidatesTokenCount);
    const thoughts = toNonNegIntOrNull(meta.thoughtsTokenCount);
    const cached = toNonNegIntOrNull(meta.cachedContentTokenCount);
    const total = toNonNegIntOrNull(meta.totalTokenCount);

    if (
      input === null &&
      output === null &&
      thoughts === null &&
      cached === null &&
      total === null
    ) {
      return;
    }

    this.hasAny = true;
    this.protocol = 'gemini';
    if (input !== null) this.inputTokens = input;
    if (output !== null) this.outputTokens = output;
    if (thoughts !== null) this.thoughtsTokens = thoughts;
    if (cached !== null) this.cachedTokens = cached;
    if (total !== null) this.explicitTotalTokens = total;
  }

  public pushEvent(event: unknown): void {
    if (!isPlainRecord(event)) {
      return;
    }

    if (event.type === 'error' || event.error !== undefined) {
      return;
    }

    if (isPlainRecord(event.usageMetadata)) {
      this.applyGeminiUsage(event.usageMetadata);
      return;
    }

    if (isPlainRecord(event.usage)) {
      this.applyClaudeUsage(event.usage);
      return;
    }

    if (isPlainRecord(event.message) && isPlainRecord(event.message.usage)) {
      this.applyClaudeUsage(event.message.usage);
      return;
    }

    const hasForbiddenCountKeys =
      event.candidates !== undefined ||
      event.usageMetadata !== undefined ||
      event.usage !== undefined ||
      event.content !== undefined ||
      event.type !== undefined;

    if (!hasForbiddenCountKeys) {
      const geminiCount = toNonNegIntOrNull(event.totalTokens);
      if (geminiCount !== null) {
        this.hasAny = true;
        this.protocol = 'count';
        this.inputTokens = geminiCount;
        return;
      }

      const claudeCount = toNonNegIntOrNull(event.input_tokens);
      if (claudeCount !== null) {
        this.hasAny = true;
        this.protocol = 'count';
        this.inputTokens = claudeCount;
      }
    }
  }

  public result(): LogTokenUsage | null {
    if (!this.hasAny) {
      return null;
    }

    let resolvedInputTokens: number | null = this.inputTokens;
    let totalTokens: number | null = null;
    if (this.protocol === 'gemini') {
      totalTokens =
        this.explicitTotalTokens ??
        sumDefinedTokens(this.inputTokens, this.outputTokens, this.thoughtsTokens);
    } else if (this.protocol === 'claude') {
      resolvedInputTokens = sumDefinedTokens(
        this.inputTokens,
        this.cachedTokens,
        this.cacheCreationTokens
      );
      totalTokens = sumDefinedTokens(resolvedInputTokens, this.outputTokens);
    } else if (this.protocol === 'count') {
      totalTokens = this.inputTokens;
    }

    return normalizeLogTokenUsage({
      inputTokens: resolvedInputTokens,
      outputTokens: this.outputTokens,
      thoughtsTokens: this.protocol === 'gemini' ? this.thoughtsTokens : null,
      cachedTokens: this.cachedTokens,
      totalTokens,
    });
  }
}

export function extractTokenUsageFromResponse(payload: unknown): LogTokenUsage | null {
  if (payload === null || payload === undefined) {
    return null;
  }

  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) {
      return null;
    }

    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return extractTokenUsageFromResponse(parsed);
      } catch {
        // Fall through to raw SSE scanning
      }
    }

    if (!TOKEN_USAGE_HINT_RE.test(payload)) {
      return null;
    }

    const acc = new UiTokenUsageAccumulator();
    for (const rawLine of payload.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) {
        continue;
      }
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]' || !TOKEN_USAGE_HINT_RE.test(dataStr)) {
        continue;
      }
      try {
        acc.pushEvent(JSON.parse(dataStr));
      } catch {
        // Ignore malformed SSE lines
      }
    }
    return acc.result();
  }

  const acc = new UiTokenUsageAccumulator();
  if (Array.isArray(payload)) {
    for (const item of payload) {
      acc.pushEvent(item);
    }
    return acc.result();
  }

  acc.pushEvent(payload);
  return acc.result();
}

function hasPositiveTokenUsage(usage: LogTokenUsage | null): usage is LogTokenUsage {
  if (!usage) {
    return false;
  }
  return (
    (usage.inputTokens ?? 0) +
      (usage.outputTokens ?? 0) +
      (usage.thoughtsTokens ?? 0) +
      (usage.cachedTokens ?? 0) +
      (usage.totalTokens ?? 0) >
    0
  );
}

export function resolveLogTokenUsage(log: unknown): LogTokenUsage | null {
  if (!log || typeof log !== 'object') {
    return null;
  }
  const rec = log as Record<string, unknown>;

  const flatUsage = normalizeLogTokenUsage({
    inputTokens: rec.inputTokens as number | null | undefined,
    outputTokens: rec.outputTokens as number | null | undefined,
    thoughtsTokens: rec.thoughtsTokens as number | null | undefined,
    cachedTokens: rec.cachedTokens as number | null | undefined,
    totalTokens: rec.totalTokens as number | null | undefined,
  });
  if (flatUsage) {
    return hasPositiveTokenUsage(flatUsage) ? flatUsage : null;
  }

  if (isPlainRecord(rec.tokenUsage)) {
    const nested = normalizeLogTokenUsage(rec.tokenUsage as Partial<LogTokenUsage>);
    if (nested) {
      return hasPositiveTokenUsage(nested) ? nested : null;
    }
  }

  if (rec.response !== null && rec.response !== undefined) {
    const fromResponse = extractTokenUsageFromResponse(rec.response);
    return hasPositiveTokenUsage(fromResponse) ? fromResponse : null;
  }

  return null;
}

export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0';
  }
  if (value < 1000) {
    return String(Math.trunc(value));
  }
  if (value < 1_000_000) {
    return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

export function isCountTokensOnlyUsage(usage: LogTokenUsage): boolean {
  return (
    usage.outputTokens === null &&
    usage.thoughtsTokens === null &&
    usage.cachedTokens === null &&
    usage.inputTokens !== null
  );
}

export function isBodylessLogEntry(
  log:
    | { method?: string | null; clientRequest?: unknown; upstreamRequest?: unknown }
    | null
    | undefined
): boolean {
  if (!log) return false;
  const isGet = log.method?.trim().toUpperCase() === 'GET';
  const hasNoClientReq = log.clientRequest === null || log.clientRequest === undefined;
  const hasNoUpstreamReq = log.upstreamRequest === null || log.upstreamRequest === undefined;
  return isGet && hasNoClientReq && hasNoUpstreamReq;
}

export function resolveLogInspectorTabOnSelect(params: {
  currentTab: 'payload' | 'response' | 'chat';
  autoSwitchedFromPayload: boolean;
  log:
    | { method?: string | null; clientRequest?: unknown; upstreamRequest?: unknown }
    | null
    | undefined;
}): { nextTab: 'payload' | 'response' | 'chat'; autoSwitchedFromPayload: boolean } {
  const isBodyless = isBodylessLogEntry(params.log);
  if (isBodyless) {
    if (params.currentTab === 'payload') {
      return { nextTab: 'response', autoSwitchedFromPayload: true };
    }
    return { nextTab: params.currentTab, autoSwitchedFromPayload: params.autoSwitchedFromPayload };
  }

  if (params.autoSwitchedFromPayload) {
    if (params.currentTab === 'response') {
      return { nextTab: 'payload', autoSwitchedFromPayload: false };
    }
    return { nextTab: params.currentTab, autoSwitchedFromPayload: false };
  }

  return { nextTab: params.currentTab, autoSwitchedFromPayload: false };
}

export function resolveResponsePanelMeta(log: {
  protocol?: string | null;
  reqPath?: string | null;
  isStream?: boolean | null;
  response?: unknown;
}): ResponsePanelMeta {
  const isStream = Boolean(log.isStream || isStreamPayload(log.response));
  const path = log.reqPath || '';
  const isGemini =
    log.protocol === 'gemini' ||
    path.startsWith('/v1beta') ||
    path.includes(':generateContent') ||
    path.includes(':streamGenerateContent');
  const protocolLabel: 'Claude' | 'Gemini' = isGemini ? 'Gemini' : 'Claude';

  return {
    protocolLabel,
    isStream,
  };
}

export interface JsonExpandCommandState {
  action: 'expandAll' | 'collapseAll';
  version: number;
}

export function nextJsonTreeExpandCommand(current: JsonExpandCommandState): JsonExpandCommandState {
  if (current.version === 0) {
    return { action: 'expandAll', version: 1 };
  }
  return {
    action: current.action === 'expandAll' ? 'collapseAll' : 'expandAll',
    version: current.version + 1,
  };
}

export interface SelectOptionItem {
  value: string;
  label: string;
  badge?: string | number;
  description?: string;
}

export function buildLogDateOptions(
  tree: Record<string, Record<string, number>> | null | undefined
): SelectOptionItem[] {
  if (!tree || typeof tree !== 'object') {
    return [];
  }
  const dates = Object.keys(tree).sort((a, b) => b.localeCompare(a));
  return dates.map((date) => {
    const hoursMap = tree[date] || {};
    const count = Object.values(hoursMap).reduce(
      (sum, c) => sum + (typeof c === 'number' && !isNaN(c) ? c : 0),
      0
    );
    return {
      value: date,
      label: date,
      badge: count,
    };
  });
}

export function buildCompactLogDateOptions(
  tree: Record<string, Record<string, number>> | null | undefined
): SelectOptionItem[] {
  return buildLogDateOptions(tree).map((item) => {
    const shortLabel = item.label.replace(/^\d{4}-/, '');
    return {
      ...item,
      label: shortLabel,
      description: item.label !== shortLabel ? item.label : undefined,
    };
  });
}

export function buildLogStatusOptions(
  logs?: ReadonlyArray<{ status?: number | null }> | null
): SelectOptionItem[] {
  if (!Array.isArray(logs) || logs.length === 0) {
    return [
      { value: 'all', label: 'All' },
      { value: '2xx', label: '2xx' },
      { value: '4xx', label: '4xx' },
      { value: '5xx', label: '5xx' },
    ];
  }

  let c2xx = 0;
  let c4xx = 0;
  let c5xx = 0;
  for (const l of logs) {
    const s = l?.status;
    if (typeof s === 'number') {
      if (s >= 200 && s < 300) c2xx++;
      else if (s >= 400 && s < 500) c4xx++;
      else if (s >= 500) c5xx++;
    }
  }

  return [
    { value: 'all', label: 'All', badge: logs.length },
    { value: '2xx', label: '2xx', badge: c2xx },
    { value: '4xx', label: '4xx', badge: c4xx },
    { value: '5xx', label: '5xx', badge: c5xx },
  ];
}

export function buildLogHourOptions(
  tree: Record<string, Record<string, number>> | null | undefined,
  selectedDate: string,
  allHoursLabel = 'All Hours'
): SelectOptionItem[] {
  if (!tree || !selectedDate || !tree[selectedDate]) {
    return [];
  }
  const hoursMap = tree[selectedDate];
  const hourKeys = Object.keys(hoursMap);
  if (hourKeys.length === 0) {
    return [];
  }
  const sortedHours = hourKeys.sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
  const totalDayCount = sortedHours.reduce(
    (sum, h) => sum + (typeof hoursMap[h] === 'number' && !isNaN(hoursMap[h]) ? hoursMap[h] : 0),
    0
  );

  const options: SelectOptionItem[] = [
    {
      value: 'all',
      label: allHoursLabel,
      badge: totalDayCount,
    },
  ];

  for (const h of sortedHours) {
    options.push({
      value: h,
      label: `${h}:00`,
      badge: hoursMap[h],
    });
  }

  return options;
}

export function resolveConversationMessageRole(rawRole: unknown): 'user' | 'assistant' | 'system' {
  if (typeof rawRole !== 'string') {
    return 'user';
  }
  const normalized = rawRole.trim().toLowerCase();
  if (normalized === 'system') {
    return 'system';
  }
  if (normalized === 'assistant' || normalized === 'model') {
    return 'assistant';
  }
  return 'user';
}
