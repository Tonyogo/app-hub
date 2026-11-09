import { UpstreamServerConfig, UpstreamServerSelection, UpstreamServerStatus } from '../types';
import { parseModelThinkingSuffix } from './modelThinkingHelper';

interface WeightedSchedulerState {
  currentWeights: Map<number, number>;
  lastSelectedIndex?: number;
  rotationOffset: number;
}

interface CircuitEntry {
  consecutiveFailures: number;
  isolatedUntil: number;
  isHalfOpen?: boolean;
  lastFailureTime?: number;
  lastFailureReason?: string | number;
}

export class UpstreamManager {
  private poolStates: Map<string, WeightedSchedulerState> = new Map();
  private circuitMap: Map<number, CircuitEntry> = new Map();
  private keyCounters: Map<number, number> = new Map();
  private randomizeColdStart: boolean;
  private allowedModelsCache = new WeakMap<
    UpstreamServerConfig,
    { rawRef: string[]; set: Set<string> }
  >();

  constructor(options?: { randomizeColdStart?: boolean }) {
    this.randomizeColdStart = options?.randomizeColdStart ?? true;
  }

  public reset(options?: { randomizeColdStart?: boolean }): void {
    this.poolStates.clear();
    this.circuitMap.clear();
    this.keyCounters.clear();
    this.randomizeColdStart = options?.randomizeColdStart ?? false;
  }

  private getAllowedModelsSet(server: UpstreamServerConfig): Set<string> | null {
    if (!server.allowedModels || server.allowedModels.length === 0) {
      return null;
    }
    const cached = this.allowedModelsCache.get(server);
    if (cached && cached.rawRef === server.allowedModels) {
      return cached.set;
    }
    const set = new Set<string>();
    for (const m of server.allowedModels) {
      const trimmed = (m || '').trim().toLowerCase();
      if (trimmed) {
        set.add(trimmed);
      }
    }
    this.allowedModelsCache.set(server, { rawRef: server.allowedModels, set });
    return set;
  }

  public serverSupportsModel(
    server: UpstreamServerConfig,
    originalModel?: string,
    resolvedModel?: string
  ): boolean {
    const allowedSet = this.getAllowedModelsSet(server);
    if (!allowedSet || allowedSet.size === 0) {
      return true;
    }

    const normOriginal = originalModel ? originalModel.trim().toLowerCase() : '';
    const normResolved = resolvedModel ? resolvedModel.trim().toLowerCase() : '';

    if (normOriginal && allowedSet.has(normOriginal)) return true;
    if (normResolved && allowedSet.has(normResolved)) return true;

    if (normOriginal) {
      const baseOriginal = parseModelThinkingSuffix(normOriginal).baseModel.toLowerCase();
      if (baseOriginal && allowedSet.has(baseOriginal)) return true;
    }

    if (normResolved) {
      const baseResolved = parseModelThinkingSuffix(normResolved).baseModel.toLowerCase();
      if (baseResolved && allowedSet.has(baseResolved)) return true;
    }

    return false;
  }

  public hasUpstreamForModel(
    servers: UpstreamServerConfig[],
    originalModel?: string,
    resolvedModel?: string
  ): boolean {
    return servers.some(
      (s) => s.enabled !== false && this.serverSupportsModel(s, originalModel, resolvedModel)
    );
  }

  public isNodeIsolated(servers: UpstreamServerConfig[], serverIndex: number): boolean {
    if (serverIndex < 0 || serverIndex >= servers.length) return false;
    const existing = this.circuitMap.get(serverIndex);
    if (!existing) return false;
    if (existing.isolatedUntil > 0) {
      if (existing.isolatedUntil > Date.now()) {
        return true;
      }
      // Reached isolation duration: transition to HALF-OPEN probe state
      existing.isolatedUntil = 0;
      existing.isHalfOpen = true;
      return false;
    }
    return false;
  }

