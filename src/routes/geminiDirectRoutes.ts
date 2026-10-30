import { Context, Hono } from 'hono';
import { Env } from '../types';
import { configManager } from '../config/configManager';
import { upstreamManager } from '../services/upstreamManager';
import { directPreprocessor } from '../services/directPreprocessor';
import { payloadLogger, parseSseStreamToEvents } from '../services/payloadLogger';
import {
  buildDirectGeminiHeaders,
  createCombinedAbortSignal,
  extractClientKey,
  extractClientSchedulingStrategy,
  extractTimeoutMs,
  maskApiKey,
  scheduleBackgroundTask,
  stripKeyQueryParam,
} from '../utils/requestHelper';

export async function handleGeminiDirectProxy(c: Context<{ Bindings: Env }>) {
  const url = new URL(c.req.url);
  const clientKey = extractClientKey(c.req.raw, url) || '';

  const config = await configManager.getConfig(c.env);
  const timeoutMs = extractTimeoutMs(c.req.raw.headers, config.upstreamTimeoutMs);

  const cleanSearch = stripKeyQueryParam(url.search);

  let body: any = undefined;
  if (['POST', 'PUT', 'PATCH'].includes(c.req.method)) {
    try {
      body = await c.req.json();
    } catch {
      body = undefined;
    }
  }

  const clientReqSnapshot =
    config.enableTransactionLogs !== false && body !== undefined
      ? structuredClone
        ? structuredClone(body)
        : JSON.parse(JSON.stringify(body))
      : null;
  const startTime = Date.now();
  const transactionId = crypto.randomUUID();
  const account = maskApiKey(clientKey);

  const { targetPath, originalModel, targetModelName, effectiveStrategy, modifiedBody } =
    directPreprocessor.preprocessGeminiDirectRequest(url.pathname, body, config);

  if (
    originalModel &&
    !upstreamManager.hasUpstreamForModel(config.upstreamServers, originalModel, targetModelName)
  ) {
    return c.json(
      {
        error: {
          code: 403,
          message: `Model '${originalModel || targetModelName}' is not supported by any configured upstream server.`,
          status: 'PERMISSION_DENIED',
        },
      },
      403
    );
  }

  const selection = upstreamManager.getUpstreamServer(config.upstreamServers, {
    model: targetModelName,
    originalModel,
    resolvedModel: targetModelName,
  });

  const effectiveApiKey = upstreamManager.pickApiKey(
    selection.server,
    selection.serverIndex,
    clientKey
  );

  const targetUrl = `${selection.server.url.replace(/\/+$/, '')}/${targetPath}${cleanSearch}`;
  const clientStrategy = extractClientSchedulingStrategy(c.req.raw.headers) || effectiveStrategy;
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

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: c.req.method,
      headers: upstreamHeaders,
      body: modifiedBody !== undefined ? JSON.stringify(modifiedBody) : undefined,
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

    if (config.enableTransactionLogs !== false) {
      const isStream =
        url.pathname.includes(':streamGenerateContent') ||
        (upstreamRes.headers.get('content-type') || '').includes('text/event-stream');

      if (isStream && upstreamRes.body) {
        const [clientStream, logStream] = upstreamRes.body.tee();
        const logTask = (async () => {
          try {
            const sseEvents = await parseSseStreamToEvents(logStream);
            const duration = Date.now() - startTime;
            await payloadLogger.saveTransaction(c.env, {
              transactionId,
              protocol: 'gemini',
              originalModel: originalModel || targetModelName,
              targetModel: targetModelName,
              serverName: selection.server.name || null,
              clientRequest: clientReqSnapshot,
              upstreamRequest: modifiedBody,
              response: sseEvents,
              clientReq: clientReqSnapshot,
              gemReq: modifiedBody,
              gemRes: sseEvents,
              claudeRes: sseEvents,
              duration,
              reqPath: `${url.pathname}${cleanSearch}`,
              method: c.req.method,
              status: upstreamRes.status,
              isStream: true,
              account,
              serverIndex: selection.serverIndex,
              model: targetModelName,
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

      const resClone = upstreamRes.clone();
      const logTask = (async () => {
        try {
          let parsedRes: any;
          try {
            parsedRes = await resClone.json();
          } catch {
            try {
              const text = await resClone.text();
              parsedRes = { raw: text };
            } catch {
              parsedRes = null;
            }
          }
          const duration = Date.now() - startTime;
          await payloadLogger.saveTransaction(c.env, {
            transactionId,
            protocol: 'gemini',
            originalModel: originalModel || targetModelName,
            targetModel: targetModelName,
            serverName: selection.server.name || null,
            clientRequest: clientReqSnapshot,
            upstreamRequest: modifiedBody,
            response: parsedRes,
            clientReq: clientReqSnapshot,
            gemReq: modifiedBody,
            gemRes: parsedRes,
            claudeRes: parsedRes,
            duration,
            reqPath: `${url.pathname}${cleanSearch}`,
            method: c.req.method,
            status: upstreamRes.status,
            isStream: false,
            account,
            serverIndex: selection.serverIndex,
            model: targetModelName,
            timeZone: config.timeZone,
            retentionDays: config.logRetentionDays,
          });
        } catch (err) {
          console.error('[PayloadLogger] error logging gemini non-stream:', err);
        }
      })();
      scheduleBackgroundTask(c, logTask);

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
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
      const isStream = url.pathname.includes(':streamGenerateContent');
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId,
          protocol: 'gemini',
          originalModel: originalModel || targetModelName,
          targetModel: targetModelName,
          serverName: selection.server.name || null,
          clientRequest: clientReqSnapshot,
          upstreamRequest: modifiedBody,
          response: geminiErrorObj,
          clientReq: clientReqSnapshot,
          gemReq: modifiedBody,
          gemRes: geminiErrorObj,
          claudeRes: geminiErrorObj,
          duration,
          reqPath: `${url.pathname}${cleanSearch}`,
          method: c.req.method,
          status: 502,
          isStream,
          account,
          serverIndex: selection.serverIndex,
          model: targetModelName,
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
