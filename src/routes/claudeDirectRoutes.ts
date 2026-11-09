import { Hono } from 'hono';
import { Env } from '../types';
import { configManager } from '../config/configManager';
import { upstreamManager } from '../services/upstreamManager';
import { directPreprocessor } from '../services/directPreprocessor';
import { payloadLogger, parseSseStreamToEvents } from '../services/payloadLogger';
import {
  buildDirectClaudeHeaders,
  buildDirectGeminiHeaders,
  createCombinedAbortSignal,
  createMonitoredClientStream,
  extractClientKey,
  extractClientSchedulingStrategy,
  extractTimeoutMs,
  maskApiKey,
  scheduleBackgroundTask,
} from '../utils/requestHelper';
import {
  geminiProxyConverter,
  createGeminiToClaudeSseTransformStream,
} from '../services/geminiProxyConverter';

async function readUpstreamPayload(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    try {
      const text = await res.text();
      return text ? { raw: text } : null;
    } catch {
      return null;
    }
  }
}

const claudeDirectRoutes = new Hono<{ Bindings: Env }>();

claudeDirectRoutes.post('/messages', async (c) => {
  const url = new URL(c.req.url);
  const clientKey = extractClientKey(c.req.raw, url);

  const config = await configManager.getConfig(c.env);
  const timeoutMs = extractTimeoutMs(c.req.raw.headers, config.upstreamTimeoutMs);

  let claudeBody: any;
  try {
    claudeBody = await c.req.json();
  } catch {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Invalid JSON request body' },
      },
      400
    );
  }

  if (!claudeBody || !claudeBody.model) {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: "Missing required parameter: 'model'" },
      },
      400
    );
  }

  const enableLogs = config.enableTransactionLogs !== false;
  const clientReqSnapshot = enableLogs ? claudeBody : null;
  const startTime = Date.now();
  const transactionId = enableLogs ? crypto.randomUUID() : '';
  const account = enableLogs ? maskApiKey(clientKey) : null;

  const { directRequest, cleanModelName, originalModel, strategy, isStream } =
    directPreprocessor.preprocessClaudeDirectRequest(claudeBody, config);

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
          clientRequest: clientReqSnapshot,
          upstreamRequest: null,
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
    clientKey || ''
  );

  const isProxyMode = selection.server.type === 'proxy';
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || strategy;
  const upstreamModel = directRequest.model || cleanModelName;

  let targetUrl: string;
  let upstreamHeaders: Record<string, string>;
  let geminiRequest: unknown = null;
  let requestBodyString: string;

  if (isProxyMode) {
    geminiRequest = geminiProxyConverter.convertClaudeToGeminiRequest(directRequest, {
      isHighEffort: directRequest.output_config?.effort === 'high',
      enableGoogleSearchGrounding: config.enableGoogleSearchGrounding,
    });
    requestBodyString = JSON.stringify(geminiRequest);
    targetUrl = isStream
      ? `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:streamGenerateContent?alt=sse`
      : `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:generateContent`;
    upstreamHeaders = buildDirectGeminiHeaders(
      effectiveApiKey,
      c.env.ADMIN_SECRET_KEY,
      clientStrategy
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

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        if (config.enableTransactionLogs !== false) {
          const duration = Date.now() - startTime;
          scheduleBackgroundTask(
            c,
            payloadLogger.saveTransaction(c.env, {
              transactionId,
              protocol: 'claude',
              originalModel,
              targetModel: cleanModelName,
              serverName: selection.server.name || null,
              clientRequest: clientReqSnapshot,
              upstreamRequest: geminiRequest,
              upstreamRequestSerialized: requestBodyString,
              response: claudeError,
              durationMs: duration,
              reqPath: '/v1/messages',
              method: 'POST',
              status: upstreamRes.status,
              isStream: Boolean(isStream),
              account,
              serverIndex: selection.serverIndex,
              timeZone: config.timeZone,
              retentionDays: config.logRetentionDays,
            })
          );
        }
        return c.json(claudeError, upstreamRes.status as any);
      }
    }

    const upstreamContentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isSseContentType = upstreamContentType.includes('text/event-stream');
    const isNonStreamErrorOrJson =
      !isSseContentType &&
      (upstreamRes.status >= 400 || upstreamContentType.includes('application/json'));
    const isStreamResponse =
      Boolean(upstreamRes.body) && (isSseContentType || (isStream && !isNonStreamErrorOrJson));

    const resHeaders = new Headers(isProxyMode ? undefined : upstreamRes.headers);
    resHeaders.set('Access-Control-Allow-Origin', '*');
    if (isStreamResponse || isProxyMode) {
      resHeaders.set('Content-Type', 'text/event-stream; charset=utf-8');
      resHeaders.set('Cache-Control', 'no-cache');
      resHeaders.set('X-Accel-Buffering', 'no');
    }

    const effectiveUpstreamReq = isProxyMode ? geminiRequest : directRequest;

    if (isStreamResponse && upstreamRes.body) {
      if (config.enableTransactionLogs === false) {
        const bodyStream: ReadableStream<Uint8Array> = isProxyMode
          ? upstreamRes.body.pipeThrough(
              createGeminiToClaudeSseTransformStream(originalModel || cleanModelName)
            )
          : upstreamRes.body;
        return new Response(bodyStream, {
          status: upstreamRes.status,
          headers: resHeaders,
        });
      }

      if (isProxyMode) {
        const capturedEvents: unknown[] = [];
        const transformStream = createGeminiToClaudeSseTransformStream(
          originalModel || cleanModelName,
          {
            onEvent: (ev) => {
              if (capturedEvents.length < 2000) {
                capturedEvents.push(ev);
              }
            },
          }
        );

        const transformedStream = upstreamRes.body.pipeThrough(transformStream);
        const reader = transformedStream.getReader();

        let finishResolved = false;
        let resolveFinished: () => void;
        const streamFinishedPromise = new Promise<void>((resolve) => {
          resolveFinished = () => {
            if (!finishResolved) {
              finishResolved = true;
              resolve();
            }
          };
        });

        if (c.req.raw.signal) {
          if (c.req.raw.signal.aborted) {
            resolveFinished!();
          } else {
            c.req.raw.signal.addEventListener('abort', () => resolveFinished!(), { once: true });
          }
        }

        const clientStream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await reader.read();
              if (done) {
                resolveFinished!();
                controller.close();
              } else {
                controller.enqueue(value);
              }
            } catch (err) {
              resolveFinished!();
              controller.error(err);
            }
          },
          async cancel(reason) {
            resolveFinished!();
            return reader.cancel(reason);
          },
        });

        const logTask = (async () => {
          try {
            await streamFinishedPromise;
            const duration = Date.now() - startTime;
            await payloadLogger.saveTransaction(c.env, {
              transactionId,
              protocol: 'claude',
              originalModel,
              targetModel: cleanModelName,
              serverName: selection.server.name || null,
              clientRequest: clientReqSnapshot,
              upstreamRequest: effectiveUpstreamReq,
              upstreamRequestSerialized: requestBodyString,
              response: capturedEvents,
              durationMs: duration,
              reqPath: '/v1/messages',
              method: 'POST',
              status: upstreamRes.status,
              isStream: true,
              account,
              serverIndex: selection.serverIndex,
              timeZone: config.timeZone,
              retentionDays: config.logRetentionDays,
            });
          } catch (err) {
            console.error('[PayloadLogger] error logging claude proxy stream:', err);
          }
        })();
        scheduleBackgroundTask(c, logTask);

        return new Response(clientStream, {
          status: upstreamRes.status,
          headers: resHeaders,
        });
      }

      // Non-proxy direct Claude stream (e.g. Anthropic upstream)
      const [rawClientStream, logStream] = upstreamRes.body.tee();
      const streamCancelController = new AbortController();
      const streamAbortSignal = createCombinedAbortSignal(
        c.req.raw.signal,
        streamCancelController.signal
      );
      const clientStream = createMonitoredClientStream(rawClientStream, () => {
        streamCancelController.abort();
      });

      const logTask = (async () => {
        try {
          const sseEvents = await parseSseStreamToEvents(logStream, 2000, {
            signal: streamAbortSignal,
          });
          const duration = Date.now() - startTime;
          await payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel,
            targetModel: cleanModelName,
            serverName: selection.server.name || null,
            clientRequest: clientReqSnapshot,
            upstreamRequest: effectiveUpstreamReq,
            upstreamRequestSerialized: requestBodyString,
            response: sseEvents,
            durationMs: duration,
            reqPath: '/v1/messages',
            method: 'POST',
            status: upstreamRes.status,
            isStream: true,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          });
        } catch (err) {
          console.error('[PayloadLogger] error logging claude stream:', err);
        }
      })();
      scheduleBackgroundTask(c, logTask);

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

      if (config.enableTransactionLogs !== false) {
        const duration = Date.now() - startTime;
        const logTask = (async () => {
          try {
            await payloadLogger.saveTransaction(c.env, {
              transactionId,
              protocol: 'claude',
              originalModel,
              targetModel: cleanModelName,
              serverName: selection.server.name || null,
              clientRequest: clientReqSnapshot,
              upstreamRequest: effectiveUpstreamReq,
              upstreamRequestSerialized: requestBodyString,
              response: claudeRes,
              durationMs: duration,
              reqPath: '/v1/messages',
              method: 'POST',
              status: upstreamRes.status,
              isStream: false,
              account,
              serverIndex: selection.serverIndex,
              timeZone: config.timeZone,
              retentionDays: config.logRetentionDays,
            });
          } catch (err) {
            console.error('[PayloadLogger] error logging claude proxy non-stream:', err);
          }
        })();
        scheduleBackgroundTask(c, logTask);
      }

      return c.json(claudeRes, upstreamRes.status as any);
    }

    // Direct mode non-streaming response
    if (config.enableTransactionLogs !== false) {
      const resClone = upstreamRes.clone();
      const logTask = (async () => {
        try {
          const parsedRes = await readUpstreamPayload(resClone);
          const duration = Date.now() - startTime;
          await payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel,
            targetModel: cleanModelName,
            serverName: selection.server.name || null,
            clientRequest: clientReqSnapshot,
            upstreamRequest: effectiveUpstreamReq,
            upstreamRequestSerialized: requestBodyString,
            response: parsedRes,
            durationMs: duration,
            reqPath: '/v1/messages',
            method: 'POST',
            status: upstreamRes.status,
            isStream: Boolean(isStream),
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          });
        } catch (err) {
          console.error('[PayloadLogger] error logging claude non-stream:', err);
        }
      })();
      scheduleBackgroundTask(c, logTask);
    }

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
          targetModel: cleanModelName,
          serverName: selection.server.name || null,
          clientRequest: clientReqSnapshot,
          upstreamRequest: isProxyMode ? geminiRequest : directRequest,
          upstreamRequestSerialized: requestBodyString,
          response: errorObj,
          durationMs: duration,
          reqPath: '/v1/messages',
          method: 'POST',
          status: 502,
          isStream,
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

  let claudeBody: any;
  try {
    claudeBody = await c.req.json();
  } catch {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Invalid JSON request body' },
      },
      400
    );
  }

  if (!claudeBody || !claudeBody.model) {
    return c.json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: "Missing required parameter: 'model'" },
      },
      400
    );
  }

  const enableLogs = config.enableTransactionLogs !== false;
  const clientReqSnapshot = enableLogs ? claudeBody : null;
  const startTime = Date.now();
  const transactionId = enableLogs ? crypto.randomUUID() : '';
  const account = enableLogs ? maskApiKey(clientKey) : null;

  const { directRequest, cleanModelName, originalModel, strategy } =
    directPreprocessor.preprocessClaudeDirectRequest(claudeBody, config, undefined, {
      isCountTokens: true,
    });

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
          clientRequest: clientReqSnapshot,
          upstreamRequest: null,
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
    clientKey || ''
  );

  const isProxyMode = selection.server.type === 'proxy';
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || strategy;
  const upstreamModel = directRequest.model || cleanModelName;

  let targetUrl: string;
  let upstreamHeaders: Record<string, string>;
  let effectiveUpstreamReq: unknown;
  let requestBodyString: string;

  if (isProxyMode) {
    effectiveUpstreamReq =
      geminiProxyConverter.convertClaudeToGeminiCountTokensRequest(directRequest);
    requestBodyString = JSON.stringify(effectiveUpstreamReq);
    targetUrl = `${baseUrl}/v1beta/models/${encodeURIComponent(upstreamModel)}:countTokens`;
    upstreamHeaders = buildDirectGeminiHeaders(
      effectiveApiKey,
      c.env.ADMIN_SECRET_KEY,
      clientStrategy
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

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        if (config.enableTransactionLogs !== false) {
          const duration = Date.now() - startTime;
          scheduleBackgroundTask(
            c,
            payloadLogger.saveTransaction(c.env, {
              transactionId,
              protocol: 'claude',
              originalModel,
              targetModel: cleanModelName,
              serverName: selection.server.name || null,
              clientRequest: clientReqSnapshot,
              upstreamRequest: effectiveUpstreamReq,
              upstreamRequestSerialized: requestBodyString,
              response: claudeError,
              durationMs: duration,
              reqPath: '/v1/messages/count_tokens',
              method: 'POST',
              status: upstreamRes.status,
              isStream: false,
              account,
              serverIndex: selection.serverIndex,
              timeZone: config.timeZone,
              retentionDays: config.logRetentionDays,
            })
          );
        }
        return c.json(claudeError, upstreamRes.status as any);
      }

      const geminiRes = (await readUpstreamPayload(upstreamRes)) || {};
      const claudeCountRes =
        geminiProxyConverter.convertGeminiToClaudeCountTokensResponse(geminiRes);

      if (config.enableTransactionLogs !== false) {
        const duration = Date.now() - startTime;
        scheduleBackgroundTask(
          c,
          payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel,
            targetModel: cleanModelName,
            serverName: selection.server.name || null,
            clientRequest: clientReqSnapshot,
            upstreamRequest: effectiveUpstreamReq,
            upstreamRequestSerialized: requestBodyString,
            response: claudeCountRes,
            durationMs: duration,
            reqPath: '/v1/messages/count_tokens',
            method: 'POST',
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          })
        );
      }

      return c.json(claudeCountRes, upstreamRes.status as any);
    }

    // Direct mode
    if (config.enableTransactionLogs !== false) {
      const resClone = upstreamRes.clone();
      const logTask = (async () => {
        try {
          const parsedRes = await readUpstreamPayload(resClone);
          const duration = Date.now() - startTime;
          await payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel,
            targetModel: cleanModelName,
            serverName: selection.server.name || null,
            clientRequest: clientReqSnapshot,
            upstreamRequest: effectiveUpstreamReq,
            upstreamRequestSerialized: requestBodyString,
            response: parsedRes,
            durationMs: duration,
            reqPath: '/v1/messages/count_tokens',
            method: 'POST',
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          });
        } catch (err) {
          console.error('[PayloadLogger] error logging count_tokens:', err);
        }
      })();
      scheduleBackgroundTask(c, logTask);
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: upstreamRes.headers,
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
          targetModel: cleanModelName,
          serverName: selection.server.name || null,
          clientRequest: clientReqSnapshot,
          upstreamRequest: effectiveUpstreamReq,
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
    clientKey || ''
  );

  const isProxyMode = selection.server.type === 'proxy';
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const targetUrl = isProxyMode ? `${baseUrl}/v1beta/models` : `${baseUrl}/v1/models`;
  const upstreamHeaders = isProxyMode
    ? buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY)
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

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        if (config.enableTransactionLogs !== false) {
          const duration = Date.now() - startTime;
          scheduleBackgroundTask(
            c,
            payloadLogger.saveTransaction(c.env, {
              transactionId,
              protocol: 'claude',
              originalModel: null,
              targetModel: null,
              serverName: selection.server.name || null,
              clientRequest: null,
              upstreamRequest: null,
              response: claudeError,
              durationMs: duration,
              reqPath: '/v1/models',
              method: 'GET',
              status: upstreamRes.status,
              isStream: false,
              account,
              serverIndex: selection.serverIndex,
              timeZone: config.timeZone,
              retentionDays: config.logRetentionDays,
            })
          );
        }
        return c.json(claudeError, upstreamRes.status as any);
      }

      const parsedRes = (await readUpstreamPayload(upstreamRes)) || {};
      const claudeModelsRes = geminiProxyConverter.convertGeminiToClaudeModelsResponse(parsedRes);

      if (config.enableTransactionLogs !== false) {
        const duration = Date.now() - startTime;
        scheduleBackgroundTask(
          c,
          payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel: null,
            targetModel: null,
            serverName: selection.server.name || null,
            clientRequest: null,
            upstreamRequest: null,
            response: claudeModelsRes,
            durationMs: duration,
            reqPath: '/v1/models',
            method: 'GET',
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          })
        );
      }

      return c.json(claudeModelsRes, upstreamRes.status as any);
    }

    // Direct mode
    if (config.enableTransactionLogs !== false) {
      const resClone = upstreamRes.clone();
      const logTask = (async () => {
        try {
          const parsedRes = await readUpstreamPayload(resClone);
          const duration = Date.now() - startTime;
          await payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel: null,
            targetModel: null,
            serverName: selection.server.name || null,
            clientRequest: null,
            upstreamRequest: null,
            response: parsedRes,
            durationMs: duration,
            reqPath: '/v1/models',
            method: 'GET',
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          });
        } catch (err) {
          console.error('[PayloadLogger] error logging models:', err);
        }
      })();
      scheduleBackgroundTask(c, logTask);
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: upstreamRes.headers,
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
  const modelId = c.req.param('model_id');

  const selection = upstreamManager.getUpstreamServer(config.upstreamServers, {
    model: modelId,
  });
  const effectiveApiKey = upstreamManager.pickApiKey(
    selection.server,
    selection.serverIndex,
    clientKey || ''
  );

  const isProxyMode = selection.server.type === 'proxy';
  const baseUrl = selection.server.url.replace(/\/+$/, '');
  const targetUrl = isProxyMode
    ? `${baseUrl}/v1beta/models/${encodeURIComponent(modelId)}`
    : `${baseUrl}/v1/models/${encodeURIComponent(modelId)}`;
  const upstreamHeaders = isProxyMode
    ? buildDirectGeminiHeaders(effectiveApiKey, c.env.ADMIN_SECRET_KEY)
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

    if (isProxyMode) {
      if (upstreamRes.status >= 400) {
        const rawErr = await readUpstreamPayload(upstreamRes);
        const claudeError = geminiProxyConverter.convertGeminiErrorToClaudeError(
          rawErr,
          upstreamRes.status
        );
        if (config.enableTransactionLogs !== false) {
          const duration = Date.now() - startTime;
          scheduleBackgroundTask(
            c,
            payloadLogger.saveTransaction(c.env, {
              transactionId,
              protocol: 'claude',
              originalModel: modelId,
              targetModel: modelId,
              serverName: selection.server.name || null,
              clientRequest: null,
              upstreamRequest: null,
              response: claudeError,
              durationMs: duration,
              reqPath: `/v1/models/${modelId}`,
              method: 'GET',
              status: upstreamRes.status,
              isStream: false,
              account,
              serverIndex: selection.serverIndex,
              timeZone: config.timeZone,
              retentionDays: config.logRetentionDays,
            })
          );
        }
        return c.json(claudeError, upstreamRes.status as any);
      }

      const parsedRes = (await readUpstreamPayload(upstreamRes)) || {};
      const claudeModelDetail = geminiProxyConverter.convertGeminiToClaudeModelDetail(
        parsedRes,
        modelId
      );

      if (config.enableTransactionLogs !== false) {
        const duration = Date.now() - startTime;
        scheduleBackgroundTask(
          c,
          payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel: modelId,
            targetModel: modelId,
            serverName: selection.server.name || null,
            clientRequest: null,
            upstreamRequest: null,
            response: claudeModelDetail,
            durationMs: duration,
            reqPath: `/v1/models/${modelId}`,
            method: 'GET',
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          })
        );
      }

      return c.json(claudeModelDetail, upstreamRes.status as any);
    }

    // Direct mode
    if (config.enableTransactionLogs !== false) {
      const resClone = upstreamRes.clone();
      const logTask = (async () => {
        try {
          const parsedRes = await readUpstreamPayload(resClone);
          const duration = Date.now() - startTime;
          await payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'claude',
            originalModel: modelId,
            targetModel: modelId,
            serverName: selection.server.name || null,
            clientRequest: null,
            upstreamRequest: null,
            response: parsedRes,
            durationMs: duration,
            reqPath: `/v1/models/${modelId}`,
            method: 'GET',
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          });
        } catch (err) {
          console.error('[PayloadLogger] error logging model detail:', err);
        }
      })();
      scheduleBackgroundTask(c, logTask);
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: upstreamRes.headers,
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
          originalModel: modelId,
          targetModel: modelId,
          serverName: selection?.server?.name || null,
          clientRequest: null,
          upstreamRequest: null,
          response: errorObj,
          durationMs: duration,
          reqPath: `/v1/models/${modelId}`,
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
