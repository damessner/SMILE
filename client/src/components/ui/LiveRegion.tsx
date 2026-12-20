import React, { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';

export type LiveRegionPoliteness = 'polite' | 'assertive';

export interface LiveRegionProps extends React.HTMLAttributes<HTMLElement> {
  /** 'polite' (default) maps to role="status"; 'assertive' maps to role="alert". */
  politeness?: LiveRegionPoliteness;
  /** Visually hide the region while keeping it in the accessibility tree (`sr-only`). */
  visuallyHidden?: boolean;
  /** Optional debounce delay in milliseconds for rapid search or selection updates. */
  debounceMs?: number;
  /** Whether to render initial children on mount (defaults to true). Set false to stay silent until children change. */
  announceOnMount?: boolean;
  /** HTML element tag to render (defaults to 'div'). */
  as?: 'div' | 'span' | 'p';
  children?: React.ReactNode;
}

export interface FormatCountStatusOptions {
  /** Text appended after "1 " when count is 1 (e.g. 'Schüler gefunden.'). */
  singular: string;
  /** Text appended after "<count> " when count is greater than 1 (e.g. 'Schüler gefunden.'). */
  plural: string;
  /** Complete message returned when count is 0 (e.g. 'Keine Schüler gefunden.'). */
  zero: string;
}

/**
 * Formats German singular, plural, and zero-match status messages consistently
 * for screen-reader live regions.
 */
export function formatCountStatus(
  count: number,
  { singular, plural, zero }: FormatCountStatusOptions,
): string {
  if (count <= 0) return zero;
  return `${count} ${count === 1 ? singular : plural}`;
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
  announceOnMount = true,
  as = 'div',
  className,
  children,
  ...rest
}) => {
  const shouldDebounce = typeof debounceMs === 'number' && debounceMs > 0;
  const [renderedChildren, setRenderedChildren] = useState<React.ReactNode>(() =>
    announceOnMount ? children : null,
  );
  const hasAnnouncedRef = useRef(announceOnMount);
  const prevChildrenRef = useRef(children);

  useEffect(() => {
    const childrenChanged = !Object.is(prevChildrenRef.current, children);
    prevChildrenRef.current = children;

    if (!hasAnnouncedRef.current) {
      if (!childrenChanged) {
        return;
      }
      hasAnnouncedRef.current = true;
    }

    if (!shouldDebounce) {
      setRenderedChildren(children);
      return;
    }

    if (!childrenChanged) {
      return;
    }

    const timer = setTimeout(() => {
      setRenderedChildren(children);
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [children, debounceMs, shouldDebounce]);

  const Tag = as;
  const role = politeness === 'assertive' ? 'alert' : 'status';

  return (
    <Tag
      role={role}
      aria-atomic="true"
      className={clsx(visuallyHidden && 'sr-only', className) || undefined}
      {...rest}
    >
      {shouldDebounce || !announceOnMount ? renderedChildren : children}
    </Tag>
  );
};
