import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';
import * as api from './services/api';
import { ConfirmProvider } from './components/ConfirmDialog';
import { ThemeProvider } from './components/ThemeToggle';
import { ToastProvider } from './components/Toast';
import { resetActiveRubricConfig } from './lib/rubricConfig';
import { scoreSubject } from './lib/pupilItems';
import { setTabVisibilityOverrideForTests } from './app/types';
import { offlineOutbox } from './services/offlineOutbox';
import * as mainContentModule from './app/components/MainContent';
import * as webUntisDrawerModule from './app/components/WebUntisOutboxDrawer';

vi.mock('./services/api', () => ({
  SESSION_EXPIRED_EVENT: 'smile-session-expired',
  apiJson: vi.fn().mockResolvedValue({ card: { id: 'c-1' }, alertTriggered: false }),
  getMe: vi.fn(),
  getClasses: vi.fn(),
  getClassPupils: vi.fn(),
  getClassRubric: vi.fn(),
  getYellowCardAlerts: vi.fn(),
  submitEvaluation: vi.fn(),
  reopenEvaluation: vi.fn(),
  batchUpdateItems: vi.fn(),
  getCurrentTimetable: vi.fn(),
  getTimeoutEscalations: vi.fn(),
  getNotificationPreferences: vi.fn(),
  saveNotificationPreferences: vi.fn(),
  getClassCards: vi.fn().mockResolvedValue([]),
  getClassTimeouts: vi.fn().mockResolvedValue([]),
  getActiveTimeouts: vi.fn().mockResolvedValue([]),
  getTimeoutHistory: vi.fn().mockResolvedValue([]),
  getAllTimeouts: vi.fn().mockResolvedValue([]),
  getBehaviorOverview: vi.fn().mockResolvedValue({ schoolWide: true, classes: [], pupils: [] }),
  logout: vi.fn(),
  exportBackup: vi.fn(),
  getStatistics: vi.fn(),
  getWebUntisStatus: vi.fn(),
  getWebUntisAccount: vi.fn(),
  getWebUntisTimetable: vi.fn(),
  getWebUntisAbsences: vi.fn(),
  getWebUntisEvents: vi.fn(),
  getWebUntisOutbox: vi.fn(),
}));

const liveSyncMock = {
  canRate: true as boolean | null,
  setClassSyncState: vi.fn(),
  reconnect: vi.fn(),
};

vi.mock('./hooks/useLiveSync', () => ({
  useLiveSync: () => ({
    isConnected: true,
    canRate: liveSyncMock.canRate,
    connectionError: null,
    softLocks: new Map(),
    conflict: null,
    clearConflict: vi.fn(),
    classSyncState: new Map(),
    classRoundLocks: new Map(),
    isLockedByConference: false,
    reconnect: liveSyncMock.reconnect,
    sendFocus: vi.fn(),
    sendBlur: vi.fn(),
    sendRating: vi.fn(),
    setClassSyncState: liveSyncMock.setClassSyncState,
  }),
}));

vi.mock('./components/LoginModal', () => ({
  LoginModal: () => <div role="dialog">Login zur erneuten Anmeldung</div>,
}));

vi.mock('./components/OnboardingTour', () => ({
  OnboardingTour: () => null,
}));

// The release notice and version history are covered by ReleaseNotes.test.tsx.
// Keeping them out of this suite keeps its dialog assertions unambiguous.
vi.mock('./components/ReleaseNotes', () => ({
  WhatsNewDialog: () => null,
  ReleaseHistoryModal: () => null,
}));

