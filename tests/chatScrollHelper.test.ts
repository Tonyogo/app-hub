import { describe, it, expect } from 'vitest';
import {
  CHAT_SCROLL_DEFAULTS,
  computeDistanceToBottom,
  resolveStickyScrollState,
  computeKeyboardResizeScrollTop,
  shouldDismissKeyboardOnDrag,
  hasActiveTextSelection,
} from '../ui/src/utils/chatScrollHelper';

describe('chatScrollHelper - computeDistanceToBottom', () => {
  it('computes distance to bottom correctly and clamps to zero', () => {
    expect(computeDistanceToBottom(1000, 600, 400)).toBe(0);
    expect(computeDistanceToBottom(300, 0, 600)).toBe(0);
    expect(computeDistanceToBottom(1000, 500, 400)).toBe(100);
    expect(computeDistanceToBottom(1000, 700, 400)).toBe(0);
  });
});

describe('chatScrollHelper - resolveStickyScrollState', () => {
  it('preserves currentPinned when isProgrammatic is true', () => {
    const resPinned = resolveStickyScrollState({
      currentPinned: true,
      prevScrollTop: 200,
      nextScrollTop: 100,
      scrollHeight: 1000,
      clientHeight: 400,
      isProgrammatic: true,
    });
    expect(resPinned.isPinned).toBe(true);
    expect(resPinned.distanceToBottom).toBe(500);

    const resUnpinned = resolveStickyScrollState({
      currentPinned: false,
      prevScrollTop: 590,
      nextScrollTop: 600,
      scrollHeight: 1000,
      clientHeight: 400,
      isProgrammatic: true,
    });
    expect(resUnpinned.isPinned).toBe(false);
    expect(resUnpinned.distanceToBottom).toBe(0);
  });

  it('immediately unpins on upward user scroll when distance exceeds repin threshold', () => {
    // prev: 500, next: 492 (delta = 8 >= 4), scrollHeight 1000, clientHeight 476 -> distance = 32 > 24
    const res = resolveStickyScrollState({
      currentPinned: true,
      prevScrollTop: 500,
      nextScrollTop: 492,
      scrollHeight: 1000,
      clientHeight: 476,
      isProgrammatic: false,
    });
    expect(res.isPinned).toBe(false);
    expect(res.distanceToBottom).toBe(32);
  });

  it('stays pinned within hysteresis deadband on downward or zero delta', () => {
    // distance: 1000 - 564 - 400 = 36 (between 24 and 48)
    const res = resolveStickyScrollState({
      currentPinned: true,
      prevScrollTop: 560,
      nextScrollTop: 564,
      scrollHeight: 1000,
      clientHeight: 400,
      isProgrammatic: false,
    });
    expect(res.isPinned).toBe(true);
    expect(res.distanceToBottom).toBe(36);
  });

  it('unpins beyond unpin distance', () => {
    // distance: 1000 - 540 - 400 = 60 > 48
    const res = resolveStickyScrollState({
      currentPinned: true,
      prevScrollTop: 538,
      nextScrollTop: 540,
      scrollHeight: 1000,
      clientHeight: 400,
      isProgrammatic: false,
    });
    expect(res.isPinned).toBe(false);
    expect(res.distanceToBottom).toBe(60);
  });

  it('repins when scrolling back within repin distance', () => {
    // distance: 1000 - 580 - 400 = 20 <= 24
    const res = resolveStickyScrollState({
      currentPinned: false,
      prevScrollTop: 570,
      nextScrollTop: 580,
      scrollHeight: 1000,
      clientHeight: 400,
      isProgrammatic: false,
    });
    expect(res.isPinned).toBe(true);
    expect(res.distanceToBottom).toBe(20);
  });
});

describe('chatScrollHelper - computeKeyboardResizeScrollTop', () => {
  it('anchors to bottom when pinned on keyboard open', () => {
    // prev: 700, next: 400, scrollHeight: 1200 -> maxScroll = 1200 - 400 = 800
    const nextScrollTop = computeKeyboardResizeScrollTop({
      prevClientHeight: 700,
      nextClientHeight: 400,
      currentScrollTop: 500,
      scrollHeight: 1200,
      isPinned: true,
    });
    expect(nextScrollTop).toBe(800);
  });

  it('returns 0 (never negative) when pinned and short thread expands on keyboard dismiss', () => {
    // prev: 400, next: 700, scrollHeight: 350
    const nextScrollTop = computeKeyboardResizeScrollTop({
      prevClientHeight: 400,
      nextClientHeight: 700,
      currentScrollTop: 0,
      scrollHeight: 350,
      isPinned: true,
    });
    expect(nextScrollTop).toBe(0);
  });

  it('compensates scrollTop when unpinned and keyboard opens (container shrinks)', () => {
    // prev: 650, next: 400 (delta: +250), current: 200, scrollHeight: 1200
    // compensated: 200 + 250 = 450 (maxScroll = 800)
    const nextScrollTop = computeKeyboardResizeScrollTop({
      prevClientHeight: 650,
      nextClientHeight: 400,
      currentScrollTop: 200,
      scrollHeight: 1200,
      isPinned: false,
    });
    expect(nextScrollTop).toBe(450);
  });

  it('preserves user reading position (returns null) when unpinned and keyboard closes (container expands)', () => {
    // prev: 400, next: 700 (delta: -300)
    const nextScrollTop = computeKeyboardResizeScrollTop({
      prevClientHeight: 400,
      nextClientHeight: 700,
      currentScrollTop: 200,
      scrollHeight: 1200,
      isPinned: false,
    });
    expect(nextScrollTop).toBeNull();
  });
});

describe('chatScrollHelper - shouldDismissKeyboardOnDrag & hasActiveTextSelection', () => {
  it('detects drag dismiss threshold accurately in both directions', () => {
    expect(shouldDismissKeyboardOnDrag(300, 311)).toBe(false);
    expect(shouldDismissKeyboardOnDrag(300, 312)).toBe(true);
    expect(shouldDismissKeyboardOnDrag(300, 285)).toBe(true);
    expect(shouldDismissKeyboardOnDrag(300, 305, 10)).toBe(false);
    expect(shouldDismissKeyboardOnDrag(300, 315, 10)).toBe(true);
  });

  it('detects active non-empty text selection and handles null/whitespace safely', () => {
    expect(
      hasActiveTextSelection({
        getSelection: () => ({
          toString: () => 'selected text',
        }),
      })
    ).toBe(true);

    expect(
      hasActiveTextSelection({
        getSelection: () => ({
          toString: () => '   \n\t  ',
        }),
      })
    ).toBe(false);

    expect(
      hasActiveTextSelection({
        getSelection: () => null,
      })
    ).toBe(false);

    expect(hasActiveTextSelection(null)).toBe(false);
  });
});
