import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../components/ThemeToggle';
import { AppHeader, type AppHeaderProps } from './AppHeader';
import type { AppModals } from '../hooks/useAppModals';

function createModals(): AppModals {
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

function renderHeader(overrides: Partial<AppHeaderProps> = {}) {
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
    modals: createModals(),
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
    renderHeader();

    const avatarBtn = screen.getByRole('button', { name: 'Konto und Werkzeuge' });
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
    renderHeader();

    const confBtn = screen.getByTitle(/Klassenkonferenz/);
    const mahnungenBtn = screen.getByTitle(/Time-Out Mahnstufen/);

    expect(confBtn.className).toContain('min-h-[44px]');
    expect(confBtn.className).toContain('min-w-[44px]');
    expect(mahnungenBtn.className).toContain('min-h-[44px]');
    expect(mahnungenBtn.className).toContain('min-w-[44px]');
  });
});
