import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppHeader, type AppHeaderProps } from './AppHeader';
import { ThemeProvider } from '../../components/ThemeToggle';
import type { AppModals } from '../hooks/useAppModals';
import type { SchoolClass, User } from '../../types';

const mockModals: AppModals = {
  conferenceModalOpen: false,
  setConferenceModalOpen: vi.fn(),
  pupilManagerOpen: false,
  setPupilManagerOpen: vi.fn(),
  allClassesExportOpen: false,
  setAllClassesExportOpen: vi.fn(),
  activeCardDrawer: null,
  setActiveCardDrawer: vi.fn(),
  activeKelPupil: null,
  setActiveKelPupil: vi.fn(),
  teacherReportModalOpen: false,
  setTeacherReportModalOpen: vi.fn(),
  adminAccountsOpen: false,
  setAdminAccountsOpen: vi.fn(),
  adminRestoreOpen: false,
  setAdminRestoreOpen: vi.fn(),
  timeoutEscalationOpen: false,
  setTimeoutEscalationOpen: vi.fn(),
  whatsNewOpen: false,
  setWhatsNewOpen: vi.fn(),
  releaseHistoryOpen: false,
  setReleaseHistoryOpen: vi.fn(),
  notificationSettingsOpen: false,
  setNotificationSettingsOpen: vi.fn(),
  onboardingOpen: false,
  setOnboardingOpen: vi.fn(),
  behaviorTagManagerOpen: false,
  setBehaviorTagManagerOpen: vi.fn(),
  resetModals: vi.fn(),
};

const leadershipUser: User = {
  id: 'u1',
  username: 'slc',
  role: 'head_teacher',
  mustChangePassword: false,
  teacher: {
    id: 1,
    shortName: 'SLC',
    fullName: 'Schulleitung Test',
  },
};

const sampleClass: SchoolClass = {
  id: 1,
  name: '1A',
  grade: 1,
  canRate: true,
  canAccessRaster: true,
  mySubjects: [],
};

function installDesktopVisibilityMock() {
  const original = HTMLElement.prototype.getClientRects;
  Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
    configurable: true,
    value(this: HTMLElement) {
      if (this.classList.contains('sm:hidden')) {
        return [] as unknown as DOMRectList;
      }
      return [{ top: 0, left: 0, right: 200, bottom: 36, width: 200, height: 36 }] as unknown as DOMRectList;
    },
  });
  return () => {
    Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
      configurable: true,
      value: original,
    });
  };
}

