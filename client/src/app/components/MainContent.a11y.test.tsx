import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MainContent, type MainContentProps } from './MainContent';
import { ConfirmProvider } from '../../components/ConfirmDialog';
import { ToastProvider } from '../../components/Toast';
import { EmptyState } from '../../components/ui';
import * as api from '../../services/api';
import type { PupilWithData, RubricCriterion, SchoolClass, User } from '../../types';
import type { AppModals } from '../hooks/useAppModals';

vi.mock('../../services/api', () => ({
  getClassCards: vi.fn(),
  getClassTimeouts: vi.fn(),
  getCurrentTimetable: vi.fn(),
  getActiveTimeouts: vi.fn(),
  getTimeoutHistory: vi.fn(),
  issueCard: vi.fn(),
  revokeCard: vi.fn(),
  updateCardNote: vi.fn(),
  sendToTimeout: vi.fn(),
  resolveTimeout: vi.fn(),
  deleteTimeout: vi.fn(),
  getBehaviorOverview: vi.fn(),
  getWebUntisAbsences: vi.fn().mockResolvedValue({ absences: [] }),
}));

const baseClass: SchoolClass = {
  id: 1,
  name: '1A',
  grade: 1,
  canRate: true,
  canAccessRaster: true,
  mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
};

const baseUser: User = {
  id: 'u1',
  username: 'teacher',
  role: 'teacher',
  mustChangePassword: false,
  schoolWideBehaviour: true,
  teacherId: 1,
  teacher: { id: 1, shortName: 'TEA', fullName: 'Test Teacher' },
};

const basePupils: PupilWithData[] = [
  {
    id: 7,
    classId: 1,
    fullName: 'Anna Muster',
    isArchived: false,
    evaluations: [],
    cards: [],
    greenCardCount: 0,
    yellowCardCount: 0,
    redCardCount: 0,
  },
];

const baseCriteria: RubricCriterion[] = [
  { id: 'org', name: 'Organisation', position: 1, items: [{ key: 'org_1', label: 'Pünktlich' }] },
];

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
  kelBatchModalOpen: false,
  setKelBatchModalOpen: vi.fn(),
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

function renderMainContent(overrides: Partial<MainContentProps> = {}) {
  const props: MainContentProps = {
    activeTab: 'schulalltag',
    loadingClass: false,
    classes: [baseClass],
    currentClass: baseClass,
    currentUser: baseUser,
    pupils: basePupils,
    criteria: baseCriteria,
    selectedClassId: 1,
    classListError: null,
    classLoadError: null,
    submissionDeadline: '2099-01-01T00:00:00.000Z',
    ratingPupilId: null,
    isLockedByConference: false,
    canRateCurrentClass: true,
    schulalltagView: 'class',
    onSchulalltagViewChange: vi.fn(),
    onLwActiveCountChange: vi.fn(),
    grid: {
      softLocks: new Map(),
      conflict: null,
      onClearConflict: vi.fn(),
      onSendFocus: vi.fn(),
      onSendBlur: vi.fn(),
      onRate: vi.fn(),
    },
    modals: mockModals,
    onSelectClass: vi.fn(),
    onReloadClass: vi.fn(),
    onRetryClassList: vi.fn(),
    onRetryClass: vi.fn(),
    onSubmitPupil: vi.fn(),
    onReopenPupil: vi.fn(),
    onBatchUpdate: vi.fn(),
    ...overrides,
  };

  return render(
    <ToastProvider>
      <ConfirmProvider>
        <MainContent {...props} />
      </ConfirmProvider>
    </ToastProvider>,
  );
}

describe('MainContent view-level h1 headings', () => {
  beforeEach(() => {
    vi.mocked(api.getClassCards).mockResolvedValue([] as any);
    vi.mocked(api.getClassTimeouts).mockResolvedValue([] as any);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({ lessons: [], currentPeriod: null } as any);
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([
      {
        id: 10,
        pupil_id: 7,
        pupil_name: 'Anna Muster',
        class_name: '1A',
        kind: 'timeout',
        task_assignment: 'Seite 12 lesen',
        sent_by_short: 'TEA',
        sent_at: new Date().toISOString(),
      },
    ] as any);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([] as any);
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [{ id: 1, name: '1A', grade: 1 }],
      pupils: [
        {
          id: 7,
          fullName: 'Anna Muster',
          classId: 1,
          className: '1A',
          grade: 1,
          rank: null,
          stage: null,
          counts: { green: 0, yellow: 0, red: 0, timeout: 0, cooldown: 0 },
          activeIncident: null,
          canRecord: true,
        },
      ],
    } as any);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders one h1 in Schulalltag class view', async () => {
    renderMainContent({ activeTab: 'schulalltag', schulalltagView: 'class' });

    const headings = await screen.findAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('Klasse 1A');
  });

  it('renders one h1 in Lernwerkstatt view with h2 child headings and no skipped levels', async () => {
    renderMainContent({ activeTab: 'schulalltag', schulalltagView: 'lw' });

    const h1s = await screen.findAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent(/Lernwerkstatt/);

    await waitFor(() => {
      const h2s = screen.getAllByRole('heading', { level: 2 });
      expect(h2s.some((h) => h.textContent?.includes('Anna Muster'))).toBe(true);
    });
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
  });

  it('renders one h1 in Alle Klassen view', async () => {
    renderMainContent({ activeTab: 'schulalltag', schulalltagView: 'all' });

    const h1s = await screen.findAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent('Schülerstatus der Klassen');
  });

  it('renders one sr-only h1 in Einstufung view before the h2 pupil heading', async () => {
    renderMainContent({ activeTab: 'bewertung' });

    const h1s = await screen.findAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent('Einstufung – Klasse 1A');
    expect(h1s[0]).toHaveClass('sr-only');

    const h2s = await screen.findAllByRole('heading', { level: 2 });
    expect(h2s.some((h) => h.textContent?.includes('Anna Muster'))).toBe(true);
  });

  it('renders one h1 for top-level EmptyState views and keeps <p> by default', () => {
    const { rerender } = renderMainContent({
      activeTab: 'schulalltag',
      currentClass: null,
      classes: [],
      pupils: [],
    });

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Keine Klassen zugewiesen oder verfügbar.',
    );

    rerender(
      <ToastProvider>
        <ConfirmProvider>
          <EmptyState title="Nested empty state" />
        </ConfirmProvider>
      </ToastProvider>,
    );
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('Nested empty state').tagName).toBe('P');
  });
});
