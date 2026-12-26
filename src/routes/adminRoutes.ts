import { Hono } from 'hono';
import { Env, RuntimeConfig, UpstreamProbeNodeResult, UpstreamProbeSummary } from '../types';
import { configManager } from '../config/configManager';
import { upstreamManager } from '../services/upstreamManager';
import { payloadLogger } from '../services/payloadLogger';
import { todoService } from '../services/todoService';
import {
  BlockedFaviconTargetError,
  InvalidFaviconTargetError,
  resolveFaviconForUrl,
  validateFaviconTargetUrl,
} from '../services/faviconService';
import { getAdminSecretKey } from '../utils/requestHelper';

const adminRoutes = new Hono<{ Bindings: Env }>();

let isolateStartTime: number | null = null;

export function resetIsolateStartTime(): void {
  isolateStartTime = null;
}

export function calculateUptime(now: number = Date.now(), versionTimestamp?: string): number {
  if (versionTimestamp) {
    const deployedAt = Date.parse(versionTimestamp);
    if (!Number.isNaN(deployedAt) && deployedAt > 0) {
      return Math.max(1, Math.floor(Math.max(0, now - deployedAt) / 1000));
    }
  }
  if (isolateStartTime === null || isolateStartTime <= 0) {
    isolateStartTime = now;
  }
  return Math.max(1, Math.floor((now - isolateStartTime) / 1000));
}

let probeCache: { timestamp: number; data: UpstreamProbeSummary } | null = null;
const PROBE_CACHE_TTL_MS = 5000;

// Authentication middleware
adminRoutes.use('*', async (c, next) => {
  const adminSecret = getAdminSecretKey(c.env);
  const xAdminKey = c.req.header('x-admin-key');
  let bearerToken: string | undefined;
  const authHeader = c.req.header('authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) bearerToken = match[1];
  }
  const queryKey = new URL(c.req.url).searchParams.get('admin_key');

  const effectiveKey = (xAdminKey || bearerToken || queryKey || '').trim();
  if (effectiveKey !== adminSecret) {
    return c.json({ error: 'Unauthorized: invalid admin key' }, 401);
  }
  await next();
});

adminRoutes.get('/status', async (c) => {
  const config = await configManager.getConfig(c.env);
  const nodes = upstreamManager.getUpstreamServerStatusList(config.upstreamServers);
  const versionTimestamp = c.env?.CF_VERSION_METADATA?.timestamp;
  return c.json({
    status: 'ok',
    uptime: calculateUptime(Date.now(), versionTimestamp),
    versionId: c.env?.CF_VERSION_METADATA?.id,
    deployedAt: versionTimestamp,
    effortLevel: config.effortLevel,
    nodes,
    upstreamStatus: nodes,
    modelMappings: config.modelMappings,
    config,
  });
});

adminRoutes.get('/favicon', async (c) => {
  const rawUrl = c.req.query('url') || '';
  const validation = validateFaviconTargetUrl(rawUrl);
  if (!validation.ok) {
    return c.json({ error: validation.error }, 400);
  }

  try {
    const result = await resolveFaviconForUrl(validation.url.toString());
    return c.json(result);
  } catch (err: unknown) {
    if (err instanceof BlockedFaviconTargetError || err instanceof InvalidFaviconTargetError) {
      return c.json({ error: err.message }, 400);
    }
    const message = err instanceof Error ? err.message : 'Failed to resolve favicon';
    return c.json({ error: message }, 502);
  }
});

