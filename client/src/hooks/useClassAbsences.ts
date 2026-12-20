import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WEBUNTIS_ACCOUNT_CHANGED_EVENT } from '../app/hooks/useWebUntisOutbox';
import { localDateKey } from '../components/schulalltag/dateHelpers';
import { getWebUntisAbsences, type WebUntisAbsenceItem } from '../services/api';

export type ClassAbsencesStatus = 'idle' | 'loading' | 'loaded' | 'disconnected' | 'unavailable';

export interface ActivePupilAbsence {
  studentId: number;
  absence: WebUntisAbsenceItem;
  timeRangeLabel: string | null;
  excused: boolean;
  reason?: string;
}

const ABSENCE_CLOCK_TICK_MS = 60_000;
const EMPTY_ABSENCES: WebUntisAbsenceItem[] = [];

/**
 * Parses WebUntis startTime / endTime values into minutes since midnight (0..1440).
 * Supports both JSON-RPC padded strings ("0800", "755") and REST strings
 * ("08:00", "08:00:00", or ISO datetimes like "2026-12-11T08:00:00").
 */
export function parseAbsenceTimeToMinutes(
  value: string | number | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const timePart = raw.includes('T') ? raw.slice(raw.indexOf('T') + 1) : raw;

  const colonMatch = /^(\d{1,2}):(\d{2})(?::\d{2})?/.exec(timePart);
  if (colonMatch) {
    const hours = Number(colonMatch[1]);
    const minutes = Number(colonMatch[2]);
    if (hours === 24 && minutes === 0) return 1440;
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return hours * 60 + minutes;
    }
    return null;
  }

  const digitsMatch = /^(\d{3,4})$/.exec(timePart);
  if (digitsMatch?.[1]) {
    const padded = digitsMatch[1].padStart(4, '0');
    const hours = Number(padded.slice(0, 2));
    const minutes = Number(padded.slice(2, 4));
    if (hours === 24 && minutes === 0) return 1440;
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return hours * 60 + minutes;
    }
    return null;
  }

  return null;
}

export function formatMinutesAsClock(minutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.floor(minutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatAbsenceTime(value: string | number | null | undefined): string | null {
  const minutes = parseAbsenceTimeToMinutes(value);
  if (minutes === null) return null;
  return formatMinutesAsClock(minutes);
}

function isIsoDateOnly(value: string | undefined): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * Evaluates whether a WebUntis absence record covers the given local date/time.
 */
export function isAbsenceActiveAt(absence: WebUntisAbsenceItem, now: Date = new Date()): boolean {
  const todayKey = localDateKey(now);
  if (isIsoDateOnly(absence.startDate) && todayKey < absence.startDate) return false;
  if (isIsoDateOnly(absence.endDate) && todayKey > absence.endDate) return false;

  const startMin = parseAbsenceTimeToMinutes(absence.startTime);
  const endMin = parseAbsenceTimeToMinutes(absence.endTime);

  // Missing/unparseable timestamps or 00:00-00:00 represent an all-day absence.
  if (startMin === null && endMin === null) return true;
  if (startMin === 0 && endMin === 0) return true;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (startMin !== null && endMin !== null) {
    if (endMin < startMin) return false;
    return nowMinutes >= startMin && nowMinutes <= endMin;
  }
  if (startMin !== null) return nowMinutes >= startMin;
  return nowMinutes <= (endMin as number);
}

/**
 * Indexes currently active absences by `studentId` (which equals `pupil.id`).
 * When a student has multiple overlapping active records, merges their visible
 * window to the widest active span.
 */
export function buildActiveAbsenceMap(
  absences: readonly WebUntisAbsenceItem[],
  now: Date = new Date(),
): Map<number, ActivePupilAbsence> {
  const byStudent = new Map<
    number,
    {
      absence: WebUntisAbsenceItem;
      startMin: number | null;
      endMin: number | null;
      excused: boolean;
      reason?: string;
    }
  >();

  for (const item of absences) {
    if (typeof item.studentId !== 'number' || !Number.isFinite(item.studentId)) continue;
    if (!isAbsenceActiveAt(item, now)) continue;

    const startMin = parseAbsenceTimeToMinutes(item.startTime);
    const endMin = parseAbsenceTimeToMinutes(item.endTime);
    const isZeroAllDay = startMin === 0 && endMin === 0;
    const effectiveStart = isZeroAllDay ? null : startMin;
    const effectiveEnd = isZeroAllDay ? null : endMin;

    const existing = byStudent.get(item.studentId);
    if (!existing) {
      byStudent.set(item.studentId, {
        absence: item,
        startMin: effectiveStart,
        endMin: effectiveEnd,
        excused: Boolean(item.excused),
        reason: item.reason?.trim() || undefined,
      });
    } else {
      existing.startMin =
        existing.startMin !== null && effectiveStart !== null
          ? Math.min(existing.startMin, effectiveStart)
          : (existing.startMin ?? effectiveStart);
      existing.endMin =
        existing.endMin !== null && effectiveEnd !== null
          ? Math.max(existing.endMin, effectiveEnd)
          : (existing.endMin ?? effectiveEnd);
      existing.excused = existing.excused || Boolean(item.excused);
      if (!existing.reason && item.reason?.trim()) {
        existing.reason = item.reason.trim();
      }
    }
  }

  const result = new Map<number, ActivePupilAbsence>();
  for (const [studentId, entry] of byStudent.entries()) {
    let timeRangeLabel: string | null = null;
    if (entry.startMin !== null && entry.endMin !== null) {
      timeRangeLabel = `${formatMinutesAsClock(entry.startMin)}–${formatMinutesAsClock(entry.endMin)}`;
    } else if (entry.startMin !== null) {
      timeRangeLabel = `ab ${formatMinutesAsClock(entry.startMin)}`;
    } else if (entry.endMin !== null) {
      timeRangeLabel = `bis ${formatMinutesAsClock(entry.endMin)}`;
    }
    result.set(studentId, {
      studentId,
      absence: entry.absence,
      timeRangeLabel,
      excused: entry.excused,
      reason: entry.reason,
    });
  }

  return result;
}

function isWebUntisNotConnectedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: unknown; code?: unknown };
  return candidate.status === 409 || candidate.code === 'WEBUNTIS_NOT_CONNECTED';
}

