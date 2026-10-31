# Header AI Quick Translate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a header-mounted AI Quick Translate popover (`HeaderQuickTranslate`) that automatically reads clipboard text on open, detects translation direction (`zh-to-en` vs `to-zh`), streams translations via the gateway's `/v1beta` Gemini endpoint, prevents infinite re-translation loops when auto-copy is active, and works seamlessly across desktop and mobile viewports.

**Architecture:** Pure helper logic (`ui/src/utils/quickTranslateHelper.ts`) handles CJK ratio detection, loop-prevention checks (`shouldSkipAutoClipboardTranslate`), Gemini `/v1beta/models/{model}:streamGenerateContent?alt=sse` request building, and `localStorage` preference persistence. A self-contained React component (`ui/src/components/HeaderQuickTranslate.tsx`) renders the top-bar trigger button and responsive popover/mobile card, reusing `extractSseDataDelta` from `playgroundChatHelper.ts` for real-time SSE token extraction, and mounts inside the global header in `ui/src/App.tsx`.

**Tech Stack:** React 18, TypeScript (strict mode, no `any`), Tailwind CSS, Lucide React (`Languages`, `ArrowRightLeft`, `ClipboardPaste`, `Copy`, `Check`, `RotateCcw`, `Sparkles`, `X`), Vitest.

**Spec:** In-chat approved design (Option A: Bidirectional auto-detection + instant clipboard translation on open + optional auto-copy with anti-loop protection + desktop/mobile responsive popover).

## Global Constraints

- **No `any` in New Code**: All functions, interfaces, and component props must declare explicit TypeScript types (`AGENTS.md` Constraint 3).
- **Zero Backend Route Changes Required**: Directly use the existing `/v1beta/models/{model}:streamGenerateContent?alt=sse` gateway route with `x-admin-key` and `x-goog-api-key` headers.
- **Low-Latency Streaming**: Default to `gemini-flash-lite-latest` with `temperature: 0.2` and no thinking budget (`thinkingConfig` omitted) so TTFB is instantaneous.
- **Anti-Loop Clipboard Guard**: When opening the popover, if the clipboard text matches the most recently generated translation output (`lastTranslatedOutput`) or is empty/whitespace-only, do not overwrite the current source text or re-trigger translation automatically.
- **Responsive Layout**: Desktop (`sm:` and up) uses an anchored right-aligned popover (`w-[400px]`); Mobile (`< 640px`) uses a fixed top-centered overlay card (`fixed inset-x-3 top-14 z-50`) with a backdrop so it never overflows narrow screens.

## Review Focus

1. **Clipboard Loop Prevention**: If a user enables "Auto-copy translation" (or clicks Copy) and closes/reopens the translate popover, the clipboard now contains the translated output. `shouldAutoTranslateClipboard(clipboardText, lastSourceText, lastTranslatedText)` must return `false` when `clipboardText.trim() === lastTranslatedText.trim()` or `clipboardText.trim() === lastSourceText.trim()` (when a translation already exists), preserving the existing source/translation pair instead of translating the translation back.
2. **Mixed Code / English / Chinese Detection**: A snippet of Chinese text containing English variable names or numbers (e.g., `在 Cloudflare Workers 中配置 KV_NAMESPACE 环境变量`) should still be recognized as `zh-to-en`, whereas pure English or code comments without CJK characters should be recognized as `to-zh`.
3. **Clipboard Permission Denial / Empty Clipboard**: In browsers where `navigator.clipboard.readText()` throws `NotAllowedError` or returns `""`, the popover must open cleanly without crashing or showing an error banner, focusing the source textarea so the user can paste (`⌘V` / `Ctrl+V`) or type manually.
4. **Abort In-Flight Stream on Close or Retrigger**: Closing the popover or clicking "Re-translate" / "Swap Direction" while a stream is in progress must abort the active `AbortController` immediately to prevent state updates on unmounted/stale requests.
5. **Clean Translation Prompt**: The system instruction sent to Gemini must strictly instruct the model to output **only** the translated text without conversational filler ("Here is the translation:") while preserving Markdown formatting, code blocks, and technical terms.

