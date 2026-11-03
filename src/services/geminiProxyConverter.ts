import {
  ClaudeContentBlockResult,
  ClaudeMessageResponse,
  ClaudeRequest,
  GeminiCandidate,
  GeminiContent,
  GeminiCountTokensRequest,
  GeminiFunctionDeclaration,
  GeminiGenerateContentRequest,
  GeminiGenerateContentResponse,
  GeminiGenerationConfig,
  GeminiModelInfo,
  GeminiModelsListResponse,
  GeminiPart,
  GeminiTool,
  GeminiToolConfig,
  NormalizedErrorResponse,
} from '../types';

const DISALLOWED_SCHEMA_KEYWORDS = new Set([
  '$schema',
  'additionalProperties',
  'default',
  'examples',
  'title',
  '$id',
  '$ref',
  'definitions',
  '$defs',
  'const',
  'propertyNames',
  'patternProperties',
]);

export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'object' };
  }

  const raw = schema as Record<string, unknown>;
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (DISALLOWED_SCHEMA_KEYWORDS.has(key)) {
      continue;
    }

    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const cleanProperties: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        cleanProperties[propName] = sanitizeGeminiSchema(propSchema);
      }
      result.properties = cleanProperties;
      continue;
    }

    if (key === 'items') {
      result.items = sanitizeGeminiSchema(value);
      continue;
    }

    if (key === 'type') {
      if (Array.isArray(value)) {
        const hasNull = value.includes('null');
        const mainType = value.find((t) => t !== 'null' && typeof t === 'string');
        result.type = typeof mainType === 'string' ? mainType : 'string';
        if (hasNull) {
          result.nullable = true;
        }
      } else if (typeof value === 'string') {
        result.type = value;
      }
      continue;
    }

    if (key === 'anyOf' || key === 'oneOf') {
      if (Array.isArray(value)) {
        result[key] = value.map((v) => sanitizeGeminiSchema(v));
      }
      continue;
    }

    if (value !== undefined) {
      result[key] = value;
    }
  }

  return result;
}

function generateRandomId(prefix: string): string {
  const hex = crypto.randomUUID().replace(/-/g, '');
  return `${prefix}${hex.slice(0, 24)}`;
}

