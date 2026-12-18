import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import type { PupilWithData, RubricCriterion, SchoolClass, User } from '../../types';
import {
  getClasses,
  getClassPupils,
  getClassRubric,
  getCurrentTimetable,
} from '../../services/api';
import { setActiveRubricConfig } from '../../lib/rubricConfig';
import type { ClassSyncState } from '../../hooks/useLiveSync';
import {
  computeNextBellRefreshDelayMs,
  isOpenableClass,
  pickTimetableClassId,
  type TimetableSnapshot,
} from '../helpers';
import {
  createRefreshCoordinator,
  type RefreshCoordinator,
  type RunRefreshOptions,
} from '../refreshCoordinator';

function readClassIdFromUrl(): number | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('class');
  if (!raw || !/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function writeClassIdToUrl(classId: number | null): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (classId && classId > 0) {
    url.searchParams.set('class', String(classId));
  } else {
    url.searchParams.delete('class');
  }
  const nextRelative = `${url.pathname}${url.search}${url.hash}`;
  const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextRelative !== currentRelative) {
    window.history.replaceState(window.history.state, '', nextRelative);
  }
}

export interface UseClassDataOptions {
  refreshYellowCardAlerts: () => Promise<void>;
  /** Seeds the live-sync lock/permission state for a class from the roster. */
  seedClassSyncState: (classId: number, patch: Partial<ClassSyncState>) => void;
  coordinator?: RefreshCoordinator;
}

/**
 * Class list, selected class and the class roster (pupils, criteria, deadline).
 */
