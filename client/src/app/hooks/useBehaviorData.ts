import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  getActiveTimeouts,
  getClassCards,
  getClassTimeouts,
  getTimeoutHistory,
} from '../../services/api';
import {
  createRefreshCoordinator,
  type RefreshCoordinator,
  type RunRefreshOptions,
} from '../refreshCoordinator';
import type { TimeoutsUpdatedEventDetail } from './useAppLiveSync';

export interface BehaviorCardItem {
  id: string;
  pupil_id: number;
  class_id: number;
  teacher_id: number;
  teacher_short: string;
  teacher_name: string;
  card_type: 'green' | 'yellow' | 'red' | 'cooldown';
  note?: string | null;
  tag_id?: string | null;
  tag_label?: string | null;
  created_at: string;
}

export interface TimeoutItem {
  id: string;
  pupil_id: number;
  class_id: number;
  sent_by_teacher_id: number;
  sent_at: string;
  recorded_at?: string;
  retroactive?: boolean;
  task_assignment: string;
  kind?: 'timeout' | 'cooldown';
  status: 'active' | 'resolved' | 'no_show';
  arrived_at?: string | null;
  checked_in_by?: number | null;
  checked_in_by_short?: string | null;
  red_card_id?: string;
  pupil_name: string;
  class_name: string;
  sent_by_short: string;
  sent_by_name: string;
  resolved_at?: string;
  resolved_by?: number;
  resolved_by_short?: string | null;
  resolution_note?: string;
  tag_id?: string | null;
  tag_label?: string | null;
}

export interface UseBehaviorDataOptions {
  enabled: boolean;
  selectedClassId: number | null;
  onActiveTimeoutCountChange?: (count: number) => void;
  onCardsLoaded?: (classId: number, cards: BehaviorCardItem[]) => void;
  coordinator?: RefreshCoordinator;
  isLiveConnected: boolean;
  isLwView: boolean;
}

export interface UseBehaviorDataResult {
  cards: BehaviorCardItem[];
  setCards: Dispatch<SetStateAction<BehaviorCardItem[]>>;
  classTimeouts: TimeoutItem[];
  loadingCards: boolean;
  loadedClassId: number | null;
  cardsError: string | null;
  activeTimeouts: TimeoutItem[];
  timeoutHistory: TimeoutItem[];
  timeoutHistoryTotal: number;
  timeoutHistoryHasMore: boolean;
  loadingTimeouts: boolean;
  timeoutsError: string | null;
  loadClassCards: (cid: number, options?: RunRefreshOptions) => Promise<void>;
  loadClassTimeouts: (cid: number, options?: RunRefreshOptions) => Promise<void>;
  loadTimeoutsData: (options?: RunRefreshOptions) => Promise<void>;
  clearBehaviorState: () => void;
}

/**
 * Owns class behavior cards/timeouts and school-wide active/history timeouts.
 * Lifted above MainContent so these fetches start as soon as `selectedClassId` is known
 * (in parallel with pupils & rubric) rather than waiting for the loading skeleton to clear.
 */
