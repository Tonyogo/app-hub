# Claude Direct Mode `googleSearch` Tool Injection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inject a Claude-compliant `googleSearch` tool (`{ name: 'googleSearch', description: 'Google Search', input_schema: { type: 'object', properties: {} } }`) into `directRequest.tools` during `preprocessClaudeDirectRequest` when `config.enableGoogleSearchGrounding === true` (and `!options?.isCountTokens`), and ensure `convertClaudeToGeminiRequest` also maps `googleSearch` / `google_search` tool names to `{ googleSearch: {} }`.

**Architecture:** In `src/services/directPreprocessor.ts`, at the end of `preprocessClaudeDirectRequest`, if `config.enableGoogleSearchGrounding && !options?.isCountTokens`, preserve all existing client tools untouched and append `{ name: 'googleSearch', description: 'Google Search', input_schema: { type: 'object', properties: {} } }` if no tool named `googleSearch` (case-insensitive) is already present. In `src/services/geminiProxyConverter.ts`, add `toolName === 'googlesearch' || toolName === 'google_search' || toolType === 'googlesearch' || toolType === 'google_search'` to the server-side `googleSearch` matcher so both upstream Gemini proxies and local proxy mode translate it into `{ googleSearch: {} }`.

**Tech Stack:** TypeScript, Vitest.

**Spec:** Approved in-chat design (inject `{ name: 'googleSearch', description: 'Google Search', input_schema: { type: 'object', properties: {} } }` in `preprocessClaudeDirectRequest` when `enableGoogleSearchGrounding` is enabled without altering existing client tools).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new code.
- **Preserve Existing Client Tools**: Do not remove or modify any existing client tools in `directRequest.tools`.
- **CountTokens Exclusion**: Do not inject `googleSearch` when `options?.isCountTokens` is `true`.
- **Deduplication**: If `directRequest.tools` already contains a tool with `name` or `type` matching `googlesearch` or `google_search` (case-insensitive), do not append a duplicate.

## Review Focus

1. **Injection When `directRequest.tools` Is Undefined**: When `claudeBody.tools` is undefined and `config.enableGoogleSearchGrounding === true`, `preprocessClaudeDirectRequest` sets `directRequest.tools` to `[{ name: 'googleSearch', description: 'Google Search', input_schema: { type: 'object', properties: {} } }]`.
2. **Appending Alongside Existing Client Tools**: When `claudeBody.tools` has existing tools (e.g. `Bash`, `Read`), `preprocessClaudeDirectRequest` keeps all of them and appends the `googleSearch` tool at the end.
3. **Deduplication**: When `claudeBody.tools` already includes `{ name: 'googleSearch', ... }`, `preprocessClaudeDirectRequest` does not add a second copy.
4. **Exclusion on `isCountTokens: true`**: When `options?.isCountTokens` is `true`, `preprocessClaudeDirectRequest` does not inject `googleSearch`.
5. **Translation in `convertClaudeToGeminiRequest`**: When `convertClaudeToGeminiRequest` receives `{ name: 'googleSearch', description: 'Google Search', input_schema: { type: 'object', properties: {} } }`, it converts it into `{ googleSearch: {} }` in `tools` (and does not emit `googleSearch` inside `functionDeclarations`).

---

### Task 1: Inject `googleSearch` Tool in `preprocessClaudeDirectRequest` & Map in `convertClaudeToGeminiRequest`

**Files:**
- Modify: `src/services/directPreprocessor.ts:685-697`
- Modify: `src/services/geminiProxyConverter.ts:852-867`
- Modify: `tests/directPreprocessor.test.ts:458-493`
- Modify: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Consumes: `config.enableGoogleSearchGrounding: boolean`, `options?: { isCountTokens?: boolean }`
- Produces:
  - `directRequest.tools` containing `{ name: 'googleSearch', description: 'Google Search', input_schema: { type: 'object', properties: {} } }` when `config.enableGoogleSearchGrounding && !options?.isCountTokens`

- [x] **Step 1: Write the failing unit tests in `tests/directPreprocessor.test.ts` and `tests/geminiProxyConverter.test.ts`**

