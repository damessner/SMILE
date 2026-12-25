import { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

export interface ModalLoadingFallbackProps {
  /** Called when the user cancels loading via the close button or Escape key. */
  onCancel: () => void;
  /** Delay before revealing the loading dialog so cached chunks never flash (default: 150 ms). */
  delayMs?: number;
  /** Optional localized loading text (default: "Wird geladen..."). */
  label?: string;
}

/**
 * Delayed accessible loading dialog for lazy-loaded modals and action sheets.
 * Renders nothing for the first 150 ms so cached opens stay instant.
 */
export function ModalLoadingFallback({
  onCancel,
  delayMs = 150,
  label = 'Wird geladen...',
}: ModalLoadingFallbackProps) {
  const [visible, setVisible] = useState(delayMs <= 0);
  const labelId = useId();

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timerId = window.setTimeout(() => {
      setVisible(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [delayMs]);

  if (!visible) {
    return null;
  }

  return (
    <Dialog
      labelledBy={labelId}
      onClose={onCancel}
      panelClassName="surface-1 border border-hairline rounded-2xl p-6 max-w-xs w-full shadow-xl animate-modal-in"
    >
      <div aria-busy="true" className="flex flex-col items-center justify-center gap-4 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-2 text-accent">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        </div>
        <h2 id={labelId} className="text-base font-bold text-on-surface">
          {label}
        </h2>
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Schließen
        </Button>
      </div>
    </Dialog>
  );
}
