import { StrictMode, useRef, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Dialog, Drawer, hasOpenDialog } from './index';
import { useDialogA11y } from './useDialogA11y';
import { ToastProvider, useToast } from '../Toast';
import { ConfirmProvider, useConfirm } from '../ConfirmDialog';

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

  it('mounts printIsolated dialogs via portal under document.body with data-print-modal-root="true" while preserving a11y', async () => {
    const user = userEvent.setup();

    function PortalHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open print dialog
          </button>
          {open && (
            <Dialog
              onClose={() => setOpen(false)}
              labelledBy="print-dialog-title"
              printIsolated
            >
              <h2 id="print-dialog-title">Printable Report</h2>
              <button type="button">Print</button>
              <button type="button">Close</button>
            </Dialog>
          )}
        </div>
      );
    }

    const { container } = render(<PortalHarness />);
    expect(document.querySelector('[data-print-modal-root="true"]')).toBeNull();

    const trigger = screen.getByRole('button', { name: 'Open print dialog' });
    await user.click(trigger);

    const portalRoot = document.querySelector('[data-print-modal-root="true"]');
    expect(portalRoot).not.toBeNull();
    expect(portalRoot?.parentElement).toBe(document.body);
    expect(container.contains(portalRoot)).toBe(false);

    const dialog = screen.getByRole('dialog', { name: 'Printable Report' });
    expect(portalRoot?.contains(dialog)).toBe(true);

    const printBtn = screen.getByRole('button', { name: 'Print' });
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    expect(printBtn).toHaveFocus();

    await user.tab();
    expect(closeBtn).toHaveFocus();
    await user.tab();
    expect(printBtn).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[data-print-modal-root="true"]')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('applies default scroll containment and responsive backdrop padding when panelClassName omits max-h- and overflow-', () => {
    render(
      <Dialog
        onClose={vi.fn()}
        labelledBy="scroll-default-title"
        backdropId="scroll-default-backdrop"
        panelId="scroll-default-panel"
        panelClassName="w-full max-w-md bg-surface-1 p-4 sm:p-6"
      >
        <h2 id="scroll-default-title">Scrollable Modal</h2>
        <button type="button">OK</button>
      </Dialog>,
    );

    const backdrop = document.getElementById('scroll-default-backdrop');
    expect(backdrop?.className).toContain('overflow-y-auto');
    expect(backdrop?.className).toContain('p-2 sm:p-4');

    const panel = document.getElementById('scroll-default-panel');
    expect(panel?.className).toContain('max-h-[calc(100dvh-1rem)]');
    expect(panel?.className).toContain('sm:max-h-[calc(100dvh-2rem)]');
    expect(panel?.className).toContain('overflow-y-auto');
  });

  it('skips default panel max-h/overflow when panelClassName already defines max-h- or overflow- (e.g. WebUntisConnectModal)', () => {
    render(
      <Dialog
        onClose={vi.fn()}
        labelledBy="custom-scroll-title"
        backdropId="custom-scroll-backdrop"
        backdropClassName="p-0 backdrop-blur-sm"
        panelId="custom-scroll-panel"
        panelClassName="w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]"
      >
        <h2 id="custom-scroll-title">Custom Scroll Modal</h2>
        <button type="button">Close</button>
      </Dialog>,
    );

    const backdrop = document.getElementById('custom-scroll-backdrop');
    expect(backdrop?.className).toContain('overflow-y-auto');
    expect(backdrop?.className).toContain('p-0');
    expect(backdrop?.className).not.toContain('p-2 sm:p-4');

    const panel = document.getElementById('custom-scroll-panel');
    expect(panel?.className).toContain('max-h-[90vh]');
    expect(panel?.className).toContain('overflow-hidden');
    expect(panel?.className).not.toContain('max-h-[calc(100dvh-1rem)]');
    expect(panel?.className).not.toContain('overflow-y-auto');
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
});

