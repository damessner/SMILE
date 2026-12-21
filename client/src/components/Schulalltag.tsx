import React, { Suspense, useCallback, useState, useEffect, useMemo, useRef } from 'react';
import {
  Clock,
  Plus,
  CheckSquare,
  X,
  CheckCircle2,
  Snowflake,
  ShieldAlert as ShieldAlertIcon,
  GraduationCap,
  ArrowUpDown,
  User as UserIcon,
  Crown,
  BadgeCheck,
  TriangleAlert,
  CircleDashed,
  DoorOpen,
  Printer,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Trash2,
  Keyboard,
  CalendarX,
  Footprints,
  Users,
} from 'lucide-react';
import { SchoolClass, PupilWithData, User, RubricCriterion } from '../types';

import { isSchoolLeadershipUser, type TimetableSnapshot } from '../app/helpers';
import {
  useBehaviorData,
  type BehaviorCardItem,
  type TimeoutItem,
  type UseBehaviorDataResult,
} from '../app/hooks/useBehaviorData';
import {
  createRefreshCoordinator,
  type RefreshCoordinator,
  type RunRefreshOptions,
} from '../app/refreshCoordinator';
import { dedupeSubjectCodes, evaluationForSubject, scoreSubject, type AssessmentRank } from '../lib/pupilItems';
import {
  getPupilGroupLabel,
  matchesPupilSearch,
  resolveTeachingGroupScope,
  type TeachingGroupFilterMode,
} from '../lib/teachingGroups';
import {
  isBrowserOffline,
  isOfflineOrNetworkError,
  isRecoverableMutationError,
} from '../services/networkErrors';
import {
  offlineOutbox,
  OUTBOX_REPLAYED_EVENT,
  type OutboxReplayedEventDetail,
} from '../services/offlineOutbox';
import { useToast } from './Toast';
import { useConfirm } from './ConfirmDialog';
import { hasOpenDialog, InfoPopover, LiveRegion, SearchInput, SegmentedTabs, focusSafeTarget } from './ui';
import { BehaviorTagBadge } from './BehaviorTagBadge';
import { Checkbox } from './ui/Checkbox';
import { Chip } from './ui/Chip';
import { useBehaviorTags } from '../hooks/useBehaviorTags';
import { useClassAbsences } from '../hooks/useClassAbsences';
import { canEditCardNote } from './schulalltag/cardNotePermissions';
import { ElapsedMinutes } from './schulalltag/ElapsedMinutes';
import { QuickInlineNoteBar } from './schulalltag/QuickInlineNoteBar';
import { formatSameDayIncidentsPrompt } from './schulalltag/dateHelpers';
import type {
  ActiveCardModalState,
  CardConfirmPayload,
  RedCardConfirmPayload,
  RedCardTargetState,
  TimeoutConfirmPayload,
  TimeoutTargetState,
} from './schulalltag/SchulalltagActionSheets';
import {
  issueCard,
  issueBulkCards,
  revokeCard,
  revokeBulkCards,
  sendToTimeout,
  sendToCooldown,
  getPupilDayTimeouts,
  resolveTimeout,
  checkInTimeout,
  noShowTimeout,
  deleteTimeout,
  getBehaviorOverview,
  type BehaviorOverview,
  type BehaviorOverviewPupil,
  type SameDayTimeoutIncident,
} from '../services/api';
import type { AllClassesAction } from './AllClassesBehaviorPanel';
import { ChunkErrorBoundary } from './ChunkErrorBoundary';
import { ModalLoadingFallback } from './ModalLoadingFallback';
import { lazyWithRetry } from '../lib/lazyWithRetry';

const PupilProfileModal = lazyWithRetry(() =>
  import('./PupilProfileModal').then((m) => ({ default: m.PupilProfileModal })),
);
const SchulalltagActionSheets = lazyWithRetry(() =>
  import('./schulalltag/SchulalltagActionSheets').then((m) => ({
    default: m.SchulalltagActionSheets,
  })),
);
const AllClassesBehaviorPanel = lazyWithRetry(() =>
  import('./AllClassesBehaviorPanel').then((m) => ({ default: m.AllClassesBehaviorPanel })),
);
const LernwerkstattPanel = lazyWithRetry(() =>
  import('./schulalltag/LernwerkstattPanel').then((m) => ({ default: m.LernwerkstattPanel })),
);
const LernwerkstattIntakeModal = lazyWithRetry(() =>
  import('./schulalltag/LernwerkstattIntakeModal').then((m) => ({
    default: m.LernwerkstattIntakeModal,
  })),
);
const LernwerkstattHistoryPanel = lazyWithRetry(() =>
  import('./schulalltag/LernwerkstattHistoryPanel').then((m) => ({
    default: m.LernwerkstattHistoryPanel,
  })),
);
const CardNoteEditor = lazyWithRetry(() =>
  import('./schulalltag/CardNoteEditor').then((m) => ({ default: m.CardNoteEditor })),
);
const BulkCardActionBar = lazyWithRetry(() =>
  import('./schulalltag/BulkCardActionBar').then((m) => ({ default: m.BulkCardActionBar })),
);
const ResolveTimeoutModal = lazyWithRetry(() =>
  import('./schulalltag/ResolveTimeoutModal').then((m) => ({ default: m.ResolveTimeoutModal })),
);

const YELLOW_RANK_LOSS_THRESHOLD = 3;
const SINGLE_KEY_SHORTCUTS_STORAGE_KEY = 'smile_single_key_shortcuts';
const MAX_BULK_SELECTION = 60;

function readShortcutsPreference(): boolean {
  try {
    const stored = localStorage.getItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY);
    if (stored === 'false') return false;
    if (stored === 'true') return true;
  } catch {
    // Private browsing or storage disabled: default to enabled.
  }
  return true;
}

type PupilSortMode = 'name' | 'rank' | 'green' | 'yellow' | 'red' | 'timeout' | 'incidents';

const PUPIL_SORT_OPTIONS: Array<{ value: PupilSortMode; label: string }> = [
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'rank', label: 'Rang (Meister → Lehrling)' },
  { value: 'green', label: 'Grüne Karten (meiste zuerst)' },
  { value: 'yellow', label: 'Gelbe Karten (meiste zuerst)' },
  { value: 'red', label: 'Rote Karten (meiste zuerst)' },
  { value: 'timeout', label: 'Time-Outs (meiste zuerst)' },
  { value: 'incidents', label: 'Gelb/Rot/Time-Out (meiste zuerst)' },
];

interface SchulalltagProps {
  currentClass: SchoolClass;
  classes: SchoolClass[];
  pupils: PupilWithData[];
  currentUser: User;
  onSelectClass: (classId: number) => void;
  onRefreshClassData: () => void | Promise<void>;
  criteria: RubricCriterion[];
  timetableSnapshot?: TimetableSnapshot | null;
  behaviorData?: UseBehaviorDataResult;
  refreshCoordinator?: RefreshCoordinator;
  viewMode?: 'class' | 'lw' | 'all';
  onViewModeChange?: (mode: 'class' | 'lw' | 'all') => void;
  onActiveTimeoutCountChange?: (count: number) => void;
  /** Whether the WebSocket live-sync channel is currently connected. */
  isLiveConnected?: boolean;
  /** Opens the teacher class report (Tagesprotokoll) modal. */
  onOpenClassReport?: () => void;
  /** Opens the school-wide behavior tag catalog manager (admin / head teacher). */
  onManageBehaviorTags?: () => void;
  /** Opens the WebUntis account connection modal. */
  onOpenWebUntisConnect?: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function demoteRank(rank: AssessmentRank): AssessmentRank {
  if (rank === 'Meister') return 'Geselle';
  if (rank === 'Geselle') return 'Lehrling';
  return 'Lehrling';
}

export const Schulalltag: React.FC<SchulalltagProps> = ({
  currentClass,
  classes,
  pupils,
  currentUser,
  onSelectClass,
  onRefreshClassData,
  criteria,
  timetableSnapshot = null,
  behaviorData,
  refreshCoordinator,
  viewMode,
  onViewModeChange,
  onActiveTimeoutCountChange,
  isLiveConnected = false,
  onOpenClassReport,
  onManageBehaviorTags,
  onOpenWebUntisConnect,
}) => {
  const fallbackCoordinator = useMemo(() => createRefreshCoordinator(), []);
  const coordinator = refreshCoordinator ?? fallbackCoordinator;
  const { tags: behaviorTags } = useBehaviorTags();
  const canManageBehaviorTags =
    currentUser.role === 'admin' ||
    currentUser.role === 'head_teacher' ||
    isSchoolLeadershipUser(currentUser);

  // Unified view mode (class roster | Lernwerkstatt LW | school-wide Alle Klassen)
  const [internalViewMode, setInternalViewMode] = useState<'class' | 'lw' | 'all'>('class');
  const activeViewMode = viewMode ?? internalViewMode;
  const setViewMode = useCallback(
    (next: 'class' | 'lw' | 'all') => {
      setInternalViewMode(next);
      onViewModeChange?.(next);
    },
    [onViewModeChange],
  );
  const isAllClassesView = activeViewMode === 'all';
  const isLwView = activeViewMode === 'lw';

  const internalBehaviorData = useBehaviorData({
    enabled: !behaviorData,
    selectedClassId: currentClass?.id ?? null,
    onActiveTimeoutCountChange,
    coordinator,
    isLiveConnected: Boolean(isLiveConnected),
    isLwView,
  });
  const {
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
  } = behaviorData ?? internalBehaviorData;

  const timetableData = timetableSnapshot;
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [quickFilter, setQuickFilter] = useState<'all' | 'flagged' | 'lw'>('all');
  const [filterRank, setFilterRank] = useState<'all' | 'Lehrling' | 'Geselle' | 'Meister'>('all');
  const [groupFilterMode, setGroupFilterMode] = useState<TeachingGroupFilterMode>('my_group');
  const [sortMode, setSortMode] = useState<PupilSortMode>('name');
  const [expandedPupilId, setExpandedPupilId] = useState<number | null>(null);
  const [activeProfilePupilId, setActiveProfilePupilId] = useState<number | null>(null);

  const [allClassesData, setAllClassesData] = useState<BehaviorOverview | null>(null);
  const [allClassesLoading, setAllClassesLoading] = useState(false);
  const [allClassesError, setAllClassesError] = useState<string | null>(null);

  const [activeInterventionIndex, setActiveInterventionIndex] = useState(0);
  // Modal for standard green or yellow card (single or bulk)
  const [activeCardModal, setActiveCardModal] = useState<ActiveCardModalState | null>(null);
  const [submittingCard, setSubmittingCard] = useState(false);

  // Roster multi-select state (class view)
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedPupilIds, setSelectedPupilIds] = useState<Set<number>>(() => new Set());
  const [hasMountedBulkBar, setHasMountedBulkBar] = useState(false);
  const [wholeClassSelectionActive, setWholeClassSelectionActive] = useState(false);
  const [hideAbsent, setHideAbsent] = useState(false);
  const [allClassesSelectionResetKey, setAllClassesSelectionResetKey] = useState(0);

  // Daily WebUntis absences (parallel, non-blocking, fail-open)
  const {
    activeAbsenceByPupilId,
    status: absencesStatus,
    refresh: refreshAbsences,
  } = useClassAbsences(currentClass?.id ?? null);

  // Two-Step Security Modal for ROTE Karte (Instant Rank Loss)
  const [redCardTarget, setRedCardTarget] = useState<RedCardTargetState | null>(null);
  const [submittingRedCard, setSubmittingRedCard] = useState(false);

  // TIMEOUT Modal
  const [timeoutTarget, setTimeoutTarget] = useState<TimeoutTargetState | null>(null);
  const [submittingTimeout, setSubmittingTimeout] = useState(false);
  const [lwIntakeOpen, setLwIntakeOpen] = useState(false);

  // Resolve Time-Out / Cool-Down modal state
  const [resolveTarget, setResolveTarget] = useState<TimeoutItem | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [submittingResolve, setSubmittingResolve] = useState(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);

  // Quick inline note submission state per pupil
  const [savingInlineNote, setSavingInlineNote] = useState<number | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [shortcutsEnabled, setShortcutsEnabled] = useState<boolean>(readShortcutsPreference);

