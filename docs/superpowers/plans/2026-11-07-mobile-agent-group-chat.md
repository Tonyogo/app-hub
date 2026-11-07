# Mobile Multi-Agent Group Chat Adaptation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adapt the Multi-Agent Group Chat view (`AgentGroupChatView`) for mobile viewports (`< 768px`) by defaulting left/right sidebars to collapsed overlay drawers with mutual exclusion, making the header and live speaking indicator mobile-friendly, exposing hover-only action buttons on touch screens, preventing iOS Safari input auto-zoom, and locking scroll inside the chat container when the virtual keyboard opens or closes.

**Architecture:** Extend `ui/src/utils/mobileViewportHelper.ts` with pure state helpers (`getInitialGroupChatDrawers` and `resolveGroupChatDrawerToggle`) that default both drawers to `false` on mobile (`< 768px` or mobile UA) and `true` on desktop while enforcing mutual exclusion when toggling on mobile. Refactor `ui/src/components/AgentGroupChatView.tsx` to render the left session drawer and right roster drawer as `fixed` overlays with backdrops on `< md` viewports, wire container-level scroll synchronization (`syncChatContainerScrollToBottom`, `syncMobileVisualViewport`, `resetMobileViewportScrollAndScale`), apply `text-base md:text-xs` on form controls, and add `composer-safe-bottom` to the bottom control bar.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat design for mobile Multi-Agent Group Chat adaptation.

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new or modified functions; explicit parameter and return types on all exported helpers.
- **Desktop Layout Preserved**: Desktop viewports (`>= 768px`) continue to initialize both left and right drawers open (`true`) and allow both sidebars to remain open simultaneously in a 3-column layout.
- **iOS Zoom & Scroll Safety**: Every `<input type="text">` and `<textarea>` inside `AgentGroupChatView.tsx` must use `text-base md:text-xs` so iOS Safari never auto-zooms on focus, and message auto-scrolling must use `syncChatContainerScrollToBottom` on the scrollable container ref instead of `scrollIntoView`.

## Review Focus

1. **Mobile Initial Drawer State**: Opening `AgentGroupChatView` on mobile (`isMobile = true`) starts with both `isLeftDrawerOpen` and `isRightDrawerOpen` set to `false` so the center chat canvas occupies 100% width.
2. **Mobile Overlay & Mutual Exclusion**: Toggling the left drawer on mobile closes the right drawer (and vice versa), renders a mobile backdrop (`md:hidden`), and selecting/creating a session or triggering single-agent speak on mobile automatically closes the active drawer.
3. **Header & Live Speaking Visibility on Mobile**: The top bar always provides left (`PanelLeft`) and right (`Users`) drawer toggle buttons, and the live speaking indicator is visible on mobile without overflowing the header.
4. **Touch Action Accessibility**: Session rename/delete buttons and message copy/retry/delete buttons are visible on mobile (`< sm`) without requiring hover.
5. **Keyboard & Scroll Lock**: Focusing/blurring the prompt textarea and streaming messages keep the chat container scrolled to the bottom and reset mobile viewport displacement without scrolling `document.body`.

---

