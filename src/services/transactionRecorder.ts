import type { Context } from 'hono';
import type {
  Env,
  JsonRecordOptions,
  StreamRecordOptions,
  TransactionBaseContext,
  TransactionRecorder,
} from '../types';
import {
  payloadLogger,
  collectSseStreamJsonPayload,
  omitResponseMediaBase64,
} from './payloadLogger';

const RAW_MEDIA_HINT_RE = /"(?:base64|inlineData|inline_data)"/;
import { createGeminiToClaudeSseTransformStream } from './geminiProxyConverter';
import { scheduleBackgroundTask, shouldCaptureResponsePayload } from '../utils/requestHelper';

export type {
  TransactionBaseContext,
  StreamRecordOptions,
  JsonRecordOptions,
  TransactionRecorder,
} from '../types';

function isMetadataModelsGetRequest(txCtx: TransactionBaseContext): boolean {
  return (
    txCtx.method?.toUpperCase() === 'GET' &&
    Boolean(txCtx.reqPath && /^\/(?:v1|v1beta)\/models(?:\/[^:]+)?(?:\?|$)/.test(txCtx.reqPath))
  );
}

export class WorkerTransactionRecorder implements TransactionRecorder {
  recordStreamResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: StreamRecordOptions
  ): ReadableStream<Uint8Array> {
    if (txCtx.enableTransactionLogs !== false) {
      const duration = Date.now() - txCtx.startTime;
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
          response: null,
          durationMs: duration,
          reqPath: txCtx.reqPath,
          method: txCtx.method,
          status: txCtx.status,
          isStream: true,
          account: txCtx.account,
          serverIndex: txCtx.serverIndex,
          timeZone: txCtx.timeZone,
          retentionDays: txCtx.retentionDays,
        })
      );
    }

    return options.mode === 'claude-proxy'
      ? options.upstreamBody.pipeThrough(
          createGeminiToClaudeSseTransformStream(options.proxyModelName || '')
        )
      : options.upstreamBody;
  }

  recordJsonResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: JsonRecordOptions
  ): void {
    if (txCtx.enableTransactionLogs === false) {
      return;
    }

    if (isMetadataModelsGetRequest(txCtx)) {
      if (options.parsedResponse !== undefined) {
        const duration = Date.now() - txCtx.startTime;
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
            response: options.parsedResponse,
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
          responseSerialized: rawResText,
          response: rawResText ? undefined : null,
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
      return;
    }

    const duration = Date.now() - txCtx.startTime;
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
        response: null,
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
  }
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
      const transformStream = createGeminiToClaudeSseTransformStream(options.proxyModelName || '', {
        onEvent: (ev) => {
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

export const workerTransactionRecorder = new WorkerTransactionRecorder();
export const localTransactionRecorder = new LocalTransactionRecorder();

export function getTransactionRecorder(env?: Env): TransactionRecorder {
  if (env?.ENABLE_RESPONSE_LOGS !== undefined) {
    return shouldCaptureResponsePayload(env) ? localTransactionRecorder : workerTransactionRecorder;
  }
  if (env?.TRANSACTION_RECORDER) {
    return env.TRANSACTION_RECORDER;
  }
  return shouldCaptureResponsePayload(env) ? localTransactionRecorder : workerTransactionRecorder;
}
