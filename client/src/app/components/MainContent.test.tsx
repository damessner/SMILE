import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MainContent, preloadSchulalltag, type MainContentProps } from './MainContent';
import type { AppModals } from '../hooks/useAppModals';
import type { SchoolClass, User } from '../../types';

const gridFactorySpy = vi.fn();
const gridRenderSpy = vi.fn();
let shouldFailStatistics = false;
let shouldFailSchulalltag = false;

vi.mock('../../components/BeobachtungsGrid', () => {
  gridFactorySpy();
  return {
    BeobachtungsGrid: (props: unknown) => {
      gridRenderSpy(props);
      return <div data-testid="beobachtungs-grid">BeobachtungsGrid Loaded</div>;
    },
  };
});

vi.mock('../../components/SchoolStatistics', () => ({
  SchoolStatistics: () => {
    if (shouldFailStatistics) {
      throw new Error('Failed to fetch dynamically imported module: SchoolStatistics.js');
    }
    return <div data-testid="school-statistics">SchoolStatistics Loaded</div>;
  },
}));

vi.mock('../../components/Schulalltag', () => ({
  Schulalltag: () => {
    if (shouldFailSchulalltag) {
      throw new Error('Failed to fetch dynamically imported module: Schulalltag.js');
    }
    return <div data-testid="schulalltag-view">Schulalltag Loaded</div>;
  },
}));

function createModals(): AppModals {
  return {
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
  };
}

const currentUser: User = {
  id: 'u-1',
  username: 'teacher1',
  role: 'teacher',
  mustChangePassword: false,
  teacherId: 1,
};

const currentClass: SchoolClass = {
  id: 1,
  name: '1A',
  grade: 1,
  canRate: true,
  canAccessRaster: true,
  mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
};

function baseProps(overrides: Partial<MainContentProps> = {}): MainContentProps {
  return {
    activeTab: 'schulalltag',
    loadingClass: false,
    classes: [currentClass],
    currentClass,
    currentUser,
    pupils: [],
    criteria: [],
    selectedClassId: currentClass.id,
    classListError: null,
    classLoadError: null,
    submissionDeadline: null,
    ratingPupilId: null,
    isLockedByConference: false,
    canRateCurrentClass: true,
    grid: {
      softLocks: new Map(),
      conflict: null,
      onClearConflict: vi.fn(),
      onSendFocus: vi.fn(),
      onSendBlur: vi.fn(),
      onRate: vi.fn(),
    },
    modals: createModals(),
    onSelectClass: vi.fn(),
    onReloadClass: vi.fn(),
    onRetryClassList: vi.fn(),
    onRetryClass: vi.fn(),
    onSubmitPupil: vi.fn(),
    onReopenPupil: vi.fn(),
    onBatchUpdate: vi.fn(),
    ...overrides,
  };
}

describe('MainContent lazy BeobachtungsGrid boundary', () => {
  beforeEach(() => {
    gridFactorySpy.mockClear();
    gridRenderSpy.mockClear();
    shouldFailStatistics = false;
    shouldFailSchulalltag = false;
  });

  it('renders Schulalltag without loading BeobachtungsGrid, then lazily loads BeobachtungsGrid on bewertung', async () => {
    const { rerender } = render(<MainContent {...baseProps({ activeTab: 'schulalltag' })} />);

    expect(await screen.findByTestId('schulalltag-view')).toBeInTheDocument();
    await Promise.resolve();
    expect(gridFactorySpy).not.toHaveBeenCalled();
    expect(gridRenderSpy).not.toHaveBeenCalled();

    rerender(<MainContent {...baseProps({ activeTab: 'bewertung' })} />);

    expect(await screen.findByTestId('beobachtungs-grid')).toHaveTextContent('BeobachtungsGrid Loaded');
    expect(gridFactorySpy).toHaveBeenCalledTimes(1);
    expect(gridRenderSpy).toHaveBeenCalledTimes(1);
  });

  it('isolates a SchoolStatistics failure inside ChunkErrorBoundary and resets when switching class or tab', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    shouldFailStatistics = true;

    const { rerender } = render(<MainContent {...baseProps({ activeTab: 'statistics' })} />);

    expect(await screen.findByText('Ansicht konnte nicht geladen werden')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Seite neu laden' })).toBeInTheDocument();

    // Switching to another class resets ChunkErrorBoundary via resetKeys.
    shouldFailStatistics = false;
    rerender(<MainContent {...baseProps({ activeTab: 'statistics', selectedClassId: 2 })} />);

    expect(await screen.findByTestId('school-statistics')).toHaveTextContent(
      'SchoolStatistics Loaded',
    );

    // Switching tabs also keeps navigation working cleanly.
    rerender(<MainContent {...baseProps({ activeTab: 'schulalltag', selectedClassId: 2 })} />);
    expect(await screen.findByTestId('schulalltag-view')).toBeInTheDocument();
    consoleSpy.mockRestore();
  });

  it('isolates a Schulalltag chunk failure inside ChunkErrorBoundary and recovers when switching class', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    shouldFailSchulalltag = true;

    const { rerender } = render(<MainContent {...baseProps({ activeTab: 'schulalltag' })} />);

    expect(await screen.findByText('Ansicht konnte nicht geladen werden')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Ansicht konnte nicht geladen werden',
    );
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Seite neu laden' })).toBeInTheDocument();

    shouldFailSchulalltag = false;
    rerender(<MainContent {...baseProps({ activeTab: 'schulalltag', selectedClassId: 2 })} />);
    expect(await screen.findByTestId('schulalltag-view')).toBeInTheDocument();
    consoleSpy.mockRestore();
  });

  it('returns the same promise on repeated preloadSchulalltag calls', async () => {
    const first = preloadSchulalltag();
    const second = preloadSchulalltag();
    expect(second).toBe(first);
    const mod = await first;
    expect(mod.default).toBeDefined();
  });
});
