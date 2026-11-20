import { Env, NormalizedErrorResponse, SchedulingStrategy } from '../types';

export const DEFAULT_ADMIN_SECRET_KEY = 'app-hub';

export function getAdminSecretKey(env?: Env): string {
  const secret = env?.ADMIN_SECRET_KEY;
  if (typeof secret === 'string' && secret.trim()) {
    return secret.trim();
  }
  return DEFAULT_ADMIN_SECRET_KEY;
}

export function extractClientKey(req: Request, url?: URL): string | null {
  const reqUrl = url || new URL(req.url);

  // 1. x-api-key
  const xApiKey = req.headers.get('x-api-key');
  if (xApiKey?.trim()) return xApiKey.trim();

  // 2. x-goog-api-key
  const xGoogKey = req.headers.get('x-goog-api-key');
  if (xGoogKey?.trim()) return xGoogKey.trim();

  // 3. Authorization: Bearer <key>
  const auth = req.headers.get('authorization');
  if (auth) {
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (match && match[1]?.trim()) return match[1].trim();
  }

  // 4. URL query param ?key=<key>
  const queryKey = reqUrl.searchParams.get('key');
  if (queryKey?.trim()) return queryKey.trim();

  return null;
}

export function extractTimeoutMs(headers: Headers, defaultTimeoutMs: number): number {
  const timeoutHeader = headers.get('x-timeout-ms') || headers.get('timeout');
  if (timeoutHeader) {
    const val = parseInt(timeoutHeader, 10);
    if (!isNaN(val) && val > 0) return val;
  }
  return defaultTimeoutMs;
}

export function extractClientSchedulingStrategy(headers: Headers): SchedulingStrategy | null {
  const raw = headers.get('x-scheduling-strategy') || headers.get('x-strategy');
  if (raw) {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'least-used' || normalized === 'round-robin' || normalized === 'weighted') {
      return normalized as SchedulingStrategy;
    }
  }
  return null;
}

export function stripKeyQueryParam(search: string): string {
  if (!search) return '';
  const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(cleanSearch);
  params.delete('key');
  const result = params.toString();
  return result ? `?${result}` : '';
}

export function scheduleBackgroundTask(c: any, task: Promise<any>): void {
  try {
    if (c?.executionCtx && typeof c.executionCtx.waitUntil === 'function') {
      c.executionCtx.waitUntil(task);
    } else {
      task.catch(() => {});
    }
  } catch {
    task.catch(() => {});
  }
}

export function isLocalSingleProcessEnv(env?: Env): boolean {
  return env?.CF_VERSION_METADATA?.id === 'local-node' || env?.CF_VERSION_METADATA?.tag === 'local';
}

export function shouldCaptureResponsePayload(env?: Env): boolean {
  if (env?.ENABLE_RESPONSE_LOGS !== undefined) {
    const val = env.ENABLE_RESPONSE_LOGS.trim().toLowerCase();
    return val === 'true' || val === '1' || val === 'yes';
  }
  // Local standalone node server default: true (unlimited CPU)
  if (isLocalSingleProcessEnv(env)) {
    return true;
  }
  // Cloudflare Worker edge default: false (to avoid CPU time limits on free/standard workers)
  return false;
}

export function createMonitoredClientStream(
  rawClientStream: ReadableStream<Uint8Array>,
  onCancel: () => void
): ReadableStream<Uint8Array> {
  const reader = rawClientStream.getReader();
  let cancelled = false;
  const triggerCancel = () => {
    if (!cancelled) {
      cancelled = true;
      onCancel();
    }
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        triggerCancel();
        controller.error(err);
      }
    },
    cancel(reason) {
      triggerCancel();
      return reader.cancel(reason);
    },
  });
}

export function createCombinedAbortSignal(
  clientSignal?: AbortSignal,
  timeoutSignal?: AbortSignal
): AbortSignal | undefined {
  if (
    clientSignal &&
    timeoutSignal &&
    typeof AbortSignal !== 'undefined' &&
    typeof (AbortSignal as any).any === 'function'
  ) {
    return (AbortSignal as any).any([clientSignal, timeoutSignal]);
  }
  return timeoutSignal || clientSignal;
}

