import type { SchoolClass, TimetableLesson, TimetableResponse, User } from '../types';

export type TimetableSnapshot = TimetableResponse;

/** Hides the 'LW' placeholder class and classes with a non-positive grade. */
export function isOpenableClass(cls: any): boolean {
  return cls.name !== 'LW' && (cls.grade === undefined || cls.grade > 0);
}

/**
 * Resolves a timetable lesson's class ID against the teacher's openable classes.
 * Prefers `lesson.classId` (or `class_id`) when valid, falling back to a `className` match.
 */
export function resolveLessonClassId(
  lesson: TimetableLesson | null | undefined,
  classes: SchoolClass[],
): number | null {
  if (!lesson) return null;
  const rawId = lesson.classId ?? lesson.class_id;
  if (typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0) {
    if (classes.length === 0 || classes.some((c) => c.id === rawId)) {
      return rawId;
    }
  }
  const className = lesson.className || lesson.class_name;
  if (className && className !== 'LW') {
    const matched = classes.find((c) => c.name === className);
    if (matched) return matched.id;
  }
  return null;
}

/**
 * Checks whether two timetable lesson entries represent the same scheduled lesson.
 */
export function isMatchingTimetableLesson(
  a: TimetableLesson | null | undefined,
  b: TimetableLesson | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a.id !== undefined && b.id !== undefined) {
    return a.id === b.id;
  }
  const aClass = a.className || a.class_name || '';
  const bClass = b.className || b.class_name || '';
  const aSubject = a.subjectCode || a.subject_code || '';
  const bSubject = b.subjectCode || b.subject_code || '';
  return a.period === b.period && aClass === bClass && aSubject === bSubject;
}

/**
 * Computes milliseconds until the next bell-boundary refresh after `periodInfo.end`.
 *
 * The server's `currentPeriod()` treats `endMin` as inclusive (e.g. a period ending at
 * `10:35` remains active through `10:35:59`), so the boundary flips at `end + 1 minute`
 * plus a 1-second margin (`10:36:01`). Returns `null` when outside school hours or when
 * the boundary has already passed, avoiding tight refresh loops.
 */
export function computeNextBellRefreshDelayMs(
  snapshot: TimetableSnapshot | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!snapshot || snapshot.isSchoolHours === false) return null;
  const endStr = snapshot.periodInfo?.end;
  if (!endStr) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(endStr.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

  const boundary = new Date(now.getTime());
  boundary.setHours(hours, minutes + 1, 1, 0);
  const delayMs = boundary.getTime() - now.getTime();
  if (delayMs <= 0) return null;
  return delayMs;
}

/**
 * Picks the class to open from the current/next lesson. Falls back to `fallbackId`
 * when the timetable names no usable class; the core-class fallback applies only when
 * neither the current nor the next lesson names one.
 */
export function pickTimetableClassId(
  validClasses: SchoolClass[],
  tt: TimetableSnapshot,
  fallbackId: number | null,
): number | null {
  const currentClassName = tt.currentLesson?.className || tt.currentLesson?.class_name;
  const nextClassName = tt.nextLesson?.className || tt.nextLesson?.class_name;

  if (tt.currentLesson && currentClassName !== 'LW') {
    const matchedId = resolveLessonClassId(tt.currentLesson, validClasses);
    return matchedId ?? fallbackId;
  }
  if (tt.nextLesson && nextClassName !== 'LW') {
    const matchedId = resolveLessonClassId(tt.nextLesson, validClasses);
    return matchedId ?? fallbackId;
  }
  const coreClass = validClasses.find((c: any) => c.canAccessRaster);
  return coreClass ? coreClass.id : fallbackId;
}

/**
 * School leadership = Schulleitung (SLC, MED) plus the system administrator.
 *
 * This is the gate for the conference mode and the escalation dashboard. Both
 * must derive from this single definition so the badge and the modal agree.
 *
 * Mirrors the server predicate exactly (guards.ts `isHeadmasterUser`): admin
 * role, or a linked teacher row whose short name is SLC/MED, and never a
 * pupil-role account. The previous username fallback granted the leadership
 * UI to any account merely *named* MED/SLC, which the server would refuse.
 */
export function isSchoolLeadershipUser(user: User | null): boolean {
  if (!user || user.role === 'pupil') return false;
  if (user.role === 'admin') return true;
  const teacherShort = user.teacher?.shortName?.trim().toUpperCase();
  return teacherShort === 'MED' || teacherShort === 'SLC';
}

export function getActiveSubjectCode(currentClass: SchoolClass | null): string {
  // Deliberately empty, not 'D'. A caller without a teaching assignment in this class has
  // no subject to write into, and the old `|| 'D'` fallback turned "no subject" into a
  // Deutsch evaluation that nobody chose. Callers must handle the empty string as
  // "cannot write" rather than as a licence to guess.
  return currentClass?.mySubjects?.[0]?.code || '';
}

/**
 * Whether the caller may write `subjectCode` (or the active subject) in the current class.
 * `canRateCurrentClass` must already combine the roster and live-sync verdicts.
 */
export function canWriteSubjectInClass(
  currentClass: SchoolClass | null,
  canRateCurrentClass: boolean,
  isHeadmaster: boolean,
  subjectCode?: string,
): boolean {
  if (!canRateCurrentClass) return false;
  const requestedSubject = subjectCode || getActiveSubjectCode(currentClass);
  // Every rating belongs to a subject. Without one there is nothing to authorise, whoever
  // the caller is, so refuse before the leadership exception can answer "yes".
  if (!requestedSubject) return false;
  if (isHeadmaster) return true;
  return currentClass?.mySubjects?.some((subject) => subject.code === requestedSubject) === true;
}

export function buildBackupFileName(now: Date): string {
  return `smile-backup-${now.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
}
