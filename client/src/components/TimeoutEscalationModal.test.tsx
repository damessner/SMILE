import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeoutEscalationModal } from './TimeoutEscalationModal';
import { getTimeoutEscalations, updateTimeoutEscalation } from '../services/api';

vi.mock('../services/api', () => ({
  getTimeoutEscalations: vi.fn(),
  acknowledgeTimeoutEscalation: vi.fn(),
  updateTimeoutEscalation: vi.fn(),
}));

describe('TimeoutEscalationModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [],
      handledEscalations: [],
      totalPendingCount: 0,
    });
    vi.mocked(updateTimeoutEscalation).mockResolvedValue({ success: true });
  });

  it('renders plain German Schulleitung and Time-Out-Eskalation copy without SLC or raw LaTeX', async () => {
    render(<TimeoutEscalationModal onClose={() => {}} />);

    await waitFor(() =>
      expect(screen.getByText('Keine offenen Time-Out-Eskalationen!')).toBeInTheDocument()
    );

    expect(screen.getByText('Schulleitung')).toBeInTheDocument();
    expect(screen.getByText('Time-Out-Eskalationen (3., 6., 9. …)')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Alle Schüler*innen mit mindestens 3 Time-Outs wurden bereits von der Schulleitung bearbeitet.'
      )
    ).toBeInTheDocument();

    const bodyText = document.body.textContent ?? '';
    expect(bodyText).not.toContain('SLC');
    expect(bodyText).not.toContain('$\\ge 3$');
  });

  it('renders an error panel with Erneut versuchen and hides the green empty-list success view on initial fetch failure', async () => {
    vi.mocked(getTimeoutEscalations)
      .mockRejectedValueOnce(new Error('DB connection lost'))
      .mockResolvedValueOnce({
        pendingEscalations: [],
        handledEscalations: [],
        totalPendingCount: 0,
      });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Time-Out-Eskalationen konnten nicht geladen werden/i);
    expect(alert).not.toHaveTextContent(/DB connection lost/i);
    expect(screen.queryByText(/Keine offenen Time-Out-Eskalationen!/i)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByText(/Keine offenen Time-Out-Eskalationen!/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(getTimeoutEscalations).toHaveBeenCalledTimes(2);
  });

  it('renders localized Vienna history (both camelCase and snake_case), null teacher fallbacks without Invalid Date, and saves outreach/schedule to In Bearbeitung', async () => {
    const onUpdated = vi.fn();
    vi.mocked(getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [
        {
          id: null,
          pupilId: 10,
          pupilName: 'Lukas Berger',
          classId: 3,
          className: '2A',
          milestoneCount: 3,
          totalTimeouts: 3,
          status: 'open',
          contactAttempts: 0,
          timeoutsHistory: [
            {
              id: 't1',
              sentAt: '2026-12-08T09:15:00.000Z',
              taskAssignment: 'Mathe S. 42 Nr. 1-4',
              status: 'resolved',
              sentByShort: 'MUE',
            },
            {
              id: 't2',
              sentAt: 'not-a-valid-date',
              taskAssignment: 'Vokabelübung Unit 4 abschreiben',
              status: 'resolved',
              sentByShort: null,
            },
          ],
        },
      ],
      handledEscalations: [],
      totalPendingCount: 1,
    });

    render(<TimeoutEscalationModal onClose={vi.fn()} onUpdated={onUpdated} />);

    expect(await screen.findByText('Lukas Berger')).toBeInTheDocument();
    expect(screen.getByText('08.12.2026')).toBeInTheDocument();
    expect(screen.getByText('von MUE')).toBeInTheDocument();
    expect(screen.getByText('Auftrag: Mathe S. 42 Nr. 1-4')).toBeInTheDocument();
    expect(screen.getByText('von Unbekannt')).toBeInTheDocument();
    expect(screen.getByText('Auftrag: Vokabelübung Unit 4 abschreiben')).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('Invalid Date');

    await userEvent.selectOptions(screen.getByLabelText('Kontaktkanal'), 'phone');
    await userEvent.type(screen.getByLabelText('Notizen'), 'Mutter erreicht');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() =>
      expect(updateTimeoutEscalation).toHaveBeenCalledWith(
        expect.objectContaining({
          pupilId: 10,
          milestoneCount: 3,
          status: 'contact_pending',
          contactChannel: 'phone',
          logContactAttempt: true,
          notes: 'Mutter erreicht',
        })
      )
    );
    expect(onUpdated).toHaveBeenCalledTimes(1);
  });

  it('exposes ARIA tablist, roving tabIndex, arrow-key navigation, and linked tabpanel', async () => {
    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText('Keine offenen Time-Out-Eskalationen!')).toBeInTheDocument()
    );

    const tablist = screen.getByRole('tablist', { name: 'Eskalationslisten' });
    expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');
    expect(tabs[2]).toHaveAttribute('tabindex', '-1');

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('id', tabs[0]!.getAttribute('aria-controls'));
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0]!.id);

    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('tabindex', '0');
    expect(document.activeElement).toBe(tabs[1]);

    const inProgressPanel = screen.getByRole('tabpanel');
    expect(inProgressPanel).toHaveAttribute('id', tabs[1]!.getAttribute('aria-controls'));
    expect(inProgressPanel).toHaveAttribute('aria-labelledby', tabs[1]!.id);
  });

  it('renders completed cards with handler, makeup date, and working Bearbeiten and Wieder öffnen controls', async () => {
    const onUpdated = vi.fn();
    vi.mocked(getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [],
      handledEscalations: [
        {
          id: 'esc-1',
          pupilId: 12,
          pupilName: 'Mia Hofbauer',
          classId: 4,
          className: '3B',
          milestoneCount: 6,
          totalTimeouts: 6,
          status: 'completed',
          handledAt: '2026-12-09T14:30:00.000Z',
          completedAt: '2026-12-09T14:30:00.000Z',
          scheduledFor: '2026-12-09T13:00:00.000Z',
          handledByShort: 'MED',
          handledByName: 'Dir. Messner',
          contactChannel: 'phone',
          notes: 'Nachholtermin absolviert',
          timeoutsHistory: [],
        },
      ],
      totalPendingCount: 0,
    });

    render(<TimeoutEscalationModal onClose={vi.fn()} onUpdated={onUpdated} />);

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Erledigt (1)' })).toBeInTheDocument()
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Erledigt (1)' }));

    expect(screen.getByText('Mia Hofbauer')).toBeInTheDocument();
    expect(screen.getByText('MED')).toBeInTheDocument();
    expect(screen.getByText(/Nachholtermin absolviert/)).toBeInTheDocument();

    // Test edit on completed card
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    const editNotes = screen.getByLabelText('Notizen');
    await userEvent.clear(editNotes);
    await userEvent.type(editNotes, 'Korrigierte Notiz');
    await userEvent.click(screen.getByRole('button', { name: 'Änderungen speichern' }));

    await waitFor(() =>
      expect(updateTimeoutEscalation).toHaveBeenCalledWith(
        expect.objectContaining({
          pupilId: 12,
          milestoneCount: 6,
          status: 'completed',
          notes: 'Korrigierte Notiz',
        })
      )
    );

    // Test reopen on completed card
    await userEvent.click(screen.getByRole('button', { name: 'Wieder öffnen' }));
    await userEvent.type(
      screen.getByLabelText('Grund für Wiederöffnung (optional)'),
      'Termin versäumt'
    );
    await userEvent.click(screen.getByRole('button', { name: 'Jetzt wieder öffnen' }));

    await waitFor(() =>
      expect(updateTimeoutEscalation).toHaveBeenCalledWith(
        expect.objectContaining({
          pupilId: 12,
          milestoneCount: 6,
          status: 'open',
          reopenReason: 'Termin versäumt',
        })
      )
    );
    expect(onUpdated).toHaveBeenCalledTimes(2);
  });

  it('pairs aria-expanded and aria-controls with rendered panel IDs on active and completed escalation cards', async () => {
    vi.mocked(getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [
        {
          id: null,
          pupilId: 10,
          pupilName: 'Lukas Berger',
          classId: 3,
          className: '2A',
          milestoneCount: 3,
          totalTimeouts: 3,
          status: 'open',
          contactAttempts: 0,
          timeoutsHistory: [],
        },
      ],
      handledEscalations: [
        {
          id: 'esc-1',
          pupilId: 12,
          pupilName: 'Mia Hofbauer',
          classId: 4,
          className: '3B',
          milestoneCount: 6,
          totalTimeouts: 6,
          status: 'completed',
          handledAt: '2026-12-09T14:30:00.000Z',
          completedAt: '2026-12-09T14:30:00.000Z',
          handledByShort: 'MED',
          handledByName: 'Dir. Messner',
          timeoutsHistory: [],
        },
      ],
      totalPendingCount: 1,
    });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    // Active card starts expanded (first item auto-expands)
    const activeToggle = await screen.findByRole('button', { name: 'Ausblenden' });
    expect(activeToggle).toHaveAttribute('aria-expanded', 'true');
    const activePanelId = activeToggle.getAttribute('aria-controls');
    expect(activePanelId).toBe('active-escalation-details-10-3');
    expect(document.getElementById(activePanelId!)).toBeInTheDocument();

    // Collapsing active card updates aria-expanded and removes panel
    await userEvent.click(activeToggle);
    expect(activeToggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(activePanelId!)).toBeNull();

    // Switch to completed tab
    await userEvent.click(screen.getByRole('tab', { name: 'Erledigt (1)' }));
    const editBtn = screen.getByRole('button', { name: 'Bearbeiten' });
    const reopenBtn = screen.getByRole('button', { name: 'Wieder öffnen' });

    expect(editBtn).toHaveAttribute('aria-expanded', 'false');
    expect(editBtn).toHaveAttribute('aria-controls', 'completed-escalation-edit-12-6');
    expect(reopenBtn).toHaveAttribute('aria-expanded', 'false');
    expect(reopenBtn).toHaveAttribute('aria-controls', 'completed-escalation-reopen-12-6');
    expect(document.getElementById('completed-escalation-edit-12-6')).toBeNull();
    expect(document.getElementById('completed-escalation-reopen-12-6')).toBeNull();

    // Open edit panel
    await userEvent.click(editBtn);
    expect(editBtn).toHaveAttribute('aria-expanded', 'true');
    expect(reopenBtn).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('completed-escalation-edit-12-6')).toBeInTheDocument();
    expect(document.getElementById('completed-escalation-reopen-12-6')).toBeNull();

    // Open reopen panel (closes edit panel)
    await userEvent.click(reopenBtn);
    expect(editBtn).toHaveAttribute('aria-expanded', 'false');
    expect(reopenBtn).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('completed-escalation-edit-12-6')).toBeNull();
    expect(document.getElementById('completed-escalation-reopen-12-6')).toBeInTheDocument();
  });
});
