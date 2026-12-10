import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import * as api from './services/api';
import { ConfirmProvider } from './components/ConfirmDialog';
import { ThemeProvider } from './components/ThemeToggle';
import { ToastProvider } from './components/Toast';
import { resetActiveRubricConfig } from './lib/rubricConfig';
import { scoreSubject } from './lib/pupilItems';
import { setTabVisibilityOverrideForTests } from './app/types';

vi.mock('./services/api', () => ({
  SESSION_EXPIRED_EVENT: 'smile-session-expired',
  getMe: vi.fn(),
  getClasses: vi.fn(),
  getClassPupils: vi.fn(),
  getClassRubric: vi.fn(),
  getYellowCardAlerts: vi.fn(),
  saveStatus: vi.fn(),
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
  logout: vi.fn(),
  exportBackup: vi.fn(),
}));

const liveSyncMock = {
  canRate: true as boolean | null,
  setClassSyncState: vi.fn(),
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

    expect(await screen.findByRole('alert')).toHaveTextContent('Alerts unavailable');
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
