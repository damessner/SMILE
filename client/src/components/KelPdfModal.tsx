import React, { useId, useMemo, useState } from 'react';
import { Award } from 'lucide-react';
import type { BehaviorCard, PupilWithData, RubricCriterion } from '../types';
import {
  dedupeSubjectCodes,
  evaluationForSubject,
  scoreSubject,
  subjectDisplayName,
} from '../lib/pupilItems';
import { PrintReportModalShell } from './PrintReportModalShell';

export interface KelPdfModalProps {
  /** Single pupil (backwards-compatible entry point from BeobachtungsGrid / PupilProfileModal). */
  pupil?: PupilWithData;
  /** Full class pupil list for batch export mode (entry point from Schulalltag). */
  pupils?: PupilWithData[];
  className: string;
  criteria: RubricCriterion[];
  /** Teacher's assigned subjects in this class (`currentClass.mySubjects`). */
  subjects?: Array<{ code: string; name: string }>;
  /** Homeroom teacher flag (`currentClass.isKv`). Defaults subject scope to all evaluated subjects when true. */
  isKv?: boolean;
  roundName?: string | null;
  onClose: () => void;
}

type SubjectScope = 'all' | 'mine';

interface VisibleSections {
  finalRank: boolean;
  behavior: boolean;
  criteria: boolean;
  comments: boolean;
  signatures: boolean;
}

const MAX_RECENT_CARD_NOTES = 3;

function getPaperRankBadgeStyle(rank: string | null, hasProposal: boolean): string {
  if (rank === 'Meister') {
    return 'bg-amber-100 text-amber-950 border border-amber-300 font-bold';
  }
  if (rank === 'Geselle') {
    return 'bg-blue-100 text-blue-900 border border-blue-300 font-bold';
  }
  if (rank === 'Lehrling') {
    return 'bg-rose-100 text-rose-900 border border-rose-300 font-bold';
  }
  if (hasProposal) {
    return 'bg-surface-highest text-on-surface font-bold';
  }
  return 'bg-surface-3 text-on-surface-variant font-bold';
}

function getSidebarRankPillStyle(rank?: 'Lehrling' | 'Geselle' | 'Meister' | null): string {
  if (rank === 'Meister') {
    return 'bg-amber-500/15 text-caution border border-amber-500/30';
  }
  if (rank === 'Geselle') {
    return 'bg-emerald-500/15 text-positive border border-emerald-500/30';
  }
  if (rank === 'Lehrling') {
    return 'bg-rose-500/15 text-critical border border-rose-500/30';
  }
  return 'bg-surface-3 text-on-surface-muted border border-hairline';
}

function getCardTypeMeta(cardType: BehaviorCard['cardType']): { label: string; pillClass: string } {
  if (cardType === 'green') {
    return {
      label: 'Grün',
      pillClass: 'bg-emerald-100 text-emerald-800 border border-emerald-300',
    };
  }
  if (cardType === 'yellow') {
    return {
      label: 'Gelb',
      pillClass: 'bg-amber-100 text-amber-900 border border-amber-300',
    };
  }
  if (cardType === 'red') {
    return {
      label: 'Rot',
      pillClass: 'bg-rose-100 text-rose-900 border border-rose-300',
    };
  }
  return {
    label: 'Cool-Down',
    pillClass: 'bg-sky-100 text-sky-900 border border-sky-300',
  };
}

function resolveSubjectsForPupil(
  targetPupil: PupilWithData,
  scope: SubjectScope,
  teacherSubjects: ReadonlyArray<{ code: string; name: string }>,
): Array<{ code: string; name: string }> {
  if (scope === 'mine' && teacherSubjects.length > 0) {
    return [...teacherSubjects];
  }

  const evaluatedCodes = dedupeSubjectCodes(targetPupil.evaluations.map((e) => e.subjectCode));
  if (evaluatedCodes.length > 0) {
    return evaluatedCodes.map((code) => ({
      code,
      name: subjectDisplayName(code, teacherSubjects),
    }));
  }

  return [...teacherSubjects];
}

