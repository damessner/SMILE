import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './Toast';

function ToastHarness({ onRetry }: { onRetry?: () => void }) {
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
      <button type="button" onClick={() => toast.info('Hinweis.')}>
        Trigger Info
      </button>
      <button
        type="button"
        onClick={() =>
          toast.withAction('Karte vergeben.', { label: 'Rückgängig', onClick: vi.fn() }, 'success')
        }
      >
        Trigger Action
      </button>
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

  it('keeps error toasts persistent past 10 seconds with no countdown until dismissed', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error' }));
    const toastEl = screen.getByRole('status');
    expect(toastEl).toHaveTextContent('Speichern fehlgeschlagen.');
    expect(toastEl).toHaveAttribute('aria-live', 'assertive');

    // No countdown number should be displayed for persistent error toasts.
    expect(toastEl.querySelector('.tabular-nums')).toBeNull();

    // Advance well past 10 seconds; error toast must remain visible.
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(screen.getByText('Speichern fehlgeschlagen.')).toBeInTheDocument();

    // Dismiss button has 44px touch target classes and removes the toast on click.
    const closeBtn = screen.getByRole('button', { name: 'Meldung schließen' });
    expect(closeBtn.className).toContain('min-h-[44px]');
    expect(closeBtn.className).toContain('min-w-[44px]');

    fireEvent.click(closeBtn);
    expect(screen.queryByText('Speichern fehlgeschlagen.')).not.toBeInTheDocument();
  });

  it('auto-dismisses success and info toasts after 4 seconds and action toasts after 8 seconds', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Success' }));
    expect(screen.getByText('Gespeichert.')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3750);
    });
    expect(screen.getByText('Gespeichert.')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByText('Gespeichert.')).not.toBeInTheDocument();

    // Action toast lasts 8 seconds and has 44px touch target classes.
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Action' }));
    const undoBtn = screen.getByRole('button', { name: 'Rückgängig' });
    expect(undoBtn.className).toContain('min-h-[44px]');
    expect(undoBtn.className).toContain('min-w-[44px]');

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('Karte vergeben.')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3500);
    });
    expect(screen.queryByText('Karte vergeben.')).not.toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error Retry' }));

    const retryBtn = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(retryBtn).toBeInTheDocument();
    expect(screen.getByText('Bewertung für Lukas Berger konnte nicht gesendet werden')).toBeInTheDocument();

    // Error toasts stay visible past 4 seconds until retried or dismissed.
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();

    // Clicking the retry action invokes the callback.
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('pauses the 8-second auto-dismiss timer on hover and focus for action toasts', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Action' }));
    const toastStatus = screen.getByRole('status');
    const undoBtn = screen.getByRole('button', { name: 'Rückgängig' });

    // Hover pauses the timer even past 8 seconds.
    fireEvent.mouseEnter(toastStatus);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('button', { name: 'Rückgängig' })).toBeInTheDocument();

    // Focus also pauses the timer after mouse leaves.
    fireEvent.mouseLeave(toastStatus);
    fireEvent.focus(undoBtn);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('button', { name: 'Rückgängig' })).toBeInTheDocument();

    // Blur resumes countdown and dismisses after 8 seconds.
    fireEvent.blur(undoBtn);
    act(() => {
      vi.advanceTimersByTime(8_500);
    });
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).not.toBeInTheDocument();
  });
});