function NestedDialogsHarness() {
  const [parentOpen, setParentOpen] = useState(false);
  const [childOpen, setChildOpen] = useState(false);

  return (
    <div>
      <button type="button" onClick={() => setParentOpen(true)}>
        Open parent
      </button>
      {parentOpen && (
        <Dialog onClose={() => setParentOpen(false)} labelledBy="has-open-parent-title">
          <h2 id="has-open-parent-title">Parent Dialog</h2>
          <button type="button" onClick={() => setChildOpen(true)}>
            Open child
          </button>
        </Dialog>
      )}
      {childOpen && (
        <Dialog onClose={() => setChildOpen(false)} labelledBy="has-open-child-title">
          <h2 id="has-open-child-title">Child Dialog</h2>
          <button type="button" onClick={() => setChildOpen(false)}>
            Close child
          </button>
        </Dialog>
      )}
    </div>
  );
}

describe('dialogStack portal, inertness, and toast exemption', () => {
  it('portals Dialog to document.body, sets inert and aria-hidden="true" on #root, and restores exact prior attributes on close', async () => {
    const user = userEvent.setup();
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    const siblingEl = document.createElement('aside');
    siblingEl.setAttribute('aria-hidden', 'false');
    document.body.appendChild(siblingEl);

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open portal dialog
          </button>
          {open && (
            <Dialog onClose={() => setOpen(false)} labelledBy="portal-title">
              <h2 id="portal-title">Portal Dialog</h2>
              <button type="button">Inside action</button>
            </Dialog>
          )}
        </div>
      );
    }

    try {
      render(<Harness />, { container: rootEl });
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
      expect(siblingEl).toHaveAttribute('aria-hidden', 'false');

      await user.click(screen.getByRole('button', { name: 'Open portal dialog' }));

      const dialog = screen.getByRole('dialog', { name: 'Portal Dialog' });
      expect(rootEl.contains(dialog)).toBe(false);
      expect(dialog.parentElement?.parentElement).toBe(document.body);
      expect(rootEl).toHaveAttribute('inert');
      expect(rootEl).toHaveAttribute('aria-hidden', 'true');
      expect(siblingEl).toHaveAttribute('inert');
      expect(siblingEl).toHaveAttribute('aria-hidden', 'true');

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
      expect(siblingEl).not.toHaveAttribute('inert');
      expect(siblingEl).toHaveAttribute('aria-hidden', 'false');
    } finally {
      rootEl.remove();
      siblingEl.remove();
    }
  });

  it('stacks ConfirmDialog over Dialog, inerts the parent modal, routes Escape only to top dialog, and restores parent interactivity', async () => {
    const user = userEvent.setup();
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    function StackedHarness() {
      const [parentOpen, setParentOpen] = useState(false);
      const confirm = useConfirm();
      return (
        <div>
          <button type="button" onClick={() => setParentOpen(true)}>
            Open parent
          </button>
          {parentOpen && (
            <Dialog onClose={() => setParentOpen(false)} labelledBy="parent-title">
              <h2 id="parent-title">Parent Modal</h2>
              <button
                type="button"
                onClick={() => {
                  void confirm({
                    title: 'Really delete?',
                    confirmLabel: 'Delete',
                    tone: 'danger',
                  });
                }}
              >
                Delete item
              </button>
            </Dialog>
          )}
        </div>
      );
    }

    try {
      render(
        <ConfirmProvider>
          <StackedHarness />
        </ConfirmProvider>,
        { container: rootEl },
      );

      await user.click(screen.getByRole('button', { name: 'Open parent' }));
      const parentDialog = screen.getByRole('dialog', { name: 'Parent Modal' });
      const parentPortal = parentDialog.parentElement!;
      expect(rootEl).toHaveAttribute('inert');
      expect(parentPortal).not.toHaveAttribute('inert');

      const deleteBtn = screen.getByRole('button', { name: 'Delete item' });
      await user.click(deleteBtn);

      const confirmDialog = screen.getByRole('alertdialog', { name: 'Really delete?' });
      expect(confirmDialog.parentElement).not.toHaveAttribute('inert');
      expect(parentPortal).toHaveAttribute('inert');
      expect(parentPortal).toHaveAttribute('aria-hidden', 'true');
      expect(rootEl).toHaveAttribute('inert');

      // First Escape closes only ConfirmDialog; parent modal becomes interactive again while #root stays inert
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Parent Modal' })).toBeInTheDocument();
      expect(parentPortal).not.toHaveAttribute('inert');
      expect(parentPortal).not.toHaveAttribute('aria-hidden');
      expect(rootEl).toHaveAttribute('inert');
      expect(rootEl).toHaveAttribute('aria-hidden', 'true');
      expect(deleteBtn).toHaveFocus();

      // Second Escape closes parent modal and restores #root
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
    } finally {
      rootEl.remove();
    }
  });

  it('keeps ToastViewport exempt from inert and closes top-most dialog on Escape while focus is on a toast', async () => {
    const user = userEvent.setup();
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    function ToastDialogHarness() {
      const [open, setOpen] = useState(true);
      const toast = useToast();
      return (
        <div>
          {open && (
            <Dialog onClose={() => setOpen(false)} labelledBy="toast-dialog-title">
              <h2 id="toast-dialog-title">Modal With Toast</h2>
              <button type="button" onClick={() => toast.error('Netzwerkfehler')}>
                Trigger toast
              </button>
            </Dialog>
          )}
        </div>
      );
    }

    try {
      render(
        <ToastProvider>
          <ToastDialogHarness />
        </ToastProvider>,
        { container: rootEl },
      );

      await user.click(screen.getByRole('button', { name: 'Trigger toast' }));

      const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
      expect(toastViewport).toHaveAttribute('data-dialog-inert-exempt', 'true');
      expect(toastViewport).not.toHaveAttribute('inert');
      expect(toastViewport).not.toHaveAttribute('aria-hidden');
      expect(rootEl).toHaveAttribute('inert');

      // Focus the toast dismiss button and press Escape -> top-most dialog closes
      const dismissToastBtn = screen.getByRole('button', { name: 'Meldung schließen' });
      dismissToastBtn.focus();
      expect(dismissToastBtn).toHaveFocus();

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
    } finally {
      rootEl.remove();
    }
  });

  it('ignores Escape when defaultPrevented or isComposing is true and cleans up cleanly under React StrictMode', () => {
    const onClose = vi.fn();
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    try {
      const { unmount } = render(
        <StrictMode>
          <Dialog onClose={onClose} labelledBy="strict-title">
            <h2 id="strict-title">Strict Dialog</h2>
            <input aria-label="Eingabe" />
          </Dialog>
        </StrictMode>,
        { container: rootEl },
      );

      expect(rootEl).toHaveAttribute('inert');
      expect(rootEl).toHaveAttribute('aria-hidden', 'true');

      const input = screen.getByLabelText('Eingabe');
      fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
      expect(onClose).not.toHaveBeenCalled();

      const preventedEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      preventedEvent.preventDefault();
      document.dispatchEvent(preventedEvent);
      expect(onClose).not.toHaveBeenCalled();

      unmount();
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
    } finally {
      rootEl.remove();
    }
  });

  it('tracks hasOpenDialog across single and nested dialog mount and unmount cycles', async () => {
    const user = userEvent.setup();

    expect(hasOpenDialog()).toBe(false);
    const { unmount } = render(<NestedDialogsHarness />);
    expect(hasOpenDialog()).toBe(false);

    // Mount single dialog -> true
    await user.click(screen.getByRole('button', { name: 'Open parent' }));
    expect(screen.getByRole('dialog', { name: 'Parent Dialog' })).toBeInTheDocument();
    expect(hasOpenDialog()).toBe(true);

    // Mount nested dialog -> still true
    await user.click(screen.getByRole('button', { name: 'Open child' }));
    expect(screen.getByRole('dialog', { name: 'Child Dialog' })).toBeInTheDocument();
    expect(hasOpenDialog()).toBe(true);

    // Close nested dialog -> still true while parent remains open
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Child Dialog' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Parent Dialog' })).toBeInTheDocument();
    expect(hasOpenDialog()).toBe(true);

    // Close parent dialog -> false
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(hasOpenDialog()).toBe(false);

    // Re-open and unmount host directly -> cleanup sets hasOpenDialog back to false
    await user.click(screen.getByRole('button', { name: 'Open parent' }));
    expect(hasOpenDialog()).toBe(true);
    unmount();
    expect(hasOpenDialog()).toBe(false);
  });

  it('logs a development warning when an unportaled dialog mounts inside #root', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    function UnportaledDialog() {
      const { dialogRef, handleKeyDown } = useDialogA11y({
        onClose: vi.fn(),
        labelledBy: 'unportaled-title',
      });
      return (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="unportaled-title"
          tabIndex={-1}
          onKeyDown={handleKeyDown}
        >
          <h2 id="unportaled-title">Unportaled Dialog</h2>
          <button type="button">OK</button>
        </div>
      );
    }

    try {
      const { unmount } = render(<UnportaledDialog />, { container: rootEl });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toContain('#root');
      expect(warnSpy.mock.calls[0]?.[0]).toContain('document.body');
      unmount();
    } finally {
      warnSpy.mockRestore();
      rootEl.remove();
    }
  });
});

