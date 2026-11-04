# Gemini Proxy Tool-Calling Protocol Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Align `app-hub`'s Gemini proxy mode tool-calling and thinking-signature conversion with `AIStudio2API` (`internal/api/anthropic.go`, `internal/api/thoughtsig.go`, `internal/api/generate.go`, `internal/aistudio/build.go`, `internal/aistudio/schema.go`) so multi-turn tool calls, thought signatures, complex JSON Schemas, built-in client/server tools, and multimodal tool results work reliably against Gemini upstreams.

**Architecture:** Enhance `DirectPreprocessor.slimHistoricalMessages` so historical assistant messages containing `tool_use` retain `redacted_thinking` blocks and `thinking` signatures (`signature` field) needed for subsequent Gemini turns. Upgrade `src/services/geminiProxyConverter.ts` with an LRU-bounded `ThoughtSignatureStore`, bidirectional `thoughtSignature` <-> `thinking.signature` / `redacted_thinking.data` propagation (with `"skip_thought_signature_validator"` fallback), `linkFunctionResults` queue matching (`id` + single-pending-call fallback), structured `functionResponse` + trailing media `inlineData` extraction, local `$ref` inlining + `const`/`anyOf` nullability schema normalization, and Anthropic built-in tool mapping (`bash_*`, `text_editor_*`, `memory_*`, `web_search_*`, `code_execution_*`, `web_fetch_*`).

**Tech Stack:** Cloudflare Workers, TypeScript, Web Streams API (`TransformStream`), Vitest.

**Spec:** Approved in-chat bounded design referencing `AIStudio2API` (`internal/api/anthropic.go`, `internal/api/thoughtsig.go`, `internal/api/generate.go`, `internal/aistudio/build.go`, `internal/aistudio/schema.go`).

## Global Constraints

- Zero `any` in all newly added or modified functions, classes, and interfaces (`AGENTS.md` Constraint 3).
- Do not weaken or delete any existing assertions in `tests/geminiProxyConverter.test.ts`, `tests/directPreprocessor.test.ts`, or `tests/workerRoutes.test.ts` (`AGENTS.md` Anti-Pattern 7).
- Every `functionCall` part sent to Gemini in `convertClaudeToGeminiRequest` must include a non-empty `thoughtSignature` on the `GeminiPart`: prefer client-supplied `thinking.signature` / `redacted_thinking.data`, then `thoughtSignatureStore.restore(...)`, and finally `"skip_thought_signature_validator"` (`AIStudio2API/internal/aistudio/build.go:213-218`).
- `toolConfig` must only be emitted when `functionDeclarations` is non-empty (or `mode === 'NONE'`, or `includeServerSideToolInvocations === true`), and `allowedFunctionNames` must only include declared function names (`AIStudio2API/internal/aistudio/build.go:59-80`).

## Review Focus

- Historical assistant messages before the last human turn that contain `tool_use` blocks must NOT lose their `thinking.signature` or `redacted_thinking.data` during `directPreprocessor.slimHistoricalMessages`; slimming may clear long `thinking` text on historical turns if `signature` is present (or convert it to `redacted_thinking`), while preserving `redacted_thinking` blocks intact.
- When Gemini returns a `functionCall` part carrying `thoughtSignature` without a preceding `thought: true` part in the same turn, `convertGeminiToClaudeResponse` and `createGeminiToClaudeSseTransformStream` must emit a `{ type: 'redacted_thinking', data: part.thoughtSignature }` block immediately before the `tool_use` block; when a `thinking` block is currently open, the signature must be attached to that `thinking` block (`signature` field in non-stream, `signature_delta` before `content_block_stop` in stream).
- When `tool_result.content` is an array of blocks containing both text blocks and `image`/`document` base64 blocks, `convertClaudeToGeminiRequest` must place the joined text into `functionResponse.response` (`{ result: ... }` or `{ error: ... }` when `is_error: true`) and append the extracted `inlineData` parts immediately after the `functionResponse` part in the same user turn (`AIStudio2API/internal/api/anthropic.go:426-433`).
- When a tool's `input_schema` uses local `$ref` pointers to `#/$defs/...` or `#/definitions/...`, `const` values, `anyOf`/`oneOf` with `{ type: 'null' }`, or `required` keys missing from `properties`, `sanitizeGeminiSchema` must inline the `$ref` definitions (guarding against circular references), convert `const` to `enum`, convert `{ type: 'null' }` branches into `nullable: true`, and define missing `required` properties so Gemini `/v1beta` does not reject the declaration.
- When `claudeReq.tools` includes Anthropic versioned client tools (`bash_*`, `text_editor_*`, `memory_*`) or server tools (`web_search_*`, `code_execution_*`, `web_fetch_*`, `url_context`, `google_maps`), `convertClaudeToGeminiRequest` must map client tools to their canonical `functionDeclarations` schemas and server tools to Gemini `{ googleSearch: {} }`, `{ codeExecution: {} }`, `{ urlContext: {} }`, or `{ googleMaps: {} }` entries.

