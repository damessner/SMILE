import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TimeoutEscalationModal,
  datetimeLocalToIso,
  isoToViennaDatetimeLocal,
} from './TimeoutEscalationModal';
import { getTimeoutEscalations, updateTimeoutEscalation } from '../services/api';

vi.mock('../services/api', () => ({
  getTimeoutEscalations: vi.fn(),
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
          logContactAttempt: false,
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

  it('preserves dirty card inputs and keeps modal mounted when smile:timeouts-updated fires', async () => {
    const initialEscalation = {
      id: 'esc-10',
      pupilId: 10,
      pupilName: 'Lukas Berger',
      classId: 3,
      className: '2A',
      milestoneCount: 3,
      totalTimeouts: 3,
      status: 'open' as const,
      contactChannel: null,
      contactAttempts: 0,
      scheduledFor: null,
      notes: null,
      updatedAt: '2026-12-11T09:00:00.000Z',
      timeoutsHistory: [],
    };

    vi.mocked(getTimeoutEscalations)
      .mockResolvedValueOnce({
        pendingEscalations: [initialEscalation],
        handledEscalations: [],
        totalPendingCount: 1,
      })
      .mockResolvedValueOnce({
        pendingEscalations: [initialEscalation],
        handledEscalations: [],
        totalPendingCount: 1,
      });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    expect(await screen.findByText('Lukas Berger')).toBeInTheDocument();

    const channelSelect = screen.getByLabelText('Kontaktkanal') as HTMLSelectElement;
    const scheduleInput = screen.getByLabelText('Nachholtermin') as HTMLInputElement;
    const notesInput = screen.getByLabelText('Notizen') as HTMLInputElement;

    await userEvent.selectOptions(channelSelect, 'phone');
    fireEvent.change(scheduleInput, { target: { value: '2026-12-15T14:00' } });
    await userEvent.type(notesInput, 'Mutter ruft heute Nachmittag zurück');

    await act(async () => {
      window.dispatchEvent(new CustomEvent('smile:timeouts-updated'));
    });

    await waitFor(() => expect(getTimeoutEscalations).toHaveBeenCalledTimes(2));

    expect(screen.queryByText('Lade Time-Out-Eskalationen...')).toBeNull();
    expect(channelSelect.value).toBe('phone');
    expect(scheduleInput.value).toBe('2026-12-15T14:00');
    expect(notesInput.value).toBe('Mutter ruft heute Nachmittag zurück');
    expect(screen.queryByRole('button', { name: 'Übernehmen' })).toBeNull();
  });

  it('shows inline background-sync notice with Übernehmen when a dirty card changes on the server', async () => {
    vi.mocked(getTimeoutEscalations)
      .mockResolvedValueOnce({
        pendingEscalations: [
          {
            id: 'esc-10',
            pupilId: 10,
            pupilName: 'Lukas Berger',
            classId: 3,
            className: '2A',
            milestoneCount: 3,
            totalTimeouts: 3,
            status: 'contact_pending',
            contactChannel: 'phone',
            contactAttempts: 1,
            parentContactedAt: '2026-12-11T09:15:00.000Z',
            scheduledFor: '2026-12-15T13:00:00.000Z',
            notes: 'Erster Kontakt',
            updatedAt: '2026-12-11T09:15:00.000Z',
            timeoutsHistory: [],
          },
        ],
        handledEscalations: [],
        totalPendingCount: 1,
      })
      .mockResolvedValueOnce({
        pendingEscalations: [
          {
            id: 'esc-10',
            pupilId: 10,
            pupilName: 'Lukas Berger',
            classId: 3,
            className: '2A',
            milestoneCount: 3,
            totalTimeouts: 3,
            status: 'scheduled',
            contactChannel: 'email',
            contactAttempts: 2,
            parentContactedAt: '2026-12-11T10:00:00.000Z',
            scheduledFor: '2026-12-16T14:00:00.000Z',
            notes: 'Von Kollegin aktualisiert',
            updatedAt: '2026-12-11T10:00:00.000Z',
            timeoutsHistory: [],
          },
        ],
        handledEscalations: [],
        totalPendingCount: 1,
      });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'In Bearbeitung (1)' })).toBeInTheDocument()
    );
    await userEvent.click(screen.getByRole('tab', { name: 'In Bearbeitung (1)' }));

    const notesInput = screen.getByLabelText('Notizen') as HTMLInputElement;
    await userEvent.clear(notesInput);
    await userEvent.type(notesInput, 'Meine ungespeicherte Notiz');

    await act(async () => {
      window.dispatchEvent(new CustomEvent('smile:timeouts-updated'));
    });

    await waitFor(() =>
      expect(
        screen.getByText('Im Hintergrund aktualisiert – ungespeicherte Eingaben bleiben erhalten.')
      ).toBeInTheDocument()
    );

    // Local dirty draft remains intact until Übernehmen is clicked.
    expect(notesInput.value).toBe('Meine ungespeicherte Notiz');

    await userEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));

    expect(notesInput.value).toBe('Von Kollegin aktualisiert');
    expect((screen.getByLabelText('Kontaktkanal') as HTMLSelectElement).value).toBe('email');
    expect((screen.getByLabelText('Nachholtermin') as HTMLInputElement).value).toBe(
      '2026-12-16T15:00'
    );
    expect(screen.queryByRole('button', { name: 'Übernehmen' })).toBeNull();
  });

  it('preserves unsaved edits on another expanded card when saving one card', async () => {
    const lukas = {
      id: 'esc-10',
      pupilId: 10,
      pupilName: 'Lukas Berger',
      classId: 3,
      className: '2A',
      milestoneCount: 3,
      totalTimeouts: 3,
      status: 'contact_pending' as const,
      contactChannel: 'phone' as const,
      contactAttempts: 1,
      parentContactedAt: '2026-12-11T09:15:00.000Z',
      scheduledFor: null,
      notes: 'Lukas Alt',
      updatedAt: '2026-12-11T09:15:00.000Z',
      timeoutsHistory: [],
    };
    const sofia = {
      id: 'esc-11',
      pupilId: 11,
      pupilName: 'Sofia Gruber',
      classId: 4,
      className: '3B',
      milestoneCount: 3,
      totalTimeouts: 3,
      status: 'contact_pending' as const,
      contactChannel: 'email' as const,
      contactAttempts: 1,
      parentContactedAt: '2026-12-11T08:00:00.000Z',
      scheduledFor: null,
      notes: 'Sofia Alt',
      updatedAt: '2026-12-11T08:00:00.000Z',
      timeoutsHistory: [],
    };

    vi.mocked(getTimeoutEscalations)
      .mockResolvedValueOnce({
        pendingEscalations: [lukas, sofia],
        handledEscalations: [],
        totalPendingCount: 2,
      })
      .mockResolvedValueOnce({
        pendingEscalations: [
          { ...lukas, notes: 'Lukas Neu', updatedAt: '2026-12-11T10:30:00.000Z' },
          sofia,
        ],
        handledEscalations: [],
        totalPendingCount: 2,
      });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'In Bearbeitung (2)' })).toBeInTheDocument()
    );
    await userEvent.click(screen.getByRole('tab', { name: 'In Bearbeitung (2)' }));

    // Expand second card (Sofia) while first card (Lukas) is already expanded.
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));

    const lukasSection = screen.getByText('Lukas Berger').closest('section')!;
    const sofiaSection = screen.getByText('Sofia Gruber').closest('section')!;

    const lukasNotes = within(lukasSection).getByLabelText('Notizen') as HTMLInputElement;
    const sofiaNotes = within(sofiaSection).getByLabelText('Notizen') as HTMLInputElement;

    await userEvent.clear(lukasNotes);
    await userEvent.type(lukasNotes, 'Lukas Neu');
    await userEvent.clear(sofiaNotes);
    await userEvent.type(sofiaNotes, 'Sofia Entwurf bleibt erhalten');

    await userEvent.click(within(lukasSection).getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(getTimeoutEscalations).toHaveBeenCalledTimes(2));

    expect(lukasNotes.value).toBe('Lukas Neu');
    expect(sofiaNotes.value).toBe('Sofia Entwurf bleibt erhalten');
  });

  it('separates Speichern (logContactAttempt: false) from + Kontaktversuch (logContactAttempt: true) and disables + Kontaktversuch without a channel', async () => {
    vi.mocked(getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [
        {
          id: 'esc-20',
          pupilId: 20,
          pupilName: 'Jonas Kral',
          classId: 5,
          className: '4A',
          milestoneCount: 3,
          totalTimeouts: 3,
          status: 'contact_pending',
          contactChannel: null,
          contactAttempts: 1,
          parentContactedAt: '2026-12-11T09:15:00.000Z',
          scheduledFor: null,
          notes: 'Initiale Notiz',
          updatedAt: '2026-12-11T09:15:00.000Z',
          timeoutsHistory: [],
        },
      ],
      handledEscalations: [],
      totalPendingCount: 1,
    });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'In Bearbeitung (1)' })).toBeInTheDocument()
    );
    await userEvent.click(screen.getByRole('tab', { name: 'In Bearbeitung (1)' }));

    const logAttemptBtn = screen.getByRole('button', { name: '+ Kontaktversuch' });
    const saveBtn = screen.getByRole('button', { name: 'Speichern' });

    // Disabled until a Kontaktkanal is selected.
    expect(logAttemptBtn).toBeDisabled();

    await userEvent.selectOptions(screen.getByLabelText('Kontaktkanal'), 'phone');
    expect(logAttemptBtn).toBeEnabled();

    await userEvent.click(saveBtn);
    await waitFor(() =>
      expect(updateTimeoutEscalation).toHaveBeenLastCalledWith(
        expect.objectContaining({
          pupilId: 20,
          milestoneCount: 3,
          contactChannel: 'phone',
          logContactAttempt: false,
        })
      )
    );

    await userEvent.selectOptions(screen.getByLabelText('Kontaktkanal'), 'phone');
    await userEvent.click(logAttemptBtn);
    await waitFor(() =>
      expect(updateTimeoutEscalation).toHaveBeenLastCalledWith(
        expect.objectContaining({
          pupilId: 20,
          milestoneCount: 3,
          contactChannel: 'phone',
          logContactAttempt: true,
        })
      )
    );
  });

  it('round-trips isoToViennaDatetimeLocal and datetimeLocalToIso across CET (winter) and CEST (summer) offsets', () => {
    // Winter: CET (UTC+1) -> 13:00Z is 14:00 Vienna wall-clock
    const winterIso = '2026-12-15T13:00:00.000Z';
    const winterLocal = isoToViennaDatetimeLocal(winterIso);
    expect(winterLocal).toBe('2026-12-15T14:00');
    expect(datetimeLocalToIso(winterLocal)).toBe(winterIso);

    // Summer: CEST (UTC+2) -> 12:00Z is 14:00 Vienna wall-clock
    const summerIso = '2026-07-15T12:00:00.000Z';
    const summerLocal = isoToViennaDatetimeLocal(summerIso);
    expect(summerLocal).toBe('2026-07-15T14:00');
    expect(datetimeLocalToIso(summerLocal)).toBe(summerIso);

    // Midnight boundary in CET
    const midnightIso = '2026-01-10T23:00:00.000Z';
    const midnightLocal = isoToViennaDatetimeLocal(midnightIso);
    expect(midnightLocal).toBe('2026-01-11T00:00');
    expect(datetimeLocalToIso(midnightLocal)).toBe(midnightIso);

    // Invalid / empty inputs
    expect(datetimeLocalToIso('')).toBeNull();
    expect(datetimeLocalToIso('2026-02-30T10:00')).toBeNull();
    expect(datetimeLocalToIso('not-a-date')).toBeNull();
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

  it('closes immediately when no escalation drafts are dirty and guards dismissal when dirtyKeys is non-empty', async () => {
    const onCloseClean = vi.fn();
    const { unmount } = render(<TimeoutEscalationModal onClose={onCloseClean} />);

    await waitFor(() =>
      expect(screen.getByText('Keine offenen Time-Out-Eskalationen!')).toBeInTheDocument(),
    );

    await userEvent.keyboard('{Escape}');
    expect(onCloseClean).toHaveBeenCalledTimes(1);
    unmount();

    const onCloseDirty = vi.fn();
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
      handledEscalations: [],
      totalPendingCount: 1,
    });

    render(<TimeoutEscalationModal onClose={onCloseDirty} />);
    await screen.findByText('Lukas Berger');

    const notesInput = screen.getByLabelText('Notizen');
    await userEvent.type(notesInput, 'Eltern telefonisch kontaktiert');

    // Escape shows inline discard banner instead of closing
    await userEvent.keyboard('{Escape}');
    expect(onCloseDirty).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Änderungen verwerfen?')).toBeInTheDocument();

    // Weiter bearbeiten keeps the unsaved draft
    await userEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    expect(screen.queryByText('Ungespeicherte Änderungen verwerfen?')).toBeNull();
    expect(notesInput).toHaveValue('Eltern telefonisch kontaktiert');

    // Footer Schließen shows banner; Entwurf verwerfen closes modal
    const closeButtons = screen.getAllByRole('button', { name: 'Schließen' });
    await userEvent.click(closeButtons[closeButtons.length - 1]!);
    expect(screen.getByText('Ungespeicherte Änderungen verwerfen?')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(onCloseDirty).toHaveBeenCalledTimes(1);
  });

  it('exposes aria-current="step" and sr-only status text in LifecycleStepper across open, in-progress, and completed cards', async () => {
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
        {
          id: 'esc-11',
          pupilId: 11,
          pupilName: 'Sofia Gruber',
          classId: 4,
          className: '3B',
          milestoneCount: 3,
          totalTimeouts: 3,
          status: 'contact_pending',
          contactChannel: 'phone',
          contactAttempts: 1,
          parentContactedAt: '2026-12-11T09:15:00.000Z',
          timeoutsHistory: [],
        },
        {
          id: 'esc-12',
          pupilId: 12,
          pupilName: 'Jonas Kral',
          classId: 5,
          className: '4A',
          milestoneCount: 3,
          totalTimeouts: 3,
          status: 'scheduled',
          contactChannel: 'email',
          contactAttempts: 1,
          parentContactedAt: '2026-12-11T09:15:00.000Z',
          scheduledFor: '2026-12-15T13:00:00.000Z',
          timeoutsHistory: [],
        },
      ],
      handledEscalations: [
        {
          id: 'esc-13',
          pupilId: 13,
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
      totalPendingCount: 3,
    });

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    // Open card: Elternkontakt is active, Nachholtermin and Abgeschlossen are idle
    const openSection = (await screen.findByText('Lukas Berger')).closest('section')!;
    const openStepper = within(openSection).getByRole('list', { name: 'Eskalationsfortschritt' });
    const openSteps = within(openStepper).getAllByRole('listitem');
    expect(openSteps).toHaveLength(3);
    expect(openSteps[0]).toHaveAttribute('aria-current', 'step');
    expect(openSteps[0]).toHaveTextContent('Elternkontakt: Aktueller Schritt');
    expect(openSteps[1]).not.toHaveAttribute('aria-current');
    expect(openSteps[1]).toHaveTextContent('Nachholtermin: Ausstehend');
    expect(openSteps[2]).not.toHaveAttribute('aria-current');
    expect(openSteps[2]).toHaveTextContent('Abgeschlossen: Ausstehend');

    // In-progress cards (contact_pending & scheduled): Elternkontakt done, Nachholtermin active, Abgeschlossen idle
    await userEvent.click(screen.getByRole('tab', { name: 'In Bearbeitung (2)' }));

    for (const pupilName of ['Sofia Gruber', 'Jonas Kral']) {
      const cardSection = screen.getByText(pupilName).closest('section')!;
      const stepper = within(cardSection).getByRole('list', { name: 'Eskalationsfortschritt' });
      const steps = within(stepper).getAllByRole('listitem');
      expect(steps).toHaveLength(3);
      expect(steps[0]).not.toHaveAttribute('aria-current');
      expect(steps[0]).toHaveTextContent('Elternkontakt: Abgeschlossen');
      expect(steps[1]).toHaveAttribute('aria-current', 'step');
      expect(steps[1]).toHaveTextContent('Nachholtermin: Aktueller Schritt');
      expect(steps[2]).not.toHaveAttribute('aria-current');
      expect(steps[2]).toHaveTextContent('Abgeschlossen: Ausstehend');
    }

    // Completed card: no step has aria-current, all steps expose completed status without duplicating "Abgeschlossen"
    await userEvent.click(screen.getByRole('tab', { name: 'Erledigt (1)' }));
    const completedSection = screen.getByText('Mia Hofbauer').closest('section')!;
    const completedStepper = within(completedSection).getByRole('list', {
      name: 'Eskalationsfortschritt',
    });
    const completedSteps = within(completedStepper).getAllByRole('listitem');
    expect(completedSteps).toHaveLength(3);
    expect(completedSteps[0]).not.toHaveAttribute('aria-current');
    expect(completedSteps[0]).toHaveTextContent('Elternkontakt: Abgeschlossen');
    expect(completedSteps[1]).not.toHaveAttribute('aria-current');
    expect(completedSteps[1]).toHaveTextContent('Nachholtermin: Abgeschlossen');
    expect(completedSteps[2]).not.toHaveAttribute('aria-current');
    expect(completedSteps[2]).toHaveTextContent('Abgeschlossen: Erledigt');
    expect(completedSteps[2]).not.toHaveTextContent('Abgeschlossen: Abgeschlossen');
  });
});
