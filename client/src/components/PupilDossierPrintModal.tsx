import React, { useMemo } from 'react';
import { Download, FileText } from 'lucide-react';
import type { PupilBehaviorProfile } from '../types';
import { formatDeAtDate } from '../lib/dateFormat';
import {
  buildUnifiedHistoryEntries,
  describePupilHistoryFilter,
  hasActivePupilHistoryFilter,
  type PupilProfileFilterState,
  type UnifiedHistoryEntry,
} from '../lib/pupilProfileExport';
import { PrintReportModalShell } from './PrintReportModalShell';
import { Button } from './ui';

export interface PupilDossierPrintModalProps {
  profile: PupilBehaviorProfile;
  filteredCards: PupilBehaviorProfile['cards'];
  filteredTimeouts: PupilBehaviorProfile['timeouts'];
  filter: PupilProfileFilterState;
  onExportCsv: () => void;
  onClose: () => void;
}

function getGradeBadgeClasses(grade: PupilBehaviorProfile['calculation']['behaviorGrade']): string {
  switch (grade) {
    case 'Sehr gut':
      return 'bg-emerald-500/15 text-positive border-emerald-500/40';
    case 'Gut':
      return 'bg-sky-500/15 text-info border-sky-500/40';
    case 'Zufriedenstellend':
      return 'bg-amber-500/15 text-caution border-amber-500/40';
    default:
      return 'bg-rose-500/15 text-critical border-rose-500/40';
  }
}

function getStageDotClass(level: number): string {
  if (level > 0) return 'bg-positive';
  if (level === 0) return 'bg-on-surface-muted';
  if (level >= -2) return 'bg-caution';
  return 'bg-critical';
}

function getActionLevelTextClass(level: number): string {
  if (level > 0) return 'text-positive';
  if (level === 0) return 'text-on-surface-variant';
  if (level >= -2) return 'text-caution';
  return 'text-critical';
}

function getHistoryEntryClasses(entryType: UnifiedHistoryEntry['entryType']): {
  borderLeft: string;
  badge: string;
} {
  switch (entryType) {
    case 'green':
      return {
        borderLeft: 'border-l-emerald-600',
        badge: 'bg-emerald-500/15 text-positive border-emerald-500/30',
      };
    case 'yellow':
      return {
        borderLeft: 'border-l-amber-600',
        badge: 'bg-amber-500/15 text-caution border-amber-500/30',
      };
    case 'red':
      return {
        borderLeft: 'border-l-rose-600',
        badge: 'bg-rose-500/15 text-critical border-rose-500/30',
      };
    case 'timeout':
      return {
        borderLeft: 'border-l-indigo-600',
        badge: 'bg-indigo-500/15 text-info border-indigo-500/30',
      };
    case 'cooldown':
    default:
      return {
        borderLeft: 'border-l-sky-600',
        badge: 'bg-sky-500/15 text-info border-sky-500/30',
      };
  }
}

