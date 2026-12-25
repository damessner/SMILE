import type { PupilBehaviorProfile } from '../types';
import type { PupilHistoryEntryType } from '../components/PupilProfileModal';
import { escapeCsvCell } from './csvExport';
import { formatDeAtDate, formatDeAtDateTime } from './dateFormat';

export const CSV_UTF8_BOM = '\ufeff';

export interface PupilProfileFilterState {
  types: PupilHistoryEntryType[];
  startDate: string;
  endDate: string;
  tagId: string;
  tagLabel?: string;
  query: string;
}

export interface UnifiedHistoryEntry {
  id: string;
  source: 'card' | 'timeout';
  entryType: PupilHistoryEntryType;
  timestamp: string;
  sortMs: number;
  categoryLabel: string;
  typeLabel: string;
  tagLabel: string | null;
  description: string;
  resolutionNote: string | null;
  resolvedByShort: string | null;
  statusLabel: string;
  teacherShort: string;
  retroactive: boolean;
}

const HISTORY_TYPE_LABELS: Record<PupilHistoryEntryType, string> = {
  green: 'Grün',
  yellow: 'Gelb',
  red: 'Rot',
  timeout: 'Time-Out',
  cooldown: 'Cool-Down',
};

const CARD_TYPE_LABELS: Record<PupilBehaviorProfile['cards'][number]['card_type'], string> = {
  green: 'Grüne Karte',
  yellow: 'Gelbe Karte',
  red: 'Rote Karte',
  cooldown: 'Cool-Down',
};

const ACTION_STATUS_LABELS: Record<PupilBehaviorProfile['actions'][number]['status'], string> = {
  pending: 'Offen',
  completed: 'Dokumentiert',
  acknowledged: 'Bestätigt',
};

function parseSortMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function formatIsoDayToDe(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  return `${match[3]}.${match[2]}.${match[1]}`;
}

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Sanitizes a German name or class label into a filesystem-safe ASCII slug.
 */
export function sanitizeFilenameSegment(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return normalized || 'unbekannt';
}

export function hasActivePupilHistoryFilter(filter: PupilProfileFilterState): boolean {
  return (
    filter.types.length > 0 ||
    filter.startDate.trim() !== '' ||
    filter.endDate.trim() !== '' ||
    filter.tagId.trim() !== '' ||
    filter.query.trim() !== ''
  );
}

/**
 * Produces a concise human-readable German description of the active Tab 3 history filters.
 */
export function describePupilHistoryFilter(filter: PupilProfileFilterState): string {
  const parts: string[] = [];

  if (filter.types.length > 0) {
    const labels = filter.types.map((t) => HISTORY_TYPE_LABELS[t] ?? t);
    parts.push(`Typ: ${labels.join(', ')}`);
  }

  const start = filter.startDate.trim();
  const end = filter.endDate.trim();
  if (start && end) {
    parts.push(`${formatIsoDayToDe(start)} – ${formatIsoDayToDe(end)}`);
  } else if (start) {
    parts.push(`ab ${formatIsoDayToDe(start)}`);
  } else if (end) {
    parts.push(`bis ${formatIsoDayToDe(end)}`);
  }

  if (filter.tagId.trim() !== '') {
    parts.push(`Tag: ${filter.tagLabel?.trim() || filter.tagId}`);
  }

  const query = filter.query.trim();
  if (query !== '') {
    parts.push(`Stichwort: „${query}“`);
  }

  return parts.length > 0 ? parts.join(' · ') : 'Alle Einträge';
}

/**
 * Builds a descriptive `.csv` filename containing the sanitized pupil name,
 * class name, and active date range (or export date when no range is set).
 */
export function buildPupilProfileCsvFilename(
  pupil: Pick<PupilBehaviorProfile['pupil'], 'fullName' | 'className'>,
  filter: Pick<PupilProfileFilterState, 'startDate' | 'endDate'>,
  now: Date = new Date(),
): string {
  const pupilSlug = sanitizeFilenameSegment(pupil.fullName);
  const classSlug = sanitizeFilenameSegment(pupil.className);
  const start = filter.startDate.trim();
  const end = filter.endDate.trim();

  const dateSuffix =
    start && end
      ? `${start}_bis_${end}`
      : start
        ? `ab_${start}`
        : end
          ? `bis_${end}`
          : formatLocalIsoDate(now);

  return `verhaltensprofil_${pupilSlug}_${classSlug}_${dateSuffix}.csv`;
}

/**
 * Combines filtered cards and filtered timeouts/cool-downs into a unified
 * reverse-chronological list shared by the print dossier and CSV export.
 */
