import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './Toast';
import { Dialog } from './ui/Dialog';

function ToastHarness({ onRetry, onUndo }: { onRetry?: () => void; onUndo?: () => void }) {
  const toast = useToast();
  return (
    <div>
      <button type="button" onClick={() => toast.error('Speichern fehlgeschlagen.')}>
        Trigger Error
      </button>
      <button
        type="button"
        onClick={() =>
          toast.error('Bewertung für Lukas Berger konnte nicht gesendet werden', {
            action: {
              label: 'Erneut versuchen',
              icon: 'retry',
              onClick: onRetry ?? vi.fn(),
            },
          })
        }
      >
        Trigger Error Retry
      </button>
      <button type="button" onClick={() => toast.success('Gespeichert.')}>
        Trigger Success
      </button>
      <button
        type="button"
        onClick={() =>
          toast.success('Karte mit Aktion.', {
            action: { label: 'Rückgängig', onClick: onUndo ?? vi.fn() },
          })
        }
      >
        Trigger Success Action
      </button>
      <button type="button" onClick={() => toast.info('Hinweis.')}>
        Trigger Info
      </button>
      <button
        type="button"
        onClick={() =>
          toast.withAction(
            'Karte vergeben.',
            { label: 'Rückgängig', onClick: onUndo ?? vi.fn() },
            'success',
          )
        }
      >
        Trigger Action
      </button>
      <button
        type="button"
        onClick={() => toast.info(`Info ${Math.random().toString(36).slice(2, 6)}`)}
      >
        Trigger Unique Info
      </button>
    </div>
  );
}