export function convertClaudeToGeminiRequest(
  claudeReq: ClaudeRequest,
  options?: { isHighEffort?: boolean }
): GeminiGenerateContentRequest {
  let systemInstruction: { parts: Array<{ text: string }> } | undefined;

  if (typeof claudeReq.system === 'string') {
    const trimmed = claudeReq.system.trim();
    if (trimmed) {
      systemInstruction = { parts: [{ text: trimmed }] };
    }
  } else if (Array.isArray(claudeReq.system)) {
    const textParts = claudeReq.system
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
          return item.text.trim();
        }
        return '';
      })
      .filter(Boolean);

    if (textParts.length > 0) {
      systemInstruction = { parts: [{ text: textParts.join('\n') }] };
    }
  }

  // Pass 1: resolve tool_use ids to tool names for functionResponse pairing
  const toolIdToName = new Map<string, string>();
  for (const msg of claudeReq.messages || []) {
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (
          block &&
          typeof block === 'object' &&
          'type' in block &&
          block.type === 'tool_use' &&
          'id' in block &&
          typeof block.id === 'string' &&
          'name' in block &&
          typeof block.name === 'string'
        ) {
          toolIdToName.set(block.id, block.name);
        }
      }
    }
  }

  // Pass 2: map messages and merge adjacent messages with identical roles
  const contents: GeminiContent[] = [];

  for (const msg of claudeReq.messages || []) {
    const mappedRole: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';
    const parts: GeminiPart[] = [];

    if (typeof msg.content === 'string') {
      parts.push({ text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!block || typeof block !== 'object' || !('type' in block)) continue;

        if (block.type === 'text') {
          const textVal = typeof block.text === 'string' ? block.text : '';
          if (textVal !== '' || msg.content.length === 1) {
            parts.push({ text: textVal });
          }
        } else if (block.type === 'thinking') {
          if (typeof block.thinking === 'string' && block.thinking.length > 0) {
            parts.push({ text: block.thinking, thought: true });
          }
        } else if (block.type === 'image' || block.type === 'document') {
          const source = block.source as
            { type?: string; media_type?: string; data?: string } | undefined;
          if (source && source.type === 'base64') {
            parts.push({
              inlineData: {
                mimeType: source.media_type || 'application/octet-stream',
                data: String(source.data || ''),
              },
            });
          }
        } else if (block.type === 'tool_use') {
          const toolArgs =
            block.input && typeof block.input === 'object' && !Array.isArray(block.input)
              ? (block.input as Record<string, unknown>)
              : {};
          parts.push({
            functionCall: {
              name: String(block.name || ''),
              args: toolArgs,
            },
          });
        } else if (block.type === 'tool_result') {
          const toolId = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
          const toolName =
            (typeof block.name === 'string' && block.name) ||
            toolIdToName.get(toolId) ||
            toolId ||
            'tool';

          let resultData: unknown = '';
          if (typeof block.content === 'string') {
            resultData = block.content;
          } else if (Array.isArray(block.content)) {
            resultData = (block.content as unknown[])
              .map((b: unknown) => {
                if (
                  typeof b === 'object' &&
                  b !== null &&
                  'text' in b &&
                  typeof (b as { text: unknown }).text === 'string'
                ) {
                  return (b as { text: string }).text;
                }
                return JSON.stringify(b);
              })
              .join('\n');
          } else if (block.content !== undefined) {
            resultData = block.content;
          }

          const responseObj: Record<string, unknown> = {
            result: resultData,
          };
          if (block.is_error) {
            responseObj.is_error = true;
          }

          parts.push({
            functionResponse: {
              name: toolName,
              response: responseObj,
            },
          });
        }
      }
    }

    if (parts.length === 0) {
      parts.push({ text: '' });
    }

    // Merge consecutive messages with identical mapped role for Gemini alternating-turn validation
    if (contents.length > 0 && contents[contents.length - 1].role === mappedRole) {
      contents[contents.length - 1].parts.push(...parts);
    } else {
      contents.push({ role: mappedRole, parts });
    }
  }

  // Tools & tool_choice
  let tools: GeminiTool[] | undefined;
  if (Array.isArray(claudeReq.tools) && claudeReq.tools.length > 0) {
    const functionDeclarations: GeminiFunctionDeclaration[] = claudeReq.tools.map((t) => ({
      name: String(t.name),
      ...(t.description ? { description: String(t.description) } : {}),
      ...(t.input_schema ? { parameters: sanitizeGeminiSchema(t.input_schema) } : {}),
    }));
    tools = [{ functionDeclarations }];
  }

  let toolConfig: GeminiToolConfig | undefined;
  if (claudeReq.tool_choice) {
    if (typeof claudeReq.tool_choice === 'string') {
      const mode = claudeReq.tool_choice.toLowerCase();
      if (mode === 'auto') {
        toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
      } else if (mode === 'any') {
        toolConfig = { functionCallingConfig: { mode: 'ANY' } };
      } else if (mode === 'none') {
        toolConfig = { functionCallingConfig: { mode: 'NONE' } };
      }
    } else if (typeof claudeReq.tool_choice === 'object') {
      const tc = claudeReq.tool_choice as { type?: string; name?: string };
      if (tc.type === 'auto') {
        toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
      } else if (tc.type === 'any') {
        toolConfig = { functionCallingConfig: { mode: 'ANY' } };
      } else if (tc.type === 'none') {
        toolConfig = { functionCallingConfig: { mode: 'NONE' } };
      } else if (tc.type === 'tool' && tc.name) {
        toolConfig = {
          functionCallingConfig: {
            mode: 'ANY',
            allowedFunctionNames: [tc.name],
          },
        };
      }
    }
  }

  // Generation & thinking config
  const generationConfig: GeminiGenerationConfig = {};
  if (typeof claudeReq.max_tokens === 'number') {
    generationConfig.maxOutputTokens = claudeReq.max_tokens;
  }
  if (typeof claudeReq.temperature === 'number') {
    generationConfig.temperature = claudeReq.temperature;
  }
  if (typeof claudeReq.top_p === 'number') {
    generationConfig.topP = claudeReq.top_p;
  }
  if (typeof claudeReq.top_k === 'number') {
    generationConfig.topK = claudeReq.top_k;
  }
  if (Array.isArray(claudeReq.stop_sequences)) {
    generationConfig.stopSequences = claudeReq.stop_sequences;
  }

  const isHighEffort =
    Boolean(options?.isHighEffort) ||
    claudeReq.output_config?.effort === 'high' ||
    (typeof claudeReq.thinking === 'object' &&
      claudeReq.thinking !== null &&
      (claudeReq.thinking as { type?: string }).type === 'enabled');

  const budgetTokens =
    typeof claudeReq.thinking === 'object' &&
    claudeReq.thinking !== null &&
    typeof (claudeReq.thinking as { budget_tokens?: number }).budget_tokens === 'number'
      ? (claudeReq.thinking as { budget_tokens: number }).budget_tokens
      : 24576;

  if (isHighEffort) {
    generationConfig.thinkingConfig = {
      includeThoughts: true,
      thinkingBudget: budgetTokens,
    };
  }

  const result: GeminiGenerateContentRequest = { contents };
  if (systemInstruction) result.systemInstruction = systemInstruction;
  if (tools) result.tools = tools;
  if (toolConfig) result.toolConfig = toolConfig;
  if (Object.keys(generationConfig).length > 0) result.generationConfig = generationConfig;

  return result;
}

