# Embedded Sub-App Unified Authentication (SSO) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable opt-in unified authentication (`useGateway`) for embedded custom web apps by combining initial URL `#hash` credential injection with origin-verified `postMessage` (`app-hub:auth-request` / `app-hub:auth-init`) synchronization.

**Architecture:** Extend `themeHelpers.ts` with pure URL hash injection (`#admin_key=...`), target-origin resolution, and typed `postMessage` protocol helpers (`app-hub:auth-init` / `app-hub:auth-request`). Update `customWebAppsStorage.ts` and `discoverAppsStorage.ts` to preserve `useGateway` across local and remote storage, add an opt-in SSO switch in `CustomWebAppModal.tsx`, and wire `EmbeddedWebView.tsx` to inject `#admin_key` and respond to `app-hub:auth-request` messages strictly for matching origins.

**Tech Stack:** React 18, TypeScript 5, Tailwind CSS, Vitest.

**Spec:** Approved in-chat bounded design for combined Scheme 1 (`postMessage` handshake) + Scheme 2 (URL `#hash` injection).

## Global Constraints

- **TypeScript Strictness**: Zero new `any` in `src/` or `ui/src/`. All new helper functions and component props must have explicit types.
- **Opt-In Credential Passing**: Credentials (`adminKey`) must ONLY be injected into the URL hash or sent via `postMessage` when `app.useGateway === true` and `adminKey.trim()` is non-empty.
- **Fragment-Only URL Injection**: Never place `admin_key` in the URL query string (`?search`); always place it in the URL fragment (`#hash`) so it is never sent in HTTP requests or `Referer` headers.
- **Strict Target Origin on `postMessage`**: `app-hub:auth-init` messages containing `adminKey` must use the resolved `new URL(app.url).origin` as `targetOrigin`, never `'*'`. Incoming `app-hub:auth-request` messages must verify `event.origin === targetOrigin` and `event.source === iframeRef.current?.contentWindow`.

## Review Focus

1. **SPA Hash Route Preservation**: When `app.url` already contains a hash route such as `https://sub.example.com/#/setup?host=1`, injecting `admin_key` must produce `https://sub.example.com/?theme=light&colorScheme=light#/setup?host=1&admin_key=...` without clobbering the `#/setup` path or existing hash parameters.
2. **Default Opt-Out Safety**: When `useGateway` is `false` or `undefined`, `buildEmbeddedThemeUrl` must not append `admin_key` even if `adminKey` is provided.
3. **Origin Spoofing Protection**: `EmbeddedWebView` must ignore `app-hub:auth-request` messages if `event.origin !== targetOrigin` or if `app.useGateway` is not enabled.
4. **Storage Round-Trip Fidelity**: Creating or editing a custom app with `useGateway: true` (or toggling it back to `false`) in `CustomWebAppModal` and `DiscoverHubView` must persist `useGateway` in both `discoverApps` and derived `customWebApps`.
5. **Invalid URL Resilience**: `resolveEmbeddedTargetOrigin` must return `null` rather than throwing when given an empty or malformed URL string.

---

### Task 1: Embedded URL `#hash` Injection & `postMessage` SSO Protocol Helpers

**Files:**
- Modify: `ui/src/theme/themeHelpers.ts`
- Test: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Produces in `ui/src/theme/themeHelpers.ts`:
  - `export interface EmbeddedUrlOptions { adminKey?: string; useGateway?: boolean; }`
  - `export interface EmbeddedAuthMessage { type: 'app-hub:auth-init'; adminKey: string; theme: ResolvedTheme; colorScheme: ResolvedTheme; colorMode: ResolvedTheme; isDark: boolean; }`
  - `export function buildEmbeddedThemeUrl(rawUrl: string, resolvedTheme: ResolvedTheme, baseOrigin?: string, options?: EmbeddedUrlOptions): string`
  - `export function resolveEmbeddedTargetOrigin(rawUrl: string, baseOrigin?: string): string | null`
  - `export function createEmbeddedAuthMessage(resolvedTheme: ResolvedTheme, adminKey: string): EmbeddedAuthMessage`
  - `export function isEmbeddedAuthRequest(data: unknown): boolean`

- [x] **Step 1: Write failing tests in `tests/lightThemeTokens.test.ts`**

