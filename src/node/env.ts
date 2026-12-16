import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import type { Env } from '../types';
import { LocalD1Database } from './adapters/localD1';
import { LocalKVNamespace } from './adapters/localKV';
import { LocalR2Bucket } from './adapters/localR2';
import { LocalAssets } from './adapters/localAssets';
import {
  localTransactionRecorder,
  workerTransactionRecorder,
} from '../services/transactionRecorder';
import { getAdminSecretKey, shouldCaptureResponsePayload } from '../utils/requestHelper';

export interface LocalEnvOptions {
  dataDir?: string;
  staticDir?: string;
  envVars?: Record<string, string | undefined>;
  envFilePath?: string;
  port?: number;
  hostname?: string;
}

export interface LocalEnvHandle {
  env: Env;
  dataDir: string;
  staticDir: string;
  port: number;
  hostname: string;
  close: () => void;
}

export function parseDotEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = content.split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const equalIndex = line.indexOf('=');
    if (equalIndex === -1) {
      continue;
    }

    const key = line.slice(0, equalIndex).trim();
    let value = line.slice(equalIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    result[key] = value;
  }

  return result;
}

export function loadDotEnv(envFilePath?: string): Record<string, string> {
  const targetPath = envFilePath ? path.resolve(envFilePath) : path.resolve(process.cwd(), '.env');

  if (fs.existsSync(targetPath)) {
    try {
      const content = fs.readFileSync(targetPath, 'utf-8');
      return parseDotEnvContent(content);
    } catch (err: unknown) {
      console.warn(`[LocalEnv] Could not read .env file at ${targetPath}:`, err);
    }
  }

  return {};
}

export function createLocalEnv(options?: LocalEnvOptions): LocalEnvHandle {
  const dotEnv = loadDotEnv(options?.envFilePath);
  const mergedEnv: Record<string, string | undefined> = {
    ...dotEnv,
    ...process.env,
    ...options?.envVars,
  };

  const parsedPort = mergedEnv.PORT ? parseInt(mergedEnv.PORT, 10) : NaN;
  const port =
    options?.port !== undefined
      ? options.port
      : Number.isFinite(parsedPort) && parsedPort > 0
        ? parsedPort
        : 8787;
  const hostname = options?.hostname || mergedEnv.HOST || '0.0.0.0';

  const dataDir = path.resolve(options?.dataDir || mergedEnv.DATA_DIR || './data');
  const staticDir = path.resolve(options?.staticDir || mergedEnv.STATIC_DIR || './dist/ui');

  const localD1 = new LocalD1Database(path.join(dataDir, 'app-hub.sqlite'));
  const localKV = new LocalKVNamespace(dataDir);
  const localR2 = new LocalR2Bucket(dataDir);
  const localAssets = new LocalAssets(staticDir);

  const env: Env = {
    GEMINI_BASE_URL: mergedEnv.GEMINI_BASE_URL,
    ADMIN_SECRET_KEY: getAdminSecretKey({ ADMIN_SECRET_KEY: mergedEnv.ADMIN_SECRET_KEY } as Env),
    EFFORT_LEVEL: mergedEnv.EFFORT_LEVEL,
    MODEL_MAPPINGS: mergedEnv.MODEL_MAPPINGS,
    IGNORED_TOOLS: mergedEnv.IGNORED_TOOLS,
    CUSTOM_SYSTEM_INSTRUCTION: mergedEnv.CUSTOM_SYSTEM_INSTRUCTION,
    STRIP_SYSTEM_FINGERPRINTS: mergedEnv.STRIP_SYSTEM_FINGERPRINTS,
    STRIP_GEMINI_LABELS: mergedEnv.STRIP_GEMINI_LABELS,
    UPSTREAM_TIMEOUT_MS: mergedEnv.UPSTREAM_TIMEOUT_MS,
    COUNT_TOKENS_MODEL: mergedEnv.COUNT_TOKENS_MODEL,
    TIME_ZONE: mergedEnv.TIME_ZONE,
    ENABLE_TRANSACTION_LOGS: mergedEnv.ENABLE_TRANSACTION_LOGS,
    ENABLE_RESPONSE_LOGS: mergedEnv.ENABLE_RESPONSE_LOGS,
    LOG_RETENTION_DAYS: mergedEnv.LOG_RETENTION_DAYS,
    GEMINI_MODELS_THINKING_TIERS_ONLY: mergedEnv.GEMINI_MODELS_THINKING_TIERS_ONLY,
    DB: localD1.asD1Database(),
    LOGS_DB: localD1.asD1Database(),
    STORAGE_BUCKET: localR2.asR2Bucket(),
    CONFIG_KV: localKV.asKVNamespace(),
    ASSETS: localAssets.asAssetsBinding(),
    TRANSACTION_RECORDER:
      mergedEnv.ENABLE_RESPONSE_LOGS !== undefined &&
      !shouldCaptureResponsePayload({ ENABLE_RESPONSE_LOGS: mergedEnv.ENABLE_RESPONSE_LOGS })
        ? workerTransactionRecorder
        : localTransactionRecorder,
    CF_VERSION_METADATA: {
      id: 'local-node',
      tag: 'local',
      timestamp: new Date().toISOString(),
    },
  };

  const close = (): void => {
    localD1.close();
  };

  return {
    env,
    dataDir,
    staticDir,
    port,
    hostname,
    close,
  };
}