---

### Task 1: Preserve Tool-Call Thought Signatures in `DirectPreprocessor.slimHistoricalMessages`

**Files:**
- Modify: `src/services/directPreprocessor.ts:165-218`
- Test: `tests/directPreprocessor.test.ts`

**Interfaces:**
- Modifies: `DirectPreprocessor.slimHistoricalMessages(messages: ClaudeMessage[]): ClaudeMessage[]`

- [x] **Step 1: Write the failing test in `tests/directPreprocessor.test.ts`**

Add a test in `tests/directPreprocessor.test.ts` verifying that `slimHistoricalMessages` strips pure historical `thinking` blocks without signatures, but preserves `redacted_thinking` blocks and `thinking` blocks that carry a non-empty `signature` when the assistant message precedes or accompanies tool calls:

```typescript
  it('preserves redacted_thinking and signed thinking signatures on historical assistant messages while slimming unsigned thinking text', () => {
    const messages = [
      { role: 'user', content: 'First question' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Unsigned long thought that should be removed' },
          { type: 'thinking', thinking: 'Signed thought text', signature: 'sig-123' },
          { type: 'redacted_thinking', data: 'sig-redacted-456' },
          { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'file.txt' }],
      },
      { role: 'user', content: 'Second human question' },
    ];

    const slimmed = directPreprocessor.slimHistoricalMessages(messages);
    expect(slimmed[1].content).toEqual([
      { type: 'thinking', thinking: '', signature: 'sig-123' },
      { type: 'redacted_thinking', data: 'sig-redacted-456' },
      { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
    ]);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: FAIL (`slimmed[1].content` only has `tool_use` because both `thinking` and `redacted_thinking` were filtered out)

- [x] **Step 3: Update `slimHistoricalMessages` in `src/services/directPreprocessor.ts`**

In `src/services/directPreprocessor.ts`:
- For historical assistant messages (`index < lastHumanIndex`), iterate over `msg.content`:
  - If `block.type === 'thinking'`:
    - If `typeof block.signature === 'string' && block.signature.trim().length > 0`, keep `{ ...block, thinking: '' }` so the signature is preserved for Gemini proxy tool-call turns without carrying the bulky historical thought text.
    - Otherwise drop the unsigned `thinking` block.
  - If `block.type === 'redacted_thinking'`:
    - If `typeof block.data === 'string' && block.data.trim().length > 0`, keep the `redacted_thinking` block.
    - Otherwise drop it.
  - Keep all other blocks (`text`, `tool_use`, etc.).

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/directPreprocessor.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/services/directPreprocessor.ts tests/directPreprocessor.test.ts
git commit -m "fix(preprocessor): preserve thinking signatures and redacted_thinking in historical messages

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Upgrade Schema Sanitization (`$ref` Inlining, `const`, Nullable Unions, Required Properties) & Built-in Tool Mapping

**Files:**
- Modify: `src/types/index.ts:315-385`
- Modify: `src/services/geminiProxyConverter.ts:1-95,245-286`
- Test: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Updates in `src/types/index.ts`:
  - `GeminiPart`: add `thoughtSignature?: string`, `functionCall?: { id?: string; name: string; args: Record<string, unknown> }`, `functionResponse?: { id?: string; name: string; response: Record<string, unknown> }`
  - `GeminiTool`: add `googleSearch?: Record<string, unknown>`, `codeExecution?: Record<string, unknown>`, `urlContext?: Record<string, unknown>`, `googleMaps?: Record<string, unknown>`
  - `GeminiToolConfig`: add `includeServerSideToolInvocations?: boolean`, update `mode?: 'AUTO' | 'ANY' | 'NONE' | 'VALIDATED'`
  - `ClaudeContentBlockResult`: add `signature?: string`, `data?: string` and `'redacted_thinking'` to `type` union
- Produces in `src/services/geminiProxyConverter.ts`:
  - `export function inlineSchemaRefs(schema: unknown): unknown`
  - `export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown>`

- [x] **Step 1: Write the failing unit tests in `tests/geminiProxyConverter.test.ts`**

Add tests in `tests/geminiProxyConverter.test.ts` for:
1. `sanitizeGeminiSchema` inlining local `$ref` (`#/$defs/...` and `#/definitions/...`) with circular reference protection, converting `const` into `type` + `enum` (or description annotation), flattening `anyOf`/`oneOf` `{ type: 'null' }` variants into `nullable: true`, inferring implicit `type: 'object'` / `type: 'array'` / `type: 'string'`, and defining missing `required` properties in `properties`:
```typescript
    it('inlines local $defs/$ref, converts const to enum, normalizes nullable anyOf/oneOf, and defines missing required properties', () => {
      const complexSchema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $defs: {
          OptionItem: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              mode: { const: 'fast', title: 'ModeTitle' },
            },
            required: ['label', 'undeclaredReq'],
          },
        },
        type: 'object',
        properties: {
          option: { $ref: '#/$defs/OptionItem' },
          nullableChoice: {
            anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }],
          },
          untypedArray: {
            items: { type: 'integer' },
          },
        },
        required: ['option', 'missingTopProp'],
      };

      const sanitized = sanitizeGeminiSchema(complexSchema);
      expect(sanitized).not.toHaveProperty('$defs');
      expect(sanitized).not.toHaveProperty('definitions');

      const props = sanitized.properties as Record<string, any>;
      expect(props.option).toEqual({
        type: 'object',
        properties: {
          label: { type: 'string' },
          mode: { type: 'string', enum: ['fast'] },
          undeclaredReq: { type: 'string' },
        },
        required: ['label', 'undeclaredReq'],
      });
      expect(props.nullableChoice).toEqual({
        type: 'string',
        minLength: 1,
        nullable: true,
      });
      expect(props.untypedArray).toEqual({
        type: 'array',
        items: { type: 'integer' },
      });
      expect(props.missingTopProp).toBeDefined();
    });
```
2. `convertClaudeToGeminiRequest` mapping Anthropic built-in client tools (`bash_20250124`, `text_editor_20250124`, `memory_20250124`) and server tools (`web_search_20250305`, `code_execution_20250522`, `web_fetch_20250305`), and omitting `toolConfig.functionCallingConfig` when no function declarations exist:
```typescript
    it('maps Anthropic built-in client tools (bash/text_editor) and server tools (web_search/code_execution) and sets includeServerSideToolInvocations', () => {
      const req: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'Run ls and search web' }],
        tools: [
          { type: 'bash_20250124', name: 'bash' },
          { type: 'text_editor_20250124', name: 'str_replace_editor' },
          { type: 'web_search_20250305', name: 'web_search' },
          { type: 'code_execution_20250522', name: 'code_execution' },
        ],
        tool_choice: { type: 'auto' },
      };

      const gemReq = convertClaudeToGeminiRequest(req);
      expect(gemReq.tools).toBeDefined();
      const fnDecls = gemReq.tools?.[0]?.functionDeclarations;
      expect(fnDecls).toHaveLength(2);
      expect(fnDecls?.[0].name).toBe('bash');
      expect(fnDecls?.[0].parameters).toMatchObject({
        type: 'object',
        properties: { command: { type: 'string' }, restart: { type: 'boolean' } },
      });
      expect(fnDecls?.[1].name).toBe('str_replace_editor');
      expect(gemReq.tools).toContainEqual({ googleSearch: {} });
      expect(gemReq.tools).toContainEqual({ codeExecution: {} });
      expect(gemReq.toolConfig?.includeServerSideToolInvocations).toBe(true);
    });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/geminiProxyConverter.test.ts`
