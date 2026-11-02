# Upstream SWRR Load Balancing & API Key Pool Rotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate Node 0 traffic skew and `apiKeys[0]` hot-spotting across Cloudflare Workers isolates by unifying SWRR scheduling state per candidate pool and randomizing cold-start rotation offsets.

**Architecture:** `UpstreamManager` groups SWRR state by candidate-pool signature (`pool:<index>:<weight>,...`) instead of per-model name so requests across `count_tokens`, `/v1/models`, and model aliases share a single rotation sequence when targeting the same server pool. Both `UpstreamManager` (SWRR candidate traversal and `pickApiKey`) and `DirectPreprocessor` (`getModelMappingInfo` multi-target rotation) initialize cold-start offsets randomly in new isolate instances while keeping `reset()` / `resetCounters()` deterministic by default for existing unit tests. `adminRoutes` `/probe` uses `upstreamManager.pickApiKey` instead of hardcoding `server.apiKeys[0]`.

**Tech Stack:** TypeScript, Cloudflare Workers, Hono, Vitest

**Spec:** In-chat bounded design approved in session (2026-11-02)

## Global Constraints

- Never persist durable business state in KV/D1 during synchronous request routing; preserve zero-blocking TTFB.
- Absolute prohibition of `any` in new code; all public methods must declare explicit return types.
- Do not weaken or modify existing unit test assertions in `tests/`.

## Review Focus

- Mixed-model requests (`claude-sonnet-4-5`, `gemini-flash-lite-latest` for `count_tokens`, and model-less `/v1/models`) against two `1:1` nodes must alternate `0, 1, 0, 1` instead of resetting to `0` on each model name.
- Subset candidate pools (where a model is only supported by a subset of nodes) must remain isolated from the full-cluster SWRR state.
- Cold-start isolate instances (`new UpstreamManager()` or `reset({ randomizeColdStart: true })`) must distribute initial 1:1 node picks and initial `pickApiKey` selections across all candidates/keys rather than pinning index `0`.
- Sequential `pickApiKey` calls within a single isolate must cycle through all $N$ keys without repeating until the full pool of $N$ keys is exhausted.
- Admin health probe (`GET /api/admin/probe`) on a node with multiple `apiKeys` must rotate keys via `upstreamManager.pickApiKey` rather than always using `apiKeys[0]`.

---

### Task 1: Unify Candidate-Pool SWRR State & Cold-Start Offset in `UpstreamManager`

**Files:**
- Modify: `src/services/upstreamManager.ts:1-334`
- Test: `tests/upstreamManager.test.ts`

**Interfaces:**
- Produces:
  - `new UpstreamManager(options?: { randomizeColdStart?: boolean })` (defaults to `randomizeColdStart = true`)
  - `upstreamManager.reset(options?: { randomizeColdStart?: boolean }): void` (defaults to `randomizeColdStart = false` for deterministic unit tests)
  - `upstreamManager.getUpstreamServer(servers: UpstreamServerConfig[], options?: ...): UpstreamServerSelection`
  - `upstreamManager.pickApiKey(server: UpstreamServerConfig | undefined, serverIndex: number, fallbackClientKey: string): string`

- [x] **Step 1: Add failing tests in `tests/upstreamManager.test.ts` for cross-model 1:1 SWRR sharing and cold-start randomization**

Append the following tests to `tests/upstreamManager.test.ts`:

```ts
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
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/upstreamManager.test.ts`
Expected: FAIL (`picks` is `[0, 0, 0, 0]` instead of `[0, 1, 0, 1]`).

- [x] **Step 3: Implement candidate-pool state key, rotationOffset, and cold-start key counter offset in `src/services/upstreamManager.ts`**

