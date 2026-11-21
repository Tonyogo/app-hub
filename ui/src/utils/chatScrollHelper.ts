export const CHAT_SCROLL_DEFAULTS = {
  unpinDistancePx: 48,
  repinDistancePx: 24,
  upwardIntentDeltaPx: 4,
  keyboardDragDismissPx: 12,
} as const;

/**
 * Computes remaining distance in pixels to the bottom of the scroll container.
 * Clamped to 0 minimum.
 */
export function computeDistanceToBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number
): number {
  return Math.max(0, scrollHeight - scrollTop - clientHeight);
}

/**
 * Pure hysteresis sticky-scroll state resolver.
 * Immediately unpins on upward scroll intent, repins within repinDistance,
 * unpins beyond unpinDistance, and maintains current pinned state in the deadband.
 */
export function resolveStickyScrollState(input: {
  currentPinned: boolean;
  prevScrollTop: number;
  nextScrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  isProgrammatic: boolean;
}): { isPinned: boolean; distanceToBottom: number } {
  const {
    currentPinned,
    prevScrollTop,
    nextScrollTop,
    scrollHeight,
    clientHeight,
    isProgrammatic,
  } = input;

  const distanceToBottom = computeDistanceToBottom(scrollHeight, nextScrollTop, clientHeight);

  if (isProgrammatic) {
    return { isPinned: currentPinned, distanceToBottom };
  }

  // Detect clear upward scrolling intent (user scrolling to read history)
  const isUpwardScroll = prevScrollTop - nextScrollTop >= CHAT_SCROLL_DEFAULTS.upwardIntentDeltaPx;
  if (isUpwardScroll && distanceToBottom > CHAT_SCROLL_DEFAULTS.repinDistancePx) {
    return { isPinned: false, distanceToBottom };
  }

  if (distanceToBottom <= CHAT_SCROLL_DEFAULTS.repinDistancePx) {
    return { isPinned: true, distanceToBottom };
  }

  if (distanceToBottom > CHAT_SCROLL_DEFAULTS.unpinDistancePx) {
    return { isPinned: false, distanceToBottom };
  }

  // Inside hysteresis deadband: preserve previous pinned state
  return { isPinned: currentPinned, distanceToBottom };
}

/**
 * Computes the target scrollTop adjustment when the scroll container's clientHeight
 * changes (e.g. keyboard open/close, textarea expand/shrink).
 * Returns null if no adjustment is needed.
 */
export function computeKeyboardResizeScrollTop(input: {
  prevClientHeight: number;
  nextClientHeight: number;
  currentScrollTop: number;
  scrollHeight: number;
  isPinned: boolean;
}): number | null {
  const { prevClientHeight, nextClientHeight, currentScrollTop, scrollHeight, isPinned } = input;
  const maxScroll = Math.max(0, scrollHeight - nextClientHeight);

  if (isPinned) {
    return maxScroll;
  }

  const delta = prevClientHeight - nextClientHeight;
  // If container shrank (keyboard opened or composer expanded), compensate scroll
  if (delta > 0) {
    return Math.min(maxScroll, Math.max(0, currentScrollTop + delta));
  }

  // Container expanded while unpinned: preserve user reading position
  return null;
}

/**
 * Determines whether a touch drag gesture moved enough pixels vertically
 * to trigger a smooth keyboard dismissal.
 */
export function shouldDismissKeyboardOnDrag(
  startY: number,
  currentY: number,
  thresholdPx: number = CHAT_SCROLL_DEFAULTS.keyboardDragDismissPx
): boolean {
  return Math.abs(currentY - startY) >= thresholdPx;
}

/**
 * Safely inspects active window text selection to prevent tap/drag dismissal
 * while the user is selecting text.
 */
export function hasActiveTextSelection(
  win?: { getSelection?: () => { toString: () => string } | null } | null
): boolean {
  const g = globalThis as unknown as {
    window?: { getSelection?: () => { toString: () => string } | null };
  };
  const targetWin = win === undefined ? (g.window ?? null) : win;
  if (!targetWin || typeof targetWin.getSelection !== 'function') {
    return false;
  }
  const selection = targetWin.getSelection();
  return Boolean(selection && selection.toString().trim().length > 0);
}
