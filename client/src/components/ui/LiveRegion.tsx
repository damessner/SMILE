import React, { useEffect, useRef, useState } from 'react';
import { twMerge } from 'tailwind-merge';

export type LiveRegionPoliteness = 'polite' | 'assertive';

export interface LiveRegionProps extends React.HTMLAttributes<HTMLElement> {
  /** 'polite' (default) maps to role="status"; 'assertive' maps to role="alert". */
  politeness?: LiveRegionPoliteness;
  /** Visually hide the region while keeping it in the accessibility tree (`sr-only`). */
  visuallyHidden?: boolean;
  /** Optional debounce delay in milliseconds for rapid search or selection updates. */
  debounceMs?: number;
  /** HTML element tag to render (defaults to 'div'). */
  as?: 'div' | 'span' | 'p';
  children?: React.ReactNode;
}

/**
 * Shared persistent live-region primitive for WCAG 2.2 SC 4.1.3 status messages.
 *
 * Always stays mounted in the DOM so assistive technologies observe subsequent
 * text updates reliably without moving keyboard focus.
 */
export const LiveRegion: React.FC<LiveRegionProps> = ({
  politeness = 'polite',
  visuallyHidden = false,
  debounceMs,
  as = 'div',
  className,
  children,
  ...rest
}) => {
  const shouldDebounce = typeof debounceMs === 'number' && debounceMs > 0;
  const [debouncedChildren, setDebouncedChildren] = useState<React.ReactNode>(children);
  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (!shouldDebounce) {
      setDebouncedChildren(children);
      isFirstRenderRef.current = false;
      return;
    }

    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }

    const timer = setTimeout(() => {
      setDebouncedChildren(children);
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [children, debounceMs, shouldDebounce]);

  const Tag = as;
  const role = politeness === 'assertive' ? 'alert' : 'status';

  return (
    <Tag
      role={role}
      aria-atomic="true"
      className={twMerge(visuallyHidden && 'sr-only', className) || undefined}
      {...rest}
    >
      {shouldDebounce ? debouncedChildren : children}
    </Tag>
  );
};