Expected: FAIL

- [x] **Step 3: Implement schema normalization and built-in tool mapping in `src/types/index.ts` and `src/services/geminiProxyConverter.ts`**

1. Update `src/types/index.ts` interfaces (`GeminiPart`, `GeminiTool`, `GeminiToolConfig`, `ClaudeContentBlockResult`).
2. In `src/services/geminiProxyConverter.ts`:
   - Implement `inlineSchemaRefs(schema: unknown)` matching `AIStudio2API/internal/aistudio/schema.go:761-820`: collect root `$defs` and `definitions` into `#/$defs/<name>` and `#/definitions/<name>`, recursively replace `$ref` nodes while tracking `active: Set<string>` to avoid circular loops, and remove `$defs` and `definitions`.
   - Enhance `sanitizeGeminiSchema(schema: unknown)`:
     - Run `inlineSchemaRefs` first.
     - Handle `const`: if string, set `type: 'string'` and `enum: [value]`; if number/integer/boolean, set corresponding `type` and append `"The value must be: " + JSON.stringify(value)` to `description`.
     - Handle `anyOf` / `oneOf`: filter out `{ type: 'null' }` variants and set `nullable: true`; if only 1 non-null variant remains and parent has no conflicting `type`, merge that single variant into the current object instead of wrapping in single-element `anyOf`.
     - Infer implicit `type`: if `type` is absent, infer `'object'` when `properties` or `required` exists, `'array'` when `items` or `prefixItems` exists, `'string'` when `enum`, `pattern`, `format`, `minLength`, or `maxLength` exists. If `type === 'array'` and `items` is missing, default `items: { type: 'string' }`.
     - Canonicalize integer fields (`minItems`, `maxItems`, `minProperties`, `maxProperties`, `minLength`, `maxLength`) and strip `null`-valued schema keys.
     - Ensure every key listed in `required` exists in `properties` (if missing, initialize `properties[reqKey] = { type: 'string' }`).
   - In `convertClaudeToGeminiRequest`:
     - Map Anthropic built-in client tools (`bash_*`, `text_editor_*`, `memory_*`) and server tools (`web_search_*`, `image_search`, `web_fetch_*`, `url_context`, `code_execution_*`, `google_maps`) following `AIStudio2API/internal/api/anthropic.go:481-609` and `build.go:59-80, 271-347`.
     - Set `toolConfig.includeServerSideToolInvocations = true` when both `functionDeclarations` and server-side tools (`googleSearch`, `codeExecution`, `urlContext`, `googleMaps`) are present.
     - Only attach `toolConfig.functionCallingConfig` when `functionDeclarations.length > 0` (or `mode === 'NONE'`), and filter `allowedFunctionNames` against declared function names.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/geminiProxyConverter.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add src/types/index.ts src/services/geminiProxyConverter.ts tests/geminiProxyConverter.test.ts
