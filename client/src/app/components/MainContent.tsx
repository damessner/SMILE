import { Suspense } from 'react';
import { AlertTriangle, Users } from 'lucide-react';
import { ChunkErrorBoundary } from '../../components/ChunkErrorBoundary';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Skeleton } from '../../components/ui/Skeleton';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import type { PupilWithData, RubricCriterion, SchoolClass, User } from '../../types';
import type { BeobachtungsGridProps } from '../../components/beobachtungsGrid/types';
import type { AppModals } from '../hooks/useAppModals';
import type { UseBehaviorDataResult } from '../hooks/useBehaviorData';
import type { TimetableSnapshot } from '../helpers';
import type { RefreshCoordinator } from '../refreshCoordinator';
import type { AppTab } from '../types';

type SchulalltagModule = { default: typeof import('../../components/Schulalltag').Schulalltag };

let schulalltagModulePromise: Promise<SchulalltagModule> | null = null;

function loadSchulalltagModule(): Promise<SchulalltagModule> {
  if (!schulalltagModulePromise) {
    schulalltagModulePromise = import('../../components/Schulalltag')
      .then((m) => ({ default: m.Schulalltag }))
      .catch((error) => {
        schulalltagModulePromise = null;
        throw error;
      });
  }
  return schulalltagModulePromise;
}

/** Idempotently starts fetching the Schulalltag chunk ahead of mount. */
export function preloadSchulalltag(): Promise<SchulalltagModule> {
  return loadSchulalltagModule();
}

const Schulalltag = lazyWithRetry(loadSchulalltagModule);

const BeobachtungsGrid = lazyWithRetry(() =>
  import('../../components/BeobachtungsGrid').then((m) => ({ default: m.BeobachtungsGrid })),
);

const SchoolStatistics = lazyWithRetry(() =>
  import('../../components/SchoolStatistics').then((m) => ({ default: m.SchoolStatistics })),
);
const WebUntisView = lazyWithRetry(() =>
  import('../../features/webuntis/WebUntisView').then((m) => ({ default: m.WebUntisView })),
);

