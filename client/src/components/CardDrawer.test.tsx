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
    apiJson: vi.fn().mockResolvedValue({ card: { id: 'queued-card-1' }, alertTriggered: false }),
    issueCard: vi.fn(),
    revokeCard: vi.fn(),
    getBehaviorTags: vi.fn().mockResolvedValue({ tags: [] }),
  };
});

function renderDrawer() {
  const onClose = vi.fn();
  const onCardUpdated = vi.fn();
  render(
    <ToastProvider>
      <CardDrawer
        pupilId={1}
        classId={2}
        pupilName="Anna Muster"
        onCardUpdated={onCardUpdated}
        onClose={onClose}
      />
    </ToastProvider>,
  );
  return { onClose, onCardUpdated };
}

describe('CardDrawer dialog shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    offlineOutbox.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('is a modal dialog, owns focus and closes on Escape', async () => {
    const { onClose } = renderDrawer();

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'card-drawer-title');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Karte vergeben' }),
    ).toHaveAttribute('id', 'card-drawer-title');

    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('announces the save confirmation once via role="status" and persists past 5 seconds without pulsing or countdown', async () => {
    vi.useFakeTimers();
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'card-99' } } as any);

    renderDrawer();

    const noteInput = screen.getByLabelText(/Begründung \/ Freitext-Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Gute Mitarbeit' } });
    const greenButton = screen.getByRole('button', { name: /Grüne Karte/i });
    await act(async () => {
      fireEvent.click(greenButton);
      await Promise.resolve();
    });

    const status = screen.getByText('Karte gespeichert').closest('[role="status"]');
    expect(status).toBeInTheDocument();
    expect(status).toHaveTextContent('Karte gespeichert');
    expect(screen.queryByText(/\(\d+s\)/)).not.toBeInTheDocument();
    expect(status?.parentElement).not.toHaveClass('animate-pulse');

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(screen.getByText('Karte gespeichert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rückgängig' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hinweis schließen' })).toBeInTheDocument();
  });

  it('allows manually dismissing the undo banner without revoking the card', async () => {
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'card-dismiss' } } as any);

    renderDrawer();

    const noteInput = screen.getByLabelText(/Begründung \/ Freitext-Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Hilfsbereit' } });
    fireEvent.click(screen.getByRole('button', { name: /Grüne Karte/i }));

    const dismissBtn = await screen.findByRole('button', { name: 'Hinweis schließen' });
    expect(dismissBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(dismissBtn);

    expect(screen.queryByText('Karte gespeichert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).not.toBeInTheDocument();
    expect(api.revokeCard).not.toHaveBeenCalled();
  });

  it('revokes the latest issued card on Rückgängig and keeps the banner for retry if revokeCard fails', async () => {
    vi.mocked(api.issueCard)
      .mockResolvedValueOnce({ card: { id: 'card-first' } } as any)
      .mockResolvedValueOnce({ card: { id: 'card-second' } } as any);
    vi.mocked(api.revokeCard)
      .mockRejectedValueOnce(new Error('Temporärer Fehler'))
      .mockResolvedValueOnce({} as any);

    const { onCardUpdated } = renderDrawer();

    const noteInput = screen.getByLabelText(/Begründung \/ Freitext-Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Erste Karte' } });
    fireEvent.click(screen.getByRole('button', { name: /Grüne Karte/i }));
    await screen.findByRole('button', { name: 'Rückgängig' });

    // Issue a second card before dismissing — undo should target the latest card
    fireEvent.change(noteInput, { target: { value: 'Zweite Karte' } });
    fireEvent.click(screen.getByRole('button', { name: /Grüne Karte/i }));
    await waitFor(() => expect(api.issueCard).toHaveBeenCalledTimes(2));

    // First undo attempt fails — banner must stay visible for retry
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(api.revokeCard).toHaveBeenCalledWith('card-second'));
    expect(screen.getByRole('button', { name: 'Rückgängig' })).toBeInTheDocument();

    // Retry undo succeeds — banner clears and onCardUpdated fires
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => {
      expect(screen.queryByText('Karte gespeichert')).not.toBeInTheDocument();
    });
    expect(api.revokeCard).toHaveBeenNthCalledWith(2, 'card-second');
    expect(onCardUpdated).toHaveBeenCalledTimes(3);
  });

  it('exposes accessible names for the close icon button and optional note input', () => {
    const { onClose } = renderDrawer();

    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(closeBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    const noteInput = screen.getByLabelText(/Begründung \/ Freitext-Notiz \(zwingend erforderlich\)/i);
    expect(noteInput).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: /Grüne Karte/i })).toBeDisabled();
  });

  it('preserves selectedTagId when queuing a card offline and resets selection', async () => {
    vi.mocked(api.getBehaviorTags).mockResolvedValue({
      tags: [
        {
          id: 'tag-green-1',
          targetType: 'green',
          label: 'Hilfsbereitschaft',
          isActive: true,
          sortOrder: 1,
        },
      ],
    });
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'offline-1' } } as any);

    renderDrawer();

    const noteInput = screen.getByLabelText(/Begründung \/ Freitext-Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Hilfsbereit gewesen' } });
    const retroCheckbox = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
    if (retroCheckbox.checked) fireEvent.click(retroCheckbox);

    const tagBtn = await screen.findByRole('button', { name: 'Hilfsbereitschaft' });
    fireEvent.click(tagBtn);
    expect(tagBtn).toHaveAttribute('aria-pressed', 'true');

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    });

    fireEvent.click(screen.getByRole('button', { name: /Grüne Karte/i }));

    await waitFor(() => {
      expect(tagBtn).toHaveAttribute('aria-pressed', 'false');
    });
    expect(offlineOutbox.getSnapshot().pendingCount).toBe(1);

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    await act(async () => {
      await offlineOutbox.flush();
    });

    expect(api.apiJson).toHaveBeenCalledWith(
      '/cards',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        body: JSON.stringify({
          pupilId: 1,
          classId: 2,
          cardType: 'green',
          note: 'Hilfsbereit gewesen',
          tagId: 'tag-green-1',
        }),
      }),
    );
  });

  it('preserves the tag snapshot when retrying after a recoverable error', async () => {
    vi.mocked(api.getBehaviorTags).mockResolvedValue({
      tags: [
        {
          id: 'tag-green-1',
          targetType: 'green',
          label: 'Teamarbeit',
          isActive: true,
          sortOrder: 1,
        },
      ],
    });
    vi.mocked(api.issueCard)
      .mockRejectedValueOnce(
        Object.assign(new Error('Server vorübergehend nicht erreichbar'), { status: 503 }),
      )
      .mockResolvedValueOnce({ card: { id: 'retry-1' } } as any);

    renderDrawer();

    const noteInput = screen.getByLabelText(/Begründung \/ Freitext-Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Starke Gruppenarbeit' } });
    const retroCheckbox = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
    if (retroCheckbox.checked) fireEvent.click(retroCheckbox);

    const tagBtn = await screen.findByRole('button', { name: 'Teamarbeit' });
    fireEvent.click(tagBtn);
    fireEvent.click(screen.getByRole('button', { name: /Grüne Karte/i }));

    const retryBtn = await screen.findByRole('button', { name: 'Erneut versuchen' });
    // Deselect tag before retrying to verify retry uses the captured tag snapshot
    fireEvent.click(tagBtn);
    expect(tagBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(api.issueCard).toHaveBeenNthCalledWith(2, 1, 2, 'green', 'Starke Gruppenarbeit', 'tag-green-1');
    });
  });
});
