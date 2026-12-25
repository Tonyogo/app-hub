export type ModelEffortSuffix = 'low' | 'medium' | 'high' | 'xhigh';
export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export const DEFAULT_THINKING_LEVEL: ModelEffortSuffix = 'high';

export interface ThinkingLevelOption {
  value: ModelEffortSuffix;
  label: string;
  apiValue: GeminiThinkingLevel;
}

export const THINKING_LEVEL_OPTIONS: readonly ThinkingLevelOption[] = [
  { value: 'low', label: 'Low', apiValue: 'LOW' },
  { value: 'medium', label: 'Medium', apiValue: 'MEDIUM' },
  { value: 'high', label: 'High', apiValue: 'HIGH' },
  { value: 'xhigh', label: 'XHigh', apiValue: 'XHIGH' },
] as const;

export function normalizeThinkingLevel(
  raw?: unknown,
  fallback: ModelEffortSuffix = DEFAULT_THINKING_LEVEL
): ModelEffortSuffix {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (
    normalized === 'low' ||
    normalized === 'medium' ||
    normalized === 'high' ||
    normalized === 'xhigh'
  ) {
    return normalized;
  }
  return fallback;
}

export function toGeminiThinkingLevel(raw?: unknown): GeminiThinkingLevel {
  const level = normalizeThinkingLevel(raw, DEFAULT_THINKING_LEVEL);
  switch (level) {
    case 'low':
      return 'LOW';
    case 'medium':
      return 'MEDIUM';
    case 'xhigh':
      return 'XHIGH';
    default:
      return 'HIGH';
  }
}

export function formatThinkingLevelLabel(raw?: unknown): string {
  const level = normalizeThinkingLevel(raw, DEFAULT_THINKING_LEVEL);
  const found = THINKING_LEVEL_OPTIONS.find((opt) => opt.value === level);
  return found ? found.label : 'High';
}

export interface NormalizedModelInfo {
  baseModel: string;
  isHigh: boolean;
  effortLevel: ModelEffortSuffix | null;
}

export const STANDARD_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-pro-latest',
] as const;

export type StandardModel = (typeof STANDARD_MODELS)[number];

export interface ModelNodeStatItem {
  nodeKey: string;
  nodeName: string;
  url?: string;
  type?: string;
  weight?: number;
  requests: number;
  success: number;
  error: number;
  successRate: number;
  percentage: number;
  avgLatency: number;
  isIsolated?: boolean;
  isLegacy?: boolean;
}

export interface ModelTokenTotals {
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export function createEmptyModelTokenTotals(): ModelTokenTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    thoughtsTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  };
}

export function computeCacheHitRate(inputTokens: number, cachedTokens: number): number | null {
  if (
    !Number.isFinite(inputTokens) ||
    inputTokens <= 0 ||
    !Number.isFinite(cachedTokens) ||
    cachedTokens < 0
  ) {
    return null;
  }
  return Math.min(100, Math.max(0, (cachedTokens / inputTokens) * 100));
}

function toNonNegTokenInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.trunc(num);
}

export interface ModelStatItem {
  model: string;
  requests: number;
  percentage: number;
  avgLatency: number;
  nodes?: ModelNodeStatItem[];
  tokens?: ModelTokenTotals;
}

export interface ModelFamilyConfig {
  label: string;
  badgeClass: string;
}

export function detectModelFamily(modelName: string): ModelFamilyConfig {
  const lower = (modelName || '').toLowerCase();
  if (lower.includes('gemini')) {
    return {
      label: 'Gemini',
      badgeClass:
        'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30',
    };
  }
  if (lower.includes('claude')) {
    return {
      label: 'Claude',
      badgeClass:
        'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30',
    };
  }
  if (
    lower.includes('gpt') ||
    lower.includes('o1') ||
    lower.includes('o3') ||
    lower.includes('o4')
  ) {
    return {
      label: 'OpenAI',
      badgeClass:
        'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30',
    };
  }
  if (lower.includes('deepseek')) {
    return {
      label: 'DeepSeek',
      badgeClass:
        'bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-200 dark:border-cyan-500/30',
    };
  }
  if (lower.includes('qwen')) {
    return {
      label: 'Qwen',
      badgeClass:
        'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-200 dark:border-violet-500/30',
    };
  }
  if (lower.includes('llama')) {
    return {
      label: 'Llama',
      badgeClass:
        'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-500/30',
    };
  }
  return {
    label: 'LLM',
    badgeClass:
      'bg-[var(--bg-surface)] dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-400 border-[var(--border-subtle)]',
  };
}

