import {
  D1Database,
  DirectoryAwareR2Bucket,
  Env,
  LogDetailRecord,
  LogItem,
  LogProtocol,
  LogTreeStructure,
  ModelNodeMetrics,
  R2Bucket,
  R2Objects,
  R2TransactionPayload,
  SaveTransactionParams,
  StatsResult,
  TimeSeriesPoint,
  TokenUsage,
  TokenUsageTotals,
} from '../types';
import { sanitizeData } from '../utils/requestHelper';
import {
  extractTokenUsageFromResponse,
  normalizeTokenUsage,
  toNonNegIntOrNull,
} from '../utils/tokenUsageHelper';

const TOKEN_COLUMNS = [
  'input_tokens',
  'output_tokens',
  'thoughts_tokens',
  'cached_tokens',
  'total_tokens',
] as const;

function toTokenUsageFromD1Row(row: Record<string, unknown>): TokenUsage | null {
  return normalizeTokenUsage({
    inputTokens: toNonNegIntOrNull(row.input_tokens),
    outputTokens: toNonNegIntOrNull(row.output_tokens),
    thoughtsTokens: toNonNegIntOrNull(row.thoughts_tokens),
    cachedTokens: toNonNegIntOrNull(row.cached_tokens),
    totalTokens: toNonNegIntOrNull(row.total_tokens),
  });
}

function toNonNegSum(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.trunc(num);
}

function createEmptyTokenTotals(): TokenUsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    thoughtsTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  };
}

function hasPositiveTokens(t: TokenUsageTotals): boolean {
  return (
    t.inputTokens > 0 ||
    t.outputTokens > 0 ||
    t.thoughtsTokens > 0 ||
    t.cachedTokens > 0 ||
    t.totalTokens > 0
  );
}

function normalizeTokenTotals(
  raw?: Partial<TokenUsageTotals> | TokenUsage | null
): TokenUsageTotals {
  if (!raw || typeof raw !== 'object') {
    return createEmptyTokenTotals();
  }
  return {
    inputTokens: toNonNegSum(raw.inputTokens),
    outputTokens: toNonNegSum(raw.outputTokens),
    thoughtsTokens: toNonNegSum(raw.thoughtsTokens),
    cachedTokens: toNonNegSum(raw.cachedTokens),
    totalTokens: toNonNegSum(raw.totalTokens),
  };
}

function omitGeminiContentsMediaBase64(
  turns: unknown,
  memo: WeakMap<object, unknown>
): unknown[] | null {
  if (!Array.isArray(turns)) return null;
  if (memo.has(turns)) {
    const cached = memo.get(turns) as unknown[];
    return cached !== turns ? cached : null;
  }

  let nextContents: unknown[] | null = null;
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (!turn || typeof turn !== 'object') {
      if (nextContents !== null) nextContents.push(turn);
      continue;
    }
    let nextTurn: unknown = turn;
    if (memo.has(turn)) {
      nextTurn = memo.get(turn);
    } else {
      const turnRec = turn as Record<string, unknown>;
      if (Array.isArray(turnRec.parts)) {
        let nextParts: unknown[] | null = null;
        for (let j = 0; j < turnRec.parts.length; j++) {
          const part = turnRec.parts[j];
          const nextPart = omitMediaBlockBase64(part, memo);
          if (nextParts !== null) {
            nextParts.push(nextPart);
          } else if (nextPart !== part) {
            nextParts = turnRec.parts.slice(0, j);
            nextParts.push(nextPart);
          }
        }
        if (nextParts !== null) {
          nextTurn = { ...turnRec, parts: nextParts };
        }
      }
      memo.set(turn, nextTurn);
    }
    if (nextContents !== null) {
      nextContents.push(nextTurn);
    } else if (nextTurn !== turn) {
      nextContents = turns.slice(0, i);
      nextContents.push(nextTurn);
    }
  }
  memo.set(turns, nextContents ?? turns);
  return nextContents;
}

function omitMediaBlockBase64(block: unknown, memo: WeakMap<object, unknown>): unknown {
  if (!block || typeof block !== 'object') return block;
  if (memo.has(block)) return memo.get(block);

  const rec = block as Record<string, unknown>;
  let modified: Record<string, unknown> | null = null;

  for (const mediaKey of ['source', 'inlineData', 'inline_data'] as const) {
    const mediaObj = rec[mediaKey];
    if (mediaObj && typeof mediaObj === 'object' && !Array.isArray(mediaObj)) {
      const mRec = mediaObj as Record<string, unknown>;
      if (typeof mRec.data === 'string' && mRec.data.length > 256) {
        const clonedMedia = { ...mRec, data: '[base64_data_omitted]' };
        memo.set(mediaObj, clonedMedia);
        if (!modified) modified = { ...rec };
        modified[mediaKey] = clonedMedia;
      }
    }
  }

  if (rec.type === 'tool_result' && Array.isArray(rec.content)) {
    let subArr: unknown[] | null = null;
    for (let i = 0; i < rec.content.length; i++) {
      const item = rec.content[i];
      const nextItem = omitMediaBlockBase64(item, memo);
      if (subArr !== null) {
        subArr.push(nextItem);
      } else if (nextItem !== item) {
        subArr = rec.content.slice(0, i);
        subArr.push(nextItem);
      }
    }
    if (subArr !== null) {
      if (!modified) modified = { ...rec };
      modified.content = subArr;
    }
  }

  const res = modified ?? block;
  memo.set(block, res);
  return res;
}

export function omitRequestMediaBase64(
  payload: unknown,
  memo: WeakMap<object, unknown> = new WeakMap()
): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }
  if (memo.has(payload)) {
    return memo.get(payload);
  }

  const rec = payload as Record<string, unknown>;
  let nextMessages: unknown[] | null = null;
  let nextContents: unknown[] | null = null;
  let nextGenerateContentRequest: Record<string, unknown> | null = null;

  if (Array.isArray(rec.messages)) {
    const msgs = rec.messages;
    if (memo.has(msgs)) {
      const cachedMsgs = memo.get(msgs) as unknown[];
      if (cachedMsgs !== msgs) nextMessages = cachedMsgs;
    } else {
      for (let i = 0; i < msgs.length; i++) {
        const msg = msgs[i];
        if (!msg || typeof msg !== 'object') {
          if (nextMessages !== null) nextMessages.push(msg);
          continue;
        }
        let nextMsg: unknown = msg;
        if (memo.has(msg)) {
          nextMsg = memo.get(msg);
        } else {
          const msgRec = msg as Record<string, unknown>;
          if (Array.isArray(msgRec.content)) {
            let nextBlocks: unknown[] | null = null;
            for (let j = 0; j < msgRec.content.length; j++) {
              const blk = msgRec.content[j];
              const nextBlk = omitMediaBlockBase64(blk, memo);
              if (nextBlocks !== null) {
                nextBlocks.push(nextBlk);
              } else if (nextBlk !== blk) {
                nextBlocks = msgRec.content.slice(0, j);
                nextBlocks.push(nextBlk);
              }
            }
            if (nextBlocks !== null) {
              nextMsg = { ...msgRec, content: nextBlocks };
            }
          }
          memo.set(msg, nextMsg);
        }
        if (nextMessages !== null) {
          nextMessages.push(nextMsg);
        } else if (nextMsg !== msg) {
          nextMessages = msgs.slice(0, i);
          nextMessages.push(nextMsg);
        }
      }
      memo.set(msgs, nextMessages ?? msgs);
    }
  }

  if (Array.isArray(rec.contents)) {
    nextContents = omitGeminiContentsMediaBase64(rec.contents, memo);
  }

  if (
    rec.generateContentRequest &&
    typeof rec.generateContentRequest === 'object' &&
    !Array.isArray(rec.generateContentRequest)
  ) {
    const gcr = rec.generateContentRequest as Record<string, unknown>;
    if (memo.has(gcr)) {
      const cachedGcr = memo.get(gcr) as Record<string, unknown>;
      if (cachedGcr !== gcr) nextGenerateContentRequest = cachedGcr;
    } else if (Array.isArray(gcr.contents)) {
      const nextGcrContents = omitGeminiContentsMediaBase64(gcr.contents, memo);
      if (nextGcrContents !== null) {
        nextGenerateContentRequest = { ...gcr, contents: nextGcrContents };
      }
      memo.set(gcr, nextGenerateContentRequest ?? gcr);
    }
  }

  if (nextMessages === null && nextContents === null && nextGenerateContentRequest === null) {
    memo.set(payload, payload);
    return payload;
  }

  const clonedPayload: Record<string, unknown> = { ...rec };
  if (nextMessages !== null) clonedPayload.messages = nextMessages;
  if (nextContents !== null) clonedPayload.contents = nextContents;
  if (nextGenerateContentRequest !== null) {
    clonedPayload.generateContentRequest = nextGenerateContentRequest;
  }
  memo.set(payload, clonedPayload);
  return clonedPayload;
}

/**
 * Copy-on-Write media Base64 omission for Gemini and Claude response payloads and SSE event arrays.
 */
export function omitResponseMediaBase64(
  payload: unknown,
  memo: WeakMap<object, unknown> = new WeakMap()
): unknown {
  if (!payload || typeof payload !== 'object') {
    return payload;
  }
  if (memo.has(payload)) {
    return memo.get(payload);
  }

  if (Array.isArray(payload)) {
    memo.set(payload, payload);
    let nextArr: unknown[] | null = null;
    for (let i = 0; i < payload.length; i++) {
      const item = payload[i];
      const nextItem = omitResponseMediaBase64(item, memo);
      if (nextArr !== null) {
        nextArr.push(nextItem);
      } else if (nextItem !== item) {
        nextArr = payload.slice(0, i);
        nextArr.push(nextItem);
        memo.set(payload, nextArr);
      }
    }
    return nextArr !== null ? nextArr : payload;
  }

  const rec = payload as Record<string, unknown>;
  memo.set(payload, payload);

  let nextCandidates: unknown[] | null = null;
  if (Array.isArray(rec.candidates)) {
    const candidates = rec.candidates;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      let nextCand = cand;
      if (cand && typeof cand === 'object' && !Array.isArray(cand)) {
        const candRec = cand as Record<string, unknown>;
        if (
          candRec.content &&
          typeof candRec.content === 'object' &&
          !Array.isArray(candRec.content)
        ) {
          const contentRec = candRec.content as Record<string, unknown>;
          if (Array.isArray(contentRec.parts)) {
            let nextParts: unknown[] | null = null;
            for (let j = 0; j < contentRec.parts.length; j++) {
              const part = contentRec.parts[j];
              const nextPart = omitMediaBlockBase64(part, memo);
              if (nextParts !== null) {
                nextParts.push(nextPart);
              } else if (nextPart !== part) {
                nextParts = contentRec.parts.slice(0, j);
                nextParts.push(nextPart);
              }
            }
            if (nextParts !== null) {
              nextCand = {
                ...candRec,
                content: { ...contentRec, parts: nextParts },
              };
            }
          }
        }
      }
      if (nextCandidates !== null) {
        nextCandidates.push(nextCand);
      } else if (nextCand !== cand) {
        nextCandidates = candidates.slice(0, i);
        nextCandidates.push(nextCand);
      }
    }
  }

  let nextContent: unknown[] | null = null;
  if (Array.isArray(rec.content)) {
    const blocks = rec.content;
    for (let i = 0; i < blocks.length; i++) {
      const blk = blocks[i];
      const nextBlk = omitMediaBlockBase64(blk, memo);
      if (nextContent !== null) {
        nextContent.push(nextBlk);
      } else if (nextBlk !== blk) {
        nextContent = blocks.slice(0, i);
        nextContent.push(nextBlk);
      }
    }
  }

  if (nextCandidates === null && nextContent === null) {
    return payload;
  }

  const cloned: Record<string, unknown> = { ...rec };
  if (nextCandidates !== null) cloned.candidates = nextCandidates;
  if (nextContent !== null) cloned.content = nextContent;
  memo.set(payload, cloned);
  return cloned;
}

