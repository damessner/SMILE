import React from 'react';
import { Printer, X, Award, CheckCircle } from 'lucide-react';
import { PupilWithData, RubricCriterion } from '../types';
import { isSubjectMatch, scoreSubject } from '../lib/pupilItems';
import { Button } from './ui/Button';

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

    let rankBadgeStyle = 'bg-gray-200 text-gray-800 font-bold';
    if (scored.rank === 'Meister') {
      rankBadgeStyle = 'bg-accent text-on-accent font-bold';
    } else if (scored.rank === 'Geselle') {
      rankBadgeStyle = 'bg-(--btn-info-bg) text-(--btn-info-fg) font-bold';
    } else if (scored.rank === 'Lehrling') {
      rankBadgeStyle = 'bg-(--btn-danger-bg) text-(--btn-danger-fg) font-bold';
    } else if (proposed) {
      rankBadgeStyle = 'bg-gray-700 text-white font-bold';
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
      <div className="w-full max-w-3xl bg-white text-slate-900 rounded-3xl shadow-lg overflow-hidden print:shadow-none print:w-full print:max-w-none print:rounded-none">
        <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-slate-50 print:hidden">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-amber-400" />
            <h3 className="font-bold text-sm">KEL-Gespräch / Entwicklungsbericht Druckansicht</h3>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={handlePrint}>
              <Printer className="w-4 h-4" />
              <span>Drucken / PDF</span>
            </Button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-50 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable DIN A4 Document Content */}
        <div className="p-8 print:p-6 text-gray-800 text-sm">
          {/* Document Header */}
          <div className="flex items-start justify-between border-b-2 border-gray-900 pb-4 mb-6">
            <div>
              <span className="text-sm uppercase font-extrabold tracking-wider text-gray-600">
                MS Weissenbach
              </span>
              <h1 className="text-2xl font-bold text-gray-900">SMILE Entwicklungsübersicht</h1>
              <p className="text-sm text-gray-600">Beobachtungsraster & KEL-Gesprächsbeiblatt · {roundName}</p>
            </div>
            <div className="text-right">
              <span className="text-sm text-gray-600 block">Klasse: <b>{className}</b></span>
              <span className="text-sm text-gray-600 block">Datum: {new Date().toLocaleDateString('de-AT')}</span>
            </div>
          </div>

          {/* Pupil Info */}
          <div className="flex items-center justify-between p-4 rounded-2xl bg-gray-50 border border-gray-200 mb-6">
            <div>
              <span className="text-sm uppercase font-bold text-gray-600">Schülerin / Schüler</span>
              <h2 className="text-xl font-bold text-gray-900">{pupil.fullName}</h2>
            </div>
            <div className="text-right">
              <span className="text-sm uppercase font-bold text-gray-600 block">Klasse {className}</span>
              <span className="text-sm text-gray-600 font-semibold">{subjectResults.map(s => `${s.subject.code}: ${s.rank}`).join(' · ')}</span>
            </div>
          </div>

          {/* Subject Sections */}
          {subjectResults.map((sr) => (
            <div key={sr.subject.code} className="mb-6 pb-6 border-b border-gray-200 last:border-b-0">
              <div className="flex items-center justify-between p-3.5 rounded-2xl bg-gray-100 border border-gray-200 mb-4">
                <div>
                  <span className="text-2xs uppercase font-bold text-gray-600">Fach</span>
                  <h2 className="text-base font-bold text-gray-900">{sr.subject.name} ({sr.subject.code})</h2>
                </div>
                <div className="text-right">
                  <span className="text-2xs uppercase font-bold text-gray-600 block">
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
                <h3 className="text-sm font-bold uppercase tracking-wider text-gray-600 mb-2">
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
                        className="p-2.5 rounded-xl border border-gray-200 bg-white flex items-center justify-between"
                      >
                        <div>
                          <span className="font-bold text-sm text-gray-900 block">{crit.name}</span>
                          <span className="text-2xs text-gray-600">
                            {critScore.totalRated === 0
                              ? 'Nicht bewertet'
                              : `${pos} von ${critScore.totalRated} bewerteten Merkmalen positiv`}
                          </span>
                        </div>
                        {critScore.totalRated === 0 ? (
                          <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-2xs font-bold">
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
                <h3 className="text-sm font-bold uppercase tracking-wider text-gray-600 mb-1">
                  Vereinbarte Entwicklungsziele &amp; Nächste Schritte ({sr.subject.code})
                </h3>
                <div className="p-3 rounded-xl border border-gray-200 bg-gray-50 min-h-[50px]">
                  <p className="text-sm text-gray-700 italic">
                    {sr.evalRecord?.nextStep ||
                      sr.evalRecord?.comment || (
                        <span className="text-gray-500">Noch keine Eintragung.</span>
                      )}
                  </p>
                </div>
              </div>
            </div>
          ))}

          {/* Signatures */}
          <div className="grid grid-cols-3 gap-8 pt-8 mt-6 border-t border-gray-300 text-center text-sm text-gray-600">
            <div>
              <div className="border-b border-slate-400 mb-1 h-8" />
              <span>Unterschrift Lehrperson</span>
            </div>
            <div>
              <div className="border-b border-slate-400 mb-1 h-8" />
              <span>Unterschrift Erziehungsberechtigte</span>
            </div>
            <div>
              <div className="border-b border-slate-400 mb-1 h-8" />
              <span>Unterschrift Schülerin / Schüler</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