function ToastWithDialogHarness() {
  const toast = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <div>
      <button type="button" onClick={() => toast.error('Persistenter Fehler.')}>
        Show Persistent Error
      </button>
      <button type="button" onClick={() => setDialogOpen(true)}>
        Open Modal
      </button>
      {dialogOpen && (
        <Dialog onClose={() => setDialogOpen(false)} labelledBy="toast-dialog-title">
          <h2 id="toast-dialog-title">Modal Dialog</h2>
          <button type="button">Dialog Action</button>
        </Dialog>
      )}
    </div>
  );
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pre-mounts persistent sr-only role="status" and role="alert" announcers on initial render', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const statusAnnouncer = screen.getByRole('status');
    const alertAnnouncer = screen.getByRole('alert');

    expect(statusAnnouncer).toHaveClass('sr-only');
    expect(statusAnnouncer).toHaveAttribute('aria-atomic', 'true');
    expect(statusAnnouncer).toBeEmptyDOMElement();

    expect(alertAnnouncer).toHaveClass('sr-only');
    expect(alertAnnouncer).toHaveAttribute('aria-atomic', 'true');
    expect(alertAnnouncer).toBeEmptyDOMElement();
  });

  it('keeps error toasts persistent past 15 seconds, announces only via role="alert", and omits live roles on ToastRow', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    const statusAnnouncer = screen.getByRole('status');
    const alertAnnouncer = screen.getByRole('alert');

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error' }));

    expect(alertAnnouncer).toHaveTextContent('Speichern fehlgeschlagen.');
    expect(statusAnnouncer).toBeEmptyDOMElement();

    const visibleMessage = within(viewport).getByText('Speichern fehlgeschlagen.');
    const toastRow = visibleMessage.parentElement!;
    expect(toastRow).not.toHaveAttribute('role');
    expect(toastRow).not.toHaveAttribute('aria-live');

    // No countdown number should be displayed for persistent error toasts.
    expect(toastRow.querySelector('.tabular-nums')).toBeNull();

    // Advance well past 15 seconds; error toast must remain visible.
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(within(viewport).getByText('Speichern fehlgeschlagen.')).toBeInTheDocument();

    // Dismiss button has 44px touch target classes and removes the toast on click.
    const closeBtn = screen.getByRole('button', { name: 'Meldung schließen' });
    expect(closeBtn.className).toContain('min-h-[44px]');
    expect(closeBtn.className).toContain('min-w-[44px]');

    fireEvent.click(closeBtn);
    expect(within(viewport).queryByText('Speichern fehlgeschlagen.')).not.toBeInTheDocument();
  });

  it('keeps action toasts from withAction and success({ action }) persistent past 15 seconds until acted on, closed, or displaced by MAX_VISIBLE', () => {
    const onUndo = vi.fn();
    render(
      <ToastProvider>
        <ToastHarness onUndo={onUndo} />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    const statusAnnouncer = screen.getByRole('status');
    const alertAnnouncer = screen.getByRole('alert');

    // 1. withAction toast persists past 15 seconds with no countdown.
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Action' }));
    expect(statusAnnouncer).toHaveTextContent('Karte vergeben.');
    expect(alertAnnouncer).toBeEmptyDOMElement();

    const undoBtn = within(viewport).getByRole('button', { name: 'Rückgängig' });
    expect(undoBtn.className).toContain('min-h-[44px]');
    expect(undoBtn.className).toContain('min-w-[44px]');
    expect(viewport.querySelector('.tabular-nums')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(within(viewport).getByText('Karte vergeben.')).toBeInTheDocument();

    // Clicking action invokes callback and dismisses.
    fireEvent.click(undoBtn);
    expect(onUndo).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(0);
    });

    // 2. success(..., { action }) toast also persists past 15 seconds until displaced by 3 newer toasts.
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Success Action' }));
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(within(viewport).getByText('Karte mit Aktion.')).toBeInTheDocument();

    // Pushing 3 newer toasts displaces the oldest toast (MAX_VISIBLE = 3).
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Unique Info' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Unique Info' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Unique Info' }));
    expect(within(viewport).queryByText('Karte mit Aktion.')).not.toBeInTheDocument();
  });

  it('auto-dismisses non-action success and info toasts after 4 seconds, pauses on hover/focus, and marks countdown aria-hidden', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Success' }));
    expect(within(viewport).getByText('Gespeichert.')).toBeInTheDocument();

    const countdown = viewport.querySelector('.tabular-nums');
    expect(countdown).not.toBeNull();
    expect(countdown).toHaveAttribute('aria-hidden', 'true');

    const toastRow = within(viewport).getByText('Gespeichert.').parentElement!;
    const closeBtn = within(toastRow).getByRole('button', { name: 'Meldung schließen' });

    // Hover pauses the 4-second timer.
    fireEvent.mouseEnter(toastRow);
    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    expect(within(viewport).getByText('Gespeichert.')).toBeInTheDocument();

    // Focus also pauses the timer after mouse leaves.
    fireEvent.mouseLeave(toastRow);
    fireEvent.focus(closeBtn);
    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    expect(within(viewport).getByText('Gespeichert.')).toBeInTheDocument();

    // Blur resumes countdown and dismisses after 4 seconds.
    fireEvent.blur(closeBtn);
    act(() => {
      vi.advanceTimersByTime(3_750);
    });
    expect(within(viewport).getByText('Gespeichert.')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(within(viewport).queryByText('Gespeichert.')).not.toBeInTheDocument();

    // Non-action info toast also auto-dismisses after 4 seconds.
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Info' }));
    expect(within(viewport).getByText('Hinweis.')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4_250);
    });
    expect(within(viewport).queryByText('Hinweis.')).not.toBeInTheDocument();
  });

  it('clears and re-populates the announcer on duplicate consecutive messages across animation frames', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const statusAnnouncer = screen.getByRole('status');

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Success' }));
    expect(statusAnnouncer).toHaveTextContent('Gespeichert.');

    // Trigger the identical message again: clears first, then re-populates on next frame.
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Success' }));
    expect(statusAnnouncer).toBeEmptyDOMElement();

    act(() => {
      vi.advanceTimersByTime(32);
    });
    expect(statusAnnouncer).toHaveTextContent('Gespeichert.');
  });

  it('positions ToastViewport above MobileBottomNav + safe-area on <md and bottom-4 on md+', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    expect(viewport).toHaveClass('bottom-[calc(5rem+env(safe-area-inset-bottom,0px))]');
    expect(viewport).toHaveClass('md:bottom-4');
    expect(viewport).not.toHaveClass('bottom-4');
    expect(viewport.parentElement).toBe(document.body);
    expect(viewport).toHaveAttribute('data-dialog-inert-exempt', 'true');
  });

  it('renders an inline Erneut versuchen button on error toasts, stays visible, and invokes onClick', () => {
    const onRetry = vi.fn();
    render(
      <ToastProvider>
        <ToastHarness onRetry={onRetry} />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error Retry' }));

    const retryBtn = within(viewport).getByRole('button', { name: 'Erneut versuchen' });
    expect(retryBtn).toBeInTheDocument();
    expect(
      within(viewport).getByText('Bewertung für Lukas Berger konnte nicht gesendet werden'),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Bewertung für Lukas Berger konnte nicht gesendet werden',
    );

    // Error toasts stay visible past 10 seconds until retried or dismissed.
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(within(viewport).getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();

    // Clicking the retry action invokes the callback.
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('moves focus to the next remaining toast primary button, then restores prior external focus on keyboard dismiss', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    const triggerErrorBtn = screen.getByRole('button', { name: 'Trigger Error' });
    const triggerActionBtn = screen.getByRole('button', { name: 'Trigger Action' });

    await user.click(triggerErrorBtn);
    await user.click(triggerActionBtn);
    expect(document.activeElement).toBe(triggerActionBtn);

    // Focus and dismiss the first toast via keyboard -> focus moves to the remaining toast's primary action button ("Rückgängig").
    const closeButtons = within(viewport).getAllByRole('button', { name: 'Meldung schließen' });
    closeButtons[0]!.focus();
    expect(document.activeElement).toBe(closeButtons[0]);
    await user.keyboard('{Enter}');

    const undoBtn = within(viewport).getByRole('button', { name: 'Rückgängig' });
    expect(document.activeElement).toBe(undoBtn);

    // Activate the last toast's action via keyboard -> restores focus to the last focused external button.
    await user.keyboard('{Enter}');
    expect(within(viewport).queryByRole('button', { name: 'Rückgängig' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(triggerActionBtn);
  });

  it('falls back to an open dialog instead of an inert external element when dismissing a focused toast', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <div data-testid="background-root">
          <ToastHarness />
        </div>
        <div role="dialog" aria-modal="true" tabIndex={-1} aria-label="Offener Dialog">
          <button type="button">Dialog Aktion</button>
        </div>
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    const triggerErrorBtn = screen.getByRole('button', { name: 'Trigger Error' });

    // Focus external button, trigger toast, then mark the background inert as dialogStack.ts does.
    await user.click(triggerErrorBtn);
    const backgroundRoot = screen.getByTestId('background-root');
    backgroundRoot.setAttribute('inert', '');

    const closeBtn = within(viewport).getByRole('button', { name: 'Meldung schließen' });
    closeBtn.focus();
    await user.keyboard('{Enter}');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Dialog Aktion' }));
    expect(document.activeElement).not.toBe(triggerErrorBtn);
  });

  it('never steals focus when an unfocused toast auto-dismisses', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    const triggerSuccessBtn = screen.getByRole('button', { name: 'Trigger Success' });
    const triggerInfoBtn = screen.getByRole('button', { name: 'Trigger Info' });

    fireEvent.click(triggerSuccessBtn);
    expect(within(viewport).getByText('Gespeichert.')).toBeInTheDocument();

    triggerInfoBtn.focus();
    expect(document.activeElement).toBe(triggerInfoBtn);

    act(() => {
      vi.advanceTimersByTime(4_250);
    });

    expect(within(viewport).queryByText('Gespeichert.')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(triggerInfoBtn);
  });
});

describe('Toast --toast-viewport-offset and Escape dismissal', () => {
  let resizeCallbacks: Array<() => void> = [];
  let observeSpy: ReturnType<typeof vi.fn>;
  let disconnectSpy: ReturnType<typeof vi.fn>;
  const OriginalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    resizeCallbacks = [];
    observeSpy = vi.fn();
    disconnectSpy = vi.fn();
    class MockResizeObserver {
      private cb: () => void;
      constructor(cb: ResizeObserverCallback) {
        this.cb = () => cb([], this as unknown as ResizeObserver);
        resizeCallbacks.push(this.cb);
      }
      observe(target: Element) {
        observeSpy(target);
      }
      unobserve() {}
      disconnect() {
        disconnectSpy();
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    document.documentElement.style.removeProperty('--toast-viewport-offset');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('ResizeObserver', OriginalResizeObserver);
    document.documentElement.style.removeProperty('--toast-viewport-offset');
  });

  it('publishes --toast-viewport-offset while toasts are visible, updates on resize, and resets to 0px when cleared', () => {
    let mockedHeight = 68;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          height: mockedHeight,
          width: 480,
          top: 0,
          left: 0,
          bottom: mockedHeight,
          right: 480,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    expect(document.documentElement.style.getPropertyValue('--toast-viewport-offset')).toBe('0px');

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error' }));
    expect(observeSpy).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue('--toast-viewport-offset')).toBe('84px');

    mockedHeight = 132;
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    expect(document.documentElement.style.getPropertyValue('--toast-viewport-offset')).toBe(
      '148px',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue('--toast-viewport-offset')).toBe('0px');
  });

  it('dismisses the newest persistent toast on Escape without changing document.activeElement', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    const triggerError = screen.getByRole('button', { name: 'Trigger Error' });
    const triggerAction = screen.getByRole('button', { name: 'Trigger Action' });

    fireEvent.click(triggerError);
    fireEvent.click(triggerAction);
    expect(within(viewport).getByText('Speichern fehlgeschlagen.')).toBeInTheDocument();
    expect(within(viewport).getByText('Karte vergeben.')).toBeInTheDocument();

    triggerError.focus();
    expect(document.activeElement).toBe(triggerError);

    // First Escape dismisses the newest toast ("Karte vergeben.") without moving focus.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(viewport).queryByText('Karte vergeben.')).not.toBeInTheDocument();
    expect(within(viewport).getByText('Speichern fehlgeschlagen.')).toBeInTheDocument();
    expect(document.activeElement).toBe(triggerError);

    // Second Escape dismisses the remaining persistent error toast without moving focus.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(viewport).queryByText('Speichern fehlgeschlagen.')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(triggerError);
  });

  it('yields Escape to an open Dialog so the modal closes without dismissing the toast on the same keypress', () => {
    render(
      <ToastProvider>
        <ToastWithDialogHarness />
      </ToastProvider>,
    );

    const viewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    fireEvent.click(screen.getByRole('button', { name: 'Show Persistent Error' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Modal' }));

    expect(screen.getByRole('dialog', { name: 'Modal Dialog' })).toBeInTheDocument();
    expect(within(viewport).getByText('Persistenter Fehler.')).toBeInTheDocument();

    // First Escape closes only the Dialog; toast stays visible.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(viewport).getByText('Persistenter Fehler.')).toBeInTheDocument();

    // Second Escape now dismisses the toast.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(viewport).queryByText('Persistenter Fehler.')).not.toBeInTheDocument();
  });
});