const JSON_STATE_OBJ_START = 0;
const JSON_STATE_OBJ_KEY = 1;
const JSON_STATE_OBJ_AFTER = 2;
const JSON_STATE_ARR_START = 3;
const JSON_STATE_ARR_VALUE = 4;
const JSON_STATE_ARR_AFTER = 5;

function isJsonWhitespace(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13;
}

function isHexDigit(ch: number): boolean {
  return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 70) || (ch >= 97 && ch <= 102);
}

/**
 * Validates that a string is a structurally valid JSON object or array in O(n)
 * without calling JSON.parse or allocating object trees.
 */
export function isValidJsonStructureNoParse(str: string): boolean {
  const len = str.length;
  let pos = 0;

  const skipWs = (): void => {
    while (pos < len && isJsonWhitespace(str.charCodeAt(pos))) {
      pos++;
    }
  };

  const consumeString = (): boolean => {
    if (pos >= len || str.charCodeAt(pos) !== 34 /* '"' */) {
      return false;
    }
    pos++;
    while (pos < len) {
      const ch = str.charCodeAt(pos);
      if (ch < 0x20) {
        return false;
      }
      if (ch === 34 /* '"' */) {
        pos++;
        return true;
      }
      if (ch === 92 /* '\\' */) {
        pos++;
        if (pos >= len) return false;
        const esc = str.charCodeAt(pos++);
        if (
          esc === 34 ||
          esc === 92 ||
          esc === 47 ||
          esc === 98 ||
          esc === 102 ||
          esc === 110 ||
          esc === 114 ||
          esc === 116
        ) {
          continue;
        }
        if (esc === 117 /* 'u' */) {
          if (pos + 4 > len) return false;
          if (
            !isHexDigit(str.charCodeAt(pos)) ||
            !isHexDigit(str.charCodeAt(pos + 1)) ||
            !isHexDigit(str.charCodeAt(pos + 2)) ||
            !isHexDigit(str.charCodeAt(pos + 3))
          ) {
            return false;
          }
          pos += 4;
          continue;
        }
        return false;
      }
      pos++;
    }
    return false;
  };

  const consumeNumber = (): boolean => {
    if (pos < len && str.charCodeAt(pos) === 45 /* '-' */) {
      pos++;
    }
    if (pos >= len) return false;
    const first = str.charCodeAt(pos);
    if (first === 48 /* '0' */) {
      pos++;
      if (pos < len && str.charCodeAt(pos) >= 48 && str.charCodeAt(pos) <= 57) {
        return false;
      }
    } else if (first >= 49 && first <= 57 /* '1'-'9' */) {
      pos++;
      while (pos < len && str.charCodeAt(pos) >= 48 && str.charCodeAt(pos) <= 57) {
        pos++;
      }
    } else {
      return false;
    }

    if (pos < len && str.charCodeAt(pos) === 46 /* '.' */) {
      pos++;
      if (pos >= len || str.charCodeAt(pos) < 48 || str.charCodeAt(pos) > 57) {
        return false;
      }
      while (pos < len && str.charCodeAt(pos) >= 48 && str.charCodeAt(pos) <= 57) {
        pos++;
      }
    }

    if (pos < len && (str.charCodeAt(pos) === 101 /* 'e' */ || str.charCodeAt(pos) === 69)) {
      pos++;
      if (pos < len && (str.charCodeAt(pos) === 43 /* '+' */ || str.charCodeAt(pos) === 45)) {
        pos++;
      }
      if (pos >= len || str.charCodeAt(pos) < 48 || str.charCodeAt(pos) > 57) {
        return false;
      }
      while (pos < len && str.charCodeAt(pos) >= 48 && str.charCodeAt(pos) <= 57) {
        pos++;
      }
    }
    return true;
  };

  const consumeLiteral = (lit: string): boolean => {
    if (!str.startsWith(lit, pos)) {
      return false;
    }
    pos += lit.length;
    return true;
  };

  const stack: number[] = [];

  const consumeValue = (): boolean => {
    if (pos >= len) return false;
    const ch = str.charCodeAt(pos);
    if (ch === 123 /* '{' */) {
      pos++;
      stack.push(JSON_STATE_OBJ_START);
      return true;
    }
    if (ch === 91 /* '[' */) {
      pos++;
      stack.push(JSON_STATE_ARR_START);
      return true;
    }
    if (ch === 34 /* '"' */) {
      return consumeString();
    }
    if (ch === 116 /* 't' */) {
      return consumeLiteral('true');
    }
    if (ch === 102 /* 'f' */) {
      return consumeLiteral('false');
    }
    if (ch === 110 /* 'n' */) {
      return consumeLiteral('null');
    }
    if (ch === 45 /* '-' */ || (ch >= 48 && ch <= 57)) {
      return consumeNumber();
    }
    return false;
  };

  skipWs();
  if (pos >= len) return false;
  const rootCh = str.charCodeAt(pos);
  if (rootCh === 123 /* '{' */) {
    pos++;
    stack.push(JSON_STATE_OBJ_START);
  } else if (rootCh === 91 /* '[' */) {
    pos++;
    stack.push(JSON_STATE_ARR_START);
  } else {
    return false;
  }

  while (stack.length > 0) {
    const state = stack[stack.length - 1];
    skipWs();
    if (pos >= len) return false;
    const ch = str.charCodeAt(pos);

    if (state === JSON_STATE_OBJ_START || state === JSON_STATE_OBJ_KEY) {
      if (ch === 125 /* '}' */) {
        if (state === JSON_STATE_OBJ_KEY) return false;
        stack.pop();
        pos++;
        continue;
      }
      if (!consumeString()) return false;
      skipWs();
      if (pos >= len || str.charCodeAt(pos) !== 58 /* ':' */) return false;
      pos++;
      skipWs();
      stack[stack.length - 1] = JSON_STATE_OBJ_AFTER;
      if (!consumeValue()) return false;
    } else if (state === JSON_STATE_OBJ_AFTER) {
      if (ch === 125 /* '}' */) {
        stack.pop();
        pos++;
      } else if (ch === 44 /* ',' */) {
        stack[stack.length - 1] = JSON_STATE_OBJ_KEY;
        pos++;
      } else {
        return false;
      }
    } else if (state === JSON_STATE_ARR_START || state === JSON_STATE_ARR_VALUE) {
      if (ch === 93 /* ']' */) {
        if (state === JSON_STATE_ARR_VALUE) return false;
        stack.pop();
        pos++;
        continue;
      }
      stack[stack.length - 1] = JSON_STATE_ARR_AFTER;
      if (!consumeValue()) return false;
    } else if (state === JSON_STATE_ARR_AFTER) {
      if (ch === 93 /* ']' */) {
        stack.pop();
        pos++;
      } else if (ch === 44 /* ',' */) {
        stack[stack.length - 1] = JSON_STATE_ARR_VALUE;
        pos++;
      } else {
        return false;
      }
    }
  }

  skipWs();
  return pos === len;
}

export interface ParseSseStreamOptions {
  signal?: AbortSignal;
  chunkTimeoutMs?: number;
}

export async function parseSseStreamToEvents(
  stream: ReadableStream<Uint8Array>,
  maxEvents: number = 2000,
  options?: ParseSseStreamOptions
): Promise<unknown[]> {
  const events: unknown[] = [];
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const signal = options?.signal;
  const chunkTimeoutMs = options?.chunkTimeoutMs ?? 25_000;

  let timerId: ReturnType<typeof setTimeout> | undefined;
  let lastActivityAt = Date.now();

  const cancelReader = () => {
    reader.cancel().catch(() => {});
  };

  const scheduleTimeoutCheck = () => {
    const elapsed = Date.now() - lastActivityAt;
    const remaining = chunkTimeoutMs - elapsed;
    if (remaining <= 0) {
      cancelReader();
      return;
    }
    timerId = setTimeout(scheduleTimeoutCheck, remaining);
  };

  if (chunkTimeoutMs > 0 && Number.isFinite(chunkTimeoutMs)) {
    scheduleTimeoutCheck();
  }

  const onAbort = () => {
    cancelReader();
  };

  if (signal) {
    if (signal.aborted) {
      cancelReader();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  try {
    while (true) {
      if (signal?.aborted) {
        break;
      }

      let readResult: Awaited<ReturnType<typeof reader.read>>;
      try {
        readResult = await reader.read();
      } catch {
        // Stream aborted or cancelled by timeout
        break;
      }

      if (readResult.done) break;

      lastActivityAt = Date.now();
      buffer += decoder.decode(readResult.value, { stream: true });

      let lineStart = 0;
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf('\n', lineStart)) !== -1) {
        const rawLine = buffer.slice(lineStart, newlineIdx).trim();
        lineStart = newlineIdx + 1;
        if (rawLine.startsWith('data:')) {
          const dataStr = rawLine.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            events.push(JSON.parse(dataStr));
          } catch {
            // Non-JSON SSE data chunk ignored
          }
          if (events.length >= maxEvents) {
            cancelReader();
            break;
          }
        }
      }

      if (lineStart > 0) {
        buffer = buffer.slice(lineStart);
      }

      if (events.length >= maxEvents) {
        break;
      }
    }

    // Flush remaining buffer
    if (events.length < maxEvents) {
      buffer += decoder.decode();
      let lineStart = 0;
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf('\n', lineStart)) !== -1) {
        const rawLine = buffer.slice(lineStart, newlineIdx).trim();
        lineStart = newlineIdx + 1;
        if (rawLine.startsWith('data:')) {
          const dataStr = rawLine.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            events.push(JSON.parse(dataStr));
          } catch {
            // Non-JSON SSE data chunk ignored
          }
          if (events.length >= maxEvents) break;
        }
      }
      if (lineStart > 0) {
        buffer = buffer.slice(lineStart);
      }
      const remainingLine = buffer.trim();
      if (remainingLine.startsWith('data:') && events.length < maxEvents) {
        const dataStr = remainingLine.slice(5).trim();
        if (dataStr && dataStr !== '[DONE]') {
          try {
            events.push(JSON.parse(dataStr));
          } catch {
            // Non-JSON SSE data chunk ignored
          }
        }
      }
    }
  } catch {
    // Stream read error or client abort
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignored
    }
  }

  return events;
}

