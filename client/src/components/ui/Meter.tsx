import React from 'react';

interface MeterBaseProps {
  /** 0–100. Rendered into the --meter-value custom property (lint-legal inline style). */
  value: number;
  /** Vertical bar: height follows the value instead of width. */
  vertical?: boolean;
  /** Wrap in a .meter-track (rounded, surface-colored) — the common progress-bar case. */
  track?: boolean;
  className?: string;
  title?: string;
  /** Optional label rendered inside the fill (e.g. the count on a bar chart). */
  children?: React.ReactNode;
}

type MeterSemanticProps =
  | {
      decorative?: false;
      /** Accessible name rendered as aria-label (WCAG ARIA14). */
      label: string;
      labelledBy?: string;
      /** Human-readable progress text rendered as aria-valuetext. */
      valueText?: string;
    }
  | {
      decorative?: false;
      label?: string;
      /** ID reference(s) rendered as aria-labelledby (WCAG ARIA16). */
      labelledBy: string;
      /** Human-readable progress text rendered as aria-valuetext. */
      valueText?: string;
    };

type MeterDecorativeProps = {
  /** Hide the fill from assistive technology when adjacent text already conveys the values. */
  decorative: true;
  label?: never;
  labelledBy?: never;
  valueText?: never;
};

export type MeterProps = MeterBaseProps & (MeterSemanticProps | MeterDecorativeProps);

/**
 * Distribution / progress bar fill.
 *
 * With `track` it renders track + fill (a standalone progress bar). Without it
 * (`bare`) it renders only the fill, for stacked segment bars where the caller
 * owns the track — pass the segment's color via className as usual.
 *
 * Callers must choose an explicit accessibility mode:
 * - Semantic mode: provide `label` (`aria-label`) or `labelledBy` (`aria-labelledby`),
 *   optionally with `valueText` (`aria-valuetext`), to render `role="progressbar"`.
 * - Decorative mode: pass `decorative` to hide the fill with `aria-hidden="true"`
 *   when adjacent text or a parent summary already exposes the values.
 *
 * The only inline style is a custom-property assignment; the size itself is
 * applied by .meter-fill in index.css, so theme and motion stay in CSS.
 */
export const Meter: React.FC<MeterProps> = (props) => {
  const {
    value,
    vertical = false,
    track = false,
    className = '',
    title,
    children,
  } = props;
  const clampedValue = Math.max(0, Math.min(100, value));
  const ariaProps = props.decorative
    ? { 'aria-hidden': true as const }
    : {
        role: 'progressbar' as const,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': Math.round(value),
        'aria-label': props.label,
        'aria-labelledby': props.labelledBy,
        'aria-valuetext': props.valueText,
      };
  const fill = (
    <div
      className={`meter-fill${vertical ? ' meter-fill-vertical' : ''} ${className}`}
      style={{ '--meter-value': `${clampedValue}%` } as React.CSSProperties}
      title={title}
      {...ariaProps}
    >
      {children}
    </div>
  );
  if (!track) return fill;
  return <div className="meter-track h-full w-full">{fill}</div>;
};