export interface UseClassAbsencesResult {
  absences: WebUntisAbsenceItem[];
  activeAbsenceByPupilId: Map<number, ActivePupilAbsence>;
  status: ClassAbsencesStatus;
  refresh: () => Promise<void>;
}

/**
 * Fetches today's WebUntis absences for the active class in parallel and fails open
 * on 409 WEBUNTIS_NOT_CONNECTED or upstream/network errors so classroom triage is
 * never blocked.
 */
export function useClassAbsences(classId: number | null): UseClassAbsencesResult {
  const [absences, setAbsences] = useState<WebUntisAbsenceItem[]>(EMPTY_ABSENCES);
  const [status, setStatus] = useState<ClassAbsencesStatus>('idle');
  const [clockTick, setClockTick] = useState(() => Date.now());
  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async (targetClassId: number | null) => {
    const seq = ++reqSeqRef.current;
    if (!targetClassId) {
      setAbsences(EMPTY_ABSENCES);
      setStatus('idle');
      return;
    }

    setStatus('loading');
    try {
      const res = await getWebUntisAbsences(localDateKey(), targetClassId);
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      const items =
        Array.isArray(res?.absences) && res.absences.length > 0 ? res.absences : EMPTY_ABSENCES;
      setAbsences(items);
      setClockTick(Date.now());
      setStatus('loaded');
    } catch (err) {
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      setAbsences(EMPTY_ABSENCES);
      setStatus(isWebUntisNotConnectedError(err) ? 'disconnected' : 'unavailable');
    }
  }, []);

  useEffect(() => {
    setAbsences(EMPTY_ABSENCES);
    void load(classId);
  }, [classId, load]);

  useEffect(() => {
    const handleAccountChanged = () => {
      void load(classId);
    };
    window.addEventListener(WEBUNTIS_ACCOUNT_CHANGED_EVENT, handleAccountChanged);
    return () => {
      window.removeEventListener(WEBUNTIS_ACCOUNT_CHANGED_EVENT, handleAccountChanged);
    };
  }, [classId, load]);

  // Keep active absence windows up to date while absences are loaded for this class.
  useEffect(() => {
    if (absences.length === 0) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setClockTick(Date.now());
      }
    };

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') {
        return;
      }
      setClockTick(Date.now());
    }, ABSENCE_CLOCK_TICK_MS);

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(timer);
    };
  }, [absences.length]);

  const activeAbsenceByPupilId = useMemo(
    () => buildActiveAbsenceMap(absences, new Date(clockTick)),
    [absences, clockTick],
  );

  const refresh = useCallback(async () => {
    await load(classId);
  }, [classId, load]);

  return {
    absences,
    activeAbsenceByPupilId,
    status,
    refresh,
  };
}

/**
 * Fetches today's school-wide WebUntis absences (caller-scoped, no classId) in parallel
 * and fails open on 409 WEBUNTIS_NOT_CONNECTED or upstream/network errors so Alle Klassen
 * rendering is never blocked.
 */
export function useSchoolAbsences(enabled: boolean): UseClassAbsencesResult {
  const [absences, setAbsences] = useState<WebUntisAbsenceItem[]>(EMPTY_ABSENCES);
  const [status, setStatus] = useState<ClassAbsencesStatus>('idle');
  const [clockTick, setClockTick] = useState(() => Date.now());
  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async (isEnabled: boolean) => {
    const seq = ++reqSeqRef.current;
    if (!isEnabled) {
      setAbsences(EMPTY_ABSENCES);
      setStatus('idle');
      return;
    }

    setStatus('loading');
    try {
      const res = await getWebUntisAbsences(localDateKey());
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      const items =
        Array.isArray(res?.absences) && res.absences.length > 0 ? res.absences : EMPTY_ABSENCES;
      setAbsences(items);
      setClockTick(Date.now());
      setStatus('loaded');
    } catch (err) {
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      setAbsences(EMPTY_ABSENCES);
      setStatus(isWebUntisNotConnectedError(err) ? 'disconnected' : 'unavailable');
    }
  }, []);

  useEffect(() => {
    void load(enabled);
  }, [enabled, load]);

  useEffect(() => {
    if (absences.length === 0) return;
    const timer = window.setInterval(() => {
      setClockTick(Date.now());
    }, ABSENCE_CLOCK_TICK_MS);
    return () => window.clearInterval(timer);
  }, [absences.length]);

  const activeAbsenceByPupilId = useMemo(
    () => buildActiveAbsenceMap(absences, new Date(clockTick)),
    [absences, clockTick],
  );

  const refresh = useCallback(async () => {
    await load(enabled);
  }, [enabled, load]);

  return {
    absences,
    activeAbsenceByPupilId,
    status,
    refresh,
  };
}
