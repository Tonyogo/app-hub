import { describe, it, expect } from 'vitest';
import {
  sanitizeGeminiSchema,
  convertClaudeToGeminiRequest,
  convertClaudeToGeminiCountTokensRequest,
  convertGeminiToClaudeResponse,
  convertGeminiToClaudeCountTokensResponse,
  convertGeminiToClaudeModelsResponse,
  convertGeminiToClaudeModelDetail,
  convertGeminiErrorToClaudeError,
  createGeminiToClaudeSseTransformStream,
  ThoughtSignatureStore,
  thoughtSignatureStore,
} from '../src/services/geminiProxyConverter';
import { parseSseStreamToEvents } from '../src/services/payloadLogger';
import { ClaudeRequest } from '../src/types';

describe('geminiProxyConverter', () => {
  describe('sanitizeGeminiSchema', () => {
    it('sanitizes nested schemas in a single $ref pass, reuses cached schemas, and skips tool sanitization in countTokens', () => {
      const toolSchema = {
        $defs: {
          Item: {
            type: 'object',
            properties: {
              count: { type: 'integer', exclusiveMinimum: 0 },
            },
          },
        },
        type: 'object',
        properties: {
          first: { $ref: '#/$defs/Item' },
          second: { $ref: '#/$defs/Item' },
        },
      };

      const firstRes = sanitizeGeminiSchema(toolSchema);
      const secondRes = sanitizeGeminiSchema(toolSchema);
      expect(firstRes).toBe(secondRes);
      expect((firstRes.properties as Record<string, unknown>).first).toEqual({
        type: 'object',
        properties: { count: { type: 'integer', minimum: 1 } },
      });

      let schemaGetterCalls = 0;
      const countReq: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Count only' }],
        tools: [
          {
            name: 'heavy_tool',
            get input_schema() {
              schemaGetterCalls++;
              return { type: 'object', properties: { a: { type: 'string' } } };
            },
          },
        ],
      };

      const gemCountReq = convertClaudeToGeminiCountTokensRequest(countReq);
      expect(gemCountReq.contents).toHaveLength(1);
      expect(schemaGetterCalls).toBe(0);
    });

    it('strips unsupported JSON schema keywords while preserving property names like default and title', () => {
      const inputSchema = {
        $schema: 'http://json-schema.org/draft-07/schema#',
        title: 'SearchTool',
        description: 'Searches the web',
        type: 'object',
        additionalProperties: false,
        required: ['query', 'title', 'default'],
        properties: {
          query: {
            type: 'string',
            description: 'Search keyword',
            default: 'news',
            examples: ['apple'],
          },
          title: {
            type: 'string',
            description: 'Literal parameter named title',
          },
          default: {
            type: ['string', 'null'],
            description: 'Literal parameter named default',
          },
          tags: {
            type: 'array',
            items: {
              type: 'string',
              title: 'TagItem',
              additionalProperties: false,
            },
          },
        },
      };

      const sanitized = sanitizeGeminiSchema(inputSchema);

      // Top-level schema metadata keywords must be stripped
      expect(sanitized).not.toHaveProperty('$schema');
      expect(sanitized).not.toHaveProperty('title');
      expect(sanitized).not.toHaveProperty('additionalProperties');
      expect(sanitized.type).toBe('object');
      expect(sanitized.description).toBe('Searches the web');

      // Properties map
      const props = sanitized.properties as Record<string, any>;
      expect(props).toBeDefined();

      // Properties literally named "title" and "default" must be preserved!
      expect(props.title).toBeDefined();
      expect(props.title.description).toBe('Literal parameter named title');
      expect(props.default).toBeDefined();
      expect(props.default.description).toBe('Literal parameter named default');
      expect(props.default.type).toBe('string');
      expect(props.default.nullable).toBe(true);

      // Property metadata keywords must be stripped
      expect(props.query).not.toHaveProperty('default');
      expect(props.query).not.toHaveProperty('examples');

      // Nested items must also be sanitized
      expect(props.tags.items).not.toHaveProperty('title');
      expect(props.tags.items).not.toHaveProperty('additionalProperties');
      expect(props.tags.items.type).toBe('string');
    });

    it('inlines local $defs/$ref, converts const to enum, normalizes nullable anyOf/oneOf, and defines missing required properties', () => {
      const complexSchema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $defs: {
          OptionItem: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              mode: { const: 'fast', title: 'ModeTitle' },
            },
            required: ['label', 'undeclaredReq'],
          },
        },
        type: 'object',
        properties: {
          option: { $ref: '#/$defs/OptionItem' },
          nullableChoice: {
            anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }],
          },
          untypedArray: {
            items: { type: 'integer' },
          },
        },
        required: ['option', 'missingTopProp'],
      };

      const sanitized = sanitizeGeminiSchema(complexSchema);
      expect(sanitized).not.toHaveProperty('$defs');
      expect(sanitized).not.toHaveProperty('definitions');

      const props = sanitized.properties as Record<string, any>;
      expect(props.option).toEqual({
        type: 'object',
        properties: {
          label: { type: 'string' },
          mode: { type: 'string', enum: ['fast'] },
          undeclaredReq: { type: 'string' },
        },
        required: ['label', 'undeclaredReq'],
      });
      expect(props.nullableChoice).toEqual({
        type: 'string',
        minLength: 1,
        nullable: true,
      });
      expect(props.untypedArray).toEqual({
        type: 'array',
        items: { type: 'integer' },
      });
      expect(props.missingTopProp).toBeDefined();
    });

    it('converts exclusiveMinimum/exclusiveMaximum to minimum/maximum and filters all non-Gemini schema fields via strict allowlist', () => {
      const schemaWithDraft2020Keywords = {
        type: 'object',
        unevaluatedProperties: false,
        dependentRequired: { a: ['b'] },
        properties: {
          limit: {
            description: 'The number of lines to read',
            exclusiveMinimum: 0,
            maximum: 9007199254740991,
            type: 'integer',
            multipleOf: 1,
            deprecated: false,
          },
          ratio: {
            exclusiveMinimum: 0.5,
            exclusiveMaximum: 1.0,
            type: 'number',
            readOnly: true,
          },
          nested: {
            type: 'array',
            uniqueItems: true,
            items: {
              type: 'object',
              properties: {
                range: {
                  type: 'object',
                  properties: {
                    start: { type: 'integer', exclusiveMinimum: 0 },
                    end: { type: 'integer', exclusiveMaximum: 100 },
                  },
                },
              },
            },
          },
          unionField: {
            oneOf: [{ type: 'string' }, { type: 'integer', exclusiveMinimum: 0 }],
          },
          openField: {},
        },
      };

      const sanitized = sanitizeGeminiSchema(schemaWithDraft2020Keywords);
      expect(sanitized).not.toHaveProperty('unevaluatedProperties');
      expect(sanitized).not.toHaveProperty('dependentRequired');

      const props = sanitized.properties as Record<string, any>;
      expect(props.limit).toEqual({
        type: 'integer',
        description: 'The number of lines to read',
        minimum: 1,
        maximum: 9007199254740991,
      });
      expect(props.limit).not.toHaveProperty('exclusiveMinimum');
      expect(props.limit).not.toHaveProperty('multipleOf');
      expect(props.limit).not.toHaveProperty('deprecated');

      expect(props.ratio).toEqual({
        type: 'number',
        minimum: 0.5,
        maximum: 1.0,
      });
      expect(props.ratio).not.toHaveProperty('exclusiveMinimum');
      expect(props.ratio).not.toHaveProperty('exclusiveMaximum');
      expect(props.ratio).not.toHaveProperty('readOnly');

      const nestedRangeProps = props.nested.items.properties.range.properties;
      expect(nestedRangeProps.start).toEqual({ type: 'integer', minimum: 1 });
      expect(nestedRangeProps.end).toEqual({ type: 'integer', maximum: 99 });

      expect(props.unionField).not.toHaveProperty('oneOf');
      expect(props.unionField.anyOf).toEqual([{ type: 'string' }, { type: 'integer', minimum: 1 }]);
      expect(props.openField).toEqual({ type: 'string' });
    });
  });

  describe('convertClaudeToGeminiRequest', () => {
    it('converts system prompt (string and array) to systemInstruction', () => {
      const reqWithString: ClaudeRequest = {
        model: 'gemini-2.5-flash',
        system: 'You are a helpful assistant.',
        messages: [{ role: 'user', content: 'Hello' }],
      };
      const resString = convertClaudeToGeminiRequest(reqWithString);
      expect(resString.systemInstruction).toEqual({
        parts: [{ text: 'You are a helpful assistant.' }],
      });

      const reqWithArray: ClaudeRequest = {
        model: 'gemini-2.5-flash',
        system: [
          { type: 'text', text: 'Prompt part 1' },
          { type: 'text', text: 'Prompt part 2' },
        ],
        messages: [{ role: 'user', content: 'Hello' }],
      };
      const resArray = convertClaudeToGeminiRequest(reqWithArray);
      expect(resArray.systemInstruction).toEqual({
        parts: [{ text: 'Prompt part 1\nPrompt part 2' }],
      });
    });

    it('converts multi-turn messages and merges adjacent same-role messages', () => {
      const claudeReq: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [
          { role: 'user', content: 'Message 1' },
          { role: 'user', content: [{ type: 'text', text: 'Message 2' }] },
          {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Let me think' },
              {
                type: 'tool_use',
                id: 'call_123',
                name: 'get_weather',
                input: { location: 'Tokyo' },
              },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'call_123',
                content: 'Sunny, 22C',
              },
            ],
          },
          {
            role: 'user',
            content: 'And what about tomorrow?',
          },
        ],
      };

      const geminiReq = convertClaudeToGeminiRequest(claudeReq);

      // Should merge adjacent user messages:
      // Turn 0: user (Message 1 + Message 2)
      // Turn 1: model (thinking + tool_use)
      // Turn 2: user (tool_result + 'And what about tomorrow?')
      expect(geminiReq.contents).toHaveLength(3);

      // Turn 0: user
      expect(geminiReq.contents[0].role).toBe('user');
      expect(geminiReq.contents[0].parts).toEqual([{ text: 'Message 1' }, { text: 'Message 2' }]);

      // Turn 1: model
      expect(geminiReq.contents[1].role).toBe('model');
      expect(geminiReq.contents[1].parts).toEqual([
        { text: 'Let me think', thought: true },
        {
          functionCall: { id: 'call_123', name: 'get_weather', args: { location: 'Tokyo' } },
          thoughtSignature: 'skip_thought_signature_validator',
        },
      ]);

      // Turn 2: user (functionResponse has name resolved from call_123: 'get_weather')
      expect(geminiReq.contents[2].role).toBe('user');
      expect(geminiReq.contents[2].parts).toEqual([
        {
          functionResponse: {
            id: 'call_123',
            name: 'get_weather',
            response: { result: 'Sunny, 22C' },
          },
        },
        { text: 'And what about tomorrow?' },
      ]);
    });

    it('converts base64 images into inlineData parts', () => {
      const claudeReq: ClaudeRequest = {
        model: 'gemini-2.5-flash',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: 'image/png',
                  data: 'iVBORw0KGgoAAAANSUhEUg==',
                },
              },
              { type: 'text', text: 'What is this image?' },
            ],
          },
        ],
      };

      const geminiReq = convertClaudeToGeminiRequest(claudeReq);
      expect(geminiReq.contents[0].parts).toEqual([
        {
          inlineData: {
            mimeType: 'image/png',
            data: 'iVBORw0KGgoAAAANSUhEUg==',
          },
        },
        { text: 'What is this image?' },
      ]);
    });

    it('converts tools, tool_choice, generationConfig, and thinkingConfig', () => {
      const claudeReq: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Calculate 2+2' }],
        max_tokens: 4096,
        temperature: 0.7,
        top_p: 0.9,
        top_k: 40,
        stop_sequences: ['\nUser:'],
        tools: [
          {
            name: 'calc',
            description: 'Calculator',
            input_schema: {
              type: 'object',
              additionalProperties: false,
              properties: { expr: { type: 'string' } },
            },
          },
        ],
        tool_choice: { type: 'tool', name: 'calc' },
        thinking: { type: 'enabled', budget_tokens: 16000 },
      };

      const geminiReq = convertClaudeToGeminiRequest(claudeReq);

      expect(geminiReq.tools).toEqual([
        {
          functionDeclarations: [
            {
              name: 'calc',
              description: 'Calculator',
              parameters: {
                type: 'object',
                properties: { expr: { type: 'string' } },
              },
            },
          ],
        },
      ]);
      expect(geminiReq.toolConfig).toEqual({
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: ['calc'],
        },
      });
      expect(geminiReq.generationConfig).toEqual({
        maxOutputTokens: 4096,
        temperature: 0.7,
        topP: 0.9,
        topK: 40,
        stopSequences: ['\nUser:'],
        thinkingConfig: {
          includeThoughts: true,
          thinkingBudget: 16000,
        },
      });
    });

    it('injects thinkingConfig default budget 24576 when isHighEffort or output_config.effort is high', () => {
      const req: ClaudeRequest = {
        model: 'gemini-2.5-flash',
        output_config: { effort: 'high' },
        messages: [{ role: 'user', content: 'Hi' }],
      };
      const res = convertClaudeToGeminiRequest(req);
      expect(res.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 24576,
      });

      const resWithOptions = convertClaudeToGeminiRequest(
        { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'Hi' }] },
        { isHighEffort: true }
      );
      expect(resWithOptions.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 24576,
      });
    });

    it('maps output_config.effort low/medium/high to thinkingBudget 1024/8192/24576 while respecting explicit budget_tokens', () => {
      const lowRes = convertClaudeToGeminiRequest({
        model: 'gemini-2.5-flash',
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(lowRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 1024,
      });

      const medRes = convertClaudeToGeminiRequest({
        model: 'gemini-2.5-flash',
        output_config: { effort: 'medium' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(medRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 8192,
      });

      const explicitOverrideRes = convertClaudeToGeminiRequest({
        model: 'gemini-2.5-flash',
        output_config: { effort: 'low' },
        thinking: { type: 'enabled', budget_tokens: 16000 },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(explicitOverrideRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingBudget: 16000,
      });
    });

    it('maps Anthropic built-in client tools (bash/text_editor) and server tools (web_search/code_execution) and sets includeServerSideToolInvocations', () => {
      const req: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Run ls and search web' }],
        tools: [
          { type: 'bash_20250124', name: 'bash' },
          { type: 'text_editor_20250124', name: 'str_replace_editor' },
          { type: 'web_search_20250305', name: 'web_search' },
          { type: 'code_execution_20250522', name: 'code_execution' },
        ],
        tool_choice: { type: 'auto' },
      };

      const gemReq = convertClaudeToGeminiRequest(req);
      expect(gemReq.tools).toBeDefined();
      const fnDecls = gemReq.tools?.[0]?.functionDeclarations;
      expect(fnDecls).toHaveLength(2);
      expect(fnDecls?.[0].name).toBe('bash');
      expect(fnDecls?.[0].parameters).toMatchObject({
        type: 'object',
        properties: { command: { type: 'string' }, restart: { type: 'boolean' } },
      });
      expect(fnDecls?.[1].name).toBe('str_replace_editor');
      expect(gemReq.tools).toContainEqual({ googleSearch: {} });
      expect(gemReq.tools).toContainEqual({ codeExecution: {} });
      expect(gemReq.toolConfig?.includeServerSideToolInvocations).toBe(true);
    });

    it('propagates thoughtSignature, pairs tool_result via queue, formats JSON/error responses, and extracts media from tool_result', () => {
      const claudeReq: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [
          { role: 'user', content: 'Inspect image and run query' },
          {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Checking...', signature: 'sig-from-thinking' },
              {
                type: 'tool_use',
                id: 'toolu_01',
                name: 'read_image',
                input: { path: 'a.png' },
              },
              {
                type: 'redacted_thinking',
                data: 'sig-from-redacted',
              },
              {
                type: 'tool_use',
                id: 'toolu_02',
                name: 'run_sql',
                input: { query: 'SELECT 1' },
              },
              {
                type: 'tool_use',
                id: 'toolu_03',
                name: 'failing_tool',
                input: {},
              },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_01',
                content: [
                  { type: 'text', text: 'Image loaded' },
                  {
                    type: 'image',
                    source: { type: 'base64', media_type: 'image/png', data: 'QUJD' },
                  },
                ],
              },
              {
                type: 'tool_result',
                tool_use_id: 'toolu_02',
                content: '{"rows":[{"count":1}]}',
              },
              {
                type: 'tool_result',
                tool_use_id: 'toolu_03',
                is_error: true,
                content: 'Permission denied',
              },
            ],
          },
        ],
      };

      const gemReq = convertClaudeToGeminiRequest(claudeReq);
      const modelParts = gemReq.contents[1].parts;
      expect(modelParts).toEqual([
        { text: 'Checking...', thought: true },
        {
          functionCall: { id: 'toolu_01', name: 'read_image', args: { path: 'a.png' } },
          thoughtSignature: 'sig-from-thinking',
        },
        {
          functionCall: { id: 'toolu_02', name: 'run_sql', args: { query: 'SELECT 1' } },
          thoughtSignature: 'sig-from-redacted',
        },
        {
          functionCall: { id: 'toolu_03', name: 'failing_tool', args: {} },
          thoughtSignature: 'skip_thought_signature_validator',
        },
      ]);

      const userToolParts = gemReq.contents[2].parts;
      expect(userToolParts).toEqual([
        {
          functionResponse: {
            id: 'toolu_01',
            name: 'read_image',
            response: { result: 'Image loaded' },
          },
        },
        {
          inlineData: {
            mimeType: 'image/png',
            data: 'QUJD',
          },
        },
        {
          functionResponse: {
            id: 'toolu_02',
            name: 'run_sql',
            response: { rows: [{ count: 1 }] },
          },
        },
        {
          functionResponse: {
            id: 'toolu_03',
            name: 'failing_tool',
            response: { error: 'Permission denied' },
          },
        },
      ]);
    });

    it('restores remembered thoughtSignature from store if client omits thinking blocks on replay', () => {
      thoughtSignatureStore.clear();
      thoughtSignatureStore.remember({
        id: 'toolu_replay_1',
        name: 'grep',
        args: { pattern: 'test' },
        thoughtSignature: 'sig-remembered-grep',
      });

      const req: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [
          { role: 'user', content: 'Run grep' },
          {
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'toolu_replay_1',
                name: 'grep',
                input: { pattern: 'test' },
              },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_replay_1',
                content: 'line 1: test',
              },
            ],
          },
        ],
      };

      const gemReq = convertClaudeToGeminiRequest(req);
      const toolPart = gemReq.contents[1].parts[0];
      expect(toolPart.thoughtSignature).toBe('sig-remembered-grep');
    });
  });

  describe('convertGeminiToClaudeResponse', () => {
    it('converts Gemini candidates with thoughts, text, and functionCall into Claude format', () => {
      const geminiRes = {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { text: 'Thinking step by step...', thought: true },
                { text: 'I will look up the stock price.' },
                {
                  functionCall: {
                    name: 'lookup_stock',
                    args: { ticker: 'GOOGL' },
                  },
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: {
          promptTokenCount: 50,
          candidatesTokenCount: 30,
          thoughtsTokenCount: 15,
        },
      };

      const claudeRes = convertGeminiToClaudeResponse(geminiRes, 'claude-3-7-sonnet');

      expect(claudeRes.type).toBe('message');
      expect(claudeRes.role).toBe('assistant');
      expect(claudeRes.model).toBe('claude-3-7-sonnet');
      expect(claudeRes.stop_reason).toBe('tool_use');
      expect(claudeRes.content).toHaveLength(3);
      expect(claudeRes.content[0]).toEqual({
        type: 'thinking',
        thinking: 'Thinking step by step...',
      });
      expect(claudeRes.content[1]).toEqual({
        type: 'text',
        text: 'I will look up the stock price.',
      });
      expect(claudeRes.content[2]).toMatchObject({
        type: 'tool_use',
        name: 'lookup_stock',
        input: { ticker: 'GOOGL' },
      });
      expect(claudeRes.content[2].id).toMatch(/^toolu_/);
      expect(claudeRes.usage).toEqual({
        input_tokens: 50,
        output_tokens: 45, // 30 + 15
      });
    });

    it('maps finishReason MAX_TOKENS to max_tokens and defaults empty content to empty text block', () => {
      const geminiRes = {
        candidates: [
          {
            content: { role: 'model', parts: [] },
            finishReason: 'MAX_TOKENS',
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 100 },
      };

      const claudeRes = convertGeminiToClaudeResponse(geminiRes, 'gemini-2.5-pro');
      expect(claudeRes.stop_reason).toBe('max_tokens');
      expect(claudeRes.content).toEqual([{ type: 'text', text: '' }]);
      expect(claudeRes.usage.output_tokens).toBe(100);
    });

    it('attaches signature to thinking block or emits redacted_thinking before tool_use and populates thoughtSignatureStore', () => {
      thoughtSignatureStore.clear();

      // Case 1: thought part carries thoughtSignature followed by functionCall
      const geminiRes1 = {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { text: 'Analyzing...', thought: true, thoughtSignature: 'sig-thought-1' },
                {
                  functionCall: {
                    id: 'fc_1',
                    name: 'calculator',
                    args: { a: 1 },
                  },
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      };
      const claudeRes1 = convertGeminiToClaudeResponse(geminiRes1, 'claude-3-7-sonnet');
      expect(claudeRes1.content[0]).toEqual({
        type: 'thinking',
        thinking: 'Analyzing...',
        signature: 'sig-thought-1',
      });
      expect(claudeRes1.content[1]).toEqual({
        type: 'tool_use',
        id: 'fc_1',
        name: 'calculator',
        input: { a: 1 },
      });

      // Case 2: functionCall carries thoughtSignature with no preceding thinking block
      const geminiRes2 = {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    id: 'fc_2',
                    name: 'run_cmd',
                    args: { cmd: 'date' },
                  },
                  thoughtSignature: 'sig-direct-call',
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      };
      const claudeRes2 = convertGeminiToClaudeResponse(geminiRes2, 'claude-3-7-sonnet');
      expect(claudeRes2.content).toEqual([
        {
          type: 'redacted_thinking',
          data: 'sig-direct-call',
        },
        {
          type: 'tool_use',
          id: 'fc_2',
          name: 'run_cmd',
          input: { cmd: 'date' },
        },
      ]);
      expect(
        thoughtSignatureStore.restore({ id: 'fc_2', name: 'run_cmd', args: { cmd: 'date' } })
      ).toBe('sig-direct-call');
    });
  });

  describe('createGeminiToClaudeSseTransformStream', () => {
    it('invokes onEvent callback with emitted Claude SSE event objects during stream transformation', async () => {
      const captured: unknown[] = [];
      const transformStream = createGeminiToClaudeSseTransformStream('claude-sonnet-4-5', {
        onEvent: (ev) => captured.push(ev),
      });

      const readable = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: {"candidates":[{"content":{"parts":[{"text":"Direct capture"}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2}}\n\n'
            )
          );
          controller.close();
        },
      });

      const resStream = readable.pipeThrough(transformStream);
      await new Response(resStream).text();

      expect(captured.length).toBeGreaterThanOrEqual(4);
      expect((captured[0] as { type: string }).type).toBe('message_start');
      expect((captured[captured.length - 1] as { type: string }).type).toBe('message_stop');
    });

    it('transforms split chunks, thoughts, text, and tool_use SSE frames into Claude SSE events', async () => {
      const transformStream = createGeminiToClaudeSseTransformStream('claude-3-7-sonnet');

      const geminiChunks = [
        // Split chunk 1 (half of data: line)
        'data: {"candidates":[{"content":{"parts":[{"text":"Deep thought","thought":true',
        '}]}}],"usageMetadata":{"promptTokenCount":12}}\n\n',
        // Chunk 2: thought delta and transition to text
        'data: {"candidates":[{"content":{"parts":[{"text":"s continue","thought":true},{"text":"Hello "}]}}]}\n\n',
        // Chunk 3: text delta and functionCall
        'data: {"candidates":[{"content":{"parts":[{"text":"world!"},{"functionCall":{"name":"search","args":{"q":"gemini"}}}]}}],"usageMetadata":{"candidatesTokenCount":25,"thoughtsTokenCount":10}}\n\n',
        // Chunk 4: empty or done
        'data: [DONE]\n\n',
      ];

      const readable = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          for (const chunk of geminiChunks) {
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      });

      const convertedStream = readable.pipeThrough(transformStream);
      const events = (await parseSseStreamToEvents(convertedStream)) as Array<{
        type: string;
        [key: string]: any;
      }>;

      // Check event sequence:
      // 1. message_start
      // 2. content_block_start (index 0, thinking)
      // 3. content_block_delta (index 0, thinking_delta 'Deep thought')
      // 4. content_block_delta (index 0, thinking_delta 's continue')
      // 5. content_block_stop (index 0)
      // 6. content_block_start (index 1, text)
      // 7. content_block_delta (index 1, text_delta 'Hello ')
      // 8. content_block_delta (index 1, text_delta 'world!')
      // 9. content_block_stop (index 1)
      // 10. content_block_start (index 2, tool_use)
      // 11. content_block_delta (index 2, input_json_delta)
      // 12. content_block_stop (index 2)
      // 13. message_delta (stop_reason: 'tool_use', output_tokens: 35)
      // 14. message_stop

      expect(events[0].type).toBe('message_start');
      expect(events[0].message.model).toBe('claude-3-7-sonnet');
      expect(events[0].message.usage.input_tokens).toBe(12);

      const blockStarts = events.filter((e) => e.type === 'content_block_start');
      expect(blockStarts).toHaveLength(3);
      expect(blockStarts[0].content_block.type).toBe('thinking');
      expect(blockStarts[1].content_block.type).toBe('text');
      expect(blockStarts[2].content_block.type).toBe('tool_use');
      expect(blockStarts[2].content_block.name).toBe('search');

      const messageDelta = events.find((e) => e.type === 'message_delta');
      expect(messageDelta).toBeDefined();
      expect(messageDelta?.delta?.stop_reason).toBe('tool_use');
      expect(messageDelta?.usage?.output_tokens).toBe(35); // 25 + 10

      expect(events[events.length - 1].type).toBe('message_stop');
    });

    it('emits signature_delta on stream thinking block or emits redacted_thinking before tool_use on SSE stream', async () => {
      thoughtSignatureStore.clear();
      const transformStream = createGeminiToClaudeSseTransformStream('claude-3-7-sonnet');
      const chunks = [
        'data: ' +
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        id: 'stream_fc_1',
                        name: 'fetch_url',
                        args: { url: 'https://example.com' },
                      },
                      thoughtSignature: 'sig-stream-call',
                    },
                  ],
                },
              },
            ],
          }) +
          '\n\n',
      ];

      const readable = new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          chunks.forEach((chunk) => controller.enqueue(enc.encode(chunk)));
          controller.close();
        },
      });

      const responseStream = readable.pipeThrough(transformStream);
      const events = (await parseSseStreamToEvents(responseStream)) as Array<{
        type: string;
        content_block?: { type: string; id?: string; name?: string; data?: string };
      }>;

      // Verify that redacted_thinking block was emitted before tool_use
      const blockStarts = events.filter((e) => e.type === 'content_block_start');
      expect(blockStarts).toHaveLength(2);
      expect(blockStarts[0].content_block).toEqual({
        type: 'redacted_thinking',
        data: 'sig-stream-call',
      });
      expect(blockStarts[1].content_block).toMatchObject({
        type: 'tool_use',
        id: 'stream_fc_1',
        name: 'fetch_url',
      });
      expect(thoughtSignatureStore.restore({ id: 'stream_fc_1', name: 'fetch_url' })).toBe(
        'sig-stream-call'
      );
    });
  });

  describe('countTokens, models, and errors conversion', () => {
    it('converts countTokens request and response', () => {
      const claudeReq: ClaudeRequest = {
        model: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'Count my tokens' }],
      };
      const gemReq = convertClaudeToGeminiCountTokensRequest(claudeReq);
      expect(gemReq.contents).toEqual([{ role: 'user', parts: [{ text: 'Count my tokens' }] }]);

      const countRes = convertGeminiToClaudeCountTokensResponse({ totalTokens: 42 });
      expect(countRes).toEqual({ input_tokens: 42 });
    });

    it('converts models list and detail responses', () => {
      const geminiList = {
        models: [
          { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' },
          { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' },
        ],
      };
      const claudeList = convertGeminiToClaudeModelsResponse(geminiList);
      expect(claudeList.object).toBe('list');
      expect(claudeList.data).toHaveLength(2);
      expect(claudeList.data[0]).toEqual({
        id: 'gemini-2.5-pro',
        type: 'model',
        display_name: 'Gemini 2.5 Pro',
        created_at: '2025-01-01T00:00:00Z',
      });

      const claudeDetail = convertGeminiToClaudeModelDetail(geminiList.models[0]);
      expect(claudeDetail).toEqual({
        id: 'gemini-2.5-pro',
        type: 'model',
        display_name: 'Gemini 2.5 Pro',
        created_at: '2025-01-01T00:00:00Z',
      });
    });

    it('converts Gemini error payloads to normalized Claude error structures', () => {
      const err400 = convertGeminiErrorToClaudeError(
        { error: { code: 400, message: 'Invalid argument value', status: 'INVALID_ARGUMENT' } },
        400
      );
      expect(err400).toEqual({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Invalid argument value',
        },
      });

      const err403 = convertGeminiErrorToClaudeError(
        { error: { code: 403, message: 'API key not valid', status: 'PERMISSION_DENIED' } },
        403
      );
      expect(err403.error.type).toBe('permission_error');

      const err429 = convertGeminiErrorToClaudeError({ message: 'Resource exhausted' }, 429);
      expect(err429.error.type).toBe('rate_limit_error');

      const err500 = convertGeminiErrorToClaudeError('Internal crash', 500);
      expect(err500.error.type).toBe('api_error');
    });

    it('recognizes Claude Code WebSearch tool name and injects googleSearch when enableGoogleSearchGrounding is true', () => {
      const reqWithCamelWebSearch: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Search latest Hono release' }],
        tools: [
          {
            name: 'Bash',
            input_schema: { type: 'object', properties: { command: { type: 'string' } } },
          },
          {
            name: 'WebSearch',
            input_schema: { type: 'object', properties: { query: { type: 'string' } } },
          },
        ],
      };

      const gemReq1 = convertClaudeToGeminiRequest(reqWithCamelWebSearch);
      const fnDecls1 = gemReq1.tools?.[0]?.functionDeclarations;
      expect(fnDecls1?.map((d) => d.name)).toEqual(['Bash']);
      expect(gemReq1.tools).toContainEqual({ googleSearch: {} });
      expect(gemReq1.toolConfig?.includeServerSideToolInvocations).toBe(true);

      const reqWithoutSearchTool: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'What is the weather today?' }],
      };
      const gemReq2 = convertClaudeToGeminiRequest(reqWithoutSearchTool, {
        enableGoogleSearchGrounding: true,
      });
      expect(gemReq2.tools).toEqual([{ googleSearch: {} }]);
      expect(gemReq2.toolConfig?.includeServerSideToolInvocations).toBe(true);

      const reqWithGoogleSearchTool: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Search news' }],
        tools: [
          {
            name: 'googleSearch',
            description: 'Google Search',
            input_schema: { type: 'object', properties: {} },
          },
        ],
      };
      const gemReq3 = convertClaudeToGeminiRequest(reqWithGoogleSearchTool);
      expect(gemReq3.tools).toEqual([{ googleSearch: {} }]);
      expect(gemReq3.toolConfig?.includeServerSideToolInvocations).toBe(true);
    });

    it('appends deduplicated grounding sources markdown in non-streaming and streaming Claude responses', async () => {
      const geminiRes = {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Cloudflare Workers supports Hono.' }],
            },
            finishReason: 'STOP',
            groundingMetadata: {
              webSearchQueries: ['cloudflare workers hono'],
              groundingChunks: [
                { web: { title: 'Hono Docs', uri: 'https://hono.dev/docs' } },
                { web: { title: 'Duplicate Hono Docs', uri: 'https://hono.dev/docs' } },
                {
                  web: {
                    title: 'Cloudflare Docs',
                    uri: 'https://developers.cloudflare.com/workers',
                  },
                },
              ],
            },
          },
        ],
      };

      const claudeRes = convertGeminiToClaudeResponse(geminiRes, 'gemini-2.5-pro');
      expect(claudeRes.content[0]).toEqual({
        type: 'text',
        text: 'Cloudflare Workers supports Hono.\n\n---\n🔍 **Sources**: [Hono Docs](https://hono.dev/docs) · [Cloudflare Docs](https://developers.cloudflare.com/workers)',
      });

      const sseChunk = `data: ${JSON.stringify(geminiRes)}\n\n`;
      const encoder = new TextEncoder();
      const rawStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(sseChunk));
          controller.close();
        },
      });
      const transformed = rawStream.pipeThrough(
        createGeminiToClaudeSseTransformStream('gemini-2.5-pro')
      );
      const events = (await parseSseStreamToEvents(transformed)) as Array<{
        type: string;
        delta?: { type: string; text?: string };
      }>;
      const textDeltas = events
        .filter((e) => e.type === 'content_block_delta' && e.delta?.type === 'text_delta')
        .map((e) => e.delta?.text || '')
        .join('');
      expect(textDeltas).toContain('Cloudflare Workers supports Hono.');
      expect(textDeltas).toContain('[Hono Docs](https://hono.dev/docs)');
      expect(textDeltas).toContain('[Cloudflare Docs](https://developers.cloudflare.com/workers)');
    });
  });
});
