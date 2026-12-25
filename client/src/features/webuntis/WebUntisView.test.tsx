import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { WebUntisView, type WebUntisShellState } from './WebUntisView';
import { ConfirmProvider } from '../../components/ConfirmDialog';
import * as api from '../../services/api';

vi.mock('../../services/api', () => ({
  getWebUntisStatus: vi.fn(),
  getWebUntisAccount: vi.fn(),
  connectWebUntisAccount: vi.fn(),
  disconnectWebUntisAccount: vi.fn(),
  getWebUntisTimetable: vi.fn(),
  saveWebUntisTeachingContent: vi.fn(),
  getWebUntisAbsences: vi.fn(),
  getWebUntisEvents: vi.fn(),
  createWebUntisEvent: vi.fn(),
  getClassPupils: vi.fn(),
  getWebUntisOutbox: vi.fn(),
  retryWebUntisOutbox: vi.fn(),
}));

const mockClass = {
  id: 430,
  name: '1B',
  grade: 1,
};

function getTestMonday() {
  const d = new Date();
  const day = d.getDay();
  const diffToMonday = day === 0 ? 1 : day === 6 ? 2 : 1 - day;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, '0');
  const dd = String(monday.getDate()).padStart(2, '0');
  return {
    dateInt: Number(`${y}${m}${dd}`),
    dateStr: `${y}-${m}-${dd}`,
  };
}

