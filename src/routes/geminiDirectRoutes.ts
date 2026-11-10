import { Context, Hono } from 'hono';
import { Env } from '../types';
import { configManager } from '../config/configManager';
import { upstreamManager } from '../services/upstreamManager';
import { directPreprocessor } from '../services/directPreprocessor';
import { parseModelEffortSuffix } from '../services/modelThinkingHelper';
import { payloadLogger, collectSseStreamJsonPayload } from '../services/payloadLogger';
import {
  buildDirectGeminiHeaders,
  createCombinedAbortSignal,
  extractClientKey,
  extractClientSchedulingStrategy,
  extractTimeoutMs,
  maskApiKey,
  scheduleBackgroundTask,
  shouldCaptureResponsePayload,
  stripKeyQueryParam,
} from '../utils/requestHelper';

export async function handleGeminiDirectProxy(c: Context<{ Bindings: Env }>) {
  const url = new URL(c.req.url);
  const clientKey = extractClientKey(c.req.raw, url) || '';

  const config = await configManager.getConfig(c.env);
  const timeoutMs = extractTimeoutMs(c.req.raw.headers, config.upstreamTimeoutMs);

  const cleanSearch = stripKeyQueryParam(url.search);

  const cleanPath = url.pathname.replace(/^\/+/, '');
  const modelMatch = cleanPath.match(/^(v1beta|v1)\/models\/([^/:]+)(.*)$/);

  const prefix = modelMatch ? modelMatch[1] : 'v1beta';
  const rawModel = modelMatch ? modelMatch[2] : '';
  const rest = modelMatch ? modelMatch[3] : '';

  const isCountTokensOverride =
    rest.startsWith(':countTokens') && Boolean(config.countTokensModel?.trim());

  const mappingInfo = directPreprocessor.getModelMappingInfo(rawModel, config, true);
  const targetModel = isCountTokensOverride
    ? config.countTokensModel.trim()
    : mappingInfo.targetModel || rawModel;
  const thinkingInfo = parseModelEffortSuffix(targetModel);
  const finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : targetModel;

  const targetPath = modelMatch ? `${prefix}/models/${finalModelName}${rest}` : cleanPath;

  const enableLogs = config.enableTransactionLogs !== false;
  const startTime = Date.now();
  const transactionId = enableLogs ? crypto.randomUUID() : '';
  const account = enableLogs ? maskApiKey(clientKey) : null;
  const isStreamRequest = url.pathname.includes(':streamGenerateContent');

  if (
    rawModel &&
    !upstreamManager.hasUpstreamForModel(config.upstreamServers, rawModel, finalModelName)
  ) {
    const errPayload = {
      error: {
        code: 403,
        message: `Model '${rawModel || finalModelName}' is not supported by any configured upstream server.`,
        status: 'PERMISSION_DENIED',
      },
    };
    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'gemini',
          originalModel: rawModel || finalModelName,
          targetModel: finalModelName,
          serverName: null,
          clientRequest: null,
          clientRequestSerialized: null,
          upstreamRequest: null,
          upstreamRequestSerialized: null,
          response: errPayload,
          durationMs: duration,
          reqPath: `${url.pathname}${cleanSearch}`,
          method: c.req.method,
          status: 403,
          isStream: isStreamRequest,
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
    originalModel: rawModel,
    resolvedModel: finalModelName,
  });

  const effectiveApiKey = upstreamManager.pickApiKey(
    selection.server,
    selection.serverIndex,
    clientKey
  );

  const isPassthroughMode = selection.server.type === 'passthrough';
  const targetUrl = `${selection.server.url.replace(/\/+$/, '')}/${targetPath}${cleanSearch}`;
  const clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || mappingInfo.strategy;
  const upstreamHeaders = buildDirectGeminiHeaders(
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

  const rawBodyText = ['POST', 'PUT', 'PATCH'].includes(c.req.method)
    ? await c.req.text()
    : undefined;

  let modifiedBody: unknown = undefined;
  let requestBodyString: string | undefined;
  let clientReqSnapshot: unknown = null;

  if (isPassthroughMode) {
    requestBodyString = rawBodyText && rawBodyText.length > 0 ? rawBodyText : undefined;
  } else {
    let body: any = undefined;
    if (rawBodyText) {
      try {
        body = JSON.parse(rawBodyText);
      } catch {
        body = undefined;
      }
    }
    clientReqSnapshot = enableLogs && body !== undefined ? body : null;
    const preprocessed = directPreprocessor.preprocessGeminiDirectRequest(
      url.pathname,
      body,
      config,
      mappingInfo
    );
    modifiedBody = preprocessed.modifiedBody;
    requestBodyString = modifiedBody !== undefined ? JSON.stringify(modifiedBody) : undefined;
  }

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: c.req.method,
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

    const resHeaders = new Headers(upstreamRes.headers);
    resHeaders.set('Access-Control-Allow-Origin', '*');

    const upstreamContentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isSseContentType = upstreamContentType.includes('text/event-stream');
    const isNonStreamErrorOrJson =
      !isSseContentType &&
      (upstreamRes.status >= 400 || upstreamContentType.includes('application/json'));
    const isStreamResponse =
      Boolean(upstreamRes.body) &&
      (isSseContentType || (isStreamRequest && !isNonStreamErrorOrJson));

    const captureResponse = shouldCaptureResponsePayload(c.env);

    if (config.enableTransactionLogs !== false) {
      if (captureResponse) {
        if (isStreamResponse && upstreamRes.body) {
          const [clientStream, logStream] = upstreamRes.body.tee();

          const logTask = (async () => {
            try {
              const responseSerialized = await collectSseStreamJsonPayload(logStream, 2000, {
                signal: c.req.raw.signal,
              });
              const duration = Date.now() - startTime;
              await payloadLogger.saveTransaction(c.env, {
                transactionId,
                protocol: 'gemini',
                originalModel: rawModel || finalModelName,
                targetModel: finalModelName,
                serverName: selection.server.name || null,
                clientRequest: isPassthroughMode ? null : clientReqSnapshot,
                clientRequestSerialized: rawBodyText || null,
                upstreamRequest: isPassthroughMode ? null : modifiedBody,
                upstreamRequestSerialized: requestBodyString || null,
                responseSerialized,
                durationMs: duration,
                reqPath: `${url.pathname}${cleanSearch}`,
                method: c.req.method,
                status: upstreamRes.status,
                isStream: true,
                account,
                serverIndex: selection.serverIndex,
                timeZone: config.timeZone,
                retentionDays: config.logRetentionDays,
              });
            } catch (err) {
              console.error('[PayloadLogger] error logging gemini stream:', err);
            }
          })();
          scheduleBackgroundTask(c, logTask);

          return new Response(clientStream, {
            status: upstreamRes.status,
            headers: resHeaders,
          });
        }

        // Non-streaming with response capture
        let rawResText: string | null = null;
        if (upstreamRes.body) {
          try {
            const resClone = upstreamRes.clone();
            rawResText = await resClone.text();
          } catch {
            rawResText = null;
          }
        }
        const duration = Date.now() - startTime;
        scheduleBackgroundTask(
          c,
          payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'gemini',
            originalModel: rawModel || finalModelName,
            targetModel: finalModelName,
            serverName: selection.server.name || null,
            clientRequest: isPassthroughMode ? null : clientReqSnapshot,
            clientRequestSerialized: rawBodyText || null,
            upstreamRequest: isPassthroughMode ? null : modifiedBody,
            upstreamRequestSerialized: requestBodyString || null,
            responseSerialized: rawResText,
            response: rawResText ? undefined : null,
            durationMs: duration,
            reqPath: `${url.pathname}${cleanSearch}`,
            method: c.req.method,
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          })
        );

        return new Response(upstreamRes.body, {
          status: upstreamRes.status,
          headers: resHeaders,
        });
      }

      // Lightweight logging without response capture
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'gemini',
          originalModel: rawModel || finalModelName,
          targetModel: finalModelName,
          serverName: selection.server.name || null,
          clientRequest: isPassthroughMode ? null : clientReqSnapshot,
          clientRequestSerialized: rawBodyText || null,
          upstreamRequest: isPassthroughMode ? null : modifiedBody,
          upstreamRequestSerialized: requestBodyString || null,
          response: null,
          durationMs: duration,
          reqPath: `${url.pathname}${cleanSearch}`,
          method: c.req.method,
          status: upstreamRes.status,
          isStream: Boolean(isStreamResponse || isStreamRequest),
          account,
          serverIndex: selection.serverIndex,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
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

    const geminiErrorObj = {
      error: {
        code: 502,
        message: err?.message || 'Upstream request failed',
        status: 'UNAVAILABLE',
      },
    };

    if (config.enableTransactionLogs !== false) {
      const duration = Date.now() - startTime;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'gemini',
          originalModel: rawModel || finalModelName,
          targetModel: finalModelName,
          serverName: selection.server.name || null,
          clientRequest: isPassthroughMode ? null : clientReqSnapshot,
          clientRequestSerialized: rawBodyText || null,
          upstreamRequest: isPassthroughMode ? null : modifiedBody,
          upstreamRequestSerialized: requestBodyString || null,
          response: geminiErrorObj,
          durationMs: duration,
          reqPath: `${url.pathname}${cleanSearch}`,
          method: c.req.method,
          status: 502,
          isStream: isStreamRequest,
          account,
          serverIndex: selection.serverIndex,
          timeZone: config.timeZone,
          retentionDays: config.logRetentionDays,
        })
      );
    }

    return c.json(geminiErrorObj, 502);
  }
}

const geminiDirectRoutes = new Hono<{ Bindings: Env }>();

geminiDirectRoutes.all('/*', async (c) => {
  return handleGeminiDirectProxy(c);
});

export default geminiDirectRoutes;
