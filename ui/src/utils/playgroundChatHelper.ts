import defaultConfigJson from '../../../config/defaultConfig.json';
import type { SelectOptionItem } from './logPayloadHelpers';
import type { PlaygroundAttachment } from './fileAttachmentHelper';
import { ModelEffortSuffix, normalizeThinkingLevel, toGeminiThinkingLevel } from './modelHelpers';

export type { PlaygroundAttachment };

export interface GroundingChunk {
  web?: {
    uri?: string;
    title?: string;
  };
}

export interface GroundingMetadata {
  webSearchQueries?: string[];
  groundingChunks?: GroundingChunk[];
  searchEntryPoint?: {
    renderedContent?: string;
  };
}

export const PLAYGROUND_DEFAULT_MODEL = 'gemini-4-latest';

export const PLAYGROUND_DEFAULT_MODELS: readonly string[] =
  Array.isArray(defaultConfigJson.playgroundModels) && defaultConfigJson.playgroundModels.length > 0
    ? defaultConfigJson.playgroundModels
    : [
        'gemini-flash-lite-latest',
        'gemini-flash-latest',
        'gemini-pro-latest',
        PLAYGROUND_DEFAULT_MODEL,
      ];

export function resolveEffectivePresetModels(configuredModels?: ReadonlyArray<string>): string[] {
  if (!Array.isArray(configuredModels)) {
    return [...PLAYGROUND_DEFAULT_MODELS];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of configuredModels) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized.length > 0 ? normalized : [...PLAYGROUND_DEFAULT_MODELS];
}

export type PlaygroundProtocol = 'gemini';

export type PlaygroundThinkingLevelSetting = 'off' | ModelEffortSuffix;

export interface PlaygroundExecutionBlock {
  kind: 'code' | 'result';
  language?: string;
  code?: string;
  outcome?: string;
  output?: string;
}

export interface PlaygroundUrlMetadataItem {
  retrievedUrl: string;
  urlRetrievalStatus?: string;
}

export interface PlaygroundUrlContextMetadata {
  urlMetadata?: PlaygroundUrlMetadataItem[];
}

export type PlaygroundSchemaFieldType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'array'
  | 'object';

export interface PlaygroundSchemaField {
  id: string;
  name: string;
  type: PlaygroundSchemaFieldType;
  description?: string;
  required?: boolean;
  itemsType?: Exclude<PlaygroundSchemaFieldType, 'array'>;
}

export interface PlaygroundSessionTokenBreakdown {
  total: number;
  input: number;
  cached: number;
  output: number;
  thoughts: number;
}

export interface PlaygroundRunSpeedResult {
  tps: number;
  outputChunks: number;
  elapsedMs: number;
}

export interface PlaygroundSamplingPreset {
  id: 'code' | 'balanced' | 'creative';
  temperature: number;
  topP: number;
  topK: number;
}

export const DEFAULT_RESPONSE_SCHEMA = JSON.stringify(
  {
    type: 'object',
    properties: {
      answer: {
        type: 'string',
        description: 'The main answer.',
      },
    },
    required: ['answer'],
  },
  null,
  2
);

export const PLAYGROUND_STARRED_MODELS_STORAGE_KEY = 'app_hub_playground_starred_models_v1';

export interface PlaygroundChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: PlaygroundAttachment[];
  thinking?: string;
  groundingMetadata?: GroundingMetadata;
  executionBlocks?: PlaygroundExecutionBlock[];
  urlContextMetadata?: PlaygroundUrlContextMetadata;
  latencyMs?: number;
  statusCode?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thoughtsTokens?: number;
  thinkingDurationMs?: number;
  ttftMs?: number;
  lastOutputMs?: number;
  outputChunks?: number;
  nonStream?: boolean;
  isError?: boolean;
  timestamp: number;
}

export interface PlaygroundRunSettings {
  protocol?: PlaygroundProtocol;
  model: string;
  temperature: number;
  topP?: number;
  topK?: number;
  maxTokens: number;
  stopSequences?: string[];
  stream: boolean;
  thinkingEnabled: boolean;
  thinkingLevel?: ModelEffortSuffix;
  searchEnabled: boolean;
  urlContextEnabled?: boolean;
  codeExecutionEnabled?: boolean;
  structuredOutputEnabled?: boolean;
  responseSchema?: string;
  systemInstruction: string;
  apiKey: string;
  adminKey?: string;
}

export interface PlaygroundRequestSpec {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: Record<string, any>;
}

export function buildPlaygroundRequest(
  turns: PlaygroundChatTurn[],
  settings: PlaygroundRunSettings
): PlaygroundRequestSpec {
  const model = settings.model.trim() || 'gemini-flash-lite-latest';
  const effectiveKey = settings.apiKey.trim() || settings.adminKey?.trim() || '';
  const validTurns = turns.filter(
    (t) =>
      !t.isError && (t.content.trim().length > 0 || (t.attachments && t.attachments.length > 0))
  );

  const url = `/v1beta/models/${model}:${settings.stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (effectiveKey) {
    headers['x-goog-api-key'] = effectiveKey;
  }
  if (settings.adminKey?.trim()) {
    headers['x-admin-key'] = settings.adminKey.trim();
  }

  const contents = validTurns.map((t) => {
    const role = t.role === 'assistant' ? 'model' : 'user';
    const parts: Array<Record<string, unknown>> = [];

    if (t.attachments && t.attachments.length > 0) {
      for (const att of t.attachments) {
        if (att.category === 'image' || att.category === 'document') {
          if (att.base64Data) {
            parts.push({
              inlineData: {
                mimeType:
                  att.type || (att.category === 'document' ? 'application/pdf' : 'image/png'),
                data: att.base64Data,
              },
            });
          }
        } else if (att.category === 'text') {
          const ext = att.name.includes('.') ? att.name.split('.').pop() || '' : '';
          parts.push({
            text: `[File: ${att.name}]\n\`\`\`${ext}\n${att.textContent || ''}\n\`\`\``,
          });
        }
      }
    }

    if (t.content.trim().length > 0) {
      parts.push({ text: t.content });
    }

    return { role, parts };
  });

  const generationConfig: Record<string, any> = {
    temperature: settings.temperature,
    maxOutputTokens: settings.maxTokens,
  };
  if (
    typeof settings.topP === 'number' &&
    Number.isFinite(settings.topP) &&
    settings.topP >= 0 &&
    settings.topP <= 1
  ) {
    generationConfig.topP = settings.topP;
  }
  if (
    typeof settings.topK === 'number' &&
    Number.isFinite(settings.topK) &&
    Number.isInteger(settings.topK) &&
    settings.topK > 0
  ) {
    generationConfig.topK = settings.topK;
  }
  if (Array.isArray(settings.stopSequences)) {
    const cleanedStops = settings.stopSequences
      .map((s) => (typeof s === 'string' ? s.trim() : ''))
      .filter(Boolean);
    if (cleanedStops.length > 0) {
      generationConfig.stopSequences = cleanedStops;
    }
  }
  if (settings.thinkingEnabled) {
    generationConfig.thinkingConfig = {
      includeThoughts: true,
      thinkingLevel: toGeminiThinkingLevel(settings.thinkingLevel),
    };
  }
  if (settings.structuredOutputEnabled) {
    const schemaCheck = validateJsonSchemaText(settings.responseSchema || '');
    if (schemaCheck.ok && 'schema' in schemaCheck) {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = schemaCheck.schema;
    }
  }

  const body: Record<string, any> = {
    contents,
    generationConfig,
  };

  const tools: Array<Record<string, unknown>> = [];
  if (settings.searchEnabled) {
    tools.push({ googleSearch: {} });
  }
  if (settings.urlContextEnabled) {
    tools.push({ urlContext: {} });
  }
  if (settings.codeExecutionEnabled) {
    tools.push({ codeExecution: {} });
  }
  if (tools.length > 0) {
    body.tools = tools;
  }

  if (settings.systemInstruction.trim()) {
    body.systemInstruction = {
      parts: [{ text: settings.systemInstruction.trim() }],
    };
  }

  return {
    url,
    method: 'POST',
    headers,
    body,
  };
}