export function useClassData({
  refreshYellowCardAlerts,
  seedClassSyncState,
  coordinator: providedCoordinator,
}: UseClassDataOptions) {
  const fallbackCoordinator = useMemo(() => createRefreshCoordinator(), []);
  const coordinator = providedCoordinator ?? fallbackCoordinator;

  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(false);
  const [classListError, setClassListError] = useState<string | null>(null);
  const [selectedClassId, setSelectedClassId] = useState<number | null>(null);
  const [pupils, setPupils] = useState<PupilWithData[]>([]);
  const [criteria, setCriteria] = useState<RubricCriterion[]>([]);
  const [submissionDeadline, setSubmissionDeadline] = useState<string | null>(null);
  const [officialConferenceDate, setOfficialConferenceDate] = useState<string | null>(null);
  const [roundName, setRoundName] = useState<string | null>(null);
  const [loadingClass, setLoadingClass] = useState(false);
  const [classLoadError, setClassLoadError] = useState<string | null>(null);
  const [timetableSnapshot, setTimetableSnapshot] = useState<TimetableSnapshot | null>(null);
  const loadedClassIdRef = useRef<number | null>(null);
  const rubricLoadedForClassIdRef = useRef<number | null>(null);
  const seedClassSyncStateRef = useRef(seedClassSyncState);
  seedClassSyncStateRef.current = seedClassSyncState;
  const userSelectedClassRef = useRef(false);
  const manualSelectionRef = useRef(false);
  const classesLoadGenerationRef = useRef(0);
  const timetableRefreshInFlightRef = useRef(false);

  /**
   * Refreshes the timetable snapshot in the background (bell boundary or tab resume)
   * without touching `selectedClassId` so manual class choices are never overwritten.
   */
  const refreshTimetable = useCallback(async () => {
    if (timetableRefreshInFlightRef.current) return;
    const generation = classesLoadGenerationRef.current;
    timetableRefreshInFlightRef.current = true;
    try {
      const nextTt = await getCurrentTimetable();
      if (classesLoadGenerationRef.current !== generation) return;
      if (nextTt) {
        setTimetableSnapshot(nextTt);
      }
    } catch (ttErr) {
      console.error('Timetable refresh error:', ttErr);
    } finally {
      timetableRefreshInFlightRef.current = false;
    }
  }, []);

  // Schedule a single bell-boundary refresh when crossing `periodInfo.end`.
  useEffect(() => {
    const delayMs = computeNextBellRefreshDelayMs(timetableSnapshot);
    if (delayMs === null) return;
    const timer = window.setTimeout(() => {
      void refreshTimetable();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [timetableSnapshot, refreshTimetable]);

  // Refresh timetable state when the teacher returns to an open browser tab.
  const hasTimetableSnapshot = timetableSnapshot !== null;
  useEffect(() => {
    if (!hasTimetableSnapshot || typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshTimetable();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [hasTimetableSnapshot, refreshTimetable]);

  const selectClass = useCallback((next: SetStateAction<number | null>) => {
    userSelectedClassRef.current = true;
    manualSelectionRef.current = true;
    setSelectedClassId(next);
  }, []);

  // Guards against out-of-order class loads.
  //
  // `loadClassData` is fired from two places that can overlap: the class-change effect,
  // and eleven WebSocket broadcast types that each trigger a full refetch. Without this
  // guard two in-flight loads can resolve in the opposite order to their start order, and
  // the slower one overwrites the pupils/criteria/deadline of the class the user actually
  // selected. The guard is a monotonically increasing generation rather than an
  // AbortController so that a *coalesced* refetch of the class already on screen is still
  // allowed to replace stale local state.
  const classLoadGenerationRef = useRef(0);

  const loadClassData = useCallback(
    async (cid: number, options?: RunRefreshOptions) => {
      // Never render class A's roster under class B's header while B is loading.
      // A live-sync refresh of the same class keeps the grid visible; a switch to a
      // different class clears it immediately.
      if (loadedClassIdRef.current !== cid) {
        rubricLoadedForClassIdRef.current = null;
        setPupils([]);
        setCriteria([]);
        setSubmissionDeadline(null);
        setOfficialConferenceDate(null);
        setRoundName(null);
        setClassLoadError(null);
      }

      return coordinator.run(
        `classData:${cid}`,
        async () => {
          const generation = ++classLoadGenerationRef.current;
          const isCurrent = () => classLoadGenerationRef.current === generation;

          setLoadingClass(true);
          try {
            const shouldFetchRubric = rubricLoadedForClassIdRef.current !== cid;
            const [pupilData, rubricData] = await Promise.all([
              getClassPupils(cid),
              shouldFetchRubric ? getClassRubric(cid) : Promise.resolve(null),
            ]);
            if (!isCurrent()) return;
            loadedClassIdRef.current = cid;
            setClassLoadError(null);
            setPupils(pupilData.pupils);
            if (shouldFetchRubric && rubricData) {
              rubricLoadedForClassIdRef.current = cid;
              setCriteria(rubricData.criteria);
            }
            setSubmissionDeadline(
              typeof pupilData.submissionDeadline === 'string'
                ? pupilData.submissionDeadline
                : null,
            );
            setOfficialConferenceDate(
              typeof pupilData.officialConferenceDate === 'string'
                ? pupilData.officialConferenceDate
                : null,
            );
            setRoundName(
              typeof pupilData.round?.name === 'string' && pupilData.round.name.trim() !== ''
                ? pupilData.round.name
                : null,
            );
            // The roster also carries the rubric thresholds and item count the server
            // ranked with. Installing them here means every raster computation below
            // agrees with `lib/ranking.ts` instead of with a second, copied constant.
            setActiveRubricConfig(pupilData.rubricConfig);
            // Seed the sync state from the roster so a locked (or non-ratable) class
            // never shows a writable grid during the round trip until the first SYNCED.
            seedClassSyncStateRef.current(cid, {
              isLocked: Boolean(pupilData.isLockedByConference),
              canRate: typeof pupilData.canRate === 'boolean' ? pupilData.canRate : null,
            });
          } catch (e) {
            // A superseded load must not surface an error or clear the visible class.
            if (!isCurrent()) return;
            console.error(e);
            setClassLoadError(
              'Die Klassendaten konnten nicht geladen werden. Bitte die Verbindung prüfen und erneut versuchen.',
            );
          } finally {
            if (isCurrent()) setLoadingClass(false);
          }
        },
        options,
      );
    },
    [coordinator],
  );

  useEffect(() => {
    if (selectedClassId) {
      void loadClassData(selectedClassId);
      writeClassIdToUrl(selectedClassId);
    }
  }, [selectedClassId, loadClassData]);

  const loadClasses = async (_user: User) => {
    const generation = ++classesLoadGenerationRef.current;
    const isCurrentLoad = () => classesLoadGenerationRef.current === generation;

    setClassListError(null);
    setLoadingClasses(true);

    // If the URL already names a class (?class=), select it immediately so roster
    // and behavior fetches start in parallel with getClasses() (2 hops total).
    // Once getClasses() resolves we verify membership and fall back if invalid.
    const urlClassId = readClassIdFromUrl();
    if (urlClassId !== null && !manualSelectionRef.current) {
      userSelectedClassRef.current = true;
      setSelectedClassId(urlClassId);
    }

    // Start independent startup requests concurrently.
    const classesPromise = getClasses();
    const timetablePromise = getCurrentTimetable().catch((ttErr) => {
      console.error('Timetable auto-detect error:', ttErr);
      return null;
    });
    // Alert failures are tracked separately from the class-list request so an
    // unavailable alert endpoint is never presented as an empty alert list.
    const alertsPromise = coordinator.run('yellowCardAlerts', () => refreshYellowCardAlerts());

    let validClasses: SchoolClass[];
    let targetClassId: number | null;
    try {
      const cls = await classesPromise;
      if (!isCurrentLoad()) return;
      validClasses = cls.filter((c: any) => isOpenableClass(c));
      setClasses(validClasses);

      const hasUrlClass = urlClassId !== null && validClasses.some((c: any) => c.id === urlClassId);
      targetClassId = hasUrlClass ? urlClassId : validClasses[0]?.id || null;
      if (!manualSelectionRef.current) {
        userSelectedClassRef.current = hasUrlClass;
        // Select the URL or fallback class as soon as getClasses() resolves so a
        // slow or hung timetable endpoint never blocks roster loading.
        if (validClasses.length > 0 && targetClassId) {
          setSelectedClassId(targetClassId);
        } else if (urlClassId !== null) {
          setSelectedClassId(null);
        }
      }
    } catch (e) {
      if (!isCurrentLoad()) return;
      // Do not present a failed class-list load as an empty school. `refreshYellowCardAlerts`
      // already models this explicitly; the class list has to as well.
      console.error(e);
      setClassListError(
        'Die Klassenliste konnte nicht geladen werden. Bitte die Verbindung prüfen und neu laden.',
      );
      setLoadingClasses(false);
      await Promise.allSettled([timetablePromise, alertsPromise]);
      return;
    } finally {
      if (isCurrentLoad()) setLoadingClasses(false);
    }

    // Auto-detect class based on current timetable. If it names another class,
    // move there once the answer arrives (unless the user already picked one).
    const tt = await timetablePromise;
    if (!isCurrentLoad()) return;
    if (tt) {
      setTimetableSnapshot(tt);
      const detected = pickTimetableClassId(validClasses, tt, targetClassId);
      if (!userSelectedClassRef.current && detected && detected !== targetClassId) {
        targetClassId = detected;
        setSelectedClassId(detected);
      }
    }

    await alertsPromise;
  };

  /** Empties the class context. Shared by logout and session expiry. */
  const clearClassState = useCallback(() => {
    classesLoadGenerationRef.current += 1;
    classLoadGenerationRef.current += 1;
    loadedClassIdRef.current = null;
    rubricLoadedForClassIdRef.current = null;
    userSelectedClassRef.current = false;
    manualSelectionRef.current = false;
    setClasses([]);
    setLoadingClasses(false);
    setSelectedClassId(null);
    writeClassIdToUrl(null);
    setPupils([]);
    setCriteria([]);
    setSubmissionDeadline(null);
    setOfficialConferenceDate(null);
    setRoundName(null);
    setClassLoadError(null);
    setLoadingClass(false);
    setTimetableSnapshot(null);
  }, []);

  return {
    classes,
    loadingClasses,
    classListError,
    selectedClassId,
    setSelectedClassId: selectClass,
    timetableSnapshot,
    pupils,
    setPupils,
    criteria,
    submissionDeadline,
    officialConferenceDate,
    roundName,
    loadingClass,
    classLoadError,
    setLoadingClass,
    loadClassData,
    loadClasses,
    clearClassState,
  };
}
