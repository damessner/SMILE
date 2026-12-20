import { ClipboardList, Clock, GraduationCap } from 'lucide-react';
import { Chip, StatusIndicator } from '../../components/ui';
import type { SchoolClass } from '../../types';

export interface ClassNavBarProps {
  classes: SchoolClass[];
  selectedClassId: number | null;
  currentClass: SchoolClass | null;
  pupilCount: number;
  currentLessonClassName?: string | null;
  /** Label like "3. Std · D 3a" for the current lesson, shown on the right. */
  currentLessonLabel?: string | null;
  /** School-wide "Alle Klassen" view is allowed and offered as a pill. */
  schoolWide?: boolean;
  allActive?: boolean;
  allTitle?: string;
  onSelectAll?: () => void;
  isViewingClass?: boolean;
  onSelectClass: (classId: number) => void;
  /** Show the KV-Übersicht drawer button when viewing a class where isKv is true. */
  showKvDigest?: boolean;
  kvDigestBadgeCount?: number;
  onOpenKvDigest?: () => void;
}

/**
 * Always-visible class switcher bar in the sticky header — the single place to
 * switch classes (the old header dropdown was removed in the redesign).
 * Active pill uses the accent token so it stays readable in light mode.
 */
export function ClassNavBar({
  classes,
  selectedClassId,
  currentClass,
  pupilCount,
  currentLessonClassName,
  currentLessonLabel,
  schoolWide = false,
  allActive = false,
  allTitle = 'Alle Klassen: Schülerstatus schulweit sehen und Karten vergeben',
  onSelectAll,
  isViewingClass = true,
  onSelectClass,
  showKvDigest = false,
  kvDigestBadgeCount = 0,
  onOpenKvDigest,
}: ClassNavBarProps) {
  return (
    <nav
      aria-label="Klassenauswahl"
      data-tour="rating-classes"
      className="bg-surface-1/95 backdrop-blur-md border-b border-hairline px-3 sm:px-6 min-h-[48px] py-1.5 flex items-center justify-between gap-3 shadow-xs"
    >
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
              {cls.isKv && (
                isSelected ? (
                  <span className="text-2xs px-1.5 py-0.5 rounded-md font-bold bg-surface-0/80 text-info">
                    KV
                  </span>
                ) : (
                  <Chip tone="purple" className="px-1.5 rounded-md">
                    KV
                  </Chip>
                )
              )}
              {subs.length > 0 && (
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
              )}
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

      <div className="flex items-center gap-2 shrink-0">
        {currentLessonLabel && (
          <span
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-2 border border-hairline text-2xs font-semibold text-on-surface-variant"
            title="Aktuelle Unterrichtsstunde laut Stundenplan"
          >
            <Clock className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            <span className="whitespace-nowrap">Heute: {currentLessonLabel}</span>
          </span>
        )}
        {currentClass && isViewingClass && (
          <span className="hidden md:inline text-2xs text-on-surface-variant font-medium tabular whitespace-nowrap">
            {pupilCount} Schüler*innen
          </span>
        )}
        {showKvDigest && onOpenKvDigest && (
          <button
            type="button"
            onClick={onOpenKvDigest}
            className="pressable focus-ring min-h-[36px] px-3 py-1.5 rounded-xl bg-surface-2 hover:bg-surface-bright text-on-surface border border-accent/40 text-xs font-semibold inline-flex items-center gap-2 transition shrink-0"
          >
            <ClipboardList className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">KV-Übersicht</span>
            {kvDigestBadgeCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-accent text-on-accent text-2xs font-bold tabular-nums leading-none">
                {kvDigestBadgeCount}
              </span>
            )}
          </button>
        )}
      </div>
    </nav>
  );
}
