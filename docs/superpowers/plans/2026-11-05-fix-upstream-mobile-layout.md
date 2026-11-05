# Upstream Node Mobile Responsive Layout Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the crowded and overflowing mobile layout on upstream server node cards and the API Keys capsule manager in `ConfigModal.tsx` while preserving the single-row desktop layout.

**Architecture:** Refactor the collapsed upstream node header in `ui/src/components/ConfigModal.tsx` to use a responsive two-tier flex-wrap layout on mobile (`< 640px`) and a single horizontal row on `sm:` and above (`flex-wrap sm:flex-nowrap` with responsive `order-*` and `basis-full sm:basis-auto`). Add `min-w-0` and text truncation guards to the API Keys input bar and key capsules so mobile browsers (which enforce `font-size: 16px !important` on inputs under `767px`) never push buttons out of bounds.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat mobile layout design.

## Global Constraints

- **Preserve Existing Test IDs & Handlers**: Keep all existing `data-testid` attributes (`server-weight-dec-${idx}`, `server-weight-input-${idx}`, `server-weight-inc-${idx}`, `server-keys-toggle-visibility-${idx}`, `server-keys-clear-${idx}`, `server-key-input-${idx}`, `server-key-add-btn-${idx}`, `server-key-remove-${idx}-${kIdx}`) and click-propagation guards (`e.stopPropagation()`).
- **Mobile iOS 16px Input Compatibility**: Because `ui/src/index.css` sets `font-size: 16px !important` on all `input` elements below `767px`, flex-row inputs must include `min-w-0` and explicit compact heights/widths so they never overflow their container on 320px–390px viewports.
- **No `any` Introduced**: Maintain strict TypeScript typing across all files.

## Review Focus

1. **Collapsed Node Row on Narrow Mobile Viewports (320px–375px)**: Identity badges (`#1`, status dot, node name, mode badge) and primary switches (Enable switch, Delete, Expand chevron) occupy Row 1; model/key count badges and the weight stepper (`[-][weight][+]`) + traffic share pill (`%`) occupy Row 2 (`basis-full sm:basis-auto`).
2. **Add Key Input Flex Overflow**: On mobile (`font-size: 16px !important`), `<input data-testid="server-key-input-...">` without `min-w-0` expands to its intrinsic `size=20` width (~220px) and pushes the `添加` button outside the card. Adding `min-w-0` keeps the button aligned inside the card.
3. **Plaintext Key Capsule Overflow**: When plaintext key visibility is toggled on (`isRevealed = true`), a 39-character Gemini key must truncate cleanly (`truncate max-w-[170px] sm:max-w-[320px]`) without pushing the Copy and Remove buttons off-screen.
4. **Upstream Header Toolbar Wrapping**: The top toolbar (`上游服务节点` + `全部展开 | 全部折叠 | 填入官方默认`) must use `flex-wrap gap-y-1.5` and `whitespace-nowrap` on buttons so labels never break vertically on narrow screens.
5. **Click Propagation on Mobile Second Row**: Tapping anywhere in the mobile second row's weight stepper or share pill must not toggle card expansion (`e.stopPropagation()`).

---

### Task 1: Responsive Mobile Layout for Upstream Node Header & API Keys Manager

**Files:**
- Modify: `ui/src/components/ConfigModal.tsx:1258-1587,1714-1885`
- Test: `tests/mobileViewportHelper.test.ts`

**Interfaces:**
- Consumes: `ConfigModal.tsx` existing state & handlers (`handleUpdateServerWeight`, `toggleServerExpand`, `handleDeleteServer`, `handleAddServerKeys`, `handleCopyServerKey`, `handleRemoveServerKey`, `handleClearServerKeys`, `toggleServerKeyVisibility`).
- Produces: Mobile-safe responsive DOM classes verified by invariant tests in `tests/mobileViewportHelper.test.ts`.

- [x] **Step 1: Add failing mobile layout invariant test in `tests/mobileViewportHelper.test.ts`**

In `tests/mobileViewportHelper.test.ts`, inside `describe('Mobile Input Auto-Zoom Prevention DOM & CSS Invariants', () => { ... })`, load `ui/src/components/ConfigModal.tsx` and add a test verifying the responsive upstream node layout invariants:

