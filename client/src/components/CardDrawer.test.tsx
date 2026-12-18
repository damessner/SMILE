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

  it('announces the save confirmation once via role="status" without repeating the ticking undoCountdown', async () => {
    vi.useFakeTimers();
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 99 } } as any);

    renderDrawer();

    const noteInput = screen.getByLabelText(/Begründung \/ Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Gute Mitarbeit' } });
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

    const noteInput = screen.getByLabelText(/Begründung \/ Notiz \(optional bei Tag\)/i);
    expect(noteInput).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: /Grüne Karte/i })).toBeDisabled();
  });

  it('submits immediately on preset tag chip tap when note is empty and disables chips while submitting', async () => {
    vi.mocked(api.getBehaviorTags).mockResolvedValue({
      tags: [
        {
          id: 'tag-green-instant',
          targetType: 'green',
          label: 'Vorbildliches Engagement',
          isActive: true,
          sortOrder: 1,
        },
      ],
    });
    let resolveIssue!: (value: any) => void;
    vi.mocked(api.issueCard).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveIssue = resolve;
        }),
    );

    renderDrawer();

    // Expand lesson slot and disable retroactive so exact call args are deterministic across timezones
    fireEvent.click(screen.getByRole('button', { name: 'Ändern' }));
    const retroCheckbox = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
    if (retroCheckbox.checked) fireEvent.click(retroCheckbox);

    const tagBtn = await screen.findByRole('button', { name: 'Vorbildliches Engagement' });
    expect(screen.getByText('Tippen vergibt sofort')).toBeInTheDocument();
    fireEvent.click(tagBtn);

    // Chip is disabled while request is in flight (prevents duplicate submissions)
    expect(tagBtn).toBeDisabled();
    fireEvent.click(tagBtn);
    expect(api.issueCard).toHaveBeenCalledTimes(1);
    expect(api.issueCard).toHaveBeenCalledWith(1, 2, 'green', '', 'tag-green-instant');

    await act(async () => {
      resolveIssue({ card: { id: 'instant-1' } });
    });

    expect(await screen.findByText('Karte gespeichert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rückgängig' })).toBeInTheDocument();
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

    const noteInput = screen.getByLabelText(/Begründung \/ Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Hilfsbereit gewesen' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ändern' }));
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

    const noteInput = screen.getByLabelText(/Begründung \/ Notiz/i);
    fireEvent.change(noteInput, { target: { value: 'Starke Gruppenarbeit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ändern' }));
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
