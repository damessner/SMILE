import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { DIALOG_INERT_EXEMPT_ATTR } from './dialogStack';

export interface InfoPopoverProps {
  /** Visible content rendered inside the trigger `<button>`. */
  trigger: React.ReactNode;
  /** Accessible name for the trigger button (`aria-label`). */
  label?: string;
  /** Disclosure content rendered inside the floating popover panel. */
  children: React.ReactNode;
  /** Optional explicit id for the popover panel (defaults to a generated id). */
  panelId?: string;
  /** Preferred vertical placement relative to the trigger (auto-flips on overflow). */
  placement?: 'top' | 'bottom';
  /** Preferred horizontal alignment relative to the trigger (auto-clamps to viewport). */
  align?: 'start' | 'center' | 'end';
  /**
   * When true, calls `event.stopPropagation()` on trigger click and keyboard activation
   * so parent row click handlers (e.g. row expansion or multi-select) are not triggered.
   */
  stopPropagation?: boolean;
  /** Extra classes applied to the trigger `<button>`. */
  triggerClassName?: string;
  /** Extra classes applied to the floating panel `<div>`. */
  panelClassName?: string;
  /** Optional `data-testid` forwarded to the trigger `<button>`. */
  'data-testid'?: string;
  /** Optional callback fired whenever the open state changes. */
  onOpenChange?: (open: boolean) => void;
}

const VIEWPORT_PADDING = 8;
const PANEL_GAP = 6;
const HOVER_CLOSE_DELAY_MS = 120;

interface PanelCoords {
  top: number;
  left: number;
}

/**
 * Accessible disclosure popover (WCAG 2.2 SC 1.4.13, 2.1.1, 4.1.2).
 *
 * - Native `<button type="button">` trigger with `aria-expanded` and `aria-controls`.
 * - Activates via click/tap, `Enter`, and `Space`, and opens on fine-pointer hover.
 * - Hoverable: moving the pointer from the trigger onto the panel keeps it open.
 * - Dismissible: `Escape` closes the panel without moving focus away from the trigger
 *   (and stops propagation so enclosing modals remain open).
 * - Persistent: clicking/keyboard-activating pins the panel open until dismissed by
 *   `Escape`, re-activating the trigger, outside pointerdown, or moving focus away.
 * - Portaled to `document.body` with viewport-aware flip/clamp positioning so it never
 *   clips inside scrollable tables, expanded rows, or modal dialogs.
 */
