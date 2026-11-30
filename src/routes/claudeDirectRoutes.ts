import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { Env, ClaudeRequest, NormalizedErrorResponse } from '../types';
import { configManager } from '../config/configManager';
import { upstreamManager } from '../services/upstreamManager';
import { directPreprocessor } from '../services/directPreprocessor';
import { parseModelEffortSuffix } from '../services/modelThinkingHelper';
import { payloadLogger } from '../services/payloadLogger';
import {
  buildDirectClaudeHeaders,
  buildDirectGeminiHeaders,
  buildSanitizedProxyResponseHeaders,
  createCombinedAbortSignal,
  extractClientKey,
  extractClientSchedulingStrategy,
  extractTimeoutMs,
  getAdminSecretKey,
  inspectClaudeRawJsonBody,
  maskApiKey,
  parseClaudeDirectBody,
  scheduleBackgroundTask,
} from '../utils/requestHelper';
import { geminiProxyConverter } from '../services/geminiProxyConverter';
import { getTransactionRecorder, TransactionBaseContext } from '../services/transactionRecorder';

async function readUpstreamPayload(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  } catch {
    return null;
  }
}

const claudeDirectRoutes = new Hono<{ Bindings: Env }>();

claudeDirectRoutes.post('/messages', async (c) => {
  const url = new URL(c.req.url);
  const clientKey = extractClientKey(c.req.raw, url);

  const config = await configManager.getConfig(c.env);
  const timeoutMs = extractTimeoutMs(c.req.raw.headers, config.upstreamTimeoutMs);

  const rawBodyText = await c.req.text();
  const inspection = inspectClaudeRawJsonBody(rawBodyText, { needStream: true });

  if (!inspection.validJson) {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Invalid JSON request body' },
      },
      400
    );
  }

  if (!inspection.model) {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: "Missing required parameter: 'model'" },
      },
      400
    );
  }

  const originalModel = inspection.model;
  const isStream = inspection.isStream;
  const mappingInfo = directPreprocessor.getModelMappingInfo(originalModel, config, true);
  const cleanModelName = mappingInfo.targetModel || originalModel.replace(/^models\//, '');

  const enableLogs = config.enableTransactionLogs !== false;
  const startTime = Date.now();
  const transactionId = enableLogs ? crypto.randomUUID() : '';
  const account = enableLogs ? maskApiKey(clientKey) : null;

  if (!upstreamManager.hasUpstreamForModel(config.upstreamServers, originalModel, cleanModelName)) {
    const errPayload = {
      type: 'error',
      error: {
        type: 'permission_error',
        message: `Model '${originalModel || cleanModelName}' is not supported by any configured upstream server.`,
      },
    };
    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'claude',
          originalModel,
          targetModel: cleanModelName,
          serverName: null,
          clientRequest: null,
          clientRequestSerialized: rawBodyText,
          upstreamRequest: null,
          upstreamRequestSerialized: null,
          response: errPayload,
          durationMs: duration,
          reqPath: '/v1/messages',
          method: 'POST',
          status: 403,
          isStream: Boolean(isStream),
          account,
          serverIndex: null,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }
    return c.json(errPayload, 403);
  }

  const selection = upstreamManager.getUpstreamServer(config.upstreamServers, {
    model: cleanModelName,
    originalModel,
    resolvedModel: cleanModelName,
  });

  const effectiveApiKey = upstreamManager.pickApiKey(
    selection.server,
    selection.serverIndex,
    clientKey || getAdminSecretKey(c.env)
  );

  const isPassthroughMode = selection.server.type === 'passthrough';
  const effectiveTargetModel = isPassthroughMode ? originalModel : cleanModelName;
  const isProxyMode = selection.server.type === 'proxy';
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || mappingInfo.strategy;

  let targetUrl: string;
  let upstreamHeaders: Record<string, string>;
  let geminiRequest: unknown = null;
  let directRequest: ClaudeRequest | null = null;
  let requestBodyString: string;
  let clientReqSnapshot: unknown = null;
  let effectiveIsStream = isStream;

  if (isPassthroughMode) {
    requestBodyString = rawBodyText;
    targetUrl = `${baseUrl}/v1/messages`;
    upstreamHeaders = buildDirectClaudeHeaders(
      c.req.raw.headers,
      effectiveApiKey,
      c.env.ADMIN_SECRET_KEY,
      clientStrategy
    );
  } else {
    const parsedResult = parseClaudeDirectBody(rawBodyText, inspection);
    if (!parsedResult.ok) {
      const errPayload = {
        type: 'error',
        error: { type: 'invalid_request_error', message: parsedResult.message },
      };
      if (enableLogs) {
        const duration = Date.now() - startTime;
        scheduleBackgroundTask(
          c,
          payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel,
            targetModel: effectiveTargetModel,
            serverName: selection.server.name || null,
            clientRequest: { raw: rawBodyText },
            clientRequestSerialized: null,
            upstreamRequest: null,
            upstreamRequestSerialized: null,
            response: errPayload,
            durationMs: duration,
            reqPath: '/v1/messages',
            method: 'POST',
            status: 400,
            isStream: Boolean(isStream),
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          })
        );
      }
      return c.json(errPayload, 400);
    }

    const claudeBody = parsedResult.body;
    effectiveIsStream = Boolean(claudeBody.stream);
    clientReqSnapshot = enableLogs ? claudeBody : null;
    const preprocessed = directPreprocessor.preprocessClaudeDirectRequest(
      claudeBody,
      config,
      mappingInfo
    );
    directRequest = preprocessed.directRequest;

    if (isProxyMode) {
      const upstreamModel = directRequest.model || cleanModelName;
      geminiRequest = geminiProxyConverter.convertClaudeToGeminiRequest(directRequest, {
        isHighEffort: directRequest.output_config?.effort === 'high',
      });
      requestBodyString = JSON.stringify(geminiRequest);
      targetUrl = effectiveIsStream
        ? `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:streamGenerateContent?alt=sse`
        : `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:generateContent`;
      upstreamHeaders = buildDirectGeminiHeaders(
        effectiveApiKey,
        c.env.ADMIN_SECRET_KEY,
        clientStrategy,
        { method: 'POST' }
      );
    } else {
      requestBodyString = JSON.stringify(directRequest);
      targetUrl = `${baseUrl}/v1/messages`;
      upstreamHeaders = buildDirectClaudeHeaders(
        c.req.raw.headers,
        effectiveApiKey,
        c.env.ADMIN_SECRET_KEY,
        clientStrategy
      );
    }
  }

  const abortController = new AbortController();
  const timeoutId = setTimeout(
    () => abortController.abort(new Error('Upstream timeout')),
    timeoutMs
  );
  const signal = createCombinedAbortSignal(c.req.raw.signal, abortController.signal);

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: 'POST',
      headers: upstreamHeaders,
      body: requestBodyString,
      signal,
    });
    clearTimeout(timeoutId);

    const isSuccess = upstreamRes.status >= 200 && upstreamRes.status < 500;
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      isSuccess,
      isSuccess ? undefined : upstreamRes.status
    );

    const effectiveUpstreamReq = isProxyMode
      ? geminiRequest
      : isPassthroughMode
        ? null
        : directRequest;

    const recorder = getTransactionRecorder(c.env);
    const txCtx: TransactionBaseContext = {
      transactionId,
      startTime,
      enableTransactionLogs: config.enableTransactionLogs !== false,
      protocol: 'claude',
      originalModel,
      targetModel: effectiveTargetModel,
      serverName: selection.server.name || null,
      serverIndex: selection.serverIndex,
      account,
      reqPath: '/v1/messages',
      method: 'POST',
      status: upstreamRes.status,
      clientRequest: isPassthroughMode ? null : clientReqSnapshot,
      clientRequestSerialized: rawBodyText,
      upstreamRequest: isPassthroughMode ? null : effectiveUpstreamReq,
      upstreamRequestSerialized: requestBodyString,
      timeZone: config.timeZone,
      retentionDays: config.logRetentionDays,
    };

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        recorder.recordJsonResponse(c, txCtx, {
          upstreamRes,
          parsedResponse: claudeError,
          isStreamFlag: Boolean(effectiveIsStream),
        });
        return c.json(claudeError, upstreamRes.status as ContentfulStatusCode);
      }
    }

    const upstreamContentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isSseContentType = upstreamContentType.includes('text/event-stream');
    const isNonStreamErrorOrJson =
      !isSseContentType &&
      (upstreamRes.status >= 400 || upstreamContentType.includes('application/json'));
    const isStreamResponse =
      Boolean(upstreamRes.body) &&
      (isSseContentType || (effectiveIsStream && !isNonStreamErrorOrJson));

    const resHeaders = buildSanitizedProxyResponseHeaders(upstreamRes.headers, {
      isStream: Boolean(isStreamResponse || isProxyMode),
      omitUpstreamHeaders: isProxyMode,
    });

    if (isStreamResponse && upstreamRes.body) {
      const clientStream = recorder.recordStreamResponse(c, txCtx, {
        upstreamBody: upstreamRes.body,
        mode: isProxyMode ? 'claude-proxy' : 'direct',
        proxyModelName: originalModel || cleanModelName,
      });

      return new Response(clientStream, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
    }

    // Non-streaming response handling
    if (isProxyMode) {
      const rawGeminiRes = await readUpstreamPayload(upstreamRes);
      const claudeRes = geminiProxyConverter.convertGeminiToClaudeResponse(
        rawGeminiRes,
        originalModel || cleanModelName
      );

      recorder.recordJsonResponse(c, txCtx, {
        upstreamRes,
        parsedResponse: claudeRes,
        isStreamFlag: false,
      });

      return c.json(claudeRes, upstreamRes.status as ContentfulStatusCode);
    }

    // Direct / passthrough mode non-streaming response
    recorder.recordJsonResponse(c, txCtx, {
      upstreamRes,
      isStreamFlag: Boolean(effectiveIsStream),
    });

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (err: any) {
    clearTimeout(timeoutId);
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      false,
      err?.message || 'Network error'
    );

    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      const errorObj = directPreprocessor.normalizeError(err);
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'claude',
          originalModel,
          targetModel: effectiveTargetModel,
          serverName: selection.server.name || null,
          clientRequest: isPassthroughMode ? null : clientReqSnapshot,
          clientRequestSerialized: rawBodyText,
          upstreamRequest: isProxyMode ? geminiRequest : isPassthroughMode ? null : directRequest,
          upstreamRequestSerialized: requestBodyString,
          response: errorObj,
          durationMs: duration,
          reqPath: '/v1/messages',
          method: 'POST',
          status: 502,
          isStream: effectiveIsStream,
          account,
          serverIndex: selection.serverIndex,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }

    return c.json(directPreprocessor.normalizeError(err), 502);
  }
});

