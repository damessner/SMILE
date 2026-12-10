import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

/**
 * Keyboard and focus behaviour shared by dropdown menus (`role="menu"`).
 *
 * Implements the ARIA Menu Button pattern without external dependencies:
 *   - Enter, Space, and ArrowDown on the trigger open the menu and focus the
 *     first visible, non-disabled `role="menuitem"`.
 *   - ArrowUp on the trigger opens the menu and focuses the last visible item.
 *   - ArrowDown, ArrowUp, Home, and End cycle focus with wrap-around across
 *     visible items (filtering with `getClientRects().length > 0` so responsive
 *     `sm:hidden` items are skipped on desktop viewports).
 *   - Escape closes the menu and restores focus to the trigger button.
 *   - Tab and outside pointer/mouse down close the menu without trapping focus.
 *
 * Callers still render the semantic `role="menu"` and `role="menuitem"` elements.
 */
export interface MenuA11yOptions {
  /** Optional explicit id for the menu element (defaults to a generated id). */
  menuId?: string;
  /** Optional callback fired whenever the open state changes. */
  onOpenChange?: (open: boolean) => void;
}

type PendingFocusTarget = 'first' | 'last' | null;

const MENU_ITEM_SELECTOR = '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])';

function getVisibleMenuItems(menu: HTMLElement | null): HTMLElement[] {
  if (!menu) return [];
  return Array.from(menu.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter(
    (element) => element.getClientRects().length > 0,
  );
}

export function useMenuA11y(options: MenuA11yOptions = {}) {
  const generatedId = useId();
  const menuId = options.menuId ?? generatedId;
  const onOpenChange = options.onOpenChange;

  const [isOpen, setIsOpenState] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef<PendingFocusTarget>(null);

  const setIsOpen = useCallback(
    (next: boolean) => {
      setIsOpenState(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );

  const openMenu = useCallback(
    (focusTarget: PendingFocusTarget = 'first') => {
      pendingFocusRef.current = focusTarget;
      setIsOpen(true);
    },
    [setIsOpen],
  );

  const closeMenu = useCallback(
    (closeOptions?: { restoreFocus?: boolean }) => {
      pendingFocusRef.current = null;
      setIsOpen(false);
      if (closeOptions?.restoreFocus) {
        const trigger = triggerRef.current;
        if (trigger && document.contains(trigger)) {
          trigger.focus();
        }
      }
    },
    [setIsOpen],
  );

  const focusItem = useCallback((target: 'first' | 'last') => {
    const items = getVisibleMenuItems(menuRef.current);
    if (items.length === 0) return;
    const element = target === 'first' ? items[0] : items[items.length - 1];
    element?.focus();
  }, []);

  // Move focus into the menu once it has mounted after keyboard activation.
  useEffect(() => {
    if (!isOpen) return;
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    focusItem(target);
  }, [isOpen, focusItem]);

  // Close on outside pointer/mouse down or document-level Escape while open.
  useEffect(() => {
    if (!isOpen) return;

    const handleOutsidePointer = (event: Event) => {
      const container = containerRef.current;
      if (container && !container.contains(event.target as Node)) {
        closeMenu({ restoreFocus: false });
      }
    };

    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu({ restoreFocus: true });
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('mousedown', handleOutsidePointer);
    document.addEventListener('keydown', handleDocumentKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('mousedown', handleOutsidePointer);
      document.removeEventListener('keydown', handleDocumentKeyDown);
    };
  }, [isOpen, closeMenu]);

  const handleTriggerClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (isOpen) {
        closeMenu({ restoreFocus: false });
      } else {
        // detail === 0 indicates keyboard / assistive-tech activation.
        openMenu(event.detail === 0 ? 'first' : null);
      }
    },
    [isOpen, openMenu, closeMenu],
  );

  const handleTriggerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (isOpen) {
          closeMenu({ restoreFocus: true });
        } else {
          openMenu('first');
        }
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (isOpen) {
          focusItem('first');
        } else {
          openMenu('first');
        }
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (isOpen) {
          focusItem('last');
        } else {
          openMenu('last');
        }
        return;
      }
      if (event.key === 'Escape' && isOpen) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu({ restoreFocus: true });
      }
    },
    [isOpen, openMenu, closeMenu, focusItem],
  );

  const handleMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu({ restoreFocus: true });
        return;
      }
      if (event.key === 'Tab') {
        // Close without preventing default so focus advances naturally.
        closeMenu({ restoreFocus: false });
        return;
      }
      if (
        event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'Home' &&
        event.key !== 'End'
      ) {
        return;
      }

      event.preventDefault();
      const items = getVisibleMenuItems(menuRef.current);
      if (items.length === 0) return;

      if (event.key === 'Home') {
        items[0]?.focus();
        return;
      }
      if (event.key === 'End') {
        items[items.length - 1]?.focus();
        return;
      }

      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const currentIndex = active ? items.indexOf(active) : -1;

      if (event.key === 'ArrowDown') {
        const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % items.length;
        items[nextIndex]?.focus();
      } else if (event.key === 'ArrowUp') {
        const prevIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
        items[prevIndex]?.focus();
      }
    },
    [closeMenu],
  );

  return {
    isOpen,
    openMenu,
    closeMenu,
    menuId,
    containerRef,
    triggerRef,
    menuRef,
    handleTriggerClick,
    handleTriggerKeyDown,
    handleMenuKeyDown,
  };
}