const user = {
  id: 'user-1',
  username: 'teacher',
  role: 'teacher' as const,
  mustChangePassword: false,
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

describe('App session and alert recovery', () => {
  beforeEach(() => {
    // These tests exercise the Bewertung grid; the production default is now
    // Schulalltag and the module is hidden. Preserve the old tab selection for
    // this suite via the visibility test seam.
    localStorage.setItem('smile_show_all_modules_v2', 'false');
    setTabVisibilityOverrideForTests(() => true);
    vi.mocked(api.getMe).mockResolvedValue(user as any);
    vi.mocked(api.getClasses).mockResolvedValue([] as any);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({} as any);
    vi.mocked(api.getYellowCardAlerts).mockResolvedValue([] as any);
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({ totalPendingCount: 0 } as any);
  });

  afterEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    setTabVisibilityOverrideForTests(null);
  });

  afterEach(() => resetActiveRubricConfig());

  it('shows an alert-load error and a retry action instead of an empty-state silence', async () => {
    vi.mocked(api.getYellowCardAlerts).mockRejectedValue(new Error('Alerts unavailable'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderApp();

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts.some((el) => el.textContent?.includes('Alerts unavailable'))).toBe(true);
    });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    errorSpy.mockRestore();
  });

  it('returns to the login dialog when a protected API call reports session expiry', async () => {
    renderApp();
    await waitFor(() => expect(api.getClasses).toHaveBeenCalled());

    act(() => window.dispatchEvent(new Event('smile-session-expired')));

    expect(await screen.findByRole('dialog')).toHaveTextContent('Login zur erneuten Anmeldung');
  });

  it('does not query timeout escalations or load classes when password change is required', async () => {
    vi.mocked(api.getMe).mockResolvedValue({
      id: 'user-med',
      username: 'med',
      role: 'head_teacher',
      mustChangePassword: true,
    } as any);
    renderApp();

    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    expect(api.getClasses).not.toHaveBeenCalled();
    expect(api.getTimeoutEscalations).not.toHaveBeenCalled();
  });

  it('reloads authoritative pupil data after a batch OCC conflict before another rating write', async () => {
    const schoolClass = {
      id: 1,
      name: '1A',
      grade: 1,
      canRate: true,
      canAccessRaster: true,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    };
    const initialPupils = [{
      id: 7,
      classId: 1,
      fullName: 'Anna Muster',
      isArchived: false,
      evaluations: [{
        id: 'eval-d', roundId: 'round-1', pupilId: 7, classId: 1, subjectCode: 'D',
        teacherId: 1, isSubmitted: false, items: [{ itemKey: 'org_1', rating: 'sad', version: 1 }],
      }],
      cards: [],
      greenCardCount: 0,
      yellowCardCount: 0,
      redCardCount: 0,
    }];
    const refreshedPupils = [{
      ...initialPupils[0],
      evaluations: [{
        ...initialPupils[0].evaluations[0],
        items: [{ itemKey: 'org_1', rating: 'smile', version: 2 }],
      }],
    }];
    vi.mocked(api.getClasses).mockResolvedValue([schoolClass] as any);
    vi.mocked(api.getClassPupils)
      .mockResolvedValueOnce({ pupils: initialPupils, submissionDeadline: '2099-01-01T00:00:00.000Z' } as any)
      .mockResolvedValueOnce({ pupils: refreshedPupils, submissionDeadline: '2099-01-01T00:00:00.000Z' } as any)
      .mockResolvedValue({ pupils: refreshedPupils, submissionDeadline: '2099-01-01T00:00:00.000Z' } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({
      criteria: [{ id: 'org', name: 'Organisation', position: 1, items: [{ key: 'org_1' }] }],
    } as any);
    vi.mocked(api.batchUpdateItems)
      .mockRejectedValueOnce(Object.assign(new Error('Konflikt'), { code: 'CONFLICT' }))
      .mockResolvedValue({ success: true, items: [] } as any);

    renderApp();
    await screen.findByTitle('Gut (😊)');
    fireEvent.click(screen.getByTitle(/Alle Merkmale dieser Kategorie mit Krone/));
    await waitFor(() => expect(api.getClassPupils).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByTitle(/Alle Merkmale dieser Kategorie mit Krone/));
    await waitFor(() => expect(api.batchUpdateItems).toHaveBeenCalledTimes(2));

    expect(api.batchUpdateItems).toHaveBeenNthCalledWith(2, 7, 1, 'D', [
      { criterionId: 'org', itemKey: 'org_1', rating: 'crown', version: 2 },
    ]);
  });

  it('seeds the live-sync lock state from the roster so a locked class never shows a writable grid', async () => {
    const schoolClass = {
      id: 1,
      name: '1A',
      grade: 1,
      canRate: true,
      canAccessRaster: true,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    };
    vi.mocked(api.getClasses).mockResolvedValue([schoolClass] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [],
      submissionDeadline: '2099-01-01T00:00:00.000Z',
      roundId: 'round-42',
      isLockedByConference: true,
      canRate: false,
      rubricConfig: { meister: 14, geselle: 8, itemCount: 18, aggregation: 'total' },
    } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({
      criteria: [{ id: 'org', name: 'Organisation', position: 1, items: [{ key: 'org_1' }] }],
    } as any);

    renderApp();

    // Only the two values the live-sync state actually carries: the lock and the
    // caller's write permission. `roundId` used to be mirrored here as well; it
    // was never read, so it is no longer part of the contract even though the
    // roster payload still sends it.
    await waitFor(() =>
      expect(liveSyncMock.setClassSyncState).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ isLocked: true, canRate: false }),
      ),
    );
  });

  it('installs the rubric thresholds the roster delivers so the grid ranks like the server', async () => {
    // The thresholds are server configuration. Installing them on arrival is what
    // keeps `scoreSubject` from ranking with its own copy of the numbers, which
    // is how a deployment that raised RANK_THRESHOLD_MEISTER would show Meister
    // on screen while `lib/ranking.ts` stores Lehrling.
    const schoolClass = {
      id: 1,
      name: '1A',
      grade: 1,
      canRate: true,
      canAccessRaster: true,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    };
    vi.mocked(api.getClasses).mockResolvedValue([schoolClass] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [],
      submissionDeadline: '2099-01-01T00:00:00.000Z',
      isLockedByConference: false,
      canRate: true,
      rubricConfig: { meister: 20, geselle: 12, itemCount: 24, aggregation: 'normalized' },
    } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] } as any);

    renderApp();

    await waitFor(() => {
      // 16 positives clears the shipped Meister threshold of 14 but not the
      // delivered one of 20, so only a live config install changes the answer.
      const positives = Array.from({ length: 16 }, (_, i) => ({
        itemKey: `k${i + 1}`,
        rating: 'smile',
        updatedAt: '2026-10-07T06:00:00.000Z',
      }));
      const scored = scoreSubject(
        [{ id: 'e1', subjectCode: 'D', items: positives } as never],
        'D',
        positives.map((i) => i.itemKey),
      );
      expect(scored.rank).toBe('Geselle');
    });
  });

  it('treats an unknown canRate as read-only instead of writable', async () => {
    liveSyncMock.canRate = null;
    const schoolClass = {
      id: 1,
      name: '1A',
      grade: 1,
      canRate: true,
      canAccessRaster: true,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    };
    vi.mocked(api.getClasses).mockResolvedValue([schoolClass] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [{
        id: 7,
        classId: 1,
        fullName: 'Anna Muster',
        isArchived: false,
        evaluations: [],
        cards: [],
        greenCardCount: 0,
        yellowCardCount: 0,
        redCardCount: 0,
      }],
      submissionDeadline: '2099-01-01T00:00:00.000Z',
      roundId: 'round-1',
      isLockedByConference: false,
      canRate: true,
    } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({
      criteria: [{ id: 'org', name: 'Organisation', position: 1, items: [{ key: 'org_1' }] }],
    } as any);

    renderApp();

    const quickFill = await screen.findByTitle(/Alle Merkmale dieser Kategorie mit Krone/);
    expect(quickFill).toBeDisabled();
    liveSyncMock.canRate = true;
  });

  it('opens and closes the consolidated account tools menu with Escape', async () => {
    renderApp();

    const trigger = await screen.findByRole('button', { name: 'Konto und Werkzeuge' });
    fireEvent.click(trigger);

    expect(screen.getByRole('menu', { name: 'Konto- und Systemwerkzeuge' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Abmelden' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Konto- und Systemwerkzeuge' })).not.toBeInTheDocument();
  });

  it('falls back to Schulalltag when the URL names a hidden module tab', async () => {
    localStorage.clear();
    setTabVisibilityOverrideForTests(null); // production default: module hidden
    window.history.replaceState(null, '', '/?tab=bewertung');
    renderApp();

    // "bewertung" is in HIDDEN_TABS: no nav button, Schulalltag stays active.
    const alltagButton = await screen.findByRole('button', { name: 'Schulalltag' });
    expect(alltagButton).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByRole('button', { name: 'Einstufung' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'WebUntis' })).toBeNull();
  });

  it('keeps the active tab open on Einstufung when clicking a class pill and loads the new roster in place', async () => {
    const class1A = {
      id: 1,
      name: '1A',
      grade: 1,
      canRate: true,
      canAccessRaster: true,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    };
    const class2B = {
      id: 2,
      name: '2B',
      grade: 2,
      canRate: true,
      canAccessRaster: true,
      mySubjects: [{ code: 'M', name: 'Mathematik', isCoreSmile: true }],
    };
    vi.mocked(api.getClasses).mockResolvedValue([class1A, class2B] as any);
    vi.mocked(api.getClassPupils).mockImplementation(async (classId: number) => ({
      pupils: [
        {
          id: classId === 1 ? 101 : 202,
          classId,
          fullName: classId === 1 ? 'Anna 1A' : 'Berta 2B',
          isArchived: false,
          evaluations: [],
          cards: [],
          greenCardCount: 0,
          yellowCardCount: 0,
          redCardCount: 0,
        },
      ],
      submissionDeadline: '2099-01-01T00:00:00.000Z',
    }) as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({
      criteria: [{ id: 'org', name: 'Organisation', position: 1, items: [{ key: 'org_1' }] }],
    } as any);

    renderApp();

    // Wait for Einstufung tab (default in this suite) and 1A roster
    const bewertungBtn = await screen.findByRole('button', { name: 'Einstufung' });
    expect(bewertungBtn).toHaveAttribute('aria-current', 'true');
    expect((await screen.findAllByText('Anna 1A')).length).toBeGreaterThanOrEqual(1);

    // Click 2B pill in ClassNavBar -> stays on Einstufung and loads 2B roster
    fireEvent.click(screen.getByRole('button', { name: /^2B/ }));
    expect((await screen.findAllByText('Berta 2B')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Einstufung' })).toHaveAttribute('aria-current', 'true');
  });

  it('uses ClassNavBar as the single switcher on Statistik, keeps Statistik active on Alle Klassen, and preserves class context back to Schulalltag', async () => {
    const class1A = { id: 1, name: '1A', grade: 1, canRate: true, canAccessRaster: true, mySubjects: [] };
    const class2B = { id: 2, name: '2B', grade: 2, canRate: true, canAccessRaster: true, mySubjects: [] };
    vi.mocked(api.getClasses).mockResolvedValue([class1A, class2B] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [
        {
          id: 101,
          classId: 1,
          fullName: 'Anna 1A',
          isArchived: false,
          evaluations: [],
          cards: [],
          greenCardCount: 0,
          yellowCardCount: 0,
          redCardCount: 0,
        },
      ],
      submissionDeadline: null,
    } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] } as any);
    vi.mocked(api.getStatistics).mockResolvedValue({
      classes: [
        { id: 1, name: '1A', grade: 1 },
        { id: 2, name: '2B', grade: 2 },
        { id: 99, name: '4C', grade: 4 },
      ],
      cardsSummary: {
        totals: { green: 1, yellow: 0, red: 0, cooldown: 0, timeout: 0, total: 1 },
        incidentsByDayOfWeek: [],
        incidentsByPeriod: [],
      },
      classBreakdown: [],
      pupilCardStats: [],
    } as any);

    renderApp();

    // Switch to Statistik tab (note: user does NOT have schoolWideBehaviour)
    const statsTabBtn = await screen.findByRole('button', { name: 'Statistik' });
    fireEvent.click(statsTabBtn);
    await screen.findByText('Schulstatistik');
    expect(statsTabBtn).toHaveAttribute('aria-current', 'true');

    // Only one Klassenauswahl exists (the sticky ClassNavBar), never a second group inside SchoolStatistics
    const classNav = screen.getByRole('navigation', { name: 'Klassenauswahl' });
    expect(screen.queryByRole('group', { name: 'Klassenauswahl' })).toBeNull();

    // Alle Klassen is visible and highlighted by default; single-class pills and pupil count are cleared
    const allPill = within(classNav).getByRole('button', { name: /Alle Klassen/i });
    expect(allPill).toHaveAttribute('aria-current', 'true');
    expect(within(classNav).getByRole('button', { name: /^1A/ })).not.toHaveAttribute('aria-current');
    expect(within(classNav).queryByText(/Schüler\*innen/)).toBeNull();

    // Extra leadership class returned by getStatistics() is merged into ClassNavBar
    const extraClassPill = await within(classNav).findByRole('button', { name: /^4C/ });
    fireEvent.click(extraClassPill);
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('99');
    });
    expect(extraClassPill).toHaveAttribute('aria-current', 'true');
    expect(allPill).not.toHaveAttribute('aria-current');

    // Click 2B pill in ClassNavBar -> stays on Statistik and syncs to class 2
    const pill2B = within(classNav).getByRole('button', { name: /^2B/ });
    fireEvent.click(pill2B);
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('2');
    });
    expect(screen.getByRole('button', { name: 'Statistik' })).toHaveAttribute('aria-current', 'true');
    expect(pill2B).toHaveAttribute('aria-current', 'true');
    expect(allPill).not.toHaveAttribute('aria-current');

    // Click Alle Klassen in ClassNavBar -> stays on Statistik and returns to school-wide stats
    fireEvent.click(allPill);
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenLastCalledWith('all');
    });
    expect(screen.getByRole('button', { name: 'Statistik' })).toHaveAttribute('aria-current', 'true');
    expect(allPill).toHaveAttribute('aria-current', 'true');
    expect(pill2B).not.toHaveAttribute('aria-current');

    // Click 2B again, then return to Schulalltag -> Schulalltag opens on 2B with 2B highlighted
    fireEvent.click(pill2B);
    await waitFor(() => {
      expect(pill2B).toHaveAttribute('aria-current', 'true');
    });
    const mainNav = within(screen.getByRole('navigation', { name: 'Hauptnavigation' }));
    fireEvent.click(mainNav.getByRole('button', { name: 'Schulalltag' }));
    await waitFor(() => {
      expect(mainNav.getByRole('button', { name: 'Schulalltag' })).toHaveAttribute('aria-current', 'true');
      expect(within(classNav).getByRole('button', { name: /^2B/ })).toHaveAttribute('aria-current', 'true');
    });
  });

  it('switches between AllClassesBehaviorPanel, class view, and Lernwerkstatt via ClassNavBar on Schulalltag', async () => {
    const class1A = { id: 1, name: '1A', grade: 1, canRate: true, canAccessRaster: true, mySubjects: [] };
    const class2B = { id: 2, name: '2B', grade: 2, canRate: true, canAccessRaster: true, mySubjects: [] };
    vi.mocked(api.getMe).mockResolvedValue({ ...user, schoolWideBehaviour: true } as any);
    vi.mocked(api.getClasses).mockResolvedValue([class1A, class2B] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({ pupils: [], submissionDeadline: null } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] } as any);
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [
        { id: 1, name: '1A', grade: 1 },
        { id: 2, name: '2B', grade: 2 },
      ],
      pupils: [],
    } as any);
    window.history.replaceState(null, '', '/?tab=schulalltag');

    renderApp();

    const classNav = await screen.findByRole('navigation', { name: 'Klassenauswahl' });
    const allPill = within(classNav).getByRole('button', { name: /Alle Klassen/i });

    // Open AllClassesBehaviorPanel via ClassNavBar
    fireEvent.click(allPill);
    await screen.findByRole('textbox', { name: 'Schüler suchen' });
    expect(allPill).toHaveAttribute('aria-current', 'true');
    expect(within(classNav).getByRole('button', { name: /^1A/ })).not.toHaveAttribute('aria-current');
    expect(screen.queryByRole('group', { name: 'Klasse auswählen' })).toBeNull();

    // Clicking a class pill returns to single-class Schulalltag view
    const pill2B = within(classNav).getByRole('button', { name: /^2B/ });
    fireEvent.click(pill2B);
    await waitFor(() => {
      expect(pill2B).toHaveAttribute('aria-current', 'true');
      expect(allPill).not.toHaveAttribute('aria-current');
    });

    // Switching to Lernwerkstatt clears single-class highlight (isViewingClass = false)
    const mainNav = within(screen.getByRole('navigation', { name: 'Hauptnavigation' }));
    fireEvent.click(mainNav.getByRole('button', { name: /Lernwerkstatt/i }));
    await waitFor(() => {
      expect(pill2B).not.toHaveAttribute('aria-current');
      expect(allPill).not.toHaveAttribute('aria-current');
    });
  });

  it('keeps WebUntis active and syncs its class filter on ClassNavBar clicks, including repeated clicks after all', async () => {
    const class1A = { id: 1, name: '1A', grade: 1, canRate: true, canAccessRaster: true, mySubjects: [] };
    const class2B = { id: 2, name: '2B', grade: 2, canRate: true, canAccessRaster: true, mySubjects: [] };
    vi.mocked(api.getClasses).mockResolvedValue([class1A, class2B] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({ pupils: [], submissionDeadline: null } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] } as any);
    vi.mocked(api.getWebUntisStatus).mockResolvedValue({
      connected: true,
      environment: 'production',
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      account: 'service',
    } as any);
    vi.mocked(api.getWebUntisAccount).mockResolvedValue({ connected: false } as any);
    vi.mocked(api.getWebUntisTimetable).mockResolvedValue({ lessons: [] } as any);
    vi.mocked(api.getWebUntisAbsences).mockResolvedValue({ absences: [] } as any);
    vi.mocked(api.getWebUntisEvents).mockResolvedValue({ events: [] } as any);
    vi.mocked(api.getWebUntisOutbox).mockResolvedValue({ items: [], pendingCount: 0, failedCount: 0 } as any);

    renderApp();

    // Switch to WebUntis tab
    const webuntisTabBtn = await screen.findByRole('button', { name: 'WebUntis' });
    fireEvent.click(webuntisTabBtn);
    await screen.findByText('WebUntis-Integration');
    expect(webuntisTabBtn).toHaveAttribute('aria-current', 'true');

    const filterSelect = (await screen.findByDisplayValue(
      'Alle meine Klassen & Stunden',
    )) as HTMLSelectElement;

    // Click 2B pill in ClassNavBar -> stays on WebUntis and syncs filter to class 2
    fireEvent.click(screen.getByRole('button', { name: /^2B/ }));
    await waitFor(() => {
      expect(filterSelect.value).toBe('2');
    });
    expect(screen.getByRole('button', { name: 'WebUntis' })).toHaveAttribute('aria-current', 'true');

    // Switch WebUntis back to 'all', then click already-selected 2B pill again
    fireEvent.change(filterSelect, { target: { value: 'all' } });
    expect(filterSelect.value).toBe('all');

    fireEvent.click(screen.getByRole('button', { name: /^2B/ }));
    await waitFor(() => {
      expect(filterSelect.value).toBe('2');
    });
    expect(screen.getByRole('button', { name: 'WebUntis' })).toHaveAttribute('aria-current', 'true');
  });

  it('reveals the skip link on first Tab and moves focus to #main-content on Enter', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByRole('button', { name: 'Konto und Werkzeuge' });
    await user.tab();

    const skipLink = screen.getByRole('link', { name: 'Zum Hauptinhalt springen' });
    expect(document.activeElement).toBe(skipLink);
    expect(skipLink).toHaveAttribute('href', '#main-content');
    expect(skipLink).toHaveClass('sr-only', 'focus:not-sr-only', 'focus-ring');

    await user.keyboard('{Enter}');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    expect(main).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).toBe(main);
  });
});

