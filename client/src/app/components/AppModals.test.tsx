import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModals } from './AppModals';
import type { AppModals as AppModalsState } from '../hooks/useAppModals';
import type { User } from '../../types';

const onboardingFactorySpy = vi.fn();
const onboardingRenderSpy = vi.fn();
let shouldFailCardDrawer = false;
let releaseNotificationSettings: (() => void) | null = null;
const webUntisModalFactorySpy = vi.fn();
const webUntisModalRenderSpy = vi.fn();
const setWebUntisAutoSyncCardsMock = vi.fn(async (enabled: boolean) => ({
  success: true,
  webuntisAutoSyncCards: enabled,
}));

vi.mock('../../services/api', () => ({
  setWebUntisAutoSyncCards: (enabled: boolean) => setWebUntisAutoSyncCardsMock(enabled),
}));

vi.mock('../../components/OnboardingTour', () => {
  onboardingFactorySpy();
  return {
    OnboardingTour: (props: { isOpen: boolean }) => {
      onboardingRenderSpy(props);
      return props.isOpen ? <div role="dialog">Onboarding Tour Active</div> : null;
    },
  };
});

vi.mock('../../components/CardDrawer', () => ({
  CardDrawer: () => {
    if (shouldFailCardDrawer) {
      throw new Error('Failed to fetch dynamically imported module: CardDrawer.js');
    }
    return <div role="dialog">CardDrawer Loaded</div>;
  },
}));

vi.mock('../../components/NotificationSettingsModal', () => {
  let pendingPromise: Promise<void> | null = null;
  let resolved = false;
  return {
    NotificationSettingsModal: () => {
      if (!resolved && releaseNotificationSettings === null) {
        pendingPromise = new Promise<void>((resolve) => {
          releaseNotificationSettings = () => {
            resolved = true;
            resolve();
          };
        });
        throw pendingPromise;
      }
      if (!resolved && pendingPromise) {
        throw pendingPromise;
      }
      return <div role="dialog">NotificationSettings Loaded</div>;
    },
  };
});

vi.mock('../../features/webuntis/WebUntisConnectModal', () => {
  webUntisModalFactorySpy();
  return {
    WebUntisConnectModal: (props: { isOpen: boolean }) => {
      webUntisModalRenderSpy(props);
      return props.isOpen ? <div role="dialog">WebUntis Connect Modal Active</div> : null;
    },
  };
});

function createClosedModals(overrides: Partial<AppModalsState> = {}): AppModalsState {
  return {
    activeCardDrawer: null,
    setActiveCardDrawer: vi.fn(),
    activeKelPupil: null,
    setActiveKelPupil: vi.fn(),
    kelBatchModalOpen: false,
    setKelBatchModalOpen: vi.fn(),
    pupilManagerOpen: false,
    setPupilManagerOpen: vi.fn(),
    conferenceModalOpen: false,
    setConferenceModalOpen: vi.fn(),
    teacherReportModalOpen: false,
    setTeacherReportModalOpen: vi.fn(),
    allClassesExportOpen: false,
    setAllClassesExportOpen: vi.fn(),
    adminAccountsOpen: false,
    setAdminAccountsOpen: vi.fn(),
    adminRestoreOpen: false,
    setAdminRestoreOpen: vi.fn(),
    timeoutEscalationOpen: false,
    setTimeoutEscalationOpen: vi.fn(),
    onboardingOpen: false,
    setOnboardingOpen: vi.fn(),
    whatsNewOpen: false,
    setWhatsNewOpen: vi.fn(),
    releaseHistoryOpen: false,
    setReleaseHistoryOpen: vi.fn(),
    notificationSettingsOpen: false,
    setNotificationSettingsOpen: vi.fn(),
    behaviorTagManagerOpen: false,
    setBehaviorTagManagerOpen: vi.fn(),
    webUntisConnectOpen: false,
    setWebUntisConnectOpen: vi.fn(),
    resetModals: vi.fn(),
    ...overrides,
  };
}

const currentUser: User = {
  id: 'u-1',
  username: 'teacher1',
  role: 'teacher',
  mustChangePassword: false,
  teacherId: 1,
};

