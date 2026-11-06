# Mobile Embedded Web App Default Fullscreen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Default external custom web apps (`EmbeddedWebView`) to fullscreen mode when launched on mobile viewports and remove the fullscreen toggle option from the mobile "More" (`...`) menu while keeping desktop fullscreen toggle behavior intact.

**Architecture:** Add a pure helper `getInitialEmbeddedFullscreen(isMobile?: boolean): boolean` in `ui/src/utils/mobileViewportHelper.ts` and invoke it in `handleSelectCustomApp` inside `ui/src/App.tsx` so opening a custom app on mobile initializes `isEmbeddedFullscreen` to `true`. Remove the `mobile-more-embed-fullscreen` button from the mobile `...` dropdown in `ui/src/App.tsx` (leaving `embed-fullscreen-btn` as `hidden md:inline-flex` for desktop only), and update `ui/src/components/EmbeddedWebView.tsx` to use mobile-first borderless/unrounded classes (`border-0 rounded-none md:border md:border-[var(--border-subtle)] md:rounded-2xl md:shadow-sm`) when not in desktop fullscreen.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Vitest.

**Spec:** Approved in-chat design (mobile external apps open directly in fullscreen and hide the fullscreen toggle button on mobile).

## Global Constraints

- **TypeScript Strictness**: Zero `any` in new or modified functions.
- **Desktop Behavior Preserved**: Desktop viewports (`>= 768px`) continue to default `isEmbeddedFullscreen` to `false` on launch and retain the top bar `embed-fullscreen-btn` toggle button.
- **Mobile Navigation Preserved**: Mobile top bar retains the Back button (`embed-back-btn`), app title, and `...` menu with Refresh (`mobile-more-embed-refresh`), Open External (`mobile-more-embed-external`), and Edit App (`mobile-more-embed-edit`).

## Review Focus

1. **Mobile Initial Fullscreen State**: Launching a custom web app on mobile sets `isEmbeddedFullscreen` to `true`, while launching on desktop sets it to `false`.
2. **Mobile Fullscreen Button Hidden**: The mobile `...` popover no longer renders `data-testid="mobile-more-embed-fullscreen"`, and the inline `data-testid="embed-fullscreen-btn"` remains `hidden md:inline-flex`.
3. **Mobile Edge-to-Edge Container Fallback**: `EmbeddedWebView.tsx` applies `border-0 rounded-none` on mobile (`< md`) even if a viewport is resized from desktop to mobile without re-selecting the app.
4. **Back Navigation Reset**: Navigating back to the Discover Hub or switching tabs still resets `isEmbeddedFullscreen` to `false`.

---

### Task 1: Default Mobile Custom App Launch to Fullscreen & Hide Mobile Fullscreen Toggle

**Files:**
- Modify: `ui/src/utils/mobileViewportHelper.ts:180-195`
- Modify: `ui/src/App.tsx:41-49,428-432,1155-1176`
- Modify: `ui/src/components/EmbeddedWebView.tsx:59-67`
- Modify: `tests/mobileViewportHelper.test.ts:174-215,545-556`

**Interfaces:**
- Produces: `getInitialEmbeddedFullscreen(isMobile?: boolean): boolean` in `ui/src/utils/mobileViewportHelper.ts`
- Consumes: `isMobileScreenOrDevice()` in `ui/src/utils/mobileViewportHelper.ts`

- [x] **Step 1: Write the failing unit tests in `tests/mobileViewportHelper.test.ts`**