// Layout-matched skeleton: the grid's shape appears immediately, so the table
// does not jump when the roster or Schulalltag chunk lands.
const CLASS_LOADING_SKELETON = (
  <div className="space-y-3" aria-busy="true" aria-label="Klassendaten werden geladen">
    <div className="surface-1 rounded-2xl p-4 flex items-center gap-3">
      <Skeleton className="h-10 w-10 rounded-2xl" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 w-64 max-w-full" />
      </div>
    </div>
    <div className="surface-1 rounded-2xl overflow-hidden">
      {Array.from({ length: 6 }).map((_, row) => (
        <div
          key={row}
          className="flex items-center gap-3 px-4 py-3 border-b border-hairline last:border-b-0"
        >
          <Skeleton className="h-9 w-9 rounded-xl" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-24" />
          </div>
          <div className="hidden sm:flex gap-1.5">
            <Skeleton className="h-9 w-9 rounded-xl" />
            <Skeleton className="h-9 w-9 rounded-xl" />
            <Skeleton className="h-9 w-9 rounded-xl" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

/** Live-sync values and senders the observation grid consumes. */
export type GridLiveProps = Pick<
  BeobachtungsGridProps,
  'softLocks' | 'conflict' | 'onClearConflict' | 'onSendFocus' | 'onSendBlur' | 'onRate'
>;

export interface MainContentProps {
  activeTab: AppTab;
  loadingClass: boolean;
  loadingClasses?: boolean;
  classes: SchoolClass[];
  currentClass: SchoolClass | null;
  currentUser: User;
  pupils: PupilWithData[];
  criteria: RubricCriterion[];
  selectedClassId: number | null;
  classSelectVersion?: number;
  classListError: string | null;
  classLoadError: string | null;
  submissionDeadline: string | null;
  timetableSnapshot?: TimetableSnapshot | null;
  behaviorData?: UseBehaviorDataResult;
  refreshCoordinator?: RefreshCoordinator;
  ratingPupilId: number | null;
  isLockedByConference: boolean;
  isLiveConnected?: boolean;
  canRateCurrentClass: boolean;
  schulalltagView?: 'class' | 'lw' | 'all';
  onSchulalltagViewChange?: (view: 'class' | 'lw' | 'all') => void;
  onLwActiveCountChange?: (count: number) => void;
  statisticsScope?: 'all' | number;
  onStatisticsScopeChange?: (scope: 'all' | number) => void;
  onStatisticsClassesLoaded?: (classes: Array<{ id: number; name: string; grade: number }>) => void;
  grid: GridLiveProps;
  modals: AppModals;
  onSelectClass: (classId: number) => void;
  onNavigateToClass?: (classId: number) => void;
  onReloadClass: () => void | Promise<void>;
  onRetryClassList: () => void;
  onRetryClass: () => void;
  onSubmitPupil: BeobachtungsGridProps['onSubmitPupil'];
  onReopenPupil: BeobachtungsGridProps['onReopenPupil'];
  onBatchUpdate: BeobachtungsGridProps['onBatchUpdate'];
}

/** Routes the main area: statistics, Schulalltag, the observation grid, or a state message. */
export function MainContent({
  activeTab,
  loadingClass,
  loadingClasses = false,
  classes,
  currentClass,
  currentUser,
  pupils,
  criteria,
  selectedClassId,
  classSelectVersion = 0,
  classListError,
  classLoadError,
  submissionDeadline,
  timetableSnapshot,
  behaviorData,
  refreshCoordinator,
  ratingPupilId,
  isLockedByConference,
  isLiveConnected,
  canRateCurrentClass,
  schulalltagView,
  onSchulalltagViewChange,
  onLwActiveCountChange,
  statisticsScope,
  onStatisticsScopeChange,
  onStatisticsClassesLoaded,
  grid,
  modals,
  onSelectClass,
  onNavigateToClass,
  onReloadClass,
  onRetryClassList,
  onRetryClass,
  onSubmitPupil,
  onReopenPupil,
  onBatchUpdate,
}: MainContentProps) {
  const { setTeacherReportModalOpen } = modals;

  if (activeTab === 'statistics') {
    return (
      <ChunkErrorBoundary
        variant="panel"
        headingLevel={1}
        resetKeys={[activeTab, selectedClassId]}
      >
        <Suspense
          fallback={
            <div className="p-8 text-center text-sm text-on-surface-muted">
              Statistik wird geladen...
            </div>
          }
        >
          <SchoolStatistics
            currentUser={currentUser}
            classes={classes}
            scope={statisticsScope}
            onScopeChange={onStatisticsScopeChange}
            onAvailableClassesChange={onStatisticsClassesLoaded}
            selectedClassId={selectedClassId}
            classSelectVersion={classSelectVersion}
            onSelectClass={onSelectClass}
            onNavigateToClass={onNavigateToClass}
          />
        </Suspense>
      </ChunkErrorBoundary>
    );
  }
  if (activeTab === 'webuntis') {
    return (
      <ChunkErrorBoundary
        variant="panel"
        headingLevel={1}
        resetKeys={[activeTab, selectedClassId]}
      >
        <Suspense
          fallback={
            <div className="p-8 text-center text-sm text-on-surface-muted">
              WebUntis wird geladen...
            </div>
          }
        >
          <WebUntisView
            currentClass={currentClass}
            classes={classes}
            selectedClassId={selectedClassId}
            classSelectVersion={classSelectVersion}
            onSelectClass={onSelectClass}
            currentUser={currentUser}
            pupils={pupils}
          />
        </Suspense>
      </ChunkErrorBoundary>
    );
  }
  if ((loadingClass && pupils.length === 0) || (loadingClasses && !currentClass && !classListError)) {
    return CLASS_LOADING_SKELETON;
  }
  if (classLoadError && pupils.length === 0) {
    return (
      <EmptyState
        headingLevel={1}
        icon={<AlertTriangle className="h-6 w-6 text-critical" />}
        title="Klassendaten nicht verfügbar."
        description={classLoadError}
        action={<Button variant="secondary" onClick={onRetryClass}>Erneut laden</Button>}
      />
    );
  }
  if (classListError && !currentClass) {
    return (
      <EmptyState
        headingLevel={1}
        icon={<AlertTriangle className="h-6 w-6 text-critical" />}
        title="Klassenliste nicht verfügbar."
        description={classListError}
        action={<Button variant="secondary" onClick={onRetryClassList}>Erneut laden</Button>}
      />
    );
  }
  if (activeTab === 'schulalltag') {
    if (currentClass) {
      return (
        <ChunkErrorBoundary
          variant="panel"
          headingLevel={1}
          resetKeys={[activeTab, selectedClassId]}
        >
          <Suspense fallback={CLASS_LOADING_SKELETON}>
            <Schulalltag
              currentClass={currentClass}
              classes={classes}
              pupils={pupils}
              currentUser={currentUser}
              onSelectClass={(cid) => onSelectClass(cid)}
              onRefreshClassData={onReloadClass}
              criteria={criteria}
              timetableSnapshot={timetableSnapshot}
              behaviorData={behaviorData}
              refreshCoordinator={refreshCoordinator}
              viewMode={schulalltagView}
              onViewModeChange={onSchulalltagViewChange}
              onActiveTimeoutCountChange={onLwActiveCountChange}
              isLiveConnected={isLiveConnected}
              onOpenClassReport={() => setTeacherReportModalOpen(true)}
              onManageBehaviorTags={() => modals.setBehaviorTagManagerOpen(true)}
              onOpenWebUntisConnect={() => modals.setWebUntisConnectOpen(true)}
            />
          </Suspense>
        </ChunkErrorBoundary>
      );
    }
    if (classListError) {
      // A failed class-list load must never be rendered as an empty school: that
      // reads as "you have no classes" and sends the teacher looking for a
      // permissions problem that does not exist.
      return (
        <EmptyState
          headingLevel={1}
          icon={<AlertTriangle className="h-6 w-6 text-critical" />}
          title="Klassenliste nicht verfügbar."
          description={classListError}
          action={<Button variant="secondary" onClick={onRetryClassList}>Erneut laden</Button>}
        />
      );
    }
    return (
      <EmptyState
        headingLevel={1}
        icon={<Users className="h-6 w-6" aria-hidden="true" />}
        title="Keine Klassen zugewiesen oder verfügbar."
        description="Sobald Ihrem Konto Klassen zugeordnet sind, erscheinen sie hier."
      />
    );
  }
  if (currentClass) {
    return (
      <div aria-busy={loadingClass}>
        <h1 className="sr-only">Einstufung – Klasse {currentClass.name}</h1>
        {loadingClass && (
          // A live-sync refresh keeps the grid readable; this strip says the data on
          // screen is being replaced, instead of silently swapping it out.
          <div
            role="status"
            aria-label="Klassendaten werden aktualisiert"
            className="mb-2 h-1 overflow-hidden rounded-full bg-surface-2"
          >
            <div className="h-full w-1/3 animate-loading-bar rounded-full bg-amber-400" />
          </div>
        )}
        {classLoadError && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-caution flex items-center justify-between gap-3"
          >
            <span>{classLoadError}</span>
            <button
              type="button"
              onClick={onRetryClass}
              className="underline underline-offset-2 font-bold shrink-0"
            >
              Erneut laden
            </button>
          </div>
        )}
        <ChunkErrorBoundary
          variant="panel"
          headingLevel={2}
          resetKeys={[activeTab, selectedClassId]}
        >
          <Suspense
            fallback={
              <div className="p-8 text-center text-sm text-on-surface-muted">
                Bewertungsraster wird geladen...
              </div>
            }
          >
            <BeobachtungsGrid
              pupils={pupils}
              criteria={criteria}
              softLocks={grid.softLocks}
              conflict={grid.conflict}
              onClearConflict={grid.onClearConflict}
              onSendFocus={grid.onSendFocus}
              onSendBlur={grid.onSendBlur}
              onRate={grid.onRate}
              isLockedByConference={isLockedByConference}
              canRate={canRateCurrentClass}
              canAccessRaster={currentClass?.canAccessRaster}
              submissionDeadline={submissionDeadline}
              mySubjects={currentClass?.mySubjects}
              selectedPupilIdProp={ratingPupilId}
              onSubmitPupil={onSubmitPupil}
              onReopenPupil={onReopenPupil}
              onBatchUpdate={onBatchUpdate}
              currentTeacherId={currentUser.teacherId}
            />
          </Suspense>
        </ChunkErrorBoundary>
      </div>
    );
  }
  return null;
}