export function buildPlaygroundCurlCommand(
  origin: string,
  turns: PlaygroundChatTurn[],
  settings: PlaygroundRunSettings
): string {
  const req = buildPlaygroundRequest(turns, settings);
  const cleanOrigin = origin.replace(/\/+$/, '');
  const fullUrl = `${cleanOrigin}${req.url}`;
  const headerLines = Object.entries(req.headers)
    .map(([k, v]) => `  -H "${k}: ${v}"`)
    .join(' \\\n');
  const bodyJson = JSON.stringify(req.body, null, 2);
  const escapedBody = bodyJson.replace(/'/g, "'\\''");
  return `curl -X POST "${fullUrl}" \\\n${headerLines} \\\n  -d '${escapedBody}'`;
}

function normalizeUrlContextMetadata(raw: unknown): PlaygroundUrlContextMetadata | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const rawItems = Array.isArray(record.urlMetadata)
    ? record.urlMetadata
    : Array.isArray(record.url_metadata)
      ? record.url_metadata
      : undefined;
  if (!rawItems) {
    return undefined;
  }
  const urlMetadata: PlaygroundUrlMetadataItem[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const retrievedUrl =
      typeof entry.retrievedUrl === 'string'
        ? entry.retrievedUrl.trim()
        : typeof entry.retrieved_url === 'string'
          ? entry.retrieved_url.trim()
          : '';
    if (!retrievedUrl) continue;
    const status =
      typeof entry.urlRetrievalStatus === 'string'
        ? entry.urlRetrievalStatus
        : typeof entry.url_retrieval_status === 'string'
          ? entry.url_retrieval_status
          : undefined;
    urlMetadata.push(status ? { retrievedUrl, urlRetrievalStatus: status } : { retrievedUrl });
  }
  return urlMetadata.length > 0 ? { urlMetadata } : undefined;
}

export function mergeExecutionBlocks(
  existing?: PlaygroundExecutionBlock[],
  incoming?: PlaygroundExecutionBlock[]
): PlaygroundExecutionBlock[] | undefined {
  const prev = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(incoming) ? incoming : [];
  if (prev.length === 0 && next.length === 0) {
    return undefined;
  }
  if (next.length === 0) {
    return prev.map((b) => ({ ...b }));
  }
  if (prev.length === 0) {
    return next.map((b) => ({ ...b }));
  }
  const merged = prev.map((b) => ({ ...b }));
  for (const block of next) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.kind === block.kind &&
      block.kind === 'code' &&
      (last.language || '') === (block.language || '')
    ) {
      last.code = `${last.code || ''}${block.code || ''}`;
    } else if (
      last &&
      last.kind === block.kind &&
      block.kind === 'result' &&
      (last.outcome || '') === (block.outcome || '')
    ) {
      last.output = `${last.output || ''}${block.output || ''}`;
    } else {
      merged.push({ ...block });
    }
  }
  return merged;
}

interface ExtractedPayloadFields {
  text: string;
  thinking: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thoughtsTokens?: number;
  groundingMetadata?: GroundingMetadata;
  executionBlocks?: PlaygroundExecutionBlock[];
  urlContextMetadata?: PlaygroundUrlContextMetadata;
  errorMessage?: string;
  finishReason?: string;
}