export async function collectSseStreamJsonPayload(
  stream: ReadableStream<Uint8Array>,
  maxEvents: number = 2000,
  options?: ParseSseStreamOptions
): Promise<string> {
  const rawEvents: string[] = [];
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const signal = options?.signal;
  const chunkTimeoutMs = options?.chunkTimeoutMs ?? 25_000;

  let timerId: ReturnType<typeof setTimeout> | undefined;
  let lastActivityAt = Date.now();

  const cancelReader = () => {
    reader.cancel().catch(() => {});
  };

  const scheduleTimeoutCheck = () => {
    const elapsed = Date.now() - lastActivityAt;
    const remaining = chunkTimeoutMs - elapsed;
    if (remaining <= 0) {
      cancelReader();
      return;
    }
    timerId = setTimeout(scheduleTimeoutCheck, remaining);
  };

  if (chunkTimeoutMs > 0 && Number.isFinite(chunkTimeoutMs)) {
    scheduleTimeoutCheck();
  }

  const onAbort = () => {
    cancelReader();
  };

  if (signal) {
    if (signal.aborted) {
      cancelReader();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  try {
    while (true) {
      if (signal?.aborted) {
        break;
      }

      let readResult: Awaited<ReturnType<typeof reader.read>>;
      try {
        readResult = await reader.read();
      } catch {
        // Stream aborted or cancelled by timeout
        break;
      }

      if (readResult.done) break;

      lastActivityAt = Date.now();
      buffer += decoder.decode(readResult.value, { stream: true });

      let lineStart = 0;
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf('\n', lineStart)) !== -1) {
        const rawLine = buffer.slice(lineStart, newlineIdx).trim();
        lineStart = newlineIdx + 1;
        if (rawLine.startsWith('data:')) {
          const dataStr = rawLine.slice(5).trim();
          if (dataStr && dataStr !== '[DONE]') {
            rawEvents.push(
              isValidJsonStructureNoParse(dataStr) ? dataStr : JSON.stringify({ raw: dataStr })
            );
            if (rawEvents.length >= maxEvents) {
              cancelReader();
              break;
            }
          }
        }
      }

      if (lineStart > 0) {
        buffer = buffer.slice(lineStart);
      }

      if (rawEvents.length >= maxEvents) {
        break;
      }
    }

    // Flush remaining buffer
    if (rawEvents.length < maxEvents) {
      buffer += decoder.decode();
      let lineStart = 0;
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf('\n', lineStart)) !== -1) {
        const rawLine = buffer.slice(lineStart, newlineIdx).trim();
        lineStart = newlineIdx + 1;
        if (rawLine.startsWith('data:')) {
          const dataStr = rawLine.slice(5).trim();
          if (dataStr && dataStr !== '[DONE]') {
            rawEvents.push(
              isValidJsonStructureNoParse(dataStr) ? dataStr : JSON.stringify({ raw: dataStr })
            );
            if (rawEvents.length >= maxEvents) break;
          }
        }
      }
      if (lineStart > 0) {
        buffer = buffer.slice(lineStart);
      }
      const remainingLine = buffer.trim();
      if (remainingLine.startsWith('data:') && rawEvents.length < maxEvents) {
        const dataStr = remainingLine.slice(5).trim();
        if (dataStr && dataStr !== '[DONE]') {
          rawEvents.push(
            isValidJsonStructureNoParse(dataStr) ? dataStr : JSON.stringify({ raw: dataStr })
          );
        }
      }
    }
  } catch {
    // Stream read error or client abort
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignored
    }
  }

  return '[' + rawEvents.join(',') + ']';
}

export function resolveDynamicBucketMinutes(spanMinutes: number): number {
  if (!Number.isFinite(spanMinutes) || spanMinutes <= 20) return 1;
  if (spanMinutes <= 90) return 5;
  if (spanMinutes <= 180) return 10;
  if (spanMinutes <= 360) return 30;
  return 60;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

export function getSharedDateTimeFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const cacheKey = `${locale}:${JSON.stringify(options)}`;
  let formatter = formatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    formatterCache.set(cacheKey, formatter);
  }
  return formatter;
}

export function serializePayloadOnce(val: unknown): { json: string; size: number } {
  if (val === undefined || val === null) {
    return { json: 'null', size: 0 };
  }
  if (typeof val === 'string') {
    try {
      const json = JSON.stringify(val);
      return { json, size: val.length };
    } catch {
      return { json: 'null', size: 0 };
    }
  }
  try {
    const json = JSON.stringify(val);
    return { json, size: json.length };
  } catch {
    return { json: 'null', size: 0 };
  }
}

const RAW_MEDIA_HINT_RE = /"(?:base64|inlineData|inline_data)"/;
const SENSITIVE_DATA_HINT_RE =
  /[?&]key=|bearer\s|"(?:apikey|api_key|x-goog-api-key|x-api-key|authorization|x-admin-key)"\s*:/i;

function ensureSafeSerializedJson(raw: string, forceValidateDepth: boolean): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'null';
  }
  const isBracketed =
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'));
  if (!isBracketed) {
    return JSON.stringify({ raw });
  }
  if ((forceValidateDepth || trimmed.length <= 65_536) && !isValidJsonStructureNoParse(trimmed)) {
    return JSON.stringify({ raw });
  }
  return trimmed;
}

