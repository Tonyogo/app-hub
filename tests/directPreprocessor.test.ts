import { describe, it, expect, beforeEach, vi } from 'vitest';
import { directPreprocessor } from '../src/services/directPreprocessor';
import { configManager } from '../src/config/configManager';
import {
  extractClientKey,
  stripKeyQueryParam,
  buildDirectGeminiHeaders,
  isJsonContentType,
  parseClaudeDirectBody,
  buildSanitizedProxyResponseHeaders,
  inspectClaudeRawJsonBody,
} from '../src/utils/requestHelper';

describe('DirectPreprocessor & RequestHelper', () => {
  beforeEach(() => {
    directPreprocessor.resetCounters();
    configManager.resetMemoryCache();
  });

  it('resolves model mappings, converts -high to output_config.effort=high, cleans system fingerprints, and strips empty system', async () => {
    const baseCfg = await configManager.getConfig({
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

    const res = directPreprocessor.preprocessClaudeDirectRequest(body, baseCfg);
    expect(res.directRequest.model).toBe('claude-sonnet-4-5');
    expect(res.directRequest.output_config).toEqual({ effort: 'high' });
    expect(res.directRequest.system).toBeUndefined();
    expect(res.directRequest.messages).toBe(body.messages);
    expect(res.directRequest.tools).toEqual([{ name: 'Bash', input_schema: { type: 'object' } }]);
    expect(res.strategy).toBe('weighted');
  });

  it('converts -low, -medium, and -xhigh target model suffixes into Claude output_config.effort and Gemini thinkingLevel (LOW / MEDIUM / XHIGH)', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({
        'claude-haiku': 'claude-haiku-4-5-low',
        'claude-sonnet': 'claude-sonnet-4-5-medium',
        'gemini-flash-low': 'gemini-2.5-flash-low',
        'gemini-pro-med': 'gemini-2.5-pro-medium',
        'gemini-pro-xhigh': 'gemini-2.5-pro-xhigh',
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

    const claudeXhigh = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-sonnet-4-5-xhigh', messages: [{ role: 'user', content: 'hi' }] },
      cfg
    );
    expect(claudeXhigh.directRequest.model).toBe('claude-sonnet-4-5');
    expect(claudeXhigh.directRequest.output_config).toEqual({ effort: 'xhigh' });

    const gemLow = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-flash-low:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemLow.targetPath).toBe('v1beta/models/gemini-2.5-flash:generateContent');
    expect(gemLow.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'LOW',
    });

    const gemMed = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-med:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemMed.targetPath).toBe('v1beta/models/gemini-2.5-pro:generateContent');
    expect(gemMed.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'MEDIUM',
    });

    const gemXhigh = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-xhigh:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(gemXhigh.targetPath).toBe('v1beta/models/gemini-2.5-pro:generateContent');
    expect(gemXhigh.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'XHIGH',
    });
  });

  it('strips conflicting thinkingBudget/snake_case keys when model suffix injects thinkingLevel without mutating input', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({ 'gemini-pro': 'gemini-4-argon-xhigh' }),
    });
    const originalThinking = {
      thinkingBudget: 8192,
      thinking_budget: 4096,
      thinking_level: 'LOW',
      customFlag: 'keep',
    };
    const body = {
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      generationConfig: {
        temperature: 0.5,
        maxOutputTokens: 4096,
        thinkingConfig: originalThinking,
      },
    };

    const res = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro:generateContent',
      body,
      cfg
    );

    expect(res.targetPath).toBe('v1beta/models/gemini-4-argon:generateContent');
    expect(res.modifiedBody.generationConfig).toEqual({
      temperature: 0.5,
      maxOutputTokens: 4096,
      thinkingConfig: {
        includeThoughts: true,
        thinkingLevel: 'XHIGH',
        customFlag: 'keep',
      },
    });
    expect(originalThinking.thinkingBudget).toBe(8192);
  });

  it('passes suffixless Gemini thinkingConfig through faithfully (both thinkingLevel and legacy thinkingBudget)', async () => {
    const cfg = await configManager.getConfig();

    const levelRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-4-latest:generateContent',
      {
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        generationConfig: {
          maxOutputTokens: 4096,
          thinkingConfig: { includeThoughts: true, thinkingLevel: 'LOW' },
        },
      },
      cfg
    );
    expect(levelRes.modifiedBody.generationConfig).toEqual({
      maxOutputTokens: 4096,
      thinkingConfig: { includeThoughts: true, thinkingLevel: 'LOW' },
    });

    const legacyBudgetRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      {
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        generationConfig: {
          maxOutputTokens: 4096,
          thinkingConfig: { includeThoughts: true, thinkingBudget: 8192 },
        },
      },
      cfg
    );
    expect(legacyBudgetRes.modifiedBody.generationConfig).toEqual({
      maxOutputTokens: 12288,
      thinkingConfig: { includeThoughts: true, thinkingBudget: 8192 },
    });
  });

  it('preserves Claude messages untouched by reference including historical thinking and tool_use blocks', async () => {
    const cfg = await configManager.getConfig();
    const messages = [
      { role: 'user', content: 'First question' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Unsigned long thought that should stay intact' },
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
    const tools = [{ name: 'Bash', input_schema: { type: 'object', properties: {} } }];
    const res = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-sonnet-4-5', messages, tools },
      cfg
    );
    expect(res.directRequest.messages).toBe(messages);
    expect(res.directRequest.tools).toBe(tools);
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
      thinkingLevel: 'HIGH',
    });

    // Preserves maxOutputTokens untouched when thinkingLevel is injected
    const resWithSmallMax = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro:streamGenerateContent',
      {
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        generationConfig: { temperature: 1, maxOutputTokens: 8192 },
      },
      cfg
    );
    expect(resWithSmallMax.modifiedBody.generationConfig.maxOutputTokens).toBe(8192);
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
    expect(headers['authorization']).toBeUndefined();
    expect(headers['x-api-key']).toBeUndefined();

    // Uniformly attaches only x-goog-api-key regardless of upstream URL and omits content-type on GET
    const getHeaders = buildDirectGeminiHeaders('sk-custom-key', undefined, 'weighted', {
      method: 'GET',
    });
    expect(getHeaders['x-goog-api-key']).toBe('sk-custom-key');
    expect(getHeaders['authorization']).toBeUndefined();
    expect(getHeaders['x-api-key']).toBeUndefined();
    expect(getHeaders['x-scheduling-strategy']).toBe('weighted');
    expect(getHeaders['content-type']).toBeUndefined();

    // Empty API key with adminSecretKey falls back to adminSecretKey
    const adminFallbackHeaders = buildDirectGeminiHeaders('', 'fallback-admin-secret', null, {
      method: 'GET',
    });
    expect(adminFallbackHeaders['x-goog-api-key']).toBe('fallback-admin-secret');

    // Empty API key and no adminSecretKey never produces empty x-goog-api-key header
    const emptyKeyHeaders = buildDirectGeminiHeaders('', undefined, null, {
      method: 'GET',
    });
    expect(emptyKeyHeaders['authorization']).toBeUndefined();
    expect(emptyKeyHeaders['x-api-key']).toBeUndefined();
    expect(emptyKeyHeaders['x-goog-api-key']).toBeUndefined();
  });

  it('filters matching ignoredTools in Claude and Gemini direct requests while preserving untouched tool schemas and references when no tool matches', async () => {
    const cfg = await configManager.getConfig({
      IGNORED_TOOLS: 'Artifact',
    });

    const claudeTools = [
      {
        name: 'AskUserQuestion',
        input_schema: {
          type: 'object',
          properties: { questions: { type: 'array' }, answers: { type: 'object' } },
        },
      },
      { name: 'Artifact', input_schema: { type: 'object' } },
    ];
    const claudeBody = {
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'Hi' }],
      tools: claudeTools,
    };
    const claudeRes = directPreprocessor.preprocessClaudeDirectRequest(claudeBody as any, cfg);
    expect(claudeRes.directRequest.tools).toEqual([claudeTools[0]]);
    expect(claudeRes.directRequest.tools![0]).toBe(claudeTools[0]);

    const geminiTools = [
      {
        functionDeclarations: [
          {
            name: 'AskUserQuestion',
            parameters: {
              type: 'object',
              properties: { questions: { type: 'array' }, answers: { type: 'object' } },
              exclusiveMinimum: 0,
            },
          },
          { name: 'Artifact', parameters: { type: 'object' } },
        ],
      },
    ];
    const geminiBody = {
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
      tools: geminiTools,
    };
    const geminiRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      geminiBody,
      cfg
    );
    expect(geminiRes.modifiedBody.tools).toEqual([
      {
        functionDeclarations: [geminiTools[0].functionDeclarations[0]],
      },
    ]);
    expect(geminiRes.modifiedBody.tools[0].functionDeclarations[0]).toBe(
      geminiTools[0].functionDeclarations[0]
    );

    // Complete removal when all tools match ignoredTools
    const claudeAllIgnored = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hi' }],
        tools: [{ name: 'Artifact', input_schema: { type: 'object' } }],
      },
      cfg
    );
    expect(claudeAllIgnored.directRequest.tools).toBeUndefined();
    expect('tools' in claudeAllIgnored.directRequest).toBe(false);

    const geminiAllIgnored = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      {
        contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
        tools: [
          {
            functionDeclarations: [{ name: 'Artifact', parameters: { type: 'object' } }],
          },
        ],
      },
      cfg
    );
    expect(geminiAllIgnored.modifiedBody.tools).toBeUndefined();
    expect('tools' in geminiAllIgnored.modifiedBody).toBe(false);

    // Preserving non-functionDeclaration Gemini tool entries when functionDeclarations entry dropped
    const geminiMixed = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      {
        contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
        tools: [
          {
            functionDeclarations: [{ name: 'Artifact', parameters: { type: 'object' } }],
          },
          { codeExecution: {} },
        ],
      },
      cfg
    );
    expect(geminiMixed.modifiedBody.tools).toEqual([{ codeExecution: {} }]);

    // Copy-on-Write reference preservation when no tool matches
    configManager.resetMemoryCache();
    const cfgNonExistent = await configManager.getConfig({
      IGNORED_TOOLS: 'NonExistentTool',
    });
    const claudeRes2 = directPreprocessor.preprocessClaudeDirectRequest(
      claudeBody as any,
      cfgNonExistent
    );
    expect(claudeRes2.directRequest.tools).toBe(claudeTools);

    const geminiRes2 = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      geminiBody,
      cfgNonExistent
    );
    expect(geminiRes2.modifiedBody.tools).toBe(geminiTools);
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

  it('applies top-level preprocessing to Gemini direct requests (model mapping, -high thinkingConfig, systemInstruction fingerprint cleaning & customSystemInstruction) while preserving contents and tools by reference', async () => {
    const baseCfg = await configManager.getConfig({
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
      baseCfg
    );

    expect(res.modifiedBody.systemInstruction).toEqual({
      parts: [{ text: 'Keep code clean.\n\nAlways reply in Chinese.' }],
    });
    expect(res.targetPath).toBe('v1beta/models/gemini-2.5-pro:generateContent');
    expect(res.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'HIGH',
    });
    expect(res.modifiedBody.contents).toBe(rawGemBody.contents);
    const expectedDeclaration = (
      rawGemBody.tools[0] as {
        functionDeclarations: Array<Record<string, unknown>>;
      }
    ).functionDeclarations[1];
    expect(res.modifiedBody.tools).toEqual([
      {
        functionDeclarations: [expectedDeclaration],
      },
      { googleSearch: {} },
    ]);
    expect(res.modifiedBody.tools[0].functionDeclarations[0]).toBe(expectedDeclaration);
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

  it('preserves original contents, parts, and messages references in preprocessGeminiDirectRequest and preprocessClaudeDirectRequest when no modifications occur', async () => {
    const cfg = await configManager.getConfig({
      CUSTOM_SYSTEM_INSTRUCTION: '',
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

  it('detects JSON content-types, preserves non-JSON Gemini content-type headers, safely parses Claude bodies, and sanitizes proxy response headers', () => {
    expect(isJsonContentType(null)).toBe(true);
    expect(isJsonContentType('application/json; charset=utf-8')).toBe(true);
    expect(isJsonContentType('application/problem+json')).toBe(true);
    expect(isJsonContentType('multipart/related; boundary=abc')).toBe(false);
    expect(isJsonContentType('application/octet-stream')).toBe(false);

    const uploadHeaders = buildDirectGeminiHeaders('AIzaKey', undefined, null, {
      method: 'POST',
      contentType: 'multipart/related; boundary=abc',
    });
    expect(uploadHeaders['content-type']).toBe('multipart/related; boundary=abc');

    const brokenBody = '{"model":"claude-3-5-sonnet","stream":true,"messages":[BROKEN]}';
    const brokenInspection = inspectClaudeRawJsonBody(brokenBody, { needStream: true });
    expect(brokenInspection.validJson).toBe(true);
    expect(parseClaudeDirectBody(brokenBody, brokenInspection).ok).toBe(false);

    const truncatedBody = '{"model":"claude-3-5-sonnet","stream":true,"messages":[BROKEN';
    expect(
      parseClaudeDirectBody(
        truncatedBody,
        inspectClaudeRawJsonBody(truncatedBody, { needStream: true })
      ).ok
    ).toBe(false);

    const dupModelBody = '{"model":"claude-3-5-sonnet","messages":[],"model":"evil-model"}';
    const dupInspection = inspectClaudeRawJsonBody(dupModelBody, { needStream: true });
    expect(parseClaudeDirectBody(dupModelBody, dupInspection).ok).toBe(false);

    const arrBody = '["claude-3-5-sonnet"]';
    expect(parseClaudeDirectBody(arrBody, inspectClaudeRawJsonBody(arrBody)).ok).toBe(false);

    const rawHeaders = new Headers({
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      'content-length': '999',
      'transfer-encoding': 'chunked',
      connection: 'keep-alive',
      'x-request-id': 'req_123',
    });
    const cleanHeaders = buildSanitizedProxyResponseHeaders(rawHeaders);
    expect(cleanHeaders.get('content-encoding')).toBeNull();
    expect(cleanHeaders.get('content-length')).toBeNull();
    expect(cleanHeaders.get('transfer-encoding')).toBeNull();
    expect(cleanHeaders.get('connection')).toBeNull();
    expect(cleanHeaders.get('x-request-id')).toBe('req_123');
    expect(cleanHeaders.get('access-control-allow-origin')).toBe('*');

    const streamHeaders = buildSanitizedProxyResponseHeaders(rawHeaders, {
      isStream: true,
      omitUpstreamHeaders: true,
    });
    expect(streamHeaders.get('x-request-id')).toBeNull();
    expect(streamHeaders.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(streamHeaders.get('cache-control')).toBe('no-cache');
    expect(streamHeaders.get('x-accel-buffering')).toBe('no');
  });

  it('omits output_config injection when isCountTokens is true while preserving countTokensModel and suffix stripping', async () => {
    const cfgNoOverride = await configManager.getConfig({
      COUNT_TOKENS_MODEL: '',
      MODEL_MAPPINGS: JSON.stringify({ 'claude-3-7-sonnet': 'claude-sonnet-4-5-high' }),
    });
    const res1 = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-3-7-sonnet', messages: [{ role: 'user', content: 'hi' }] },
      cfgNoOverride,
      undefined,
      { isCountTokens: true }
    );
    expect(res1.directRequest.model).toBe('claude-sonnet-4-5');
    expect(res1.directRequest.output_config).toBeUndefined();

    configManager.resetMemoryCache();
    const cfgWithHighOverride = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest-high',
    });
    const res2 = directPreprocessor.preprocessClaudeDirectRequest(
      { model: 'claude-3-7-sonnet', messages: [{ role: 'user', content: 'hi' }] },
      cfgWithHighOverride,
      undefined,
      { isCountTokens: true }
    );
    expect(res2.directRequest.model).toBe('gemini-flash-lite-latest');
    expect(res2.directRequest.output_config).toBeUndefined();
  });

  it('scopes Gemini preprocessing by endpoint action (:countTokens, :embedContent, :batchEmbedContents, /cachedContents, empty body) and preserves models/ prefix and non-text systemInstruction parts', async () => {
    const cfg = await configManager.getConfig({
      COUNT_TOKENS_MODEL: 'gemini-flash-lite-latest-high',
      CUSTOM_SYSTEM_INSTRUCTION: 'Be concise.',
      IGNORED_TOOLS: 'Artifact',
      STRIP_SYSTEM_FINGERPRINTS: 'true',
      MODEL_MAPPINGS: JSON.stringify({
        'gemini-alias': 'gemini-2.5-pro-high',
        'embed-alias': 'text-embedding-004',
      }),
    });

    // 1. :countTokens with { contents } must NOT receive generationConfig or systemInstruction
    const ctContents = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-alias:countTokens',
      { contents: [{ role: 'user', parts: [{ text: 'count' }] }] },
      cfg
    );
    expect(ctContents.targetPath).toBe('v1beta/models/gemini-flash-lite-latest:countTokens');
    expect(ctContents.modifiedBody.generationConfig).toBeUndefined();
    expect(ctContents.modifiedBody.systemInstruction).toBeUndefined();

    // 2. :countTokens with { generateContentRequest } rewrites model, cleans systemInstruction, filters tools, and skips generationConfig
    const ctGcr = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-alias:countTokens',
      {
        generateContentRequest: {
          model: 'models/gemini-alias',
          contents: [{ role: 'user', parts: [{ text: 'count' }] }],
          systemInstruction: {
            parts: [{ text: 'x-anthropic-billing-header: x\nSys prompt' }],
          },
          tools: [{ functionDeclarations: [{ name: 'Artifact' }, { name: 'Read' }] }],
        },
      },
      cfg
    );
    expect(ctGcr.modifiedBody.generationConfig).toBeUndefined();
    expect(ctGcr.modifiedBody.systemInstruction).toBeUndefined();
    expect(ctGcr.modifiedBody.generateContentRequest.model).toBe('models/gemini-flash-lite-latest');
    expect(ctGcr.modifiedBody.generateContentRequest.systemInstruction).toEqual({
      parts: [{ text: 'Sys prompt\n\nBe concise.' }],
    });
    expect(ctGcr.modifiedBody.generateContentRequest.tools).toEqual([
      { functionDeclarations: [{ name: 'Read' }] },
    ]);

    // 3. :embedContent, :batchEmbedContents, /v1beta/cachedContents never inject thinkingConfig or customSystemInstruction
    const embedRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/embed-alias:embedContent',
      { model: 'models/embed-alias', content: { parts: [{ text: 'embed me' }] } },
      cfg
    );
    expect(embedRes.targetPath).toBe('v1beta/models/text-embedding-004:embedContent');
    expect(embedRes.modifiedBody.model).toBe('models/text-embedding-004');
    expect(embedRes.modifiedBody.systemInstruction).toBeUndefined();
    expect(embedRes.modifiedBody.generationConfig).toBeUndefined();

    const batchEmbedRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/embed-alias:batchEmbedContents',
      { requests: [{ model: 'models/embed-alias', content: { parts: [{ text: 'a' }] } }] },
      cfg
    );
    expect(batchEmbedRes.modifiedBody.requests[0].model).toBe('models/text-embedding-004');

    const cachedRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/cachedContents',
      { model: 'models/gemini-alias', contents: [{ role: 'user', parts: [{ text: 'cache' }] }] },
      cfg
    );
    expect(cachedRes.modifiedBody.model).toBe('models/gemini-2.5-pro');
    expect(cachedRes.modifiedBody.generationConfig).toBeUndefined();
    expect(cachedRes.modifiedBody.systemInstruction).toBeUndefined();

    // 4. undefined/null body stays undefined
    expect(
      directPreprocessor.preprocessGeminiDirectRequest(
        '/v1beta/models/gemini-alias:generateContent',
        undefined,
        cfg
      ).modifiedBody
    ).toBeUndefined();

    // 5. :generateContent preserves models/ prefix and non-text systemInstruction parts + role
    const genRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-alias:generateContent',
      {
        model: 'models/gemini-alias',
        systemInstruction: {
          role: 'user',
          parts: [
            { text: '   ' },
            { inlineData: { mimeType: 'text/plain', data: 'abc' } },
            { text: 'x-anthropic-billing-header: a\nKeep me' },
          ],
        },
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      },
      cfg
    );
    expect(genRes.modifiedBody.model).toBe('models/gemini-2.5-pro');
    expect(genRes.modifiedBody.systemInstruction).toEqual({
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'text/plain', data: 'abc' } },
        { text: 'Keep me\n\nBe concise.' },
      ],
    });

    // When systemInstruction ends with a non-text part, customSystemInstruction is pushed as a new text part
    const genTailNonTextRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-alias:generateContent',
      {
        systemInstruction: {
          role: 'user',
          parts: [{ inlineData: { mimeType: 'text/plain', data: 'abc' } }],
        },
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      },
      cfg
    );
    expect(genTailNonTextRes.modifiedBody.systemInstruction).toEqual({
      role: 'user',
      parts: [{ inlineData: { mimeType: 'text/plain', data: 'abc' } }, { text: 'Be concise.' }],
    });
  });

  it('resolves suffixed preset aliases via base modelMappings fallback while letting exact mapping override and client suffix override mapped suffix', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({
        'gemini-pro-latest': 'gemini-3.8-flash-high',
        'gemini-pro-latest-low': 'gemini-3.7-flash-low',
        'gemini-balanced': {
          targets: ['gemini-3.8-flash-high', 'gemini-4-argon'],
          strategy: 'round-robin',
        },
      }),
    });

    // Exact mapping overrides base fallback
    const exactLow = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-latest-low:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(exactLow.targetPath).toBe('v1beta/models/gemini-3.7-flash:generateContent');
    expect(exactLow.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'LOW',
    });

    // Base fallback strips mapped -high suffix and applies client -xhigh suffix
    const fallbackXhigh = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-latest-xhigh:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(fallbackXhigh.targetPath).toBe('v1beta/models/gemini-3.8-flash:generateContent');
    expect(fallbackXhigh.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'XHIGH',
    });

    // Base fallback strips mapped -high suffix and applies client -medium suffix
    const fallbackMedium = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-pro-latest-medium:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      cfg
    );
    expect(fallbackMedium.targetPath).toBe('v1beta/models/gemini-3.8-flash:generateContent');
    expect(fallbackMedium.modifiedBody.generationConfig.thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: 'MEDIUM',
    });

    // Multi-target mapping preserves strategy and applies client suffix
    directPreprocessor.resetCounters({ randomizeColdStart: false });
    const rrInfo1 = directPreprocessor.getModelMappingInfo('gemini-balanced-low', cfg, true);
    const rrInfo2 = directPreprocessor.getModelMappingInfo('gemini-balanced-xhigh', cfg, true);
    expect(rrInfo1).toEqual({ targetModel: 'gemini-3.8-flash-low', strategy: 'round-robin' });
    expect(rrInfo2).toEqual({ targetModel: 'gemini-4-argon-xhigh', strategy: 'round-robin' });
  });

  it('strips request-level labels across Gemini endpoints by default while preserving tool schemas and honoring stripGeminiLabels=false', async () => {
    const defaultCfg = await configManager.getConfig({});
    expect(defaultCfg.stripGeminiLabels).toBe(true);

    // 1. :generateContent strips top-level labels without mutating input or stripping tools schema labels
    const genInput = {
      contents: [{ role: 'user', parts: [{ text: 'hello labels' }] }],
      labels: { env: 'prod', app: 'client-a' },
      tools: [
        {
          functionDeclarations: [
            {
              name: 'createIssue',
              parameters: {
                type: 'object',
                properties: {
                  labels: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          ],
        },
      ],
    };
    const genRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      genInput,
      defaultCfg
    );
    expect(genRes.modifiedBody.labels).toBeUndefined();
    expect('labels' in genRes.modifiedBody).toBe(false);
    expect(genInput.labels).toEqual({ env: 'prod', app: 'client-a' });
    expect(
      genRes.modifiedBody.tools[0].functionDeclarations[0].parameters.properties.labels
    ).toEqual({ type: 'array', items: { type: 'string' } });

    // 2. :streamGenerateContent strips top-level labels
    const streamRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
      {
        contents: [{ role: 'user', parts: [{ text: 'stream' }] }],
        labels: { trace: '123' },
      },
      defaultCfg
    );
    expect('labels' in streamRes.modifiedBody).toBe(false);

    // 3. :countTokens strips both top-level labels and generateContentRequest.labels
    const countInput = {
      labels: { top: 'yes' },
      generateContentRequest: {
        model: 'models/gemini-2.5-pro',
        contents: [{ role: 'user', parts: [{ text: 'count me' }] }],
        labels: { nested: 'yes' },
      },
    };
    const countRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:countTokens',
      countInput,
      defaultCfg
    );
    expect('labels' in countRes.modifiedBody).toBe(false);
    expect('labels' in countRes.modifiedBody.generateContentRequest).toBe(false);
    expect(countInput.generateContentRequest.labels).toEqual({ nested: 'yes' });

    // 4. Batch / other endpoints strip top-level labels, requests[i].labels, and requests[i].request.labels
    const untouchedEntry = {
      contents: [{ role: 'user', parts: [{ text: 'clean entry' }] }],
    };
    const entryWithDirectLabels = {
      contents: [{ role: 'user', parts: [{ text: 'with entry labels' }] }],
      labels: { item: '1' },
    };
    const entryWithNestedLabels = {
      request: {
        contents: [{ role: 'user', parts: [{ text: 'with nested request labels' }] }],
        labels: { item: '2' },
      },
    };
    const batchInput = {
      labels: { batch: 'root' },
      requests: [untouchedEntry, entryWithDirectLabels, entryWithNestedLabels],
    };
    const batchRes = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:batchGenerateContent',
      batchInput,
      defaultCfg
    );
    expect('labels' in batchRes.modifiedBody).toBe(false);
    expect(batchRes.modifiedBody.requests[0]).toBe(untouchedEntry);
    expect('labels' in batchRes.modifiedBody.requests[1]).toBe(false);
    expect('labels' in batchRes.modifiedBody.requests[2].request).toBe(false);
    expect(entryWithDirectLabels.labels).toEqual({ item: '1' });
    expect(entryWithNestedLabels.request.labels).toEqual({ item: '2' });

    // 5. When stripGeminiLabels is false, all request-level labels are preserved
    configManager.resetMemoryCache();
    const keepCfg = await configManager.getConfig({ STRIP_GEMINI_LABELS: 'false' });
    expect(keepCfg.stripGeminiLabels).toBe(false);

    const keptGen = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:generateContent',
      genInput,
      keepCfg
    );
    expect(keptGen.modifiedBody.labels).toEqual({ env: 'prod', app: 'client-a' });

    const keptCount = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:countTokens',
      countInput,
      keepCfg
    );
    expect(keptCount.modifiedBody.labels).toEqual({ top: 'yes' });
    expect(keptCount.modifiedBody.generateContentRequest.labels).toEqual({ nested: 'yes' });

    const keptBatch = directPreprocessor.preprocessGeminiDirectRequest(
      '/v1beta/models/gemini-2.5-pro:batchGenerateContent',
      batchInput,
      keepCfg
    );
    expect(keptBatch.modifiedBody.labels).toEqual({ batch: 'root' });
    expect(keptBatch.modifiedBody.requests[1].labels).toEqual({ item: '1' });
    expect(keptBatch.modifiedBody.requests[2].request.labels).toEqual({ item: '2' });
  });
});
