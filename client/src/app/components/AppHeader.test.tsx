import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../components/ThemeToggle';
import type { SchoolClass, User } from '../../types';
import type { AppModals } from '../hooks/useAppModals';
import { AppHeader, type AppHeaderProps } from './AppHeader';

const LEADERSHIP_USER: User = {
  id: 'u-1',
  username: 'med',
  role: 'head_teacher',
  teacherId: 1,
  teacher: {
    id: 1,
    shortName: 'ME',
    fullName: 'M. Eder',
  },
};

const CURRENT_CLASS: SchoolClass = {
  id: 41,
  name: '4a',
  grade: 4,
};

function makeModals(): AppModals {
  return {
    resetModals: vi.fn(),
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
  };
}

function renderHeader(overrides: Partial<AppHeaderProps> = {}) {
  const props: AppHeaderProps = {
    currentUser: LEADERSHIP_USER,
    currentClass: CURRENT_CLASS,
    activeTab: 'schulalltag',
    setActiveTab: vi.fn(),
    schulalltagView: 'class',
    onSelectSchulalltagView: vi.fn(),
    lwActiveCount: 0,
    showAllModules: false,
    toggleAllModules: vi.fn(),
    isConnected: true,
    connectionError: null,
    canAccessConference: true,
    isSchoolLeadership: true,
    isAccountAdministrator: false,
    isSystemAdministrator: false,
    pendingTimeoutCount: 0,
    modals: makeModals(),
    onDownloadBackup: vi.fn(),
    onLogout: vi.fn(),
    ...overrides,
  };

  return render(
    <ThemeProvider>
      <AppHeader {...props} />
    </ThemeProvider>,
  );
}

describe('AppHeader mobile controls', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.setAttribute('data-theme', 'dark');
  });

  it('toggles between dark and light themes from the mobile account menu and closes the menu', () => {
    renderHeader();

    const trigger = screen.getByRole('button', { name: 'Konto und Werkzeuge' });
    fireEvent.click(trigger);

    const lightThemeItem = screen.getByRole('menuitem', { name: 'Helles Design' });
    expect(lightThemeItem).toHaveClass('menu-item', 'sm:hidden');

    fireEvent.click(lightThemeItem);

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('smile_theme')).toBe('light');
    expect(screen.queryByRole('menu', { name: 'Konto- und Systemwerkzeuge' })).not.toBeInTheDocument();

    // Reopen menu to verify it now offers switching back to dark theme
    fireEvent.click(trigger);
    const darkThemeItem = screen.getByRole('menuitem', { name: 'Dunkles Design' });
    expect(darkThemeItem).toHaveClass('menu-item', 'sm:hidden');

    fireEvent.click(darkThemeItem);

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('smile_theme')).toBe('dark');
  });

  it('shows the pending escalation badge on the mobile avatar trigger for school leadership', () => {
    renderHeader({ isSchoolLeadership: true, pendingTimeoutCount: 2 });

    const trigger = screen.getByRole('button', {
      name: 'Konto und Werkzeuge (2 offene Mahnungen)',
    });
    const badge = trigger.querySelector('span.bg-critical.text-surface-lowest');
    expect(badge).not.toBeNull();
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('sm:hidden');
  });

  it('uses singular wording when there is exactly one pending escalation', () => {
    renderHeader({ isSchoolLeadership: true, pendingTimeoutCount: 1 });

    const trigger = screen.getByRole('button', {
      name: 'Konto und Werkzeuge (1 offene Mahnung)',
    });
    const badge = trigger.querySelector('span.bg-critical.text-surface-lowest');
    expect(badge).toHaveTextContent('1');
  });

  it('omits the mobile escalation badge when pendingTimeoutCount is 0 or user is not school leadership', () => {
    const { rerender } = renderHeader({ isSchoolLeadership: true, pendingTimeoutCount: 0 });
    let trigger = screen.getByRole('button', { name: 'Konto und Werkzeuge' });
    expect(trigger.querySelector('span.bg-critical')).toBeNull();

    rerender(
      <ThemeProvider>
        <AppHeader
          currentUser={{ ...LEADERSHIP_USER, role: 'teacher' }}
          currentClass={CURRENT_CLASS}
          activeTab="schulalltag"
          setActiveTab={vi.fn()}
          showAllModules={false}
          toggleAllModules={vi.fn()}
          isConnected={true}
          connectionError={null}
          canAccessConference={false}
          isSchoolLeadership={false}
          isAccountAdministrator={false}
          isSystemAdministrator={false}
          pendingTimeoutCount={3}
          modals={makeModals()}
          onDownloadBackup={vi.fn()}
          onLogout={vi.fn()}
        />
      </ThemeProvider>,
    );

    trigger = screen.getByRole('button', { name: 'Konto und Werkzeuge' });
    expect(trigger.querySelector('span.bg-critical')).toBeNull();
  });
});