function applyHintGatedSanitization(
  serialized: { json: string; size: number },
  obj: unknown
): { result: { json: string; size: number }; sanitizedObj: unknown; changed: boolean } {
  if (
    !serialized.json ||
    serialized.json === 'null' ||
    !SENSITIVE_DATA_HINT_RE.test(serialized.json)
  ) {
    return { result: serialized, sanitizedObj: obj, changed: false };
  }

  try {
    const target = obj !== null && obj !== undefined ? obj : JSON.parse(serialized.json);
    if (target !== null && target !== undefined && typeof target === 'object') {
      const sanitized = sanitizeData(target);
      if (sanitized !== target) {
        const json = JSON.stringify(sanitized);
        return {
          result: { json, size: json.length },
          sanitizedObj: sanitized,
          changed: true,
        };
      }
      return { result: serialized, sanitizedObj: obj, changed: false };
    }
  } catch {
    // Fall through to raw string redaction when serialized text is non-JSON or malformed
  }

  const fallbackJson = serialized.json
    .replace(/([?&]key=)[^&\s"\\]+/gi, '$1***')
    .replace(/(bearer\s+)[A-Za-z0-9_\-\.]+/gi, '$1***');
  if (fallbackJson !== serialized.json) {
    return {
      result: { json: fallbackJson, size: fallbackJson.length },
      sanitizedObj: obj,
      changed: true,
    };
  }

  return { result: serialized, sanitizedObj: obj, changed: false };
}

export class PayloadLogger {
  private static d1InitPromises = new WeakMap<D1Database, Promise<void>>();
  private d1SchemaInitializedPromise: Promise<void> | null = null;
  private memoryStore: LogDetailRecord[] = [];
  private statsCache = new Map<string, { timestamp: number; data: StatsResult }>();
  private inFlightStats = new Map<string, Promise<StatsResult>>();
  private static readonly STATS_CACHE_TTL_MS = 3000;

  public clearStatsCache(): void {
    this.statsCache.clear();
    this.inFlightStats.clear();
  }

  public resetMemoryStore(): void {
    this.memoryStore = [];
    this.clearStatsCache();
    this.d1SchemaInitializedPromise = null;
  }

  private async ensureD1Schema(db: D1Database): Promise<void> {
    if (this.d1SchemaInitializedPromise) {
      await this.d1SchemaInitializedPromise;
      return;
    }

    let initPromise = PayloadLogger.d1InitPromises.get(db);
    if (!initPromise) {
      initPromise = (async () => {
        let existingColumns: string[] = [];
        try {
          const tableInfo = await db
            .prepare('PRAGMA table_info(request_logs)')
            .all<{ name: string }>();
          existingColumns = (tableInfo?.results || []).map((col) => col.name);
          if (existingColumns.length > 0 && !existingColumns.includes('r2_key')) {
            await db.prepare('DROP TABLE IF EXISTS request_logs').run();
            existingColumns = [];
          }
        } catch {
          // Table may not exist yet or mock doesn't support PRAGMA
        }

        const createTableSql =
          "CREATE TABLE IF NOT EXISTS request_logs (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, date TEXT NOT NULL, hour TEXT NOT NULL, filename TEXT NOT NULL, r2_key TEXT NOT NULL, protocol TEXT NOT NULL DEFAULT 'claude', req_path TEXT, method TEXT NOT NULL DEFAULT 'POST', status INTEGER NOT NULL, duration_ms INTEGER, original_model TEXT, target_model TEXT, is_stream INTEGER NOT NULL DEFAULT 0, client_key_masked TEXT, server_index INTEGER, server_name TEXT, req_size INTEGER DEFAULT 0, res_size INTEGER DEFAULT 0, input_tokens INTEGER, output_tokens INTEGER, thoughts_tokens INTEGER, cached_tokens INTEGER, total_tokens INTEGER)";
        const createIdxDateHourSql =
          'CREATE INDEX IF NOT EXISTS idx_request_logs_date_hour_ts ON request_logs(date DESC, hour DESC, timestamp DESC)';
        const createIdxLookupSql =
          'CREATE UNIQUE INDEX IF NOT EXISTS idx_request_logs_lookup ON request_logs(date, hour, filename)';

        const alterStatements: string[] = [];
        if (existingColumns.length > 0 && existingColumns.includes('r2_key')) {
          for (const col of TOKEN_COLUMNS) {
            if (!existingColumns.includes(col)) {
              alterStatements.push(`ALTER TABLE request_logs ADD COLUMN ${col} INTEGER`);
            }
          }
        }

        if (typeof db.batch === 'function') {
          await db.batch([
            db.prepare(createTableSql),
            ...alterStatements.map((sql) => db.prepare(sql)),
            db.prepare(createIdxDateHourSql),
            db.prepare(createIdxLookupSql),
          ]);
        } else {
          await db.prepare(createTableSql).run();
          for (const sql of alterStatements) {
            await db.prepare(sql).run();
          }
          await db.prepare(createIdxDateHourSql).run();
          await db.prepare(createIdxLookupSql).run();
        }
      })();

      PayloadLogger.d1InitPromises.set(db, initPromise);
    }

    this.d1SchemaInitializedPromise = initPromise;

    try {
      await initPromise;
    } catch (err) {
      PayloadLogger.d1InitPromises.delete(db);
      this.d1SchemaInitializedPromise = null;
      throw err;
    }
  }

  public async saveTransaction(env: Env | undefined, params: SaveTransactionParams): Promise<void> {
    try {
      const timeZone = params.timeZone || 'Asia/Shanghai';
      const formatter = getSharedDateTimeFormatter('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });

      const parts = formatter.formatToParts(new Date());
      const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
      const year = getPart('year');
      const month = getPart('month');
      const day = getPart('day');
      let hour = getPart('hour');
      if (hour === '24') hour = '00';
      const minStr = getPart('minute').padStart(2, '0');
      const secStr = getPart('second').padStart(2, '0');

      const dateStr = `${year}-${month}-${day}`;
      const hourStr = hour;
      const txId = params.transactionId || crypto.randomUUID();
      const filename = `${minStr}${secStr}_${txId}.json`;
      const r2Key = `logs/${dateStr}/${hourStr}/${filename}`;
      const timestamp = new Date().toISOString();
      const method = params.method || 'POST';

      const resRecord =
        params.response && typeof params.response === 'object'
          ? (params.response as Record<string, unknown>)
          : null;
      const resolvedStatus =
        params.status !== undefined
          ? params.status
          : resRecord && (resRecord.error || resRecord.type === 'error')
            ? 500
            : 200;

      const reqRecord =
        params.clientRequest && typeof params.clientRequest === 'object'
          ? (params.clientRequest as Record<string, unknown>)
          : null;
      const upReqRecord =
        params.upstreamRequest && typeof params.upstreamRequest === 'object'
          ? (params.upstreamRequest as Record<string, unknown>)
          : null;

      const isStream = params.isStream !== undefined ? params.isStream : Boolean(reqRecord?.stream);

      const durationMs =
        params.durationMs !== undefined && params.durationMs !== null ? params.durationMs : null;

      const serverIndex =
        typeof params.serverIndex === 'number' && !isNaN(params.serverIndex)
          ? params.serverIndex
          : null;

      const serverName = params.serverName || null;

      const protocol: LogProtocol =
        params.protocol ||
        (params.reqPath?.startsWith('/v1beta') || params.reqPath?.startsWith('/v1/models')
          ? 'gemini'
          : 'claude');

      const reqModel = typeof reqRecord?.model === 'string' ? reqRecord.model : null;
      const upReqModel = typeof upReqRecord?.model === 'string' ? upReqRecord.model : null;

      const originalModel =
        params.originalModel ||
        reqModel ||
        upReqModel ||
        (params.reqPath ? params.reqPath.match(/models\/([^:/?]+)/)?.[1] || null : null) ||
        null;

      const targetModel = params.targetModel || upReqModel || originalModel;

      const account = params.account || null;

      let mediaMemo: WeakMap<object, unknown> | null = null;
      const getMediaMemo = () => {
        if (!mediaMemo) {
          mediaMemo = new WeakMap<object, unknown>();
        }
        return mediaMemo;
      };

      const skipClientMediaOmit =
        typeof params.clientRequestSerialized === 'string' &&
        params.clientRequestSerialized.length > 0 &&
        !RAW_MEDIA_HINT_RE.test(params.clientRequestSerialized);

      let clientRequest: unknown;
      if (skipClientMediaOmit) {
        clientRequest = params.clientRequest ?? null;
      } else if (
        (params.clientRequest === undefined || params.clientRequest === null) &&
        typeof params.clientRequestSerialized === 'string' &&
        params.clientRequestSerialized.length > 0
      ) {
        let omittedFromRaw: unknown = null;
        try {
          const parsedRaw = JSON.parse(params.clientRequestSerialized);
          const omitted = omitRequestMediaBase64(parsedRaw, getMediaMemo());
          if (omitted !== parsedRaw) {
            omittedFromRaw = omitted;
          }
        } catch {
          // Malformed serialized JSON will be wrapped safely by ensureSafeSerializedJson
        }
        clientRequest = omittedFromRaw;
      } else {
        clientRequest = omitRequestMediaBase64(params.clientRequest, getMediaMemo()) ?? null;
      }

      const skipUpstreamMediaOmit =
        typeof params.upstreamRequestSerialized === 'string' &&
        params.upstreamRequestSerialized.length > 0 &&
        !RAW_MEDIA_HINT_RE.test(params.upstreamRequestSerialized);

      let upstreamRequest: unknown;
      if (skipUpstreamMediaOmit) {
        upstreamRequest = params.upstreamRequest ?? null;
      } else if (
        (params.upstreamRequest === undefined || params.upstreamRequest === null) &&
        typeof params.upstreamRequestSerialized === 'string' &&
        params.upstreamRequestSerialized.length > 0
      ) {
        if (
          params.upstreamRequestSerialized === params.clientRequestSerialized &&
          clientRequest !== null
        ) {
          upstreamRequest = clientRequest;
        } else {
          let omittedFromRaw: unknown = null;
          try {
            const parsedRaw = JSON.parse(params.upstreamRequestSerialized);
            const omitted = omitRequestMediaBase64(parsedRaw, getMediaMemo());
            if (omitted !== parsedRaw) {
              omittedFromRaw = omitted;
            }
          } catch {
            // Malformed serialized JSON will be wrapped safely by ensureSafeSerializedJson
          }
          upstreamRequest = omittedFromRaw;
        }
      } else {
        upstreamRequest = omitRequestMediaBase64(params.upstreamRequest, getMediaMemo()) ?? null;
      }

      let response: unknown = params.response ?? null;

      const canReuseClientSerialized =
        typeof params.clientRequestSerialized === 'string' &&
        params.clientRequestSerialized.length > 0 &&
        clientRequest === (params.clientRequest ?? null);

      const canReuseUpstreamSerialized =
        typeof params.upstreamRequestSerialized === 'string' &&
        params.upstreamRequestSerialized.length > 0 &&
        upstreamRequest === (params.upstreamRequest ?? null);

      const forceValidateDepth = resolvedStatus === 400;

      let clientReqResult: { json: string; size: number };
      let upstreamReqResult: { json: string; size: number };

      if (canReuseClientSerialized) {
        const safeJson = ensureSafeSerializedJson(
          params.clientRequestSerialized!,
          forceValidateDepth
        );
        clientReqResult = {
          json: safeJson,
          size: safeJson.length,
        };
      } else if (
        clientRequest !== null &&
        clientRequest === upstreamRequest &&
        canReuseUpstreamSerialized
      ) {
        const safeJson = ensureSafeSerializedJson(
          params.upstreamRequestSerialized!,
          forceValidateDepth
        );
        clientReqResult = {
          json: safeJson,
          size: safeJson.length,
        };
      } else {
        clientReqResult = serializePayloadOnce(clientRequest);
      }

      if (canReuseUpstreamSerialized) {
        const safeJson = ensureSafeSerializedJson(
          params.upstreamRequestSerialized!,
          forceValidateDepth
        );
        upstreamReqResult = {
          json: safeJson,
          size: safeJson.length,
        };
      } else if (
        upstreamRequest !== null &&
        upstreamRequest === clientRequest &&
        canReuseClientSerialized
      ) {
        const safeJson = ensureSafeSerializedJson(
          params.clientRequestSerialized!,
          forceValidateDepth
        );
        upstreamReqResult = {
          json: safeJson,
          size: safeJson.length,
        };
      } else if (upstreamRequest === clientRequest && clientRequest !== null) {
        upstreamReqResult = clientReqResult;
      } else {
        upstreamReqResult = serializePayloadOnce(upstreamRequest);
      }

      let resResult: { json: string; size: number };
      if (typeof params.responseSerialized === 'string' && params.responseSerialized.length > 0) {
        const safeJson = ensureSafeSerializedJson(params.responseSerialized, forceValidateDepth);
        resResult = {
          json: safeJson,
          size: safeJson.length,
        };
      } else {
        resResult = serializePayloadOnce(response);
      }

      const clientSharedWithUpstream = upstreamRequest === clientRequest && clientRequest !== null;
      const clientSanitized = applyHintGatedSanitization(clientReqResult, clientRequest);
      clientReqResult = clientSanitized.result;
      if (clientSanitized.changed) {
        clientRequest = clientSanitized.sanitizedObj;
      }

      if (clientSharedWithUpstream) {
        upstreamReqResult = clientReqResult;
        upstreamRequest = clientRequest;
      } else {
        const upstreamSanitized = applyHintGatedSanitization(upstreamReqResult, upstreamRequest);
        upstreamReqResult = upstreamSanitized.result;
        if (upstreamSanitized.changed) {
          upstreamRequest = upstreamSanitized.sanitizedObj;
        }
      }

      const resSanitized = applyHintGatedSanitization(resResult, response);
      resResult = resSanitized.result;
      if (resSanitized.changed) {
        response = resSanitized.sanitizedObj;
      }

      const reqSize =
        clientReqResult.json !== 'null' ? clientReqResult.size : upstreamReqResult.size;
      const resSize = resResult.size;

      let tokenUsage: TokenUsage | null = null;
      if (params.tokenUsage !== undefined) {
        tokenUsage = normalizeTokenUsage(params.tokenUsage);
      } else if (
        resolvedStatus >= 200 &&
        resolvedStatus < 300 &&
        params.response !== null &&
        params.response !== undefined
      ) {
        tokenUsage = extractTokenUsageFromResponse(params.response);
      } else if (
        resolvedStatus >= 200 &&
        resolvedStatus < 300 &&
        typeof params.responseSerialized === 'string' &&
        params.responseSerialized.length > 0 &&
        (params.responseSerialized.includes('"usageMetadata"') ||
          params.responseSerialized.includes('"usage"'))
      ) {
        try {
          tokenUsage = extractTokenUsageFromResponse(JSON.parse(params.responseSerialized));
        } catch {
          tokenUsage = null;
        }
      }

      const memoryRecord: LogDetailRecord = {
        id: txId,
        timestamp,
        date: dateStr,
        hour: hourStr,
        filename,
        protocol,
        reqPath: params.reqPath || null,
        method,
        status: resolvedStatus,
        durationMs,
        isStream,
        originalModel,
        targetModel,
        account,
        serverIndex,
        serverName,
        reqSize,
        resSize,
        tokenUsage,
        clientRequest,
        upstreamRequest,
        response,
      };

      const db = env?.DB ?? env?.LOGS_DB;
      const bucket = env?.STORAGE_BUCKET;

      let r2WriteFailed = false;
      const tasks: Promise<unknown>[] = [];

      if (bucket) {
        const metadataOnly = {
          id: txId,
          timestamp,
          date: dateStr,
          hour: hourStr,
          filename,
          protocol,
          reqPath: params.reqPath || null,
          method,
          status: resolvedStatus,
          durationMs,
          isStream,
          originalModel,
          targetModel,
          account,
          serverIndex,
          serverName,
          reqSize,
          resSize,
          tokenUsage,
        };
        const metaStr = JSON.stringify(metadataOnly);
        const r2Json = `${metaStr.slice(0, -1)},"clientRequest":${clientReqResult.json},"upstreamRequest":${upstreamReqResult.json},"response":${resResult.json}}`;

        tasks.push(
          bucket
            .put(r2Key, r2Json, {
              httpMetadata: { contentType: 'application/json' },
            })
            .catch((err) => {
              r2WriteFailed = true;
              console.error('[PayloadLogger] R2 put failed:', err);
            })
        );
      }

      if (db) {
        tasks.push(
          (async () => {
            try {
              await this.ensureD1Schema(db);
              await db
                .prepare(
                  `INSERT INTO request_logs (
                    id, timestamp, date, hour, filename, r2_key, protocol, req_path, method, status,
                    duration_ms, original_model, target_model, is_stream, client_key_masked, server_index,
                    server_name, req_size, res_size, input_tokens, output_tokens, thoughts_tokens,
                    cached_tokens, total_tokens
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .bind(
                  txId,
                  timestamp,
                  dateStr,
                  hourStr,
                  filename,
                  r2Key,
                  protocol,
                  params.reqPath || null,
                  method,
                  resolvedStatus,
                  durationMs,
                  originalModel,
                  targetModel,
                  isStream ? 1 : 0,
                  account,
                  serverIndex,
                  serverName,
                  reqSize,
                  resSize,
                  tokenUsage?.inputTokens ?? null,
                  tokenUsage?.outputTokens ?? null,
                  tokenUsage?.thoughtsTokens ?? null,
                  tokenUsage?.cachedTokens ?? null,
                  tokenUsage?.totalTokens ?? null
                )
                .run();
            } catch (err) {
              console.error('[PayloadLogger] D1 insert failed:', err);
            }
          })()
        );
      }

      if (tasks.length > 0) {
        await Promise.all(tasks);
      }

      if (!bucket || r2WriteFailed) {
        if (memoryRecord.clientRequest === null && clientReqResult.json !== 'null') {
          try {
            memoryRecord.clientRequest = JSON.parse(clientReqResult.json);
          } catch {
            memoryRecord.clientRequest = clientReqResult.json;
          }
        }
        if (memoryRecord.upstreamRequest === null && upstreamReqResult.json !== 'null') {
          try {
            memoryRecord.upstreamRequest = JSON.parse(upstreamReqResult.json);
          } catch {
            memoryRecord.upstreamRequest = upstreamReqResult.json;
          }
        }
        if (memoryRecord.response === null && resResult.json !== 'null') {
          try {
            memoryRecord.response = JSON.parse(resResult.json);
          } catch {
            memoryRecord.response = resResult.json;
          }
        }
        this.memoryStore.unshift(memoryRecord);
        if (this.memoryStore.length > 200) {
          this.memoryStore.length = 200;
        }
      }
    } catch (err) {
      console.error('[PayloadLogger] saveTransaction failed:', err);
    }
  }

  public async listLogs(
    env: Env | undefined,
    page: number = 1,
    limit: number = 50,
    filterDate?: string,
    filterHour?: string
  ): Promise<{
    tree: LogTreeStructure;
    hourCount: number;
    total: number;
    page: number;
    limit: number;
    logs: LogItem[];
  }> {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const safePage = Math.max(1, page);
    const db = env?.DB ?? env?.LOGS_DB;

    if (db) {
      await this.ensureD1Schema(db);

      // 1. Build tree structure
      const treeRes = await db
        .prepare(
          `SELECT date, hour, COUNT(*) as count FROM request_logs GROUP BY date, hour ORDER BY date DESC, hour DESC`
        )
        .all<{ date: string; hour: string; count: number }>();

      const tree: LogTreeStructure = {};
      const datesList: string[] = [];
      for (const row of treeRes.results || []) {
        if (!tree[row.date]) {
          tree[row.date] = {};
          datesList.push(row.date);
        }
        tree[row.date][row.hour] = (tree[row.date][row.hour] || 0) + row.count;
      }

      // Determine targetDate and targetHour
      let targetDate = filterDate;
      let targetHour = filterHour;

      if (!targetDate && datesList.length > 0) {
        targetDate = datesList[0];
      }

      if (targetDate && (!targetHour || targetHour === '')) {
        const hours = Object.keys(tree[targetDate] || {}).sort(
          (a, b) => parseInt(b, 10) - parseInt(a, 10)
        );
        if (hours.length > 0) {
          targetHour = hours[0];
        }
      }

      if (!targetDate) {
        return {
          tree,
          hourCount: 0,
          total: 0,
          page: safePage,
          limit: safeLimit,
          logs: [],
        };
      }

      const isAllHours = targetHour === 'all' || !targetHour;

      // 2. Count matching rows directly from tree
      const dateHours = tree[targetDate] || {};
      const total = isAllHours
        ? Object.values(dateHours).reduce((sum, c) => sum + c, 0)
        : dateHours[targetHour!] || 0;
      const hourCount = total;

      // 3. Paginated query with selective column projection
      let effectivePage = safePage;
      if (total > 0 && (safePage - 1) * safeLimit >= total) {
        effectivePage = Math.max(1, Math.ceil(total / safeLimit));
      }
      const offset = (effectivePage - 1) * safeLimit;
      const query = isAllHours
        ? `SELECT id, timestamp, date, hour, filename, r2_key as r2Key, protocol, req_path as reqPath, method, status, duration_ms as durationMs, original_model as originalModel, target_model as targetModel, is_stream as isStream, client_key_masked as account, server_index as serverIndex, server_name as serverName, req_size as reqSize, res_size as resSize, input_tokens as inputTokens, output_tokens as outputTokens, thoughts_tokens as thoughtsTokens, cached_tokens as cachedTokens, total_tokens as totalTokens FROM request_logs WHERE date = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?`
        : `SELECT id, timestamp, date, hour, filename, r2_key as r2Key, protocol, req_path as reqPath, method, status, duration_ms as durationMs, original_model as originalModel, target_model as targetModel, is_stream as isStream, client_key_masked as account, server_index as serverIndex, server_name as serverName, req_size as reqSize, res_size as resSize, input_tokens as inputTokens, output_tokens as outputTokens, thoughts_tokens as thoughtsTokens, cached_tokens as cachedTokens, total_tokens as totalTokens FROM request_logs WHERE date = ? AND hour = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?`;

      const stmt = isAllHours
        ? db.prepare(query).bind(targetDate, safeLimit, offset)
        : db.prepare(query).bind(targetDate, targetHour, safeLimit, offset);

      const logsRes = await stmt.all<any>();
      const logs: LogItem[] = (logsRes.results || []).map((row) => ({
        id: row.id,
        date: row.date,
        hour: row.hour,
        filename: row.filename,
        path: `${row.date}/${row.hour}/${row.filename}`,
        reqPath: row.reqPath,
        method: row.method || 'POST',
        timestamp: row.timestamp,
        status: row.status,
        isStream: Boolean(row.isStream),
        duration: row.durationMs ?? row.duration ?? null,
        durationMs: row.durationMs ?? row.duration ?? null,
        model: row.targetModel || row.originalModel || row.model || null,
        originalModel: row.originalModel || null,
        targetModel: row.targetModel || null,
        account: row.account,
        serverIndex: row.serverIndex,
        serverName: row.serverName || null,
        protocol: row.protocol || 'claude',
        r2Key: row.r2Key || `logs/${row.date}/${row.hour}/${row.filename}`,
        reqSize: row.reqSize || 0,
        resSize: row.resSize || 0,
        inputTokens: toNonNegIntOrNull(row.inputTokens),
        outputTokens: toNonNegIntOrNull(row.outputTokens),
        thoughtsTokens: toNonNegIntOrNull(row.thoughtsTokens),
        cachedTokens: toNonNegIntOrNull(row.cachedTokens),
        totalTokens: toNonNegIntOrNull(row.totalTokens),
      }));

      return {
        tree,
        hourCount,
        total,
        page: effectivePage,
        limit: safeLimit,
        logs,
      };
    }

    // In-memory fallback
    const tree: LogTreeStructure = {};
    const datesList: string[] = [];

    for (const record of this.memoryStore) {
      if (!tree[record.date]) {
        tree[record.date] = {};
        datesList.push(record.date);
      }
      tree[record.date][record.hour] = (tree[record.date][record.hour] || 0) + 1;
    }

    let targetDate = filterDate;
    let targetHour = filterHour;

    if (!targetDate && datesList.length > 0) {
      targetDate = datesList[0];
    }

    if (targetDate && (!targetHour || targetHour === '')) {
      const hours = Object.keys(tree[targetDate] || {}).sort(
        (a, b) => parseInt(b, 10) - parseInt(a, 10)
      );
      if (hours.length > 0) {
        targetHour = hours[0];
      }
    }

    if (!targetDate) {
      return {
        tree,
        hourCount: 0,
        total: 0,
        page: safePage,
        limit: safeLimit,
        logs: [],
      };
    }

    const isAllHours = targetHour === 'all' || !targetHour;
    const filtered = this.memoryStore.filter((r) => {
      if (r.date !== targetDate) return false;
      if (!isAllHours && r.hour !== targetHour) return false;
      return true;
    });

    const total = filtered.length;
    const hourCount = isAllHours ? total : tree[targetDate]?.[targetHour!] || 0;

    let effectivePage = safePage;
    if (total > 0 && (safePage - 1) * safeLimit >= total) {
      effectivePage = Math.max(1, Math.ceil(total / safeLimit));
    }

    const offset = (effectivePage - 1) * safeLimit;
    const pagedRecords = filtered.slice(offset, offset + safeLimit);

    const logs: LogItem[] = pagedRecords.map((r) => ({
      id: r.id,
      date: r.date,
      hour: r.hour,
      filename: r.filename,
      path: `${r.date}/${r.hour}/${r.filename}`,
      reqPath: r.reqPath,
      method: r.method,
      timestamp: r.timestamp,
      status: r.status,
      isStream: r.isStream,
      duration: r.durationMs ?? null,
      durationMs: r.durationMs ?? null,
      model: r.targetModel || r.originalModel || null,
      originalModel: r.originalModel || null,
      targetModel: r.targetModel || null,
      account: r.account,
      serverIndex: r.serverIndex,
      serverName: r.serverName || null,
      protocol: r.protocol,
      r2Key: `logs/${r.date}/${r.hour}/${r.filename}`,
      reqSize: r.reqSize,
      resSize: r.resSize,
      inputTokens: toNonNegIntOrNull(r.tokenUsage?.inputTokens),
      outputTokens: toNonNegIntOrNull(r.tokenUsage?.outputTokens),
      thoughtsTokens: toNonNegIntOrNull(r.tokenUsage?.thoughtsTokens),
      cachedTokens: toNonNegIntOrNull(r.tokenUsage?.cachedTokens),
      totalTokens: toNonNegIntOrNull(r.tokenUsage?.totalTokens),
    }));

    return {
      tree,
      hourCount,
      total,
      page: effectivePage,
      limit: safeLimit,
      logs,
    };
  }

  public async getLogDetailStream(
    env: Env | undefined,
    date: string,
    hour: string,
    filename: string
  ): Promise<ReadableStream<Uint8Array> | null> {
    const bucket = env?.STORAGE_BUCKET;
    if (!bucket) return null;
    const r2Key = `logs/${date}/${hour}/${filename}`;
    try {
      const obj = await bucket.get(r2Key);
      if (obj && obj.body) {
        return obj.body;
      }
    } catch (err) {
      console.error('[PayloadLogger] error streaming detail from R2:', err);
    }
    return null;
  }

  public async getLogDetail(
    env: Env | undefined,
    date: string,
    hour: string,
    filename: string
  ): Promise<LogDetailRecord | null> {
    const db = env?.DB ?? env?.LOGS_DB;
    const bucket = env?.STORAGE_BUCKET;
    const r2Key = `logs/${date}/${hour}/${filename}`;

    // 1. Try reading full payload from R2
    if (bucket) {
      try {
        const obj = await bucket.get(r2Key);
        if (obj) {
          const text = await obj.text();
          const parsed = JSON.parse(text) as R2TransactionPayload;
          const isStream = Boolean(parsed.isStream);
          return {
            id: parsed.id,
            timestamp: parsed.timestamp,
            date: parsed.date,
            hour: parsed.hour,
            filename: parsed.filename,
            protocol: parsed.protocol || 'claude',
            reqPath: parsed.reqPath,
            method: parsed.method || 'POST',
            status: parsed.status,
            durationMs: parsed.durationMs ?? null,
            isStream,
            originalModel: parsed.originalModel ?? null,
            targetModel: parsed.targetModel ?? null,
            account: parsed.account ?? null,
            serverIndex: parsed.serverIndex ?? null,
            serverName: parsed.serverName ?? null,
            reqSize: parsed.reqSize || 0,
            resSize: parsed.resSize || 0,
            tokenUsage: normalizeTokenUsage(parsed.tokenUsage),
            clientRequest: parsed.clientRequest ?? null,
            upstreamRequest: parsed.upstreamRequest ?? null,
            response: parsed.response ?? null,
          };
        }
      } catch (err) {
        console.error('[PayloadLogger] error fetching detail from R2:', err);
      }
    }

    // 2. If R2 object wasn't found or bucket unbound, check D1 index
    if (db) {
      await this.ensureD1Schema(db);
      const row = await db
        .prepare(`SELECT * FROM request_logs WHERE date = ? AND hour = ? AND filename = ? LIMIT 1`)
        .bind(date, hour, filename)
        .first<Record<string, unknown>>();

      if (!row) {
        const mem = this.memoryStore.find(
          (r) => r.date === date && r.hour === hour && r.filename === filename
        );
        if (!mem) return null;
        return structuredClone ? structuredClone(mem) : JSON.parse(JSON.stringify(mem));
      }

      const mem = this.memoryStore.find(
        (r) => r.date === date && r.hour === hour && r.filename === filename
      );

      const parseJsonSafe = (raw: unknown): unknown => {
        if (!raw) return null;
        if (typeof raw === 'object') return raw;
        if (typeof raw === 'string') {
          try {
            return JSON.parse(raw);
          } catch {
            return raw;
          }
        }
        return raw;
      };

      const isStream = Boolean(row.is_stream);
      const clientReq = mem?.clientRequest ?? parseJsonSafe(row.client_req);
      const upstreamReq = mem?.upstreamRequest ?? parseJsonSafe(row.gem_req);
      const responsePayload = mem?.response ?? parseJsonSafe(row.claude_res ?? row.gem_res);

      return {
        id: String(row.id || ''),
        timestamp: String(row.timestamp || ''),
        date: String(row.date || date),
        hour: String(row.hour || hour),
        filename: String(row.filename || filename),
        protocol: (row.protocol as LogProtocol) || 'claude',
        reqPath: typeof row.req_path === 'string' ? row.req_path : null,
        method: typeof row.method === 'string' ? row.method : 'POST',
        status: typeof row.status === 'number' ? row.status : 200,
        durationMs:
          typeof row.duration_ms === 'number'
            ? row.duration_ms
            : typeof row.duration === 'number'
              ? row.duration
              : null,
        isStream,
        originalModel: typeof row.original_model === 'string' ? row.original_model : null,
        targetModel: typeof row.target_model === 'string' ? row.target_model : null,
        account:
          typeof row.client_key_masked === 'string'
            ? row.client_key_masked
            : typeof row.account === 'string'
              ? row.account
              : null,
        serverIndex: typeof row.server_index === 'number' ? row.server_index : null,
        serverName: typeof row.server_name === 'string' ? row.server_name : null,
        reqSize: typeof row.req_size === 'number' ? row.req_size : 0,
        resSize: typeof row.res_size === 'number' ? row.res_size : 0,
        tokenUsage: mem?.tokenUsage ?? toTokenUsageFromD1Row(row),
        clientRequest: clientReq,
        upstreamRequest: upstreamReq,
        response: responsePayload,
      };
    }

    // 3. Fallback to memoryStore when both DB and STORAGE_BUCKET are unbound
    const found = this.memoryStore.find(
      (r) => r.date === date && r.hour === hour && r.filename === filename
    );

    if (!found) return null;
    return structuredClone ? structuredClone(found) : JSON.parse(JSON.stringify(found));
  }

  private async deleteR2Objects(
    bucket: R2Bucket,
    prefix: string,
    filterFn?: (key: string) => boolean,
    maxPages: number = 10
  ): Promise<number> {
    let deletedCount = 0;
    let truncated = true;
    let cursor: string | undefined = undefined;
    let pages = 0;

    while (truncated && pages < maxPages) {
      pages++;
      const listRes: R2Objects = await bucket.list({ prefix, cursor, limit: 500 });
      const keysToDelete: string[] = [];

      for (const obj of listRes.objects) {
        if (!filterFn || filterFn(obj.key)) {
          keysToDelete.push(obj.key);
        }
      }

      if (keysToDelete.length > 0) {
        await bucket.delete(keysToDelete);
        deletedCount += keysToDelete.length;
      }

      truncated = listRes.truncated;
      cursor = listRes.truncated ? listRes.cursor : undefined;
    }

    return deletedCount;
  }

  public async clearLogs(env: Env | undefined, date?: string): Promise<{ deleted: number }> {
    this.clearStatsCache();
    const db = env?.DB ?? env?.LOGS_DB;
    const bucket = env?.STORAGE_BUCKET;

    let deleted = 0;
    if (db) {
      await this.ensureD1Schema(db);
      if (date) {
        const res = await db.prepare(`DELETE FROM request_logs WHERE date = ?`).bind(date).run();
        deleted = res.meta?.changes ?? 0;
      } else {
        const res = await db.prepare(`DELETE FROM request_logs`).run();
        deleted = res.meta?.changes ?? 0;
      }
    } else {
      if (date) {
        const before = this.memoryStore.length;
        this.memoryStore = this.memoryStore.filter((r) => r.date !== date);
        deleted = before - this.memoryStore.length;
      } else {
        deleted = this.memoryStore.length;
        this.memoryStore = [];
      }
    }

    if (bucket) {
      const dirBucket = bucket as DirectoryAwareR2Bucket;
      if (typeof dirBucket.deletePrefixDirectory === 'function') {
        await dirBucket.deletePrefixDirectory(date ? `logs/${date}/` : 'logs/');
      } else {
        const prefix = date ? `logs/${date}/` : 'logs/';
        await this.deleteR2Objects(bucket, prefix);
      }
    }

    return { deleted };
  }

  public async cleanupExpiredLogs(
    env: Env | undefined,
    retentionDays: number,
    timeZone: string = 'Asia/Shanghai'
  ): Promise<number> {
    if (!retentionDays || retentionDays <= 0) return 0;

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

    const formatter = getSharedDateTimeFormatter('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const parts = formatter.formatToParts(cutoffDate);
    const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const cutoffStr = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;

    const db = env?.DB ?? env?.LOGS_DB;
    const bucket = env?.STORAGE_BUCKET;

    let deletedCount = 0;

    if (db) {
      await this.ensureD1Schema(db);
      const res = await db.prepare(`DELETE FROM request_logs WHERE date < ?`).bind(cutoffStr).run();
      deletedCount = res.meta?.changes ?? 0;
    } else {
      const before = this.memoryStore.length;
      this.memoryStore = this.memoryStore.filter((r) => r.date >= cutoffStr);
      deletedCount = before - this.memoryStore.length;
    }

    if (bucket) {
      try {
        const dirBucket = bucket as DirectoryAwareR2Bucket;
        if (typeof dirBucket.deleteLogsBeforeDate === 'function') {
          await dirBucket.deleteLogsBeforeDate(cutoffStr);
        } else {
          const rootList = await bucket.list({ prefix: 'logs/', delimiter: '/', limit: 500 });
          if (Array.isArray(rootList.delimitedPrefixes) && rootList.delimitedPrefixes.length > 0) {
            for (const p of rootList.delimitedPrefixes) {
              const dateSeg = p.split('/')[1];
              if (dateSeg && dateSeg < cutoffStr) {
                await this.deleteR2Objects(bucket, p, undefined, 5);
              }
            }
          }
          if (rootList.objects && rootList.objects.length > 0) {
            const directKeysToDelete = rootList.objects
              .filter((obj) => {
                const segments = obj.key.split('/');
                return segments.length >= 3 && segments[1] < cutoffStr;
              })
              .map((obj) => obj.key);
            if (directKeysToDelete.length > 0) {
              await bucket.delete(directKeysToDelete);
            }
          }
        }
      } catch (err) {
        console.error('[PayloadLogger] error cleaning up expired R2 logs:', err);
      }
    }

    return deletedCount;
  }

  private getLocalParts(
    dateObj: Date = new Date(),
    timeZone: string = 'Asia/Shanghai'
  ): {
    year: string;
    month: string;
    day: string;
    hour: string;
    minute: string;
    second: string;
  } {
    try {
      const formatter = getSharedDateTimeFormatter('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      const parts = formatter.formatToParts(dateObj);
      const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
      let hour = getPart('hour');
      if (hour === '24') hour = '00';
      return {
        year: getPart('year'),
        month: getPart('month'),
        day: getPart('day'),
        hour,
        minute: getPart('minute').padStart(2, '0'),
        second: getPart('second').padStart(2, '0'),
      };
    } catch {
      let hours = String(dateObj.getHours()).padStart(2, '0');
      if (hours === '24') hours = '00';
      return {
        year: String(dateObj.getFullYear()),
        month: String(dateObj.getMonth() + 1).padStart(2, '0'),
        day: String(dateObj.getDate()).padStart(2, '0'),
        hour: hours,
        minute: String(dateObj.getMinutes()).padStart(2, '0'),
        second: String(dateObj.getSeconds()).padStart(2, '0'),
      };
    }
  }

  private getDateKey(dateObj: Date = new Date(), timeZone: string = 'Asia/Shanghai'): string {
    const parts = this.getLocalParts(dateObj, timeZone);
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  private getMinuteKey(dateObj: Date = new Date(), timeZone: string = 'Asia/Shanghai'): string {
    const parts = this.getLocalParts(dateObj, timeZone);
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  }

  private getHourKey(dateObj: Date = new Date(), timeZone: string = 'Asia/Shanghai'): string {
    try {
      const formatter = getSharedDateTimeFormatter('sv-SE', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
      });
      const parts = formatter.formatToParts(dateObj);
      const year = parts.find((p) => p.type === 'year')?.value || String(dateObj.getFullYear());
      const month =
        parts.find((p) => p.type === 'month')?.value ||
        String(dateObj.getMonth() + 1).padStart(2, '0');
      const day =
        parts.find((p) => p.type === 'day')?.value || String(dateObj.getDate()).padStart(2, '0');
      let hour =
        parts.find((p) => p.type === 'hour')?.value || String(dateObj.getHours()).padStart(2, '0');
      if (hour === '24') hour = '00';
      return `${year}-${month}-${day} ${hour}:00`;
    } catch {
      const year = dateObj.getFullYear();
      const month = String(dateObj.getMonth() + 1).padStart(2, '0');
      const date = String(dateObj.getDate()).padStart(2, '0');
      let hours = String(dateObj.getHours()).padStart(2, '0');
      if (hours === '24') hours = '00';
      return `${year}-${month}-${date} ${hours}:00`;
    }
  }

  public async getStats(
    env: Env | undefined,
    rangeParam: number | 'today' = 'today',
    timeZone: string = 'Asia/Shanghai'
  ): Promise<StatsResult> {
    const cacheKey = `${rangeParam}:${timeZone}`;
    const now = Date.now();
    const cached = this.statsCache.get(cacheKey);
    if (cached && now - cached.timestamp < PayloadLogger.STATS_CACHE_TTL_MS) {
      return cached.data;
    }

    const inFlight = this.inFlightStats.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const computePromise = this.computeStats(env, rangeParam, timeZone);
    this.inFlightStats.set(cacheKey, computePromise);

    try {
      const data = await computePromise;
      this.statsCache.set(cacheKey, { timestamp: Date.now(), data });
      return data;
    } finally {
      this.inFlightStats.delete(cacheKey);
    }
  }

  private async computeStats(
    env: Env | undefined,
    rangeParam: number | 'today' = 'today',
    timeZone: string = 'Asia/Shanghai'
  ): Promise<StatsResult> {
    const now = new Date();
    const nowMs = now.getTime();
    // US Pacific Standard Time (PST, fixed UTC-8). Gemini quota resets at 00:00 PST.
    const pstDate = new Date(nowMs - 8 * 3600 * 1000);
    const pstMidnightMs =
      Date.UTC(pstDate.getUTCFullYear(), pstDate.getUTCMonth(), pstDate.getUTCDate(), 0, 0, 0, 0) +
      8 * 3600 * 1000;

    const bucketMinutes =
      rangeParam === 'today'
        ? resolveDynamicBucketMinutes(Math.max(1, Math.floor((nowMs - pstMidnightMs) / 60_000)))
        : resolveDynamicBucketMinutes((typeof rangeParam === 'number' ? rangeParam : 24) * 60);

    interface BucketAccumulator {
      total: number;
      success: number;
      error: number;
      totalDuration: number;
      durationCount: number;
      models: Record<string, number>;
      modelDurations: Record<string, { totalDuration: number; durationCount: number }>;
      modelNodes: Record<string, Record<string, ModelNodeMetrics>>;
      tokens: TokenUsageTotals;
      modelTokens: Record<string, TokenUsageTotals>;
    }

    const createEmptyBucket = (): BucketAccumulator => ({
      total: 0,
      success: 0,
      error: 0,
      totalDuration: 0,
      durationCount: 0,
      models: {},
      modelDurations: {},
      modelNodes: {},
      tokens: createEmptyTokenTotals(),
      modelTokens: {},
    });

    const accumulateBucket = (
      bucket: BucketAccumulator,
      isError: boolean,
      reqCount: number,
      durationCount: number,
      totalDuration: number,
      modelName: string | null,
      serverIndexRaw: number | null,
      tokenTotals?: Partial<TokenUsageTotals> | TokenUsage | null
    ): void => {
      bucket.total += reqCount;
      if (isError) {
        bucket.error += reqCount;
      } else {
        bucket.success += reqCount;
        bucket.totalDuration += totalDuration;
        bucket.durationCount += durationCount;

        if (tokenTotals) {
          const normalized = normalizeTokenTotals(tokenTotals);
          if (hasPositiveTokens(normalized)) {
            bucket.tokens.inputTokens += normalized.inputTokens;
            bucket.tokens.outputTokens += normalized.outputTokens;
            bucket.tokens.thoughtsTokens += normalized.thoughtsTokens;
            bucket.tokens.cachedTokens += normalized.cachedTokens;
            bucket.tokens.totalTokens += normalized.totalTokens;

            if (modelName) {
              if (!bucket.modelTokens[modelName]) {
                bucket.modelTokens[modelName] = createEmptyTokenTotals();
              }
              const mt = bucket.modelTokens[modelName];
              mt.inputTokens += normalized.inputTokens;
              mt.outputTokens += normalized.outputTokens;
              mt.thoughtsTokens += normalized.thoughtsTokens;
              mt.cachedTokens += normalized.cachedTokens;
              mt.totalTokens += normalized.totalTokens;
            }
          }
        }
      }

      if (modelName) {
        if (!isError) {
          bucket.models[modelName] = (bucket.models[modelName] || 0) + reqCount;
          if (durationCount > 0) {
            if (!bucket.modelDurations[modelName]) {
              bucket.modelDurations[modelName] = { totalDuration: 0, durationCount: 0 };
            }
            bucket.modelDurations[modelName].totalDuration += totalDuration;
            bucket.modelDurations[modelName].durationCount += durationCount;
          }
        }

        const rawBase = modelName.replace(/-(?:low|medium|high)$/i, '').trim();
        const baseModel = rawBase || modelName;
        if (!bucket.modelNodes[baseModel]) {
          bucket.modelNodes[baseModel] = {};
        }

        const nodeKey =
          serverIndexRaw !== undefined &&
          serverIndexRaw !== null &&
          typeof serverIndexRaw === 'number' &&
          !isNaN(serverIndexRaw)
            ? `node_${serverIndexRaw}`
            : 'legacy';

        if (!bucket.modelNodes[baseModel][nodeKey]) {
          bucket.modelNodes[baseModel][nodeKey] = {
            requests: 0,
            success: 0,
            error: 0,
            totalDuration: 0,
            durationCount: 0,
          };
        }

        const nodeMetric = bucket.modelNodes[baseModel][nodeKey];
        nodeMetric.requests += reqCount;
        if (isError) {
          nodeMetric.error += reqCount;
        } else {
          nodeMetric.success += reqCount;
          nodeMetric.totalDuration += totalDuration;
          nodeMetric.durationCount += durationCount;
        }
      }
    };

    const db = env?.DB ?? env?.LOGS_DB;
    let bucketTimes: string[] = [];
    let bucketAccumulators: BucketAccumulator[] = [];

    if (bucketMinutes < 60) {
      const bucketMs = bucketMinutes * 60_000;
      let windowStartMs: number;
      let bucketCount: number;

      if (rangeParam === 'today') {
        windowStartMs = pstMidnightMs;
        bucketCount = Math.max(1, Math.floor((nowMs - windowStartMs) / bucketMs) + 1);
      } else {
        const rangeHours = typeof rangeParam === 'number' ? rangeParam : 24;
        const parts = this.getLocalParts(now, timeZone);
        const minNum = parseInt(parts.minute, 10) || 0;
        const secNum = parseInt(parts.second, 10) || 0;
        const remMinutes = minNum % bucketMinutes;
        const currentBucketStartMs = nowMs - ((remMinutes * 60 + secNum) * 1000 + (nowMs % 1000));
        bucketCount = Math.max(1, Math.round((rangeHours * 60) / bucketMinutes));
        windowStartMs = currentBucketStartMs - (bucketCount - 1) * bucketMs;
      }

      for (let i = 0; i < bucketCount; i++) {
        bucketTimes.push(this.getMinuteKey(new Date(windowStartMs + i * bucketMs), timeZone));
        bucketAccumulators.push(createEmptyBucket());
      }

      if (db) {
        await this.ensureD1Schema(db);
        const indexDateBound = this.getDateKey(new Date(windowStartMs - 86_400_000), timeZone);
        const earliestIso = new Date(windowStartMs).toISOString();

        interface AggregatedMinuteRow {
          minute_bucket: string;
          is_error: number;
          model: string | null;
          server_index: number | null;
          req_count: number;
          duration_count: number;
          total_duration: number;
          sum_input_tokens?: number;
          sum_output_tokens?: number;
          sum_thoughts_tokens?: number;
          sum_cached_tokens?: number;
          sum_total_tokens?: number;
        }

        const stmt = db
          .prepare(
            `SELECT substr(timestamp, 1, 16) as minute_bucket,
              CASE WHEN status >= 400 THEN 1 ELSE 0 END as is_error,
              COALESCE(NULLIF(target_model, ''), NULLIF(original_model, ''), 'unknown') as model,
              server_index,
              COUNT(*) as req_count,
              COUNT(duration_ms) as duration_count,
              COALESCE(SUM(duration_ms), 0) as total_duration,
              COALESCE(SUM(input_tokens), 0) as sum_input_tokens,
              COALESCE(SUM(output_tokens), 0) as sum_output_tokens,
              COALESCE(SUM(thoughts_tokens), 0) as sum_thoughts_tokens,
              COALESCE(SUM(cached_tokens), 0) as sum_cached_tokens,
              COALESCE(SUM(total_tokens), 0) as sum_total_tokens
            FROM request_logs
            WHERE date >= ? AND timestamp >= ?
            GROUP BY minute_bucket, is_error, model, server_index`
          )
          .bind(indexDateBound, earliestIso);
        const res = await stmt.all<AggregatedMinuteRow>();

        for (const r of res.results || []) {
          const rawMb = String(r.minute_bucket || '').trim();
          const isoCandidate =
            rawMb.length === 16
              ? `${rawMb.includes('T') ? rawMb : rawMb.replace(' ', 'T')}:00.000Z`
              : rawMb;
          const tsMs = Date.parse(isoCandidate);
          if (!Number.isFinite(tsMs)) continue;
          const idx = Math.floor((tsMs - windowStartMs) / bucketMs);
          if (idx < 0 || idx >= bucketCount) continue;

          accumulateBucket(
            bucketAccumulators[idx],
            r.is_error === 1 || Boolean(r.is_error),
            r.req_count ?? 1,
            r.duration_count ?? 0,
            r.total_duration ?? 0,
            r.model && r.model !== 'unknown' ? r.model : null,
            r.server_index ?? null,
            {
              inputTokens: r.sum_input_tokens,
              outputTokens: r.sum_output_tokens,
              thoughtsTokens: r.sum_thoughts_tokens,
              cachedTokens: r.sum_cached_tokens,
              totalTokens: r.sum_total_tokens,
            }
          );
        }
      } else {
        for (const r of this.memoryStore) {
          const tsMs = Date.parse(r.timestamp);
          if (!Number.isFinite(tsMs)) continue;
          const idx = Math.floor((tsMs - windowStartMs) / bucketMs);
          if (idx < 0 || idx >= bucketCount) continue;

          const isError = r.status >= 400;
          const hasDuration =
            !isError &&
            r.durationMs !== undefined &&
            r.durationMs !== null &&
            typeof r.durationMs === 'number';
          accumulateBucket(
            bucketAccumulators[idx],
            isError,
            1,
            hasDuration ? 1 : 0,
            hasDuration ? r.durationMs! : 0,
            r.targetModel || r.originalModel || null,
            r.serverIndex ?? null,
            r.tokenUsage
          );
        }
      }
    } else {
      const trailingHours: string[] = [];
      if (rangeParam === 'today') {
        const hoursCount = pstDate.getUTCHours() + 1;
        for (let i = hoursCount - 1; i >= 0; i--) {
          const d = new Date(nowMs - i * 3600 * 1000);
          trailingHours.push(this.getHourKey(d, timeZone));
        }
      } else {
        const rangeHours = typeof rangeParam === 'number' ? rangeParam : 24;
        for (let i = rangeHours - 1; i >= 0; i--) {
          const d = new Date(nowMs - i * 3600 * 1000);
          trailingHours.push(this.getHourKey(d, timeZone));
        }
      }

      const bucketMap = new Map<string, BucketAccumulator>();
      for (const time of trailingHours) {
        const acc = createEmptyBucket();
        bucketMap.set(time, acc);
        bucketTimes.push(time);
        bucketAccumulators.push(acc);
      }

      const earliestDate = trailingHours.length > 0 ? trailingHours[0].slice(0, 10) : '1970-01-01';

      interface AggregatedStatsRow {
        date: string;
        hour: string | number;
        is_error: number;
        model: string | null;
        server_index: number | null;
        req_count: number;
        duration_count: number;
        total_duration: number;
        sum_input_tokens?: number;
        sum_output_tokens?: number;
        sum_thoughts_tokens?: number;
        sum_cached_tokens?: number;
        sum_total_tokens?: number;
      }

      interface StatsRecordRow {
        timestamp?: string;
        date: string;
        hour: string | number;
        is_error: boolean;
        model: string | null;
        server_index: number | null;
        req_count?: number;
        duration_count?: number;
        total_duration?: number;
        duration?: number | null;
        tokenUsage?: TokenUsage | null;
        sum_input_tokens?: number;
        sum_output_tokens?: number;
        sum_thoughts_tokens?: number;
        sum_cached_tokens?: number;
        sum_total_tokens?: number;
      }

      let records: StatsRecordRow[] = [];

      if (db) {
        await this.ensureD1Schema(db);
        const stmt = db
          .prepare(
            `SELECT date, hour,
              CASE WHEN status >= 400 THEN 1 ELSE 0 END as is_error,
              COALESCE(NULLIF(target_model, ''), NULLIF(original_model, ''), 'unknown') as model,
              server_index,
              COUNT(*) as req_count,
              COUNT(duration_ms) as duration_count,
              COALESCE(SUM(duration_ms), 0) as total_duration,
              COALESCE(SUM(input_tokens), 0) as sum_input_tokens,
              COALESCE(SUM(output_tokens), 0) as sum_output_tokens,
              COALESCE(SUM(thoughts_tokens), 0) as sum_thoughts_tokens,
              COALESCE(SUM(cached_tokens), 0) as sum_cached_tokens,
              COALESCE(SUM(total_tokens), 0) as sum_total_tokens
            FROM request_logs
            WHERE date >= ?
            GROUP BY date, hour, is_error, model, server_index`
          )
          .bind(earliestDate);
        const res = await stmt.all<AggregatedStatsRow>();
        records = (res.results || []).map((r) => ({
          date: r.date,
          hour: r.hour,
          is_error: r.is_error === 1 || Boolean(r.is_error),
          model: r.model && r.model !== 'unknown' ? r.model : null,
          server_index: r.server_index,
          req_count: r.req_count,
          duration_count: r.duration_count,
          total_duration: r.total_duration,
          sum_input_tokens: r.sum_input_tokens,
          sum_output_tokens: r.sum_output_tokens,
          sum_thoughts_tokens: r.sum_thoughts_tokens,
          sum_cached_tokens: r.sum_cached_tokens,
          sum_total_tokens: r.sum_total_tokens,
        }));
      } else {
        records = this.memoryStore
          .filter((r) => r.date >= earliestDate)
          .map((r) => ({
            timestamp: r.timestamp,
            date: r.date,
            hour: r.hour,
            is_error: r.status >= 400,
            duration: r.durationMs,
            model: r.targetModel || r.originalModel || null,
            server_index: r.serverIndex ?? null,
            tokenUsage: r.tokenUsage ?? null,
          }));
      }

      for (const rec of records) {
        const hourKey =
          rec.date && rec.hour !== undefined && rec.hour !== null
            ? `${rec.date} ${String(rec.hour).padStart(2, '0')}:00`
            : this.getHourKey(rec.timestamp ? new Date(rec.timestamp) : new Date(), timeZone);
        const bucket = bucketMap.get(hourKey);
        if (!bucket) continue;

        const isError = rec.is_error;
        const reqCount = rec.req_count !== undefined ? rec.req_count : 1;
        const durationCount =
          rec.duration_count !== undefined
            ? rec.duration_count
            : isError ||
                rec.duration === undefined ||
                rec.duration === null ||
                typeof rec.duration !== 'number'
              ? 0
              : 1;
        const totalDuration =
          rec.total_duration !== undefined
            ? rec.total_duration
            : isError ||
                rec.duration === undefined ||
                rec.duration === null ||
                typeof rec.duration !== 'number'
              ? 0
              : rec.duration;

        const tokenTotals =
          rec.tokenUsage !== undefined
            ? rec.tokenUsage
            : {
                inputTokens: rec.sum_input_tokens,
                outputTokens: rec.sum_output_tokens,
                thoughtsTokens: rec.sum_thoughts_tokens,
                cachedTokens: rec.sum_cached_tokens,
                totalTokens: rec.sum_total_tokens,
              };

        accumulateBucket(
          bucket,
          isError,
          reqCount,
          durationCount,
          totalDuration,
          rec.model || null,
          rec.server_index ?? null,
          tokenTotals
        );
      }
    }

    let rangeTotalLogs = 0;
    let rangeSuccessCount = 0;
    let rangeErrorCount = 0;
    let rangeTotalDurationMs = 0;
    let rangeDurationCount = 0;
    const rangeTokenTotals = createEmptyTokenTotals();

    const timeSeries: TimeSeriesPoint[] = bucketTimes.map((time, idx) => {
      const bucket = bucketAccumulators[idx];
      if (bucket) {
        rangeTotalLogs += bucket.total;
        rangeSuccessCount += bucket.success;
        rangeErrorCount += bucket.error;
        rangeTotalDurationMs += bucket.totalDuration;
        rangeDurationCount += bucket.durationCount;
        rangeTokenTotals.inputTokens += bucket.tokens.inputTokens;
        rangeTokenTotals.outputTokens += bucket.tokens.outputTokens;
        rangeTokenTotals.thoughtsTokens += bucket.tokens.thoughtsTokens;
        rangeTokenTotals.cachedTokens += bucket.tokens.cachedTokens;
        rangeTokenTotals.totalTokens += bucket.tokens.totalTokens;

        const modelAvgDurations: Record<string, number> = {};
        for (const [mName, mDur] of Object.entries(bucket.modelDurations)) {
          if (mDur.durationCount > 0) {
            modelAvgDurations[mName] = Math.round(mDur.totalDuration / mDur.durationCount);
          }
        }

        const point: TimeSeriesPoint = {
          time,
          total: bucket.total,
          success: bucket.success,
          error: bucket.error,
          avgDurationMs:
            bucket.durationCount > 0 ? Math.round(bucket.totalDuration / bucket.durationCount) : 0,
          models: bucket.models,
          modelDurations: modelAvgDurations,
          modelNodes: bucket.modelNodes,
          totalTokens: bucket.tokens.totalTokens,
        };
        if (hasPositiveTokens(bucket.tokens)) {
          point.tokens = bucket.tokens;
        }
        if (Object.keys(bucket.modelTokens).length > 0) {
          point.modelTokens = bucket.modelTokens;
        }
        return point;
      }
      return {
        time,
        total: 0,
        success: 0,
        error: 0,
        avgDurationMs: 0,
        models: {},
        modelDurations: {},
        modelNodes: {},
        totalTokens: 0,
      };
    });

    return {
      totalLogs: rangeTotalLogs,
      sampleSize: rangeDurationCount,
      successCount: rangeSuccessCount,
      errorCount: rangeErrorCount,
      avgDurationMs:
        rangeDurationCount > 0 ? Math.round(rangeTotalDurationMs / rangeDurationCount) : 0,
      bucketMinutes,
      timeSeries,
      tokenUsage: rangeTokenTotals,
    };
  }
}

export const payloadLogger = new PayloadLogger();
