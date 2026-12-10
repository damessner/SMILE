import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ToastProvider, useToast } from './Toast';

function ToastHarness({ onRetry }: { onRetry: () => void }) {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        toast.error('Bewertung für Lukas Berger konnte nicht gesendet werden', {
          action: {
            label: 'Erneut versuchen',
            icon: 'retry',
            onClick: onRetry,
          },
        })
      }
    >
      Trigger Error Toast
    </button>
  );
}

describe('ToastApi.error with inline retry action', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders an inline Erneut versuchen button, invokes onClick, and stays visible for 8 seconds', () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(
      <ToastProvider>
        <ToastHarness onRetry={onRetry} />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error Toast' }));

    const retryBtn = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(retryBtn).toBeInTheDocument();
    expect(screen.getByText('Bewertung für Lukas Berger konnte nicht gesendet werden')).toBeInTheDocument();

    // Still visible after 4 seconds (regular error duration) because action extends to 8 seconds.
    act(() => {
      vi.advanceTimersByTime(4_500);
    });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();

    // Clicking the retry action invokes the callback and dismisses the toast.
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('pauses the 8-second auto-dismiss timer on hover and focus', () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(
      <ToastProvider>
        <ToastHarness onRetry={onRetry} />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error Toast' }));
    const toastStatus = screen.getByRole('status');
    const retryBtn = screen.getByRole('button', { name: 'Erneut versuchen' });

    // Hover pauses the timer even past 8 seconds.
    fireEvent.mouseEnter(toastStatus);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();

    // Focus also pauses the timer after mouse leaves.
    fireEvent.mouseLeave(toastStatus);
    fireEvent.focus(retryBtn);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();

    // Blur resumes countdown and dismisses after 8 seconds.
    fireEvent.blur(retryBtn);
    act(() => {
      vi.advanceTimersByTime(8_500);
    });
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument();
  });
});
