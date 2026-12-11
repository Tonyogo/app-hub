import { describe, it, expect } from 'vitest';
import {
  sanitizeGeminiSchema,
  sanitizeInlinedGeminiSchema,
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
import {
  ensureMaxOutputTokensForThinking,
  MAX_AUTO_EXPANDED_OUTPUT_TOKENS,
} from '../src/services/modelThinkingHelper';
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
        system: 'You are a counter',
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
        thinking: { type: 'enabled', budget_tokens: 16000 },
        tool_choice: { type: 'auto' },
      };

      const gemCountReq = convertClaudeToGeminiCountTokensRequest(
        countReq,
        'gemini-flash-lite-latest'
      );
      expect(gemCountReq.contents).toBeUndefined();
      expect(gemCountReq.generateContentRequest).toEqual({
        model: 'models/gemini-flash-lite-latest',
        contents: [{ role: 'user', parts: [{ text: 'Count only' }] }],
        systemInstruction: {
          parts: [{ text: 'You are a counter' }],
        },
        tools: [
          {
            functionDeclarations: [
              {
                name: 'heavy_tool',
                parameters: {
                  type: 'object',
                  properties: { a: { type: 'string' } },
                },
              },
            ],
          },
        ],
      });
      expect(
        (gemCountReq.generateContentRequest as unknown as Record<string, unknown>).generationConfig
      ).toBeUndefined();
      expect(
        (gemCountReq.generateContentRequest as unknown as Record<string, unknown>).toolConfig
      ).toBeUndefined();
      expect(schemaGetterCalls).toBe(1);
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

    it('flattens and merges allOf branches recursively without producing anyOf or premature types', () => {
      const schemaWithAllOfRef = {
        $defs: {
          Base: {
            type: 'object',
            properties: { id: { type: 'string' } },
            required: ['id'],
          },
        },
        allOf: [
          { $ref: '#/$defs/Base' },
          {
            description: 'Extra info',
            properties: { tag: { type: 'integer' } },
            required: ['tag'],
          },
        ],
      };

      const sanitized = sanitizeGeminiSchema(schemaWithAllOfRef);
      expect(sanitized).toEqual({
        type: 'object',
        description: 'Extra info',
        properties: {
          id: { type: 'string' },
          tag: { type: 'integer' },
        },
        required: ['id', 'tag'],
      });
      expect(sanitized).not.toHaveProperty('anyOf');
      expect((sanitized.properties as Record<string, unknown>)._placeholder).toBeUndefined();

      // allOf with nested allOf and nullable: true propagates nullable: true and intersects duplicate enum lists
      const nestedAllOfSchema = {
        allOf: [
          {
            allOf: [{ enum: ['a', 'b', 'c'], nullable: true }],
            type: 'string',
          },
          { enum: ['b', 'c', 'd'] },
        ],
      };
      const sanitizedNested = sanitizeGeminiSchema(nestedAllOfSchema);
      expect(sanitizedNested).toEqual({
        type: 'string',
        nullable: true,
        enum: ['b', 'c'],
      });
    });

    it('enforces type-aware format allowlist and strips unsupported formats into description regardless of key order', () => {
      // Valid formats preserved
      expect(sanitizeGeminiSchema({ format: 'date-time', type: 'string' })).toEqual({
        type: 'string',
        format: 'date-time',
      });
      expect(sanitizeGeminiSchema({ format: 'int32', type: 'integer' })).toEqual({
        type: 'integer',
        format: 'int32',
      });
      expect(sanitizeGeminiSchema({ format: 'double', type: 'number' })).toEqual({
        type: 'number',
        format: 'double',
      });

      // Invalid formats stripped and appended to description
      expect(
        sanitizeGeminiSchema({ format: 'uuid', type: 'string', description: 'User ID' })
      ).toEqual({
        type: 'string',
        description: 'User ID (Format: uuid)',
      });
      expect(sanitizeGeminiSchema({ format: 'uri', type: 'string' })).toEqual({
        type: 'string',
        description: 'Format: uri',
      });
      // Wrong type for format
      expect(sanitizeGeminiSchema({ format: 'date-time', type: 'integer' })).toEqual({
        type: 'integer',
        description: 'Format: date-time',
      });
    });

    it('handles non-string enums by inferring types and moving allowed values into description while preserving const and string enum', () => {
      // Non-string integer enum
      expect(sanitizeGeminiSchema({ enum: [1, 2, 3], type: 'integer' })).toEqual({
        type: 'integer',
        description: 'Allowed values: 1, 2, 3',
      });

      // Untyped boolean enum
      expect(sanitizeGeminiSchema({ enum: [true, false] })).toEqual({
        type: 'boolean',
        description: 'Allowed values: true, false',
      });

      // Deduplicated string enum
      expect(sanitizeGeminiSchema({ enum: ['a', 'b', 'a'], type: 'string' })).toEqual({
        type: 'string',
        enum: ['a', 'b'],
      });

      // const without enum key
      expect(sanitizeGeminiSchema({ const: 'fast' })).toEqual({
        type: 'string',
        enum: ['fast'],
      });
    });

    it('injects _placeholder for nested empty objects while omitting it for root tool schemas with cache isolation', () => {
      // 1. Sanitize top-level parameterless tool schema first
      const rootEmptySchema = { type: 'object', properties: {} };
      const rootSanitized = sanitizeGeminiSchema(rootEmptySchema);
      expect(rootSanitized.type).toBe('object');
      expect(rootSanitized.properties).toBeUndefined();

      const toolReq: ClaudeRequest = {
        model: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'run' }],
        tools: [{ name: 'paramless_tool', input_schema: rootEmptySchema }],
      };
      const converted = convertClaudeToGeminiRequest(toolReq);
      expect(converted.tools?.[0].functionDeclarations?.[0]).toEqual({
        name: 'paramless_tool',
      });
      expect(converted.tools?.[0].functionDeclarations?.[0].parameters).toBeUndefined();

      // 2. Sanitize tool with nested empty properties
      const toolWithNested = {
        type: 'object',
        properties: {
          meta: { type: 'object', properties: {} },
          headers: { type: 'object', additionalProperties: { type: 'string' } },
        },
      };
      const nestedSanitized = sanitizeGeminiSchema(toolWithNested);
      const props = nestedSanitized.properties as Record<string, Record<string, unknown>>;
      expect(props.meta).toEqual({
        type: 'object',
        properties: {
          _placeholder: {
            type: 'string',
            description: 'Optional placeholder key',
          },
        },
      });
      expect(props.meta.required).toBeUndefined();

      expect(props.headers).toEqual({
        type: 'object',
        properties: {
          _placeholder: {
            type: 'string',
            description: 'Optional placeholder key',
          },
        },
      });
      expect(props.headers.required).toBeUndefined();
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
          thinkingLevel: 'HIGH',
        },
      });
    });

    it('leaves maxOutputTokens untouched for thinkingLevel configs and expands only legacy thinkingBudget configs', () => {
      const highReq: ClaudeRequest = {
        model: 'gemini-4-latest',
        max_tokens: 8192,
        output_config: { effort: 'high' },
        messages: [{ role: 'user', content: 'Hi' }],
      };
      const highRes = convertClaudeToGeminiRequest(highReq);
      expect(highRes.generationConfig?.maxOutputTokens).toBe(8192);
      expect(highRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'HIGH',
      });

      const xhighReq: ClaudeRequest = {
        model: 'gemini-4-latest',
        max_tokens: 32768,
        output_config: { effort: 'xhigh' },
        messages: [{ role: 'user', content: 'Hi' }],
      };
      const xhighRes = convertClaudeToGeminiRequest(xhighReq);
      expect(xhighRes.generationConfig?.maxOutputTokens).toBe(32768);
      expect(xhighRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'XHIGH',
      });

      const explicitReq: ClaudeRequest = {
        model: 'gemini-4-latest',
        max_tokens: 35000,
        thinking: { type: 'enabled', budget_tokens: 40000 },
        messages: [{ role: 'user', content: 'Hi' }],
      };
      const explicitRes = convertClaudeToGeminiRequest(explicitReq);
      expect(explicitRes.generationConfig?.maxOutputTokens).toBe(35000);
      expect(explicitRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'XHIGH',
      });

      // Legacy pass-through thinkingBudget expansion still works when invoked directly
      const legacyBudgetCfg = {
        maxOutputTokens: 35000,
        thinkingConfig: { thinkingBudget: 40000, includeThoughts: true },
      };
      expect(ensureMaxOutputTokensForThinking(legacyBudgetCfg).maxOutputTokens).toBe(
        MAX_AUTO_EXPANDED_OUTPUT_TOKENS
      );

      // Direct call to ensureMaxOutputTokensForThinking(cfg) returns exact same reference when no expansion needed
      const untouchedCfg = {
        maxOutputTokens: 20000,
        thinkingConfig: { thinkingBudget: 10000, includeThoughts: true },
      };
      expect(ensureMaxOutputTokensForThinking(untouchedCfg)).toBe(untouchedCfg);
    });

    it('injects thinkingLevel HIGH when isHighEffort or output_config.effort is high', () => {
      const req: ClaudeRequest = {
        model: 'gemini-4-latest',
        output_config: { effort: 'high' },
        messages: [{ role: 'user', content: 'Hi' }],
      };
      const res = convertClaudeToGeminiRequest(req);
      expect(res.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'HIGH',
      });

      const resWithOptions = convertClaudeToGeminiRequest(
        { model: 'gemini-4-latest', messages: [{ role: 'user', content: 'Hi' }] },
        { isHighEffort: true }
      );
      expect(resWithOptions.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'HIGH',
      });
    });

    it('prioritizes output_config.effort (including max -> XHIGH) over thinking.budget_tokens and handles adaptive/disabled/invalid budgets', () => {
      const lowRes = convertClaudeToGeminiRequest({
        model: 'gemini-4-latest',
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(lowRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'LOW',
      });

      const medRes = convertClaudeToGeminiRequest({
        model: 'gemini-4-latest',
        output_config: { effort: 'medium' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(medRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'MEDIUM',
      });

      const xhighRes = convertClaudeToGeminiRequest({
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'hi' }],
        output_config: { effort: 'xhigh' },
      });
      expect(xhighRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'XHIGH',
      });

      // effort wins over budget_tokens
      const effortOverBudget = convertClaudeToGeminiRequest({
        model: 'gemini-4-latest',
        output_config: { effort: 'low' },
        thinking: { type: 'enabled', budget_tokens: 32000 },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(effortOverBudget.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'LOW',
      });

      // Claude 'max' / mixed-case 'MAX' normalizes to XHIGH
      const maxEffort = convertClaudeToGeminiRequest({
        model: 'gemini-4-latest',
        output_config: { effort: 'MAX' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(maxEffort.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'XHIGH',
      });

      // budget_tokens bucket mapping across all 4 tiers
      expect(
        convertClaudeToGeminiRequest({
          model: 'gemini-4-latest',
          thinking: { type: 'enabled', budget_tokens: 1024 },
          messages: [{ role: 'user', content: 'Hi' }],
        }).generationConfig?.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' });

      expect(
        convertClaudeToGeminiRequest({
          model: 'gemini-4-latest',
          thinking: { type: 'enabled', budget_tokens: 8192 },
          messages: [{ role: 'user', content: 'Hi' }],
        }).generationConfig?.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'MEDIUM' });

      expect(
        convertClaudeToGeminiRequest({
          model: 'gemini-4-latest',
          thinking: { type: 'enabled', budget_tokens: 24576 },
          messages: [{ role: 'user', content: 'Hi' }],
        }).generationConfig?.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' });

      expect(
        convertClaudeToGeminiRequest({
          model: 'gemini-4-latest',
          thinking: { type: 'enabled', budget_tokens: 32768 },
          messages: [{ role: 'user', content: 'Hi' }],
        }).generationConfig?.thinkingConfig
      ).toEqual({ includeThoughts: true, thinkingLevel: 'XHIGH' });

      // Non-positive or NaN budget_tokens must NOT map to LOW; defaults to HIGH
      for (const badBudget of [0, -100, Number.NaN]) {
        const res = convertClaudeToGeminiRequest({
          model: 'gemini-4-latest',
          thinking: { type: 'enabled', budget_tokens: badBudget },
          messages: [{ role: 'user', content: 'Hi' }],
        });
        expect(res.generationConfig?.thinkingConfig).toEqual({
          includeThoughts: true,
          thinkingLevel: 'HIGH',
        });
      }

      // adaptive -> HIGH
      const adaptiveRes = convertClaudeToGeminiRequest({
        model: 'gemini-4-latest',
        thinking: { type: 'adaptive' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(adaptiveRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'HIGH',
      });

      // disabled without effort -> no thinkingConfig
      const disabledRes = convertClaudeToGeminiRequest({
        model: 'gemini-4-latest',
        thinking: { type: 'disabled' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(disabledRes.generationConfig?.thinkingConfig).toBeUndefined();

      // disabled paired with explicit effort (e.g. from gateway suffix) -> effort wins
      const disabledWithEffortRes = convertClaudeToGeminiRequest({
        model: 'gemini-4-latest',
        output_config: { effort: 'high' },
        thinking: { type: 'disabled' },
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(disabledWithEffortRes.generationConfig?.thinkingConfig).toEqual({
        includeThoughts: true,
        thinkingLevel: 'HIGH',
      });
    });

    it('maps Anthropic built-in client tools (bash/text_editor) and server tools (code_execution) and sets includeServerSideToolInvocations', () => {
      const req: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Run ls and execute code' }],
        tools: [
          { type: 'bash_20250124', name: 'bash' },
          { type: 'text_editor_20250124', name: 'str_replace_editor' },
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
      expect(gemReq.tools).toContainEqual({ codeExecution: {} });
      expect(gemReq.toolConfig?.includeServerSideToolInvocations).toBe(true);
    });

    it('isolates custom and MCP tools with input_schema from server tools even with matching names', () => {
      const customReq: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Run custom tools' }],
        tools: [
          {
            name: 'web_fetch',
            input_schema: {
              type: 'object',
              properties: { url: { type: 'string', format: 'uri' } },
            },
          },
          {
            name: 'code_execution_runner',
            input_schema: { type: 'object', properties: {} },
          },
          {
            type: 'custom',
            name: 'google_maps_lookup',
            input_schema: { type: 'object', properties: { q: { type: 'string' } } },
          },
        ],
      };

      const res = convertClaudeToGeminiRequest(customReq);
      expect(res.tools).toHaveLength(1);
      const fnDecls = res.tools?.[0]?.functionDeclarations;
      expect(fnDecls).toHaveLength(3);
      expect(fnDecls?.map((f) => f.name)).toEqual([
        'web_fetch',
        'code_execution_runner',
        'google_maps_lookup',
      ]);
      expect(res.tools?.some((t) => t.urlContext || t.codeExecution || t.googleMaps)).toBe(false);
      expect(res.toolConfig?.includeServerSideToolInvocations).toBeUndefined();

      // Built-in Anthropic server tools without input_schema still map to server tools
      const serverReq: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Run server tools' }],
        tools: [
          { type: 'code_execution_20250522', name: 'code_execution' },
          { type: 'web_fetch_20250910', name: 'web_fetch' },
        ],
      };
      const serverRes = convertClaudeToGeminiRequest(serverReq);
      expect(serverRes.tools).toContainEqual({ codeExecution: {} });
      expect(serverRes.tools).toContainEqual({ urlContext: {} });
      expect(serverRes.toolConfig?.includeServerSideToolInvocations).toBe(true);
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

      // Array-wrapped error
      const arrayErr = convertGeminiErrorToClaudeError([
        { error: { code: 400, message: 'Stream arg invalid', status: 'INVALID_ARGUMENT' } },
      ]);
      expect(arrayErr).toEqual({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Stream arg invalid',
        },
      });

      // Raw HTML payload
      const htmlErr = convertGeminiErrorToClaudeError({ raw: '<html>502 Bad Gateway</html>' }, 502);
      expect(htmlErr).toEqual({
        type: 'error',
        error: {
          type: 'api_error',
          message: '<html>502 Bad Gateway</html>',
        },
      });

      // Oversized raw payload truncated to 500 chars + ...
      const longErr = convertGeminiErrorToClaudeError({ raw: 'x'.repeat(600) }, 503);
      expect(longErr).toEqual({
        type: 'error',
        error: {
          type: 'overloaded_error',
          message: `${'x'.repeat(500)}...`,
        },
      });

      // Status mappings
      expect(
        convertGeminiErrorToClaudeError({ error: { message: 'Auth failed' } }, 401).error.type
      ).toBe('authentication_error');
      expect(
        convertGeminiErrorToClaudeError({ error: { message: 'Too large' } }, 413).error.type
      ).toBe('request_too_large');
      expect(
        convertGeminiErrorToClaudeError({ error: { message: 'Overloaded' } }, 503).error.type
      ).toBe('overloaded_error');
      expect(
        convertGeminiErrorToClaudeError({ error: { message: 'Overloaded' } }, 529).error.type
      ).toBe('overloaded_error');
      expect(
        convertGeminiErrorToClaudeError({ error: { code: 401, message: 'Key invalid' } }).error.type
      ).toBe('authentication_error');

      // Null / empty payload with status 503
      const nullErr = convertGeminiErrorToClaudeError(null, 503);
      expect(nullErr).toEqual({
        type: 'error',
        error: {
          type: 'overloaded_error',
          message: 'An error occurred with the Gemini upstream service.',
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
  });
});
