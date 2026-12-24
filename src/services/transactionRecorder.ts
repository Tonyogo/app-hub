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
import {
  createMonitoredClientStream,
  isJsonContentType,
  scheduleBackgroundTask,
  shouldCaptureResponsePayload,
} from '../utils/requestHelper';
import {
  createSseUsageScanner,
  extractTokenUsageFromResponse,
  extractTokenUsageFromSseJsonString,
  TokenUsageAccumulator,
} from '../utils/tokenUsageHelper';

const RAW_MEDIA_HINT_RE = /"(?:base64|inlineData|inline_data)"/;
const MAX_WORKER_JSON_CONTENT_LENGTH = 2_097_152;
const MAX_WORKER_JSON_READ_BYTES = 512_000;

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

function isSuccessfulStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

function isEligibleUsageJsonRoute(txCtx: TransactionBaseContext): boolean {
  if (!isSuccessfulStatus(txCtx.status)) {
    return false;
  }
  if (txCtx.method?.toUpperCase() !== 'POST') {
    return false;
  }
  const reqPath = txCtx.reqPath || '';
  return (
    reqPath.includes('/messages') ||
    reqPath.includes(':generateContent') ||
    reqPath.includes(':countTokens')
  );
}

async function readBoundedJsonUsage(res: Response, maxBytes: number): Promise<TokenUsage | null> {
  if (!res.body) {
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel('Response exceeded bounded usage read cap').catch(() => {});
        return null;
      }
      chunks.push(value);
    }

    if (totalBytes === 0) {
      return null;
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder().decode(merged).trim();
    if (!text || (!text.startsWith('{') && !text.startsWith('['))) {
      return null;
    }
    const parsed: unknown = JSON.parse(text);
    return extractTokenUsageFromResponse(parsed);
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export class WorkerTransactionRecorder implements TransactionRecorder {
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

    if (!isSuccessfulStatus(txCtx.status)) {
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
          tokenUsage: null,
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
      return options.mode === 'claude-proxy'
        ? options.upstreamBody.pipeThrough(
            createGeminiToClaudeSseTransformStream(options.proxyModelName || '')
          )
        : options.upstreamBody;
    }

    const usageAcc = new TokenUsageAccumulator();
    let finalized = false;
    let resolveCompletion: (() => void) | null = null;
    const completionPromise = new Promise<void>((resolve) => {
      resolveCompletion = resolve;
    });
    scheduleBackgroundTask(c, completionPromise);

    const signal = c.req?.raw?.signal;
    const onAbort = (): void => {
      void finalize();
    };

    const finalize = async (): Promise<void> => {
      if (finalized) {
        return;
      }
      finalized = true;
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      try {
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
          response: null,
          tokenUsage: usageAcc.result(),
          durationMs: Date.now() - txCtx.startTime,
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
        console.error('[PayloadLogger] error finalizing worker stream usage:', err);
      } finally {
        resolveCompletion?.();
      }
    };

    if (signal) {
      if (signal.aborted) {
        void finalize();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    let rawReadable: ReadableStream<Uint8Array>;
    if (options.mode === 'claude-proxy') {
      rawReadable = options.upstreamBody.pipeThrough(
        createGeminiToClaudeSseTransformStream(options.proxyModelName || '', {
          onEvent: (ev) => {
            usageAcc.pushEvent(ev);
          },
        })
      );
    } else {
      const scanner = createSseUsageScanner((ev) => {
        usageAcc.pushEvent(ev);
      });
      const tapTransform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          controller.enqueue(chunk);
          scanner.pushChunk(chunk);
        },
        flush() {
          scanner.finish();
          void finalize();
        },
      });
      rawReadable = options.upstreamBody.pipeThrough(tapTransform);
    }

    return createMonitoredClientStream(
      rawReadable,
      () => {
        void finalize();
      },
      () => {
        void finalize();
      }
    );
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
            tokenUsage: null,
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
          tokenUsage: null,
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
          response: null,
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

    if (
      isEligibleUsageJsonRoute(txCtx) &&
      isJsonContentType(options.upstreamRes.headers.get('content-type')) &&
      options.upstreamRes.body
    ) {
      const contentLengthHeader = options.upstreamRes.headers.get('content-length');
      let withinContentLength = true;
      if (contentLengthHeader !== null) {
        const parsedLen = Number(contentLengthHeader.trim());
        if (
          !Number.isFinite(parsedLen) ||
          parsedLen < 0 ||
          parsedLen > MAX_WORKER_JSON_CONTENT_LENGTH
        ) {
          withinContentLength = false;
        }
      }

      if (withinContentLength) {
        let resClone: Response | null = null;
        try {
          resClone = options.upstreamRes.clone();
        } catch {
          resClone = null;
        }

        if (resClone) {
          const logTask = (async () => {
            const tokenUsage = await readBoundedJsonUsage(resClone, MAX_WORKER_JSON_READ_BYTES);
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
              response: null,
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
          return;
        }
      }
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
        tokenUsage: null,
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
