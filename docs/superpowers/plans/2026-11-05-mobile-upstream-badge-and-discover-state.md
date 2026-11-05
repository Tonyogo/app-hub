# Mobile Upstream Status Badge Simplification & Discover Sub-View Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Simplify the upstream node health status and mode badges on mobile viewports (`< 640px`) in `UpstreamNodesOverview.tsx` to match the compact size of the "Disabled (已禁用)" pill so node titles are never occluded, and preserve the active `discoverSubView` when switching between top-level tabs (`dashboard`, `logs`, `discover`).

**Architecture:** Extract tab-switch sub-view resolution into a pure helper `resolveNextDiscoverSubViewOnTabChange` in `ui/src/utils/mobileViewportHelper.ts` and wire it into `handleTabChange` in `ui/src/App.tsx` so switching away from `discover` to `dashboard` or `logs` retains `discoverSubView` (only resetting to `'hub'` when clicking `discover` while already on `discover`). In `ui/src/components/dashboard/UpstreamNodesOverview.tsx`, use responsive `sm:hidden` / `hidden sm:inline` spans on status pills and mode badges so mobile renders compact 2–3 character labels without icons or RTT suffixes, while desktop (`sm:` and above) retains the full icon, label, and latency display.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat design.

## Global Constraints

- **No `any` in New Code**: Use strict TypeScript types across all helpers and components.
- **Desktop Layout Preserved**: Desktop (`sm:` and above) must continue showing the status icon (`ShieldCheck` / `ShieldAlert`), full status label, RTT latency (`⚡{ms}ms` / `({ms}ms)`), and full mode badge (`代理模式 (Proxy)` / `直连模式 (Direct)`).
- **Compact Mobile Pill Parity**: On mobile (`< 640px`), all upstream node status pills must match the compact dimensions of the `已禁用` pill (`px-2.5 py-0.5 rounded-full text-xs font-medium` with a 2–3 char text label, no icon, and no latency text).

## Review Focus

1. **Discover Tab Switching Preserves Secondary View**: Navigating `discover (playground)` -> `dashboard` -> `discover` must keep `discoverSubView === 'playground'` (and similarly for `agentGroupChat` and `embeddedWeb` with `activeEmbeddedApp`).
2. **Clicking Active Discover Tab Resets to Hub**: When already on `activeTab === 'discover'` (e.g., inside `playground`), clicking the `discover` nav item again must return `discoverSubView` to `'hub'`.
3. **Mobile Node Name Visibility on 320px–390px Viewports**: Hiding status icons and RTT latency on `< sm` and shortening mode labels (`直连` / `代理`) and status labels (`在线` / `无探针` / `异常` / `熔断` / `探测中`) prevents Row 1 right-side pills from squeezing `node.name` to zero width.
4. **Re-probe Button Interactivity on Mobile**: Even with compact text on mobile, tapping the status pill on an enabled node must still trigger `onReprobe`.
5. **Bilingual i18n Completeness**: Both `zh.ts` and `en.ts` must define all new short status keys so TypeScript `Translations` type checking passes without errors.

---

### Task 1: Preserve Discover Sub-View Across Tab Switches

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts:116-156`
- Modify: `ui/src/App.tsx:41-48,338-356`
- Test: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Consumes: `MobileTabType`, `MobileDiscoverSubView` from `ui/src/utils/mobileViewportHelper.ts`
- Produces:
  - `resolveNextDiscoverSubViewOnTabChange(currentTab: MobileTabType, nextTab: MobileTabType, currentSubView: MobileDiscoverSubView): MobileDiscoverSubView`

- [x] **Step 1: Write the failing test in `tests/mobileViewportHelper.test.ts`**

Add unit tests in `tests/mobileViewportHelper.test.ts` testing `resolveNextDiscoverSubViewOnTabChange` and verifying `ui/src/App.tsx` uses it:

```typescript
  it('preserves discoverSubView when switching away to dashboard/logs and back to discover, only resetting to hub when clicking discover while already on discover', () => {
    // Switching from discover (playground) -> dashboard keeps playground
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'dashboard', 'playground')).toBe(
      'playground'
    );
    // Switching from dashboard -> discover keeps playground
    expect(resolveNextDiscoverSubViewOnTabChange('dashboard', 'discover', 'playground')).toBe(
      'playground'
    );
    // Switching from discover (agentGroupChat) -> logs -> discover keeps agentGroupChat
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'logs', 'agentGroupChat')).toBe(
      'agentGroupChat'
    );
    expect(resolveNextDiscoverSubViewOnTabChange('logs', 'discover', 'agentGroupChat')).toBe(
      'agentGroupChat'
    );
    // Clicking discover again while already on discover resets to hub
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'discover', 'playground')).toBe('hub');
    expect(resolveNextDiscoverSubViewOnTabChange('discover', 'discover', 'embeddedWeb')).toBe(
      'hub'
    );
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/mobileViewportHelper.test.ts`
Expected: FAIL (`resolveNextDiscoverSubViewOnTabChange is not a function`)

- [x] **Step 3: Implement `resolveNextDiscoverSubViewOnTabChange` in `ui/src/utils/mobileViewportHelper.ts` and wire into `ui/src/App.tsx`**

1. In `ui/src/utils/mobileViewportHelper.ts`, export:
   ```typescript
   export function resolveNextDiscoverSubViewOnTabChange(
     currentTab: MobileTabType,
     nextTab: MobileTabType,
     currentSubView: MobileDiscoverSubView
   ): MobileDiscoverSubView {
     if (nextTab === 'discover' && currentTab === 'discover') {
       return 'hub';
     }
     return currentSubView;
   }
   ```
2. In `ui/src/App.tsx`, import `resolveNextDiscoverSubViewOnTabChange` and update `handleTabChange`:
   ```typescript
   const handleTabChange = (tabId: TabType) => {
     setIsConfigModalOpen(false);
     setConfigModalInitialTab(undefined);
     setDiscoverSubView((prev) =>
       resolveNextDiscoverSubViewOnTabChange(activeTab, tabId, prev)
     );
     if (tabId !== 'logs') {
       setMobileLogDetailOpen(false);
     }
     setIsEmbeddedFullscreen(false);
     setActiveTab(tabId);
     localStorage.setItem('admin_active_tab', tabId);
   };
   ```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/mobileViewportHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/mobileViewportHelper.ts ui/src/App.tsx tests/mobileViewportHelper.test.ts
git commit -m "fix(ui): preserve active discover sub-view when switching across top-level tabs"
```

