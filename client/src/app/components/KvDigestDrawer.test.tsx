import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KvDigestDrawer } from './KvDigestDrawer';

const getClassCardsMock = vi.fn();

vi.mock('../../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/api')>();
  return {
    ...actual,
    getClassCards: (...args: unknown[]) => getClassCardsMock(...args),
  };
});

describe('KvDigestDrawer', () => {
  const now = new Date();
  const todayIso = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    10,
    42,
    0,
  ).toISOString();
  const todayEarlierIso = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    9,
    15,
    0,
  ).toISOString();
  const threeDaysAgoIso = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();

  beforeEach(() => {
    vi.clearAllMocks();
    getClassCardsMock.mockResolvedValue([
      {
        id: 'card-1',
        pupil_id: 1,
        class_id: 3,
        teacher_id: 10,
        teacher_short: 'MA',
        teacher_name: 'M. Anton',
        card_type: 'yellow',
        tag_label: 'Unterrichtsstörung',
        note: 'Wiederholtes Dazwischenreden.',
        created_at: todayIso,
      },
      {
        id: 'card-2',
        pupil_id: 2,
        class_id: 3,
        teacher_id: 11,
        teacher_short: 'EN',
        teacher_name: 'E. Novak',
        card_type: 'red',
        tag_label: 'Regelverstoß',
        note: 'Arbeitsverweigerung.',
        created_at: todayEarlierIso,
      },
      {
        id: 'card-3',
        pupil_id: 1,
        class_id: 3,
        teacher_id: 12,
        teacher_short: 'DE',
        teacher_name: 'D. Eberl',
        card_type: 'green',
        tag_label: 'Hilfsbereitschaft',
        note: 'Mitschüler unterstützt.',
        created_at: threeDaysAgoIso,
      },
    ]);
  });

  it('renders yellow alerts, read-only escalations, and filterable chronological feed', async () => {
    const onJumpToPupil = vi.fn();
    const onClose = vi.fn();

    render(
      <KvDigestDrawer
        isOpen={true}
        currentClass={{ id: 3, name: '3a', grade: 3, isKv: true }}
        pupils={[
          {
            id: 1,
            classId: 3,
            fullName: 'Lukas Gruber',
            isArchived: false,
            evaluations: [],
            cards: [],
            greenCardCount: 0,
            yellowCardCount: 2,
          },
          {
            id: 2,
            classId: 3,
            fullName: 'Jonas Weber',
            isArchived: false,
            evaluations: [],
            cards: [],
            greenCardCount: 0,
            yellowCardCount: 0,
          },
        ]}
        yellowAlerts={[
          { pupil_id: 1, pupil_name: 'Lukas Gruber', class_id: 3, class_name: '3a', yellow_count: 2 },
          { pupil_id: 99, pupil_name: 'Other Class', class_id: 9, class_name: '4b', yellow_count: 3 },
        ]}
        escalations={{
          totalPendingCount: 1,
          readOnly: true,
          pendingEscalations: [
            {
              pupilId: 2,
              pupilName: 'Jonas Weber',
              classId: 3,
              className: '3a',
              milestoneCount: 3,
              totalTimeouts: 3,
              status: 'contact_pending',
              handledByShort: 'SLC',
              handledByName: 'M. Berg',
              timeoutsHistory: [],
            },
          ],
          handledEscalations: [],
        }}
        onClose={onClose}
        onJumpToPupil={onJumpToPupil}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('KV-Übersicht · Klasse 3a')).toBeInTheDocument();

    // Section 1: Yellow alerts scoped to class 3a only
    expect(screen.getByText('Lukas Gruber: 2 Gelbe Karten')).toBeInTheDocument();
    expect(screen.queryByText(/Other Class/)).toBeNull();

    // Jump to pupil callback
    fireEvent.click(screen.getByRole('button', { name: 'Zum Schüler' }));
    expect(onJumpToPupil).toHaveBeenCalledWith(1, 'Lukas Gruber', 3);

    // Section 2: Read-only escalation
    expect(screen.getByText('Time-Out-Eskalationen (Schreibgeschützt)')).toBeInTheDocument();
    expect(screen.getByText(/3\. Time-Out · In Bearbeitung \(SL: SLC\)/)).toBeInTheDocument();

    // Section 3: Feed loads from GET /api/cards/class/:classId
    await waitFor(() => expect(getClassCardsMock).toHaveBeenCalledWith(3));
    expect(await screen.findByText('Unterrichtsstörung')).toBeInTheDocument();
    expect(screen.getByText('Wiederholtes Dazwischenreden.')).toBeInTheDocument();
    expect(screen.getByText('MA')).toBeInTheDocument();
    // 3-day-old card hidden under "Heute"
    expect(screen.queryByText('Hilfsbereitschaft')).toBeNull();

    // Switching to "7 Tage" reveals the 3-day-old green card
    fireEvent.click(screen.getByRole('button', { name: '7 Tage' }));
    expect(screen.getByText('Hilfsbereitschaft')).toBeInTheDocument();

    // Filtering by "Gelb" shows only yellow cards
    fireEvent.click(screen.getByRole('button', { name: 'Gelb' }));
    expect(screen.getByText('Unterrichtsstörung')).toBeInTheDocument();
    expect(screen.queryByText('Regelverstoß')).toBeNull();
    expect(screen.queryByText('Hilfsbereitschaft')).toBeNull();
  });
});