  public recordRequestResult(
    servers: UpstreamServerConfig[],
    serverIndex: number,
    success: boolean,
    error?: string | number
  ): void {
    if (serverIndex < 0 || serverIndex >= servers.length) return;
    let existing = this.circuitMap.get(serverIndex);
    if (!existing) {
      existing = {
        consecutiveFailures: 0,
        isolatedUntil: 0,
      };
      this.circuitMap.set(serverIndex, existing);
    }

    if (existing.isHalfOpen) {
      existing.isHalfOpen = false;
      if (success) {
        existing.consecutiveFailures = 0;
        existing.isolatedUntil = 0;
      } else {
        // Probe failed: trip back to OPEN state with full cooldown
        existing.isolatedUntil = Date.now() + 180_000;
        existing.lastFailureTime = Date.now();
        existing.lastFailureReason = error !== undefined ? error : 'Probe request failed';
      }
      return;
    }

    if (success) {
      existing.consecutiveFailures = 0;
      existing.isolatedUntil = 0;
      return;
    }

    existing.consecutiveFailures += 1;
    existing.lastFailureTime = Date.now();
    existing.lastFailureReason = error !== undefined ? error : 'Upstream request failed';

    if (existing.consecutiveFailures >= 3) {
      existing.isolatedUntil = Date.now() + 180_000;
    }
  }

  public pickApiKey(
    server: UpstreamServerConfig | undefined,
    serverIndex: number,
    fallbackClientKey: string
  ): string {
    if (server?.apiKeys && server.apiKeys.length > 0) {
      const len = server.apiKeys.length;
      let counter: number;
      if (!this.keyCounters.has(serverIndex)) {
        counter = this.randomizeColdStart ? Math.floor(Math.random() * len) : 0;
      } else {
        counter = this.keyCounters.get(serverIndex)!;
      }
      const key = server.apiKeys[counter % len];
      this.keyCounters.set(serverIndex, (counter + 1) % len);
      return key;
    }
    return fallbackClientKey;
  }

  public getUpstreamServerStatusList(servers: UpstreamServerConfig[]): UpstreamServerStatus[] {
    const now = Date.now();
    return servers.map((server, idx) => {
      const entry = this.circuitMap.get(idx);
      let consecutiveFailures = 0;
      let isIsolated = false;
      let lastFailureTime: number | undefined;
      let lastFailureReason: string | number | undefined;

      if (entry) {
        if (entry.isolatedUntil > 0 && entry.isolatedUntil <= now) {
          entry.isolatedUntil = 0;
          entry.isHalfOpen = true;
        }
        consecutiveFailures = entry.consecutiveFailures;
        isIsolated = entry.isolatedUntil > 0 && entry.isolatedUntil > now;
        lastFailureTime = entry.lastFailureTime;
        lastFailureReason = entry.lastFailureReason;
      }

      return {
        index: idx,
        url: server.url,
        name: server.name,
        weight: server.weight || 1,
        enabled: server.enabled !== false,
        type:
          server.type === 'proxy'
            ? 'proxy'
            : server.type === 'passthrough'
              ? 'passthrough'
              : 'direct',
        allowedModels: server.allowedModels,
        apiKeysCount: server.apiKeys ? server.apiKeys.length : 0,
        isIsolated,
        consecutiveFailures,
        lastFailureTime,
        lastFailureReason,
      };
    });
  }

  private getOrCreatePoolState(poolKey: string, candidateCount: number): WeightedSchedulerState {
    let state = this.poolStates.get(poolKey);
    if (!state) {
      state = {
        currentWeights: new Map(),
        rotationOffset:
          this.randomizeColdStart && candidateCount > 1
            ? Math.floor(Math.random() * candidateCount)
            : 0,
      };
      this.poolStates.set(poolKey, state);
    }
    return state;
  }

