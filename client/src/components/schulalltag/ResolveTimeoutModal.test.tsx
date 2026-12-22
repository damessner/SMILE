import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import { ResolveTimeoutModal } from './ResolveTimeoutModal';

const TARGET: TimeoutItem = {
  id: 'to-1',
  pupil_id: 4,
  pupil_name: 'Lukas Gruber',
  class_id: 2,
  class_name: '2A',
  kind: 'timeout',
  task_assignment: 'Mathe-Arbeitsblatt S. 14',
  sent_at: '2026-12-10T08:30:00.000Z',
  sent_by_teacher_id: 1,
  sent_by_name: 'Huber Anna',
  sent_by_short: 'HUB',
  status: 'active',
};

describe('ResolveTimeoutModal dirty-dismiss guard', () => {
  it('closes immediately when note is empty', () => {
    const onClose = vi.fn();
    render(
      <ResolveTimeoutModal
        target={TARGET}
        note=""
        onNoteChange={vi.fn()}
        submitting={false}
        error={null}
        onClose={onClose}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows inline discard banner when note is non-empty, keeps draft on Weiter bearbeiten, and closes on Entwurf verwerfen', () => {
    const onClose = vi.fn();
    render(
      <ResolveTimeoutModal
        target={TARGET}
        note="Arbeitsauftrag ruhig erledigt"
        onNoteChange={vi.fn()}
        submitting={false}
        error={null}
        onClose={onClose}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    expect(screen.queryByText('Ungespeicherte Notiz verwerfen?')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('blocks dismissal while submitting', () => {
    const onClose = vi.fn();
    render(
      <ResolveTimeoutModal
        target={TARGET}
        note="Entwurf"
        onNoteChange={vi.fn()}
        submitting
        error={null}
        onClose={onClose}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Ungespeicherte Notiz verwerfen?')).toBeNull();
    expect(screen.getByRole('button', { name: 'Schließen' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Abbrechen' })).toBeDisabled();
  });
});
