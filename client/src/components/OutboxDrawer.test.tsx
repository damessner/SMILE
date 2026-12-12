import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OutboxDrawer } from './OutboxDrawer';
import type { OutboxEntry, OutboxFailedEntry } from '../services/offlineOutbox';

const failedEntries: OutboxFailedEntry[] = [
  {
    id: 'failed-1',
    kind: 'card',
    label: 'Rote Karte für Lukas Berger · 3a',
    classId: 1,
    path: '/cards',
    createdAt: new Date('2026-12-11T10:14:00').getTime(),
    failedAt: new Date('2026-12-11T10:15:00').getTime(),
    errorMessage: 'Konferenzsperre aktiv oder Eintrag ungültig',
    command: { type: 'issue_card', pupilId: 1, classId: 1, cardType: 'red', note: 'Vorfall' },
  },
  {
    id: 'failed-2',
    kind: 'timeout',
    label: 'Time-Out für Mia Novak · 3a',
    classId: 1,
    path: '/timeouts',
    createdAt: new Date('2026-12-11T10:12:00').getTime(),
    failedAt: new Date('2026-12-11T10:15:00').getTime(),
    errorMessage: 'Schülerin ist bereits in der Lernwerkstatt',
    command: { type: 'send_timeout', pupilId: 2, classId: 1, taskAssignment: 'Aufgabe' },
  },
];

const pendingEntries: OutboxEntry[] = [
  {
    id: 'pending-1',
    kind: 'timeout',
    label: 'Cool-Down für Jonas Weber · 3a',
    classId: 1,
    path: '/timeouts',
    createdAt: new Date('2026-12-11T10:15:00').getTime(),
    command: { type: 'send_cooldown', pupilId: 3, classId: 1, note: 'Pause' },
  },
  {
    id: 'pending-2',
    kind: 'action',
    label: 'Stufenmaßnahme für Elena Gruber · 3a',
    classId: 1,
    path: '/pupils/4/behavior-actions',
    createdAt: new Date('2026-12-11T10:16:00').getTime(),
    command: {
      type: 'record_stage_action',
      pupilId: 4,
      classId: 1,
      data: { stageLevel: 1, stageTitle: 'Gespräch', status: 'completed' },
    },
  },
];

describe('OutboxDrawer', () => {
  it('renders failed and pending sections with exact error messages and wires all action buttons', () => {
    const onRetryEntry = vi.fn();
    const onDismissEntry = vi.fn();
    const onRetryAll = vi.fn();
    const onClearFailed = vi.fn();
    const onClose = vi.fn();

    render(
      <OutboxDrawer
        pendingEntries={pendingEntries}
        failedEntries={failedEntries}
        isOnline={true}
        isFlushing={false}
        onRetryEntry={onRetryEntry}
        onDismissEntry={onDismissEntry}
        onRetryAll={onRetryAll}
        onClearFailed={onClearFailed}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Warteschlange' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('Fehlgeschlagen (2)')).toBeInTheDocument();
    expect(screen.getByText('Ausstehend (2)')).toBeInTheDocument();
    expect(screen.getByText('Konferenzsperre aktiv oder Eintrag ungültig')).toBeInTheDocument();
    expect(screen.getByText('Schülerin ist bereits in der Lernwerkstatt')).toBeInTheDocument();

    const retryButtons = within(dialog).getAllByRole('button', { name: 'Erneut senden' });
    expect(retryButtons).toHaveLength(2);
    fireEvent.click(retryButtons[0]!);
    expect(onRetryEntry).toHaveBeenCalledWith('failed-1');

    const discardButtons = within(dialog).getAllByRole('button', { name: 'Verwerfen' });
    expect(discardButtons).toHaveLength(2);
    fireEvent.click(discardButtons[1]!);
    expect(onDismissEntry).toHaveBeenCalledWith('failed-2');

    const pendingDiscardBtn = within(dialog).getByRole('button', {
      name: 'Eintrag „Cool-Down für Jonas Weber · 3a“ verwerfen',
    });
    fireEvent.click(pendingDiscardBtn);
    expect(onDismissEntry).toHaveBeenCalledWith('pending-1');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fehlgeschlagene leeren' }));
    expect(onClearFailed).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Alle senden' }));
    expect(onRetryAll).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows empty state and disables bulk actions when queue is empty or browser is offline', () => {
    const { rerender } = render(
      <OutboxDrawer
        pendingEntries={[]}
        failedEntries={[]}
        isOnline={true}
        isFlushing={false}
        onRetryEntry={vi.fn()}
        onDismissEntry={vi.fn()}
        onRetryAll={vi.fn()}
        onClearFailed={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Warteschlange ist leer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fehlgeschlagene leeren' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Alle senden' })).toBeDisabled();

    rerender(
      <OutboxDrawer
        pendingEntries={pendingEntries}
        failedEntries={[]}
        isOnline={false}
        isFlushing={false}
        onRetryEntry={vi.fn()}
        onDismissEntry={vi.fn()}
        onRetryAll={vi.fn()}
        onClearFailed={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Alle senden' })).toBeDisabled();
  });
});
