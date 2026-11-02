# Fix Discover Apps Persistence & Eliminate KV Race Condition Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure Discover Hub configuration changes (adding, editing, deleting, reordering, or toggling visibility of apps) persist reliably across Cloudflare KV, local storage, tab switches, and page refreshes without being overwritten by concurrent KV writes or stale state snapshots.

**Architecture:** Unify `discoverApps` and `customWebApps` persistence into a single atomic `POST /api/admin/config` request inside `saveRemoteDiscoverApps`, backed by immediate `localStorage` caching (`discover_apps_cache` and `custom_discover_apps`) and automatic reconciliation in `mergeBuiltinDiscoverApps(existingApps, customWebApps)`. Eliminate the duplicate concurrent `/api/admin/config` call in `CustomWebAppModal.tsx`, remove the stale-cache `refreshApps()` overwrite in `DiscoverConfigModal.tsx`, and synchronize `cloudDiscoverApps` state upward to `App.tsx` across all Discover Hub and Embedded Web View actions.

**Tech Stack:** React 18, TypeScript, Vitest.

**Spec:** Approved in-chat Discover Hub Persistence & Race Condition Fix design (2026-11-02).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **Concurrent KV read-modify-write race condition:** `CustomWebAppModal` previously called `saveCustomWebApp(..., effectiveKey)` (which fired `POST /api/admin/config` with `{ customWebApps }`) at the exact same millisecond `DiscoverHubView` called `saveRemoteDiscoverApps` (which fired `POST /api/admin/config` with `{ discoverApps }`). The second request to finish overwrote the first in Cloudflare KV. `saveRemoteDiscoverApps` must atomically send `{ discoverApps: normalized, customWebApps: deriveCustomWebAppsFromDiscoverApps(normalized) }` in ONE request, and `CustomWebAppModal` must pass `{ skipRemoteSync: true }` to `saveCustomWebApp` / `deleteCustomWebApp` when `onSave` / `onDelete` handles persistence.
- **Historical orphaned `customWebApps` recovery:** If a user's KV config already has items in `customWebApps` that were lost from `discoverApps` due to the previous race condition, `mergeBuiltinDiscoverApps(existingApps, customWebApps)` must automatically merge any missing `customWebApps` items (by `id` or normalized `url`) into `discoverApps`.
- **Parent `cloudDiscoverApps` synchronization:** `App.tsx` passes `initialApps={cloudDiscoverApps}` to `DiscoverHubView`. Whenever `DiscoverHubView` or the Embedded Web View edit/delete modal updates apps, `setCloudDiscoverApps` in `App.tsx` must be updated immediately so navigating away and back never reverts to a stale `cloudDiscoverApps` snapshot.

---

### Task 1: Atomic Storage, Local Cache & Orphaned Custom App Reconciliation (`discoverAppsStorage.ts`, `customWebAppsStorage.ts`, `discoverAppsStorage.test.ts`)

**Files:**
- Modify: `ui/src/utils/discoverAppsStorage.ts`
- Modify: `ui/src/utils/customWebAppsStorage.ts`
- Modify: `tests/discoverAppsStorage.test.ts`

**Interfaces:**
- Produces in `ui/src/utils/discoverAppsStorage.ts`:
  - `export const DISCOVER_APPS_STORAGE_KEY = 'discover_apps_cache'`
  - `export function deriveCustomWebAppsFromDiscoverApps(apps: DiscoverAppItem[]): CustomWebAppItem[]`
  - `export function persistLocalDiscoverApps(apps: DiscoverAppItem[]): DiscoverAppItem[]`
  - `export function mergeBuiltinDiscoverApps(existingApps: DiscoverAppItem[], customWebApps?: CustomWebAppItem[]): DiscoverAppItem[]`
  - Updated `loadDiscoverApps(): DiscoverAppItem[]` (reads from `localStorage.getItem(DISCOVER_APPS_STORAGE_KEY)` if valid, else `DEFAULT_DISCOVER_APPS`)
  - Updated `saveRemoteDiscoverApps(apps: DiscoverAppItem[], adminKey?: string): Promise<boolean>` (persists locally via `persistLocalDiscoverApps` and sends both `discoverApps` and `customWebApps` in a single `POST /api/admin/config` request)
  - Updated `fetchRemoteDiscoverApps(adminKey?: string): Promise<DiscoverAppItem[]>` (passes both `data.config.discoverApps` and `data.config.customWebApps` to `mergeBuiltinDiscoverApps`, caches locally via `persistLocalDiscoverApps`, and falls back to `loadDiscoverApps()`)
