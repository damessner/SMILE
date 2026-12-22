import type React from 'react';
import clsx from 'clsx';
import { AlertTriangle } from 'lucide-react';
import { Button } from './Button';
import { StatusBanner } from './StatusBanner';

export interface UnsavedDraftBannerProps {
  /** Called when the teacher chooses to keep editing ("Weiter bearbeiten"). */
  onCancel: () => void;
  /** Called when the teacher confirms discarding the draft ("Entwurf verwerfen"). */
  onDiscard: () => void;
  /** Disables action buttons (for example while a submit request is in flight). */
  disabled?: boolean;
  /** Optional heading override. Defaults to "Ungespeicherte Notiz verwerfen?". */
  title?: string;
  /** Optional description override. Defaults to "Ihr Entwurf geht beim Schließen verloren.". */
  description?: string;
  className?: string;
}

/**
 * Inline amber discard confirmation bar shown inside behavior modals when a
 * teacher attempts to dismiss a modal with unsaved input. Uses `StatusBanner`
 * warning styling and `role="status"` live-region semantics without stealing focus.
 */
export const UnsavedDraftBanner: React.FC<UnsavedDraftBannerProps> = ({
  onCancel,
  onDiscard,
  disabled = false,
  title = 'Ungespeicherte Notiz verwerfen?',
  description = 'Ihr Entwurf geht beim Schließen verloren.',
  className,
}) => {
  return (
    <StatusBanner
      tone="warning"
      className={clsx(
        'border-caution/50 px-4 py-3 text-on-surface',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[13rem] flex-1 items-start gap-2.5">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-caution"
            aria-hidden="true"
          />
          <div className="flex min-w-0 flex-col">
            <span className="text-sm font-semibold text-on-surface">{title}</span>
            <span className="text-xs text-on-surface-variant">{description}</span>
          </div>
        </div>
        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={onCancel}
          >
            Weiter bearbeiten
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={disabled}
            onClick={onDiscard}
          >
            Entwurf verwerfen
          </Button>
        </div>
      </div>
    </StatusBanner>
  );
};
