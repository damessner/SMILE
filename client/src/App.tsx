import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ClassSyncState } from './hooks/useLiveSync';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { offlineOutbox, useOfflineOutbox, type OutboxFlushResult } from './services/offlineOutbox';
import { LoginModal } from './components/LoginModal';
import { OutboxDrawer } from './components/OutboxDrawer';
import { ForcePasswordChange } from './components/ForcePasswordChange';
import { useToast } from './components/Toast';
import { useTheme } from './components/ThemeToggle';
import { useModuleVisibility } from './app/hooks/useModuleVisibility';
import { useYellowCardAlerts } from './app/hooks/useYellowCardAlerts';
import { useClassData } from './app/hooks/useClassData';
import { useBehaviorData } from './app/hooks/useBehaviorData';
import { useAuthSession } from './app/hooks/useAuthSession';
import { useAppLiveSync } from './app/hooks/useAppLiveSync';
import { useAppModals } from './app/hooks/useAppModals';
import { useDocumentTitle } from './app/hooks/useDocumentTitle';
import { createRefreshCoordinator } from './app/refreshCoordinator';
import { hasSeenLatestRelease, markLatestReleaseSeen } from './lib/releases';
import { hasSeenOnboardingTour, markOnboardingTourSeen } from './lib/onboarding';
import { useTimeoutEscalations } from './app/hooks/useTimeoutEscalations';
import { canWriteSubjectInClass, isSchoolLeadershipUser } from './app/helpers';
import { createRatingWriteHandlers, downloadBackup } from './app/actions';
import { stopViewAs } from './services/api';
import { AppHeader } from './app/components/AppHeader';
import { MobileBottomNav } from './app/components/MobileBottomNav';
import { ClassNavBar } from './app/components/ClassNavBar';
import { AppBanners } from './app/components/AppBanners';
import { MainContent } from './app/components/MainContent';
import { AppModals } from './app/components/AppModals';

