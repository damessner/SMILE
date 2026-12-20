import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ClassSyncState } from './hooks/useLiveSync';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import {
  offlineOutbox,
  OUTBOX_REPLAYED_EVENT,
  useOfflineOutbox,
  type OutboxReplayedEventDetail,
} from './services/offlineOutbox';
import { useToast } from './components/Toast';
import { useTheme } from './components/ThemeToggle';
import { useModuleVisibility } from './app/hooks/useModuleVisibility';
import { useYellowCardAlerts } from './app/hooks/useYellowCardAlerts';
import { useClassData } from './app/hooks/useClassData';
import { useBehaviorData, type BehaviorCardItem } from './app/hooks/useBehaviorData';
import { useAuthSession } from './app/hooks/useAuthSession';
import { useAppLiveSync } from './app/hooks/useAppLiveSync';
import { useAppModals } from './app/hooks/useAppModals';
import { useDocumentTitle } from './app/hooks/useDocumentTitle';
import { createRefreshCoordinator } from './app/refreshCoordinator';
import { useTimeoutEscalations } from './app/hooks/useTimeoutEscalations';
import { useWebUntisOutbox } from './app/hooks/useWebUntisOutbox';
import { canWriteSubjectInClass, isSchoolLeadershipUser } from './app/helpers';
import { createRatingWriteHandlers, downloadBackup } from './app/actions';
import { stopViewAs } from './services/api';
import { withViewTransition } from './lib/viewTransition';
import type { SchoolClass } from './types';
import { AppHeader } from './app/components/AppHeader';
import { MobileBottomNav } from './app/components/MobileBottomNav';
import { ClassNavBar } from './app/components/ClassNavBar';
import { AppBanners } from './app/components/AppBanners';
import { KvDigestDrawer } from './app/components/KvDigestDrawer';
import { WebUntisOutboxDrawer } from './app/components/WebUntisOutboxDrawer';
import { MainContent } from './app/components/MainContent';
import { AppModals } from './app/components/AppModals';
import { ChunkErrorBoundary } from './components/ChunkErrorBoundary';
import { ModalLoadingFallback } from './components/ModalLoadingFallback';
import { lazyWithRetry } from './lib/lazyWithRetry';

const OfflineOutboxDrawer = lazyWithRetry(() =>
  import('./app/components/OfflineOutboxDrawer').then((m) => ({
    default: m.OfflineOutboxDrawer,
  })),
);

const LoginModal = lazy(() =>
  import('./components/LoginModal').then((m) => ({ default: m.LoginModal })),
);
const ForcePasswordChange = lazy(() =>
  import('./components/ForcePasswordChange').then((m) => ({ default: m.ForcePasswordChange })),
);

const AUTH_SCREEN_FALLBACK = (
  <main className="min-h-screen flex items-center justify-center bg-surface-0 text-on-surface">
    <div role="status" className="flex items-center justify-center">
      <RefreshCw className="w-8 h-8 animate-spin text-caution" aria-hidden="true" />
      <span className="sr-only">Anmeldestatus wird geladen</span>
    </div>
  </main>
);

