import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { StatusBanner } from './StatusBanner';
import { AppBanners } from '../../app/components/AppBanners';
import { AppHeader } from '../../app/components/AppHeader';
import { ThemeProvider } from '../ThemeToggle';
import { ConflictBanner } from '../beobachtungsGrid/GridBanners';
import { QuickGradeCard } from '../beobachtungsGrid/QuickGradeCard';
import { PupilHeader } from '../beobachtungsGrid/PupilHeader';
import { AllClassesConferenceExportModal } from '../AllClassesConferenceExportModal';
import * as api from '../../services/api';

vi.mock('../../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/api')>();
  return {
    ...actual,
    getConferenceSummary: vi.fn(),
    getAllClasses: vi.fn(),
  };
});

describe('StatusBanner primitive', () => {
  it('maps error tone to role="alert" and warning/success/info tones to role="status" with aria-atomic="true"', () => {
    const { rerender } = render(<StatusBanner tone="error">Fehler beim Laden</StatusBanner>);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Fehler beim Laden');
    expect(alert).toHaveAttribute('aria-atomic', 'true');

    rerender(<StatusBanner tone="warning">Hinweis</StatusBanner>);
    const warning = screen.getByRole('status');
    expect(warning).toHaveTextContent('Hinweis');
    expect(warning).toHaveAttribute('aria-atomic', 'true');

    rerender(<StatusBanner tone="success">Gespeichert</StatusBanner>);
    expect(screen.getByRole('status')).toHaveTextContent('Gespeichert');

    rerender(<StatusBanner tone="info">Synchronisation aktiv</StatusBanner>);
    expect(screen.getByRole('status')).toHaveTextContent('Synchronisation aktiv');
  });

  it('supports explicit liveMode overrides (assertive, polite, off)', () => {
    const { rerender, container } = render(
      <StatusBanner tone="warning" liveMode="assertive">
        Dringender Konflikt
      </StatusBanner>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Dringender Konflikt');

    rerender(
      <StatusBanner tone="error" liveMode="polite">
        Gesperrt
      </StatusBanner>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Gesperrt');

    rerender(
      <StatusBanner tone="error" liveMode="off">
        Duplikat-Karte
      </StatusBanner>,
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    const offNode = container.firstElementChild;
    expect(offNode).toHaveAttribute('aria-live', 'off');
    expect(offNode).toHaveTextContent('Duplikat-Karte');
  });

  it('keeps the same live-region node mounted when persistRegion is true', () => {
    const { rerender } = render(
      <StatusBanner density="inline" tone="success" persistRegion>
        {null}
      </StatusBanner>,
    );
    const region = screen.getByRole('status');
    expect(region).toBeEmptyDOMElement();
    expect(region).toHaveClass('sr-only');

    rerender(
      <StatusBanner density="inline" tone="success" persistRegion>
        Gespeichert
      </StatusBanner>,
    );
    const updatedRegion = screen.getByRole('status');
    expect(updatedRegion).toBe(region);
    expect(updatedRegion).toHaveTextContent('Gespeichert');
    expect(updatedRegion).not.toHaveClass('sr-only');
  });

  it('returns null when empty and persistRegion is false', () => {
    const { container } = render(<StatusBanner tone="info">{null}</StatusBanner>);
    expect(container).toBeEmptyDOMElement();
  });

  it('marks decorative icons aria-hidden="true", renders actions/dismiss with focus-ring, and never steals focus', () => {
    const onDismiss = vi.fn();
    render(
      <div>
        <button type="button">Vorheriger Fokus</button>
        <StatusBanner
          tone="error"
          icon={<AlertCircle data-testid="banner-icon" className="w-4 h-4" />}
          action={<button type="button">Erneut versuchen</button>}
          onDismiss={onDismiss}
          dismissLabel="Meldung schließen"
        >
          Verbindung verloren
        </StatusBanner>
      </div>,
    );

    const priorButton = screen.getByRole('button', { name: 'Vorheriger Fokus' });
    priorButton.focus();
    expect(document.activeElement).toBe(priorButton);

    const iconWrapper = screen.getByTestId('banner-icon').parentElement;
    expect(iconWrapper).toHaveAttribute('aria-hidden', 'true');

    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();

    const dismissButton = screen.getByRole('button', { name: 'Meldung schließen' });
    expect(dismissButton).toHaveClass('focus-ring');
    fireEvent.click(dismissButton);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders inline dismiss controls with at least 24x24px target bounds and gap-1.5 separation', () => {
    const onDismiss = vi.fn();
    render(
      <StatusBanner
        density="inline"
        tone="warning"
        action={<button type="button">Details</button>}
        onDismiss={onDismiss}
        dismissLabel="Hinweis schließen"
      >
        Aktion erforderlich
      </StatusBanner>,
    );

    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-atomic', 'true');
    expect(region).toHaveClass('gap-1.5');

    const dismissButton = screen.getByRole('button', { name: 'Hinweis schließen' });
    expect(dismissButton).toHaveClass(
      'min-h-6',
      'min-w-6',
      'inline-flex',
      'items-center',
      'justify-center',
      'focus-ring',
    );
    expect(dismissButton.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(dismissButton);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('Migrated components expose expected WCAG 2.2 live-region semantics', () => {
  it('AppBanners exposes role="alert" for load errors and role="status" for conference lock', () => {
    render(
      <AppBanners
        yellowAlertError="Netzwerkfehler"
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Netzwerkfehler');
    expect(screen.getByRole('status')).toHaveTextContent(/gesperrt/i);
  });

  it('AppHeader live sync pill exposes role="status" normally and role="alert" on connectionError', () => {
    const baseProps = {
      currentUser: { id: 'u1', username: 'lehrer', role: 'teacher' as const, teacherId: 1 },
      currentClass: { id: 1, name: '1A', grade: 1 },
      activeTab: 'schulalltag' as const,
      setActiveTab: vi.fn(),
      showAllModules: false,
      toggleAllModules: vi.fn(),
      canAccessConference: false,
      isSchoolLeadership: false,
      isAccountAdministrator: false,
      isSystemAdministrator: false,
      pendingTimeoutCount: 0,
      isConnected: true,
      connectionError: null as string | null,
      modals: {
        setConferenceModalOpen: vi.fn(),
        setAllClassesExportOpen: vi.fn(),
        setTimeoutEscalationOpen: vi.fn(),
        setHelpOpen: vi.fn(),
        setPasswordModalOpen: vi.fn(),
        setNotificationSettingsOpen: vi.fn(),
        setAdminRestoreOpen: vi.fn(),
        setAdminAccountsOpen: vi.fn(),
      } as any,
      onDownloadBackup: vi.fn(),
      onLogout: vi.fn(),
    };

    const { rerender } = render(
      <ThemeProvider>
        <AppHeader {...baseProps} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Live');

    rerender(
      <ThemeProvider>
        <AppHeader {...baseProps} isConnected={false} connectionError="WebSocket getrennt" />
      </ThemeProvider>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Störung');
  });

  it('ConflictBanner exposes role="alert" for urgent live conflicts', () => {
    render(
      <ConflictBanner
        conflict={{
          pupilId: 1,
          itemKey: 'item_1',
          currentRating: '2',
          currentVersion: 3,
          message: 'Bewertung wurde zeitgleich geändert.',
          updatedBy: 'Kollegin',
        }}
        onClear={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Bewertung wurde zeitgleich geändert.');
  });

  it('QuickGradeCard mounts a persistent role="status" container before saveSuccessMsg appears', () => {
    const baseProps = {
      votedRank: null,
      saveSuccessMsg: null as string | null,
      isAllSubjectsMode: false,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
      disabled: false,
      onQuickGrade: vi.fn(),
    };

    const { rerender } = render(<QuickGradeCard {...baseProps} />);
    const statusRegion = screen.getByRole('status');
    expect(statusRegion).toBeEmptyDOMElement();

    rerender(<QuickGradeCard {...baseProps} saveSuccessMsg="Gespeichert!" />);
    expect(screen.getByRole('status')).toBe(statusRegion);
    expect(statusRegion).toHaveTextContent('Gespeichert!');
  });

  it('PupilHeader exposes persistent role="status" for autosave states and role="alert" for save errors', () => {
    const baseProps = {
      pupil: {
        id: 1,
        class_id: 1,
        name: 'Anna Muster',
        evaluations: {},
        cards: [],
        conference: null,
      } as any,
      mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
      mySubject: { code: 'D', name: 'Deutsch', isCoreSmile: true },
      isAllSubjectsMode: false,
      rubricItemKeys: [],
      rank: null,
      rankColor: 'text-on-surface-muted',
      isSubmitted: false,
      showReopen: false,
      canWrite: true,
      isLockedByConference: false,
      isPastDeadline: false,
      isSaving: false,
      lastSavedTime: null as Date | null,
      ratingSaveError: null as string | null,
      currentHoursInfo: null,
      onSubmit: vi.fn(),
      onReset: vi.fn(),
      onReopen: vi.fn(),
      onOpenCardDrawer: vi.fn(),
      onOpenKelPdf: vi.fn(),
    };

    const { rerender } = render(<PupilHeader {...baseProps} />);
    const statusRegion = screen.getByRole('status');
    expect(statusRegion).toHaveTextContent('Auto-Save aktiv');

    rerender(<PupilHeader {...baseProps} isSaving />);
    expect(screen.getByRole('status')).toBe(statusRegion);
    expect(statusRegion).toHaveTextContent('Wird gesichert...');

    rerender(<PupilHeader {...baseProps} ratingSaveError="Timeout" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Speichern fehlgeschlagen: Timeout');
  });

  it('AllClassesConferenceExportModal announces failures once via top summary alert without per-class alert storms', async () => {
    vi.mocked(api.getAllClasses).mockResolvedValue([
      { id: 1, name: '1A', grade: 1 },
      { id: 2, name: '1B', grade: 1 },
    ]);
    vi.mocked(api.getConferenceSummary).mockRejectedValue(new Error('Server nicht erreichbar'));

    render(
      <AllClassesConferenceExportModal
        classes={[
          { id: 1, name: '1A', grade: 1 },
          { id: 2, name: '1B', grade: 1 },
        ]}
        currentUser={{ id: 'u1', username: 'admin', role: 'admin', teacherId: 1 }}
        onClose={vi.fn()}
      />,
    );

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(/Export gesperrt/i);

    const perClassErrors = screen.getAllByText(
      /konnte nicht geladen werden: Server nicht erreichbar/,
    );
    expect(perClassErrors).toHaveLength(2);
    for (const card of perClassErrors) {
      expect(card).toHaveAttribute('aria-live', 'off');
      expect(card).not.toHaveAttribute('role', 'alert');
    }
  });
});

// Keep CheckCircle2 imported cleanly if needed
void CheckCircle2;
