import { Clock, GraduationCap } from 'lucide-react';
import { Chip, StatusIndicator } from '../../components/ui';
import type { SchoolClass, TimetableLesson } from '../../types';
import {
  isMatchingTimetableLesson,
  resolveLessonClassId,
  type TimetableSnapshot,
} from '../helpers';

export interface ClassNavBarProps {
  classes: SchoolClass[];
  selectedClassId: number | null;
  currentClass: SchoolClass | null;
  pupilCount: number;
  currentLessonClassName?: string | null;
  /** Full timetable snapshot from GET /api/timetable/current for the "Heute" strip. */
  timetableSnapshot?: TimetableSnapshot | null;
  /** School-wide "Alle Klassen" view is allowed and offered as a pill. */
  schoolWide?: boolean;
  allActive?: boolean;
  allTitle?: string;
  onSelectAll?: () => void;
  isViewingClass?: boolean;
  onSelectClass: (classId: number) => void;
}

function getLessonText(lesson: TimetableLesson): {
  className: string;
  subjectCode: string;
  room: string | null;
} {
  const className = (lesson.className || lesson.class_name || '').trim();
  const subjectCode = (lesson.subjectCode || lesson.subject_code || '').trim();
  const room = lesson.room?.trim() ? lesson.room.trim() : null;
  return { className, subjectCode, room };
}

/**
 * Always-visible class switcher bar in the sticky header — the single place to
 * switch classes (the old header dropdown was removed in the redesign).
 * Active pill uses the accent token so it stays readable in light mode.
 *
 * When the signed-in teacher has lessons today, renders a compact second row
 * ("Heute" strip) with one-tap lesson chips across both mobile and desktop widths.
 */