---

### Task 2: Simplify Mobile Upstream Node Health Status & Mode Badges

**Files:**
- Modify: `ui/src/i18n/locales/en.ts:240-260`
- Modify: `ui/src/i18n/locales/zh.ts:240-258`
- Modify: `ui/src/components/dashboard/UpstreamNodesOverview.tsx:130-235`
- Test: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Consumes: `resolveProbeNodeVisualState` from `ui/src/utils/upstreamNodeHelpers.ts`
- Produces: Compact mobile (`< sm`) status pills and mode badges in `UpstreamNodesOverview.tsx` matching the footprint of the `已禁用` badge

- [x] **Step 1: Add failing DOM invariant test in `tests/mobileViewportHelper.test.ts`**

In `tests/mobileViewportHelper.test.ts`, inside `describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', ...)`, add a test verifying `UpstreamNodesOverview.tsx` hides status icons and latency on mobile (`hidden sm:inline`) and renders compact short status/mode labels (`sm:hidden`):

```typescript
  it('ui/src/components/dashboard/UpstreamNodesOverview.tsx simplifies mobile node status and mode badges to compact size', () => {
    const overviewPath = path.resolve(
      __dirname,
      '../ui/src/components/dashboard/UpstreamNodesOverview.tsx'
    );
    const overviewCode = fs.readFileSync(overviewPath, 'utf-8');

    // Mode badge uses short label on mobile and full label on sm+
    expect(overviewCode).toContain("t('config.modeProxyShort'");
    expect(overviewCode).toContain("t('config.modeDirectShort'");

    // Status pills use compact mobile labels on <sm and hide icons/latency on mobile
    expect(overviewCode).toContain("t('dashboard.nodeHealthyOnlineShort'");
    expect(overviewCode).toContain("t('dashboard.probeNoHealthEndpointShort'");
    expect(overviewCode).toContain("t('dashboard.probeDownShort'");
    expect(overviewCode).toContain("t('dashboard.nodesIsolatedShort'");
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/mobileViewportHelper.test.ts`
Expected: FAIL (`expected overviewCode to contain "t('dashboard.nodeHealthyOnlineShort'"`)

- [x] **Step 3: Add compact i18n keys and update `UpstreamNodesOverview.tsx`**

1. In `ui/src/i18n/locales/en.ts` under `dashboard`, add:
   ```typescript
   nodeHealthyOnlineShort: 'Online',
   probeNoHealthEndpointShort: 'No Probe',
   probeDownShort: 'Error',
   nodesIsolatedShort: 'Isolated',
   ```
2. In `ui/src/i18n/locales/zh.ts` under `dashboard`, add:
   ```typescript
   nodeHealthyOnlineShort: '在线',
   probeNoHealthEndpointShort: '无探针',
   probeDownShort: '异常',
   nodesIsolatedShort: '熔断',
   ```
3. In `ui/src/components/dashboard/UpstreamNodesOverview.tsx`:
   - On Row 1 left side (`node.type` badge), render compact mode text on mobile (`< sm`) and full text on desktop (`sm:`):
     ```tsx
     <span className="sm:hidden">
       {node.type === 'proxy'
         ? t('config.modeProxyShort', '代理')
         : t('config.modeDirectShort', '直连')}
     </span>
     <span className="hidden sm:inline">
       {node.type === 'proxy'
         ? t('config.serverTypeProxy', '代理模式 (Proxy)')
         : t('config.serverTypeDirect', '直连模式 (Direct)')}
     </span>
     ```
   - On Row 1 right side (status pills):
     - For `isolated`, `probing`, `no_health_endpoint`, `down`, and `healthy` pills:
       - Hide the icon on mobile (`className="hidden sm:inline-block w-3.5 h-3.5 ..."` or `w-3 h-3` for `RefreshCw`).
       - Render `<span className="sm:hidden">{shortLabel}</span>` and `<span className="hidden sm:inline">{fullLabel}</span>`.
       - Hide the latency span on mobile (`className="hidden sm:inline text-[10px] font-mono opacity-80"`).
       - Use `space-x-0 sm:space-x-1.5` (or `gap-1.5`) so there is no extra left margin when the icon is hidden on mobile, giving every status badge the exact same compact size as `已禁用`.

- [x] **Step 4: Run full verification suite (`npm run check && npm run build`)**

Run: `npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all Vitest tests pass, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/i18n/locales/en.ts ui/src/i18n/locales/zh.ts ui/src/components/dashboard/UpstreamNodesOverview.tsx tests/mobileViewportHelper.test.ts docs/superpowers/plans/2026-11-05-mobile-upstream-badge-and-discover-state.md
git commit -m "fix(ui): simplify mobile upstream node status badges and preserve discover sub-view"
```
