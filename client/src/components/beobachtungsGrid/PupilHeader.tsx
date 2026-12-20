import React from 'react';
import { Award, BookOpen, CheckCircle2, Clock, RotateCcw, Sparkles } from 'lucide-react';
import { getRankVisuals } from '../../lib/conferenceEvidence';
import { scoreSubject, type AssessmentRank } from '../../lib/pupilItems';
import type { PupilWithData } from '../../types';
import type { HoursInfo } from './helpers';
import type { GridSubject } from './types';
import { Button } from '../ui/Button';
import { StatusBanner } from '../ui/StatusBanner';

interface PupilHeaderProps {
  pupil: PupilWithData;
  mySubjects: GridSubject[];
  mySubject: GridSubject;
  isAllSubjectsMode: boolean;
  rubricItemKeys: string[];
  rank: AssessmentRank | null;
  rankColor: string;
  isSubmitted: boolean;
  showReopen: boolean;
  canWrite: boolean;
  isLockedByConference: boolean;
  isPastDeadline: boolean;
  currentHoursInfo: HoursInfo | null;
  isSaving: boolean;
  lastSavedTime: Date | null;
  ratingSaveError: string | null;
  onSubmit: () => void;
  onReopen: () => void;
  onReset: () => void;
  onOpenKelReport?: () => void;
}