function getBehaviorSummary(targetPupil: PupilWithData) {
  const activeCards = (targetPupil.cards ?? []).filter((c) => !c.revokedAt);
  const greenCount =
    typeof targetPupil.greenCardCount === 'number'
      ? targetPupil.greenCardCount
      : activeCards.filter((c) => c.cardType === 'green').length;
  const yellowCount =
    typeof targetPupil.yellowCardCount === 'number'
      ? targetPupil.yellowCardCount
      : activeCards.filter((c) => c.cardType === 'yellow').length;
  const redCount =
    typeof targetPupil.redCardCount === 'number'
      ? targetPupil.redCardCount
      : activeCards.filter((c) => c.cardType === 'red').length;

  const recentNotes = [...activeCards]
    .filter((c) => Boolean(c.note?.trim() || c.tagLabel?.trim()))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, MAX_RECENT_CARD_NOTES);

  return { greenCount, yellowCount, redCount, recentNotes };
}

export const KelPdfModal: React.FC<KelPdfModalProps> = ({
  pupil,
  pupils,
  className,
  criteria,
  subjects,
  isKv = false,
  roundName,
  onClose,
}) => {
  const noteInputId = useId();
  const displayRoundName = roundName?.trim() || 'Aktuelle Runde';
  const rubricItemKeys = useMemo(
    () => criteria.flatMap((c) => c.items.map((i) => i.key)),
    [criteria],
  );
  const teacherSubjects = useMemo(() => subjects ?? [], [subjects]);
  const hasTeacherSubjects = teacherSubjects.length > 0;

  const isBatchMode = Boolean(pupils && pupils.length > 0);
  const allPupils = useMemo<PupilWithData[]>(() => {
    if (pupils && pupils.length > 0) return pupils;
    return pupil ? [pupil] : [];
  }, [pupils, pupil]);

  // Homeroom teachers (KV) default to all evaluated subjects; subject teachers default to their own subjects when assigned.
  const [subjectScope, setSubjectScope] = useState<SubjectScope>(() =>
    isKv || !hasTeacherSubjects ? 'all' : 'mine',
  );

  const [visibleSections, setVisibleSections] = useState<VisibleSections>({
    finalRank: true,
    behavior: true,
    criteria: true,
    comments: true,
    signatures: true,
  });

  const [selectedPupilIds, setSelectedPupilIds] = useState<Set<number>>(
    () => new Set(allPupils.map((p) => p.id)),
  );
  const [sessionNote, setSessionNote] = useState('');

  const selectedPupils = useMemo(
    () => (isBatchMode ? allPupils.filter((p) => selectedPupilIds.has(p.id)) : allPupils),
    [allPupils, isBatchMode, selectedPupilIds],
  );

  const toggleSection = (key: keyof VisibleSections) => {
    setVisibleSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const togglePupil = (pupilId: number) => {
    setSelectedPupilIds((prev) => {
      const next = new Set(prev);
      if (next.has(pupilId)) {
        next.delete(pupilId);
      } else {
        next.add(pupilId);
      }
      return next;
    });
  };

  const selectAllPupils = () => {
    setSelectedPupilIds(new Set(allPupils.map((p) => p.id)));
  };

  const clearAllPupils = () => {
    setSelectedPupilIds(new Set());
  };

  const handlePrint = () => {
    window.print();
  };

  const todayLabel = new Date().toLocaleDateString('de-AT');
  const trimmedSessionNote = sessionNote.trim();

  const modalTitle = isBatchMode
    ? `KEL-Berichte · Klasse ${className} (${selectedPupils.length} Schüler)`
    : 'KEL-Gespräch / Entwicklungsbericht Druckansicht';

  const printButtonLabel = isBatchMode
    ? `Drucken / PDF (${selectedPupils.length} ${selectedPupils.length === 1 ? 'Seite' : 'Seiten'})`
    : 'Drucken / PDF';

  const sidebarContent = (
    <>
      {/* Subject Scope Switch */}
      {hasTeacherSubjects && (
        <div
          className="p-1 rounded-xl bg-surface-lowest border border-hairline grid grid-cols-2 gap-1"
          role="group"
          aria-label="Fächerauswahl"
        >
          <button
            type="button"
            aria-pressed={subjectScope === 'all'}
            onClick={() => setSubjectScope('all')}
            className={`focus-ring py-1.5 px-3 rounded-lg text-2xs font-bold transition ${
              subjectScope === 'all'
                ? 'bg-accent text-on-accent shadow-sm'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Alle Fächer
          </button>
          <button
            type="button"
            aria-pressed={subjectScope === 'mine'}
            onClick={() => setSubjectScope('mine')}
            className={`focus-ring py-1.5 px-3 rounded-lg text-2xs font-bold transition ${
              subjectScope === 'mine'
                ? 'bg-accent text-on-accent shadow-sm'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Meine Fächer
          </button>
        </div>
      )}

      {/* Section Visibility Checkboxes */}
      <div className="space-y-1.5">
        <p className="text-2xs font-bold text-on-surface-muted uppercase tracking-wider">
          Sichtbare Bereiche
        </p>
        <div className="space-y-1">
          {(
            [
              { key: 'finalRank', label: 'Bestätigter SMILE-Rang' },
              { key: 'behavior', label: 'Verhaltenskarten-Übersicht' },
              { key: 'criteria', label: '6 Beobachtungskriterien' },
              { key: 'comments', label: 'Kommentar & Nächster Schritt' },
              { key: 'signatures', label: 'Unterschriftenzeilen' },
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-surface-2 cursor-pointer transition-colors"
            >
              <input
                type="checkbox"
                checked={visibleSections[item.key]}
                onChange={() => toggleSection(item.key)}
                className="focus-ring w-4 h-4 rounded border-(--field-border) bg-surface-lowest accent-amber-500 cursor-pointer shrink-0"
              />
              <span className="text-sm text-on-surface">{item.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Batch Pupil Picker */}
      {isBatchMode && (
        <div className="flex-1 flex flex-col min-h-[140px] space-y-2">
          <div className="flex items-center justify-between gap-1.5">
            <p className="text-2xs font-bold text-on-surface-muted uppercase tracking-wider shrink-0">
              Schülerauswahl
            </p>
            <div className="flex items-center gap-1 text-2xs font-semibold whitespace-nowrap shrink-0">
              <button
                type="button"
                onClick={selectAllPupils}
                className="focus-ring text-accent hover:underline rounded px-0.5 whitespace-nowrap"
              >
                Alle auswählen
              </button>
              <span className="text-on-surface-muted" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={clearAllPupils}
                className="focus-ring text-on-surface-variant hover:text-on-surface hover:underline rounded px-0.5 whitespace-nowrap"
              >
                Keine
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto space-y-1 pr-1">
            {allPupils.map((p) => {
              const checked = selectedPupilIds.has(p.id);
              return (
                <label
                  key={p.id}
                  className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${
                    checked ? 'bg-surface-2/80 hover:bg-surface-2' : 'hover:bg-surface-2/50'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePupil(p.id)}
                      className="focus-ring w-4 h-4 rounded border-(--field-border) bg-surface-lowest accent-amber-500 cursor-pointer shrink-0"
                    />
                    <span className="text-sm text-on-surface truncate">{p.fullName}</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-2xs font-semibold shrink-0 ${getSidebarRankPillStyle(
                      p.finalRank,
                    )}`}
                  >
                    {p.finalRank ?? 'Offen'}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Session-Only Conversation Note */}
      <div className="pt-2 border-t border-hairline space-y-1.5 mt-auto">
        <label
          htmlFor={noteInputId}
          className="block text-2xs font-semibold text-on-surface-variant"
        >
          Optionale Gesprächsnotiz (nur Druck)
        </label>
        <textarea
          id={noteInputId}
          value={sessionNote}
          onChange={(e) => setSessionNote(e.target.value)}
          rows={2}
          placeholder="Zusätzliche Hinweise für das KEL-Gespräch..."
          className="field w-full rounded-xl bg-surface-lowest p-2.5 text-sm resize-none"
        />
      </div>
    </>
  );

  return (
    <PrintReportModalShell
      icon={
        <span className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
          <Award className="w-4 h-4 text-caution" aria-hidden="true" />
        </span>
      }
      title={modalTitle}
      titleId="kel-pdf-modal-title"
      printLabel={printButtonLabel}
      printDisabled={selectedPupils.length === 0}
      maxWidthClass="max-w-6xl"
      contentClassName="bg-surface-lowest p-4 sm:p-6 print:p-0 space-y-6 print:space-y-0"
      sidebar={sidebarContent}
      onPrint={handlePrint}
      onClose={onClose}
    >
      {selectedPupils.length === 0 ? (
        <div className="max-w-md mx-auto my-12 p-6 rounded-2xl bg-surface-1 border border-hairline text-center space-y-2 print:hidden">
          <p className="text-base font-bold text-on-surface">Keine Schüler ausgewählt</p>
          <p className="text-sm text-on-surface-muted">
            Wählen Sie links mindestens eine Schülerin oder einen Schüler aus, um die KEL-Druckvorschau anzuzeigen.
          </p>
        </div>
      ) : (
        selectedPupils.map((targetPupil) => {
          const effectiveSubjects = resolveSubjectsForPupil(
            targetPupil,
            subjectScope,
            teacherSubjects,
          );
          const subjectResults = effectiveSubjects.map((s) => {
            const scored = scoreSubject(targetPupil.evaluations, s.code, rubricItemKeys);
            const evalRecord = evaluationForSubject(targetPupil.evaluations, s.code);
            // Only real, teacher-entered cells carry a raster rank (2026-10-12 decision).
            // A submitted proposal without cells is still shown, clearly labelled.
            const proposed = evalRecord?.proposedStatus ?? null;
            const rankBadgeStyle = getPaperRankBadgeStyle(scored.rank, Boolean(proposed));

            return {
              subject: s,
              scored,
              proposed,
              rank: scored.rank ?? (proposed ? `Vorschlag: ${proposed}` : 'Ausstehend'),
              rankBadgeStyle,
              evalRecord,
            };
          });

          const behavior = getBehaviorSummary(targetPupil);

          return (
            <article
              key={targetPupil.id}
              data-kel-pupil-sheet={targetPupil.id}
              className={`print-paper w-full max-w-3xl mx-auto bg-white rounded-xl shadow-xl p-6 sm:p-8 text-on-surface text-sm print:max-w-none print:rounded-none print:shadow-none print:p-4 ${
                selectedPupils.length > 1 ? 'print-class-page' : ''
              }`}
            >
              {/* Document Header */}
              <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4 mb-5">
                <div>
                  <span className="text-2xs uppercase font-bold tracking-wider text-on-surface-muted block mb-0.5">
                    MS Weissenbach
                  </span>
                  <h3 className="text-xl font-bold text-on-surface tracking-tight">
                    SMILE Entwicklungsübersicht
                  </h3>
                  <p className="text-2xs text-on-surface-muted mt-0.5">
                    Beobachtungsraster &amp; KEL-Gesprächsbeiblatt · {displayRoundName}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-2xs font-medium text-on-surface-variant block">
                    Klasse: <strong className="text-on-surface">{className}</strong> · Datum: {todayLabel}
                  </span>
                </div>
              </div>

              {/* Pupil Banner Card */}
              <section className="bg-surface-1 border border-hairline rounded-xl p-4 mb-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h4 className="text-lg font-bold text-on-surface">{targetPupil.fullName}</h4>
                    {visibleSections.finalRank && (
                      <span
                        data-kel-section="finalRank"
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-2xs font-bold ${
                          targetPupil.finalRank
                            ? getPaperRankBadgeStyle(targetPupil.finalRank, false)
                            : 'bg-surface-2 text-on-surface-muted border border-hairline'
                        }`}
                      >
                        <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {targetPupil.finalRank
                            ? `Offizieller Rang: ${targetPupil.finalRank}`
                            : 'Offizieller Rang: Ausstehend'}
                        </span>
                      </span>
                    )}
                  </div>

                  {visibleSections.behavior && (
                    <div
                      data-kel-section="behavior"
                      className="flex items-center gap-1.5 flex-wrap shrink-0"
                    >
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-2xs font-bold">
                        {behavior.greenCount} Grün
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-2xs font-bold">
                        {behavior.yellowCount} Gelb
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-900 border border-rose-300 text-2xs font-bold">
                        {behavior.redCount} Rot
                      </span>
                    </div>
                  )}
                </div>

                {/* Compact recent behavior card notes */}
                {visibleSections.behavior && behavior.recentNotes.length > 0 && (
                  <div
                    data-kel-section="behavior-notes"
                    className="pt-2 border-t border-hairline space-y-1"
                  >
                    <p className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
                      Aktuelle Verhaltenskarten-Hinweise
                    </p>
                    <ul className="space-y-1">
                      {behavior.recentNotes.map((card) => {
                        const meta = getCardTypeMeta(card.cardType);
                        const cardDate = new Date(card.createdAt).toLocaleDateString('de-AT');
                        const summaryText = [card.tagLabel?.trim(), card.note?.trim()]
                          .filter(Boolean)
                          .join(' — ');
                        return (
                          <li
                            key={card.id}
                            className="flex items-start gap-2 text-2xs text-on-surface-variant"
                          >
                            <span
                              className={`px-1.5 py-0.5 rounded-md font-bold shrink-0 ${meta.pillClass}`}
                            >
                              {meta.label}
                            </span>
                            <span className="text-on-surface-muted shrink-0">{cardDate}:</span>
                            <span className="text-on-surface">{summaryText}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </section>

              {/* Subject Sections */}
              {subjectResults.length === 0 ? (
                <div className="p-4 rounded-xl border border-hairline bg-surface-1 text-sm text-on-surface-muted mb-5">
                  Noch keine Fachbewertungen in dieser Runde vorhanden.
                </div>
              ) : (
                <div className="space-y-4 mb-5">
                  {subjectResults.map((sr) => {
                    const commentText = sr.evalRecord?.comment?.trim() || '';
                    const nextStepText = sr.evalRecord?.nextStep?.trim() || '';

                    return (
                      <section
                        key={sr.subject.code}
                        className="border border-hairline rounded-xl p-4 print-avoid-break"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5 border-b border-hairline">
                          <div>
                            <h4 className="text-base font-bold text-on-surface">
                              {sr.subject.name} ({sr.subject.code})
                            </h4>
                            <span className="text-2xs font-medium text-on-surface-muted block">
                              {sr.scored.totalRated === 0
                                ? 'Status: nicht bewertet'
                                : `Status: ${sr.scored.positiveCount} positiv · ${sr.scored.totalRated} bewertet`}
                            </span>
                          </div>
                          <span
                            className={`inline-block px-3 py-1 rounded-xl text-2xs font-bold uppercase tracking-wider ${sr.rankBadgeStyle}`}
                          >
                            {sr.rank}
                          </span>
                        </div>

                        {/* 6 Criteria Breakdown */}
                        {visibleSections.criteria && (
                          <div data-kel-section="criteria" className="mb-3.5">
                            <h5 className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted mb-2">
                              Beobachtungskriterien {sr.subject.name} (6 Dimensionen)
                            </h5>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2">
                              {criteria.map((crit) => {
                                const critKeys = crit.items.map((i) => i.key);
                                const critScore = scoreSubject(
                                  targetPupil.evaluations,
                                  sr.subject.code,
                                  critKeys,
                                );
                                const pos = critScore.positiveCount;
                                const isStrong = pos >= 2;

                                return (
                                  <div
                                    key={crit.id}
                                    className="py-1.5 px-2.5 rounded-lg border border-hairline bg-white flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-semibold text-sm text-on-surface block truncate">
                                        {crit.name}
                                      </span>
                                      <span className="text-2xs text-on-surface-muted">
                                        {critScore.totalRated === 0
                                          ? 'Nicht bewertet'
                                          : `${pos} von ${critScore.totalRated} positiv`}
                                      </span>
                                    </div>
                                    {critScore.totalRated === 0 ? (
                                      <span className="px-2 py-0.5 rounded-full bg-surface-1 text-on-surface-muted border border-hairline text-2xs font-bold shrink-0">
                                        Nicht bewertet
                                      </span>
                                    ) : isStrong ? (
                                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-2xs font-bold shrink-0">
                                        Kompetent
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-2xs font-bold shrink-0">
                                        In Entwicklung
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Separate Comment & Next Step boxes */}
                        {visibleSections.comments && (
                          <div data-kel-section="comments" className="space-y-2">
                            <h5 className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
                              Vereinbarte Entwicklungsziele &amp; Nächste Schritte ({sr.subject.code})
                            </h5>

                            {commentText && (
                              <div className="bg-surface-1 border border-hairline rounded-lg p-3">
                                <p className="text-2xs font-bold uppercase tracking-wide text-on-surface-muted mb-1">
                                  Beobachtungskommentar
                                </p>
                                <p className="text-sm text-on-surface leading-relaxed whitespace-pre-wrap">
                                  {commentText}
                                </p>
                              </div>
                            )}

                            {nextStepText && (
                              <div className="bg-amber-50 border border-amber-300 rounded-lg p-3">
                                <p className="text-2xs font-bold uppercase tracking-wide text-amber-900 mb-1">
                                  Vereinbarter Nächster Schritt
                                </p>
                                <p className="text-sm text-on-surface leading-relaxed whitespace-pre-wrap">
                                  {nextStepText}
                                </p>
                              </div>
                            )}

                            {!commentText && !nextStepText && (
                              <div className="bg-surface-1 border border-hairline rounded-lg p-3">
                                <p className="text-sm text-on-surface-muted italic">
                                  Noch keine Eintragung.
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}

              {/* Optional Session-Only Conversation Note */}
              {trimmedSessionNote && (
                <div
                  data-kel-section="session-note"
                  className="mb-5 bg-surface-1 border border-dashed border-hairline-strong rounded-lg p-3 print-avoid-break"
                >
                  <p className="text-2xs font-bold uppercase tracking-wide text-on-surface-muted mb-1">
                    Gesprächsnotiz
                  </p>
                  <p className="text-sm text-on-surface whitespace-pre-wrap">{trimmedSessionNote}</p>
                </div>
              )}

              {/* Three Signature Lines */}
              {visibleSections.signatures && (
                <footer
                  data-kel-section="signatures"
                  className="grid grid-cols-3 gap-6 pt-6 mt-4 border-t border-hairline-strong text-center text-2xs text-on-surface-variant print-avoid-break"
                >
                  <div>
                    <div className="h-8 border-b border-hairline-strong mb-1.5" />
                    <span>Unterschrift Lehrperson</span>
                  </div>
                  <div>
                    <div className="h-8 border-b border-hairline-strong mb-1.5" />
                    <span>Unterschrift Erziehungsberechtigte</span>
                  </div>
                  <div>
                    <div className="h-8 border-b border-hairline-strong mb-1.5" />
                    <span>Unterschrift Schülerin / Schüler</span>
                  </div>
                </footer>
              )}
            </article>
          );
        })
      )}
    </PrintReportModalShell>
  );
};