```typescript
  it('ui/src/components/ConfigModal.tsx uses responsive flex-wrap two-row mobile layout for upstream node header and min-w-0 on key input', () => {
    const configModalPath = path.resolve(__dirname, '../ui/src/components/ConfigModal.tsx');
    const configModal = fs.readFileSync(configModalPath, 'utf-8');

    // Collapsed node header wraps into 2 rows on mobile (order-3 sm:order-2 basis-full sm:basis-auto)
    expect(configModal).toContain('flex-wrap sm:flex-nowrap');
    expect(configModal).toContain('order-3 sm:order-2 w-full basis-full sm:w-auto sm:basis-auto');

    // Key input has min-w-0 so 16px mobile font-size does not push the Add button out of the card
    expect(configModal).toMatch(
      /data-testid=\{`server-key-input-\$\{idx\}`\}[\s\S]*?className="[^"]*min-w-0/
    );

    // Key capsule text truncates on mobile so revealed plaintext keys do not overflow horizontally
    expect(configModal).toContain('truncate max-w-[170px] sm:max-w-[320px]');
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/mobileViewportHelper.test.ts`
Expected: FAIL because `ConfigModal.tsx` currently uses a non-wrapping single row and lacks `min-w-0` / mobile capsule truncation.

- [x] **Step 3: Refactor upstream node header and API Keys layout in `ui/src/components/ConfigModal.tsx`**

1. **Top Upstream Toolbar (`ConfigModal.tsx` around line 1260)**:
   - Update container to `<div className="flex flex-wrap items-center justify-between gap-2">` and add `whitespace-nowrap` to the `全部展开`, `全部折叠`, and `填入官方默认` buttons.
