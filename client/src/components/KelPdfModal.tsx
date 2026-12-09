import React from 'react';
import { Printer, X, Award, CheckCircle } from 'lucide-react';
import { PupilWithData, RubricCriterion } from '../types';
import { isSubjectMatch, scoreSubject } from '../lib/pupilItems';

interface KelPdfModalProps {
  pupil: PupilWithData;
  className: string;
  criteria: RubricCriterion[];
  subjects?: Array<{ code: string; name: string }>;
  roundName?: string;
  onClose: () => void;
}

export const KelPdfModal: React.FC<KelPdfModalProps> = ({
  pupil,
  className,
  criteria,
  subjects,
  roundName = 'Schuljahr 2026/27',
  onClose,
}) => {
  const rubricItemKeys = criteria.flatMap((c) => c.items.map((i) => i.key));

  const effectiveSubjects =
    subjects && subjects.length > 0
      ? subjects
      : Array.from(new Set(pupil.evaluations.map((e) => e.subjectCode))).map((code) => ({
          code,
          name: code,
        }));

  const subjectResults = effectiveSubjects.map((s) => {
    const scored = scoreSubject(pupil.evaluations, s.code, rubricItemKeys);
    const evalRecord = pupil.evaluations.find((e) => isSubjectMatch(e.subjectCode, s.code));
    // Only real, teacher-entered cells carry a raster rank (2026-10-12 decision).
    // A submitted proposal without cells is still shown, clearly labelled.
    const proposed = evalRecord?.proposedStatus ?? null;

    let rankBadgeStyle = 'bg-surface-3 text-on-surface-variant font-bold';
    if (scored.rank === 'Meister') {
      rankBadgeStyle = 'bg-amber-400 text-on-surface font-bold';
    } else if (scored.rank === 'Geselle') {
      rankBadgeStyle = 'bg-blue-500 text-white font-bold';
    } else if (scored.rank === 'Lehrling') {
      rankBadgeStyle = 'bg-rose-500 text-white font-bold';
    } else if (proposed) {
      rankBadgeStyle = 'bg-on-surface-variant text-white font-bold';
    }

    return {
      subject: s,
      scored,
      proposed,
      rank: scored.rank ?? (proposed ? `Vorschlag: ${proposed}` : 'Ausstehend'),
      rankBadgeStyle,
      evalRecord,
    };
  });

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center scrim backdrop-blur-md p-4 print:p-0 print:bg-white print:static">
      {/* Control Header for Screen */}
      <div className="w-full max-w-3xl bg-surface-1 rounded-3xl shadow-lg overflow-hidden print:shadow-none print:w-full print:max-w-none print:rounded-none">
        <div className="flex items-center justify-between px-6 py-4 bg-surface-1 text-on-surface border-b border-hairline print:hidden">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-amber-400" />
            <h3 className="font-bold text-sm">KEL-Gespräch / Entwicklungsbericht Druckansicht</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-on-accent font-bold text-sm flex items-center gap-1.5 shadow transition"
            >
              <Printer className="w-4 h-4" />
              <span>Drucken / PDF</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-on-surface-muted hover:text-on-surface transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable DIN A4 Document Content */}
        <div className="print-paper p-8 print:p-6 text-on-surface text-sm">
          {/* Document Header */}
          <div className="flex items-start justify-between border-b-2 border-on-surface pb-4 mb-6">
            <div>
              <span className="text-sm uppercase font-extrabold tracking-wider text-on-surface-muted">
                MS Weissenbach
              </span>
              <h1 className="text-2xl font-bold text-on-surface">SMILE Entwicklungsübersicht</h1>
              <p className="text-sm text-on-surface-variant">Beobachtungsraster & KEL-Gesprächsbeiblatt · {roundName}</p>
            </div>
            <div className="text-right">
              <span className="text-sm text-on-surface-muted block">Klasse: <b>{className}</b></span>
              <span className="text-sm text-on-surface-muted block">Datum: {new Date().toLocaleDateString('de-AT')}</span>
            </div>
          </div>

          {/* Pupil Info */}
          <div className="flex items-center justify-between p-4 rounded-2xl bg-surface-1 border border-hairline mb-6">
            <div>
              <span className="text-sm uppercase font-bold text-on-surface-muted">Schülerin / Schüler</span>
              <h2 className="text-xl font-bold text-on-surface">{pupil.fullName}</h2>
            </div>
            <div className="text-right">
              <span className="text-sm uppercase font-bold text-on-surface-muted block">Klasse {className}</span>
              <span className="text-sm text-on-surface-variant font-semibold">{subjectResults.map(s => `${s.subject.code}: ${s.rank}`).join(' · ')}</span>
            </div>
          </div>

          {/* Subject Sections */}
          {subjectResults.map((sr) => (
            <div key={sr.subject.code} className="mb-6 pb-6 border-b border-hairline last:border-b-0">
              <div className="flex items-center justify-between p-3.5 rounded-2xl bg-surface-2 border border-hairline mb-4">
                <div>
                  <span className="text-2xs uppercase font-bold text-on-surface-muted">Fach</span>
                  <h2 className="text-base font-bold text-on-surface">{sr.subject.name} ({sr.subject.code})</h2>
                </div>
                <div className="text-right">
                  <span className="text-2xs uppercase font-bold text-on-surface-muted block">
                    {sr.scored.totalRated === 0
                      ? 'Status: nicht bewertet'
                      : `Status: ${sr.scored.positiveCount} positiv · ${sr.scored.totalRated} bewertet`}
                  </span>
                  <span className={`inline-block px-3 py-1 rounded-xl text-sm font-bold uppercase tracking-wider shadow-sm ${sr.rankBadgeStyle}`}>
                    {sr.rank}
                  </span>
                </div>
              </div>

              {/* 6 Criteria Breakdown */}
              <div className="mb-4">
                <h3 className="text-sm font-bold uppercase tracking-wider text-on-surface-muted mb-2">
                  Beobachtungskriterien {sr.subject.name} (6 Dimensionen)
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  {criteria.map((crit) => {
                    const critKeys = crit.items.map((i) => i.key);
                    const critScore = scoreSubject(pupil.evaluations, sr.subject.code, critKeys);
                    const pos = critScore.positiveCount;
                    const isStrong = pos >= 2;

                    return (
                      <div
                        key={crit.id}
                        className="p-2.5 rounded-xl border border-hairline bg-surface-0 flex items-center justify-between"
                      >
                        <div>
                          <span className="font-bold text-sm text-on-surface block">{crit.name}</span>
                          <span className="text-2xs text-on-surface-muted">
                            {critScore.totalRated === 0
                              ? 'Nicht bewertet'
                              : `${pos} von ${critScore.totalRated} bewerteten Merkmalen positiv`}
                          </span>
                        </div>
                        {critScore.totalRated === 0 ? (
                          <span className="px-2 py-0.5 rounded-md bg-surface-2 text-on-surface-muted text-2xs font-bold">
                            Nicht bewertet
                          </span>
                        ) : isStrong ? (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-2xs font-bold">
                            Kompetent
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-2xs font-bold">
                            In Entwicklung
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Next Steps & Comments */}
              <div className="mb-2">
                <h3 className="text-sm font-bold uppercase tracking-wider text-on-surface-muted mb-1">
                  Vereinbarte Entwicklungsziele &amp; Nächste Schritte ({sr.subject.code})
                </h3>
                <div className="p-3 rounded-xl border border-hairline bg-surface-1 min-h-[50px]">
                  <p className="text-sm text-on-surface-variant italic">
                    {sr.evalRecord?.nextStep ||
                      sr.evalRecord?.comment || (
                        <span className="text-on-surface-muted">Noch keine Eintragung.</span>
                      )}
                  </p>
                </div>
              </div>
            </div>
          ))}

          {/* Signatures */}
          <div className="grid grid-cols-3 gap-8 pt-8 mt-6 border-t border-hairline-strong text-center text-sm text-on-surface-muted">
            <div>
              <div className="border-b border-hairline-strong mb-1 h-8" />
              <span>Unterschrift Lehrperson</span>
            </div>
            <div>
              <div className="border-b border-hairline-strong mb-1 h-8" />
              <span>Unterschrift Erziehungsberechtigte</span>
            </div>
            <div>
              <div className="border-b border-hairline-strong mb-1 h-8" />
              <span>Unterschrift Schülerin / Schüler</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