export function buildUnifiedHistoryEntries(
  cards: PupilBehaviorProfile['cards'],
  timeouts: PupilBehaviorProfile['timeouts'],
): UnifiedHistoryEntry[] {
  const cardEntries: UnifiedHistoryEntry[] = cards.map((card) => ({
    id: `card-${card.id}`,
    source: 'card',
    entryType: card.card_type,
    timestamp: card.created_at,
    sortMs: parseSortMs(card.created_at),
    categoryLabel: 'Verhaltenskarte',
    typeLabel: CARD_TYPE_LABELS[card.card_type] ?? card.card_type,
    tagLabel: card.tag_label ?? null,
    description: card.note?.trim() || '',
    resolutionNote: null,
    resolvedByShort: null,
    statusLabel: '',
    teacherShort: card.teacher_short || card.teacher_name || 'SL',
    retroactive: false,
  }));

  const timeoutEntries: UnifiedHistoryEntry[] = timeouts.map((ti) => {
    const isCooldown = ti.kind === 'cooldown';
    const statusText = ti.status === 'resolved' ? 'Erledigt' : 'Aktiv';
    return {
      id: `timeout-${ti.id}`,
      source: 'timeout',
      entryType: isCooldown ? 'cooldown' : 'timeout',
      timestamp: ti.sent_at,
      sortMs: parseSortMs(ti.sent_at),
      categoryLabel: 'Lernwerkstatt',
      typeLabel: isCooldown ? 'Cool-Down' : 'Time-Out · Lernwerkstatt',
      tagLabel: ti.tag_label ?? null,
      description: ti.task_assignment?.trim() || '',
      resolutionNote: ti.resolution_note?.trim() || null,
      resolvedByShort: ti.resolved_by_short ?? null,
      statusLabel: statusText,
      teacherShort: ti.sent_by_short || 'SL',
      retroactive: Boolean(ti.retroactive),
    };
  });

  return [...cardEntries, ...timeoutEntries].sort((a, b) => b.sortMs - a.sortMs);
}

export interface BuildPupilProfileCsvParams {
  profile: PupilBehaviorProfile;
  filteredCards: PupilBehaviorProfile['cards'];
  filteredTimeouts: PupilBehaviorProfile['timeouts'];
  filter: PupilProfileFilterState;
  exportedAt?: Date;
}

interface UnifiedCsvRow {
  sortMs: number;
  cells: Array<string | number | null | undefined>;
}

/**
 * Builds a German-Excel-dialect CSV (`;` delimiter, `\r\n` newlines) containing a
 * unified chronological table of filtered cards, filtered timeouts/cool-downs, and
 * documented stage actions. Every cell passes through `escapeCsvCell`.
 */
export function buildPupilProfileCsv({
  profile,
  filteredCards,
  filteredTimeouts,
  filter,
}: BuildPupilProfileCsvParams): string {
  const filterScope = hasActivePupilHistoryFilter(filter)
    ? `Gefiltert (${describePupilHistoryFilter(filter)})`
    : 'Alle Einträge';

  const header = [
    'Datum',
    'Kategorie',
    'Typ / Stufe',
    'Tag',
    'Beschreibung / Notiz',
    'Rückmeldung / Status',
    'Lehrkraft',
    'Schüler*in',
    'Klasse',
    'Filterumfang',
  ];

  const historyRows: UnifiedCsvRow[] = buildUnifiedHistoryEntries(
    filteredCards,
    filteredTimeouts,
  ).map((entry) => {
    const feedbackParts: string[] = [];
    if (entry.statusLabel) feedbackParts.push(entry.statusLabel);
    if (entry.retroactive) feedbackParts.push('Nachtrag');
    if (entry.resolutionNote) {
      const prefix = entry.resolvedByShort
        ? `Rückmeldung (${entry.resolvedByShort}): `
        : 'Rückmeldung: ';
      feedbackParts.push(`${prefix}${entry.resolutionNote}`);
    }

    return {
      sortMs: entry.sortMs,
      cells: [
        formatDeAtDateTime(entry.timestamp, ''),
        entry.categoryLabel,
        entry.typeLabel,
        entry.tagLabel ?? '',
        entry.description,
        feedbackParts.join(' · '),
        entry.teacherShort,
        profile.pupil.fullName,
        profile.pupil.className,
        filterScope,
      ],
    };
  });

  const actionRows: UnifiedCsvRow[] = profile.actions.map((action) => {
    const levelPrefix =
      action.stage_level > 0 ? `+${action.stage_level}` : String(action.stage_level);
    return {
      sortMs: parseSortMs(action.action_date || action.created_at),
      cells: [
        formatDeAtDateTime(
          action.action_date || action.created_at,
          formatDeAtDate(action.action_date, ''),
        ),
        'Maßnahme',
        `Stufe ${levelPrefix} · ${action.stage_title}`,
        action.tag_label ?? '',
        action.notes?.trim() ?? '',
        ACTION_STATUS_LABELS[action.status] ?? action.status,
        action.teacher_short || action.teacher_name || 'Lehrkraft',
        profile.pupil.fullName,
        profile.pupil.className,
        filterScope,
      ],
    };
  });

  const unifiedRows = [...historyRows, ...actionRows].sort((a, b) => b.sortMs - a.sortMs);

  return [header, ...unifiedRows.map((row) => row.cells)]
    .map((cells) => cells.map(escapeCsvCell).join(';'))
    .join('\r\n');
}

/**
 * Triggers a browser download of the UTF-8 BOM semicolon-delimited pupil profile CSV.
 */
export function downloadPupilProfileCsv(params: BuildPupilProfileCsvParams): string {
  const now = params.exportedAt ?? new Date();
  const csv = buildPupilProfileCsv(params);
  const filename = buildPupilProfileCsvFilename(params.profile.pupil, params.filter, now);
  const blob = new Blob([`${CSV_UTF8_BOM}${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
  return filename;
}