export function buildDirectClaudeHeaders(
  reqHeaders: Headers,
  effectiveApiKey: string,
  _adminSecretKey?: string,
  strategy?: string | null
): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': reqHeaders.get('content-type') || 'application/json',
    'x-api-key': effectiveApiKey,
  };

  const anthropicVersion = reqHeaders.get('anthropic-version');
  if (anthropicVersion) {
    headers['anthropic-version'] = anthropicVersion;
  } else {
    headers['anthropic-version'] = '2023-06-01';
  }

  const anthropicBeta = reqHeaders.get('anthropic-beta');
  if (anthropicBeta) {
    headers['anthropic-beta'] = anthropicBeta;
  }

  if (strategy) {
    headers['x-scheduling-strategy'] = strategy;
  }

  return headers;
}

export function isOfficialGoogleGeminiUrl(upstreamUrl?: string | null): boolean {
  if (!upstreamUrl) return true;
  try {
    const parsed = new URL(upstreamUrl);
    const host = parsed.hostname.toLowerCase();
    return host === 'generativelanguage.googleapis.com' || host.endsWith('.googleapis.com');
  } catch {
    return false;
  }
}

export function buildDirectGeminiHeaders(
  effectiveApiKey: string,
  _adminSecretKey?: string,
  strategy?: string | null,
  options?: { upstreamUrl?: string | null; method?: string }
): Record<string, string> {
  const headers: Record<string, string> = {};
  const methodUpper = options?.method?.toUpperCase();
  if (methodUpper !== 'GET' && methodUpper !== 'HEAD') {
    headers['content-type'] = 'application/json';
  }

  const trimmedKey = effectiveApiKey.trim();
  if (trimmedKey) {
    headers['x-goog-api-key'] = trimmedKey;
    if (options?.upstreamUrl && !isOfficialGoogleGeminiUrl(options.upstreamUrl)) {
      headers['authorization'] = `Bearer ${trimmedKey}`;
      headers['x-api-key'] = trimmedKey;
    }
  }

  if (strategy) {
    headers['x-scheduling-strategy'] = strategy;
  }

  return headers;
}

export function maskApiKey(key?: string | null): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length < 10) return '***';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

const SENSITIVE_STRING_HINT_RE = /[?&]key=|bearer\s/i;

export function sanitizeData(
  data: any,
  depth: number = 0,
  memo: WeakMap<object, any> = new WeakMap()
): any {
  if (!data || depth > 12) return data;

  if (typeof data === 'string') {
    if (data.length < 6 || !SENSITIVE_STRING_HINT_RE.test(data)) {
      return data;
    }
    return data
      .replace(/([?&]key=)[^&\s]+/gi, '$1***')
      .replace(/(bearer\s+)[A-Za-z0-9_\-\.]+/gi, '$1***');
  }

  if (typeof data !== 'object') {
    return data;
  }

  if (memo.has(data)) {
    return memo.get(data);
  }

  if (Array.isArray(data)) {
    memo.set(data, data);
    let arrResult: any[] | null = null;
    for (let i = 0; i < data.length; i++) {
      const item = data[i];
      const sanitizedItem = sanitizeData(item, depth + 1, memo);
      if (arrResult !== null) {
        arrResult.push(sanitizedItem);
      } else if (sanitizedItem !== item) {
        arrResult = data.slice(0, i);
        arrResult.push(sanitizedItem);
        memo.set(data, arrResult);
      }
    }
    return arrResult !== null ? arrResult : data;
  }

  memo.set(data, data);
  let sanitized: Record<string, any> | null = null;

  for (const k in data) {
    if (!Object.prototype.hasOwnProperty.call(data, k)) {
      continue;
    }

    const v = data[k];
    let sanitizedVal: any;

    const kLower = k.toLowerCase();
    if (
      ['key', 'apikey', 'api_key', 'x-goog-api-key', 'x-api-key'].includes(kLower) &&
      typeof v === 'string'
    ) {
      sanitizedVal = maskApiKey(v) || '***';
    } else if (kLower === 'authorization' && typeof v === 'string') {
      if (/^bearer\s+/i.test(v)) {
        sanitizedVal = 'Bearer ***';
      } else {
        sanitizedVal = sanitizeData(v, depth + 1, memo);
      }
    } else if (
      (k === 'source' || k === 'inlineData' || k === 'inline_data') &&
      v &&
      typeof v === 'object'
    ) {
      const child = sanitizeData(v, depth + 1, memo);
      if (typeof child.data === 'string' && child.data.length > 256) {
        sanitizedVal = { ...child, data: '[base64_data_omitted]' };
        memo.set(v, sanitizedVal);
      } else {
        sanitizedVal = child;
      }
    } else if (
      k === 'data' &&
      typeof v === 'string' &&
      v.length > 256 &&
      (data.type === 'base64' || data.mimeType || data.media_type || data.mime_type)
    ) {
      sanitizedVal = '[base64_data_omitted]';
    } else {
      sanitizedVal = sanitizeData(v, depth + 1, memo);
    }

    if (sanitized !== null) {
      sanitized[k] = sanitizedVal;
    } else if (sanitizedVal !== v) {
      sanitized = {};
      memo.set(data, sanitized);
      for (const prevKey in data) {
        if (Object.prototype.hasOwnProperty.call(data, prevKey)) {
          if (prevKey === k) break;
          sanitized[prevKey] = data[prevKey];
        }
      }
      sanitized[k] = sanitizedVal;
    }
  }

  return sanitized !== null ? sanitized : data;
}