function extractPayloadItemFields(parsed: unknown): ExtractedPayloadFields {
  let text = '';
  let thinking = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let cachedTokens: number | undefined;
  let thoughtsTokens: number | undefined;
  let groundingMetadata: GroundingMetadata | undefined;
  let executionBlocks: PlaygroundExecutionBlock[] | undefined;
  let urlContextMetadata: PlaygroundUrlContextMetadata | undefined;
  let errorMessage: string | undefined;
  let finishReason: string | undefined;

  if (!parsed || typeof parsed !== 'object') {
    return { text, thinking };
  }

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const sub = extractPayloadItemFields(item);
      if (sub.text) text += sub.text;
      if (sub.thinking) thinking += sub.thinking;
      if (sub.groundingMetadata) groundingMetadata = sub.groundingMetadata;
      if (sub.executionBlocks) {
        executionBlocks = mergeExecutionBlocks(executionBlocks, sub.executionBlocks);
      }
      if (sub.urlContextMetadata) urlContextMetadata = sub.urlContextMetadata;
      if (sub.inputTokens !== undefined) inputTokens = sub.inputTokens;
      if (sub.outputTokens !== undefined) outputTokens = sub.outputTokens;
      if (sub.cachedTokens !== undefined) cachedTokens = sub.cachedTokens;
      if (sub.thoughtsTokens !== undefined) thoughtsTokens = sub.thoughtsTokens;
      if (sub.errorMessage) errorMessage = sub.errorMessage;
      if (sub.finishReason) finishReason = sub.finishReason;
    }
    return {
      text,
      thinking,
      inputTokens,
      outputTokens,
      cachedTokens,
      thoughtsTokens,
      groundingMetadata,
      executionBlocks,
      urlContextMetadata,
      errorMessage,
      finishReason,
    };
  }

  const record = parsed as Record<string, any>;

  // 1. Error object detection (Gemini { error: { message } } or Claude { type: 'error', error: { message } })
  if (record.error) {
    if (typeof record.error === 'string' && record.error.trim()) {
      errorMessage = record.error.trim();
    } else if (typeof record.error === 'object' && record.error !== null) {
      const msg =
        typeof record.error.message === 'string'
          ? record.error.message
          : JSON.stringify(record.error);
      const code = record.error.code ? ` (${record.error.code})` : '';
      errorMessage = `Error${code}: ${msg}`;
    }
  }

  // 2. Gemini candidates[0]
  const candidate = Array.isArray(record.candidates) ? record.candidates[0] : undefined;
  if (candidate?.content?.parts && Array.isArray(candidate.content.parts)) {
    for (const part of candidate.content.parts) {
      if (!part || typeof part !== 'object') continue;
      if (part.executableCode && typeof part.executableCode === 'object') {
        const execBlock: PlaygroundExecutionBlock = {
          kind: 'code',
          language:
            typeof part.executableCode.language === 'string'
              ? part.executableCode.language
              : undefined,
          code: typeof part.executableCode.code === 'string' ? part.executableCode.code : '',
        };
        executionBlocks = executionBlocks ? [...executionBlocks, execBlock] : [execBlock];
        continue;
      }
      if (part.codeExecutionResult && typeof part.codeExecutionResult === 'object') {
        const resultBlock: PlaygroundExecutionBlock = {
          kind: 'result',
          outcome:
            typeof part.codeExecutionResult.outcome === 'string'
              ? part.codeExecutionResult.outcome
              : undefined,
          output:
            typeof part.codeExecutionResult.output === 'string'
              ? part.codeExecutionResult.output
              : '',
        };
        executionBlocks = executionBlocks ? [...executionBlocks, resultBlock] : [resultBlock];
        continue;
      }
      if (part.thought) {
        thinking +=
          typeof part.thought === 'string'
            ? part.thought
            : typeof part.text === 'string'
              ? part.text
              : '';
      } else if (typeof part.text === 'string' && part.text.length > 0) {
        text += part.text;
      }
    }
  }
  if (candidate?.groundingMetadata && typeof candidate.groundingMetadata === 'object') {
    groundingMetadata = candidate.groundingMetadata;
  }
  const normalizedUrlContext = normalizeUrlContextMetadata(
    candidate?.urlContextMetadata ??
      candidate?.url_context_metadata ??
      record.urlContextMetadata ??
      record.url_context_metadata
  );
  if (normalizedUrlContext) {
    urlContextMetadata = normalizedUrlContext;
  }
  if (typeof candidate?.finishReason === 'string' && candidate.finishReason) {
    finishReason = candidate.finishReason;
  } else if (
    typeof record.promptFeedback?.blockReason === 'string' &&
    record.promptFeedback.blockReason
  ) {
    finishReason = record.promptFeedback.blockReason;
  }

  // 3. Claude SSE / non-stream fallback
  if (record.type === 'content_block_delta' && record.delta && typeof record.delta === 'object') {
    if (record.delta.type === 'thinking_delta' && typeof record.delta.thinking === 'string') {
      thinking += record.delta.thinking;
    } else if (record.delta.type === 'text_delta' && typeof record.delta.text === 'string') {
      text += record.delta.text;
    }
  } else if (
    record.type === 'content_block_start' &&
    record.content_block &&
    typeof record.content_block === 'object'
  ) {
    if (
      record.content_block.type === 'thinking' &&
      typeof record.content_block.thinking === 'string'
    ) {
      thinking += record.content_block.thinking;
    } else if (
      record.content_block.type === 'text' &&
      typeof record.content_block.text === 'string'
    ) {
      text += record.content_block.text;
    }
  } else if (Array.isArray(record.content)) {
    for (const block of record.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'thinking' && typeof block.thinking === 'string') {
        thinking += block.thinking;
      } else if (block.type === 'text' && typeof block.text === 'string') {
        text += block.text;
      }
    }
  }

  // 4. OpenAI-compatible choices[0] fallback
  const choice = Array.isArray(record.choices) ? record.choices[0] : undefined;
  if (choice && typeof choice === 'object') {
    const deltaOrMsg = choice.delta || choice.message;
    if (deltaOrMsg && typeof deltaOrMsg === 'object') {
      if (typeof deltaOrMsg.reasoning_content === 'string') {
        thinking += deltaOrMsg.reasoning_content;
      }
      if (typeof deltaOrMsg.content === 'string') {
        text += deltaOrMsg.content;
      }
    }
  }

  // 5. Usage metadata (Gemini / Claude / OpenAI)
  if (record.usageMetadata && typeof record.usageMetadata === 'object') {
    if (typeof record.usageMetadata.promptTokenCount === 'number') {
      inputTokens = record.usageMetadata.promptTokenCount;
    }
    if (typeof record.usageMetadata.cachedContentTokenCount === 'number') {
      cachedTokens = record.usageMetadata.cachedContentTokenCount;
    }
    if (typeof record.usageMetadata.thoughtsTokenCount === 'number') {
      thoughtsTokens = record.usageMetadata.thoughtsTokenCount;
    }
    const candTokens =
      typeof record.usageMetadata.candidatesTokenCount === 'number'
        ? record.usageMetadata.candidatesTokenCount
        : undefined;
    const thoughtTokensNum = thoughtsTokens ?? 0;
    if (candTokens !== undefined || thoughtTokensNum > 0) {
      outputTokens = (candTokens ?? 0) + thoughtTokensNum;
    }
  } else if (record.usage && typeof record.usage === 'object') {
    if (typeof record.usage.input_tokens === 'number') {
      inputTokens = record.usage.input_tokens;
    } else if (typeof record.usage.prompt_tokens === 'number') {
      inputTokens = record.usage.prompt_tokens;
    }
    if (typeof record.usage.output_tokens === 'number') {
      outputTokens = record.usage.output_tokens;
    } else if (typeof record.usage.completion_tokens === 'number') {
      outputTokens = record.usage.completion_tokens;
    }
  } else if (
    record.message?.usage &&
    typeof record.message.usage === 'object' &&
    typeof record.message.usage.input_tokens === 'number'
  ) {
    inputTokens = record.message.usage.input_tokens;
  }

  return {
    text,
    thinking,
    inputTokens,
    outputTokens,
    cachedTokens,
    thoughtsTokens,
    groundingMetadata,
    executionBlocks,
    urlContextMetadata,
    errorMessage,
    finishReason,
  };
}

