import { useEffect, useRef, useState, useCallback, RefObject } from 'react';
import {
  resolveStickyScrollState,
  computeKeyboardResizeScrollTop,
  shouldDismissKeyboardOnDrag,
  hasActiveTextSelection,
} from '../utils/chatScrollHelper';

export interface UseChatScrollControllerOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  isStreaming: boolean;
  contentVersion: string | number;
  onDismissOverlay?: () => void;
}

export interface ChatScrollControllerResult {
  isPinnedToBottom: boolean;
  hasUnreadBelow: boolean;
  scrollToBottom: (behavior?: 'auto' | 'smooth') => void;
  handleScroll: () => void;
  handleTouchStart: (e: React.TouchEvent<HTMLDivElement>) => void;
  handleTouchMove: (e: React.TouchEvent<HTMLDivElement>) => void;
  handleCanvasClick: (e: React.MouseEvent<HTMLDivElement>) => void;
}

export function useChatScrollController(
  options: UseChatScrollControllerOptions
): ChatScrollControllerResult {
  const { containerRef, textareaRef, contentVersion, onDismissOverlay } = options;

  const [isPinnedToBottom, setIsPinnedToBottom] = useState<boolean>(true);
  const [hasUnreadBelow, setHasUnreadBelow] = useState<boolean>(false);

  const isPinnedToBottomRef = useRef<boolean>(true);
  const isProgrammaticRef = useRef<boolean>(false);
  const prevScrollTopRef = useRef<number>(0);
  const prevClientHeightRef = useRef<number>(0);
  const touchStartYRef = useRef<number>(0);

  // Synchronize state and ref
  const setPinned = useCallback((pinned: boolean) => {
    isPinnedToBottomRef.current = pinned;
    setIsPinnedToBottom(pinned);
  }, []);

  const scrollToBottom = useCallback(
    (behavior: 'auto' | 'smooth' = 'auto') => {
      const el = containerRef.current;
      if (!el) return;

      isProgrammaticRef.current = true;
      setPinned(true);
      setHasUnreadBelow(false);

      const targetTop = Math.max(0, el.scrollHeight - el.clientHeight);
      if (behavior === 'smooth' && typeof el.scrollTo === 'function') {
        el.scrollTo({ top: targetTop, behavior: 'smooth' });
      } else {
        el.scrollTop = targetTop;
      }
      prevScrollTopRef.current = targetTop;

      requestAnimationFrame(() => {
        isProgrammaticRef.current = false;
        if (containerRef.current) {
          prevScrollTopRef.current = containerRef.current.scrollTop;
        }
      });
    },
    [containerRef, setPinned]
  );

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;

    const nextScrollTop = el.scrollTop;
    const { isPinned } = resolveStickyScrollState({
      currentPinned: isPinnedToBottomRef.current,
      prevScrollTop: prevScrollTopRef.current,
      nextScrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      isProgrammatic: isProgrammaticRef.current,
    });

    prevScrollTopRef.current = nextScrollTop;

    if (isPinned !== isPinnedToBottomRef.current) {
      setPinned(isPinned);
    }
    if (isPinned) {
      setHasUnreadBelow(false);
    }
  }, [containerRef, setPinned]);

  // ResizeObserver to handle container height shifts (keyboard open/close, textarea resize)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    prevClientHeightRef.current = el.clientHeight;
    prevScrollTopRef.current = el.scrollTop;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;

      const currentClientHeight = Math.round(entry.contentRect?.height ?? el.clientHeight);
      if (prevClientHeightRef.current > 0 && currentClientHeight !== prevClientHeightRef.current) {
        const nextScrollTop = computeKeyboardResizeScrollTop({
          prevClientHeight: prevClientHeightRef.current,
          nextClientHeight: currentClientHeight,
          currentScrollTop: el.scrollTop,
          scrollHeight: el.scrollHeight,
          isPinned: isPinnedToBottomRef.current,
        });

        if (nextScrollTop !== null) {
          isProgrammaticRef.current = true;
          el.scrollTop = nextScrollTop;
          prevScrollTopRef.current = nextScrollTop;
          requestAnimationFrame(() => {
            isProgrammaticRef.current = false;
          });
        }
      }
      prevClientHeightRef.current = currentClientHeight;
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef]);

  // Streaming follow effect when content updates
  useEffect(() => {
    if (isPinnedToBottomRef.current) {
      const rafId = requestAnimationFrame(() => {
        const el = containerRef.current;
        if (el && isPinnedToBottomRef.current) {
          isProgrammaticRef.current = true;
          const target = Math.max(0, el.scrollHeight - el.clientHeight);
          el.scrollTop = target;
          prevScrollTopRef.current = target;
          requestAnimationFrame(() => {
            isProgrammaticRef.current = false;
          });
        }
      });
      return () => cancelAnimationFrame(rafId);
    } else {
      setHasUnreadBelow(true);
    }
  }, [contentVersion, containerRef]);

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? 0;
  }, []);

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const currentY = e.touches[0]?.clientY ?? 0;
      if (
        shouldDismissKeyboardOnDrag(touchStartYRef.current, currentY) &&
        typeof document !== 'undefined' &&
        document.activeElement === textareaRef.current &&
        !hasActiveTextSelection()
      ) {
        textareaRef.current?.blur();
      }
    },
    [textareaRef]
  );

  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const isInteractive = Boolean(
        target.closest('button, a, input, textarea, select, summary, [role="button"], pre, code')
      );

      if (!isInteractive && !hasActiveTextSelection()) {
        if (typeof document !== 'undefined' && document.activeElement === textareaRef.current) {
          textareaRef.current?.blur();
        }
        onDismissOverlay?.();
      }
    },
    [textareaRef, onDismissOverlay]
  );

  return {
    isPinnedToBottom,
    hasUnreadBelow,
    scrollToBottom,
    handleScroll,
    handleTouchStart,
    handleTouchMove,
    handleCanvasClick,
  };
}
