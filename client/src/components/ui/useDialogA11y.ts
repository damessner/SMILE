import React, { useCallback, useEffect as useEffectFn, useRef } from 'react';
import { isTopDialog, registerDialog, type DialogStackEntry } from './dialogStack';

/**
 * Keyboard and focus behaviour shared by every modal surface.
 *
 * The app has ~20 hand-rolled overlays. Each one needs the same five things: the
 * overlay must be a dialog to assistive technology, the page behind it must be
 * inert, focus must move into it, Tab must not walk into the page behind it, and
 * closing must put focus back where it was. Putting that in one hook keeps the
 * behaviour identical and testable.
 *
 * Usage:
 *   const { dialogRef, handleKeyDown, initialFocusRef } = useDialogA11y({
 *     onClose, labelledBy: 'settings-title',
 *   });
 *   <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="settings-title"
 *        tabIndex={-1} onKeyDown={handleKeyDown}> ... </div>
 */
export interface DialogA11yOptions {
  onClose: () => void;
  /** id of the element that names the dialog (usually its heading). */
  labelledBy: string;
  /** Optional element to focus instead of the first focusable child. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /** Controls when focus capture, initial focus, and restoration run (default: true). */
  open?: boolean;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getVisibleFocusable(root: HTMLElement): HTMLElement[] {
  const hasLayout = root.getClientRects().length > 0;
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.closest('[hidden]')) return false;
    if (hasLayout) return element.getClientRects().length > 0;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

const openDialogs = new Set<symbol>();

/**
 * Returns true when any dialog using `useDialogA11y` (including `Dialog`) is currently open.
 */
export function hasOpenDialog(): boolean {
  return openDialogs.size > 0;
}

export function useDialogA11y({
  onClose,
  labelledBy,
  initialFocusRef,
  open = true,
}: DialogA11yOptions) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const fallbackFocusRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dialogTokenRef = useRef<symbol | null>(null);
  if (dialogTokenRef.current === null) {
    dialogTokenRef.current = Symbol('dialog');
  }
  const onCloseRef = useRef(onClose);
  const stackEntryRef = useRef<DialogStackEntry | null>(null);

  onCloseRef.current = onClose;

  useEffectFn(() => {
    if (!open) return;

    const dialogToken = dialogTokenRef.current!;
    openDialogs.add(dialogToken);

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const entry: DialogStackEntry = {
      getContainer: () => dialogRef.current,
      onClose: () => onCloseRef.current(),
    };
    stackEntryRef.current = entry;
    const unregister = registerDialog(entry);

    // Prefer the caller's explicit target, then the nested ref it attached, then the
    // first focusable element, and finally the dialog container itself so focus never
    // stays on the page behind an overlay.
    const root = dialogRef.current;
    const explicit = initialFocusRef?.current ?? fallbackFocusRef.current;
    const firstFocusable = root ? getVisibleFocusable(root)[0] ?? null : null;
    (explicit ?? firstFocusable ?? root)?.focus();

    let observer: MutationObserver | null = null;
    if (root && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (!document.contains(root) || !isTopDialog(entry)) return;
        const active = document.activeElement;
        const focusLostToDocument =
          active === null || active === document.body || active === document.documentElement;
        const focusOnDisabledChild =
          active instanceof HTMLElement &&
          root.contains(active) &&
          active !== root &&
          active.matches(':disabled');
        if (focusLostToDocument || focusOnDisabledChild) {
          root.focus();
        }
      });
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled', 'hidden'],
      });
    }

    return () => {
      openDialogs.delete(dialogToken);
      observer?.disconnect();
      stackEntryRef.current = null;
      unregister();
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous && document.contains(previous)) previous.focus();
    };
    // Focus is captured once per open transition; re-running on every render would steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    if (!isTopDialog(stackEntryRef.current)) return;
    const root = dialogRef.current;
    if (!root) return;
    const focusable = getVisibleFocusable(root);
    if (focusable.length === 0) {
      event.preventDefault();
      root.focus();
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (!root.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (
      event.shiftKey &&
      (document.activeElement === first || document.activeElement === root)
    ) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  return { dialogRef, handleKeyDown, initialFocusRef: fallbackFocusRef, labelledBy };
}