import { describe, it, expect, beforeEach, vi } from 'vitest';
import { upstreamManager } from '../src/services/upstreamManager';
import { UpstreamServerConfig } from '../src/types';

describe('UpstreamManager', () => {
  const servers: UpstreamServerConfig[] = [
    {
      url: 'https://node1.example.com',
      weight: 2,
      enabled: true,
      type: 'direct',
      apiKeys: ['n1-k1', 'n1-k2'],
    },
    {
      url: 'https://node2.example.com',
      weight: 1,
      enabled: true,
      type: 'direct',
    },
  ];

  beforeEach(() => {
    upstreamManager.reset();
  });

  it('distributes requests via Smooth Weighted Round-Robin (2:1 ratio)', () => {
    const picks = [
      upstreamManager.getUpstreamServer(servers, { model: 'claude-sonnet-4-5' }).serverIndex,
      upstreamManager.getUpstreamServer(servers, { model: 'claude-sonnet-4-5' }).serverIndex,
      upstreamManager.getUpstreamServer(servers, { model: 'claude-sonnet-4-5' }).serverIndex,
    ];
    expect(picks.filter((i) => i === 0)).toHaveLength(2);
    expect(picks.filter((i) => i === 1)).toHaveLength(1);
  });

  it('rotates node apiKeys in round-robin order and falls back to client key when node has no keys', () => {
    // Node 0 has apiKeys ['n1-k1', 'n1-k2']
    expect(upstreamManager.pickApiKey(servers[0], 0, 'client-key')).toBe('n1-k1');
    expect(upstreamManager.pickApiKey(servers[0], 0, 'client-key')).toBe('n1-k2');
    expect(upstreamManager.pickApiKey(servers[0], 0, 'client-key')).toBe('n1-k1');
    // Node 1 has no apiKeys -> falls back to client-key
    expect(upstreamManager.pickApiKey(servers[1], 1, 'client-key')).toBe('client-key');
  });

  it('preserves server type (proxy vs direct) in getUpstreamServerStatusList and normalizes legacy passthrough to direct', () => {
    const mixedServers: UpstreamServerConfig[] = [
      { url: 'https://direct.example.com', weight: 1, enabled: true, type: 'direct' },
      { url: 'https://proxy.example.com', weight: 1, enabled: true, type: 'proxy' },
      {
        url: 'https://legacy.example.com',
        weight: 1,
        enabled: true,
        type: 'passthrough' as unknown as UpstreamServerConfig['type'],
      },
    ];
    const statusList = upstreamManager.getUpstreamServerStatusList(mixedServers);
    expect(statusList[0].type).toBe('direct');
    expect(statusList[1].type).toBe('proxy');
    expect(statusList[2].type).toBe('direct');
  });

  it('isolates a node after 3 consecutive failures and falls back to enabled pool if all are isolated', () => {
    upstreamManager.recordRequestResult(servers, 0, false, 502);
    upstreamManager.recordRequestResult(servers, 0, false, 502);
    upstreamManager.recordRequestResult(servers, 0, false, 502);

    const status = upstreamManager.getUpstreamServerStatusList(servers);
    expect(status[0].isIsolated).toBe(true);

    // Since node 0 is isolated, traffic goes to node 1
    const sel = upstreamManager.getUpstreamServer(servers, { model: 'claude-sonnet-4-5' });
    expect(sel.serverIndex).toBe(1);

    // Isolate node 1 as well: all enabled nodes isolated -> falls back to enabled pool safely
    upstreamManager.recordRequestResult(servers, 1, false, 503);
    upstreamManager.recordRequestResult(servers, 1, false, 503);
    upstreamManager.recordRequestResult(servers, 1, false, 503);

    const fallbackSel = upstreamManager.getUpstreamServer(servers, { model: 'gemini-2.5-pro' });
    expect([0, 1]).toContain(fallbackSel.serverIndex);
  });

  it('manages HALF-OPEN circuit breaker transitions: probe success resets, probe failure re-trips', () => {
    // 1. Trigger OPEN state with 3 consecutive failures
    upstreamManager.recordRequestResult(servers, 0, false, 502);
    upstreamManager.recordRequestResult(servers, 0, false, 502);
    upstreamManager.recordRequestResult(servers, 0, false, 502);
    expect(upstreamManager.isNodeIsolated(servers, 0)).toBe(true);

    // 2. Mock time forward past 180s cooldown
    const realDateNow = Date.now;
    try {
      const future = Date.now() + 180_001;
      Date.now = () => future;

      // 3. Node should now be eligible for HALF-OPEN probe
      expect(upstreamManager.isNodeIsolated(servers, 0)).toBe(false);

      // 4. If probe fails, it should immediately re-isolate (OPEN) without needing 3 failures
      upstreamManager.recordRequestResult(servers, 0, false, 502);
      expect(upstreamManager.isNodeIsolated(servers, 0)).toBe(true);

      // 5. Move time forward again past the second cooldown
      const future2 = future + 180_001;
      Date.now = () => future2;
      expect(upstreamManager.isNodeIsolated(servers, 0)).toBe(false);

      // 6. If probe succeeds, circuit breaker should close (consecutiveFailures reset to 0)
      upstreamManager.recordRequestResult(servers, 0, true);
      expect(upstreamManager.isNodeIsolated(servers, 0)).toBe(false);
      const status = upstreamManager.getUpstreamServerStatusList(servers);
      expect(status[0].isIsolated).toBe(false);
      expect(status[0].consecutiveFailures).toBe(0);
    } finally {
      Date.now = realDateNow;
    }
  });

  it('shares SWRR state across different models and model-less requests when candidate pool is identical (1:1 ratio)', () => {
    const equalServers: UpstreamServerConfig[] = [
      { url: 'https://node1.example.com', weight: 1, enabled: true, type: 'direct' },
      { url: 'https://node2.example.com', weight: 1, enabled: true, type: 'direct' },
    ];

    const picks = [
      upstreamManager.getUpstreamServer(equalServers, { model: 'gemini-3.8-flash-high' })
        .serverIndex,
      upstreamManager.getUpstreamServer(equalServers, { model: 'gemini-flash-lite-latest' })
        .serverIndex,
      upstreamManager.getUpstreamServer(equalServers).serverIndex,
      upstreamManager.getUpstreamServer(equalServers, { model: 'gemini-4-argon-high' }).serverIndex,
    ];

    expect(picks).toEqual([0, 1, 0, 1]);
  });

  it('randomizes initial node and API key offset on cold start while preserving strict round-robin within an isolate', () => {
    const equalServers: UpstreamServerConfig[] = [
      {
        url: 'https://node1.example.com',
        weight: 1,
        enabled: true,
        type: 'direct',
        apiKeys: ['k0', 'k1', 'k2'],
      },
      {
        url: 'https://node2.example.com',
        weight: 1,
        enabled: true,
        type: 'direct',
      },
    ];

    const randomSpy = vi.spyOn(Math, 'random');

    // Simulate Isolate A cold start with random=0.8 (selects index 1 for 2 nodes, key index 2 for 3 keys)
    randomSpy.mockReturnValue(0.8);
    upstreamManager.reset({ randomizeColdStart: true });

    const firstNode = upstreamManager.getUpstreamServer(equalServers, {
      model: 'gemini-3.8-flash-high',
    }).serverIndex;
    const secondNode = upstreamManager.getUpstreamServer(equalServers, {
      model: 'gemini-flash-lite-latest',
    }).serverIndex;
    expect([firstNode, secondNode]).toEqual([1, 0]);

    const keyPicks = [
      upstreamManager.pickApiKey(equalServers[0], 0, 'fallback'),
      upstreamManager.pickApiKey(equalServers[0], 0, 'fallback'),
      upstreamManager.pickApiKey(equalServers[0], 0, 'fallback'),
      upstreamManager.pickApiKey(equalServers[0], 0, 'fallback'),
    ];
    expect(keyPicks).toEqual(['k2', 'k0', 'k1', 'k2']);

    randomSpy.mockRestore();
  });

  it('returns original server config reference without cloning', () => {
    const serverNode: UpstreamServerConfig = {
      url: 'https://cached-node.example.com',
      weight: 1,
      enabled: true,
      type: 'direct',
    };
    const nodeList = [serverNode];

    const selection = upstreamManager.getUpstreamServer(nodeList, {
      model: 'claude-sonnet-4-5-high',
    });
    expect(selection.server).toBe(serverNode);
    expect(selection.serverIndex).toBe(0);
  });
});
