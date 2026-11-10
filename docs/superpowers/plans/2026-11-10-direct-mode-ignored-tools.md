# Direct Mode `ignoredTools` Filtering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Filter `config.ignoredTools` (case-insensitively with Copy-on-Write reference preservation) in `DirectPreprocessor.preprocessClaudeDirectRequest` and `DirectPreprocessor.preprocessGeminiDirectRequest`.

**Architecture:** In `src/services/directPreprocessor.ts`, build a lowercase `ignoredSet` from `config.ignoredTools`. In `preprocessClaudeDirectRequest`, check if any tool in `directRequest.tools` matches `ignoredSet`; if so, filter out matching tools (and delete `directRequest.tools` if empty), otherwise preserve the original `tools` array reference. In `preprocessGeminiDirectRequest`, check if any `functionDeclarations` entry in `modifiedBody.tools` matches `ignoredSet`; if so, filter out matching declarations (dropping empty tool entries and deleting `modifiedBody.tools` if empty), otherwise preserve the original `tools` array reference.

**Tech Stack:** TypeScript 5.6, Vitest.

**Spec:** Approved in-chat design (Direct Mode Copy-on-Write `ignoredTools` Filtering).

## Global Constraints

- Never introduce `any` in any new or modified code.
- Preserve the original `tools` array reference when `config.ignoredTools` is empty or when no tool in the request matches `config.ignoredTools`.
- When all tools/declarations in a request are filtered out by `config.ignoredTools`, delete the `tools` property from `directRequest` / `modifiedBody` rather than leaving an empty `tools: []` array.
- Do not modify `AskUserQuestion` or run `sanitizeGeminiSchema` in direct mode — only filter `config.ignoredTools`.

## Review Focus

1. **Copy-on-Write reference preservation when no tool matches**: If `config.ignoredTools` is `['Artifact']` and the request only contains `['Bash', 'Read']`, `res.directRequest.tools === body.tools` and `res.modifiedBody.tools === rawGemBody.tools` must hold.
2. **Complete removal when all tools match `ignoredTools`**: If `body.tools` only contains `[{ name: 'Artifact' }]` and `ignoredTools` is `['Artifact']`, `res.directRequest.tools` must be `undefined` (`'tools' in res.directRequest === false`), and likewise for `res.modifiedBody.tools` in Gemini direct mode.
3. **Preserving non-functionDeclaration Gemini tool entries**: If a Gemini `tools` array contains `[{ functionDeclarations: [{ name: 'Artifact' }] }, { codeExecution: {} }]` and `'Artifact'` is ignored, the empty `functionDeclarations` entry is dropped while `{ codeExecution: {} }` is preserved.

---

## File Structure

- **Modify:**
  - `src/services/directPreprocessor.ts` — add Copy-on-Write `ignoredTools` filtering to `preprocessClaudeDirectRequest` and `preprocessGeminiDirectRequest`, and remove the unused `cleanClaudeTools` no-op method if not referenced externally.
  - `tests/directPreprocessor.test.ts` — update tests to verify `ignoredTools` filtering, complete deletion when all tools are ignored, and Copy-on-Write reference preservation when no tools match.

---

### Task 1: Implement Copy-on-Write `ignoredTools` Filtering in `DirectPreprocessor`

**Files:**
- Modify: `src/services/directPreprocessor.ts`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Consumes: `RuntimeConfig`, `ClaudeRequest`, `ClaudeTool` from `src/types/index.ts`
- Produces: Copy-on-Write `ignoredTools` filtering in `DirectPreprocessor.preprocessClaudeDirectRequest` and `DirectPreprocessor.preprocessGeminiDirectRequest`.

- [x] **Step 1: Update `tests/directPreprocessor.test.ts` to assert `ignoredTools` filtering and Copy-on-Write reference preservation**

In `tests/directPreprocessor.test.ts`:
1. In test 1 (`'resolves model mappings, converts -high to output_config.effort=high, cleans system fingerprints, and strips empty system'`), where `IGNORED_TOOLS: 'Artifact,ArtifactCheck'` and `body.tools` has `Artifact` and `Bash`, assert:
   ```ts
   expect(res.directRequest.tools).toEqual([{ name: 'Bash', input_schema: { type: 'object' } }]);
   ```
