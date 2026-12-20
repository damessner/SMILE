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
  webUntisConnectOpen: false,
  setWebUntisConnectOpen: vi.fn(),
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
    const notifications = screen.getByRole('menuitem', { name: /E-Mail & Passwort-Reset/ });
    const webUntisAccount = screen.getByRole('menuitem', { name: /WebUntis-Konto/ });
    const onboardingTour = screen.getByRole('menuitem', { name: 'Einführungstour starten' });
    const pdfExport = screen.getByRole('menuitem', { name: 'Gesamtexport aller Klassen (PDF)' });
    const logout = screen.getByRole('menuitem', { name: 'Abmelden' });

    expect(document.activeElement).toBe(pupilMgmt);

    // ArrowDown moves to E-Mail-Benachrichtigungen -> WebUntis-Konto, skips sm:hidden theme toggle -> Einführungstour starten,
    // then skips sm:hidden Hilfe & Änderungen -> Gesamtexport aller Klassen (PDF).
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(notifications);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(webUntisAccount);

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
    webUntisConnectOpen: false,
    setWebUntisConnectOpen: vi.fn(),
    behaviorTagManagerOpen: false,
    setBehaviorTagManagerOpen: vi.fn(),
    closeAll: vi.fn(),
    resetModals: vi.fn(),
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
    expect(localStorage.getItem('smile_theme')).toBe('light');
    expect(screen.queryByRole('menu', { name: 'Konto- und Systemwerkzeuge' })).not.toBeInTheDocument();

    // Re-open menu and switch back to dark mode.
    fireEvent.click(avatarBtn);
    const darkItem = screen.getByRole('menuitem', { name: 'Dunkles Design' });
    expect(darkItem.className).toContain('sm:hidden');

    fireEvent.click(darkItem);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('smile_theme')).toBe('dark');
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

  it('shows WebUntis-Konto menu item with failure badge and opens WebUntisConnectModal on click', () => {
    const modals = createMobileModals();
    renderMobileHeader({ modals, webUntisFailedCount: 2, webUntisConnected: false });

    fireEvent.click(screen.getByRole('button', { name: /^Konto und Werkzeuge/ }));

    const item = screen.getByRole('menuitem', { name: /WebUntis-Konto/ });
    expect(item).toHaveTextContent('2 Fehler');

    fireEvent.click(item);
    expect(modals.setWebUntisConnectOpen).toHaveBeenCalledWith(true);
  });

  it('shows Verbunden badge when WebUntis is connected with no failures and hides item in viewAs mode', () => {
    const { rerender } = renderMobileHeader({ webUntisFailedCount: 0, webUntisConnected: true });

    fireEvent.click(screen.getByRole('button', { name: /^Konto und Werkzeuge/ }));
    expect(screen.getByRole('menuitem', { name: /WebUntis-Konto/ })).toHaveTextContent('Verbunden');

    rerender(
      <ThemeProvider>
        <AppHeader
          currentUser={{
            id: 'u1',
            username: 'msmith',
            role: 'teacher',
            mustChangePassword: false,
            viewAs: true,
          }}
          currentClass={sampleClass}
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
          pendingTimeoutCount={0}
          webUntisFailedCount={0}
          webUntisConnected={false}
          modals={createMobileModals()}
          onDownloadBackup={vi.fn()}
          onLogout={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(screen.queryByRole('menuitem', { name: /WebUntis-Konto/ })).toBeNull();
  });

  it('shows the pending escalation badge on the mobile avatar trigger for school leadership', () => {
    renderMobileHeader({ isSchoolLeadership: true, pendingTimeoutCount: 2 });

    const trigger = screen.getByRole('button', {
      name: 'Konto und Werkzeuge (2 offene Time-Out-Eskalationen)',
    });
    const badge = trigger.querySelector('span.bg-critical.text-surface-lowest');
    expect(badge).not.toBeNull();
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('sm:hidden');
  });

  it('uses singular wording when there is exactly one pending escalation', () => {
    renderMobileHeader({ isSchoolLeadership: true, pendingTimeoutCount: 1 });

    const trigger = screen.getByRole('button', {
      name: 'Konto und Werkzeuge (1 offene Time-Out-Eskalation)',
    });
    const badge = trigger.querySelector('span.bg-critical.text-surface-lowest');
    expect(badge).toHaveTextContent('1');
  });

  it('omits the mobile escalation badge when pendingTimeoutCount is 0 or user is not school leadership', () => {
    const { unmount } = renderMobileHeader({ isSchoolLeadership: true, pendingTimeoutCount: 0 });
    let trigger = screen.getByRole('button', { name: 'Konto und Werkzeuge' });
    expect(trigger.querySelector('span.bg-critical')).toBeNull();
    unmount();

    renderMobileHeader({
      currentUser: {
        id: 'u2',
        username: 'teacher',
        role: 'teacher',
        mustChangePassword: false,
        teacher: { id: 2, shortName: 'TH', fullName: 'Test Teacher' },
      } as AppHeaderProps['currentUser'],
      canAccessConference: false,
      isSchoolLeadership: false,
      pendingTimeoutCount: 3,
    });

    trigger = screen.getByRole('button', { name: 'Konto und Werkzeuge' });
    expect(trigger.querySelector('span.bg-critical')).toBeNull();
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

  it('labels the email menu item E-Mail & Passwort-Reset and shows a missing-address badge only for non-admin accounts without a recovery email', () => {
    const modals = createMobileModals();
    const { rerender } = renderMobileHeader({
      modals,
      currentUser: {
        id: 'u1',
        username: 'anna',
        email: null,
        hasRecoveryEmail: false,
        role: 'teacher',
        mustChangePassword: false,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /^Konto und Werkzeuge/ }));
    const missingItem = screen.getByRole('menuitem', { name: /E-Mail & Passwort-Reset/ });
    expect(missingItem).toHaveTextContent('Fehlt');

    rerender(
      <ThemeProvider>
        <AppHeader
          currentUser={{
            id: 'u1',
            username: 'anna',
            email: 'anna@schule.at',
            hasRecoveryEmail: true,
            role: 'teacher',
            mustChangePassword: false,
          }}
          currentClass={sampleClass}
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
          pendingTimeoutCount={0}
          modals={modals}
          onDownloadBackup={vi.fn()}
          onLogout={vi.fn()}
        />
      </ThemeProvider>,
    );

    const readyItem = screen.getByRole('menuitem', { name: /E-Mail & Passwort-Reset/ });
    expect(readyItem).not.toHaveTextContent('Fehlt');

    rerender(
      <ThemeProvider>
        <AppHeader
          currentUser={{
            id: 'u0',
            username: 'admin',
            email: null,
            hasRecoveryEmail: false,
            role: 'admin',
            mustChangePassword: false,
          }}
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
          isSystemAdministrator={true}
          pendingTimeoutCount={0}
          modals={modals}
          onDownloadBackup={vi.fn()}
          onLogout={vi.fn()}
        />
      </ThemeProvider>,
    );

    const adminItem = screen.getByRole('menuitem', { name: /E-Mail & Passwort-Reset/ });
    expect(adminItem).not.toHaveTextContent('Fehlt');
  });
});