---

### Task 1: Pure Quick Translate Helper & Unit Tests

**Files:**
- Create: `ui/src/utils/quickTranslateHelper.ts`
- Test: `tests/quickTranslateHelper.test.ts`

**Interfaces:**
- Consumes: `PLAYGROUND_DEFAULT_MODELS` from `ui/src/utils/playgroundChatHelper.ts`
- Produces:
  ```ts
  export type TranslationDirection = 'zh-to-en' | 'to-zh';
  export type QuickTranslateDirectionMode = 'auto' | TranslationDirection;

  export interface QuickTranslatePreferences {
    model: string;
    autoCopy: boolean;
    directionMode: QuickTranslateDirectionMode;
  }

  export interface QuickTranslateRequestSpec {
    url: string;
    method: 'POST';
    headers: Record<string, string>;
    body: Record<string, unknown>;
    effectiveDirection: TranslationDirection;
  }

  export const QUICK_TRANSLATE_PREFS_STORAGE_KEY = 'app_hub_quick_translate_prefs_v1';

  export function detectTranslationDirection(text: string): TranslationDirection;
  export function resolveEffectiveDirection(
    text: string,
    mode: QuickTranslateDirectionMode
  ): TranslationDirection;
  export function flipTranslationDirection(direction: TranslationDirection): TranslationDirection;
  export function shouldAutoTranslateClipboard(params: {
    clipboardText: string;
    currentSource: string;
    currentTranslation: string;
    lastTranslatedOutput: string;
  }): boolean;
  export function buildQuickTranslateRequest(params: {
    text: string;
    model: string;
    directionMode: QuickTranslateDirectionMode;
    adminKey?: string;
  }): QuickTranslateRequestSpec;
  export function loadQuickTranslatePreferences(
    storage?: { getItem(key: string): string | null }
  ): QuickTranslatePreferences;
  export function saveQuickTranslatePreferences(
    prefs: QuickTranslatePreferences,
    storage?: { setItem(key: string, value: string): void }
  ): void;
  ```

