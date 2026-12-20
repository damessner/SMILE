import React from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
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

  const hasCustomZ = Boolean(backdropClassName && /(?:^|\s)z-/.test(backdropClassName));
  const hasCustomPadding = Boolean(
    backdropClassName && /(?:^|\s)p[xytrbl]?-/.test(backdropClassName),
  );
  const hasCustomPanelScroll = Boolean(
    panelClassName && /(?:^|\s)(?:(?:sm|md|lg|xl|2xl):)?(?:max-h-|overflow-)/.test(panelClassName),
  );

  const content = (
    // biome-ignore lint/a11y/noStaticElementInteractions: Captures Tab/Escape focus-trap events bubbling from the dialog panel.
    <div
      id={backdropId}
      className={clsx(
        'fixed inset-0 scrim flex justify-center overflow-y-auto',
        !hasCustomZ && 'z-50',
        !hasCustomPadding && 'p-2 sm:p-4',
        align === 'sheet' ? 'items-end sm:items-center' : 'items-center',
        backdropClassName,
      )}
      onKeyDown={handleKeyDown}
    >
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: role prop is strictly typed as 'dialog' | 'alertdialog', both of which support aria-modal. */}
      <div
        id={panelId}
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={clsx(
          !hasCustomPanelScroll &&
            'max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-y-auto',
          panelClassName,
        )}
      >
        {children}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(
      printIsolated ? <div data-print-modal-root="true">{content}</div> : content,
      document.body,
    );
  }

  return printIsolated ? <div data-print-modal-root="true">{content}</div> : content;
};
