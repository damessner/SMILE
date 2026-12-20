/**
 * Standalone HTML export for the all-classes conference export.
 *
 * The modal's screen/print view is styled with Tailwind; a downloaded file has no
 * stylesheet, so this module builds a self-contained document with a small,
 * dedicated stylesheet instead: automatic A4 pagination per class, print-ready without the app.
 */

import { formatDeAtDate } from './dateFormat';
import { exportPalette } from './exportPalette';
import type { ConferencePupilSummary, SchoolClass } from '../types';

export type ConferenceExportFilter = 'all' | 'before' | 'after';

export interface ConferenceExportPupil {
  id?: number;
  index: number;
  name: string;
  participation: string;
  lehrlingVotes: number;
  geselleVotes: number;
  meisterVotes: number;
  pctLehrling: number;
  pctGeselle: number;
  pctMeister: number;
  suggestedRank: string | null;
  hasRedCardDemotion: boolean;
  confirmedRank: string | null;
  redCards: number;
  yellowCards: number;
  note: string;
}

export interface ConferenceExportClass {
  classId?: number;
  className: string;
  kvInfo: string;
  totalPupils: number;
  totalClassTeachers: number;
  confirmedCount: number;
  openDecisionCount: number;
  lehrlingCount: number;
  geselleCount: number;
  meisterCount: number;
  pctLehrling: number;
  pctGeselle: number;
  pctMeister: number;
  pupils: ConferenceExportPupil[];
}

export interface ConferenceExportClassSource {
  classInfo: Pick<SchoolClass, 'id' | 'name' | 'headTeacher1' | 'headTeacher2'>;
  totalClassTeachers: number;
  summary: ConferencePupilSummary[];
}

export interface ConferenceExportOptions {
  classes: ConferenceExportClass[];
  filterLabel: string;
  generatedAt: string;
  exportFilter?: ConferenceExportFilter;
  roundName?: string | null;
  submissionDeadline?: string | null;
  officialConferenceDate?: string | null;
}

/** Escapes text for safe interpolation into HTML. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Participation cell for the export table: submitted teachers over the class's
 * eligible teachers, with the rounded share (e.g. "3/7 (43 %)"). Without
 * eligible teachers the cell shows a dash instead of a misleading 0 %.
 */
export function formatParticipation(submittedTeachers: number, eligibleTeachers: number): string {
  if (eligibleTeachers <= 0) return '—';
  const pct = Math.round((submittedTeachers / eligibleTeachers) * 100);
  return `${submittedTeachers}/${eligibleTeachers} (${pct} %)`;
}

function participationLabel(p: ConferencePupilSummary, classTotalTeachers: number): string {
  const submitted =
    p.participation?.submittedTeachers ??
    new Set((p.teacherVotes ?? []).filter((v) => v.isSubmitted).map((v) => v.teacherId)).size;
  const eligible = p.participation?.eligibleTeachers ?? classTotalTeachers;
  return formatParticipation(submitted, eligible);
}

/**
 * Pure builder that computes all class and pupil export metrics once so both
 * the print preview and the standalone HTML export render identical figures.
 */