export function ClassNavBar({
  classes,
  selectedClassId,
  currentClass,
  pupilCount,
  currentLessonClassName,
  timetableSnapshot,
  schoolWide = false,
  allActive = false,
  allTitle = 'Alle Klassen: Schülerstatus schulweit sehen und Karten vergeben',
  onSelectAll,
  isViewingClass = true,
  onSelectClass,
}: ClassNavBarProps) {
  const todayLessons =
    timetableSnapshot?.isTeacher === true && Array.isArray(timetableSnapshot.todayLessons)
      ? timetableSnapshot.todayLessons
      : [];
  const showTodayStrip = todayLessons.length > 0;
  const activePeriod = timetableSnapshot?.period ?? null;
  const currentLesson = timetableSnapshot?.currentLesson ?? null;
  const nextLesson = timetableSnapshot?.nextLesson ?? null;
  const currentLessonResolvedClassId = resolveLessonClassId(currentLesson, classes);
  const nextLessonResolvedClassId = resolveLessonClassId(nextLesson, classes);

  return (
    <nav
      aria-label="Klassenauswahl"
      data-tour="rating-classes"
      className="bg-surface-1/95 backdrop-blur-md border-b border-hairline px-3 sm:px-6 py-1.5 flex flex-col gap-1.5 shadow-xs"
    >
      {/* Row 1: Class Pills & Pupil Count */}
      <div className="min-h-[44px] flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto no-scrollbar">
          {classes.map((cls) => {
            const isSelected = isViewingClass && selectedClassId === cls.id;
            const subs = cls.mySubjects || [];
            const hasOwnClass = subs.length > 0 || Boolean(cls.isKv);
            const isCurrentLesson = Boolean(
              currentLessonClassName && cls.name === currentLessonClassName,
            );

            return (
              <button
                key={cls.id}
                type="button"
                onClick={() => onSelectClass(cls.id)}
                aria-current={isSelected ? 'true' : undefined}
                title={
                  isCurrentLesson
                    ? `Klasse ${cls.name} — Aktuelle Unterrichtsstunde`
                    : hasOwnClass
                      ? `Klasse ${cls.name} — eigene Klasse`
                      : `Klasse ${cls.name}`
                }
                className={`pressable focus-ring min-h-[44px] min-w-[44px] justify-center px-3 py-1.5 rounded-full text-sm font-bold transition flex items-center gap-1.5 shrink-0 ${
                  isSelected
                    ? 'bg-accent text-on-accent shadow-sm'
                    : hasOwnClass || isCurrentLesson
                      ? 'bg-surface-2 hover:bg-surface-bright text-on-surface border border-accent/40 shadow-xs'
                      : 'bg-surface-0/70 hover:bg-surface-2 text-on-surface-variant border border-hairline/70'
                }`}
              >
                {isCurrentLesson && (
                  <StatusIndicator
                    tone={isSelected ? 'inherit' : 'success'}
                    icon={<Clock className="w-3.5 h-3.5 motion-safe:animate-pulse-soft" />}
                    label="Aktuelle Stunde"
                    labelVisibility="sr-only"
                    title="Aktuelle Stunde"
                    className={isSelected ? 'text-on-accent' : undefined}
                  />
                )}
                <span className="tracking-tight">{cls.name}</span>
                {subs.length > 0 ? (
                  <span className="flex items-center gap-1">
                    {subs.map((s) => (
                      <span
                        key={s.code}
                        title={s.name}
                        className={`text-2xs px-1.5 py-0.5 rounded-md font-bold tracking-wide ${
                          isSelected
                            ? 'bg-on-accent/15 text-on-accent'
                            : s.isCoreSmile
                              ? 'bg-accent/15 text-accent border border-accent/30'
                              : 'bg-info/15 text-info border border-info/30'
                        }`}
                      >
                        {s.code}
                      </span>
                    ))}
                  </span>
                ) : cls.isKv ? (
                  isSelected ? (
                    <span className="text-2xs px-1.5 py-0.5 rounded-md font-bold bg-on-accent/15 text-on-accent">
                      KV
                    </span>
                  ) : (
                    <Chip tone="purple" className="px-1.5 rounded-md">
                      KV
                    </Chip>
                  )
                ) : null}
              </button>
            );
          })}

          {schoolWide && onSelectAll && (
            <>
              {classes.length > 0 && (
                <div className="w-px h-5 bg-hairline mx-0.5 shrink-0" aria-hidden="true" />
              )}
              <button
                type="button"
                onClick={onSelectAll}
                aria-current={allActive ? 'true' : undefined}
                title={allTitle}
                className={`pressable focus-ring min-h-[44px] px-3 py-1.5 rounded-full text-sm font-bold transition flex items-center gap-1.5 shrink-0 ${
                  allActive
                    ? 'bg-info text-surface-lowest shadow-sm'
                    : 'bg-surface-2 hover:bg-surface-bright text-on-surface border border-info/40 shadow-xs'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Alle Klassen</span>
              </button>
            </>
          )}
        </div>

        {currentClass && isViewingClass && (
          <div className="hidden md:flex items-center shrink-0">
            <span className="text-2xs text-on-surface-variant font-medium tabular whitespace-nowrap">
              {pupilCount} Schüler*innen
            </span>
          </div>
        )}
      </div>

      {/* Row 2: Interactive "Heute" Daily Schedule Strip (always visible on mobile & desktop) */}
      {showTodayStrip && (
        <section
          aria-label="Heutiger Stundenplan"
          data-testid="today-schedule-strip"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-1 border-t border-hairline/60"
        >
          <div className="inline-flex items-center gap-1.5 text-2xs font-semibold text-on-surface-variant shrink-0 pr-0.5">
            <Clock className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
            <span>Heute</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {todayLessons.map((lesson) => {
              const { className, subjectCode, room } = getLessonText(lesson);
              const lessonKey =
                lesson.id !== undefined
                  ? String(lesson.id)
                  : `${lesson.period}-${subjectCode}-${className}`;
              const targetClassId = resolveLessonClassId(lesson, classes);
              const isCurrent = isMatchingTimetableLesson(lesson, currentLesson);
              const isNext = !isCurrent && isMatchingTimetableLesson(lesson, nextLesson);
              const matchesSelectedClass =
                isViewingClass && targetClassId !== null && selectedClassId === targetClassId;
              const isSelected =
                matchesSelectedClass &&
                (currentLessonResolvedClassId === selectedClassId
                  ? isCurrent
                  : nextLessonResolvedClassId === selectedClassId
                    ? isNext
                    : true);
              const isPast =
                !isCurrent && !isNext && activePeriod !== null && lesson.period < activePeriod;
              const isClickable = targetClassId !== null;
              const summaryText = `${lesson.period}. Std · ${subjectCode} ${className}`
                .replace(/\s+/g, ' ')
                .trim();

              return (
                <button
                  key={lessonKey}
                  type="button"
                  disabled={!isClickable}
                  onClick={() => {
                    if (targetClassId !== null) {
                      onSelectClass(targetClassId);
                    }
                  }}
                  aria-current={isSelected ? 'true' : undefined}
                  title={
                    isCurrent
                      ? `${summaryText} — Aktuelle Stunde${room ? ` (Raum ${room})` : ''}`
                      : isNext
                        ? `${summaryText} — Nächste Stunde${room ? ` (Raum ${room})` : ''}`
                        : `${summaryText}${room ? ` (Raum ${room})` : ''}`
                  }
                  className={`pressable focus-ring min-h-[44px] px-3 py-1.5 rounded-xl text-xs transition inline-flex items-center gap-2 shrink-0 ${
                    isSelected
                      ? 'bg-surface-2 text-on-surface border border-accent shadow-xs font-semibold'
                      : isCurrent
                        ? 'bg-surface-2 hover:bg-surface-bright text-on-surface border border-accent/60 shadow-xs font-semibold'
                        : isNext
                          ? 'bg-surface-2/80 hover:bg-surface-2 text-on-surface border border-info/40 font-medium'
                          : isPast
                            ? 'bg-surface-0/50 hover:bg-surface-2 text-on-surface-variant border border-hairline/60 font-medium'
                            : 'bg-surface-0/80 hover:bg-surface-2 text-on-surface-variant hover:text-on-surface border border-hairline/80 font-medium'
                  } ${!isClickable ? 'cursor-default bg-surface-0/40 text-on-surface-variant border-hairline/50' : ''}`}
                >
                  {isCurrent && (
                    <span
                      className="w-2 h-2 rounded-full bg-positive shrink-0 motion-safe:animate-pulse-soft"
                      aria-hidden="true"
                    />
                  )}
                  <span className="tabular whitespace-nowrap">
                    {summaryText}
                    {isCurrent ? ' · Jetzt' : ''}
                  </span>
                  {isNext && (
                    <span className="px-2 py-0.5 rounded-full bg-info/15 text-info text-2xs font-bold tracking-wide whitespace-nowrap">
                      Nächste
                    </span>
                  )}
                  {room && (
                    <span className="px-2 py-0.5 rounded-full bg-surface-1 text-on-surface-variant border border-hairline/80 text-2xs font-medium whitespace-nowrap">
                      Raum {room}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </nav>
  );
}
