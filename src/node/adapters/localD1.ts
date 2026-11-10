import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  D1Database,
  D1DatabaseSession,
  D1ExecResult,
  D1Meta,
  D1PreparedStatement,
  D1Result,
  D1SessionBookmark,
  D1SessionConstraint,
} from '@cloudflare/workers-types';

export type SqliteBindParam = string | number | bigint | Buffer | Uint8Array | null;

export function normalizeBindParam(val: unknown): SqliteBindParam {
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val === 'boolean') {
    return val ? 1 : 0;
  }
  if (typeof val === 'number' || typeof val === 'string' || typeof val === 'bigint') {
    return val;
  }
  if ((typeof Buffer !== 'undefined' && Buffer.isBuffer(val)) || val instanceof Uint8Array) {
    return val;
  }
  return JSON.stringify(val);
}

function createD1Meta(
  changes: number = 0,
  lastRowId: number = 0
): D1Meta & Record<string, unknown> {
  return {
    duration: 0,
    changes,
    last_row_id: lastRowId,
    served_by: 'local-sqlite',
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    changed_db: changes > 0,
  };
}

export class LocalD1PreparedStatement implements D1PreparedStatement {
  private readonly db: Database.Database;
  private readonly sql: string;
  private readonly params: SqliteBindParam[];

  constructor(db: Database.Database, sql: string, params: SqliteBindParam[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): LocalD1PreparedStatement {
    const normalized = values.map((val) => normalizeBindParam(val));
    return new LocalD1PreparedStatement(this.db, this.sql, normalized);
  }

  executeSync<T = Record<string, unknown>>(): D1Result<T> {
    const stmt = this.db.prepare(this.sql);
    if (stmt.reader) {
      const results = stmt.all(...this.params) as T[];
      return {
        success: true,
        results,
        meta: createD1Meta(0, 0),
      };
    } else {
      const info = stmt.run(...this.params);
      return {
        success: true,
        results: [] as T[],
        meta: createD1Meta(info.changes, Number(info.lastInsertRowid)),
      };
    }
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.executeSync<T>();
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const results = (stmt.reader ? stmt.all(...this.params) : []) as T[];
    return {
      success: true,
      results,
      meta: createD1Meta(0, 0),
    };
  }

  first<T = unknown>(colName: string): Promise<T | null>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    if (typeof colName === 'string') {
      const val = row[colName];
      return (val ?? null) as T;
    }
    return row as unknown as T;
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<unknown> {
    const stmt = this.db.prepare(this.sql).raw(true);
    const rows = stmt.all(...this.params) as T[];
    if (options?.columnNames) {
      const columns = stmt.columns().map((c) => c.name);
      return [columns, ...rows];
    }
    return rows;
  }
}

export class LocalD1Database implements D1Database {
  private readonly db: Database.Database;

  constructor(sqlitePath: string) {
    const dir = path.dirname(sqlitePath);
    fs.mkdirSync(dir, { recursive: true });
    this.db = new Database(sqlitePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
  }

  prepare(query: string): D1PreparedStatement {
    return new LocalD1PreparedStatement(this.db, query);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const runBatch = this.db.transaction(() => {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        if (stmt instanceof LocalD1PreparedStatement) {
          results.push(stmt.executeSync<T>());
        } else {
          throw new Error('Unsupported statement type in LocalD1Database.batch');
        }
      }
      return results;
    });

    return runBatch();
  }

  async exec(query: string): Promise<D1ExecResult> {
    this.db.exec(query);
    return {
      count: 0,
      duration: 0,
    };
  }

  withSession(_constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint): D1DatabaseSession {
    return this as unknown as D1DatabaseSession;
  }

  async dump(): Promise<ArrayBuffer> {
    throw new Error('dump() is not supported in local SQLite adapter');
  }

  close(): void {
    if (this.db.open) {
      this.db.close();
    }
  }

  asD1Database(): D1Database {
    return this;
  }
}
