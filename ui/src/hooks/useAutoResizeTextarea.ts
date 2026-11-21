import { useEffect, RefObject } from 'react';

export interface UseAutoResizeTextareaOptions {
  minHeightPx?: number;
  maxHeightPx?: number;
}

/**
 * Auto-growing textarea height controller.
 * On mobile (< 768px), computes scrollHeight and clamps between minHeightPx (default 40)
 * and maxHeightPx (default 120). On desktop (>= 768px), clears inline height so desktop CSS applies.
 */
export function useAutoResizeTextarea(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  value: string,
  options?: UseAutoResizeTextareaOptions
): void {
  const minHeightPx = options?.minHeightPx ?? 40;
  const maxHeightPx = options?.maxHeightPx ?? 120;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof window === 'undefined') return;

    if (window.innerWidth < 768) {
      if (!value) {
        el.style.height = `${minHeightPx}px`;
        el.style.overflowY = 'hidden';
        return;
      }

      el.style.height = 'auto';
      const scrollHeight = el.scrollHeight;
      const clampedHeight = Math.min(Math.max(scrollHeight, minHeightPx), maxHeightPx);
      el.style.height = `${clampedHeight}px`;
      el.style.overflowY = scrollHeight > maxHeightPx ? 'auto' : 'hidden';
    } else {
      el.style.height = '';
      el.style.overflowY = '';
    }
  }, [textareaRef, value, minHeightPx, maxHeightPx]);
}
