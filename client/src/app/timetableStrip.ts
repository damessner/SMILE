import { isOpenableClass, type TimetableSnapshot } from './helpers';
import type { SchoolClass } from '../types';

export interface TimetableLessonItem {
  id?: number;
  classId?: number;
  class_id?: number;
  className?: string;
  class_name?: string;
  subjectCode?: string;
  subject_code?: string;
  subjectName?: string;
  subject_name?: string;
  room?: string | null;
  dayOfWeek?: number;
  day_of_week?: number;
  period: number;
}

export type TimetableLessonState = 'active' | 'next' | 'past' | 'upcoming';

export type TimetableChipAction =
  | { kind: 'class'; classId: number }
  | { kind: 'lw' }
  | { kind: 'disabled' };

export interface TimetableStripChip {
  key: string;
  period: number;
  subjectCode: string;
  className: string;
  room: string | null;
  label: string;
  state: TimetableLessonState;
  action: TimetableChipAction;
  isSelected: boolean;
  isScrollTarget: boolean;
  ariaLabel: string;
  title: string;
}

function readClassName(lesson: TimetableLessonItem | null | undefined): string {
  return (lesson?.className ?? lesson?.class_name ?? '').trim();
}

function readClassId(lesson: TimetableLessonItem | null | undefined): number | null {
  const id = lesson?.classId ?? lesson?.class_id;
  return typeof id === 'number' && Number.isFinite(id) ? id : null;
}

function readSubjectCode(lesson: TimetableLessonItem | null | undefined): string {
  return (lesson?.subjectCode ?? lesson?.subject_code ?? '').trim();
}

function readRoom(lesson: TimetableLessonItem | null | undefined): string | null {
  const raw = lesson?.room?.trim();
  return raw ? raw : null;
}

function matchesTargetLesson(
  lesson: TimetableLessonItem,
  target: TimetableLessonItem | null | undefined,
  fallbackPeriod?: number,
): boolean {
  if (!target) return false;
  if (typeof lesson.id === 'number' && typeof target.id === 'number') {
    return lesson.id === target.id;
  }
  const targetPeriod = typeof target.period === 'number' ? target.period : fallbackPeriod;
  const lessonClass = readClassName(lesson);
  const targetClass = readClassName(target);
  if (targetPeriod !== undefined && lesson.period !== targetPeriod) {
    return false;
  }
  if (targetClass && lessonClass !== targetClass) {
    return false;
  }
  const lessonSubject = readSubjectCode(lesson);
  const targetSubject = readSubjectCode(target);
  if (targetPeriod === undefined && targetSubject && lessonSubject !== targetSubject) {
    return false;
  }
  return true;
}

export function formatTimetableChipLabel(lesson: TimetableLessonItem): string {
  const subjectCode = readSubjectCode(lesson);
  const className = readClassName(lesson);
  const room = readRoom(lesson);
  const subjectAndClass =
    subjectCode && className && subjectCode.toUpperCase() === className.toUpperCase()
      ? className
      : [subjectCode, className].filter(Boolean).join(' ');
  const parts = [`${lesson.period}. Std`];
  if (subjectAndClass) parts.push(subjectAndClass);
  if (room) parts.push(room);
  return parts.join(' · ');
}

function resolveLessonAction(
  lesson: TimetableLessonItem,
  classes: SchoolClass[],
): TimetableChipAction {
  const className = readClassName(lesson);
  if (className.toUpperCase() === 'LW') {
    return { kind: 'lw' };
  }

  const lessonClassId = readClassId(lesson);
  const matched =
    (lessonClassId !== null
      ? classes.find((cls) => cls.id === lessonClassId && isOpenableClass(cls))
      : undefined) ??
    (className
      ? classes.find((cls) => cls.name === className && isOpenableClass(cls))
      : undefined);

  if (matched) {
    return { kind: 'class', classId: matched.id };
  }
  return { kind: 'disabled' };
}

