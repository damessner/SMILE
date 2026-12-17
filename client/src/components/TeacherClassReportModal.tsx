import React from 'react';
import { FileText } from 'lucide-react';
import { PupilWithData, RubricCriterion, User, SchoolClass } from '../types';
import {
  dedupeSubjectCodes,
  evaluationForSubject,
  hasSubmittedForSubject,
  scoreSubject,
  type AssessmentRank,
} from '../lib/pupilItems';
import { formatDeAtDate, formatDeAtDateTime } from '../lib/dateFormat';
import { PrintReportModalShell } from './PrintReportModalShell';
import { Meter } from './ui';

interface TeacherClassReportModalProps {
  currentClass: SchoolClass;
  pupils: PupilWithData[];
  criteria: RubricCriterion[];
  currentUser: User;
  roundName?: string | null;
  submissionDeadline?: string | null;
  officialConferenceDate?: string | null;
  onClose: () => void;
}

export const TeacherClassReportModal: React.FC<TeacherClassReportModalProps> = ({
  currentClass,
  pupils,
  criteria,
  currentUser,
  roundName = null,
  submissionDeadline = null,
  officialConferenceDate = null,
  onClose,
}) => {
  const displayRoundName = roundName?.trim() || 'Aktuelle Runde';
  const displayConferenceDate = formatDeAtDate(officialConferenceDate);
  const displaySubmissionDeadline = formatDeAtDateTime(submissionDeadline);
  const teacherName = currentUser.teacher?.fullName || currentUser.username;
  const teacherShort = currentUser.teacher?.shortName || currentUser.username;
  // The subjects this teacher teaches in the class - the same set `subjectsStr`
  // prints in the header, and the only set a status verdict may be drawn from.
  const mySubjects = currentClass.mySubjects || [];
  const subjectsStr =
    mySubjects.length > 0
      ? mySubjects.map((s) => `${s.code} (${s.name})`).join(', ')
      : 'Fachlehrer';

  const totalPupils = pupils.length;

  const rubricItemKeys = criteria.flatMap((c) => c.items.map((i) => i.key));

  const subjectsToReport =
    mySubjects.length > 0
      ? mySubjects
      : dedupeSubjectCodes(pupils.flatMap((p) => p.evaluations.map((e) => e.subjectCode))).map(
          (code) => ({
            code,
            name: code,
          }),
        );

  const subjectReports = subjectsToReport.map((s) => {
    const pupilStats = pupils.map((p, idx) => {
      const scored = scoreSubject(p.evaluations, s.code, rubricItemKeys);
      const evalRecord = evaluationForSubject(p.evaluations, s.code);
      const isSubmitted = hasSubmittedForSubject(p.evaluations, s.code);
      const submittedAt = evalRecord?.submittedAt;
      const rank: AssessmentRank = scored.rank ?? 'Lehrling';

      return {
        index: idx + 1,
        id: p.id,
        fullName: p.fullName,
        positiveCount: scored.positiveCount,
        totalRated: scored.totalRated,
        rank,
        displayRank: scored.rank ?? 'Ausstehend',
        isSubmitted,
        submittedAt,
        comment: evalRecord?.comment || evalRecord?.nextStep || '',
      };
    });

    const submittedCount = pupilStats.filter((p) => p.isSubmitted).length;
    const openCount = totalPupils - submittedCount;

    const ratedCount = pupilStats.filter((p) => p.totalRated > 0).length;
    const lehrlingCount = pupilStats.filter(
      (p) => p.rank === 'Lehrling' && p.totalRated > 0,
    ).length;
    const geselleCount = pupilStats.filter((p) => p.rank === 'Geselle').length;
    const meisterCount = pupilStats.filter((p) => p.rank === 'Meister').length;

    const percentLehrling = ratedCount > 0 ? Math.round((lehrlingCount / ratedCount) * 100) : 0;
    const percentGeselle = ratedCount > 0 ? Math.round((geselleCount / ratedCount) * 100) : 0;
    const percentMeister = ratedCount > 0 ? Math.round((meisterCount / ratedCount) * 100) : 0;

    return {
      subject: s,
      pupilStats,
      submittedCount,
      openCount,
      lehrlingCount,
      geselleCount,
      meisterCount,
      percentLehrling,
      percentGeselle,
      percentMeister,
    };
  });

  const handlePrint = () => {
    window.print();
  };

  return (
    <PrintReportModalShell
      icon={<FileText className="w-5 h-5 text-caution shrink-0" />}
      title={`1-Seiten Lehrer-Export (Druckansicht Klasse ${currentClass.name})`}
      titleId="teacher-class-report-title"
      printLabel="Drucken / Als PDF speichern"
      maxWidthClass="max-w-4xl"
      contentId="printable-teacher-report"
      contentClassName="p-6 print:p-2 font-sans"
      onPrint={handlePrint}
      onClose={onClose}
    >
      {/* Header */}
      <div className="flex items-start justify-between border-b-2 border-hairline pb-2 mb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-bold text-lg tracking-tight text-accent">SMILE</span>
            <span className="text-sm px-2 py-0.5 rounded bg-surface-1 border border-hairline-strong font-bold text-on-surface-variant">
              MS Weissenbach
            </span>
            <span className="text-sm text-on-surface-muted font-medium">· {displayRoundName}</span>
          </div>
          <h3 className="text-base font-bold uppercase tracking-wide text-on-surface mt-1">
            Lehrer-Klassenübersicht &amp; Bewertungsprotokoll
          </h3>
        </div>
        <div className="text-right text-2xs text-on-surface-muted leading-tight">
          <div>
            <strong>Klasse:</strong> {currentClass.name}
          </div>
          <div>
            <strong>Lehrperson:</strong> {teacherName} ({teacherShort})
          </div>
          <div>
            <strong>Fach:</strong> {subjectsStr}
          </div>
          <div>
            <strong>Konferenztermin:</strong> {displayConferenceDate}
          </div>
        </div>
      </div>

      {subjectReports.map((sr) => (
        <div key={sr.subject.code} className="mb-6">
          {/* Subject Section Title */}
          <div className="flex items-center justify-between mb-2 pb-1 border-b border-hairline-strong">
            <h4
              id={`teacher-report-subject-${sr.subject.code}`}
              className="text-sm font-bold text-on-surface"
            >
              {sr.subject.name} ({sr.subject.code})
            </h4>
            <span className="text-2xs text-on-surface-muted">
              {sr.submittedCount} von {totalPupils} eingereicht
            </span>
          </div>

          {/* Summary Statistics for this subject */}
          <div className="bg-surface-1 border border-hairline-strong rounded-xl p-2.5 mb-3">
            <div className="flex items-center justify-between text-2xs mb-1.5 font-bold">
              <span className="text-on-surface">
                Statistik {sr.subject.name} ({totalPupils} Schüler*innen · {sr.submittedCount}{' '}
                eingereicht, {sr.openCount} offen)
              </span>
              <span className="text-on-surface-muted text-2xs">
                Stichtag Einreichung: {displaySubmissionDeadline}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-sm mb-2">
              <div className="bg-white border border-rose-200 rounded-lg p-1.5 shadow-sm">
                <span className="text-2xs uppercase font-bold text-rose-600 block">
                  <span className="inline-block w-2 h-2 rounded-full bg-rose-500 align-middle" />{' '}
                  Lehrling
                </span>
                <strong className="text-sm font-bold text-on-surface">{sr.lehrlingCount}</strong>
                <span className="text-2xs text-on-surface-muted ml-1">({sr.percentLehrling}%)</span>
              </div>
              <div className="bg-white border border-blue-200 rounded-lg p-1.5 shadow-sm">
                <span className="text-2xs uppercase font-bold text-blue-600 block">🔵 Geselle</span>
                <strong className="text-sm font-bold text-on-surface">{sr.geselleCount}</strong>
                <span className="text-2xs text-on-surface-muted ml-1">({sr.percentGeselle}%)</span>
              </div>
              <div className="bg-white border border-amber-200 rounded-lg p-1.5 shadow-sm">
                <span className="text-2xs uppercase font-bold text-amber-600 block">
                  <span className="inline-block w-2 h-2 rounded-full bg-accent align-middle" />{' '}
                  Meister
                </span>
                <strong className="text-sm font-bold text-on-surface">{sr.meisterCount}</strong>
                <span className="text-2xs text-on-surface-muted ml-1">({sr.percentMeister}%)</span>
              </div>
            </div>

            {/* Compact Color Balken */}
            <div className="w-full h-3 bg-surface-2 rounded-full overflow-hidden flex border border-hairline-strong">
              {sr.percentLehrling > 0 && (
                <Meter decorative value={sr.percentLehrling} className="bg-rose-500 h-full" />
              )}
              {sr.percentGeselle > 0 && (
                <Meter decorative value={sr.percentGeselle} className="bg-blue-500 h-full" />
              )}
              {sr.percentMeister > 0 && (
                <Meter decorative value={sr.percentMeister} className="bg-amber-400 h-full" />
              )}
            </div>
          </div>

          {/* Table of Pupils */}
          <table
            aria-labelledby={`teacher-report-subject-${sr.subject.code}`}
            className="w-full text-left text-sm border-collapse border border-hairline-strong"
          >
            <thead>
              <tr className="bg-surface-1 text-on-surface-variant text-2xs uppercase border-b border-hairline-strong">
                <th
                  scope="col"
                  className="py-1 px-2 border-r border-hairline-strong w-8 text-center"
                >
                  Nr.
                </th>
                <th scope="col" className="py-1 px-2 border-r border-hairline-strong font-bold">
                  Schüler*in
                </th>
                <th
                  scope="col"
                  className="py-1 px-2 border-r border-hairline-strong w-24 text-center font-bold"
                >
                  Smileys
                </th>
                <th
                  scope="col"
                  className="py-1 px-2 border-r border-hairline-strong w-28 text-center font-bold"
                >
                  Rangvorschlag
                </th>
                <th
                  scope="col"
                  className="py-1 px-2 border-r border-hairline-strong w-28 text-center font-bold"
                >
                  Status
                </th>
                <th scope="col" className="py-1 px-2">
                  Anmerkung / Nächster Schritt
                </th>
              </tr>
            </thead>
            <tbody>
              {sr.pupilStats.map((p) => {
                let badgeClass = 'bg-surface-1 text-on-surface-variant border-hairline-strong';
                if (p.rank === 'Meister')
                  badgeClass = 'bg-amber-100 text-amber-800 border-amber-300';
                else if (p.rank === 'Geselle')
                  badgeClass = 'bg-blue-100 text-blue-800 border-blue-300';
                else if (p.rank === 'Lehrling' && p.totalRated > 0)
                  badgeClass = 'bg-rose-100 text-rose-800 border-rose-300';

                return (
                  <tr key={p.id} className="border-b border-hairline hover:bg-surface-1/50">
                    <td className="py-1 px-2 border-r border-hairline text-center text-on-surface-muted text-2xs">
                      {p.index}
                    </td>
                    <th
                      scope="row"
                      className="py-1 px-2 border-r border-hairline text-left font-bold text-on-surface text-sm"
                    >
                      {p.fullName}
                    </th>
                    <td className="py-1 px-2 border-r border-hairline text-center font-semibold text-sm">
                      {p.positiveCount} / {rubricItemKeys.length}
                    </td>
                    <td className="py-1 px-2 border-r border-hairline text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-2xs font-bold border uppercase ${badgeClass}`}
                      >
                        {p.displayRank}
                      </span>
                    </td>
                    <td className="py-1 px-2 border-r border-hairline text-center text-2xs">
                      {p.isSubmitted ? (
                        <span className="text-emerald-700 font-bold">✓ Eingereicht</span>
                      ) : (
                        <span className="text-amber-700 font-bold">○ Offen</span>
                      )}
                    </td>
                    <td className="py-1 px-2 text-2xs text-on-surface-muted truncate max-w-xs print:whitespace-normal print:overflow-visible print:max-w-none print:break-words">
                      {p.comment || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}

      {/* Footer Signature Field */}
      <div className="mt-4 pt-3 border-t border-hairline-strong flex items-center justify-between text-2xs text-on-surface-muted">
        <div>
          <span>
            Erstellt am: {new Date().toLocaleDateString('de-AT')} um{' '}
            {new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })} Uhr
          </span>
        </div>
        <div className="flex items-center gap-8">
          <span>Datum: ______________________</span>
          <span>Unterschrift: ______________________</span>
        </div>
      </div>
    </PrintReportModalShell>
  );
};
