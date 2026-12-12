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
  resolution_note?: string;
  tag_id?: string | null;
  tag_label?: string | null;
}

export interface UseBehaviorDataOptions {
  enabled: boolean;
  selectedClassId: number | null;
  onActiveTimeoutCountChange?: (count: number) => void;
  coordinator?: RefreshCoordinator;
  isLiveConnected?: boolean;
  isLwView?: boolean;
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
  loadingTimeouts: boolean;
  timeoutsError: string | null;
  loadClassCards: (cid: number, options?: RunRefreshOptions) => Promise<void>;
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
  coordinator: providedCoordinator,
  isLiveConnected = false,
  isLwView = true,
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
  const [loadingTimeouts, setLoadingTimeouts] = useState(false);
  const [timeoutsError, setTimeoutsError] = useState<string | null>(null);

  const loadedClassIdRef = useRef<number | null>(null);
  const classCardsGenerationRef = useRef(0);
  const selectedClassIdRef = useRef<number | null>(selectedClassId);
  selectedClassIdRef.current = selectedClassId;

  const onActiveTimeoutCountChangeRef = useRef(onActiveTimeoutCountChange);
  onActiveTimeoutCountChangeRef.current = onActiveTimeoutCountChange;

  const isLwViewRef = useRef(isLwView);
  isLwViewRef.current = isLwView;

  const loadClassCards = useCallback(
    async (cid: number, options?: RunRefreshOptions) => {
      if (loadedClassIdRef.current !== cid) {
        setCards((prev) => (prev.length === 0 ? prev : []));
        setClassTimeouts((prev) => (prev.length === 0 ? prev : []));
        setCardsError(null);
      }

      return coordinator.run(
        `classCards:${cid}`,
        async () => {
          const generation = ++classCardsGenerationRef.current;
          const isCurrent = () => classCardsGenerationRef.current === generation;

          setLoadingCards(true);
          try {
            const [cardsRes, timeoutsRes] = await Promise.all([
              getClassCards(cid),
              getClassTimeouts(cid),
            ]);
            if (!isCurrent()) return;
            loadedClassIdRef.current = cid;
            setLoadedClassId(cid);
            const nextCards = Array.isArray(cardsRes) ? cardsRes : [];
            const nextTimeouts = Array.isArray(timeoutsRes) ? timeoutsRes : [];
            setCards((prev) => (prev.length === 0 && nextCards.length === 0 ? prev : nextCards));
            setClassTimeouts((prev) =>
              prev.length === 0 && nextTimeouts.length === 0 ? prev : nextTimeouts,
            );
            setCardsError(null);
          } catch (e) {
            if (!isCurrent()) return;
            console.error('Error fetching cards/timeouts:', e);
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
              includeHistory ? getTimeoutHistory() : Promise.resolve(null),
            ]);
            const nextActive = act || [];
            setActiveTimeouts((prev) =>
              prev.length === 0 && nextActive.length === 0 ? prev : nextActive,
            );
            onActiveTimeoutCountChangeRef.current?.(nextActive.length);
            if (includeHistory) {
              setTimeoutHistory(hist || []);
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
  }, [enabled, selectedClassId, loadClassCards]);

  const hasSelectedClass = selectedClassId !== null;
  useEffect(() => {
    if (!enabled || !hasSelectedClass) return;
    void loadTimeoutsData();
    const handleTimeoutsUpdated = () => {
      void loadTimeoutsData({ rerunIfInFlight: true });
      const classId = selectedClassIdRef.current;
      if (classId) void loadClassCards(classId, { rerunIfInFlight: true });
    };
    const handleCardsUpdated = () => {
      const classId = selectedClassIdRef.current;
      if (classId) void loadClassCards(classId, { rerunIfInFlight: true });
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadTimeoutsData({ rerunIfInFlight: true });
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
  }, [enabled, hasSelectedClass, loadClassCards, loadTimeoutsData]);

  const prevIsLiveConnectedRef = useRef(isLiveConnected);
  useEffect(() => {
    const wasConnected = prevIsLiveConnectedRef.current;
    prevIsLiveConnectedRef.current = isLiveConnected;

    if (!enabled || !hasSelectedClass) return;

    if (isLiveConnected) {
      if (!wasConnected && document.visibilityState === 'visible') {
        void loadTimeoutsData({ rerunIfInFlight: true });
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
  }, [enabled, hasSelectedClass, isLiveConnected, loadTimeoutsData]);

  const clearBehaviorState = useCallback(() => {
    classCardsGenerationRef.current += 1;
    loadedClassIdRef.current = null;
    setLoadedClassId(null);
    setCards([]);
    setClassTimeouts([]);
    setCardsError(null);
    setActiveTimeouts([]);
    setTimeoutHistory([]);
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
    loadingTimeouts,
    timeoutsError,
    loadClassCards,
    loadTimeoutsData,
    clearBehaviorState,
  };
}
