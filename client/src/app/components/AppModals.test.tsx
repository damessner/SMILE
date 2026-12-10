import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModals } from './AppModals';
import type { AppModals as AppModalsState } from '../hooks/useAppModals';
import type { User } from '../../types';

const onboardingFactorySpy = vi.fn();
const onboardingRenderSpy = vi.fn();

vi.mock('../../components/OnboardingTour', () => {
  onboardingFactorySpy();
  return {
    OnboardingTour: (props: { isOpen: boolean }) => {
      onboardingRenderSpy(props);
      return props.isOpen ? <div role="dialog">Onboarding Tour Active</div> : null;
    },
  };
});

function createClosedModals(overrides: Partial<AppModalsState> = {}): AppModalsState {
  return {
    activeCardDrawer: null,
    setActiveCardDrawer: vi.fn(),
    activeKelPupil: null,
    setActiveKelPupil: vi.fn(),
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

    expect(await screen.findByRole('dialog')).toHaveTextContent('Onboarding Tour Active');
    expect(onboardingFactorySpy).toHaveBeenCalledTimes(1);
    expect(onboardingRenderSpy).toHaveBeenCalledWith(expect.objectContaining({ isOpen: true }));
  });
});
