import React from 'react';
import clsx from 'clsx';

export type StatusIndicatorTone =
  | 'neutral'
  | 'muted'
  | 'success'
  | 'caution'
  | 'warning'
  | 'error'
  | 'info'
  | 'purple'
  | 'inherit';

export type StatusIndicatorLabelVisibility = 'visible' | 'sr-only';

const TONE_CLASSES: Record<StatusIndicatorTone, string> = {
  neutral: 'text-on-surface-variant',
  muted: 'text-on-surface-muted',
  success: 'text-positive',
  caution: 'text-caution',
  warning: 'text-warning',
  error: 'text-critical',
  info: 'text-info',
  purple: 'text-purple',
  inherit: 'text-current',
};

function hasCustomTextColor(className: string | undefined): boolean {
  return Boolean(
    className &&
      /(?:^|\s)text-(?!(?:2xs|xs|sm|base|lg|xl|2xl|left|center|right|justify|wrap|nowrap|balance|pretty|ellipsis|clip)(?:\s|$))/.test(
        className,
      ),
  );
}

export interface StatusIndicatorProps
  extends Omit<React.HTMLAttributes<HTMLSpanElement>, 'children' | 'role' | 'aria-live'> {
  /** Required non-empty accessible status text (German UI copy). */
  label: string;
  /** Semantic color token aligned with Chip and StatusBanner. */
  tone?: StatusIndicatorTone;
  /** Optional decorative icon (rendered inside aria-hidden="true"). */
  icon?: React.ReactNode;
  /** Optional decorative glyph or monogram such as ★, ▲, M, G, L, – (rendered inside aria-hidden="true"). */
  symbol?: string;
  /** Optional numeric or short count shown alongside the indicator. */
  count?: number | string;
  /** Whether `label` is rendered visibly or as `sr-only` text for compact layouts. */
  labelVisibility?: StatusIndicatorLabelVisibility;
}

/**
 * Shared accessible status indicator primitive (WCAG 2.2 SC 1.1.1 & SC 1.4.1).
 *
 * Pairs non-color visual cues (icon, symbol, or visible text) with a required
 * non-empty text alternative. Intentionally omits `role="status"` and `aria-live`
 * so static indicators in dense lists never spam live-region announcements.
 */
export const StatusIndicator: React.FC<StatusIndicatorProps> = ({
  label,
  tone = 'neutral',
  icon,
  symbol,
  count,
  labelVisibility = 'visible',
  className,
  ...rest
}) => {
  const hasCount = count !== undefined && count !== null && count !== '';
  const customColor = hasCustomTextColor(className);

  return (
    <span
      {...rest}
      className={clsx(
        'inline-flex shrink-0 items-center gap-1',
        !customColor && TONE_CLASSES[tone],
        className,
      )}
    >
      {icon && (
        <span aria-hidden="true" className="inline-flex shrink-0 items-center">
          {icon}
        </span>
      )}
      {symbol !== undefined && symbol !== '' && (
        <span aria-hidden="true" className="shrink-0 leading-none">
          {symbol}
        </span>
      )}
      {labelVisibility === 'visible' ? (
        <span>
          {hasCount ? (
            <>
              <span className="tabular-nums">{count}</span> {label}
            </>
          ) : (
            label
          )}
        </span>
      ) : (
        <>
          {hasCount && (
            <span aria-hidden="true" className="tabular-nums">
              {count}
            </span>
          )}
          <span className="sr-only">{label}</span>
        </>
      )}
    </span>
  );
};
