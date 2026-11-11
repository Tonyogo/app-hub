# `app-limitup` & `gt-hub` Unified Authentication (SSO) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable seamless single sign-on (SSO) in `/Users/yogo/github/app-limitup` and `/Users/yogo/github/gt-hub` when embedded inside `app-hub`, supporting both Scheme 2 (URL `#admin_key` fragment injection with immediate URL scrubbing) and Scheme 1 (`app-hub:auth-request` / `app-hub:auth-init` `postMessage` handshake).

**Architecture:** In `app-limitup` (`/Users/yogo/github/app-limitup/ui/src/api/auth.api.ts`, `ui/src/App.tsx`, `ui/src/theme/themeHelpers.ts`), add `consumeHashAdminKey`, `parseAuthInitMessage`, and `requestParentAuth` to extract and scrub `#admin_key` from the URL hash while preserving tab hashes (`#review`, `#active`, `#search`, `#upload`), and listen for `app-hub:auth-init` messages. In `gt-hub` (`/Users/yogo/github/gt-hub/frontend/src/auth/AuthContext.tsx`), add `consumeHashAdminKey`, `parseAuthMessage`, and `requestParentAuth` so `AuthProvider` automatically persists incoming credentials to `localStorage.setItem('admin_secret_key', key)` and re-verifies `/api/auth/status`.

**Tech Stack:** React 18, TypeScript 5, Vitest (`app-limitup`), Jest (`gt-hub`).

**Spec:** Approved in-chat design for combined Scheme 1 (`postMessage` handshake) + Scheme 2 (URL `#hash` injection).

## Global Constraints

- **Immediate URL Scrubbing**: After extracting `admin_key` from `window.location.hash`, both sub-apps must immediately call `window.history.replaceState` to remove `admin_key` from the browser address bar while preserving any existing route hash (such as `#review` or `#/setup?host=1`).
- **Backwards Compatibility**: Standalone login, logout, and existing `localStorage` keys (`limitup_admin_key` in `app-limitup`, `admin_secret_key` in `gt-hub`) must remain unchanged.
- **Zero New `any` in Strict TypeScript**: Maintain clean types across both repositories.

---

### Task 1: Implement Unified SSO in `/Users/yogo/github/app-limitup`

**Files:**
- Modify: `/Users/yogo/github/app-limitup/ui/src/api/auth.api.ts`
- Modify: `/Users/yogo/github/app-limitup/ui/src/theme/themeHelpers.ts`
- Modify: `/Users/yogo/github/app-limitup/ui/src/App.tsx`
- Test: `/Users/yogo/github/app-limitup/tests/auth.test.ts`
- Test: `/Users/yogo/github/app-limitup/tests/theme.test.ts`

- [x] **Step 1: Add `consumeHashAdminKey`, `parseAuthInitMessage`, and `requestParentAuth` in `/Users/yogo/github/app-limitup/ui/src/api/auth.api.ts`**

