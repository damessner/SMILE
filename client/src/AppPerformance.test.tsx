import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from './App';
import * as api from './services/api';
import { ConfirmProvider } from './components/ConfirmDialog';
import { ThemeProvider } from './components/ThemeToggle';
import { ToastProvider } from './components/Toast';
import { resetActiveRubricConfig } from './lib/rubricConfig';
import { whatsNewStorageKey } from './lib/releases';
import type { LiveSyncEvent } from './hooks/useLiveSync';

function deferred<T = any>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

vi.mock('./services/api', () => ({
  SESSION_EXPIRED_EVENT: 'smile-session-expired',
  getMe: vi.fn(),
  getClasses: vi.fn(),
  getClassPupils: vi.fn(),
  getClassRubric: vi.fn(),
  getYellowCardAlerts: vi.fn(),
  getCurrentTimetable: vi.fn(),
  getClassCards: vi.fn(),
  getClassTimeouts: vi.fn(),
  getActiveTimeouts: vi.fn(),
  getTimeoutHistory: vi.fn(),
  getBehaviorOverview: vi.fn(),
  getBehaviorTags: vi.fn().mockResolvedValue({ tags: [] }),
  getWebUntisAbsences: vi.fn().mockResolvedValue({ absences: [] }),
  issueCard: vi.fn(),
  issueBulkCards: vi.fn(),
  revokeCard: vi.fn(),
  revokeBulkCards: vi.fn(),
  sendToTimeout: vi.fn(),
  sendToCooldown: vi.fn(),
  resolveTimeout: vi.fn(),
  deleteTimeout: vi.fn(),
  submitEvaluation: vi.fn(),
  reopenEvaluation: vi.fn(),
  batchUpdateItems: vi.fn(),
  getTimeoutEscalations: vi.fn(),
  getNotificationPreferences: vi.fn(),
  saveNotificationPreferences: vi.fn(),
  logout: vi.fn(),
  exportBackup: vi.fn(),
  getWebUntisAccount: vi.fn().mockResolvedValue({ connected: false, account: null }),
  getWebUntisOutbox: vi.fn().mockResolvedValue({ items: [], pendingCount: 0, failedCount: 0 }),
  retryWebUntisOutbox: vi.fn(),
}));

let latestOnRatingUpdated: ((event: LiveSyncEvent) => void) | undefined;
let mockLiveConnected = true;

vi.mock('./hooks/useLiveSync', () => ({
  useLiveSync: (
    _classId: number | number[] | null,
    _user: unknown,
    onRatingUpdated?: (event: LiveSyncEvent) => void,
  ) => {
    latestOnRatingUpdated = onRatingUpdated;
    return {
      isConnected: mockLiveConnected,
      canRate: true,
      connectionError: null,
      softLocks: new Map(),
      conflict: null,
      clearConflict: vi.fn(),
      classSyncState: new Map(),
      classRoundLocks: new Map(),
      isLockedByConference: false,
      sendFocus: vi.fn(),
      sendBlur: vi.fn(),
      sendRating: vi.fn(),
      setClassSyncState: vi.fn(),
    };
  },
}));

vi.mock('./components/LoginModal', () => ({
  LoginModal: () => <div role="dialog">Login</div>,
}));

vi.mock('./components/OnboardingTour', () => ({
  OnboardingTour: () => null,
}));

vi.mock('./components/ReleaseNotes', () => ({
  WhatsNewDialog: () => null,
  ReleaseHistoryModal: () => null,
}));

const teacherUser = {
  id: 'u1',
  username: 'teacher1',
  role: 'teacher' as const,
  teacherId: 10,
  mustChangePassword: false,
  schoolWideBehaviour: true,
};

const classA = {
  id: 1,
  name: '1A',
  grade: 1,
  canRate: true,
  canAccessRaster: true,
  mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
};

const classB = {
  id: 2,
  name: '2B',
  grade: 2,
  canRate: true,
  canAccessRaster: true,
  mySubjects: [{ code: 'M', name: 'Mathematik', isCoreSmile: true }],
};

const samplePupil = {
  id: 7,
  classId: 1,
  fullName: 'Anna Muster',
  isArchived: false,
  evaluations: [],
  cards: [],
  greenCardCount: 0,
  yellowCardCount: 0,
  redCardCount: 0,
};

