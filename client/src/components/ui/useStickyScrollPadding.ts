import type React from 'react';
import { useLayoutEffect } from 'react';

/** Default vertical clearance (1rem) below a sticky header inside a scroll container. */
export const DEFAULT_STICKY_SCROLL_PADDING_BUFFER_PX = 16;

export interface StickyScrollPaddingOptions {
  /** Extra vertical clearance (px) below the sticky header. Defaults to 16. */
  bufferPx?: number;
  /** Whether observation is active (e.g. when a conditional sticky header is mounted). Defaults to true. */
  enabled?: boolean;
}

/**
 * Measures a sticky header element with `ResizeObserver` and applies
 * `scroll-padding-top` to its scroll container (WCAG 2.2 SC 2.4.11 / Technique C43)
 * so reverse keyboard navigation (`Shift+Tab`) never scrolls focused controls
 * behind the sticky header.
 */
export function useStickyScrollPadding<
  TContainer extends HTMLElement = HTMLElement,
  THeader extends HTMLElement = HTMLElement,
>(
  containerRef: React.RefObject<TContainer | null>,
  headerRef: React.RefObject<THeader | null>,
  options: StickyScrollPaddingOptions = {},
): void {
  const { bufferPx = DEFAULT_STICKY_SCROLL_PADDING_BUFFER_PX, enabled = true } = options;

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (!enabled) {
      container.style.removeProperty('scroll-padding-top');
      return;
    }

    const header = headerRef.current;
    if (!header) {
      container.style.removeProperty('scroll-padding-top');
      return;
    }

    const updatePadding = () => {
      const computed =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(header)
          : null;
      if (computed?.position === 'static') {
        container.style.scrollPaddingTop = '0px';
        return;
      }
      const rect = header.getBoundingClientRect();
      const height = Math.ceil(rect.height || header.offsetHeight || 0);
      container.style.scrollPaddingTop = height > 0 ? `${height + bufferPx}px` : '0px';
    };

    updatePadding();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updatePadding);
      observer.observe(header);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', updatePadding);
    }

    return () => {
      observer?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', updatePadding);
      }
      container.style.removeProperty('scroll-padding-top');
    };
  }, [containerRef, headerRef, bufferPx, enabled]);
}
