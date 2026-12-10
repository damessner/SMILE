import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToastProvider, useToast } from './Toast';

function ToastTrigger() {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast.success('Grüne Karte gespeichert.')}>
      Toast anzeigen
    </button>
  );
}

describe('ToastViewport', () => {
  it('offsets toasts above MobileBottomNav on mobile and restores bottom-4 on md+', () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    const region = screen.getByRole('region', { name: 'Benachrichtigungen' });
    expect(region).toHaveClass('bottom-[calc(5rem+env(safe-area-inset-bottom,0px))]');
    expect(region).toHaveClass('md:bottom-4');
    expect(region).not.toHaveClass('bottom-4');
  });

  it('renders and dismisses a toast notification', () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Toast anzeigen' }));
    expect(screen.getByText('Grüne Karte gespeichert.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
    expect(screen.queryByText('Grüne Karte gespeichert.')).not.toBeInTheDocument();
  });
});
