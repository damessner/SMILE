import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMenuA11y } from './useMenuA11y';

function mockVisibleRects(element: HTMLElement, visible: boolean) {
  Object.defineProperty(element, 'getClientRects', {
    configurable: true,
    value: () =>
      visible
        ? ([
            { top: 0, left: 0, right: 100, bottom: 32, width: 100, height: 32 },
          ] as unknown as DOMRectList)
        : ([] as unknown as DOMRectList),
  });
}

function MenuHarness() {
  const {
    isOpen,
    closeMenu,
    menuId,
    containerRef,
    triggerRef,
    menuRef,
    handleTriggerClick,
    handleTriggerKeyDown,
    handleMenuKeyDown,
  } = useMenuA11y();

  return (
    <div>
      <button type="button">Outside before</button>
      <div ref={containerRef}>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={isOpen}
          aria-controls={isOpen ? menuId : undefined}
          onClick={handleTriggerClick}
          onKeyDown={handleTriggerKeyDown}
        >
          Open menu
        </button>
        {isOpen && (
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label="Actions"
            onKeyDown={handleMenuKeyDown}
          >
            <button type="button" role="menuitem" className="sm:hidden" onClick={() => closeMenu()}>
              Mobile only
            </button>
            <button type="button" role="menuitem" onClick={() => closeMenu()}>
              First visible
            </button>
            <button type="button" role="menuitem" disabled onClick={() => closeMenu()}>
              Disabled item
            </button>
            <button type="button" role="menuitem" className="sm:hidden" onClick={() => closeMenu()}>
              Middle mobile only
            </button>
            <button type="button" role="menuitem" onClick={() => closeMenu()}>
              Second visible
            </button>
            <button type="button" role="menuitem" onClick={() => closeMenu()}>
              Last visible
            </button>
          </div>
        )}
      </div>
      <button type="button">Outside after</button>
    </div>
  );
}

function installDesktopVisibilityMock() {
  const original = HTMLElement.prototype.getClientRects;
  Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
    configurable: true,
    value(this: HTMLElement) {
      if (this.classList.contains('sm:hidden')) {
        return [] as unknown as DOMRectList;
      }
      return [
        { top: 0, left: 0, right: 100, bottom: 32, width: 100, height: 32 },
      ] as unknown as DOMRectList;
    },
  });
  return () => {
    Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
      configurable: true,
      value: original,
    });
  };
}

describe('useMenuA11y', () => {
  let restoreRects: (() => void) | null = null;

  afterEach(() => {
    restoreRects?.();
    restoreRects = null;
  });

  it('opens on Enter, Space, or ArrowDown and focuses the first visible non-disabled item', async () => {
    restoreRects = installDesktopVisibilityMock();
    const user = userEvent.setup();
    render(<MenuHarness />);
    const trigger = screen.getByRole('button', { name: 'Open menu' });

    for (const key of ['{Enter}', ' ', '{ArrowDown}']) {
      trigger.focus();
      await user.keyboard(key);

      const menu = screen.getByRole('menu', { name: 'Actions' });
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(trigger).toHaveAttribute('aria-controls', menu.id);
      expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'First visible' }));

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  });

  it('opens on ArrowUp and focuses the last visible non-disabled item', async () => {
    restoreRects = installDesktopVisibilityMock();
    const user = userEvent.setup();
    render(<MenuHarness />);
    const trigger = screen.getByRole('button', { name: 'Open menu' });

    trigger.focus();
    await user.keyboard('{ArrowUp}');

    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Last visible' }));
  });

  it('cycles with ArrowDown, ArrowUp, Home, and End across visible items with wrap-around', async () => {
    restoreRects = installDesktopVisibilityMock();
    const user = userEvent.setup();
    render(<MenuHarness />);
    const trigger = screen.getByRole('button', { name: 'Open menu' });

    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const first = screen.getByRole('menuitem', { name: 'First visible' });
    const second = screen.getByRole('menuitem', { name: 'Second visible' });
    const last = screen.getByRole('menuitem', { name: 'Last visible' });
    // Explicitly confirm non-rect items are skipped even when overridden per-element.
    mockVisibleRects(screen.getByRole('menuitem', { name: 'Mobile only' }), false);

    expect(document.activeElement).toBe(first);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(second);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(last);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(first);

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(last);

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(first);

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(last);
  });

  it('closes on Tab without trapping focus and closes on outside pointerdown', async () => {
    restoreRects = installDesktopVisibilityMock();
    const user = userEvent.setup();
    render(<MenuHarness />);
    const trigger = screen.getByRole('button', { name: 'Open menu' });
    const outsideBefore = screen.getByRole('button', { name: 'Outside before' });

    trigger.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menu')).toBeInTheDocument();

    await user.tab();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    trigger.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.pointerDown(outsideBefore);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