describe('App document title updates', () => {
  const schoolClass = {
    id: 1,
    name: '3a',
    grade: 3,
    canRate: true,
    canAccessRaster: true,
    mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
  };

  beforeEach(() => {
    localStorage.setItem('smile_show_all_modules_v2', 'false');
    setTabVisibilityOverrideForTests(() => true);
    vi.mocked(api.getClasses).mockResolvedValue([schoolClass] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [],
      submissionDeadline: null,
      roundId: 'round-1',
      isLockedByConference: false,
      canRate: true,
    } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] } as any);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({} as any);
    vi.mocked(api.getYellowCardAlerts).mockResolvedValue([] as any);
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({ totalPendingCount: 0 } as any);
  });

  afterEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    setTabVisibilityOverrideForTests(null);
  });

  it('sets loading and login titles before authentication completes', async () => {
    let resolveAuth: (value: unknown) => void = () => {};
    vi.mocked(api.getMe).mockImplementation(
      () => new Promise((resolve) => { resolveAuth = resolve; }) as any,
    );

    const { unmount } = renderApp();
    expect(document.title).toBe('Laden | SMILE');

    await act(async () => {
      resolveAuth(null);
    });
    await waitFor(() => expect(document.title).toBe('Anmeldung | SMILE'));

    unmount();
    expect(document.title).toBe('SMILE — Bewertung & Konferenz');
  });

  it('sets the password-change title when mustChangePassword is true', async () => {
    vi.mocked(api.getMe).mockResolvedValue({
      ...user,
      mustChangePassword: true,
    } as any);

    renderApp();
    await waitFor(() => expect(document.title).toBe('Passwort ändern | SMILE'));
  });

  it('updates document.title across Schulalltag views and top-level tabs', async () => {
    vi.mocked(api.getMe).mockResolvedValue({
      ...user,
      schoolWideBehaviour: true,
    } as any);
    window.history.replaceState(null, '', '/?tab=schulalltag');

    renderApp();
    await waitFor(() => expect(document.title).toBe('Schulalltag (3a) | SMILE'));

    const mainNav = within(screen.getByRole('navigation', { name: 'Hauptnavigation' }));

    fireEvent.click(mainNav.getByRole('button', { name: /Lernwerkstatt/i }));
    await waitFor(() => expect(document.title).toBe('Lernwerkstatt | SMILE'));

    fireEvent.click(screen.getByRole('button', { name: /Alle Klassen/i }));
    await waitFor(() => expect(document.title).toBe('Schulalltag (Alle Klassen) | SMILE'));

    fireEvent.click(mainNav.getByRole('button', { name: 'Statistik' }));
    await waitFor(() => expect(document.title).toBe('Statistik | SMILE'));

    fireEvent.click(mainNav.getByRole('button', { name: 'WebUntis' }));
    await waitFor(() => expect(document.title).toBe('WebUntis | SMILE'));

    fireEvent.click(mainNav.getByRole('button', { name: 'Einstufung' }));
    await waitFor(() => expect(document.title).toBe('Bewertung (3a) | SMILE'));
  });
});

