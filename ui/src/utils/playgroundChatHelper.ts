import defaultConfigJson from '../../../config/defaultConfig.json';
import type { SelectOptionItem } from './logPayloadHelpers';
import type { PlaygroundAttachment } from './fileAttachmentHelper';

export type { PlaygroundAttachment };

export const PLAYGROUND_DEFAULT_MODELS: readonly string[] =
  Array.isArray(defaultConfigJson.playgroundModels) && defaultConfigJson.playgroundModels.length > 0
    ? defaultConfigJson.playgroundModels
    : ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-pro-latest'];

export type PlaygroundProtocol = 'gemini' | 'claude';

export interface PlaygroundChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: PlaygroundAttachment[];
  thinking?: string;
  latencyMs?: number;
  statusCode?: number;
  inputTokens?: number;
  outputTokens?: number;
  isError?: boolean;
  timestamp: number;
}

export interface PlaygroundRunSettings {
  protocol: PlaygroundProtocol;
  model: string;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  thinkingEnabled: boolean;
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

  if (settings.protocol === 'gemini') {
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
    if (settings.thinkingEnabled) {
      generationConfig.thinkingConfig = {
        includeThoughts: true,
        thinkingBudget: 24576,
      };
    }

    const body: Record<string, any> = {
      contents,
      generationConfig,
    };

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

  // Claude protocol
  const url = '/v1/messages';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
  };
  if (effectiveKey) {
    headers['x-api-key'] = effectiveKey;
  }
  if (settings.adminKey?.trim()) {
    headers['x-admin-key'] = settings.adminKey.trim();
  }

