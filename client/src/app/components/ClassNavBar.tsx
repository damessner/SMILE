import { useEffect, useMemo, useRef } from 'react';
import { Clock, GraduationCap } from 'lucide-react';
import { Chip, StatusIndicator } from '../../components/ui';
import type { SchoolClass } from '../../types';
import type { TimetableSnapshot } from '../helpers';
import { buildTodayTimetableChips, type TimetableStripChip } from '../timetableStrip';

export interface ClassNavBarProps {
  classes: SchoolClass[];
  selectedClassId: number | null;
  currentClass: SchoolClass | null;
  pupilCount: number;
  currentLessonClassName?: string | null;
  /** Full timetable snapshot from GET /api/timetable/current for the interactive Heute strip. */
  timetableSnapshot?: TimetableSnapshot | null;
  /** School-wide "Alle Klassen" view is allowed and offered as a pill. */
  schoolWide?: boolean;
  allActive?: boolean;
  allTitle?: string;
  onSelectAll?: () => void;
  isViewingClass?: boolean;
  isViewingLw?: boolean;
  onSelectLw?: () => void;
  onSelectClass: (classId: number) => void;
}

function lessonChipClassName(chip: TimetableStripChip): string {
  const base =
    'focus-ring min-h-[44px] h-11 shrink-0 px-3.5 rounded-full text-sm transition flex items-center gap-2 tabular-nums whitespace-nowrap';

  if (chip.action.kind === 'disabled') {
    if (chip.state === 'active') {
      return `${base} bg-surface-2 border border-accent text-on-surface-muted font-medium cursor-not-allowed`;
    }
    if (chip.state === 'next') {
      return `${base} bg-surface-2 border border-info text-on-surface-muted font-medium cursor-not-allowed`;
    }
    return `${base} bg-surface-0 border border-hairline text-on-surface-muted font-medium cursor-not-allowed`;
  }

  if (chip.state === 'active') {
    return `${base} pressable bg-surface-3 hover:bg-surface-bright text-on-surface font-semibold shadow-sm ${
      chip.isSelected ? 'border-2 border-accent' : 'border border-accent'
    }`;
  }

  if (chip.state === 'next') {
    return `${base} pressable text-on-surface ${
      chip.isSelected
        ? 'bg-surface-3 border-2 border-info font-semibold shadow-xs'
        : 'bg-surface-2 hover:bg-surface-3 border border-info font-medium'
    }`;
  }

  if (chip.isSelected) {
    return `${base} pressable bg-surface-3 hover:bg-surface-bright border border-accent text-on-surface font-semibold shadow-xs`;
  }

  if (chip.state === 'past') {
    return `${base} pressable bg-surface-0 hover:bg-surface-2 border border-hairline text-on-surface-muted hover:text-on-surface-variant font-medium`;
  }

  return `${base} pressable bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-on-surface-variant hover:text-on-surface font-medium`;
}

/**
 * Always-visible class switcher bar in the sticky header — the single place to
 * switch classes (the old header dropdown was removed in the redesign), paired
 * with the interactive horizontal "Heute" timetable strip when today has lessons.
 * Active pill uses the accent token so it stays readable in light mode.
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
  isViewingLw = false,
  onSelectLw,
  onSelectClass,
}: ClassNavBarProps) {
  const timetableChips = useMemo(
    () =>
      buildTodayTimetableChips(
        timetableSnapshot,
        classes,
        selectedClassId,
        isViewingClass,
        isViewingLw,
      ),
    [timetableSnapshot, classes, selectedClassId, isViewingClass, isViewingLw],
  );

  const scrollTargetKey = useMemo(
    () => timetableChips.find((chip) => chip.isScrollTarget)?.key ?? null,
    [timetableChips],
  );
  const scrollTargetRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!scrollTargetKey) return;
    const node = scrollTargetRef.current;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' });
    }
  }, [scrollTargetKey]);

  const handleChipClick = (chip: TimetableStripChip) => {
    if (chip.action.kind === 'class') {
      onSelectClass(chip.action.classId);
    } else if (chip.action.kind === 'lw') {
      onSelectLw?.();
    }
  };

  return (
    <nav
      aria-label="Klassenauswahl"
      data-tour="rating-classes"
      className="bg-surface-1/95 backdrop-blur-md border-b border-hairline shadow-xs"
    >
      <div className="px-3 sm:px-6 min-h-[48px] py-1.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto no-scrollbar">
          {classes.map((cls) => {
            const isSelected = isViewingClass && selectedClassId === cls.id;
            const subs = cls.mySubjects || [];
            const hasOwnClass = subs.length > 0 || Boolean(cls.isKv);
            const isCurrentLesson = Boolean(currentLessonClassName && cls.name === currentLessonClassName);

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
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <span className="text-2xs text-on-surface-variant font-medium tabular whitespace-nowrap">
              {pupilCount} Schüler*innen
            </span>
          </div>
        )}
      </div>

      {timetableChips.length > 0 && (
        <section
          aria-label="Heutiger Stundenplan"
          className="border-t border-hairline px-3 sm:px-6 py-2 flex items-center gap-3"
        >
          <div className="flex items-center gap-1.5 shrink-0 text-sm font-semibold text-on-surface">
            <Clock className="w-4 h-4 text-accent" aria-hidden="true" />
            <span>Heute</span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0">
            {timetableChips.map((chip) => {
              const isDisabled =
                chip.action.kind === 'disabled' || (chip.action.kind === 'lw' && !onSelectLw);
              return (
                <button
                  key={chip.key}
                  ref={chip.isScrollTarget ? scrollTargetRef : undefined}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => handleChipClick(chip)}
                  aria-current={chip.isSelected ? 'true' : undefined}
                  aria-label={chip.ariaLabel}
                  title={chip.title}
                  data-lesson-state={chip.state}
                  className={lessonChipClassName(chip)}
                >
                  {chip.state === 'active' && (
                    <Clock
                      className="w-3.5 h-3.5 text-accent motion-safe:animate-pulse-soft shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span>{chip.label}</span>
                  {chip.state === 'active' && (
                    <span className="px-2 py-0.5 rounded-full bg-accent/15 text-accent text-2xs font-bold">
                      Jetzt
                    </span>
                  )}
                  {chip.state === 'next' && (
                    <span className="px-2 py-0.5 rounded-full bg-info/15 text-info text-2xs font-bold">
                      Nächste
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