git commit -m "feat(proxy): align tool schema normalization and built-in tools with AIStudio2API

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Thought Signature Store, `linkFunctionResults` Pairing, and Multimodal `tool_result` Conversion

**Files:**
- Modify: `src/services/geminiProxyConverter.ts`
- Test: `tests/geminiProxyConverter.test.ts`

**Interfaces:**
- Produces in `src/services/geminiProxyConverter.ts`:
  - `export class ThoughtSignatureStore` with `remember(call: { id?: string; name: string; args?: unknown; thoughtSignature?: string }): void`, `restore(call: { id?: string; name: string; args?: unknown }): string | undefined`, and `clear(): void`
  - `export const thoughtSignatureStore: ThoughtSignatureStore`

- [x] **Step 1: Write the failing unit tests in `tests/geminiProxyConverter.test.ts`**

Add unit tests in `tests/geminiProxyConverter.test.ts` for:
1. Bidirectional `thoughtSignature` propagation and fallback:
   - When Gemini response (non-stream and stream) returns a `thought: true` part with `thoughtSignature: 'sig-thought-1'` followed by `functionCall`, the Claude `thinking` block receives `signature: 'sig-thought-1'` (and in SSE stream emits `signature_delta`).
   - When Gemini response (non-stream and stream) returns a `functionCall` part with `thoughtSignature: 'sig-direct-call'` and NO preceding `thinking` block, a `{ type: 'redacted_thinking', data: 'sig-direct-call' }` block is emitted right before `tool_use`, and `thoughtSignatureStore` remembers the signature by `id + name + canonicalArgs`.
   - When converting a multi-turn Claude request back to Gemini:
     - `thinking.signature` or `redacted_thinking.data` preceding `tool_use` is attached to the `functionCall` part as `thoughtSignature`;
     - If client stripped the thinking blocks on replay, `thoughtSignatureStore` restores the remembered signature;
     - If neither is present, `thoughtSignature` defaults to `'skip_thought_signature_validator'`.
