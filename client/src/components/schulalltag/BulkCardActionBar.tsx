import React, { useEffect, useRef } from 'react';
import { LiveRegion } from '../ui';

interface BulkCardActionBarProps {
  selectedCount: number;
  onClearSelection: () => void;
  onIssueGreen: () => void;
  onIssueYellow: () => void;
}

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
  const hadSelectionRef = useRef(false);

  useEffect(() => {
    if (selectedCount > 0) {
      hadSelectionRef.current = true;
    }
  }, [selectedCount]);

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
      {selectedCount > 0 && (
        <div
          role="region"
          aria-label="Sammelaktionen für ausgewählte Schüler*innen"
          data-testid="bulk-card-action-bar"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-2rem)] bg-surface-2/90 backdrop-blur-md border border-hairline-strong rounded-2xl px-4 sm:px-5 py-3 shadow-xl flex flex-wrap sm:flex-nowrap items-center justify-center gap-3 sm:gap-5 no-print"
        >
          <span className="text-sm font-semibold text-on-surface whitespace-nowrap tabular">
            {selectionLabel}
          </span>
          <button
            type="button"
            onClick={onClearSelection}
            className="pressable focus-ring text-sm font-medium text-on-surface-variant hover:text-on-surface transition-colors whitespace-nowrap px-2 py-1 rounded-lg"
          >
            Auswahl aufheben
          </button>
          <div className="flex items-center gap-2">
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
      )}
    </>
  );
};
