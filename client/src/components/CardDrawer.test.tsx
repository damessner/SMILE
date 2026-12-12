import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CardDrawer } from './CardDrawer';
import { ToastProvider } from './Toast';
import * as api from '../services/api';
import { offlineOutbox } from '../services/offlineOutbox';

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    issueCard: vi.fn(),
    revokeCard: vi.fn(),
  };
});

function renderDrawer() {
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <CardDrawer
        pupilId={1}
        classId={2}
        pupilName="Anna Muster"
        onCardUpdated={vi.fn()}
        onClose={onClose}
      />
    </ToastProvider>,
  );
  return { onClose };
}

describe('CardDrawer dialog shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    offlineOutbox.clear();
  });

  it('is a modal dialog, owns focus and closes on Escape', async () => {
    const { onClose } = renderDrawer();

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'card-drawer-title');

    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('announces the save confirmation once via role="status" without repeating the ticking undoCountdown', async () => {
    vi.useFakeTimers();
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 99 } } as any);

    renderDrawer();

    const greenButton = screen.getByRole('button', { name: /Grüne Karte/i });
    await act(async () => {
      fireEvent.click(greenButton);
      await Promise.resolve();
    });

    const status = screen.getByText('Karte gespeichert').closest('[role="status"]');
    expect(status).toBeInTheDocument();
    expect(status).toHaveTextContent('Karte gespeichert');
    expect(status).not.toHaveTextContent('(5s)');

    const countdown = screen.getByText('(5s)');
    expect(countdown).toHaveAttribute('aria-live', 'off');
    expect(status!.contains(countdown)).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.getByText('(4s)')).toHaveAttribute('aria-live', 'off');
    expect(status).toHaveTextContent('Karte gespeichert');
    expect(status).not.toHaveTextContent('(4s)');
  });

  it('exposes accessible names for the close icon button and optional note input', () => {
    const { onClose } = renderDrawer();

    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(closeBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    const noteInput = screen.getByLabelText(/Notiz \(optional\)/i);
    expect(noteInput).toHaveAttribute('type', 'text');
  });

  it('automatically enqueues a serializable issue_card command when a lie-fi network error occurs online', async () => {
    vi.mocked(api.issueCard).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    renderDrawer();
    fireEvent.click(screen.getByRole('button', { name: /Gelbe Karte/i }));

    expect(
      await screen.findByText('Gelbe Karte für Anna Muster in Warteschlange gespeichert.'),
    ).toBeInTheDocument();
    expect(offlineOutbox.getPendingCount()).toBe(1);
    expect(offlineOutbox.getEntries()[0]?.command).toEqual({
      type: 'issue_card',
      pupilId: 1,
      classId: 2,
      cardType: 'yellow',
      note: '',
    });
  });
});