export function extractSseDataDelta(
  dataStr: string,
  _protocol?: PlaygroundProtocol
): {
  textDelta: string;
  thinkingDelta: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thoughtsTokens?: number;
  groundingMetadata?: GroundingMetadata;
  executionBlocks?: PlaygroundExecutionBlock[];
  urlContextMetadata?: PlaygroundUrlContextMetadata;
  errorMessage?: string;
  finishReason?: string;
} {
  let raw = dataStr.trim();
  if (raw.startsWith('data:')) {
    raw = raw.replace(/^data:\s*/, '').trim();
  }
  if (!raw || raw === '[DONE]') {
    return { textDelta: '', thinkingDelta: '' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { textDelta: '', thinkingDelta: '' };
  }

  const extracted = extractPayloadItemFields(parsed);
  return {
    textDelta: extracted.text,
    thinkingDelta: extracted.thinking,
    inputTokens: extracted.inputTokens,
    outputTokens: extracted.outputTokens,
    cachedTokens: extracted.cachedTokens,
    thoughtsTokens: extracted.thoughtsTokens,
    groundingMetadata: extracted.groundingMetadata,
    executionBlocks: extracted.executionBlocks,
    urlContextMetadata: extracted.urlContextMetadata,
    errorMessage: extracted.errorMessage,
    finishReason: extracted.finishReason,
  };
}

export function extractNonStreamResult(
  json: unknown,
  _protocol?: PlaygroundProtocol
): {
  text: string;
  thinking: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thoughtsTokens?: number;
  groundingMetadata?: GroundingMetadata;
  executionBlocks?: PlaygroundExecutionBlock[];
  urlContextMetadata?: PlaygroundUrlContextMetadata;
  errorMessage?: string;
  finishReason?: string;
} {
  return extractPayloadItemFields(json);
}

/**
 * Fallback parser when a streaming request receives a multi-line JSON object or
 * JSON array (e.g., when an upstream node ignores `?alt=sse` on `:streamGenerateContent`).
 */
export function parseStreamingFallbackPayload(rawResponseText: string): {
  text: string;
  thinking: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thoughtsTokens?: number;
  groundingMetadata?: GroundingMetadata;
  executionBlocks?: PlaygroundExecutionBlock[];
  urlContextMetadata?: PlaygroundUrlContextMetadata;
  errorMessage?: string;
  finishReason?: string;
} | null {
  const trimmed = rawResponseText.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return extractPayloadItemFields(parsed);
  } catch {
    return null;
  }
}

export const PLAYGROUND_SESSIONS_STORAGE_KEY = 'app_hub_playground_sessions_v1';
export const PLAYGROUND_CUSTOM_MODEL_VALUE = '__custom__';
export const MAX_PLAYGROUND_SESSIONS = 50;

export interface PlaygroundChatSession {
  id: string;
  title: string;
  isCustomTitle?: boolean;
  createdAt: number;
  updatedAt: number;
  protocol?: PlaygroundProtocol;
  searchEnabled: boolean;
  urlContextEnabled?: boolean;
  codeExecutionEnabled?: boolean;
  structuredOutputEnabled?: boolean;
  responseSchema?: string;
  model: string;
  isCustomModel: boolean;
  customModelName: string;
  temperature: number;
  topP?: number;
  topK?: number;
  maxTokens: number;
  stopSequences?: string[];
  stream: boolean;
  thinkingEnabled: boolean;
  thinkingLevel?: ModelEffortSuffix;
  systemInstruction: string;
  turns: PlaygroundChatTurn[];
}

export function createPlaygroundSession(
  partial: Partial<PlaygroundChatSession> = {}
): PlaygroundChatSession {
  const now = Date.now();
  return {
    id: partial.id || `chat-${now}-${Math.random().toString(36).slice(2, 7)}`,
    title: partial.title ?? '',
    isCustomTitle: Boolean(partial.isCustomTitle),
    createdAt: typeof partial.createdAt === 'number' ? partial.createdAt : now,
    updatedAt: typeof partial.updatedAt === 'number' ? partial.updatedAt : now,
    protocol: 'gemini',
    searchEnabled: Boolean(partial.searchEnabled),
    urlContextEnabled:
      typeof partial.urlContextEnabled === 'boolean' ? partial.urlContextEnabled : undefined,
    codeExecutionEnabled:
      typeof partial.codeExecutionEnabled === 'boolean' ? partial.codeExecutionEnabled : undefined,
    structuredOutputEnabled:
      typeof partial.structuredOutputEnabled === 'boolean'
        ? partial.structuredOutputEnabled
        : undefined,
    responseSchema: typeof partial.responseSchema === 'string' ? partial.responseSchema : undefined,
    model: partial.model?.trim() || PLAYGROUND_DEFAULT_MODEL,
    isCustomModel: Boolean(partial.isCustomModel),
    customModelName: partial.customModelName || '',
    temperature: typeof partial.temperature === 'number' ? partial.temperature : 1.0,
    topP:
      typeof partial.topP === 'number' && Number.isFinite(partial.topP) ? partial.topP : undefined,
    topK:
      typeof partial.topK === 'number' && Number.isFinite(partial.topK) ? partial.topK : undefined,
    maxTokens: typeof partial.maxTokens === 'number' ? partial.maxTokens : 8192,
    stopSequences: Array.isArray(partial.stopSequences)
      ? partial.stopSequences.filter((s): s is string => typeof s === 'string')
      : undefined,
    stream: partial.stream !== false,
    thinkingEnabled: Boolean(partial.thinkingEnabled),
    thinkingLevel: normalizeThinkingLevel(partial.thinkingLevel),
    systemInstruction: partial.systemInstruction || '',
    turns: Array.isArray(partial.turns) ? [...partial.turns] : [],
  };
}

export function deriveSessionTitleFromTurns(
  turns: ReadonlyArray<PlaygroundChatTurn>,
  fallbackTitle = 'New Chat'
): string {
  const firstUser = turns.find(
    (t) =>
      t.role === 'user' &&
      (t.content.trim().length > 0 || (t.attachments && t.attachments.length > 0))
  );
  if (!firstUser) return fallbackTitle;

  if (firstUser.content.trim().length > 0) {
    const singleLine = firstUser.content.replace(/\s+/g, ' ').trim();
    if (singleLine.length <= 28) return singleLine;
    return `${singleLine.slice(0, 27)}…`;
  }

  const firstAtt = firstUser.attachments?.[0];
  if (!firstAtt) return fallbackTitle;

  const prefix =
    firstAtt.category === 'image'
      ? '[图片]'
      : firstAtt.category === 'document'
        ? '[文档]'
        : '[文件]';
  const name = firstAtt.name.trim();
  const title = `${prefix} ${name}`;
  if (title.length <= 28) return title;
  return `${title.slice(0, 27)}…`;
}