export function App() {
  const toast = useToast();
  const { forceDark } = useTheme();
  const { isOnline } = useNetworkStatus();
  const outbox = useOfflineOutbox();
  const { activeTab, setActiveTab, showAllModules, toggleAllModules } = useModuleVisibility();
  const [schulalltagView, setSchulalltagView] = useState<'class' | 'lw' | 'all'>('class');
  const [statisticsScope, setStatisticsScope] = useState<'all' | number>('all');
  const [statisticsClasses, setStatisticsClasses] = useState<
    Array<{ id: number; name: string; grade: number }>
  >([]);
  const [lwActiveCount, setLwActiveCount] = useState(0);
  const [classSelectVersion, setClassSelectVersion] = useState(0);
  const [outboxDrawerOpen, setOutboxDrawerOpen] = useState(false);
  const [kvDigestOpen, setKvDigestOpen] = useState(false);
  const [webUntisDrawerOpen, setWebUntisDrawerOpen] = useState(false);
  const modals = useAppModals();
  const { conferenceModalOpen } = modals;

  // Opening Statistik always starts on school-wide ("Alle Klassen") scope.
  useEffect(() => {
    if (activeTab === 'statistics') {
      setStatisticsScope('all');
    }
  }, [activeTab]);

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
    setStatisticsScope('all');
    setStatisticsClasses([]);
  }, [classData.clearClassState, refreshCoordinator]);

  const { currentUser, loadingAuth, authBootError, retryAuthBoot, handleLoginSuccess, handleLogout, handlePasswordChanged, updateWebUntisAutoSyncCards, updateRecoveryEmail } =
    useAuthSession({
      toast,
      loadClasses,
      clearClassState: clearAllClassState,
      setLoadingClass: classData.setLoadingClass,
      setYellowAlerts,
      setYellowAlertError,
    });

  const selectedClassIdRef = useRef<number | null>(selectedClassId);
  selectedClassIdRef.current = selectedClassId;

  const syncPupilGreenCardCounts = useCallback(
    (classId: number, nextCards: BehaviorCardItem[]) => {
      if (classId !== selectedClassIdRef.current) return;
      const greenByPupil = new Map<number, number>();
      for (const card of nextCards) {
        if (card.card_type === 'green') {
          greenByPupil.set(card.pupil_id, (greenByPupil.get(card.pupil_id) ?? 0) + 1);
        }
      }
      classData.setPupils((prevPupils) => {
        let changed = false;
        const updated = prevPupils.map((pupil) => {
          if (pupil.classId !== classId) return pupil;
          const nextGreen = greenByPupil.get(pupil.id) ?? 0;
          if (pupil.greenCardCount === nextGreen) return pupil;
          changed = true;
          return { ...pupil, greenCardCount: nextGreen };
        });
        return changed ? updated : prevPupils;
      });
    },
    [classData.setPupils],
  );

  const live = useAppLiveSync({
    selectedClassId,
    currentUser,
    loadClassData,
    refreshYellowCardAlerts,
    setPupils: classData.setPupils,
    coordinator: refreshCoordinator,
    isBehaviorViewActive: activeTab === 'schulalltag',
  });
  syncSeedRef.current = live.setClassSyncState;

  // Start class cards/timeouts and active timeouts as soon as selectedClassId is known
  // rather than waiting for MainContent to exit the skeleton and mount Schulalltag.
  const behaviorData = useBehaviorData({
    enabled: activeTab === 'schulalltag' && Boolean(currentUser && !currentUser.mustChangePassword),
    selectedClassId,
    onActiveTimeoutCountChange: setLwActiveCount,
    onCardsLoaded: syncPupilGreenCardCounts,
    coordinator: refreshCoordinator,
    isLiveConnected: live.isConnected,
    isLwView: schulalltagView === 'lw',
  });
  clearBehaviorStateRef.current = behaviorData.clearBehaviorState;

  // Modal state and offline outbox can hold pupil entries. Hydrate persisted entries
  // for the signed-in user on reload, and purge immediately on logout or user switch.
  const resetModals = modals.resetModals;
  const prevUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const nextUserId = currentUser?.id ?? null;
    const prevUserId = prevUserIdRef.current;

    if (prevUserId !== nextUserId) {
      resetModals();
      setOutboxDrawerOpen(false);
      setKvDigestOpen(false);
      setWebUntisDrawerOpen(false);
    }

    if (prevUserId !== null && prevUserId !== nextUserId) {
      offlineOutbox.clear();
    }

    prevUserIdRef.current = nextUserId;
    if (nextUserId) {
      void offlineOutbox.activateUser(nextUserId);
    }
  }, [currentUser?.id, resetModals]);

  const handleOutboxFlushResult = useCallback(
    (result: Awaited<ReturnType<typeof offlineOutbox.flush>>) => {
      if (result.lockedClassIds.length > 0) {
        toast.error(
          'Die Klassenkonferenz ist gesperrt. Ausstehende Bewertungen für diese Klasse wurden verworfen.',
        );
      }
      if (result.sentCount > 0) {
        toast.success(
          result.sentCount === 1
            ? '1 gespeicherter Eintrag wurde erfolgreich gesendet.'
            : `${result.sentCount} gespeicherte Einträge wurden erfolgreich gesendet.`,
        );
      }
      if (result.failed.length > 0) {
        const first = result.failed[0]!;
        const msg =
          first.error instanceof Error
            ? first.error.message
            : `${first.entry.label} konnte nicht gesendet werden.`;
        toast.error(msg);
      }
    },
    [toast],
  );
  const flushOutbox = useCallback(async () => {
    if (offlineOutbox.getPendingCount() === 0) return;
    const result = await offlineOutbox.flush({
      isClassLocked: (cid) => live.classRoundLocks?.get(cid) ?? false,
    });
    handleOutboxFlushResult(result);
  }, [live.classRoundLocks, handleOutboxFlushResult]);

  const handleRetryOutboxEntry = useCallback(
    async (id: string) => {
      const result = await offlineOutbox.retry(id, {
        isClassLocked: (cid) => live.classRoundLocks?.get(cid) ?? false,
      });
      handleOutboxFlushResult(result);
    },
    [live.classRoundLocks, handleOutboxFlushResult],
  );

  const handleSendAllOutbox = useCallback(async () => {
    const result = await offlineOutbox.retryAllFailed({
      isClassLocked: (cid) => live.classRoundLocks?.get(cid) ?? false,
    });
    handleOutboxFlushResult(result);
  }, [live.classRoundLocks, handleOutboxFlushResult]);

  useEffect(() => {
    if (isOnline && outbox.pendingCount > 0) {
      void flushOutbox();
    }
  }, [isOnline, live.isConnected, outbox.pendingCount, flushOutbox]);

  const handleManualReconnect = useCallback(() => {
    live.reconnect();
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      void flushOutbox();
    }
  }, [live.reconnect, flushOutbox]);

  // Schulleitung (SLC, MED) plus the system administrator. Conference mode and the
  // escalation dashboard use this gate; account administration uses the same one.
  const isSchoolLeadership = isSchoolLeadershipUser(currentUser);
  const isAccountAdministrator = isSchoolLeadership;
  const isSystemAdministrator = currentUser?.role === 'admin';
  const canAccessConference = isSchoolLeadership;
  const hasKvClass = useMemo(() => classes.some((c) => Boolean(c.isKv)), [classes]);
  const { pendingTimeoutCount, escalations, refreshPendingTimeoutCount } = useTimeoutEscalations(
    currentUser,
    isSchoolLeadership,
    hasKvClass,
  );
  const webUntis = useWebUntisOutbox(currentUser, toast);

  // Refresh app-level alerts, escalations, and rating views after outbox replays.
  useEffect(() => {
    const handleReplayed = (event: Event) => {
      const detail = (event as CustomEvent<OutboxReplayedEventDetail>).detail;
      if (!detail) return;
      void refreshYellowCardAlerts();
      void refreshPendingTimeoutCount();
      if (
        detail.entry.kind === 'rating' &&
        selectedClassId &&
        detail.affectedClassIds.includes(selectedClassId)
      ) {
        void loadClassData(selectedClassId);
      }
    };
    window.addEventListener(OUTBOX_REPLAYED_EVENT, handleReplayed);
    return () => window.removeEventListener(OUTBOX_REPLAYED_EVENT, handleReplayed);
  }, [loadClassData, refreshPendingTimeoutCount, refreshYellowCardAlerts, selectedClassId]);

  const currentClass = classes.find((c) => c.id === selectedClassId) || classes[0] || null;

  // On Statistik, leadership users may view classes outside their own teaching
  // timetable; merge them into ClassNavBar while keeping timetable metadata for own classes.
  const navClasses = useMemo<SchoolClass[]>(() => {
    if (activeTab !== 'statistics' || statisticsClasses.length === 0) {
      return classes;
    }
    const existingIds = new Set(classes.map((c) => c.id));
    const extraClasses: SchoolClass[] = statisticsClasses
      .filter((c) => !existingIds.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, grade: c.grade }));
    return extraClasses.length > 0 ? [...classes, ...extraClasses] : classes;
  }, [activeTab, classes, statisticsClasses]);

  const handleStatisticsScopeChange = useCallback(
    (nextScope: 'all' | number) => {
      setStatisticsScope(nextScope);
      if (nextScope !== 'all' && classes.some((c) => c.id === nextScope)) {
        classData.setSelectedClassId(nextScope);
      }
    },
    [classes, classData.setSelectedClassId],
  );

  const isStatisticsTab = activeTab === 'statistics';
  const navSelectedClassId = isStatisticsTab
    ? statisticsScope === 'all'
      ? null
      : statisticsScope
    : selectedClassId;
  const navCurrentClass = isStatisticsTab
    ? typeof statisticsScope === 'number'
      ? classes.find((c) => c.id === statisticsScope) ?? null
      : null
    : currentClass;
  const navAllActive =
    (activeTab === 'schulalltag' && schulalltagView === 'all') ||
    (isStatisticsTab && statisticsScope === 'all');
  const navIsViewingClass = isStatisticsTab
    ? statisticsScope !== 'all'
    : !(activeTab === 'schulalltag' && schulalltagView !== 'class');
  const showKvDigestButton = Boolean(navIsViewingClass && navCurrentClass?.isKv);

  const kvDigestBadgeCount = useMemo(() => {
    if (!navCurrentClass?.isKv) return 0;
    const alertCount = yellowAlerts.filter(
      (a) => a.class_id === navCurrentClass.id || a.class_name === navCurrentClass.name,
    ).length;
    const pendingEscCount = (escalations?.pendingEscalations ?? []).filter(
      (e) =>
        ('classId' in e && e.classId === navCurrentClass.id) ||
        e.className === navCurrentClass.name,
    ).length;
    return alertCount + pendingEscCount;
  }, [navCurrentClass, yellowAlerts, escalations]);

  useEffect(() => {
    if (!navCurrentClass?.isKv) {
      setKvDigestOpen(false);
    }
  }, [navCurrentClass?.id, navCurrentClass?.isKv]);

  const handleJumpToPupil = useCallback(
    (_pupilId: number, _pupilName: string, classId?: number) => {
      setKvDigestOpen(false);
      if (classId && classId !== selectedClassId && classes.some((c) => c.id === classId)) {
        classData.setSelectedClassId(classId);
        setClassSelectVersion((v) => v + 1);
      }
      setSchulalltagView('class');
      setActiveTab('schulalltag');
    },
    [selectedClassId, classes, classData.setSelectedClassId, setActiveTab],
  );

  const handleSelectYellowAlert = useCallback(
    (alert: { pupil_id: number; pupil_name: string; class_id?: number; class_name: string }) => {
      const targetClass =
        classes.find((c) => (alert.class_id ? c.id === alert.class_id : c.name === alert.class_name)) ??
        null;
      if (targetClass && targetClass.id !== selectedClassId) {
        classData.setSelectedClassId(targetClass.id);
        setClassSelectVersion((v) => v + 1);
      }
      if (targetClass?.isKv) {
        setSchulalltagView('class');
        setActiveTab('schulalltag');
        setKvDigestOpen(true);
      } else {
        handleJumpToPupil(alert.pupil_id, alert.pupil_name, targetClass?.id);
      }
    },
    [classes, selectedClassId, classData.setSelectedClassId, setActiveTab, handleJumpToPupil],
  );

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

  const hasClassNav = Boolean(currentUser && !currentUser.mustChangePassword && classes.length > 0);
  useEffect(() => {
    document.documentElement.dataset.hasClassNav = hasClassNav ? 'true' : 'false';
    return () => {
      delete document.documentElement.dataset.hasClassNav;
    };
  }, [hasClassNav]);

  if (loadingAuth) {
    return AUTH_SCREEN_FALLBACK;
  }

  if (!currentUser) {
    return (
      <>
        <Suspense fallback={AUTH_SCREEN_FALLBACK}>
          <LoginModal onSuccess={handleLoginSuccess} />
        </Suspense>
        {authBootError && (
          <div
            role="alert"
            className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-3 bg-(--btn-danger-bg) px-4 py-2 text-sm font-medium text-(--btn-danger-fg)"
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
      <Suspense fallback={AUTH_SCREEN_FALLBACK}>
        <ForcePasswordChange
          user={currentUser}
          onChanged={handlePasswordChanged}
          onLogout={handleLogout}
        />
      </Suspense>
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
            main.scrollIntoView?.({ block: 'start' });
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
      <div className="app-header-chrome sticky top-0 z-40">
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
          queuedCount={outbox.totalCount}
          isFlushingOutbox={outbox.isFlushing}
          onReconnect={handleManualReconnect}
          canAccessConference={canAccessConference}
          isSchoolLeadership={isSchoolLeadership}
          isAccountAdministrator={isAccountAdministrator}
          isSystemAdministrator={isSystemAdministrator}
          pendingTimeoutCount={pendingTimeoutCount}
          webUntisFailedCount={webUntis.outbox?.failedCount ?? 0}
          webUntisConnected={webUntis.accountStatus?.connected ?? null}
          modals={modals}
          onDownloadBackup={() => downloadBackup(toast)}
          onLogout={handleLogout}
        />

        {/* Always-visible Class Navigation Sub-Header (single class switcher) */}
        {(navClasses.length > 0 || isStatisticsTab) && (
          <div data-tour="class-selector">
            <ClassNavBar
              classes={navClasses}
              selectedClassId={navSelectedClassId}
              currentClass={navCurrentClass}
              pupilCount={pupils.length}
              currentLessonClassName={
                classData.timetableSnapshot?.currentLesson?.className ||
                classData.timetableSnapshot?.currentLesson?.class_name ||
                null
              }
              currentLessonLabel={currentLessonLabel}
              schoolWide={isStatisticsTab || Boolean(currentUser.schoolWideBehaviour)}
              allActive={navAllActive}
              allTitle={
                isStatisticsTab
                  ? 'Alle Klassen (Schulweit) in der Statistik anzeigen'
                  : 'Alle Klassen: Schülerstatus schulweit sehen und Karten vergeben'
              }
              onSelectAll={() => {
                if (isStatisticsTab) {
                  withViewTransition(() => setStatisticsScope('all'));
                } else {
                  setSchulalltagView('all');
                  setActiveTab('schulalltag');
                }
              }}
              isViewingClass={navIsViewingClass}
              showKvDigest={showKvDigestButton}
              kvDigestBadgeCount={kvDigestBadgeCount}
              onOpenKvDigest={() => setKvDigestOpen(true)}
              onSelectClass={(classId) => {
                if (isStatisticsTab) {
                  withViewTransition(() => setStatisticsScope(classId));
                  if (classes.some((c) => c.id === classId)) {
                    classData.setSelectedClassId(classId);
                  }
                  setClassSelectVersion((v) => v + 1);
                } else {
                  classData.setSelectedClassId(classId);
                  setClassSelectVersion((v) => v + 1);
                  if (activeTab === 'schulalltag') {
                    setSchulalltagView('class');
                  }
                }
              }}
            />
          </div>
        )}
      </div>

      <AppBanners
        yellowAlertError={yellowAlertError}
        yellowAlerts={yellowAlerts}
        onRetryAlerts={() => void refreshYellowCardAlerts()}
        onSelectYellowAlert={handleSelectYellowAlert}
        onOpenKvDigest={showKvDigestButton ? () => setKvDigestOpen(true) : undefined}
        isLockedByConference={live.isLockedByConference}
        isOnline={isOnline}
        connectionError={live.connectionError}
        queuedCount={outbox.totalCount}
        pendingCount={outbox.pendingCount}
        failedCount={outbox.failedCount}
        isFlushingOutbox={outbox.isFlushing}
        onReconnect={handleManualReconnect}
        webUntisOutbox={webUntis.outbox}
        webUntisAccountConnected={webUntis.accountStatus?.connected ?? false}
        retryingWebUntisOutbox={webUntis.retrying}
        onRetryWebUntisOutbox={() => void webUntis.retryOutbox()}
        onOpenWebUntisConnect={() => modals.setWebUntisConnectOpen(true)}
        onOpenWebUntisDrawer={() => setWebUntisDrawerOpen(true)}
        onOpenQueueDrawer={() => setOutboxDrawerOpen(true)}
      />

      <KvDigestDrawer
        isOpen={kvDigestOpen}
        currentClass={navCurrentClass}
        pupils={pupils}
        yellowAlerts={yellowAlerts}
        escalations={escalations}
        initialCards={behaviorData.cards}
        classTimeouts={behaviorData.classTimeouts}
        onClose={() => setKvDigestOpen(false)}
        onJumpToPupil={handleJumpToPupil}
      />

      <WebUntisOutboxDrawer
        isOpen={webUntisDrawerOpen}
        items={webUntis.outbox?.items ?? []}
        canRetryAny={
          webUntis.outbox?.canRetryAny ?? Boolean(webUntis.accountStatus?.connected)
        }
        accountConnected={webUntis.accountStatus?.connected ?? false}
        retryingAll={webUntis.retrying}
        clearingFailed={webUntis.clearingFailed}
        busyItemIds={webUntis.busyItemIds}
        onClose={() => setWebUntisDrawerOpen(false)}
        onRetryItem={(id) => void webUntis.retryItem(id)}
        onDiscardItem={(id) => void webUntis.discardItem(id)}
        onRetryAll={() => void webUntis.retryOutbox()}
        onClearFailed={() => void webUntis.clearFailed()}
        onOpenConnect={() => {
          setWebUntisDrawerOpen(false);
          modals.setWebUntisConnectOpen(true);
        }}
      />

      <ChunkErrorBoundary
        variant="modal"
        onClose={() => setOutboxDrawerOpen(false)}
        resetKeys={[outboxDrawerOpen]}
      >
        <Suspense fallback={<ModalLoadingFallback onCancel={() => setOutboxDrawerOpen(false)} />}>
          {outboxDrawerOpen && (
            <OfflineOutboxDrawer
              isOpen={outboxDrawerOpen}
              entries={outbox.entries}
              isOnline={isOnline}
              isFlushing={outbox.isFlushing}
              onClose={() => setOutboxDrawerOpen(false)}
              onRetryEntry={(id) => void handleRetryOutboxEntry(id)}
              onDiscardEntry={(id) => {
                offlineOutbox.remove(id);
              }}
              onSendAll={() => void handleSendAllOutbox()}
              onClearFailed={() => {
                offlineOutbox.clearFailed();
              }}
            />
          )}
        </Suspense>
      </ChunkErrorBoundary>

      {/* Main Body */}
      {/* Bottom padding clears MobileBottomNav (+ safe-area) and BulkCardActionBar so final rows stay reachable. */}
      <main
        id="main-content"
        tabIndex={-1}
        className="vt-panel flex-1 px-3 sm:px-6 pt-3 sm:pt-5 pb-[calc(var(--chrome-bottom-offset)+var(--bulk-bar-offset)+1.5rem)] max-w-[1600px] w-full mx-auto"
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
          statisticsScope={statisticsScope}
          onStatisticsScopeChange={handleStatisticsScopeChange}
          onStatisticsClassesLoaded={setStatisticsClasses}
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
          onNavigateToClass={(classId) => {
            classData.setSelectedClassId(classId);
            setClassSelectVersion((v) => v + 1);
            setSchulalltagView('class');
            setActiveTab('schulalltag');
          }}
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
        webUntisAccountStatus={webUntis.accountStatus}
        onWebUntisConnected={() => void webUntis.handleAccountConnected()}
        onWebUntisDisconnected={() => void webUntis.handleAccountDisconnected()}
        onWebUntisAutoSyncChanged={updateWebUntisAutoSyncCards}
        onRecoveryEmailChanged={updateRecoveryEmail}
      />
    </div>
  );
}