### Task 1: Add Group Chat Drawer Helpers & Adapt `AgentGroupChatView` for Mobile

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts:200-235`
- Modify: `ui/src/components/AgentGroupChatView.tsx`
- Modify: `tests/mobileViewportHelper.test.ts:175-225`
- Modify: `tests/agentGroupChat.test.ts:580-611`

**Interfaces:**
- Produces:
  - `export interface AgentGroupChatDrawerState { isLeftDrawerOpen: boolean; isRightDrawerOpen: boolean; }` in `ui/src/utils/mobileViewportHelper.ts`
  - `export function getInitialGroupChatDrawers(isMobile?: boolean): AgentGroupChatDrawerState` in `ui/src/utils/mobileViewportHelper.ts`
  - `export function resolveGroupChatDrawerToggle(target: 'left' | 'right', current: AgentGroupChatDrawerState, isMobile?: boolean): AgentGroupChatDrawerState` in `ui/src/utils/mobileViewportHelper.ts`
- Consumes:
  - `isMobileScreenOrDevice()`, `syncMobileVisualViewport()`, `resetMobileViewportScrollAndScale()`, `syncChatContainerScrollToBottom()` from `ui/src/utils/mobileViewportHelper.ts`

- [x] **Step 1: Write the failing unit and source-contract tests**

1. In `tests/mobileViewportHelper.test.ts`, import `getInitialGroupChatDrawers` and `resolveGroupChatDrawerToggle` from `../ui/src/utils/mobileViewportHelper`, and add unit tests inside `describe('mobileViewportHelper - getInitialPlaygroundSettingsOpen & History / Drawer Toggle', ...)`:
```typescript
  it('defaults both group chat drawers closed on mobile and open on desktop', () => {
    expect(getInitialGroupChatDrawers(true)).toEqual({
      isLeftDrawerOpen: false,
      isRightDrawerOpen: false,
    });
    expect(getInitialGroupChatDrawers(false)).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: true,
    });
    expect(getInitialGroupChatDrawers()).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: true,
    });
  });

  it('enforces mutual exclusion between left and right group chat drawers on mobile only', () => {
    expect(
      resolveGroupChatDrawerToggle(
        'left',
        { isLeftDrawerOpen: false, isRightDrawerOpen: true },
        true
      )
    ).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: false,
    });

    expect(
      resolveGroupChatDrawerToggle(
        'right',
        { isLeftDrawerOpen: true, isRightDrawerOpen: false },
        true
      )
    ).toEqual({
      isLeftDrawerOpen: false,
      isRightDrawerOpen: true,
    });

    expect(
      resolveGroupChatDrawerToggle(
        'left',
        { isLeftDrawerOpen: false, isRightDrawerOpen: true },
        false
      )
    ).toEqual({
      isLeftDrawerOpen: true,
      isRightDrawerOpen: true,
    });
  });
```

2. In `tests/agentGroupChat.test.ts`, add a mobile adaptation test inside `describe('UI Component Integration & Source Contracts', ...)`:
```typescript
    it('AgentGroupChatView implements mobile overlay drawers, touch-visible actions, 16px mobile inputs, and container scroll lock', () => {
      const viewRaw = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );

      expect(viewRaw).toMatch(
        /import\s*\{[^}]*getInitialGroupChatDrawers[^}]*resolveGroupChatDrawerToggle[^}]*syncChatContainerScrollToBottom[^}]*\}\s*from\s*['"]\.\.\/utils\/mobileViewportHelper['"]/
      );
      expect(viewRaw).toContain('getInitialGroupChatDrawers()');
      expect(viewRaw).toContain('resolveGroupChatDrawerToggle(');
      expect(viewRaw).toContain('fixed left-0 top-12 bottom-0 z-30');
      expect(viewRaw).toContain('fixed right-0 top-12 bottom-0 z-30');
      expect(viewRaw).toContain('composer-safe-bottom');
      expect(viewRaw).toContain('text-base md:text-xs');
      expect(viewRaw).toContain('grid-cols-1 sm:grid-cols-2');
      expect(viewRaw).toContain('onFocus={handlePromptFocus}');
      expect(viewRaw).toContain('onBlur={handlePromptBlur}');
      expect(viewRaw).not.toContain('scrollIntoView');
    });
```

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/mobileViewportHelper.test.ts tests/agentGroupChat.test.ts`
Expected: FAIL (`getInitialGroupChatDrawers is not a function` and missing mobile adaptation contracts in `AgentGroupChatView.tsx`).

- [x] **Step 3: Implement drawer state helpers in `ui/src/utils/mobileViewportHelper.ts`**