2. `functionCall` / `functionResponse` IDs, `linkFunctionResults` single-pending-call fallback, `is_error` formatting (`{ error: ... }`), JSON object preservation in `functionResponse.response`, and multimodal `tool_result` media extraction into trailing `inlineData` parts:
```typescript
    it('propagates thoughtSignature, pairs tool_result via queue, formats JSON/error responses, and extracts media from tool_result', () => {
      const claudeReq: ClaudeRequest = {
        model: 'gemini-2.5-pro',
        messages: [
          { role: 'user', content: 'Inspect image and run query' },
          {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Checking...', signature: 'sig-from-thinking' },
              {
                type: 'tool_use',
                id: 'toolu_01',
                name: 'read_image',
                input: { path: 'a.png' },
              },
              {
                type: 'redacted_thinking',
                data: 'sig-from-redacted',
              },
              {
                type: 'tool_use',
                id: 'toolu_02',
                name: 'run_sql',
                input: { query: 'SELECT 1' },
              },
              {
                type: 'tool_use',
                id: 'toolu_03',
                name: 'failing_tool',
                input: {},
              },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_01',
                content: [
                  { type: 'text', text: 'Image loaded' },
                  {
                    type: 'image',
                    source: { type: 'base64', media_type: 'image/png', data: 'QUJD' },
                  },
                ],
              },
              {
                type: 'tool_result',
                tool_use_id: 'toolu_02',
                content: '{"rows":[{"count":1}]}',
              },
              {
                type: 'tool_result',
                tool_use_id: 'toolu_03',
                is_error: true,
                content: 'Permission denied',
              },
            ],
          },
        ],
      };

      const gemReq = convertClaudeToGeminiRequest(claudeReq);
      const modelParts = gemReq.contents[1].parts;
      expect(modelParts).toEqual([
        { text: 'Checking...', thought: true },
        {
          functionCall: { id: 'toolu_01', name: 'read_image', args: { path: 'a.png' } },
          thoughtSignature: 'sig-from-thinking',
        },
        {
          functionCall: { id: 'toolu_02', name: 'run_sql', args: { query: 'SELECT 1' } },
          thoughtSignature: 'sig-from-redacted',
        },
        {
          functionCall: { id: 'toolu_03', name: 'failing_tool', args: {} },
          thoughtSignature: 'skip_thought_signature_validator',
        },
      ]);

      const userToolParts = gemReq.contents[2].parts;
      expect(userToolParts).toEqual([
        {
          functionResponse: {
            id: 'toolu_01',
            name: 'read_image',
            response: { result: 'Image loaded' },
          },
        },
        {
          inlineData: {
            mimeType: 'image/png',
            data: 'QUJD',
          },
        },
        {
          functionResponse: {
            id: 'toolu_02',
            name: 'run_sql',
            response: { rows: [{ count: 1 }] },
          },
        },
        {
          functionResponse: {
            id: 'toolu_03',
            name: 'failing_tool',
            response: { error: 'Permission denied' },
          },
        },
      ]);
    });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/geminiProxyConverter.test.ts`
