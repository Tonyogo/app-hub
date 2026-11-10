import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import type { KVNamespace } from '@cloudflare/workers-types';

export class LocalKVNamespace {
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
  }

  private resolveKeyPath(key: string): string {
    if (key === 'runtime_config') {
      return path.join(this.dataDir, 'config.json');
    }
    const safeKey = key.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.dataDir, 'kv', `${safeKey}.json`);
  }

  async get(
    key: string,
    options?: string | { type?: string }
  ): Promise<string | Record<string, unknown> | ArrayBuffer | ReadableStream | null> {
    const filePath = this.resolveKeyPath(key);
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const isJson =
        options === 'json' ||
        (typeof options === 'object' && options !== null && options.type === 'json');
      if (isJson) {
        return JSON.parse(raw) as Record<string, unknown>;
      }
      return raw;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async getWithMetadata<Metadata = unknown>(
    key: string,
    options?: string | { type?: string }
  ): Promise<{ value: unknown; metadata: Metadata | null }> {
    const value = await this.get(key, options);
    return { value, metadata: null };
  }

  async getRevision(key: string): Promise<number> {
    const filePath = this.resolveKeyPath(key);
    try {
      const stat = await fs.stat(filePath);
      return stat.mtimeMs;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return 0;
      }
      throw err;
    }
  }

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream
  ): Promise<void> {
    let strValue: string;

    if (typeof value === 'string') {
      strValue = value;
    } else if (
      value instanceof Uint8Array ||
      (typeof Buffer !== 'undefined' && Buffer.isBuffer(value))
    ) {
      strValue = Buffer.from(value as Uint8Array).toString('utf-8');
    } else if (ArrayBuffer.isView(value)) {
      strValue = Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('utf-8');
    } else if (value instanceof ArrayBuffer) {
      strValue = Buffer.from(value).toString('utf-8');
    } else if (value && typeof (value as ReadableStream).getReader === 'function') {
      const reader = (value as ReadableStream<Uint8Array>).getReader();
      const chunks: Uint8Array[] = [];
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        if (chunk) chunks.push(chunk);
      }
      strValue = Buffer.concat(chunks).toString('utf-8');
    } else {
      strValue = String(value);
    }

    if (key === 'runtime_config') {
      try {
        const parsed = JSON.parse(strValue) as unknown;
        strValue = JSON.stringify(parsed, null, 2);
      } catch {
        // Keep raw string if not JSON
      }
    }

    const filePath = this.resolveKeyPath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });

    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(tmpPath, strValue, 'utf-8');
    await fs.rename(tmpPath, filePath);
  }

  async delete(key: string): Promise<void> {
    const filePath = this.resolveKeyPath(key);
    try {
      await fs.unlink(filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
    keys: Array<{ name: string; metadata?: unknown }>;
    list_complete: boolean;
    cursor?: string;
  }> {
    const prefix = options?.prefix ?? '';
    const keys: Array<{ name: string }> = [];

    try {
      if (
        prefix === '' ||
        prefix.startsWith('runtime_config') ||
        'runtime_config'.startsWith(prefix)
      ) {
        try {
          await fs.stat(path.join(this.dataDir, 'config.json'));
          keys.push({ name: 'runtime_config' });
        } catch {
          // ignore
        }
      }

      const kvDir = path.join(this.dataDir, 'kv');
      const files = await fs.readdir(kvDir);
      for (const file of files) {
        if (file.endsWith('.json')) {
          const name = file.slice(0, -5);
          if (name.startsWith(prefix)) {
            keys.push({ name });
          }
        }
      }
    } catch {
      // directory might not exist yet
    }

    return {
      keys,
      list_complete: true,
    };
  }

  asKVNamespace(): KVNamespace {
    return this as unknown as KVNamespace;
  }
}
