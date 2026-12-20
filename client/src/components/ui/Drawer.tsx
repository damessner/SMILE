import type React from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { LiveRegion, type LiveRegionPoliteness } from './LiveRegion';
import { useDialogA11y } from './useDialogA11y';

export interface DrawerProps {
  /** Controls whether the drawer is open and mounted (default: true). */
  open?: boolean;
  onClose: () => void;
  /** id of the heading that names the drawer dialog. */
  labelledBy: string;
  /** Optional id of the element that describes the drawer dialog. */
  describedBy?: string;
  /** Side of the viewport from which the drawer slides in (default: 'right'). */
  side?: 'right' | 'left';
  /**
   * Optional status message announced via a persistent visually hidden
   * `LiveRegion` (`announceOnMount={false}`) without moving keyboard focus.
   */
  statusAnnouncement?: string | null;
  /** Politeness for `statusAnnouncement` (default: 'polite', mapping to `role="status"`). */
  statusPoliteness?: LiveRegionPoliteness;
  /**
   * Optional urgent alert message announced via a persistent visually hidden
   * assertive `LiveRegion` (`role="alert"`, `announceOnMount={false}`).
   */
  alertAnnouncement?: string | null;
  backdropClassName?: string;
  backdropId?: string;
  panelClassName?: string;
  panelId?: string;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}

/**
 * Shared slide-over modal drawer primitive.
 *
 * Mounts its backdrop scrim and `<aside role="dialog" aria-modal="true">` via a
 * `document.body` portal so `dialogStack` marks `#root` inert and hidden from
 * assistive technology. Also provides a persistent visually hidden `LiveRegion`
 * slot for accessible asynchronous status updates.
 */
export const Drawer: React.FC<DrawerProps> = ({
  open = true,
  onClose,
  labelledBy,
  describedBy,
  side = 'right',
  statusAnnouncement,
  statusPoliteness = 'polite',
  alertAnnouncement,
  backdropClassName,
  backdropId,
  panelClassName,
  panelId,
  initialFocusRef,
  children,
}) => {
  const { dialogRef, handleKeyDown } = useDialogA11y({
    onClose,
    labelledBy,
    initialFocusRef,
    open,
  });

  if (!open) return null;

  const hasCustomZ = Boolean(backdropClassName && /(?:^|\s)z-/.test(backdropClassName));

  const content = (
    <div
      id={backdropId}
      className={clsx(
        'fixed inset-0 flex',
        !hasCustomZ && 'z-50',
        side === 'left' ? 'justify-start' : 'justify-end',
        backdropClassName,
      )}
    >
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className="absolute inset-0 scrim cursor-default"
        onClick={onClose}
      />
      <aside
        id={panelId}
        ref={dialogRef as React.RefObject<HTMLElement>}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={clsx(
          'relative z-10 w-full sm:w-[420px] h-full bg-surface-1 border-hairline shadow-2xl flex flex-col justify-between',
          side === 'left' ? 'border-r sm:rounded-r-2xl' : 'border-l sm:rounded-l-2xl',
          panelClassName,
        )}
      >
        <LiveRegion visuallyHidden announceOnMount={false} politeness={statusPoliteness}>
          {statusAnnouncement ?? ''}
        </LiveRegion>
        {alertAnnouncement !== undefined && (
          <LiveRegion visuallyHidden announceOnMount={false} politeness="assertive">
            {alertAnnouncement ?? ''}
          </LiveRegion>
        )}
        {children}
      </aside>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }

  return content;
};