export const PupilDossierPrintModal: React.FC<PupilDossierPrintModalProps> = ({
  profile,
  filteredCards,
  filteredTimeouts,
  filter,
  onExportCsv,
  onClose,
}) => {
  const { pupil, calculation, stages, cards, timeouts, actions } = profile;
  const grade = calculation.behaviorGrade;

  const hasActiveFilter = hasActivePupilHistoryFilter(filter);
  const filterSummary = describePupilHistoryFilter(filter);
  const createdDateLabel = formatDeAtDate(new Date().toISOString(), '');

  const activeStage = useMemo(() => {
    if (calculation.stageInfo) return calculation.stageInfo;
    return stages.find((s) => s.level === calculation.currentStage) ?? null;
  }, [calculation, stages]);

  const counts = useMemo(() => {
    const stats = calculation.stats;
    const green = stats?.greenCount ?? cards.filter((c) => c.card_type === 'green').length;
    const yellow = stats?.yellowCount ?? cards.filter((c) => c.card_type === 'yellow').length;
    const red = stats?.redCount ?? cards.filter((c) => c.card_type === 'red').length;
    const timeout = stats?.timeoutCount ?? timeouts.filter((t) => t.kind !== 'cooldown').length;
    const cooldown =
      cards.filter((c) => c.card_type === 'cooldown').length +
      timeouts.filter((t) => t.kind === 'cooldown').length;

    return { green, yellow, red, timeout, cooldown };
  }, [calculation.stats, cards, timeouts]);

  const unifiedHistory = useMemo(
    () => buildUnifiedHistoryEntries(filteredCards, filteredTimeouts),
    [filteredCards, filteredTimeouts],
  );

  const sortedActions = useMemo(
    () =>
      [...actions].sort(
        (a, b) =>
          new Date(b.action_date || b.created_at).getTime() -
          new Date(a.action_date || a.created_at).getTime(),
      ),
    [actions],
  );

  const totalHistoryCount = cards.length + timeouts.length;
  const historyHeadingCount = hasActiveFilter
    ? `${unifiedHistory.length} von ${totalHistoryCount} Einträgen`
    : `${unifiedHistory.length} ${unifiedHistory.length === 1 ? 'Eintrag' : 'Einträge'}`;

  const stageLevelLabel =
    calculation.currentStage > 0
      ? `+${calculation.currentStage}`
      : String(calculation.currentStage);

  const handlePrint = () => {
    window.print();
  };

  return (
    <PrintReportModalShell
      icon={<FileText className="w-5 h-5 text-caution shrink-0" aria-hidden="true" />}
      title={`Gesamt-Dossier Druckansicht · ${pupil.fullName} (Klasse ${pupil.className})`}
      titleId="pupil-dossier-print-title"
      printLabel="Drucken / Als PDF speichern"
      maxWidthClass="max-w-5xl"
      contentId="printable-pupil-dossier"
      contentClassName="p-6 sm:p-10 print:p-2 font-sans"
      extraActions={
        <Button
          variant="secondary"
          size="sm"
          onClick={onExportCsv}
          className="rounded-xl px-3.5 py-2 gap-1.5"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>CSV exportieren</span>
        </Button>
      }
      onPrint={handlePrint}
      onClose={onClose}
    >
      <article className="mx-auto w-full max-w-3xl space-y-7 text-on-surface">
        {/* 1. Document Header Metadata */}
        <div className="border-b border-hairline pb-5">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div>
              <p className="text-2xs font-semibold uppercase tracking-wider text-on-surface-muted mb-1">
                SMILE · Pädagogisches Verhaltensdossier
              </p>
              <h3 className="text-2xl font-bold tracking-tight text-on-surface">
                {pupil.fullName}
              </h3>
              <p className="text-sm font-medium text-on-surface-variant mt-1">
                Klasse {pupil.className} · Rang: {pupil.currentRank}
              </p>
            </div>

            <div className="sm:text-right flex flex-col sm:items-end justify-between gap-2">
              <span
                className={`inline-flex items-center px-3 py-1 rounded-full text-2xs font-semibold border ${getGradeBadgeClasses(grade)}`}
              >
                Verhaltensnote: {grade}
              </span>
              <p className="text-2xs text-on-surface-muted tabular">
                {hasActiveFilter
                  ? `Aktive Filter: ${filterSummary} · Erstellt am ${createdDateLabel}`
                  : `Umfang: Alle Einträge · Erstellt am ${createdDateLabel}`}
              </p>
            </div>
          </div>
        </div>

        {/* 2. Section 1: Compact Stufenpyramide Summary */}
        <section aria-labelledby="dossier-section-pyramid" className="print-avoid-break">
          <h4
            id="dossier-section-pyramid"
            className="text-sm font-bold uppercase tracking-wide text-on-surface mb-3"
          >
            1. Stufenpyramide &amp; Übersicht
          </h4>
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 bg-surface-1 border border-hairline rounded-lg px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                aria-hidden="true"
                className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${getStageDotClass(calculation.currentStage)}`}
              />
              <span className="text-sm font-semibold text-on-surface">
                Stufe {stageLevelLabel}
                {activeStage?.title ? ` · ${activeStage.title}` : ''}
              </span>
            </div>
            <div className="text-2xs font-medium text-on-surface-variant tabular flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-positive font-semibold">{counts.green} Grün</span>
              <span aria-hidden="true" className="text-hairline-strong">
                ·
              </span>
              <span className="text-caution font-semibold">{counts.yellow} Gelb</span>
              <span aria-hidden="true" className="text-hairline-strong">
                ·
              </span>
              <span className="text-critical font-semibold">{counts.red} Rot</span>
              <span aria-hidden="true" className="text-hairline-strong">
                ·
              </span>
              <span className="text-info font-semibold">{counts.timeout} Time-Out</span>
              <span aria-hidden="true" className="text-hairline-strong">
                ·
              </span>
              <span className="text-on-surface-muted font-medium">{counts.cooldown} Cool-Down</span>
            </div>
          </div>
        </section>

        {/* 3. Section 2: Documented Stage Actions */}
        <section aria-labelledby="dossier-section-actions">
          <h4
            id="dossier-section-actions"
            className="text-sm font-bold uppercase tracking-wide text-on-surface mb-3"
          >
            2. Dokumentierte Maßnahmen ({sortedActions.length})
          </h4>
          {sortedActions.length === 0 ? (
            <p className="text-sm text-on-surface-muted italic bg-surface-1 border border-hairline rounded-lg px-4 py-3">
              Keine Maßnahmen dokumentiert.
            </p>
          ) : (
            <div className="overflow-x-auto border border-hairline rounded-lg">
              <table
                aria-labelledby="dossier-section-actions"
                className="w-full text-left border-collapse"
              >
                <thead>
                  <tr className="bg-surface-1 border-b border-hairline text-2xs font-semibold uppercase tracking-wider text-on-surface-variant">
                    <th scope="col" className="py-2.5 px-3.5 w-24">
                      Stufe
                    </th>
                    <th scope="col" className="py-2.5 px-3.5 w-40">
                      Maßnahme
                    </th>
                    <th scope="col" className="py-2.5 px-3.5">
                      Notiz
                    </th>
                    <th scope="col" className="py-2.5 px-3.5 w-24">
                      Lehrkraft
                    </th>
                    <th scope="col" className="py-2.5 px-3.5 w-28 text-right">
                      Datum
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline text-sm text-on-surface bg-surface-0">
                  {sortedActions.map((act) => {
                    const levelStr =
                      act.stage_level > 0 ? `+${act.stage_level}` : String(act.stage_level);
                    return (
                      <tr key={act.id}>
                        <td
                          className={`py-2.5 px-3.5 font-semibold whitespace-nowrap ${getActionLevelTextClass(act.stage_level)}`}
                        >
                          Stufe {levelStr}
                        </td>
                        <td className="py-2.5 px-3.5 font-medium text-on-surface">
                          <span>{act.stage_title}</span>
                          {act.tag_label && (
                            <span className="block text-2xs text-on-surface-muted mt-0.5">
                              {act.tag_label}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3.5 text-on-surface-variant">
                          {act.notes?.trim() || '—'}
                        </td>
                        <td className="py-2.5 px-3.5 font-medium text-on-surface-variant whitespace-nowrap">
                          {act.teacher_short || act.teacher_name || 'Lehrkraft'}
                        </td>
                        <td className="py-2.5 px-3.5 text-right text-on-surface-muted tabular whitespace-nowrap">
                          {formatDeAtDate(act.action_date || act.created_at, '—')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 4. Section 3: Filtered Cards & Lernwerkstatt Timeouts */}
        <section aria-labelledby="dossier-section-history">
          <h4
            id="dossier-section-history"
            className="text-sm font-bold uppercase tracking-wide text-on-surface mb-3"
          >
            3. Karten- &amp; Vorfallshistorie ({historyHeadingCount})
          </h4>
          {unifiedHistory.length === 0 ? (
            <p className="text-sm text-on-surface-muted italic bg-surface-1 border border-hairline rounded-lg px-4 py-3">
              {hasActiveFilter && totalHistoryCount > 0
                ? 'Keine Einträge für die aktuellen Filter gefunden.'
                : 'Keine Verhaltenskarten oder Lernwerkstatt-Einsätze verzeichnet.'}
            </p>
          ) : (
            <div className="space-y-2.5">
              {unifiedHistory.map((entry) => {
                const styles = getHistoryEntryClasses(entry.entryType);
                return (
                  <div
                    key={entry.id}
                    className={`border border-hairline border-l-4 ${styles.borderLeft} rounded-r-lg px-4 py-2.5 bg-surface-0 flex flex-col sm:flex-row sm:items-start justify-between gap-2 print-avoid-break`}
                  >
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-2xs font-semibold shrink-0 ${styles.badge}`}
                        >
                          {entry.typeLabel}
                        </span>
                        {entry.tagLabel && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-surface-2 border border-hairline text-2xs font-medium text-on-surface-variant">
                            {entry.tagLabel}
                          </span>
                        )}
                        {entry.retroactive && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-surface-2 border border-hairline text-2xs font-semibold text-on-surface-variant">
                            Nachtrag
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-on-surface">
                        {entry.description || 'Ohne Zusatznotiz vergeben'}
                      </p>
                      {entry.resolutionNote && (
                        <p className="text-2xs text-on-surface-variant">
                          <strong className="text-positive">
                            Rückmeldung{entry.resolvedByShort ? ` (${entry.resolvedByShort})` : ''}:
                          </strong>{' '}
                          {entry.resolutionNote}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-2xs text-on-surface-muted shrink-0 sm:ml-4 tabular">
                      <span className="font-semibold text-on-surface-variant">
                        {entry.teacherShort}
                      </span>
                      <span>{formatDeAtDate(entry.timestamp, '—')}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </article>
    </PrintReportModalShell>
  );
};