export function buildConferenceExportClass(
  source: ConferenceExportClassSource,
  exportFilter: ConferenceExportFilter = 'all',
): ConferenceExportClass {
  const { classInfo, totalClassTeachers, summary } = source;
  const totalPupils = summary.length;
  const confirmedCount = summary.filter((p) => p.isConfirmed).length;
  const filteredSummary =
    exportFilter === 'after' ? summary.filter((p) => p.isConfirmed === true) : summary;

  const rankForStats = (p: ConferencePupilSummary): string | null => {
    if (exportFilter === 'before') {
      return p.suggestedRank;
    }
    if (exportFilter === 'after') {
      return p.isConfirmed ? p.finalRank : null;
    }
    return p.isConfirmed ? p.finalRank : p.suggestedRank;
  };

  const lehrlingCount = filteredSummary.filter((p) => rankForStats(p) === 'Lehrling').length;
  const geselleCount = filteredSummary.filter((p) => rankForStats(p) === 'Geselle').length;
  const meisterCount = filteredSummary.filter((p) => rankForStats(p) === 'Meister').length;
  const statsDenominator = exportFilter === 'after' ? confirmedCount : totalPupils;
  const classPct = (n: number) =>
    statsDenominator > 0 ? Math.round((n / statsDenominator) * 100) : 0;

  return {
    classId: classInfo.id,
    className: classInfo.name,
    kvInfo:
      [classInfo.headTeacher1, classInfo.headTeacher2].filter(Boolean).join(' & ') ||
      'Klassenvorstand',
    totalPupils,
    totalClassTeachers,
    confirmedCount,
    openDecisionCount: totalPupils - confirmedCount,
    lehrlingCount,
    geselleCount,
    meisterCount,
    pctLehrling: classPct(lehrlingCount),
    pctGeselle: classPct(geselleCount),
    pctMeister: classPct(meisterCount),
    pupils: filteredSummary.map((p, pIdx) => {
      const vStats = p.voteStats || { Lehrling: 0, Geselle: 0, Meister: 0 };
      const totalVotes = vStats.Lehrling + vStats.Geselle + vStats.Meister;
      const votePct = (n: number) => (totalVotes > 0 ? Math.round((n / totalVotes) * 100) : 0);

      return {
        id: p.id,
        index: pIdx + 1,
        name: p.fullName,
        participation: participationLabel(p, totalClassTeachers),
        lehrlingVotes: vStats.Lehrling,
        geselleVotes: vStats.Geselle,
        meisterVotes: vStats.Meister,
        pctLehrling: vStats.pctLehrling ?? votePct(vStats.Lehrling),
        pctGeselle: vStats.pctGeselle ?? votePct(vStats.Geselle),
        pctMeister: vStats.pctMeister ?? votePct(vStats.Meister),
        suggestedRank: p.suggestedRank,
        hasRedCardDemotion: p.hasRedCardDemotion,
        confirmedRank: p.isConfirmed ? p.finalRank : null,
        redCards: p.cards?.red?.length ?? 0,
        yellowCards: p.cards?.yellow?.length ?? 0,
        note: p.overrideReason || p.teacherVotes?.[0]?.comment || '—',
      };
    }),
  };
}

export function buildConferenceExportClasses(
  sources: ConferenceExportClassSource[],
  exportFilter: ConferenceExportFilter = 'all',
): ConferenceExportClass[] {
  return sources.map((source) => buildConferenceExportClass(source, exportFilter));
}

function voteBar(pupil: ConferenceExportPupil): string {
  const total = pupil.lehrlingVotes + pupil.geselleVotes + pupil.meisterVotes;
  if (total === 0) {
    return '<span class="muted">Keine Voten</span>';
  }
  const counts = [
    `${pupil.lehrlingVotes} L${pupil.pctLehrling > 0 ? ` (${pupil.pctLehrling}%)` : ''}`,
    `${pupil.geselleVotes} G${pupil.pctGeselle > 0 ? ` (${pupil.pctGeselle}%)` : ''}`,
    `${pupil.meisterVotes} M${pupil.pctMeister > 0 ? ` (${pupil.pctMeister}%)` : ''}`,
  ].join(' · ');
  return `
            <div class="votebar">
              <span class="rose" style="width:${pupil.pctLehrling}%"></span>
              <span class="blue" style="width:${pupil.pctGeselle}%"></span>
              <span class="amber" style="width:${pupil.pctMeister}%"></span>
            </div>
            <div class="votecounts">${counts}</div>`;
}

