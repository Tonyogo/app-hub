import type { TokenUsage } from '../types';

const USAGE_HINT_RE = /"usageMetadata"|"usage"/;
const MAX_SSE_LINE_BYTES = 65_536;
const SSE_TAIL_BYTES = 2_048;

export interface SseUsageScanner {
  pushChunk(chunk: Uint8Array): void;
  finish(): void;
}

export function toNonNegIntOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.trunc(value);
}

export function normalizeTokenUsage(
  raw: Partial<TokenUsage> | null | undefined
): TokenUsage | null {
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

function sumDefined(...values: Array<number | null>): number | null {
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

export class TokenUsageAccumulator {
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

  public result(): TokenUsage | null {
    if (!this.hasAny) {
      return null;
    }

    let resolvedInputTokens: number | null = this.inputTokens;
    let totalTokens: number | null = null;
    if (this.protocol === 'gemini') {
      totalTokens =
        this.explicitTotalTokens ??
        sumDefined(this.inputTokens, this.outputTokens, this.thoughtsTokens);
    } else if (this.protocol === 'claude') {
      resolvedInputTokens = sumDefined(
        this.inputTokens,
        this.cachedTokens,
        this.cacheCreationTokens
      );
      totalTokens = sumDefined(resolvedInputTokens, this.outputTokens);
    } else if (this.protocol === 'count') {
      totalTokens = this.inputTokens;
    }

    return normalizeTokenUsage({
      inputTokens: resolvedInputTokens,
      outputTokens: this.outputTokens,
      thoughtsTokens: this.protocol === 'gemini' ? this.thoughtsTokens : null,
      cachedTokens: this.cachedTokens,
      totalTokens,
    });
  }
}

export function extractTokenUsageFromResponse(payload: unknown): TokenUsage | null {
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

    if (!USAGE_HINT_RE.test(payload)) {
      return null;
    }

    const acc = new TokenUsageAccumulator();
    for (const rawLine of payload.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) {
        continue;
      }
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]' || !USAGE_HINT_RE.test(dataStr)) {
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

  const acc = new TokenUsageAccumulator();
  if (Array.isArray(payload)) {
    for (const item of payload) {
      acc.pushEvent(item);
    }
    return acc.result();
  }

  acc.pushEvent(payload);
  return acc.result();
}

export function extractTokenUsageFromSseJsonString(rawJson: string): TokenUsage | null {
  if (!rawJson || !USAGE_HINT_RE.test(rawJson)) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return extractTokenUsageFromResponse(parsed);
  } catch {
    return null;
  }
}

function extractBalancedJsonObject(str: string, openBraceIdx: number): string | null {
  if (openBraceIdx < 0 || openBraceIdx >= str.length || str[openBraceIdx] !== '{') {
    return null;
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBraceIdx; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      depth++;
      continue;
    }
    if (ch === '}') {
      depth--;
      if (depth === 0) {
        return str.slice(openBraceIdx, i + 1);
      }
    }
  }
  return null;
}

function rescueUsageFromTail(tail: string, onUsageEvent: (event: unknown) => void): void {
  const candidates: Array<{ key: 'usageMetadata' | 'usage'; needle: string }> = [
    { key: 'usageMetadata', needle: '"usageMetadata"' },
    { key: 'usage', needle: '"usage"' },
  ];

  let bestMatch: { key: 'usageMetadata' | 'usage'; idx: number; needleLen: number } | null = null;
  for (const cand of candidates) {
    const idx = tail.lastIndexOf(cand.needle);
    if (idx !== -1 && (!bestMatch || idx > bestMatch.idx)) {
      bestMatch = { key: cand.key, idx, needleLen: cand.needle.length };
    }
  }

  if (!bestMatch) {
    return;
  }

  let cursor = bestMatch.idx + bestMatch.needleLen;
  while (cursor < tail.length && tail.charCodeAt(cursor) <= 32) {
    cursor++;
  }
  if (cursor >= tail.length || tail[cursor] !== ':') {
    return;
  }
  cursor++;
  while (cursor < tail.length && tail.charCodeAt(cursor) <= 32) {
    cursor++;
  }
  if (cursor >= tail.length || tail[cursor] !== '{') {
    return;
  }

  const objStr = extractBalancedJsonObject(tail, cursor);
  if (!objStr) {
    return;
  }

  try {
    const parsed: unknown = JSON.parse(objStr);
    if (isPlainRecord(parsed)) {
      onUsageEvent(
        bestMatch.key === 'usageMetadata' ? { usageMetadata: parsed } : { usage: parsed }
      );
    }
  } catch {
    // Ignore malformed rescued tail object
  }
}

export function createSseUsageScanner(onUsageEvent: (event: unknown) => void): SseUsageScanner {
  const decoder = new TextDecoder();
  let lineBuf = '';
  let tailBuf = '';
  let isOversizedLine = false;
  let inDataLine = false;

  const detectDataPrefix = (str: string): boolean => {
    return str.trimStart().startsWith('data:');
  };

  const resetLineState = (): void => {
    lineBuf = '';
    tailBuf = '';
    isOversizedLine = false;
    inDataLine = false;
  };

  const flushLine = (): void => {
    if (isOversizedLine) {
      if (inDataLine && USAGE_HINT_RE.test(tailBuf)) {
        rescueUsageFromTail(tailBuf, onUsageEvent);
      }
      resetLineState();
      return;
    }

    const line = lineBuf.trim();
    resetLineState();

    if (!line.startsWith('data:')) {
      return;
    }
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]' || !USAGE_HINT_RE.test(dataStr)) {
      return;
    }
    try {
      onUsageEvent(JSON.parse(dataStr));
    } catch {
      // Ignore malformed SSE JSON line
    }
  };

  const appendSegment = (segment: string): void => {
    if (!segment) {
      return;
    }
    if (isOversizedLine) {
      if (inDataLine) {
        tailBuf =
          segment.length >= SSE_TAIL_BYTES
            ? segment.slice(-SSE_TAIL_BYTES)
            : (tailBuf + segment).slice(-SSE_TAIL_BYTES);
      }
      return;
    }

    if (lineBuf.length + segment.length > MAX_SSE_LINE_BYTES) {
      const combinedTail =
        segment.length >= SSE_TAIL_BYTES
          ? segment.slice(-SSE_TAIL_BYTES)
          : (lineBuf.slice(-SSE_TAIL_BYTES) + segment).slice(-SSE_TAIL_BYTES);
      if (!inDataLine) {
        const prefixSample = lineBuf.length >= 32 ? lineBuf : lineBuf + segment.slice(0, 32);
        inDataLine = detectDataPrefix(prefixSample);
      }
      isOversizedLine = true;
      tailBuf = inDataLine ? combinedTail : '';
      lineBuf = '';
      return;
    }

    lineBuf += segment;
    if (!inDataLine && lineBuf.trimStart().length >= 5) {
      inDataLine = detectDataPrefix(lineBuf);
    }
  };

  const processDecodedText = (text: string): void => {
    if (!text) {
      return;
    }
    let start = 0;
    while (start < text.length) {
      const nlIdx = text.indexOf('\n', start);
      if (nlIdx === -1) {
        appendSegment(text.slice(start));
        break;
      }
      appendSegment(text.slice(start, nlIdx));
      flushLine();
      start = nlIdx + 1;
    }
  };

  return {
    pushChunk(chunk: Uint8Array): void {
      if (chunk.byteLength === 0) {
        return;
      }
      processDecodedText(decoder.decode(chunk, { stream: true }));
    },
    finish(): void {
      processDecodedText(decoder.decode());
      flushLine();
    },
  };
}