export function convertClaudeToGeminiCountTokensRequest(
  claudeReq: ClaudeRequest
): GeminiCountTokensRequest {
  const geminiReq = convertClaudeToGeminiRequest(claudeReq);
  return { contents: geminiReq.contents };
}

export function convertGeminiToClaudeResponse(
  geminiRes: unknown,
  requestedModel: string
): ClaudeMessageResponse {
  const res = geminiRes as GeminiGenerateContentResponse | null | undefined;
  const candidate: GeminiCandidate | undefined = res?.candidates?.[0];
  const parts: GeminiPart[] = candidate?.content?.parts || [];
  const content: ClaudeContentBlockResult[] = [];
  let hasToolUse = false;

  for (const part of parts) {
    if (part.thought === true && typeof part.text === 'string') {
      content.push({ type: 'thinking', thinking: part.text });
    } else if (!part.thought && typeof part.text === 'string') {
      content.push({ type: 'text', text: part.text });
    } else if (part.functionCall) {
      hasToolUse = true;
      content.push({
        type: 'tool_use',
        id: generateRandomId('toolu_'),
        name: part.functionCall.name,
        input:
          part.functionCall.args && typeof part.functionCall.args === 'object'
            ? part.functionCall.args
            : {},
      });
    }
  }

  if (content.length === 0) {
    content.push({ type: 'text', text: '' });
  }

  let stopReason: 'end_turn' | 'max_tokens' | 'tool_use' | string = 'end_turn';
  if (hasToolUse) {
    stopReason = 'tool_use';
  } else if (candidate?.finishReason === 'MAX_TOKENS') {
    stopReason = 'max_tokens';
  } else if (candidate?.finishReason === 'STOP') {
    stopReason = 'end_turn';
  }

  const inputTokens = res?.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens =
    (res?.usageMetadata?.candidatesTokenCount ?? 0) + (res?.usageMetadata?.thoughtsTokenCount ?? 0);

  return {
    id: generateRandomId('msg_'),
    type: 'message',
    role: 'assistant',
    model: requestedModel,
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
    },
  };
}

export function convertGeminiToClaudeCountTokensResponse(geminiRes: unknown): {
  input_tokens: number;
} {
  const totalTokens =
    typeof (geminiRes as { totalTokens?: number })?.totalTokens === 'number'
      ? (geminiRes as { totalTokens: number }).totalTokens
      : 0;
  return { input_tokens: totalTokens };
}

