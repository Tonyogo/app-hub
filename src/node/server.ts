import { pathToFileURL } from 'node:url';
import process from 'node:process';
import { serve } from '@hono/node-server';
import type { ScheduledController } from '@cloudflare/workers-types';
import app, { scheduled } from '../index';
import type { Env } from '../types';
import { LocalExecutionContext } from './context';
import { createLocalEnv, type LocalEnvOptions } from './env';

export function startScheduledLogCleanup(
  env: Env,
  executionCtx: LocalExecutionContext,
  options?: { initialDelayMs?: number; intervalMs?: number }
): () => void {
  const initialDelayMs = options?.initialDelayMs ?? 10_000;
  const intervalMs = options?.intervalMs ?? 24 * 3600 * 1000;

  let intervalTimer: ReturnType<typeof setInterval> | undefined;

  const runCleanup = (): void => {
    try {
      scheduled({} as ScheduledController, env, executionCtx).catch((err: unknown) => {
        console.error('[ScheduledCleanup] error executing scheduled cleanup:', err);
      });
    } catch (err: unknown) {
      console.error('[ScheduledCleanup] unexpected error starting cleanup:', err);
    }
  };

  const initialTimer = setTimeout(() => {
    runCleanup();
    intervalTimer = setInterval(runCleanup, intervalMs);
    intervalTimer.unref();
  }, initialDelayMs);

  initialTimer.unref();

  return () => {
    clearTimeout(initialTimer);
    if (intervalTimer !== undefined) {
      clearInterval(intervalTimer);
    }
  };
}

export function startLocalServer(
  options?: LocalEnvOptions & { port?: number; hostname?: string }
): { port: number; close: () => Promise<void> } {
  const port = options?.port || (process.env.PORT ? parseInt(process.env.PORT, 10) : 8787);
  const hostname = options?.hostname || process.env.HOST || '0.0.0.0';

  const envHandle = createLocalEnv(options);
  const executionCtx = new LocalExecutionContext();

  const stopCleanup = startScheduledLogCleanup(envHandle.env, executionCtx);

  const server = serve(
    {
      fetch: (req: Request) => app.fetch(req, envHandle.env, executionCtx),
      port,
      hostname,
    },
    (info) => {
      console.log(`[app-hub] Local Node.js server running at http://${info.address}:${info.port}`);
    }
  );

  let isClosing = false;
  const close = async (): Promise<void> => {
    if (isClosing) return;
    isClosing = true;

    stopCleanup();

    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    await executionCtx.drain(5000);
    envHandle.close();
  };

  const shutdownHandler = async (): Promise<void> => {
    console.log('\n[app-hub] Gracefully shutting down local server...');
    try {
      await close();
      process.exit(0);
    } catch (err) {
      console.error('[app-hub] Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.once('SIGINT', shutdownHandler);
  process.once('SIGTERM', shutdownHandler);

  return {
    port,
    close,
  };
}

if (
  process.argv[1] &&
  (import.meta.url === pathToFileURL(process.argv[1]).href ||
    process.argv[1].endsWith('src/node/server.ts') ||
    process.argv[1].endsWith('src/node/server.js'))
) {
  startLocalServer();
}