export function App() {
  const toast = useToast();
  const { forceDark } = useTheme();
  const { isOnline } = useNetworkStatus();
  const outbox = useOfflineOutbox();
  const { activeTab, setActiveTab, showAllModules, toggleAllModules } = useModuleVisibility();
  const [schulalltagView, setSchulalltagView] = useState<'class' | 'lw' | 'all'>('class');
  const [lwActiveCount, setLwActiveCount] = useState(0);
  const [classSelectVersion, setClassSelectVersion] = useState(0);
  const [outboxDrawerOpen, setOutboxDrawerOpen] = useState(false);
  const modals = useAppModals();
  const { conferenceModalOpen } = modals;

  /*
    The conference view is projected in a darkened room, where washed-out colours
    are harder to read rather than easier. Force it dark regardless of the user's
    light/dark preference, and restore their theme on exit.
  */
  useEffect(() => {
    forceDark(conferenceModalOpen);
    return () => forceDark(false);
  }, [conferenceModalOpen, forceDark]);

  const {
    yellowAlerts,
    yellowAlertError,
    setYellowAlerts,
    setYellowAlertError,
    refreshYellowCardAlerts,
  } = useYellowCardAlerts();

  const refreshCoordinator = useMemo(() => createRefreshCoordinator(), []);

  // useLiveSync needs the class loader's callbacks, and the class loader must seed the
  // live-sync state that useLiveSync owns. The ref breaks that cycle: it is refreshed on
  // every render, before any effect or load can call it.
  const syncSeedRef = useRef<(classId: number, patch: Partial<ClassSyncState>) => void>(() => {});
  const classData = useClassData({
    refreshYellowCardAlerts,
    seedClassSyncState: (classId, patch) => syncSeedRef.current(classId, patch),
    coordinator: refreshCoordinator,
  });
  const {
    classes,
    loadingClasses,
    classListError,
    selectedClassId,
    pupils,
    criteria,
    submissionDeadline,
    officialConferenceDate,
    roundName,
    loadingClass,
    classLoadError,
    loadClassData,
    loadClasses,
  } = classData;

  const clearBehaviorStateRef = useRef<() => void>(() => {});
  const clearAllClassState = useCallback(() => {
    classData.clearClassState();
    clearBehaviorStateRef.current();
    refreshCoordinator.reset();
  }, [classData.clearClassState, refreshCoordinator]);

  const { currentUser, loadingAuth, authBootError, retryAuthBoot, handleLoginSuccess, handleLogout, handlePasswordChanged } =
    useAuthSession({
      toast,
      loadClasses,
      clearClassState: clearAllClassState,
      setLoadingClass: classData.setLoadingClass,
      setYellowAlerts,
      setYellowAlertError,
    });

  // Start class cards/timeouts and active timeouts as soon as selectedClassId is known
  // rather than waiting for MainContent to exit the skeleton and mount Schulalltag.
  const behaviorData = useBehaviorData({
    enabled: activeTab === 'schulalltag' && Boolean(currentUser && !currentUser.mustChangePassword),
    selectedClassId,
    onActiveTimeoutCountChange: setLwActiveCount,
    coordinator: refreshCoordinator,
  });
  clearBehaviorStateRef.current = behaviorData.clearBehaviorState;

  // Modal state and offline outbox can hold pupil entries. Hydrate persisted entries
  // for the signed-in teacher on boot/reload, and clear persisted + in-memory entries
  // immediately on logout or user switch on a shared device.
  const resetModals = modals.resetModals;
  const prevUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (loadingAuth) return;
    const nextUserId = currentUser?.id != null ? String(currentUser.id) : null;
    if (prevUserIdRef.current !== nextUserId) {
      resetModals();
      setOutboxDrawerOpen(false);
      if (prevUserIdRef.current !== null) {
        offlineOutbox.clearPersistedForUser(prevUserIdRef.current);
      }
      offlineOutbox.setActiveUser(nextUserId);
      prevUserIdRef.current = nextUserId;
    }
  }, [loadingAuth, currentUser?.id, resetModals]);

  const handleLogoutWithOutboxClear = useCallback(() => {
    if (currentUser?.id != null) {
      offlineOutbox.clearPersistedForUser(currentUser.id);
    }
    offlineOutbox.clear();
    offlineOutbox.setActiveUser(null);
    setOutboxDrawerOpen(false);
    prevUserIdRef.current = null;
    return handleLogout();
  }, [currentUser?.id, handleLogout]);

  // Warn before closing or reloading the tab whenever unsent or failed entries remain.
  useEffect(() => {
    if (outbox.pendingCount === 0 && outbox.failedCount === 0) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [outbox.pendingCount, outbox.failedCount]);

  /*
    Coordinate one-shot startup modals after login (and after any mandatory
    password change):
      1. Brand-new users automatically get the spotlight onboarding tour once
         per username; mark the latest release seen too so WhatsNewDialog does
         not collide with or immediately follow the tour.
      2. Returning users who have already seen the tour get the one-time
         "Was ist neu?" notice once per release.
      3. Read-only "view as" sessions never auto-open either dialog or consume
         the viewed teacher's storage flags.
  */
  useEffect(() => {
    if (!currentUser || currentUser.viewAs || currentUser.mustChangePassword) return;
    if (!hasSeenOnboardingTour(currentUser.username)) {
      markOnboardingTourSeen(currentUser.username);
      markLatestReleaseSeen(currentUser.username);
      modals.setWhatsNewOpen(false);
      modals.setOnboardingOpen(true);
      return;
    }
    if (hasSeenLatestRelease(currentUser.username)) return;
    markLatestReleaseSeen(currentUser.username);
    modals.setWhatsNewOpen(true);
  }, [currentUser?.username, currentUser?.viewAs, currentUser?.mustChangePassword]);

  const live = useAppLiveSync({
    selectedClassId,
    currentUser,
    loadClassData,
    refreshYellowCardAlerts,
    setPupils: classData.setPupils,
    coordinator: refreshCoordinator,
  });
  syncSeedRef.current = live.setClassSyncState;

  const OUTBOX_BACKOFF_DELAYS_MS = [15_000, 30_000, 60_000] as const;
  const backoffAttemptRef = useRef(0);
  const backoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevOnlineRef = useRef(isOnline);
  const prevConnectedRef = useRef(live.isConnected);
  const prevHydratedUserRef = useRef<string | null>(null);

  const clearBackoffTimer = useCallback(() => {
    if (backoffTimerRef.current !== null) {
      clearTimeout(backoffTimerRef.current);
      backoffTimerRef.current = null;
    }
  }, []);

  const refreshViewsAfterOutboxReplay = useCallback(async () => {
    const tasks: Array<Promise<unknown>> = [
      refreshYellowCardAlerts(),
      behaviorData.loadTimeoutsData({ rerunIfInFlight: true }),
    ];
    if (selectedClassId) {
      tasks.push(loadClassData(selectedClassId));
      tasks.push(behaviorData.loadClassCards(selectedClassId, { rerunIfInFlight: true }));
    }
    await Promise.allSettled(tasks);
  }, [refreshYellowCardAlerts, behaviorData.loadTimeoutsData, behaviorData.loadClassCards, selectedClassId, loadClassData]);

  const reportOutboxResult = useCallback(
    (result: OutboxFlushResult) => {
      if (result.lockedClassIds.length > 0) {
        toast.error(
          'Die Klassenkonferenz ist gesperrt. Ausstehende Bewertungen für diese Klasse wurden verworfen.',
        );
      }
      if (result.sentCount > 0) {
        backoffAttemptRef.current = 0;
        toast.success(
          result.sentCount === 1
            ? '1 gespeicherter Eintrag wurde erfolgreich gesendet.'
            : `${result.sentCount} gespeicherte Einträge wurden erfolgreich gesendet.`,
        );
        void refreshViewsAfterOutboxReplay();
      }
      if (result.failed.length === 1) {
        const first = result.failed[0]!;
        const msg =
          first.error instanceof Error
            ? first.error.message
            : `${first.entry.label} konnte nicht gesendet werden.`;
        toast.error(msg, {
          action: {
            label: 'Einträge ansehen',
            onClick: () => setOutboxDrawerOpen(true),
          },
        });
      } else if (result.failed.length > 1) {
        toast.error(`${result.failed.length} Einträge konnten nicht gesendet werden.`, {
          action: {
            label: 'Einträge ansehen',
            onClick: () => setOutboxDrawerOpen(true),
          },
        });
      }
    },
    [toast, refreshViewsAfterOutboxReplay],
  );

  const flushOutbox = useCallback(async () => {
    if (offlineOutbox.getPendingCount() === 0) return;
    const result = await offlineOutbox.flush({
      isClassLocked: (cid) => live.classRoundLocks?.get(cid) ?? false,
    });
    reportOutboxResult(result);
  }, [live.classRoundLocks, reportOutboxResult]);

  const handleRetryOutboxEntry = useCallback(
    async (id: string) => {
      const result = await offlineOutbox.retryEntry(id, {
        isClassLocked: (cid) => live.classRoundLocks?.get(cid) ?? false,
      });
      reportOutboxResult(result);
    },
    [live.classRoundLocks, reportOutboxResult],
  );

  const handleRetryAllOutbox = useCallback(async () => {
    clearBackoffTimer();
    backoffAttemptRef.current = 0;
    const result = await offlineOutbox.retryAll({
      isClassLocked: (cid) => live.classRoundLocks?.get(cid) ?? false,
    });
    reportOutboxResult(result);
  }, [clearBackoffTimer, live.classRoundLocks, reportOutboxResult]);

  // Flush immediately on offline -> online reconnect, WS reconnect, or post-boot hydration.
  useEffect(() => {
    const justCameOnline = !prevOnlineRef.current && isOnline;
    const justConnectedWs = !prevConnectedRef.current && live.isConnected;
    const currentUserId = currentUser?.id != null ? String(currentUser.id) : null;
    const justHydratedUser =
      !loadingAuth && currentUserId !== null && prevHydratedUserRef.current !== currentUserId;

    prevOnlineRef.current = isOnline;
    prevConnectedRef.current = live.isConnected;
    if (!loadingAuth) {
      prevHydratedUserRef.current = currentUserId;
    }

    if (!isOnline || outbox.pendingCount === 0) {
      backoffAttemptRef.current = 0;
      clearBackoffTimer();
      return;
    }

    if (justCameOnline || justConnectedWs || justHydratedUser) {
      backoffAttemptRef.current = 0;
      clearBackoffTimer();
      void flushOutbox();
    }
  }, [isOnline, live.isConnected, outbox.pendingCount, loadingAuth, currentUser?.id, flushOutbox, clearBackoffTimer]);

  // Bounded backoff retry timer (15s, 30s, 60s) while online and pending entries remain (lie-fi recovery).
  useEffect(() => {
    if (!isOnline || outbox.pendingCount === 0 || outbox.isFlushing) {
      clearBackoffTimer();
      return;
    }

    const delayMs =
      OUTBOX_BACKOFF_DELAYS_MS[Math.min(backoffAttemptRef.current, OUTBOX_BACKOFF_DELAYS_MS.length - 1)]!;
    backoffTimerRef.current = setTimeout(() => {
      backoffTimerRef.current = null;
      backoffAttemptRef.current = Math.min(
        backoffAttemptRef.current + 1,
        OUTBOX_BACKOFF_DELAYS_MS.length - 1,
      );
      void flushOutbox();
    }, delayMs);

    return clearBackoffTimer;
  }, [isOnline, outbox.pendingCount, outbox.isFlushing, flushOutbox, clearBackoffTimer]);

  const handleManualReconnect = useCallback(() => {
    clearBackoffTimer();
    backoffAttemptRef.current = 0;
    live.reconnect();
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      void flushOutbox();
    }
  }, [clearBackoffTimer, live.reconnect, flushOutbox]);

  // Schulleitung (SLC, MED) plus the system administrator. Conference mode and the
  // escalation dashboard use this gate; account administration uses the same one.
  const isSchoolLeadership = isSchoolLeadershipUser(currentUser);
  const isAccountAdministrator = isSchoolLeadership;
  const isSystemAdministrator = currentUser?.role === 'admin';
  const canAccessConference = isSchoolLeadership;
  const { pendingTimeoutCount, refreshPendingTimeoutCount } = useTimeoutEscalations(
    currentUser,
    isSchoolLeadership,
  );

  const currentClass = classes.find((c) => c.id === selectedClassId) || classes[0] || null;

  // "Heute: 3. Std · D 3a" chip on the right of the class nav bar.
  const currentLesson = classData.timetableSnapshot?.currentLesson;
  const currentLessonLabel = currentLesson
    ? `${classData.timetableSnapshot?.period ?? ''}. Std · ${
        currentLesson.subjectCode || currentLesson.subject_code || ''
      } ${currentLesson.className || currentLesson.class_name || ''}`.replace(/\s+/g, ' ').trim()
    : null;
  // `live.canRate === null` means "no verdict yet" — treat it as read-only, not
  // writable: the server has not confirmed the caller may write this class, and
  // the SYNCED that carries the verdict arrives one round trip after the class
  // switch. Fail closed here, or the teacher gets 423s instead of disabled inputs.
  const canRateCurrentClass = currentClass?.canRate === true && live.canRate === true;
  const canWriteSubject = (subjectCode?: string) =>
    canWriteSubjectInClass(currentClass, canRateCurrentClass, isSchoolLeadership, subjectCode);
  const { handleSubmitPupil, handleReopenEvaluation, handleBatchUpdate } = createRatingWriteHandlers({
    selectedClassId,
    currentClass,
    canWriteSubject,
    loadClassData,
    toast,
  });

  const reloadSelectedClass = () => {
    if (selectedClassId) return loadClassData(selectedClassId);
    return Promise.resolve();
  };

  let viewTitle: string;
  if (loadingAuth) {
    viewTitle = 'Laden';
  } else if (!currentUser) {
    viewTitle = 'Anmeldung';
  } else if (currentUser.mustChangePassword) {
    viewTitle = 'Passwort ändern';
  } else if (activeTab === 'statistics') {
    viewTitle = 'Statistik';
  } else if (activeTab === 'webuntis') {
    viewTitle = 'WebUntis';
  } else if (activeTab === 'schulalltag') {
    if (schulalltagView === 'lw') {
      viewTitle = 'Lernwerkstatt';
    } else if (schulalltagView === 'all') {
      viewTitle = 'Schulalltag (Alle Klassen)';
    } else {
      viewTitle = currentClass?.name ? `Schulalltag (${currentClass.name})` : 'Schulalltag';
    }
  } else {
    viewTitle = currentClass?.name ? `Bewertung (${currentClass.name})` : 'Bewertung';
  }

  useDocumentTitle(viewTitle);

  if (loadingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-0 text-on-surface">
        <RefreshCw className="w-8 h-8 animate-spin text-amber-400" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <LoginModal onSuccess={handleLoginSuccess} />
        {authBootError && (
          <div
            role="alert"
            className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-3 bg-rose-600 px-4 py-2 text-sm font-medium text-white"
          >
            <span>{authBootError}</span>
            <button
              type="button"
              onClick={() => void retryAuthBoot()}
              className="rounded bg-white/20 px-3 py-1 text-xs font-semibold hover:bg-white/30"
            >
              Erneut versuchen
            </button>
          </div>
        )}
      </>
    );
  }

  // A freshly seeded account is on the shared bootstrap password. Until it is
  // changed, the server rejects every mutating endpoint, so block the whole UI here
  // rather than letting the user trigger a wall of 403s.
  if (currentUser.mustChangePassword) {
    return (
      <ForcePasswordChange
        user={currentUser}
        onChanged={handlePasswordChanged}
        onLogout={handleLogoutWithOutboxClear}
      />
    );
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-surface-0 text-on-surface">
      <a
        href="#main-content"
        onClick={(event) => {
          const main = document.getElementById('main-content');
          if (main) {
            event.preventDefault();
            main.focus();
          }
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-xl focus:bg-accent focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-on-accent focus:shadow-lg focus-ring"
      >
        Zum Hauptinhalt springen
      </a>
      {currentUser.viewAs && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-400 px-4 py-2 text-sm font-bold text-amber-950 shadow-sm">
          <span>
            👁 Ansicht als <strong>{currentUser.username}</strong> — schreibgeschützt
          </span>
          <button
            type="button"
            onClick={() => {
              void stopViewAs()
                .then(() => window.location.reload())
                .catch(() => toast.error('Zurückwechseln fehlgeschlagen. Bitte neu anmelden.'));
            }}
            className="rounded-md border border-amber-950/30 bg-amber-950/10 px-3 py-1 font-bold hover:bg-amber-950/20"
          >
            Zurück zu meinem Konto
          </button>
        </div>
      )}
      <div className="sticky top-0 z-40">
        <AppHeader
          currentUser={currentUser}
          currentClass={currentClass}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          schulalltagView={schulalltagView}
          onSelectSchulalltagView={setSchulalltagView}
          lwActiveCount={lwActiveCount}
          showAllModules={showAllModules}
          toggleAllModules={toggleAllModules}
          isConnected={live.isConnected}
          connectionError={live.connectionError}
          isOnline={isOnline}
          queuedCount={outbox.pendingCount}
          failedCount={outbox.failedCount}
          isFlushingOutbox={outbox.isFlushing}
          onReconnect={handleManualReconnect}
          onOpenOutbox={() => setOutboxDrawerOpen(true)}
          canAccessConference={canAccessConference}
          isSchoolLeadership={isSchoolLeadership}
          isAccountAdministrator={isAccountAdministrator}
          isSystemAdministrator={isSystemAdministrator}
          pendingTimeoutCount={pendingTimeoutCount}
          modals={modals}
          onDownloadBackup={() => downloadBackup(toast)}
          onLogout={handleLogoutWithOutboxClear}
        />

        {/* Always-visible Class Navigation Sub-Header (single class switcher) */}
        {classes.length > 0 && (
          <div data-tour="class-selector">
            <ClassNavBar
              classes={classes}
              selectedClassId={selectedClassId}
              currentClass={currentClass}
              pupilCount={pupils.length}
              currentLessonClassName={
                classData.timetableSnapshot?.currentLesson?.className ||
                classData.timetableSnapshot?.currentLesson?.class_name ||
                null
              }
              currentLessonLabel={currentLessonLabel}
              schoolWide={currentUser.schoolWideBehaviour}
              allActive={activeTab === 'schulalltag' && schulalltagView === 'all'}
              onSelectAll={() => {
                setSchulalltagView('all');
                setActiveTab('schulalltag');
              }}
              isViewingClass={!(activeTab === 'schulalltag' && schulalltagView !== 'class')}
              onSelectClass={(classId) => {
                classData.setSelectedClassId(classId);
                setClassSelectVersion((v) => v + 1);
                if (activeTab === 'schulalltag') {
                  setSchulalltagView('class');
                }
              }}
            />
          </div>
        )}
      </div>

      <AppBanners
        yellowAlertError={yellowAlertError}
        yellowAlerts={yellowAlerts as Array<{
          pupil_id: number;
          pupil_name: string;
          class_name: string;
          yellow_count: number;
        }>}
        onRetryAlerts={() => void refreshYellowCardAlerts()}
        isLockedByConference={live.isLockedByConference}
        isOnline={isOnline}
        connectionError={live.connectionError}
        queuedCount={outbox.pendingCount}
        failedCount={outbox.failedCount}
        isFlushingOutbox={outbox.isFlushing}
        onReconnect={handleManualReconnect}
        onOpenOutbox={() => setOutboxDrawerOpen(true)}
      />

      {/* Main Body */}
      {/* safe-bottom keeps content clear of the home indicator in a Home Screen app. */}
      <main
        id="main-content"
        tabIndex={-1}
        className="vt-panel flex-1 px-3 sm:px-6 py-3 sm:py-5 pb-24 md:pb-6 max-w-[1600px] w-full mx-auto safe-bottom"
      >
        <MainContent
          activeTab={activeTab}
          loadingClass={loadingClass}
          loadingClasses={loadingClasses}
          classes={classes}
          currentClass={currentClass}
          currentUser={currentUser}
          pupils={pupils}
          criteria={criteria}
          selectedClassId={selectedClassId}
          classSelectVersion={classSelectVersion}
          classListError={classListError}
          classLoadError={classLoadError}
          submissionDeadline={submissionDeadline}
          timetableSnapshot={classData.timetableSnapshot}
          behaviorData={behaviorData}
          refreshCoordinator={refreshCoordinator}
          ratingPupilId={null}
          isLockedByConference={live.isLockedByConference}
          isLiveConnected={live.isConnected}
          canRateCurrentClass={canRateCurrentClass}
          schulalltagView={schulalltagView}
          onSchulalltagViewChange={setSchulalltagView}
          onLwActiveCountChange={setLwActiveCount}
          grid={{
            softLocks: live.softLocks,
            conflict: live.conflict,
            onClearConflict: live.clearConflict,
            onSendFocus: live.sendFocus,
            onSendBlur: live.sendBlur,
            onRate: live.sendRating,
          }}
          modals={modals}
          onSelectClass={classData.setSelectedClassId}
          onReloadClass={reloadSelectedClass}
          onRetryClassList={() => currentUser && void loadClasses(currentUser)}
          onRetryClass={() => {
            if (selectedClassId) void loadClassData(selectedClassId);
            else if (currentUser) void loadClasses(currentUser);
          }}
          onSubmitPupil={handleSubmitPupil}
          onReopenPupil={handleReopenEvaluation}
          onBatchUpdate={handleBatchUpdate}
        />
      </main>

      <MobileBottomNav
        activeTab={activeTab}
        schulalltagView={schulalltagView}
        lwActiveCount={lwActiveCount}
        onSelectTab={(tab, subView) => {
          if (tab === 'schulalltag' && subView) {
            setSchulalltagView(subView);
          } else if (tab === 'schulalltag' && schulalltagView === 'lw') {
            setSchulalltagView('class');
          }
          setActiveTab(tab);
        }}
      />

      <AppModals
        modals={modals}
        currentUser={currentUser}
        currentClass={currentClass}
        classes={classes}
        selectedClassId={selectedClassId}
        pupils={pupils}
        criteria={criteria}
        roundName={roundName}
        submissionDeadline={submissionDeadline}
        officialConferenceDate={officialConferenceDate}
        isAccountAdministrator={isAccountAdministrator}
        isSystemAdministrator={isSystemAdministrator}
        canAccessConference={canAccessConference}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        schulalltagView={schulalltagView}
        setSchulalltagView={setSchulalltagView}
        loadClassData={loadClassData}
        refreshPendingTimeoutCount={refreshPendingTimeoutCount}
        onReloadSelectedClass={reloadSelectedClass}
      />

      {outboxDrawerOpen && (
        <OutboxDrawer
          pendingEntries={outbox.entries}
          failedEntries={outbox.failedEntries}
          isOnline={isOnline}
          isFlushing={outbox.isFlushing}
          onRetryEntry={(id) => void handleRetryOutboxEntry(id)}
          onDismissEntry={(id) => {
            offlineOutbox.remove(id);
          }}
          onRetryAll={() => void handleRetryAllOutbox()}
          onClearFailed={() => offlineOutbox.clearFailed()}
          onClose={() => setOutboxDrawerOpen(false)}
        />
      )}
    </div>
  );
}
