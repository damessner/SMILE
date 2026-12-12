import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PupilProfileModal } from './PupilProfileModal';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import type { User } from '../types';

vi.mock('../services/api', () => ({
  getPupilBehaviorProfile: vi.fn(),
  savePupilBehaviorAction: vi.fn(),
  deletePupilBehaviorAction: vi.fn(),
  updateCardNote: vi.fn(),
}));

const CURRENT_USER: User = {
  id: 'u1',
  username: 'teacher1',
  role: 'teacher',
  teacherId: 1,
};

const MOCK_PROFILE = {
  pupil: {
    id: 7,
    fullName: 'Lukas Berger',
    className: '3a',
    currentRank: 'Geselle',
  },
  calculation: {
    currentStage: 0,
    behaviorGrade: 'Gut',
    positiveCount: 1,
    negativeCount: 2,
  },
  stages: [],
  cards: [],
  timeouts: [],
  actions: [],
};

describe('PupilProfileModal error recovery', () => {
  it('renders a visible error dialog with working Erneut versuchen and Schließen buttons when loading fails', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile)
      .mockRejectedValueOnce(new Error('500 Internal Server Error'))
      .mockResolvedValueOnce(MOCK_PROFILE as any);

    const onClose = vi.fn();

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={onClose} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Schülerprofil konnte nicht geladen werden/i);
    expect(dialog).not.toHaveTextContent(/500 Internal Server Error/i);

    const retryButton = screen.getByRole('button', { name: 'Erneut versuchen' });
    const closeButton = screen.getByRole('button', { name: 'Schließen' });
    expect(closeButton).toBeInTheDocument();

    await userEvent.click(retryButton);
    await screen.findByText('Lukas Berger');

    expect(api.getPupilBehaviorProfile).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('calls onClose when clicking Schließen in the error dialog', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockRejectedValueOnce(new Error('Offline'));

    const onClose = vi.fn();

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={onClose} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('renders resolution_note and resolved_by_short on resolved timeout cards', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce({
      ...MOCK_PROFILE,
      timeouts: [
        {
          id: 'ti-resolved',
          sent_at: '2026-10-10T09:00:00.000Z',
          task_assignment: 'Mathe-Arbeitsblatt Seite 42',
          kind: 'timeout',
          status: 'resolved',
          resolved_at: '2026-10-10T09:45:00.000Z',
          resolution_note: 'Arbeitsblatt bis Aufgabe 5 sauber gelöst.',
          sent_by_short: 'HUB',
          resolved_by_short: 'MUE',
        },
        {
          id: 'ti-active',
          sent_at: '2026-10-11T10:00:00.000Z',
          task_assignment: 'Kurze Auszeit',
          kind: 'cooldown',
          status: 'active',
          resolved_at: null,
          resolution_note: null,
          sent_by_short: 'HUB',
          resolved_by_short: null,
        },
      ],
    } as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={vi.fn()} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await userEvent.click(
      await screen.findByRole('button', { name: /Karten- & Vorfallshistorie/i }),
    );
    expect(await screen.findByText('Arbeitsblatt bis Aufgabe 5 sauber gelöst.')).toBeInTheDocument();
    expect(screen.getByText(/Rückmeldung · von MUE:/)).toBeInTheDocument();
  });
});