export function normalizeError(err: any): NormalizedErrorResponse {
  if (err && typeof err === 'object' && err.type && err.error) {
    return err as NormalizedErrorResponse;
  }
  const message = err?.message || (typeof err === 'string' ? err : 'Internal gateway error');
  const type = err?.type || err?.code || 'api_error';
  return {
    type: 'error',
    error: {
      type: String(type),
      message: String(message),
      ...(err?.status ? { status: err.status } : {}),
    },
  };
}

export interface ClaudeRawJsonInspection {
  validJson: boolean;
  model: string | null;
  modelValueStart: number;
  modelValueEnd: number;
  isStream: boolean;
  parsedFallback?: Record<string, unknown>;
}

function fallbackJsonParse(rawText: string): ClaudeRawJsonInspection {
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        validJson: true,
        model: null,
        modelValueStart: -1,
        modelValueEnd: -1,
        isStream: false,
        parsedFallback: undefined,
      };
    }
    const model =
      typeof parsed.model === 'string' && parsed.model.trim().length > 0
        ? parsed.model.trim()
        : null;
    const isStream = Boolean(parsed.stream);
    return {
      validJson: true,
      model,
      modelValueStart: -1,
      modelValueEnd: -1,
      isStream,
      parsedFallback: parsed as Record<string, unknown>,
    };
  } catch {
    return {
      validJson: false,
      model: null,
      modelValueStart: -1,
      modelValueEnd: -1,
      isStream: false,
    };
  }
}