claudeDirectRoutes.post('/messages/count_tokens', async (c) => {
  const url = new URL(c.req.url);
  const clientKey = extractClientKey(c.req.raw, url);

  const config = await configManager.getConfig(c.env);
  const timeoutMs = extractTimeoutMs(c.req.raw.headers, config.upstreamTimeoutMs);

  const rawBodyText = await c.req.text();
  const inspection = inspectClaudeRawJsonBody(rawBodyText, { needStream: false });

  if (!inspection.validJson) {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Invalid JSON request body' },
      },
      400
    );
  }

  if (!inspection.model) {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: "Missing required parameter: 'model'" },
      },
      400
    );
  }

  const originalModel = inspection.model;
  const isCountTokensOverride = Boolean(config.countTokensModel?.trim());
  const mappingInfo = isCountTokensOverride
    ? { targetModel: config.countTokensModel.trim() }
    : directPreprocessor.getModelMappingInfo(originalModel, config, true);
  const cleanModelName = mappingInfo.targetModel || originalModel.replace(/^models\//, '');

  const enableLogs = config.enableTransactionLogs !== false;
  const startTime = Date.now();
  const transactionId = enableLogs ? crypto.randomUUID() : '';
  const account = enableLogs ? maskApiKey(clientKey) : null;

  if (!upstreamManager.hasUpstreamForModel(config.upstreamServers, originalModel, cleanModelName)) {
    const errPayload = {
      type: 'error',
      error: {
        type: 'permission_error',
        message: `Model '${originalModel || cleanModelName}' is not supported by any configured upstream server.`,
      },
    };
    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'claude',
          originalModel,
          targetModel: cleanModelName,
          serverName: null,
          clientRequest: null,
          clientRequestSerialized: rawBodyText,
          upstreamRequest: null,
          upstreamRequestSerialized: null,
          response: errPayload,
          durationMs: duration,
          reqPath: '/v1/messages/count_tokens',
          method: 'POST',
          status: 403,
          isStream: false,
          account,
          serverIndex: null,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }
    return c.json(errPayload, 403);
  }

  const selection = upstreamManager.getUpstreamServer(config.upstreamServers, {
    model: cleanModelName,
    originalModel,
    resolvedModel: cleanModelName,
  });

  const effectiveApiKey = upstreamManager.pickApiKey(
    selection.server,
    selection.serverIndex,
    clientKey || getAdminSecretKey(c.env)
  );

  const isPassthroughMode = selection.server.type === 'passthrough';
  const effectiveTargetModel = isPassthroughMode ? originalModel : cleanModelName;
  const isProxyMode = selection.server.type === 'proxy';
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || mappingInfo.strategy;

  let targetUrl: string;
  let upstreamHeaders: Record<string, string>;
  let effectiveUpstreamReq: unknown = null;
  let directRequest: ClaudeRequest | null = null;
  let requestBodyString: string;
  let clientReqSnapshot: unknown = null;

  if (isPassthroughMode) {
    requestBodyString = rawBodyText;
    targetUrl = `${baseUrl}/v1/messages/count_tokens`;
    upstreamHeaders = buildDirectClaudeHeaders(
      c.req.raw.headers,
      effectiveApiKey,
      c.env.ADMIN_SECRET_KEY,
      clientStrategy
    );
  } else {
    const parsedResult = parseClaudeDirectBody(rawBodyText, inspection);
    if (!parsedResult.ok) {
      const errPayload = {
        type: 'error',
        error: { type: 'invalid_request_error', message: parsedResult.message },
      };
      if (enableLogs) {
        const duration = Date.now() - startTime;
        scheduleBackgroundTask(
          c,
          payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel,
            targetModel: effectiveTargetModel,
            serverName: selection.server.name || null,
            clientRequest: { raw: rawBodyText },
            clientRequestSerialized: null,
            upstreamRequest: null,
            upstreamRequestSerialized: null,
            response: errPayload,
            durationMs: duration,
            reqPath: '/v1/messages/count_tokens',
            method: 'POST',
            status: 400,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          })
        );
      }
      return c.json(errPayload, 400);
    }

    const claudeBody = parsedResult.body;
    clientReqSnapshot = enableLogs ? claudeBody : null;
    const preprocessed = directPreprocessor.preprocessClaudeDirectRequest(
      claudeBody,
      config,
      mappingInfo,
      { isCountTokens: true }
    );
    directRequest = preprocessed.directRequest;

    if (isProxyMode) {
      const upstreamModel = directRequest.model || cleanModelName;
      effectiveUpstreamReq = geminiProxyConverter.convertClaudeToGeminiCountTokensRequest(
        directRequest,
        upstreamModel
      );
      requestBodyString = JSON.stringify(effectiveUpstreamReq);
      targetUrl = `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:countTokens`;
      upstreamHeaders = buildDirectGeminiHeaders(
        effectiveApiKey,
        c.env.ADMIN_SECRET_KEY,
        clientStrategy,
        { method: 'POST' }
      );
    } else {
      effectiveUpstreamReq = directRequest;
      requestBodyString = JSON.stringify(directRequest);
      targetUrl = `${baseUrl}/v1/messages/count_tokens`;
      upstreamHeaders = buildDirectClaudeHeaders(
        c.req.raw.headers,
        effectiveApiKey,
        c.env.ADMIN_SECRET_KEY,
        clientStrategy
      );
    }
  }

  const abortController = new AbortController();
  const timeoutId = setTimeout(
    () => abortController.abort(new Error('Upstream timeout')),
    timeoutMs
  );
  const signal = createCombinedAbortSignal(c.req.raw.signal, abortController.signal);

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: 'POST',
      headers: upstreamHeaders,
      body: requestBodyString,
      signal,
    });
    clearTimeout(timeoutId);

    const isSuccess = upstreamRes.status >= 200 && upstreamRes.status < 500;
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      isSuccess,
      isSuccess ? undefined : upstreamRes.status
    );

    const recorder = getTransactionRecorder(c.env);
    const txCtx: TransactionBaseContext = {
      transactionId,
      startTime,
      enableTransactionLogs: enableLogs,
      protocol: 'claude',
      originalModel,
      targetModel: isProxyMode ? cleanModelName : effectiveTargetModel,
      serverName: selection.server.name || null,
      serverIndex: selection.serverIndex,
      account,
      reqPath: '/v1/messages/count_tokens',
      method: 'POST',
      status: upstreamRes.status,
      clientRequest: isPassthroughMode ? null : clientReqSnapshot,
      clientRequestSerialized: rawBodyText,
      upstreamRequest: isProxyMode
        ? effectiveUpstreamReq
        : isPassthroughMode
          ? null
          : directRequest,
      upstreamRequestSerialized: requestBodyString,
      timeZone: config.timeZone,
      retentionDays: config.logRetentionDays,
    };

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        recorder.recordJsonResponse(c, txCtx, {
          upstreamRes,
          parsedResponse: claudeError,
          isStreamFlag: false,
        });
        return c.json(claudeError, upstreamRes.status as any);
      }

      const geminiRes = (await readUpstreamPayload(upstreamRes)) || {};
      const claudeCountRes =
        geminiProxyConverter.convertGeminiToClaudeCountTokensResponse(geminiRes);

      recorder.recordJsonResponse(c, txCtx, {
        upstreamRes,
        parsedResponse: claudeCountRes,
        isStreamFlag: false,
      });

      return c.json(claudeCountRes, upstreamRes.status as any);
    }

    // Direct / passthrough mode
    recorder.recordJsonResponse(c, txCtx, {
      upstreamRes,
      isStreamFlag: false,
    });

    const resHeaders = buildSanitizedProxyResponseHeaders(upstreamRes.headers);
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (err: any) {
    clearTimeout(timeoutId);
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      false,
      err?.message || 'Network error'
    );
    const errorObj = directPreprocessor.normalizeError(err);
    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'claude',
          originalModel,
          targetModel: effectiveTargetModel,
          serverName: selection.server.name || null,
          clientRequest: isPassthroughMode ? null : clientReqSnapshot,
          clientRequestSerialized: rawBodyText,
          upstreamRequest: isPassthroughMode ? null : effectiveUpstreamReq,
          upstreamRequestSerialized: requestBodyString,
          response: errorObj,
          durationMs: duration,
          reqPath: '/v1/messages/count_tokens',
          method: 'POST',
          status: 502,
          isStream: false,
          account,
          serverIndex: selection.serverIndex,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }
    return c.json(errorObj, 502);
  }
});

