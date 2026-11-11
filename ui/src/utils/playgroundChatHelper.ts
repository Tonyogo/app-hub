import defaultConfigJson from '../../../config/defaultConfig.json';
import type { SelectOptionItem } from './logPayloadHelpers';
import type { PlaygroundAttachment } from './fileAttachmentHelper';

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

export const PLAYGROUND_DEFAULT_MODELS: readonly string[] =
  Array.isArray(defaultConfigJson.playgroundModels) && defaultConfigJson.playgroundModels.length > 0
    ? defaultConfigJson.playgroundModels
    : ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-pro-latest'];

export type PlaygroundProtocol = 'gemini';

export interface PlaygroundChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: PlaygroundAttachment[];
  thinking?: string;
  groundingMetadata?: GroundingMetadata;
  latencyMs?: number;
  statusCode?: number;
  inputTokens?: number;
  outputTokens?: number;
  isError?: boolean;
  timestamp: number;
}

export interface PlaygroundRunSettings {
  protocol?: PlaygroundProtocol;
  model: string;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  thinkingEnabled: boolean;
  searchEnabled: boolean;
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

  if (settings.searchEnabled) {
    body.tools = [{ googleSearch: {} }];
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

export function extractSseDataDelta(
  dataStr: string,
  _protocol?: PlaygroundProtocol
): {
  textDelta: string;
  thinkingDelta: string;
  inputTokens?: number;
  outputTokens?: number;
  groundingMetadata?: GroundingMetadata;
} {
  let textDelta = '';
  let thinkingDelta = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let groundingMetadata: GroundingMetadata | undefined;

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

  const candidate = parsed.candidates?.[0];
  if (candidate?.content?.parts && Array.isArray(candidate.content.parts)) {
    for (const part of candidate.content.parts) {
      if (part.thought) {
        thinkingDelta += typeof part.thought === 'string' ? part.thought : part.text || '';
      } else if (part.text) {
        textDelta += part.text;
      }
    }
  }
  if (candidate?.groundingMetadata && typeof candidate.groundingMetadata === 'object') {
    groundingMetadata = candidate.groundingMetadata;
  }
  if (parsed.usageMetadata) {
    if (typeof parsed.usageMetadata.promptTokenCount === 'number') {
      inputTokens = parsed.usageMetadata.promptTokenCount;
    }
    if (typeof parsed.usageMetadata.candidatesTokenCount === 'number') {
      outputTokens = parsed.usageMetadata.candidatesTokenCount;
    }
  }

  return { textDelta, thinkingDelta, inputTokens, outputTokens, groundingMetadata };
}

export function extractNonStreamResult(
  json: any,
  _protocol?: PlaygroundProtocol
): {
  text: string;
  thinking: string;
  inputTokens?: number;
  outputTokens?: number;
  groundingMetadata?: GroundingMetadata;
} {
  let text = '';
  let thinking = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let groundingMetadata: GroundingMetadata | undefined;

  if (!json || typeof json !== 'object') {
    return { text, thinking, inputTokens, outputTokens };
  }

  const candidate = json.candidates?.[0];
  if (candidate?.content?.parts && Array.isArray(candidate.content.parts)) {
    for (const part of candidate.content.parts) {
      if (part.thought) {
        thinking += typeof part.thought === 'string' ? part.thought : part.text || '';
      } else if (part.text) {
        text += part.text;
      }
    }
  }
  if (candidate?.groundingMetadata && typeof candidate.groundingMetadata === 'object') {
    groundingMetadata = candidate.groundingMetadata;
  }
  if (json.usageMetadata) {
    if (typeof json.usageMetadata.promptTokenCount === 'number') {
      inputTokens = json.usageMetadata.promptTokenCount;
    }
    if (typeof json.usageMetadata.candidatesTokenCount === 'number') {
      outputTokens = json.usageMetadata.candidatesTokenCount;
    }
  }

  return { text, thinking, inputTokens, outputTokens, groundingMetadata };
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
    protocol: 'gemini',
    searchEnabled: Boolean(partial.searchEnabled),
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
    protocol: s.protocol || 'gemini',
    searchEnabled: Boolean(s.searchEnabled),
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

export type PlaygroundCodeLanguage = 'curl' | 'javascript' | 'python';

export type PlaygroundSamplingPreset = 'custom' | 'code' | 'balanced' | 'creative';

export const PLAYGROUND_SAMPLING_PRESETS: ReadonlyArray<{
  value: Exclude<PlaygroundSamplingPreset, 'custom'>;
  label: string;
  temperature: number;
  topP: number;
  topK: number;
}> = [
  { value: 'code', label: 'Code', temperature: 0.1, topP: 0.95, topK: 40 },
  { value: 'balanced', label: 'Balanced', temperature: 1.0, topP: 0.95, topK: 40 },
  { value: 'creative', label: 'Creative', temperature: 1.1, topP: 0.95, topK: 40 },
];

export function resolvePlaygroundSamplingPreset(temperature: number): PlaygroundSamplingPreset {
  if (Math.abs(temperature - 0.1) < 0.001) return 'code';
  if (Math.abs(temperature - 1.0) < 0.001) return 'balanced';
  if (Math.abs(temperature - 1.1) < 0.001) return 'creative';
  return 'custom';
}

/**
 * Extracts the latest bold heading from thinking markdown lines (e.g. `**Designing Architecture**`).
 * Used by ThoughtChunk collapsed footer. Returns '' if no bold heading is found.
 */
export function extractLatestThoughtHeading(thinkingText?: string | null): string {
  if (!thinkingText || typeof thinkingText !== 'string' || !thinkingText.trim()) return '';
  const headings = thinkingText
    .split('\n')
    .map(
      (line) =>
        line
          .trim()
          .match(/\*\*(.*)\*\*/)?.[1]
          ?.trim() ?? ''
    )
    .filter(Boolean);
  return headings.at(-1) ?? '';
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
