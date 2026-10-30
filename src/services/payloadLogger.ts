import {
  Env,
  LogDetailRecord,
  LogItem,
  LogProtocol,
  LogTreeStructure,
  ModelNodeMetrics,
  R2TransactionPayload,
  SaveTransactionParams,
  StatsResult,
  TimeSeriesPoint,
} from '../types';
import { sanitizeData } from '../utils/requestHelper';

export async function parseSseStreamToEvents(
  stream: ReadableStream<Uint8Array>,
  maxEvents: number = 2000
): Promise<any[]> {
  const events: any[] = [];
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (line.startsWith('data:')) {
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(dataStr);
            if (events.length < maxEvents) {
              events.push(parsed);
            }
          } catch {
            // Non-JSON SSE data chunk ignored
          }
        }
      }
    }

    // Flush remaining buffer
    buffer += decoder.decode();
    if (buffer.trim()) {
      const remainingLines = buffer.split('\n');
      for (const rawLine of remainingLines) {
        const line = rawLine.trim();
        if (line.startsWith('data:')) {
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(dataStr);
            if (events.length < maxEvents) {
              events.push(parsed);
            }
          } catch {
            // Non-JSON chunk ignored
          }
        }
      }
    }
  } catch {
    // Stream read error or client abort
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignored
    }
  }

  return events;
}

export class PayloadLogger {
  private static d1Initialized = new WeakSet<D1Database>();
  private memoryStore: LogDetailRecord[] = [];
  private lastCleanupDate: string | null = null;

  public resetMemoryStore(): void {
    this.memoryStore = [];
    this.lastCleanupDate = null;
  }

  private async ensureD1Schema(db: D1Database): Promise<void> {
    if (PayloadLogger.d1Initialized.has(db)) return;

    try {
      const tableInfo = await db.prepare('PRAGMA table_info(request_logs)').all<{ name: string }>();
      const columns = (tableInfo?.results || []).map((col) => col.name);
      if (columns.length > 0 && !columns.includes('r2_key')) {
        await db.prepare('DROP TABLE IF EXISTS request_logs').run();
      }
    } catch {
      // Table may not exist yet or mock doesn't support PRAGMA
    }

    const createTableSql =
      "CREATE TABLE IF NOT EXISTS request_logs (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, date TEXT NOT NULL, hour TEXT NOT NULL, filename TEXT NOT NULL, r2_key TEXT NOT NULL, protocol TEXT NOT NULL DEFAULT 'claude', req_path TEXT, method TEXT NOT NULL DEFAULT 'POST', status INTEGER NOT NULL, duration_ms INTEGER, original_model TEXT, target_model TEXT, is_stream INTEGER NOT NULL DEFAULT 0, client_key_masked TEXT, server_index INTEGER, server_name TEXT, req_size INTEGER DEFAULT 0, res_size INTEGER DEFAULT 0)";
    const createIdxDateHourSql =
      'CREATE INDEX IF NOT EXISTS idx_request_logs_date_hour_ts ON request_logs(date DESC, hour DESC, timestamp DESC)';
    const createIdxLookupSql =
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_request_logs_lookup ON request_logs(date, hour, filename)';

    if (typeof db.batch === 'function') {
      await db.batch([
        db.prepare(createTableSql),
        db.prepare(createIdxDateHourSql),
        db.prepare(createIdxLookupSql),
      ]);
    } else {
      await db.prepare(createTableSql).run();
      await db.prepare(createIdxDateHourSql).run();
      await db.prepare(createIdxLookupSql).run();
    }

    PayloadLogger.d1Initialized.add(db);
  }

  public async saveTransaction(env: Env | undefined, params: SaveTransactionParams): Promise<void> {
    try {
      const timeZone = params.timeZone || 'Asia/Shanghai';
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });

      const parts = formatter.formatToParts(new Date());
      const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
      const year = getPart('year');
      const month = getPart('month');
      const day = getPart('day');
      let hour = getPart('hour');
      if (hour === '24') hour = '00';
      const minStr = getPart('minute').padStart(2, '0');
      const secStr = getPart('second').padStart(2, '0');

