export interface UpstreamNodeSummaryItem {
  serverIndex: number;
  name: string;
  host: string;
  url: string;
  type: 'proxy' | 'direct' | 'passthrough';
  weight: number;
  effectivePercent: number;
  enabled: boolean;
  isIsolated: boolean;
  keyCount: number;
  requests: number;
  success: number;
  error: number;
  successRate: number;
  avgLatency: number;
}

export interface UpstreamServerInput {
  serverIndex?: number;
  index?: number;
  name?: string;
  url?: string;
  type?: string;
  weight?: number;
  effectivePercent?: number;
  enabled?: boolean;
  isIsolated?: boolean;
  keyCount?: number;
  apiKeysCount?: number;
  apiKeys?: string[];
}

export interface UpstreamTimeSeriesPoint {
  modelNodes?: Record<
    string,
    Record<
      string,
      {
        requests?: number;
        success?: number;
        error?: number;
        totalDuration?: number;
        durationCount?: number;
      }
    >
  >;
}

export function extractHost(urlStr?: string): string {
  if (!urlStr) return '';
  try {
    return new URL(urlStr).hostname;
  } catch {
    return urlStr.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  }
}

export function getCompactHost(rawUrl?: string): string {
  const target = (rawUrl || '').trim();
  if (!target) return '';
  try {
    const withProto = /^https?:\/\//i.test(target) ? target : `https://${target}`;
    const u = new URL(withProto);
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return u.host + (cleanPath && cleanPath !== '/' ? cleanPath : '');
  } catch {
    return target.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  }
}

export function resolveServerDisplayName(
  server: { name?: string; url?: string },
  index: number,
  fallbackPrefix = 'Node'
): string {
  const customName = server.name?.trim();
  if (customName) return customName;
  const host = extractHost(server.url);
  if (host) return host;
  return `${fallbackPrefix} #${index + 1}`;
}

export function parseServerModelsInput(
  rawInput?: string,
  fallbackModels?: ReadonlyArray<string>
): string[] {
  const source =
    rawInput !== undefined
      ? rawInput
      : Array.isArray(fallbackModels)
        ? fallbackModels.join(', ')
        : '';
  const parts = source
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

export function clampServerWeight(value: unknown, fallback = 1): number {
  const normalizedFallback =
    typeof fallback === 'number' && Number.isFinite(fallback)
      ? Math.max(1, Math.min(1000, Math.floor(fallback)))
      : 1;

  let num: number;
  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    num = Number(value.trim());
  } else {
    num = NaN;
  }

  if (!Number.isFinite(num)) {
    return normalizedFallback;
  }
  if (num < 1) return 1;
  if (num > 1000) return 1000;
  return Math.floor(num);
}