- [x] **Step 1: Write the failing unit tests in `tests/quickTranslateHelper.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import {
  detectTranslationDirection,
  resolveEffectiveDirection,
  flipTranslationDirection,
  shouldAutoTranslateClipboard,
  buildQuickTranslateRequest,
  loadQuickTranslatePreferences,
  saveQuickTranslatePreferences,
} from '../ui/src/utils/quickTranslateHelper';

describe('quickTranslateHelper', () => {
  it('detects zh-to-en when Chinese characters are present and to-zh for English/other text', () => {
    expect(detectTranslationDirection('你好，世界')).toBe('zh-to-en');
    expect(
      detectTranslationDirection('在 Cloudflare Workers 中使用 CF_VERSION_METADATA 绑定')
    ).toBe('zh-to-en');
    expect(detectTranslationDirection('Cloudflare Workers execute within V8 isolates.')).toBe(
      'to-zh'
    );
    expect(detectTranslationDirection('Bonjour tout le monde')).toBe('to-zh');
    expect(detectTranslationDirection('   ')).toBe('to-zh');
  });

  it('resolves effective direction based on auto vs explicit mode and flips direction', () => {
    expect(resolveEffectiveDirection('Hello world', 'auto')).toBe('to-zh');
    expect(resolveEffectiveDirection('Hello world', 'zh-to-en')).toBe('zh-to-en');
    expect(resolveEffectiveDirection('你好', 'to-zh')).toBe('to-zh');
    expect(flipTranslationDirection('to-zh')).toBe('zh-to-en');
    expect(flipTranslationDirection('zh-to-en')).toBe('to-zh');
  });

  it('prevents infinite clipboard re-translation loops and duplicate runs', () => {
    // Empty clipboard -> do not auto translate
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: '   ',
        currentSource: '',
        currentTranslation: '',
        lastTranslatedOutput: '',
      })
    ).toBe(false);

    // Fresh clipboard text -> auto translate
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: 'Hello edge gateway',
        currentSource: '',
        currentTranslation: '',
        lastTranslatedOutput: '',
      })
    ).toBe(true);

    // Clipboard equals the just-generated translation (e.g. after auto-copy) -> skip!
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: '你好边缘网关',
        currentSource: 'Hello edge gateway',
        currentTranslation: '你好边缘网关',
        lastTranslatedOutput: '你好边缘网关',
      })
    ).toBe(false);

    // Clipboard equals currentSource and translation already exists -> skip duplicate run
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: 'Hello edge gateway',
        currentSource: 'Hello edge gateway',
        currentTranslation: '你好边缘网关',
        lastTranslatedOutput: '你好边缘网关',
      })
    ).toBe(false);

    // Clipboard equals currentSource but translation is empty (e.g. previous run cleared) -> allow
    expect(
      shouldAutoTranslateClipboard({
        clipboardText: 'Hello edge gateway',
        currentSource: 'Hello edge gateway',
        currentTranslation: '',
        lastTranslatedOutput: '',
      })
    ).toBe(true);
  });

  it('builds low-latency Gemini /v1beta streaming translation request with auth headers', () => {
    const spec = buildQuickTranslateRequest({
      text: 'Deploy globally in milliseconds.',
      model: 'gemini-flash-lite-latest',
      directionMode: 'auto',
      adminKey: 'secret-admin-key',
    });

    expect(spec.effectiveDirection).toBe('to-zh');
    expect(spec.url).toBe('/v1beta/models/gemini-flash-lite-latest:streamGenerateContent?alt=sse');
    expect(spec.method).toBe('POST');
    expect(spec.headers['x-admin-key']).toBe('secret-admin-key');
    expect(spec.headers['x-goog-api-key']).toBe('secret-admin-key');
    expect(spec.body).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'Deploy globally in milliseconds.' }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 4096,
      },
    });
    expect(JSON.stringify(spec.body.systemInstruction)).toContain('Simplified Chinese');
  });

  it('loads and saves user preferences in storage with safe defaults', () => {
    const store: Record<string, string> = {};
    const mockStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    };

    const defaults = loadQuickTranslatePreferences(mockStorage);
    expect(defaults).toEqual({
      model: 'gemini-flash-lite-latest',
      autoCopy: true,
      directionMode: 'auto',
    });

    saveQuickTranslatePreferences(
      {
        model: 'gemini-flash-latest',
        autoCopy: false,
        directionMode: 'zh-to-en',
      },
      mockStorage
    );

    const loaded = loadQuickTranslatePreferences(mockStorage);
    expect(loaded).toEqual({
      model: 'gemini-flash-latest',
      autoCopy: false,
      directionMode: 'zh-to-en',
    });
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/quickTranslateHelper.test.ts`
Expected: FAIL with module not found `../ui/src/utils/quickTranslateHelper`

- [x] **Step 3: Implement `ui/src/utils/quickTranslateHelper.ts`**

Implement the pure functions in `ui/src/utils/quickTranslateHelper.ts`:
- `detectTranslationDirection`: Count CJK characters (`/[一-鿿]/g`) vs total non-whitespace characters; if CJK count >= 1 and CJK ratio >= 0.1 (or CJK count >= 2), return `'zh-to-en'`, else `'to-zh'`.
- `loadQuickTranslatePreferences`: Default `autoCopy: true`, `model: PLAYGROUND_DEFAULT_MODELS[0] || 'gemini-flash-lite-latest'`, `directionMode: 'auto'`.
- `buildQuickTranslateRequest`: Build `/v1beta/models/${model}:streamGenerateContent?alt=sse` request with a strict translation system instruction (`Translate the user's input into natural, accurate Simplified Chinese... Output ONLY the translated text without explanations` for `to-zh`, and `Translate the user's input into natural, idiomatic English... Output ONLY the translated text without explanations` for `zh-to-en`).

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/quickTranslateHelper.test.ts`
Expected: PASS (5 passed)

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/quickTranslateHelper.ts tests/quickTranslateHelper.test.ts
git commit -m "feat(translate): add quickTranslateHelper with direction detection and loop guard"
```

