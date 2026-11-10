# Pure Passthrough Forwarding Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `passthrough` upstream mode forward requests to the upstream server 100% untouched (preserving the original request body byte-for-byte and original URL path without applying `modelMappings`, `countTokensModel`, or `-high` model rewriting).

**Architecture:** Update the `isPassthroughMode` branches in `src/routes/claudeDirectRoutes.ts` (`/v1/messages` and `/v1/messages/count_tokens`) and `src/routes/geminiDirectRoutes.ts` (`/v1beta/*` and `/v1/models/*:*`) so that passthrough requests send `rawBodyText` verbatim and use the original `cleanPath` URL without rewriting the model name in either the JSON body or the URL path. Record `targetModel` as the original requested model in transaction logs when forwarding in passthrough mode.

**Tech Stack:** TypeScript 5.6, Hono 4.6, Vitest.

**Spec:** Approved in-chat design (Pure Passthrough Forwarding without Model Rewriting or Preprocessing).

## Global Constraints

- Never introduce `any` in any new or modified code.
- In `passthrough` mode (`selection.server.type === 'passthrough'`), the outbound `fetch` body must be the exact `rawBodyText` string received from the client (zero JSON mutation, zero model rewriting).
- In `passthrough` mode on Gemini routes, the outbound `targetUrl` path must use `cleanPath` (preserving the client's original model segment in `/v1beta/models/{rawModel}:...` rather than substituting `finalModelName`).
- In `passthrough` mode, `stripKeyQueryParam` on Gemini routes and `buildDirectClaudeHeaders` / `buildDirectGeminiHeaders` still attach the selected node's API key (or client key) so authentication works seamlessly.

## Review Focus

1. **Byte-for-byte body preservation on Claude `/v1/messages` and `/v1/messages/count_tokens`**: Even when `modelMappings` or `countTokensModel` is configured globally, a request routed to a `passthrough` node must forward `rawBodyText` verbatim (`capturedBodyText === rawClientPayload`), keeping the original `"model"` value intact.
2. **Original URL path preservation on Gemini `/v1beta/*` and `/v1/models/*:*`**: Even when `modelMappings` or `countTokensModel` is configured globally, a Gemini request to `/v1beta/models/gemini-alias:generateContent` or `:countTokens` routed to a `passthrough` node must hit `${baseUrl}/v1beta/models/gemini-alias:generateContent` (not the mapped model path).
3. **Accurate `targetModel` in transaction logs for passthrough requests**: Transaction logs saved for passthrough requests must record `targetModel: originalModel` (Claude) and `targetModel: rawModel || finalModelName` (Gemini) instead of the unused mapped model name.
4. **Unused `rewriteClaudeModelInRawJson` cleanup**: Remove unused `rewriteClaudeModelInRawJson` import from `src/routes/claudeDirectRoutes.ts`.

---

## File Structure

- **Modify:**
  - `src/routes/claudeDirectRoutes.ts` — remove `rewriteClaudeModelInRawJson` calls in `/v1/messages` and `/v1/messages/count_tokens` when `isPassthroughMode` is `true`, setting `requestBodyString = rawBodyText` and logging `targetModel: isPassthroughMode ? originalModel : cleanModelName`.
  - `src/routes/geminiDirectRoutes.ts` — use `cleanPath` instead of `targetPath` in `targetUrl` when `isPassthroughMode` is `true`, and log `targetModel: isPassthroughMode ? rawModel || finalModelName : finalModelName`.
  - `tests/workerRoutes.test.ts` — update the passthrough test to assert exact byte-for-byte body preservation on Claude (`/v1/messages` and `/v1/messages/count_tokens`) and original URL path + body preservation on Gemini (`/v1beta/models/*`).

---

### Task 1: Pure Passthrough Forwarding in Claude & Gemini Routes

**Files:**
- Modify: `src/routes/claudeDirectRoutes.ts`
- Modify: `src/routes/geminiDirectRoutes.ts`
- Test: `tests/workerRoutes.test.ts`

**Interfaces:**
- Consumes: `inspectClaudeRawJsonBody`, `buildDirectClaudeHeaders`, `buildDirectGeminiHeaders`, `stripKeyQueryParam` from `src/utils/requestHelper.ts`
- Produces: Pure byte-for-byte request body and original URL path forwarding whenever `selection.server.type === 'passthrough'`.

- [x] **Step 1: Update the passthrough test in `tests/workerRoutes.test.ts` to assert pure forwarding without model rewriting**

In `tests/workerRoutes.test.ts` (around line 1425), update `'forwards Claude and Gemini requests in passthrough mode...'`:
- Configure `countTokensModel: 'gemini-flash-lite-latest'` alongside `modelMappings: { 'claude-alias': 'claude-sonnet-4-5-high', 'gemini-alias': 'gemini-2.5-pro-high' }`.
- For `POST /v1/messages` with `rawClaudePayload` (`model: 'claude-alias'`):
  - Assert `expect(capturedClaudeBodyText).toBe(rawClaudePayload);` (exact byte-for-byte match, `sentClaudeObj.model` is `'claude-alias'`).
- For `POST /v1/messages/count_tokens` with `rawClaudePayload`:
  - Assert `expect(capturedClaudeBodyText).toBe(rawClaudePayload);` (`model` is still `'claude-alias'`, not rewritten to `countTokensModel`).
- For `POST /v1beta/models/gemini-alias:generateContent` with `rawGeminiPayload`:
  - Assert `expect(capturedGeminiUrl).toBe('https://passthrough-upstream.example.com/v1beta/models/gemini-alias:generateContent');` (original URL path preserved, not rewritten to `gemini-2.5-pro`).
  - Assert `expect(capturedGeminiBodyText).toBe(rawGeminiPayload);`.

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/workerRoutes.test.ts`
Expected: FAIL because `claudeDirectRoutes.ts` rewrites `"model": "claude-alias"` to `"claude-sonnet-4-5"` and `geminiDirectRoutes.ts` rewrites the URL path to `gemini-2.5-pro`.

- [x] **Step 3: Update `src/routes/claudeDirectRoutes.ts` and `src/routes/geminiDirectRoutes.ts` for pure passthrough forwarding**

1. In `src/routes/claudeDirectRoutes.ts`:
   - Remove `rewriteClaudeModelInRawJson` from the `../utils/requestHelper` import list.
   - In `claudeDirectRoutes.post('/messages', ...)`:
     - Under `if (isPassthroughMode)`, set `requestBodyString = rawBodyText;`.
     - Define `const effectiveTargetModel = isPassthroughMode ? originalModel : cleanModelName;` and use `targetModel: effectiveTargetModel` in `txCtx` and in the `catch` block's `payloadLogger.saveTransaction` call.
   - In `claudeDirectRoutes.post('/messages/count_tokens', ...)`:
     - Under `if (isPassthroughMode)`, set `requestBodyString = rawBodyText;`.
     - Define `const effectiveTargetModel = isPassthroughMode ? originalModel : cleanModelName;` and use `targetModel: effectiveTargetModel` in the `payloadLogger.saveTransaction` calls.
2. In `src/routes/geminiDirectRoutes.ts`:
   - After `const isPassthroughMode = selection.server.type === 'passthrough';`:
     - Define `const effectiveTargetPath = isPassthroughMode ? cleanPath : targetPath;`.
     - Define `const effectiveTargetModel = isPassthroughMode ? rawModel || finalModelName : finalModelName;`.
     - Set `const targetUrl = `${selection.server.url.replace(/\/+$/, '')}/${effectiveTargetPath}${cleanSearch}`;`.
     - Use `targetModel: effectiveTargetModel` in `txCtx` and in the `catch` block's `payloadLogger.saveTransaction` call.

- [x] **Step 4: Format and run full verification pipeline**

Run: `npm run format && npm run check`
Expected: `typecheck` passes with 0 errors, `format:check` passes, and all 27 test suites pass.

- [x] **Step 5: Commit**

```bash
git add src/routes/claudeDirectRoutes.ts src/routes/geminiDirectRoutes.ts tests/workerRoutes.test.ts
git commit -m "feat(routes): make passthrough mode forward raw request body and URL path untouched"
```