export const PupilHeader: React.FC<PupilHeaderProps> = ({
  pupil,
  mySubjects,
  mySubject,
  isAllSubjectsMode,
  rubricItemKeys,
  rank,
  rankColor,
  isSubmitted,
  showReopen,
  canWrite,
  isLockedByConference,
  isPastDeadline,
  currentHoursInfo,
  isSaving,
  lastSavedTime,
  ratingSaveError,
  onSubmit,
  onReopen,
  onReset,
  onOpenKelReport,
}) => {
  return (
    /* Pupil Header */
    <div className="pb-3 border-b border-hairline mb-3 shrink-0 space-y-2.5">
      {/* Row 1: Identity & Primary Actions */}
      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <h2 className="text-lg sm:text-xl md:text-2xl font-bold text-on-surface truncate" title={pupil.fullName}>
            {pupil.fullName}
          </h2>
          {isAllSubjectsMode ? (
            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              {mySubjects.map((s) => {
                const scored = scoreSubject(pupil.evaluations, s.code, rubricItemKeys);
                const sRank = scored.rank ?? 'Ausstehend';
                const color = getRankVisuals(scored.rank).badgeBg;
                return (
                  <span
                    key={s.code}
                    className={`px-2.5 py-0.5 rounded-lg text-sm font-bold uppercase tracking-wider border shrink-0 ${color}`}
                  >
                    {s.code}: {sRank}
                  </span>
                );
              })}
            </div>
          ) : (
            <span className={`px-2.5 py-0.5 rounded-lg text-sm font-bold uppercase tracking-wider border shrink-0 ${rankColor}`}>
              {rank ?? 'Ausstehend'}
            </span>
          )}

          {isSubmitted && (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-positive border border-emerald-500/40 text-2xs font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 text-positive" />
                <span>Eingereicht</span>
              </span>
              {showReopen && canWrite && !isLockedByConference && !isPastDeadline && (
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={onReopen}
                  className="gap-1 bg-surface-2 hover:bg-surface-3 text-caution hover:text-caution border-amber-400/40"
                  title="Einreichung zurücknehmen und Bewertung weiter bearbeiten"
                >
                  <RotateCcw className="w-3 h-3 text-caution" aria-hidden="true" />
                  <span>Wieder öffnen</span>
                </Button>
              )}
              {canWrite && !isLockedByConference && !isPastDeadline && (
                <span className="text-2xs text-on-surface-muted">Erst zurücknehmen, um zu ändern.</span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenKelReport && (
            <button
              type="button"
              onClick={onOpenKelReport}
              title={`KEL-Bericht für ${pupil.fullName} als Druckvorschau / PDF öffnen`}
              className="pressable focus-ring px-3 py-1.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface border border-hairline-strong font-bold text-sm flex items-center gap-1.5 shadow-sm transition shrink-0"
            >
              <Award className="w-3.5 h-3.5 text-caution" aria-hidden="true" />
              <span>KEL-Bericht</span>
            </button>
          )}
          {/* Submit Ranking Button */}
          <button
            type="button"
            onClick={onSubmit}
            disabled={!canWrite || isLockedByConference || isPastDeadline || isSubmitted}
            title={
              isSubmitted
                ? 'Bereits eingereicht – zum Bearbeiten zuerst „Wieder öffnen“ wählen'
                : 'Ranking einreichen und zum nächsten Schüler wechseln'
            }
            className={`px-3.5 py-1.5 rounded-xl font-bold text-sm flex items-center gap-1.5 shadow-md transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
              isSubmitted
                ? 'bg-surface-2 text-on-surface-muted border border-hairline-strong'
                : 'bg-linear-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-on-accent shadow-sm'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{isSubmitted ? 'Bereits eingereicht' : 'Ranking einreichen'}</span>
          </button>
        </div>
      </div>

      {/* Row 2: Metadata Chips & Instant-Rank Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        {/* Metadata Chips */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Prominent Subject Badge */}
          <div
            className={`px-2.5 py-0.5 rounded-lg text-sm font-bold flex items-center gap-1.5 border shadow-sm ${
              isAllSubjectsMode
                ? 'bg-amber-500/20 text-caution border-amber-500/40'
                : mySubject.isCoreSmile
                ? 'bg-amber-400/15 text-caution border-amber-400/30'
                : 'bg-sky-400/15 text-info border-sky-400/30'
            }`}
            title={
              isAllSubjectsMode
                ? `Gesamtbewertung für alle deine Fächer: ${mySubjects.map((s) => s.code).join(', ')}`
                : `Aktuelles Bewertungsfach: ${mySubject.name} (${mySubject.code})`
            }
          >
            {isAllSubjectsMode ? <Sparkles className="w-3.5 h-3.5 text-caution shrink-0" /> : <BookOpen className="w-3.5 h-3.5 opacity-80 shrink-0" />}
            <span>{isAllSubjectsMode ? '🌟 Gesamtbewertung' : mySubject.name}</span>
            <span className="font-mono text-2xs">
              [{isAllSubjectsMode ? mySubjects.map((s) => s.code).join(' + ') : mySubject.code}]
            </span>
          </div>

          {/* Autosave Status Badge */}
          <div
            className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-surface-0/70 border border-hairline text-sm shadow-sm transition-all"
            title="Automatisches Speichern: Alle Bewertungen und Eingaben werden sofort gesichert."
          >
            {ratingSaveError && (
              <StatusBanner
                density="inline"
                tone="error"
                className="font-medium text-critical"
              >
                Speichern fehlgeschlagen: {ratingSaveError}
              </StatusBanner>
            )}
            <StatusBanner
              density="inline"
              tone={isSaving ? 'warning' : 'success'}
              liveMode="polite"
              persistRegion
              icon={
                isSaving ? (
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-accent" />
                  </span>
                ) : lastSavedTime ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-positive" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-emerald-400/80" />
                )
              }
              className={
                isSaving
                  ? 'gap-1.5 font-medium text-caution'
                  : lastSavedTime
                  ? 'gap-1.5 font-medium text-positive'
                  : 'gap-1.5 font-normal text-on-surface-muted'
              }
            >
              {ratingSaveError
                ? null
                : isSaving
                ? 'Wird gesichert...'
                : lastSavedTime
                ? `Gesichert (${lastSavedTime.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', second: '2-digit' })})`
                : 'Auto-Save aktiv'}
            </StatusBanner>
          </div>

          {/* Weekly Lessons & Voting Weight Infochip */}
          {currentHoursInfo && (
            <div
              className="px-2.5 py-0.5 rounded-lg text-sm font-semibold bg-surface-0/70 border border-hairline text-on-surface-variant flex items-center gap-1.5 shadow-sm"
              title={`Wochenstunden: ${currentHoursInfo.hours}h · Stimmgewicht in Konferenz: ${currentHoursInfo.weight}${currentHoursInfo.isTeamTeaching ? ' (Team-Teaching Kernfach x2)' : ''}`}
            >
              <Clock className="w-3.5 h-3.5 text-caution shrink-0" />
              <span>{currentHoursInfo.hours}h/Woche</span>
              <span className="text-on-surface-muted">·</span>
              <span className="text-caution font-bold">Gewicht: {currentHoursInfo.weight}</span>
              {currentHoursInfo.isTeamTeaching && (
                <span className="text-2xs px-1.5 py-0.5 rounded bg-amber-500/20 text-caution font-mono font-bold">
                  Team-Teaching (x2)
                </span>
              )}
            </div>
          )}
        </div>

        {/* Reset Button */}
        <button
          type="button"
          onClick={onReset}
          disabled={!canWrite || isLockedByConference || isPastDeadline || isSubmitted}
          title="Alle 18 Bewertungen leeren / zurücksetzen"
          className="px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-surface-3 text-on-surface-muted hover:text-on-surface border border-hairline-strong text-sm font-bold transition active:scale-95 flex items-center gap-1 disabled:opacity-40"
        >
          <RotateCcw className="w-3 h-3 text-caution" />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
};