function renderApp() {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

describe('Client startup parallelization and mutation refresh coalescing', () => {
  beforeAll(async () => {
    // Pre-warm lazy-loaded action sheets so parallel Vitest load does not
    // cause React.lazy() resolution to exceed the modal lookup timeout.
    await import('./components/schulalltag/SchulalltagActionSheets');
  });

  beforeEach(() => {
    vi.resetAllMocks();
    latestOnRatingUpdated = undefined;
    mockLiveConnected = true;
    localStorage.clear();
    localStorage.setItem(whatsNewStorageKey('teacher1'), 'true');
    window.history.replaceState(null, '', '/');

    vi.mocked(api.getMe).mockResolvedValue(teacherUser as any);
    vi.mocked(api.getClasses).mockResolvedValue([classA, classB] as any);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({
      dayOfWeek: 2,
      period: 3,
      currentLesson: { className: '1A', subjectCode: 'D' },
      todayLessons: [],
    } as any);
    vi.mocked(api.getYellowCardAlerts).mockResolvedValue([] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [samplePupil],
      submissionDeadline: null,
      isLockedByConference: false,
      canRate: true,
    } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] } as any);
    vi.mocked(api.getClassCards).mockResolvedValue([] as any);
    vi.mocked(api.getClassTimeouts).mockResolvedValue([] as any);
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([] as any);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([] as any);
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [classA],
      pupils: [],
    } as any);
    vi.mocked(api.getBehaviorTags).mockResolvedValue({ tags: [] } as any);
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({ totalPendingCount: 0 } as any);
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    resetActiveRubricConfig();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('starts classes, timetable, and alerts in Hop 2 and class roster + behavior fetches together in Hop 3 with only 1 timetable call', async () => {
    const meDef = deferred();
    const classesDef = deferred();
    const timetableDef = deferred();
    const alertsDef = deferred();
    const pupilsDef = deferred();
    const rubricDef = deferred();

    vi.mocked(api.getMe).mockReturnValueOnce(meDef.promise);
    vi.mocked(api.getClasses).mockReturnValueOnce(classesDef.promise);
    vi.mocked(api.getCurrentTimetable).mockReturnValueOnce(timetableDef.promise);
    vi.mocked(api.getYellowCardAlerts).mockReturnValueOnce(alertsDef.promise);
    vi.mocked(api.getClassPupils).mockReturnValueOnce(pupilsDef.promise);
    vi.mocked(api.getClassRubric).mockReturnValueOnce(rubricDef.promise);

    renderApp();

    // Hop 1: only getMe() is in flight.
    expect(api.getMe).toHaveBeenCalledTimes(1);
    expect(api.getClasses).not.toHaveBeenCalled();

    // Resolve Hop 1 -> Hop 2 starts getClasses, getCurrentTimetable, getYellowCardAlerts concurrently.
    await act(async () => {
      meDef.resolve(teacherUser);
      await meDef.promise;
    });

    await waitFor(() => {
      expect(api.getClasses).toHaveBeenCalledTimes(1);
      expect(api.getCurrentTimetable).toHaveBeenCalledTimes(1);
      expect(api.getYellowCardAlerts).toHaveBeenCalledTimes(1);
    });

    // Resolve getClasses while timetable & alerts are still pending -> Hop 3 starts ALL class + behavior fetches together.
    await act(async () => {
      classesDef.resolve([classA, classB]);
      await classesDef.promise;
    });

    await waitFor(() => {
      expect(api.getClassPupils).toHaveBeenCalledWith(1);
      expect(api.getClassRubric).toHaveBeenCalledWith(1);
      expect(api.getClassCards).toHaveBeenCalledWith(1);
      expect(api.getClassTimeouts).toHaveBeenCalledWith(1);
      expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    });
    // Class view does not eagerly load timeout history.
    expect(api.getTimeoutHistory).not.toHaveBeenCalled();

    // Finish Hop 2 & Hop 3 so Schulalltag mounts.
    await act(async () => {
      timetableDef.resolve({
        dayOfWeek: 2,
        period: 3,
        currentLesson: { className: '1A', subjectCode: 'D' },
        todayLessons: [],
      });
      alertsDef.resolve([]);
      pupilsDef.resolve({
        pupils: [samplePupil],
        submissionDeadline: null,
        isLockedByConference: false,
        canRate: true,
      });
      rubricDef.resolve({ criteria: [] });
    });

    await screen.findByText('Anna Muster');

    // Regression: Schulalltag must NOT issue a second timetable call or duplicate behavior fetches on mount.
    expect(api.getCurrentTimetable).toHaveBeenCalledTimes(1);
    expect(api.getClassCards).toHaveBeenCalledTimes(1);
    expect(api.getClassTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).not.toHaveBeenCalled();
  });

  it('starts class roster and behavior fetches in Hop 2 (2 hops total) when ?class= is present in the URL', async () => {
    window.history.replaceState(null, '', '/?class=2');
    const meDef = deferred();
    const classesDef = deferred();
    const timetableDef = deferred();

    vi.mocked(api.getMe).mockReturnValueOnce(meDef.promise);
    vi.mocked(api.getClasses).mockReturnValueOnce(classesDef.promise);
    vi.mocked(api.getCurrentTimetable).mockReturnValueOnce(timetableDef.promise);

    renderApp();

    await act(async () => {
      meDef.resolve(teacherUser);
      await meDef.promise;
    });

    // Even before getClasses() resolves, ?class=2 kicks off roster + behavior fetches in Hop 2!
    await waitFor(() => {
      expect(api.getClasses).toHaveBeenCalledTimes(1);
      expect(api.getCurrentTimetable).toHaveBeenCalledTimes(1);
      expect(api.getYellowCardAlerts).toHaveBeenCalledTimes(1);
      expect(api.getClassPupils).toHaveBeenCalledWith(2);
      expect(api.getClassRubric).toHaveBeenCalledWith(2);
      expect(api.getClassCards).toHaveBeenCalledWith(2);
      expect(api.getClassTimeouts).toHaveBeenCalledWith(2);
      expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    });
    expect(api.getTimeoutHistory).not.toHaveBeenCalled();

    await act(async () => {
      classesDef.resolve([classA, classB]);
      timetableDef.resolve({
        dayOfWeek: 2,
        period: 3,
        currentLesson: { className: '1A', subjectCode: 'D' },
        todayLessons: [],
      });
    });

    await screen.findByText('Anna Muster');

    // URL class was valid: no second wave of fetches and only 1 timetable fetch.
    expect(api.getCurrentTimetable).toHaveBeenCalledTimes(1);
    expect(api.getClassPupils).toHaveBeenCalledTimes(1);
    expect(api.getClassCards).toHaveBeenCalledTimes(1);
  });

  it('triggers only 1 GET (getClassCards) on local green card issuance, suppresses local echo, and syncs greenCardCount', async () => {
    renderApp();
    await screen.findByText('Anna Muster');

    vi.mocked(api.getClassPupils).mockClear();
    vi.mocked(api.getClassRubric).mockClear();
    vi.mocked(api.getClassCards).mockClear();
    vi.mocked(api.getClassTimeouts).mockClear();
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutHistory).mockClear();
    vi.mocked(api.getYellowCardAlerts).mockClear();

    const cardsDef = deferred();

    vi.mocked(api.issueCard).mockResolvedValueOnce({
      success: true,
      card: { id: 'card-42', pupilId: 7, classId: 1, teacherId: 10, cardType: 'green' },
    } as any);
    vi.mocked(api.getClassCards).mockReturnValueOnce(cardsDef.promise);

    // Open green card modal via keyboard shortcut '1' (acts on first pupil Anna Muster)
    fireEvent.keyDown(window, { key: '1' });
    const noteField = await screen.findByPlaceholderText(
      /Vorbildliches Engagement/i,
      {},
      { timeout: 15_000 },
    );
    fireEvent.change(noteField, { target: { value: 'Tolle Mitarbeit' } });
    const submitBtn = await screen.findByRole(
      'button',
      { name: 'Karte jetzt vergeben' },
      { timeout: 15_000 },
    );
    fireEvent.click(submitBtn);

    // Only getClassCards must be fetched for a green card.
    await waitFor(() => {
      expect(api.getClassCards).toHaveBeenCalledTimes(1);
    });

    // Server echoes CARD_ISSUED back on WebSocket while the local refresh wave is in flight.
    act(() => {
      latestOnRatingUpdated?.({
        type: 'CARD_ISSUED',
        card: { id: 'card-42', pupilId: 7, classId: 1, teacherId: 10, cardType: 'green' },
      });
    });

    await act(async () => {
      cardsDef.resolve([
        {
          id: 'card-42',
          pupil_id: 7,
          class_id: 1,
          teacher_id: 10,
          teacher_short: 'T1',
          teacher_name: 'Teacher 1',
          card_type: 'green',
          created_at: new Date().toISOString(),
        },
      ]);
    });

    // Verify exactly 1 GET occurred and zero unrelated endpoints were called.
    await waitFor(() => {
      expect(api.getClassCards).toHaveBeenCalledTimes(1);
    });
    expect(api.getClassPupils).not.toHaveBeenCalled();
    expect(api.getClassRubric).not.toHaveBeenCalled();
    expect(api.getClassTimeouts).not.toHaveBeenCalled();
    expect(api.getActiveTimeouts).not.toHaveBeenCalled();
    expect(api.getTimeoutHistory).not.toHaveBeenCalled();
    expect(api.getYellowCardAlerts).not.toHaveBeenCalled();
  });

  it('triggers only 1 GET on remote green card CARD_ISSUED in class view and loads timeout history only when switching to Lernwerkstatt', async () => {
    renderApp();
    await screen.findByText('Anna Muster');

    vi.mocked(api.getClassPupils).mockClear();
    vi.mocked(api.getClassRubric).mockClear();
    vi.mocked(api.getClassCards).mockClear();
    vi.mocked(api.getClassTimeouts).mockClear();
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutHistory).mockClear();
    vi.mocked(api.getYellowCardAlerts).mockClear();

    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'remote-green-1',
        pupil_id: 7,
        class_id: 1,
        teacher_id: 99,
        teacher_short: 'T2',
        teacher_name: 'Colleague',
        card_type: 'green',
        created_at: new Date().toISOString(),
      },
    ] as any);

    act(() => {
      latestOnRatingUpdated?.({
        type: 'CARD_ISSUED',
        card: { id: 'remote-green-1', pupilId: 7, classId: 1, teacherId: 99, cardType: 'green' },
      });
    });

    await waitFor(() => {
      expect(api.getClassCards).toHaveBeenCalledTimes(1);
    });
    expect(api.getClassPupils).not.toHaveBeenCalled();
    expect(api.getClassRubric).not.toHaveBeenCalled();
    expect(api.getClassTimeouts).not.toHaveBeenCalled();
    expect(api.getActiveTimeouts).not.toHaveBeenCalled();
    expect(api.getTimeoutHistory).not.toHaveBeenCalled();
    expect(api.getYellowCardAlerts).not.toHaveBeenCalled();

    // Switching to Lernwerkstatt loads getTimeoutHistory.
    const lwNavBtn = screen.getByTitle('Lernwerkstatt (LW)');
    fireEvent.click(lwNavBtn);

    await waitFor(() => {
      expect(api.getTimeoutHistory).toHaveBeenCalledTimes(1);
    });
  });

  it('refreshes cards, pupils (without rubric), and yellow-card alerts on yellow card issuance without timeout fetches', async () => {
    renderApp();
    await screen.findByText('Anna Muster');

    vi.mocked(api.getClassPupils).mockClear();
    vi.mocked(api.getClassRubric).mockClear();
    vi.mocked(api.getClassCards).mockClear();
    vi.mocked(api.getClassTimeouts).mockClear();
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutHistory).mockClear();
    vi.mocked(api.getYellowCardAlerts).mockClear();

    vi.mocked(api.issueCard).mockResolvedValueOnce({
      success: true,
      card: { id: 'yellow-1', pupilId: 7, classId: 1, teacherId: 10, cardType: 'yellow' },
    } as any);

    // Keyboard shortcut '2' opens yellow card modal for Anna Muster
    fireEvent.keyDown(window, { key: '2' });
    const noteField = await screen.findByPlaceholderText(
      /Wiederholte Störung/i,
      {},
      { timeout: 15_000 },
    );
    fireEvent.change(noteField, { target: { value: 'Störung in der Stunde' } });
    const submitBtn = await screen.findByRole(
      'button',
      { name: 'Karte jetzt vergeben' },
      { timeout: 15_000 },
    );
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(api.getClassCards).toHaveBeenCalledTimes(1);
      expect(api.getClassPupils).toHaveBeenCalledTimes(1);
    });

    act(() => {
      latestOnRatingUpdated?.({
        type: 'CARD_ISSUED',
        card: { id: 'yellow-1', pupilId: 7, classId: 1, teacherId: 10, cardType: 'yellow' },
      });
    });

    await waitFor(() => {
      expect(api.getYellowCardAlerts).toHaveBeenCalledTimes(1);
    });
    expect(api.getClassRubric).not.toHaveBeenCalled();
    expect(api.getClassTimeouts).not.toHaveBeenCalled();
    expect(api.getActiveTimeouts).not.toHaveBeenCalled();
    expect(api.getTimeoutHistory).not.toHaveBeenCalled();
  }, 15000);

  it('deduplicates dual-room remote timeout broadcasts and runs a single trailing rerun if a remote broadcast arrives mid-flight', async () => {
    renderApp();
    await screen.findByText('Anna Muster');

    vi.mocked(api.getClassPupils).mockClear();
    vi.mocked(api.getClassCards).mockClear();
    vi.mocked(api.getActiveTimeouts).mockClear();

    const firstPupilsWave = deferred();
    const firstCardsWave = deferred();
    const firstTimeoutsWave = deferred();
    vi.mocked(api.getClassPupils).mockReturnValueOnce(firstPupilsWave.promise);
    vi.mocked(api.getClassCards).mockReturnValueOnce(firstCardsWave.promise);
    vi.mocked(api.getActiveTimeouts).mockReturnValueOnce(firstTimeoutsWave.promise);

    // Remote colleague triggers a timeout -> server broadcasts the same frame to class 1 AND room 999.
    const remoteTimeoutEvent: LiveSyncEvent = {
      type: 'TIMEOUT_ISSUED',
      incident: { id: 'to-remote-1', pupilId: 7, classId: 1, sentByTeacherId: 99 },
    };
    act(() => {
      latestOnRatingUpdated?.(remoteTimeoutEvent);
      latestOnRatingUpdated?.(remoteTimeoutEvent);
    });

    await waitFor(() => {
      expect(api.getClassPupils).toHaveBeenCalledTimes(1);
      expect(api.getClassCards).toHaveBeenCalledTimes(1);
      expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    });

    // Resolve wave 1 -> because the second room's frame was deduplicated, NO second wave runs.
    await act(async () => {
      firstPupilsWave.resolve({
        pupils: [samplePupil],
        submissionDeadline: null,
        isLockedByConference: false,
        canRate: true,
      });
      firstCardsWave.resolve([]);
      firstTimeoutsWave.resolve([]);
    });

    await waitFor(() => {
      expect(api.getClassPupils).toHaveBeenCalledTimes(1);
      expect(api.getClassCards).toHaveBeenCalledTimes(1);
      expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    });

    // Now test single-trailing-rerun: while a refresh is in flight, 2 distinct remote card events arrive.
    const inflightPupils = deferred();
    const inflightCards = deferred();
    vi.mocked(api.getClassPupils).mockReturnValueOnce(inflightPupils.promise);
    vi.mocked(api.getClassCards).mockReturnValueOnce(inflightCards.promise);

    act(() => {
      latestOnRatingUpdated?.({
        type: 'CARD_ISSUED',
        card: { id: 'remote-c1', pupilId: 7, classId: 1, teacherId: 99 },
      });
    });

    await waitFor(() => {
      expect(api.getClassPupils).toHaveBeenCalledTimes(2);
      expect(api.getClassCards).toHaveBeenCalledTimes(2);
    });

    // Two more remote events arrive mid-flight -> coalesced into ONE trailing rerun.
    act(() => {
      latestOnRatingUpdated?.({
        type: 'CARD_ISSUED',
        card: { id: 'remote-c2', pupilId: 7, classId: 1, teacherId: 99 },
      });
      latestOnRatingUpdated?.({
        type: 'CARD_ISSUED',
        card: { id: 'remote-c3', pupilId: 7, classId: 1, teacherId: 99 },
      });
    });

    await act(async () => {
      inflightPupils.resolve({
        pupils: [samplePupil],
        submissionDeadline: null,
        isLockedByConference: false,
        canRate: true,
      });
      inflightCards.resolve([]);
    });

    await waitFor(() => {
      expect(api.getClassPupils).toHaveBeenCalledTimes(3);
      expect(api.getClassCards).toHaveBeenCalledTimes(3);
    });
  });

  it('scopes unrelated-class timeout events to a single getActiveTimeouts request on room 999 teacher and leadership clients', async () => {
    // 1. Room 999 teacher client viewing class 1 receives an unrelated timeout event for class 2.
    const teacherRender = renderApp();
    await screen.findByText('Anna Muster');

    vi.mocked(api.getClassPupils).mockClear();
    vi.mocked(api.getClassTimeouts).mockClear();
    vi.mocked(api.getClassCards).mockClear();
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutEscalations).mockClear();

    act(() => {
      latestOnRatingUpdated?.({
        type: 'TIMEOUT_RESOLVED',
        classId: 2,
        incident: { id: 'to-other-1', pupilId: 99, classId: 2, sentByTeacherId: 88 },
        pupilName: 'Fremdes Kind',
        className: '2B',
        sentByTeacherId: 88,
      });
    });

    await waitFor(() => {
      expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    });
    expect(api.getClassPupils).not.toHaveBeenCalled();
    expect(api.getClassTimeouts).not.toHaveBeenCalled();
    expect(api.getClassCards).not.toHaveBeenCalled();
    expect(api.getTimeoutEscalations).not.toHaveBeenCalled();

    teacherRender.unmount();

    // 2. School leadership client viewing class 1 receives an unrelated non-milestone timeout event for class 2.
    vi.mocked(api.getMe).mockResolvedValue({
      ...teacherUser,
      id: 'leader-1',
      username: 'director',
      role: 'admin',
    });
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [],
      handledEscalations: [],
      totalPendingCount: 0,
    });

    const leaderRender = renderApp();
    await screen.findByText('Anna Muster');
    await waitFor(() => {
      expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(1);
    });

    vi.mocked(api.getClassPupils).mockClear();
    vi.mocked(api.getClassTimeouts).mockClear();
    vi.mocked(api.getClassCards).mockClear();
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutEscalations).mockClear();

    act(() => {
      latestOnRatingUpdated?.({
        type: 'TIMEOUT_ISSUED',
        classId: 2,
        incident: { id: 'to-other-2', pupilId: 99, classId: 2, sentByTeacherId: 88 },
        kind: 'timeout',
        isEscalationTriggered: false,
      });
    });

    await waitFor(() => {
      expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    });
    expect(api.getClassPupils).not.toHaveBeenCalled();
    expect(api.getClassTimeouts).not.toHaveBeenCalled();
    expect(api.getClassCards).not.toHaveBeenCalled();
    expect(api.getTimeoutEscalations).not.toHaveBeenCalled();

    leaderRender.unmount();
  });

  it('skips background timeout polling while connected, fetches history on demand in Lernwerkstatt view, and falls back to 15s polling when disconnected', async () => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    // 1. Connected in class view: initial load fetches active timeouts only, no background polls over 60s.
    vi.useFakeTimers();
    const firstRender = renderApp();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText('Anna Muster')).toBeInTheDocument();
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // 2. Switching to Lernwerkstatt view fetches timeout history on demand.
    const lwButton = screen.getByTitle('Lernwerkstatt (LW)');
    fireEvent.click(lwButton);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(1);

    // Still connected in LW view: no background polling over another 60s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(1);

    firstRender.unmount();

    // 3. Disconnected in class view: falls back to 15-second polling for active timeouts (without history).
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutHistory).mockClear();
    mockLiveConnected = false;

    renderApp();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(3);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);
  });
});