      const dateStr = `${year}-${month}-${day}`;
      const hourStr = hour;
      const txId = params.transactionId || crypto.randomUUID();
      const filename = `${minStr}${secStr}_${txId}.json`;
      const r2Key = `logs/${dateStr}/${hourStr}/${filename}`;
      const path = `${dateStr}/${hourStr}/${filename}`;
      const timestamp = new Date().toISOString();
      const method = params.method || 'POST';

      const resolvedStatus =
        params.status !== undefined
          ? params.status
          : (params.response &&
                ((params.response as any).error || (params.response as any).type === 'error')) ||
              (params.claudeRes && (params.claudeRes.error || params.claudeRes.type === 'error'))
            ? 500
            : 200;

      const isStream =
        params.isStream !== undefined
          ? params.isStream
          : Boolean((params.clientRequest as any)?.stream || (params.clientReq as any)?.stream);

      const duration =
        params.durationMs !== undefined && params.durationMs !== null
          ? params.durationMs
          : params.duration !== undefined
            ? params.duration
            : null;

      const serverIndex =
        typeof params.serverIndex === 'number' && !isNaN(params.serverIndex)
          ? params.serverIndex
          : null;

      const serverName = params.serverName || null;

      const protocol: LogProtocol =
        params.protocol ||
        (params.reqPath?.startsWith('/v1beta') || params.reqPath?.startsWith('/v1/models')
          ? 'gemini'
          : 'claude');

      const originalModel =
        params.originalModel ||
        params.model ||
        (params.clientRequest as any)?.model ||
        (params.clientReq as any)?.model ||
        (params.upstreamRequest as any)?.model ||
        (params.gemReq as any)?.model ||
        (params.reqPath ? params.reqPath.match(/models\/([^:/?]+)/)?.[1] || null : null) ||
        null;

      const targetModel =
        params.targetModel ||
        (params.upstreamRequest as any)?.model ||
        (params.gemReq as any)?.model ||
        params.model ||
        originalModel;

      const account = params.account || null;

      const rawReqObj =
        params.clientRequest ?? params.clientReq ?? params.upstreamRequest ?? params.gemReq;
      let reqSize = 0;
      if (rawReqObj !== undefined && rawReqObj !== null) {
        try {
          const raw = typeof rawReqObj === 'string' ? rawReqObj : JSON.stringify(rawReqObj);
          reqSize = new TextEncoder().encode(raw).length;
        } catch {
          reqSize = 0;
        }
      }

      const rawResObj = params.response ?? params.claudeRes ?? params.gemRes;
      let resSize = 0;
      if (rawResObj !== undefined && rawResObj !== null) {
        try {
          const raw = typeof rawResObj === 'string' ? rawResObj : JSON.stringify(rawResObj);
          resSize = new TextEncoder().encode(raw).length;
        } catch {
          resSize = 0;
        }
      }

      const clientRequest = sanitizeData(params.clientRequest ?? params.clientReq) ?? null;
      const upstreamRequest = sanitizeData(params.upstreamRequest ?? params.gemReq) ?? null;
      const response = sanitizeData(params.response ?? params.claudeRes ?? params.gemRes) ?? null;

      const r2Payload: R2TransactionPayload = {
        id: txId,
        timestamp,
        date: dateStr,
        hour: hourStr,
        filename,
        r2Key,
        protocol,
        reqPath: params.reqPath || null,
        method,
        status: resolvedStatus,
        durationMs: duration,
        isStream,
        originalModel,
        targetModel,
        account,
        serverIndex,
        serverName,
        reqSize,
        resSize,
        clientRequest,
        upstreamRequest,
        response,
      };

      const memoryRecord: LogDetailRecord = {
        id: txId,
        date: dateStr,
        hour: hourStr,
        filename,
        path,
        reqPath: params.reqPath || null,
        method,
        timestamp,
        status: resolvedStatus,
        isStream,
        is_stream: isStream,
        duration,
        durationMs: duration,
        model: targetModel || originalModel,
        originalModel,
        targetModel,
        account,
        serverIndex,
        server_index: serverIndex,
        serverName,
        protocol,
        r2Key,
        reqSize,
        resSize,
        clientRequest,
        upstreamRequest,
        response,
        client_req: clientRequest,
        gem_req: upstreamRequest,
        gem_res: response,
        claude_res: response,
      };

      this.memoryStore.unshift(memoryRecord);
      if (this.memoryStore.length > 200) {
        this.memoryStore.length = 200;
      }