Add `AgentGroupChatDrawerState`, `getInitialGroupChatDrawers`, and `resolveGroupChatDrawerToggle` after `resolvePlaygroundDrawerToggle` in `ui/src/utils/mobileViewportHelper.ts`:
```typescript
export interface AgentGroupChatDrawerState {
  isLeftDrawerOpen: boolean;
  isRightDrawerOpen: boolean;
}

/**
 * Determines the initial open state for the Left (Sessions) and Right (Roster)
 * drawers in Multi-Agent Group Chat. On mobile viewports (< 768px or mobile UA),
 * both default to false so the center chat canvas has full width.
 */
export function getInitialGroupChatDrawers(
  isMobile: boolean = isMobileScreenOrDevice()
): AgentGroupChatDrawerState {
  return {
    isLeftDrawerOpen: !isMobile,
    isRightDrawerOpen: !isMobile,
  };
}

/**
 * Resolves the next open/closed state when toggling either the Left or Right
 * drawer in Multi-Agent Group Chat. On mobile viewports, opening one drawer
 * automatically closes the other to prevent overlapping full-screen overlays.
 */
export function resolveGroupChatDrawerToggle(
  target: 'left' | 'right',
  current: AgentGroupChatDrawerState,
  isMobile: boolean = isMobileScreenOrDevice()
): AgentGroupChatDrawerState {
  if (target === 'left') {
    const nextLeftOpen = !current.isLeftDrawerOpen;
    return {
      isLeftDrawerOpen: nextLeftOpen,
      isRightDrawerOpen: isMobile && nextLeftOpen ? false : current.isRightDrawerOpen,
    };
  }

  const nextRightOpen = !current.isRightDrawerOpen;
  return {
    isLeftDrawerOpen: isMobile && nextRightOpen ? false : current.isLeftDrawerOpen,
    isRightDrawerOpen: nextRightOpen,
  };
}
```

- [x] **Step 4: Refactor `ui/src/components/AgentGroupChatView.tsx` for mobile responsiveness**

1. **Imports & State Initialization**:
   - Import `useCallback` from `'react'` and `PanelLeft` from `'lucide-react'`.
   - Import `{ isMobileScreenOrDevice, getInitialGroupChatDrawers, resolveGroupChatDrawerToggle, syncMobileVisualViewport, resetMobileViewportScrollAndScale, syncChatContainerScrollToBottom }` from `'../utils/mobileViewportHelper'`.
   - Initialize `isLeftDrawerOpen` and `isRightDrawerOpen` via `getInitialGroupChatDrawers()`:
     ```typescript
     const [isLeftDrawerOpen, setIsLeftDrawerOpen] = useState<boolean>(
       () => getInitialGroupChatDrawers().isLeftDrawerOpen
     );
     const [isRightDrawerOpen, setIsRightDrawerOpen] = useState<boolean>(
       () => getInitialGroupChatDrawers().isRightDrawerOpen
     );
     ```
   - Add `handleToggleDrawer`:
     ```typescript
     const handleToggleDrawer = (target: 'left' | 'right') => {
       const next = resolveGroupChatDrawerToggle(
         target,
         { isLeftDrawerOpen, isRightDrawerOpen },
         isMobileScreenOrDevice()
       );
       setIsLeftDrawerOpen(next.isLeftDrawerOpen);
       setIsRightDrawerOpen(next.isRightDrawerOpen);
     };
     ```

2. **Container Scroll Lock & Keyboard Focus/Blur Synchronization**:
   - Replace `messagesEndRef` and `scrollToBottom` (`scrollIntoView`) with `chatContainerRef = useRef<HTMLDivElement | null>(null)` and `promptFocusTimersRef = useRef<number[]>([])`.
   - Implement `scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => { ... }, [])` using `syncMobileVisualViewport(window, document)` and `syncChatContainerScrollToBottom(chatContainerRef.current, normalizedBehavior)`, plus `visualViewport` resize / `ResizeObserver` effects and `handlePromptFocus` / `handlePromptBlur` handlers (matching `PlaygroundView.tsx`).
   - Auto-close drawers on mobile action selection:
     - In `handleSelectSession` and `handleCreateFromTemplate`: if `isMobileScreenOrDevice()`, call `setIsLeftDrawerOpen(false)`.
     - In `handleSingleSpeak`: if `isMobileScreenOrDevice()`, call `setIsRightDrawerOpen(false)`.

