import { WebUntisConnectModal } from './WebUntisConnectModal';
import { Button, Dialog, FormField, IconButton, LiveRegion, SegmentedTabs, StatusBanner, StatusIndicator } from '../../components/ui';
import React, { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import {
  BookOpen,
  Calendar,
  Clock,
  UserCheck,
  UserX,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Search,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Layers,
  ChevronLeft,
  ChevronRight,
  FileEdit,
  Info,
  ExternalLink,
  X,
} from 'lucide-react';
import type { SchoolClass, User, PupilWithData } from '../../types';
import type { UseWebUntisOutboxResult } from '../../app/hooks/useWebUntisOutbox';
import {
  getWebUntisStatus,
  getWebUntisAccount,
  type WebUntisAccountStatus,
  getWebUntisTimetable,
  saveWebUntisTeachingContent,
  getWebUntisAbsences,
  getWebUntisEvents,
  createWebUntisEvent,
  getClassPupils,
  getWebUntisOutbox,
  retryWebUntisOutbox,
  type WebUntisStatus,
  type WebUntisLessonItem,
  type WebUntisAbsenceItem,
  type WebUntisEventItem,
  type WebUntisOutboxResponse,
} from '../../services/api';

export type WebUntisShellState = Pick<
  UseWebUntisOutboxResult,
  | 'accountStatus'
  | 'outbox'
  | 'retrying'
  | 'refresh'
  | 'retryOutbox'
  | 'handleAccountConnected'
  | 'handleAccountDisconnected'
>;

interface WebUntisViewProps {
  currentClass: SchoolClass | null;
  classes: SchoolClass[];
  selectedClassId?: number | null;
  classSelectVersion?: number;
  onSelectClass?: (classId: number) => void;
  currentUser?: User;
  pupils: PupilWithData[];
  webUntis?: WebUntisShellState;
}

type SubTab = 'timetable' | 'absences' | 'events';
type TimetableMode = 'calendar' | 'list';

/**
 * Format a Date object to 'YYYY-MM-DD' using local calendar components.
 * Prevents UTC timezone off-by-one errors (e.g. midnight CET -> previous day UTC).
 */
function formatLocalDateIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Format a Date object to YYYYMMDD integer using local calendar components.
 */
function formatLocalDateInt(d: Date): number {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return Number(`${y}${m}${day}`);
}

/** Convert a WebUntis YYYYMMDD integer into `YYYY-MM-DD` (no Date round-trip). */
function dateIntToIso(value: number): string {
  const s = String(value);
  if (!/^\d{8}$/.test(s)) return '';
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message
    ? err.message
    : 'WebUntis ist derzeit nicht erreichbar.';
}

function isPermissionError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    (err as { status?: unknown }).status === 403
  );
}

export interface DutyBadgeInfo {
  label: string;
  icon: string;
  bg: string;
  text: string;
  border: string;
}

function getDutyBadge(lesson: WebUntisLessonItem): DutyBadgeInfo | null {
  const isLunch =
    lesson.dutyType === 'lunch' ||
    lesson.subjects.some((s) => /^MITTAGSBETREUUNG$/i.test(s.name?.trim() || ''));
  if (isLunch) {
    return {
      label: 'Mittagsbetreuung',
      icon: '🍽️',
      bg: 'bg-(--chip-amber-bg)',
      text: 'text-(--chip-amber-fg)',
      border: 'border-(--chip-amber-border)',
    };
  }
  const isSPR =
    lesson.dutyType === 'office_hour' ||
    lesson.subjects.some((s) => /^(SPR|SPRECHSTUNDE)$/i.test(s.name?.trim() || ''));
  if (isSPR) {
    return {
      label: 'Sprechstunde',
      icon: '💬',
      bg: 'bg-(--chip-purple-bg)',
      text: 'text-(--chip-purple-fg)',
      border: 'border-(--chip-purple-border)',
    };
  }
  const isAufsicht =
    lesson.dutyType === 'supervision' ||
    lesson.subjects.some((s) => /AUFSICHT|PAUSENAUFSICHT|BEREITSCHAFT/i.test(s.name?.trim() || ''));
  if (isAufsicht) {
    return {
      label: 'Pausenaufsicht',
      icon: '👁️',
      bg: 'bg-(--chip-sky-bg)',
      text: 'text-(--chip-sky-fg)',
      border: 'border-(--chip-sky-border)',
    };
  }
  if (lesson.isDuty) {
    return {
      label: 'Dienst / Aufsicht',
      icon: '📋',
      bg: 'bg-surface-2',
      text: 'text-on-surface-variant',
      border: 'border-hairline-strong',
    };
  }
  return null;
}

function groupDutyLessons(lessons: WebUntisLessonItem[]): WebUntisLessonItem[] {
  const result: WebUntisLessonItem[] = [];
  const dutyGroups = new Map<string, WebUntisLessonItem>();

  for (const l of lessons) {
    const dutyBadge = getDutyBadge(l);
    if (!l.isDuty && !dutyBadge) {
      result.push(l);
      continue;
    }
    const dutyTypeKey = l.dutyType || dutyBadge?.label || l.subjects[0]?.name || 'duty';
    const dutyKey = `${l.date}_${l.startTime}_${l.endTime}_${dutyTypeKey}`;
    const existing = dutyGroups.get(dutyKey);
    if (!existing) {
      const grouped: WebUntisLessonItem = {
        ...l,
        isDuty: true,
        missingTeachingContent: false,
        missingAttendance: false,
        classes: [...l.classes],
      };
      dutyGroups.set(dutyKey, grouped);
      result.push(grouped);
    } else {
      for (const c of l.classes) {
        if (!existing.classes.some((ec) => ec.id === c.id || ec.name === c.name)) {
          existing.classes.push(c);
        }
      }
    }
  }

  return result;
}

