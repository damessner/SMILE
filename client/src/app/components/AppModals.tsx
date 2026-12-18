import { Suspense, useRef, useState } from 'react';
import { ChunkErrorBoundary } from '../../components/ChunkErrorBoundary';
import { ModalLoadingFallback } from '../../components/ModalLoadingFallback';
import { Button, Dialog } from '../../components/ui';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { setWebUntisAutoSyncCards, type WebUntisAccountStatus } from '../../services/api';
import type { PupilWithData, RubricCriterion, SchoolClass, User } from '../../types';
import type { AppModals } from '../hooks/useAppModals';
import type { AppTab } from '../types';

const AdminAccountsModal = lazyWithRetry(() =>
  import('../../components/AdminAccountsModal').then((m) => ({ default: m.AdminAccountsModal })),
);
const AdminRestoreModal = lazyWithRetry(() =>
  import('../../components/AdminRestoreModal').then((m) => ({ default: m.AdminRestoreModal })),
);
const CardDrawer = lazyWithRetry(() =>
  import('../../components/CardDrawer').then((m) => ({ default: m.CardDrawer })),
);
const KelPdfModal = lazyWithRetry(() =>
  import('../../components/KelPdfModal').then((m) => ({ default: m.KelPdfModal })),
);
const PupilManagerModal = lazyWithRetry(() =>
  import('../../components/PupilManagerModal').then((m) => ({ default: m.PupilManagerModal })),
);
const ConferenceVotingModal = lazyWithRetry(() =>
  import('../../components/ConferenceVotingModal').then((m) => ({
    default: m.ConferenceVotingModal,
  })),
);
const TeacherClassReportModal = lazyWithRetry(() =>
  import('../../components/TeacherClassReportModal').then((m) => ({
    default: m.TeacherClassReportModal,
  })),
);
const AllClassesConferenceExportModal = lazyWithRetry(() =>
  import('../../components/AllClassesConferenceExportModal').then((m) => ({
    default: m.AllClassesConferenceExportModal,
  })),
);
const TimeoutEscalationModal = lazyWithRetry(() =>
  import('../../components/TimeoutEscalationModal').then((m) => ({
    default: m.TimeoutEscalationModal,
  })),
);
const OnboardingTour = lazyWithRetry(() =>
  import('../../components/OnboardingTour').then((m) => ({ default: m.OnboardingTour })),
);
const ReleaseHistoryModal = lazyWithRetry(() =>
  import('../../components/ReleaseNotes').then((m) => ({ default: m.ReleaseHistoryModal })),
);
const WhatsNewDialog = lazyWithRetry(() =>
  import('../../components/ReleaseNotes').then((m) => ({ default: m.WhatsNewDialog })),
);
const NotificationSettingsModal = lazyWithRetry(() =>
  import('../../components/NotificationSettingsModal').then((m) => ({
    default: m.NotificationSettingsModal,
  })),
);
const AccountEmailModal = lazyWithRetry(() =>
  import('../../components/AccountEmailModal').then((m) => ({
    default: m.AccountEmailModal,
  })),
);
const BehaviorTagManagerModal = lazyWithRetry(() =>
  import('../../components/BehaviorTagManagerModal').then((m) => ({
    default: m.BehaviorTagManagerModal,
  })),
);
const WebUntisConnectModal = lazyWithRetry(() =>
  import('../../features/webuntis/WebUntisConnectModal').then((m) => ({
    default: m.WebUntisConnectModal,
  })),
);