```typescript
export interface MinimalHistoryWindowLike {
  location?: {
    pathname?: string;
    search?: string;
    hash?: string;
  };
  history?: {
    replaceState?: (data: unknown, unused: string, url?: string | URL | null) => void;
  };
  parent?: {
    postMessage?: (message: unknown, targetOrigin: string) => void;
  } | null;
}

export function consumeHashAdminKey(
  win?: MinimalHistoryWindowLike | null,
  storage?: { setItem(key: string, value: string): void } | null,
): string | null {
  const targetWin =
    win !== undefined
      ? win
      : typeof window !== 'undefined'
        ? (window as unknown as MinimalHistoryWindowLike)
        : null;
  const rawHash = targetWin?.location?.hash || '';
  if (!rawHash || !rawHash.includes('admin_key=')) return null;

  const content = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const qIdx = content.indexOf('?');
  const hasRoutePrefix = content.startsWith('/') || qIdx !== -1;

  const routePart = hasRoutePrefix ? (qIdx !== -1 ? content.slice(0, qIdx) : content) : '';
  const queryPart = hasRoutePrefix ? (qIdx !== -1 ? content.slice(qIdx + 1) : '') : content;

  const params = new URLSearchParams(queryPart);
  const rawKey = params.get('admin_key');
  if (!rawKey || !rawKey.trim()) return null;

  const trimmedKey = rawKey.trim();
  const targetStorage =
    storage !== undefined ? storage : typeof localStorage !== 'undefined' ? localStorage : null;
  if (targetStorage) {
    try {
      targetStorage.setItem(ADMIN_KEY_STORAGE_KEY, trimmedKey);
    } catch {
      // Ignore storage quota/security errors
    }
  }

  params.delete('admin_key');
  const remainingQuery = params.toString();
  let nextHash = '';
  if (hasRoutePrefix) {
    nextHash = remainingQuery ? `#${routePart}?${remainingQuery}` : routePart ? `#${routePart}` : '';
  } else {
    nextHash = remainingQuery ? `#${remainingQuery}` : '';
  }

  try {
    const pathname = targetWin?.location?.pathname || '/';
    const search = targetWin?.location?.search || '';
    targetWin?.history?.replaceState?.(null, '', `${pathname}${search}${nextHash}`);
  } catch {
    // Ignore history API errors
  }

  return trimmedKey;
}

export function parseAuthInitMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const payload = data as Record<string, unknown>;
  if (payload.type !== 'app-hub:auth-init') return null;
  if (typeof payload.adminKey === 'string' && payload.adminKey.trim()) {
    return payload.adminKey.trim();
  }
  return null;
}

export function requestParentAuth(win?: MinimalHistoryWindowLike | null): boolean {
  const targetWin =
    win !== undefined
      ? win
      : typeof window !== 'undefined'
        ? (window as unknown as MinimalHistoryWindowLike)
        : null;
  try {
    if (
      targetWin?.parent &&
      targetWin.parent !== targetWin &&
      typeof targetWin.parent.postMessage === 'function'
    ) {
      targetWin.parent.postMessage({ type: 'app-hub:auth-request' }, '*');
      return true;
    }
  } catch {
    // Ignore cross-origin errors
  }
  return false;
}
```

- [x] **Step 2: Accept `app-hub:auth-init` in `/Users/yogo/github/app-limitup/ui/src/theme/themeHelpers.ts` (`parseThemeMessage`)**

Update `parseThemeMessage` in `/Users/yogo/github/app-limitup/ui/src/theme/themeHelpers.ts` so both `payload.type === 'theme-change'` and `payload.type === 'app-hub:auth-init'` are recognized for theme updates.

- [x] **Step 3: Wire `consumeHashAdminKey`, `parseAuthInitMessage`, and `requestParentAuth` in `/Users/yogo/github/app-limitup/ui/src/App.tsx`**

1. In `getInitialTab`, call `consumeHashAdminKey()` first so `#admin_key=...` is stripped before parsing the tab hash.
2. In the mount `useEffect` in `AppContent`:
   - Resolve `const initialKey = consumeHashAdminKey() || getStoredAdminKey();`
   - On `verifyAuthStatus(initialKey)` success, if `initialKey` is non-empty, call `setStoredAdminKey(initialKey)`.
   - Listen for `window` `'message'` events: when `const ssoKey = parseAuthInitMessage(event.data)` is non-null, call `setStoredAdminKey(ssoKey)` and `verifyAuthStatus(ssoKey)` to set `setAuthRequired(res.authRequired)`, `setAuthError('')`, and `setIsAuthenticated(true)`.
   - Call `requestParentAuth()` on mount.

- [x] **Step 4: Add unit tests in `/Users/yogo/github/app-limitup/tests/auth.test.ts` and `tests/theme.test.ts` and verify**

Run in `/Users/yogo/github/app-limitup`:
```bash
npm run format && npm run check && npm run build
```

---

### Task 2: Implement Unified SSO in `/Users/yogo/github/gt-hub`