export function convertGeminiToClaudeModelsResponse(geminiModelsRes: unknown): {
  data: Array<{ id: string; type: 'model'; display_name: string; created_at: string }>;
  object: 'list';
} {
  const models = (geminiModelsRes as GeminiModelsListResponse | null | undefined)?.models || [];
  const data = models.map((m: GeminiModelInfo) => {
    const id = String(m.name || '').replace(/^models\//, '');
    const displayName = m.displayName || id;
    return {
      id,
      type: 'model' as const,
      display_name: displayName,
      created_at: '2025-01-01T00:00:00Z',
    };
  });
  return { data, object: 'list' };
}

export function convertGeminiToClaudeModelDetail(
  geminiModel: unknown,
  fallbackModelId?: string
): { id: string; type: 'model'; display_name: string; created_at: string } {
  const m = geminiModel as GeminiModelInfo | null | undefined;
  const rawId = m?.name || fallbackModelId || '';
  const id = rawId.replace(/^models\//, '');
  const displayName = m?.displayName || id;
  return {
    id,
    type: 'model',
    display_name: displayName,
    created_at: '2025-01-01T00:00:00Z',
  };
}

export function convertGeminiErrorToClaudeError(
  geminiErr: unknown,
  status?: number
): NormalizedErrorResponse {
  let message = 'An error occurred with the Gemini upstream service.';
  if (typeof geminiErr === 'string') {
    message = geminiErr;
  } else if (geminiErr && typeof geminiErr === 'object') {
    const errObj = geminiErr as { error?: { message?: string }; message?: string };
    if (typeof errObj.error?.message === 'string') {
      message = errObj.error.message;
    } else if (typeof errObj.message === 'string') {
      message = errObj.message;
    }
  }

  let errorType = 'api_error';
  if (status === 400) {
    errorType = 'invalid_request_error';
  } else if (status === 401 || status === 403) {
    errorType = 'permission_error';
  } else if (status === 404) {
    errorType = 'not_found_error';
  } else if (status === 429) {
    errorType = 'rate_limit_error';
  }

  return {
    type: 'error',
    error: {
      type: errorType,
      message,
    },
  };
}

export function createGeminiToClaudeSseTransformStream(
  requestedModel: string
): TransformStream<Uint8Array, Uint8Array> {
  const msgId = generateRandomId('msg_');
  let messageStarted = false;
  let currentBlockType: 'thinking' | 'text' | null = null;
  let currentBlockIndex = -1;
  let hasToolUse = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let finishStopReason: 'end_turn' | 'max_tokens' | null = null;

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = '';

  const emitEvent = (
    controller: TransformStreamDefaultController<Uint8Array>,
    eventType: string,
    data: unknown
  ) => {
    controller.enqueue(encoder.encode(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`));
  };

  const closeCurrentBlock = (controller: TransformStreamDefaultController<Uint8Array>) => {
    if (currentBlockType !== null && currentBlockIndex >= 0) {
      emitEvent(controller, 'content_block_stop', {
        type: 'content_block_stop',
        index: currentBlockIndex,
      });
      currentBlockType = null;
    }
  };

  const processLine = (
    controller: TransformStreamDefaultController<Uint8Array>,
    rawLine: string
  ) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;

    let parsed: GeminiGenerateContentResponse;
    try {
      parsed = JSON.parse(dataStr) as GeminiGenerateContentResponse;
    } catch {
      return;
    }

    if (!messageStarted) {
      messageStarted = true;
      if (typeof parsed.usageMetadata?.promptTokenCount === 'number') {
        inputTokens = parsed.usageMetadata.promptTokenCount;
      }
      emitEvent(controller, 'message_start', {
        type: 'message_start',
        message: {
          id: msgId,
          type: 'message',
          role: 'assistant',
          model: requestedModel,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: inputTokens,
            output_tokens: 0,
          },
        },
      });
    }

    const candidate = parsed.candidates?.[0];
    if (candidate?.finishReason === 'MAX_TOKENS') {
      finishStopReason = 'max_tokens';
    } else if (candidate?.finishReason === 'STOP') {
      finishStopReason = 'end_turn';
    }

    const parts = candidate?.content?.parts || [];
    for (const part of parts) {
      if (part.thought === true && typeof part.text === 'string') {
        if (currentBlockType !== 'thinking') {
          closeCurrentBlock(controller);
          currentBlockIndex++;
          currentBlockType = 'thinking';
          emitEvent(controller, 'content_block_start', {
            type: 'content_block_start',
            index: currentBlockIndex,
            content_block: {
              type: 'thinking',
              thinking: '',
            },
          });
        }
        emitEvent(controller, 'content_block_delta', {
          type: 'content_block_delta',
          index: currentBlockIndex,
          delta: {
            type: 'thinking_delta',
            thinking: part.text,
          },
        });
      } else if (!part.thought && typeof part.text === 'string') {
        if (currentBlockType !== 'text') {
          closeCurrentBlock(controller);
          currentBlockIndex++;
          currentBlockType = 'text';
          emitEvent(controller, 'content_block_start', {
            type: 'content_block_start',
            index: currentBlockIndex,
            content_block: {
              type: 'text',
              text: '',
            },
          });
        }
        emitEvent(controller, 'content_block_delta', {
          type: 'content_block_delta',
          index: currentBlockIndex,
          delta: {
            type: 'text_delta',
            text: part.text,
          },
        });
      } else if (part.functionCall) {
        closeCurrentBlock(controller);
        currentBlockIndex++;
        hasToolUse = true;
        const toolId = generateRandomId('toolu_');
        emitEvent(controller, 'content_block_start', {
          type: 'content_block_start',
          index: currentBlockIndex,
          content_block: {
            type: 'tool_use',
            id: toolId,
            name: part.functionCall.name,
            input: {},
          },
        });
        emitEvent(controller, 'content_block_delta', {
          type: 'content_block_delta',
          index: currentBlockIndex,
          delta: {
            type: 'input_json_delta',
            partial_json: JSON.stringify(part.functionCall.args ?? {}),
          },
        });
        emitEvent(controller, 'content_block_stop', {
          type: 'content_block_stop',
          index: currentBlockIndex,
        });
      }
    }

    if (parsed.usageMetadata) {
      if (typeof parsed.usageMetadata.promptTokenCount === 'number') {
        inputTokens = parsed.usageMetadata.promptTokenCount;
      }
      outputTokens =
        (parsed.usageMetadata.candidatesTokenCount ?? 0) +
        (parsed.usageMetadata.thoughtsTokenCount ?? 0);
    }
  };

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        processLine(controller, line);
      }
    },
    flush(controller) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        const remainingLines = buffer.split('\n');
        for (const line of remainingLines) {
          processLine(controller, line);
        }
      }

      if (!messageStarted) {
        messageStarted = true;
        emitEvent(controller, 'message_start', {
          type: 'message_start',
          message: {
            id: msgId,
            type: 'message',
            role: 'assistant',
            model: requestedModel,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: {
              input_tokens: inputTokens,
              output_tokens: 0,
            },
          },
        });
      }

      closeCurrentBlock(controller);

      const finalStopReason = hasToolUse ? 'tool_use' : finishStopReason || 'end_turn';
      emitEvent(controller, 'message_delta', {
        type: 'message_delta',
        delta: {
          stop_reason: finalStopReason,
          stop_sequence: null,
        },
        usage: {
          output_tokens: outputTokens,
        },
      });
      emitEvent(controller, 'message_stop', {
        type: 'message_stop',
      });
    },
  });
}

export const geminiProxyConverter = {
  sanitizeGeminiSchema,
  convertClaudeToGeminiRequest,
  convertClaudeToGeminiCountTokensRequest,
  convertGeminiToClaudeResponse,
  convertGeminiToClaudeCountTokensResponse,
  convertGeminiToClaudeModelsResponse,
  convertGeminiToClaudeModelDetail,
  convertGeminiErrorToClaudeError,
  createGeminiToClaudeSseTransformStream,
};