adminRoutes.get('/probe', async (c) => {
  const force = c.req.query('force') === '1' || c.req.query('refresh') === 'true';
  const now = Date.now();
  if (!force && probeCache && now - probeCache.timestamp < PROBE_CACHE_TTL_MS) {
    return c.json(probeCache.data);
  }

  const config = await configManager.getConfig(c.env);
  const servers = config.upstreamServers || [];

  const nodeResults: UpstreamProbeNodeResult[] = await Promise.all(
    servers.map(async (server, idx) => {
      const serverIndex = idx;
      const fallbackName = `s${serverIndex + 1}`;
      const name = server.name?.trim() ? server.name.trim() : fallbackName;
      const baseUrl = (server.url || '').trim();
      const probeUrl = `${baseUrl.replace(/\/+$/, '')}/health`;

      if (server.enabled === false) {
        return {
          serverIndex,
          name,
          url: baseUrl,
          probeUrl,
          healthy: false,
          error: 'Disabled',
        };
      }

      if (!baseUrl) {
        return {
          serverIndex,
          name,
          url: baseUrl,
          probeUrl,
          healthy: false,
          error: 'Empty URL',
        };
      }

      const headers: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'app-hub-probe/1.0',
      };

      if (server.apiKeys && server.apiKeys.length > 0) {
        const apiKey = upstreamManager.pickApiKey(server, serverIndex, '');
        if (apiKey) {
          headers['authorization'] = `Bearer ${apiKey}`;
          headers['x-api-key'] = apiKey;
          headers['x-goog-api-key'] = apiKey;
        }
      }

      const startTime = Date.now();
      try {
        const res = await fetch(probeUrl, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(3000),
        });
        const latencyMs = Date.now() - startTime;

        if (res.ok) {
          return {
            serverIndex,
            name,
            url: baseUrl,
            probeUrl,
            healthy: true,
            status: res.status,
            latencyMs,
          };
        }

        if (res.status === 404) {
          return {
            serverIndex,
            name,
            url: baseUrl,
            probeUrl,
            healthy: true,
            status: 404,
            latencyMs,
            error: '404 Not Found',
          };
        }

        let errorMsg = `HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
          errorMsg = `Auth Failed (${res.status})`;
        } else if (res.status >= 500) {
          errorMsg = `Server Error (${res.status})`;
        }

        return {
          serverIndex,
          name,
          url: baseUrl,
          probeUrl,
          healthy: false,
          status: res.status,
          latencyMs,
          error: errorMsg,
        };
      } catch (err: unknown) {
        const latencyMs = Date.now() - startTime;
        const isTimeout =
          (err instanceof Error && err.name === 'TimeoutError') ||
          (err instanceof Error && err.name === 'AbortError') ||
          String(err).includes('timed out');
        return {
          serverIndex,
          name,
          url: baseUrl,
          probeUrl,
          healthy: false,
          latencyMs,
          error: isTimeout ? 'Timeout (3s)' : err instanceof Error ? err.message : 'Network Error',
        };
      }
    })
  );

  const activeNodes = nodeResults.filter((_, idx) => servers[idx]?.enabled !== false);
  const healthyCount = activeNodes.filter((n) => n.healthy).length;
  let summaryStatus: 'healthy' | 'degraded' | 'down' | 'no_nodes';
  let degraded = false;

  if (activeNodes.length === 0) {
    summaryStatus = 'no_nodes';
  } else if (healthyCount === activeNodes.length) {
    summaryStatus = 'healthy';
  } else if (healthyCount === 0) {
    summaryStatus = 'down';
  } else {
    summaryStatus = 'degraded';
    degraded = true;
  }

  const result: UpstreamProbeSummary = {
    total: activeNodes.length,
    healthyCount,
    degraded,
    summaryStatus,
    timestamp: Date.now(),
    nodes: nodeResults,
  };

  probeCache = { timestamp: Date.now(), data: result };
  return c.json(result);
});

adminRoutes.post('/upstream/:index/toggle', async (c) => {
  const indexParam = c.req.param('index');
  const serverIndex = parseInt(indexParam, 10);
  if (isNaN(serverIndex) || serverIndex < 0) {
    return c.json({ error: 'Invalid upstream server index' }, 400);
  }

  const config = await configManager.getConfig(c.env);
  const servers = config.upstreamServers ? [...config.upstreamServers] : [];
  if (serverIndex >= servers.length) {
    return c.json({ error: 'Upstream server index out of range' }, 404);
  }

  let body: { enabled?: boolean } | undefined;
  try {
    const rawText = await c.req.text();
    if (rawText && rawText.trim().length > 0) {
      body = JSON.parse(rawText);
    }
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const currentEnabled = servers[serverIndex].enabled !== false;
  const nextEnabled = body?.enabled !== undefined ? Boolean(body.enabled) : !currentEnabled;
  const activeCount = servers.filter((s) => s.enabled !== false).length;
  if (!nextEnabled && currentEnabled && activeCount <= 1) {
    return c.json({ error: 'At least one upstream node must remain enabled' }, 400);
  }

  servers[serverIndex] = { ...servers[serverIndex], enabled: nextEnabled };
  const updatedConfig = await configManager.updateConfig(c.env, { upstreamServers: servers });
  probeCache = null;

  const nodes = upstreamManager.getUpstreamServerStatusList(updatedConfig.upstreamServers);
  return c.json({
    success: true,
    serverIndex,
    enabled: nextEnabled,
    nodes,
    config: updatedConfig,
  });
});

adminRoutes.get('/stats', async (c) => {
  const rangeParam = c.req.query('range');
  let range: number | 'today' = 'today';
  if (rangeParam) {
    if (rangeParam === 'today') {
      range = 'today';
    } else {
      const parsedRange = parseInt(rangeParam, 10);
      if ([6, 12, 24, 48].includes(parsedRange)) {
        range = parsedRange as 6 | 12 | 24 | 48;
      }
    }
  }

  const config = await configManager.getConfig(c.env);
  const stats = await payloadLogger.getStats(c.env, range, config.timeZone);
  const upstreamServers = upstreamManager.getUpstreamServerStatusList(config.upstreamServers);

  return c.json({
    ...stats,
    upstreamServers,
  });
});

adminRoutes.get('/models', async (c) => {
  const config = await configManager.getConfig(c.env);
  const modelsSet = new Set<string>();

  for (const server of config.upstreamServers) {
    if (server.allowedModels) {
      for (const m of server.allowedModels) modelsSet.add(m);
    }
  }
  for (const k of Object.keys(config.modelMappings)) {
    modelsSet.add(k);
  }

  return c.json({
    models: Array.from(modelsSet),
  });
});

adminRoutes.post('/config', async (c) => {
  let body: (Partial<RuntimeConfig> & { resetToEnv?: boolean }) | undefined;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (body?.resetToEnv) {
    const reset = await configManager.updateConfig(c.env, {}, { resetToEnv: true });
    return c.json({ success: true, config: reset });
  }

  const updated = await configManager.updateConfig(c.env, body || {});
  return c.json({ success: true, config: updated });
});

adminRoutes.put('/config', async (c) => {
  let body: (Partial<RuntimeConfig> & { resetToEnv?: boolean }) | undefined;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (body?.resetToEnv) {
    const reset = await configManager.updateConfig(c.env, {}, { resetToEnv: true });
    return c.json({ success: true, config: reset });
  }

  const updated = await configManager.updateConfig(c.env, body || {});
  return c.json({ success: true, config: updated });
});

adminRoutes.get('/logs', async (c) => {
  const page = parseInt(c.req.query('page') || '1', 10);
  const limit = parseInt(c.req.query('limit') || '50', 10);
  const date = c.req.query('date') || undefined;
  const hour = c.req.query('hour') || undefined;

  const result = await payloadLogger.listLogs(c.env, page, limit, date, hour);
  return c.json(result);
});

adminRoutes.get('/logs/:date/:hour/:filename', async (c) => {
  const date = c.req.param('date');
  const hour = c.req.param('hour');
  const filename = c.req.param('filename');

  const stream = await payloadLogger.getLogDetailStream(c.env, date, hour, filename);
  if (stream) {
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const detail = await payloadLogger.getLogDetail(c.env, date, hour, filename);
  if (!detail) {
    return c.json({ error: 'Log not found' }, 404);
  }
  return c.json(detail);
});

adminRoutes.delete('/logs', async (c) => {
  const date = c.req.query('date') || undefined;
  const result = await payloadLogger.clearLogs(c.env, date);
  return c.json({ success: true, ...result });
});

adminRoutes.get('/todos', async (c) => {
  try {
    const todos = await todoService.list(c.env);
    return c.json({ todos });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load todos';
    return c.json({ error: message }, 500);
  }
});

adminRoutes.post('/todos', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const record = body as Record<string, unknown>;
  try {
    const result = await todoService.create(c.env, record.text);
    if (!result.ok) {
      return c.json({ error: result.error }, result.status);
    }
    return c.json({ item: result.item, todos: result.todos }, 201);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create todo';
    return c.json({ error: message }, 500);
  }
});

adminRoutes.patch('/todos/:id', async (c) => {
  const id = c.req.param('id');
  const rawBody = await c.req.text();
  let completed: boolean | undefined;

  if (rawBody.trim() !== '') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const record = parsed as Record<string, unknown>;
    if ('completed' in record && record.completed !== undefined) {
      if (typeof record.completed !== 'boolean') {
        return c.json({ error: "Field 'completed' must be a boolean" }, 400);
      }
      completed = record.completed;
    }
  }

  try {
    const result = await todoService.toggle(c.env, id, completed);
    if (!result) {
      return c.json({ error: 'Todo not found' }, 404);
    }
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update todo';
    return c.json({ error: message }, 500);
  }
});

adminRoutes.delete('/todos/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const result = await todoService.remove(c.env, id);
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete todo';
    return c.json({ error: message }, 500);
  }
});

adminRoutes.delete('/todos', async (c) => {
  const rawScope = c.req.query('scope');
  const scope = rawScope === undefined || rawScope === '' ? 'completed' : rawScope;
  if (scope !== 'completed') {
    return c.json({ error: "Unsupported scope. Expected 'completed'" }, 400);
  }

  try {
    const result = await todoService.clearCompleted(c.env);
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to clear completed todos';
    return c.json({ error: message }, 500);
  }
});

export default adminRoutes;