Import `resolveEmbeddedTargetOrigin`, `createEmbeddedAuthMessage`, and `isEmbeddedAuthRequest` from `../ui/src/theme/themeHelpers` in `tests/lightThemeTokens.test.ts` and add a new test block:

```typescript
  it('injects #admin_key in buildEmbeddedThemeUrl only when useGateway is enabled and validates postMessage SSO helpers', () => {
    // 1. Default (useGateway omitted or false) does not inject admin_key
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com', 'dark', undefined, {
        adminKey: 'app-hub',
        useGateway: false,
      })
    ).toBe('https://gt.example.com/?theme=dark&colorScheme=dark');

    // 2. Plain URL with useGateway=true injects #admin_key
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com', 'dark', undefined, {
        adminKey: 'my secret+key',
        useGateway: true,
      })
    ).toBe('https://gt.example.com/?theme=dark&colorScheme=dark#admin_key=my+secret%2Bkey');

    // 3. SPA hash route without query params (#/dashboard)
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com/#/dashboard', 'light', undefined, {
        adminKey: 'app-hub',
        useGateway: true,
      })
    ).toBe('https://gt.example.com/?theme=light&colorScheme=light#/dashboard?admin_key=app-hub');

    // 4. SPA hash route with existing query params (#/setup?host=1)
    expect(
      buildEmbeddedThemeUrl('https://gt.example.com/#/setup?host=1', 'light', undefined, {
        adminKey: 'app-hub',
        useGateway: true,
      })
    ).toBe(
      'https://gt.example.com/?theme=light&colorScheme=light#/setup?host=1&admin_key=app-hub'
    );

    // 5. Target origin resolution
    expect(resolveEmbeddedTargetOrigin('https://gt.example.com/ui/index.html')).toBe(
      'https://gt.example.com'
    );
    expect(resolveEmbeddedTargetOrigin('/local-sub-app', 'https://hub.example.com')).toBe(
      'https://hub.example.com'
    );
    expect(resolveEmbeddedTargetOrigin('')).toBeNull();

    // 6. Auth message creation & request type guard
    expect(createEmbeddedAuthMessage('dark', 'app-hub')).toEqual({
      type: 'app-hub:auth-init',
      adminKey: 'app-hub',
      theme: 'dark',
      colorScheme: 'dark',
      colorMode: 'dark',
      isDark: true,
    });
    expect(isEmbeddedAuthRequest({ type: 'app-hub:auth-request' })).toBe(true);
    expect(isEmbeddedAuthRequest({ type: 'theme-change' })).toBe(false);
    expect(isEmbeddedAuthRequest(null)).toBe(false);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: FAIL (`resolveEmbeddedTargetOrigin is not a function` / hash assertion mismatch).

- [x] **Step 3: Implement URL hash injection and SSO helpers in `ui/src/theme/themeHelpers.ts`**

Add `EmbeddedUrlOptions`, `EmbeddedAuthMessage`, `resolveEmbeddedTargetOrigin`, `createEmbeddedAuthMessage`, `isEmbeddedAuthRequest`, and update `buildEmbeddedThemeUrl` in `ui/src/theme/themeHelpers.ts`:

```typescript
export interface EmbeddedUrlOptions {
  adminKey?: string;
  useGateway?: boolean;
}

export interface EmbeddedAuthMessage {
  type: 'app-hub:auth-init';
  adminKey: string;
  theme: ResolvedTheme;
  colorScheme: ResolvedTheme;
  colorMode: ResolvedTheme;
  isDark: boolean;
}

function appendHashParam(rawHash: string, key: string, value: string): string {
  const content = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!content) {
    const params = new URLSearchParams();
    params.set(key, value);
    return `#${params.toString()}`;
  }
  if (content.startsWith('/') || content.includes('?')) {
    const qIdx = content.indexOf('?');
    const routePart = qIdx !== -1 ? content.slice(0, qIdx) : content;
    const queryPart = qIdx !== -1 ? content.slice(qIdx + 1) : '';
    const params = new URLSearchParams(queryPart);
    params.set(key, value);
    return `#${routePart}?${params.toString()}`;
  }
  const params = new URLSearchParams(content);
  params.set(key, value);
  return `#${params.toString()}`;
}
```

In `buildEmbeddedThemeUrl`, when `options?.useGateway && options?.adminKey?.trim()`, set `parsed.hash = appendHashParam(parsed.hash, 'admin_key', options.adminKey.trim())`.
In `resolveEmbeddedTargetOrigin(rawUrl: string, baseOrigin?: string): string | null`, return `parsed.origin` when `parsed.protocol === 'http:' || parsed.protocol === 'https:'`, otherwise `null`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/theme/themeHelpers.ts tests/lightThemeTokens.test.ts
git commit -m "feat(ui): add embedded URL #admin_key injection and postMessage SSO helpers"
```