Update `WeightedSchedulerState` and `UpstreamManager` in `src/services/upstreamManager.ts`:
- Add `rotationOffset: number` to `WeightedSchedulerState`.
- Add `private randomizeColdStart: boolean;` initialized in `constructor(options?: { randomizeColdStart?: boolean })` to `options?.randomizeColdStart ?? true`.
- Update `reset(options?: { randomizeColdStart?: boolean }): void` to set `this.randomizeColdStart = options?.randomizeColdStart ?? false`.
- In `pickApiKey`: when `!this.keyCounters.has(serverIndex)`, initialize `counter` to `this.randomizeColdStart ? Math.floor(Math.random() * len) : 0`, then store `(counter + 1) % len`.
- In `getOrCreatePoolState(poolKey: string, candidateCount: number): WeightedSchedulerState`: initialize `rotationOffset` to `this.randomizeColdStart && candidateCount > 1 ? Math.floor(Math.random() * candidateCount) : 0`.
- In `getUpstreamServer`: compute `const poolKey = 'pool:' + candidates.map((c) => `${c.serverIndex}:${c.weight || 1}`).join(',');` and traverse `candidates` starting from `state.rotationOffset % candidates.length`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/upstreamManager.test.ts`
Expected: PASS (all 6 tests pass).

- [x] **Step 5: Commit**

```bash
git add src/services/upstreamManager.ts tests/upstreamManager.test.ts
git commit -m "fix(upstream): share SWRR state per candidate pool and randomize cold-start offsets"
```

---

### Task 2: Cold-Start Random Offset for Multi-Target Model Mapping & Admin Health Probe Key Rotation

**Files:**
- Modify: `src/services/directPreprocessor.ts:12-64`
- Modify: `src/routes/adminRoutes.ts:114-121`
- Test: `tests/directPreprocessor.test.ts`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `upstreamManager.pickApiKey(server, serverIndex, fallbackClientKey)` from Task 1
- Produces:
  - `new DirectPreprocessor(options?: { randomizeColdStart?: boolean })` (defaults to `randomizeColdStart = true`)
  - `directPreprocessor.resetCounters(options?: { randomizeColdStart?: boolean }): void` (defaults to `randomizeColdStart = false`)

- [x] **Step 1: Write failing tests in `tests/directPreprocessor.test.ts` and `tests/workerRoutes.test.ts`**

Append to `tests/directPreprocessor.test.ts`:
```ts
  it('randomizes initial target model offset on cold start and rotates sequentially', async () => {
    const cfg = await configManager.getConfig({
      MODEL_MAPPINGS: JSON.stringify({
        'claude-sonnet': {
          targets: ['target-a', 'target-b', 'target-c'],
        },
      }),
    });

    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.7);
    directPreprocessor.resetCounters({ randomizeColdStart: true });

    const first = directPreprocessor.getModelMappingInfo('claude-sonnet', cfg, true).targetModel;
    const second = directPreprocessor.getModelMappingInfo('claude-sonnet', cfg, true).targetModel;
    const third = directPreprocessor.getModelMappingInfo('claude-sonnet', cfg, true).targetModel;

    expect([first, second, third]).toEqual(['target-c', 'target-a', 'target-b']);
    randomSpy.mockRestore();
  });
```

Append to the `/api/admin/probe` test or add a test in `tests/workerRoutes.test.ts`:
```ts
  it('rotates upstream node apiKeys across GET /api/admin/probe requests instead of pinning apiKeys[0]', async () => {
    const multiKeyEnv = {
      ...env,
      GEMINI_BASE_URL: 'https://upstream.example.com#name=Primary&keys=key-alpha|key-beta',
    };
    const usedAuthHeaders: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      usedAuthHeaders.push(headers['x-api-key'] || '');
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      multiKeyEnv
    );
    await app.request(
      'http://localhost/api/admin/probe?force=1',
      { headers: { 'x-admin-key': 'secret-admin-key' } },
      multiKeyEnv
    );

    expect(usedAuthHeaders).toEqual(['key-alpha', 'key-beta']);
  });
```

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/directPreprocessor.test.ts tests/workerRoutes.test.ts`
Expected: FAIL (`usedAuthHeaders` is `['key-alpha', 'key-alpha']` and `resetCounters` does not support `randomizeColdStart`).

- [x] **Step 3: Implement cold-start offset in `src/services/directPreprocessor.ts` and key rotation in `src/routes/adminRoutes.ts`**

1. In `src/services/directPreprocessor.ts`:
   - Add `private randomizeColdStart: boolean;` initialized in `constructor(options?: { randomizeColdStart?: boolean })` to `options?.randomizeColdStart ?? true`.
   - Update `resetCounters(options?: { randomizeColdStart?: boolean }): void` to set `this.randomizeColdStart = options?.randomizeColdStart ?? false`.
   - In `getModelMappingInfo`, when `!this.roundRobinCounters.has(rawModel)`, initialize `counter` to `this.randomizeColdStart ? Math.floor(Math.random() * len) : 0`, and when `advanceCounter` is true, store `(counter + 1) % len`.
2. In `src/routes/adminRoutes.ts`:
   - Replace `const apiKey = server.apiKeys[0];` with `const apiKey = upstreamManager.pickApiKey(server, serverIndex, '');`.

- [x] **Step 4: Run full verification pipeline**

Run: `npm run check`
Expected: `npm run typecheck`, `npm run format:check`, and `vitest run` all pass with 0 errors.

- [x] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts src/routes/adminRoutes.ts tests/directPreprocessor.test.ts tests/workerRoutes.test.ts
git commit -m "fix(routing): randomize cold-start model mapping counter and rotate probe API keys"
```