- Produces in `ui/src/utils/customWebAppsStorage.ts`:
  - Updated `saveCustomWebApp(..., adminKey?: string, options?: { skipRemoteSync?: boolean }): CustomWebAppItem`
  - Updated `deleteCustomWebApp(id: string, adminKey?: string, options?: { skipRemoteSync?: boolean }): void`

- [x] **Step 1: Add unit tests in `tests/discoverAppsStorage.test.ts` for `deriveCustomWebAppsFromDiscoverApps`, `mergeBuiltinDiscoverApps` reconciliation, `persistLocalDiscoverApps`, and atomic `saveRemoteDiscoverApps`**

Add tests in `tests/discoverAppsStorage.test.ts`:
```ts
  it('derives customWebApps from discoverApps and reconciles orphaned customWebApps into mergeBuiltinDiscoverApps', () => {
    const baseDiscover: DiscoverAppItem[] = [...DEFAULT_BUILTIN_APPS];
    const orphanedCustom = [
      {
        id: 'app_orphan_1',
        name: 'Zashboard',
        url: 'https://zash.example.com',
        description: 'Dashboard',
        icon: 'Globe',
        color: 'from-blue-500 to-cyan-600',
        createdAt: 1700000000000,
      },
    ];

    const merged = mergeBuiltinDiscoverApps(baseDiscover, orphanedCustom);
    expect(merged).toHaveLength(2);
    expect(merged[1]).toMatchObject({
      id: 'app_orphan_1',
      type: 'custom',
      name: 'Zashboard',
      url: 'https://zash.example.com',
      enabled: true,
      order: 1,
    });

    const derived = deriveCustomWebAppsFromDiscoverApps(merged);
    expect(derived).toHaveLength(1);
    expect(derived[0]).toMatchObject({
      id: 'app_orphan_1',
      name: 'Zashboard',
      url: 'https://zash.example.com',
    });
  });

  it('atomically sends both discoverApps and derived customWebApps in a single POST /api/admin/config call', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const apps = upsertCustomAppInList(DEFAULT_BUILTIN_APPS, {
      id: 'app_atomic_1',
      name: 'GT Hub',
      url: 'https://gt.example.com',
    });

    const ok = await saveRemoteDiscoverApps(apps, 'secret-key');
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, reqInit] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/admin/config');
    const body = JSON.parse(reqInit.body);
    expect(body.discoverApps).toHaveLength(2);
    expect(body.customWebApps).toHaveLength(1);
    expect(body.customWebApps[0].id).toBe('app_atomic_1');

    vi.unstubAllGlobals();
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/discoverAppsStorage.test.ts`
Expected: FAIL (`deriveCustomWebAppsFromDiscoverApps is not a function`)

- [x] **Step 3: Implement atomic persistence, local caching, and reconciliation in `ui/src/utils/discoverAppsStorage.ts` and `ui/src/utils/customWebAppsStorage.ts`**

1. In `ui/src/utils/customWebAppsStorage.ts`:
   - Add optional `options?: { skipRemoteSync?: boolean }` parameter to `saveCustomWebApp` and `deleteCustomWebApp`. Only call `syncCustomWebAppsToRemote` when `adminKey && !options?.skipRemoteSync`.