---

### Task 2: Localization Strings & HeaderQuickTranslate Component

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`
- Create: `ui/src/components/HeaderQuickTranslate.tsx`

**Interfaces:**
- Consumes:
  - `quickTranslateHelper.ts` functions from Task 1
  - `extractSseDataDelta`, `PLAYGROUND_DEFAULT_MODELS` from `ui/src/utils/playgroundChatHelper.ts`
  - `useTranslation` from `ui/src/i18n/LanguageContext.tsx`
- Produces:
  ```ts
  export interface HeaderQuickTranslateProps {
    adminKey?: string;
  }
  export const HeaderQuickTranslate: React.FC<HeaderQuickTranslateProps>;
  ```

- [x] **Step 1: Add `quickTranslate` dictionary keys to `ui/src/i18n/locales/en.ts` and `ui/src/i18n/locales/zh.ts`**

Add the `quickTranslate` section to both locale files:
- `triggerLabel`: `'翻译'` / `'Translate'`
- `title`: `'AI 快捷翻译'` / `'AI Quick Translate'`
- `autoDetectZhToEn`: `'自动检测 (中 → 英)'` / `'Auto (ZH → EN)'`
- `autoDetectToZh`: `'自动检测 (外 → 中)'` / `'Auto (Any → ZH)'`
- `modeZhToEn`: `'中 → 英'` / `'ZH → EN'`
- `modeToZh`: `'外 → 中'` / `'Any → ZH'`
- `swapDirection`: `'切换翻译方向'` / `'Swap direction'`
- `sourceLabel`: `'原文'` / `'Source Text'`
- `readClipboard`: `'读取剪贴板'` / `'Paste Clipboard'`
- `clear`: `'清空'` / `'Clear'`
- `sourcePlaceholder`: `'粘贴或输入需要翻译的内容（点开自动读取剪贴板，⌘+Enter 翻译）...'` / `'Paste or type text to translate (reads clipboard on open, ⌘+Enter to run)...'`
- `resultLabel`: `'AI 译文'` / `'Translation'`
- `translating`: `'正在翻译...'` / `'Translating...'`
- `copyResult`: `'复制译文'` / `'Copy'`
- `copied`: `'已复制'` / `'Copied!'`
- `autoCopiedBadge`: `'已自动复制译文'` / `'Auto-copied!'`
- `autoCopyToggle`: `'翻译完成后自动复制译文'` / `'Auto-copy translation when done'`
- `retranslate`: `'重新翻译'` / `'Translate'`
- `stop`: `'停止'` / `'Stop'`
- `emptyResultHint`: `'译文将实时显示在此处'` / `'Translation will stream here'`
- `clipboardPermissionHint`: `'浏览器未授权自动读取剪贴板，请直接粘贴 (⌘V) 或点击「读取剪贴板」'` / `'Clipboard auto-read blocked by browser. Press ⌘V or click Paste Clipboard.'`

- [x] **Step 2: Create `ui/src/components/HeaderQuickTranslate.tsx`**

Implement `HeaderQuickTranslate` with:
1. **Header Trigger Button**:
   - Styled identically to the top-bar action buttons in `App.tsx` (`px-2 sm:px-2.5 py-1.5 rounded-lg text-xs ...`), showing `<Languages className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />` and `<span className="hidden sm:inline text-[11px] font-medium">{t('quickTranslate.triggerLabel')}</span>`.
   - `data-testid="header-quick-translate-btn"`.
2. **Open & Auto-Clipboard Read Flow**:
   - When the user clicks the trigger button to open (`!isOpen -> true`):
     - Call `navigator.clipboard?.readText()`.
     - If resolved with non-empty text, check `shouldAutoTranslateClipboard(...)`.
     - If `true`, update `sourceText`, set `directionMode` to `'auto'`, and immediately invoke `runTranslation(clipText, 'auto')`.
     - If `readText()` rejects (e.g., permission denied), show a subtle non-intrusive hint if `sourceText` is empty and focus the textarea.
3. **Streaming Execution & Auto-Copy**:
   - `runTranslation(textToTranslate, overrideDirectionMode)` aborts any active stream, sends the `fetch` request built by `buildQuickTranslateRequest`, reads SSE lines via `extractSseDataDelta(trimmed, 'gemini')`, and updates `translatedText` in real time.
   - When the stream completes without error/abort and `accumulatedText.trim()` is non-empty:
     - Record `lastTranslatedOutputRef.current = accumulatedText.trim()`.
     - If `prefs.autoCopy` is enabled, write `accumulatedText.trim()` to `navigator.clipboard?.writeText(...)` and display the `autoCopiedBadge` indicator for 2.5 seconds.
4. **Responsive Popover / Mobile Card**:
   - Backdrop on mobile (`fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-40 sm:hidden`) so tapping outside closes the card.
   - Container: `fixed inset-x-3 top-14 sm: -right-2 sm:left-auto sm:inset-x-auto sm:top-full sm:mt-2 sm:w-[420px] z-50 ui-popover p-3.5 shadow-2xl`.
   - Top bar inside popover: Title + Direction badge & Swap button (`ArrowRightLeft`) + compact Model selector (`gemini-flash-lite-latest` / `gemini-flash-latest` / `gemini-pro-latest`) + Close (`X`) button.
   - Source box: Compact header (`原文` + `读取剪贴板` button + `清空` button) and a 3-row textarea supporting `⌘/Ctrl + Enter` to trigger translation.
   - Output box: Header (`AI 译文` + latency ms badge + `已自动复制` badge + `复制` button) and scrollable translation result area.
   - Footer: `翻译完成后自动复制译文` checkbox toggle + `重新翻译` / `停止` primary button.

- [x] **Step 3: Verify TypeScript compilation**

Run: `npm run typecheck`
Expected: PASS with zero errors

- [x] **Step 4: Commit**

```bash
git add ui/src/i18n/locales/en.ts ui/src/i18n/locales/zh.ts ui/src/components/HeaderQuickTranslate.tsx
git commit -m "feat(ui): create HeaderQuickTranslate component with clipboard auto-translate"
```

---

### Task 3: Mount `HeaderQuickTranslate` in `App.tsx` & Verify Full Pipeline

**Files:**
- Modify: `ui/src/App.tsx:30-45,875-925`

**Interfaces:**
- Consumes: `HeaderQuickTranslate` from `ui/src/components/HeaderQuickTranslate.tsx`
- Produces: Global header integration visible across all primary views and mobile header bars.

- [x] **Step 1: Mount `HeaderQuickTranslate` in `ui/src/App.tsx`**

Import `HeaderQuickTranslate` in `ui/src/App.tsx` and place `<HeaderQuickTranslate adminKey={adminKey} />` in the top header's right action controls container (`div className="flex items-center space-x-1 sm:space-x-2 shrink-0"`), right before the GitHub link / Refresh button so it is accessible on both desktop and mobile viewports.

- [x] **Step 2: Run full verification pipeline (`npm run format && npm run check && npm run build`)**

Run: `npm run format && npm run check && npm run build`
Expected:
- `npm run typecheck` passes with 0 errors
- `npm run format:check` passes
- `npm test` passes all 14 test suites (including `tests/quickTranslateHelper.test.ts`)
- `npm run build` succeeds

- [x] **Step 3: Commit**

```bash
git add ui/src/App.tsx
git commit -m "feat(header): integrate AI quick translate button in global top bar"
```