/**
 * Normalizes model names by stripping suffixes like '-low', '-medium', '-high', '-xhigh'.
 */
export function normalizeModelName(rawModel: string): NormalizedModelInfo {
  const trimmed = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (!trimmed) {
    return {
      baseModel: 'unknown',
      isHigh: false,
      effortLevel: null,
    };
  }
  const match = trimmed.match(/^(.+)-(low|medium|xhigh|high)$/i);
  if (match && match[1].trim().length > 0) {
    const effortLevel = match[2].toLowerCase() as ModelEffortSuffix;
    return {
      baseModel: match[1].trim(),
      isHigh: effortLevel === 'high',
      effortLevel,
    };
  }
  return {
    baseModel: trimmed,
    isHigh: false,
    effortLevel: null,
  };
}

/**
 * Resolves node display information such as custom server name or domain fallback.
 */
export function resolveNodeDisplayInfo(
  nodeKey: string,
  upstreamServers?: any[]
): {
  nodeName: string;
  url?: string;
  type?: string;
  weight?: number;
  isIsolated?: boolean;
  isLegacy?: boolean;
} {
  const trimmedKey = typeof nodeKey === 'string' ? nodeKey.trim() : String(nodeKey || '');

  if (trimmedKey === 'legacy' || trimmedKey === 'unassigned') {
    return {
      nodeName: '未分配 / Legacy',
      isLegacy: true,
      isIsolated: false,
    };
  }

  // Parse node index: support "node_0", "node-0", "server_0", "0", etc.
  const rawIdx = trimmedKey.replace(/^(node|server)[_-]?/i, '');
  const idx = parseInt(rawIdx, 10);

  if (!isNaN(idx)) {
    const server = Array.isArray(upstreamServers)
      ? upstreamServers.find((s, sIdx) => {
          if (!s) return false;
          const sIndex =
            typeof s.serverIndex === 'number'
              ? s.serverIndex
              : typeof s.index === 'number'
                ? s.index
                : typeof s.serverIndex === 'string' && !isNaN(parseInt(s.serverIndex, 10))
                  ? parseInt(s.serverIndex, 10)
                  : typeof s.index === 'string' && !isNaN(parseInt(s.index, 10))
                    ? parseInt(s.index, 10)
                    : sIdx;
          return sIndex === idx;
        }) || upstreamServers[idx]
      : undefined;

    if (server) {
      let host = '';
      if (server.url) {
        try {
          host = new URL(server.url).hostname;
        } catch {
          host = String(server.url)
            .replace(/^https?:\/\//, '')
            .replace(/\/+$/, '');
        }
      }
      const fallbackName = host ? `Node ${idx + 1} (${host})` : `Node ${idx + 1}`;
      const nodeName = server.name?.trim() ? server.name.trim() : fallbackName;
      return {
        nodeName,
        url: server.url,
        type: server.type || 'proxy',
        weight: typeof server.weight === 'number' ? server.weight : 1,
        isIsolated: Boolean(server.isIsolated),
        isLegacy: false,
      };
    }

    return {
      nodeName: `Node ${idx + 1}`,
      isLegacy: false,
      isIsolated: false,
    };
  }

  // Check if trimmedKey directly matches a server's name or id
  if (Array.isArray(upstreamServers)) {
    const matched = upstreamServers.find(
      (s) => s && (s.name?.trim() === trimmedKey || s.id === trimmedKey)
    );
    if (matched) {
      return {
        nodeName: matched.name?.trim() || trimmedKey,
        url: matched.url,
        type: matched.type || 'proxy',
        weight: typeof matched.weight === 'number' ? matched.weight : 1,
        isIsolated: Boolean(matched.isIsolated),
        isLegacy: false,
      };
    }
  }

  return {
    nodeName: trimmedKey,
    isLegacy: false,
    isIsolated: false,
  };
}

/**
 * Aggregates model metrics across timeSeries into grouped base models with standard vs high requests,
 * as well as upstream node breakdown.
 */
export function aggregateModelStats(
  timeSeries: any[],
  upstreamServers?: any[]
): { totalRequests: number; list: ModelStatItem[] } {
  const summary: Record<
    string,
    {
      requests: number;
      totalDuration: number;
      durationCount: number;
      tokens: ModelTokenTotals;
      nodeMetrics: Record<
        string,
        {
          requests: number;
          success: number;
          error: number;
          totalDuration: number;
          durationCount: number;
        }
      >;
    }
  > = {};

  const ensureSummaryEntry = (baseModel: string) => {
    if (!summary[baseModel]) {
      summary[baseModel] = {
        requests: 0,
        totalDuration: 0,
        durationCount: 0,
        tokens: createEmptyModelTokenTotals(),
        nodeMetrics: {},
      };
    }
    return summary[baseModel];
  };

  let totalReqs = 0;

  timeSeries.forEach((p) => {
    if (p.models) {
      Object.entries(p.models).forEach(([rawModel, count]) => {
        const numCount = Number(count) || 0;
        const { baseModel } = normalizeModelName(rawModel);

        const entry = ensureSummaryEntry(baseModel);
        entry.requests += numCount;
        totalReqs += numCount;
      });
    }

    if (p.modelDurations) {
      Object.entries(p.modelDurations).forEach(([rawModel, dur]) => {
        const numDur = Number(dur) || 0;
        const { baseModel } = normalizeModelName(rawModel);

        const entry = ensureSummaryEntry(baseModel);
        entry.totalDuration += numDur;
        entry.durationCount += 1;
      });
    }

    if (p.modelTokens && typeof p.modelTokens === 'object') {
      Object.entries(p.modelTokens as Record<string, Partial<ModelTokenTotals>>).forEach(
        ([rawModel, tok]) => {
          if (!tok || typeof tok !== 'object') return;
          const { baseModel } = normalizeModelName(rawModel);
          const entry = ensureSummaryEntry(baseModel);
          entry.tokens.inputTokens += toNonNegTokenInt(tok.inputTokens);
          entry.tokens.outputTokens += toNonNegTokenInt(tok.outputTokens);
          entry.tokens.thoughtsTokens += toNonNegTokenInt(tok.thoughtsTokens);
          entry.tokens.cachedTokens += toNonNegTokenInt(tok.cachedTokens);
          entry.tokens.totalTokens += toNonNegTokenInt(tok.totalTokens);
        }
      );
    }

    if (p.modelNodes) {
      Object.entries(p.modelNodes).forEach(([rawModel, nodeMap]) => {
        const { baseModel } = normalizeModelName(rawModel);
        const entry = ensureSummaryEntry(baseModel);
        if (nodeMap && typeof nodeMap === 'object') {
          Object.entries(nodeMap).forEach(([nodeKey, m]: [string, any]) => {
            if (!entry.nodeMetrics[nodeKey]) {
              entry.nodeMetrics[nodeKey] = {
                requests: 0,
                success: 0,
                error: 0,
                totalDuration: 0,
                durationCount: 0,
              };
            }
            const nm = entry.nodeMetrics[nodeKey];
            nm.requests += Number(m.requests) || 0;
            nm.success += Number(m.success) || 0;
            nm.error += Number(m.error) || 0;
            nm.totalDuration += Number(m.totalDuration) || 0;
            nm.durationCount += Number(m.durationCount) || 0;
          });
        }
      });
    }
  });

  const list: ModelStatItem[] = Object.entries(summary)
    .map(([model, data]) => {
      const totalModelNodeReqs = Object.values(data.nodeMetrics).reduce(
        (sum, n) => sum + n.requests,
        0
      );
      const nodes: ModelNodeStatItem[] = Object.entries(data.nodeMetrics)
        .map(([nodeKey, m]) => {
          const info = resolveNodeDisplayInfo(nodeKey, upstreamServers);
          const reqs = m.requests;
          const err = m.error;
          const succ = m.success;
          const successRate = reqs > 0 ? Math.round(((reqs - err) / reqs) * 1000) / 10 : 100;
          const percentage =
            totalModelNodeReqs > 0 ? Math.round((reqs / totalModelNodeReqs) * 1000) / 10 : 0;
          const avgLatency =
            m.durationCount > 0 ? Math.round(m.totalDuration / m.durationCount) : 0;

          return {
            nodeKey,
            nodeName: info.nodeName,
            url: info.url,
            type: info.type,
            weight: info.weight,
            isIsolated: info.isIsolated,
            isLegacy: info.isLegacy,
            requests: reqs,
            success: succ,
            error: err,
            successRate,
            percentage,
            avgLatency,
          };
        })
        .sort((a, b) => b.requests - a.requests);

      return {
        model,
        requests: data.requests,
        percentage: totalReqs > 0 ? (data.requests / totalReqs) * 100 : 0,
        avgLatency:
          data.durationCount > 0 ? Math.round(data.totalDuration / data.durationCount) : 0,
        nodes,
        tokens: data.tokens,
      };
    })
    .sort((a, b) => b.requests - a.requests);

  return {
    totalRequests: totalReqs,
    list,
  };
}

export interface TopModelsUsageSummary {
  totalRequests: number;
  topModels: ModelStatItem[];
  nodeTotals: ModelNodeStatItem[];
}

/**
 * Strips common vendor prefixes and version suffixes to format a concise label for headers.
 */
export function formatCompactModelLabel(modelName: string): string {
  const trimmed = (modelName || '').trim();
  if (!trimmed) {
    return 'unknown';
  }
  const { baseModel } = normalizeModelName(trimmed);
  let cleaned = baseModel
    .replace(/^(gemini|claude)-/i, '')
    .replace(/-(latest|preview|exp)$/i, '')
    .trim();

  if (!cleaned) {
    cleaned = baseModel;
  }
  return cleaned.length > 18 ? cleaned.slice(0, 18) : cleaned;
}

/**
 * Extracts the top N models sorted by request count from stats timeSeries,
 * resolves upstream node names, and computes cross-model node totals.
 */
export function extractTopModelsUsage(
  timeSeries: unknown,
  topN: number = 3,
  upstreamServers?: unknown[]
): TopModelsUsageSummary {
  if (!Array.isArray(timeSeries) || timeSeries.length === 0) {
    return { totalRequests: 0, topModels: [], nodeTotals: [] };
  }
  const aggregated = aggregateModelStats(
    timeSeries as Parameters<typeof aggregateModelStats>[0],
    Array.isArray(upstreamServers) ? upstreamServers : undefined
  );
  const topModels = aggregated.list
    .filter((item) => item.requests > 0)
    .slice(0, Math.max(1, topN))
    .map((item) => ({
      ...item,
      nodes: (item.nodes || []).filter((n) => n.requests > 0),
    }));

  const nodeMap = new Map<
    string,
    {
      nodeKey: string;
      nodeName: string;
      url?: string;
      type?: string;
      weight?: number;
      isIsolated?: boolean;
      isLegacy?: boolean;
      requests: number;
      success: number;
      error: number;
      totalDuration: number;
      durationCount: number;
    }
  >();

  aggregated.list.forEach((item) => {
    (item.nodes || []).forEach((n) => {
      let acc = nodeMap.get(n.nodeKey);
      if (!acc) {
        acc = {
          nodeKey: n.nodeKey,
          nodeName: n.nodeName,
          url: n.url,
          type: n.type,
          weight: n.weight,
          isIsolated: n.isIsolated,
          isLegacy: n.isLegacy,
          requests: 0,
          success: 0,
          error: 0,
          totalDuration: 0,
          durationCount: 0,
        };
        nodeMap.set(n.nodeKey, acc);
      }
      acc.requests += n.requests;
      acc.success += n.success;
      acc.error += n.error;
      if (n.avgLatency > 0 && n.requests > 0) {
        acc.totalDuration += n.avgLatency * n.requests;
        acc.durationCount += n.requests;
      }
    });
  });

  const totalNodeRequests = Array.from(nodeMap.values()).reduce((sum, n) => sum + n.requests, 0);

  const nodeTotals: ModelNodeStatItem[] = Array.from(nodeMap.values())
    .filter((n) => n.requests > 0)
    .map((n) => {
      const successRate =
        n.requests > 0 ? Math.round(((n.requests - n.error) / n.requests) * 1000) / 10 : 100;
      const percentage =
        totalNodeRequests > 0 ? Math.round((n.requests / totalNodeRequests) * 1000) / 10 : 0;
      const avgLatency = n.durationCount > 0 ? Math.round(n.totalDuration / n.durationCount) : 0;

      return {
        nodeKey: n.nodeKey,
        nodeName: n.nodeName,
        url: n.url,
        type: n.type,
        weight: n.weight,
        isIsolated: n.isIsolated,
        isLegacy: n.isLegacy,
        requests: n.requests,
        success: n.success,
        error: n.error,
        successRate,
        percentage,
        avgLatency,
      };
    })
    .sort((a, b) => b.requests - a.requests);

  return {
    totalRequests: aggregated.totalRequests,
    topModels,
    nodeTotals,
  };
}
