# Direct Mode Preprocessor Simplification & Config Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove historical thinking block slimming (Item 2), ephemeral message pattern filtering (Item 3), and inline `role: 'system'` to `<system-reminder>` turn merging (Item 4) from `DirectPreprocessor`, and clean up the associated `ephemeralUserMessages` / `ephemeralSystemMessages` configuration across backend, defaults, UI, and i18n.

**Architecture:** Streamline `DirectPreprocessor.preprocessClaudeDirectRequest` and `DirectPreprocessor.preprocessGeminiDirectRequest` in `src/services/directPreprocessor.ts` so they operate exclusively in $O(1)$ time on top-level request fields (`model`, `output_config.effort` / `generationConfig.thinkingConfig`, and top-level `system` / `systemInstruction`), preserving `messages`, `contents`, and `tools` arrays untouched by reference. Remove `ephemeralUserMessages` and `ephemeralSystemMessages` from `config/defaultConfig.json`, `src/types/index.ts`, `src/config/configManager.ts`, `ui/src/components/ConfigModal.tsx`, and locale files (`zh.ts`, `en.ts`).

**Tech Stack:** TypeScript 5.6, React 18, Vitest.

**Spec:** Approved in-chat design (Direct Mode Preprocessor Simplification: Remove Items 2 + 3 + 4 and Clean Up Ephemeral Configs).

## Global Constraints

- Never introduce `any` in any new or modified code.
- `preprocessClaudeDirectRequest` must preserve `claudeBody.messages` and `claudeBody.tools` by reference without scanning or mutating historical turns.
- `preprocessGeminiDirectRequest` must preserve `rawBody.contents` and `rawBody.tools` by reference without scanning or mutating historical turns.
- Keep `pruneAskUserQuestionSchema` and `cleanClaudeTools` only if external modules import them (note: `src/services/geminiProxyConverter.ts` imports `pruneAskUserQuestionSchema` from `./directPreprocessor`, so keep `pruneAskUserQuestionSchema` exported).
- Remove unused `import { thoughtSignatureStore } from './geminiProxyConverter'` from `src/services/directPreprocessor.ts`.

## Review Focus

1. **`pruneAskUserQuestionSchema` export preservation**: `src/services/geminiProxyConverter.ts` imports `pruneAskUserQuestionSchema` from `./directPreprocessor`. Keep `export function pruneAskUserQuestionSchema` intact in `src/services/directPreprocessor.ts` so proxy mode continues to compile and pass all tests.
2. **Reference preservation of `messages` and `contents`**: In both `preprocessClaudeDirectRequest` and `preprocessGeminiDirectRequest`, `res.directRequest.messages === claudeBody.messages` (when `Array.isArray(claudeBody.messages)`) and `res.modifiedBody.contents === rawBody.contents` must hold even when historical turns contain `thinking` blocks, `thought: true` parts, or `role: 'system'` items.
3. **Top-level `system` and `systemInstruction` processing intact**: `stripSystemFingerprints` (removing `x-anthropic-billing-header` and OS version lines) and `customSystemInstruction` appending on top-level `directRequest.system` (Claude) and `modifiedBody.systemInstruction` (Gemini) must continue to work identically.
4. **UI `ConfigModal.tsx` dirty-state tracking**: Removing `ephemeralUserMessagesText` and `ephemeralSystemMessagesText` from `ConfigModal.tsx` must cleanly remove them from `ConfigSnapshot`, `initialConfigRef`, `handleSave`, `handleDiscardChanges`, and the `useMemo` dirty check dependency array so `npm run typecheck:ui` passes with 0 errors.
5. **Backward compatibility with existing `data/config.json` / KV payloads**: If an existing KV or `data/config.json` still contains legacy `ephemeralUserMessages` keys on disk, `ConfigManager` simply ignores unknown keys when constructing `RuntimeConfig`.

---

## File Structure

