import type { getCurrentTimetable } from '../services/api';
import type { SchoolClass, User } from '../types';

export type TimetableSnapshot = Awaited<ReturnType<typeof getCurrentTimetable>>;

/** Hides the 'LW' placeholder class and classes with a non-positive grade. */
export function isOpenableClass(cls: any): boolean {
  return cls.name !== 'LW' && (cls.grade === undefined || cls.grade > 0);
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

  if (currentClassName && currentClassName !== 'LW') {
    const matched = validClasses.find((c: any) => c.name === currentClassName);
    return matched ? matched.id : fallbackId;
  }
  if (nextClassName && nextClassName !== 'LW') {
    const matched = validClasses.find((c: any) => c.name === nextClassName);
    return matched ? matched.id : fallbackId;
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