claudeDirectRoutes.get('/models', async (c) => {
  const url = new URL(c.req.url);
  const clientKey = extractClientKey(c.req.raw, url);
  const config = await configManager.getConfig(c.env);
  const timeoutMs = extractTimeoutMs(c.req.raw.headers, config.upstreamTimeoutMs);

  const enableLogs = config.enableTransactionLogs !== false;
  const startTime = Date.now();
  const transactionId = enableLogs ? crypto.randomUUID() : '';
  const account = enableLogs ? maskApiKey(clientKey) : null;

  const selection = upstreamManager.getUpstreamServer(config.upstreamServers);
  const effectiveApiKey = upstreamManager.pickApiKey(
    selection.server,
    selection.serverIndex,
    clientKey || getAdminSecretKey(c.env)
  );

  const isProxyMode = selection.server.type === 'proxy';
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const targetUrl = isProxyMode ? `${baseUrl}/v1beta/models` : `${baseUrl}/v1/models`;
  const upstreamHeaders = isProxyMode
    ? buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY, undefined, {
        method: 'GET',
      })
    : buildDirectClaudeHeaders(c.req.raw.headers, effectiveApiKey, c.env.ADMIN_SECRET_KEY);

  const abortController = new AbortController();
  const timeoutId = setTimeout(
    () => abortController.abort(new Error('Upstream timeout')),
    timeoutMs
  );
  const signal = createCombinedAbortSignal(c.req.raw.signal, abortController.signal);

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: 'GET',
      headers: upstreamHeaders,
      signal,
    });
    clearTimeout(timeoutId);

    const isSuccess = upstreamRes.status >= 200 && upstreamRes.status < 500;
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      isSuccess,
      isSuccess ? undefined : upstreamRes.status
    );

    const recorder = getTransactionRecorder(c.env);
    const txCtx: TransactionBaseContext = {
      transactionId,
      startTime,
      enableTransactionLogs: enableLogs,
      protocol: 'claude',
      originalModel: null,
      targetModel: null,
      serverName: selection.server.name || null,
      serverIndex: selection.serverIndex,
      account,
      reqPath: '/v1/models',
      method: 'GET',
      status: upstreamRes.status,
      clientRequest: null,
      clientRequestSerialized: null,
      upstreamRequest: null,
      upstreamRequestSerialized: null,
      timeZone: config.timeZone,
      retentionDays: config.logRetentionDays,
    };

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        recorder.recordJsonResponse(c, txCtx, {
          upstreamRes,
          parsedResponse: claudeError,
          isStreamFlag: false,
        });
        return c.json(claudeError, upstreamRes.status as any);
      }

      const parsedRes = (await readUpstreamPayload(upstreamRes)) || {};
      const claudeModelsRes = geminiProxyConverter.convertGeminiToClaudeModelsResponse(parsedRes);

      recorder.recordJsonResponse(c, txCtx, {
        upstreamRes,
        parsedResponse: claudeModelsRes,
        isStreamFlag: false,
      });

      return c.json(claudeModelsRes, upstreamRes.status as any);
    }

    // Direct mode
    recorder.recordJsonResponse(c, txCtx, {
      upstreamRes,
      isStreamFlag: false,
    });

    const resHeaders = buildSanitizedProxyResponseHeaders(upstreamRes.headers);
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (err: any) {
    clearTimeout(timeoutId);
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      false,
      err?.message || 'Network error'
    );
    const errorObj = directPreprocessor.normalizeError(err);
    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'claude',
          originalModel: null,
          targetModel: null,
          serverName: selection?.server?.name || null,
          clientRequest: null,
          upstreamRequest: null,
          response: errorObj,
          durationMs: duration,
          reqPath: '/v1/models',
          method: 'GET',
          status: 502,
          isStream: false,
          account,
          serverIndex: selection?.serverIndex,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }
    return c.json(errorObj, 502);
  }
});