export function maskServerApiKey(key: string): string {
  const trimmed = (key || '').trim();
  if (trimmed.length < 10) return '***';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function parseServerApiKeysInput(
  rawInput?: string,
  fallbackKeys?: ReadonlyArray<string>
): string[] {
  const source =
    rawInput !== undefined ? rawInput : Array.isArray(fallbackKeys) ? fallbackKeys.join('\n') : '';
  const parts = source
    .split(/[\n,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

export function appendServerApiKeys(
  currentKeys: ReadonlyArray<string> | undefined,
  rawInput: string
): string[] {
  const base = Array.isArray(currentKeys) ? [...currentKeys] : [];
  const existingSet = new Set(base);
  const parts = (rawInput || '')
    .split(/[\n,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (!existingSet.has(part)) {
      existingSet.add(part);
      base.push(part);
    }
  }

  return base;
}

export function removeServerApiKeyAtIndex(
  currentKeys: ReadonlyArray<string> | undefined,
  targetIndex: number
): string[] {
  if (!Array.isArray(currentKeys)) return [];
  if (targetIndex < 0 || targetIndex >= currentKeys.length) {
    return [...currentKeys];
  }
  return currentKeys.filter((_, idx) => idx !== targetIndex);
}

export function shouldShowTrafficSplitPreview(
  servers: ReadonlyArray<{ enabled?: boolean }>
): boolean {
  if (!Array.isArray(servers)) return false;
  const enabledCount = servers.filter((s) => s && s.enabled !== false).length;
  return enabledCount >= 2;
}

export function reindexRecordAfterRemove<T>(
  record: Record<number, T>,
  removedIndex: number
): Record<number, T> {
  const next: Record<number, T> = {};
  for (const [k, val] of Object.entries(record)) {
    const numKey = Number(k);
    if (Number.isNaN(numKey) || numKey === removedIndex) continue;
    const targetKey = numKey > removedIndex ? numKey - 1 : numKey;
    next[targetKey] = val;
  }
  return next;
}

export function calculateUpstreamNodeSummary(
  upstreamServers?: ReadonlyArray<UpstreamServerInput>,
  timeSeries?: ReadonlyArray<UpstreamTimeSeriesPoint>
): UpstreamNodeSummaryItem[] {
  if (!Array.isArray(upstreamServers) || upstreamServers.length === 0) {
    return [];
  }

  const series = Array.isArray(timeSeries) ? timeSeries : [];

  return upstreamServers.map((server, idx) => {
    const serverIndex =
      typeof server.serverIndex === 'number'
        ? server.serverIndex
        : typeof server.index === 'number'
          ? server.index
          : idx;
    const url = server.url || '';
    const host = extractHost(url);
    const name = resolveServerDisplayName(server, serverIndex);
    const type =
      server.type === 'proxy' ? 'proxy' : server.type === 'passthrough' ? 'passthrough' : 'direct';
    const weight = typeof server.weight === 'number' ? server.weight : 1;
    const effectivePercent =
      typeof server.effectivePercent === 'number' ? server.effectivePercent : 0;
    const enabled = server.enabled !== false;
    const isIsolated = Boolean(server.isIsolated);
    const keyCount =
      typeof server.apiKeysCount === 'number' && server.apiKeysCount >= 0
        ? server.apiKeysCount
        : typeof server.keyCount === 'number' && server.keyCount >= 0
          ? server.keyCount
          : Array.isArray(server.apiKeys)
            ? server.apiKeys.length
            : 0;

    let requests = 0;
    let success = 0;
    let error = 0;
    let totalDuration = 0;
    let durationCount = 0;

    const nodeKey = String(serverIndex);

    series.forEach((point) => {
      if (!point || !point.modelNodes || typeof point.modelNodes !== 'object') return;
      const modelNodes = point.modelNodes as Record<
        string,
        Record<
          string,
          {
            requests?: number;
            success?: number;
            error?: number;
            totalDuration?: number;
            durationCount?: number;
          }
        >
      >;
      Object.values(modelNodes).forEach((nodeMap) => {
        if (!nodeMap || typeof nodeMap !== 'object') return;
        const map = nodeMap as Record<
          string,
          {
            requests?: number;
            success?: number;
            error?: number;
            totalDuration?: number;
            durationCount?: number;
          }
        >;
        const m = map[nodeKey] || map[`node_${nodeKey}`];
        if (m) {
          requests += Number(m.requests) || 0;
          success += Number(m.success) || 0;
          error += Number(m.error) || 0;
          totalDuration += Number(m.totalDuration) || 0;
          durationCount += Number(m.durationCount) || 0;
        }
      });
    });

    const successRate =
      requests > 0 ? parseFloat((((requests - error) / requests) * 100).toFixed(1)) : 100.0;
    const avgLatency = durationCount > 0 ? Math.round(totalDuration / durationCount) : 0;

    return {
      serverIndex,
      name,
      host,
      url,
      type,
      weight,
      effectivePercent,
      enabled,
      isIsolated,
      keyCount,
      requests,
      success,
      error,
      successRate,
      avgLatency,
    };
  });
}

export type ProbeNodeVisualState =
  'isolated' | 'disabled' | 'probing' | 'healthy' | 'no_health_endpoint' | 'down';

export function resolveProbeNodeVisualState(
  node: { enabled: boolean; isIsolated: boolean },
  probe?: { healthy: boolean; status?: number; error?: string },
  probing?: boolean
): ProbeNodeVisualState {
  if (node.isIsolated) return 'isolated';
  if (!node.enabled) return 'disabled';
  if (probing) return 'probing';
  if (probe?.status === 404) return 'no_health_endpoint';
  if (probe && !probe.healthy) return 'down';
  return 'healthy';
}
