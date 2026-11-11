# Unified Authentication Standard Across `app-hub`, `app-limitup`, and `gt-hub` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Standardize environment variable names (`ADMIN_SECRET_KEY`), default project-named secret keys (`app-hub`, `app-limitup`, `gt-hub`), HTTP authentication extraction (`x-admin-key`, `Authorization: Bearer`, `?admin_key`), and frontend `localStorage` keys (`adminKey`, `admin_logged_out`) with SSO fallback across `app-limitup` and `gt-hub`.

**Architecture:**
1. **`app-limitup` (`/Users/yogo/github/app-limitup`)**: Enforce `DEFAULT_ADMIN_SECRET_KEY = 'app-limitup'` via `getAdminSecretKey(c.env)` in `src/middlewares/auth.ts` and `src/controllers/auth.ts`, unify cookie/localStorage key to `'adminKey'` (with backward-compatible read from `'limitup_admin_key'`), default frontend key to `'app-limitup'` unless `localStorage.getItem('admin_logged_out') === 'true'`, and automatically fall back to `'app-limitup'` if an SSO-injected parent key returns 401.
2. **`gt-hub` (`/Users/yogo/github/gt-hub`)**: Unify environment variable resolution to `process.env.ADMIN_SECRET_KEY || process.env.GT_KEY || 'gt-hub'` (`DEFAULT_ADMIN_SECRET_KEY = 'gt-hub'`), add unified request key extraction (`x-admin-key`, `Authorization: Bearer <key>`, `?admin_key=<key>`, plus legacy `?x-admin-key` / `?key`), unify frontend `localStorage` key to `'adminKey'` (with backward-compatible read from `'admin_secret_key'`) and `'admin_logged_out'`, and automatically fall back to `'gt-hub'` when an SSO-injected parent key returns 401.

**Tech Stack:** TypeScript 5, Hono 4 (`app-limitup`), Express 4 + WebSocket (`gt-hub`), React 18, Vitest, Jest.

**Spec:** Approved in-chat design for unified authentication standardization across all three systems.

## Global Constraints

- **Unified Env Variable Name**: `ADMIN_SECRET_KEY` is the primary environment variable across all systems (`gt-hub` retains fallback support for `GT_KEY`).
- **Default Secret Keys**:
  - `app-hub`: `'app-hub'`
  - `app-limitup`: `'app-limitup'`
  - `gt-hub`: `'gt-hub'`
- **Unified HTTP Auth Extraction**: All backends must accept `x-admin-key` header, `Authorization: Bearer <token>` header, and `admin_key` query parameter.
- **Unified Frontend Storage Keys**:
  - Primary storage key: `'adminKey'`
  - Logout flag key: `'admin_logged_out'` (`'true'` when explicitly logged out)
- **Zero-Config SSO Fallback**: When embedded in `app-hub` under default keys, if the parent key (`'app-hub'`) fails authentication against the sub-app (which expects `'app-limitup'` or `'gt-hub'`), the sub-app frontend automatically retries with its own `DEFAULT_ADMIN_SECRET_KEY` (`'app-limitup'` or `'gt-hub'`) so both unified-key and default-key deployments work seamlessly without manual login.

---

### Task 1: Standardize Backend & Frontend Authentication in `/Users/yogo/github/app-limitup`

**Files:**
- Modify: `/Users/yogo/github/app-limitup/src/middlewares/auth.ts`
- Modify: `/Users/yogo/github/app-limitup/src/controllers/auth.ts`
- Modify: `/Users/yogo/github/app-limitup/ui/src/api/client.ts`
- Modify: `/Users/yogo/github/app-limitup/ui/src/api/auth.api.ts`
- Modify: `/Users/yogo/github/app-limitup/ui/src/App.tsx`
- Modify: `/Users/yogo/github/app-limitup/ui/src/components/auth/LoginView.tsx`
- Modify: `/Users/yogo/github/app-limitup/tests/auth.test.ts`
- Modify: `/Users/yogo/github/app-limitup/tests/controllers.test.ts`
- Modify: `/Users/yogo/github/app-limitup/tests/auto-ingest.test.ts`

- [x] **Step 1: Add `DEFAULT_ADMIN_SECRET_KEY = 'app-limitup'` and `getAdminSecretKey` in `/Users/yogo/github/app-limitup/src/middlewares/auth.ts` and `src/controllers/auth.ts`**
- [x] **Step 2: Unify frontend storage keys and default key fallback in `/Users/yogo/github/app-limitup/ui/src/`**
- [x] **Step 3: Update and expand tests in `/Users/yogo/github/app-limitup/tests/`**

---

### Task 2: Standardize Backend & Frontend Authentication in `/Users/yogo/github/gt-hub`

**Files:**
- Modify: `/Users/yogo/github/gt-hub/config/default.ts`
- Modify: `/Users/yogo/github/gt-hub/src/shared/utils/security.ts`
- Modify: `/Users/yogo/github/gt-hub/src/server/config/securityValidator.ts`
- Modify: `/Users/yogo/github/gt-hub/src/server/middlewares/adminAuth.ts`
- Modify: `/Users/yogo/github/gt-hub/src/server/modules/auth/authController.ts`
- Modify: `/Users/yogo/github/gt-hub/src/terminal/routes/terminalWs.ts`
- Modify: `/Users/yogo/github/gt-hub/src/terminal/routes/proxyRoutes.ts`
- Modify: `/Users/yogo/github/gt-hub/src/client/config/configStore.ts`
- Modify: `/Users/yogo/github/gt-hub/frontend/src/utils/apiClient.ts`
- Modify: `/Users/yogo/github/gt-hub/frontend/src/auth/AuthContext.tsx`
- Modify: `/Users/yogo/github/gt-hub/frontend/src/i18n/locales/zh.ts`
- Modify: `/Users/yogo/github/gt-hub/frontend/src/i18n/locales/en.ts`
- Modify: `/Users/yogo/github/gt-hub/tests/authRoutes.test.ts`
- Modify: `/Users/yogo/github/gt-hub/tests/frontendAuthContext.test.ts`

- [x] **Step 1: Unify `ADMIN_SECRET_KEY`, default `'gt-hub'`, and HTTP key extraction in `/Users/yogo/github/gt-hub`**
- [x] **Step 2: Unify frontend storage keys (`adminKey`, `admin_logged_out`) and default `'gt-hub'` fallback in `/Users/yogo/github/gt-hub/frontend/src/`**
- [x] **Step 3: Update and run all tests and build in `/Users/yogo/github/gt-hub`**

1. Update tests in `/Users/yogo/github/gt-hub/tests/` (including `authRoutes.test.ts`, `frontendAuthContext.test.ts`, `terminalUnifiedTopBarControls.test.ts`, and any test that assumed `config.adminSecretKey` was `''` by default).
2. Run `npm test && npm run build` in `/Users/yogo/github/gt-hub` and commit.
