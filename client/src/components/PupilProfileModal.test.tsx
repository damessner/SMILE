import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PupilProfileModal } from './PupilProfileModal';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import { offlineOutbox } from '../services/offlineOutbox';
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

  afterEach(() => {
    offlineOutbox.clear();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  });

  it('enqueues a serializable stage action when offline and replays it on flush', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce({
      ...MOCK_PROFILE,
      pupil: { ...MOCK_PROFILE.pupil, classId: 3 },
      stages: [
        {
          level: 1,
          title: 'Klärungsgespräch',
          description: 'Gespräch mit Schüler*in',
          measures: ['Gespräch führen'],
        },
      ],
    } as any);
    vi.mocked(api.savePupilBehaviorAction).mockResolvedValueOnce({ id: 'act-1' } as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={vi.fn()} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Lukas Berger');

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await userEvent.click(screen.getByRole('button', { name: /Maßnahme festhalten/i }));

    expect(
      await screen.findByText('Maßnahme „Klärungsgespräch“ in Warteschlange gespeichert.'),
    ).toBeInTheDocument();
    expect(offlineOutbox.getPendingCount()).toBe(1);
    expect(offlineOutbox.getEntries()[0]?.command).toEqual({
      type: 'record_stage_action',
      pupilId: 7,
      classId: 3,
      data: {
        stageLevel: 1,
        stageTitle: 'Klärungsgespräch',
        notes: undefined,
        status: 'completed',
      },
    });

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    const flushResult = await offlineOutbox.flush();
    expect(flushResult.sentCount).toBe(1);
    expect(api.savePupilBehaviorAction).toHaveBeenCalledWith(7, {
      stageLevel: 1,
      stageTitle: 'Klärungsgespräch',
      notes: undefined,
      status: 'completed',
    });
  });
});
