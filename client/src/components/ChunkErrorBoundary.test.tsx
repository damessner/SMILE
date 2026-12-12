import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChunkErrorBoundary } from './ChunkErrorBoundary';
import { ErrorBoundary } from './ErrorBoundary';
import { ModalLoadingFallback } from './ModalLoadingFallback';

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Failed to fetch dynamically imported module: /assets/chunk.js');
  }
  return <div data-testid="healthy-child">Healthy content</div>;
}

function FlakyChild({ state }: { state: { shouldFail: boolean } }) {
  if (state.shouldFail) {
    throw new Error('Failed to fetch dynamically imported module');
  }
  return <div data-testid="retried-child">Loaded after manual retry</div>;
}

function ModalHarness({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <div>
      <button type="button" data-testid="trigger-btn">
        Open modal
      </button>
      {open && (
        <ChunkErrorBoundary variant="modal" onClose={onClose}>
          <ThrowingChild shouldThrow={true} />
        </ChunkErrorBoundary>
      )}
    </div>
  );
}

describe('ChunkErrorBoundary', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.useRealTimers();
  });

  it('renders localized German panel fallback without exposing raw English error text', () => {
    const onReload = vi.fn();
    render(
      <ChunkErrorBoundary variant="panel" onReload={onReload}>
        <ThrowingChild shouldThrow={true} />
      </ChunkErrorBoundary>,
    );

    expect(screen.getByText('Ansicht konnte nicht geladen werden')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Die Verbindung wurde kurz unterbrochen. Ihre gespeicherten Einträge im Schulalltag bleiben erhalten.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch dynamically imported module/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Seite neu laden' }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('resets automatically when resetKeys change', () => {
    const { rerender } = render(
      <ChunkErrorBoundary variant="panel" resetKeys={['statistics', 1]}>
        <ThrowingChild shouldThrow={true} />
      </ChunkErrorBoundary>,
    );

    expect(screen.getByText('Ansicht konnte nicht geladen werden')).toBeInTheDocument();

    rerender(
      <ChunkErrorBoundary variant="panel" resetKeys={['webuntis', 1]}>
        <ThrowingChild shouldThrow={false} />
      </ChunkErrorBoundary>,
    );

    expect(screen.getByTestId('healthy-child')).toHaveTextContent('Healthy content');
  });

  it('remounts children when clicking Erneut versuchen', () => {
    const state = { shouldFail: true };

    render(
      <ChunkErrorBoundary variant="panel">
        <FlakyChild state={state} />
      </ChunkErrorBoundary>,
    );

    expect(screen.getByText('Ansicht konnte nicht geladen werden')).toBeInTheDocument();

    state.shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(screen.getByTestId('retried-child')).toHaveTextContent('Loaded after manual retry');
  });

  it('renders alertdialog for modal variant, invokes onClose on Schließen, and restores focus', () => {
    const onClose = vi.fn();

    const { rerender } = render(<ModalHarness open={false} onClose={onClose} />);
    const trigger = screen.getByTestId('trigger-btn');
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    rerender(<ModalHarness open={true} onClose={onClose} />);

    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Dialog konnte nicht geladen werden');
    expect(screen.queryByText(/Failed to fetch dynamically imported module/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<ModalHarness open={false} onClose={onClose} />);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('ModalLoadingFallback', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays hidden before 150 ms, renders accessible German loading dialog after 150 ms, and closes on Escape', () => {
    vi.useFakeTimers();
    const onCancel = vi.fn();

    render(<ModalLoadingFallback onCancel={onCancel} />);

    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Wird geladen...');
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('Root ErrorBoundary technical details disclosure', () => {
  it('hides raw error.message inside a collapsed details disclosure', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Anwendungsfehler aufgetreten')).toBeInTheDocument();
    const summary = screen.getByText('Technische Details');
    const details = summary.closest('details');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);

    consoleSpy.mockRestore();
  });
});
