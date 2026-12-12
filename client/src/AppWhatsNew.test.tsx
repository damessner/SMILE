import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { App } from './App';
import * as api from './services/api';
import { ConfirmProvider } from './components/ConfirmDialog';
import { ThemeProvider } from './components/ThemeToggle';
import { ToastProvider } from './components/Toast';
import { LATEST_RELEASE, whatsNewStorageKey } from './lib/releases';
import { onboardingTourStorageKey } from './lib/onboarding';

vi.mock('./services/api', () => ({
  SESSION_EXPIRED_EVENT: 'smile-session-expired',
  getMe: vi.fn(),
  getClasses: vi.fn(),
  getClassPupils: vi.fn(),
  getClassRubric: vi.fn(),
  getYellowCardAlerts: vi.fn(),
  getCurrentTimetable: vi.fn(),
  getTimeoutEscalations: vi.fn(),
  getNotificationPreferences: vi.fn(),
  saveNotificationPreferences: vi.fn(),
  logout: vi.fn(),
  exportBackup: vi.fn(),
  getWebUntisAccount: vi.fn().mockResolvedValue({ connected: false, account: null }),
  getWebUntisOutbox: vi.fn().mockResolvedValue({ items: [], pendingCount: 0, failedCount: 0 }),
  retryWebUntisOutbox: vi.fn(),
}));

vi.mock('./hooks/useLiveSync', () => ({
  useLiveSync: () => ({
    isConnected: true,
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
  }),
}));

vi.mock('./components/LoginModal', () => ({
  LoginModal: () => <div role="dialog">Login</div>,
}));

vi.mock('./components/ForcePasswordChange', () => ({
  ForcePasswordChange: () => <div data-testid="force-password-change" />,
}));

vi.mock('./components/OnboardingTour', () => ({
  OnboardingTour: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="onboarding-tour-stub">
        <button type="button" onClick={onClose}>
          Close tour stub
        </button>
      </div>
    ) : null,
}));

// The real dialogs have their own suite; here only startup coordination matters.
vi.mock('./components/ReleaseNotes', () => ({
  WhatsNewDialog: () => <div data-testid="whats-new-stub" />,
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

describe('startup onboarding tour & "Was ist neu?" coordination', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(api.getMe).mockResolvedValue(user as any);
    vi.mocked(api.getClasses).mockResolvedValue([] as any);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({} as any);
    vi.mocked(api.getYellowCardAlerts).mockResolvedValue([] as any);
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({ totalPendingCount: 0 } as any);
  });

  afterEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('auto-opens the onboarding tour for a fresh teacher without opening WhatsNewDialog', async () => {
    renderApp();

    expect(await screen.findByTestId('onboarding-tour-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('whats-new-stub')).toBeNull();
    expect(window.localStorage.getItem(onboardingTourStorageKey('teacher'))).toBe('true');
    expect(window.localStorage.getItem(whatsNewStorageKey('teacher'))).toBe('true');
    expect(whatsNewStorageKey('teacher')).toContain(LATEST_RELEASE.version);
  });

  it('opens WhatsNewDialog for a returning teacher who has already seen the tour', async () => {
    window.localStorage.setItem(onboardingTourStorageKey('teacher'), 'true');

    renderApp();

    expect(await screen.findByTestId('whats-new-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('onboarding-tour-stub')).toBeNull();
    expect(window.localStorage.getItem(whatsNewStorageKey('teacher'))).toBe('true');
  });

  it('stays closed for a teacher who has already seen both the tour and this release', async () => {
    window.localStorage.setItem(onboardingTourStorageKey('teacher'), 'true');
    window.localStorage.setItem(whatsNewStorageKey('teacher'), 'true');

    renderApp();

    await screen.findByRole('banner');
    expect(screen.queryByTestId('onboarding-tour-stub')).toBeNull();
    expect(screen.queryByTestId('whats-new-stub')).toBeNull();
  });

  it('never auto-opens the tour or overwrites flags in a read-only viewAs session', async () => {
    vi.mocked(api.getMe).mockResolvedValue({ ...user, viewAs: true } as any);

    renderApp();

    await screen.findByRole('banner');
    expect(screen.queryByTestId('onboarding-tour-stub')).toBeNull();
    expect(screen.queryByTestId('whats-new-stub')).toBeNull();
    expect(window.localStorage.getItem(onboardingTourStorageKey('teacher'))).toBeNull();
    expect(window.localStorage.getItem(whatsNewStorageKey('teacher'))).toBeNull();
  });

  it('waits until after mustChangePassword before auto-opening the tour', async () => {
    vi.mocked(api.getMe).mockResolvedValue({ ...user, mustChangePassword: true } as any);

    renderApp();

    expect(await screen.findByTestId('force-password-change')).toBeInTheDocument();
    expect(screen.queryByTestId('onboarding-tour-stub')).toBeNull();
    expect(window.localStorage.getItem(onboardingTourStorageKey('teacher'))).toBeNull();
  });

  it('allows replaying the tour directly from the account menu', async () => {
    window.localStorage.setItem(onboardingTourStorageKey('teacher'), 'true');
    window.localStorage.setItem(whatsNewStorageKey('teacher'), 'true');

    renderApp();

    const accountBtn = await screen.findByRole('button', { name: 'Konto und Werkzeuge' });
    fireEvent.click(accountBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: /Einführungstour starten/i }));

    expect(await screen.findByTestId('onboarding-tour-stub')).toBeInTheDocument();
  });
});