  public getUpstreamServer(
    servers: UpstreamServerConfig[],
    options?: {
      model?: string;
      originalModel?: string;
      resolvedModel?: string;
      serverIndex?: number;
    }
  ): UpstreamServerSelection {
    if (!servers || servers.length === 0) {
      const fallbackServer: UpstreamServerConfig = {
        url: 'https://generativelanguage.googleapis.com',
        weight: 1,
        enabled: true,
        type: 'direct',
      };
      return {
        server: fallbackServer,
        serverIndex: 0,
        strategy: 'direct',
      };
    }

    // 1. Explicit serverIndex
    if (options?.serverIndex !== undefined && !isNaN(options.serverIndex)) {
      const idx = Math.abs(Math.floor(options.serverIndex)) % servers.length;
      return {
        server: servers[idx],
        serverIndex: idx,
        strategy: 'explicit',
      };
    }

    const originalModel =
      options?.originalModel ||
      (options?.model && !options?.resolvedModel ? options.model : undefined);
    const resolvedModel =
      options?.resolvedModel ||
      (options?.model && !options?.originalModel ? options.model : undefined);
    const hasModelFilter = Boolean(originalModel || resolvedModel || options?.model);

    // 2. Candidate selection
    let candidates: Array<{ server: UpstreamServerConfig; serverIndex: number }> = [];

    if (hasModelFilter) {
      const modelCandidatePool: Array<{ server: UpstreamServerConfig; serverIndex: number }> = [];
      for (let idx = 0; idx < servers.length; idx++) {
        const s = servers[idx];
        if (s.enabled !== false && this.serverSupportsModel(s, originalModel, resolvedModel)) {
          modelCandidatePool.push({ server: s, serverIndex: idx });
        }
      }

      if (modelCandidatePool.length > 0) {
        candidates = modelCandidatePool.filter(
          (item) => !this.isNodeIsolated(servers, item.serverIndex)
        );
        if (candidates.length === 0) {
          // All servers supporting this model are isolated: fall back strictly to model-supporting cluster
          candidates = modelCandidatePool;
        }
      } else {
        // Fallback if no enabled server supports the model
        const anySupporting: Array<{ server: UpstreamServerConfig; serverIndex: number }> = [];
        for (let idx = 0; idx < servers.length; idx++) {
          const s = servers[idx];
          if (this.serverSupportsModel(s, originalModel, resolvedModel)) {
            anySupporting.push({ server: s, serverIndex: idx });
          }
        }
        if (anySupporting.length > 0) {
          candidates = anySupporting;
        } else {
          candidates = servers.map((s, idx) => ({ server: s, serverIndex: idx }));
        }
      }
    } else {
      let pool: Array<{ server: UpstreamServerConfig; serverIndex: number }> = [];
      for (let idx = 0; idx < servers.length; idx++) {
        const s = servers[idx];
        if (s.enabled !== false) {
          pool.push({ server: s, serverIndex: idx });
        }
      }
      if (pool.length === 0) {
        pool = servers.map((s, idx) => ({ server: s, serverIndex: idx }));
      }
      candidates = pool.filter((item) => !this.isNodeIsolated(servers, item.serverIndex));
      if (candidates.length === 0) {
        candidates = pool;
      }
    }

    if (candidates.length === 1) {
      return {
        server: candidates[0].server,
        serverIndex: candidates[0].serverIndex,
        strategy: 'single',
      };
    }

    // 3. Smooth Weighted Round-Robin (SWRR)
    const poolKey =
      'pool:' + candidates.map((c) => `${c.serverIndex}:${c.server.weight || 1}`).join(',');
    const state = this.getOrCreatePoolState(poolKey, candidates.length);

    const totalWeight = candidates.reduce((sum, c) => sum + (c.server.weight || 1), 0);

    for (const cand of candidates) {
      if (!state.currentWeights.has(cand.serverIndex)) {
        state.currentWeights.set(cand.serverIndex, 0);
      }
    }

    // Step A: currentWeight += weight
    for (const cand of candidates) {
      const cur = state.currentWeights.get(cand.serverIndex) || 0;
      state.currentWeights.set(cand.serverIndex, cur + (cand.server.weight || 1));
    }

    // Step B: find candidate with max currentWeight
    const startIndex = state.rotationOffset % candidates.length;
    let bestCand = candidates[startIndex];
    let maxWeight = state.currentWeights.get(bestCand.serverIndex)!;

    for (let i = 1; i < candidates.length; i++) {
      const cand = candidates[(startIndex + i) % candidates.length];
      const cur = state.currentWeights.get(cand.serverIndex)!;
      if (cur > maxWeight) {
        bestCand = cand;
        maxWeight = cur;
      } else if (cur === maxWeight) {
        if (
          bestCand.serverIndex === state.lastSelectedIndex &&
          cand.serverIndex !== state.lastSelectedIndex
        ) {
          bestCand = cand;
          maxWeight = cur;
        }
      }
    }

    // Step C: currentWeight -= totalWeight for selected node
    state.currentWeights.set(bestCand.serverIndex, maxWeight - totalWeight);
    state.lastSelectedIndex = bestCand.serverIndex;

    return {
      server: bestCand.server,
      serverIndex: bestCand.serverIndex,
      strategy: 'swrr',
    };
  }
}

export const upstreamManager = new UpstreamManager();
