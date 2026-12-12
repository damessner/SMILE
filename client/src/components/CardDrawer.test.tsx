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
    getBehaviorTags: vi.fn().mockResolvedValue({ tags: [] }),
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
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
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

  it('queues selectedTagId when offline and resets both note and selectedTagId', async () => {
    vi.mocked(api.getBehaviorTags).mockResolvedValue({
      tags: [
        { id: 'tag-green-1', targetType: 'green', label: 'Hilfsbereitschaft', isActive: true, sortOrder: 1 },
      ],
    } as any);
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'c-offline' } } as any);

    const enqueueSpy = vi
      .spyOn(offlineOutbox, 'enqueue')
      .mockImplementation((input) => ({ ...input, id: 'q-1', createdAt: Date.now() }));
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

    renderDrawer();

    const tagBtn = await screen.findByRole('button', { name: 'Hilfsbereitschaft' });
    fireEvent.click(tagBtn);
    expect(tagBtn).toHaveAttribute('aria-pressed', 'true');

    const noteInput = screen.getByLabelText(/Notiz \(optional\)/i);
    fireEvent.change(noteInput, { target: { value: 'Super geholfen' } });

    fireEvent.click(screen.getByRole('button', { name: /Grüne Karte/i }));

    expect(enqueueSpy).toHaveBeenCalledTimes(1);
    expect(noteInput).toHaveValue('');
    expect(tagBtn).toHaveAttribute('aria-pressed', 'false');

    const queuedJob = enqueueSpy.mock.calls[0]![0];
    await queuedJob.execute();
    expect(api.issueCard).toHaveBeenCalledWith(1, 2, 'green', 'Super geholfen', 'tag-green-1');
  });

  it('preserves the captured matched tagId snapshot on recoverable retry even if selection changes', async () => {
    vi.mocked(api.getBehaviorTags).mockResolvedValue({
      tags: [
        { id: 'tag-green-1', targetType: 'green', label: 'Hilfsbereitschaft', isActive: true, sortOrder: 1 },
        { id: 'tag-yellow-1', targetType: 'yellow', label: 'Störung', isActive: true, sortOrder: 1 },
      ],
    } as any);
    vi.mocked(api.issueCard)
      .mockRejectedValueOnce(Object.assign(new Error('Netzwerkfehler'), { status: 503 }))
      .mockResolvedValueOnce({ card: { id: 'c-retry' } } as any);

    renderDrawer();

    const greenTagBtn = await screen.findByRole('button', { name: 'Hilfsbereitschaft' });
    fireEvent.click(greenTagBtn);
    fireEvent.change(screen.getByLabelText(/Notiz \(optional\)/i), { target: { value: 'Erste Notiz' } });

    fireEvent.click(screen.getByRole('button', { name: /Grüne Karte/i }));

    const retryBtn = await screen.findByRole('button', { name: /Erneut versuchen/i });
    expect(api.issueCard).toHaveBeenCalledWith(1, 2, 'green', 'Erste Notiz', 'tag-green-1');

    // Change tab, tag, and note before clicking retry
    fireEvent.click(screen.getByRole('button', { name: 'Gelbe Tags' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Störung' }));
    fireEvent.change(screen.getByLabelText(/Notiz \(optional\)/i), { target: { value: 'Andere Notiz' } });

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(api.issueCard).toHaveBeenCalledTimes(2);
    });
    expect(api.issueCard).toHaveBeenNthCalledWith(2, 1, 2, 'green', 'Erste Notiz', 'tag-green-1');
  });

  it('omits tagId when the selected tag targetType does not match the submitted card type', async () => {
    vi.mocked(api.getBehaviorTags).mockResolvedValue({
      tags: [
        { id: 'tag-green-1', targetType: 'green', label: 'Hilfsbereitschaft', isActive: true, sortOrder: 1 },
      ],
    } as any);
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'c-yellow' } } as any);

    renderDrawer();

    fireEvent.click(await screen.findByRole('button', { name: 'Hilfsbereitschaft' }));
    fireEvent.click(screen.getByRole('button', { name: /Gelbe Karte/i }));

    await waitFor(() => {
      expect(api.issueCard).toHaveBeenCalledWith(1, 2, 'yellow', '');
    });
  });
});
