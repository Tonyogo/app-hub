import fs from 'node:fs/promises';
import { createReadStream, type Dirent } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type {
  R2Bucket,
  R2Checksums,
  R2ListOptions,
  R2MultipartOptions,
  R2MultipartUpload,
  R2Object,
  R2ObjectBody,
  R2Objects,
  R2PutOptions,
} from '@cloudflare/workers-types';

export class LocalR2Bucket {
  private readonly rootDir: string;

  constructor(dataDir: string) {
    this.rootDir = path.resolve(dataDir);
  }

  private resolveSafePath(key: string): string | null {
    const normalized = path.normalize(key.replace(/^\/+/, ''));
    const resolved = path.resolve(this.rootDir, normalized);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      return null;
    }
    return resolved;
  }

  private createR2Object(key: string, size: number, mtime: Date): R2Object {
    return {
      key,
      version: '1',
      size,
      etag: 'local',
      httpEtag: '"local"',
      checksums: {} as unknown as R2Checksums,
      uploaded: mtime,
      storageClass: 'Standard',
      writeHttpMetadata(_headers: Headers): void {},
    } as unknown as R2Object;
  }

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream | Blob | null,
    _options?: R2PutOptions
  ): Promise<R2Object | null> {
    const filePath = this.resolveSafePath(key);
    if (!filePath) {
      return null;
    }

    await fs.mkdir(path.dirname(filePath), { recursive: true });

    let buf: Buffer;
    if (typeof value === 'string') {
      buf = Buffer.from(value, 'utf-8');
    } else if (
      value instanceof Uint8Array ||
      (typeof Buffer !== 'undefined' && Buffer.isBuffer(value))
    ) {
      buf = Buffer.from(value as Uint8Array);
    } else if (ArrayBuffer.isView(value)) {
      buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    } else if (value instanceof ArrayBuffer) {
      buf = Buffer.from(value);
    } else if (value === null) {
      buf = Buffer.alloc(0);
    } else if (value && typeof (value as Blob).arrayBuffer === 'function') {
      const arr = await (value as Blob).arrayBuffer();
      buf = Buffer.from(arr);
    } else if (value && typeof (value as ReadableStream<Uint8Array>).getReader === 'function') {
      const reader = (value as ReadableStream<Uint8Array>).getReader();
      const chunks: Uint8Array[] = [];
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        if (chunk) chunks.push(chunk);
      }
      buf = Buffer.concat(chunks);
    } else {
      buf = Buffer.from(String(value), 'utf-8');
    }

    await fs.writeFile(filePath, buf);
    const stat = await fs.stat(filePath);
    return this.createR2Object(key, stat.size, stat.mtime);
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const filePath = this.resolveSafePath(key);
    if (!filePath) {
      return null;
    }

    let stat;
    try {
      stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        return null;
      }
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }

    const baseObj = this.createR2Object(key, stat.size, stat.mtime);
    let bodyUsed = false;

    return {
      ...baseObj,
      get body(): ReadableStream {
        bodyUsed = true;
        const nodeStream = createReadStream(filePath);
        return Readable.toWeb(nodeStream) as unknown as ReadableStream;
      },
      get bodyUsed(): boolean {
        return bodyUsed;
      },
      async text(): Promise<string> {
        return fs.readFile(filePath, 'utf-8');
      },
      async json<T>(): Promise<T> {
        const raw = await fs.readFile(filePath, 'utf-8');
        return JSON.parse(raw) as T;
      },
      async arrayBuffer(): Promise<ArrayBuffer> {
        const data = await fs.readFile(filePath);
        return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      },
      async bytes(): Promise<Uint8Array> {
        const data = await fs.readFile(filePath);
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      },
      async blob(): Promise<Blob> {
        const data = await fs.readFile(filePath);
        return new Blob([data]);
      },
    } as unknown as R2ObjectBody;
  }

  async head(key: string): Promise<R2Object | null> {
    const filePath = this.resolveSafePath(key);
    if (!filePath) {
      return null;
    }

    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        return null;
      }
      return this.createR2Object(key, stat.size, stat.mtime);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  private async collectAllFiles(dir: string): Promise<string[]> {
    const results: string[] = [];
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const subFiles = await this.collectAllFiles(fullPath);
          results.push(...subFiles);
        } else if (entry.isFile()) {
          results.push(fullPath);
        }
      }
    } catch {
      // directory might not exist yet
    }
    return results;
  }

  async list(options?: R2ListOptions): Promise<R2Objects> {
    const prefix = (options?.prefix ?? '').replace(/^\/+/, '');
    const delimiter = options?.delimiter;
    const limit = options?.limit ?? 1000;
    const cursor = options?.cursor;

    // Optimized shallow listing when delimiter is '/' and prefix is a directory or empty
    if (delimiter === '/' && (prefix === '' || prefix.endsWith('/'))) {
      const dirPath = prefix === '' ? this.rootDir : this.resolveSafePath(prefix);
      if (!dirPath) {
        return { objects: [], delimitedPrefixes: [], truncated: false };
      }
      let entries: Dirent[];
      try {
        entries = await fs.readdir(dirPath, { withFileTypes: true });
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return { objects: [], delimitedPrefixes: [], truncated: false };
        }
        throw err;
      }

      const delimitedPrefixes: string[] = [];
      const matchingKeys: string[] = [];
      for (const entry of entries) {
        if (entry.isDirectory()) {
          delimitedPrefixes.push(`${prefix}${entry.name}/`);
        } else if (entry.isFile()) {
          matchingKeys.push(`${prefix}${entry.name}`);
        }
      }

      delimitedPrefixes.sort();
      matchingKeys.sort();

      const startIndex = cursor ? parseInt(cursor, 10) : 0;
      const pagedKeys = matchingKeys.slice(startIndex, startIndex + limit);
      const truncated = startIndex + limit < matchingKeys.length;
      const nextCursor = truncated ? String(startIndex + limit) : undefined;

      const objects: R2Object[] = [];
      for (const key of pagedKeys) {
        const fullPath = path.resolve(this.rootDir, key);
        try {
          const stat = await fs.stat(fullPath);
          objects.push(this.createR2Object(key, stat.size, stat.mtime));
        } catch {
          // file could have been removed concurrently
        }
      }

      if (truncated) {
        return {
          objects,
          delimitedPrefixes,
          truncated: true,
          cursor: nextCursor!,
        };
      } else {
        return {
          objects,
          delimitedPrefixes,
          truncated: false,
        };
      }
    }

    let startDir = this.rootDir;
    if (prefix) {
      const prefixDir = prefix.endsWith('/') ? prefix : path.dirname(prefix);
      if (prefixDir && prefixDir !== '.') {
        const resolved = this.resolveSafePath(prefixDir);
        if (resolved) {
          startDir = resolved;
        }
      }
    }

    const allFiles = await this.collectAllFiles(startDir);
    const delimitedSet = new Set<string>();
    const matchingKeys: string[] = [];

    for (const fullPath of allFiles) {
      const relKey = path.relative(this.rootDir, fullPath).split(path.sep).join('/');
      if (!relKey.startsWith(prefix)) {
        continue;
      }

      if (delimiter) {
        const rest = relKey.slice(prefix.length);
        const delimIdx = rest.indexOf(delimiter);
        if (delimIdx !== -1) {
          const prefixGroup = prefix + rest.slice(0, delimIdx + delimiter.length);
          delimitedSet.add(prefixGroup);
        } else {
          matchingKeys.push(relKey);
        }
      } else {
        matchingKeys.push(relKey);
      }
    }

    matchingKeys.sort();
    const startIndex = cursor ? parseInt(cursor, 10) : 0;
    const pagedKeys = matchingKeys.slice(startIndex, startIndex + limit);
    const truncated = startIndex + limit < matchingKeys.length;
    const nextCursor = truncated ? String(startIndex + limit) : undefined;

    const objects: R2Object[] = [];
    for (const key of pagedKeys) {
      const fullPath = path.resolve(this.rootDir, key);
      try {
        const stat = await fs.stat(fullPath);
        objects.push(this.createR2Object(key, stat.size, stat.mtime));
      } catch {
        // file could have been removed concurrently
      }
    }

    const delimitedPrefixes = Array.from(delimitedSet);
    delimitedPrefixes.sort();

    if (truncated) {
      return {
        objects,
        delimitedPrefixes,
        truncated: true,
        cursor: nextCursor!,
      };
    } else {
      return {
        objects,
        delimitedPrefixes,
        truncated: false,
      };
    }
  }

  private async pruneEmptyParents(dir: string): Promise<void> {
    const logsRoot = path.join(this.rootDir, 'logs');
    let currentDir = path.resolve(dir);

    while (
      currentDir !== this.rootDir &&
      currentDir !== logsRoot &&
      currentDir.startsWith(this.rootDir + path.sep)
    ) {
      try {
        const entries = await fs.readdir(currentDir);
        if (entries.length === 0) {
          await fs.rmdir(currentDir);
          currentDir = path.dirname(currentDir);
        } else {
          break;
        }
      } catch {
        break;
      }
    }
  }

  async delete(keys: string | string[]): Promise<void> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    for (const key of keyList) {
      const filePath = this.resolveSafePath(key);
      if (!filePath) {
        continue;
      }

      try {
        await fs.unlink(filePath);
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw err;
        }
      }

      await this.pruneEmptyParents(path.dirname(filePath));
    }
  }

  async deletePrefixDirectory(prefix: string): Promise<number> {
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
    if (!cleanPrefix) {
      return 0;
    }
    const targetDir = this.resolveSafePath(cleanPrefix);
    if (!targetDir) {
      return 0;
    }
    try {
      await fs.rm(targetDir, { recursive: true, force: true });
      await this.pruneEmptyParents(path.dirname(targetDir));
      return 1;
    } catch {
      return 0;
    }
  }

  async deleteLogsBeforeDate(cutoffDate: string): Promise<number> {
    const logsDir = path.join(this.rootDir, 'logs');
    let entries: Dirent[];
    try {
      entries = await fs.readdir(logsDir, { withFileTypes: true });
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return 0;
      }
      throw err;
    }

    let removedCount = 0;
    for (const entry of entries) {
      if (
        entry.isDirectory() &&
        /^\d{4}-\d{2}-\d{2}$/.test(entry.name) &&
        entry.name < cutoffDate
      ) {
        await fs.rm(path.join(logsDir, entry.name), { recursive: true, force: true });
        removedCount++;
      }
    }

    return removedCount;
  }

  createMultipartUpload(_key: string, _options?: R2MultipartOptions): Promise<R2MultipartUpload> {
    throw new Error('Multipart uploads are not supported in LocalR2Bucket');
  }

  resumeMultipartUpload(_key: string, _uploadId: string): R2MultipartUpload {
    throw new Error('Multipart uploads are not supported in LocalR2Bucket');
  }

  asR2Bucket(): R2Bucket {
    return this as unknown as R2Bucket;
  }
}
