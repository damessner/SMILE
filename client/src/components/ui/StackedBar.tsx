import React from 'react';
import { Meter } from './Meter';

export interface StackedBarSegment {
  key: string;
  label: string;
  count: number;
  pct: number;
  colorClass: string;
}

export interface StackedBarProps {
  segments: StackedBarSegment[];
  /** Accessible context label for the distribution (e.g. "Klasse 3a Farbverteilung"). */
  label: string;
  /** Visible text rendered when `segments` is empty (defaults to "—"). */
  emptyText?: string;
  /** Render inline percentage labels on segments at or above `inlineLabelMinPct`. */
  showInlinePct?: boolean;
  /** Minimum percentage width to show an inline percentage label (defaults to 8). */
  inlineLabelMinPct?: number;
  /** Additional classes for the bar track container (height, border-radius, shadow). */
  className?: string;
  /** Additional classes applied to each segment fill. */
  segmentClassName?: string;
  /** Additional classes for the empty-state text container. */
  emptyClassName?: string;
}

/**
 * Accessible stacked distribution bar.
 *
 * Visual segments are rendered with child-free `<Meter decorative />` fills while
 * the full counts and percentages are exposed to assistive technology via
 * `role="img"` and `aria-label` (WCAG 2.2 SC 1.1.1, G95, G92, ARIA6) without
 * relying on hover-only `title` tooltips.
 */
export const StackedBar: React.FC<StackedBarProps> = ({
  segments,
  label,
  emptyText = '—',
  showInlinePct = false,
  inlineLabelMinPct = 8,
  className = 'h-4 rounded-lg',
  segmentClassName = 'rounded-sm',
  emptyClassName = 'text-2xs',
}) => {
  const emptySummary = emptyText === '—' ? 'Keine Einträge' : emptyText;
  const summary =
    segments.length > 0
      ? `${label}: ${segments.map((s) => `${s.label}: ${s.count} (${s.pct}%)`).join(' · ')}`
      : `${label}: ${emptySummary}`;

  return (
    <div
      role="img"
      aria-label={summary}
      title={summary}
      className={`w-full bg-surface-0 overflow-hidden flex p-0.5 gap-0.5 border border-hairline ${className}`}
    >
      {segments.length > 0 ? (
        segments.map((seg) => {
          const clampedPct = Math.max(0, Math.min(100, seg.pct));
          if (showInlinePct) {
            return (
              <div
                key={seg.key}
                className="bar-w relative h-full shrink-0"
                style={{ '--meter-value': `${clampedPct}%` } as React.CSSProperties}
                title={`${seg.label}: ${seg.count} (${seg.pct}%)`}
              >
                <Meter
                  decorative
                  value={100}
                  className={`${seg.colorClass} ${segmentClassName}`}
                />
                {seg.pct >= inlineLabelMinPct && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center text-on-accent text-2xs font-black"
                  >
                    {seg.pct}%
                  </span>
                )}
              </div>
            );
          }

          return (
            <Meter
              key={seg.key}
              decorative
              value={clampedPct}
              className={`${seg.colorClass} ${segmentClassName}`}
            />
          );
        })
      ) : (
        <div
          aria-hidden="true"
          className={`w-full flex items-center justify-center text-on-surface-muted ${emptyClassName}`}
        >
          {emptyText}
        </div>
      )}
    </div>
  );
};