1. Import `getInitialEmbeddedFullscreen` from `../ui/src/utils/mobileViewportHelper` at the top of `tests/mobileViewportHelper.test.ts`.
2. In `describe('mobileViewportHelper - getInitialPlaygroundSettingsOpen & History / Drawer Toggle', ...)`, add:
```typescript
  it('returns true on mobile and false on desktop for getInitialEmbeddedFullscreen', () => {
    expect(getInitialEmbeddedFullscreen(true)).toBe(true);
    expect(getInitialEmbeddedFullscreen(false)).toBe(false);
    expect(getInitialEmbeddedFullscreen()).toBe(false);
  });
```
3. Replace the test `'ui/src/App.tsx hides inline embedded action buttons on mobile and collapses them into the mobile more dropdown'` in `tests/mobileViewportHelper.test.ts` with:
```typescript
  it('ui/src/App.tsx defaults embedded web apps to fullscreen on mobile and hides the fullscreen toggle button on mobile', () => {
    const embeddedWebViewPath = path.resolve(
      __dirname,
      '../ui/src/components/EmbeddedWebView.tsx'
    );
    const embeddedWebView = fs.readFileSync(embeddedWebViewPath, 'utf-8');

    expect(appTsx).toMatch(
      /import\s*\{[^}]*getInitialEmbeddedFullscreen[^}]*\}\s*from\s*['"]\.\/utils\/mobileViewportHelper['"]/
    );
    expect(appTsx).toContain('setIsEmbeddedFullscreen(getInitialEmbeddedFullscreen())');

    expect(appTsx).toMatch(/data-testid="embed-refresh-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toMatch(/data-testid="embed-open-external-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toMatch(/data-testid="embed-fullscreen-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toMatch(/data-testid="embed-edit-btn"[\s\S]*?hidden md:inline-flex/);
    expect(appTsx).toContain('data-testid="mobile-more-menu-trigger"');
    expect(appTsx).toContain('data-testid="mobile-more-embed-refresh"');
    expect(appTsx).toContain('data-testid="mobile-more-embed-external"');
    expect(appTsx).not.toContain('data-testid="mobile-more-embed-fullscreen"');
    expect(appTsx).toContain('data-testid="mobile-more-embed-edit"');

    expect(embeddedWebView).toContain(
      'border-0 rounded-none md:border md:border-[var(--border-subtle)] md:rounded-2xl md:shadow-sm'
    );
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/mobileViewportHelper.test.ts`
Expected: FAIL (`getInitialEmbeddedFullscreen is not a function`)

- [x] **Step 3: Implement `getInitialEmbeddedFullscreen` and update `App.tsx` and `EmbeddedWebView.tsx`**

1. In `ui/src/utils/mobileViewportHelper.ts`, add:
```typescript
/**
 * Determines whether an embedded custom web app should default to fullscreen mode
 * when opened from the Discover Hub. On mobile viewports (< 768px or mobile UA),
 * it defaults to true so the secondary app fills the screen immediately.
 */
export function getInitialEmbeddedFullscreen(
  isMobile: boolean = isMobileScreenOrDevice()
): boolean {
  return isMobile;
}
```
2. In `ui/src/App.tsx`:
   - Add `getInitialEmbeddedFullscreen` to the import from `./utils/mobileViewportHelper`.
   - Update `handleSelectCustomApp`:
     ```typescript
     const handleSelectCustomApp = (app: CustomWebAppItem) => {
       setActiveEmbeddedApp(app);
       setIsEmbeddedFullscreen(getInitialEmbeddedFullscreen());
       setDiscoverSubView('embeddedWeb');
     };
     ```
   - Remove the `{/* Fullscreen Toggle */}` button (`data-testid="mobile-more-embed-fullscreen"`) from the mobile `isMoreOpen` menu inside the `embeddedWeb` header branch.
3. In `ui/src/components/EmbeddedWebView.tsx`:
   - Update the iframe viewport container className so mobile is always borderless and unrounded:
     ```tsx
      <div
        className={`relative w-full flex-1 min-h-0 overflow-hidden bg-[var(--bg-canvas)] h-full ${
          isFullscreen
            ? 'border-0 rounded-none'
            : 'border-0 rounded-none md:border md:border-[var(--border-subtle)] md:rounded-2xl md:shadow-sm'
        }`}
        style={{
          height: '100%',
          minHeight: isFullscreen ? '100%' : '480px',
        }}
      >
     ```

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all test suites pass, zero TypeScript or Prettier errors, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/mobileViewportHelper.ts ui/src/App.tsx ui/src/components/EmbeddedWebView.tsx tests/mobileViewportHelper.test.ts
git commit -m "feat(ui): default mobile embedded web apps to fullscreen and hide fullscreen toggle"
```
