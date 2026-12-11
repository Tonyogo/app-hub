import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseGeminiPartsToBlocks,
  parseAssistantResponseToBlocks,
  parseContentToBlocks,
  normalizeThinkingText,
} from '../ui/src/utils/conversationParserHelper';

describe('ConversationView - Gemini & Claude block parsers', () => {
  describe('parseGeminiPartsToBlocks', () => {
    it('correctly parses Gemini candidate parts with thought: true', () => {
      const parts = [
        { text: 'Let me think about this step by step.', thought: true },
        { text: 'Here is the final answer.' },
      ];

      const blocks = parseGeminiPartsToBlocks(parts);
      expect(blocks).toEqual([
        { type: 'thinking', thinking: 'Let me think about this step by step.' },
        { type: 'text', text: 'Here is the final answer.' },
      ]);
      expect(typeof blocks[0].thinking).toBe('string');
    });

    it('correctly parses Gemini candidate parts with string thought property', () => {
      const parts = [{ thought: 'Reasoning process in string format' }, { text: 'Answer' }];

      const blocks = parseGeminiPartsToBlocks(parts);
      expect(blocks).toEqual([
        { type: 'thinking', thinking: 'Reasoning process in string format' },
        { type: 'text', text: 'Answer' },
      ]);
    });

    it('defensively handles thought: true with missing or empty text without crashing', () => {
      const parts = [{ thought: true }, { thought: true, text: '' }, { text: 'Valid text' }];

      const blocks = parseGeminiPartsToBlocks(parts);
      expect(blocks).toEqual([{ type: 'text', text: 'Valid text' }]);
    });

    it('correctly parses functionCall, functionResponse, and inlineData parts', () => {
      const parts = [
        { functionCall: { name: 'get_weather', args: { location: 'Tokyo' } } },
        { functionResponse: { name: 'get_weather', response: { temp: 22 } } },
        { inlineData: { mimeType: 'image/png', data: 'base64data' } },
      ];

      const blocks = parseGeminiPartsToBlocks(parts);
      expect(blocks).toEqual([
        {
          type: 'tool_use',
          toolName: 'get_weather',
          toolInput: { location: 'Tokyo' },
        },
        {
          type: 'tool_result',
          toolName: 'get_weather',
          toolResult: { temp: 22 },
        },
        {
          type: 'image',
          mediaType: 'image/png',
          data: 'base64data',
        },
      ]);
    });

    it('safely handles non-array or malformed parts input', () => {
      expect(parseGeminiPartsToBlocks(null)).toEqual([]);
      expect(parseGeminiPartsToBlocks(undefined)).toEqual([]);
      expect(parseGeminiPartsToBlocks('invalid')).toEqual([]);
      expect(parseGeminiPartsToBlocks([null, undefined, 123, 'str'])).toEqual([]);
    });
  });

  describe('parseAssistantResponseToBlocks', () => {
    it('parses Gemini non-streaming response with thinking blocks', () => {
      const resData = {
        candidates: [
          {
            content: {
              parts: [{ text: 'Deep reasoning chain...', thought: true }, { text: '42' }],
            },
          },
        ],
      };

      const blocks = parseAssistantResponseToBlocks(resData);
      expect(blocks).toEqual([
        { type: 'thinking', thinking: 'Deep reasoning chain...' },
        { type: 'text', text: '42' },
      ]);
    });

    it('aggregates Gemini streaming chunk array correctly into thinking and text blocks', () => {
      const resChunks = [
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'Thinking chunk 1... ', thought: true }],
              },
            },
          ],
        },
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'Thinking chunk 2...', thought: true }],
              },
            },
          ],
        },
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'Hello, ' }],
              },
            },
          ],
        },
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'world!' }],
              },
            },
          ],
        },
      ];

      const blocks = parseAssistantResponseToBlocks(resChunks);
      expect(blocks).toHaveLength(2);
      expect(blocks[0]).toEqual({
        type: 'thinking',
        thinking: 'Thinking chunk 1... Thinking chunk 2...',
      });
      expect(blocks[1]).toEqual({
        type: 'text',
        text: 'Hello, world!',
      });
    });

    it('handles Gemini streaming chunks with thought: true without drop or boolean conversion', () => {
      const resChunks = [
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'Reasoning start. ', thought: true }],
              },
            },
          ],
        },
        {
          candidates: [
            {
              content: {
                parts: [{ thought: 'String thought format delta.' }],
              },
            },
          ],
        },
        {
          candidates: [
            {
              content: {
                parts: [{ text: 'Direct answer.' }],
              },
            },
          ],
        },
      ];

      const blocks = parseAssistantResponseToBlocks(resChunks);
      expect(blocks).toEqual([
        {
          type: 'thinking',
          thinking: 'Reasoning start. String thought format delta.',
        },
        {
          type: 'text',
          text: 'Direct answer.',
        },
      ]);
    });

    it('correctly collects function calls during Gemini streaming', () => {
      const resChunks = [
        {
          candidates: [
            {
              content: {
                parts: [
                  { text: 'Calling tool...', thought: true },
                  { functionCall: { name: 'calculator', args: { expr: '2+2' } } },
                ],
              },
            },
          ],
        },
      ];

      const blocks = parseAssistantResponseToBlocks(resChunks);
      expect(blocks).toEqual([
        { type: 'thinking', thinking: 'Calling tool...' },
        { type: 'tool_use', toolName: 'calculator', toolInput: { expr: '2+2' } },
      ]);
    });

    it('parses Claude non-streaming message response with thinking and tool_use blocks', () => {
      const resData = {
        type: 'message',
        content: [
          { type: 'thinking', thinking: 'Evaluating request context...' },
          { type: 'text', text: 'Executing lookup now.' },
          { type: 'tool_use', id: 'call_1', name: 'search', input: { query: 'test' } },
        ],
      };

      const blocks = parseAssistantResponseToBlocks(resData);
      expect(blocks).toEqual([
        { type: 'thinking', thinking: 'Evaluating request context...' },
        { type: 'text', text: 'Executing lookup now.' },
        { type: 'tool_use', toolId: 'call_1', toolName: 'search', toolInput: { query: 'test' } },
      ]);
    });

    it('aggregates Claude SSE event stream array correctly', () => {
      const sseEvents = [
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: 'Initial thought: ' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: 'further reflection' },
        },
        {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'text', text: 'Answer: ' },
        },
        {
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'text_delta', text: 'completed.' },
        },
      ];

      const blocks = parseAssistantResponseToBlocks(sseEvents);
      expect(blocks).toEqual([
        { type: 'thinking', thinking: 'Initial thought: further reflection' },
        { type: 'text', text: 'Answer: completed.' },
      ]);
    });

    it('safely parses JSON string or raw text response payloads', () => {
      const jsonString = JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Parsed from string', thought: true }] } }],
      });
      const parsedJson = parseAssistantResponseToBlocks(jsonString);
      expect(parsedJson).toEqual([{ type: 'thinking', thinking: 'Parsed from string' }]);

      const plainText = parseAssistantResponseToBlocks('Raw plain text error message');
      expect(plainText).toEqual([{ type: 'text', text: 'Raw plain text error message' }]);

      expect(parseAssistantResponseToBlocks(null)).toEqual([]);
      expect(parseAssistantResponseToBlocks(undefined)).toEqual([]);
    });
  });

  describe('parseContentToBlocks', () => {
    it('defensively handles thinking blocks where thinking is non-string or boolean', () => {
      const content = [
        { type: 'thinking', thinking: true },
        { type: 'text', text: 'hello' },
      ];

      const blocks = parseContentToBlocks(content);
      expect(blocks[0]).toEqual({ type: 'thinking', thinking: '' });
      expect(typeof blocks[0].thinking).toBe('string');
      expect(blocks[1]).toEqual({ type: 'text', text: 'hello' });
    });

    it('parses single string content into text block', () => {
      expect(parseContentToBlocks('single string')).toEqual([
        { type: 'text', text: 'single string' },
      ]);
    });
  });

  describe('normalizeThinkingText', () => {
    it('returns null for non-string types (boolean, number, object, null, undefined)', () => {
      expect(normalizeThinkingText(true)).toBeNull();
      expect(normalizeThinkingText(false)).toBeNull();
      expect(normalizeThinkingText(null)).toBeNull();
      expect(normalizeThinkingText(undefined)).toBeNull();
      expect(normalizeThinkingText(12345)).toBeNull();
      expect(normalizeThinkingText({ thought: true })).toBeNull();
      expect(normalizeThinkingText([])).toBeNull();
    });

    it('returns null for empty string or whitespace-only string', () => {
      expect(normalizeThinkingText('')).toBeNull();
      expect(normalizeThinkingText('   ')).toBeNull();
      expect(normalizeThinkingText('\n\t  \n')).toBeNull();
    });

    it('returns the valid thinking text when input is non-empty string', () => {
      const validText = 'Let us solve this problem step by step.';
      expect(normalizeThinkingText(validText)).toBe(validText);
    });
  });

  describe('Source Invariants for ThinkingBlock & ConversationView', () => {
    const thinkingBlockPath = path.resolve(
      __dirname,
      '../ui/src/components/chat/ThinkingBlock.tsx'
    );
    const messageBubblePath = path.resolve(
      __dirname,
      '../ui/src/components/chat/MessageBubble.tsx'
    );
    const conversationViewPath = path.resolve(
      __dirname,
      '../ui/src/components/ConversationView.tsx'
    );

    it('ThinkingBlock.tsx guards thinking with typeof check before calling .trim()', () => {
      expect(fs.existsSync(thinkingBlockPath)).toBe(true);
      const code = fs.readFileSync(thinkingBlockPath, 'utf-8');
      expect(code).toContain("typeof thinking !== 'string'");
      expect(code).toContain('!thinking.trim()');
    });

    it('MessageBubble.tsx ensures thinking passed to ThinkingBlock is always a string and filters empty thinking in plain text', () => {
      expect(fs.existsSync(messageBubblePath)).toBe(true);
      const code = fs.readFileSync(messageBubblePath, 'utf-8');
      expect(code).toContain("typeof block.thinking === 'string' ? block.thinking : ''");
      expect(code).toContain("typeof b.thinking === 'string' && b.thinking.trim()");
    });

    it('ConversationView.tsx imports and re-exports parser functions from conversationParserHelper', () => {
      expect(fs.existsSync(conversationViewPath)).toBe(true);
      const code = fs.readFileSync(conversationViewPath, 'utf-8');
      expect(code).toContain("from '../utils/conversationParserHelper'");
      expect(code).toContain('parseGeminiPartsToBlocks');
      expect(code).toContain('parseAssistantResponseToBlocks');
      expect(code).toContain('parseContentToBlocks');
    });

    it('ThinkingBlock supports optional studio pill variant while preserving default card contract', () => {
      const thinkingBlockRaw = fs.readFileSync(thinkingBlockPath, 'utf-8');
      expect(thinkingBlockRaw).toContain("variant?: 'default' | 'studio'");
      expect(thinkingBlockRaw).toContain("variant === 'studio'");
      expect(thinkingBlockRaw).toContain('border-l-2 border-[var(--accent-soft-border)]');
      expect(thinkingBlockRaw).toContain('bg-[var(--bg-surface-sub)]');
      expect(thinkingBlockRaw).toContain('[overflow-wrap:anywhere]');
    });
  });
});
