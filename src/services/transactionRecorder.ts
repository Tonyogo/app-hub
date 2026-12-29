import type { Context } from 'hono';
import type {
  Env,
  JsonRecordOptions,
  StreamRecordOptions,
  TokenUsage,
  TransactionBaseContext,
  TransactionRecorder,
} from '../types';
import {
  payloadLogger,
  collectSseStreamJsonPayload,
  omitResponseMediaBase64,
} from './payloadLogger';
import { createGeminiToClaudeSseTransformStream } from './geminiProxyConverter';
import { scheduleBackgroundTask } from '../utils/requestHelper';
import {
  extractTokenUsageFromResponse,
  extractTokenUsageFromSseJsonString,
  TokenUsageAccumulator,
} from '../utils/tokenUsageHelper';

const RAW_MEDIA_HINT_RE = /"(?:base64|inlineData|inline_data)"/;

export type {
  TransactionBaseContext,
  StreamRecordOptions,
  JsonRecordOptions,
  TransactionRecorder,
} from '../types';

function isSuccessfulStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

export class LocalTransactionRecorder implements TransactionRecorder {
  recordStreamResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: StreamRecordOptions
  ): ReadableStream<Uint8Array> {
    if (txCtx.enableTransactionLogs === false) {
      return options.mode === 'claude-proxy'
        ? options.upstreamBody.pipeThrough(
            createGeminiToClaudeSseTransformStream(options.proxyModelName || '')
          )
        : options.upstreamBody;
    }

    if (options.mode === 'claude-proxy') {
      const capturedEvents: unknown[] = [];
      const usageAcc = new TokenUsageAccumulator();
      const captureUsage = isSuccessfulStatus(txCtx.status);
      const transformStream = createGeminiToClaudeSseTransformStream(options.proxyModelName || '', {
        onEvent: (ev) => {
          if (captureUsage) {
            usageAcc.pushEvent(ev);
          }
          if (capturedEvents.length < 2000) {
            capturedEvents.push(ev);
          }
        },
      });

      const transformedStream = options.upstreamBody.pipeThrough(transformStream);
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

      if (c.req?.raw?.signal) {
        if (c.req.raw.signal.aborted) {
          resolveFinished!();
        } else {
          c.req.raw.signal.addEventListener('abort', () => resolveFinished!(), {
            once: true,
          });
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
          const duration = Date.now() - txCtx.startTime;
          await payloadLogger.saveTransaction(c.env, {
            transactionId: txCtx.transactionId,
            protocol: txCtx.protocol,
            originalModel: txCtx.originalModel,
            targetModel: txCtx.targetModel,
            serverName: txCtx.serverName,
            clientRequest: txCtx.clientRequest,
            clientRequestSerialized: txCtx.clientRequestSerialized,
            upstreamRequest: txCtx.upstreamRequest,
            upstreamRequestSerialized: txCtx.upstreamRequestSerialized,
            response: capturedEvents.map((ev) => omitResponseMediaBase64(ev)),
            tokenUsage: captureUsage ? usageAcc.result() : null,
            durationMs: duration,
            reqPath: txCtx.reqPath,
            method: txCtx.method,
            status: txCtx.status,
            isStream: true,
            account: txCtx.account,
            serverIndex: txCtx.serverIndex,
            timeZone: txCtx.timeZone,
            retentionDays: txCtx.retentionDays,
          });
        } catch (err) {
          console.error('[PayloadLogger] error logging claude proxy stream:', err);
        }
      })();
      scheduleBackgroundTask(c, logTask);

      return clientStream;
    }

    // Direct stream mode
    const [clientStream, logStream] = options.upstreamBody.tee();
    const logTask = (async () => {
      try {
        const rawResponseSerialized = await collectSseStreamJsonPayload(logStream, 2000, {
          signal: c.req?.raw?.signal,
        });
        let responseObj: unknown = undefined;
        let responseSerialized: string | null = rawResponseSerialized;
        if (RAW_MEDIA_HINT_RE.test(rawResponseSerialized)) {
          try {
            const parsedEvents = JSON.parse(rawResponseSerialized) as unknown[];
            responseObj = Array.isArray(parsedEvents)
              ? parsedEvents.map((ev) => omitResponseMediaBase64(ev))
              : omitResponseMediaBase64(parsedEvents);
            responseSerialized = null;
          } catch {
            // Keep rawResponseSerialized if JSON parsing fails
          }
        }
        const tokenUsage = isSuccessfulStatus(txCtx.status)
          ? responseObj !== undefined
            ? extractTokenUsageFromResponse(responseObj)
            : extractTokenUsageFromSseJsonString(rawResponseSerialized)
          : null;
        const duration = Date.now() - txCtx.startTime;
        await payloadLogger.saveTransaction(c.env, {
          transactionId: txCtx.transactionId,
          protocol: txCtx.protocol,
          originalModel: txCtx.originalModel,
          targetModel: txCtx.targetModel,
          serverName: txCtx.serverName,
          clientRequest: txCtx.clientRequest,
          clientRequestSerialized: txCtx.clientRequestSerialized,
          upstreamRequest: txCtx.upstreamRequest,
          upstreamRequestSerialized: txCtx.upstreamRequestSerialized,
          response: responseObj,
          responseSerialized,
          tokenUsage,
          durationMs: duration,
          reqPath: txCtx.reqPath,
          method: txCtx.method,
          status: txCtx.status,
          isStream: true,
          account: txCtx.account,
          serverIndex: txCtx.serverIndex,
          timeZone: txCtx.timeZone,
          retentionDays: txCtx.retentionDays,
        });
      } catch (err) {
        console.error('[PayloadLogger] error logging direct stream:', err);
      }
    })();
    scheduleBackgroundTask(c, logTask);

    return clientStream;
  }

  recordJsonResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: JsonRecordOptions
  ): void {
    if (txCtx.enableTransactionLogs === false) {
      return;
    }

    if (options.parsedResponse !== undefined) {
      const duration = Date.now() - txCtx.startTime;
      const tokenUsage = isSuccessfulStatus(txCtx.status)
        ? extractTokenUsageFromResponse(options.parsedResponse)
        : null;
      scheduleBackgroundTask(
        c,
        payloadLogger.saveTransaction(c.env, {
          transactionId: txCtx.transactionId,
          protocol: txCtx.protocol,
          originalModel: txCtx.originalModel,
          targetModel: txCtx.targetModel,
          serverName: txCtx.serverName,
          clientRequest: txCtx.clientRequest,
          clientRequestSerialized: txCtx.clientRequestSerialized,
          upstreamRequest: txCtx.upstreamRequest,
          upstreamRequestSerialized: txCtx.upstreamRequestSerialized,
          response: omitResponseMediaBase64(options.parsedResponse),
          tokenUsage,
          durationMs: duration,
          reqPath: txCtx.reqPath,
          method: txCtx.method,
          status: txCtx.status,
          isStream: Boolean(options.isStreamFlag),
          account: txCtx.account,
          serverIndex: txCtx.serverIndex,
          timeZone: txCtx.timeZone,
          retentionDays: txCtx.retentionDays,
        })
      );
      return;
    }

    let resClone: Response | null = null;
    if (options.upstreamRes.body) {
      try {
        resClone = options.upstreamRes.clone();
      } catch {
        resClone = null;
      }
    }

    const logTask = (async () => {
      let rawResText: string | null = null;
      if (resClone) {
        try {
          rawResText = await resClone.text();
        } catch {
          rawResText = null;
        }
      }
      let responseObj: unknown = null;
      let responseSerialized: string | null = null;
      let tokenUsage: TokenUsage | null = null;
      if (rawResText !== null) {
        const trimmed = rawResText.trim();
        if (!trimmed) {
          responseObj = null;
        } else {
          const resContentType = (
            options.upstreamRes.headers.get('content-type') || ''
          ).toLowerCase();
          const isHtml = resContentType.includes('text/html');
          const isBracketed =
            (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
            (trimmed.startsWith('[') && trimmed.endsWith(']'));
          if (!isHtml && isBracketed) {
            try {
              const parsed: unknown = JSON.parse(trimmed);
              if (parsed && typeof parsed === 'object') {
                if (isSuccessfulStatus(txCtx.status)) {
                  tokenUsage = extractTokenUsageFromResponse(parsed);
                }
                if (RAW_MEDIA_HINT_RE.test(trimmed)) {
                  responseObj = omitResponseMediaBase64(parsed);
                } else {
                  responseSerialized = trimmed;
                  responseObj = undefined;
                }
              } else {
                responseObj = { raw: rawResText };
              }
            } catch {
              responseObj = { raw: rawResText };
            }
          } else {
            responseObj = { raw: rawResText };
          }
        }
      }
      const duration = Date.now() - txCtx.startTime;
      await payloadLogger.saveTransaction(c.env, {
        transactionId: txCtx.transactionId,
        protocol: txCtx.protocol,
        originalModel: txCtx.originalModel,
        targetModel: txCtx.targetModel,
        serverName: txCtx.serverName,
        clientRequest: txCtx.clientRequest,
        clientRequestSerialized: txCtx.clientRequestSerialized,
        upstreamRequest: txCtx.upstreamRequest,
        upstreamRequestSerialized: txCtx.upstreamRequestSerialized,
        responseSerialized,
        response: responseObj,
        tokenUsage,
        durationMs: duration,
        reqPath: txCtx.reqPath,
        method: txCtx.method,
        status: txCtx.status,
        isStream: Boolean(options.isStreamFlag),
        account: txCtx.account,
        serverIndex: txCtx.serverIndex,
        timeZone: txCtx.timeZone,
        retentionDays: txCtx.retentionDays,
      });
    })();
    scheduleBackgroundTask(c, logTask);
  }
}

export const localTransactionRecorder = new LocalTransactionRecorder();

export function getTransactionRecorder(_env?: Env): TransactionRecorder {
  return localTransactionRecorder;
}