export function isPlaygroundProtocolLocked(
  _turns?: ReadonlyArray<PlaygroundChatTurn>,
  _isStreaming?: boolean
): boolean {
  return false;
}

/**
 * Formats a single-line preview of the system instruction for the collapsed
 * AI Studio System Instructions bar.
 */
export function formatSystemInstructionPreview(systemInstruction: string, maxLength = 64): string {
  const normalized = systemInstruction.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1))}…`;
}

export function buildPlaygroundModelSelectOptions(
  models: ReadonlyArray<string>,
  customLabel: string
): SelectOptionItem[] {
  const items: SelectOptionItem[] = models.map((m) => ({
    value: m,
    label: m,
  }));
  items.push({
    value: PLAYGROUND_CUSTOM_MODEL_VALUE,
    label: customLabel,
  });
  return items;
}

export function upsertPlaygroundSession(
  sessions: ReadonlyArray<PlaygroundChatSession>,
  updated: PlaygroundChatSession,
  maxSessions = MAX_PLAYGROUND_SESSIONS
): PlaygroundChatSession[] {
  const filtered = sessions.filter((s) => s.id !== updated.id);
  const merged = [updated, ...filtered];
  merged.sort((a, b) => b.updatedAt - a.updatedAt);
  return merged.slice(0, maxSessions);
}

export interface PlaygroundStorageReader {
  getItem(key: string): string | null;
}

export interface PlaygroundStorageWriter {
  setItem(key: string, value: string): void;
}

export function loadPlaygroundSessionsFromStorage(
  storage?: PlaygroundStorageReader
): PlaygroundChatSession[] {
  const targetStorage =
    storage ??
    (typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis as unknown as { localStorage?: PlaygroundStorageReader }).localStorage
      : undefined);
  if (!targetStorage) return [];
  try {
    const raw = targetStorage.getItem(PLAYGROUND_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) =>
        createPlaygroundSession({
          id: typeof item.id === 'string' ? item.id : undefined,
          title: typeof item.title === 'string' ? item.title : '',
          isCustomTitle: Boolean(item.isCustomTitle),
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
          updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
          protocol: 'gemini',
          searchEnabled: Boolean(item.searchEnabled),
          urlContextEnabled:
            typeof item.urlContextEnabled === 'boolean' ? item.urlContextEnabled : undefined,
          codeExecutionEnabled:
            typeof item.codeExecutionEnabled === 'boolean' ? item.codeExecutionEnabled : undefined,
          structuredOutputEnabled:
            typeof item.structuredOutputEnabled === 'boolean'
              ? item.structuredOutputEnabled
              : undefined,
          responseSchema:
            typeof item.responseSchema === 'string' ? item.responseSchema : undefined,
          model:
            typeof item.model === 'string' && item.model.trim()
              ? item.model
              : PLAYGROUND_DEFAULT_MODEL,
          isCustomModel: Boolean(item.isCustomModel),
          customModelName: typeof item.customModelName === 'string' ? item.customModelName : '',
          temperature: typeof item.temperature === 'number' ? item.temperature : 1.0,
          topP:
            typeof item.topP === 'number' && Number.isFinite(item.topP) ? item.topP : undefined,
          topK:
            typeof item.topK === 'number' && Number.isFinite(item.topK) ? item.topK : undefined,
          maxTokens: typeof item.maxTokens === 'number' ? item.maxTokens : 8192,
          stopSequences: Array.isArray(item.stopSequences)
            ? item.stopSequences.filter((s): s is string => typeof s === 'string')
            : undefined,
          stream: item.stream !== false,
          thinkingEnabled: Boolean(item.thinkingEnabled),
          thinkingLevel: normalizeThinkingLevel(item.thinkingLevel),
          systemInstruction:
            typeof item.systemInstruction === 'string' ? item.systemInstruction : '',
          turns: Array.isArray(item.turns) ? (item.turns as PlaygroundChatTurn[]) : [],
        })
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_PLAYGROUND_SESSIONS);
  } catch {
    return [];
  }
}

export function savePlaygroundSessionsToStorage(
  sessions: ReadonlyArray<PlaygroundChatSession>,
  storage?: PlaygroundStorageWriter
): void {
  const targetStorage =
    storage ??
    (typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis as unknown as { localStorage?: PlaygroundStorageWriter }).localStorage
      : undefined);
  if (!targetStorage) return;

  const sanitizeSession = (s: PlaygroundChatSession, stripMedia: boolean) => ({
    id: s.id,
    title: s.title,
    isCustomTitle: Boolean(s.isCustomTitle),
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    protocol: s.protocol || 'gemini',
    searchEnabled: Boolean(s.searchEnabled),
    ...(s.urlContextEnabled !== undefined ? { urlContextEnabled: s.urlContextEnabled } : {}),
    ...(s.codeExecutionEnabled !== undefined
      ? { codeExecutionEnabled: s.codeExecutionEnabled }
      : {}),
    ...(s.structuredOutputEnabled !== undefined
      ? { structuredOutputEnabled: s.structuredOutputEnabled }
      : {}),
    ...(s.responseSchema !== undefined ? { responseSchema: s.responseSchema } : {}),
    model: s.model,
    isCustomModel: s.isCustomModel,
    customModelName: s.customModelName,
    temperature: s.temperature,
    ...(s.topP !== undefined ? { topP: s.topP } : {}),
    ...(s.topK !== undefined ? { topK: s.topK } : {}),
    maxTokens: s.maxTokens,
    ...(s.stopSequences !== undefined ? { stopSequences: s.stopSequences } : {}),
    stream: s.stream,
    thinkingEnabled: s.thinkingEnabled,
    thinkingLevel: normalizeThinkingLevel(s.thinkingLevel),
    systemInstruction: s.systemInstruction,
    turns: s.turns.map((turn) => {
      if (!turn.attachments || turn.attachments.length === 0) {
        return turn;
      }
      if (!stripMedia) {
        return turn;
      }
      return {
        ...turn,
        attachments: turn.attachments.map((att) => ({
          id: att.id,
          name: att.name,
          size: att.size,
          type: att.type,
          category: att.category,
          textContent: att.textContent,
        })),
      };
    }),
  });

  const sliced = sessions.slice(0, MAX_PLAYGROUND_SESSIONS);

  try {
    const sanitized = sliced.map((s) => sanitizeSession(s, false));
    targetStorage.setItem(PLAYGROUND_SESSIONS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Quota fallback: if multiple sessions, first try stripping media from historical sessions (idx > 0)
    if (sliced.length > 1) {
      try {
        const sanitized = sliced.map((s, idx) => sanitizeSession(s, idx > 0));
        targetStorage.setItem(PLAYGROUND_SESSIONS_STORAGE_KEY, JSON.stringify(sanitized));
        return;
      } catch {
        // Continue to strip all
      }
    }
    // Fallback: strip media from all sessions
    try {
      const sanitized = sliced.map((s) => sanitizeSession(s, true));
      targetStorage.setItem(PLAYGROUND_SESSIONS_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // Ignore storage errors if quota cannot be recovered
    }
  }
}

export type PlaygroundCodeLanguage = 'curl' | 'javascript' | 'python';

export const PLAYGROUND_SAMPLING_PRESETS: readonly PlaygroundSamplingPreset[] = [
  { id: 'code', temperature: 0.1, topP: 0.1, topK: 4 },
  { id: 'balanced', temperature: 1.0, topP: 0.95, topK: 64 },
  { id: 'creative', temperature: 1.1, topP: 0.95, topK: 64 },
];

export function resolvePlaygroundSamplingPreset(
  temperature: number,
  topP?: number,
  topK?: number
): 'code' | 'balanced' | 'creative' | 'custom' {
  for (const preset of PLAYGROUND_SAMPLING_PRESETS) {
    const tempMatch = Math.abs(temperature - preset.temperature) < 0.001;
    const topPMatch = topP === undefined || Math.abs(topP - preset.topP) < 0.001;
    const topKMatch = topK === undefined || topK === preset.topK;
    if (tempMatch && topPMatch && topKMatch) {
      return preset.id;
    }
  }
  return 'custom';
}

export function resolveThinkingLevelSetting(
  thinkingEnabled: boolean,
  thinkingLevel?: ModelEffortSuffix
): PlaygroundThinkingLevelSetting {
  if (!thinkingEnabled) {
    return 'off';
  }
  return normalizeThinkingLevel(thinkingLevel);
}

export function applyThinkingLevelSetting(setting: PlaygroundThinkingLevelSetting): {
  thinkingEnabled: boolean;
  thinkingLevel: ModelEffortSuffix;
} {
  if (setting === 'off') {
    return { thinkingEnabled: false, thinkingLevel: 'high' };
  }
  return { thinkingEnabled: true, thinkingLevel: normalizeThinkingLevel(setting) };
}

/**
 * Extracts the latest bold heading or markdown heading from thinking text (e.g. `**Designing Architecture**` or `## Step`).
 * Scans backward from the last line. Returns '' if no heading is found.
 */
