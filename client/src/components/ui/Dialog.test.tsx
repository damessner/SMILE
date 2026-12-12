import { StrictMode, useRef, useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';
import { hasOpenDialog, useDialogA11y } from './useDialogA11y';

describe('Dialog', () => {
  it('exposes dialog semantics, traps Tab/Shift+Tab, closes on Escape, and restores focus', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open dialog
          </button>
          {open && (
            <Dialog onClose={() => setOpen(false)} labelledBy="test-dialog-title">
              <h2 id="test-dialog-title">Dialog Title</h2>
              <button type="button">First action</button>
              <button type="button">Last action</button>
            </Dialog>
          )}
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open dialog' });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Dialog Title' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'test-dialog-title');

    const first = screen.getByRole('button', { name: 'First action' });
    const last = screen.getByRole('button', { name: 'Last action' });
    expect(first).toHaveFocus();

    await user.tab();
    expect(last).toHaveFocus();

    // Wraps from last back to first
    await user.tab();
    expect(first).toHaveFocus();

    // Wraps backwards from first to last
    await user.tab({ shift: true });
    expect(last).toHaveFocus();

    // Escape closes and restores focus to trigger
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('supports alertdialog role, describedBy, backdropClassName, backdropId, panelId, and initialFocusRef', () => {
    function Harness() {
      const targetRef = useRef<HTMLButtonElement>(null);
      return (
        <Dialog
          onClose={vi.fn()}
          role="alertdialog"
          labelledBy="alert-title"
          describedBy="alert-desc"
          backdropId="custom-backdrop"
          backdropClassName="z-[110] backdrop-blur-sm"
          panelId="custom-panel"
          panelClassName="max-w-md"
          initialFocusRef={targetRef}
        >
          <h2 id="alert-title">Delete item</h2>
          <p id="alert-desc">This cannot be undone.</p>
          <button type="button">Confirm</button>
          <button ref={targetRef} type="button">
            Cancel
          </button>
        </Dialog>
      );
    }

    render(<Harness />);

    const dialog = screen.getByRole('alertdialog', { name: 'Delete item' });
    expect(dialog).toHaveAttribute('id', 'custom-panel');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-describedby', 'alert-desc');

    const backdrop = document.getElementById('custom-backdrop');
    expect(backdrop).not.toBeNull();
    expect(backdrop?.className).toContain('z-[110]');
    expect(backdrop?.className).toContain('backdrop-blur-sm');
    expect(backdrop?.className).not.toContain('z-50');

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });
});

describe('useDialogA11y', () => {
  it('supports open lifecycle transitions (false -> true -> false) with focus capture and restoration', async () => {
    const user = userEvent.setup();

    function OpenLifecycleHarness() {
      const [open, setOpen] = useState(false);
      const { dialogRef, handleKeyDown } = useDialogA11y({
        onClose: () => setOpen(false),
        labelledBy: 'lifecycle-title',
        open,
      });

      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Launch overlay
          </button>
          {open && (
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="lifecycle-title"
              tabIndex={-1}
              onKeyDown={handleKeyDown}
            >
              <h2 id="lifecycle-title">Lifecycle Overlay</h2>
              <button type="button" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          )}
        </div>
      );
    }

    render(<OpenLifecycleHarness />);
    const launcher = screen.getByRole('button', { name: 'Launch overlay' });
    launcher.focus();
    expect(launcher).toHaveFocus();

    // Opening moves focus inside the dialog
    await user.click(launcher);
    expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();

    // Closing via Escape restores focus to launcher
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(launcher).toHaveFocus();
  });

  it('recovers focus to the dialog container when a focused child unmounts or becomes disabled', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    function FocusLossHarness() {
      const [showStepBtn, setShowStepBtn] = useState(true);
      const [disableSave, setDisableSave] = useState(false);
      const { dialogRef, handleKeyDown } = useDialogA11y({
        onClose,
        labelledBy: 'recovery-title',
      });

      return (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="recovery-title"
          tabIndex={-1}
          onKeyDown={handleKeyDown}
        >
          <h2 id="recovery-title">Recovery Dialog</h2>
          {showStepBtn && (
            <button type="button" onClick={() => setShowStepBtn(false)}>
              Unmount me
            </button>
          )}
          <button type="button" disabled={disableSave} onClick={() => setDisableSave(true)}>
            Disable me
          </button>
          <button type="button">Keep alive</button>
        </div>
      );
    }

    render(<FocusLossHarness />);
    const dialog = screen.getByRole('dialog', { name: 'Recovery Dialog' });

    // 1. Focused child unmounts -> focus recovers to dialog container
    const unmountBtn = screen.getByRole('button', { name: 'Unmount me' });
    await user.click(unmountBtn);
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });

    // 2. Focused child becomes disabled -> focus recovers to dialog container
    const disableBtn = screen.getByRole('button', { name: 'Disable me' });
    await user.click(disableBtn);
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });

    // Escape still works after focus recovery
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('tracks open dialogs in the shared registry across open transitions and nested dialogs', async () => {
    const user = userEvent.setup();

    function NestedDialogHarness() {
      const [outerOpen, setOuterOpen] = useState(false);
      const [innerOpen, setInnerOpen] = useState(false);

      return (
        <div>
          <button type="button" onClick={() => setOuterOpen(true)}>
            Open outer
          </button>
          {outerOpen && (
            <Dialog
              onClose={() => {
                setInnerOpen(false);
                setOuterOpen(false);
              }}
              labelledBy="outer-dialog-title"
            >
              <h2 id="outer-dialog-title">Outer Dialog</h2>
              <button type="button" onClick={() => setInnerOpen(true)}>
                Open inner
              </button>
              <button type="button" onClick={() => setOuterOpen(false)}>
                Close outer
              </button>
              {innerOpen && (
                <Dialog onClose={() => setInnerOpen(false)} labelledBy="inner-dialog-title">
                  <h2 id="inner-dialog-title">Inner Dialog</h2>
                  <button type="button" onClick={() => setInnerOpen(false)}>
                    Close inner
                  </button>
                </Dialog>
              )}
            </Dialog>
          )}
        </div>
      );
    }

    expect(hasOpenDialog()).toBe(false);
    render(<NestedDialogHarness />);
    expect(hasOpenDialog()).toBe(false);

    // Opening outer dialog registers it
    await user.click(screen.getByRole('button', { name: 'Open outer' }));
    expect(hasOpenDialog()).toBe(true);

    // Opening nested inner dialog keeps hasOpenDialog() true
    await user.click(screen.getByRole('button', { name: 'Open inner' }));
    expect(hasOpenDialog()).toBe(true);

    // Closing inner dialog keeps hasOpenDialog() true while outer remains open
    await user.click(screen.getByRole('button', { name: 'Close inner' }));
    expect(hasOpenDialog()).toBe(true);

    // Closing outer dialog removes the last token
    await user.click(screen.getByRole('button', { name: 'Close outer' }));
    expect(hasOpenDialog()).toBe(false);
  });

  it('cleans up registry tokens safely under React StrictMode and open prop toggles', async () => {
    const user = userEvent.setup();

    function StrictToggleHarness() {
      const [open, setOpen] = useState(false);
      const { dialogRef, handleKeyDown } = useDialogA11y({
        onClose: () => setOpen(false),
        labelledBy: 'strict-dialog-title',
        open,
      });

      return (
        <div>
          <button type="button" onClick={() => setOpen((prev) => !prev)}>
            Toggle strict dialog
          </button>
          {open && (
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="strict-dialog-title"
              tabIndex={-1}
              onKeyDown={handleKeyDown}
            >
              <h2 id="strict-dialog-title">Strict Dialog</h2>
            </div>
          )}
        </div>
      );
    }

    expect(hasOpenDialog()).toBe(false);
    const { unmount } = render(
      <StrictMode>
        <StrictToggleHarness />
      </StrictMode>,
    );
    expect(hasOpenDialog()).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Toggle strict dialog' }));
    expect(hasOpenDialog()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Toggle strict dialog' }));
    expect(hasOpenDialog()).toBe(false);

    // Re-open and unmount directly without toggling open to false first
    await user.click(screen.getByRole('button', { name: 'Toggle strict dialog' }));
    expect(hasOpenDialog()).toBe(true);

    unmount();
    expect(hasOpenDialog()).toBe(false);
  });
});