describe('AppModals lazy gating', () => {
  beforeEach(() => {
    onboardingFactorySpy.mockClear();
    onboardingRenderSpy.mockClear();
    shouldFailCardDrawer = false;
    releaseNotificationSettings = null;
    webUntisModalFactorySpy.mockClear();
    webUntisModalRenderSpy.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not mount or trigger the lazy import of OnboardingTour when onboardingOpen is false', async () => {
    const { rerender } = render(
      <AppModals
        modals={createClosedModals({ onboardingOpen: false })}
        currentUser={currentUser}
        currentClass={null}
        classes={[]}
        selectedClassId={null}
        pupils={[]}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
      />,
    );

    // Give any accidental microtasks a chance to settle.
    await Promise.resolve();

    expect(onboardingFactorySpy).not.toHaveBeenCalled();
    expect(onboardingRenderSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(
      <AppModals
        modals={createClosedModals({ onboardingOpen: true })}
        currentUser={currentUser}
        currentClass={null}
        classes={[]}
        selectedClassId={null}
        pupils={[]}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
      />,
    );

    await screen.findByText('Onboarding Tour Active');
    expect(screen.getByRole('dialog')).toHaveTextContent('Onboarding Tour Active');
    expect(onboardingFactorySpy).toHaveBeenCalledTimes(1);
    expect(onboardingRenderSpy).toHaveBeenCalledWith(expect.objectContaining({ isOpen: true }));
  });

  it('renders localized alertdialog on modal chunk failure and closes cleanly via Schließen', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    shouldFailCardDrawer = true;
    const modals = createClosedModals({
      activeCardDrawer: { pupilId: 10, name: 'Lukas Berger' },
    });

    render(
      <AppModals
        modals={modals}
        currentUser={currentUser}
        currentClass={null}
        classes={[]}
        selectedClassId={1}
        pupils={[]}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Dialog konnte nicht geladen werden');

    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(modals.resetModals).toHaveBeenCalledTimes(1);
    consoleSpy.mockRestore();
  });

  it('shows ModalLoadingFallback after 150 ms for slow modal imports and hides it when resolved', async () => {
    vi.useFakeTimers();
    const modals = createClosedModals({ notificationSettingsOpen: true });

    render(
      <AppModals
        modals={modals}
        currentUser={currentUser}
        currentClass={null}
        classes={[]}
        selectedClassId={1}
        pupils={[]}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('Wird geladen...');

    await act(async () => {
      releaseNotificationSettings?.();
      await Promise.resolve();
    });

    expect(screen.getByRole('dialog')).toHaveTextContent('NotificationSettings Loaded');
  });

  it('mounts WebUntisConnectModal lazily only when webUntisConnectOpen is true', async () => {
    const { rerender } = render(
      <AppModals
        modals={createClosedModals({ webUntisConnectOpen: false })}
        currentUser={currentUser}
        currentClass={null}
        classes={[]}
        selectedClassId={null}
        pupils={[]}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
      />,
    );

    await Promise.resolve();
    expect(webUntisModalFactorySpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(
      <AppModals
        modals={createClosedModals({ webUntisConnectOpen: true })}
        currentUser={currentUser}
        currentClass={null}
        classes={[]}
        selectedClassId={null}
        pupils={[]}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveTextContent('WebUntis Connect Modal Active');
    });
    expect(webUntisModalFactorySpy).toHaveBeenCalledTimes(1);
    expect(webUntisModalRenderSpy).toHaveBeenCalledWith(expect.objectContaining({ isOpen: true }));
  });

  it('shows first-login WebUntis auto-sync prompt with Ja focused as primary default and persists choice', async () => {
    setWebUntisAutoSyncCardsMock.mockClear();
    const onChanged = vi.fn();
    render(
      <AppModals
        modals={createClosedModals()}
        currentUser={{ ...currentUser, webuntisAutoSyncCards: null }}
        currentClass={null}
        classes={[]}
        selectedClassId={null}
        pupils={[]}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
        onWebUntisAutoSyncChanged={onChanged}
      />,
    );

    const dialog = await screen.findByRole('dialog', {
      name: /Klassenbucheintrag bei Karten aktivieren/i,
    });
    expect(dialog).toHaveTextContent(
      'Möchten Sie, dass Karten automatisch auch als Klassenbucheintrag vermerkt werden?',
    );
    const yesBtn = screen.getByRole('button', { name: 'Ja, automatisch vermerken' });
    expect(document.activeElement).toBe(yesBtn);

    fireEvent.click(yesBtn);
    await waitFor(() => {
      expect(setWebUntisAutoSyncCardsMock).toHaveBeenCalledWith(true);
      expect(onChanged).toHaveBeenCalledWith(true);
    });
  });

  it('mounts KelPdfModal in batch mode when kelBatchModalOpen is true', async () => {
    const classObj = {
      id: 3,
      name: '3b',
      grade: 7,
      isKv: true,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    };
    const classPupils = [
      {
        id: 1,
        classId: 3,
        fullName: 'Anna Gruber',
        isArchived: false,
        evaluations: [],
        cards: [],
        greenCardCount: 2,
        yellowCardCount: 0,
        redCardCount: 0,
        finalRank: 'Meister' as const,
      },
      {
        id: 2,
        classId: 3,
        fullName: 'Lukas Moser',
        isArchived: false,
        evaluations: [],
        cards: [],
        greenCardCount: 1,
        yellowCardCount: 1,
        redCardCount: 0,
        finalRank: 'Geselle' as const,
      },
    ];

    render(
      <AppModals
        modals={createClosedModals({ kelBatchModalOpen: true })}
        currentUser={{ ...currentUser, webuntisAutoSyncCards: false }}
        currentClass={classObj}
        classes={[classObj]}
        selectedClassId={3}
        pupils={classPupils}
        criteria={[]}
        isAccountAdministrator={false}
        isSystemAdministrator={false}
        canAccessConference={false}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        schulalltagView="class"
        setSchulalltagView={vi.fn()}
        loadClassData={vi.fn().mockResolvedValue(undefined)}
        refreshPendingTimeoutCount={vi.fn()}
        onReloadSelectedClass={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole('dialog', {
      name: /KEL-Berichte · Klasse 3b \(2 Schüler\)/i,
    });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Drucken \/ PDF \(2 Seiten\)/i })).toBeEnabled();
  });
});