export function extractLatestThoughtHeading(thinkingText?: string | null): string {
  if (!thinkingText || typeof thinkingText !== 'string' || !thinkingText.trim()) return '';
  const lines = thinkingText.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const boldMatch = trimmed.match(/\*\*([^*]+)\*\*/);
    if (boldMatch?.[1]?.trim()) {
      return boldMatch[1].trim();
    }
    const mdHeadingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (mdHeadingMatch?.[1]?.trim()) {
      return mdHeadingMatch[1].trim();
    }
  }
  return '';
}

/**
 * Calculates total session tokens by summing prompt and candidate tokens across turns,
 * or returns null if no turn has token usage metrics.
 */
export function calculateSessionTotalTokens(
  turns: ReadonlyArray<PlaygroundChatTurn>
): number | null {
  let hasTokens = false;
  let total = 0;
  for (const turn of turns) {
    if (typeof turn.inputTokens === 'number' || typeof turn.outputTokens === 'number') {
      hasTokens = true;
      total += (turn.inputTokens ?? 0) + (turn.outputTokens ?? 0);
    }
  }
  return hasTokens ? total : null;
}

export function calculateSessionTokenBreakdown(
  turns: ReadonlyArray<PlaygroundChatTurn>
): PlaygroundSessionTokenBreakdown {
  let input = 0;
  let cached = 0;
  let output = 0;
  let thoughts = 0;
  for (const turn of turns) {
    if (typeof turn.inputTokens === 'number' && Number.isFinite(turn.inputTokens)) {
      input += turn.inputTokens;
    }
    if (typeof turn.cachedTokens === 'number' && Number.isFinite(turn.cachedTokens)) {
      cached += turn.cachedTokens;
    }
    if (typeof turn.outputTokens === 'number' && Number.isFinite(turn.outputTokens)) {
      output += turn.outputTokens;
    }
    if (typeof turn.thoughtsTokens === 'number' && Number.isFinite(turn.thoughtsTokens)) {
      thoughts += turn.thoughtsTokens;
    }
  }
  return {
    total: input + output,
    input,
    cached,
    output,
    thoughts,
  };
}

export function computePlaygroundSpeed(
  turn: Pick<
    PlaygroundChatTurn,
    | 'outputTokens'
    | 'thoughtsTokens'
    | 'latencyMs'
    | 'ttftMs'
    | 'lastOutputMs'
    | 'outputChunks'
    | 'nonStream'
  >
): PlaygroundRunSpeedResult | null {
  // `extractPayloadItemFields` already includes `thoughtsTokens` inside `outputTokens`.
  // Fall back to `thoughtsTokens` only when `outputTokens` is missing or non-positive.
  const outputTok =
    typeof turn.outputTokens === 'number' && Number.isFinite(turn.outputTokens) && turn.outputTokens > 0
      ? turn.outputTokens
      : 0;
  const thoughtsTok =
    typeof turn.thoughtsTokens === 'number' &&
    Number.isFinite(turn.thoughtsTokens) &&
    turn.thoughtsTokens > 0
      ? turn.thoughtsTokens
      : 0;
  const totalOut = outputTok > 0 ? outputTok : thoughtsTok;
  const outputChunks =
    typeof turn.outputChunks === 'number' && Number.isFinite(turn.outputChunks)
      ? turn.outputChunks
      : 0;

  if (totalOut <= 0) {
    return null;
  }

  let elapsedMs = 0;
  if (turn.nonStream) {
    elapsedMs = typeof turn.latencyMs === 'number' && Number.isFinite(turn.latencyMs) ? turn.latencyMs : 0;
  } else if (
    typeof turn.lastOutputMs === 'number' &&
    typeof turn.ttftMs === 'number' &&
    turn.lastOutputMs > turn.ttftMs
  ) {
    elapsedMs = turn.lastOutputMs - turn.ttftMs;
  } else if (typeof turn.latencyMs === 'number' && typeof turn.ttftMs === 'number' && turn.latencyMs > turn.ttftMs) {
    elapsedMs = turn.latencyMs - turn.ttftMs;
  } else if (typeof turn.latencyMs === 'number' && Number.isFinite(turn.latencyMs)) {
    elapsedMs = turn.latencyMs;
  }

  if (elapsedMs <= 0) {
    return null;
  }

  const tps = totalOut / (elapsedMs / 1000);
  if (!Number.isFinite(tps) || tps <= 0) {
    return null;
  }

  return {
    tps: Math.round(tps * 10) / 10,
    outputChunks,
    elapsedMs: Math.round(elapsedMs),
  };
}

