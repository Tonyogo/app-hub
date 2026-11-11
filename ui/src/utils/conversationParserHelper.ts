export interface ParsedBlock {
  type: 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'image' | 'document' | 'unknown';
  text?: string;
  thinking?: string;
  toolName?: string;
  toolId?: string;
  toolInput?: any;
  toolResult?: any;
  isError?: boolean;
  mediaType?: string;
  data?: string;
  url?: string;
  [key: string]: any;
}

/**
 * Normalizes thinking content defensively.
 * Returns valid non-empty string or null if empty/whitespace/non-string (e.g. boolean).
 */
export function normalizeThinkingText(thinking: unknown): string | null {
  if (typeof thinking !== 'string') return null;
  const trimmed = thinking.trim();
  if (!trimmed) return null;
  return thinking;
}

/**
 * Parse messages content into structured blocks (Claude format).
 */
export function parseContentToBlocks(content: any): ParsedBlock[] {
  if (typeof content === 'string') {
    return [{ type: 'text', text: content }];
  }

  if (Array.isArray(content)) {
    return content.map((item) => {
      if (typeof item === 'string') {
        return { type: 'text', text: item };
      }
      if (!item || typeof item !== 'object') {
        return { type: 'unknown' };
      }

      if (item.type === 'text') {
        return { type: 'text', text: typeof item.text === 'string' ? item.text : '' };
      }

      if (item.type === 'thinking') {
        const thinkingText = typeof item.thinking === 'string' ? item.thinking : '';
        return { type: 'thinking', thinking: thinkingText };
      }

      if (item.type === 'tool_use') {
        return {
          type: 'tool_use',
          toolName: item.name,
          toolId: item.id,
          toolInput: item.input,
        };
      }

      if (item.type === 'tool_result') {
        const resultData = item.content;
        return {
          type: 'tool_result',
          toolId: item.tool_use_id,
          toolResult: resultData,
          isError: Boolean(item.is_error),
        };
      }

      if (item.type === 'image') {
        const source = item.source || {};
        return {
          type: 'image',
          mediaType: source.media_type,
          data: source.data,
          url: source.url,
        };
      }

      if (item.type === 'document') {
        const source = item.source || {};
        return {
          type: 'document',
          mediaType: source.media_type,
          data: source.data,
          url: source.url,
        };
      }

      return { type: 'unknown', ...item };
    });
  }

  return [];
}

/**
 * Parse Gemini native parts into structured blocks.
 * In Gemini 2.0/2.5 Thinking models, thinking parts have `{ text: "...", thought: true }`.
 * Some variants or earlier specs might use `{ thought: "..." }`.
 */
export function parseGeminiPartsToBlocks(parts: any): ParsedBlock[] {
  if (!Array.isArray(parts)) return [];
  const blocks: ParsedBlock[] = [];

  parts.forEach((part) => {
    if (!part || typeof part !== 'object') return;

    if (part.thought) {
      const thinkingText =
        typeof part.thought === 'string'
          ? part.thought
          : typeof part.text === 'string'
            ? part.text
            : '';
      if (thinkingText) {
        blocks.push({ type: 'thinking', thinking: thinkingText });
      }
    } else if (part.text && typeof part.text === 'string') {
      blocks.push({ type: 'text', text: part.text });
    } else if (part.functionCall) {
      blocks.push({
        type: 'tool_use',
        toolName: part.functionCall.name,
        toolInput: part.functionCall.args,
      });
    } else if (part.functionResponse) {
      blocks.push({
        type: 'tool_result',
        toolName: part.functionResponse.name,
        toolResult: part.functionResponse.response,
      });
    } else if (part.inlineData) {
      blocks.push({
        type: 'image',
        mediaType: part.inlineData.mimeType,
        data: part.inlineData.data,
      });
    }
  });

  return blocks;
}

/**
 * Parse assistant response into structured blocks (supports Claude or Gemini, stream or non-stream).
 */