3. **Left & Right Drawers as Mobile Overlays with Backdrops**:
   - Render the Left Drawer when `isLeftDrawerOpen` is true, preceded by a mobile backdrop (`<div className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-20 md:hidden" onClick={() => setIsLeftDrawerOpen(false)} />`), using container classes:
     `fixed left-0 top-12 bottom-0 z-30 w-72 max-w-[85vw] shadow-2xl md:static md:w-64 lg:w-72 md:shadow-none md:z-auto shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] flex flex-col overflow-hidden h-full`
   - Render the Right Drawer when `isRightDrawerOpen` is true, preceded by a mobile backdrop (`<div className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-20 md:hidden" onClick={() => setIsRightDrawerOpen(false)} />`), using container classes:
     `fixed right-0 top-12 bottom-0 z-30 w-76 max-w-[88vw] shadow-2xl md:static md:w-72 lg:w-80 md:shadow-none md:z-auto shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] flex flex-col overflow-hidden h-full`

4. **Compact Mobile Header & Speaking Indicator**:
   - In the center stage top header (`h-12 sm:h-14 px-2.5 sm:px-4`), always render the left drawer toggle button (`onClick={() => handleToggleDrawer('left')}`) with `<PanelLeft className="w-4 h-4" />`, followed by the truncated session title and a desktop-only `hidden sm:inline-flex` pill for `X 位专家在席`.
   - For the live speaking indicator (`isStreaming && speakingAgentId`), replace `hidden sm:flex` with `flex items-center space-x-1.5 px-2 sm:px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 text-[11px] sm:text-xs animate-pulse max-w-[150px] sm:max-w-none truncate` so mobile users can see the active speaker.
   - Hide the multi-avatar stack on narrow mobile screens (`hidden sm:flex items-center -space-x-1.5 overflow-hidden`) and always render the right roster toggle button (`onClick={() => handleToggleDrawer('right')}`) showing `<Users className="w-4 h-4" />` and the enabled member count badge (`{activeSession.members.filter((m) => m.enabled).length}`).

5. **Touch-Visible Action Buttons, 16px Mobile Inputs & Safe Area**:
   - Update session rename/delete buttons and user message copy/delete buttons from `opacity-0 group-hover:opacity-100` to `opacity-80 sm:opacity-0 sm:group-hover:opacity-100`.
   - Update agent message action bar from `opacity-0 group-hover:opacity-100` to `opacity-100 sm:opacity-0 sm:group-hover:opacity-100`.
   - Update all `<input type="text">` and `<textarea>` elements (session search, inline session rename, main composer textarea, shared topic textarea, and member modal name/role/systemPrompt inputs) to use `text-base md:text-xs`.
   - Wire `onFocus={handlePromptFocus}` and `onBlur={handlePromptBlur}` on the main composer `<textarea>`, and add `composer-safe-bottom` to the bottom control bar container (`p-2.5 sm:p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-2 shrink-0 composer-safe-bottom`).
   - Change the member modal Name & Role grid from `grid-cols-2` to `grid-cols-1 sm:grid-cols-2`.

- [x] **Step 5: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all test suites pass, zero TypeScript or Prettier errors, Vite build succeeds).

- [x] **Step 6: Commit**

```bash
git add ui/src/utils/mobileViewportHelper.ts ui/src/components/AgentGroupChatView.tsx tests/mobileViewportHelper.test.ts tests/agentGroupChat.test.ts
git commit -m "feat(ui): adapt multi-agent group chat view for mobile viewports"
```
