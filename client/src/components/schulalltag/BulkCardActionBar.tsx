import type React from 'react';
import { useLayoutEffect, useRef } from 'react';

interface BulkCardActionBarProps {
  selectedCount: number;
  onClearSelection: () => void;
  onIssueGreen: () => void;
  onIssueYellow: () => void;
}

/** Vertical gap (1.25rem) between the floating bulk bar and its bottom anchor. */
const BULK_BAR_GAP_PX = 20;

/**
 * Floating frosted bottom action bar for bulk card awarding.
 * Only green and yellow cards are offered — red cards require per-pupil
 * two-step confirmation because they trigger instant rank loss.
 */
export const BulkCardActionBar: React.FC<BulkCardActionBarProps> = ({
  selectedCount,
  onClearSelection,
  onIssueGreen,
  onIssueYellow,
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const isVisible = selectedCount > 0;

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!isVisible) {
      root.style.setProperty('--bulk-bar-offset', '0px');
      return;
    }

    const el = barRef.current;
    if (!el) return;

    const updateOffset = () => {
      const computed =
        typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : null;
      if (computed?.position === 'static') {
        root.style.setProperty('--bulk-bar-offset', '0px');
        return;
      }
      const rect = el.getBoundingClientRect();
      const height = Math.ceil(rect.height || el.offsetHeight || 0);
      root.style.setProperty('--bulk-bar-offset', `${height + BULK_BAR_GAP_PX}px`);
    };

    updateOffset();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateOffset);
      observer.observe(el);
    }
    window.addEventListener('resize', updateOffset);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateOffset);
      root.style.setProperty('--bulk-bar-offset', '0px');
    };
  }, [isVisible]);

  if (!isVisible) return null;

  return (
    <div
      ref={barRef}
      role="region"
      aria-label="Sammelaktionen für ausgewählte Schüler*innen"
      data-testid="bulk-card-action-bar"
      className="bulk-action-bar w-max max-w-[calc(100vw-2rem)] bg-surface-2/90 backdrop-blur-md border border-hairline-strong rounded-2xl px-4 sm:px-5 py-3 shadow-xl flex flex-wrap sm:flex-nowrap items-center justify-center gap-3 sm:gap-5 no-print"
    >
      <span className="text-sm font-semibold text-on-surface whitespace-nowrap tabular">
        {selectedCount === 1
          ? '1 Schüler*in ausgewählt'
          : `${selectedCount} Schüler*innen ausgewählt`}
      </span>
      <button
        type="button"
        onClick={onClearSelection}
        className="pressable focus-ring text-sm font-medium text-on-surface-variant hover:text-on-surface transition-colors whitespace-nowrap px-2 py-1 rounded-lg"
      >
        Auswahl aufheben
      </button>
      <div className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={onIssueGreen}
          className="pressable focus-ring px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-on-accent text-sm font-bold transition-colors whitespace-nowrap shadow-sm"
        >
          Grüne Karte ({selectedCount})
        </button>
        <button
          type="button"
          onClick={onIssueYellow}
          className="pressable focus-ring px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-on-accent text-sm font-bold transition-colors whitespace-nowrap shadow-sm"
        >
          Gelbe Karte ({selectedCount})
        </button>
      </div>
    </div>
  );
};