export function useBehaviorData({
  enabled,
  selectedClassId,
  onActiveTimeoutCountChange,
  onCardsLoaded,
  coordinator: providedCoordinator,
  isLiveConnected,
  isLwView,
}: UseBehaviorDataOptions): UseBehaviorDataResult {
  const fallbackCoordinator = useMemo(() => createRefreshCoordinator(), []);
  const coordinator = providedCoordinator ?? fallbackCoordinator;

  const [cards, setCards] = useState<BehaviorCardItem[]>([]);
  const [classTimeouts, setClassTimeouts] = useState<TimeoutItem[]>([]);
  const [loadingCards, setLoadingCards] = useState(false);
  const [loadedClassId, setLoadedClassId] = useState<number | null>(null);
  const [cardsError, setCardsError] = useState<string | null>(null);
  const [activeTimeouts, setActiveTimeouts] = useState<TimeoutItem[]>([]);
  const [timeoutHistory, setTimeoutHistory] = useState<TimeoutItem[]>([]);
  const [timeoutHistoryTotal, setTimeoutHistoryTotal] = useState(0);
  const [timeoutHistoryHasMore, setTimeoutHistoryHasMore] = useState(false);
  const [loadingTimeouts, setLoadingTimeouts] = useState(false);
  const [timeoutsError, setTimeoutsError] = useState<string | null>(null);

  const loadedClassIdRef = useRef<number | null>(null);
  const loadedTimeoutsClassIdRef = useRef<number | null>(null);
  const classCardsGenerationRef = useRef(0);
  const classTimeoutsGenerationRef = useRef(0);
  const selectedClassIdRef = useRef<number | null>(selectedClassId);
  selectedClassIdRef.current = selectedClassId;

  const onActiveTimeoutCountChangeRef = useRef(onActiveTimeoutCountChange);
  onActiveTimeoutCountChangeRef.current = onActiveTimeoutCountChange;

  const onCardsLoadedRef = useRef(onCardsLoaded);
  onCardsLoadedRef.current = onCardsLoaded;

  const isLwViewRef = useRef(isLwView);
  isLwViewRef.current = isLwView;

  const loadClassCards = useCallback(
    async (cid: number, options?: RunRefreshOptions) => {
      if (loadedClassIdRef.current !== cid) {
        setCards((prev) => (prev.length === 0 ? prev : []));
        setCardsError(null);
      }

      return coordinator.run(
        `classCards:${cid}`,
        async () => {
          const generation = ++classCardsGenerationRef.current;
          const isCurrent = () => classCardsGenerationRef.current === generation;

          setLoadingCards(true);
          try {
            const cardsRes = await getClassCards(cid);
            if (!isCurrent()) return;
            loadedClassIdRef.current = cid;
            setLoadedClassId(cid);
            const nextCards = Array.isArray(cardsRes) ? cardsRes : [];
            setCards((prev) => (prev.length === 0 && nextCards.length === 0 ? prev : nextCards));
            onCardsLoadedRef.current?.(cid, nextCards);
            setCardsError(null);
          } catch (e) {
            if (!isCurrent()) return;
            console.error('Error fetching class cards:', e);
            setCardsError(
              'Aktuelle Verhaltenskarten konnten nicht geladen werden. Angezeigte Zähler sind möglicherweise veraltet.',
            );
          } finally {
            if (isCurrent()) setLoadingCards(false);
          }
        },
        options,
      );
    },
    [coordinator],
  );

  const loadClassTimeouts = useCallback(
    async (cid: number, options?: RunRefreshOptions) => {
      if (loadedTimeoutsClassIdRef.current !== cid) {
        setClassTimeouts((prev) => (prev.length === 0 ? prev : []));
      }

      return coordinator.run(
        `classTimeouts:${cid}`,
        async () => {
          const generation = ++classTimeoutsGenerationRef.current;
          const isCurrent = () => classTimeoutsGenerationRef.current === generation;

          try {
            const timeoutsRes = await getClassTimeouts(cid);
            if (!isCurrent()) return;
            loadedTimeoutsClassIdRef.current = cid;
            const nextTimeouts = Array.isArray(timeoutsRes) ? timeoutsRes : [];
            setClassTimeouts((prev) =>
              prev.length === 0 && nextTimeouts.length === 0 ? prev : nextTimeouts,
            );
          } catch (e) {
            if (!isCurrent()) return;
            console.error('Error fetching class timeouts:', e);
            setCardsError(
              'Aktuelle Verhaltenskarten konnten nicht geladen werden. Angezeigte Zähler sind möglicherweise veraltet.',
            );
          }
        },
        options,
      );
    },
    [coordinator],
  );

  const loadTimeoutsData = useCallback(
    async (options?: RunRefreshOptions) => {
      return coordinator.run(
        'timeouts',
        async () => {
          setLoadingTimeouts(true);
          try {
            const includeHistory = isLwViewRef.current;
            const [act, hist] = await Promise.all([
              getActiveTimeouts(),
              includeHistory
                ? getTimeoutHistory({ limit: 50, offset: 0, includeMeta: true })
                : Promise.resolve(null),
            ]);
            const nextActive = act || [];
            setActiveTimeouts((prev) =>
              prev.length === 0 && nextActive.length === 0 ? prev : nextActive,
            );
            onActiveTimeoutCountChangeRef.current?.(nextActive.length);
            if (includeHistory) {
              if (Array.isArray(hist)) {
                setTimeoutHistory(hist);
                setTimeoutHistoryTotal(hist.length);
                setTimeoutHistoryHasMore(false);
              } else if (hist && typeof hist === 'object' && Array.isArray(hist.items)) {
                setTimeoutHistory(hist.items);
                setTimeoutHistoryTotal(
                  typeof hist.total === 'number' ? hist.total : hist.items.length,
                );
                setTimeoutHistoryHasMore(Boolean(hist.hasMore));
              } else {
                setTimeoutHistory([]);
                setTimeoutHistoryTotal(0);
                setTimeoutHistoryHasMore(false);
              }
            }
            setTimeoutsError(null);
          } catch (e) {
            console.error('Error fetching timeouts:', e);
            setTimeoutsError(
              'Aktuelle Lernwerkstatt-Daten konnten nicht geladen werden. Angezeigte Einträge sind möglicherweise veraltet.',
            );
          } finally {
            setLoadingTimeouts(false);
          }
        },
        options,
      );
    },
    [coordinator],
  );

  const prevIsLwViewRef = useRef(isLwView);
  useEffect(() => {
    if (enabled && selectedClassId !== null && isLwView && !prevIsLwViewRef.current) {
      void loadTimeoutsData({ rerunIfInFlight: true });
    }
    prevIsLwViewRef.current = isLwView;
  }, [enabled, selectedClassId, isLwView, loadTimeoutsData]);

  useEffect(() => {
    if (!enabled || !selectedClassId) return;
    void loadClassCards(selectedClassId);
    void loadClassTimeouts(selectedClassId);
  }, [enabled, selectedClassId, loadClassCards, loadClassTimeouts]);

  const hasSelectedClass = selectedClassId !== null;
  useEffect(() => {
    if (!enabled || !hasSelectedClass) return;
    void loadTimeoutsData();
    const handleTimeoutsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<TimeoutsUpdatedEventDetail | null | undefined>).detail;
      void loadTimeoutsData({ rerunIfInFlight: true });
      const classId = selectedClassIdRef.current;
      if (!classId) return;
      if (detail?.classId == null || detail.classId === classId) {
        void loadClassTimeouts(classId, { rerunIfInFlight: true });
        if (!detail?.eventType || detail.eventType === 'TIMEOUT_ISSUED') {
          void loadClassCards(classId, { rerunIfInFlight: true });
        }
      }
    };
    const handleCardsUpdated = () => {
      const classId = selectedClassIdRef.current;
      if (classId) void loadClassCards(classId, { rerunIfInFlight: true });
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadTimeoutsData({ rerunIfInFlight: true });
        const classId = selectedClassIdRef.current;
        if (classId) {
          void loadClassTimeouts(classId, { rerunIfInFlight: true });
        }
      }
    };
    window.addEventListener('smile:timeouts-updated', handleTimeoutsUpdated);
    window.addEventListener('smile:cards-updated', handleCardsUpdated);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('smile:timeouts-updated', handleTimeoutsUpdated);
      window.removeEventListener('smile:cards-updated', handleCardsUpdated);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, hasSelectedClass, loadClassCards, loadClassTimeouts, loadTimeoutsData]);

  const prevIsLiveConnectedRef = useRef(isLiveConnected);
  useEffect(() => {
    const wasConnected = prevIsLiveConnectedRef.current;
    prevIsLiveConnectedRef.current = isLiveConnected;

    if (!enabled || !hasSelectedClass) return;

    if (isLiveConnected) {
      if (!wasConnected && document.visibilityState === 'visible') {
        void loadTimeoutsData({ rerunIfInFlight: true });
        const classId = selectedClassIdRef.current;
        if (classId) {
          void loadClassTimeouts(classId, { rerunIfInFlight: true });
        }
      }
      return;
    }

    const interval = setInterval(() => {
      if (document.visibilityState !== 'visible') {
        return;
      }
      void loadTimeoutsData();
    }, 15000);

    return () => {
      clearInterval(interval);
    };
  }, [enabled, hasSelectedClass, isLiveConnected, loadClassTimeouts, loadTimeoutsData]);

  const clearBehaviorState = useCallback(() => {
    classCardsGenerationRef.current += 1;
    classTimeoutsGenerationRef.current += 1;
    loadedClassIdRef.current = null;
    loadedTimeoutsClassIdRef.current = null;
    setLoadedClassId(null);
    setCards([]);
    setClassTimeouts([]);
    setCardsError(null);
    setActiveTimeouts([]);
    setTimeoutHistory([]);
    setTimeoutHistoryTotal(0);
    setTimeoutHistoryHasMore(false);
    setTimeoutsError(null);
    setLoadingCards(false);
    setLoadingTimeouts(false);
    onActiveTimeoutCountChangeRef.current?.(0);
  }, []);

  return {
    cards,
    setCards,
    classTimeouts,
    loadingCards,
    loadedClassId,
    cardsError,
    activeTimeouts,
    timeoutHistory,
    timeoutHistoryTotal,
    timeoutHistoryHasMore,
    loadingTimeouts,
    timeoutsError,
    loadClassCards,
    loadClassTimeouts,
    loadTimeoutsData,
    clearBehaviorState,
  };
}