- **Modify:**
  - `config/defaultConfig.json` — remove `"ephemeralUserMessages"` and `"ephemeralSystemMessages"`.
  - `src/types/index.ts` — remove `ephemeralUserMessages` and `ephemeralSystemMessages` from `RuntimeConfig` and `DefaultConfigFile`.
  - `src/config/configManager.ts` — remove `DEFAULT_EPHEMERAL_USER_MESSAGES`, `DEFAULT_EPHEMERAL_SYSTEM_MESSAGES`, and their resolution in `loadConfig`.
  - `src/services/directPreprocessor.ts` — remove `filterEphemeralMessages`, `slimHistoricalMessages`, inline `role: 'system'` conversion in Claude & Gemini preprocessors, and Gemini `contents` traversal.
  - `tests/configManager.test.ts` — remove `expect(cfg.ephemeralUserMessages)` assertion.
  - `tests/directPreprocessor.test.ts` — replace obsolete `filterEphemeralMessages` / `slimHistoricalMessages` / inline `system-reminder` tests with assertions verifying top-level preprocessing and untouched `messages`/`contents` references.
  - `ui/src/components/ConfigModal.tsx` — remove `ephemeralUserMessagesText` and `ephemeralSystemMessagesText` state, snapshot fields, save payload fields, and the "Historical Ephemeral Prompt Pruning" UI card.
  - `ui/src/i18n/locales/zh.ts` — remove `ephemeralMessagesSection`, `ephemeralUserMessages*`, and `ephemeralSystemMessages*` keys.
  - `ui/src/i18n/locales/en.ts` — remove `ephemeralMessagesSection`, `ephemeralUserMessages*`, and `ephemeralSystemMessages*` keys.

---

### Task 1: Simplify `DirectPreprocessor` & Clean Up Backend Ephemeral Config

**Files:**
- Modify: `config/defaultConfig.json`
- Modify: `src/types/index.ts`
- Modify: `src/config/configManager.ts`
- Modify: `src/services/directPreprocessor.ts`
- Test: `tests/configManager.test.ts`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Consumes: `RuntimeConfig`, `ClaudeRequest` from `src/types/index.ts`
- Produces:
  - `DirectPreprocessor` without `filterEphemeralMessages`, `slimHistoricalMessages`, or `messages`/`contents` loop transformations.
  - `RuntimeConfig` and `DefaultConfigFile` without `ephemeralUserMessages` and `ephemeralSystemMessages`.

- [ ] **Step 1: Update tests in `tests/directPreprocessor.test.ts` and `tests/configManager.test.ts` to reflect the simplified direct mode contract**

1. In `tests/configManager.test.ts`:
   - Remove line 201 (`expect(cfg.ephemeralUserMessages).toEqual(defaultConfigJson.ephemeralUserMessages);`).
2. In `tests/directPreprocessor.test.ts`:
   - In test 1 (`'resolves model mappings, converts -high to output_config.effort=high, cleans system fingerprints, and strips empty system'`), pass `baseCfg` directly and assert `expect(res.directRequest.messages).toBe(body.messages);`.
   - Replace `'preserves original array/object references when tools and messages need no modifications and matches array system patterns without JSON.stringify'` and `'preserves redacted_thinking and signed thinking signatures on historical assistant messages while slimming unsigned thinking text'` with a test asserting that `preprocessClaudeDirectRequest` preserves `messages` (including historical `thinking` blocks and `tool_use` blocks) untouched by reference.
   - Update `'applies full 7-step preprocessing to Gemini direct requests...'` to `'applies top-level preprocessing to Gemini direct requests (model mapping, -high thinkingConfig, systemInstruction fingerprint cleaning & customSystemInstruction) while preserving contents and tools by reference'`, asserting `expect(res.modifiedBody.contents).toBe(rawGemBody.contents)` and `expect(res.modifiedBody.tools).toBe(rawGemBody.tools)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL because `preprocessClaudeDirectRequest` and `preprocessGeminiDirectRequest` still mutate `messages` and `contents`.

- [ ] **Step 3: Remove Items 2, 3, 4 from `src/services/directPreprocessor.ts` and remove ephemeral config from `config/defaultConfig.json`, `src/types/index.ts`, and `src/config/configManager.ts`**

1. In `config/defaultConfig.json`:
   - Remove `"ephemeralUserMessages": [],` and `"ephemeralSystemMessages": [],`.
2. In `src/types/index.ts`:
   - Remove `ephemeralUserMessages: string[];` and `ephemeralSystemMessages: string[];` from `RuntimeConfig`.
   - Remove `ephemeralUserMessages?: string[];` and `ephemeralSystemMessages?: string[];` from `DefaultConfigFile`.
3. In `src/config/configManager.ts`:
   - Remove `DEFAULT_EPHEMERAL_USER_MESSAGES` and `DEFAULT_EPHEMERAL_SYSTEM_MESSAGES`.
   - Remove `ephemeralUserMessages` and `ephemeralSystemMessages` from `loadConfig()`.
4. In `src/services/directPreprocessor.ts`:
   - Remove unused `import { thoughtSignatureStore } from './geminiProxyConverter';`.
   - Delete `filterEphemeralMessages` and `slimHistoricalMessages` methods.
   - In `preprocessClaudeDirectRequest`: delete the `Filter ephemeral messages` block and the `Convert inline system messages` block so `directRequest.messages` remains untouched after top-level `system` cleaning and `customSystemInstruction` appending.
   - In `preprocessGeminiDirectRequest`: delete section `// 2. Process contents (ephemeral filtering, historical model slimming, inline system merging)` (`if (Array.isArray(modifiedBody.contents)) { ... }`) so `modifiedBody.contents` remains untouched after `modifiedBody.systemInstruction` processing.