/**
 * Builds the ordered list of interactive chips for the "Heute" timetable strip
 * from the existing `GET /api/timetable/current` response.
 */
export function buildTodayTimetableChips(
  timetable: TimetableSnapshot | null | undefined,
  classes: SchoolClass[],
  selectedClassId: number | null,
  isViewingClass: boolean,
  isViewingLw: boolean,
): TimetableStripChip[] {
  const rawLessons = Array.isArray(timetable?.todayLessons)
    ? (timetable.todayLessons as TimetableLessonItem[])
    : [];
  if (rawLessons.length === 0) return [];

  const sorted = [...rawLessons].sort((a, b) => a.period - b.period);
  const currentPeriod = typeof timetable?.period === 'number' ? timetable.period : null;
  const currentLesson = (timetable?.currentLesson ?? null) as TimetableLessonItem | null;
  const nextLesson = (timetable?.nextLesson ?? null) as TimetableLessonItem | null;

  let activeIndex = -1;
  if (currentLesson) {
    activeIndex = sorted.findIndex((lesson) =>
      matchesTargetLesson(lesson, currentLesson, currentPeriod ?? undefined),
    );
  }

  let nextIndex = -1;
  if (nextLesson) {
    nextIndex = sorted.findIndex((lesson, index) => {
      if (index === activeIndex) return false;
      if (typeof nextLesson.period === 'number') {
        return matchesTargetLesson(lesson, nextLesson);
      }
      if (currentPeriod !== null && lesson.period <= currentPeriod) {
        return false;
      }
      return matchesTargetLesson(lesson, nextLesson);
    });
  }

  const scrollTargetIndex = activeIndex >= 0 ? activeIndex : nextIndex;

  return sorted.map((lesson, index) => {
    const subjectCode = readSubjectCode(lesson);
    const className = readClassName(lesson);
    const room = readRoom(lesson);
    const label = formatTimetableChipLabel(lesson);
    const action = resolveLessonAction(lesson, classes);

    let state: TimetableLessonState;
    if (index === activeIndex) {
      state = 'active';
    } else if (index === nextIndex) {
      state = 'next';
    } else if (currentPeriod !== null && lesson.period < currentPeriod) {
      state = 'past';
    } else {
      state = 'upcoming';
    }

    const isSelected =
      (action.kind === 'class' && isViewingClass && selectedClassId === action.classId) ||
      (action.kind === 'lw' && isViewingLw);

    const statusDescription =
      state === 'active'
        ? 'Aktuelle Stunde'
        : state === 'next'
        ? 'Nächste Stunde'
        : state === 'past'
        ? 'Bereits vorbei'
        : 'Spätere Stunde';

    const targetDescription =
      action.kind === 'lw'
        ? 'Lernwerkstatt öffnen'
        : action.kind === 'disabled'
        ? 'Klasse nicht in deiner Klassenliste'
        : `Zu Klasse ${className} wechseln`;

    const ariaParts = [
      `${lesson.period}. Stunde`,
      subjectCode ? `Fach ${subjectCode}` : null,
      className ? (action.kind === 'lw' ? 'Lernwerkstatt' : `Klasse ${className}`) : null,
      room ? `Raum ${room}` : null,
      statusDescription,
      isSelected ? 'aktuell ausgewählt' : null,
      action.kind === 'disabled' ? 'nicht auswählbar' : null,
    ].filter(Boolean);

    const key =
      typeof lesson.id === 'number'
        ? `lesson-${lesson.id}`
        : `lesson-${lesson.period}-${className}-${subjectCode}-${index}`;

    return {
      key,
      period: lesson.period,
      subjectCode,
      className,
      room,
      label,
      state,
      action,
      isSelected,
      isScrollTarget: index === scrollTargetIndex,
      ariaLabel: ariaParts.join(', '),
      title: `${label} — ${statusDescription} (${targetDescription})`,
    };
  });
}
