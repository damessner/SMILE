import React from 'react';
import { createPortal } from 'react-dom';
<<<<<<< HEAD
import clsx from 'clsx';
=======
import { twMerge } from 'tailwind-merge';
>>>>>>> origin/stitch/portal-print-shell-and-paper-tokens-jm1-9dd164cd-688e-4722-a2e2-0ecb961205d9
import { useDialogA11y } from './useDialogA11y';

export interface DialogProps {
  onClose: () => void;
  /** id of the heading that names the dialog. */
  labelledBy: string;
  /** Optional id of the element that describes the dialog. */
  describedBy?: string;
  /** ARIA role for the dialog panel (default: 'dialog'). */
  role?: 'dialog' | 'alertdialog';
  children: React.ReactNode;
  /** 'center' for a modal card; 'sheet' for a bottom sheet on phones. */
  align?: 'center' | 'sheet';
  backdropClassName?: string;
  backdropId?: string;
  panelClassName?: string;
  panelId?: string;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /**
   * Mount the dialog via a top-level portal under `document.body` marked with
   * `data-print-modal-root="true"` so `@media print` hides `#root` and isolates
   * the printable modal from background page content.
   */
  printIsolated?: boolean;
}

/**
 * Modal shell: dark scrim (independent of the light/dark theme), focus trap,
 * Escape-to-close and focus restoration. Consumers own the panel markup, so an
 * existing modal can adopt this without restyling its contents.
 */
export const Dialog: React.FC<DialogProps> = ({
  onClose,
  labelledBy,
  describedBy,
  role = 'dialog',
  children,
  align = 'center',
  backdropClassName,
  backdropId,
  panelClassName = '',
  panelId,
  initialFocusRef,
  printIsolated = false,
}) => {
  const { dialogRef, handleKeyDown } = useDialogA11y({
    onClose,
    labelledBy,
    initialFocusRef,
  });

<<<<<<< HEAD
  const hasCustomZ = Boolean(backdropClassName && /(?:^|\s)z-/.test(backdropClassName));
  const hasCustomPadding = Boolean(
    backdropClassName && /(?:^|\s)p[xytrbl]?-/.test(backdropClassName),
  );

  const content = (
=======
  const dialogMarkup = (
>>>>>>> origin/stitch/portal-print-shell-and-paper-tokens-jm1-9dd164cd-688e-4722-a2e2-0ecb961205d9
    <div
      id={backdropId}
      className={clsx(
        'fixed inset-0 scrim flex justify-center',
        !hasCustomZ && 'z-50',
        !hasCustomPadding && 'p-4',
        align === 'sheet' ? 'items-end sm:items-center' : 'items-center',
        backdropClassName,
      )}
      onKeyDown={handleKeyDown}
    >
      <div
        id={panelId}
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={panelClassName}
      >
        {children}
      </div>
    </div>
  );

<<<<<<< HEAD
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
=======
  if (printIsolated && typeof document !== 'undefined' && document.body) {
    return createPortal(
      <div data-print-modal-root="true">{dialogMarkup}</div>,
      document.body,
    );
  }

  return dialogMarkup;
>>>>>>> origin/stitch/portal-print-shell-and-paper-tokens-jm1-9dd164cd-688e-4722-a2e2-0ecb961205d9
};
