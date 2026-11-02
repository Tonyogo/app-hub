# Conversation View System Role Display Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Display inline `system` role messages as `System` (right-aligned alongside `User` messages) instead of `User` in the Request Logs detail Conversation View.

**Architecture:** Extract a pure role-mapping helper `resolveConversationMessageRole(rawRole)` in `ui/src/utils/logPayloadHelpers.ts` so both Claude `messages` and Gemini `contents` preserve `'system'` roles instead of collapsing them to `'user'`. Update `ConversationView.tsx` to use this helper, update `MessageBubble.tsx` so both `'user'` and `'system'` messages align to the right while displaying `System` label and `Shield` icon for `'system'` messages, and add `logs.system` i18n keys.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide React, Vitest.

**Spec:** In-chat bounded design approved by user (`system` and `User` both right-aligned, label changed from `User` to `System`).

## Global Constraints

- Zero `any` in new function signatures (`resolveConversationMessageRole(rawRole: unknown): 'user' | 'assistant' | 'system'`).
- Both `user` and `system` roles must be right-aligned (`items-end`, `flex-row-reverse`) in `MessageBubble.tsx`.
- Both `en.ts` and `zh.ts` locale files must stay strictly type-compatible with `Translations`.

## Review Focus

- Case-insensitive or whitespace-padded role strings (e.g., `'System'`, `' SYSTEM '`, `'model'`) should map to their canonical role `'system'` or `'assistant'`.
- Unknown, `null`, or `undefined` role values must safely default to `'user'`.

---

### Task 1: Role Resolution Helper & Unit Tests

**Files:**
- Modify: `ui/src/utils/logPayloadHelpers.ts`
- Test: `tests/logPayloadHelpers.test.ts`

**Interfaces:**
- Produces: `export function resolveConversationMessageRole(rawRole: unknown): 'user' | 'assistant' | 'system'`

- [x] **Step 1: Write the failing test in `tests/logPayloadHelpers.test.ts`**

```typescript
describe('logPayloadHelpers - resolveConversationMessageRole', () => {
  it('maps system, assistant/model, and user roles accurately', () => {
    expect(resolveConversationMessageRole('system')).toBe('system');
    expect(resolveConversationMessageRole('System')).toBe('system');
    expect(resolveConversationMessageRole('assistant')).toBe('assistant');
    expect(resolveConversationMessageRole('model')).toBe('assistant');
    expect(resolveConversationMessageRole('user')).toBe('user');
    expect(resolveConversationMessageRole(undefined)).toBe('user');
    expect(resolveConversationMessageRole(null)).toBe('user');
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/logPayloadHelpers.test.ts`
Expected: FAIL with `resolveConversationMessageRole is not a function` (or import error)

- [x] **Step 3: Implement `resolveConversationMessageRole(rawRole: unknown): 'user' | 'assistant' | 'system'` in `ui/src/utils/logPayloadHelpers.ts`**

 Normalize string input via `rawRole.trim().toLowerCase()`; return `'system'` for `'system'`, `'assistant'` for `'assistant'` or `'model'`, and `'user'` otherwise.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/logPayloadHelpers.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/logPayloadHelpers.ts tests/logPayloadHelpers.test.ts
git commit -m "feat(ui): add resolveConversationMessageRole helper for log chat view

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Update ConversationView, MessageBubble & Locale Strings

**Files:**
- Modify: `ui/src/i18n/locales/en.ts:330-333`
- Modify: `ui/src/i18n/locales/zh.ts:327-330`
- Modify: `ui/src/components/ConversationView.tsx:78-94`
- Modify: `ui/src/components/chat/MessageBubble.tsx:1-98`

**Interfaces:**
- Consumes: `resolveConversationMessageRole(rawRole: unknown): 'user' | 'assistant' | 'system'` from `ui/src/utils/logPayloadHelpers.ts`

- [x] **Step 1: Add `system: 'System'` to `logs` section in `ui/src/i18n/locales/en.ts` and `ui/src/i18n/locales/zh.ts`**

Add `system: 'System',` right after `user: 'User',` in both locale files.

- [x] **Step 2: Update `ui/src/components/ConversationView.tsx` to preserve `'system'` role**

Import `resolveConversationMessageRole` from `../utils/logPayloadHelpers` and replace the binary role checks in `clientReq.messages` and `clientReq.contents` with `const role = resolveConversationMessageRole(msg.role)` and `const role = resolveConversationMessageRole(contentItem.role)`.

- [x] **Step 3: Update `ui/src/components/chat/MessageBubble.tsx` to render `System` role right-aligned**

Import `Shield` from `lucide-react`. Define:
```typescript
const isUser = message.role === 'user';
const isSystem = message.role === 'system';
const isRightAligned = isUser || isSystem;
```
Use `isRightAligned` for right-alignment classes (`items-end`, `flex-row-reverse space-x-reverse`, bubble width/background classes), render `<Shield className="w-3.5 h-3.5" />` when `isSystem` is true, and render `{isSystem ? t('logs.system', 'System') : isUser ? t('logs.user', 'User') : t('logs.assistant', 'Claude Assistant')}` as the role label.

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: TypeScript check, Prettier check, Vitest suite, and Vite UI build all PASS with 0 errors.

- [x] **Step 5: Commit**

```bash
git add ui/src/i18n/locales/en.ts ui/src/i18n/locales/zh.ts ui/src/components/ConversationView.tsx ui/src/components/chat/MessageBubble.tsx
git commit -m "feat(ui): display system role messages as System in conversation view

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