export const InfoPopover: React.FC<InfoPopoverProps> = ({
  trigger,
  label,
  children,
  panelId: explicitPanelId,
  placement = 'bottom',
  align = 'start',
  stopPropagation = true,
  triggerClassName,
  panelClassName,
  'data-testid': dataTestId,
  onOpenChange,
}) => {
  const generatedId = useId();
  const panelId = explicitPanelId ?? generatedId;

  const [isOpen, setIsOpenState] = useState(false);
  const [coords, setCoords] = useState<PanelCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const setOpen = useCallback((next: boolean) => {
    setIsOpenState((prev) => {
      if (prev !== next) {
        onOpenChangeRef.current?.(next);
      }
      return next;
    });
  }, []);

  const closePopover = useCallback(
    (options?: { restoreFocus?: boolean }) => {
      clearCloseTimer();
      pinnedRef.current = false;
      setOpen(false);
      if (options?.restoreFocus) {
        const triggerEl = triggerRef.current;
        if (triggerEl && document.contains(triggerEl)) {
          triggerEl.focus();
        }
      }
    },
    [clearCloseTimer, setOpen],
  );

  const scheduleHoverClose = useCallback(() => {
    if (pinnedRef.current) return;
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (!pinnedRef.current) {
        setOpen(false);
      }
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearCloseTimer, setOpen]);

  // Clean up any pending hover-close timer on unmount.
  useEffect(() => {
    return () => {
      clearCloseTimer();
    };
  }, [clearCloseTimer]);

  // Position the portaled panel relative to the trigger and keep it inside the viewport.
  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const panelEl = panelRef.current;
    if (!triggerEl || !panelEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const panelRect = panelEl.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;

    const spaceBelow = viewportHeight - triggerRect.bottom - VIEWPORT_PADDING;
    const spaceAbove = triggerRect.top - VIEWPORT_PADDING;

    let resolvedPlacement = placement;
    if (
      placement === 'bottom' &&
      panelRect.height + PANEL_GAP > spaceBelow &&
      spaceAbove > spaceBelow
    ) {
      resolvedPlacement = 'top';
    } else if (
      placement === 'top' &&
      panelRect.height + PANEL_GAP > spaceAbove &&
      spaceBelow > spaceAbove
    ) {
      resolvedPlacement = 'bottom';
    }

    let top =
      resolvedPlacement === 'bottom'
        ? triggerRect.bottom + PANEL_GAP
        : triggerRect.top - panelRect.height - PANEL_GAP;

    top = Math.max(
      VIEWPORT_PADDING,
      Math.min(
        top,
        Math.max(VIEWPORT_PADDING, viewportHeight - panelRect.height - VIEWPORT_PADDING),
      ),
    );

    let left = triggerRect.left;
    if (align === 'center') {
      left = triggerRect.left + triggerRect.width / 2 - panelRect.width / 2;
    } else if (align === 'end') {
      left = triggerRect.right - panelRect.width;
    }

    left = Math.max(
      VIEWPORT_PADDING,
      Math.min(
        left,
        Math.max(VIEWPORT_PADDING, viewportWidth - panelRect.width - VIEWPORT_PADDING),
      ),
    );

    setCoords({ top, left });
  }, [align, placement]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen, updatePosition]);

  // Dismiss on outside pointerdown/mousedown, focus leaving trigger+panel, or Escape.
  useEffect(() => {
    if (!isOpen) return;

    const isInside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      return Boolean(triggerRef.current?.contains(target) || panelRef.current?.contains(target));
    };

    const handleOutsidePointer = (event: Event) => {
      if (!isInside(event.target)) {
        closePopover({ restoreFocus: false });
      }
    };

    const handleDocumentFocusIn = (event: FocusEvent) => {
      if (!isInside(event.target)) {
        closePopover({ restoreFocus: false });
      }
    };

    // Capture phase ensures Escape closes this popover before any parent dialogStack listener.
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closePopover({ restoreFocus: true });
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('mousedown', handleOutsidePointer);
    document.addEventListener('focusin', handleDocumentFocusIn);
    document.addEventListener('keydown', handleDocumentKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('mousedown', handleOutsidePointer);
      document.removeEventListener('focusin', handleDocumentFocusIn);
      document.removeEventListener('keydown', handleDocumentKeyDown, true);
    };
  }, [isOpen, closePopover]);

  const handleTriggerClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (stopPropagation) {
        event.stopPropagation();
      }
      clearCloseTimer();
      if (isOpen && pinnedRef.current) {
        closePopover({ restoreFocus: false });
      } else {
        pinnedRef.current = true;
        setOpen(true);
      }
    },
    [stopPropagation, clearCloseTimer, isOpen, closePopover, setOpen],
  );

  const handleTriggerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (stopPropagation) {
          event.stopPropagation();
        }
        clearCloseTimer();
        if (isOpen && pinnedRef.current) {
          closePopover({ restoreFocus: true });
        } else {
          pinnedRef.current = true;
          setOpen(true);
        }
        return;
      }
      if (event.key === 'Escape' && isOpen) {
        event.preventDefault();
        event.stopPropagation();
        closePopover({ restoreFocus: true });
        return;
      }
      if (event.key === 'Tab' && isOpen) {
        closePopover({ restoreFocus: false });
      }
    },
    [stopPropagation, clearCloseTimer, isOpen, closePopover, setOpen],
  );

  const handleTriggerPointerEnter = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'touch') return;
      clearCloseTimer();
      if (!isOpen) {
        setOpen(true);
      }
    },
    [clearCloseTimer, isOpen, setOpen],
  );

  const handleTriggerMouseEnter = useCallback(() => {
    clearCloseTimer();
    if (!isOpen) {
      setOpen(true);
    }
  }, [clearCloseTimer, isOpen, setOpen]);

  const handleTriggerPointerLeave = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'touch') return;
      scheduleHoverClose();
    },
    [scheduleHoverClose],
  );

  const handlePanelPointerEnter = useCallback(() => {
    clearCloseTimer();
  }, [clearCloseTimer]);

  const handlePanelPointerLeave = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === 'touch') return;
      scheduleHoverClose();
    },
    [scheduleHoverClose],
  );

  const panelElement = isOpen ? (
    // biome-ignore lint/a11y/noStaticElementInteractions: stops React portal click bubbling to parent clickable rows
    // biome-ignore lint/a11y/useKeyWithClickEvents: non-interactive disclosure container; Escape is handled at document level
    <div
      ref={panelRef}
      id={panelId}
      {...{ [DIALOG_INERT_EXEMPT_ATTR]: 'true' }}
      style={
        coords
          ? { top: `${coords.top}px`, left: `${coords.left}px` }
          : { top: '0px', left: '0px', visibility: 'hidden' }
      }
      onPointerEnter={handlePanelPointerEnter}
      onMouseEnter={handlePanelPointerEnter}
      onPointerLeave={handlePanelPointerLeave}
      onMouseLeave={scheduleHoverClose}
      onClick={(event) => {
        if (stopPropagation) {
          event.stopPropagation();
        }
      }}
      className={clsx(
        'fixed z-[120] max-w-xs rounded-xl border border-hairline-strong bg-surface-2 px-3 py-2 text-xs leading-relaxed text-on-surface shadow-lg',
        panelClassName,
      )}
    >
      {children}
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        aria-label={label}
        data-testid={dataTestId}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        onPointerEnter={handleTriggerPointerEnter}
        onMouseEnter={handleTriggerMouseEnter}
        onPointerLeave={handleTriggerPointerLeave}
        onMouseLeave={scheduleHoverClose}
        className={clsx(
          'focus-ring inline-flex items-center justify-center cursor-pointer min-h-6 min-w-6 pointer-coarse:min-h-11 pointer-coarse:min-w-11 transition',
          triggerClassName,
        )}
      >
        {trigger}
      </button>
      {panelElement &&
        (typeof document !== 'undefined' && document.body
          ? createPortal(panelElement, document.body)
          : panelElement)}
    </>
  );
};