      const db = env?.DB ?? env?.LOGS_DB;
      const bucket = env?.STORAGE_BUCKET;

      const tasks: Promise<unknown>[] = [];

      if (bucket) {
        tasks.push(
          bucket.put(r2Key, JSON.stringify(r2Payload), {
            httpMetadata: { contentType: 'application/json' },
          })
        );
      }

      if (db) {
        tasks.push(
          (async () => {
            await this.ensureD1Schema(db);
            await db
              .prepare(
                `INSERT INTO request_logs (
                  id, timestamp, date, hour, filename, r2_key, protocol, req_path, method, status,
                  duration_ms, original_model, target_model, is_stream, client_key_masked, server_index,
                  server_name, req_size, res_size
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                txId,
                timestamp,
                dateStr,
                hourStr,
                filename,
                r2Key,
                protocol,
                params.reqPath || null,
                method,
                resolvedStatus,
                duration,
                originalModel,
                targetModel,
                isStream ? 1 : 0,
                account,
                serverIndex,
                serverName,
                reqSize,
                resSize
              )
              .run();
          })()
        );
      }

      if (tasks.length > 0) {
        await Promise.all(tasks);
      }

      if (params.retentionDays && params.retentionDays > 0) {
        if (this.lastCleanupDate !== dateStr) {
          this.lastCleanupDate = dateStr;
          this.cleanupExpiredLogs(env, params.retentionDays, timeZone).catch(() => {});
        }
      }
    } catch (err) {
      console.error('[PayloadLogger] saveTransaction failed:', err);
    }
  }

  public async listLogs(
    env: Env | undefined,
    page: number = 1,
    limit: number = 50,
    filterDate?: string,
    filterHour?: string
  ): Promise<{
    tree: LogTreeStructure;
    hourCount: number;
    total: number;
    page: number;
    limit: number;
    logs: LogItem[];
  }> {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const safePage = Math.max(1, page);
    const db = env?.DB ?? env?.LOGS_DB;

    if (db) {
      await this.ensureD1Schema(db);

      // 1. Build tree structure
      const treeRes = await db
        .prepare(
          `SELECT date, hour, COUNT(*) as count FROM request_logs GROUP BY date, hour ORDER BY date DESC, hour DESC`
        )
        .all<{ date: string; hour: string; count: number }>();

      const tree: LogTreeStructure = {};
      const datesList: string[] = [];
      for (const row of treeRes.results || []) {
        if (!tree[row.date]) {
          tree[row.date] = {};
          datesList.push(row.date);
        }
        tree[row.date][row.hour] = row.count;
      }

      // Determine targetDate and targetHour
      let targetDate = filterDate;
      let targetHour = filterHour;

      if (!targetDate && datesList.length > 0) {
        targetDate = datesList[0];
      }

      if (targetDate && (!targetHour || targetHour === '')) {
        const hours = Object.keys(tree[targetDate] || {}).sort(
          (a, b) => parseInt(b, 10) - parseInt(a, 10)
        );
        if (hours.length > 0) {
          targetHour = hours[0];
        }
      }

      if (!targetDate) {
        return {
          tree,
          hourCount: 0,
          total: 0,
          page: safePage,
          limit: safeLimit,
          logs: [],
        };
      }

      const isAllHours = targetHour === 'all' || !targetHour;

      // 2. Count matching rows
      let total = 0;
      let hourCount = 0;
      if (isAllHours) {
        const countRes = await db
          .prepare(`SELECT COUNT(*) as total FROM request_logs WHERE date = ?`)
          .bind(targetDate)
          .first<{ total: number }>();
        total = countRes?.total || 0;
        hourCount = total;
      } else {
        const countRes = await db
          .prepare(`SELECT COUNT(*) as total FROM request_logs WHERE date = ? AND hour = ?`)
          .bind(targetDate, targetHour)
          .first<{ total: number }>();
        total = countRes?.total || 0;
        hourCount = total;
      }

      // 3. Paginated query with selective column projection
      const offset = (safePage - 1) * safeLimit;
      const query = isAllHours
        ? `SELECT id, timestamp, date, hour, filename, r2_key as r2Key, protocol, req_path as reqPath, method, status, duration_ms as durationMs, original_model as originalModel, target_model as targetModel, is_stream as isStream, client_key_masked as account, server_index as serverIndex, server_name as serverName, req_size as reqSize, res_size as resSize FROM request_logs WHERE date = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?`
        : `SELECT id, timestamp, date, hour, filename, r2_key as r2Key, protocol, req_path as reqPath, method, status, duration_ms as durationMs, original_model as originalModel, target_model as targetModel, is_stream as isStream, client_key_masked as account, server_index as serverIndex, server_name as serverName, req_size as reqSize, res_size as resSize FROM request_logs WHERE date = ? AND hour = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?`;

      const stmt = isAllHours
        ? db.prepare(query).bind(targetDate, safeLimit, offset)
        : db.prepare(query).bind(targetDate, targetHour, safeLimit, offset);

      const logsRes = await stmt.all<any>();
      const logs: LogItem[] = (logsRes.results || []).map((row) => ({
        id: row.id,
        date: row.date,
        hour: row.hour,
        filename: row.filename,
        path: `${row.date}/${row.hour}/${row.filename}`,
        reqPath: row.reqPath,
        method: row.method || 'POST',
        timestamp: row.timestamp,
        status: row.status,
        isStream: Boolean(row.isStream),
        duration: row.durationMs ?? row.duration ?? null,
        durationMs: row.durationMs ?? row.duration ?? null,
        model: row.targetModel || row.originalModel || row.model || null,
        originalModel: row.originalModel || null,
        targetModel: row.targetModel || null,
        account: row.account,
        serverIndex: row.serverIndex,
        serverName: row.serverName || null,
        protocol: row.protocol || 'claude',
        r2Key: row.r2Key || `logs/${row.date}/${row.hour}/${row.filename}`,
        reqSize: row.reqSize || 0,
        resSize: row.resSize || 0,
      }));

      return {
        tree,
        hourCount,
        total,
        page: safePage,
        limit: safeLimit,
        logs,
      };
    }

    // In-memory fallback
    const tree: LogTreeStructure = {};
    const datesList: string[] = [];

    for (const record of this.memoryStore) {
      if (!tree[record.date]) {
        tree[record.date] = {};
        datesList.push(record.date);
      }
      tree[record.date][record.hour] = (tree[record.date][record.hour] || 0) + 1;
    }

    let targetDate = filterDate;
    let targetHour = filterHour;

    if (!targetDate && datesList.length > 0) {
      targetDate = datesList[0];
    }

    if (targetDate && (!targetHour || targetHour === '')) {
      const hours = Object.keys(tree[targetDate] || {}).sort(
        (a, b) => parseInt(b, 10) - parseInt(a, 10)
      );
      if (hours.length > 0) {
        targetHour = hours[0];
      }
    }

    if (!targetDate) {
      return {
        tree,
        hourCount: 0,
        total: 0,
        page: safePage,
        limit: safeLimit,
        logs: [],
      };
    }

    const isAllHours = targetHour === 'all' || !targetHour;
    const filtered = this.memoryStore.filter((r) => {
      if (r.date !== targetDate) return false;
      if (!isAllHours && r.hour !== targetHour) return false;
      return true;
    });

    const total = filtered.length;
    const hourCount = isAllHours ? total : tree[targetDate]?.[targetHour!] || 0;

    const offset = (safePage - 1) * safeLimit;
    const pagedRecords = filtered.slice(offset, offset + safeLimit);

    const logs: LogItem[] = pagedRecords.map((r) => ({
      id: r.id,
      date: r.date,
      hour: r.hour,
      filename: r.filename,
      path: r.path,
      reqPath: r.reqPath,
      method: r.method,
      timestamp: r.timestamp,
      status: r.status,
      isStream: r.isStream,
      duration: r.durationMs ?? r.duration ?? null,
      durationMs: r.durationMs ?? r.duration ?? null,
      model: r.targetModel || r.originalModel || r.model || null,
      originalModel: r.originalModel || null,
      targetModel: r.targetModel || null,
      account: r.account,
      serverIndex: r.serverIndex,
      serverName: r.serverName || null,
      protocol: r.protocol,
      r2Key: r.r2Key,
      reqSize: r.reqSize,
      resSize: r.resSize,
    }));

    return {
      tree,
      hourCount,
      total,
      page: safePage,
      limit: safeLimit,
      logs,
    };
  }

  public async getLogDetail(
    env: Env | undefined,
    date: string,
    hour: string,
    filename: string
  ): Promise<LogDetailRecord | null> {
    const db = env?.DB ?? env?.LOGS_DB;
    const bucket = env?.STORAGE_BUCKET;
    const r2Key = `logs/${date}/${hour}/${filename}`;

    // 1. Try reading full payload from R2
    if (bucket) {
      try {
        const obj = await bucket.get(r2Key);
        if (obj) {
          const text = await obj.text();
          const parsed = JSON.parse(text) as R2TransactionPayload;
          const isStream = Boolean(parsed.isStream);
          return {
            id: parsed.id,
            date: parsed.date,
            hour: parsed.hour,
            filename: parsed.filename,
            path: `${parsed.date}/${parsed.hour}/${parsed.filename}`,
            reqPath: parsed.reqPath,
            method: parsed.method || 'POST',
            timestamp: parsed.timestamp,
            status: parsed.status,
            isStream,
            is_stream: isStream,
            duration: parsed.durationMs,
            durationMs: parsed.durationMs,
            model: parsed.targetModel || parsed.originalModel,
            originalModel: parsed.originalModel,
            targetModel: parsed.targetModel,
            account: parsed.account,
            serverIndex: parsed.serverIndex,
            server_index: parsed.serverIndex,
            serverName: parsed.serverName,
            protocol: parsed.protocol,
            r2Key: parsed.r2Key,
            reqSize: parsed.reqSize || 0,
            resSize: parsed.resSize || 0,
            clientRequest: parsed.clientRequest,
            upstreamRequest: parsed.upstreamRequest,
            response: parsed.response,
            client_req: parsed.clientRequest,
            gem_req: parsed.upstreamRequest,
            gem_res: parsed.response,
            claude_res: parsed.response,
          };
        }
      } catch (err) {
        console.error('[PayloadLogger] error fetching detail from R2:', err);
      }
    }

    // 2. If R2 object wasn't found or bucket unbound, check D1 index
    if (db) {
      await this.ensureD1Schema(db);
      const row = await db
        .prepare(`SELECT * FROM request_logs WHERE date = ? AND hour = ? AND filename = ? LIMIT 1`)
        .bind(date, hour, filename)
        .first<any>();

      if (!row) {
        const mem = this.memoryStore.find(
          (r) => r.date === date && r.hour === hour && r.filename === filename
        );
        if (!mem) return null;
        return structuredClone ? structuredClone(mem) : JSON.parse(JSON.stringify(mem));
      }

      const mem = this.memoryStore.find(
        (r) => r.date === date && r.hour === hour && r.filename === filename
      );

      const parseJsonSafe = (raw: any) => {
        if (!raw) return null;
        if (typeof raw === 'object') return raw;
        try {
          return JSON.parse(raw);
        } catch {
          return raw;
        }
      };

      const isStream = Boolean(row.is_stream);
      const clientReq = mem?.clientRequest ?? mem?.client_req ?? parseJsonSafe(row.client_req);
      const upstreamReq = mem?.upstreamRequest ?? mem?.gem_req ?? parseJsonSafe(row.gem_req);
      const responsePayload =
        mem?.response ??
        mem?.claude_res ??
        mem?.gem_res ??
        parseJsonSafe(row.claude_res ?? row.gem_res);

      return {
        id: row.id,
        date: row.date,
        hour: row.hour,
        filename: row.filename,
        path: row.path || `${row.date}/${row.hour}/${row.filename}`,
        reqPath: row.req_path,
        method: row.method || 'POST',
        timestamp: row.timestamp,
        status: row.status,
        isStream,
        is_stream: isStream,
        duration: row.duration_ms ?? row.duration ?? null,
        durationMs: row.duration_ms ?? row.duration ?? null,
        model: row.target_model || row.original_model || row.model || null,
        originalModel: row.original_model || null,
        targetModel: row.target_model || null,
        account: row.client_key_masked ?? row.account ?? null,
        serverIndex: row.server_index ?? null,
        server_index: row.server_index ?? null,
        serverName: row.server_name ?? null,
        protocol: row.protocol || 'claude',
        r2Key: row.r2_key || r2Key,
        reqSize: row.req_size || 0,
        resSize: row.res_size || 0,
        clientRequest: clientReq,
        upstreamRequest: upstreamReq,
        response: responsePayload,
        client_req: clientReq,
        gem_req: upstreamReq,
        gem_res: responsePayload,
        claude_res: responsePayload,
      };
    }

    // 3. Fallback to memoryStore when both DB and STORAGE_BUCKET are unbound
    const found = this.memoryStore.find(
      (r) => r.date === date && r.hour === hour && r.filename === filename
    );

    if (!found) return null;
    return structuredClone ? structuredClone(found) : JSON.parse(JSON.stringify(found));
  }

  private async deleteR2Objects(
    bucket: R2Bucket,
    prefix: string,
    filterFn?: (key: string) => boolean
  ): Promise<number> {
    let deletedCount = 0;
    let truncated = true;
    let cursor: string | undefined = undefined;

    while (truncated) {
      const listRes: R2Objects = await bucket.list({ prefix, cursor, limit: 500 });
      const keysToDelete: string[] = [];

      for (const obj of listRes.objects) {
        if (!filterFn || filterFn(obj.key)) {
          keysToDelete.push(obj.key);
        }
      }

      if (keysToDelete.length > 0) {
        await bucket.delete(keysToDelete);
        deletedCount += keysToDelete.length;
      }

      truncated = listRes.truncated;
      cursor = listRes.truncated ? listRes.cursor : undefined;
    }

    return deletedCount;
  }

  public async clearLogs(env: Env | undefined, date?: string): Promise<{ deleted: number }> {
    const db = env?.DB ?? env?.LOGS_DB;
    const bucket = env?.STORAGE_BUCKET;

    let deleted = 0;
    if (db) {
      await this.ensureD1Schema(db);
      if (date) {
        const res = await db.prepare(`DELETE FROM request_logs WHERE date = ?`).bind(date).run();
        deleted = res.meta?.changes ?? 0;
      } else {
        const res = await db.prepare(`DELETE FROM request_logs`).run();
        deleted = res.meta?.changes ?? 0;
      }
    } else {
      if (date) {
        const before = this.memoryStore.length;
        this.memoryStore = this.memoryStore.filter((r) => r.date !== date);
        deleted = before - this.memoryStore.length;
      } else {
        deleted = this.memoryStore.length;
        this.memoryStore = [];
      }
    }

    if (bucket) {
      const prefix = date ? `logs/${date}/` : 'logs/';
      await this.deleteR2Objects(bucket, prefix);
    }

    return { deleted };
  }

  public async cleanupExpiredLogs(
    env: Env | undefined,
    retentionDays: number,
    timeZone: string = 'Asia/Shanghai'
  ): Promise<number> {
    if (!retentionDays || retentionDays <= 0) return 0;

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const parts = formatter.formatToParts(cutoffDate);
    const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const cutoffStr = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;

    const db = env?.DB ?? env?.LOGS_DB;
    const bucket = env?.STORAGE_BUCKET;

    let deletedCount = 0;

    if (db) {
      await this.ensureD1Schema(db);
      const res = await db.prepare(`DELETE FROM request_logs WHERE date < ?`).bind(cutoffStr).run();
      deletedCount = res.meta?.changes ?? 0;
    } else {
      const before = this.memoryStore.length;
      this.memoryStore = this.memoryStore.filter((r) => r.date >= cutoffStr);
      deletedCount = before - this.memoryStore.length;
    }

    if (bucket) {
      await this.deleteR2Objects(bucket, 'logs/', (key) => {
        const segments = key.split('/');
        if (segments.length >= 3) {
          return segments[1] < cutoffStr;
        }
        return false;
      });
    }

    return deletedCount;
  }

  private getHourKey(dateObj: Date = new Date(), timeZone: string = 'Asia/Shanghai'): string {
    try {
      const formatter = new Intl.DateTimeFormat('sv-SE', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
      });
      const parts = formatter.formatToParts(dateObj);
      const year = parts.find((p) => p.type === 'year')?.value || String(dateObj.getFullYear());
      const month =
        parts.find((p) => p.type === 'month')?.value ||
        String(dateObj.getMonth() + 1).padStart(2, '0');
      const day =
        parts.find((p) => p.type === 'day')?.value || String(dateObj.getDate()).padStart(2, '0');
      let hour =
        parts.find((p) => p.type === 'hour')?.value || String(dateObj.getHours()).padStart(2, '0');
      if (hour === '24') hour = '00';
      return `${year}-${month}-${day} ${hour}:00`;
    } catch {
      const year = dateObj.getFullYear();
      const month = String(dateObj.getMonth() + 1).padStart(2, '0');
      const date = String(dateObj.getDate()).padStart(2, '0');
      let hours = String(dateObj.getHours()).padStart(2, '0');
      if (hours === '24') hours = '00';
      return `${year}-${month}-${date} ${hours}:00`;
    }
  }

  public async getStats(
    env: Env | undefined,
    rangeParam: number | 'today' = 'today',
    timeZone: string = 'Asia/Shanghai'
  ): Promise<StatsResult> {
    const now = new Date();
    const trailingHours: string[] = [];

    if (rangeParam === 'today') {
      try {
        const formatter = new Intl.DateTimeFormat('en-US', {
          timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          hourCycle: 'h23',
        });
        const parts = formatter.formatToParts(now);
        const getPart = (t: string) => parts.find((p) => p.type === t)?.value || '00';
        let currentHour = parseInt(getPart('hour'), 10);
        if (currentHour === 24) currentHour = 0;

        let hoursCount = 0;
        if (currentHour >= 15) {
          hoursCount = currentHour - 15 + 1;
        } else {
          hoursCount = currentHour + 24 - 15 + 1;
        }

        for (let i = hoursCount - 1; i >= 0; i--) {
          const d = new Date(now.getTime() - i * 3600 * 1000);
          trailingHours.push(this.getHourKey(d, timeZone));
        }
      } catch {
        const currentHour = now.getHours();
        let hoursCount = currentHour >= 15 ? currentHour - 15 + 1 : currentHour + 24 - 15 + 1;
        for (let i = hoursCount - 1; i >= 0; i--) {
          const d = new Date(now.getTime() - i * 3600 * 1000);
          trailingHours.push(this.getHourKey(d, timeZone));
        }
      }
    } else {
      const rangeHours = typeof rangeParam === 'number' ? rangeParam : 24;
      for (let i = rangeHours - 1; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 3600 * 1000);
        trailingHours.push(this.getHourKey(d, timeZone));
      }
    }

    interface BucketAccumulator {
      total: number;
      success: number;
      error: number;
      totalDuration: number;
      durationCount: number;
      models: Record<string, number>;
      modelDurations: Record<string, { totalDuration: number; durationCount: number }>;
      modelNodes: Record<string, Record<string, ModelNodeMetrics>>;
    }

    const bucketMap = new Map<string, BucketAccumulator>();
    for (const time of trailingHours) {
      bucketMap.set(time, {
        total: 0,
        success: 0,
        error: 0,
        totalDuration: 0,
        durationCount: 0,
        models: {},
        modelDurations: {},
        modelNodes: {},
      });
    }

    const earliestDate = trailingHours.length > 0 ? trailingHours[0].slice(0, 10) : '1970-01-01';

    let records: Array<{
      timestamp: string;
      date: string;
      hour: string;
      status: number;
      duration: number | null;
      model: string | null;
      server_index: number | null;
    }> = [];

    const db = env?.DB ?? env?.LOGS_DB;

    if (db) {
      await this.ensureD1Schema(db);
      const stmt = db
        .prepare(
          'SELECT timestamp, date, hour, status, duration_ms, original_model, target_model, server_index FROM request_logs WHERE date >= ?'
        )
        .bind(earliestDate);
      const res = await stmt.all<{
        timestamp: string;
        date: string;
        hour: string;
        status: number;
        duration_ms?: number | null;
        duration?: number | null;
        original_model?: string | null;
        target_model?: string | null;
        model?: string | null;
        server_index: number | null;
      }>();
      records = (res.results || []).map((r) => ({
        timestamp: r.timestamp,
        date: r.date,
        hour: r.hour,
        status: r.status,
        duration: r.duration_ms ?? r.duration ?? null,
        model: r.target_model || r.original_model || r.model || null,
        server_index: r.server_index,
      }));
    } else {
      records = this.memoryStore
        .filter((r) => r.date >= earliestDate)
        .map((r) => ({
          timestamp: r.timestamp,
          date: r.date,
          hour: r.hour,
          status: r.status,
          duration: r.duration,
          model: r.model,
          server_index: r.serverIndex ?? (r as any).server_index ?? null,
        }));
    }

    for (const rec of records) {
      const dateObj = rec.timestamp ? new Date(rec.timestamp) : new Date();
      const hourKey = this.getHourKey(dateObj, timeZone);
      const bucket = bucketMap.get(hourKey);
      if (!bucket) continue;

      const isError = rec.status >= 400;
      bucket.total++;
      if (isError) {
        bucket.error++;
      } else {
        bucket.success++;
        if (
          rec.duration !== undefined &&
          rec.duration !== null &&
          typeof rec.duration === 'number'
        ) {
          bucket.totalDuration += rec.duration;
          bucket.durationCount++;
        }
      }

      const modelName = rec.model || null;
      if (modelName) {
        if (!isError) {
          bucket.models[modelName] = (bucket.models[modelName] || 0) + 1;
          if (
            rec.duration !== undefined &&
            rec.duration !== null &&
            typeof rec.duration === 'number'
          ) {
            if (!bucket.modelDurations[modelName]) {
              bucket.modelDurations[modelName] = { totalDuration: 0, durationCount: 0 };
            }
            bucket.modelDurations[modelName].totalDuration += rec.duration;
            bucket.modelDurations[modelName].durationCount++;
          }
        }

        const baseModel = modelName.replace(/-high$/, '');
        if (!bucket.modelNodes[baseModel]) {
          bucket.modelNodes[baseModel] = {};
        }

        const nodeKey =
          rec.server_index !== undefined &&
          rec.server_index !== null &&
          typeof rec.server_index === 'number' &&
          !isNaN(rec.server_index)
            ? `node_${rec.server_index}`
            : 'legacy';

        if (!bucket.modelNodes[baseModel][nodeKey]) {
          bucket.modelNodes[baseModel][nodeKey] = {
            requests: 0,
            success: 0,
            error: 0,
            totalDuration: 0,
            durationCount: 0,
          };
        }

        const nodeMetric = bucket.modelNodes[baseModel][nodeKey];
        nodeMetric.requests++;
        if (isError) {
          nodeMetric.error++;
        } else {
          nodeMetric.success++;
          if (
            rec.duration !== undefined &&
            rec.duration !== null &&
            typeof rec.duration === 'number'
          ) {
            nodeMetric.totalDuration += rec.duration;
            nodeMetric.durationCount++;
          }
        }
      }
    }

    let rangeTotalLogs = 0;
    let rangeSuccessCount = 0;
    let rangeErrorCount = 0;
    let rangeTotalDurationMs = 0;
    let rangeDurationCount = 0;

    const timeSeries: TimeSeriesPoint[] = trailingHours.map((time) => {
      const bucket = bucketMap.get(time);
      if (bucket) {
        rangeTotalLogs += bucket.total;
        rangeSuccessCount += bucket.success;
        rangeErrorCount += bucket.error;
        rangeTotalDurationMs += bucket.totalDuration;
        rangeDurationCount += bucket.durationCount;

        const modelAvgDurations: Record<string, number> = {};
        for (const [mName, mDur] of Object.entries(bucket.modelDurations)) {
          if (mDur.durationCount > 0) {
            modelAvgDurations[mName] = Math.round(mDur.totalDuration / mDur.durationCount);
          }
        }

        return {
          time,
          total: bucket.total,
          success: bucket.success,
          error: bucket.error,
          avgDurationMs:
            bucket.durationCount > 0 ? Math.round(bucket.totalDuration / bucket.durationCount) : 0,
          models: bucket.models,
          modelDurations: modelAvgDurations,
          modelNodes: bucket.modelNodes,
        };
      } else {
        return {
          time,
          total: 0,
          success: 0,
          error: 0,
          avgDurationMs: 0,
          models: {},
          modelDurations: {},
          modelNodes: {},
        };
      }
    });

    return {
      totalLogs: rangeTotalLogs,
      sampleSize: rangeDurationCount,
      successCount: rangeSuccessCount,
      errorCount: rangeErrorCount,
      avgDurationMs:
        rangeDurationCount > 0 ? Math.round(rangeTotalDurationMs / rangeDurationCount) : 0,
      timeSeries,
    };
  }
}

export const payloadLogger = new PayloadLogger();
