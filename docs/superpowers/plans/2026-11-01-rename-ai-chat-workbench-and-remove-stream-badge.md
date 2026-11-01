# Rename AI Chat Workbench & Remove REST STREAM Badge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename "AI Studio 对话工作台" to "AI 对话工作台" (Chinese) and "AI Chat Workbench" (English) across all discovery hubs, navigation breadcrumbs, and empty state banners, and remove the `REST & STREAM` badge from the playground discover card.

**Architecture:** Update locale keys in `ui/src/i18n/locales/zh.ts` and `en.ts`, update default fallbacks in `App.tsx`, `DiscoverHubView.tsx`, `DiscoverConfigModal.tsx`, and `PlaygroundView.tsx`, remove `"badge": "REST & STREAM"` from `config/defaultConfig.json`, and ensure `DiscoverHubView.tsx` returns `undefined` for `getAppBadge(app)` when `app.id === 'playground'`.

**Tech Stack:** React 18, TypeScript, Vitest.

**Spec:** Approved in-chat Option A design (2026-11-01).

## Global Constraints

- Zero `any` in new TypeScript code (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing test assertions in `tests/` (`AGENTS.md` Anti-Pattern 7).
- All code must pass `npm run check` (`tsc --noEmit`, `prettier --check .`, and `vitest run`).

## Review Focus

- **Stale badge from remote KV:** Older cached runtime configurations in Cloudflare KV might still carry `badge: "REST & STREAM"`; `DiscoverHubView.tsx` must explicitly ignore `badge` for `app.id === 'playground'` by returning `undefined` from `getAppBadge`.
- **Consistency across language switches:** Both Chinese (`zh.ts`) and English (`en.ts`) must be updated consistently for `aiStudioTitle`, `aiStudioSubtitle`, `emptyStateBadge`, `playgroundTitle`, and `playgroundDesc`.
- **Default fallback parity:** In-component `t(key, fallback)` invocations must match the updated locale strings so that SSR or initial renders before locale loading display the new titles.

---

### Task 1: Update Default Config, i18n Locales, and Add Regression Tests

**Files:**
- Modify: `config/defaultConfig.json`
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Modify: `tests/discoverAppsStorage.test.ts`

**Interfaces:**
- Produces in `config/defaultConfig.json`:
  - `discoverApps[0].name`: `"AI 对话工作台"`
  - `discoverApps[0].description`: `"多轮对话工作台，支持双协议、思维链与流式生成"`
  - `discoverApps[0].badge`: removed / omitted
- Produces in `ui/src/i18n/locales/zh.ts`:
  - `playground.aiStudioTitle: 'AI 对话工作台'`
  - `playground.aiStudioSubtitle: '交互式多轮对话与原型开发环境'`
  - `playground.emptyStateBadge: 'AI 对话工作台'`
  - `discover.playgroundTitle: 'AI 对话工作台'`
  - `discover.playgroundDesc: '多轮对话工作台，支持双协议、思维链与流式生成'`
  - `config.playgroundModelsDesc: '配置在 AI 对话工作台与顶栏快捷翻译下拉框中展示的常用模型列表。'`
- Produces in `ui/src/i18n/locales/en.ts`:
  - `playground.aiStudioTitle: 'AI Chat Workbench'`
  - `playground.aiStudioSubtitle: 'Interactive multi-turn chat and prototyping workbench'`
  - `playground.emptyStateBadge: 'AI Chat Workbench'`
  - `discover.playgroundTitle: 'AI Chat Workbench'`
  - `discover.playgroundDesc: 'Multi-turn chat workbench with dual protocols, thinking mode & streaming'`
  - `config.playgroundModelsDesc: 'Preset model list displayed in the AI Chat Workbench and header Quick Translate selector.'`

- [x] **Step 1: Add unit and structural tests in `tests/discoverAppsStorage.test.ts`**

Add tests asserting:
1. `DEFAULT_BUILTIN_APPS[0]` has `name: 'AI 对话工作台'` and does not have `badge: 'REST & STREAM'`.
2. `config/defaultConfig.json` does not contain `"REST & STREAM"`.
3. `zh.ts` contains `aiStudioTitle: 'AI 对话工作台'` and `playgroundTitle: 'AI 对话工作台'`.
4. `en.ts` contains `aiStudioTitle: 'AI Chat Workbench'` and `playgroundTitle: 'AI Chat Workbench'`.

```ts
  it('defaultConfigJson and DEFAULT_BUILTIN_APPS use new AI 对话工作台 naming and omit REST & STREAM badge', () => {
    const defaultPlayground = DEFAULT_BUILTIN_APPS[0];
    expect(defaultPlayground.name).toBe('AI 对话工作台');
    expect(defaultPlayground.badge).toBeUndefined();

    const configRaw = fs.readFileSync(path.resolve(__dirname, '../config/defaultConfig.json'), 'utf-8');
    expect(configRaw).not.toContain('REST & STREAM');

    const zhRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/zh.ts'), 'utf-8');
    const enRaw = fs.readFileSync(path.resolve(__dirname, '../ui/src/i18n/locales/en.ts'), 'utf-8');

    expect(zhRaw).toContain("aiStudioTitle: 'AI 对话工作台'");
    expect(zhRaw).toContain("playgroundTitle: 'AI 对话工作台'");
    expect(enRaw).toContain("aiStudioTitle: 'AI Chat Workbench'");
    expect(enRaw).toContain("playgroundTitle: 'AI Chat Workbench'");
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/discoverAppsStorage.test.ts`
Expected: FAIL on `AI 对话工作台` and `REST & STREAM` assertions.

- [x] **Step 3: Update `config/defaultConfig.json`, `ui/src/i18n/locales/zh.ts`, and `ui/src/i18n/locales/en.ts`**

1. In `config/defaultConfig.json`:
   - Change `discoverApps[0].name` to `"AI 对话工作台"`.
   - Change `discoverApps[0].description` to `"多轮对话工作台，支持双协议、思维链与流式生成"`.
   - Remove `"badge": "REST & STREAM",`.
2. In `ui/src/i18n/locales/zh.ts`:
   - Line 406: `aiStudioTitle: 'AI 对话工作台',`
   - Line 407: `aiStudioSubtitle: '交互式多轮对话与原型开发环境',`
   - Line 444: `emptyStateBadge: 'AI 对话工作台',`
   - Line 564: `playgroundModelsDesc: '配置在 AI 对话工作台与顶栏快捷翻译下拉框中展示的常用模型列表。',`
   - Line 683: `playgroundTitle: 'AI 对话工作台',`
   - Line 684: `playgroundDesc: '多轮对话工作台，支持双协议、思维链与流式生成',`
3. In `ui/src/i18n/locales/en.ts`:
   - Line 409: `aiStudioTitle: 'AI Chat Workbench',`
   - Line 411: `aiStudioSubtitle: 'Interactive multi-turn chat and prototyping workbench',`
   - Line 449: `emptyStateBadge: 'AI Chat Workbench',`
   - Line 575: `playgroundModelsDesc: 'Preset model list displayed in the AI Chat Workbench and header Quick Translate selector.',`
   - Line 701: `playgroundTitle: 'AI Chat Workbench',`
   - Line 703: `playgroundDesc: 'Multi-turn chat workbench with dual protocols, thinking mode & streaming',`

- [x] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/discoverAppsStorage.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add config/defaultConfig.json ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts tests/discoverAppsStorage.test.ts
git commit -m "$(cat <<'EOF'
feat(i18n): rename AI Studio workbench to AI Chat Workbench and remove REST & STREAM badge from default config

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Update DiscoverHubView, App.tsx, PlaygroundView, and DiscoverConfigModal

**Files:**
- Modify: `ui/src/components/DiscoverHubView.tsx`
- Modify: `ui/src/components/PlaygroundView.tsx`
- Modify: `ui/src/components/DiscoverConfigModal.tsx`
- Modify: `ui/src/App.tsx`
- Modify: `tests/discoverAppsStorage.test.ts`

**Interfaces:**
- Produces:
  - `DiscoverHubView.tsx` `getAppBadge(app)` returns `undefined` for `playground` even if `app.badge` is populated.
  - Fallback strings in `t('discover.playgroundTitle', ...)` and `t('playground.aiStudioTitle', ...)` updated to `'AI 对话工作台'` / `'AI Chat Workbench'`.

- [x] **Step 1: Add structural assertions in `tests/discoverAppsStorage.test.ts`**

Add tests verifying:
1. `ui/src/components/DiscoverHubView.tsx` does not contain `'REST & STREAM'`.
2. `ui/src/components/DiscoverHubView.tsx` returns `undefined` for `getAppBadge` when `app.id === 'playground'`.
3. `ui/src/App.tsx` uses fallback `'AI 对话工作台'` for `discover.playgroundTitle`.
4. `ui/src/components/PlaygroundView.tsx` uses fallback `'AI Chat Workbench'` for `playground.aiStudioTitle`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/discoverAppsStorage.test.ts`
Expected: FAIL on `DiscoverHubView` and fallback assertions.

- [x] **Step 3: Update `ui/src/components/DiscoverHubView.tsx`, `ui/src/App.tsx`, `ui/src/components/PlaygroundView.tsx`, and `ui/src/components/DiscoverConfigModal.tsx`**

1. In `ui/src/components/DiscoverHubView.tsx`:
   - In `getAppTitle(app)`: update fallback: `if (app.id === 'playground') return t('discover.playgroundTitle', 'AI 对话工作台');`
   - In `getAppDesc(app)`: update fallback: `if (app.id === 'playground') return t('discover.playgroundDesc', '多轮对话工作台，支持双协议、思维链与流式生成');`
   - In `getAppBadge(app)`:
     ```ts
     const getAppBadge = (app: DiscoverAppItem) => {
       if (app.id === 'playground') return undefined;
       if (app.badge) return app.badge;
       return undefined;
     };
     ```
2. In `ui/src/App.tsx`:
   - Line 582: `return t('discover.playgroundTitle', 'AI 对话工作台');`
   - Line 837: `{discoverSubView === 'playground' && t('discover.playgroundTitle', 'AI 对话工作台')}`
3. In `ui/src/components/PlaygroundView.tsx`:
   - Line 1246: `{t('playground.aiStudioTitle', 'AI Chat Workbench')}`
   - Line 1251: `{t('playground.aiStudioSubtitle', 'Interactive multi-turn chat and prototyping workbench')}`
4. In `ui/src/components/DiscoverConfigModal.tsx`:
   - Line 250: `? t('discover.playgroundTitle', 'AI 对话工作台')`
   - Line 268: `'discover.playgroundDesc', '多轮对话工作台，支持双协议、思维链与流式生成'`

- [x] **Step 4: Format, typecheck, build, and run all tests**

Run: `npm run format && npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier clean, all test suites passing, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/DiscoverHubView.tsx ui/src/App.tsx ui/src/components/PlaygroundView.tsx ui/src/components/DiscoverConfigModal.tsx tests/discoverAppsStorage.test.ts docs/superpowers/plans/2026-11-01-rename-ai-chat-workbench-and-remove-stream-badge.md
git commit -m "$(cat <<'EOF'
fix(ui): remove REST & STREAM badge and synchronize AI Chat Workbench fallback titles

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```
