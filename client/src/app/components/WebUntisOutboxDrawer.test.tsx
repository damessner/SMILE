import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ConfirmDialog';
import type { WebUntisOutboxItem } from '../../services/api';
import { WebUntisOutboxDrawer } from './WebUntisOutboxDrawer';

function makeItem(overrides: Partial<WebUntisOutboxItem> = {}): WebUntisOutboxItem {
  return {
    id: 'ob-1',
    kind: 'classreg_upsert',
    status: 'failed',
    attempts: 3,
    maxAttempts: 8,
    lastError: 'Zeitfenster in WebUntis dauerhaft geschlossen.',
    nextAttemptAt: '2026-12-11T10:00:00Z',
    createdAt: '2026-12-11T09:40:00Z',
    date: '2026-12-11',
    time: '09:40',
    eventKind: 'yellow',
    text: 'Unterrichtsstörung im Deutschunterricht',
    pupilName: 'Emma Pichler',
    className: '3a',
    canRetry: true,
    deliveryMode: 'service',
    ...overrides,
  };
}

describe('WebUntisOutboxDrawer', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <ConfirmProvider>
        <WebUntisOutboxDrawer
          isOpen={false}
          items={[makeItem()]}
          canRetryAny={true}
          accountConnected={false}
          retryingAll={false}
          clearingFailed={false}
          busyItemIds={new Set()}
          onClose={vi.fn()}
          onRetryItem={vi.fn()}
          onDiscardItem={vi.fn()}
          onRetryAll={vi.fn()}
          onClearFailed={vi.fn()}
        />
      </ConfirmProvider>,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders badges for all five event kinds, student/class, attempts, delivery mode, and error details', () => {
    const items: WebUntisOutboxItem[] = [
      makeItem({ id: 'ob-green', eventKind: 'green', pupilName: 'Mia Huber', className: '1a', deliveryMode: 'service', attempts: 1, maxAttempts: 8 }),
      makeItem({ id: 'ob-yellow', eventKind: 'yellow', pupilName: 'Emma Pichler', className: '3a', deliveryMode: 'personal', attempts: 8, maxAttempts: 8 }),
      makeItem({ id: 'ob-red', eventKind: 'red', status: 'pending', pupilName: 'Felix Steiner', className: '3a', lastError: null, attempts: 0 }),
      makeItem({ id: 'ob-timeout', eventKind: 'timeout', pupilName: 'Anna Hofer', className: '3a', lastError: 'WebUntis-Sitzung abgelaufen.' }),
      makeItem({ id: 'ob-cooldown', eventKind: 'cooldown', status: 'processing', pupilName: 'Lukas Mayr', className: '2b', lastError: null, attempts: 2 }),
    ];

    render(
      <ConfirmProvider>
        <WebUntisOutboxDrawer
          isOpen={true}
          items={items}
          canRetryAny={true}
          accountConnected={false}
          retryingAll={false}
          clearingFailed={false}
          busyItemIds={new Set()}
          onClose={vi.fn()}
          onRetryItem={vi.fn()}
          onDiscardItem={vi.fn()}
          onRetryAll={vi.fn()}
          onClearFailed={vi.fn()}
          onOpenConnect={vi.fn()}
        />
      </ConfirmProvider>,
    );

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('WebUntis-Synchronisation (5)')).toBeInTheDocument();
    expect(screen.getByText('Grüne Karte')).toBeInTheDocument();
    expect(screen.getByText('Gelbe Karte')).toBeInTheDocument();
    expect(screen.getByText('Rote Karte')).toBeInTheDocument();
    expect(screen.getByText('Time-Out')).toBeInTheDocument();
    expect(screen.getByText('Cool-Down')).toBeInTheDocument();

    expect(screen.getByText('Emma Pichler · 3a')).toBeInTheDocument();
    expect(screen.getByText('Fehlgeschlagen · 8/8')).toBeInTheDocument();
    expect(screen.getAllByText('Dienstkonto').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Persönliches Konto').length).toBeGreaterThan(0);
    expect(screen.getByText('WebUntis-Sitzung abgelaufen.')).toBeInTheDocument();
    expect(screen.getByText('Wartet auf nächsten Versuch')).toBeInTheDocument();
    expect(screen.getByText('Wird gesendet… (2/8)')).toBeInTheDocument();
  });

  it('triggers per-item retry, guarded per-item discard (pending & failed), bulk retry, guarded clear failed, connect, and Escape close', async () => {
    const onClose = vi.fn();
    const onRetryItem = vi.fn();
    const onDiscardItem = vi.fn();
    const onRetryAll = vi.fn();
    const onClearFailed = vi.fn();
    const onOpenConnect = vi.fn();

    render(
      <ConfirmProvider>
        <WebUntisOutboxDrawer
          isOpen={true}
          items={[
            makeItem({ id: 'ob-1', canRetry: true }),
            makeItem({ id: 'ob-2', canRetry: false, pupilName: 'Lukas Berger' }),
            makeItem({ id: 'ob-3', status: 'pending', pupilName: 'Felix Steiner', lastError: null, attempts: 0 }),
          ]}
          canRetryAny={true}
          accountConnected={false}
          retryingAll={false}
          clearingFailed={false}
          busyItemIds={new Set()}
          onClose={onClose}
          onRetryItem={onRetryItem}
          onDiscardItem={onDiscardItem}
          onRetryAll={onRetryAll}
          onClearFailed={onClearFailed}
          onOpenConnect={onOpenConnect}
        />
      </ConfirmProvider>,
    );

    const retryButtons = screen.getAllByRole('button', { name: 'Erneut senden' });
    expect(retryButtons[0]).not.toBeDisabled();
    expect(retryButtons[1]).toBeDisabled();

    fireEvent.click(retryButtons[0]!);
    expect(onRetryItem).toHaveBeenCalledWith('ob-1');

    // Pending trash icon opens danger ConfirmDialog with focus on Abbrechen
    fireEvent.click(screen.getByRole('button', { name: 'Eintrag verwerfen: Felix Steiner · 3a' }));
    expect(onDiscardItem).not.toHaveBeenCalled();
    const pendingConfirm = await screen.findByRole('alertdialog');
    expect(within(pendingConfirm).getByRole('button', { name: 'Abbrechen' })).toHaveFocus();
    fireEvent.click(within(pendingConfirm).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(onDiscardItem).not.toHaveBeenCalled();

    // Failed Verwerfen button opens danger ConfirmDialog and calls onDiscardItem only after confirm
    const discardButtons = screen.getAllByRole('button', { name: 'Verwerfen' });
    fireEvent.click(discardButtons[1]!);
    expect(onDiscardItem).not.toHaveBeenCalled();
    const failedConfirm = await screen.findByRole('alertdialog');
    expect(within(failedConfirm).getByRole('button', { name: 'Abbrechen' })).toHaveFocus();
    fireEvent.click(within(failedConfirm).getByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => {
      expect(onDiscardItem).toHaveBeenCalledWith('ob-2');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Alle erneut senden' }));
    expect(onRetryAll).toHaveBeenCalledTimes(1);

    // Bulk Fehlgeschlagene entfernen opens danger ConfirmDialog naming exact failed count (2)
    fireEvent.click(screen.getByRole('button', { name: 'Fehlgeschlagene entfernen' }));
    expect(onClearFailed).not.toHaveBeenCalled();
    const bulkConfirm = await screen.findByRole('alertdialog');
    expect(within(bulkConfirm).getByText('2 fehlgeschlagene WebUntis-Einträge entfernen?')).toBeInTheDocument();
    expect(within(bulkConfirm).getByRole('button', { name: 'Abbrechen' })).toHaveFocus();
    fireEvent.click(within(bulkConfirm).getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => {
      expect(onClearFailed).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'WebUntis verknüpfen' }));
    expect(onOpenConnect).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