export function formatRunDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return '0ms';
  }
  const rounded = Math.round(ms);
  if (rounded < 1000) {
    return `${rounded}ms`;
  }
  if (rounded < 60_000) {
    const secs = Math.round((rounded / 1000) * 10) / 10;
    return `${secs}s`;
  }
  const totalSeconds = Math.floor(rounded / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function validateJsonSchemaText(
  text: string
): { ok: true; schema: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) {
    return { ok: false, error: 'Schema JSON cannot be empty' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Schema root must be a JSON object' };
  }
  return { ok: true, schema: parsed };
}

const VALID_SCHEMA_FIELD_TYPES = new Set<PlaygroundSchemaFieldType>([
  'string',
  'number',
  'integer',
  'boolean',
  'array',
  'object',
]);

const VALID_ARRAY_ITEM_TYPES = new Set<Exclude<PlaygroundSchemaFieldType, 'array'>>([
  'string',
  'number',
  'integer',
  'boolean',
  'object',
]);

export function parseSimpleSchemaFields(text: string): {
  isComplex: boolean;
  fields: PlaygroundSchemaField[];
  error?: string;
} {
  const validated = validateJsonSchemaText(text);
  if (!validated.ok) {
    return {
      isComplex: true,
      fields: [],
      error: 'error' in validated ? validated.error : 'Invalid JSON',
    };
  }
  if (!('schema' in validated)) {
    return { isComplex: true, fields: [], error: 'Invalid JSON' };
  }

  const root = validated.schema;
  if (
    '$ref' in root ||
    'oneOf' in root ||
    'anyOf' in root ||
    'allOf' in root ||
    'enum' in root
  ) {
    return { isComplex: true, fields: [] };
  }

  if (root.type !== undefined && root.type !== 'object') {
    return { isComplex: true, fields: [] };
  }

  if (root.properties === undefined) {
    return { isComplex: false, fields: [] };
  }

  if (!isPlainObject(root.properties)) {
    return { isComplex: true, fields: [] };
  }

  const requiredSet = new Set<string>(
    Array.isArray(root.required)
      ? root.required.filter((item): item is string => typeof item === 'string')
      : []
  );

  const fields: PlaygroundSchemaField[] = [];
  let idx = 0;

  for (const [name, rawDef] of Object.entries(root.properties)) {
    if (!isPlainObject(rawDef)) {
      return { isComplex: true, fields: [] };
    }
    if (
      '$ref' in rawDef ||
      'oneOf' in rawDef ||
      'anyOf' in rawDef ||
      'allOf' in rawDef ||
      'enum' in rawDef ||
      'properties' in rawDef
    ) {
      return { isComplex: true, fields: [] };
    }

    const fieldType = rawDef.type;
    if (typeof fieldType !== 'string' || !VALID_SCHEMA_FIELD_TYPES.has(fieldType as PlaygroundSchemaFieldType)) {
      return { isComplex: true, fields: [] };
    }

    const typedFieldType = fieldType as PlaygroundSchemaFieldType;
    let itemsType: Exclude<PlaygroundSchemaFieldType, 'array'> | undefined;

    if (typedFieldType === 'array') {
      if (rawDef.items !== undefined) {
        if (!isPlainObject(rawDef.items)) {
          return { isComplex: true, fields: [] };
        }
        if (
          '$ref' in rawDef.items ||
          'oneOf' in rawDef.items ||
          'anyOf' in rawDef.items ||
          'allOf' in rawDef.items ||
          'enum' in rawDef.items ||
          'properties' in rawDef.items
        ) {
          return { isComplex: true, fields: [] };
        }
        const rawItemType = rawDef.items.type;
        if (
          typeof rawItemType !== 'string' ||
          rawItemType === 'object' ||
          !VALID_ARRAY_ITEM_TYPES.has(rawItemType as Exclude<PlaygroundSchemaFieldType, 'array'>)
        ) {
          return { isComplex: true, fields: [] };
        }
        itemsType = rawItemType as Exclude<PlaygroundSchemaFieldType, 'array'>;
      } else {
        itemsType = 'string';
      }
    }

    fields.push({
      id: `field-${idx++}-${name}`,
      name,
      type: typedFieldType,
      description: typeof rawDef.description === 'string' ? rawDef.description : undefined,
      required: requiredSet.has(name),
      ...(typedFieldType === 'array' ? { itemsType } : {}),
    });
  }

  return { isComplex: false, fields };
}

export function serializeSimpleSchemaFields(fields: PlaygroundSchemaField[]): string {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];

  for (const field of fields) {
    const trimmedName = field.name.trim();
    if (!trimmedName) continue;
    const def: Record<string, unknown> = { type: field.type };
    if (field.description && field.description.trim()) {
      def.description = field.description.trim();
    }
    if (field.type === 'array') {
      def.items = { type: field.itemsType || 'string' };
    }
    properties[trimmedName] = def;
    if (field.required) {
      required.push(trimmedName);
    }
  }

  const schema: Record<string, unknown> = {
    type: 'object',
    properties,
  };
  if (required.length > 0) {
    schema.required = required;
  }
  return JSON.stringify(schema, null, 2);
}

export function isPlaygroundSubmitShortcut(e: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  nativeEvent?: { isComposing?: boolean };
}): boolean {
  if (e.isComposing || e.nativeEvent?.isComposing) {
    return false;
  }
  return (
    e.key === 'Enter' &&
    Boolean(e.metaKey || e.ctrlKey) &&
    !e.altKey &&
    !e.shiftKey
  );
}

export function formatSubmitShortcutHint(): string {
  if (typeof navigator === 'undefined') {
    return 'Ctrl ↵';
  }
  const platform = `${navigator.platform || ''} ${navigator.userAgent || ''}`;
  return /mac|iphone|ipad|ipod/i.test(platform) ? '⌘ ↵' : 'Ctrl ↵';
}