In `tests/directPreprocessor.test.ts`:
```typescript
  it('injects Claude-compliant googleSearch tool in preprocessClaudeDirectRequest when enableGoogleSearchGrounding is true (except isCountTokens)', async () => {
    const baseConfig = await configManager.getConfig();
    const config = {
      ...baseConfig,
      enableGoogleSearchGrounding: true,
    };

    // 1. Injects when tools is undefined
    const resNoTools = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello' }],
      },
      config
    );
    expect(resNoTools.directRequest.tools).toEqual([
      {
        name: 'googleSearch',
        description: 'Google Search',
        input_schema: {
          type: 'object',
          properties: {},
        },
      },
    ]);

    // 2. Appends alongside existing client tools without duplicating
    const resWithTools = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello' }],
        tools: [
          {
            name: 'Bash',
            description: 'Run bash',
            input_schema: { type: 'object', properties: { command: { type: 'string' } } },
          },
        ],
      },
      config
    );
    expect(resWithTools.directRequest.tools).toHaveLength(2);
    expect(resWithTools.directRequest.tools?.[0]?.name).toBe('Bash');
    expect(resWithTools.directRequest.tools?.[1]).toEqual({
      name: 'googleSearch',
      description: 'Google Search',
      input_schema: {
        type: 'object',
        properties: {},
      },
    });

    // 3. Does not inject when isCountTokens is true
    const resCountTokens = directPreprocessor.preprocessClaudeDirectRequest(
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello' }],
      },
      config,
      undefined,
      { isCountTokens: true }
    );
    expect(resCountTokens.directRequest.tools).toBeUndefined();
  });
```

In `tests/geminiProxyConverter.test.ts` (inside `'recognizes Claude Code WebSearch tool name and injects googleSearch when enableGoogleSearchGrounding is true'`):
```typescript
      const reqWithGoogleSearchTool: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Search news' }],
        tools: [
          {
            name: 'googleSearch',
            description: 'Google Search',
            input_schema: { type: 'object', properties: {} },
          },
        ],
      };
      const gemReq3 = convertClaudeToGeminiRequest(reqWithGoogleSearchTool);
      expect(gemReq3.tools).toEqual([{ googleSearch: {} }]);
      expect(gemReq3.toolConfig?.includeServerSideToolInvocations).toBe(true);
```

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts`
Expected: FAIL (`resNoTools.directRequest.tools` is `undefined`)

- [x] **Step 3: Implement `googleSearch` tool injection in `src/services/directPreprocessor.ts` and `src/services/geminiProxyConverter.ts`**

1. In `src/services/directPreprocessor.ts` inside `preprocessClaudeDirectRequest` (right after `this.cleanClaudeTools(directRequest.tools)` around line 688):
   ```typescript
   if (config.enableGoogleSearchGrounding && !options?.isCountTokens) {
     const toolsList: ClaudeTool[] = Array.isArray(directRequest.tools)
       ? [...directRequest.tools]
       : [];
     const hasGoogleSearch = toolsList.some((tool) => {
       if (!tool || typeof tool !== 'object') return false;
       const tName = typeof tool.name === 'string' ? tool.name.trim().toLowerCase() : '';
       const tType = typeof tool.type === 'string' ? tool.type.trim().toLowerCase() : '';
       return (
         tName === 'googlesearch' ||
         tName === 'google_search' ||
         tType === 'googlesearch' ||
         tType === 'google_search'
       );
     });
     if (!hasGoogleSearch) {
       toolsList.push({
         name: 'googleSearch',
         description: 'Google Search',
         input_schema: {
           type: 'object',
           properties: {},
         },
       });
     }
     directRequest.tools = toolsList;
   }
   ```
2. In `src/services/geminiProxyConverter.ts` around line 853:
   Add `toolType === 'googlesearch' || toolName === 'googlesearch' || toolType === 'google_search' || toolName === 'google_search'` to the server-side `googleSearch` condition so `{ name: 'googleSearch', ... }` is mapped directly to `{ googleSearch: {} }`.

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all test suites pass, zero TypeScript or Prettier errors, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts src/services/geminiProxyConverter.ts tests/directPreprocessor.test.ts tests/geminiProxyConverter.test.ts
git commit -m "feat(claude): inject googleSearch tool in preprocessClaudeDirectRequest when enabled"
```