function scanTailAfterLastBracket(
  rawText: string,
  afterBracketIdx: number,
  endIdx: number
): { validTail: boolean; streamFound: boolean; isStream: boolean } {
  let depth = 1;
  let inString = false;
  let isEscape = false;
  let expectingKey = false;
  let streamFound = false;
  let isStream = false;

  for (let i = afterBracketIdx; i <= endIdx; i++) {
    const ch = rawText.charCodeAt(i);

    if (inString) {
      if (isEscape) {
        isEscape = false;
      } else if (ch === 92 /* '\\' */) {
        isEscape = true;
      } else if (ch === 34 /* '"' */) {
        inString = false;
      }
      continue;
    }

    if (ch <= 32) {
      continue;
    }

    if (ch === 123 /* '{' */) {
      depth++;
      continue;
    }

    if (ch === 125 /* '}' */) {
      depth--;
      if (depth === 0) {
        if (i === endIdx) {
          return { validTail: true, streamFound, isStream };
        }
        return { validTail: false, streamFound: false, isStream: false };
      }
      continue;
    }

    if (ch === 91 /* '[' */) {
      depth++;
      continue;
    }

    if (ch === 93 /* ']' */) {
      depth--;
      if (depth < 1) {
        return { validTail: false, streamFound: false, isStream: false };
      }
      continue;
    }

    if (ch === 44 /* ',' */) {
      if (depth === 1) {
        expectingKey = true;
      }
      continue;
    }

    if (depth === 1 && expectingKey) {
      if (ch !== 34 /* '"' */) {
        return { validTail: false, streamFound: false, isStream: false };
      }

      const keyStart = i + 1;
      let keyEscaped = false;
      i++;
      while (i <= endIdx) {
        const kch = rawText.charCodeAt(i);
        if (kch === 92 /* '\\' */) {
          keyEscaped = true;
          i += 2;
          continue;
        }
        if (kch === 34 /* '"' */) {
          break;
        }
        i++;
      }
      if (i > endIdx) {
        return { validTail: false, streamFound: false, isStream: false };
      }

      const keyEnd = i;
      let key = rawText.slice(keyStart, keyEnd);
      if (keyEscaped) {
        try {
          key = JSON.parse(`"${key}"`);
        } catch {
          return { validTail: false, streamFound: false, isStream: false };
        }
      }
      expectingKey = false;

      i++;
      while (i <= endIdx && rawText.charCodeAt(i) <= 32) {
        i++;
      }
      if (i > endIdx || rawText.charCodeAt(i) !== 58 /* ':' */) {
        return { validTail: false, streamFound: false, isStream: false };
      }

      i++;
      while (i <= endIdx && rawText.charCodeAt(i) <= 32) {
        i++;
      }
      if (i > endIdx) {
        return { validTail: false, streamFound: false, isStream: false };
      }

      if (key === 'model') {
        return { validTail: false, streamFound: false, isStream: false };
      }

      if (key === 'stream') {
        if (rawText.startsWith('true', i)) {
          isStream = true;
          streamFound = true;
          i += 3;
          continue;
        } else if (rawText.startsWith('false', i)) {
          isStream = false;
          streamFound = true;
          i += 4;
          continue;
        } else {
          return { validTail: false, streamFound: false, isStream: false };
        }
      }

      const vch = rawText.charCodeAt(i);
      if (vch === 34 /* '"' */) {
        inString = true;
      } else if (vch === 123 /* '{' */) {
        depth++;
      } else if (vch === 91 /* '[' */) {
        depth++;
      }
      continue;
    }
  }

  return { validTail: false, streamFound: false, isStream: false };
}

