import type React from 'react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { LiveRegion } from '../ui';
import { Button } from '../ui/Button';

interface BulkCardActionBarProps {
  selectedCount: number;
  onClearSelection: () => void;
  onIssueGreen: () => void;
  onIssueYellow: () => void;
  /** Number of currently absent pupils skipped by whole-class selection. */
  skippedAbsentCount?: number;
  /** Number of currently absent pupils included in the active selection. */
  selectedAbsentCount?: number;
  /** One-click override to add skipped absent pupils to the current selection. */
  onIncludeAbsent?: () => void;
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
  skippedAbsentCount = 0,
  selectedAbsentCount = 0,
  onIncludeAbsent,
}) => {
  const barRef = useRef<HTMLElement>(null);
  const hadSelectionRef = useRef(false);
  const isVisible = selectedCount > 0;

  useEffect(() => {
    if (selectedCount > 0) {
      hadSelectionRef.current = true;
    }
  }, [selectedCount]);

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

  const selectionLabel =
    selectedCount === 1
      ? '1 Schüler*in ausgewählt'
      : `${selectedCount} Schüler*innen ausgewählt`;
  const announcement =
    selectedCount > 0
      ? `${selectionLabel}.`
      : hadSelectionRef.current
        ? 'Auswahl aufgehoben.'
        : '';

  return (
    <>
      <LiveRegion visuallyHidden>{announcement}</LiveRegion>
      {isVisible && (
        <section
          ref={barRef}
          aria-label="Sammelaktionen für ausgewählte Schüler*innen"
          data-testid="bulk-card-action-bar"
          className="bulk-action-bar fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] md:bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-2rem)] bg-surface-2/90 backdrop-blur-md border border-hairline-strong rounded-2xl px-4 sm:px-5 py-3 shadow-xl flex flex-wrap sm:flex-nowrap items-center justify-center gap-3 sm:gap-5 no-print"
        >
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-sm font-semibold text-on-surface whitespace-nowrap tabular">
              {selectionLabel}
            </span>
            {skippedAbsentCount > 0 && (
              <span
                data-testid="bulk-skipped-absent-notice"
                className="px-2.5 py-0.5 rounded-full bg-surface-1 border border-hairline text-on-surface-variant text-xs font-medium whitespace-nowrap tabular"
              >
                {skippedAbsentCount === 1
                  ? '1 abwesend übersprungen'
                  : `${skippedAbsentCount} abwesende übersprungen`}
              </span>
            )}
            {selectedAbsentCount > 0 && (
              <span
                data-testid="bulk-included-absent-warning"
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-400 text-xs font-semibold whitespace-nowrap tabular"
              >
                <TriangleAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {selectedAbsentCount === 1
                    ? '1 abwesende*r Schüler*in eingeschlossen'
                    : `${selectedAbsentCount} abwesende Schüler*innen eingeschlossen`}
                </span>
              </span>
            )}
          </div>

          <span className="hidden lg:block h-5 w-px bg-hairline-strong shrink-0" aria-hidden="true" />

          <div className="flex flex-wrap items-center justify-center gap-2">
            {skippedAbsentCount > 0 && onIncludeAbsent && (
              <button
                type="button"
                onClick={onIncludeAbsent}
                className="pressable focus-ring min-h-[44px] px-3 py-1.5 rounded-xl text-sm font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-3 transition-colors whitespace-nowrap"
              >
                Abwesende einschließen
              </button>
            )}
            <button
              type="button"
              onClick={onClearSelection}
              className="pressable focus-ring min-h-[44px] px-3 py-1.5 rounded-xl border border-hairline text-sm font-medium text-on-surface hover:bg-surface-3 transition-colors whitespace-nowrap"
            >
              Auswahl aufheben
            </button>
            <Button
              variant="success"
              size="sm"
              onClick={onIssueGreen}
              className="min-h-[44px] px-4 py-2 rounded-xl whitespace-nowrap shadow-sm tabular"
            >
              Grüne Karte ({selectedCount})
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={onIssueYellow}
              className="min-h-[44px] px-4 py-2 rounded-xl whitespace-nowrap shadow-sm tabular"
            >
              Gelbe Karte ({selectedCount})
            </Button>
          </div>
        </section>
      )}
    </>
  );
};