**Files:**
- Modify: `/Users/yogo/github/gt-hub/frontend/src/auth/AuthContext.tsx`
- Test: `/Users/yogo/github/gt-hub/tests/frontendAuthContext.test.ts`

- [x] **Step 1: Add `consumeHashAdminKey`, `parseAuthMessage`, and `requestParentAuth` to `/Users/yogo/github/gt-hub/frontend/src/auth/AuthContext.tsx`**

Export `consumeHashAdminKey`, `parseAuthMessage`, and `requestParentAuth` from `frontend/src/auth/AuthContext.tsx`:

```typescript
export function consumeHashAdminKey(
  win?: any,
  storage?: Pick<Storage, 'setItem'> | null
): string | null {
  const w = win !== undefined ? win : typeof window !== 'undefined' ? window : null;
  const rawHash: string = w?.location?.hash || '';
  if (!rawHash || !rawHash.includes('admin_key=')) return null;

  const content = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const qIdx = content.indexOf('?');
  const hasRoutePrefix = content.startsWith('/') || qIdx !== -1;

  const routePart = hasRoutePrefix ? (qIdx !== -1 ? content.slice(0, qIdx) : content) : '';
  const queryPart = hasRoutePrefix ? (qIdx !== -1 ? content.slice(qIdx + 1) : '') : content;

  const params = new URLSearchParams(queryPart);
  const rawKey = params.get('admin_key');
  if (!rawKey || !rawKey.trim()) return null;

  const trimmedKey = rawKey.trim();
  const s =
    storage !== undefined ? storage : typeof localStorage !== 'undefined' ? localStorage : null;
  if (s) {
    try {
      s.setItem('admin_secret_key', trimmedKey);
    } catch {
      // Ignore storage errors
    }
  }

  params.delete('admin_key');
  const remainingQuery = params.toString();
  let nextHash = '';
  if (hasRoutePrefix) {
    nextHash = remainingQuery ? `#${routePart}?${remainingQuery}` : routePart ? `#${routePart}` : '';
  } else {
    nextHash = remainingQuery ? `#${remainingQuery}` : '';
  }

  try {
    const pathname = w?.location?.pathname || '/';
    const search = w?.location?.search || '';
    w?.history?.replaceState?.(null, '', `${pathname}${search}${nextHash}`);
  } catch {
    // Ignore history replaceState errors
  }

  return trimmedKey;
}

export function parseAuthMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const payload = data as Record<string, unknown>;
  if (payload.type !== 'app-hub:auth-init') return null;
  if (typeof payload.adminKey === 'string' && payload.adminKey.trim()) {
    return payload.adminKey.trim();
  }
  return null;
}

export function requestParentAuth(win?: any): boolean {
  const w = win !== undefined ? win : typeof window !== 'undefined' ? window : null;
  try {
    if (w?.parent && w.parent !== w && typeof w.parent.postMessage === 'function') {
      w.parent.postMessage({ type: 'app-hub:auth-request' }, '*');
      return true;
    }
  } catch {
    // Ignore cross-origin errors
  }
  return false;
}
```

- [x] **Step 2: Wire SSO initialization and `postMessage` listener inside `AuthProvider` (`frontend/src/auth/AuthContext.tsx`)**

1. In `AuthProvider` state initialization and `checkAuth`:
   - Call `const hashKey = consumeHashAdminKey();` before reading `localStorage.getItem('admin_secret_key')`.
2. In `useEffect`:
   - Add a `window.addEventListener('message', handleMessage)` listener that checks `const ssoKey = parseAuthMessage(event.data)`. When non-null, store `localStorage.setItem('admin_secret_key', ssoKey)`, call `setAdminKey(ssoKey)`, and invoke `void checkAuth()`.
   - Call `requestParentAuth()` on mount.

- [x] **Step 3: Add unit tests in `/Users/yogo/github/gt-hub/tests/frontendAuthContext.test.ts` and verify**

Run in `/Users/yogo/github/gt-hub`:
```bash
npm test tests/frontendAuthContext.test.ts && npm run build
```