describe('App offline banner and reconnect outbox', () => {
  it('shows the offline banner and clickable Störung button when browser goes offline and triggers reconnect', async () => {
    renderApp();
    await screen.findByRole('button', { name: 'Konto und Werkzeuge' });

    try {
      act(() => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
        window.dispatchEvent(new Event('offline'));
      });

      const reconnectBannerBtn = await screen.findByRole('button', { name: 'Jetzt verbinden' });
      expect(reconnectBannerBtn).toBeInTheDocument();
      const headerStatusBtn = screen.getByRole('button', { name: /Offline – tippen zum erneuten Verbinden/ });
      expect(headerStatusBtn).toHaveTextContent('Störung');

      vi.mocked(api.apiJson).mockClear();
      vi.mocked(api.apiJson).mockResolvedValue({ card: { id: 'c-1' }, alertTriggered: false });

      act(() => {
        offlineOutbox.enqueue({
          kind: 'card',
          label: 'Grüne Karte für Lukas Berger',
          pupilName: 'Lukas Berger',
          className: '1a',
          classId: 1,
          path: '/cards',
          payload: { pupilId: 1, classId: 1, cardType: 'green' },
        });
      });

      expect(headerStatusBtn).toHaveTextContent('Störung · 1 offen');
      expect(screen.getByText(/1 Eintrag lokal gespeichert/)).toBeInTheDocument();

      // Open and verify the interactive queue drawer from the banner.
      fireEvent.click(screen.getByRole('button', { name: 'Warteschlange anzeigen' }));
      expect(
        await screen.findByRole('dialog', { name: /Offline-Warteschlange \(1\)/ }),
      ).toBeInTheDocument();
      expect(screen.getByText('Lukas Berger · 1a')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Warteschlange schließen' }));

      fireEvent.click(reconnectBannerBtn);
      expect(liveSyncMock.reconnect).toHaveBeenCalledTimes(1);

      fireEvent.click(headerStatusBtn);
      expect(liveSyncMock.reconnect).toHaveBeenCalledTimes(2);

      act(() => {
        Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
        window.dispatchEvent(new Event('online'));
      });

      await waitFor(() => expect(api.apiJson).toHaveBeenCalledTimes(1));
      expect(api.apiJson).toHaveBeenCalledWith(
        '/cards',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        }),
      );
      const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
      expect(
        await within(toastViewport).findByText('1 gespeicherter Eintrag wurde erfolgreich gesendet.'),
      ).toBeInTheDocument();
    } finally {
      offlineOutbox.clear();
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    }
  });

  it('renders a main landmark with an accessible status label while auth is loading', () => {
    vi.mocked(api.getMe).mockImplementationOnce(() => new Promise(() => {}));
    renderApp();

    const main = screen.getByRole('main');
    const status = within(main).getByRole('status');
    expect(status).toHaveTextContent('Anmeldestatus wird geladen');
  });
});

