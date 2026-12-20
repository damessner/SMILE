import type React from 'react';

type ScrollableRegionLabelProps =
  | { 'aria-label': string; 'aria-labelledby'?: string }
  | { 'aria-label'?: string; 'aria-labelledby': string };

export type ScrollableRegionProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'aria-label' | 'aria-labelledby' | 'role'
> &
  ScrollableRegionLabelProps & {
    ref?: React.Ref<HTMLDivElement>;
  };

/**
 * Keyboard-scrollable region primitive (WCAG 2.2 SC 2.1.1).
 *
 * Renders a labeled landmark (`role="region"`) with `tabIndex={0}` and
 * `focus-ring` so keyboard users can focus and scroll read-only overflow
 * containers consistently across Chromium, WebKit, and Firefox.
 */
export function ScrollableRegion({
  tabIndex = 0,
  className = '',
  ref,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...rest
}: ScrollableRegionProps) {
  const classes = [
    'focus-ring',
    'focus-visible:-outline-offset-2!',
    'overflow-y-auto',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    // biome-ignore lint/a11y/useSemanticElements: ScrollableRegion is a generic overflow container that explicitly exposes role="region" with a required accessible name.
    <div
      ref={ref}
      role="region"
      tabIndex={tabIndex}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={classes}
      {...rest}
    />
  );
}
