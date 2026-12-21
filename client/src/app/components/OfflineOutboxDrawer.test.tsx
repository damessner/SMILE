import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ConfirmDialog';
import type { OutboxEntry } from '../../services/offlineOutbox';
import { OfflineOutboxDrawer } from './OfflineOutboxDrawer';

function makeEntry(overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    id: 'entry-1',
    userId: 'teacher-1',
    kind: 'red_card',
    label: 'Rote Karte für Lukas Gruber',
    pupilName: 'Lukas Gruber',
    className: '3B',
    detail: 'Unterrichtsstörung',
    classId: 3,
    path: '/cards',
    payload: { pupilId: 1, classId: 3, cardType: 'red' },
    createdAt: Date.now(),
    retryCount: 1,
    status: 'failed',
    lastError: 'Server nicht erreichbar.',
    ...overrides,
  };
}

describe('OfflineOutboxDrawer', () => {
  it('invokes single-item discard immediately for pending and failed cards so the caller can show an undo toast', () => {
    const onDiscardEntry = vi.fn();
    render(
      <ConfirmProvider>
        <OfflineOutboxDrawer
          isOpen={true}
          entries={[
            makeEntry({ id: 'e-failed', status: 'failed', label: 'Rote Karte für Lukas Gruber' }),
            makeEntry({
              id: 'e-pending',
              kind: 'card',
              status: 'pending',
              label: 'Gelbe Karte für Anna Moser',
              pupilName: 'Anna Moser',
              payload: { pupilId: 2, classId: 3, cardType: 'yellow' },
              lastError: undefined,
            }),
          ]}
          isOnline={false}
          isFlushing={false}
          onClose={vi.fn()}
          onRetryEntry={vi.fn()}
          onDiscardEntry={onDiscardEntry}
          onSendAll={vi.fn()}
          onClearFailed={vi.fn()}
        />
      </ConfirmProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Eintrag verwerfen: Gelbe Karte für Anna Moser' }));
    expect(onDiscardEntry).toHaveBeenCalledWith('e-pending');

    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(onDiscardEntry).toHaveBeenCalledWith('e-failed');
  });

  it('guards bulk Fehlgeschlagene entfernen with a danger ConfirmDialog naming the failed count and focusing Abbrechen', async () => {
    const onClearFailed = vi.fn();
    render(
      <ConfirmProvider>
        <OfflineOutboxDrawer
          isOpen={true}
          entries={[
            makeEntry({ id: 'e-1', status: 'failed' }),
            makeEntry({ id: 'e-2', status: 'failed', pupilName: 'Mia Huber' }),
            makeEntry({ id: 'e-3', status: 'pending', lastError: undefined }),
          ]}
          isOnline={true}
          isFlushing={false}
          onClose={vi.fn()}
          onRetryEntry={vi.fn()}
          onDiscardEntry={vi.fn()}
          onSendAll={vi.fn()}
          onClearFailed={onClearFailed}
        />
      </ConfirmProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fehlgeschlagene entfernen' }));
    expect(onClearFailed).not.toHaveBeenCalled();

    const alertDialog = await screen.findByRole('alertdialog');
    expect(within(alertDialog).getByText('2 fehlgeschlagene Einträge entfernen?')).toBeInTheDocument();
    const cancelBtn = within(alertDialog).getByRole('button', { name: 'Abbrechen' });
    expect(cancelBtn).toHaveFocus();

    // Cancelling leaves entries intact
    fireEvent.click(cancelBtn);
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(onClearFailed).not.toHaveBeenCalled();

    // Confirming calls onClearFailed
    fireEvent.click(screen.getByRole('button', { name: 'Fehlgeschlagene entfernen' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => {
      expect(onClearFailed).toHaveBeenCalledTimes(1);
    });
  });
});