describe('App scroll-padding chrome state and skip link', () => {
  beforeEach(() => {
    vi.mocked(api.getMe).mockResolvedValue(user as any);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({} as any);
    vi.mocked(api.getYellowCardAlerts).mockResolvedValue([] as any);
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({ totalPendingCount: 0 } as any);
  });

  afterEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('sets data-has-class-nav to false when no classes exist and true when ClassNavBar renders', async () => {
    vi.mocked(api.getClasses).mockResolvedValue([] as any);
    const { unmount } = renderApp();
    await screen.findByRole('button', { name: 'Konto und Werkzeuge' });

    await waitFor(() => {
      expect(document.documentElement.dataset.hasClassNav).toBe('false');
    });
    const main = document.getElementById('main-content');
    expect(main).not.toBeNull();
    expect(main?.className).toContain(
      'pb-[calc(var(--chrome-bottom-offset)+var(--bulk-bar-offset)+1.5rem)]',
    );

    const scrollSpy = vi.fn();
    if (main) {
      main.scrollIntoView = scrollSpy;
    }
    fireEvent.click(screen.getByRole('link', { name: 'Zum Hauptinhalt springen' }));
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start' });
    expect(document.activeElement).toBe(main);

    unmount();
    expect(document.documentElement.dataset.hasClassNav).toBeUndefined();

    vi.mocked(api.getClasses).mockResolvedValue([
      { id: 1, name: '3a', schoolYear: '2025/26', canRate: true, mySubjects: [] },
    ] as any);
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [],
      submissionDeadline: null,
      isLockedByConference: false,
      canRate: true,
    } as any);
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] } as any);

    renderApp();
    await screen.findByRole('navigation', { name: 'Klassenauswahl' });
    await waitFor(() => {
      expect(document.documentElement.dataset.hasClassNav).toBe('true');
    });
  });
});