- [ ] **Step 4: Run backend tests to verify they pass**

Run: `npx vitest run tests/directPreprocessor.test.ts tests/configManager.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add config/defaultConfig.json src/types/index.ts src/config/configManager.ts src/services/directPreprocessor.ts tests/configManager.test.ts tests/directPreprocessor.test.ts
git commit -m "refactor(preprocessor): remove historical message slimming, ephemeral filtering, and inline system merging"
```

---

### Task 2: Clean Up Ephemeral Prompt Pruning UI & Locale Keys

**Files:**
- Modify: `ui/src/components/ConfigModal.tsx`
- Modify: `ui/src/i18n/locales/zh.ts`
- Modify: `ui/src/i18n/locales/en.ts`

**Interfaces:**
- Consumes: Updated `RuntimeConfig` from backend `/api/admin/status` and `/api/admin/config`
- Produces: Clean `ConfigModal.tsx` and locale dictionaries (`zh.ts`, `en.ts`) without `ephemeralUserMessages` or `ephemeralSystemMessages`.

- [ ] **Step 1: Remove ephemeral state, snapshot tracking, and Section 3 JSX from `ui/src/components/ConfigModal.tsx`**

In `ui/src/components/ConfigModal.tsx`:
- Remove `ephemeralUserMessagesText: string;` and `ephemeralSystemMessagesText: string;` from `ConfigSnapshot` interface.
- Remove `const [ephemeralUserMessagesText, setEphemeralUserMessagesText] = useState<string>('');` and `const [ephemeralSystemMessagesText, setEphemeralSystemMessagesText] = useState<string>('');`.
- In `useEffect` (fetching `/api/admin/status`), remove `userMsgs` and `sysMsgs` extraction, `setEphemeralUserMessagesText`, `setEphemeralSystemMessagesText`, and `ephemeralUserMessagesText` / `ephemeralSystemMessagesText` from `initialConfigRef.current`.
- In `handleSave`, remove `ephemeralUserMessages` and `ephemeralSystemMessages` from the `POST /api/admin/config` JSON body, and remove `ephemeralUserMessagesText` / `ephemeralSystemMessagesText` from `initialConfigRef.current`.
- In `handleDiscardChanges`, remove `setEphemeralUserMessagesText(snap.ephemeralUserMessagesText)` and `setEphemeralSystemMessagesText(snap.ephemeralSystemMessagesText)`.
- In the dirty-check `useMemo`, remove the `ephemeralUserMessagesText !== snap.ephemeralUserMessagesText` and `ephemeralSystemMessagesText !== snap.ephemeralSystemMessagesText` checks and remove both variables from the dependency array.
- In JSX under `activeTab === 'instructions'`, remove `{/* Section 3: Historical Ephemeral Prompt Pruning */}` and its enclosing `<div className="ui-card-sub p-3.5 sm:p-5 space-y-3.5">...</div>`.

- [ ] **Step 2: Remove ephemeral translation keys from `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Remove `ephemeralMessagesSection`, `ephemeralUserMessagesTitle`, `ephemeralUserMessagesDesc`, `ephemeralUserMessagesPlaceholder`, `ephemeralSystemMessagesTitle`, `ephemeralSystemMessagesDesc`, and `ephemeralSystemMessagesPlaceholder` from both `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`.

- [ ] **Step 3: Format and run full verification pipeline**

Run: `npm run format && npm run check`
Expected: `typecheck` (both worker and UI) passes with 0 errors, `format:check` passes, and all 26 test suites pass.

- [ ] **Step 4: Commit**

```bash
git add ui/src/components/ConfigModal.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "chore(ui): remove ephemeral prompt pruning section and locale keys from ConfigModal"
```