2. In `ui/src/utils/discoverAppsStorage.ts`:
   - Import `CustomWebAppItem` from `../types/customWebApps` and `CUSTOM_WEB_APPS_STORAGE_KEY` from `./customWebAppsStorage`.
   - Implement `deriveCustomWebAppsFromDiscoverApps(apps: DiscoverAppItem[]): CustomWebAppItem[]`.
   - Implement `persistLocalDiscoverApps(apps: DiscoverAppItem[]): DiscoverAppItem[]` that writes `reindexApps(apps)` to `localStorage[DISCOVER_APPS_STORAGE_KEY]` and `deriveCustomWebAppsFromDiscoverApps(apps)` to `localStorage[CUSTOM_WEB_APPS_STORAGE_KEY]`.
   - Update `mergeBuiltinDiscoverApps(existingApps: DiscoverAppItem[], customWebApps?: CustomWebAppItem[]): DiscoverAppItem[]` so any item in `customWebApps` not already present in `result` (matched by `a.id === c.id` or normalized `a.url === c.url`) is appended as an enabled custom `DiscoverAppItem`.
   - Update `loadDiscoverApps()` to read and sanitize `localStorage[DISCOVER_APPS_STORAGE_KEY]` (and reconcile `localStorage[CUSTOM_WEB_APPS_STORAGE_KEY]`) before falling back to `[...DEFAULT_DISCOVER_APPS]`.
   - Update `saveRemoteDiscoverApps(apps: DiscoverAppItem[], adminKey?: string)` to call `persistLocalDiscoverApps(normalized)` first, then send `{ discoverApps: normalized, customWebApps: deriveCustomWebAppsFromDiscoverApps(normalized) }` in a single `POST /api/admin/config` request.
   - Update `fetchRemoteDiscoverApps(adminKey?: string)` to reconcile `data.config.discoverApps` and `data.config.customWebApps` via `mergeBuiltinDiscoverApps`, call `persistLocalDiscoverApps`, and return the merged list.

- [x] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/discoverAppsStorage.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/discoverAppsStorage.ts ui/src/utils/customWebAppsStorage.ts tests/discoverAppsStorage.test.ts
git commit -m "$(cat <<'EOF'
feat(discover): unify atomic discoverApps and customWebApps persistence and local caching

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Eliminate Duplicate Modal Sync, Remove Stale Re-Fetch & Synchronize `App.tsx` State (`CustomWebAppModal.tsx`, `DiscoverConfigModal.tsx`, `DiscoverHubView.tsx`, `App.tsx`, `discoverAppsStorage.test.ts`)

**Files:**
- Modify: `ui/src/components/CustomWebAppModal.tsx`
- Modify: `ui/src/components/DiscoverConfigModal.tsx`
- Modify: `ui/src/components/DiscoverHubView.tsx`
- Modify: `ui/src/App.tsx`
- Modify: `tests/discoverAppsStorage.test.ts`

**Interfaces:**
- In `ui/src/components/DiscoverHubView.tsx`:
  - Add optional `onAppsChange?: (apps: DiscoverAppItem[]) => void` to `DiscoverHubViewProps`.

- [x] **Step 1: Add structural assertions in `tests/discoverAppsStorage.test.ts`**