function pupilRow(pupil: ConferenceExportPupil, exportFilter: ConferenceExportFilter): string {
  const suggestion = `${escapeHtml(pupil.suggestedRank ?? 'Ausstehend')}${pupil.hasRedCardDemotion ? ' (Rangabzug Karten)' : ''}`;
  const decision = pupil.confirmedRank
    ? `✓ ${escapeHtml(pupil.confirmedRank)}`
    : '○ Ausstehend';
  const cards = [
    pupil.redCards > 0 ? `<span class="card red">${pupil.redCards} rot</span>` : '',
    pupil.yellowCards > 0 ? `<span class="card yellow">${pupil.yellowCards} gelb</span>` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const voteAndSuggestionCells =
    exportFilter === 'after'
      ? ''
      : `
              <td class="votes">${voteBar(pupil)}</td>
              <td>${suggestion}</td>`;
  const decisionCell =
    exportFilter === 'before'
      ? ''
      : `
              <td>${decision}</td>`;
  return `
            <tr>
              <td class="num">${pupil.index}</td>
              <td class="name">${escapeHtml(pupil.name)}</td>
              <td>${escapeHtml(pupil.participation)}</td>${voteAndSuggestionCells}${decisionCell}
              <td>${cards ? `${cards}<div class="note">${escapeHtml(pupil.note)}</div>` : `<div class="note">${escapeHtml(pupil.note)}</div>`}</td>
            </tr>`;
}

interface ClassPageRenderMeta {
  filterLabel: string;
  generatedAt: string;
  exportFilter: ConferenceExportFilter;
  displayRoundName: string;
  displaySubmissionDeadline: string;
  displayConferenceDate: string;
}

function classPage(cls: ConferenceExportClass, meta: ClassPageRenderMeta): string {
  const {
    filterLabel,
    generatedAt,
    exportFilter,
    displayRoundName,
    displaySubmissionDeadline,
    displayConferenceDate,
  } = meta;
  const colSpan = exportFilter === 'before' ? 6 : exportFilter === 'after' ? 5 : 7;
  const emptyMessage =
    exportFilter === 'after' && cls.totalPupils > 0
      ? 'Noch keine bestätigten Konferenz-Beschlüsse für diese Klasse vorhanden.'
      : 'Keine Schüler*innen in dieser Klasse eingetragen.';
  const pupilRows = cls.pupils.length
    ? cls.pupils.map((p) => pupilRow(p, exportFilter)).join('')
    : `<tr><td colspan="${colSpan}" class="muted">${emptyMessage}</td></tr>`;
  const statsHeading =
    exportFilter === 'after'
      ? `Klassenstatistik (${cls.confirmedCount} bestätigte Beschlüsse · ${cls.openDecisionCount} offen)`
      : `Klassenstatistik (${cls.totalPupils} Schüler*innen · ${cls.confirmedCount} Beschlüsse bestätigt, ${cls.openDecisionCount} offen)`;
  const voteAndSuggestionHeaders =
    exportFilter === 'after'
      ? ''
      : `
              <th>Voten je Kategorie (Lehrkräfte)</th>
              <th>Vorschlag</th>`;
  const decisionHeader =
    exportFilter === 'before'
      ? ''
      : `
              <th>Konferenz-Beschluss</th>`;
  return `
    <section class="page">
      <div>
        <header class="head">
          <div>
            <div class="brand">
              <span class="logo">SMILE</span>
              <span class="chip">MS Weissenbach</span>
              <span class="muted">· ${escapeHtml(displayRoundName)}</span>
            </div>
            <div class="classline">
              <h1>Klasse ${escapeHtml(cls.className)}</h1>
              <span class="badge">${escapeHtml(filterLabel)}</span>
            </div>
          </div>
          <div class="meta">
            <div><strong>Klassenvorstand:</strong> ${escapeHtml(cls.kvInfo)}</div>
            <div><strong>Schülerzahl:</strong> ${cls.totalPupils} · <strong>Lehrkräfte:</strong> ${cls.totalClassTeachers}</div>
            <div><strong>Stichtag:</strong> ${escapeHtml(displaySubmissionDeadline)} · <strong>Konferenz:</strong> ${escapeHtml(displayConferenceDate)}</div>
          </div>
        </header>

        <div class="stats">
          <div class="stats-title">
            ${statsHeading}
            <span class="muted">Stand: ${escapeHtml(generatedAt)}</span>
          </div>
          <div class="statgrid">
            <div class="stat rose-bg"><span>Lehrling</span><strong>${cls.lehrlingCount} (${cls.pctLehrling}%)</strong></div>
            <div class="stat blue-bg"><span>Geselle</span><strong>${cls.geselleCount} (${cls.pctGeselle}%)</strong></div>
            <div class="stat amber-bg"><span>Meister</span><strong>${cls.meisterCount} (${cls.pctMeister}%)</strong></div>
          </div>
          <div class="bar">
            <span class="rose" style="width:${cls.pctLehrling}%"></span>
            <span class="blue" style="width:${cls.pctGeselle}%"></span>
            <span class="amber" style="width:${cls.pctMeister}%"></span>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th class="num">Nr.</th>
              <th>Schüler*in</th>
              <th>Beteiligung</th>${voteAndSuggestionHeaders}${decisionHeader}
              <th>Karten &amp; Anmerkung</th>
            </tr>
          </thead>
          <tbody>${pupilRows}
          </tbody>
        </table>
      </div>
      <footer class="sign">
        <span>Erstellt am: ${escapeHtml(generatedAt)} · SMILE Konferenzprotokoll</span>
        <span class="sign-lines"><span>Klassenvorstand: ____________________</span><span>Konferenzleitung: ____________________</span></span>
      </footer>
    </section>`;
}

export function buildConferenceExportHtml(options: ConferenceExportOptions): string {
  const {
    classes,
    filterLabel,
    generatedAt,
    exportFilter = 'all',
    roundName = null,
    submissionDeadline = null,
    officialConferenceDate = null,
  } = options;
  const p = exportPalette;
  const meta: ClassPageRenderMeta = {
    filterLabel,
    generatedAt,
    exportFilter,
    displayRoundName: roundName?.trim() || 'Aktuelle Runde',
    displaySubmissionDeadline: formatDeAtDate(submissionDeadline),
    displayConferenceDate: formatDeAtDate(officialConferenceDate),
  };
  const pages = classes.map((cls) => classPage(cls, meta)).join('');

  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>Gesamtexport Konferenz (Alle Klassen)</title>
<style>
  @page { size: A4 portrait; margin: 6mm 8mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    color: ${p.ink};
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .page {
    page-break-after: always;
    break-after: page;
    display: block;
    padding: 4mm 0;
  }
  .page:last-child { page-break-after: auto; break-after: auto; }
  .muted { color: ${p.muted}; font-weight: 400; }
  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    border-bottom: 2px solid ${p.ink};
    padding-bottom: 6px;
    margin-bottom: 8px;
  }
  .brand { display: flex; align-items: center; gap: 8px; }
  .logo { font-weight: 800; font-size: 16px; letter-spacing: -0.02em; }
  .chip {
    font-size: 10.5px;
    padding: 1px 7px;
    border: 1px solid ${p.border};
    border-radius: 4px;
    background: ${p.surface};
    font-weight: 700;
    color: ${p.body};
  }
  .classline { display: flex; align-items: center; gap: 10px; margin-top: 4px; }
  h1 { font-size: 17px; margin: 0; text-transform: uppercase; letter-spacing: -0.02em; }
  .badge {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 6px;
    font-weight: 700;
    background: ${p.badgeBg};
    color: ${p.badgeFg};
    border: 1px solid ${p.badgeBorder};
  }
  .meta { text-align: right; font-size: 10.5px; color: ${p.faint}; line-height: 1.45; }
  .stats {
    background: ${p.surfaceAlt};
    border: 1px solid ${p.border};
    border-radius: 10px;
    padding: 6px 8px;
    margin-bottom: 8px;
    font-size: 10.5px;
  }
  .stats-title { display: flex; justify-content: space-between; font-weight: 700; margin-bottom: 5px; }
  .statgrid { display: flex; gap: 6px; margin-bottom: 5px; }
  .stat {
    flex: 1;
    border: 1px solid ${p.border};
    border-radius: 6px;
    padding: 3px 6px;
    display: flex;
    justify-content: space-between;
  }
  .rose-bg { background: ${p.roseBg}; }
  .blue-bg { background: ${p.blueBg}; }
  .amber-bg { background: ${p.amberBg}; }
  .bar, .votebar {
    display: flex;
    height: 6px;
    border-radius: 3px;
    overflow: hidden;
    background: ${p.track};
  }
  .votebar { height: 5px; margin-bottom: 2px; }
  .bar span, .votebar span { display: block; height: 100%; }
  .rose { background: ${p.rose}; }
  .blue { background: ${p.blue}; }
  .amber { background: ${p.amber}; }
  table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  th, td { border: 1px solid ${p.border}; padding: 3px 5px; text-align: left; vertical-align: top; }
  th { background: ${p.surface}; font-size: 10px; text-transform: uppercase; letter-spacing: 0.02em; }
  .num { width: 4%; text-align: center; }
  .name { font-weight: 700; }
  .votes { width: 17%; }
  .votecounts { font-size: 9.5px; color: ${p.faint}; }
  .note { font-size: 9.5px; color: ${p.faint}; margin-top: 2px; overflow-wrap: break-word; }
  .card {
    display: inline-block;
    font-size: 9px;
    padding: 0 5px;
    border-radius: 4px;
    font-weight: 700;
    margin-right: 3px;
  }
  .card.red { background: ${p.roseCardBg}; color: ${p.roseCardFg}; border: 1px solid ${p.roseCardBorder}; }
  .card.yellow { background: ${p.amberCardBg}; color: ${p.amberCardFg}; border: 1px solid ${p.amberCardBorder}; }
  .sign {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-top: 12px;
    border-top: 1px solid ${p.border};
    padding-top: 5px;
    font-size: 10px;
    color: ${p.faint};
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .sign-lines { display: flex; gap: 18px; }
</style>
</head>
<body>${pages}
</body>
</html>
`;
}
