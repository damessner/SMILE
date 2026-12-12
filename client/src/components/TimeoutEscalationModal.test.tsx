import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeoutEscalationModal } from './TimeoutEscalationModal';
import {
  acknowledgeTimeoutEscalation,
  getTimeoutEscalations,
  type TimeoutEscalationsResponse,
} from '../services/api';

vi.mock('../services/api', () => ({
  getTimeoutEscalations: vi.fn(),
  acknowledgeTimeoutEscalation: vi.fn(),
}));

describe('TimeoutEscalationModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [],
      handledEscalations: [],
      totalPendingCount: 0,
    });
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

  it('renders camelCase incident history, teacher initials, task text, handled rows, and safe fallbacks', async () => {
    const payload: TimeoutEscalationsResponse = {
      totalPendingCount: 1,
      pendingEscalations: [
        {
          pupilId: 101,
          pupilName: 'Maximilian Huber',
          classId: 12,
          className: '2A',
          milestoneCount: 3,
          totalTimeouts: 3,
          timeoutsHistory: [
            {
              id: 'to-1',
              sentAt: '2026-12-10T09:15:00.000Z',
              taskAssignment: 'Arbeitsblatt Bruchrechnen S. 14 fertigstellen',
              status: 'resolved',
              resolvedAt: '2026-12-10T10:00:00.000Z',
              sentByShort: 'ZIA',
            },
            {
              id: 'to-2',
              sentAt: 'not-a-valid-date',
              taskAssignment: 'Vokabelübung Unit 4 abschreiben',
              status: 'resolved',
              resolvedAt: null,
              sentByShort: null,
            },
          ],
        },
      ],
      handledEscalations: [
        {
          pupilId: 202,
          pupilName: 'Anna Gruber',
          className: '3B',
          milestoneCount: 3,
          handledAt: '2026-12-05T13:30:00.000Z',
          handledByShort: 'MED',
          handledByName: 'Direktion (MED)',
          notes: 'Nachholtermin Donnerstag 14:00 Uhr',
          totalTimeouts: 3,
        },
        {
          pupilId: 203,
          pupilName: 'Lukas Berger',
          className: '4A',
          milestoneCount: 6,
          handledAt: 'invalid-date',
          handledByShort: null,
          handledByName: null,
          notes: null,
          totalTimeouts: 6,
        },
      ],
    };
    vi.mocked(getTimeoutEscalations).mockResolvedValue(payload);

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    expect(await screen.findByText('Maximilian Huber')).toBeInTheDocument();

    // Expand incident history
    await userEvent.click(screen.getByRole('button', { name: /Alle 3 Time-Outs ansehen/i }));

    expect(screen.getByText(/#1 Time-Out · von ZIA/)).toBeInTheDocument();
    expect(
      screen.getByText(/Arbeitsblatt Bruchrechnen S\. 14 fertigstellen/)
    ).toBeInTheDocument();
    expect(screen.getByText(/10\.12\.2026/)).toBeInTheDocument();

    // Null teacher and malformed date fall back safely without showing "Invalid Date"
    expect(screen.getByText(/#2 Time-Out · von Unbekannt/)).toBeInTheDocument();
    expect(screen.getByText(/Vokabelübung Unit 4 abschreiben/)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('Invalid Date');

    // Switch to handled tab
    await userEvent.click(screen.getByRole('button', { name: /Erledigte Vereinbarungen \(2\)/i }));

    expect(screen.getByText('Anna Gruber (3B)')).toBeInTheDocument();
    expect(screen.getByText('MED')).toBeInTheDocument();
    expect(screen.getByText('Nachholtermin Donnerstag 14:00 Uhr')).toBeInTheDocument();
    expect(screen.getByText(/05\.12\.2026/)).toBeInTheDocument();

    expect(screen.getByText('Lukas Berger (4A)')).toBeInTheDocument();
    expect(screen.getByText('Unbekannt')).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('Invalid Date');
  });

  it('isolates expand, note, and submit state across milestones 3 and 6 for the same pupil and clears the submitted note', async () => {
    const sharedHistory = [
      {
        id: 'to-1',
        sentAt: '2026-12-10T09:15:00.000Z',
        taskAssignment: 'Arbeitsblatt Bruchrechnen S. 14 fertigstellen',
        status: 'resolved',
        sentByShort: 'ZIA',
      },
    ];
    const twoMilestones: TimeoutEscalationsResponse = {
      totalPendingCount: 2,
      pendingEscalations: [
        {
          pupilId: 101,
          pupilName: 'Maximilian Huber',
          classId: 12,
          className: '2A',
          milestoneCount: 3,
          totalTimeouts: 6,
          timeoutsHistory: sharedHistory,
        },
        {
          pupilId: 101,
          pupilName: 'Maximilian Huber',
          classId: 12,
          className: '2A',
          milestoneCount: 6,
          totalTimeouts: 6,
          timeoutsHistory: sharedHistory,
        },
      ],
      handledEscalations: [],
    };
    const afterMilestone3Ack: TimeoutEscalationsResponse = {
      totalPendingCount: 1,
      pendingEscalations: [twoMilestones.pendingEscalations[1]!],
      handledEscalations: [
        {
          pupilId: 101,
          pupilName: 'Maximilian Huber',
          className: '2A',
          milestoneCount: 3,
          handledAt: '2026-12-11T10:00:00.000Z',
          handledByShort: 'MED',
          handledByName: 'Direktion (MED)',
          notes: 'Freitag 14:00 Uhr mit Mutter vereinbart',
          totalTimeouts: 6,
        },
      ],
    };

    let resolveAck!: (value: any) => void;
    vi.mocked(acknowledgeTimeoutEscalation).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAck = resolve;
        })
    );
    vi.mocked(getTimeoutEscalations)
      .mockResolvedValueOnce(twoMilestones)
      .mockResolvedValueOnce(afterMilestone3Ack);

    const onUpdated = vi.fn();
    render(<TimeoutEscalationModal onClose={vi.fn()} onUpdated={onUpdated} />);

    expect(await screen.findByText(/3\. Time-Out erreicht!/)).toBeInTheDocument();
    expect(screen.getByText(/6\. Time-Out erreicht!/)).toBeInTheDocument();

    // Expanding milestone 3 must NOT expand milestone 6
    const toggleButtons = screen.getAllByRole('button', { name: /Alle 6 Time-Outs ansehen/i });
    expect(toggleButtons).toHaveLength(2);
    await userEvent.click(toggleButtons[0]!);

    expect(screen.getAllByText('Protokoll aller bisherigen Time-Outs:')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Verlauf ausblenden/i })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Alle 6 Time-Outs ansehen/i })).toHaveLength(1);

    // Typing notes into milestone 3 and milestone 6 stays isolated
    const inputs = screen.getAllByPlaceholderText(/z\.B\. Nachholtermin Freitag/i);
    expect(inputs).toHaveLength(2);
    await userEvent.type(inputs[0]!, 'Freitag 14:00 Uhr mit Mutter vereinbart');
    await userEvent.type(inputs[1]!, 'Montag 15:00 Uhr mit Vater vereinbart');

    expect(inputs[0]).toHaveValue('Freitag 14:00 Uhr mit Mutter vereinbart');
    expect(inputs[1]).toHaveValue('Montag 15:00 Uhr mit Vater vereinbart');

    // Submitting milestone 3 only marks milestone 3 as submitting
    const submitButtons = screen.getAllByRole('button', {
      name: /Eltern verständigt & Nachholtermin vereinbart/i,
    });
    expect(submitButtons).toHaveLength(2);
    await userEvent.click(submitButtons[0]!);

    expect(acknowledgeTimeoutEscalation).toHaveBeenCalledWith(
      101,
      3,
      'Freitag 14:00 Uhr mit Mutter vereinbart'
    );
    expect(screen.getByRole('button', { name: /Speichere\.\.\./i })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /Eltern verständigt & Nachholtermin vereinbart/i })
    ).not.toBeDisabled();

    // Resolve acknowledge and verify milestone 6 note is still intact while milestone 3 is gone
    resolveAck({
      success: true,
      escalation: {
        id: 'esc-3',
        pupilId: 101,
        milestoneCount: 3,
        handledBy: 1,
        handledAt: '2026-12-11T10:00:00.000Z',
        notes: 'Freitag 14:00 Uhr mit Mutter vereinbart',
      },
    });

    await waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/3\. Time-Out erreicht!/)).toBeNull();
    expect(screen.getByText(/6\. Time-Out erreicht!/)).toBeInTheDocument();

    const remainingInput = screen.getByPlaceholderText(/z\.B\. Nachholtermin Freitag/i);
    expect(remainingInput).toHaveValue('Montag 15:00 Uhr mit Vater vereinbart');
  });

  it('clears the submitted milestone note from notesInput after acknowledgeTimeoutEscalation succeeds', async () => {
    const milestone3: TimeoutEscalationsResponse = {
      totalPendingCount: 1,
      pendingEscalations: [
        {
          pupilId: 101,
          pupilName: 'Maximilian Huber',
          classId: 12,
          className: '2A',
          milestoneCount: 3,
          totalTimeouts: 3,
          timeoutsHistory: [],
        },
      ],
      handledEscalations: [],
    };
    vi.mocked(getTimeoutEscalations).mockResolvedValue(milestone3);
    vi.mocked(acknowledgeTimeoutEscalation).mockResolvedValue({
      success: true,
      escalation: {
        id: 'esc-3',
        pupilId: 101,
        milestoneCount: 3,
        handledBy: 1,
        handledAt: '2026-12-11T10:00:00.000Z',
        notes: 'Eltern informiert',
      },
    });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    const input = await screen.findByPlaceholderText(/z\.B\. Nachholtermin Freitag/i);
    await userEvent.type(input, 'Eltern informiert');
    expect(input).toHaveValue('Eltern informiert');

    await userEvent.click(
      screen.getByRole('button', { name: /Eltern verständigt & Nachholtermin vereinbart/i })
    );

    await waitFor(() => expect(getTimeoutEscalations).toHaveBeenCalledTimes(2));
    expect(await screen.findByPlaceholderText(/z\.B\. Nachholtermin Freitag/i)).toHaveValue('');
  });

  it('exposes ARIA tablist, roving tabIndex, arrow-key navigation, and linked tabpanel', async () => {
    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText('Keine offenen Time-Out-Eskalationen!')).toBeInTheDocument()
    );

    const tablist = screen.getByRole('tablist', { name: 'Eskalationslisten' });
    expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('id', tabs[0]!.getAttribute('aria-controls'));
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0]!.id);

    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('tabindex', '0');
    expect(document.activeElement).toBe(tabs[1]);

    const handledPanel = screen.getByRole('tabpanel');
    expect(handledPanel).toHaveAttribute('id', tabs[1]!.getAttribute('aria-controls'));
    expect(handledPanel).toHaveAttribute('aria-labelledby', tabs[1]!.id);
  });
});