Add assertions in `tests/discoverAppsStorage.test.ts` verifying:
1. `CustomWebAppModal.tsx` passes `{ skipRemoteSync: true }` to `saveCustomWebApp` and `deleteCustomWebApp`.
2. `DiscoverHubView.tsx` accepts `onAppsChange` and invokes `onAppsChange` when saving, adding, or deleting apps.
3. `App.tsx` passes `onAppsChange={setCloudDiscoverApps}` to `DiscoverHubView` and reconciles `data.config.customWebApps` into `mergeBuiltinDiscoverApps`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/discoverAppsStorage.test.ts`
Expected: FAIL on `skipRemoteSync: true` and `onAppsChange={setCloudDiscoverApps}` assertions.

- [x] **Step 3: Update `CustomWebAppModal.tsx`, `DiscoverConfigModal.tsx`, `DiscoverHubView.tsx`, and `App.tsx`**

1. In `ui/src/components/CustomWebAppModal.tsx`:
   - Pass `{ skipRemoteSync: true }` as the 3rd argument to `saveCustomWebApp(..., effectiveKey, { skipRemoteSync: true })` and `deleteCustomWebApp(appToEdit.id, effectiveKey, { skipRemoteSync: true })` so the parent handler performs the single atomic `saveRemoteDiscoverApps` call.
2. In `ui/src/components/DiscoverConfigModal.tsx`:
   - In `handleMove`, `handleToggle`, `handleDelete`, and `handleReset`: when `onSaveApps` is provided, `await onSaveApps(updated)` and do NOT call `onAppsUpdated()` (which previously triggered an immediate `fetchRemoteDiscoverApps` that could overwrite the newly saved state with a stale cache). Only call `onAppsUpdated()` in the `else` branch when `onSaveApps` is not provided.
3. In `ui/src/components/DiscoverHubView.tsx`:
   - Add `onAppsChange?: (apps: DiscoverAppItem[]) => void` to `DiscoverHubViewProps`.
   - Create helper `applyAndSaveApps`:
     ```ts
     const applyAndSaveApps = async (nextApps: DiscoverAppItem[]) => {
       setApps(nextApps);
       onAppsChange?.(nextApps);
       await saveRemoteDiscoverApps(nextApps, adminKey);
     };
     ```
   - Use `applyAndSaveApps` in `handleSaveApps`, `handleSaveCustomApp`, and `handleDeleteCustomApp`.
   - When `fetchRemoteDiscoverApps(adminKey)` resolves in `useEffect`, also call `onAppsChange?.(remoteApps)`.
4. In `ui/src/App.tsx`:
   - Import `upsertCustomAppInList`, `deleteCustomAppInList`, `saveRemoteDiscoverApps`, and `persistLocalDiscoverApps` from `./utils/discoverAppsStorage`.
   - In `handleRefresh` and `verifyAuth`: when `data?.config` is received, compute:
     ```ts
     const mergedDiscover = mergeBuiltinDiscoverApps(
       Array.isArray(data.config.discoverApps) ? data.config.discoverApps : [],
       Array.isArray(data.config.customWebApps) ? data.config.customWebApps : undefined
     );
     persistLocalDiscoverApps(mergedDiscover);
     setCloudDiscoverApps(mergedDiscover);
     ```
   - Pass `onAppsChange={setCloudDiscoverApps}` to `<DiscoverHubView />`.
   - In the Embedded Web App edit modal (`<CustomWebAppModal ... />` in `App.tsx` around line 1440):
     - In `onSave={(saved) => ...}`: update `cloudDiscoverApps` via `upsertCustomAppInList(cloudDiscoverApps || loadDiscoverApps(), { ...saved, type: 'custom', enabled: true })`, call `setCloudDiscoverApps(updated)`, and call `void saveRemoteDiscoverApps(updated, adminKey)`.
     - In `onDelete={() => ...}`: update `cloudDiscoverApps` via `deleteCustomAppInList(cloudDiscoverApps || loadDiscoverApps(), activeEmbeddedApp.id)`, call `setCloudDiscoverApps(updated)`, and call `void saveRemoteDiscoverApps(updated, adminKey)`.

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/CustomWebAppModal.tsx ui/src/components/DiscoverConfigModal.tsx ui/src/components/DiscoverHubView.tsx ui/src/App.tsx tests/discoverAppsStorage.test.ts docs/superpowers/plans/2026-11-02-fix-discover-apps-persistence.md
git commit -m "$(cat <<'EOF'
fix(discover): eliminate concurrent KV config race and sync cloudDiscoverApps state across views

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