claudeDirectRoutes.get('/models/:model_id', async (c) => {
  const url = new URL(c.req.url);
  const clientKey = extractClientKey(c.req.raw, url);
  const config = await configManager.getConfig(c.env);
  const timeoutMs = extractTimeoutMs(c.req.raw.headers, config.upstreamTimeoutMs);

  const enableLogs = config.enableTransactionLogs !== false;
  const startTime = Date.now();
  const transactionId = enableLogs ? crypto.randomUUID() : '';
  const account = enableLogs ? maskApiKey(clientKey) : null;
  const rawModelId = c.req.param('model_id');

  const mappingInfo = directPreprocessor.getModelMappingInfo(rawModelId, config, true);
  const cleanModelName = mappingInfo.targetModel || rawModelId.replace(/^models\//, '');
  const thinkingInfo = parseModelEffortSuffix(cleanModelName);
  const finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : cleanModelName;

  if (!upstreamManager.hasUpstreamForModel(config.upstreamServers, rawModelId, cleanModelName)) {
    const errPayload: NormalizedErrorResponse = {
      type: 'error',
      error: {
        type: 'permission_error',
        message: `Model '${rawModelId}' is not supported by any configured upstream server.`,
      },
    };
    if (enableLogs) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'claude',
          originalModel: rawModelId,
          targetModel: cleanModelName,
          serverName: null,
          clientRequest: null,
          clientRequestSerialized: null,
          upstreamRequest: null,
          upstreamRequestSerialized: null,
          response: errPayload,
          durationMs: duration,
          reqPath: `/v1/models/${encodeURIComponent(rawModelId)}`,
          method: 'GET',
          status: 403,
          isStream: false,
          account,
          serverIndex: null,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }
    return c.json(errPayload, 403);
  }

  const selection = upstreamManager.getUpstreamServer(config.upstreamServers, {
    model: finalModelName,
    originalModel: rawModelId,
    resolvedModel: cleanModelName,
  });
  const effectiveApiKey = upstreamManager.pickApiKey(
    selection.server,
    selection.serverIndex,
    clientKey || getAdminSecretKey(c.env)
  );

  const isPassthroughMode = selection.server.type === 'passthrough';
  const isProxyMode = selection.server.type === 'proxy';
  const effectiveTargetModel = isPassthroughMode ? rawModelId : finalModelName;
  const clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || mappingInfo.strategy;
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const targetUrl = isProxyMode
    ? `${baseUrl}/v1beta/models/${encodeURIComponent(finalModelName)}`
    : isPassthroughMode
      ? `${baseUrl}/v1/models/${encodeURIComponent(rawModelId)}`
      : `${baseUrl}/v1/models/${encodeURIComponent(finalModelName)}`;
  const upstreamHeaders = isProxyMode
    ? buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY, clientStrategy, {
        method: 'GET',
      })
    : buildDirectClaudeHeaders(
        c.req.raw.headers,
        effectiveApiKey,
        c.env.ADMIN_SECRET_KEY,
        clientStrategy
      );

  const abortController = new AbortController();
  const timeoutId = setTimeout(
    () => abortController.abort(new Error('Upstream timeout')),
    timeoutMs
  );
  const signal = createCombinedAbortSignal(c.req.raw.signal, abortController.signal);

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: 'GET',
      headers: upstreamHeaders,
      signal,
    });
    clearTimeout(timeoutId);

    const isSuccess = upstreamRes.status >= 200 && upstreamRes.status < 500;
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      isSuccess,
      isSuccess ? undefined : upstreamRes.status
    );

    const recorder = getTransactionRecorder(c.env);
    const txCtx: TransactionBaseContext = {
      transactionId,
      startTime,
      enableTransactionLogs: enableLogs,
      protocol: 'claude',
      originalModel: rawModelId,
      targetModel: effectiveTargetModel,
      serverName: selection.server.name || null,
      serverIndex: selection.serverIndex,
      account,
      reqPath: `/v1/models/${encodeURIComponent(rawModelId)}`,
      method: 'GET',
      status: upstreamRes.status,
      clientRequest: null,
      clientRequestSerialized: null,
      upstreamRequest: null,
      upstreamRequestSerialized: null,
      timeZone: config.timeZone,
      retentionDays: config.logRetentionDays,
    };

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        recorder.recordJsonResponse(c, txCtx, {
          upstreamRes,
          parsedResponse: claudeError,
          isStreamFlag: false,
        });
        return c.json(claudeError, upstreamRes.status as ContentfulStatusCode);
      }

      const parsedRes = (await readUpstreamPayload(upstreamRes)) || {};
      const claudeModelDetail = geminiProxyConverter.convertGeminiToClaudeModelDetail(
        parsedRes,
        finalModelName
      );

      recorder.recordJsonResponse(c, txCtx, {
        upstreamRes,
        parsedResponse: claudeModelDetail,
        isStreamFlag: false,
      });

      return c.json(claudeModelDetail, upstreamRes.status as ContentfulStatusCode);
    }

    // Direct mode
    recorder.recordJsonResponse(c, txCtx, {
      upstreamRes,
      isStreamFlag: false,
    });

    const resHeaders = buildSanitizedProxyResponseHeaders(upstreamRes.headers);
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    upstreamManager.recordRequestResult(
      config.upstreamServers,
      selection.serverIndex,
      false,
      err instanceof Error ? err.message : 'Network error'
    );
    const errorObj = directPreprocessor.normalizeError(err);
    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'claude',
          originalModel: rawModelId,
          targetModel: effectiveTargetModel,
          serverName: selection?.server?.name || null,
          clientRequest: null,
          upstreamRequest: null,
          response: errorObj,
          durationMs: duration,
          reqPath: `/v1/models/${encodeURIComponent(rawModelId)}`,
          method: 'GET',
          status: 502,
          isStream: false,
          account,
          serverIndex: selection?.serverIndex,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }
    return c.json(errorObj, 502);
  }
});

export default claudeDirectRoutes;