2. **Collapsed Node Row (`ConfigModal.tsx` around lines 1398-1586)**:
   - Replace the single-line `<div className="flex items-center justify-between gap-2">` with a responsive flex-wrap container:
     ```tsx
     <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-2">
       {/* Order 1: Node Identity (Left on Mobile Row 1 & Desktop) */}
       <div className="order-1 flex items-center space-x-1.5 sm:space-x-2 min-w-0 flex-1">
         <span className="text-[10px] font-mono font-bold text-[var(--text-secondary)] bg-black/[0.04] dark:bg-white/[0.06] px-1.5 py-0.5 rounded border border-[var(--border-subtle)] shrink-0">
           #{idx + 1}
         </span>
         <span
           className={`w-2.5 h-2.5 rounded-full shrink-0 ${server.enabled ? color : 'bg-slate-500'}`}
         />
         <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] truncate">
           {displayName}
         </span>
         {hasCustomName && compactHost && (
           <span
             className="font-mono text-[11px] text-[var(--text-secondary)] truncate hidden lg:inline max-w-[160px]"
             title={server.url}
           >
             {compactHost}
           </span>
         )}
         <span
           className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
             server.type === 'proxy'
               ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-500/30'
               : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30'
           }`}
         >
           {server.type === 'proxy'
             ? t('config.modeProxyShort', '代理')
             : t('config.modeDirectShort', '直连')}
         </span>
         {currentModelCount > 0 && (
           <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-500/15 text-blue-600 dark:text-blue-300 border border-blue-500/30 shrink-0 hidden sm:inline">
             模型 ×{currentModelCount}
           </span>
         )}
         {currentKeyCount > 0 && (
           <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30 shrink-0 hidden sm:inline">
             Key ×{currentKeyCount}
           </span>
         )}
       </div>

       {/* Order 2 on Mobile (Right of Row 1), Order 3 on Desktop: Switch + Delete + Chevron */}
       <div
         className="order-2 sm:order-3 flex items-center space-x-1.5 sm:space-x-2 shrink-0"
         onClick={(e) => e.stopPropagation()}
       >
         {/* Enable Switch, Delete Button, Expand/Collapse Chevron */}
         ...
       </div>

       {/* Order 3 on Mobile (Full-Width Row 2), Order 2 on Desktop: Mobile Badges + Weight Stepper + Share Pill */}
       <div
         className="order-3 sm:order-2 w-full basis-full sm:w-auto sm:basis-auto flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t border-[var(--border-subtle)]/60 sm:border-t-0 shrink-0"
         onClick={(e) => e.stopPropagation()}
       >
         {/* Mobile-only summary badges on left of Row 2 */}
         <div className="flex items-center space-x-1.5 sm:hidden min-w-0 overflow-hidden">
           {currentModelCount > 0 && (
             <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-500/15 text-blue-600 dark:text-blue-300 border border-blue-500/30 shrink-0">
               模型 ×{currentModelCount}
             </span>
           )}
           {currentKeyCount > 0 && (
             <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30 shrink-0">
               Key ×{currentKeyCount}
             </span>
           )}
           {currentModelCount === 0 && currentKeyCount === 0 && (
             <span className="text-[10px] font-mono text-[var(--text-secondary)] truncate">
               {hasCustomName && compactHost ? compactHost : t('config.nodeWeight', '权重')}
             </span>
           )}
         </div>

         {/* Weight Stepper + Effective Share Pill */}
         <div className="flex items-center space-x-1.5 shrink-0 ml-auto sm:ml-0">
           <div className="inline-flex items-center h-6 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 space-x-0.5 shadow-xs">
             <span className="text-[10px] text-[var(--text-secondary)] px-1 select-none">
               {t('config.nodeWeight', '权重')}
             </span>
             <button
               type="button"
               data-testid={`server-weight-dec-${idx}`}
               disabled={server.weight <= 1}
               onClick={() => handleUpdateServerWeight(idx, (Number(server.weight) || 1) - 1)}
               title={t('config.weightDecrease', '减小权重')}
               className="w-5 h-5 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
             >
               <Minus className="w-2.5 h-2.5" />
             </button>
             <input
               type="number"
               min={1}
               max={1000}
               data-testid={`server-weight-input-${idx}`}
               value={server.weight}
               onChange={(e) => handleUpdateServerWeight(idx, e.target.value)}
               className="w-9 sm:w-10 h-5 p-0 text-center text-[11px] leading-none font-mono font-semibold bg-transparent text-[var(--text-primary)] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
             />
             <button
               type="button"
               data-testid={`server-weight-inc-${idx}`}
               disabled={server.weight >= 1000}
               onClick={() => handleUpdateServerWeight(idx, (Number(server.weight) || 1) + 1)}
               title={t('config.weightIncrease', '增加权重')}
               className="w-5 h-5 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
             >
               <Plus className="w-2.5 h-2.5" />
             </button>
           </div>

           <span
             className={`px-1.5 py-0.5 text-[10px] rounded font-mono font-medium shrink-0 ${
               server.enabled
                 ? 'bg-blue-500/20 text-blue-600 dark:text-blue-300 border border-blue-500/30'
                 : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
             }`}
           >
             {server.enabled ? `${pct}%` : t('config.nodeDisabled', '已禁用')}
           </span>
         </div>
       </div>
     </div>
     ```
3. **API Keys Capsule Manager (`ConfigModal.tsx` around lines 1715-1885)**:
   - Update header row to `<div className="flex flex-wrap items-center justify-between gap-1.5">` with `min-w-0` on the left title group and `shrink-0 ml-auto` on the right action buttons.
   - Add `min-w-0` to `<input data-testid={`server-key-input-${idx}`} ... className="flex-1 min-w-0 ui-input py-1.5 px-2.5 text-xs font-mono text-[var(--text-primary)]" />`.
   - On each key capsule, add `max-w-full min-w-0` to the capsule wrapper and `truncate max-w-[170px] sm:max-w-[320px]` to the key text `<span>`, with `shrink-0` on the `#kIdx+1` badge, copy button, and remove button.

- [x] **Step 4: Run full verification suite (`npm run check && npm run build`)**

Run: `npm run check && npm run build`
Expected: PASS (0 TypeScript errors, Prettier compliant, all Vitest suites pass, Vite build succeeds).

- [x] **Step 5: Commit**

```bash
git add ui/src/components/ConfigModal.tsx tests/mobileViewportHelper.test.ts docs/superpowers/plans/2026-11-05-fix-upstream-mobile-layout.md
git commit -m "fix(ui): optimize mobile responsive layout for upstream node cards and key capsules"
```