describe('WebUntisView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getWebUntisStatus).mockResolvedValue({
      connected: true,
      environment: 'production',
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      account: 'service',
    });
    vi.mocked(api.getWebUntisAccount).mockResolvedValue({
      connected: false,
    });
    vi.mocked(api.getWebUntisTimetable).mockResolvedValue({
      lessons: [
        {
          id: 501,
          date: getTestMonday().dateInt,
          startTime: 800,
          endTime: 850,
          classes: [{ id: 430, name: '1B' }],
          teachers: [{ id: 10, name: 'SCHUSO' }],
          subjects: [{ id: 1, name: 'D' }],
          rooms: [{ id: 1, name: 'R101' }],
          lessonText: 'Grammatik Grundlagen',
          hasTeachingContent: true,
          missingTeachingContent: false,
          missingAttendance: false,
          attendanceChecked: true,
          status: 'regular',
        },
      ],
    });
    vi.mocked(api.getWebUntisAbsences).mockResolvedValue({
      absences: [
        {
          id: 601,
          studentId: 77,
          studentName: 'Max Mustermann',
          className: '1B',
          startTime: '08:00',
          endTime: '13:00',
          startDate: '2026-11-08',
          endDate: '2026-11-08',
          reason: 'Krankheit',
          excused: true,
        },
      ],
    });
    vi.mocked(api.getWebUntisEvents).mockResolvedValue({
      events: [
        {
          id: 701,
          studentId: 77,
          studentName: 'Max Mustermann',
          className: '1B',
          categoryId: 2,
          categoryName: 'Verhalten',
          date: 20261108,
          time: 815,
          text: '[Gelbe Karte] Unterricht gestört',
          syncedFromSmile: true,
        },
      ],
    });
    vi.mocked(api.getClassPupils).mockResolvedValue([]);
    vi.mocked(api.getWebUntisOutbox).mockResolvedValue({
      items: [],
      pendingCount: 0,
      failedCount: 0,
    });
    vi.mocked(api.retryWebUntisOutbox).mockResolvedValue({
      success: true,
      queued: false,
      requeued: 0,
    });
  });

  it('renders WebUntis integration header and lessons tab', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    expect(await screen.findByText('WebUntis-Integration')).toBeInTheDocument();
    expect(screen.getByText('Stundenplan & Lehrstoff')).toBeInTheDocument();
    expect(screen.getByText('Abwesenheiten')).toBeInTheDocument();
    expect(screen.getByText('Klassenbuch & Disziplinar')).toBeInTheDocument();

    // Check lesson rendered
    expect(await screen.findByDisplayValue('Grammatik Grundlagen')).toBeInTheDocument();
  });

  it('renders connect wizard button and banner when account is not connected', async () => {
    render(
      <ConfirmProvider>
        <WebUntisView
          currentClass={mockClass}
          classes={[mockClass]}
          pupils={[]}
        />
      </ConfirmProvider>,
    );

    expect(await screen.findByText('Eigenes WebUntis-Konto verknüpfen')).toBeInTheDocument();
    expect(screen.getByText('Eigenes WebUntis-Konto noch nicht verknüpft')).toBeInTheDocument();
    expect(screen.getByText('Jetzt verknüpfen')).toBeInTheDocument();

    // Clicking button opens modal
    const connectBtn = screen.getByRole('button', { name: 'Eigenes WebUntis-Konto verknüpfen' });
    fireEvent.click(connectBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Verbindung testen & verknüpfen')).toBeInTheDocument();
  });

  it('renders teacher short code when personal account is connected', async () => {
    vi.mocked(api.getWebUntisAccount).mockResolvedValue({
      connected: true,
      account: {
        username: 'OFJ',
        teacherShort: 'OFJ',
        school: 'ms-telfs',
        server: 'ms-telfs.webuntis.com',
        authMethod: 'password',
        lastVerifiedAt: new Date().toISOString(),
      },
    });

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    expect(await screen.findByText('WebUntis: OFJ')).toBeInTheDocument();
    // Banner should not be shown when connected
    expect(screen.queryByText('Eigenes WebUntis-Konto noch nicht verknüpft')).not.toBeInTheDocument();
  });

  it('displays status badges for missing Lehrstoff and missing attendance', async () => {
    vi.mocked(api.getWebUntisTimetable).mockResolvedValue({
      lessons: [
        {
          id: 502,
          date: getTestMonday().dateInt,
          startTime: 855,
          endTime: 945,
          classes: [{ id: 430, name: '1B' }],
          teachers: [{ id: 10, name: 'SCHUSO' }],
          subjects: [{ id: 2, name: 'M' }],
          rooms: [{ id: 1, name: 'R101' }],
          lessonText: '',
          hasTeachingContent: false,
          missingTeachingContent: true,
          missingAttendance: true,
          attendanceChecked: false,
          status: 'regular',
        },
      ],
    });

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    // Summary chips + accessible day-header StatusIndicator labels
    const missingLehrstoffLabels = await screen.findAllByText('1x Lehrstoff fehlt');
    expect(missingLehrstoffLabels.length).toBeGreaterThanOrEqual(2);
    const missingAttendanceLabels = screen.getAllByText('1x Anwesenheit fehlt');
    expect(missingAttendanceLabels.length).toBeGreaterThanOrEqual(2);

    // Card badges
    expect(screen.getByText('Lehrstoff fehlt')).toBeInTheDocument();
    const missingAttendanceBadge = screen.getByRole('button', { name: /^Anwesenheit fehlt$/ });
    expect(missingAttendanceBadge).toBeInTheDocument();

    // Clicking missing attendance navigates to absences tab
    fireEvent.click(missingAttendanceBadge);
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: new RegExp(`Abwesenheiten am ${getTestMonday().dateStr}`),
      }),
    ).toBeInTheDocument();
  });

  it('switches to absences tab and displays absent pupils', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    const absencesTab = screen.getByText('Abwesenheiten');
    fireEvent.click(absencesTab);

    expect(await screen.findByText('Max Mustermann')).toBeInTheDocument();
    expect(screen.getByText('Krankheit')).toBeInTheDocument();
    expect(screen.getByText('Entschuldigt')).toBeInTheDocument();
  });

  it('switches to events tab and displays auto-synced card entries', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    const eventsTab = screen.getByText('Klassenbuch & Disziplinar');
    fireEvent.click(eventsTab);

    expect(await screen.findByText(/Gelbe Karte \(SMILE\)/)).toBeInTheDocument();
    expect(screen.getByText('[Gelbe Karte] Unterricht gestört')).toBeInTheDocument();
  });

  it('renders 5-day school week calendar and allows shifting weeks', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    expect(await screen.findByText('Wochen-Kalender')).toBeInTheDocument();
    expect(screen.getByText('Tages-Liste')).toBeInTheDocument();

    // 5 day column headers
    expect(screen.getByText('Montag')).toBeInTheDocument();
    expect(screen.getByText('Dienstag')).toBeInTheDocument();
    expect(screen.getByText('Mittwoch')).toBeInTheDocument();
    expect(screen.getByText('Donnerstag')).toBeInTheDocument();
    expect(screen.getByText('Freitag')).toBeInTheDocument();

    // Next week navigation
    const nextWeekBtn = screen.getByTitle('Nächste Schulwoche');
    fireEvent.click(nextWeekBtn);

    await waitFor(() => {
      expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(2);
    });
  });

  it('sends the lesson class and date when saving Lehrstoff', async () => {
    vi.mocked(api.saveWebUntisTeachingContent).mockResolvedValue({ success: true });

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    const input = await screen.findByDisplayValue('Grammatik Grundlagen');
    expect(input).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Lehrstoff in WebUntis speichern'));

    await waitFor(() => {
      expect(api.saveWebUntisTeachingContent).toHaveBeenCalledWith(
        501,
        430,
        getTestMonday().dateStr,
        'Grammatik Grundlagen',
      );
    });
  });

  it('does not write to WebUntis while Lehrstoff is only being typed', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    const input = await screen.findByDisplayValue('Grammatik Grundlagen');
    fireEvent.change(input, { target: { value: 'Noch nicht gespeichert' } });

    // Typing only updates local state. The WebUntis write happens on the
    // explicit save button, never on change/blur.
    expect(api.saveWebUntisTeachingContent).not.toHaveBeenCalled();
  });

  it('shows an error banner instead of claiming an empty timetable on failure', async () => {
    vi.mocked(api.getWebUntisTimetable).mockRejectedValueOnce(
      new Error('WebUntis ist nicht erreichbar.'),
    );

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    expect(await screen.findByText('WebUntis ist nicht erreichbar.')).toBeInTheDocument();
    expect(screen.queryByText('Keine Stunden für diesen Zeitraum gefunden.')).not.toBeInTheDocument();
  });

  it('renders duty slots (SPR, Aufsicht) with badges and no Lehrstoff input, collapsing coincident slots', async () => {
    vi.mocked(api.getWebUntisTimetable).mockResolvedValueOnce({
      lessons: [
        {
          id: 601,
          date: getTestMonday().dateInt,
          startTime: 1145,
          endTime: 1235,
          classes: [{ id: 101, name: '1A' }],
          teachers: [{ id: 10, name: 'MED' }],
          subjects: [{ id: 70, name: 'SPR' }],
          rooms: [{ id: 12, name: 'Konferenzzimmer' }],
          hasTeachingContent: false,
          missingTeachingContent: false,
          missingAttendance: false,
          attendanceChecked: null,
          status: 'regular',
          isDuty: true,
          dutyType: 'office_hour',
        },
        {
          id: 602,
          date: getTestMonday().dateInt,
          startTime: 1145,
          endTime: 1235,
          classes: [{ id: 102, name: '1B' }],
          teachers: [{ id: 10, name: 'MED' }],
          subjects: [{ id: 70, name: 'SPR' }],
          rooms: [{ id: 12, name: 'Konferenzzimmer' }],
          hasTeachingContent: false,
          missingTeachingContent: false,
          missingAttendance: false,
          attendanceChecked: null,
          status: 'regular',
          isDuty: true,
          dutyType: 'office_hour',
        },
      ],
    });

    render(
      <WebUntisView
        currentClass={null}
        classes={[]}
        pupils={[]}
      />,
    );

    // Shows duty badge
    expect(await screen.findByText('Sprechstunde')).toBeInTheDocument();
    // Classes are merged together in the collapsed duty card
    expect(screen.getByText('1A, 1B')).toBeInTheDocument();
    // Does not show Lehrstoff fehlt or Lehrstoff input
    expect(screen.queryByText('Lehrstoff fehlt')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Thema / Lehrstoff...')).not.toBeInTheDocument();
    expect(screen.queryByText('Anwesenheit fehlt')).not.toBeInTheDocument();
  });

  it('filters out MM (Mittleres Management) from the timetable', async () => {
    vi.mocked(api.getWebUntisTimetable).mockResolvedValueOnce({
      lessons: [
        {
          id: 701,
          date: getTestMonday().dateInt,
          startTime: 1145,
          endTime: 1235,
          classes: [{ id: 101, name: '1A' }],
          teachers: [{ id: 10, name: 'MED' }],
          subjects: [{ id: 61, name: 'MM' }],
          rooms: [{ id: 12, name: 'Direktion' }],
          status: 'regular',
        },
      ],
    });

    render(
      <WebUntisView
        currentClass={null}
        classes={[]}
        pupils={[]}
      />,
    );

    // MM is not displayed anywhere in the timetable
    expect(screen.queryByText('MM')).not.toBeInTheDocument();
    expect(screen.queryByText('Mittleres Management')).not.toBeInTheDocument();
  });

  it('loads matching class pupils when opening the event modal for a different filtered class', async () => {
    const class2A = { id: 440, name: '2A', grade: 2 };
    vi.mocked(api.getClassPupils).mockResolvedValueOnce({
      pupils: [
        {
          id: 88,
          classId: 440,
          fullName: 'Anna Beispiel',
          isSubmitted: false,
          ratings: {},
        },
      ],
    });

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass, class2A]}
        pupils={[{ id: 77, classId: 430, fullName: 'Max Mustermann', isSubmitted: false, ratings: {} } as any]}
      />,
    );

    const filterSelect = await screen.findByDisplayValue('Alle meine Klassen & Stunden');
    fireEvent.change(filterSelect, { target: { value: '440' } });

    fireEvent.click(screen.getByText('Klassenbuch & Disziplinar'));
    fireEvent.click(await screen.findByText('Neuer Eintrag'));

    await waitFor(() => {
      expect(api.getClassPupils).toHaveBeenCalledWith(440);
    });
    expect(await screen.findByRole('option', { name: 'Anna Beispiel' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Max Mustermann' })).not.toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('shows failed outbox entries and retries them on button click', async () => {
    vi.mocked(api.getWebUntisAccount).mockResolvedValue({
      connected: true,
      account: {
        username: 'teacher',
        teacherShort: 'SCH',
        school: 'ms-telfs',
        server: 'ms-telfs.webuntis.com',
        authMethod: 'password',
        lastVerifiedAt: '2026-11-14T00:00:00Z',
      },
    });
    vi.mocked(api.getWebUntisOutbox)
      .mockResolvedValueOnce({
        items: [
          {
            id: 'ob-1',
            kind: 'classreg_event',
            status: 'failed',
            attempts: 5,
            maxAttempts: 5,
            lastError: 'WebUntis timeout',
            nextAttemptAt: '2026-11-14T00:00:00Z',
            createdAt: '2026-11-14T00:00:00Z',
            date: '2026-11-14',
            time: '08:15',
            eventKind: 'red',
            text: '[Rote Karte]',
          },
        ],
        pendingCount: 0,
        failedCount: 1,
      })
      .mockResolvedValueOnce({ items: [], pendingCount: 0, failedCount: 0 });
    vi.mocked(api.retryWebUntisOutbox).mockResolvedValueOnce({
      success: true,
      queued: true,
      requeued: 1,
    });

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    expect(await screen.findByText(/1 fehlgeschlagen/)).toBeInTheDocument();
    expect(screen.getByText(/WebUntis timeout/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/1 fehlgeschlagen/);

    fireEvent.click(screen.getByRole('button', { name: /Erneut senden/ }));
    await waitFor(() => {
      expect(api.retryWebUntisOutbox).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps absencesError isolated when loadLessons succeeds and loadAbsences fails', async () => {
    vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(
      new Error('Abwesenheitsdienst nicht erreichbar.'),
    );

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    // Lessons loaded fine and no error banner leaks onto the timetable tab
    expect(await screen.findByDisplayValue('Grammatik Grundlagen')).toBeInTheDocument();
    expect(screen.queryByText('Abwesenheitsdienst nicht erreichbar.')).not.toBeInTheDocument();

    // Switching to Absences shows the isolated absencesError and retry button
    fireEvent.click(screen.getByText('Abwesenheiten'));
    expect(await screen.findByText('Abwesenheitsdienst nicht erreichbar.')).toBeInTheDocument();
    expect(screen.getByText('Abwesenheiten konnten nicht geladen werden.')).toBeInTheDocument();
    expect(screen.queryByText('Keine Abwesenheiten verzeichnet.')).not.toBeInTheDocument();

    // Retrying loads absences cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText('Max Mustermann')).toBeInTheDocument();
  });

  it('shows an error card with retry on events failure instead of claiming no incidents', async () => {
    vi.mocked(api.getWebUntisEvents).mockRejectedValueOnce(
      new Error('Server nicht erreichbar. Bitte später erneut versuchen.'),
    );

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    fireEvent.click(screen.getByText('Klassenbuch & Disziplinar'));

    expect(await screen.findByText('Klassenbucheinträge konnten nicht geladen werden.')).toBeInTheDocument();
    expect(screen.getByText('Server nicht erreichbar. Bitte später erneut versuchen.')).toBeInTheDocument();
    expect(screen.queryByText('Keine Vorfälle im Klassenbuch verzeichnet.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Erneut versuchen/ }));
    expect(await screen.findByText('[Gelbe Karte] Unterricht gestört')).toBeInTheDocument();
  });

  it('distinguishes 403 event permission errors from outages without affecting timetable or absences', async () => {
    vi.mocked(api.getWebUntisEvents).mockRejectedValueOnce(
      Object.assign(new Error('Keine Leseberechtigung im Klassenbuch.'), { status: 403 }),
    );

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    // Timetable and absences tabs must not show any error banner for a 403 on events
    expect(await screen.findByDisplayValue('Grammatik Grundlagen')).toBeInTheDocument();
    expect(screen.queryByText('Keine Leseberechtigung im Klassenbuch.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Abwesenheiten'));
    expect(await screen.findByText('Max Mustermann')).toBeInTheDocument();
    expect(screen.queryByText('Keine Leseberechtigung im Klassenbuch.')).not.toBeInTheDocument();

    // Events tab shows permission notice instead of outage or empty state
    fireEvent.click(screen.getByText('Klassenbuch & Disziplinar'));
    expect(await screen.findByText('Keine Berechtigung für Klassenbucheinträge')).toBeInTheDocument();
    expect(screen.getByText('Keine Leseberechtigung im Klassenbuch.')).toBeInTheDocument();
    expect(screen.queryByText('Keine Vorfälle im Klassenbuch verzeichnet.')).not.toBeInTheDocument();
  });

  it('keeps previously loaded events visible when a subsequent refresh fails transiently', async () => {
    vi.mocked(api.getWebUntisEvents)
      .mockResolvedValueOnce({
        events: [
          {
            id: 701,
            studentId: 77,
            studentName: 'Max Mustermann',
            className: '1B',
            categoryId: 2,
            categoryName: 'Verhalten',
            date: 20261108,
            time: 815,
            text: '[Gelbe Karte] Unterricht gestört',
            syncedFromSmile: true,
          },
        ],
      })
      .mockRejectedValueOnce(new Error('WebUntis vorübergehend nicht erreichbar.'));

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    fireEvent.click(screen.getByText('Klassenbuch & Disziplinar'));
    expect(await screen.findByText('[Gelbe Karte] Unterricht gestört')).toBeInTheDocument();

    // Trigger refresh which fails transiently
    fireEvent.click(screen.getByTitle('Daten aus WebUntis neu laden'));
    expect(await screen.findByText('WebUntis vorübergehend nicht erreichbar.')).toBeInTheDocument();
    // Previous event remains visible
    expect(screen.getByText('[Gelbe Karte] Unterricht gestört')).toBeInTheDocument();
  });

  it('syncs local class filter when classSelectVersion increases, including repeated clicks after selecting all', async () => {
    const class2A = { id: 440, name: '2A', grade: 2 };
    const { rerender } = render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass, class2A]}
        selectedClassId={430}
        classSelectVersion={0}
        currentUser={undefined}
        pupils={[]}
      />,
    );

    const filterSelect = (await screen.findByDisplayValue(
      'Alle meine Klassen & Stunden',
    )) as HTMLSelectElement;
    expect(filterSelect.value).toBe('all');

    // Clicking class 440 pill in ClassNavBar increments classSelectVersion -> syncs to 440
    rerender(
      <WebUntisView
        currentClass={class2A}
        classes={[mockClass, class2A]}
        selectedClassId={440}
        classSelectVersion={1}
        currentUser={undefined}
        pupils={[]}
      />,
    );

    await waitFor(() => {
      expect(filterSelect.value).toBe('440');
    });

    // User switches back to 'all'
    fireEvent.change(filterSelect, { target: { value: 'all' } });
    expect(filterSelect.value).toBe('all');

    // Repeated click on already-selected class 440 pill increments classSelectVersion -> switches back to 440
    rerender(
      <WebUntisView
        currentClass={class2A}
        classes={[mockClass, class2A]}
        selectedClassId={440}
        classSelectVersion={2}
        currentUser={undefined}
        pupils={[]}
      />,
    );

    await waitFor(() => {
      expect(filterSelect.value).toBe('440');
    });
  });

  it('calls onSelectClass when picking a specific class and ignores selecting all', async () => {
    const class2A = { id: 440, name: '2A', grade: 2 };
    const onSelectClass = vi.fn();

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass, class2A]}
        selectedClassId={430}
        classSelectVersion={0}
        onSelectClass={onSelectClass}
        currentUser={undefined}
        pupils={[]}
      />,
    );

    const filterSelect = await screen.findByDisplayValue('Alle meine Klassen & Stunden');
    fireEvent.change(filterSelect, { target: { value: '440' } });
    expect(onSelectClass).toHaveBeenCalledTimes(1);
    expect(onSelectClass).toHaveBeenCalledWith(440);

    fireEvent.change(filterSelect, { target: { value: 'all' } });
    expect(onSelectClass).toHaveBeenCalledTimes(1);
  });

  it('exposes accessible tablist/tabpanel semantics, arrow-key tab navigation, and aria-pressed mode toggles', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    expect(await screen.findByText('WebUntis-Integration')).toBeInTheDocument();

    const tablist = screen.getByRole('tablist', { name: 'WebUntis-Bereiche' });
    expect(tablist).toBeInTheDocument();

    const timetableTab = screen.getByRole('tab', { name: /Stundenplan & Lehrstoff/ });
    const absencesTab = screen.getByRole('tab', { name: /Abwesenheiten/ });
    const eventsTab = screen.getByRole('tab', { name: /Klassenbuch & Disziplinar/ });

    expect(timetableTab).toHaveAttribute('aria-selected', 'true');
    expect(timetableTab).toHaveAttribute('aria-controls', 'webuntis-panel-timetable');
    expect(timetableTab).toHaveAttribute('tabindex', '0');
    expect(absencesTab).toHaveAttribute('aria-selected', 'false');
    expect(absencesTab).toHaveAttribute('tabindex', '-1');

    const initialPanel = screen.getByRole('tabpanel');
    expect(initialPanel).toHaveAttribute('id', 'webuntis-panel-timetable');
    expect(initialPanel).toHaveAttribute('aria-labelledby', 'webuntis-tab-timetable');

    // Mode toggle group exposes aria-pressed
    const calendarBtn = screen.getByRole('button', { name: 'Wochen-Kalender' });
    const listBtn = screen.getByRole('button', { name: 'Tages-Liste' });
    expect(calendarBtn).toHaveAttribute('aria-pressed', 'true');
    expect(listBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(listBtn);
    expect(calendarBtn).toHaveAttribute('aria-pressed', 'false');
    expect(listBtn).toHaveAttribute('aria-pressed', 'true');

    // Keyboard navigation across tabs updates selection, active panel, and DOM focus
    timetableTab.focus();
    fireEvent.keyDown(timetableTab, { key: 'ArrowRight' });
    expect(absencesTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(absencesTab);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', 'webuntis-panel-absences');

    fireEvent.keyDown(absencesTab, { key: 'ArrowRight' });
    expect(eventsTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(eventsTab);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', 'webuntis-panel-events');

    fireEvent.keyDown(eventsTab, { key: 'ArrowLeft' });
    expect(absencesTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(absencesTab);
  });

  it('uses role="status" when outbox has only pending items', async () => {
    vi.mocked(api.getWebUntisOutbox).mockResolvedValueOnce({
      items: [
        {
          id: 'ob-2',
          kind: 'classreg_event',
          status: 'pending',
          attempts: 1,
          maxAttempts: 5,
          lastError: null,
          nextAttemptAt: '2026-11-14T00:00:00Z',
          createdAt: '2026-11-14T00:00:00Z',
          date: '2026-11-14',
          time: '08:15',
          eventKind: 'yellow',
          text: '[Gelbe Karte]',
        },
      ],
      pendingCount: 2,
      failedCount: 0,
    });

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    const pendingBanner = await screen.findByText(/2 ausstehend/);
    expect(pendingBanner.closest('[role="status"]')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders Lehrstoff saved status outside the label element with role="status"', async () => {
    vi.mocked(api.saveWebUntisTeachingContent).mockResolvedValueOnce({ success: true } as any);

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    const listModeButton = await screen.findByRole('button', { name: /Tages-Liste/i });
    fireEvent.click(listModeButton);

    const input = await screen.findByLabelText('Lehrstoff (Was wurde gemacht?):');
    expect(input).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Speichern/i }));

    await waitFor(() => {
      const savedStatus = screen.getByText('In WebUntis gespeichert');
      expect(savedStatus.closest('[role="status"]')).toBeInTheDocument();
      expect(savedStatus.closest('label')).toBeNull();
    });
    expect(screen.getByLabelText('Lehrstoff (Was wurde gemacht?):')).toBe(input);
  });

  it('wires per-field FormField errors and server eventError in the Klassenbucheintrag modal', async () => {
    vi.mocked(api.createWebUntisEvent).mockRejectedValueOnce(
      new Error('WebUntis-Server lehnte den Eintrag ab.'),
    );

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[{ id: 77, fullName: 'Max Mustermann' } as any]}
      />,
    );

    fireEvent.click(screen.getByText('Klassenbuch & Disziplinar'));
    const newEntryBtn = await screen.findByRole('button', { name: /Neuer Eintrag/i });
    fireEvent.click(newEntryBtn);

    const pupilSelect = await screen.findByLabelText(/Schüler\*in/i);
    const textArea = screen.getByLabelText('Beschreibung / Vorfall:');

    // Submit with both empty
    fireEvent.click(screen.getByRole('button', { name: /In WebUntis eintragen/i }));

    expect(pupilSelect).toBeInvalid();
    expect(textArea).toBeInvalid();
    expect(pupilSelect).toHaveAccessibleDescription(
      'Bitte wählen Sie eine*n Schüler*in aus.',
    );
    expect(textArea).toHaveAccessibleDescription('Bitte geben Sie eine Beschreibung ein.');

    // Selecting pupil and typing text clear field errors
    fireEvent.change(pupilSelect, { target: { value: '77' } });
    expect(pupilSelect).toBeValid();
    expect(textArea).toBeInvalid();

    fireEvent.change(textArea, { target: { value: 'Unterricht gestört' } });
    expect(textArea).toBeValid();

    // Server error links to both fields
    fireEvent.click(screen.getByRole('button', { name: /In WebUntis eintragen/i }));

    await waitFor(() => {
      expect(pupilSelect).toBeInvalid();
      expect(textArea).toBeInvalid();
    });
    expect(pupilSelect).toHaveAccessibleDescription(
      'WebUntis-Server lehnte den Eintrag ab.',
    );
    expect(textArea).toHaveAccessibleDescription(
      'WebUntis-Server lehnte den Eintrag ab.',
    );
  });

  it('exposes h1 view title, h2 unconnected banner, and h2 new event dialog title', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'WebUntis-Integration' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: /Eigenes WebUntis-Konto noch nicht verknüpft/i,
      }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Klassenbuch & Disziplinar'));
    fireEvent.click(await screen.findByText('Neuer Eintrag'));

    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: /Neuer Klassenbucheintrag in WebUntis/i,
      }),
    ).toBeInTheDocument();
  });

  it('exposes accessible table caption, column scopes, and student row headers in the absences table', async () => {
    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[{ id: 77, fullName: 'Max Mustermann' } as any]}
      />,
    );

    const absencesTab = await screen.findByRole('tab', { name: /Abwesenheiten/i });
    fireEvent.click(absencesTab);

    const table = await screen.findByRole('table', { name: /Abwesenheiten am/i });
    const colHeaders = table.querySelectorAll('thead th[scope="col"]');
    expect(colHeaders).toHaveLength(5);

    const rowHeaders = table.querySelectorAll('tbody th[scope="row"]');
    expect(rowHeaders).toHaveLength(1);
    expect(rowHeaders[0]).toHaveTextContent('Max Mustermann');

    for (const th of table.querySelectorAll('th')) {
      expect(th).toHaveAttribute('scope');
    }
  });

  it('exposes polite LiveRegions for timetable sync loading, filtered absence counts (preserving h2), classbook loading, and StatusBanner for permission-denied', async () => {
    let resolveLessons!: (value: any) => void;
    vi.mocked(api.getWebUntisTimetable).mockImplementationOnce(
      () => new Promise((resolve) => { resolveLessons = resolve; }),
    );
    let rejectEvents!: (error: any) => void;
    vi.mocked(api.getWebUntisEvents).mockImplementation(
      () => new Promise((_resolve, reject) => { rejectEvents = reject; }),
    );

    render(
      <WebUntisView
        currentClass={mockClass}
        classes={[mockClass]}
        pupils={[]}
      />,
    );

    // 1. Timetable sync loading announces inside a polite LiveRegion.
    const timetableLoading = await screen.findByText('Stundenplan wird aus WebUntis synchronisiert...');
    const timetableLiveRegion = timetableLoading.closest('[role="status"]');
    expect(timetableLiveRegion).toBeInTheDocument();
    expect(timetableLiveRegion).toHaveAttribute('aria-atomic', 'true');

    resolveLessons({ lessons: [] });
    await waitFor(() => {
      expect(screen.queryByText('Stundenplan wird aus WebUntis synchronisiert...')).toBeNull();
    });

    // 2. Absences sub-tab preserves h2 heading and updates companion sr-only LiveRegion without moving focus.
    fireEvent.click(screen.getByRole('tab', { name: /Abwesenheiten/i }));
    const heading = await screen.findByRole('heading', { level: 2, name: /Abwesenheiten am/ });
    expect(heading).toHaveTextContent('(1)');

    const absenceLiveRegion = screen
      .getAllByRole('status')
      .find((el) => el.classList.contains('sr-only') && /Abwesenheit/.test(el.textContent ?? ''));
    expect(absenceLiveRegion).toBeDefined();
    expect(absenceLiveRegion).toHaveAttribute('aria-atomic', 'true');

    const absenceSearch = screen.getByLabelText('Abwesenheiten nach Schüler oder Klasse suchen');
    absenceSearch.focus();
    fireEvent.change(absenceSearch, { target: { value: 'Niemand' } });
    expect(document.activeElement).toBe(absenceSearch);

    await waitFor(() => {
      expect(heading).toHaveTextContent('(0)');
      expect(absenceLiveRegion).toHaveTextContent(/0 Abwesenheiten am/);
    });
    expect(document.activeElement).toBe(absenceSearch);

    // 3. Classbook sub-tab wraps loading in LiveRegion and renders permission-denied via StatusBanner (role="status").
    fireEvent.click(screen.getByRole('tab', { name: /Klassenbuch & Disziplinar/i }));
    const eventsLoading = await screen.findByText('Klassenbucheinträge werden aus WebUntis geladen...');
    const eventsLiveRegion = eventsLoading.closest('[role="status"]');
    expect(eventsLiveRegion).toBeInTheDocument();
    expect(eventsLiveRegion).toHaveAttribute('aria-atomic', 'true');

    const permError = Object.assign(new Error('Keine Berechtigung für Klassenbucheinträge in WebUntis'), {
      status: 403,
      code: 'WEBUNTIS_PERMISSION_DENIED',
    });
    rejectEvents(permError);

    const permTitle = await screen.findByText('Keine Berechtigung für Klassenbucheinträge');
    const permBanner = permTitle.closest('[role="status"]');
    expect(permBanner).toBeInTheDocument();
    expect(permBanner).toHaveAttribute('aria-atomic', 'true');
  });

  describe('scoped effects, lazy sub-tabs, and shared shell state', () => {
    function createShellState(overrides: Partial<WebUntisShellState> = {}): WebUntisShellState {
      return {
        accountStatus: {
          connected: true,
          account: {
            username: 'OFJ',
            teacherShort: 'OFJ',
            school: 'ms-telfs',
            server: 'ms-telfs.webuntis.com',
            authMethod: 'password',
            lastVerifiedAt: '2026-12-10T08:00:00Z',
          },
        },
        outbox: {
          items: [],
          pendingCount: 0,
          failedCount: 0,
        },
        retrying: false,
        refresh: vi.fn().mockResolvedValue({ items: [], pendingCount: 0, failedCount: 0 }),
        retryOutbox: vi.fn().mockResolvedValue(undefined),
        handleAccountConnected: vi.fn().mockResolvedValue(undefined),
        handleAccountDisconnected: vi.fn().mockResolvedValue(undefined),
        ...overrides,
      };
    }

    it('fires only status and timetable on mount when shell webUntis state is provided', async () => {
      const shell = createShellState();

      render(
        <WebUntisView
          currentClass={mockClass}
          classes={[mockClass]}
          pupils={[]}
          webUntis={shell}
        />,
      );

      expect(await screen.findByDisplayValue('Grammatik Grundlagen')).toBeInTheDocument();
      expect(screen.getByText('WebUntis: OFJ')).toBeInTheDocument();

      expect(api.getWebUntisStatus).toHaveBeenCalledTimes(1);
      expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(1);
      expect(api.getWebUntisAccount).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
    });

    it('fires exactly 1 API call when stepping weeks, toggling timetableMode, or clicking handleInspectAbsences', async () => {
      const shell = createShellState();
      vi.mocked(api.getWebUntisTimetable).mockResolvedValue({
        lessons: [
          {
            id: 502,
            date: getTestMonday().dateInt,
            startTime: 855,
            endTime: 945,
            classes: [{ id: 430, name: '1B' }],
            teachers: [{ id: 10, name: 'SCHUSO' }],
            subjects: [{ id: 2, name: 'M' }],
            rooms: [{ id: 1, name: 'R101' }],
            lessonText: '',
            hasTeachingContent: false,
            missingTeachingContent: true,
            missingAttendance: true,
            attendanceChecked: false,
            status: 'regular',
          },
        ],
      });

      render(
        <WebUntisView
          currentClass={mockClass}
          classes={[mockClass]}
          pupils={[]}
          webUntis={shell}
        />,
      );

      expect(await screen.findByRole('button', { name: /^Anwesenheit fehlt$/ })).toBeInTheDocument();
      vi.clearAllMocks();

      // 1. Stepping to next week fires only getWebUntisTimetable once.
      fireEvent.click(screen.getByTitle('Nächste Schulwoche'));
      await waitFor(() => {
        expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(1);
      });
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
      expect(api.getWebUntisAccount).not.toHaveBeenCalled();

      vi.clearAllMocks();

      // 2. Toggling timetableMode to list fires only getWebUntisTimetable once.
      fireEvent.click(screen.getByRole('button', { name: 'Tages-Liste' }));
      await waitFor(() => {
        expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(1);
      });
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();

      // Switch back to calendar mode and current week to test handleInspectAbsences on a calendar lesson card.
      fireEvent.click(screen.getByRole('button', { name: 'Wochen-Kalender' }));
      fireEvent.click(screen.getByRole('button', { name: 'Aktuelle Woche' }));
      const missingAttendanceBadge = await screen.findByRole('button', { name: /^Anwesenheit fehlt$/ });
      vi.clearAllMocks();

      // 3. Clicking handleInspectAbsences fires only getWebUntisAbsences once for that day.
      fireEvent.click(missingAttendanceBadge);
      await waitFor(() => {
        expect(api.getWebUntisAbsences).toHaveBeenCalledTimes(1);
      });
      expect(api.getWebUntisAbsences).toHaveBeenCalledWith(getTestMonday().dateStr, undefined);
      expect(api.getWebUntisTimetable).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
    });

    it('steps days in list mode with only timetable fetches, then lazy-loads absences for that date and skips refetch on unchanged revisit', async () => {
      const shell = createShellState();

      render(
        <WebUntisView
          currentClass={mockClass}
          classes={[mockClass]}
          pupils={[]}
          webUntis={shell}
        />,
      );

      expect(await screen.findByDisplayValue('Grammatik Grundlagen')).toBeInTheDocument();

      // Switch to list mode
      fireEvent.click(screen.getByRole('button', { name: 'Tages-Liste' }));
      await waitFor(() => {
        expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(2);
      });
      vi.clearAllMocks();

      // Step forward one day in list mode
      fireEvent.click(screen.getByTitle('Nächster Tag'));
      await waitFor(() => {
        expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(1);
      });
      const steppedDate = vi.mocked(api.getWebUntisTimetable).mock.calls[0]?.[0];
      expect(typeof steppedDate).toBe('string');
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();

      vi.clearAllMocks();

      // Switch to absences -> fetches once for the stepped date
      fireEvent.click(screen.getByRole('tab', { name: /Abwesenheiten/i }));
      await waitFor(() => {
        expect(api.getWebUntisAbsences).toHaveBeenCalledTimes(1);
      });
      expect(api.getWebUntisAbsences).toHaveBeenCalledWith(steppedDate, undefined);
      expect(api.getWebUntisTimetable).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();

      vi.clearAllMocks();

      // Revisiting timetable without filter changes fires 0 requests
      fireEvent.click(screen.getByRole('tab', { name: /Stundenplan & Lehrstoff/i }));
      expect(api.getWebUntisTimetable).not.toHaveBeenCalled();
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
    });

    it('fetches only timetable on class change while on timetable, then fetches events for the new class when switching to events', async () => {
      const class2A = { id: 440, name: '2A', grade: 2 };
      const shell = createShellState();

      render(
        <WebUntisView
          currentClass={mockClass}
          classes={[mockClass, class2A]}
          pupils={[]}
          webUntis={shell}
        />,
      );

      const filterSelect = await screen.findByDisplayValue('Alle meine Klassen & Stunden');
      vi.clearAllMocks();

      // Change class on timetable tab -> only timetable refetches
      fireEvent.change(filterSelect, { target: { value: '440' } });
      await waitFor(() => {
        expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(1);
      });
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();

      vi.clearAllMocks();

      // Switch to events tab -> fetches events for class 440 once
      fireEvent.click(screen.getByRole('tab', { name: /Klassenbuch & Disziplinar/i }));
      await waitFor(() => {
        expect(api.getWebUntisEvents).toHaveBeenCalledTimes(1);
      });
      expect(api.getWebUntisEvents).toHaveBeenCalledWith(440);
      expect(api.getWebUntisTimetable).not.toHaveBeenCalled();
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
    });

    it('scopes manual refresh to the active sub-tab and delegates outbox refresh to shell state', async () => {
      const shell = createShellState();

      render(
        <WebUntisView
          currentClass={mockClass}
          classes={[mockClass]}
          pupils={[]}
          webUntis={shell}
        />,
      );

      expect(await screen.findByDisplayValue('Grammatik Grundlagen')).toBeInTheDocument();
      vi.clearAllMocks();

      // Manual refresh on timetable reloads only timetable + shell.refresh()
      fireEvent.click(screen.getByTitle('Daten aus WebUntis neu laden'));
      await waitFor(() => {
        expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(1);
      });
      expect(shell.refresh).toHaveBeenCalledTimes(1);
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
    });

    it('delegates outbox retry to shell and marks events stale when inactive, reloading on next visit', async () => {
      const shell = createShellState({
        outbox: {
          items: [
            {
              id: 'ob-1',
              kind: 'classreg_event',
              status: 'failed',
              attempts: 5,
              maxAttempts: 5,
              lastError: 'WebUntis timeout',
              nextAttemptAt: '2026-11-14T00:00:00Z',
              createdAt: '2026-11-14T00:00:00Z',
              date: '2026-11-14',
              time: '08:15',
              eventKind: 'red',
              text: '[Rote Karte]',
            },
          ],
          pendingCount: 0,
          failedCount: 1,
        },
      });

      render(
        <WebUntisView
          currentClass={mockClass}
          classes={[mockClass]}
          pupils={[]}
          webUntis={shell}
        />,
      );

      // Load events once, then return to timetable so events is cached but inactive
      fireEvent.click(screen.getByRole('tab', { name: /Klassenbuch & Disziplinar/i }));
      expect(await screen.findByText('[Gelbe Karte] Unterricht gestört')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: /Stundenplan & Lehrstoff/i }));
      vi.clearAllMocks();

      // Retry outbox while on timetable -> delegates to shell, does NOT fetch events yet
      fireEvent.click(screen.getByRole('button', { name: /Erneut senden/ }));
      await waitFor(() => {
        expect(shell.retryOutbox).toHaveBeenCalledTimes(1);
      });
      expect(api.retryWebUntisOutbox).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();

      // Next visit to events reloads because retry marked events stale
      fireEvent.click(screen.getByRole('tab', { name: /Klassenbuch & Disziplinar/i }));
      await waitFor(() => {
        expect(api.getWebUntisEvents).toHaveBeenCalledTimes(1);
      });
    });

    it('invokes shell handleAccountDisconnected from WebUntisConnectModal and invalidates inactive sub-tabs', async () => {
      const shell = createShellState();
      vi.mocked(api.disconnectWebUntisAccount).mockResolvedValueOnce({ success: true } as any);

      render(
        <ConfirmProvider>
          <WebUntisView
            currentClass={mockClass}
            classes={[mockClass]}
            pupils={[]}
            webUntis={shell}
          />
        </ConfirmProvider>,
      );

      // Visit absences once so it is cached, then return to timetable
      fireEvent.click(screen.getByRole('tab', { name: /Abwesenheiten/i }));
      expect(await screen.findByText('Max Mustermann')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: /Stundenplan & Lehrstoff/i }));
      vi.clearAllMocks();

      // Open account modal and disconnect via ConfirmProvider alertdialog
      fireEvent.click(screen.getByRole('button', { name: /WebUntis: OFJ/ }));
      fireEvent.click(await screen.findByRole('button', { name: /Konto trennen/i }));
      const alertDialog = await screen.findByRole('alertdialog', {
        name: 'WebUntis-Konto trennen?',
      });
      fireEvent.click(within(alertDialog).getByRole('button', { name: 'Konto trennen' }));

      await waitFor(() => {
        expect(shell.handleAccountDisconnected).toHaveBeenCalledTimes(1);
      });
      expect(api.getWebUntisTimetable).toHaveBeenCalledTimes(1);
      expect(api.getWebUntisAccount).not.toHaveBeenCalled();
      expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
      expect(api.getWebUntisAbsences).not.toHaveBeenCalled();
      expect(api.getWebUntisEvents).not.toHaveBeenCalled();

      // Visiting absences afterwards refetches because account change invalidated cached keys
      fireEvent.click(await screen.findByRole('tab', { name: /Abwesenheiten/i }));
      await waitFor(() => {
        expect(api.getWebUntisAbsences).toHaveBeenCalledTimes(1);
      });
    });
  });
});