export interface AppModalsProps {
  modals: AppModals;
  currentUser: User;
  currentClass: SchoolClass | null;
  classes: SchoolClass[];
  selectedClassId: number | null;
  pupils: PupilWithData[];
  criteria: RubricCriterion[];
  roundName?: string | null;
  submissionDeadline?: string | null;
  officialConferenceDate?: string | null;
  isAccountAdministrator: boolean;
  isSystemAdministrator: boolean;
  canAccessConference: boolean;
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  schulalltagView: 'class' | 'lw' | 'all';
  setSchulalltagView: (view: 'class' | 'lw' | 'all') => void;
  loadClassData: (classId: number) => Promise<void>;
  refreshPendingTimeoutCount: () => void;
  onReloadSelectedClass: () => void;
  webUntisAccountStatus?: WebUntisAccountStatus | null;
  onWebUntisConnected?: () => void;
  onWebUntisDisconnected?: () => void;
  onWebUntisAutoSyncChanged?: (enabled: boolean) => void;
  onUserEmailUpdated?: (email: string | null) => void;
}

/** Every modal, drawer and the onboarding tour, each mounted only while open. */
export function AppModals({
  modals,
  currentUser,
  currentClass,
  classes,
  selectedClassId,
  pupils,
  criteria,
  roundName = null,
  submissionDeadline = null,
  officialConferenceDate = null,
  isAccountAdministrator,
  isSystemAdministrator,
  canAccessConference,
  activeTab,
  setActiveTab,
  schulalltagView,
  setSchulalltagView,
  loadClassData,
  refreshPendingTimeoutCount,
  onReloadSelectedClass,
  webUntisAccountStatus = null,
  onWebUntisConnected,
  onWebUntisDisconnected,
  onWebUntisAutoSyncChanged,
  onUserEmailUpdated,
}: AppModalsProps) {
  const [savingAutoSyncPrompt, setSavingAutoSyncPrompt] = useState(false);
  const [autoSyncPromptDismissed, setAutoSyncPromptDismissed] = useState(false);
  const [autoSyncPromptError, setAutoSyncPromptError] = useState<string | null>(null);
  const autoSyncYesRef = useRef<HTMLButtonElement>(null);
  const {
    activeCardDrawer,
    setActiveCardDrawer,
    activeKelPupil,
    setActiveKelPupil,
    pupilManagerOpen,
    setPupilManagerOpen,
    conferenceModalOpen,
    setConferenceModalOpen,
    teacherReportModalOpen,
    setTeacherReportModalOpen,
    allClassesExportOpen,
    setAllClassesExportOpen,
    adminAccountsOpen,
    setAdminAccountsOpen,
    adminRestoreOpen,
    setAdminRestoreOpen,
    timeoutEscalationOpen,
    setTimeoutEscalationOpen,
    onboardingOpen,
    setOnboardingOpen,
    whatsNewOpen,
    setWhatsNewOpen,
    releaseHistoryOpen,
    setReleaseHistoryOpen,
    notificationSettingsOpen,
    setNotificationSettingsOpen,
    accountEmailOpen,
    setAccountEmailOpen,
    behaviorTagManagerOpen,
    setBehaviorTagManagerOpen,
    webUntisConnectOpen,
    setWebUntisConnectOpen,
  } = modals;

  const modalResetKeys = [
    Boolean(conferenceModalOpen && classes.length > 0),
    Boolean(allClassesExportOpen && currentUser),
    Boolean(teacherReportModalOpen && currentClass && currentUser),
    Boolean(adminAccountsOpen && isAccountAdministrator),
    Boolean(adminRestoreOpen && isSystemAdministrator),
    activeCardDrawer?.pupilId ?? null,
    activeKelPupil?.id ?? null,
    Boolean(pupilManagerOpen && currentClass),
    timeoutEscalationOpen,
    notificationSettingsOpen,
    accountEmailOpen,
    behaviorTagManagerOpen,
    whatsNewOpen,
    releaseHistoryOpen,
    onboardingOpen,
  ];

  return (
    <ChunkErrorBoundary
      variant="modal"
      onClose={modals.resetModals}
      resetKeys={modalResetKeys}
    >
      <Suspense fallback={<ModalLoadingFallback onCancel={modals.resetModals} />}>
      {conferenceModalOpen && classes.length > 0 && (
        <ConferenceVotingModal
          classes={classes}
          initialClassId={selectedClassId || classes[0].id}
          currentUser={currentUser}
          onClose={() => setConferenceModalOpen(false)}
          onOpenAllClassesExport={() => setAllClassesExportOpen(true)}
          onVotesUpdated={onReloadSelectedClass}
        />
      )}

      {allClassesExportOpen && currentUser && (
        <AllClassesConferenceExportModal
          classes={classes}
          onClose={() => setAllClassesExportOpen(false)}
        />
      )}

      {teacherReportModalOpen && currentClass && currentUser && (
        <TeacherClassReportModal
          currentClass={currentClass}
          pupils={pupils}
          criteria={criteria}
          currentUser={currentUser}
          roundName={roundName}
          submissionDeadline={submissionDeadline}
          officialConferenceDate={officialConferenceDate}
          onClose={() => setTeacherReportModalOpen(false)}
        />
      )}

      {adminAccountsOpen && isAccountAdministrator && (
        <AdminAccountsModal
          currentUserRole={currentUser.role}
          onClose={() => setAdminAccountsOpen(false)}
        />
      )}

      {adminRestoreOpen && isSystemAdministrator && (
        <AdminRestoreModal onClose={() => setAdminRestoreOpen(false)} />
      )}

      {activeCardDrawer && selectedClassId && (
        <CardDrawer
          pupilId={activeCardDrawer.pupilId}
          pupilName={activeCardDrawer.name}
          classId={selectedClassId}
          canManageTags={isAccountAdministrator || currentUser.role === 'admin' || currentUser.role === 'head_teacher'}
          onManageTags={() => setBehaviorTagManagerOpen(true)}
          onCardUpdated={() => loadClassData(selectedClassId)}
          onClose={() => setActiveCardDrawer(null)}
        />
      )}

      {activeKelPupil && currentClass && (
        <KelPdfModal
          pupil={activeKelPupil}
          className={currentClass.name}
          criteria={criteria}
          subjects={currentClass.mySubjects}
          roundName={roundName}
          onClose={() => setActiveKelPupil(null)}
        />
      )}

      {pupilManagerOpen && currentClass && (
        <PupilManagerModal
          currentClass={currentClass}
          classes={classes}
          pupils={pupils}
          onPupilsChanged={() => loadClassData(currentClass.id)}
          onClose={() => setPupilManagerOpen(false)}
        />
      )}

      {timeoutEscalationOpen && (
        <TimeoutEscalationModal
          onClose={() => {
            setTimeoutEscalationOpen(false);
            onReloadSelectedClass();
          }}
          onUpdated={refreshPendingTimeoutCount}
        />
      )}

      {notificationSettingsOpen && (
        <NotificationSettingsModal
          accountEmail={currentUser.email ?? null}
          onClose={() => setNotificationSettingsOpen(false)}
        />
      )}

      {accountEmailOpen && currentUser.role !== 'pupil' && !currentUser.viewAs && (
        <AccountEmailModal
          currentUser={currentUser}
          onEmailUpdated={(nextEmail) => onUserEmailUpdated?.(nextEmail)}
          onClose={() => setAccountEmailOpen(false)}
        />
      )}

      {behaviorTagManagerOpen && (
        <BehaviorTagManagerModal onClose={() => setBehaviorTagManagerOpen(false)} />
      )}

      {webUntisConnectOpen && (
        <WebUntisConnectModal
          isOpen={webUntisConnectOpen}
          onClose={() => setWebUntisConnectOpen(false)}
          accountStatus={webUntisAccountStatus}
          onSuccess={() => {
            onWebUntisConnected?.();
          }}
          onDisconnected={() => {
            onWebUntisDisconnected?.();
          }}
          autoSyncCards={currentUser.webuntisAutoSyncCards ?? null}
          onAutoSyncCardsChanged={onWebUntisAutoSyncChanged}
        />
      )}

      {/* First-login WebUntis Auto-Sync Card Opt-In */}
      {!currentUser.viewAs &&
        !currentUser.mustChangePassword &&
        currentUser.role !== 'pupil' &&
        currentUser.webuntisAutoSyncCards === null &&
        !autoSyncPromptDismissed &&
        !onboardingOpen &&
        !whatsNewOpen && (
          <Dialog
            onClose={() => {
              if (!savingAutoSyncPrompt) setAutoSyncPromptDismissed(true);
            }}
            labelledBy="webuntis-autosync-optin-title"
            initialFocusRef={autoSyncYesRef}
            panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-md p-6 shadow-xl space-y-4"
          >
            <div className="space-y-2">
              <h2
                id="webuntis-autosync-optin-title"
                className="text-lg font-bold text-on-surface"
              >
                Klassenbucheintrag bei Karten aktivieren?
              </h2>
              <p className="text-sm text-on-surface leading-relaxed">
                Möchten Sie, dass Karten automatisch auch als Klassenbucheintrag vermerkt werden?
              </p>
              <p className="text-xs text-on-surface-muted leading-relaxed">
                Grüne, gelbe und rote Karten sowie Time-Outs und Cool-Downs werden für den jeweiligen Schüler
                direkt in der passenden Unterrichtsstunde unter „Verhalten“ eingetragen. Sie können dies jederzeit
                im WebUntis-Menü wieder ändern.
              </p>
            </div>

            {autoSyncPromptError && (
              <p className="text-xs font-semibold text-critical">{autoSyncPromptError}</p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={savingAutoSyncPrompt}
                onClick={async () => {
                  setSavingAutoSyncPrompt(true);
                  setAutoSyncPromptError(null);
                  try {
                    await setWebUntisAutoSyncCards(false);
                    onWebUntisAutoSyncChanged?.(false);
                  } catch (err) {
                    setAutoSyncPromptError(
                      err instanceof Error ? err.message : 'Einstellung konnte nicht gespeichert werden.',
                    );
                  } finally {
                    setSavingAutoSyncPrompt(false);
                  }
                }}
              >
                Nein
              </Button>
              <Button
                ref={autoSyncYesRef}
                type="button"
                variant="primary"
                disabled={savingAutoSyncPrompt}
                onClick={async () => {
                  setSavingAutoSyncPrompt(true);
                  setAutoSyncPromptError(null);
                  try {
                    await setWebUntisAutoSyncCards(true);
                    onWebUntisAutoSyncChanged?.(true);
                  } catch (err) {
                    setAutoSyncPromptError(
                      err instanceof Error ? err.message : 'Einstellung konnte nicht gespeichert werden.',
                    );
                  } finally {
                    setSavingAutoSyncPrompt(false);
                  }
                }}
              >
                Ja, automatisch vermerken
              </Button>
            </div>
          </Dialog>
        )}

      {/* One-time "Was ist neu?" notice for the current release */}
      {whatsNewOpen && (
        <WhatsNewDialog
          currentUser={currentUser}
          onClose={() => setWhatsNewOpen(false)}
          onOpenHistory={() => {
            setWhatsNewOpen(false);
            setReleaseHistoryOpen(true);
          }}
        />
      )}

      {/* Help menu content: full release history plus tour entry point */}
      {releaseHistoryOpen && (
        <ReleaseHistoryModal
          onClose={() => setReleaseHistoryOpen(false)}
          onStartTour={() => {
            setReleaseHistoryOpen(false);
            setOnboardingOpen(true);
          }}
        />
      )}

      {/* Interactive Spotlight Onboarding Tour */}
      {onboardingOpen && (
        <OnboardingTour
          isOpen={onboardingOpen}
          onClose={() => setOnboardingOpen(false)}
          currentUser={currentUser}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          schulalltagView={schulalltagView}
          setSchulalltagView={setSchulalltagView}
          canAccessConference={canAccessConference}
        />
      )}
      </Suspense>
    </ChunkErrorBoundary>
  );
}