2. Update `'preserves tools untouched by reference in preprocessClaudeDirectRequest and preprocessGeminiDirectRequest...'` to `'filters matching ignoredTools in Claude and Gemini direct requests while preserving untouched tool schemas and references when no tool matches'`:
   - When `IGNORED_TOOLS: 'Artifact'` and tools contain `[AskUserQuestion, Artifact]`, assert `claudeRes.directRequest.tools` has length 1 (`[claudeTools[0]]`, with `claudeRes.directRequest.tools[0] === claudeTools[0]`) and `geminiRes.modifiedBody.tools` has `functionDeclarations: [geminiTools[0].functionDeclarations[0]]`.
   - When all tools match `IGNORED_TOOLS`, assert `directRequest.tools` and `modifiedBody.tools` are `undefined`.
   - When `IGNORED_TOOLS` does not match any tool in the request (e.g. `IGNORED_TOOLS: 'NonExistentTool'`), assert `claudeRes2.directRequest.tools === claudeTools` and `geminiRes2.modifiedBody.tools === geminiTools`.
3. In `'applies top-level preprocessing to Gemini direct requests...'` (where `IGNORED_TOOLS: 'Artifact'`), assert `Artifact` is filtered out of `res.modifiedBody.tools[0].functionDeclarations` while `AskUserQuestion` stays untouched.

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL because `DirectPreprocessor` currently does not filter `ignoredTools`.

- [x] **Step 3: Implement Copy-on-Write `ignoredTools` filtering in `src/services/directPreprocessor.ts`**

1. In `preprocessClaudeDirectRequest` (before `return`):
   ```ts
   if (
     Array.isArray(directRequest.tools) &&
     directRequest.tools.length > 0 &&
     Array.isArray(config.ignoredTools) &&
     config.ignoredTools.length > 0
   ) {
     const ignoredSet = new Set(
       config.ignoredTools.map((t) => (t || '').trim().toLowerCase()).filter(Boolean)
     );
     if (ignoredSet.size > 0) {
       const getToolName = (tool: unknown): string => {
         if (!tool || typeof tool !== 'object') return '';
         const rec = tool as { name?: unknown; function?: { name?: unknown } };
         const rawName =
           typeof rec.name === 'string'
             ? rec.name
             : typeof rec.function?.name === 'string'
               ? rec.function.name
               : '';
         return rawName.trim().toLowerCase();
       };

       const hasIgnored = directRequest.tools.some((tool) => ignoredSet.has(getToolName(tool)));
       if (hasIgnored) {
         const filtered = directRequest.tools.filter((tool) => !ignoredSet.has(getToolName(tool)));
         if (filtered.length === 0) {
           delete directRequest.tools;
         } else {
           directRequest.tools = filtered;
         }
       }
     }
   }
   ```
2. In `preprocessGeminiDirectRequest` (before `return`):
   ```ts
   if (
     Array.isArray(modifiedBody.tools) &&
     modifiedBody.tools.length > 0 &&
     Array.isArray(config.ignoredTools) &&
     config.ignoredTools.length > 0
   ) {
     const ignoredSet = new Set(
       config.ignoredTools.map((t) => (t || '').trim().toLowerCase()).filter(Boolean)
     );
     if (ignoredSet.size > 0) {
       const rawTools = modifiedBody.tools as Array<Record<string, unknown>>;
       const hasIgnored = rawTools.some((entry) => {
         if (!entry || typeof entry !== 'object' || !Array.isArray(entry.functionDeclarations)) {
           return false;
         }
         return (entry.functionDeclarations as Array<Record<string, unknown>>).some((decl) => {
           const name = typeof decl?.name === 'string' ? decl.name.trim().toLowerCase() : '';
           return Boolean(name && ignoredSet.has(name));
         });
       });

       if (hasIgnored) {
         const cleanedTools: Array<Record<string, unknown>> = [];
         for (const rawTool of rawTools) {
           if (!rawTool || typeof rawTool !== 'object') continue;
           if (Array.isArray(rawTool.functionDeclarations)) {
             const filteredDecls = (
               rawTool.functionDeclarations as Array<Record<string, unknown>>
             ).filter((decl) => {
               if (!decl || typeof decl !== 'object') return false;
               const name = typeof decl.name === 'string' ? decl.name.trim().toLowerCase() : '';
               return !(name && ignoredSet.has(name));
             });
             const { functionDeclarations: _unused, ...otherKeys } = rawTool;
             if (filteredDecls.length > 0) {
               cleanedTools.push({ ...otherKeys, functionDeclarations: filteredDecls });
             } else if (Object.keys(otherKeys).length > 0) {
               cleanedTools.push(otherKeys);
             }
           } else {
             cleanedTools.push(rawTool);
           }
         }

         if (cleanedTools.length === 0) {
           delete modifiedBody.tools;
         } else {
           modifiedBody.tools = cleanedTools;
         }
       }
     }
   }
   ```

- [x] **Step 4: Format and run full verification pipeline**

Run: `npm run format && npm run check`
Expected: `typecheck` passes with 0 errors, `format:check` passes, and all 27 test suites pass.

- [x] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts tests/directPreprocessor.test.ts
git commit -m "feat(preprocessor): filter ignoredTools in Claude and Gemini direct mode"
```
