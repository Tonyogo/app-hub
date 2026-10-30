import defaultConfigJson from '../../../config/defaultConfig.json';

export const PLAYGROUND_DEFAULT_MODELS: readonly string[] =
  Array.isArray(defaultConfigJson.playgroundModels) && defaultConfigJson.playgroundModels.length > 0
    ? defaultConfigJson.playgroundModels
    : ['gemini-pro-latest', 'gemini-flash-latest', 'gemini-flash-lite-latest'];

export type PlaygroundProtocol = 'gemini' | 'claude';

export interface PlaygroundChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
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
  const model = settings.model.trim() || 'gemini-pro-latest';
  const effectiveKey = settings.apiKey.trim() || settings.adminKey?.trim() || '';
  const validTurns = turns.filter((t) => !t.isError && t.content.trim().length > 0);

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

    const contents = validTurns.map((t) => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: t.content }],
    }));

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

  const messages = validTurns.map((t) => ({
    role: t.role === 'assistant' ? 'assistant' : 'user',
    content: t.content,
  }));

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