export function parseAssistantResponseToBlocks(resData: any): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];

  if (typeof resData === 'string') {
    const trimmed = resData.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        resData = JSON.parse(resData);
      } catch {
        return [{ type: 'text', text: resData }];
      }
    } else {
      return [{ type: 'text', text: resData }];
    }
  }

  if (!resData) return [];

  // 1. Claude non-streaming response object (content is array)
  if (resData.content && Array.isArray(resData.content)) {
    return parseContentToBlocks(resData.content);
  }

  // 2. Gemini native non-streaming response object (candidates[0].content.parts)
  if (
    resData.candidates &&
    Array.isArray(resData.candidates) &&
    resData.candidates[0]?.content?.parts
  ) {
    return parseGeminiPartsToBlocks(resData.candidates[0].content.parts);
  }

  // 3. Streaming array (Claude SSE events or Gemini chunks)
  if (Array.isArray(resData)) {
    // Check if it's Gemini native chunk array
    const isGeminiChunks = resData.some((chunk: any) => chunk && chunk.candidates);
    if (isGeminiChunks) {
      let accumulatedThinking = '';
      let accumulatedText = '';
      const toolCalls: any[] = [];

      resData.forEach((chunk: any) => {
        if (
          chunk?.candidates &&
          Array.isArray(chunk.candidates) &&
          chunk.candidates[0]?.content?.parts &&
          Array.isArray(chunk.candidates[0].content.parts)
        ) {
          for (const part of chunk.candidates[0].content.parts) {
            if (!part || typeof part !== 'object') continue;
            if (part.thought) {
              const thoughtDelta =
                typeof part.thought === 'string'
                  ? part.thought
                  : typeof part.text === 'string'
                    ? part.text
                    : '';
              accumulatedThinking += thoughtDelta;
            } else if (part.text && typeof part.text === 'string') {
              accumulatedText += part.text;
            }
            if (part.functionCall) {
              toolCalls.push(part.functionCall);
            }
          }
        }
      });

      if (accumulatedThinking) {
        blocks.push({ type: 'thinking', thinking: accumulatedThinking });
      }
      if (accumulatedText) {
        blocks.push({ type: 'text', text: accumulatedText });
      }
      toolCalls.forEach((tc) => {
        blocks.push({
          type: 'tool_use',
          toolName: tc.name,
          toolInput: tc.args,
        });
      });

      return blocks;
    }

    // Claude SSE stream events array
    let accumulatedThinking = '';
    let accumulatedText = '';
    const toolUseMap: Record<number, { name: string; id: string; inputJson: string }> = {};

    resData.forEach((event: any) => {
      if (!event || !event.type) return;

      if (event.type === 'content_block_start') {
        const cb = event.content_block || {};
        const idx = event.index ?? 0;
        if (cb.type === 'thinking') {
          accumulatedThinking += typeof cb.thinking === 'string' ? cb.thinking : '';
        } else if (cb.type === 'text') {
          accumulatedText += typeof cb.text === 'string' ? cb.text : '';
        } else if (cb.type === 'tool_use') {
          toolUseMap[idx] = {
            name: cb.name || '',
            id: cb.id || '',
            inputJson: '',
          };
        }
      } else if (event.type === 'content_block_delta') {
        const delta = event.delta || {};
        const idx = event.index ?? 0;
        if (delta.type === 'thinking_delta') {
          accumulatedThinking += typeof delta.thinking === 'string' ? delta.thinking : '';
        } else if (delta.type === 'text_delta') {
          accumulatedText += typeof delta.text === 'string' ? delta.text : '';
        } else if (delta.type === 'input_json_delta') {
          if (!toolUseMap[idx]) {
            toolUseMap[idx] = { name: '', id: '', inputJson: '' };
          }
          toolUseMap[idx].inputJson += delta.partial_json || '';
        }
      }
    });

    if (accumulatedThinking) {
      blocks.push({ type: 'thinking', thinking: accumulatedThinking });
    }

    if (accumulatedText) {
      blocks.push({ type: 'text', text: accumulatedText });
    }

    Object.values(toolUseMap).forEach((tool) => {
      let parsedInput: any = tool.inputJson;
      try {
        parsedInput = JSON.parse(tool.inputJson);
      } catch {
        // keep string
      }
      blocks.push({
        type: 'tool_use',
        toolName: tool.name,
        toolId: tool.id,
        toolInput: parsedInput,
      });
    });

    return blocks;
  }

  return blocks;
}