describe('Drawer', () => {
  it('portals to document.body, inerts #root without warning, announces status updates via LiveRegion without moving focus, and restores focus on close', async () => {
    const user = userEvent.setup();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    function DrawerHarness() {
      const [open, setOpen] = useState(false);
      const [status, setStatus] = useState('');
      const [alert, setAlert] = useState('');
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open drawer
          </button>
          <Drawer
            open={open}
            onClose={() => setOpen(false)}
            labelledBy="test-drawer-title"
            statusAnnouncement={status}
            alertAnnouncement={alert}
          >
            <h2 id="test-drawer-title">Test Drawer</h2>
            <button type="button" onClick={() => setStatus('Warteschlange wird gesendet…')}>
              Send queue
            </button>
            <button type="button" onClick={() => setAlert('Senden fehlgeschlagen.')}>
              Trigger error
            </button>
          </Drawer>
        </div>
      );
    }

    try {
      render(<DrawerHarness />, { container: rootEl });
      const trigger = screen.getByRole('button', { name: 'Open drawer' });
      await user.click(trigger);

      expect(warnSpy).not.toHaveBeenCalled();

      const dialog = screen.getByRole('dialog', { name: 'Test Drawer' });
      expect(dialog.tagName).toBe('ASIDE');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(rootEl.contains(dialog)).toBe(false);
      expect(dialog.parentElement?.parentElement).toBe(document.body);
      expect(rootEl).toHaveAttribute('inert');
      expect(rootEl).toHaveAttribute('aria-hidden', 'true');

      // Persistent visually hidden LiveRegions are silent on initial mount
      const statusRegion = screen.getByRole('status');
      expect(statusRegion).toHaveClass('sr-only');
      expect(statusRegion).toBeEmptyDOMElement();

      const alertRegion = screen.getByRole('alert');
      expect(alertRegion).toHaveClass('sr-only');
      expect(alertRegion).toBeEmptyDOMElement();

      // Status update announces without moving keyboard focus
      const sendBtn = screen.getByRole('button', { name: 'Send queue' });
      await user.click(sendBtn);
      expect(statusRegion).toHaveTextContent('Warteschlange wird gesendet…');
      expect(sendBtn).toHaveFocus();

      // Alert update announces without moving keyboard focus
      const errorBtn = screen.getByRole('button', { name: 'Trigger error' });
      await user.click(errorBtn);
      expect(alertRegion).toHaveTextContent('Senden fehlgeschlagen.');
      expect(errorBtn).toHaveFocus();

      // Escape closes drawer, restores #root and trigger focus
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
      expect(trigger).toHaveFocus();
    } finally {
      warnSpy.mockRestore();
      rootEl.remove();
    }
  });
});