export function WebUntisView({
  currentClass,
  classes,
  selectedClassId: externalSelectedClassId,
  classSelectVersion = 0,
  onSelectClass,
  pupils,
  webUntis,
}: WebUntisViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<SubTab>('timetable');
  const [selectedClassId, setSelectedClassId] = useState<number | 'all'>('all');
  const lastClassSelectVersionRef = useRef(classSelectVersion);

  useEffect(() => {
    if (classSelectVersion > lastClassSelectVersionRef.current && externalSelectedClassId != null) {
      setSelectedClassId(externalSelectedClassId);
    }
    lastClassSelectVersionRef.current = classSelectVersion;
  }, [classSelectVersion, externalSelectedClassId]);
  const [timetableMode, setTimetableMode] = useState<TimetableMode>('calendar');

  // Dates
  const [refDate, setRefDate] = useState<Date>(() => new Date());
  const [selectedDate, setSelectedDate] = useState<string>(() => formatLocalDateIso(new Date()));

  // Status
  const [status, setStatus] = useState<WebUntisStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Personal WebUntis Account (reused from app shell when provided, local fallback when standalone)
  const [localAccountStatus, setLocalAccountStatus] = useState<WebUntisAccountStatus | null>(null);
  const [loadingAccount, setLoadingAccount] = useState<boolean>(!webUntis);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState<boolean>(false);

  // Timetable & Teaching Content
  const [lessons, setLessons] = useState<WebUntisLessonItem[]>([]);
  const [loadingLessons, setLoadingLessons] = useState<boolean>(false);
  const [lessonsError, setLessonsError] = useState<string | null>(null);
  const [lessonEdits, setLessonEdits] = useState<Record<number, string>>({});
  const [savingLessonId, setSavingLessonId] = useState<number | null>(null);
  const [savedLessonIds, setSavedLessonIds] = useState<Record<number, boolean>>({});
  const savedTimersRef = useRef<Set<number>>(new Set());

  // Absences
  const [absences, setAbsences] = useState<WebUntisAbsenceItem[]>([]);
  const [loadingAbsences, setLoadingAbsences] = useState<boolean>(false);
  const [absencesError, setAbsencesError] = useState<string | null>(null);
  const [absenceSearch, setAbsenceSearch] = useState<string>('');

  // Events / Disciplinary
  const [events, setEvents] = useState<WebUntisEventItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState<boolean>(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventsPermissionDenied, setEventsPermissionDenied] = useState<boolean>(false);
  const [eventSearch, setEventSearch] = useState<string>('');

  // Modal: New Event
  const [isNewEventModalOpen, setIsNewEventModalOpen] = useState<boolean>(false);
  const [modalPupilId, setModalPupilId] = useState<number>(0);
  const [modalPupils, setModalPupils] = useState<PupilWithData[] | null>(null);
  const [loadingModalPupils, setLoadingModalPupils] = useState<boolean>(false);
  const [modalCategoryId, setModalCategoryId] = useState<number>(2); // 2 = Verhalten
  const [modalText, setModalText] = useState<string>('');
  const [submittingEvent, setSubmittingEvent] = useState<boolean>(false);
  const [eventError, setEventError] = useState<string | null>(null);
  const [pupilError, setPupilError] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const eventErrorId = useId();

  // Outbox sync queue (reused from app shell when provided, local fallback when standalone)
  const [localOutbox, setLocalOutbox] = useState<WebUntisOutboxResponse | null>(null);
  const [localRetryingOutbox, setLocalRetryingOutbox] = useState<boolean>(false);
  const [outboxRetryNotice, setOutboxRetryNotice] = useState<string | null>(null);
  const retryPollTimerRef = useRef<number | null>(null);

  const hasShellState = Boolean(webUntis);
  const accountStatus = webUntis ? webUntis.accountStatus : localAccountStatus;
  const outbox = webUntis ? webUntis.outbox : localOutbox;
  const retryingOutbox = webUntis ? webUntis.retrying : localRetryingOutbox;

  // Request generation counters discard stale responses across rapid filter/date switches.
  const lessonsReqRef = useRef(0);
  const absencesReqRef = useRef(0);
  const eventsReqRef = useRef(0);

  // Track last fetched parameter key per sub-tab so revisiting a sub-tab only fetches when stale.
  const lastLessonsKeyRef = useRef<string | null>(null);
  const lastAbsencesKeyRef = useRef<string | null>(null);
  const lastEventsKeyRef = useRef<string | null>(null);
  const activeSubTabRef = useRef<SubTab>(activeSubTab);
  activeSubTabRef.current = activeSubTab;

  // Calculate School Week (Monday through Friday)
  const schoolWeek = useMemo(() => {
    const d = new Date(refDate);
    const day = d.getDay();
    // On Saturday (6) or Sunday (0), move forward to the upcoming Monday
    const diffToMonday = day === 0 ? 1 : day === 6 ? 2 : 1 - day;
    const monday = new Date(d);
    monday.setDate(d.getDate() + diffToMonday);
    monday.setHours(12, 0, 0, 0); // Noon prevents any DST or midnight boundary rollovers

    const dayNames = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
    const dayShorts = ['Mo', 'Di', 'Mi', 'Do', 'Fr'];
    const todayStr = formatLocalDateIso(new Date());

    const days: Array<{
      date: Date;
      dateStr: string;
      dayName: string;
      dayShort: string;
      formattedDate: string;
      isToday: boolean;
      dateInt: number;
    }> = [];

    for (let i = 0; i < 5; i++) {
      const cur = new Date(monday);
      cur.setDate(monday.getDate() + i);
      const dateStr = formatLocalDateIso(cur);
      const dateInt = formatLocalDateInt(cur);
      const dd = String(cur.getDate()).padStart(2, '0');
      const mm = String(cur.getMonth() + 1).padStart(2, '0');

      days.push({
        date: cur,
        dateStr,
        dayName: dayNames[i],
        dayShort: dayShorts[i],
        formattedDate: `${dd}.${mm}.`,
        isToday: dateStr === todayStr,
        dateInt,
      });
    }

    const friday = new Date(monday);
    friday.setDate(monday.getDate() + 4);

    // Calculate calendar week (ISO KW)
    const target = new Date(monday.valueOf());
    const dayNr = (monday.getDay() + 6) % 7;
    target.setDate(target.getDate() - dayNr + 3);
    const firstThursday = target.valueOf();
    target.setMonth(0, 1);
    if (target.getDay() !== 4) {
      target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7);
    }
    const kw = 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);

    const moDay = String(monday.getDate()).padStart(2, '0');
    const moMonth = String(monday.getMonth() + 1).padStart(2, '0');
    const frDay = String(friday.getDate()).padStart(2, '0');
    const frMonth = String(friday.getMonth() + 1).padStart(2, '0');
    const year = friday.getFullYear();

    return {
      monday,
      friday,
      mondayStr: formatLocalDateIso(monday),
      fridayStr: formatLocalDateIso(friday),
      kw,
      label: `Schulwoche KW ${kw} (${moDay}.${moMonth}. – ${frDay}.${frMonth}.${year})`,
      days,
    };
  }, [refDate]);

  // Stable per-endpoint fetch keys keyed only on each endpoint's true inputs.
  const timetableCalendarStart = timetableMode === 'calendar' ? schoolWeek.mondayStr : '';
  const timetableCalendarEnd = timetableMode === 'calendar' ? schoolWeek.fridayStr : '';
  const timetableListDate = timetableMode === 'list' ? selectedDate : '';
  const timetableFetchKey =
    timetableMode === 'calendar'
      ? `calendar:${timetableCalendarStart}:${timetableCalendarEnd}:${selectedClassId}`
      : `list:${timetableListDate}:${selectedClassId}`;
  const absencesFetchKey = `${selectedDate}:${selectedClassId}`;
  const eventsFetchKey = `${selectedClassId}`;

  // Load Personal WebUntis Account (standalone fallback only)
  const loadAccount = useCallback(async () => {
    try {
      setLoadingAccount(true);
      setAccountError(null);
      const acc = await getWebUntisAccount();
      setLocalAccountStatus(acc);
    } catch (err) {
      setAccountError(errorMessage(err));
    } finally {
      setLoadingAccount(false);
    }
  }, []);

  // Load Status
  const loadStatus = useCallback(async () => {
    try {
      setLoadingStatus(true);
      setStatusError(null);
      const s = await getWebUntisStatus();
      setStatus(s);
    } catch (err) {
      setStatusError(errorMessage(err));
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  // Load Outbox (standalone fallback only)
  const loadOutbox = useCallback(async (): Promise<WebUntisOutboxResponse | null> => {
    try {
      const res = await getWebUntisOutbox();
      setLocalOutbox(res);
      return res;
    } catch {
      // Non-fatal: outbox visibility shouldn't block timetable/event views.
      return null;
    }
  }, []);

  useEffect(
    () => () => {
      if (retryPollTimerRef.current !== null) {
        window.clearTimeout(retryPollTimerRef.current);
        retryPollTimerRef.current = null;
      }
      for (const timerId of savedTimersRef.current) {
        window.clearTimeout(timerId);
      }
      savedTimersRef.current.clear();
    },
    [],
  );

  // Load Timetable
  const loadLessons = useCallback(async () => {
    const reqId = ++lessonsReqRef.current;
    lastLessonsKeyRef.current = timetableFetchKey;
    try {
      setLoadingLessons(true);
      setLessonsError(null);
      const classIdParam = selectedClassId === 'all' ? undefined : selectedClassId;

      let res: { lessons: WebUntisLessonItem[] };
      if (timetableMode === 'calendar') {
        res = await getWebUntisTimetable({
          startDate: timetableCalendarStart,
          endDate: timetableCalendarEnd,
          classId: classIdParam,
        });
      } else {
        res = await getWebUntisTimetable(timetableListDate, classIdParam);
      }

      if (reqId !== lessonsReqRef.current) return;
      setLessons(res.lessons || []);

      // Prepopulate lesson edits from existing Lehrstoff
      const initialEdits: Record<number, string> = {};
      for (const l of res.lessons || []) {
        if (l.lessonText) {
          initialEdits[l.id] = l.lessonText;
        }
      }
      setLessonEdits((prev) => ({ ...initialEdits, ...prev }));
    } catch (err) {
      if (reqId !== lessonsReqRef.current) return;
      lastLessonsKeyRef.current = null;
      // An outage is not an empty timetable. Keep the previous data visible and
      // show why it could not be refreshed.
      setLessonsError(errorMessage(err));
    } finally {
      if (reqId === lessonsReqRef.current) {
        setLoadingLessons(false);
      }
    }
  }, [
    selectedClassId,
    timetableCalendarEnd,
    timetableCalendarStart,
    timetableFetchKey,
    timetableListDate,
    timetableMode,
  ]);

  // Save Teaching Content (Lehrstoff)
  const handleSaveTeachingContent = async (lesson: WebUntisLessonItem) => {
    const text = lessonEdits[lesson.id]?.trim();
    if (!text) return;

    const classId = selectedClassId === 'all' ? lesson.classes[0]?.id : selectedClassId;
    const date = dateIntToIso(lesson.date);
    if (!classId || !date) {
      setSaveError('Klasse oder Datum der Stunde konnte nicht bestimmt werden.');
      return;
    }

    try {
      setSavingLessonId(lesson.id);
      setSaveError(null);
      await saveWebUntisTeachingContent(lesson.id, classId, date, text);
      setSavedLessonIds((prev) => ({ ...prev, [lesson.id]: true }));
      // Also update in-memory lesson state
      setLessons((prev) =>
        prev.map((l) => (l.id === lesson.id ? { ...l, lessonText: text, hasTeachingContent: true, missingTeachingContent: false } : l)),
      );
      const timerId = window.setTimeout(() => {
        savedTimersRef.current.delete(timerId);
        setSavedLessonIds((prev) => ({ ...prev, [lesson.id]: false }));
      }, 3000);
      savedTimersRef.current.add(timerId);
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSavingLessonId(null);
    }
  };

  // Load Absences
  const loadAbsences = useCallback(async () => {
    const reqId = ++absencesReqRef.current;
    lastAbsencesKeyRef.current = absencesFetchKey;
    try {
      setLoadingAbsences(true);
      setAbsencesError(null);
      const classIdParam = selectedClassId === 'all' ? undefined : selectedClassId;
      const res = await getWebUntisAbsences(selectedDate, classIdParam);
      if (reqId !== absencesReqRef.current) return;
      setAbsences(res.absences || []);
    } catch (err) {
      if (reqId !== absencesReqRef.current) return;
      lastAbsencesKeyRef.current = null;
      setAbsencesError(errorMessage(err));
    } finally {
      if (reqId === absencesReqRef.current) {
        setLoadingAbsences(false);
      }
    }
  }, [absencesFetchKey, selectedClassId, selectedDate]);

  // Load Events
  const loadEvents = useCallback(async () => {
    const reqId = ++eventsReqRef.current;
    lastEventsKeyRef.current = eventsFetchKey;
    try {
      setLoadingEvents(true);
      setEventsError(null);
      setEventsPermissionDenied(false);
      const classIdParam = selectedClassId === 'all' ? undefined : selectedClassId;
      const res = await getWebUntisEvents(classIdParam);
      if (reqId !== eventsReqRef.current) return;
      setEvents(res.events || []);
    } catch (err) {
      if (reqId !== eventsReqRef.current) return;
      if (isPermissionError(err)) {
        // Standard teacher accounts may lack read permission for class-register events.
        // Surface this only on the events tab instead of masking timetable/absences.
        setEvents([]);
        setEventsPermissionDenied(true);
        setEventsError(
          err instanceof Error && err.message
            ? err.message
            : 'Ihr WebUntis-Konto hat keine Leseberechtigung für Klassenbucheinträge.',
        );
      } else {
        // Keep previous events visible on transient failures and show why refresh failed.
        lastEventsKeyRef.current = null;
        setEventsPermissionDenied(false);
        setEventsError(errorMessage(err));
      }
    } finally {
      if (reqId === eventsReqRef.current) {
        setLoadingEvents(false);
      }
    }
  }, [eventsFetchKey, selectedClassId]);

  const loadEventsRef = useRef(loadEvents);
  loadEventsRef.current = loadEvents;

  const refreshOrInvalidateEvents = useCallback(() => {
    if (activeSubTabRef.current === 'events') {
      void loadEventsRef.current();
    } else {
      lastEventsKeyRef.current = null;
    }
  }, []);

  // Retry failed outbox items
  const handleRetryOutbox = async () => {
    if (webUntis) {
      setSaveError(null);
      await webUntis.retryOutbox();
      refreshOrInvalidateEvents();
      return;
    }

    if (retryPollTimerRef.current !== null) {
      window.clearTimeout(retryPollTimerRef.current);
      retryPollTimerRef.current = null;
    }
    try {
      setLocalRetryingOutbox(true);
      setSaveError(null);
      setOutboxRetryNotice(null);
      const res = await retryWebUntisOutbox();
      const latestOutbox = await loadOutbox();
      const requeued = res?.requeued ?? 0;
      const queued = Boolean(res?.queued ?? requeued > 0);

      if (queued && (latestOutbox?.pendingCount ?? 0) > 0) {
        setOutboxRetryNotice(
          requeued === 1
            ? '1 Eintrag wurde zum erneuten Senden eingereiht.'
            : `${requeued} Einträge wurden zum erneuten Senden eingereiht.`,
        );
        let attempts = 0;
        const scheduleFollowUp = () => {
          retryPollTimerRef.current = window.setTimeout(() => {
            retryPollTimerRef.current = null;
            attempts += 1;
            void loadOutbox().then((next) => {
              if (next && next.pendingCount > 0 && attempts < 10) {
                scheduleFollowUp();
              } else {
                setOutboxRetryNotice(null);
                refreshOrInvalidateEvents();
              }
            });
          }, 1_500);
        };
        scheduleFollowUp();
      } else {
        refreshOrInvalidateEvents();
      }
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setLocalRetryingOutbox(false);
    }
  };

  // When shell outbox polling finishes draining queued retries, reload events if active or mark stale.
  const shellPendingCount = webUntis?.outbox?.pendingCount ?? 0;
  const prevShellPendingRef = useRef(shellPendingCount);
  useEffect(() => {
    if (!hasShellState) return;
    if (prevShellPendingRef.current > 0 && shellPendingCount === 0) {
      refreshOrInvalidateEvents();
    }
    prevShellPendingRef.current = shellPendingCount;
  }, [hasShellState, shellPendingCount, refreshOrInvalidateEvents]);

  const reloadActiveSubTab = () => {
    if (activeSubTab === 'timetable') {
      void loadLessons();
    } else if (activeSubTab === 'absences') {
      void loadAbsences();
    } else {
      void loadEvents();
    }
  };

  const handleManualRefresh = () => {
    reloadActiveSubTab();
    if (webUntis) {
      void webUntis.refresh();
    } else {
      void loadOutbox();
    }
  };

  const handleAccountModalUpdated = (connected: boolean) => {
    lastLessonsKeyRef.current = null;
    lastAbsencesKeyRef.current = null;
    lastEventsKeyRef.current = null;
    if (webUntis) {
      void (connected ? webUntis.handleAccountConnected() : webUntis.handleAccountDisconnected());
    } else {
      void loadAccount();
      void loadOutbox();
    }
    reloadActiveSubTab();
  };

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (hasShellState) return;
    void loadAccount();
    void loadOutbox();
  }, [hasShellState, loadAccount, loadOutbox]);

  useEffect(() => {
    if (activeSubTab !== 'timetable') return;
    if (lastLessonsKeyRef.current === timetableFetchKey) return;
    void loadLessons();
  }, [activeSubTab, timetableFetchKey, loadLessons]);

  useEffect(() => {
    if (activeSubTab !== 'absences') return;
    if (lastAbsencesKeyRef.current === absencesFetchKey) return;
    void loadAbsences();
  }, [activeSubTab, absencesFetchKey, loadAbsences]);

  useEffect(() => {
    if (activeSubTab !== 'events') return;
    if (lastEventsKeyRef.current === eventsFetchKey) return;
    void loadEvents();
  }, [activeSubTab, eventsFetchKey, loadEvents]);

  // Week navigation
  const handleShiftWeek = (weeks: number) => {
    setRefDate((prev) => new Date(prev.getTime() + weeks * 7 * 86400000));
  };

  const handleResetToCurrentWeek = () => {
    setRefDate(new Date());
  };

  // Date shifting (for list view)
  const handleShiftDate = (days: number) => {
    const parts = selectedDate.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
    d.setDate(d.getDate() + days);
    setSelectedDate(formatLocalDateIso(d));
  };

  const isToday = selectedDate === formatLocalDateIso(new Date());

  // Filter lessons by selected class if specific class chosen, and exclude MM (Mittleres Management)
  const filteredLessons = useMemo(() => {
    const list = lessons.filter(
      (l) => !l.subjects.some((s) => /^(MM|MITTLERES\s*MANAGEMENT)$/i.test(s.name?.trim() || ''))
    );
    if (selectedClassId === 'all') return list;
    const selectedClass = classes.find((c) => c.id === selectedClassId);
    return list.filter(
      (l) =>
        l.classes.some((c) => c.id === selectedClassId) ||
        (selectedClass && l.classes.some((c) => c.name.toLowerCase() === selectedClass.name.toLowerCase())),
    );
  }, [lessons, selectedClassId, classes]);

  // Group lessons by day (dateInt) for Calendar View and collapse duplicate duty slots
  const lessonsByDay = useMemo(() => {
    const map = new Map<number, WebUntisLessonItem[]>();
    for (const d of schoolWeek.days) {
      map.set(d.dateInt, []);
    }
    for (const l of filteredLessons) {
      const arr = map.get(l.date);
      if (arr) {
        arr.push(l);
      }
    }
    for (const [dateInt, list] of map.entries()) {
      list.sort((a, b) => a.startTime - b.startTime);
      map.set(dateInt, groupDutyLessons(list));
    }
    return map;
  }, [filteredLessons, schoolWeek]);

  // Lessons for List View with collapsed duplicate duty slots
  const listLessons = useMemo(() => {
    const sorted = [...filteredLessons].sort((a, b) => a.startTime - b.startTime);
    return groupDutyLessons(sorted);
  }, [filteredLessons]);

  // Missing counts (duty slots like MM, SPR, Aufsicht do not require teaching content or attendance)
  const missingLehrstoffCount = useMemo(
    () => filteredLessons.filter((l) => !l.isDuty && !getDutyBadge(l) && l.missingTeachingContent).length,
    [filteredLessons],
  );
  const missingAttendanceCount = useMemo(
    () => filteredLessons.filter((l) => !l.isDuty && !getDutyBadge(l) && l.missingAttendance).length,
    [filteredLessons],
  );

  const isAbsencesLoading =
    loadingAbsences ||
    (activeSubTab === 'absences' && !absencesError && lastAbsencesKeyRef.current !== absencesFetchKey);

  // Filtered Absences
  const filteredAbsences = useMemo(() => {
    if (!absenceSearch.trim()) return absences;
    const q = absenceSearch.toLowerCase();
    return absences.filter(
      (a) =>
        a.studentName?.toLowerCase().includes(q) ||
        a.className?.toLowerCase().includes(q) ||
        a.reason?.toLowerCase().includes(q) ||
        a.text?.toLowerCase().includes(q),
    );
  }, [absences, absenceSearch]);

  // Filtered Events
  const filteredEvents = useMemo(() => {
    if (!eventSearch.trim()) return events;
    const q = eventSearch.toLowerCase();
    return events.filter(
      (e) =>
        e.studentName?.toLowerCase().includes(q) ||
        e.className?.toLowerCase().includes(q) ||
        e.teacherName?.toLowerCase().includes(q) ||
        e.text.toLowerCase().includes(q),
    );
  }, [events, eventSearch]);

  // Navigate to absences tab for a specific day
  const handleInspectAbsences = (dateStr: string) => {
    setSelectedDate(dateStr);
    setActiveSubTab('absences');
  };

  const eventTargetClassId =
    selectedClassId === 'all' ? (currentClass?.id || classes[0]?.id || null) : selectedClassId;
  const eventTargetClass = useMemo(
    () => classes.find((c) => c.id === eventTargetClassId) ?? (currentClass?.id === eventTargetClassId ? currentClass : null),
    [classes, currentClass, eventTargetClassId],
  );
  const effectiveModalPupils =
    eventTargetClassId && eventTargetClassId === currentClass?.id
      ? pupils
      : (modalPupils ?? []);

  // Load matching class roster when creating an event for a different filtered class.
  useEffect(() => {
    if (!isNewEventModalOpen || !eventTargetClassId) {
      setModalPupils(null);
      setLoadingModalPupils(false);
      return;
    }
    if (eventTargetClassId === currentClass?.id) {
      setModalPupils(null);
      setLoadingModalPupils(false);
      return;
    }

    let cancelled = false;
    setModalPupilId(0);
    setLoadingModalPupils(true);
    getClassPupils(eventTargetClassId)
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res) ? res : res?.pupils;
          setModalPupils(Array.isArray(list) ? list : []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setModalPupils([]);
          setEventError(errorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingModalPupils(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isNewEventModalOpen, eventTargetClassId, currentClass?.id]);

  useEffect(() => {
    if (!isNewEventModalOpen) {
      setEventError(null);
      setPupilError(null);
      setTextError(null);
    }
  }, [isNewEventModalOpen]);

  // Submit New Klassenbucheintrag
  const handleCreateEvent = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEventError(null);
    setPupilError(null);
    setTextError(null);

    const missingPupil = !modalPupilId;
    const missingText = !modalText.trim();
    if (missingPupil || missingText) {
      if (missingPupil) {
        setPupilError('Bitte wählen Sie eine*n Schüler*in aus.');
      }
      if (missingText) {
        setTextError('Bitte geben Sie eine Beschreibung ein.');
      }
      return;
    }

    const targetClassId = eventTargetClassId;
    if (!targetClassId) {
      setEventError('Keine Klasse ausgewählt.');
      return;
    }

    try {
      setSubmittingEvent(true);
      setEventError(null);
      await createWebUntisEvent({
        studentId: modalPupilId,
        classId: targetClassId,
        text: modalText.trim(),
        categoryId: modalCategoryId,
        date: selectedDate,
      });

      setIsNewEventModalOpen(false);
      setModalText('');
      setModalPupilId(0);
      loadEvents();
    } catch (err) {
      setEventError(err instanceof Error ? err.message : 'Fehler beim Erstellen des Eintrags in WebUntis.');
    } finally {
      setSubmittingEvent(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Cockpit Header */}
      <div className="p-4 md:p-6 rounded-2xl bg-surface-1 border border-hairline shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-linear-to-tr from-sky-500/20 to-indigo-500/20 border border-sky-500/30 flex items-center justify-center text-info shrink-0">
              <BookOpen className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-on-surface">WebUntis-Integration</h1>
                {!loadingStatus && status && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-sm font-semibold flex items-center gap-1.5 ${
                      status.connected
                        ? 'bg-emerald-500/10 text-positive border border-emerald-500/20'
                        : 'bg-rose-500/10 text-critical border border-rose-500/20'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${status.connected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                    {status.connected
                      ? status.account === 'service'
                        ? 'Schulweite Ansicht (nur Lesen)'
                        : status.environment === 'playground'
                          ? 'Spielwiese'
                          : 'MS-Telfs Live'
                      : 'Getrennt'}
                  </span>
                )}
              </div>
              <p className="text-sm text-on-surface-muted">
                Stundenplan, Wochenübersicht, Lehrstoff eintragen, Abwesenheiten & Klassenbuch-Synchronisierung.
              </p>
            </div>
          </div>

          {/* Top Actions: Personal Account Wizard & Refresh */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setIsConnectModalOpen(true)}
              className={`px-3 py-1.5 rounded-xl text-sm font-bold border transition flex items-center gap-2 shadow-sm ${
                accountStatus?.connected
                  ? 'bg-emerald-500/10 text-positive border-emerald-500/30 hover:bg-emerald-500/20'
                  : 'bg-linear-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-on-accent border-transparent shadow-sky-500/20 font-extrabold'
              }`}
              title={
                accountStatus?.connected
                  ? `Verbunden als ${accountStatus.account?.teacherShort || accountStatus.account?.username} (${accountStatus.account?.server}). Klicken zum Verwalten oder Trennen.`
                  : 'Eigenes persönliches WebUntis-Konto verknüpfen'
              }
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>
                {accountStatus?.connected
                  ? `WebUntis: ${accountStatus.account?.teacherShort || accountStatus.account?.username}`
                  : 'Eigenes WebUntis-Konto verknüpfen'}
              </span>
              {accountStatus?.connected && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </button>

            <IconButton
              label="Daten aus WebUntis neu laden"
              tooltip
              variant="secondary"
              onClick={handleManualRefresh}
              disabled={loadingLessons || loadingAbsences || loadingEvents}
              className="bg-surface-2 hover:bg-surface-3 text-on-surface-variant border-hairline-strong"
            >
              <RefreshCw
                className={`w-4 h-4 ${loadingLessons || loadingAbsences || loadingEvents ? 'animate-spin text-info' : ''}`}
              />
            </IconButton>
          </div>
        </div>

        {/* Filter Bar: Class Selector & Week/Date Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-hairline/80">
          <FormField
            label="Filter:"
            labelClassName="text-sm font-semibold text-on-surface-muted"
            className="flex items-center gap-2"
          >
            <select
              value={selectedClassId}
              onChange={(e) => {
                const nextValue = e.target.value === 'all' ? 'all' : Number(e.target.value);
                setSelectedClassId(nextValue);
                if (nextValue !== 'all' && classes.some((c) => c.id === nextValue)) {
                  onSelectClass?.(nextValue);
                }
              }}
              className="field px-3 py-1.5 rounded-lg text-sm font-bold focus:border-sky-500"
            >
              <option value="all">Alle meine Klassen & Stunden</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Klasse {c.name}
                </option>
              ))}
            </select>
          </FormField>

          {/* Navigation Controls: School Week for Calendar vs Day Picker for List/Absences */}
          {activeSubTab === 'timetable' && timetableMode === 'calendar' ? (
            <div className="flex items-center gap-1.5 bg-surface-2/70 p-1 rounded-xl border border-hairline-strong">
              <IconButton
                label="Vorherige Schulwoche"
                tooltip
                size="sm"
                onClick={() => handleShiftWeek(-1)}
                className="hover:bg-surface-3 text-on-surface-muted hover:text-on-surface"
              >
                <ChevronLeft className="w-4 h-4" />
              </IconButton>

              <span className="text-sm font-bold text-on-surface px-2 py-0.5 whitespace-nowrap">
                {schoolWeek.label}
              </span>

              <IconButton
                label="Nächste Schulwoche"
                tooltip
                size="sm"
                onClick={() => handleShiftWeek(1)}
                className="hover:bg-surface-3 text-on-surface-muted hover:text-on-surface"
              >
                <ChevronRight className="w-4 h-4" />
              </IconButton>

              <button
                onClick={handleResetToCurrentWeek}
                className="ml-1 px-2.5 py-1 rounded-md bg-sky-500/20 text-info text-2xs font-bold hover:bg-sky-500/30 transition"
              >
                Aktuelle Woche
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 bg-surface-2/70 p-1 rounded-xl border border-hairline-strong">
              <IconButton
                label="Vorheriger Tag"
                tooltip
                size="sm"
                onClick={() => handleShiftDate(-1)}
                className="hover:bg-surface-3 text-on-surface-muted hover:text-on-surface"
              >
                <ChevronLeft className="w-4 h-4" />
              </IconButton>

              <FormField label="Datum auswählen" visuallyHiddenLabel>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="bg-transparent text-sm font-bold text-on-surface px-2 py-0.5 cursor-pointer"
                />
              </FormField>

              <IconButton
                label="Nächster Tag"
                tooltip
                size="sm"
                onClick={() => handleShiftDate(1)}
                className="hover:bg-surface-3 text-on-surface-muted hover:text-on-surface"
              >
                <ChevronRight className="w-4 h-4" />
              </IconButton>

              {!isToday && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setSelectedDate(formatLocalDateIso(new Date()))}
                  className="ml-1 bg-sky-500/20! hover:bg-sky-500/30! text-info"
                >
                  Heute
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Status & account load errors (scoped to their own endpoints, with independent retry) */}
      {statusError && (
        <StatusBanner
          tone="error"
          icon={<AlertCircle className="w-4 h-4 text-critical" />}
          action={
            <button
              type="button"
              onClick={loadStatus}
              disabled={loadingStatus}
              className="focus-ring px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-critical font-semibold shrink-0 disabled:opacity-50"
            >
              Erneut versuchen
            </button>
          }
          className="p-3 bg-rose-500/10 border-rose-500/30 text-critical"
        >
          WebUntis-Status konnte nicht geladen werden: {statusError}
        </StatusBanner>
      )}

      {accountError && (
        <StatusBanner
          tone="error"
          icon={<AlertCircle className="w-4 h-4 text-critical" />}
          action={
            <button
              type="button"
              onClick={loadAccount}
              disabled={loadingAccount}
              className="focus-ring px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-critical font-semibold shrink-0 disabled:opacity-50"
            >
              Erneut versuchen
            </button>
          }
          className="p-3 bg-rose-500/10 border-rose-500/30 text-critical"
        >
          WebUntis-Kontostatus konnte nicht geladen werden: {accountError}
        </StatusBanner>
      )}

      {saveError && (
        <StatusBanner
          tone="warning"
          liveMode="assertive"
          icon={<AlertCircle className="w-4 h-4 text-caution" />}
          className="p-3 bg-amber-500/10 border-amber-500/30 text-caution"
        >
          {saveError}
        </StatusBanner>
      )}

      {/* Banner if personal account not connected */}
      {accountStatus && !accountStatus.connected && (
        <div className="p-4 rounded-2xl bg-linear-to-r from-sky-950/40 via-surface-1 to-indigo-950/40 border border-sky-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-info shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-on-surface flex items-center gap-2">
                <span>Eigenes WebUntis-Konto noch nicht verknüpft</span>
                <span className="px-2 py-0.5 rounded text-2xs font-bold bg-amber-500/20 text-caution border border-amber-500/30">
                  Empfohlen
                </span>
              </h2>
              <p className="text-sm text-on-surface-muted mt-0.5">
                Verbinden Sie Ihren persönlichen WebUntis-Account, um Ihren individuellen Wochenplan, fehlenden Lehrstoff und offene Anwesenheiten direkt zu sehen.
              </p>
            </div>
          </div>
          <button
            onClick={() => setIsConnectModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-linear-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-on-accent font-bold text-sm flex items-center gap-2 shrink-0 shadow-md transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Jetzt verknüpfen</span>
          </button>
        </div>
      )}

      {/* Outbox queue banner (pending/failed SMILE -> WebUntis class-register mirrors) */}
      {outbox && (outbox.failedCount > 0 || outbox.pendingCount > 0) && (
        <StatusBanner
          tone={outbox.failedCount > 0 ? 'error' : 'info'}
          liveMode={outbox.failedCount > 0 ? 'assertive' : 'polite'}
          action={
            accountStatus?.connected && outbox.failedCount > 0 ? (
              <button
                type="button"
                onClick={handleRetryOutbox}
                disabled={retryingOutbox}
                className="focus-ring px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-critical font-bold flex items-center gap-1.5 shrink-0 transition disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingOutbox ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{retryingOutbox ? 'Sende erneut...' : 'Erneut senden'}</span>
              </button>
            ) : undefined
          }
          className={`p-3 flex-wrap ${
            outbox.failedCount > 0
              ? 'bg-rose-500/10 border-rose-500/30 text-critical'
              : 'bg-sky-500/10 border-sky-500/30 text-info'
          }`}
        >
          <div className="space-y-0.5">
            <p className="font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                WebUntis-Synchronisation: {outbox.failedCount > 0 ? `${outbox.failedCount} fehlgeschlagen` : ''}
                {outbox.failedCount > 0 && outbox.pendingCount > 0 ? ', ' : ''}
                {outbox.pendingCount > 0 ? `${outbox.pendingCount} ausstehend` : ''}
              </span>
            </p>
            {outboxRetryNotice && (
              <p className="text-2xs">{outboxRetryNotice}</p>
            )}
            {outbox.items.find((i) => i.status === 'failed' && i.lastError)?.lastError && (
              <p className="text-2xs">
                Letzter Fehler: {outbox.items.find((i) => i.status === 'failed' && i.lastError)?.lastError}
              </p>
            )}
          </div>
        </StatusBanner>
      )}

      {/* Main Feature Navigation Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-2">
        <SegmentedTabs<'timetable' | 'absences' | 'events'>
          mode="tabs"
          variant="custom"
          aria-label="WebUntis-Bereiche"
          value={activeSubTab}
          onChange={setActiveSubTab}
          className="flex flex-wrap items-center gap-2"
          itemClassName="min-h-[40px] px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition"
          activeItemClassName="bg-(--btn-info-bg) text-(--btn-info-fg) shadow-md"
          inactiveItemClassName="text-on-surface-muted hover:text-on-surface hover:bg-surface-2/60"
          items={[
            {
              value: 'timetable',
              id: 'webuntis-tab-timetable',
              controls: 'webuntis-panel-timetable',
              label: 'Stundenplan & Lehrstoff',
              icon: <Calendar className="w-4 h-4" aria-hidden="true" />,
              badge:
                filteredLessons.length > 0 ? (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-2xs ${
                      activeSubTab === 'timetable' ? 'bg-surface-0 text-info' : 'bg-surface-2 text-on-surface-muted'
                    }`}
                  >
                    {filteredLessons.length}
                  </span>
                ) : undefined,
            },
            {
              value: 'absences',
              id: 'webuntis-tab-absences',
              controls: 'webuntis-panel-absences',
              label: 'Abwesenheiten',
              icon: <UserX className="w-4 h-4" aria-hidden="true" />,
              badge:
                absences.length > 0 ? (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-2xs ${
                      activeSubTab === 'absences' ? 'bg-surface-0 text-info' : 'bg-surface-2 text-on-surface-muted'
                    }`}
                  >
                    {absences.length}
                  </span>
                ) : undefined,
            },
            {
              value: 'events',
              id: 'webuntis-tab-events',
              controls: 'webuntis-panel-events',
              label: 'Klassenbuch & Disziplinar',
              icon: <ShieldAlert className="w-4 h-4" aria-hidden="true" />,
              badge:
                events.length > 0 ? (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-2xs ${
                      activeSubTab === 'events' ? 'bg-surface-0 text-info' : 'bg-surface-2 text-on-surface-muted'
                    }`}
                  >
                    {events.length}
                  </span>
                ) : undefined,
            },
          ]}
        />

        {/* View Mode Switcher (Calendar vs List) when on timetable tab */}
        {activeSubTab === 'timetable' && (
          <SegmentedTabs<'calendar' | 'list'>
            mode="toggle"
            variant="custom"
            aria-label="Stundenplan-Ansicht"
            value={timetableMode}
            onChange={setTimetableMode}
            className="flex items-center gap-1 bg-surface-1 p-1 rounded-xl border border-hairline"
            itemClassName="min-h-[40px] px-2.5 py-1 rounded-lg text-sm font-bold flex items-center gap-1.5 transition"
            activeItemClassName="bg-sky-500/20 text-info border border-sky-500/40"
            inactiveItemClassName="text-on-surface-muted hover:text-on-surface border border-transparent"
            items={[
              {
                value: 'calendar',
                label: 'Wochen-Kalender',
                icon: <Calendar className="w-3.5 h-3.5" aria-hidden="true" />,
              },
              {
                value: 'list',
                label: 'Tages-Liste',
                icon: <Layers className="w-3.5 h-3.5" aria-hidden="true" />,
              },
            ]}
          />
        )}
      </div>

      {/* SUB-TAB 1: Stundenplan & Lehrstoff */}
      {activeSubTab === 'timetable' && (
        <div
          role="tabpanel"
          id="webuntis-panel-timetable"
          aria-labelledby="webuntis-tab-timetable"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-on-surface flex items-center gap-2">
                <FileEdit className="w-4 h-4 text-info" />
                <span>
                  {timetableMode === 'calendar'
                    ? `Wochenplan: ${schoolWeek.label} (${filteredLessons.length} Einheiten)`
                    : `Unterrichtsstunden & Lehrstoff am ${selectedDate} (${filteredLessons.length})`}
                </span>
              </h2>
              <span className="text-sm text-on-surface-muted">
                Stundenplan nach Schulwoche. Tragen Sie hier direkt den Lehrstoff ein und prüfen Sie offene Anwesenheiten.
              </span>
            </div>

            {/* Timetable status chips */}
            <div className="flex flex-wrap items-center gap-2">
              {missingLehrstoffCount > 0 ? (
                <span className="px-2.5 py-1 rounded-full text-sm font-bold bg-amber-500/15 text-caution border border-amber-500/30 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-caution" />
                  {missingLehrstoffCount}x Lehrstoff fehlt
                </span>
              ) : filteredLessons.some((l) => l.hasTeachingContent) ? (
                <span className="px-2.5 py-1 rounded-full text-sm font-bold bg-emerald-500/15 text-positive border border-emerald-500/30 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-positive" />
                  Lehrstoff vollständig
                </span>
              ) : null}

              {missingAttendanceCount > 0 ? (
                <button
                  onClick={() => setActiveSubTab('absences')}
                  className="px-2.5 py-1 rounded-full text-sm font-bold bg-rose-500/15 hover:bg-rose-500/25 text-critical border border-rose-500/30 flex items-center gap-1.5 transition cursor-pointer"
                  title="Zur Abwesenheitsliste wechseln"
                >
                  <UserX className="w-3.5 h-3.5 text-critical" />
                  {missingAttendanceCount}x Anwesenheit fehlt
                </button>
              ) : filteredLessons.some((l) => l.attendanceChecked === true) ? (
                <span className="px-2.5 py-1 rounded-full text-sm font-bold bg-emerald-500/15 text-positive border border-emerald-500/30 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-positive" />
                  Anwesenheiten geprüft
                </span>
              ) : null}
            </div>
          </div>

          {lessonsError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-critical text-sm flex items-center justify-between gap-3"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-critical shrink-0" />
                <span>{lessonsError}</span>
              </span>
              <button
                type="button"
                onClick={loadLessons}
                disabled={loadingLessons}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-critical font-semibold shrink-0 disabled:opacity-50"
              >
                Erneut versuchen
              </button>
            </div>
          )}

          <LiveRegion>
            {loadingLessons ? (
              <div className="py-20 text-center text-on-surface-muted flex flex-col items-center justify-center gap-2">
                <RefreshCw className="w-8 h-8 animate-spin text-info" aria-hidden="true" />
                <span className="text-sm font-semibold">Stundenplan wird aus WebUntis synchronisiert...</span>
              </div>
            ) : null}
          </LiveRegion>
          {!loadingLessons && (filteredLessons.length === 0 ? (
            <div className="py-16 text-center text-on-surface-muted bg-surface-1/50 rounded-2xl border border-hairline/80 space-y-2">
              {lessonsError ? (
                <AlertCircle className="w-10 h-10 mx-auto text-critical" />
              ) : (
                <Calendar className="w-10 h-10 mx-auto text-on-surface-muted" />
              )}
              <p className="font-semibold text-on-surface-variant">
                {lessonsError ? 'Stundenplan konnte nicht geladen werden.' : 'Keine Stunden für diesen Zeitraum gefunden.'}
              </p>
              {!lessonsError && (
                <p className="text-sm text-on-surface-muted">
                  Wählen Sie eine andere Schulwoche oder überprüfen Sie Ihre verknüpften Kontodaten.
                </p>
              )}
            </div>
          ) : timetableMode === 'calendar' ? (
            /* ==============================================================
             * 5-COLUMN CALENDAR VIEW (SCHULWOCHE: MONTAG BIS FREITAG)
             * ============================================================== */
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {schoolWeek.days.map((day) => {
                const dayLessons = lessonsByDay.get(day.dateInt) || [];
                const dayMissingLehrstoff = dayLessons.filter((l) => !l.isDuty && !getDutyBadge(l) && l.missingTeachingContent).length;
                const dayMissingAttendance = dayLessons.filter((l) => !l.isDuty && !getDutyBadge(l) && l.missingAttendance).length;

                return (
                  <div
                    key={day.dateStr}
                    className={`rounded-2xl border flex flex-col bg-surface-1/60 overflow-hidden transition ${
                      day.isToday ? 'border-sky-500/50 shadow-lg shadow-sky-500/10' : 'border-hairline'
                    }`}
                  >
                    {/* Day Column Header */}
                    <div
                      className={`p-3 border-b flex items-center justify-between ${
                        day.isToday
                          ? 'bg-sky-500/15 border-sky-500/30 text-info'
                          : 'bg-surface-0/60 border-hairline/80 text-on-surface'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-extrabold text-sm">{day.dayName}</span>
                          {day.isToday && (
                            <span className="px-1.5 py-0.2 rounded text-2xs font-bold bg-(--btn-info-bg) text-(--btn-info-fg)">
                              Heute
                            </span>
                          )}
                        </div>
                        <span className="text-2xs text-on-surface-muted font-mono">{day.formattedDate}</span>
                      </div>

                      <div className="flex items-center gap-1 text-2xs font-bold">
                        <span className="px-1.5 py-0.5 rounded bg-surface-2 text-on-surface-variant">
                          {dayLessons.length}
                        </span>
                        {dayMissingLehrstoff > 0 && (
                          <StatusIndicator
                            tone="caution"
                            icon={<AlertCircle className="w-3 h-3" />}
                            count={dayMissingLehrstoff}
                            label={`${dayMissingLehrstoff}x Lehrstoff fehlt`}
                            labelVisibility="sr-only"
                            title={`${dayMissingLehrstoff}x Lehrstoff fehlt`}
                            className="gap-0.5"
                          />
                        )}
                        {dayMissingAttendance > 0 && (
                          <StatusIndicator
                            tone="error"
                            icon={<UserX className="w-3 h-3" />}
                            count={dayMissingAttendance}
                            label={`${dayMissingAttendance}x Anwesenheit fehlt`}
                            labelVisibility="sr-only"
                            title={`${dayMissingAttendance}x Anwesenheit fehlt`}
                            className="gap-0.5"
                          />
                        )}
                      </div>
                    </div>

                    {/* Day Column Lessons */}
                    <div className="p-2.5 flex-1 space-y-2.5">
                      {dayLessons.length === 0 ? (
                        <div className="py-10 text-center text-2xs text-on-surface-muted border border-dashed border-hairline/60 rounded-xl">
                          Keine Stunden
                        </div>
                      ) : (
                        dayLessons.map((lesson) => {
                          const dutyBadge = getDutyBadge(lesson);
                          const startTimeStr = String(lesson.startTime).padStart(4, '0');
                          const endTimeStr = String(lesson.endTime).padStart(4, '0');
                          const timeLabel = `${startTimeStr.slice(0, 2)}:${startTimeStr.slice(2)} – ${endTimeStr.slice(0, 2)}:${endTimeStr.slice(2)}`;
                          const subject = lesson.subjects.map((s) => s.name).join(', ') || 'Unterricht';
                          const teacher = lesson.teachers.map((t) => t.name).join(', ');
                          const room = lesson.rooms.map((r) => r.name).join(', ');
                          const classesStr = lesson.classes.map((c) => c.name).join(', ');
                          const isSaved = savedLessonIds[lesson.id];
                          const isSaving = savingLessonId === lesson.id;

                          return (
                            <div
                              key={lesson.id}
                              className={`p-3 rounded-xl border transition space-y-2 ${
                                dutyBadge
                                  ? 'bg-surface-1/40 border-hairline/80 hover:border-hairline-strong'
                                  : lesson.missingTeachingContent || lesson.missingAttendance
                                  ? 'border-amber-500/30 hover:border-amber-500/50 bg-surface-0/80'
                                  : 'border-hairline/90 hover:border-hairline-strong bg-surface-0/80'
                              }`}
                            >
                              {/* Top row: Subject / Duty Badge, Class, Room & Time */}
                              <div className="flex items-start justify-between gap-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {dutyBadge ? (
                                    <span
                                      className={`px-2 py-0.5 rounded-md font-bold text-sm border flex items-center gap-1.5 ${dutyBadge.bg} ${dutyBadge.text} ${dutyBadge.border}`}
                                    >
                                      <span>{dutyBadge.icon}</span>
                                      <span>{dutyBadge.label}</span>
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-info font-bold text-sm border border-sky-500/30">
                                      {subject}
                                    </span>
                                  )}
                                  {classesStr && (
                                    <span className="text-2xs font-bold text-on-surface bg-surface-2 px-1.5 py-0.5 rounded">
                                      {classesStr}
                                    </span>
                                  )}
                                  {room && (
                                    <span className="text-2xs text-on-surface-muted bg-surface-2/40 px-1 py-0.5 rounded">
                                      {room}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between text-2xs text-on-surface-muted font-mono">
                                <span className="flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-on-surface-muted" />
                                  {timeLabel}
                                </span>
                                {teacher && <span className="text-2xs text-on-surface-muted">{teacher}</span>}
                              </div>

                              {/* Status Badges */}
                              {dutyBadge ? (
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  <span className="px-2 py-0.5 rounded-full text-2xs font-medium bg-surface-2/60 border border-hairline-strong/60 text-on-surface-muted">
                                    Dienst / Betreuung • kein Lehrstoff
                                  </span>
                                </div>
                              ) : (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  {lesson.missingTeachingContent ? (
                                    <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-amber-500/20 text-caution border border-amber-500/30 flex items-center gap-1">
                                      <AlertCircle className="w-3 h-3 text-caution shrink-0" />
                                      Lehrstoff fehlt
                                    </span>
                                  ) : lesson.hasTeachingContent ? (
                                    <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-emerald-500/15 text-positive border border-emerald-500/25 flex items-center gap-1">
                                      <CheckCircle2 className="w-3 h-3 text-positive shrink-0" />
                                      Lehrstoff erfasst
                                    </span>
                                  ) : null}

                                  {lesson.missingAttendance ? (
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      onClick={() => handleInspectAbsences(day.dateStr)}
                                      className="rounded-full! gap-1 bg-rose-500/20! hover:bg-rose-500/30! text-critical border-rose-500/30! cursor-pointer"
                                      title="Anwesenheitsliste für diese Stunde prüfen"
                                    >
                                      <UserX className="w-3 h-3 text-critical shrink-0" aria-hidden="true" />
                                      Anwesenheit fehlt
                                    </Button>
                                  ) : lesson.attendanceChecked ? (
                                    <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-emerald-500/15 text-positive border border-emerald-500/25 flex items-center gap-1">
                                      <UserCheck className="w-3 h-3 text-positive shrink-0" />
                                      Anwesenheit erfasst
                                    </span>
                                  ) : null}
                                </div>
                              )}

                              {/* Lehrstoff Inline Editor (only for teaching lessons, not duty slots) */}
                              {!dutyBadge && (
                                <div className="pt-1.5 border-t border-hairline/80 space-y-1">
                                  <div className="flex items-center justify-between text-2xs text-on-surface-muted font-semibold">
                                    <span>Lehrstoff:</span>
                                    <StatusBanner
                                      density="inline"
                                      tone="success"
                                      persistRegion
                                      icon={<CheckCircle2 className="w-3 h-3" />}
                                      className="text-positive"
                                    >
                                      {isSaved ? 'Gespeichert' : null}
                                    </StatusBanner>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <FormField
                                      label={`Lehrstoff für ${subject}`}
                                      visuallyHiddenLabel
                                      className="flex-1 min-w-0"
                                    >
                                      <input
                                        type="text"
                                        value={lessonEdits[lesson.id] ?? ''}
                                        onChange={(e) =>
                                          setLessonEdits((prev) => ({ ...prev, [lesson.id]: e.target.value }))
                                        }
                                        placeholder="Thema / Lehrstoff..."
                                        className="field w-full px-2.5 py-1.5 rounded-lg bg-surface-1 text-2xs focus:border-sky-500"
                                      />
                                    </FormField>
                                    <IconButton
                                      label="Lehrstoff in WebUntis speichern"
                                      tooltip
                                      variant="info"
                                      size="sm"
                                      onClick={() => handleSaveTeachingContent(lesson)}
                                      disabled={isSaving || !lessonEdits[lesson.id]?.trim()}
                                      className="font-bold shrink-0"
                                    >
                                      {isSaving ? (
                                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Send className="w-3.5 h-3.5" />
                                      )}
                                    </IconButton>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* ==============================================================
             * LIST VIEW (TAGES-LISTE)
             * ============================================================== */
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {listLessons.map((lesson) => {
                const dutyBadge = getDutyBadge(lesson);
                const startTimeStr = String(lesson.startTime).padStart(4, '0');
                const endTimeStr = String(lesson.endTime).padStart(4, '0');
                const timeLabel = `${startTimeStr.slice(0, 2)}:${startTimeStr.slice(2)} – ${endTimeStr.slice(0, 2)}:${endTimeStr.slice(2)}`;
                const subject = lesson.subjects.map((s) => s.name).join(', ') || 'Unterricht';
                const teacher = lesson.teachers.map((t) => t.name).join(', ') || 'Lehrkraft';
                const room = lesson.rooms.map((r) => r.name).join(', ') || '';
                const classesStr = lesson.classes.map((c) => c.name).join(', ');
                const isSaved = savedLessonIds[lesson.id];
                const isSaving = savingLessonId === lesson.id;

                return (
                  <div
                    key={lesson.id}
                    className={`p-4 rounded-xl border transition space-y-3 ${
                      dutyBadge
                        ? 'bg-surface-1/60 border-hairline hover:border-hairline-strong'
                        : 'bg-surface-1 border-hairline hover:border-hairline-strong'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {dutyBadge ? (
                          <span
                            className={`px-2.5 py-1 rounded-lg font-bold text-sm border flex items-center gap-1.5 ${dutyBadge.bg} ${dutyBadge.text} ${dutyBadge.border}`}
                          >
                            <span>{dutyBadge.icon}</span>
                            <span>{dutyBadge.label}</span>
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 text-info font-bold text-sm border border-sky-500/20">
                            {subject}
                          </span>
                        )}
                        {classesStr && (
                          <span className="text-sm font-semibold text-on-surface-variant bg-surface-2 px-2 py-0.5 rounded">
                            {classesStr}
                          </span>
                        )}
                        {room && (
                          <span className="text-2xs text-on-surface-muted bg-surface-2/50 px-1.5 py-0.5 rounded">
                            {room}
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="text-sm font-semibold text-on-surface-muted flex items-center gap-1">
                          <Clock className="w-3 h-3 text-on-surface-muted" />
                          {timeLabel}
                        </span>
                        <span className="text-2xs text-on-surface-muted">{teacher}</span>
                      </div>
                    </div>

                    {/* Status Badges: Lehrstoff fehlt / Anwesenheit fehlt */}
                    {dutyBadge ? (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span className="px-2 py-0.5 rounded-full text-2xs font-medium bg-surface-2/60 border border-hairline-strong/60 text-on-surface-muted">
                          Dienst / Betreuung • kein Lehrstoff erforderlich
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {lesson.missingTeachingContent ? (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-amber-500/20 text-caution border border-amber-500/30 flex items-center gap-1">
                            <AlertCircle className="w-3 h-3 text-caution" />
                            Lehrstoff fehlt
                          </span>
                        ) : lesson.hasTeachingContent ? (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-emerald-500/15 text-positive border border-emerald-500/25 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-positive" />
                            Lehrstoff erfasst
                          </span>
                        ) : null}

                        {lesson.missingAttendance ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => setActiveSubTab('absences')}
                            className="rounded-full! gap-1 bg-rose-500/20! hover:bg-rose-500/30! text-critical border-rose-500/30! cursor-pointer"
                            title="Anwesenheitsliste für diese Stunde prüfen"
                          >
                            <UserX className="w-3 h-3 text-critical" aria-hidden="true" />
                            Anwesenheit fehlt
                          </Button>
                        ) : lesson.attendanceChecked ? (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-emerald-500/15 text-positive border border-emerald-500/25 flex items-center gap-1">
                            <UserCheck className="w-3 h-3 text-positive" />
                            Anwesenheit erfasst
                          </span>
                        ) : null}
                      </div>
                    )}

                    {/* Lehrstoff Input (only for teaching lessons, not duty slots) */}
                    {!dutyBadge && (
                      <FormField
                        label="Lehrstoff (Was wurde gemacht?):"
                        labelClassName="text-2xs font-semibold text-on-surface-muted"
                        labelAside={
                          <StatusBanner
                            density="inline"
                            tone="success"
                            persistRegion
                            icon={<CheckCircle2 className="w-3 h-3" />}
                            className="text-positive"
                          >
                            {isSaved ? 'In WebUntis gespeichert' : null}
                          </StatusBanner>
                        }
                        className="space-y-1.5"
                      >
                        {(fieldProps) => (
                          <div className="flex items-center gap-2">
                            <input
                              {...fieldProps}
                              type="text"
                              value={lessonEdits[lesson.id] ?? ''}
                              onChange={(e) =>
                                setLessonEdits((prev) => ({ ...prev, [lesson.id]: e.target.value }))
                              }
                              placeholder="z.B. Grammatik Seite 42, Leseverständnis..."
                              className="field flex-1 px-3 py-2 rounded-lg bg-surface-0 text-sm focus:border-sky-500"
                            />
                            <Button
                              variant="info"
                              size="sm"
                              onClick={() => handleSaveTeachingContent(lesson)}
                              disabled={isSaving || !lessonEdits[lesson.id]?.trim()}
                              className="px-3 py-2 gap-1.5 shrink-0"
                              title="Lehrstoff in WebUntis speichern"
                            >
                              {isSaving ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Send className="w-3.5 h-3.5" />
                              )}
                              <span>Speichern</span>
                            </Button>
                          </div>
                        )}
                      </FormField>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* SUB-TAB 2: Abwesenheiten */}
      {activeSubTab === 'absences' && (
        <div
          role="tabpanel"
          id="webuntis-panel-absences"
          aria-labelledby="webuntis-tab-absences"
          className="space-y-4"
        >
          {/* Explanation banner for Attendance Check & WebUntis direct jump */}
          <div className="p-4 rounded-xl bg-surface-1 border border-hairline flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-on-surface">
                <Info className="w-4 h-4 text-info shrink-0" />
                <span>Anwesenheitskontrolle & Absenzen erfassen</span>
              </div>
              <p className="text-sm text-on-surface-muted">
                Die Anwesenheitskontrolle (Abhaken der Stunde) wird im offiziellen WebUntis-Klassenbuch oder in der Untis Mobile App durchgeführt. SMILE überwacht den Status in Echtzeit und signalisiert, falls eine Stunde noch nicht abgehakt wurde.
              </p>
            </div>
            <a
              href={`https://${accountStatus?.account?.server || status?.server || 'arche.webuntis.com'}/WebUntis/?school=${encodeURIComponent(accountStatus?.account?.school || status?.school || 'ms-telfs')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-info font-bold text-sm flex items-center gap-1.5 transition shrink-0"
              title="WebUntis im neuen Tab öffnen"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>In WebUntis öffnen</span>
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-on-surface flex items-center gap-2">
              <UserX className="w-4 h-4 text-critical" aria-hidden="true" />
              <span>Abwesenheiten am {selectedDate} ({filteredAbsences.length})</span>
            </h2>
            <LiveRegion visuallyHidden debounceMs={absenceSearch ? 200 : 0}>
              {isAbsencesLoading
                ? ''
                : `${filteredAbsences.length} ${filteredAbsences.length === 1 ? 'Abwesenheit' : 'Abwesenheiten'} am ${selectedDate}`}
            </LiveRegion>

            {/* Search */}
            <FormField
              label="Abwesenheiten nach Schüler oder Klasse suchen"
              visuallyHiddenLabel
              className="w-64"
            >
              {(fieldProps) => (
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-muted"
                    aria-hidden="true"
                  />
                  <input
                    {...fieldProps}
                    type="text"
                    value={absenceSearch}
                    onChange={(e) => setAbsenceSearch(e.target.value)}
                    placeholder="Schüler / Klasse suchen..."
                    className="field w-full pl-8 pr-3 py-1.5 rounded-lg bg-surface-1 text-sm focus:border-sky-500"
                  />
                </div>
              )}
            </FormField>
          </div>

          {absencesError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-critical text-sm flex items-center justify-between gap-3"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-critical shrink-0" />
                <span>{absencesError}</span>
              </span>
              <button
                type="button"
                onClick={loadAbsences}
                disabled={loadingAbsences}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-critical font-semibold shrink-0 disabled:opacity-50"
              >
                Erneut versuchen
              </button>
            </div>
          )}

          {loadingAbsences ? (
            <div className="py-16 text-center text-on-surface-muted flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-6 h-6 animate-spin text-info" />
              <span>Abwesenheiten werden geladen...</span>
            </div>
          ) : filteredAbsences.length === 0 ? (
            <div className="py-16 text-center text-on-surface-muted bg-surface-1/50 rounded-2xl border border-hairline/80">
              {absencesError ? (
                <AlertCircle className="w-10 h-10 mx-auto mb-2 text-critical" />
              ) : (
                <UserCheck className="w-10 h-10 mx-auto mb-2 text-positive" />
              )}
              <p className="font-semibold text-on-surface-variant">
                {absencesError ? 'Abwesenheiten konnten nicht geladen werden.' : 'Keine Abwesenheiten verzeichnet.'}
              </p>
              {!absencesError && <p className="text-sm text-on-surface-muted mt-1">Alle Schüler sind anwesend.</p>}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-hairline bg-surface-1">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Abwesenheiten am {selectedDate}</caption>
                <thead>
                  <tr className="border-b border-hairline text-on-surface-muted bg-surface-0/40">
                    <th scope="col" className="py-2.5 px-4 font-semibold">Schüler*in</th>
                    <th scope="col" className="py-2.5 px-4 font-semibold">Klasse</th>
                    <th scope="col" className="py-2.5 px-4 font-semibold">Zeitraum</th>
                    <th scope="col" className="py-2.5 px-4 font-semibold">Grund</th>
                    <th scope="col" className="py-2.5 px-4 font-semibold text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline/60">
                  {filteredAbsences.map((absence) => (
                    <tr key={absence.id} className="hover:bg-surface-2/40 transition">
                      <th scope="row" className="py-2.5 px-4 text-left font-bold text-on-surface">
                        {absence.studentName || `Schüler #${absence.studentId}`}
                      </th>
                      <td className="py-2.5 px-4 text-on-surface-variant">
                        {absence.className || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-on-surface-muted font-mono">
                        {absence.startTime} – {absence.endTime}
                      </td>
                      <td className="py-2.5 px-4 text-on-surface-variant">
                        {absence.reason || absence.text || 'Nicht angegeben'}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <span
                          className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
                            absence.excused
                              ? 'bg-emerald-500/10 text-positive border border-emerald-500/20'
                              : 'bg-rose-500/10 text-critical border border-rose-500/20'
                          }`}
                        >
                          {absence.excused ? 'Entschuldigt' : 'Unentschuldigt'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: Klassenbuch & Disziplinar */}
      {activeSubTab === 'events' && (
        <div
          role="tabpanel"
          id="webuntis-panel-events"
          aria-labelledby="webuntis-tab-events"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-on-surface flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-caution" />
                <span>Klassenbucheinträge & Disziplinar ({filteredEvents.length})</span>
              </h2>
              <p className="text-sm text-on-surface-muted">
                Gelbe Karten, Rote Karten und Time-Outs aus SMILE werden automatisch als Klassenbucheintrag synchronisiert.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {/* Search */}
              <FormField
                label="Klassenbucheinträge suchen"
                visuallyHiddenLabel
                className="w-48 sm:w-64"
              >
                {(fieldProps) => (
                  <div className="relative">
                    <Search
                      className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-muted"
                      aria-hidden="true"
                    />
                    <input
                      {...fieldProps}
                      type="text"
                      value={eventSearch}
                      onChange={(e) => setEventSearch(e.target.value)}
                      placeholder="Eintrag suchen..."
                      className="field w-full pl-8 pr-3 py-1.5 rounded-lg bg-surface-1 text-sm focus:border-sky-500"
                    />
                  </div>
                )}
              </FormField>

              {/* Action: Neuer Klassenbucheintrag */}
              <button
                onClick={() => setIsNewEventModalOpen(true)}
                className="px-3 py-1.5 rounded-xl bg-linear-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-on-accent font-bold text-sm flex items-center gap-1.5 shadow transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Neuer Eintrag</span>
              </button>
            </div>
          </div>

          {eventsError && !eventsPermissionDenied && filteredEvents.length > 0 && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-critical text-sm flex items-center justify-between gap-3"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-critical shrink-0" />
                <span>{eventsError}</span>
              </span>
              <button
                type="button"
                onClick={loadEvents}
                disabled={loadingEvents}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-critical font-semibold shrink-0 disabled:opacity-50"
              >
                Erneut versuchen
              </button>
            </div>
          )}

          <LiveRegion>
            {loadingEvents ? (
              <div className="py-16 text-center text-on-surface-muted flex flex-col items-center justify-center gap-2">
                <RefreshCw className="w-6 h-6 animate-spin text-info" aria-hidden="true" />
                <span>Klassenbucheinträge werden aus WebUntis geladen...</span>
              </div>
            ) : null}
          </LiveRegion>
          {!loadingEvents && (filteredEvents.length === 0 ? (
            eventsPermissionDenied ? (
              <StatusBanner
                tone="warning"
                className="py-12 px-6 text-center rounded-2xl space-y-2"
              >
                <Info className="w-10 h-10 mx-auto text-caution" aria-hidden="true" />
                <p className="font-semibold">
                  Keine Berechtigung für Klassenbucheinträge
                </p>
                <p className="text-sm text-on-surface-variant max-w-lg mx-auto">
                  {eventsError}
                </p>
              </StatusBanner>
            ) : eventsError ? (
              <div
                role="alert"
                className="py-12 px-6 text-center bg-rose-500/10 rounded-2xl border border-rose-500/30 space-y-3"
              >
                <AlertCircle className="w-10 h-10 mx-auto text-critical" />
                <div className="space-y-1">
                  <p className="font-semibold text-on-surface">
                    Klassenbucheinträge konnten nicht geladen werden.
                  </p>
                  <p className="text-sm text-critical">{eventsError}</p>
                </div>
                <button
                  type="button"
                  onClick={loadEvents}
                  disabled={loadingEvents}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-critical text-sm font-semibold transition disabled:opacity-50"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Erneut versuchen</span>
                </button>
              </div>
            ) : (
              <div className="py-16 text-center text-on-surface-muted bg-surface-1/50 rounded-2xl border border-hairline/80">
                <CheckCircle2 className="w-10 h-10 mx-auto mb-2 text-on-surface-muted" />
                <p className="font-semibold text-on-surface-variant">Keine Vorfälle im Klassenbuch verzeichnet.</p>
                <p className="text-sm text-on-surface-muted mt-1">Keine aktuellen Einträge in den letzten 14 Tagen.</p>
              </div>
            )
          ) : (
            <div className="space-y-2.5">
              {filteredEvents.map((event) => {
                const dateStr = String(event.date);
                const formattedDate =
                  dateStr.length === 8
                    ? `${dateStr.slice(6, 8)}.${dateStr.slice(4, 6)}.${dateStr.slice(0, 4)}`
                    : dateStr;

                const isYellow = event.text.includes('[Gelbe Karte]');
                const isRed = event.text.includes('[Rote Karte');
                const isTimeout = event.text.includes('[Time-Out]');

                return (
                  <div
                    key={event.id}
                    className="p-3.5 rounded-xl bg-surface-1 border border-hairline hover:border-hairline-strong transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isYellow && (
                          <span className="px-2 py-0.5 rounded bg-amber-500/20 text-caution text-2xs font-bold border border-amber-500/30">
                            🟨 Gelbe Karte (SMILE)
                          </span>
                        )}
                        {isRed && (
                          <span className="px-2 py-0.5 rounded bg-rose-500/20 text-critical text-2xs font-bold border border-rose-500/30">
                            🟥 Rote Karte (SMILE)
                          </span>
                        )}
                        {isTimeout && (
                          <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-purple text-2xs font-bold border border-indigo-500/30">
                            ⏱️ Time-Out (SMILE)
                          </span>
                        )}
                        {!isYellow && !isRed && !isTimeout && (
                          <span className="px-2 py-0.5 rounded bg-surface-2 text-on-surface-variant text-2xs font-semibold">
                            {event.categoryName || 'Klassenbuch'}
                          </span>
                        )}

                        <span className="text-sm font-bold text-on-surface">
                          {event.studentName || `Schüler #${event.studentId}`}
                        </span>

                        {event.className && (
                          <span className="text-2xs text-on-surface-muted bg-surface-2/60 px-1.5 py-0.2 rounded">
                            {event.className}
                          </span>
                        )}
                      </div>

                      <p className="text-sm text-on-surface-variant leading-relaxed">{event.text}</p>
                    </div>

                    <div className="text-left sm:text-right shrink-0">
                      <span className="text-sm font-mono text-on-surface-muted block">{formattedDate}</span>
                      {event.teacherName && (
                        <span className="text-2xs text-on-surface-muted">{event.teacherName}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* MODAL: WebUntis Personal Account Connect Wizard */}
      {isConnectModalOpen && (
        <WebUntisConnectModal
          isOpen={isConnectModalOpen}
          onClose={() => setIsConnectModalOpen(false)}
          accountStatus={accountStatus}
          onSuccess={() => {
            handleAccountModalUpdated(true);
          }}
          onDisconnected={() => {
            handleAccountModalUpdated(false);
          }}
        />
      )}

      {/* MODAL: Neuer Klassenbucheintrag */}
      {isNewEventModalOpen && (
        <Dialog
          onClose={() => setIsNewEventModalOpen(false)}
          labelledBy="webuntis-new-event-title"
          align="sheet"
          panelClassName="w-full max-w-lg rounded-2xl bg-surface-1 border border-hairline p-6 shadow-2xl space-y-4 animate-fade-in"
        >
            <div className="flex items-center justify-between border-b border-hairline pb-3">
              <h2 id="webuntis-new-event-title" className="flex items-center gap-2 text-on-surface font-bold">
                <ShieldAlert className="w-5 h-5 text-info" />
                <span>Neuer Klassenbucheintrag in WebUntis</span>
              </h2>
              <IconButton
                size="sm"
                variant="ghost"
                label="Schließen"
                onClick={() => setIsNewEventModalOpen(false)}
                className="text-on-surface-muted hover:text-on-surface"
              >
                <X className="w-4 h-4" />
              </IconButton>
            </div>

            {eventError && (
              <StatusBanner
                id={eventErrorId}
                tone="error"
                className="p-3 rounded-lg bg-rose-500/10 border-rose-500/20 text-critical"
              >
                {eventError}
              </StatusBanner>
            )}

            <form onSubmit={handleCreateEvent} className="space-y-4">
              {/* Pupil Selector */}
              <FormField
                label={`Schüler*in${eventTargetClass ? ` (${eventTargetClass.name})` : ''}:`}
                labelClassName="text-sm font-semibold text-on-surface-muted"
                error={pupilError ?? undefined}
                className="space-y-1.5"
              >
                <select
                  value={modalPupilId}
                  onChange={(e) => {
                    setModalPupilId(Number(e.target.value));
                    if (pupilError) setPupilError(null);
                  }}
                  disabled={loadingModalPupils}
                  aria-invalid={Boolean(pupilError || eventError) || undefined}
                  aria-describedby={eventError ? eventErrorId : undefined}
                  className="field w-full px-3 py-2 rounded-lg bg-surface-0 text-sm focus:border-sky-500 disabled:opacity-60"
                >
                  <option value={0}>
                    {loadingModalPupils ? '-- Schüler*innen werden geladen... --' : '-- Schüler*in auswählen --'}
                  </option>
                  {effectiveModalPupils.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName}
                    </option>
                  ))}
                </select>
              </FormField>

              {/* Category */}
              <FormField
                label="Kategorie:"
                labelClassName="text-sm font-semibold text-on-surface-muted"
                className="space-y-1.5"
              >
                <select
                  value={modalCategoryId}
                  onChange={(e) => setModalCategoryId(Number(e.target.value))}
                  className="field w-full px-3 py-2 rounded-lg bg-surface-0 text-sm focus:border-sky-500"
                >
                  <option value={2}>Verhalten (Disziplinar)</option>
                  <option value={3}>Sonstiges</option>
                </select>
              </FormField>

              {/* Text */}
              <FormField
                label="Beschreibung / Vorfall:"
                labelClassName="text-sm font-semibold text-on-surface-muted"
                error={textError ?? undefined}
                className="space-y-1.5"
              >
                <textarea
                  rows={4}
                  value={modalText}
                  onChange={(e) => {
                    setModalText(e.target.value);
                    if (textError) setTextError(null);
                  }}
                  placeholder="Beschreibung des Vorfalls im Unterricht..."
                  aria-invalid={Boolean(textError || eventError) || undefined}
                  aria-describedby={eventError ? eventErrorId : undefined}
                  className="field w-full px-3 py-2 rounded-lg bg-surface-0 text-sm focus:border-sky-500"
                />
              </FormField>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-hairline">
                <button
                  type="button"
                  onClick={() => setIsNewEventModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-on-surface-muted hover:text-on-surface hover:bg-surface-2 transition"
                >
                  Abbrechen
                </button>
                <Button
                  type="submit"
                  variant="info"
                  size="sm"
                  disabled={submittingEvent}
                  className="px-4 py-2 rounded-xl gap-1.5"
                >
                  {submittingEvent ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>In WebUntis eintragen</span>
                </Button>
              </div>
            </form>
        </Dialog>
      )}
    </div>
  );
}