  const toggleShortcuts = () => {
    setShortcutsEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY, String(next));
      } catch {
        // Preference simply will not persist; the session still honours it.
      }
      return next;
    });
  };

  // Keep single-key shortcut preference consistent across browser tabs.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SINGLE_KEY_SHORTCUTS_STORAGE_KEY) return;
      if (e.newValue === 'false') {
        setShortcutsEnabled(false);
      } else if (e.newValue === 'true' || e.newValue === null) {
        setShortcutsEnabled(true);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toast = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    setEditingCardId(null);
    setActiveInterventionIndex(0);
    setMultiSelectMode(false);
    setSelectedPupilIds(new Set());
    setWholeClassSelectionActive(false);
    setHideAbsent(false);
  }, [currentClass?.id]);

  useEffect(() => {
    if (activeViewMode !== 'class') {
      setMultiSelectMode(false);
      setSelectedPupilIds(new Set());
      setWholeClassSelectionActive(false);
    }
  }, [activeViewMode]);

  const handleRetryFailedLoads = async () => {
    const tasks: Array<Promise<void>> = [];
    if (cardsError && currentClass?.id) {
      tasks.push(
        loadClassCards(currentClass.id, { rerunIfInFlight: true }),
        loadClassTimeouts(currentClass.id, { rerunIfInFlight: true }),
      );
    }
    if (timeoutsError) {
      tasks.push(loadTimeoutsData({ rerunIfInFlight: true }));
    }
    if (tasks.length === 0 && currentClass?.id) {
      tasks.push(
        loadClassCards(currentClass.id, { rerunIfInFlight: true }),
        loadClassTimeouts(currentClass.id, { rerunIfInFlight: true }),
        loadTimeoutsData({ rerunIfInFlight: true }),
      );
    }
    await Promise.all(tasks);
  };
  /** Load the school-wide "Alle Klassen" status model. */
  const loadAllClasses = useCallback(
    async (options?: RunRefreshOptions) => {
      return coordinator.run(
        'behaviorOverview',
        async () => {
          setAllClassesLoading(true);
          setAllClassesError(null);
          try {
            setAllClassesData(await getBehaviorOverview());
          } catch (e: any) {
            setAllClassesError(e.message || 'Klassenübersicht konnte nicht geladen werden.');
          } finally {
            setAllClassesLoading(false);
          }
        },
        options,
      );
    },
    [coordinator],
  );

  const handleRefreshAllClasses = useCallback(() => {
    void loadAllClasses();
  }, [loadAllClasses]);

  // The live-sync listener is registered once; this ref lets it refresh the school-wide
  // panel when that view happens to be open.
  const allClassesViewRef = useRef(false);
  useEffect(() => {
    allClassesViewRef.current = isAllClassesView;
    if (isAllClassesView) void loadAllClasses();
  }, [isAllClassesView]);

  /**
   * Refresh after a card / Time-Out / Cool-Down action, scoped to the affected
   * resource domain so standard card mutations never refetch timeouts and green
   * card / inline note mutations skip full class-pupil reloads.
   */
  type BehaviourMutationScope =
    | { domain: 'card'; cardType: 'green' | 'yellow' | 'red' }
    | { domain: 'timeout' }
    | { domain: 'cooldown' };

  const refreshAfterBehaviourAction = async (
    classIds: number | number[],
    scope: BehaviourMutationScope,
  ) => {
    const affected = Array.isArray(classIds) ? classIds : [classIds];
    const affectsCurrentClass = affected.includes(currentClass.id);
    const tasks: Array<Promise<unknown>> = [];

    if (scope.domain === 'card') {
      if (affectsCurrentClass) {
        tasks.push(loadClassCards(currentClass.id));
        if (scope.cardType !== 'green') {
          tasks.push(Promise.resolve(onRefreshClassData()));
        }
      }
    } else if (scope.domain === 'timeout') {
      tasks.push(loadTimeoutsData());
      if (affectsCurrentClass) {
        tasks.push(loadClassTimeouts(currentClass.id), Promise.resolve(onRefreshClassData()));
      }
    } else {
      tasks.push(loadTimeoutsData());
      if (affectsCurrentClass) {
        tasks.push(
          loadClassTimeouts(currentClass.id),
          loadClassCards(currentClass.id),
          Promise.resolve(onRefreshClassData()),
        );
      }
    }

    if (isAllClassesView) {
      tasks.push(loadAllClasses());
    }
    await Promise.all(tasks);
  };

  useEffect(() => {
    const handleOverviewUpdated = () => {
      if (allClassesViewRef.current) {
        void loadAllClasses({ rerunIfInFlight: true });
      }
    };
    const handleOutboxReplayed = (event: Event) => {
      const detail = (event as CustomEvent<OutboxReplayedEventDetail>).detail;
      if (!detail) return;
      const { entry, affectedClassIds } = detail;
      if (entry.kind === 'rating') return;
      if (affectedClassIds.length > 0) {
        const payloadCardType =
          typeof entry.payload?.cardType === 'string' ? entry.payload.cardType : undefined;
        const scope: BehaviourMutationScope =
          entry.kind === 'timeout' ||
          entry.kind === 'timeout_resolve' ||
          entry.kind === 'timeout_delete'
            ? { domain: 'timeout' }
            : entry.kind === 'cooldown'
              ? { domain: 'cooldown' }
              : {
                  domain: 'card',
                  cardType:
                    entry.kind === 'red_card'
                      ? 'red'
                      : entry.kind === 'note' || payloadCardType === 'green'
                        ? 'green'
                        : 'yellow',
                };
        void refreshAfterBehaviourAction(affectedClassIds, scope);
      } else {
        void Promise.all([
          loadTimeoutsData({ rerunIfInFlight: true }),
          currentClass?.id ? loadClassCards(currentClass.id, { rerunIfInFlight: true }) : Promise.resolve(),
          Promise.resolve(onRefreshClassData()),
          allClassesViewRef.current ? loadAllClasses({ rerunIfInFlight: true }) : Promise.resolve(),
        ]);
      }
    };
    window.addEventListener('smile:timeouts-updated', handleOverviewUpdated);
    window.addEventListener('smile:cards-updated', handleOverviewUpdated);
    window.addEventListener(OUTBOX_REPLAYED_EVENT, handleOutboxReplayed);
    return () => {
      window.removeEventListener('smile:timeouts-updated', handleOverviewUpdated);
      window.removeEventListener('smile:cards-updated', handleOverviewUpdated);
      window.removeEventListener(OUTBOX_REPLAYED_EVENT, handleOutboxReplayed);
    };
  }, [coordinator, currentClass?.id]);

  const rubricItemKeys = useMemo(
    () => Array.from(new Set(criteria.flatMap((c) => c.items.map((i) => i.key)))),
    [criteria],
  );

  const applyDemotion = (rank: AssessmentRank | null, steps: number): AssessmentRank | null => {
    if (!rank) return null;
    let current = rank;
    for (let i = 0; i < steps; i += 1) current = demoteRank(current);
    return current;
  };

  const getDemotionSteps = (
    p: PupilWithData,
    pupilCards: Array<{ card_type: string; created_at?: string }>,
  ): number => {
    const serverCountsStale =
      typeof p.redCardCount === 'number' &&
      (pupilCards.filter((c) => c.card_type === 'yellow').length !== p.yellowCardCount ||
        pupilCards.filter((c) => c.card_type === 'red').length !== p.redCardCount);
    if (typeof p.rankDemotionSteps === 'number' && !serverCountsStale) {
      return p.rankDemotionSteps;
    }

    const confirmMs = p.finalRankConfirmedAt ? Date.parse(p.finalRankConfirmedAt) : NaN;
    if (Number.isFinite(confirmMs)) {
      const redAfterConfirm = pupilCards.filter((c) => {
        if (c.card_type !== 'red') return false;
        const ts = c.created_at ? Date.parse(c.created_at) : NaN;
        return Number.isFinite(ts) && ts > confirmMs;
      }).length;
      const yellowAll = pupilCards.filter((c) => c.card_type === 'yellow');
      const yellowAtConfirm = yellowAll.filter((c) => {
        const ts = c.created_at ? Date.parse(c.created_at) : NaN;
        return Number.isFinite(ts) && ts <= confirmMs;
      }).length;
      const yellowSteps = Math.max(
        0,
        Math.floor(yellowAll.length / YELLOW_RANK_LOSS_THRESHOLD) -
          Math.floor(yellowAtConfirm / YELLOW_RANK_LOSS_THRESHOLD),
      );
      return (redAfterConfirm > 0 ? 1 : 0) + yellowSteps;
    }

    const redCount = pupilCards.filter((c) => c.card_type === 'red').length;
    const yellowCount = pupilCards.filter((c) => c.card_type === 'yellow').length;
    return (redCount > 0 ? 1 : 0) + Math.floor(yellowCount / YELLOW_RANK_LOSS_THRESHOLD);
  };

  const getPupilSubjectResults = (p: PupilWithData, demotionSteps: number) => {
    const subjectsToScore =
      currentClass?.mySubjects && currentClass.mySubjects.length > 0
        ? currentClass.mySubjects
        : dedupeSubjectCodes(p.evaluations.map((e) => e.subjectCode)).map((code) => ({
            code,
            name: code,
          }));

    return subjectsToScore.map((s) => {
      const scored = scoreSubject(p.evaluations, s.code, rubricItemKeys);
      const baseRank = scored.rank;
      const rank = applyDemotion(baseRank, demotionSteps);
      const hasCardDemotion = rank !== null && rank !== baseRank;

      const displayRank = rank ?? 'Ausstehend';
      const label = `${s.code} ${scored.positiveCount}/${rubricItemKeys.length} ${displayRank}`;

      return {
        subjectCode: s.code,
        positiveCount: scored.positiveCount,
        totalRated: scored.totalRated,
        baseRank,
        rank,
        hasRedCardDemotion: hasCardDemotion,
        label,
      };
    });
  };

  const getPupilRank = (
    p: PupilWithData,
    pupilCards: BehaviorCardItem[] = cardsByPupil.get(p.id) ?? [],
  ) => {
    // The tile shows a pupil-level rank. Submitted teacher votes are the same
    // source the conference uses; `subjectResults` remains only as a fallback for
    // pupils without submitted votes, and for the expandable evidence panel.
    const demotionSteps = getDemotionSteps(p, pupilCards);
    const results = getPupilSubjectResults(p, demotionSteps);
    let redCardCount = 0;
    for (const card of pupilCards) {
      if (card.card_type === 'red') redCardCount += 1;
    }

    return {
      hasRedCard: redCardCount > 0,
      redCardCount,
      demotionSteps,
      subjectResults: results,
    };
  };

  /**
   * Pupil-level rank from the submitted teacher votes. A strict plurality wins;
   * a tie or no votes falls back to the current lesson subject's rubric rank so
   * the row never invents a rank. Card consequences demote the pupil rank:
   * one step for a red card, one per three active yellow cards.
   */
  const getDisplayedRank = (
    p: PupilWithData,
    subjectResults: Array<{ subjectCode: string; rank: AssessmentRank | null }>,
    demotionSteps: number,
  ): AssessmentRank | null => {
    if (
      p.finalRank === 'Lehrling' ||
      p.finalRank === 'Geselle' ||
      p.finalRank === 'Meister'
    ) {
      return applyDemotion(p.finalRank, demotionSteps);
    }

    const votes: Record<AssessmentRank, number> = {
      Lehrling: 0,
      Geselle: 0,
      Meister: 0,
    };
    // One vote per canonical subject: alias-duplicate rows (`SD` + `D`) are
    // one ballot and must not vote twice. The newest row per subject counts.
    const votedSubjects = dedupeSubjectCodes(
      p.evaluations.filter((e) => e.isSubmitted && e.proposedStatus).map((e) => e.subjectCode),
    );
    for (const code of votedSubjects) {
      const evaluation = evaluationForSubject(p.evaluations, code);
      if (!evaluation?.isSubmitted || !evaluation.proposedStatus) continue;
      votes[evaluation.proposedStatus] += 1;
    }

    const top = Math.max(votes.Lehrling, votes.Geselle, votes.Meister);
    if (top > 0) {
      const leaders = (['Lehrling', 'Geselle', 'Meister'] as AssessmentRank[]).filter(
        (rank) => votes[rank] === top,
      );
      if (leaders.length === 1) {
        return applyDemotion(leaders[0]!, demotionSteps);
      }
    }

    const fallback =
      subjectResults.find((result) => result.subjectCode === lessonSubjectCode) ??
      subjectResults[0] ??
      null;
    return fallback?.rank ?? null;
  };

  // Submit standard card (green or yellow) — single pupil or atomic bulk batch
  const submitStandardCard = async (
    target: NonNullable<ActiveCardModalState>,
    note: string,
    tagId?: string,
    retroactive?: { date: string; period: number },
  ) => {
    if (target.targets.length === 0) return;
    const colour = target.cardType === 'green' ? 'Grüne' : 'Gelbe';
    const affectedClassIds = Array.from(new Set(target.targets.map((item) => item.classId)));
    const retroPayload = retroactive
      ? {
          retroactive: true,
          retroactiveDate: retroactive.date,
          retroactivePeriod: retroactive.period,
        }
      : {};

    const enqueueStandardCard = () => {
      if (target.targets.length === 1) {
        const only = target.targets[0]!;
        offlineOutbox.enqueue({
          kind: 'card',
          label: `${colour} Karte für ${only.pupilName}`,
          pupilName: only.pupilName,
          className: only.className,
          detail: note,
          classId: only.classId,
          path: '/cards',
          payload: {
            pupilId: only.pupilId,
            classId: only.classId,
            cardType: target.cardType,
            note,
            ...(tagId !== undefined ? { tagId } : {}),
            ...retroPayload,
          },
        });
        toast.info(`${colour} Karte für ${only.pupilName} lokal in Warteschlange gespeichert.`);
      } else {
        const affectedClassNames = Array.from(
          new Set(target.targets.map((item) => item.className).filter(Boolean)),
        ).sort((a, b) => a.localeCompare(b, 'de'));
        offlineOutbox.enqueue({
          kind: 'bulk_card',
          label: `${colour} Karte für ${target.targets.length} Schüler*innen`,
          className:
            affectedClassNames.length > 0 ? affectedClassNames.join(', ') : currentClass.name,
          detail: note,
          classId: affectedClassIds[0] ?? currentClass.id,
          affectedClassIds,
          path: '/cards/bulk',
          payload: {
            items: target.targets.map((item) => ({ pupilId: item.pupilId, classId: item.classId })),
            cardType: target.cardType,
            note,
            ...(tagId !== undefined ? { tagId } : {}),
            ...retroPayload,
          },
        });
        toast.info(
          `${colour} Karte für ${target.targets.length} Schüler*innen lokal in Warteschlange gespeichert.`,
        );
      }
      setActiveCardModal(null);
      if (multiSelectMode) {
        setSelectedPupilIds(new Set());
        setMultiSelectMode(false);
        setWholeClassSelectionActive(false);
      }
      if (isAllClassesView) {
        setAllClassesSelectionResetKey((prev) => prev + 1);
      }
    };

    if (isBrowserOffline()) {
      enqueueStandardCard();
      return;
    }

    setSubmittingCard(true);
    const mutation =
      target.targets.length === 1
        ? coordinator.beginLocalMutation(['CARD_ISSUED'], {
            pupilId: target.targets[0]!.pupilId,
            classId: target.targets[0]!.classId,
            teacherId: currentUser.teacherId,
          })
        : coordinator.beginLocalMutation(['CARDS_BULK_ISSUED'], {
            classId: affectedClassIds[0] ?? currentClass.id,
            teacherId: currentUser.teacherId,
          });
    try {
      if (target.targets.length === 1) {
        const only = target.targets[0]!;
        const res = retroactive
          ? await issueCard(
              only.pupilId,
              only.classId,
              target.cardType,
              note,
              tagId ?? null,
              retroactive,
            )
          : tagId
            ? await issueCard(only.pupilId, only.classId, target.cardType, note, tagId)
            : await issueCard(only.pupilId, only.classId, target.cardType, note);
        mutation.recordEntityId(res.card?.id);
        await refreshAfterBehaviourAction(only.classId, {
          domain: 'card',
          cardType: target.cardType,
        });
        setActiveCardModal(null);
        if (multiSelectMode) {
          setSelectedPupilIds(new Set());
          setMultiSelectMode(false);
          setWholeClassSelectionActive(false);
        }
        if (isAllClassesView) {
          setAllClassesSelectionResetKey((prev) => prev + 1);
        }

        // Undo window: a mis-tap costs one tap, not a trip through a confirm dialog.
        toast.success(`${colour} Karte für ${only.pupilName} gespeichert.`, {
          action: {
            label: 'Rückgängig',
            onClick: async () => {
              const undoMutation = coordinator.beginLocalMutation(['CARD_REVOKED'], {
                entityId: res.card?.id,
                pupilId: only.pupilId,
                classId: only.classId,
                teacherId: currentUser.teacherId,
              });
              try {
                await revokeCard(res.card.id);
                await refreshAfterBehaviourAction(only.classId, {
                  domain: 'card',
                  cardType: target.cardType,
                });
                toast.success('Karte zurückgezogen.');
              } catch (e: any) {
                toast.error(e.message || 'Rückgängig fehlgeschlagen.');
              } finally {
                undoMutation.finish();
              }
            },
          },
        });
      } else {
        const bulkTargets = target.targets.map((item) => ({
          pupilId: item.pupilId,
          classId: item.classId,
        }));
        const res = retroactive
          ? await issueBulkCards(
              bulkTargets,
              target.cardType,
              note,
              tagId ?? null,
              retroactive,
            )
          : tagId
            ? await issueBulkCards(bulkTargets, target.cardType, note, tagId)
            : await issueBulkCards(bulkTargets, target.cardType, note);
        const affectedClassIds = Array.from(new Set(target.targets.map((item) => item.classId)));
        await refreshAfterBehaviourAction(affectedClassIds, {
          domain: 'card',
          cardType: target.cardType,
        });
        setActiveCardModal(null);
        setSelectedPupilIds(new Set());
        setMultiSelectMode(false);
        setWholeClassSelectionActive(false);
        if (isAllClassesView) {
          setAllClassesSelectionResetKey((prev) => prev + 1);
        }

        const createdIds = res.cards.map((c) => c.id);
        toast.success(`${colour} Karte für ${createdIds.length} Schüler*innen gespeichert.`, {
          action: {
            label: 'Rückgängig',
            onClick: async () => {
              const undoMutation = coordinator.beginLocalMutation(['CARDS_BULK_REVOKED'], {
                classId: affectedClassIds.includes(currentClass.id)
                  ? currentClass.id
                  : (affectedClassIds[0] ?? currentClass.id),
                teacherId: currentUser.teacherId,
              });
              try {
                await revokeBulkCards(createdIds);
                await refreshAfterBehaviourAction(affectedClassIds, {
                  domain: 'card',
                  cardType: target.cardType,
                });
                toast.success(`${createdIds.length} Karten zurückgezogen.`);
              } catch (e: any) {
                toast.error(e.message || 'Rückgängig fehlgeschlagen.');
              } finally {
                undoMutation.finish();
              }
            },
          },
        });
      }
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueStandardCard();
        return;
      }
      const msg = e?.message || 'Fehler beim Vergeben der Karte';
      if (isRecoverableMutationError(e)) {
        toast.error(msg, {
          action: {
            label: 'Erneut versuchen',
            icon: 'retry',
            onClick: () => submitStandardCard(target, note, tagId, retroactive),
          },
        });
      } else {
        toast.error(msg);
      }
    } finally {
      mutation.finish();
      setSubmittingCard(false);
    }
  };

  const handleConfirmCard = async ({
    note: rawNote,
    tagId: rawTagId,
    retroactive,
    retroDate,
    retroPeriod,
  }: CardConfirmPayload) => {
    if (!activeCardModal) return;
    const note = rawNote.trim();
    if (!note) {
      toast.error('Für jede Karte ist eine kurze Freitext-Begründung / Notiz erforderlich.');
      return;
    }
    const target = activeCardModal;
    const tagId = rawTagId || undefined;
    const retroactiveSlot =
      retroactive && retroDate && retroPeriod
        ? { date: retroDate, period: retroPeriod }
        : undefined;
    await submitStandardCard(target, note, tagId, retroactiveSlot);
  };

  // Open 2-step Red Card Modal
  const openRedCardModal = useCallback((target: RedCardTargetState) => {
    setRedCardTarget(target);
  }, []);

  /** Class view: compute the per-subject demotion preview from the loaded pupil. */
  const handleOpenRedCardModal = (pupil: PupilWithData) => {
    const derived = pupilDerivedById.get(pupil.id);
    const { demotionSteps, subjectResults } = derived ?? getPupilRank(pupil);

    // A red card demotes each subject's rank one level from its calculated
    // (base) rank; subjects without a calculated rank are untouched and called
    // out separately.
    const deductions = subjectResults.flatMap((r) =>
      r.baseRank
        ? [
            {
              label: r.subjectCode,
              currentRank: r.baseRank,
              demotedRank: (r.baseRank === 'Meister' ? 'Geselle' : 'Lehrling') as
                | 'Lehrling'
                | 'Geselle',
            },
          ]
        : [],
    );
    const pendingSubjects = subjectResults.filter((r) => !r.baseRank).map((r) => r.subjectCode);

    if (deductions.length === 0 && pupil.finalRank) {
      const currentDisplayed =
        (derived ? derived.displayedRank : getDisplayedRank(pupil, subjectResults, demotionSteps)) ??
        pupil.finalRank;
      const demoted = demoteRank(currentDisplayed);
      openRedCardModal({
        pupilId: pupil.id,
        pupilName: pupil.fullName,
        classId: currentClass.id,
        className: currentClass.name,
        deductions: [
          {
            label: 'Gesamtrang',
            currentRank: currentDisplayed,
            demotedRank: (demoted === 'Geselle' ? 'Geselle' : 'Lehrling') as 'Lehrling' | 'Geselle',
          },
        ],
        pendingNote: null,
      });
      return;
    }

    openRedCardModal({
      pupilId: pupil.id,
      pupilName: pupil.fullName,
      classId: currentClass.id,
      className: currentClass.name,
      deductions,
      pendingNote:
        pendingSubjects.length > 0
          ? `In ${pendingSubjects.join(', ')} liegt noch keine Bewertung vor – kein Rangverlust.`
          : null,
    });
  };

  // Confirm Red Card (Step 2 submit)
  const handleConfirmRedCard = async ({
    note: rawNote,
    tagId: rawTagId,
    retroactive,
    retroDate,
    retroPeriod,
  }: RedCardConfirmPayload) => {
    if (!redCardTarget) return;
    const note = rawNote.trim();
    if (!note) {
      toast.error('Bitte geben Sie eine Freitext-Beschreibung des Vorfalls an.');
      return;
    }

    const target = redCardTarget;
    const tagId = rawTagId || undefined;
    const retroactiveSlot =
      retroactive && retroDate && retroPeriod
        ? { date: retroDate, period: retroPeriod }
        : undefined;
    const retroPayload = retroactiveSlot
      ? {
          retroactive: true,
          retroactiveDate: retroactiveSlot.date,
          retroactivePeriod: retroactiveSlot.period,
        }
      : {};
    const enqueueRedCard = () => {
      offlineOutbox.enqueue({
        kind: 'red_card',
        label: `Rote Karte für ${target.pupilName}`,
        pupilName: target.pupilName,
        className: target.className,
        detail: note,
        classId: target.classId,
        path: '/cards',
        payload: {
          pupilId: target.pupilId,
          classId: target.classId,
          cardType: 'red',
          note,
          ...(tagId !== undefined ? { tagId } : {}),
          ...retroPayload,
        },
      });
      setRedCardTarget(null);
      toast.info(`Rote Karte für ${target.pupilName} lokal in Warteschlange gespeichert.`);
    };

    if (isBrowserOffline()) {
      enqueueRedCard();
      return;
    }

    setSubmittingRedCard(true);
    const mutation = coordinator.beginLocalMutation(['CARD_ISSUED'], {
      pupilId: target.pupilId,
      classId: target.classId,
      teacherId: currentUser.teacherId,
    });
    try {
      const res = retroactiveSlot
        ? await issueCard(
            target.pupilId,
            target.classId,
            'red',
            note,
            tagId ?? null,
            retroactiveSlot,
          )
        : tagId
          ? await issueCard(target.pupilId, target.classId, 'red', note, tagId)
          : await issueCard(target.pupilId, target.classId, 'red', note);
      mutation.recordEntityId(res.card?.id);
      await refreshAfterBehaviourAction(target.classId, { domain: 'card', cardType: 'red' });
      setRedCardTarget(null);

      // A red card costs a rank, so it carries the same undo window as the others.
      const summary =
        target.deductions.length > 0
          ? target.deductions.map((d) => `${d.label}: ${d.currentRank} → ${d.demotedRank}`).join(', ')
          : target.pendingNote
            ? 'kein Rangverlust'
            : 'Rangverlust wird berechnet';
      toast.success(`Rote Karte für ${target.pupilName}: ${summary}.`, {
          action: {
            label: 'Rückgängig',
            onClick: async () => {
              const undoMutation = coordinator.beginLocalMutation(['CARD_REVOKED'], {
                entityId: res.card?.id,
                pupilId: target.pupilId,
                classId: target.classId,
                teacherId: currentUser.teacherId,
              });
              try {
                await revokeCard(res.card.id);
                await refreshAfterBehaviourAction(target.classId, { domain: 'card', cardType: 'red' });
                toast.success('Rangverlust aufgehoben.');
              } catch (e: any) {
                toast.error(e.message || 'Rückgängig fehlgeschlagen.');
              } finally {
                undoMutation.finish();
              }
            },
          },
        },
      );
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueRedCard();
        return;
      }
      toast.error(e.message || 'Fehler beim Vergeben der Roten Karte');
    } finally {
      mutation.finish();
      setSubmittingRedCard(false);
    }
  };

  // Open Time-Out / Cool-Down Modal
  const handleOpenTimeoutModal = useCallback(
    (
      pupil: { id: number; fullName: string },
      kind: 'timeout' | 'cooldown' = 'timeout',
      classInfo: { classId: number; className: string } = {
        classId: currentClass.id,
        className: currentClass.name,
      },
    ) => {
      const currentPeriod = Number(timetableData?.period ?? 1);
      setTimeoutTarget({
        pupilId: pupil.id,
        pupilName: pupil.fullName,
        kind,
        classId: classInfo.classId,
        className: classInfo.className,
        defaultRetroPeriod: Math.max(1, Math.min(10, currentPeriod - 1)),
      });
    },
    [currentClass.id, currentClass.name, timetableData?.period],
  );

  // Confirm sending pupil to Time-Out or Cool-Down
  const handleConfirmTimeout = async ({
    task: rawTask,
    tagId: rawTagId,
    retroactive,
    retroDate,
    retroPeriod,
  }: TimeoutConfirmPayload) => {
    if (!timeoutTarget || !currentClass) return;
    const isCooldown = timeoutTarget.kind === 'cooldown';
    if (!isCooldown && !rawTask.trim() && !rawTagId) {
      toast.error('Bitte wählen Sie einen Verhaltenstag oder geben Sie einen Arbeitsauftrag für die Lernwerkstatt an.');
      return;
    }

    const target = timeoutTarget;
    const task = rawTask.trim();
    const tagId = rawTagId || undefined;
    const isRetroactive = !isCooldown && retroactive;
    const retroPayload = isRetroactive
      ? { date: retroDate, period: retroPeriod }
      : undefined;

    const enqueueTimeout = () => {
      offlineOutbox.enqueue({
        kind: isCooldown ? 'cooldown' : 'timeout',
        label: isCooldown
          ? `Cool-Down für ${target.pupilName}`
          : `Time-Out für ${target.pupilName}`,
        pupilName: target.pupilName,
        className: target.className,
        detail: task || (isCooldown ? 'Kurze Auszeit' : undefined),
        classId: target.classId,
        path: '/timeouts',
        payload: {
          pupilId: target.pupilId,
          classId: target.classId,
          kind: isCooldown ? 'cooldown' : 'timeout',
          taskAssignment: isCooldown ? task || undefined : task,
          ...(tagId !== undefined ? { tagId } : {}),
          ...(retroPayload
            ? {
                retroactive: true,
                retroactiveDate: retroPayload.date,
                retroactivePeriod: retroPayload.period,
              }
            : {}),
        },
      });
      setTimeoutTarget(null);
      toast.info(
        isCooldown
          ? `Cool-Down für ${target.pupilName} lokal in Warteschlange gespeichert.`
          : `Time-Out für ${target.pupilName} lokal in Warteschlange gespeichert.`,
      );
    };

    if (isBrowserOffline()) {
      enqueueTimeout();
      return;
    }

    let confirmDuplicateDay = false;
    if (isRetroactive && retroPayload && typeof getPupilDayTimeouts === 'function') {
      try {
        const dayCheck = await getPupilDayTimeouts(target.pupilId, retroPayload.date);
        if (dayCheck.incidents.length > 0) {
          const prompt = formatSameDayIncidentsPrompt(
            target.pupilName,
            retroPayload.date,
            dayCheck.incidents,
          );
          const createAdditional = await confirm({
            title: prompt.title,
            message: prompt.message,
            confirmLabel: 'Nein, weiterer Vorfall — neu eintragen',
            cancelLabel: 'Ja, derselbe Vorfall (kein Doppeleintrag)',
          });
          if (!createAdditional) return;
          confirmDuplicateDay = true;
        }
      } catch {
        // Server enforces the same-day guard in transaction too (409 TIMEOUT_SAME_DAY_EXISTS).
      }
    }

    const executeTimeoutSubmit = async (confirmDuplicate: boolean) => {
      if (isCooldown) {
        return tagId
          ? sendToCooldown(target.pupilId, target.classId, task || undefined, tagId)
          : sendToCooldown(target.pupilId, target.classId, task || undefined);
      }
      if (confirmDuplicate) {
        return sendToTimeout(target.pupilId, target.classId, task, retroPayload, tagId ?? undefined, {
          confirmDuplicateDay: true,
        });
      }
      return tagId
        ? sendToTimeout(target.pupilId, target.classId, task, retroPayload, tagId)
        : sendToTimeout(target.pupilId, target.classId, task, retroPayload);
    };

    setSubmittingTimeout(true);
    const mutation = coordinator.beginLocalMutation(
      isCooldown ? ['TIMEOUT_ISSUED', 'CARD_ISSUED'] : ['TIMEOUT_ISSUED'],
      {
        pupilId: target.pupilId,
        classId: target.classId,
        teacherId: currentUser.teacherId,
      },
    );
    try {
      let res;
      try {
        res = await executeTimeoutSubmit(confirmDuplicateDay);
      } catch (innerErr: any) {
        if (innerErr?.code === 'TIMEOUT_SAME_DAY_EXISTS' && isRetroactive && retroPayload) {
          const existingIncidents = Array.isArray(innerErr?.details?.existingIncidents)
            ? (innerErr.details.existingIncidents as SameDayTimeoutIncident[])
            : [];
          const prompt = formatSameDayIncidentsPrompt(
            target.pupilName,
            retroPayload.date,
            existingIncidents,
          );
          const createAdditional = await confirm({
            title: prompt.title,
            message: prompt.message,
            confirmLabel: 'Nein, weiterer Vorfall — neu eintragen',
            cancelLabel: 'Ja, derselbe Vorfall (kein Doppeleintrag)',
          });
          if (!createAdditional) {
            setTimeoutTarget(null);
            return;
          }
          res = await executeTimeoutSubmit(true);
        } else {
          throw innerErr;
        }
      }
      mutation.recordEntityId(res.incident?.id);
      mutation.recordEntityId(res.cooldownCard?.id);
      await refreshAfterBehaviourAction(target.classId, {
        domain: isCooldown ? 'cooldown' : 'timeout',
      });
      setTimeoutTarget(null);

      const toastMessage = isRetroactive
        ? `${target.pupilName}: Time-Out nachgetragen (${retroDate}, ${retroPeriod}. Stunde).`
        : isCooldown
        ? `${target.pupilName} ist im Cool-Down (Lernwerkstatt), kein Rangverlust.`
        : `${target.pupilName} ist im Time-Out. Keine Rote Karte, kein Rangverlust.`;

      // Undo has to remove every record the action created so mistaken entries
      // do not remain in pupil counters or escalation totals.
      const incidentId = res?.incident?.id;
      toast.success(
        toastMessage,
        incidentId
          ? {
              action: {
                label: 'Rückgängig',
                onClick: async () => {
                  const undoEventTypes = ['TIMEOUT_DELETED'];
                  if (res.redCard?.id || res.cooldownCard?.id) {
                    undoEventTypes.push('CARD_REVOKED');
                  }
                  const undoMutation = coordinator.beginLocalMutation(undoEventTypes, {
                    entityId: incidentId,
                    pupilId: target.pupilId,
                    classId: target.classId,
                    teacherId: currentUser.teacherId,
                  });
                  undoMutation.recordEntityId(res.redCard?.id);
                  undoMutation.recordEntityId(res.cooldownCard?.id);
                  try {
                    await deleteTimeout(incidentId);
                    if (res.redCard?.id) await revokeCard(res.redCard.id);
                    if (res.cooldownCard?.id) await revokeCard(res.cooldownCard.id);
                    await refreshAfterBehaviourAction(target.classId, {
                      domain: isCooldown || res.redCard?.id ? 'cooldown' : 'timeout',
                    });
                    toast.success(
                      isCooldown
                        ? 'Cool-Down aufgehoben.'
                        : 'Time-Out aufgehoben.',
                    );
                  } catch (e: any) {
                    toast.error(
                      e.message || 'Rückgängig fehlgeschlagen. Bitte in der LW-Übersicht prüfen.',
                    );
                  } finally {
                    undoMutation.finish();
                  }
                },
              },
            }
          : undefined,
      );
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueTimeout();
        return;
      }
      toast.error(e.message || (isCooldown ? 'Fehler beim Cool-Down' : 'Fehler beim Erfassen des Time-Outs'));
    } finally {
      mutation.finish();
      setSubmittingTimeout(false);
    }
  };

  /** Dispatch an action from the school-wide panel through the same modals. */
  const handleAllClassesAction = useCallback(
    (pupil: BehaviorOverviewPupil, action: AllClassesAction) => {
      const classInfo = { classId: pupil.classId, className: pupil.className };
      if (action === 'green' || action === 'yellow') {
        setActiveCardModal({
          cardType: action,
          targets: [
            {
              pupilId: pupil.id,
              pupilName: pupil.fullName,
              ...classInfo,
            },
          ],
        });
        return;
      }
      if (action === 'red') {
        // The overview carries only the confirmed overall rank (not the per-subject raster),
        // so derive the overall rank demotion when present and otherwise fall back cleanly.
        const deductions = pupil.rank
          ? [
              {
                label: 'Gesamtrang',
                currentRank: pupil.rank,
                demotedRank: (demoteRank(pupil.rank) === 'Geselle' ? 'Geselle' : 'Lehrling') as
                  | 'Lehrling'
                  | 'Geselle',
              },
            ]
          : [];
        openRedCardModal({
          pupilId: pupil.id,
          pupilName: pupil.fullName,
          deductions,
          pendingNote: null,
          ...classInfo,
        });
        return;
      }
      handleOpenTimeoutModal({ id: pupil.id, fullName: pupil.fullName }, action, classInfo);
    },
    [openRedCardModal, handleOpenTimeoutModal],
  );

  /** Dispatch a bulk green/yellow selection from the school-wide panel through the same modal. */
  const handleAllClassesBulkAction = useCallback(
    (selected: BehaviorOverviewPupil[], cardType: 'green' | 'yellow') => {
      if (selected.length === 0) return;
      setActiveCardModal({
        cardType,
        targets: selected.map((pupil) => ({
          pupilId: pupil.id,
          pupilName: pupil.fullName,
          classId: pupil.classId,
          className: pupil.className,
        })),
      });
    },
    [],
  );

  /** Open a pupil's profile modal directly from the school-wide panel. */
  const handleAllClassesOpenProfile = useCallback((pupilId: number) => {
    setActiveProfilePupilId(pupilId);
  }, []);

  /** Switch from the school-wide panel straight to a single-class ledger. */
  const handleAllClassesSelectClass = useCallback(
    (classId: number) => {
      onSelectClass(classId);
      setViewMode('class');
    },
    [onSelectClass, setViewMode],
  );

  // Open structured resolution modal for an active Time-Out / Cool-Down
  const handleOpenResolveModal = (item: TimeoutItem) => {
    setResolveTarget(item);
    setResolveNote('');
    setResolveError(null);
  };

  // Confirm arrival in Lernwerkstatt (one-tap)
  const handleCheckInTimeout = async (id: string, pupilName: string) => {
    const mutation = coordinator.beginLocalMutation(['TIMEOUT_CHECKED_IN'], {
      entityId: id,
    });
    try {
      await checkInTimeout(id);
      await Promise.all([
        loadTimeoutsData({ rerunIfInFlight: true }),
        Promise.resolve(onRefreshClassData()),
      ]);
      toast.success(`${pupilName} ist in der Lernwerkstatt angekommen.`);
    } catch (e: any) {
      toast.error(e.message || 'Fehler beim Bestätigen der Ankunft');
    } finally {
      mutation.finish();
    }
  };

  // Mark active referral as no-show
  const handleNoShowTimeout = async (id: string, pupilName: string) => {
    const ok = await confirm({
      title: `${pupilName} als nicht erschienen markieren?`,
      message:
        'Der Eintrag wird mit dem Status „Nicht erschienen“ abgeschlossen und die sendende Lehrkraft wird benachrichtigt.',
      confirmLabel: 'Nicht erschienen',
      tone: 'danger',
    });
    if (!ok) return;

    const mutation = coordinator.beginLocalMutation(['TIMEOUT_NO_SHOW'], {
      entityId: id,
    });
    try {
      await noShowTimeout(id);
      await Promise.all([
        loadTimeoutsData({ rerunIfInFlight: true }),
        Promise.resolve(onRefreshClassData()),
      ]);
      toast.info(`${pupilName} wurde als nicht erschienen markiert.`);
    } catch (e: any) {
      toast.error(e.message || 'Fehler beim Markieren als nicht erschienen');
    } finally {
      mutation.finish();
    }
  };

  // Submit resolution modal with optional custom feedback note
  const handleConfirmResolve = async () => {
    if (!resolveTarget || submittingResolve) return;
    const target = resolveTarget;
    const isCooldown = target.kind === 'cooldown';
    const trimmedNote = resolveNote.trim();
    const noteToSend = trimmedNote || (isCooldown ? 'Cool-Down beendet' : undefined);

    const enqueueResolve = () => {
      offlineOutbox.enqueue({
        kind: 'timeout_resolve',
        label: isCooldown
          ? `Cool-Down für ${target.pupil_name} beenden`
          : `Time-Out für ${target.pupil_name} beenden`,
        pupilName: target.pupil_name,
        className: currentClass?.name,
        detail:
          noteToSend ??
          (isCooldown ? 'Cool-Down beendet' : 'Arbeitsauftrag in Lernwerkstatt erledigt'),
        classId: target.class_id ?? currentClass?.id,
        path: `/timeouts/${target.id}/resolve`,
        payload: { timeoutId: target.id, resolutionNote: noteToSend },
      });
      setResolveTarget(null);
      setResolveNote('');
      toast.info(`Rückkehr für ${target.pupil_name} lokal in Warteschlange gespeichert.`);
    };

    if (isBrowserOffline()) {
      enqueueResolve();
      return;
    }

    setSubmittingResolve(true);
    setResolveError(null);
    const mutation = coordinator.beginLocalMutation(['TIMEOUT_RESOLVED'], {
      entityId: target.id,
    });
    try {
      await resolveTimeout(target.id, noteToSend);
      await Promise.all([
        loadTimeoutsData({ rerunIfInFlight: true }),
        Promise.resolve(onRefreshClassData()),
      ]);
      setHistoryRefreshKey((k) => k + 1);
      setResolveTarget(null);
      setResolveNote('');
      toast.success(`${target.pupil_name} ist zurück in der Klasse.`);
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueResolve();
        return;
      }
      setResolveError(e?.message || 'Fehler beim Zurückschicken');
    } finally {
      setSubmittingResolve(false);
      mutation.finish();
    }
  };

  /** Only the issuing teacher, school leadership or admin may delete a Time-Out entry. */
  const canDeleteTimeout = (item: Pick<TimeoutItem, 'sent_by_teacher_id'>) =>
    !!currentUser &&
    (item.sent_by_teacher_id === currentUser.teacherId ||
      isSchoolLeadershipUser(currentUser));

  // Delete a mistaken entry (e.g. Time-Out recorded twice): the row is removed, the
  // audit log keeps the snapshot, and counters/stages stop counting it.
  const handleDeleteTimeout = async (id: string, pupilName: string) => {
    const ok = await confirm({
      title: 'Time-Out wirklich löschen?',
      message: `Der Lernwerkstatt-Eintrag für ${pupilName} wird endgültig entfernt und zählt nicht mehr zu Statistik und Mahnstufen. Im Audit-Log bleibt ein Vermerk mit allen Daten.`,
      confirmLabel: 'Löschen',
      tone: 'danger',
    });
    if (!ok) return;

    const enqueueDelete = () => {
      offlineOutbox.enqueue({
        kind: 'timeout_delete',
        label: `Time-Out für ${pupilName} löschen`,
        pupilName,
        className: currentClass?.name,
        classId: currentClass?.id,
        path: `/timeouts/${id}`,
        payload: { timeoutId: id },
      });
      toast.info(`Löschen für ${pupilName} lokal in Warteschlange gespeichert.`);
    };

    if (isBrowserOffline()) {
      enqueueDelete();
      return;
    }

    const mutation = coordinator.beginLocalMutation(['TIMEOUT_DELETED'], {
      entityId: id,
    });
    try {
      await deleteTimeout(id);
      const tasks: Array<Promise<unknown>> = [
        loadTimeoutsData({ rerunIfInFlight: true }),
        Promise.resolve(onRefreshClassData()),
      ];
      if (currentClass) tasks.push(loadClassTimeouts(currentClass.id));
      await Promise.all(tasks);
      setHistoryRefreshKey((k) => k + 1);
      toast.success('Time-Out gelöscht.');
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueDelete();
        return;
      }
      toast.error(e.message || 'Fehler beim Löschen');
    } finally {
      mutation.finish();
    }
  };

  // Revoke card
  const handleRevokeCard = async (card: BehaviorCardItem) => {
    const isRed = card.card_type === 'red';
    const ok = await confirm({
      title: 'Karte zurückziehen?',
      message: isRed
        ? 'Eine Rote Karte kostet sofort einen Rang. Wird sie zurückgezogen, ist der Rangverlust sofort aufgehoben.'
        : 'Die Karte wird aus der Historie entfernt.',
      confirmLabel: 'Zurückziehen',
      tone: isRed ? 'danger' : 'default',
    });
    if (!ok) return;

    const enqueueRevoke = () => {
      offlineOutbox.enqueue({
        kind: 'card_revoke',
        label: isRed ? 'Rote Karte zurückziehen' : 'Karte zurückziehen',
        className: currentClass?.name,
        detail: card.note ?? undefined,
        classId: card.class_id,
        path: `/cards/${card.id}/revoke`,
        payload: { cardId: card.id },
      });
      toast.info('Zurückziehen der Karte lokal in Warteschlange gespeichert.');
    };

    if (isBrowserOffline()) {
      enqueueRevoke();
      return;
    }

    const mutation = coordinator.beginLocalMutation(['CARD_REVOKED'], {
      entityId: card.id,
      pupilId: card.pupil_id,
      classId: card.class_id,
    });
    try {
      await revokeCard(card.id);
      await refreshAfterBehaviourAction(
        card.class_id,
        card.card_type === 'cooldown'
          ? { domain: 'cooldown' }
          : { domain: 'card', cardType: card.card_type },
      );
      toast.success('Karte zurückgezogen.');
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueRevoke();
        return;
      }
      toast.error(e.message || 'Fehler beim Zurückziehen');
    } finally {
      mutation.finish();
    }
  };

  // Save quick note as a card record with green or standard note
  const submitInlineNote = async (
    pupilId: number,
    classId: number,
    noteText: string,
  ): Promise<boolean> => {
    const pupilName = pupils.find((p) => p.id === pupilId)?.fullName;
    const enqueueInlineNote = () => {
      offlineOutbox.enqueue({
        kind: 'note',
        label: pupilName ? `Notiz für ${pupilName}` : 'Notiz speichern',
        pupilName,
        className: currentClass?.name,
        detail: noteText,
        classId,
        path: '/cards',
        payload: {
          pupilId,
          classId,
          cardType: 'green',
          note: noteText,
        },
      });
      toast.info('Notiz lokal in Warteschlange gespeichert.');
    };

    if (isBrowserOffline()) {
      enqueueInlineNote();
      return true;
    }

    setSavingInlineNote(pupilId);
    const mutation = coordinator.beginLocalMutation(['CARD_ISSUED'], {
      pupilId,
      classId,
      teacherId: currentUser.teacherId,
    });
    try {
      const res = await issueCard(pupilId, classId, 'green', noteText);
      mutation.recordEntityId(res.card?.id);
      await refreshAfterBehaviourAction(classId, { domain: 'card', cardType: 'green' });
      const cardId = res?.card?.id;
      toast.success(
        'Notiz gespeichert.',
        cardId
          ? {
              action: {
                label: 'Rückgängig',
                onClick: async () => {
                  const undoMutation = coordinator.beginLocalMutation(['CARD_REVOKED'], {
                    entityId: cardId,
                    pupilId,
                    classId,
                    teacherId: currentUser.teacherId,
                  });
                  try {
                    await revokeCard(cardId);
                    await refreshAfterBehaviourAction(classId, {
                      domain: 'card',
                      cardType: 'green',
                    });
                    toast.success('Notiz zurückgezogen.');
                  } catch (e: any) {
                    toast.error(e.message || 'Rückgängig fehlgeschlagen.');
                  } finally {
                    undoMutation.finish();
                  }
                },
              },
            }
          : undefined,
      );
      return true;
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueInlineNote();
        return true;
      }
      const msg = e?.message || 'Fehler beim Speichern der Notiz';
      if (isRecoverableMutationError(e)) {
        toast.error(msg, {
          action: {
            label: 'Erneut versuchen',
            icon: 'retry',
            onClick: () => {
              void submitInlineNote(pupilId, classId, noteText);
            },
          },
        });
      } else {
        toast.error(msg);
      }
      return false;
    } finally {
      mutation.finish();
      setSavingInlineNote(null);
    }
  };

  const handleSaveInlineNote = async (pupilId: number, rawNoteText: string): Promise<boolean> => {
    const noteText = rawNoteText.trim();
    if (!noteText || !currentClass) return false;
    return submitInlineNote(pupilId, currentClass.id, noteText);
  };
  // The tile shows the pupil-level vote rank. This subject is only the fallback
  // for pupils without submitted votes, and the evidence panel below still shows
  // every subject's rubric result.
  const currentLesson = timetableData?.currentLesson ?? null;
  const currentLessonClassName =
    currentLesson?.className || currentLesson?.class_name || null;
  const currentLessonMatchesClass =
    !!currentLesson &&
    !!currentClass &&
    (currentLessonClassName === currentClass.name ||
      currentLesson.classId === currentClass.id) &&
    (currentClass.mySubjects ?? []).some(
      (s) => s.code === (currentLesson.subjectCode || currentLesson.subject_code),
    );

  const lessonSubjectCode =
    (currentLessonMatchesClass
      ? currentLesson?.subjectCode || currentLesson?.subject_code
      : null) || currentClass?.mySubjects?.[0]?.code;

  useEffect(() => {
    setGroupFilterMode('my_group');
  }, [currentClass?.id, lessonSubjectCode]);

  const teachingGroupScope = useMemo(
    () =>
      resolveTeachingGroupScope(
        pupils,
        lessonSubjectCode,
        currentUser.teacherId,
        groupFilterMode,
      ),
    [pupils, lessonSubjectCode, currentUser.teacherId, groupFilterMode],
  );
  const {
    canFilter: canFilterByGroup,
    isGroupFilterActive,
    myGroupCount,
    totalCount: totalPupilCount,
    scopedPupils,
  } = teachingGroupScope;

  const handleChangeGroupFilterMode = (mode: TeachingGroupFilterMode) => {
    if (mode === groupFilterMode) return;
    setGroupFilterMode(mode);
    setSelectedPupilIds(new Set());
    setWholeClassSelectionActive(false);
  };

  const cardsByPupil = useMemo(() => {
    const map = new Map<number, BehaviorCardItem[]>();
    if (!Array.isArray(cards)) return map;
    for (const card of cards) {
      const list = map.get(card.pupil_id);
      if (list) list.push(card);
      else map.set(card.pupil_id, [card]);
    }
    return map;
  }, [cards]);

  const timeoutsByPupil = useMemo(() => {
    const map = new Map<number, TimeoutItem[]>();
    if (!Array.isArray(classTimeouts)) return map;
    for (const ti of classTimeouts) {
      const list = map.get(ti.pupil_id);
      if (list) list.push(ti);
      else map.set(ti.pupil_id, [ti]);
    }
    return map;
  }, [classTimeouts]);

  const activeTimeoutByPupil = useMemo(() => {
    const map = new Map<number, TimeoutItem>();
    if (!Array.isArray(activeTimeouts)) return map;
    for (const ti of activeTimeouts) {
      if (!map.has(ti.pupil_id)) {
        map.set(ti.pupil_id, ti);
      }
    }
    return map;
  }, [activeTimeouts]);

  const pupilDerivedById = useMemo(() => {
    const map = new Map<
      number,
      {
        pupilCards: BehaviorCardItem[];
        greenCount: number;
        yellowCount: number;
        redCount: number;
        timeoutCount: number;
        cooldownCount: number;
        nonCooldownTimeouts: TimeoutItem[];
        hasActiveLw: boolean;
        activeTimeoutIncident: TimeoutItem | undefined;
        isYellowAlert: boolean;
        demotionSteps: number;
        subjectResults: ReturnType<typeof getPupilSubjectResults>;
        displayedRank: AssessmentRank | null;
      }
    >();

    for (const p of pupils) {
      const pupilCards = cardsByPupil.get(p.id) ?? [];
      let greenCount = 0;
      let yellowCount = 0;
      let redCount = 0;
      let cooldownCardCount = 0;
      for (const card of pupilCards) {
        if (card.card_type === 'green') greenCount += 1;
        else if (card.card_type === 'yellow') yellowCount += 1;
        else if (card.card_type === 'red') redCount += 1;
        else if (card.card_type === 'cooldown') cooldownCardCount += 1;
      }

      const pupilTimeouts = timeoutsByPupil.get(p.id) ?? [];
      let timeoutCount = 0;
      let cooldownTimeoutCount = 0;
      const nonCooldownTimeouts: TimeoutItem[] = [];
      for (const ti of pupilTimeouts) {
        if (ti.kind === 'cooldown') {
          cooldownTimeoutCount += 1;
        } else {
          nonCooldownTimeouts.push(ti);
          if (ti.kind === 'timeout' || !ti.kind) {
            timeoutCount += 1;
          }
        }
      }
      const cooldownCount = cooldownCardCount > 0 ? cooldownCardCount : cooldownTimeoutCount;

      const activeTimeoutIncident = activeTimeoutByPupil.get(p.id);
      const hasActiveLw = activeTimeoutByPupil.has(p.id);
      const isYellowAlert = yellowCount >= 2;

      const { demotionSteps, subjectResults } = getPupilRank(p, pupilCards);
      const displayedRank = getDisplayedRank(p, subjectResults, demotionSteps);

      map.set(p.id, {
        pupilCards,
        greenCount,
        yellowCount,
        redCount,
        timeoutCount,
        cooldownCount,
        nonCooldownTimeouts,
        hasActiveLw,
        activeTimeoutIncident,
        isYellowAlert,
        demotionSteps,
        subjectResults,
        displayedRank,
      });
    }

    return map;
  }, [
    pupils,
    cardsByPupil,
    timeoutsByPupil,
    activeTimeoutByPupil,
    rubricItemKeys,
    currentClass?.mySubjects,
    lessonSubjectCode,
  ]);

  // Class-level counters for filter chips & bottom floating summary capsule.
  const classSummary = useMemo(() => {
    let green = 0;
    let yellow = 0;
    let incidents = 0;
    let flaggedCount = 0;
    let activeLwCount = 0;

    for (const p of scopedPupils) {
      const derived = pupilDerivedById.get(p.id);
      if (!derived) continue;

      green += derived.greenCount;
      yellow += derived.yellowCount;
      incidents += derived.redCount + derived.timeoutCount;
      if (derived.hasActiveLw) activeLwCount += 1;
      if (derived.yellowCount > 0 || derived.redCount > 0 || derived.hasActiveLw) {
        flaggedCount += 1;
      }
    }

    return { green, yellow, incidents, flaggedCount, activeLwCount };
  }, [scopedPupils, pupilDerivedById]);

  // Per-rank counts for the filter segments in the action bar.
  const rankCounts = useMemo(() => {
    const counts: Record<string, number> = { Meister: 0, Geselle: 0, Lehrling: 0, Ausstehend: 0 };
    for (const p of scopedPupils) {
      const rank = pupilDerivedById.get(p.id)?.displayedRank ?? 'Ausstehend';
      counts[rank] = (counts[rank] ?? 0) + 1;
    }
    return counts;
  }, [scopedPupils, pupilDerivedById]);

  // Filter segments: quick filters + per-rank filters with live counts.
  const filterSegments = useMemo(
    () =>
      [
        {
          key: 'all',
          label: 'Alle',
          count: scopedPupils.length,
          active: quickFilter === 'all' && filterRank === 'all',
          onClick: () => {
            setQuickFilter('all');
            setFilterRank('all');
          },
        },
        {
          key: 'flagged',
          label: 'Auffällig',
          count: classSummary.flaggedCount,
          dotClass: 'bg-accent-dim',
          active: quickFilter === 'flagged',
          onClick: () => {
            setQuickFilter('flagged');
            setFilterRank('all');
          },
        },
        {
          key: 'lw',
          label: 'Lernwerkstatt',
          count: classSummary.activeLwCount,
          dotClass: 'bg-critical',
          active: quickFilter === 'lw',
          onClick: () => {
            setQuickFilter('lw');
            setFilterRank('all');
          },
        },
        {
          key: 'Meister',
          label: 'Meister',
          count: rankCounts.Meister ?? 0,
          dotClass: 'bg-accent',
          active: quickFilter === 'all' && filterRank === 'Meister',
          onClick: () => {
            setQuickFilter('all');
            setFilterRank('Meister');
          },
        },
        {
          key: 'Geselle',
          label: 'Geselle',
          count: rankCounts.Geselle ?? 0,
          dotClass: 'bg-blue-500',
          active: quickFilter === 'all' && filterRank === 'Geselle',
          onClick: () => {
            setQuickFilter('all');
            setFilterRank('Geselle');
          },
        },
        {
          key: 'Lehrling',
          label: 'Lehrling',
          count: rankCounts.Lehrling ?? 0,
          dotClass: 'bg-rose-500',
          active: quickFilter === 'all' && filterRank === 'Lehrling',
          onClick: () => {
            setQuickFilter('all');
            setFilterRank('Lehrling');
          },
        },
      ] as Array<{
        key: string;
        label: string;
        count: number;
        dotClass?: string;
        active: boolean;
        onClick: () => void;
      }>,
    [scopedPupils.length, classSummary, rankCounts, quickFilter, filterRank],
  );

  const absentPupilCount = useMemo(
    () => scopedPupils.filter((p) => activeAbsenceByPupilId.has(p.id)).length,
    [scopedPupils, activeAbsenceByPupilId],
  );

  // Filtered and sorted pupils list (before the optional "hide absent" toggle).
  // Sorting is intentionally client-side: the whole class roster and its
  // card/time-out counters are already loaded, so changing the order must not
  // refetch or mutate anything.
  const baseFilteredPupils = useMemo(() => {
    const rankOrder: Record<AssessmentRank | 'Ausstehend', number> = {
      Meister: 3,
      Geselle: 2,
      Lehrling: 1,
      Ausstehend: 0,
    };
    const byName = (a: PupilWithData, b: PupilWithData) =>
      a.fullName.localeCompare(b.fullName, 'de', { sensitivity: 'base' });

    const decorated = scopedPupils
      .map((p) => {
        const derived = pupilDerivedById.get(p.id);
        const displayedRank = derived?.displayedRank ?? null;
        const green = derived?.greenCount ?? 0;
        const yellow = derived?.yellowCount ?? 0;
        const red = derived?.redCount ?? 0;
        const timeouts = derived?.timeoutCount ?? 0;
        const hasActiveLw = derived?.hasActiveLw ?? false;
        return {
          pupil: p,
          displayedRank,
          green,
          yellow,
          red,
          timeouts,
          hasActiveLw,
          incidents: yellow + red + timeouts,
        };
      })
      .filter((entry) => {
        const matchesSearch = matchesPupilSearch(entry.pupil, searchQuery, lessonSubjectCode);
        const matchesRank = filterRank === 'all' || entry.displayedRank === filterRank;
        const matchesQuick =
          quickFilter === 'all'
            ? true
            : quickFilter === 'flagged'
            ? entry.yellow > 0 || entry.red > 0 || entry.hasActiveLw
            : entry.hasActiveLw;
        return matchesSearch && matchesRank && matchesQuick;
      });

    decorated.sort((a, b) => {
      switch (sortMode) {
        case 'rank':
          return (
            rankOrder[b.displayedRank ?? 'Ausstehend'] -
              rankOrder[a.displayedRank ?? 'Ausstehend'] || byName(a.pupil, b.pupil)
          );
        case 'green':
          return b.green - a.green || byName(a.pupil, b.pupil);
        case 'yellow':
          return b.yellow - a.yellow || byName(a.pupil, b.pupil);
        case 'red':
          return b.red - a.red || byName(a.pupil, b.pupil);
        case 'timeout':
          return b.timeouts - a.timeouts || byName(a.pupil, b.pupil);
        case 'incidents':
          return b.incidents - a.incidents || byName(a.pupil, b.pupil);
        case 'name':
        default:
          return byName(a.pupil, b.pupil);
      }
    });

    return decorated.map((entry) => entry.pupil);
  }, [
    scopedPupils,
    pupilDerivedById,
    searchQuery,
    lessonSubjectCode,
    quickFilter,
    filterRank,
    sortMode,
  ]);

  const filteredPupils = useMemo(
    () =>
      hideAbsent
        ? baseFilteredPupils.filter((p) => !activeAbsenceByPupilId.has(p.id))
        : baseFilteredPupils,
    [baseFilteredPupils, hideAbsent, activeAbsenceByPupilId],
  );

  const presentFilteredCount = useMemo(
    () => filteredPupils.filter((p) => !activeAbsenceByPupilId.has(p.id)).length,
    [filteredPupils, activeAbsenceByPupilId],
  );

  const classActiveTimeouts = useMemo(
    () => activeTimeouts.filter((ti) => ti.class_id === currentClass.id),
    [activeTimeouts, currentClass.id],
  );
  const otherClassesActiveTimeoutsCount = Math.max(
    0,
    activeTimeouts.length - classActiveTimeouts.length,
  );

  useEffect(() => {
    setActiveInterventionIndex((prev) =>
      classActiveTimeouts.length === 0 ? 0 : Math.min(prev, classActiveTimeouts.length - 1),
    );
  }, [classActiveTimeouts.length]);

  const safeInterventionIndex =
    classActiveTimeouts.length > 0
      ? Math.min(activeInterventionIndex, classActiveTimeouts.length - 1)
      : 0;
  const currentClassIntervention = classActiveTimeouts[safeInterventionIndex] ?? null;

  const isInitialCardsLoading = loadingCards && loadedClassId !== currentClass?.id;

  /** Keyboard shortcuts act on the expanded visible pupil row, else the first visible filtered row. */
  const targetPupil = useMemo(() => {
    if (expandedPupilId != null) {
      const visibleExpanded = filteredPupils.find((p) => p.id === expandedPupilId);
      if (visibleExpanded) return visibleExpanded;
    }
    return filteredPupils[0] ?? null;
  }, [expandedPupilId, filteredPupils]);

  // --- Keyboard shortcuts ----------------------------------------------------
  // Teachers using an iPad with a keyboard can record the common actions without
  // reaching for a 44px target. Keys act on the expanded visible pupil row, or
  // the first visible row in filteredPupils when nothing is expanded.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      // Never hijack typing, native select type-ahead, or keyboard interaction inside dialogs.
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable ||
          (el instanceof Element &&
            Boolean(el.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]'))))
      ) {
        return;
      }
      // A modal is open: the dialog owns the keyboard.
      if (
        activeCardModal ||
        redCardTarget ||
        timeoutTarget ||
        resolveTarget ||
        activeProfilePupilId !== null ||
        hasOpenDialog()
      ) {
        return;
      }
      if (isLwView || isAllClassesView) return;

      // Cmd/Ctrl+K focuses the pupil search (like the desktop apps teachers know).
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      // Do not hijack browser/app shortcuts such as Ctrl+R, Cmd+R or Alt+Left.
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (multiSelectMode) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setSelectedPupilIds(new Set());
          setMultiSelectMode(false);
          setWholeClassSelectionActive(false);
        }
        return;
      }

      if (!shortcutsEnabled) return;

      const pupil = targetPupil;
      if (!pupil) return;

      switch (e.key) {
        case '1':
        case 'g':
        case 'G':
          e.preventDefault();
          setExpandedPupilId(pupil.id);
          setActiveCardModal({
            cardType: 'green',
            targets: [
              {
                pupilId: pupil.id,
                pupilName: pupil.fullName,
                classId: currentClass.id,
                className: currentClass.name,
              },
            ],
          });
          break;
        case '2':
        case 'y':
        case 'Y':
          e.preventDefault();
          setExpandedPupilId(pupil.id);
          setActiveCardModal({
            cardType: 'yellow',
            targets: [
              {
                pupilId: pupil.id,
                pupilName: pupil.fullName,
                classId: currentClass.id,
                className: currentClass.name,
              },
            ],
          });
          break;
        case '3':
        case 'r':
        case 'R':
          e.preventDefault();
          setExpandedPupilId(pupil.id);
          handleOpenRedCardModal(pupil);
          break;
        case '4':
        case 't':
        case 'T':
          e.preventDefault();
          setExpandedPupilId(pupil.id);
          handleOpenTimeoutModal(pupil, 'timeout');
          break;
        case '5':
        case 'c':
        case 'C':
          e.preventDefault();
          setExpandedPupilId(pupil.id);
          handleOpenTimeoutModal(pupil, 'cooldown');
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    targetPupil,
    shortcutsEnabled,
    activeCardModal,
    redCardTarget,
    timeoutTarget,
    resolveTarget,
    activeProfilePupilId,
    isLwView,
    isAllClassesView,
    multiSelectMode,
    currentClass.id,
    currentClass.name,
  ]);

  // Multi-select helpers for the class view
  const selectedClassPupils = useMemo(
    () => pupils.filter((p) => selectedPupilIds.has(p.id)),
    [pupils, selectedPupilIds],
  );
  const shouldRenderBulkBar = hasMountedBulkBar || selectedClassPupils.length > 0;
  useEffect(() => {
    if (selectedClassPupils.length > 0) {
      setHasMountedBulkBar(true);
    }
  }, [selectedClassPupils.length]);

  const selectedAbsentCount = useMemo(
    () => selectedClassPupils.filter((p) => activeAbsenceByPupilId.has(p.id)).length,
    [selectedClassPupils, activeAbsenceByPupilId],
  );

  const skippedAbsentPupils = useMemo(
    () =>
      wholeClassSelectionActive
        ? baseFilteredPupils.filter(
            (p) => activeAbsenceByPupilId.has(p.id) && !selectedPupilIds.has(p.id),
          )
        : [],
    [wholeClassSelectionActive, baseFilteredPupils, activeAbsenceByPupilId, selectedPupilIds],
  );

  const toggleMultiSelectMode = () => {
    setMultiSelectMode((prev) => {
      if (prev) {
        setSelectedPupilIds(new Set());
        setWholeClassSelectionActive(false);
      }
      return !prev;
    });
  };

  const togglePupilSelection = (pupilId: number) => {
    setSelectedPupilIds((prev) => {
      const next = new Set(prev);
      if (next.has(pupilId)) {
        next.delete(pupilId);
      } else if (next.size < MAX_BULK_SELECTION) {
        next.add(pupilId);
      } else {
        toast.info(`Maximal ${MAX_BULK_SELECTION} Schüler*innen pro Sammelvergabe möglich.`);
      }
      return next;
    });
  };

  const handleSelectWholeClass = () => {
    if (filteredPupils.length === 0) return;
    const presentCandidates = filteredPupils.filter((p) => !activeAbsenceByPupilId.has(p.id));
    setMultiSelectMode(true);
    if (presentCandidates.length === 0) {
      setSelectedPupilIds(new Set());
      setWholeClassSelectionActive(false);
      toast.info('Alle angezeigten Schüler*innen sind aktuell abwesend.');
      return;
    }
    const capped = presentCandidates.slice(0, MAX_BULK_SELECTION);
    setSelectedPupilIds(new Set(capped.map((p) => p.id)));
    setWholeClassSelectionActive(true);
    if (presentCandidates.length > MAX_BULK_SELECTION) {
      toast.info(`Die ersten ${MAX_BULK_SELECTION} Schüler*innen wurden ausgewählt (Sammel-Limit).`);
    }
  };

  const handleIncludeAbsentInBulkSelection = () => {
    if (skippedAbsentPupils.length === 0) return;
    let reachedLimit = false;
    setSelectedPupilIds((prev) => {
      const next = new Set(prev);
      for (const absentPupil of skippedAbsentPupils) {
        if (next.size >= MAX_BULK_SELECTION) {
          reachedLimit = true;
          break;
        }
        next.add(absentPupil.id);
      }
      return next;
    });
    if (hideAbsent) {
      setHideAbsent(false);
    }
    if (reachedLimit) {
      toast.info(`Maximal ${MAX_BULK_SELECTION} Schüler*innen pro Sammelvergabe möglich.`);
    }
  };

  const openBulkClassCardModal = (cardType: 'green' | 'yellow') => {
    if (selectedClassPupils.length === 0) return;
    setActiveCardModal({
      cardType,
      targets: selectedClassPupils.map((pupil) => ({
        pupilId: pupil.id,
        pupilName: pupil.fullName,
        classId: currentClass.id,
        className: currentClass.name,
      })),
    });
  };

  return (
    <div
      className={`max-w-5xl mx-auto space-y-2.5 ${
        !isLwView && !isAllClassesView && selectedClassPupils.length > 0 ? 'pb-36 md:pb-24' : ''
      }`}
    >
      {/* Slim header for the LW / Alle-Klassen views */}
      {(isLwView || isAllClassesView) && (
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-accent-dim/20 text-accent text-2xs font-semibold">
            <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isLwView
                ? `Lernwerkstatt · ${activeTimeouts.length} aktiv`
                : `Alle Klassen · ${allClassesData?.pupils.length ?? 0} Lernende`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setViewMode('class')}
            className="pressable focus-ring px-2.5 py-1 rounded-full bg-surface-2 hover:bg-surface-bright border border-hairline text-on-surface text-2xs font-semibold transition"
          >
            Zurück zu {currentClass.name}
          </button>
        </div>
      )}

      {/* Class view: Vital-Pulse strip + unified action bar */}
      {!isLwView && !isAllClassesView && (
        <>
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-2.5">
            {/* Class meta & live counters */}
            <div className="xl:col-span-8 surface-2 rounded-2xl p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-sm relative overflow-hidden">
              <div
                className="absolute -right-16 -top-16 w-56 h-56 bg-accent/5 rounded-full blur-3xl pointer-events-none"
                aria-hidden="true"
              />
              <div className="flex items-center gap-3 relative min-w-0">
                <div className="w-11 h-11 rounded-xl bg-surface-3 border border-hairline flex items-center justify-center shrink-0 text-accent">
                  <GraduationCap className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-lg font-bold text-on-surface tracking-tight">
                      Klasse {currentClass.name}
                    </h1>
                    {currentLessonMatchesClass ? (
                      <span className="px-2 py-0.5 rounded-full bg-positive/15 text-positive text-2xs font-bold">
                        In Unterricht{lessonSubjectCode ? ` · ${lessonSubjectCode}` : ''}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-surface-3 text-on-surface-variant text-2xs font-bold">
                        Keine aktuelle Stunde
                      </span>
                    )}
                  </div>
                  <p className="text-2xs text-on-surface-variant mt-0.5 truncate">
                    {isGroupFilterActive
                      ? `${scopedPupils.length} von ${totalPupilCount} Lernenden`
                      : `${pupils.length} Lernende`}
                    {currentClass.headTeacher1 ? ` · KV: ${currentClass.headTeacher1}` : ''}
                    {timetableData?.currentLesson
                      ? ` · ${timetableData.period}. Std ${
                          timetableData.currentLesson.className || timetableData.currentLesson.class_name || ''
                        }`
                      : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center flex-wrap gap-1.5 relative">
                {[
                  { dot: 'bg-positive', value: classSummary.green, label: 'Positiv', valueClass: 'text-positive' },
                  { dot: 'bg-accent-dim', value: classSummary.yellow, label: 'Gelb', valueClass: 'text-accent' },
                  { dot: 'bg-critical', value: classSummary.incidents, label: 'Vorfälle', valueClass: 'text-critical-soft' },
                  { dot: 'bg-critical', value: classSummary.activeLwCount, label: 'Lernwerkstatt', valueClass: 'text-critical-soft' },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-1 border border-hairline/60"
                  >
                    <span className={`w-2 h-2 rounded-full ${s.dot}`} aria-hidden="true" />
                    {isInitialCardsLoading ? (
                      <span
                        aria-hidden="true"
                        data-testid="card-counter-shimmer"
                        className="inline-block w-5 h-4 rounded skeleton"
                      />
                    ) : (
                      <span className={`tabular font-bold text-sm ${s.valueClass}`}>{s.value}</span>
                    )}
                    <span className="text-2xs text-on-surface-variant">{s.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Active intervention (Lernwerkstatt / Cool-Down) — scoped to currentClass */}
            <div className="xl:col-span-4 surface-2 rounded-2xl p-3.5 flex flex-col justify-between gap-2.5 shadow-sm">
              {currentClassIntervention ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-2xs font-bold shrink-0 ${
                          currentClassIntervention.kind === 'cooldown'
                            ? 'bg-info/15 text-info border border-info/30'
                            : 'bg-critical/20 text-critical-soft border border-critical/30'
                        }`}
                      >
                        {currentClassIntervention.kind === 'cooldown' ? 'CD aktiv' : 'LW aktiv'}
                      </span>
                      {classActiveTimeouts.length >= 2 && (
                        <span className="text-2xs font-semibold text-on-surface-variant tabular truncate">
                          {safeInterventionIndex + 1} / {classActiveTimeouts.length} in {currentClass.name}
                        </span>
                      )}
                    </div>
                    {classActiveTimeouts.length >= 2 && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setActiveInterventionIndex(
                              (prev) => (prev - 1 + classActiveTimeouts.length) % classActiveTimeouts.length,
                            )
                          }
                          aria-label="Vorherige Intervention"
                          className="pressable focus-ring w-7 h-7 rounded-lg bg-surface-1 hover:bg-surface-3 border border-hairline text-on-surface-variant hover:text-on-surface flex items-center justify-center transition"
                        >
                          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setActiveInterventionIndex((prev) => (prev + 1) % classActiveTimeouts.length)
                          }
                          aria-label="Nächste Intervention"
                          className="pressable focus-ring w-7 h-7 rounded-lg bg-surface-1 hover:bg-surface-3 border border-hairline text-on-surface-variant hover:text-on-surface flex items-center justify-center transition"
                        >
                          <ChevronRight className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-critical/15 border border-critical/30 flex items-center justify-center shrink-0 text-critical">
                      <DoorOpen className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-on-surface truncate text-sm">
                        {currentClassIntervention.pupil_name}
                      </p>
                      <p className="text-2xs text-on-surface-variant truncate tabular">
                        seit <ElapsedMinutes sentAt={currentClassIntervention.sent_at} /> · {currentClassIntervention.task_assignment}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenResolveModal(currentClassIntervention)}
                      className="pressable focus-ring flex-1 px-2.5 py-1.5 rounded-lg smile-card-green text-2xs font-bold transition-colors text-center"
                    >
                      Rückkehr
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('lw')}
                      className="pressable focus-ring px-2.5 py-1.5 rounded-lg bg-surface-3 hover:bg-surface-bright border border-hairline text-on-surface text-2xs font-semibold transition"
                    >
                      Details
                    </button>
                    {canDeleteTimeout(currentClassIntervention) && (
                      <button
                        type="button"
                        onClick={() =>
                          handleDeleteTimeout(
                            currentClassIntervention.id,
                            currentClassIntervention.pupil_name,
                          )
                        }
                        className="icon-button pressable focus-ring text-critical-soft"
                        title="Time-Out löschen (z. B. versehentlich doppelt erfasst)"
                        aria-label={`Time-Out von ${currentClassIntervention.pupil_name} löschen`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-3 my-auto">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-positive/10 border border-positive/25 flex items-center justify-center shrink-0 text-positive">
                      <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-2xs text-on-surface-variant">
                        Keine aktiven Interventionen in {currentClass.name} — alle Lernenden sind in der Klasse.
                      </p>
                      {otherClassesActiveTimeoutsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setViewMode('lw')}
                          className="pressable focus-ring mt-1 inline-flex items-center gap-1 text-2xs font-bold text-accent hover:underline"
                        >
                          <span>
                            Lernwerkstatt öffnen ({otherClassesActiveTimeoutsCount} in anderen Klassen)
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Inline error recovery banner */}
          {(cardsError || timeoutsError) && (
            <div
              role="alert"
              className="w-full rounded-2xl bg-critical/10 border border-critical/35 px-4 py-2.5 flex items-center justify-between gap-3 shadow-sm"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <TriangleAlert className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />
                <p className="text-sm text-critical-soft font-medium">
                  {cardsError && timeoutsError
                    ? 'Aktuelle Verhaltenskarten und Lernwerkstatt-Daten konnten nicht geladen werden. Angezeigte Daten sind möglicherweise veraltet.'
                    : cardsError ?? timeoutsError}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRetryFailedLoads()}
                disabled={loadingCards || loadingTimeouts}
                className="pressable focus-ring shrink-0 px-3 py-1.5 rounded-lg bg-critical/15 hover:bg-critical/25 border border-critical/40 text-critical-soft text-2xs font-bold transition disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingCards || loadingTimeouts ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Neu laden</span>
              </button>
            </div>
          )}

          {/* Unified action bar: search + filter segments | sort + shortcuts + multi-select + LW + scope */}
          <section className="surface-1 rounded-2xl p-2.5 flex flex-col lg:flex-row lg:flex-wrap lg:items-center justify-between gap-2.5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <SearchInput
                ref={searchInputRef}
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Lernende suchen..."
                aria-label="Lernende suchen"
                clearLabel="Suche leeren"
                className="relative w-full sm:max-w-[280px] shrink-0"
                iconClassName="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                inputClassName="field w-full h-11 min-h-[44px] pl-9 pr-12 rounded-xl text-sm focus:border-accent transition selectable"
                clearButtonClassName="focus-ring absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface"
                clearIconClassName="w-4 h-4"
                trailingHint={
                  <kbd
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-md bg-surface-highest text-on-surface-variant text-2xs font-bold pointer-events-none"
                    aria-hidden="true"
                  >
                    ⌘K
                  </kbd>
                }
              />

              {canFilterByGroup && (
                <SegmentedTabs<TeachingGroupFilterMode>
                  mode="toggle"
                  variant="custom"
                  aria-label="Unterrichtsgruppe filtern"
                  value={groupFilterMode}
                  onChange={handleChangeGroupFilterMode}
                  className="inline-flex items-center gap-1 bg-surface-2 border border-hairline p-1 rounded-xl shrink-0 w-fit max-w-full"
                  itemClassName="pressable min-h-[44px] px-3 py-1.5 rounded-lg text-2xs font-bold flex items-center gap-1.5 whitespace-nowrap tabular transition"
                  activeItemClassName="bg-(--btn-info-bg) text-(--btn-info-fg) shadow-sm font-bold"
                  inactiveItemClassName="text-on-surface-variant hover:bg-surface-3 hover:text-on-surface"
                  items={[
                    {
                      value: 'my_group',
                      label: 'Meine Gruppe',
                      badge: (
                        <span
                          className={`tabular font-semibold ${
                            groupFilterMode === 'my_group'
                              ? 'text-(--btn-info-fg) opacity-90'
                              : 'text-on-surface-muted'
                          }`}
                        >
                          {myGroupCount}
                        </span>
                      ),
                    },
                    {
                      value: 'all',
                      label: 'Ganze Klasse',
                      badge: (
                        <span
                          className={`tabular font-semibold ${
                            groupFilterMode === 'all'
                              ? 'text-(--btn-info-fg) opacity-90'
                              : 'text-on-surface-muted'
                          }`}
                        >
                          {totalPupilCount}
                        </span>
                      ),
                    },
                  ]}
                />
              )}

              <div
                className="flex items-center gap-1 bg-surface-2 border border-hairline p-1 rounded-xl overflow-x-auto no-scrollbar w-fit max-w-full"
                role="group"
                aria-label="Schüler filtern"
              >
                {filterSegments.map((seg) => (
                  <button
                    key={seg.key}
                    type="button"
                    aria-pressed={seg.active}
                    onClick={seg.onClick}
                    className={`pressable focus-ring min-h-[44px] px-3 py-1.5 rounded-lg text-2xs font-bold flex items-center gap-1.5 whitespace-nowrap transition ${
                      seg.active
                        ? 'bg-surface-highest text-on-surface shadow-sm'
                        : 'text-on-surface-variant hover:bg-surface-3 hover:text-on-surface'
                    }`}
                  >
                    {seg.dotClass && (
                      <span className={`w-1.5 h-1.5 rounded-full ${seg.dotClass}`} aria-hidden="true" />
                    )}
                    <span>{seg.label}</span>
                    <span
                      className={`tabular font-semibold ${
                        seg.active ? 'text-on-surface-variant' : 'text-on-surface-muted'
                      }`}
                    >
                      {seg.count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 shrink-0">
              <div className="relative flex items-center">
                <label htmlFor="pupil-sort" className="sr-only">
                  Sortieren:
                </label>
                <ArrowUpDown
                  className="w-3.5 h-3.5 text-on-surface-variant absolute left-2.5 pointer-events-none"
                  aria-hidden="true"
                />
                <select
                  id="pupil-sort"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as PupilSortMode)}
                  className="field h-11 min-h-[44px] pl-8 pr-2.5 rounded-xl hover:bg-surface-3 text-sm font-medium cursor-pointer transition max-w-[175px]"
                >
                  {PUPIL_SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                aria-label="Tastenkürzel"
                aria-pressed={shortcutsEnabled}
                onClick={toggleShortcuts}
                title={
                  shortcutsEnabled
                    ? 'Einzelne Tastenkürzel (1–5, G/Y/R/T/C) sind aktiv — zum Deaktivieren klicken'
                    : 'Einzelne Tastenkürzel (1–5, G/Y/R/T/C) sind deaktiviert — zum Aktivieren klicken'
                }
                className={`pressable focus-ring h-11 min-h-[44px] px-2.5 rounded-xl border border-hairline text-2xs font-bold flex items-center gap-1.5 whitespace-nowrap transition ${
                  shortcutsEnabled
                    ? 'bg-surface-highest text-on-surface shadow-sm'
                    : 'bg-surface-2 text-on-surface-variant hover:bg-surface-3 hover:text-on-surface'
                }`}
              >
                <Keyboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Kürzel</span>
                <span className="opacity-70 font-semibold" aria-hidden="true">
                  {shortcutsEnabled ? 'An' : 'Aus'}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={multiSelectMode}
                onClick={toggleMultiSelectMode}
                className={`pressable focus-ring h-11 min-h-[44px] px-3 rounded-xl border text-2xs font-bold flex items-center gap-1.5 transition ${
                  multiSelectMode
                    ? 'bg-accent/15 border-accent text-accent'
                    : 'bg-surface-2 hover:bg-surface-3 border-hairline text-on-surface'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Mehrfachauswahl</span>
              </button>

              <button
                type="button"
                disabled={filteredPupils.length === 0}
                onClick={handleSelectWholeClass}
                data-testid="bulk-select-scope-button"
                className={`pressable focus-ring h-11 min-h-[44px] px-3 rounded-xl border text-2xs font-bold flex items-center gap-1.5 whitespace-nowrap tabular transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  isGroupFilterActive
                    ? 'bg-accent/10 hover:bg-accent/20 border-accent text-accent'
                    : 'bg-surface-2 hover:bg-surface-3 border-hairline text-on-surface'
                }`}
              >
                {isGroupFilterActive ? (
                  <>
                    <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Meine Gruppe ({presentFilteredCount})</span>
                  </>
                ) : (
                  'Ganze Klasse'
                )}
              </button>

              {absentPupilCount > 0 && (
                <button
                  type="button"
                  aria-pressed={hideAbsent}
                  data-testid="toggle-hide-absent"
                  onClick={() => setHideAbsent((prev) => !prev)}
                  title={
                    hideAbsent
                      ? 'Abwesende Schüler*innen wieder einblenden'
                      : 'Aktuell abwesende Schüler*innen ausblenden'
                  }
                  className={`pressable focus-ring min-h-[44px] px-3 rounded-xl border text-2xs font-bold flex items-center gap-1.5 whitespace-nowrap tabular transition ${
                    hideAbsent
                      ? 'bg-surface-highest border-hairline-strong text-on-surface shadow-sm'
                      : 'bg-surface-1 hover:bg-surface-2 border-hairline text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <CalendarX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {absentPupilCount} abwesend · {hideAbsent ? 'Anzeigen' : 'Ausblenden'}
                  </span>
                </button>
              )}

              {(absencesStatus === 'disconnected' || absencesStatus === 'unavailable') && (
                <button
                  type="button"
                  data-testid="absences-unavailable-hint"
                  onClick={() => {
                    if (absencesStatus === 'disconnected' && onOpenWebUntisConnect) {
                      onOpenWebUntisConnect();
                    } else {
                      void refreshAbsences();
                    }
                  }}
                  title={
                    absencesStatus === 'disconnected'
                      ? 'Kein WebUntis-Konto verbunden — klicken, um WebUntis zu verknüpfen.'
                      : 'WebUntis-Abwesenheiten sind derzeit nicht erreichbar — klicken zum Aktualisieren.'
                  }
                  className={`pressable focus-ring min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border text-2xs font-medium whitespace-nowrap transition ${
                    absencesStatus === 'disconnected' && onOpenWebUntisConnect
                      ? 'bg-surface-1 hover:bg-accent/10 border-accent/45 text-accent'
                      : 'bg-surface-1 hover:bg-surface-2 border-hairline text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <CalendarX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {absencesStatus === 'disconnected' && onOpenWebUntisConnect
                      ? 'Abwesenheiten · WebUntis verbinden'
                      : 'Abwesenheiten nicht verfügbar'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setViewMode('lw')}
                className="pressable focus-ring h-11 min-h-[44px] px-3 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-on-surface text-2xs font-bold flex items-center gap-1.5 transition"
              >
                <Clock className="w-3.5 h-3.5 text-critical" aria-hidden="true" />
                <span>Lernwerkstatt</span>
                {activeTimeouts.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-critical/20 text-critical-soft text-2xs font-bold tabular">
                    {activeTimeouts.length} aktiv
                  </span>
                )}
              </button>

              {currentUser.schoolWideBehaviour && (
                <div className="flex items-center bg-surface-2 border border-hairline p-0.5 rounded-xl">
                  <button
                    type="button"
                    aria-pressed={!isAllClassesView}
                    onClick={() => setViewMode('class')}
                    className={`pressable focus-ring min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-lg text-2xs font-bold flex items-center justify-center transition ${
                      !isAllClassesView
                        ? 'bg-surface-highest text-on-surface shadow-sm'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {currentClass.name}
                  </button>
                  <button
                    type="button"
                    aria-pressed={isAllClassesView}
                    onClick={() => setViewMode('all')}
                    className={`pressable focus-ring min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-lg text-2xs font-bold flex items-center justify-center transition ${
                      isAllClassesView
                        ? 'bg-info text-surface-lowest shadow-sm'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    Alle Klassen
                  </button>
                </div>
              )}
            </div>
          </section>
        </>
      )}
      {/* ===================================================================== */}
      {/* LERNWERKSTATT (LW) LIVE VIEW FOR SUPERVISORS                          */}
      {/* ===================================================================== */}
      {isLwView ? (
        <div className="space-y-4">
          <Suspense
            fallback={
              <div className="p-8 text-center text-sm text-on-surface-muted">
                Lernwerkstatt wird geladen...
              </div>
            }
          >
            <LernwerkstattPanel
              activeTimeouts={activeTimeouts}
              loadingTimeouts={loadingTimeouts}
              timeoutsError={timeoutsError}
              onOpenIntake={
                !currentUser.viewAs &&
                (isSchoolLeadershipUser(currentUser) ||
                  Boolean(currentUser.schoolWideBehaviour) ||
                  Boolean(
                    timetableData?.isSchoolHours &&
                      (timetableData?.currentLesson?.classId === 999 ||
                        timetableData?.currentLesson?.className === 'LW' ||
                        timetableData?.currentLesson?.subjectCode === 'LW'),
                  ))
                  ? () => setLwIntakeOpen(true)
                  : undefined
              }
              onRefresh={(options) => {
                void loadTimeoutsData(options);
                setHistoryRefreshKey((k) => k + 1);
              }}
              onResolveTimeout={(id) => {
                const item = activeTimeouts.find((t) => t.id === id);
                if (item) handleOpenResolveModal(item);
              }}
              onCheckInTimeout={(id, pupilName) => void handleCheckInTimeout(id, pupilName)}
              onNoShowTimeout={(id, pupilName) => void handleNoShowTimeout(id, pupilName)}
              canDeleteTimeout={canDeleteTimeout}
              onDeleteTimeout={(id, pupilName) => void handleDeleteTimeout(id, pupilName)}
            />
          </Suspense>

          <ChunkErrorBoundary
            variant="panel"
            headingLevel={2}
            resetKeys={[activeViewMode, currentClass?.id]}
          >
            <Suspense
              fallback={
                <div className="p-8 text-center text-sm text-on-surface-muted">
                  Verlauf wird geladen...
                </div>
              }
            >
              <LernwerkstattHistoryPanel
                defaultHistory={timeoutHistory}
                defaultTotal={timeoutHistoryTotal}
                defaultHasMore={timeoutHistoryHasMore}
                classes={classes}
                refreshKey={historyRefreshKey}
                canDeleteTimeout={canDeleteTimeout}
                onDeleteTimeout={handleDeleteTimeout}
              />
            </Suspense>
          </ChunkErrorBoundary>
        </div>
      ) : isAllClassesView ? (
        <ChunkErrorBoundary
          variant="panel"
          headingLevel={2}
          resetKeys={[activeViewMode, currentClass?.id]}
        >
          <Suspense
            fallback={
              <div className="p-8 text-center text-sm text-on-surface-muted">
                Übersicht wird geladen...
              </div>
            }
          >
            <AllClassesBehaviorPanel
              data={allClassesData}
              loading={allClassesLoading}
              error={allClassesError}
              onRefresh={handleRefreshAllClasses}
              onAction={handleAllClassesAction}
              onBulkAction={handleAllClassesBulkAction}
              onOpenProfile={handleAllClassesOpenProfile}
              onSelectClass={handleAllClassesSelectClass}
              selectionResetKey={allClassesSelectionResetKey}
            />
          </Suspense>
        </ChunkErrorBoundary>
      ) : (
        /* ===================================================================== */
        /* LEDGER: pupil rows with subtle rank frame, dimmed zero counters,      */
        /* all five card actions always visible                                    */
        /* ===================================================================== */
        <>
          {/* Column headers (desktop ledger). "Schüler*in & Rang" sorts by rank. */}
          <div className="hidden lg:grid grid-cols-12 px-4 pb-1 text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
            <div className="col-span-5">
              <button
                type="button"
                onClick={() => setSortMode('rank')}
                title="Nach Rang sortieren (Meister → Lehrling, Ausstehend zuletzt)"
                aria-label="Nach Rang sortieren, bester Rang zuerst"
                className={`pressable focus-ring -ml-1 px-1 rounded-md inline-flex items-center gap-1 uppercase tracking-wider text-2xs font-bold transition-colors ${
                  sortMode === 'rank' ? 'text-accent' : 'hover:text-on-surface'
                }`}
              >
                <span>Schüler*in &amp; Rang</span>
                <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
            <div className="col-span-7 text-center">Karten vergeben</div>
          </div>

          <div className="flex flex-col gap-2">
            <LiveRegion>
              {filteredPupils.length === 0 ? (
                <div className="py-10 px-4 text-center surface-1 rounded-2xl text-on-surface-variant text-sm space-y-2">
                  <p>Keine Schüler gefunden für diese Auswahl.</p>
                  <div className="flex items-center justify-center gap-2">
                    {(quickFilter !== 'all' || filterRank !== 'all' || searchQuery || hideAbsent) && (
                      <button
                        type="button"
                        onClick={() => {
                          setQuickFilter('all');
                          setFilterRank('all');
                          setSearchQuery('');
                          setHideAbsent(false);
                          focusSafeTarget(searchInputRef.current);
                        }}
                        className="px-3 py-1.5 rounded-full bg-surface-2 hover:bg-surface-3 border border-hairline text-on-surface text-2xs font-semibold transition"
                      >
                        Filter zurücksetzen
                      </button>
                    )}
                    {quickFilter === 'lw' && (
                      <button
                        type="button"
                        onClick={() => setViewMode('lw')}
                        className="px-3 py-1.5 rounded-full bg-accent text-on-accent text-2xs font-bold transition"
                      >
                        Lernwerkstatt-Raum öffnen ({activeTimeouts.length})
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
            </LiveRegion>
            {filteredPupils.length > 0 && (
              filteredPupils.map((pupil, index) => {
                const isExpanded = expandedPupilId === pupil.id;
                const derived = pupilDerivedById.get(pupil.id);
                const pupilCards = derived?.pupilCards ?? [];
                const greenCount = derived?.greenCount ?? 0;
                const yellowCount = derived?.yellowCount ?? 0;
                const redCount = derived?.redCount ?? 0;
                const timeoutCount = derived?.timeoutCount ?? 0;
                const cooldownCount = derived?.cooldownCount ?? 0;
                const nonCooldownTimeouts = derived?.nonCooldownTimeouts ?? [];
                const isYellowAlert = derived?.isYellowAlert ?? false;
                const activeTimeoutIncident = derived?.activeTimeoutIncident;
                const currentRank = derived?.displayedRank ?? null;
                const rankLabel = currentRank ?? 'Ausstehend';

                // Subtle rank-coloured frame around the whole row (dezent, not full-bleed).
                const rankBorder =
                  currentRank === 'Meister'
                    ? 'border-accent/50'
                    : currentRank === 'Geselle'
                    ? 'border-blue-500/45'
                    : currentRank === 'Lehrling'
                    ? 'border-rose-500/50'
                    : 'border-hairline';
                // Exactly one background class per row: the rank tint (a component
                // class, see index.css) keeps the surface-2 base, and no second bg-*
                // can override it (that CSS-order collision made the frame look off).
                const rankTint =
                  currentRank === 'Meister'
                    ? 'rank-tint-meister'
                    : currentRank === 'Geselle'
                    ? 'rank-tint-geselle'
                    : currentRank === 'Lehrling'
                    ? 'rank-tint-lehrling'
                    : null;
                const rankBadgeClass =
                  currentRank === 'Meister'
                    ? 'bg-accent text-on-accent'
                    : currentRank === 'Geselle'
                    ? 'bg-blue-600 text-white'
                    : currentRank === 'Lehrling'
                    ? 'bg-(--btn-danger-bg) text-(--btn-danger-fg)'
                    : 'bg-surface-3 text-on-surface-variant';
                const RankIcon =
                  currentRank === 'Meister'
                    ? Crown
                    : currentRank === 'Geselle'
                    ? BadgeCheck
                    : currentRank === 'Lehrling'
                    ? TriangleAlert
                    : CircleDashed;
                const rankChipTone =
                  currentRank === 'Meister'
                    ? ('amber' as const)
                    : currentRank === 'Geselle'
                    ? ('sky' as const)
                    : currentRank === 'Lehrling'
                    ? ('rose' as const)
                    : ('neutral' as const);

                const isKeyboardTarget =
                  shortcutsEnabled && !multiSelectMode && targetPupil?.id === pupil.id;
                const isSelected = multiSelectMode && selectedPupilIds.has(pupil.id);
                const pupilGroupLabel = getPupilGroupLabel(pupil, lessonSubjectCode);
                const activeAbsence = activeAbsenceByPupilId.get(pupil.id);
                const isAbsent = Boolean(activeAbsence);
                const absencePillDetails = activeAbsence
                  ? [
                      activeAbsence.timeRangeLabel,
                      activeAbsence.excused ? 'Entschuldigt' : 'Unentschuldigt',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : '';
                const absenceReason = activeAbsence?.reason?.trim() || '';
                const absenceDetailsText = activeAbsence
                  ? [
                      'WebUntis Abwesenheit',
                      activeAbsence.timeRangeLabel,
                      activeAbsence.excused ? 'Entschuldigt' : 'Unentschuldigt',
                      absenceReason,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : '';

                return (
                  <div
                    key={pupil.id}
                    data-tour={index === 0 ? 'pupil-row' : undefined}
                    data-keyboard-target={isKeyboardTarget ? 'true' : undefined}
                    data-absent={isAbsent ? 'true' : undefined}
                    className={`rounded-2xl border transition-all ${
                      isSelected
                        ? 'border-emerald-400/60 border-l-4 border-l-emerald-400 bg-emerald-500/10 shadow-sm'
                        : isAbsent
                        ? `row-absent ${isKeyboardTarget ? 'ring-2 ring-inset ring-accent' : ''} ${
                            isExpanded ? 'shadow-md overflow-hidden' : 'shadow-sm hover:shadow-md'
                          }`
                        : `${rankBorder} ${isKeyboardTarget ? 'ring-2 ring-inset ring-accent' : ''} ${
                            isExpanded
                              ? 'bg-surface-2 shadow-md overflow-hidden'
                              : `${rankTint ?? 'bg-surface-2/80'} shadow-sm hover:shadow-md`
                          }`
                    }`}
                  >
                    {/* Main row */}
                    <div
                      onClick={() =>
                        multiSelectMode
                          ? togglePupilSelection(pupil.id)
                          : setExpandedPupilId(isExpanded ? null : pupil.id)
                      }
                      className="cursor-pointer grid grid-cols-1 lg:grid-cols-12 items-center gap-2 p-3 lg:px-4 lg:py-3 min-h-[60px]"
                    >
                      {/* Identity: optional checkbox + avatar + rank badge + name + status pills */}
                      <div className="lg:col-span-5 flex items-center gap-3 min-w-0">
                        {multiSelectMode && (
                          <Checkbox
                            checked={isSelected}
                            aria-label={`${pupil.fullName} auswählen`}
                            onClick={(e) => {
                              e.stopPropagation();
                              togglePupilSelection(pupil.id);
                            }}
                          />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveProfilePupilId(pupil.id);
                          }}
                          title="Schülerprofil & Verhaltenspyramide öffnen"
                          className="relative shrink-0 rounded-full focus-ring"
                        >
                          <span className="w-11 h-11 rounded-full bg-surface-3 border border-hairline-strong flex items-center justify-center text-sm font-extrabold text-on-surface">
                            {getInitials(pupil.fullName)}
                          </span>
                          <span
                            className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2 border-surface-2 flex items-center justify-center ${rankBadgeClass}`}
                            title={`Rang: ${rankLabel}`}
                          >
                            <RankIcon className="w-3 h-3" aria-hidden="true" />
                          </span>
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveProfilePupilId(pupil.id);
                              }}
                              className="font-extrabold text-on-surface truncate hover:text-accent transition-colors text-sm sm:text-base selectable"
                              data-testid="pupil-name"
                            >
                              {pupil.fullName}
                            </button>
                            <Chip
                              tone={rankChipTone}
                              className="rounded-full font-extrabold uppercase tracking-wide"
                            >
                              {rankLabel}
                            </Chip>
                            {pupilGroupLabel && (
                              <Chip
                                tone="sky"
                                data-testid="pupil-group-badge"
                                className="font-mono"
                              >
                                {pupilGroupLabel}
                              </Chip>
                            )}
                            {activeAbsence &&
                              (absenceReason ? (
                                <InfoPopover
                                  data-testid="pupil-absent-badge"
                                  stopPropagation
                                  label={`Abwesend${absencePillDetails ? ` · ${absencePillDetails}` : ''} – Abwesenheitsgrund anzeigen`}
                                  triggerClassName="inline-flex items-center gap-1 min-h-6 px-2 py-0.5 rounded-full bg-surface-1 border border-hairline text-on-surface-variant text-2xs font-semibold tabular leading-tight hover:border-hairline-strong"
                                  trigger={
                                    <>
                                      <CalendarX className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span>
                                        Abwesend{absencePillDetails ? ` · ${absencePillDetails}` : ''}
                                      </span>
                                    </>
                                  }
                                >
                                  {absenceDetailsText}
                                </InfoPopover>
                              ) : (
                                <Chip
                                  tone="muted"
                                  data-testid="pupil-absent-badge"
                                  icon={<CalendarX className="w-3 h-3 shrink-0" aria-hidden="true" />}
                                  className="rounded-full font-semibold tabular"
                                >
                                  Abwesend{absencePillDetails ? ` · ${absencePillDetails}` : ''}
                                </Chip>
                              ))}
                            {activeTimeoutIncident && (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold tabular leading-tight ${
                                  activeTimeoutIncident.kind === 'cooldown'
                                    ? 'smile-card-cooldown'
                                    : 'smile-card-timeout animate-pulse'
                                }`}
                              >
                                {activeTimeoutIncident.kind === 'cooldown' ? (
                                  <Snowflake className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <Clock className="w-3 h-3" aria-hidden="true" />
                                )}
                                <span>
                                  {activeTimeoutIncident.kind === 'cooldown' ? 'CD' : 'LW'} ·{' '}
                                  <ElapsedMinutes sentAt={activeTimeoutIncident.sent_at} />
                                </span>
                              </span>
                            )}
                            {isYellowAlert && (
                              <span className="inline-flex px-2 py-0.5 rounded-full smile-card-red text-2xs leading-tight font-bold tracking-wide uppercase">
                                2+ Gelbe Karten
                              </span>
                            )}
                          </div>
                          {pupil.finalRank && currentRank && currentRank !== pupil.finalRank && (
                            <p className="text-2xs text-critical-soft font-semibold mt-0.5 truncate">
                              Konferenzbeschluss: {pupil.finalRank} (herabgestuft auf {currentRank} durch
                              Karten)
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Actions — ALL FIVE card types always visible (counts are on the buttons) */}
                      <div
                        data-tour={index === 0 ? 'card-actions' : undefined}
                        onClick={(e) => e.stopPropagation()}
                        className="lg:col-span-7 flex flex-wrap sm:flex-nowrap items-center justify-start lg:justify-center gap-1.5"
                      >
                        {/* No "Rückkehr" button here on purpose: it shifted the whole
                            row. Return from LW happens in the active-intervention bar
                            above or in the LW view. The LW/CD pill on the row shows
                            the status. */}
                        <button
                          type="button"
                          onClick={() => {
                            setActiveCardModal({
                              cardType: 'green',
                              targets: [
                                {
                                  pupilId: pupil.id,
                                  pupilName: pupil.fullName,
                                  classId: currentClass.id,
                                  className: currentClass.name,
                                },
                              ],
                            });
                          }}
                          className={`pressable focus-ring min-h-[48px] sm:min-w-[68px] px-1.5 sm:px-2.5 py-1 rounded-xl ${
                            multiSelectMode ? 'card-action-muted' : 'smile-card-green'
                          } transition-colors flex flex-col items-center justify-center gap-0.5 text-2xs font-bold leading-none shadow-xs`}
                          title={
                            shortcutsEnabled
                              ? `Grüne Karte vergeben (Lob · Tastatur: 1) — bisher ${greenCount}`
                              : `Grüne Karte vergeben (Lob) — bisher ${greenCount}`
                          }
                          aria-label={`Grüne Karte für ${pupil.fullName}`}
                        >
                          <div className="flex items-center gap-1">
                            <Plus className="w-3 h-3 shrink-0" aria-hidden="true" />
                            {isInitialCardsLoading ? (
                              <span
                                aria-hidden="true"
                                className="min-w-[16px] h-4 rounded-full skeleton inline-block"
                              />
                            ) : (
                              <span
                                aria-hidden="true"
                                className={`min-w-[16px] h-4 px-1 rounded-full text-[10px] font-extrabold tabular flex items-center justify-center ${
                                  greenCount > 0
                                    ? 'bg-(--card-count-green-bg) text-(--card-count-green-fg)'
                                    : 'bg-black/20 opacity-75'
                                }`}
                              >
                                {greenCount}
                              </span>
                            )}
                          </div>
                          <span>Grün</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveCardModal({
                              cardType: 'yellow',
                              targets: [
                                {
                                  pupilId: pupil.id,
                                  pupilName: pupil.fullName,
                                  classId: currentClass.id,
                                  className: currentClass.name,
                                },
                              ],
                            });
                          }}
                          className={`pressable focus-ring min-h-[48px] sm:min-w-[68px] px-1.5 sm:px-2.5 py-1 rounded-xl ${
                            multiSelectMode ? 'card-action-muted' : 'smile-card-yellow'
                          } transition-colors flex flex-col items-center justify-center gap-0.5 text-2xs font-bold leading-none shadow-xs`}
                          title={
                            shortcutsEnabled
                              ? `Gelbe Karte vergeben (Mahnung · Tastatur: 2) — bisher ${yellowCount}`
                              : `Gelbe Karte vergeben (Mahnung) — bisher ${yellowCount}`
                          }
                          aria-label={`Gelbe Karte für ${pupil.fullName}`}
                        >
                          <div className="flex items-center gap-1">
                            <Plus className="w-3 h-3 shrink-0" aria-hidden="true" />
                            {isInitialCardsLoading ? (
                              <span
                                aria-hidden="true"
                                className="min-w-[16px] h-4 rounded-full skeleton inline-block"
                              />
                            ) : (
                              <span
                                aria-hidden="true"
                                className={`min-w-[16px] h-4 px-1 rounded-full text-[10px] font-extrabold tabular flex items-center justify-center ${
                                  yellowCount > 0
                                    ? 'bg-(--card-count-amber-bg) text-(--card-count-amber-fg)'
                                    : 'bg-black/20 opacity-75'
                                }`}
                              >
                                {yellowCount}
                              </span>
                            )}
                          </div>
                          <span>Gelb</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenRedCardModal(pupil)}
                          className={`pressable focus-ring min-h-[48px] sm:min-w-[68px] px-1.5 sm:px-2.5 py-1 rounded-xl ${
                            multiSelectMode ? 'card-action-muted' : 'smile-card-red'
                          } transition-colors flex flex-col items-center justify-center gap-0.5 text-2xs font-bold leading-none shadow-xs`}
                          title={
                            shortcutsEnabled
                              ? `Rote Karte vergeben (sofortiger Rangverlust · Tastatur: 3) — bisher ${redCount}`
                              : `Rote Karte vergeben (sofortiger Rangverlust) — bisher ${redCount}`
                          }
                          aria-label={`Rote Karte für ${pupil.fullName}`}
                        >
                          <div className="flex items-center gap-1">
                            <ShieldAlertIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
                            {isInitialCardsLoading ? (
                              <span
                                aria-hidden="true"
                                className="min-w-[16px] h-4 rounded-full skeleton inline-block"
                              />
                            ) : (
                              <span
                                aria-hidden="true"
                                className={`min-w-[16px] h-4 px-1 rounded-full text-[10px] font-extrabold tabular flex items-center justify-center ${
                                  redCount > 0
                                    ? 'bg-(--card-count-rose-bg) text-(--card-count-rose-fg)'
                                    : 'bg-black/20 opacity-75'
                                }`}
                              >
                                {redCount}
                              </span>
                            )}
                          </div>
                          <span>Rot</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenTimeoutModal(pupil, 'timeout')}
                          className={`pressable focus-ring min-h-[48px] sm:min-w-[74px] px-1.5 sm:px-2.5 py-1 rounded-xl ${
                            multiSelectMode ? 'card-action-muted' : 'smile-card-timeout'
                          } transition-colors flex flex-col items-center justify-center gap-0.5 text-2xs font-bold leading-none shadow-xs`}
                          title={
                            shortcutsEnabled
                              ? `Ins Time-Out (Lernwerkstatt) schicken (Tastatur: 4) — bisher ${timeoutCount}`
                              : `Ins Time-Out (Lernwerkstatt) schicken — bisher ${timeoutCount}`
                          }
                          aria-label={`Time-Out für ${pupil.fullName}`}
                        >
                          <div className="flex items-center gap-1">
                            <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                            {isInitialCardsLoading ? (
                              <span
                                aria-hidden="true"
                                className="min-w-[16px] h-4 rounded-full skeleton inline-block"
                              />
                            ) : (
                              <span
                                aria-hidden="true"
                                className={`min-w-[16px] h-4 px-1 rounded-full text-[10px] font-extrabold tabular flex items-center justify-center ${
                                  timeoutCount > 0
                                    ? 'bg-(--card-count-orange-bg) text-(--card-count-orange-fg)'
                                    : 'bg-black/20 opacity-75'
                                }`}
                              >
                                {timeoutCount}
                              </span>
                            )}
                          </div>
                          <span>Time-Out</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenTimeoutModal(pupil, 'cooldown')}
                          className={`pressable focus-ring min-h-[48px] sm:min-w-[76px] px-1.5 sm:px-2.5 py-1 rounded-xl ${
                            multiSelectMode ? 'card-action-muted' : 'smile-card-cooldown'
                          } transition-colors flex flex-col items-center justify-center gap-0.5 text-2xs font-bold leading-none shadow-xs`}
                          title={
                            shortcutsEnabled
                              ? `Cool-Down in die Lernwerkstatt (kein Rangverlust, Notiz möglich · Tastatur: 5) — bisher ${cooldownCount}`
                              : `Cool-Down in die Lernwerkstatt (kein Rangverlust, Notiz möglich) — bisher ${cooldownCount}`
                          }
                          aria-label={`Cool-Down für ${pupil.fullName}`}
                        >
                          <div className="flex items-center gap-1">
                            <Snowflake className="w-3 h-3 shrink-0" aria-hidden="true" />
                            {isInitialCardsLoading ? (
                              <span
                                aria-hidden="true"
                                className="min-w-[16px] h-4 rounded-full skeleton inline-block"
                              />
                            ) : (
                              <span
                                aria-hidden="true"
                                className={`min-w-[16px] h-4 px-1 rounded-full text-[10px] font-extrabold tabular flex items-center justify-center ${
                                  cooldownCount > 0
                                    ? 'bg-(--card-count-sky-bg) text-(--card-count-sky-fg)'
                                    : 'bg-black/20 opacity-75'
                                }`}
                              >
                                {cooldownCount}
                              </span>
                            )}
                          </div>
                          <span>Cool-Down</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setExpandedPupilId(isExpanded ? null : pupil.id)}
                          aria-expanded={isExpanded}
                          aria-controls={`pupil-drawer-${pupil.id}`}
                          aria-label={
                            isExpanded
                              ? `Optionen und Details für ${pupil.fullName} ausblenden`
                              : `Optionen und Details für ${pupil.fullName} einblenden`
                          }
                          title={isExpanded ? 'Details ausblenden' : 'Verlauf, Notiz & Profil'}
                          className={`focus-ring w-11 h-11 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                            isExpanded
                              ? 'bg-surface-3 text-on-surface'
                              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-3'
                          }`}
                        >
                          <ChevronDown
                            className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>

                    {/* Expandable Drawer Content */}
                    {isExpanded && (
                      <div
                        id={`pupil-drawer-${pupil.id}`}
                        className="flex flex-col gap-2.5 px-3.5 pb-3.5 pt-3 bg-surface-lowest/60 border-t border-hairline/60 animate-row-reveal"
                      >
                        {/* Active LW Callout */}
                        {activeTimeoutIncident && (
                          <div className="flex items-start gap-2 p-2.5 rounded-xl bg-surface-2 border border-hairline/60">
                            {activeTimeoutIncident.arrived_at ? (
                              <CheckCircle2 className="w-4 h-4 text-positive shrink-0 mt-0.5" aria-hidden="true" />
                            ) : activeTimeoutIncident.kind === 'cooldown' ? (
                              <Snowflake className="w-4 h-4 text-info shrink-0 mt-0.5" aria-hidden="true" />
                            ) : (
                              <Footprints className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2 text-2xs text-on-surface-variant">
                                <span
                                  className={`font-semibold ${
                                    activeTimeoutIncident.arrived_at ? 'text-positive' : 'text-accent'
                                  }`}
                                >
                                  {activeTimeoutIncident.arrived_at
                                    ? `Im Raum (Lernwerkstatt)${
                                        activeTimeoutIncident.kind === 'cooldown'
                                          ? ' · Cool-Down'
                                          : ' · Time-Out'
                                      }`
                                    : `Unterwegs zur Lernwerkstatt${
                                        activeTimeoutIncident.kind === 'cooldown'
                                          ? ' · Cool-Down'
                                          : ' · Time-Out'
                                      }`}
                                </span>
                                <span className="tabular shrink-0">
                                  {activeTimeoutIncident.arrived_at
                                    ? `seit ${new Date(activeTimeoutIncident.arrived_at).toLocaleTimeString('de-AT', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}`
                                    : `${activeTimeoutIncident.sent_by_short} · ${new Date(
                                        activeTimeoutIncident.sent_at,
                                      ).toLocaleTimeString('de-AT', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}`}
                                </span>
                              </div>
                              <p className="text-2xs text-on-surface mt-0.5 selectable">
                                &bdquo;{activeTimeoutIncident.task_assignment}&ldquo;
                              </p>
                            </div>
                          </div>
                        )}

                        {/* Card & Incident History — the drawer shows the Verlauf only */}
                        <div className="text-2xs font-bold uppercase tracking-wider text-on-surface-variant">
                          Verlauf
                        </div>
                        {pupilCards.length > 0 ? (
                          <div className="space-y-1.5">
                            {pupilCards.map((c) => {
                              const historyCardStyle =
                                c.card_type === 'green'
                                  ? 'smile-card-green'
                                  : c.card_type === 'yellow'
                                  ? 'smile-card-yellow'
                                  : c.card_type === 'cooldown'
                                  ? 'smile-card-cooldown'
                                  : 'smile-card-red';
                              return (
                                <div
                                  key={c.id}
                                  className={`flex items-start justify-between gap-2 p-2.5 rounded-xl ${historyCardStyle}`}
                                >
                                  <div className="flex items-start gap-2 min-w-0 flex-1">
                                    <span
                                      className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1 ${
                                        c.card_type === 'green'
                                          ? 'bg-emerald-400'
                                          : c.card_type === 'yellow'
                                          ? 'bg-amber-400'
                                          : c.card_type === 'cooldown'
                                          ? 'bg-sky-400'
                                          : 'bg-rose-400'
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center justify-between gap-2 text-2xs">
                                        <span className="font-bold flex items-center gap-1.5 flex-wrap">
                                          <span>
                                            {c.card_type === 'green'
                                              ? 'Grüne Karte'
                                              : c.card_type === 'yellow'
                                              ? 'Gelbe Karte'
                                              : c.card_type === 'cooldown'
                                              ? 'Cool-Down'
                                              : 'Rote Karte'}
                                          </span>
                                          {c.tag_label && (
                                            <BehaviorTagBadge label={c.tag_label} targetType={c.card_type} />
                                          )}
                                        </span>
                                        <span className="tabular shrink-0">
                                          {c.teacher_short} · {new Date(c.created_at).toLocaleDateString('de-AT')}{' '}
                                          {new Date(c.created_at).toLocaleTimeString('de-AT', {
                                            hour: '2-digit',
                                            minute: '2-digit',
                                          })}
                                        </span>
                                      </div>
                                      <Suspense fallback={null}>
                                        <CardNoteEditor
                                          cardId={c.id}
                                          cardType={c.card_type}
                                          note={c.note}
                                          tagId={c.tag_id}
                                          behaviorTags={behaviorTags}
                                          hasTag={Boolean(c.tag_id || c.tag_label)}
                                          canEdit={canEditCardNote(c, currentUser, currentClass?.isKv)}
                                          isEditing={editingCardId === c.id}
                                          onStartEdit={() => setEditingCardId(c.id)}
                                          onCancelEdit={() => setEditingCardId(null)}
                                          onSaved={async (updatedNote, updatedTagId) => {
                                            const resolvedTagLabel =
                                              updatedTagId !== undefined
                                                ? (updatedTagId
                                                    ? (behaviorTags.find((t) => t.id === updatedTagId)?.label ??
                                                      c.tag_label ??
                                                      null)
                                                    : null)
                                                : c.tag_label;
                                            setCards((prev) =>
                                              prev.map((item) =>
                                                item.id === c.id
                                                  ? {
                                                      ...item,
                                                      note: updatedNote,
                                                      ...(updatedTagId !== undefined
                                                        ? { tag_id: updatedTagId, tag_label: resolvedTagLabel }
                                                        : {}),
                                                    }
                                                  : item,
                                              ),
                                            );
                                            setEditingCardId(null);
                                            await loadClassCards(c.class_id);
                                          }}
                                        />
                                      </Suspense>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRevokeCard(c);
                                    }}
                                    className="pressable focus-ring flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-2.5 py-2 rounded-lg hover:bg-black/15 transition shrink-0"
                                    title="Karte zurücknehmen"
                                    aria-label="Karte zurücknehmen"
                                  >
                                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span className="text-2xs font-bold">Zurücknehmen</span>
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-2xs text-on-surface-variant italic">
                            Noch keine Verhaltenskarten erfasst.
                          </p>
                        )}

                        {/* Time-Out entries (active + resolved; cooldowns are already
                            listed as cards above, so they are not repeated here) */}
                        {nonCooldownTimeouts.length > 0 && (
                          <div className="space-y-1.5">
                            {nonCooldownTimeouts.map((ti) => (
                                <div
                                  key={ti.id}
                                  className="flex items-start justify-between gap-2 p-2.5 rounded-xl border border-critical/40 bg-critical/5"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 text-2xs flex-wrap">
                                      <span className="font-bold">Time-Out</span>
                                      {ti.tag_label && (
                                        <BehaviorTagBadge
                                          label={ti.tag_label}
                                          targetType={ti.kind === 'cooldown' ? 'cooldown' : 'timeout'}
                                        />
                                      )}
                                      <span
                                        className={`rounded-full px-1.5 py-0.5 font-bold ${
                                          ti.status === 'active'
                                            ? 'bg-critical/20 text-critical-soft'
                                            : 'bg-surface-3 text-on-surface-variant'
                                        }`}
                                      >
                                        {ti.status === 'active' ? 'Aktiv' : 'Erledigt'}
                                      </span>
                                      {ti.retroactive && (
                                        <span className="rounded-full bg-surface-3 px-1.5 py-0.5 font-bold text-on-surface-variant">
                                          Nachtrag
                                        </span>
                                      )}
                                      <span className="text-on-surface-muted tabular">
                                        {ti.sent_by_short ?? 'SL'} ·{' '}
                                        {new Date(ti.sent_at).toLocaleDateString('de-AT')}{' '}
                                        {new Date(ti.sent_at).toLocaleTimeString('de-AT', {
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })}
                                      </span>
                                    </div>
                                    <p className="text-2xs text-on-surface-variant italic mt-0.5 truncate selectable">
                                      &bdquo;{ti.task_assignment}&ldquo;
                                    </p>
                                  </div>
                                  {canDeleteTimeout(ti) && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteTimeout(ti.id, pupil.fullName);
                                      }}
                                      className="pressable focus-ring flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-black/15 transition shrink-0"
                                      title="Time-Out löschen (z. B. versehentlich doppelt erfasst)"
                                      aria-label={`Time-Out vom ${new Date(ti.sent_at).toLocaleDateString('de-AT')} löschen`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span className="text-2xs font-bold">Löschen</span>
                                    </button>
                                  )}
                                </div>
                              ))}
                          </div>
                        )}

                        {/* Quick Observation Note Bar */}
                        <QuickInlineNoteBar
                          pupilId={pupil.id}
                          pupilName={pupil.fullName}
                          saving={savingInlineNote === pupil.id}
                          onSaveNote={handleSaveInlineNote}
                        />

                        {/* Profile Link */}
                        <div className="flex justify-end pt-0.5">
                          <button
                            type="button"
                            onClick={() => setActiveProfilePupilId(pupil.id)}
                            title="Verhaltensprofil & Stufenpyramide öffnen"
                            className="pressable focus-ring h-10 px-4 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-on-surface text-2xs font-bold flex items-center justify-center gap-1.5 transition shadow-xs"
                          >
                            <UserIcon className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                            <span>Profil &amp; Verhaltenspyramide</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Footer strip: legend + Tagesprotokoll */}
          {pupils.length > 0 && (
            <section className="surface-1 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 mt-0.5 no-print">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-2xs font-bold uppercase tracking-wider text-on-surface-variant">
                  Legende:
                </span>
                {[
                  { dot: 'bg-emerald-400', label: 'Grün · Lob' },
                  { dot: 'bg-amber-400', label: 'Gelb · Ermahnung' },
                  { dot: 'bg-rose-400', label: 'Rot · Rangverlust' },
                  { dot: 'bg-orange-400', label: 'Time-Out · LW' },
                  { dot: 'bg-sky-400', label: 'Cool-Down' },
                ].map((l) => (
                  <span key={l.label} className="flex items-center gap-1.5 text-2xs text-on-surface-variant">
                    <span className={`w-2 h-2 rounded-full ${l.dot}`} aria-hidden="true" />
                    <span>{l.label}</span>
                  </span>
                ))}
              </div>
              {onOpenClassReport && (
                <button
                  type="button"
                  onClick={onOpenClassReport}
                  className="pressable focus-ring h-8 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-on-surface text-2xs font-bold flex items-center gap-1.5 transition"
                >
                  <Printer className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  <span>Tagesprotokoll</span>
                </button>
              )}
            </section>
          )}

          {shouldRenderBulkBar && (
            <Suspense fallback={null}>
              <BulkCardActionBar
                selectedCount={selectedClassPupils.length}
                skippedAbsentCount={skippedAbsentPupils.length}
                selectedAbsentCount={selectedAbsentCount}
                onIncludeAbsent={
                  skippedAbsentPupils.length > 0 ? handleIncludeAbsentInBulkSelection : undefined
                }
                onClearSelection={() => {
                  setSelectedPupilIds(new Set());
                  setWholeClassSelectionActive(false);
                }}
                onIssueGreen={() => openBulkClassCardModal('green')}
                onIssueYellow={() => openBulkClassCardModal('yellow')}
              />
            </Suspense>
          )}
        </>

      )}

      <ChunkErrorBoundary
        variant="modal"
        onClose={() => {
          setActiveCardModal(null);
          setRedCardTarget(null);
          setTimeoutTarget(null);
          setResolveTarget(null);
          setResolveNote('');
          setResolveError(null);
          setActiveProfilePupilId(null);
        }}
        resetKeys={[
          Boolean(activeCardModal),
          Boolean(redCardTarget),
          Boolean(timeoutTarget),
          Boolean(resolveTarget),
          activeProfilePupilId,
        ]}
      >
        <Suspense
          fallback={
            <ModalLoadingFallback
              onCancel={() => {
                setActiveCardModal(null);
                setRedCardTarget(null);
                setTimeoutTarget(null);
                setResolveTarget(null);
                setResolveNote('');
                setResolveError(null);
                setActiveProfilePupilId(null);
              }}
            />
          }
        >
        {lwIntakeOpen && (
          <LernwerkstattIntakeModal
            currentUser={currentUser}
            behaviorTags={behaviorTags}
            canManageTags={canManageBehaviorTags}
            onManageTags={onManageBehaviorTags}
            onClose={() => setLwIntakeOpen(false)}
            onCreated={async () => {
              await Promise.all([
                loadTimeoutsData({ rerunIfInFlight: true }),
                currentClass ? refreshAfterBehaviourAction(currentClass.id, { domain: 'timeout' }) : Promise.resolve(),
              ]);
              setHistoryRefreshKey((k) => k + 1);
            }}
          />
        )}
        {resolveTarget && (
          <ResolveTimeoutModal
            target={resolveTarget}
            note={resolveNote}
            onNoteChange={setResolveNote}
            submitting={submittingResolve}
            error={resolveError}
            onClose={() => {
              setResolveTarget(null);
              setResolveNote('');
              setResolveError(null);
            }}
            onSubmit={handleConfirmResolve}
          />
        )}
        {Boolean(activeCardModal || redCardTarget || timeoutTarget) && (
          <SchulalltagActionSheets
            behaviorTags={behaviorTags}
            canManageTags={canManageBehaviorTags}
            onManageTags={onManageBehaviorTags}
            activeCardModal={activeCardModal}
            onCloseCardModal={() => setActiveCardModal(null)}
            submittingCard={submittingCard}
            onConfirmCard={handleConfirmCard}
            redCardTarget={redCardTarget}
            onCloseRedCard={() => setRedCardTarget(null)}
            submittingRedCard={submittingRedCard}
            onConfirmRedCard={handleConfirmRedCard}
            timeoutTarget={timeoutTarget}
            onCloseTimeout={() => setTimeoutTarget(null)}
            submittingTimeout={submittingTimeout}
            onConfirmTimeout={handleConfirmTimeout}
          />
        )}

        {/* Modal: Schüler-Verhaltensprofil & Stufenpyramide */}
        {activeProfilePupilId && (
          <PupilProfileModal
            pupilId={activeProfilePupilId}
            currentUser={currentUser}
            isKv={
              isAllClassesView
                ? (() => {
                    const overviewPupil = allClassesData?.pupils.find(
                      (p) => p.id === activeProfilePupilId,
                    );
                    if (!overviewPupil) return currentClass?.isKv;
                    return classes.find((c) => c.id === overviewPupil.classId)?.isKv ?? false;
                  })()
                : currentClass?.isKv
            }
            onClose={() => setActiveProfilePupilId(null)}
            onRefreshParent={() => {
              if (currentClass) {
                void loadClassCards(currentClass.id);
                void loadClassTimeouts(currentClass.id);
              }
              if (isAllClassesView) {
                handleRefreshAllClasses();
              }
              onRefreshClassData();
              if (isAllClassesView) {
                void loadAllClasses({ rerunIfInFlight: true });
              }
            }}
          />
        )}
        </Suspense>
      </ChunkErrorBoundary>
    </div>
  );
};