export function branchSessionFromTurn(
  session: PlaygroundChatSession,
  turnId: string
): PlaygroundChatSession {
  const now = Date.now();
  const idx = session.turns.findIndex((t) => t.id === turnId);
  const slicedTurns = idx >= 0 ? session.turns.slice(0, idx + 1) : [...session.turns];
  const clonedTurns: PlaygroundChatTurn[] = slicedTurns.map((turn, i) => ({
    ...turn,
    id: `turn-${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
    attachments: turn.attachments ? turn.attachments.map((att) => ({ ...att })) : undefined,
    executionBlocks: turn.executionBlocks
      ? turn.executionBlocks.map((block) => ({ ...block }))
      : undefined,
    urlContextMetadata: turn.urlContextMetadata?.urlMetadata
      ? {
          urlMetadata: turn.urlContextMetadata.urlMetadata.map((item) => ({ ...item })),
        }
      : turn.urlContextMetadata,
    groundingMetadata: turn.groundingMetadata
      ? {
          ...turn.groundingMetadata,
          webSearchQueries: turn.groundingMetadata.webSearchQueries
            ? [...turn.groundingMetadata.webSearchQueries]
            : undefined,
          groundingChunks: turn.groundingMetadata.groundingChunks
            ? turn.groundingMetadata.groundingChunks.map((c) => ({
                ...c,
                web: c.web ? { ...c.web } : undefined,
              }))
            : undefined,
          searchEntryPoint: turn.groundingMetadata.searchEntryPoint
            ? { ...turn.groundingMetadata.searchEntryPoint }
            : undefined,
        }
      : undefined,
  }));

  return createPlaygroundSession({
    ...session,
    id: `chat-${now}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now,
    updatedAt: now,
    stopSequences: session.stopSequences ? [...session.stopSequences] : undefined,
    turns: clonedTurns,
  });
}

export function loadStarredPlaygroundModels(): string[] {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return [];
    }
    const raw = (globalThis as unknown as { localStorage?: PlaygroundStorageReader }).localStorage?.getItem(
      PLAYGROUND_STARRED_MODELS_STORAGE_KEY
    );
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
    }
    return result;
  } catch {
    return [];
  }
}

export function saveStarredPlaygroundModels(models: string[]): void {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return;
    }
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const item of models) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      normalized.push(trimmed);
    }
    (globalThis as unknown as { localStorage?: PlaygroundStorageWriter }).localStorage?.setItem(
      PLAYGROUND_STARRED_MODELS_STORAGE_KEY,
      JSON.stringify(normalized)
    );
  } catch {
    // Ignore storage errors
  }
}

export interface TurnScrollbarItem {
  id: string;
  turnIndex: number;
  label: string;
}

/**
 * Builds navigation items for the AI Studio ItemsScrollbar.
 * Consecutive user turns are grouped into a single item, and labels exceeding 39 chars
 * are truncated with '...'.
 */
export function buildTurnScrollbarItems(
  turns: ReadonlyArray<PlaygroundChatTurn>,
  fallbackLabel = 'User'
): TurnScrollbarItem[] {
  const items: TurnScrollbarItem[] = [];

  for (let idx = 0; idx < turns.length; idx++) {
    const turn = turns[idx];
    if (turn.role !== 'user') continue;

    // Group consecutive user turns
    if (idx > 0 && turns[idx - 1].role === 'user') continue;

    let text = turn.content.trim();
    if (!text && turn.attachments && turn.attachments.length > 0) {
      text = turn.attachments[0].name.trim();
    }
    if (!text) {
      text = fallbackLabel;
    }

    if (text.length > 39) {
      text = `${text.slice(0, 39)}...`;
    }

    items.push({
      id: turn.id,
      turnIndex: idx,
      label: text,
    });
  }

  return items;
}

/**
 * Generates ready-to-run API code snippets (curl, javascript fetch, python urllib)
 * including the current conversation context and unsubmitted draft prompt.
 */
export function generatePlaygroundCodeSnippet(
  language: PlaygroundCodeLanguage,
  origin: string,
  turns: PlaygroundChatTurn[],
  settings: PlaygroundRunSettings,
  draftPrompt?: string
): { code: string; filename: string } {
  const draft = draftPrompt?.trim() || '';
  const effectiveTurns = [...turns];

  if (draft) {
    effectiveTurns.push({
      id: 'draft',
      role: 'user',
      content: draft,
      timestamp: 0,
    });
  } else if (
    effectiveTurns.length === 0 ||
    effectiveTurns[effectiveTurns.length - 1].role !== 'user'
  ) {
    effectiveTurns.push({
      id: 'draft',
      role: 'user',
      content: 'INSERT_INPUT_HERE',
      timestamp: 0,
    });
  }

  const req = buildPlaygroundRequest(effectiveTurns, settings);
  const cleanOrigin = origin.replace(/\/+$/, '');
  const fullUrl = `${cleanOrigin}${req.url}`;

  if (language === 'curl') {
    return {
      code: buildPlaygroundCurlCommand(origin, effectiveTurns, settings),
      filename: 'request.sh',
    };
  }

  if (language === 'javascript') {
    const code = `// AI Studio Request Snippet (JavaScript Fetch)
const url = "${fullUrl}";
const headers = ${JSON.stringify(req.headers, null, 2)};
const body = ${JSON.stringify(req.body, null, 2)};

async function run() {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(\`HTTP \${response.status}: \${await response.text()}\`);
  }

  const result = await response.json();
  console.log(JSON.stringify(result, null, 2));
}

run().catch(console.error);
`;
    return {
      code,
      filename: 'request.js',
    };
  }

  // language === 'python'
  const code = `# AI Studio Request Snippet (Python urllib)
import json
import urllib.request

url = "${fullUrl}"
headers = ${JSON.stringify(req.headers, null, 2)}
payload = ${JSON.stringify(req.body, null, 2)}

data = json.dumps(payload).encode("utf-8")
req = urllib.request.Request(url, data=data, headers=headers, method="POST")

try:
    with urllib.request.urlopen(req) as response:
        result = response.read().decode("utf-8")
        print(result)
except Exception as e:
    print(f"Error: {e}")
`;
  return {
    code,
    filename: 'request.py',
  };
}

export const PLAYGROUND_CONTEXT_WINDOW_REFERENCE = 1_048_576;

export function calculateTokenUsageRatio(
  totalTokens: number | null | undefined,
  contextWindow: number = PLAYGROUND_CONTEXT_WINDOW_REFERENCE
): number {
  if (
    typeof totalTokens !== 'number' ||
    !Number.isFinite(totalTokens) ||
    totalTokens <= 0 ||
    !Number.isFinite(contextWindow) ||
    contextWindow <= 0
  ) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round((totalTokens / contextWindow) * 1000) / 10));
}