  const messages = validTurns.map((t) => {
    const role = t.role === 'assistant' ? 'assistant' : 'user';
    if (!t.attachments || t.attachments.length === 0) {
      return {
        role,
        content: t.content,
      };
    }

    const blocks: Array<Record<string, unknown>> = [];
    for (const att of t.attachments) {
      if (att.category === 'image') {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: att.type || 'image/png',
            data: att.base64Data || '',
          },
        });
      } else if (att.category === 'document') {
        blocks.push({
          type: 'document',
          source: {
            type: 'base64',
            media_type: att.type || 'application/pdf',
            data: att.base64Data || '',
          },
        });
      } else if (att.category === 'text') {
        const ext = att.name.includes('.') ? att.name.split('.').pop() || '' : '';
        blocks.push({
          type: 'text',
          text: `[File: ${att.name}]\n\`\`\`${ext}\n${att.textContent || ''}\n\`\`\``,
        });
      }
    }

    if (t.content.trim().length > 0) {
      blocks.push({
        type: 'text',
        text: t.content,
      });
    }

    return {
      role,
      content: blocks,
    };
  });

  const body: Record<string, any> = {
    model,
    stream: settings.stream,
    max_tokens: settings.maxTokens,
    temperature: settings.temperature,
    messages,
  };

  if (settings.systemInstruction.trim()) {
    body.system = settings.systemInstruction.trim();
  }
  if (settings.thinkingEnabled) {
    body.output_config = { effort: 'high' };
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

export function extractSseDataDelta(
  dataStr: string,
  protocol: PlaygroundProtocol
): { textDelta: string; thinkingDelta: string; inputTokens?: number; outputTokens?: number } {
  let textDelta = '';
  let thinkingDelta = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

  let raw = dataStr.trim();
  if (raw.startsWith('data:')) {
    raw = raw.replace(/^data:\s*/, '').trim();
  }
  if (!raw || raw === '[DONE]') {
    return { textDelta, thinkingDelta, inputTokens, outputTokens };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { textDelta, thinkingDelta, inputTokens, outputTokens };
  }

  if (protocol === 'gemini') {
    const candidate = parsed.candidates?.[0];
    if (candidate?.content?.parts && Array.isArray(candidate.content.parts)) {
      for (const part of candidate.content.parts) {
        if (part.thought) {
          thinkingDelta += part.text || '';
        } else if (part.text) {
          textDelta += part.text;
        }
      }
    }
    if (parsed.usageMetadata) {
      if (typeof parsed.usageMetadata.promptTokenCount === 'number') {
        inputTokens = parsed.usageMetadata.promptTokenCount;
      }
      if (typeof parsed.usageMetadata.candidatesTokenCount === 'number') {
        outputTokens = parsed.usageMetadata.candidatesTokenCount;
      }
    }
  } else {
    // Claude protocol
    if (parsed.type === 'content_block_delta') {
      if (parsed.delta?.type === 'thinking_delta') {
        thinkingDelta += parsed.delta.thinking || '';
      } else if (parsed.delta?.type === 'text_delta') {
        textDelta += parsed.delta.text || '';
      }
    } else if (parsed.type === 'message_start') {
      if (typeof parsed.message?.usage?.input_tokens === 'number') {
        inputTokens = parsed.message.usage.input_tokens;
      }
      if (typeof parsed.message?.usage?.output_tokens === 'number') {
        outputTokens = parsed.message.usage.output_tokens;
      }
    } else if (parsed.type === 'message_delta') {
      if (typeof parsed.usage?.output_tokens === 'number') {
        outputTokens = parsed.usage.output_tokens;
      }
      if (typeof parsed.usage?.input_tokens === 'number') {
        inputTokens = parsed.usage.input_tokens;
      }
    }
  }

  return { textDelta, thinkingDelta, inputTokens, outputTokens };
}

export function extractNonStreamResult(
  json: any,
  protocol: PlaygroundProtocol
): { text: string; thinking: string; inputTokens?: number; outputTokens?: number } {
  let text = '';
  let thinking = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

  if (!json || typeof json !== 'object') {
    return { text, thinking, inputTokens, outputTokens };
  }

  if (protocol === 'gemini') {
    const candidate = json.candidates?.[0];
    if (candidate?.content?.parts && Array.isArray(candidate.content.parts)) {
      for (const part of candidate.content.parts) {
        if (part.thought) {
          thinking += part.text || '';
        } else if (part.text) {
          text += part.text;
        }
      }
    }
    if (json.usageMetadata) {
      if (typeof json.usageMetadata.promptTokenCount === 'number') {
        inputTokens = json.usageMetadata.promptTokenCount;
      }
      if (typeof json.usageMetadata.candidatesTokenCount === 'number') {
        outputTokens = json.usageMetadata.candidatesTokenCount;
      }
    }
  } else {
    // Claude protocol
    if (Array.isArray(json.content)) {
      for (const block of json.content) {
        if (block.type === 'thinking') {
          thinking += block.thinking || '';
        } else if (block.type === 'text') {
          text += block.text || '';
        }
      }
    } else if (typeof json.content === 'string') {
      text = json.content;
    }
    if (json.usage) {
      if (typeof json.usage.input_tokens === 'number') {
        inputTokens = json.usage.input_tokens;
      }
      if (typeof json.usage.output_tokens === 'number') {
        outputTokens = json.usage.output_tokens;
      }
    }
  }

  return { text, thinking, inputTokens, outputTokens };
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
  protocol: PlaygroundProtocol;
  model: string;
  isCustomModel: boolean;
  customModelName: string;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  thinkingEnabled: boolean;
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
    protocol: partial.protocol === 'claude' ? 'claude' : 'gemini',
    model: partial.model || PLAYGROUND_DEFAULT_MODELS[0] || 'gemini-flash-lite-latest',
    isCustomModel: Boolean(partial.isCustomModel),
    customModelName: partial.customModelName || '',
    temperature: typeof partial.temperature === 'number' ? partial.temperature : 1.0,
    maxTokens: typeof partial.maxTokens === 'number' ? partial.maxTokens : 8192,
    stream: partial.stream !== false,
    thinkingEnabled: Boolean(partial.thinkingEnabled),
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
  turns: ReadonlyArray<PlaygroundChatTurn>,
  isStreaming: boolean
): boolean {
  return isStreaming || turns.length > 0;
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
          protocol: item.protocol === 'claude' ? 'claude' : 'gemini',
          model: typeof item.model === 'string' ? item.model : 'gemini-flash-lite-latest',
          isCustomModel: Boolean(item.isCustomModel),
          customModelName: typeof item.customModelName === 'string' ? item.customModelName : '',
          temperature: typeof item.temperature === 'number' ? item.temperature : 1.0,
          maxTokens: typeof item.maxTokens === 'number' ? item.maxTokens : 8192,
          stream: item.stream !== false,
          thinkingEnabled: Boolean(item.thinkingEnabled),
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
    protocol: s.protocol,
    model: s.model,
    isCustomModel: s.isCustomModel,
    customModelName: s.customModelName,
    temperature: s.temperature,
    maxTokens: s.maxTokens,
    stream: s.stream,
    thinkingEnabled: s.thinkingEnabled,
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