---

### Task 2: Persist `useGateway` Across Custom & Discover App Storage

**Files:**
- Modify: `ui/src/utils/customWebAppsStorage.ts`
- Modify: `ui/src/utils/discoverAppsStorage.ts`
- Test: `tests/discoverAppsStorage.test.ts`

**Interfaces:**
- Preserves `useGateway?: boolean` in:
  - `saveCustomWebApp` (`ui/src/utils/customWebAppsStorage.ts`)
  - `upsertCustomAppInList` and `mergeBuiltinDiscoverApps` (`ui/src/utils/discoverAppsStorage.ts`)

- [x] **Step 1: Write failing test in `tests/discoverAppsStorage.test.ts`**

Add a test in `tests/discoverAppsStorage.test.ts` verifying `useGateway` is preserved when creating, updating, and deriving custom apps:

```typescript
  it('preserves useGateway flag when creating, updating, and deriving custom web apps', () => {
    let list = upsertCustomAppInList(DEFAULT_BUILTIN_APPS, {
      id: 'app_sso_1',
      name: 'SSO Sub App',
      url: 'https://sso.example.com',
      useGateway: true,
    });
    const created = list.find((a) => a.id === 'app_sso_1');
    expect(created?.useGateway).toBe(true);

    const derived = deriveCustomWebAppsFromDiscoverApps(list);
    expect(derived[0].useGateway).toBe(true);

    // Toggling useGateway to false updates the item
    list = upsertCustomAppInList(list, {
      id: 'app_sso_1',
      name: 'SSO Sub App',
      url: 'https://sso.example.com',
      useGateway: false,
    });
    expect(list.find((a) => a.id === 'app_sso_1')?.useGateway).toBe(false);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discoverAppsStorage.test.ts`
Expected: FAIL (`expected undefined to be true` on `created?.useGateway`).

- [x] **Step 3: Update `discoverAppsStorage.ts` and `customWebAppsStorage.ts` to persist `useGateway`**

