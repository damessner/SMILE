import React from 'react';
import { Button } from '../ui/Button';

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
  if (selectedCount <= 0) return null;

  return (
    <div
      role="region"
      aria-label="Sammelaktionen für ausgewählte Schüler*innen"
      data-testid="bulk-card-action-bar"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-2rem)] bg-surface-2/90 backdrop-blur-md border border-hairline-strong rounded-2xl px-4 sm:px-5 py-3 shadow-xl flex flex-wrap sm:flex-nowrap items-center justify-center gap-3 sm:gap-5 no-print"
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
      <div className="flex items-center gap-2">
        <Button
          variant="success"
          size="sm"
          onClick={onIssueGreen}
          className="px-4 py-2 rounded-xl whitespace-nowrap shadow-sm"
        >
          Grüne Karte ({selectedCount})
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={onIssueYellow}
          className="px-4 py-2 rounded-xl whitespace-nowrap shadow-sm"
        >
          Gelbe Karte ({selectedCount})
        </Button>
      </div>
    </div>
  );
};
