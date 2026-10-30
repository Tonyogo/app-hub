import { describe, it, expect, beforeEach } from 'vitest';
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
});
