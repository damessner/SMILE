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

  it('exposes ARIA tablist, roving tabIndex, arrow-key navigation, and linked tabpanels', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(MOCK_PROFILE as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={vi.fn()} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Lukas Berger');

    const tablist = screen.getByRole('tablist', { name: 'Profilbereiche' });
    expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');

    const initialPanel = screen.getByRole('tabpanel');
    expect(initialPanel).toHaveAttribute('id', tabs[0]!.getAttribute('aria-controls'));
    expect(initialPanel).toHaveAttribute('aria-labelledby', tabs[0]!.id);

    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('tabindex', '0');
    expect(document.activeElement).toBe(tabs[1]);

    const actionsPanel = screen.getByRole('tabpanel');
    expect(actionsPanel).toHaveAttribute('id', tabs[1]!.getAttribute('aria-controls'));
    expect(actionsPanel).toHaveAttribute('aria-labelledby', tabs[1]!.id);

    await userEvent.keyboard('{End}');
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[2]);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[2]!.id);
  });
});
