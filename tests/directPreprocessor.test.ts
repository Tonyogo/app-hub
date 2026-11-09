import { describe, it, expect, beforeEach, vi } from 'vitest';
import { directPreprocessor } from '../src/services/directPreprocessor';
import { configManager } from '../src/config/configManager';
import {
  extractClientKey,
  stripKeyQueryParam,
  buildDirectGeminiHeaders,
} from '../src/utils/requestHelper';

describe('DirectPreprocessor & RequestHelper', () => {
  beforeEach(() => {
    directPreprocessor.resetCounters();
    configManager.resetMemoryCache();
  });

  it('resolves model mappings, converts -high to output_config.effort=high, cleans system fingerprints, and strips empty system', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({
        'claude-sonnet': {
          targets: ['claude-sonnet-4-5-high', 'claude-sonnet-4-5'],
          strategy: 'weighted',
        },
      }),
      STRIP_SYSTEM_FINGERPRINTS: 'true',
      IGNORED_TOOLS: 'Artifact,ArtifactCheck',
    });

    const body = {
      model: 'claude-sonnet',
      system: 'x-anthropic-billing-header: cc_version=2.1.81\nDarwin 24.6.0',
      messages: [
        {
          role: 'user',
          content:
            '[Your previous response had no visible output. Please continue and produce a user-visible response.]',
        },
        { role: 'user', content: 'Hello world' },
      ],
      tools: [
        { name: 'Artifact', input_schema: { type: 'object' } },
        { name: 'Bash', input_schema: { type: 'object' } },
      ],
      stream: true,
    };

    const res = directPreprocessor.preprocessClaudeDirectRequest(body, cfg);
    expect(res.directRequest.model).toBe('claude-sonnet-4-5');
    expect(res.directRequest.output_config).toEqual({ effort: 'high' });
    expect(res.directRequest.system).toBeUndefined();
    expect(res.directRequest.messages).toEqual([{ role: 'user', content: 'Hello world' }]);
    expect(res.directRequest.tools).toHaveLength(1);
    expect(res.directRequest.tools![0].name).toBe('Bash');
    expect(res.strategy).toBe('weighted');
  });

  it('converts -low and -medium target model suffixes into Claude output_config.effort and Gemini thinkingBudget (1024 / 8192)', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({
        'claude-haiku': 'claude-haiku-4-5-low',
        'claude-sonnet': 'claude-sonnet-4-5-medium',
        'gemini-flash-low': 'gemini-2.5-flash-low',
        'gemini-pro-med': 'gemini-2.5-pro-medium',
      }),
    });

    const claudeLow = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-haiku', messages: [{ role: 'user', content: 'hi' }] },
      cfg
    );
    expect(claudeLow.directRequest.model).toBe('claude-haiku-4-5');
    expect(claudeLow.directRequest.output_config).toEqual({ effort: 'low' });

    const claudeMed = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-sonnet', messages: [{ role: 'user', content: 'hi' }] },
      cfg
    );
    expect(claudeMed.directRequest.model).toBe('claude-sonnet-4-5');
    expect(claudeMed.directRequest.output_config).toEqual({ effort: 'medium' });

    const gemLow = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-flash-low:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemLow.targetPath).toBe('v1beta/models/gemini-2.5-flash:generateContent');
    expect(gemLow.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 1024,
    });

    const gemMed = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-med:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemMed.targetPath).toBe('v1beta/models/gemini-2.5-pro:generateContent');
    expect(gemMed.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 8192,
    });
  });

  it('preserves original array/object references when tools and messages need no modifications and matches array system patterns without JSON.stringify', () => {
    const tools = [{ name: 'Bash', input_schema: { type: 'object', properties: {} } }];
    expect(directPreprocessor.cleanClaudeTools(tools)).toBe(tools);

    const messages = [
      { role: 'system', content: [{ type: 'text', text: 'ephemeral-sys-marker' }] },
      { role: 'user', content: 'Keep me' },
    ];
    const filtered = directPreprocessor.filterEphemeralMessages(
      messages as any,
      [],
      ['ephemeral-sys-marker']
    );
    expect(filtered).toEqual([{ role: 'user', content: 'Keep me' }]);

    const cleanMessages = [{ role: 'user', content: 'No changes needed' }];
    expect(directPreprocessor.slimHistoricalMessages(cleanMessages as any)).toBe(cleanMessages);
  });

  it('preprocesses Gemini direct requests with model mapping and -high thinkingConfig injection', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({ 'gemini-pro': 'gemini-2.5-pro-high' }),
    });
    const gemBody = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] };
    const res = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro:streamGenerateContent',
      gemBody,
      cfg
    );
    expect(res.targetPath).toBe('v1beta/models/gemini-2.5-pro:streamGenerateContent');
    expect(res.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingBudget: 24576,
    });
  });

  it('extracts API key from query and strips key from upstream query string', () => {
    const req = new Request(
      'https://gw.example.com/v1beta/models/gemini-2.5-pro:generateContent?key=AIzaSecret&alt=sse'
    );
    const url = new URL(req.url);
    expect(extractClientKey(req, url)).toBe('AIzaSecret');
    expect(stripKeyQueryParam(url.search)).toBe('?alt=sse');
    const headers = buildDirectGeminiHeaders('AIzaSecret');
    expect(headers['x-goog-api-key']).toBe('AIzaSecret');
  });

  it('prunes answers and annotations from AskUserQuestion input_schema.properties when preprocessing Claude direct requests', async () => {
    const cfg = await configManager.getConfig();

    const askUserQuestionTool = {
      name: 'AskUserQuestion',
      description: 'Use this tool only when you are blocked on a decision',
      input_schema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          questions: {
            description: 'Questions to ask the user (1-4 questions)',
            type: 'array',
            items: { type: 'object' },
          },
          answers: {
            description: 'User answers collected by the permission component',
            type: 'object',
          },
          annotations: {
            description: 'Optional per-question annotations from the user',
            type: 'object',
          },
          metadata: {
            description: 'Optional metadata for tracking and analytics purposes',
            type: 'object',
          },
        },
        required: ['questions', 'answers'],
        additionalProperties: false,
      },
    };

    const normalTool = {
      name: 'Bash',
      description: 'Run bash command',
      input_schema: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          answers: { type: 'string' }, // normal tool's answers should NOT be touched
        },
        required: ['command'],
      },
    };

    const body = {
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'Please ask a question' }],
      tools: [askUserQuestionTool, normalTool],
    };

    const res = directPreprocessor.preprocessClaudeDirectRequest(body as any, cfg);

    expect(res.directRequest.tools).toBeDefined();
    expect(res.directRequest.tools).toHaveLength(2);

    const processedAskTool = res.directRequest.tools![0];
    expect(processedAskTool.name).toBe('AskUserQuestion');
    expect(processedAskTool.input_schema.properties.questions).toBeDefined();
    expect(processedAskTool.input_schema.properties.metadata).toBeDefined();
    expect(processedAskTool.input_schema.properties.answers).toBeUndefined();
    expect(processedAskTool.input_schema.properties.annotations).toBeUndefined();
    expect(processedAskTool.input_schema.required).toEqual(['questions']);
    expect(processedAskTool.input_schema.additionalProperties).toBe(false);

    // Ensure normal tool properties were untouched
    const processedNormalTool = res.directRequest.tools![1];
    expect(processedNormalTool.input_schema.properties.answers).toBeDefined();

    // Ensure original object was not mutated
    expect(askUserQuestionTool.input_schema.properties.answers).toBeDefined();
    expect(askUserQuestionTool.input_schema.properties.annotations).toBeDefined();
    expect(askUserQuestionTool.input_schema.required).toContain('answers');
  });

  it('rewrites Claude target model to countTokensModel when isCountTokens is true', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-3-7-sonnet': 'claude-sonnet-4-5-high' }),
    });

    const body = {
      model: 'claude-3-7-sonnet',
      messages: [{ role: 'user', content: 'Count my tokens' }],
    };

    const res = directPreprocessor.preprocessClaudeDirectRequest(body, cfg, undefined, {
      isCountTokens: true,
    });

    expect(res.originalModel).toBe('claude-3-7-sonnet');
    expect(res.cleanModelName).toBe('gemini-flash-lite-latest');
    expect(res.directRequest.model).toBe('gemini-flash-lite-latest');
  });

  it('preserves model mapping for Claude count_tokens when countTokensModel is empty', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: '',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-3-7-sonnet': 'claude-sonnet-4-5' }),
    });

    const body = {
      model: 'claude-3-7-sonnet',
      messages: [{ role: 'user', content: 'Count my tokens' }],
    };

    const res = directPreprocessor.preprocessClaudeDirectRequest(body, cfg, undefined, {
      isCountTokens: true,
    });

    expect(res.originalModel).toBe('claude-3-7-sonnet');
    expect(res.cleanModelName).toBe('claude-sonnet-4-5');
    expect(res.directRequest.model).toBe('claude-sonnet-4-5');
  });

  it('rewrites Gemini target path and model to countTokensModel on :countTokens endpoints', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest',
    });

    const res = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:countTokens',
      { contents: [{ role: 'user', parts: [{ text: 'count' }] }] },
      cfg
    );

    expect(res.originalModel).toBe('gemini-2.5-pro');
    expect(res.targetModelName).toBe('gemini-flash-lite-latest');
    expect(res.targetPath).toBe('v1beta/models/gemini-flash-lite-latest:countTokens');
  });

  it('randomizes initial target model offset on cold start and rotates sequentially', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({
        'claude-sonnet': {
          targets: ['target-a', 'target-b', 'target-c'],
        },
      }),
    });

    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.7);
    directPreprocessor.resetCounters({ randomizeColdStart: true });

    const first = directPreprocessor.getModelMappingInfo('claude-sonnet', cfg, true).targetModel;
    const second = directPreprocessor.getModelMappingInfo('claude-sonnet', cfg, true).targetModel;
    const third = directPreprocessor.getModelMappingInfo('claude-sonnet', cfg, true).targetModel;

    expect([first, second, third]).toEqual(['target-c', 'target-a', 'target-b']);
    randomSpy.mockRestore();
  });

  it('preserves redacted_thinking and signed thinking signatures on historical assistant messages while slimming unsigned thinking text', () => {
    const messages = [
      { role: 'user', content: 'First question' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Unsigned long thought that should be removed' },
          { type: 'thinking', thinking: 'Signed thought text', signature: 'sig-123' },
          { type: 'redacted_thinking', data: 'sig-redacted-456' },
          { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'file.txt' }],
      },
      { role: 'user', content: 'Second human question' },
    ];

    const slimmed = directPreprocessor.slimHistoricalMessages(messages);
    expect(slimmed[1].content).toEqual([
      { type: 'thinking', thinking: '', signature: 'sig-123' },
      { type: 'redacted_thinking', data: 'sig-redacted-456' },
      { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
    ]);
  });

  it('applies full 7-step preprocessing to Gemini direct requests (systemInstruction, ephemeral filter, inline system reminder, thought slimming, tool filtering & schema sanitization)', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({ 'gemini-pro': 'gemini-2.5-pro-high' }),
      STRIP_SYSTEM_FINGERPRINTS: 'true',
      CUSTOM_SYSTEM_INSTRUCTION: 'Always reply in Chinese.',
      IGNORED_TOOLS: 'Artifact',
    });

    const rawGemBody = {
      systemInstruction: {
        parts: [
          {
            text: 'x-anthropic-billing-header: cc_version=2.1.81\nLinux 6.18.55\nKeep code clean.',
          },
        ],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: '[Your previous response had no visible output. Please continue and produce a user-visible response.]',
            },
          ],
        },
        {
          role: 'user',
          parts: [{ text: 'First question' }],
        },
        {
          role: 'model',
          parts: [
            { text: 'Long old thought', thought: true },
            {
              functionCall: { name: 'Read', args: { file_path: '/tmp/a.txt' } },
              thoughtSignature: 'sig-keep-1',
            },
          ],
        },
        {
          role: 'system',
          parts: [{ text: 'System reminder note' }],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: { name: 'Read', response: { result: 'file content' } },
            },
            { text: 'Follow up question' },
          ],
        },
      ],
      tools: [
        {
          functionDeclarations: [
            { name: 'Artifact', parameters: { type: 'object' } },
            {
              name: 'AskUserQuestion',
              parameters: {
                $schema: 'https://json-schema.org/draft/2020-12/schema',
                type: 'object',
                properties: {
                  questions: { type: 'array', items: { type: 'object' } },
                  answers: { type: 'object' },
                  annotations: { type: 'object' },
                  limit: { type: 'integer', exclusiveMinimum: 0 },
                },
                required: ['questions', 'answers'],
                additionalProperties: false,
              },
            },
          ],
        },
        { googleSearch: {} },
      ],
    };

    const res = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro:generateContent',
      rawGemBody,
      cfg
    );

    expect(res.modifiedBody.systemInstruction).toEqual({
      parts: [{ text: 'Keep code clean.\n\nAlways reply in Chinese.' }],
    });

    // Ephemeral first user message removed; inline system merged into final user turn after functionResponse
    expect(res.modifiedBody.contents).toHaveLength(3);
    expect(res.modifiedBody.contents[0].parts).toEqual([{ text: 'First question' }]);
    // Historical model turn: unsigned thought removed, functionCall with thoughtSignature preserved
    expect(res.modifiedBody.contents[1].parts).toEqual([
      {
        functionCall: { name: 'Read', args: { file_path: '/tmp/a.txt' } },
        thoughtSignature: 'sig-keep-1',
      },
    ]);
    // Final user turn: functionResponse first, then <system-reminder>, then user text
    expect(res.modifiedBody.contents[2].parts).toEqual([
      { functionResponse: { name: 'Read', response: { result: 'file content' } } },
      { text: '<system-reminder>\nSystem reminder note\n</system-reminder>' },
      { text: 'Follow up question' },
    ]);

    // Tools: Artifact removed, AskUserQuestion answers/annotations pruned and exclusiveMinimum converted to minimum: 1, googleSearch preserved
    expect(res.modifiedBody.tools).toHaveLength(2);
    const decls = res.modifiedBody.tools[0].functionDeclarations;
    expect(decls).toHaveLength(1);
    expect(decls[0].name).toBe('AskUserQuestion');
    expect(decls[0].parameters.properties.answers).toBeUndefined();
    expect(decls[0].parameters.properties.annotations).toBeUndefined();
    expect(decls[0].parameters.properties.limit).toEqual({ type: 'integer', minimum: 1 });
    expect(decls[0].parameters.additionalProperties).toBeUndefined();
    expect(res.modifiedBody.tools[1]).toEqual({ googleSearch: {} });
  });

  it('preserves explicit client output_config.effort when target model does not have -high suffix', async () => {
    const cfg = await configManager.getConfig();
    const res = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        output_config: { effort: 'high' },
        messages: [{ role: 'user', content: 'Hi' }],
      },
      cfg
    );
    expect(res.directRequest.output_config).toEqual({ effort: 'high' });
  });

  it('injects { googleSearch: {} } in preprocessGeminiDirectRequest when enableGoogleSearchGrounding is true (except countTokens)', async () => {
    const baseConfig = await configManager.getConfig();
    const config = {
      ...baseConfig,
      enableGoogleSearchGrounding: true,
    };

    const genRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] },
      config
    );
    expect(genRes.modifiedBody.tools).toEqual([{ googleSearch: {} }]);

    // Does not duplicate if googleSearch is already present
    const existingRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:streamGenerateContent',
      {
        contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
        tools: [{ googleSearch: {} }],
      },
      config
    );
    expect(existingRes.modifiedBody.tools).toEqual([{ googleSearch: {} }]);

    // Does not inject on :countTokens
    const countRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:countTokens',
      { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] },
      config
    );
    expect(countRes.modifiedBody.tools).toBeUndefined();
  });

  it('injects Claude-compliant googleSearch tool in preprocessClaudeDirectRequest when enableGoogleSearchGrounding is true (except isCountTokens)', async () => {
    const baseConfig = await configManager.getConfig();
    const config = {
      ...baseConfig,
      enableGoogleSearchGrounding: true,
    };

    // 1. Injects when tools is undefined
    const resNoTools = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello' }],
      },
      config
    );
    expect(resNoTools.directRequest.tools).toEqual([
      {
        name: 'googleSearch',
        description:
          'Primary built-in Google Web Search tool (already loaded and active). Always use googleSearch directly for any web search, real-time information, or documentation lookup. NEVER call ToolSearch to load WebSearch.',
        input_schema: {
          type: 'object',
          properties: {},
        },
      },
    ]);

    // 2. Appends alongside existing client tools without duplicating
    const resWithTools = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello' }],
        tools: [
          {
            name: 'Bash',
            description: 'Run bash',
            input_schema: { type: 'object', properties: { command: { type: 'string' } } },
          },
        ],
      },
      config
    );
    expect(resWithTools.directRequest.tools).toHaveLength(2);
    expect(resWithTools.directRequest.tools?.[0]?.name).toBe('Bash');
    expect(resWithTools.directRequest.tools?.[1]).toEqual({
      name: 'googleSearch',
      description:
        'Primary built-in Google Web Search tool (already loaded and active). Always use googleSearch directly for any web search, real-time information, or documentation lookup. NEVER call ToolSearch to load WebSearch.',
      input_schema: {
        type: 'object',
        properties: {},
      },
    });

    // 3. Does not inject when isCountTokens is true
    const resCountTokens = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello' }],
      },
      config,
      undefined,
      { isCountTokens: true }
    );
    expect(resCountTokens.directRequest.tools).toBeUndefined();
  });

  it('preserves original contents, parts, and messages references in preprocessGeminiDirectRequest and preprocessClaudeDirectRequest when no modifications occur', async () => {
    const cfg = await configManager.getConfig({
      CUSTOM_SYSTEM_INSTRUCTION: '',
      ENABLE_GOOGLE_SEARCH_GROUNDING: 'false',
    });

    const claudeMessages = [{ role: 'user', content: 'Hello Claude' }];
    const claudeTools = [{ name: 'Bash', input_schema: { type: 'object', properties: {} } }];
    const claudeBody = {
      model: 'claude-sonnet-4-5',
      system: 'Clean system instruction without billing header',
      messages: claudeMessages,
      tools: claudeTools,
    };

    const claudeRes = directPreprocessor.preprocessClaudeDirectRequest(claudeBody, cfg);
    expect(claudeRes.directRequest.messages).toBe(claudeMessages);
    expect(claudeRes.directRequest.tools).toBe(claudeTools);

    const geminiTurn1 = { role: 'user', parts: [{ text: 'First question' }] };
    const geminiTurn2 = {
      role: 'model',
      parts: [
        {
          functionCall: { name: 'Read', args: { file_path: '/a.txt' } },
          thoughtSignature: 'sig-valid',
        },
      ],
    };
    const geminiTurn3 = {
      role: 'user',
      parts: [{ functionResponse: { name: 'Read', response: { result: 'ok' } } }, { text: 'Next' }],
    };
    const geminiContents = [geminiTurn1, geminiTurn2, geminiTurn3];
    const geminiBody = {
      contents: geminiContents,
    };

    const gemRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      geminiBody,
      cfg
    );
    expect(gemRes.modifiedBody.contents).toBe(geminiContents);
    expect(gemRes.modifiedBody.contents[0]).toBe(geminiTurn1);
    expect(gemRes.modifiedBody.contents[1]).toBe(geminiTurn2);
    expect(gemRes.modifiedBody.contents[1].parts).toBe(geminiTurn2.parts);
  });
});