describe('AppHeader user menu accessibility', () => {
  let restoreRects: (() => void) | null = null;

  afterEach(() => {
    restoreRects?.();
    restoreRects = null;
    vi.clearAllMocks();
  });

  it('skips sm:hidden items on desktop, supports arrow/Home/End keys, and returns focus on Escape', async () => {
    restoreRects = installDesktopVisibilityMock();
    const user = userEvent.setup();

    render(
      <ThemeProvider>
        <AppHeader
          currentUser={leadershipUser}
          currentClass={sampleClass}
          activeTab="schulalltag"
          setActiveTab={vi.fn()}
          showAllModules={false}
          toggleAllModules={vi.fn()}
          isConnected={true}
          connectionError={null}
          canAccessConference={true}
          isSchoolLeadership={true}
          isAccountAdministrator={true}
          isSystemAdministrator={false}
          pendingTimeoutCount={2}
          modals={mockModals}
          onDownloadBackup={vi.fn()}
          onLogout={vi.fn()}
        />
      </ThemeProvider>,
    );

    const trigger = screen.getByRole('button', { name: /^Konto und Werkzeuge/ });
    trigger.focus();
    await user.keyboard('{Enter}');

    const menu = screen.getByRole('menu', { name: 'Konto- und Systemwerkzeuge' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', menu.id);

    // Konferenz-Modus and Mahnstufen & Elterngespräche are sm:hidden on desktop;
    // initial focus must land on the first visible desktop item.
    const pupilMgmt = screen.getByRole('menuitem', { name: 'Schülerverwaltung (1A)' });
    const notifications = screen.getByRole('menuitem', { name: 'E-Mail-Benachrichtigungen' });
    const onboardingTour = screen.getByRole('menuitem', { name: 'Einführungstour starten' });
    const pdfExport = screen.getByRole('menuitem', { name: 'Gesamtexport aller Klassen (PDF)' });
    const logout = screen.getByRole('menuitem', { name: 'Abmelden' });

    expect(document.activeElement).toBe(pupilMgmt);

    // ArrowDown moves to E-Mail-Benachrichtigungen, skips sm:hidden theme toggle -> Einführungstour starten,
    // then skips sm:hidden Hilfe & Änderungen -> Gesamtexport aller Klassen (PDF).
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(notifications);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(onboardingTour);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(pdfExport);

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(logout);

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(pupilMgmt);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(trigger);
  });
});

function createMobileModals(): AppModals {
  return {
    conferenceModalOpen: false,
    setConferenceModalOpen: vi.fn(),
    pupilManagerOpen: false,
    setPupilManagerOpen: vi.fn(),
    allClassesExportOpen: false,
    setAllClassesExportOpen: vi.fn(),
    adminAccountsOpen: false,
    setAdminAccountsOpen: vi.fn(),
    adminRestoreOpen: false,
    setAdminRestoreOpen: vi.fn(),
    timeoutEscalationOpen: false,
    setTimeoutEscalationOpen: vi.fn(),
    releaseHistoryOpen: false,
    setReleaseHistoryOpen: vi.fn(),
    notificationSettingsOpen: false,
    setNotificationSettingsOpen: vi.fn(),
    whatsNewOpen: false,
    setWhatsNewOpen: vi.fn(),
    onboardingOpen: false,
    setOnboardingOpen: vi.fn(),
    closeAll: vi.fn(),
  } as unknown as AppModals;
}

function renderMobileHeader(overrides: Partial<AppHeaderProps> = {}) {
  const props: AppHeaderProps = {
    currentUser: {
      id: 'u1',
      username: 'msmith',
      role: 'head_teacher',
      mustChangePassword: false,
      teacher: { id: 1, shortName: 'MS', fullName: 'Max Smith', email: 'ms@example.com' },
    } as AppHeaderProps['currentUser'],
    currentClass: { id: 1, name: '3a', grade: 3, mySubjects: [] },
    activeTab: 'schulalltag',
    setActiveTab: vi.fn(),
    showAllModules: false,
    toggleAllModules: vi.fn(),
    isConnected: true,
    connectionError: null,
    canAccessConference: true,
    isSchoolLeadership: true,
    isAccountAdministrator: false,
    isSystemAdministrator: false,
    pendingTimeoutCount: 2,
    modals: createMobileModals(),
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

describe('AppHeader mobile theme switch and 44px targets', () => {
  beforeEach(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    localStorage.clear();
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    localStorage.clear();
  });

  it('shows mobile-only theme switch row in user menu and toggles data-theme between dark and light', () => {
    renderMobileHeader();

    const avatarBtn = screen.getByRole('button', { name: /^Konto und Werkzeuge/ });
    expect(avatarBtn.className).toContain('min-h-[44px]');
    expect(avatarBtn.className).toContain('min-w-[44px]');

    fireEvent.click(avatarBtn);

    const lightItem = screen.getByRole('menuitem', { name: 'Helles Design' });
    expect(lightItem.className).toContain('sm:hidden');

    fireEvent.click(lightItem);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Re-open menu and switch back to dark mode.
    fireEvent.click(avatarBtn);
    const darkItem = screen.getByRole('menuitem', { name: 'Dunkles Design' });
    expect(darkItem.className).toContain('sm:hidden');

    fireEvent.click(darkItem);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('sizes leadership shortcut buttons at 44px minimum touch targets', () => {
    renderMobileHeader();

    const confBtn = screen.getByTitle(/Klassenkonferenz/);
    const mahnungenBtn = screen.getByTitle(/Time-Out Mahnstufen/);

    expect(confBtn.className).toContain('min-h-[44px]');
    expect(confBtn.className).toContain('min-w-[44px]');
    expect(mahnungenBtn.className).toContain('min-h-[44px]');
    expect(mahnungenBtn.className).toContain('min-w-[44px]');
  });

  it('exposes accessible names for Konferenz and Mahnungen below xl and removes contradictory aria-pressed on ThemeToggle', () => {
    renderMobileHeader({ pendingTimeoutCount: 3 });

    const confBtn = screen.getByRole('button', { name: 'Konferenz' });
    const confLabel = confBtn.querySelector('span');
    expect(confLabel?.className).toContain('sr-only');
    expect(confLabel?.className).toContain('xl:not-sr-only');
    expect(confLabel?.className).not.toContain('hidden');

    const mahnungenBtn = screen.getByRole('button', { name: /Mahnungen/ });
    const mahnungenLabel = mahnungenBtn.querySelector('span');
    expect(mahnungenLabel?.className).toContain('sr-only');
    expect(mahnungenLabel?.className).toContain('xl:not-sr-only');
    expect(mahnungenLabel?.className).not.toContain('hidden');

    const themeBtn = screen.getByRole('button', { name: 'Helles Design aktivieren' });
    expect(themeBtn).toHaveAttribute('type', 'button');
    expect(themeBtn).not.toHaveAttribute('aria-pressed');

    fireEvent.click(themeBtn);
    const darkThemeBtn = screen.getByRole('button', { name: 'Dunkles Design aktivieren' });
    expect(darkThemeBtn).not.toHaveAttribute('aria-pressed');
  });

  it('starts the live-sync button aria-label with its visible label in Live, Sync, and Störung states', () => {
    const { rerender } = renderMobileHeader({ isOnline: true, isConnected: true, connectionError: null, queuedCount: 0 });
    const liveBtn = screen.getByRole('button', { name: /^Live/ });
    expect(liveBtn).toHaveTextContent('Live');

    rerender(
      <ThemeProvider>
        <AppHeader
          currentUser={leadershipUser}
          currentClass={sampleClass}
          activeTab="schulalltag"
          setActiveTab={vi.fn()}
          showAllModules={false}
          toggleAllModules={vi.fn()}
          isOnline={true}
          isConnected={false}
          connectionError={null}
          queuedCount={0}
          canAccessConference={true}
          isSchoolLeadership={true}
          isAccountAdministrator={false}
          isSystemAdministrator={false}
          pendingTimeoutCount={0}
          modals={mockModals}
          onDownloadBackup={vi.fn()}
          onLogout={vi.fn()}
        />
      </ThemeProvider>,
    );
    const syncBtn = screen.getByRole('button', { name: /^Sync/ });
    expect(syncBtn).toHaveTextContent('Sync');

    rerender(
      <ThemeProvider>
        <AppHeader
          currentUser={leadershipUser}
          currentClass={sampleClass}
          activeTab="schulalltag"
          setActiveTab={vi.fn()}
          showAllModules={false}
          toggleAllModules={vi.fn()}
          isOnline={false}
          isConnected={false}
          connectionError={null}
          queuedCount={2}
          canAccessConference={true}
          isSchoolLeadership={true}
          isAccountAdministrator={false}
          isSystemAdministrator={false}
          pendingTimeoutCount={0}
          modals={mockModals}
          onDownloadBackup={vi.fn()}
          onLogout={vi.fn()}
        />
      </ThemeProvider>,
    );
    const faultBtn = screen.getByRole('button', { name: /^Störung · 2 offen/ });
    expect(faultBtn).toHaveTextContent('Störung · 2 offen');
  });
});