export function inspectClaudeRawJsonBody(
  rawText: string,
  options?: { needStream?: boolean }
): ClaudeRawJsonInspection {
  const needStream = options?.needStream ?? true;
  const len = rawText.length;

  let startIdx = 0;
  while (startIdx < len && rawText.charCodeAt(startIdx) <= 32) {
    startIdx++;
  }
  let endIdx = len - 1;
  while (endIdx >= 0 && rawText.charCodeAt(endIdx) <= 32) {
    endIdx--;
  }

  if (
    startIdx >= endIdx ||
    rawText.charCodeAt(startIdx) !== 123 /* '{' */ ||
    rawText.charCodeAt(endIdx) !== 125 /* '}' */
  ) {
    return fallbackJsonParse(rawText);
  }

  let model: string | null = null;
  let modelValueStart = -1;
  let modelValueEnd = -1;
  let isStream = false;
  let streamFound = false;

  let depth = 0;
  let inString = false;
  let isEscape = false;
  let expectingKey = false;

  for (let i = startIdx; i <= endIdx; i++) {
    const ch = rawText.charCodeAt(i);

    if (inString) {
      if (isEscape) {
        isEscape = false;
      } else if (ch === 92 /* '\\' */) {
        isEscape = true;
      } else if (ch === 34 /* '"' */) {
        inString = false;
      }
      continue;
    }

    if (ch <= 32) {
      continue;
    }

    if (ch === 123 /* '{' */) {
      depth++;
      if (depth === 1) {
        expectingKey = true;
      }
      continue;
    }

    if (ch === 125 /* '}' */) {
      depth--;
      if (depth === 0) {
        break;
      }
      continue;
    }

    if (ch === 91 /* '[' */) {
      depth++;
      continue;
    }

    if (ch === 93 /* ']' */) {
      depth--;
      continue;
    }

    if (ch === 44 /* ',' */) {
      if (depth === 1) {
        expectingKey = true;
      }
      continue;
    }

    if (depth === 1 && expectingKey) {
      if (ch !== 34 /* '"' */) {
        return fallbackJsonParse(rawText);
      }

      const keyStart = i + 1;
      let keyEscaped = false;
      i++;
      while (i <= endIdx) {
        const kch = rawText.charCodeAt(i);
        if (kch === 92 /* '\\' */) {
          keyEscaped = true;
          i += 2;
          continue;
        }
        if (kch === 34 /* '"' */) {
          break;
        }
        i++;
      }
      if (i > endIdx) {
        return fallbackJsonParse(rawText);
      }
      const keyEnd = i;
      let key = rawText.slice(keyStart, keyEnd);
      if (keyEscaped) {
        try {
          key = JSON.parse(`"${key}"`);
        } catch {
          return fallbackJsonParse(rawText);
        }
      }
      expectingKey = false;

      i++;
      while (i <= endIdx && rawText.charCodeAt(i) <= 32) {
        i++;
      }
      if (i > endIdx || rawText.charCodeAt(i) !== 58 /* ':' */) {
        return fallbackJsonParse(rawText);
      }

      i++;
      while (i <= endIdx && rawText.charCodeAt(i) <= 32) {
        i++;
      }
      if (i > endIdx) {
        return fallbackJsonParse(rawText);
      }

      const valChar = rawText.charCodeAt(i);

      if (key === 'model') {
        if (valChar === 34 /* '"' */) {
          modelValueStart = i;
          i++;
          while (i <= endIdx) {
            const mch = rawText.charCodeAt(i);
            if (mch === 92 /* '\\' */) {
              i += 2;
              continue;
            }
            if (mch === 34 /* '"' */) {
              break;
            }
            i++;
          }
          if (i > endIdx) {
            return fallbackJsonParse(rawText);
          }
          modelValueEnd = i + 1;
          try {
            model = JSON.parse(rawText.slice(modelValueStart, modelValueEnd));
            if (typeof model === 'string' && model.trim().length === 0) {
              model = null;
            }
          } catch {
            return fallbackJsonParse(rawText);
          }
          if (!needStream || streamFound) {
            return {
              validJson: true,
              model,
              modelValueStart,
              modelValueEnd,
              isStream,
            };
          }
          continue;
        } else {
          return fallbackJsonParse(rawText);
        }
      } else if (key === 'stream') {
        if (rawText.startsWith('true', i)) {
          isStream = true;
          streamFound = true;
          i += 3;
          if (model !== null) {
            return {
              validJson: true,
              model,
              modelValueStart,
              modelValueEnd,
              isStream,
            };
          }
          continue;
        } else if (rawText.startsWith('false', i)) {
          isStream = false;
          streamFound = true;
          i += 4;
          if (model !== null) {
            return {
              validJson: true,
              model,
              modelValueStart,
              modelValueEnd,
              isStream,
            };
          }
          continue;
        }
      }

      if (valChar === 91 /* '[' */ || valChar === 123 /* '{' */) {
        if (model !== null && !streamFound && needStream) {
          const lastBracket = rawText.lastIndexOf(']');
          if (lastBracket > i && endIdx - lastBracket < 8192) {
            const tailRes = scanTailAfterLastBracket(rawText, lastBracket + 1, endIdx);
            if (tailRes.validTail) {
              return {
                validJson: true,
                model,
                modelValueStart,
                modelValueEnd,
                isStream: tailRes.isStream,
              };
            }
          }
        }
        depth++;
        continue;
      } else if (valChar === 34 /* '"' */) {
        inString = true;
        continue;
      } else {
        continue;
      }
    }
  }

  if (depth !== 0) {
    return fallbackJsonParse(rawText);
  }

  if (model !== null) {
    return {
      validJson: true,
      model,
      modelValueStart,
      modelValueEnd,
      isStream,
    };
  }

  return fallbackJsonParse(rawText);
}

export function rewriteClaudeModelInRawJson(
  rawText: string,
  inspection: ClaudeRawJsonInspection,
  targetModel: string
): string {
  if (!targetModel || targetModel === inspection.model) {
    return rawText;
  }
  if (inspection.modelValueStart >= 0 && inspection.modelValueEnd > inspection.modelValueStart) {
    return (
      rawText.slice(0, inspection.modelValueStart) +
      JSON.stringify(targetModel) +
      rawText.slice(inspection.modelValueEnd)
    );
  }
  if (inspection.parsedFallback) {
    return JSON.stringify({
      ...inspection.parsedFallback,
      model: targetModel,
    });
  }
  return rawText;
}