Expected: FAIL

- [x] **Step 3: Implement `ThoughtSignatureStore`, `thoughtSignature` handling, `linkFunctionResults`, and `functionResultParts` in `src/services/geminiProxyConverter.ts`**

In `src/services/geminiProxyConverter.ts`:
1. Implement `ThoughtSignatureStore` (capacity 4096, canonical JSON key `id + '\0' + name + '\0' + canonicalizeJson(args)`, matching `AIStudio2API/internal/api/thoughtsig.go`).
2. In `convertClaudeToGeminiRequest`:
   - Track `pendingSignature` per assistant message across `thinking` (`block.signature`) and `redacted_thinking` (`block.data`) blocks:
     - When encountering a `tool_use` block, resolve signature: `pendingSignature || thoughtSignatureStore.restore({ id: block.id, name: block.name, args: toolArgs }) || 'skip_thought_signature_validator'`, attach `thoughtSignature` to the `GeminiPart`, and clear `pendingSignature`.
     - Include `id: block.id` on `functionCall` when `block.id` is non-empty.
   - Track `pendingCalls: Array<{ id: string; name: string }>` across turns (matching `linkFunctionResults` in `AIStudio2API/internal/aistudio/request.go:123-158`):
     - Match `tool_result` by `tool_use_id === call.id` first; if not found and `pendingCalls.length === 1`, fall back to `pendingCalls[0].name`; otherwise fall back to `toolIdToName.get(toolId) || block.name || 'tool'`.
   - Implement `extractFunctionResultAndMedia` (matching `functionResultParts` in `AIStudio2API/internal/api/generate.go:297-359`):
     - When `block.content` is an array of content blocks, join `text` blocks with `\n`, convert `image`/`document` base64 blocks into trailing `GeminiPart` (`inlineData`), and wrap the text as `{ error: joinedText }` when `block.is_error` is true or `{ result: joinedText }` otherwise (if `joinedText` is a valid JSON object string and `!block.is_error`, parse and use that JSON object directly).
     - When `block.content` is a string or object: if `block.is_error` is true, produce `{ error: ... }`; else if `block.content` is a JSON object (or string parsing to a non-array JSON object), use that object directly as `response`, otherwise wrap in `{ result: block.content }`.
     - Include `id: toolId` on `functionResponse` when `toolId` is non-empty.
3. In `convertGeminiToClaudeResponse` and `createGeminiToClaudeSseTransformStream`:
   - Reuse `part.functionCall.id` if non-empty, otherwise generate `generateRandomId('toolu_')`.
   - When `part.thoughtSignature` is present on a `functionCall` part, store it in `thoughtSignatureStore.remember({ id: toolId, name: part.functionCall.name, args: toolArgs, thoughtSignature: part.thoughtSignature })`.
   - Attach `signature` to `thinking` blocks (in non-stream `{ type: 'thinking', thinking: text, ...(signature ? { signature } : {}) }`; in stream emit `signature_delta` before closing a `thinking` block that received a `thoughtSignature`, or emit a `redacted_thinking` block if a `functionCall` carries `thoughtSignature` when not in a `thinking` block, matching `AIStudio2API/internal/api/anthropic.go:693-726, 901-924, 978-1018`).

- [x] **Step 4: Run full verification pipeline**

Run: `npm run check && npm run build`
Expected: `typecheck`, `format:check`, `vitest run`, and `vite build` all PASS with zero errors.

- [x] **Step 5: Commit**

```bash
git add src/services/geminiProxyConverter.ts tests/geminiProxyConverter.test.ts
git commit -m "feat(proxy): support thoughtSignature round-trip, tool IDs, and multimodal tool results

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