1. In `ui/src/utils/discoverAppsStorage.ts` (`upsertCustomAppInList`), include `...(app.useGateway !== undefined ? { useGateway: Boolean(app.useGateway) } : {})` when constructing `newItem` and when updating `list[index]`.
2. In `ui/src/utils/customWebAppsStorage.ts` (`saveCustomWebApp`), include `...(app.useGateway !== undefined ? { useGateway: Boolean(app.useGateway) } : {})` when creating or updating `targetItem`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/discoverAppsStorage.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/customWebAppsStorage.ts ui/src/utils/discoverAppsStorage.ts tests/discoverAppsStorage.test.ts
git commit -m "feat(ui): persist useGateway flag across discover and custom app storage"
```

---

### Task 3: Wire SSO Toggle in `CustomWebAppModal` and Handshake in `EmbeddedWebView` & `App`

**Files:**
- Modify: `ui/src/components/CustomWebAppModal.tsx`
- Modify: `ui/src/components/DiscoverHubView.tsx`
- Modify: `ui/src/components/EmbeddedWebView.tsx`
- Modify: `ui/src/App.tsx`
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Test: `tests/lightThemeTokens.test.ts`

**Interfaces:**
- Consumes from `ui/src/theme/themeHelpers.ts`:
  - `buildEmbeddedThemeUrl`, `createEmbeddedThemeMessage`, `createEmbeddedAuthMessage`, `resolveEmbeddedTargetOrigin`, `isEmbeddedAuthRequest`
- Modifies `EmbeddedWebViewProps` in `ui/src/components/EmbeddedWebView.tsx`:
  - Adds `adminKey?: string;`

- [x] **Step 1: Write failing test in `tests/lightThemeTokens.test.ts`**

Update the component wiring test in `tests/lightThemeTokens.test.ts` to assert that `EmbeddedWebView.tsx`, `CustomWebAppModal.tsx`, `DiscoverHubView.tsx`, and `App.tsx` wire `useGateway`, `adminKey`, `createEmbeddedAuthMessage`, and `isEmbeddedAuthRequest`:

```typescript
    const customAppModalCode = fs.readFileSync(
      path.resolve(__dirname, '../ui/src/components/CustomWebAppModal.tsx'),
      'utf-8'
    );
    expect(embeddedViewCode).toContain('createEmbeddedAuthMessage');
    expect(embeddedViewCode).toContain('isEmbeddedAuthRequest');
    expect(embeddedViewCode).toContain('resolveEmbeddedTargetOrigin');
    expect(customAppModalCode).toContain('useGateway');
    expect(customAppModalCode).toContain('app-sso-toggle');
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lightThemeTokens.test.ts`
Expected: FAIL (`expected embeddedViewCode to contain 'createEmbeddedAuthMessage'`).

- [x] **Step 3: Implement UI toggle, i18n strings, and `EmbeddedWebView` handshake**

1. In `ui/src/i18n/locales/zh.ts` (`discover` section) and `ui/src/i18n/locales/en.ts` (`discover` section), add:
   - `zh.ts`:
     ```typescript
     useGatewayLabel: '透传系统认证凭证 (免登接入)',
     useGatewayDesc: '开启后通过 URL Hash 与安全 postMessage 自动向子应用同步当前管理员密钥',
     ```
   - `en.ts`:
     ```typescript
     useGatewayLabel: 'Pass System Auth Credentials (SSO)',
     useGatewayDesc: 'Automatically sync admin secret key to this sub-app via URL Hash and origin-verified postMessage',
     ```
2. In `ui/src/components/CustomWebAppModal.tsx`:
   - Add `const [useGateway, setUseGateway] = useState(false);`, initialize from `Boolean(appToEdit?.useGateway)` on open, pass `useGateway` into `saveCustomWebApp(...)`, and render a toggle button with `data-testid="app-sso-toggle"` displaying `t('discover.useGatewayLabel')` and `t('discover.useGatewayDesc')`.
3. In `ui/src/components/DiscoverHubView.tsx`:
   - Include `useGateway: app.useGateway` in `handleLaunchApp` and `handleOpenEditCustomApp`, and `useGateway: savedApp.useGateway` in `handleSaveCustomApp`.
4. In `ui/src/components/EmbeddedWebView.tsx`:
   - Accept `adminKey?: string` in `EmbeddedWebViewProps`.
   - Pass `{ adminKey, useGateway: app.useGateway }` as the 4th argument to `buildEmbeddedThemeUrl` in `initialThemedUrl`.
   - Compute `const targetOrigin = useMemo(() => resolveEmbeddedTargetOrigin(app.url), [app.url]);`.
   - Create a `syncIframeState` callback that posts `createEmbeddedThemeMessage(resolvedTheme)` to `targetOrigin || '*'` and, when `app.useGateway && adminKey?.trim() && targetOrigin`, posts `createEmbeddedAuthMessage(resolvedTheme, adminKey.trim())` strictly to `targetOrigin`.
   - Invoke `syncIframeState` in `handleIframeLoad`, in a `useEffect` watching `[resolvedTheme, adminKey, app.useGateway, targetOrigin]`, and in a `window` `'message'` listener when `event.origin === targetOrigin && event.source === iframeRef.current?.contentWindow && isEmbeddedAuthRequest(event.data)`.
5. In `ui/src/App.tsx`:
   - Pass `adminKey={adminKey}` to `<EmbeddedWebView ... />`.

- [x] **Step 4: Run full verification suite**

Run: `npm run format && npm run check && npm run build`
Expected: All test suites pass, zero TypeScript errors, Prettier clean, Vite production build succeeds.

- [x] **Step 5: Commit**

```bash
git add ui/src/components/CustomWebAppModal.tsx ui/src/components/DiscoverHubView.tsx ui/src/components/EmbeddedWebView.tsx ui/src/App.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/lightThemeTokens.test.ts
git commit -m "feat(ui): wire SSO auth toggle and postMessage handshake for embedded web apps"
```