describe('App lazy Schulalltag preload gating and WebUntisOutboxDrawer resilience', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.mocked(api.getClasses).mockResolvedValue([] as any);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({} as any);
    vi.mocked(api.getYellowCardAlerts).mockResolvedValue([] as any);
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({ totalPendingCount: 0 } as any);
    vi.mocked(api.getWebUntisAccount).mockResolvedValue({ connected: false, account: null } as any);
    vi.mocked(api.getWebUntisOutbox).mockResolvedValue({
      items: [],
      pendingCount: 0,
      failedCount: 0,
      canRetryAny: false,
    } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    setTabVisibilityOverrideForTests(null);
  });

  it('does not preload Schulalltag while loading auth, when unauthenticated, when password change is required, or on non-schulalltag tabs', async () => {
    const preloadSpy = vi.spyOn(mainContentModule, 'preloadSchulalltag');

    // 1. Auth loading
    vi.mocked(api.getMe).mockImplementationOnce(() => new Promise(() => {}));
    const loadingRender = renderApp();
    expect(preloadSpy).not.toHaveBeenCalled();
    loadingRender.unmount();

    // 2. Unauthenticated (currentUser === null)
    vi.mocked(api.getMe).mockRejectedValueOnce(new Error('Unauthorized'));
    const loginRender = renderApp();
    await screen.findByRole('dialog');
    expect(preloadSpy).not.toHaveBeenCalled();
    loginRender.unmount();

    // 3. Password change required
    vi.mocked(api.getMe).mockResolvedValueOnce({
      ...user,
      mustChangePassword: true,
    } as any);
    const pwRender = renderApp();
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    await Promise.resolve();
    expect(preloadSpy).not.toHaveBeenCalled();
    pwRender.unmount();

    // 4. Authenticated on a non-schulalltag tab (statistics)
    window.history.replaceState(null, '', '/?tab=statistics');
    vi.mocked(api.getMe).mockResolvedValueOnce(user as any);
    vi.mocked(api.getStatistics).mockResolvedValue({ classes: [], summary: {} } as any);
    const statsRender = renderApp();
    await screen.findByRole('button', { name: 'Konto und Werkzeuge' });
    expect(preloadSpy).not.toHaveBeenCalled();
    statsRender.unmount();

    // 5. Authenticated on default schulalltag tab -> preloads Schulalltag
    window.history.replaceState(null, '', '/');
    vi.mocked(api.getMe).mockResolvedValueOnce(user as any);
    const schulalltagRender = renderApp();
    await waitFor(() => expect(preloadSpy).toHaveBeenCalledTimes(1));
    schulalltagRender.unmount();
  });

  it('isolates a WebUntisOutboxDrawer chunk failure inside ChunkErrorBoundary without crashing the app shell', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(api.getMe).mockResolvedValue(user as any);
    vi.mocked(api.getWebUntisOutbox).mockResolvedValue({
      items: [
        {
          id: 'wu-1',
          kind: 'classreg_upsert',
          status: 'failed',
          attempts: 3,
          maxAttempts: 8,
          lastError: 'WebUntis-Sitzung abgelaufen.',
          nextAttemptAt: null,
          createdAt: '2026-12-11T09:40:00Z',
          date: '2026-12-11',
          time: '09:40',
          eventKind: 'yellow',
          text: 'Störung',
          pupilName: 'Anna Muster',
          className: '1A',
          canRetry: true,
          deliveryMode: 'personal',
        },
      ],
      pendingCount: 0,
      failedCount: 1,
      canRetryAny: true,
    } as any);

    const drawerSpy = vi
      .spyOn(webUntisDrawerModule, 'WebUntisOutboxDrawer')
      .mockImplementation(() => {
        throw new Error('Failed to fetch dynamically imported module: WebUntisOutboxDrawer.js');
      });

    renderApp();

    // Drawer is not mounted while closed, so the app shell renders normally.
    const detailsBtn = await screen.findByRole('button', { name: 'Details anzeigen' });
    expect(drawerSpy).not.toHaveBeenCalled();

    // Opening the drawer triggers the lazy render; ChunkErrorBoundary catches the error.
    fireEvent.click(detailsBtn);

    expect(
      await screen.findByText('Dialog konnte nicht geladen werden'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(closeBtn).toBeInTheDocument();

    // Closing the modal error boundary restores the app shell cleanly.
    fireEvent.click(closeBtn);
    expect(await screen.findByRole('button', { name: 'Konto und Werkzeuge' })).toBeInTheDocument();

    consoleSpy.mockRestore();
  });
});
