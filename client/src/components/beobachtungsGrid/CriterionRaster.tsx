import React from 'react';
import { Crown } from 'lucide-react';
import type { SoftLock } from '../../hooks/useLiveSync';
import { findItemForSubjects } from '../../lib/pupilItems';
import type { PupilWithData, RubricCriterion } from '../../types';
import { CriterionItemCell } from './CriterionItemCell';

interface CriterionRasterProps {
  id?: string;
  criteria: RubricCriterion[];
  pupil: PupilWithData;
  subjectCodes: string[];
  softLocks: Map<string, SoftLock>;
  writeBlocked: boolean;
  onQuickFill: (crit: RubricCriterion, rating: string) => void;
  onRateItem: (criterionId: string, itemKey: string, rating: string) => void;
  onItemFocus: (itemKey: string) => void;
  onItemBlur: (itemKey: string) => void;
}

export const CriterionRaster: React.FC<CriterionRasterProps> = ({
  id,
  criteria,
  pupil,
  subjectCodes,
  softLocks,
  writeBlocked,
  onQuickFill,
  onRateItem,
  onItemFocus,
  onItemBlur,
}) => {
  return (
    /* grid-shell makes the raster a CSS container: cells adapt to the grid's
       own width (split-screen iPad included), not just the viewport. */
    <div id={id} className="grid-shell space-y-3">
      {criteria.map((crit) => (
        <div
          key={crit.id}
          className="bg-surface-0/60 border border-hairline/80 rounded-2xl p-3 sm:p-3.5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-1.5 border-b border-hairline/60">
            <div>
              <h3 className="text-sm font-bold text-on-surface flex items-center gap-1.5">
                <span>{crit.name}</span>
              </h3>
            </div>

            {/* Category Quick Fill Buttons */}
            <div className="flex items-center gap-1 bg-surface-1 border border-hairline/90 p-0.5 rounded-lg">
              <span className="text-2xs text-on-surface-muted/80 uppercase font-bold px-1 hidden sm:inline">
                Alle:
              </span>
              <button
                type="button"
                disabled={writeBlocked}
                onClick={() => onQuickFill(crit, 'crown')}
                title="Alle Merkmale dieser Kategorie mit Krone (👑) füllen"
                aria-label="Alle Merkmale dieser Kategorie mit Krone füllen"
                className="pressable focus-ring w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-md bg-amber-400/15 hover:bg-amber-400/30 text-caution flex items-center justify-center transition disabled:opacity-30"
              >
                <Crown className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={writeBlocked}
                onClick={() => onQuickFill(crit, 'smile')}
                title="Alle Merkmale dieser Kategorie mit Gut (😊) füllen"
                aria-label="Alle Merkmale dieser Kategorie mit Gut füllen"
                className="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-md bg-emerald-500/15 hover:bg-emerald-500/30 text-positive text-sm flex items-center justify-center transition disabled:opacity-30"
              >
                😊
              </button>
              <button
                type="button"
                disabled={writeBlocked}
                onClick={() => onQuickFill(crit, 'struggle')}
                title="Alle Merkmale dieser Kategorie mit Mühe (😖) füllen"
                aria-label="Alle Merkmale dieser Kategorie mit Mühe füllen"
                className="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-md bg-amber-500/15 hover:bg-amber-500/30 text-caution text-sm flex items-center justify-center transition disabled:opacity-30"
              >
                😖
              </button>
              <button
                type="button"
                disabled={writeBlocked}
                onClick={() => onQuickFill(crit, 'sad')}
                title="Alle Merkmale dieser Kategorie mit Traurig (😢) füllen"
                aria-label="Alle Merkmale dieser Kategorie mit Traurig füllen"
                className="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-md bg-rose-500/15 hover:bg-rose-500/30 text-critical text-sm flex items-center justify-center transition disabled:opacity-30"
              >
                😢
              </button>
              <button
                type="button"
                disabled={writeBlocked}
                onClick={() => onQuickFill(crit, 'newstart')}
                title="Alle Merkmale dieser Kategorie mit Neustart (🔄) füllen"
                aria-label="Alle Merkmale dieser Kategorie mit Neustart füllen"
                className="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-md bg-sky-500/15 hover:bg-sky-500/30 text-info text-sm flex items-center justify-center transition disabled:opacity-30"
              >
                🔄
              </button>
              <button
                type="button"
                disabled={writeBlocked}
                onClick={() => onQuickFill(crit, '')}
                title="Kategorie leeren"
                aria-label="Kategorie leeren"
                className="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-md bg-surface-2 hover:bg-surface-bright text-on-surface-muted text-sm flex items-center justify-center transition disabled:opacity-30"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 @xl:grid-cols-2 @5xl:grid-cols-3 gap-2 @xl:gap-2.5">
            {crit.items.map((it) => {
              // The rating shown here comes from the merged view of the subjects in scope, but
              // a write must carry the version of the subject it targets. In Gesamt mode each
              // subject's row has its own version, so sending one subject's version for all
              // of them makes the server's `UPDATE ... WHERE version = $4` match zero rows -
              // a conflict on cells nobody touched. Hence itemVersionForSubject in the grid.
              //
              // Scoped to the subjects in view: a pupil with no evaluation for the active
              // subject renders empty, and never another subject's ratings - which would
              // also be submitted as this subject's rank and sent with a foreign version.
              const itemData = findItemForSubjects(pupil.evaluations, subjectCodes, it.key);
              const currentRating = itemData?.rating;

              // Soft lock check
              const softLock = subjectCodes
                .map((subjectCode) => softLocks.get(`${subjectCode}|${pupil.id}|${it.key}`))
                .find((lock) => lock !== undefined);

              return (
                <CriterionItemCell
                  key={it.key}
                  itemKey={it.key}
                  description={it.desc || it.label}
                  currentRating={currentRating}
                  softLock={softLock}
                  writeBlocked={writeBlocked}
                  onFocus={() => onItemFocus(it.key)}
                  onBlur={() => onItemBlur(it.key)}
                  onSelectRating={(rating) => onRateItem(crit.id, it.key, rating)}
                />
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};
